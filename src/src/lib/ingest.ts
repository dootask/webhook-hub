import crypto from 'node:crypto'
import { getConfiguredAdminIds } from '#/lib/auth'
import {
  buildOpenDeliveryButton,
  createDooTaskTask,
  notifyFailureAlert,
  sendBotCardToGroup,
  sendBotCardToUser,
} from '#/lib/dootask-server'
import { executeOutboundWebhook } from '#/lib/outbound'
import { normalizeWebhookEvent } from '#/lib/parser'
import {
  countRecentFailedDeliveries,
  insertDelivery,
} from '#/lib/repo/deliveries'
import { listRulesByConnector } from '#/lib/repo/rules'
import { matchRules, renderTemplate } from '#/lib/rules-engine'
import { sanitizeHeaders, verifyWebhookSignature } from '#/lib/signature'
import { evaluateRuleSuppression } from '#/lib/suppression'
import type {
  ActionExecutionResult,
  ConnectorRecord,
  DeliveryRecord,
  DeliveryStatus,
} from '#/lib/types'

export interface IngestOptions {
  connector: ConnectorRecord
  rawBody: string
  headers: Record<string, string>
  isTest?: boolean
  replayedFromId?: string | null
  skipSignatureCheck?: boolean
  operatorToken?: string | null
  now?: Date
  fetchFn?: typeof fetch
  sleepFn?: (ms: number) => Promise<void>
}

export interface IngestResult {
  httpStatus: number
  delivery: DeliveryRecord
}

/**
 * 核心入站与重放处理管线：
 * 1. 检查连接器启用状态
 * 2. 严格验签（失败返回 401 并落库 rejected 日志）
 * 3. 解析 JSON 与标准化事件
 * 4. 匹配有序路由规则
 * 5. 逐规则检查静默维护窗口与同指纹聚合去重（人工重放默认绕过）
 * 6. 执行多动作（DooTask 机器人推送 / 自动建任务 / 出站 HTTP Webhook 转发）
 * 7. 落库完整投递审计日志 + 失败告警与角标同步
 */
export async function processWebhookIngest(
  options: IngestOptions,
): Promise<IngestResult> {
  const startedAt = Date.now()
  const { connector, rawBody, headers } = options
  const sanitized = sanitizeHeaders(headers)
  const deliveryId = `dlv_${crypto.randomBytes(6).toString('hex')}`

  if (!connector.enabled && !options.isTest && !options.replayedFromId) {
    const delivery = insertDelivery({
      id: deliveryId,
      connectorId: connector.id,
      connectorName: connector.name,
      connectorSlug: connector.slug,
      provider: connector.provider,
      status: 'skipped',
      httpStatus: 403,
      eventType: 'disabled',
      signatureValid: true,
      requestHeaders: sanitized,
      rawPayload: rawBody,
      normalized: null,
      matchedRuleIds: [],
      matchedRuleNames: [],
      actionResults: [],
      errorMessage: '连接器已停用',
      durationMs: Date.now() - startedAt,
      isTest: Boolean(options.isTest),
      replayedFromId: options.replayedFromId ?? null,
    })
    return { httpStatus: 403, delivery }
  }

  // 1. Signature verification
  if (!options.skipSignatureCheck) {
    const sigCheck = verifyWebhookSignature({
      provider: connector.provider,
      secret: connector.secret,
      rawBody,
      headers,
    })
    if (!sigCheck.valid) {
      const delivery = insertDelivery({
        id: deliveryId,
        connectorId: connector.id,
        connectorName: connector.name,
        connectorSlug: connector.slug,
        provider: connector.provider,
        status: 'rejected',
        httpStatus: 401,
        eventType: 'signature_rejected',
        signatureValid: false,
        requestHeaders: sanitized,
        rawPayload: rawBody,
        normalized: null,
        matchedRuleIds: [],
        matchedRuleNames: [],
        actionResults: [],
        errorMessage: sigCheck.reason || '签名校验失败',
        durationMs: Date.now() - startedAt,
        isTest: Boolean(options.isTest),
        replayedFromId: options.replayedFromId ?? null,
      })

      void notifyFailureAlert({
        connectorId: connector.id,
        connectorName: connector.name,
        deliveryId: delivery.id,
        status: '验签拒绝 (401)',
        reason: delivery.errorMessage || '签名校验失败',
        recentFailed24h: countRecentFailedDeliveries(24),
        fallbackAdminIds: getConfiguredAdminIds(),
        operatorToken: options.operatorToken,
      })

      return { httpStatus: 401, delivery }
    }
  }

  // 2. Parse JSON payload
  let parsedPayload: unknown
  try {
    parsedPayload = rawBody.trim() ? JSON.parse(rawBody) : {}
  } catch {
    const delivery = insertDelivery({
      id: deliveryId,
      connectorId: connector.id,
      connectorName: connector.name,
      connectorSlug: connector.slug,
      provider: connector.provider,
      status: 'failed',
      httpStatus: 400,
      eventType: 'invalid_json',
      signatureValid: true,
      requestHeaders: sanitized,
      rawPayload: rawBody,
      normalized: null,
      matchedRuleIds: [],
      matchedRuleNames: [],
      actionResults: [],
      errorMessage: '请求体不是合法的 JSON 格式',
      durationMs: Date.now() - startedAt,
      isTest: Boolean(options.isTest),
      replayedFromId: options.replayedFromId ?? null,
    })
    return { httpStatus: 400, delivery }
  }

  // 3. Normalize event
  const normalized = normalizeWebhookEvent({
    provider: connector.provider,
    payload: parsedPayload,
    headers,
    fieldMapping: connector.fieldMapping,
  })

  // 4. Match routing rules
  const allRules = listRulesByConnector(connector.id)
  const matched = matchRules(allRules, normalized, parsedPayload)

  if (matched.length === 0) {
    const delivery = insertDelivery({
      id: deliveryId,
      connectorId: connector.id,
      connectorName: connector.name,
      connectorSlug: connector.slug,
      provider: connector.provider,
      status: 'skipped',
      httpStatus: 200,
      eventType: normalized.event,
      signatureValid: true,
      requestHeaders: sanitized,
      rawPayload: rawBody,
      normalized,
      matchedRuleIds: [],
      matchedRuleNames: [],
      actionResults: [],
      errorMessage: null,
      durationMs: Date.now() - startedAt,
      isTest: Boolean(options.isTest),
      replayedFromId: options.replayedFromId ?? null,
    })
    return { httpStatus: 200, delivery }
  }

  // 5. Evaluate suppression/dedup & execute actions
  const actionResults: Array<ActionExecutionResult> = []
  const isManualReplay = Boolean(options.replayedFromId)

  for (const rule of matched) {
    const guard = evaluateRuleSuppression({
      rule,
      normalized,
      rawPayload: parsedPayload,
      deliveryId,
      isManualReplay,
      now: options.now,
    })

    if (guard.decision === 'suppressed') {
      actionResults.push({
        ruleId: rule.id,
        ruleName: rule.name,
        actionType: 'suppression',
        targetLabel: `静默窗口 ${guard.quietWindow}`,
        ok: true,
        message: guard.reason,
        detail: {
          decision: 'suppressed',
          quietWindow: guard.quietWindow,
        },
        durationMs: 0,
      })
      continue
    }

    if (guard.decision === 'aggregated') {
      actionResults.push({
        ruleId: rule.id,
        ruleName: rule.name,
        actionType: 'dedup',
        targetLabel: `指纹 ${guard.fingerprint}`,
        ok: true,
        message: guard.reason,
        detail: {
          decision: 'aggregated',
          fingerprint: guard.fingerprint,
          suppressedCount: guard.suppressedCount,
          windowSec: guard.windowSec,
        },
        durationMs: 0,
      })
      continue
    }

    const replayTag = guard.bypassedByReplay ? '（手动重放）' : ''
    const dedupNote =
      guard.prevSuppressedCount > 0
        ? `*注：上一周期内已聚合去重 ${guard.prevSuppressedCount} 次同类事件*`
        : ''

    for (const action of rule.actions) {
      if (!action.enabled) continue
      const actStart = Date.now()

      if (action.type === 'dootask_message') {
        const title = renderTemplate(
          action.titleTemplate || `**【${connector.name}】{{title}}**`,
          normalized,
          parsedPayload,
        )
        const body = renderTemplate(
          action.bodyTemplate || '{{summary}}',
          normalized,
          parsedPayload,
        )
        const lines = [title, body]
        if (normalized.url) {
          lines.push(`- **链接**：[查看原文](${normalized.url})`)
        }
        if (dedupNote) {
          lines.push('', dedupNote)
        }
        lines.push('', buildOpenDeliveryButton(deliveryId, '查看投递详情'))
        const mdText = lines.filter(Boolean).join('\n')

        if (action.targetType === 'group') {
          const dialogId = Number(action.targetDialogId)
          const res = await sendBotCardToGroup(
            dialogId,
            mdText,
            options.operatorToken ?? null,
          )
          actionResults.push({
            ruleId: rule.id,
            ruleName: rule.name,
            actionType: 'dootask_message',
            targetLabel: action.targetDialogName
              ? `群组：${action.targetDialogName}`
              : `群组 #${dialogId}`,
            ok: res.ok,
            message: res.ok
              ? `已推送 Markdown 卡片到群组${replayTag}`
              : res.error || '推送失败',
            detail: {
              ...(guard.bypassedByReplay ? { manualReplay: true } : {}),
              ...(guard.prevSuppressedCount > 0
                ? { prevSuppressedCount: guard.prevSuppressedCount }
                : {}),
              ...(guard.fingerprint ? { fingerprint: guard.fingerprint } : {}),
            },
            durationMs: Date.now() - actStart,
          })
        } else {
          const userIds = (action.targetUserIds ?? []).filter(
            (id) => Number.isInteger(id) && id > 0,
          )
          if (userIds.length === 0) {
            actionResults.push({
              ruleId: rule.id,
              ruleName: rule.name,
              actionType: 'dootask_message',
              targetLabel: '未指定成员',
              ok: false,
              message: '规则未配置推送目标成员',
              durationMs: Date.now() - actStart,
            })
          } else {
            let okCnt = 0
            const errors: Array<string> = []
            for (const uid of userIds.slice(0, 20)) {
              const res = await sendBotCardToUser(
                uid,
                mdText,
                options.operatorToken ?? null,
              )
              if (res.ok) okCnt += 1
              else if (res.error) errors.push(`#${uid}: ${res.error}`)
            }
            actionResults.push({
              ruleId: rule.id,
              ruleName: rule.name,
              actionType: 'dootask_message',
              targetLabel:
                userIds.length === 1
                  ? `成员 #${userIds[0]}`
                  : `${userIds.length} 位成员`,
              ok: okCnt === userIds.length,
              message:
                okCnt === userIds.length
                  ? `已推送给 ${okCnt} 位成员${replayTag}`
                  : `成功 ${okCnt}/${userIds.length}：${errors.slice(0, 2).join('; ')}`,
              detail: {
                ...(guard.bypassedByReplay ? { manualReplay: true } : {}),
                ...(guard.prevSuppressedCount > 0
                  ? { prevSuppressedCount: guard.prevSuppressedCount }
                  : {}),
                ...(guard.fingerprint ? { fingerprint: guard.fingerprint } : {}),
              },
              durationMs: Date.now() - actStart,
            })
          }
        }
      } else if (action.type === 'dootask_task') {
        const projectId = Number(action.projectId)
        if (!Number.isFinite(projectId) || projectId <= 0) {
          actionResults.push({
            ruleId: rule.id,
            ruleName: rule.name,
            actionType: 'dootask_task',
            targetLabel: '未指定项目',
            ok: false,
            message: '规则未配置目标 DooTask 项目',
            durationMs: Date.now() - actStart,
          })
          continue
        }
        const taskTitle = renderTemplate(
          action.titleTemplate || `[{{provider}}] {{title}}`,
          normalized,
          parsedPayload,
        ).slice(0, 120)
        const taskContent = renderTemplate(
          action.contentTemplate || '{{summary}}\n\n来源：{{repo}}\n链接：{{url}}',
          normalized,
          parsedPayload,
        )
        const res = await createDooTaskTask({
          projectId,
          name: taskTitle,
          content: taskContent,
          operatorToken: options.operatorToken ?? null,
        })
        actionResults.push({
          ruleId: rule.id,
          ruleName: rule.name,
          actionType: 'dootask_task',
          targetLabel: action.projectName
            ? `项目：${action.projectName}`
            : `项目 #${projectId}`,
          ok: res.ok,
          message: res.ok
            ? `已自动创建任务 #${res.taskId}${replayTag}`
            : res.error || '自动创建任务失败',
          detail: {
            ...(res.taskId ? { taskId: res.taskId } : {}),
            ...(guard.bypassedByReplay ? { manualReplay: true } : {}),
          },
          durationMs: Date.now() - actStart,
        })
      } else if (action.type === 'outbound_webhook') {
        const outRes = await executeOutboundWebhook({
          action,
          normalized,
          rawPayload: parsedPayload,
          connectorName: connector.name,
          fetchFn: options.fetchFn,
          sleepFn: options.sleepFn,
        })
        actionResults.push({
          ruleId: rule.id,
          ruleName: rule.name,
          actionType: 'outbound_webhook',
          targetLabel: outRes.targetUrlMasked,
          ok: outRes.ok,
          message: outRes.ok
            ? `HTTP ${outRes.httpStatus}（尝试 ${outRes.attempts} 次）${replayTag}`
            : `${outRes.error || '转发失败'}（尝试 ${outRes.attempts} 次）`,
          detail: {
            type: 'outbound_webhook',
            targetUrlMasked: outRes.targetUrlMasked,
            httpStatus: outRes.httpStatus,
            attempts: outRes.attempts,
            responseSnippet: outRes.responseSnippet,
            sanitizedHeaders: outRes.sanitizedHeaders,
            ...(outRes.error ? { error: outRes.error } : {}),
            ...(guard.bypassedByReplay ? { manualReplay: true } : {}),
          },
          durationMs: outRes.durationMs,
        })
      }
    }
  }

  let status: DeliveryStatus = 'success'
  let errorMessage: string | null = null

  const realActions = actionResults.filter(
    (a) => a.actionType !== 'suppression' && a.actionType !== 'dedup',
  )
  const dedupEntries = actionResults.filter((a) => a.actionType === 'dedup')
  const suppressEntries = actionResults.filter(
    (a) => a.actionType === 'suppression',
  )

  if (realActions.length > 0) {
    const failedCount = realActions.filter((a) => !a.ok).length
    if (failedCount === realActions.length) {
      status = 'failed'
      errorMessage = `${failedCount} 个动作执行失败`
    } else if (failedCount > 0) {
      status = 'partial'
      errorMessage = `${failedCount}/${realActions.length} 个动作执行失败`
    } else {
      status = 'success'
    }
  } else if (dedupEntries.length > 0) {
    status = 'aggregated'
  } else if (suppressEntries.length > 0) {
    status = 'suppressed'
  } else {
    status = 'skipped'
  }

  const delivery = insertDelivery({
    id: deliveryId,
    connectorId: connector.id,
    connectorName: connector.name,
    connectorSlug: connector.slug,
    provider: connector.provider,
    status,
    httpStatus: 200,
    eventType: normalized.event,
    signatureValid: true,
    requestHeaders: sanitized,
    rawPayload: rawBody,
    normalized,
    matchedRuleIds: matched.map((r) => r.id),
    matchedRuleNames: matched.map((r) => r.name),
    actionResults,
    errorMessage,
    durationMs: Date.now() - startedAt,
    isTest: Boolean(options.isTest),
    replayedFromId: options.replayedFromId ?? null,
  })

  if (status === 'failed' || status === 'partial') {
    void notifyFailureAlert({
      connectorId: connector.id,
      connectorName: connector.name,
      deliveryId: delivery.id,
      status: status === 'failed' ? '投递失败' : '部分失败',
      reason: errorMessage || '动作执行异常',
      recentFailed24h: countRecentFailedDeliveries(24),
      fallbackAdminIds: getConfiguredAdminIds(),
      operatorToken: options.operatorToken,
    })
  }

  return { httpStatus: 200, delivery }
}

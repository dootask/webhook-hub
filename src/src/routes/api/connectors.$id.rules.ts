import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import {
  badRequest,
  forbidden,
  notFound,
  readJson,
  requireUser,
  tokenFrom,
} from '#/lib/auth'
import { ensureBot, inviteBotToGroup } from '#/lib/dootask-server'
import { canAccessConnector, getConnectorById } from '#/lib/repo/connectors'
import { createRule, listRulesByConnector } from '#/lib/repo/rules'
import type { RuleAction } from '#/lib/types'

const ruleSchema = z.object({
  name: z.string().trim().min(1, '请输入规则名称').max(80),
  enabled: z.boolean().optional(),
  priority: z.number().int().min(1).max(999).optional(),
  conditions: z.object({
    eventTypes: z.array(z.string()).default([]),
    fieldConditions: z
      .array(
        z.object({
          path: z.string(),
          operator: z.enum(['equals', 'not_equals', 'contains', 'regex']),
          value: z.string(),
        }),
      )
      .default([]),
  }),
  actions: z.array(z.any()).min(1, '请至少配置一个执行动作'),
})

export const Route = createFileRoute('/api/connectors/$id/rules')({
  server: {
    handlers: {
      GET: async ({
        request,
        params,
      }: {
        request: Request
        params: { id: string }
      }) => {
        const userOrRes = await requireUser(request)
        if (userOrRes instanceof Response) return userOrRes

        const conn = getConnectorById(params.id)
        if (!conn) return notFound('连接器不存在')
        if (!canAccessConnector(conn, userOrRes)) return forbidden()

        return Response.json({ items: listRulesByConnector(conn.id) })
      },
      POST: async ({
        request,
        params,
      }: {
        request: Request
        params: { id: string }
      }) => {
        const userOrRes = await requireUser(request)
        if (userOrRes instanceof Response) return userOrRes
        if (!userOrRes.isAdmin) return forbidden()

        const conn = getConnectorById(params.id)
        if (!conn) return notFound('连接器不存在')

        const body = await readJson(request)
        const parsed = ruleSchema.safeParse(body)
        if (!parsed.success) {
          return badRequest(
            parsed.error.issues[0]?.message || '规则参数无效',
            'VALIDATION_ERROR',
          )
        }

        const actions = parsed.data.actions as Array<RuleAction>
        const created = createRule({
          connectorId: conn.id,
          name: parsed.data.name,
          enabled: parsed.data.enabled,
          priority: parsed.data.priority,
          conditions: parsed.data.conditions,
          actions,
        })

        // 保存规则时自动初始化机器人并尝试把机器人拉入目标群
        const operatorToken = tokenFrom(request)
        const groupJoinNotices: Array<{ dialogId: number; ok: boolean; message: string }> = []
        if (operatorToken) {
          await ensureBot(operatorToken)
          for (const act of actions) {
            if (
              act.type === 'dootask_message' &&
              act.enabled &&
              act.targetType === 'group' &&
              act.targetDialogId
            ) {
              const res = await inviteBotToGroup(act.targetDialogId, operatorToken)
              groupJoinNotices.push({
                dialogId: act.targetDialogId,
                ...res,
              })
            }
          }
        }

        return Response.json(
          { item: created, groupJoinNotices },
          { status: 201 },
        )
      },
    },
  },
})

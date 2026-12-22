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
import { validateOutboundUrl } from '#/lib/outbound'
import { deleteRule, getRuleById, updateRule } from '#/lib/repo/rules'
import type { RuleAction } from '#/lib/types'

const patchSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  enabled: z.boolean().optional(),
  priority: z.number().int().min(1).max(999).optional(),
  conditions: z
    .object({
      eventTypes: z.array(z.string()),
      fieldConditions: z.array(
        z.object({
          path: z.string(),
          operator: z.enum(['equals', 'not_equals', 'contains', 'regex']),
          value: z.string(),
        }),
      ),
    })
    .optional(),
  actions: z.array(z.any()).optional(),
  dedupWindowSec: z.number().int().min(0).max(86400).optional(),
  dedupKeyTemplate: z.string().max(200).optional(),
  quietHoursEnabled: z.boolean().optional(),
  quietHoursStart: z.string().regex(/^\d{1,2}:\d{2}$/).optional(),
  quietHoursEnd: z.string().regex(/^\d{1,2}:\d{2}$/).optional(),
  quietBypassCritical: z.boolean().optional(),
})

export const Route = createFileRoute('/api/rules/$id')({
  server: {
    handlers: {
      PATCH: async ({
        request,
        params,
      }: {
        request: Request
        params: { id: string }
      }) => {
        const userOrRes = await requireUser(request)
        if (userOrRes instanceof Response) return userOrRes
        if (!userOrRes.isAdmin) return forbidden()

        if (!getRuleById(params.id)) return notFound('规则不存在')

        const body = await readJson(request)
        const parsed = patchSchema.safeParse(body)
        if (!parsed.success) {
          return badRequest(
            parsed.error.issues[0]?.message || '规则参数无效',
            'VALIDATION_ERROR',
          )
        }

        const actions = parsed.data.actions as Array<RuleAction> | undefined
        if (actions) {
          for (const act of actions) {
            if (act.type === 'outbound_webhook' && act.enabled) {
              const check = validateOutboundUrl(act.url ?? '')
              if (!check.valid) {
                return badRequest(check.reason || '出站 Webhook URL 无效', 'VALIDATION_ERROR')
              }
            }
          }
        }

        const updated = updateRule(params.id, {
          ...parsed.data,
          actions,
        })
        if (!updated) return notFound('规则不存在')

        const operatorToken = tokenFrom(request)
        const groupJoinNotices: Array<{ dialogId: number; ok: boolean; message: string }> = []
        if (operatorToken && parsed.data.actions) {
          await ensureBot(operatorToken)
          for (const act of updated.actions) {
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

        return Response.json({ item: updated, groupJoinNotices })
      },
      DELETE: async ({
        request,
        params,
      }: {
        request: Request
        params: { id: string }
      }) => {
        const userOrRes = await requireUser(request)
        if (userOrRes instanceof Response) return userOrRes
        if (!userOrRes.isAdmin) return forbidden()

        const ok = deleteRule(params.id)
        if (!ok) return notFound('规则不存在')
        return Response.json({ ok: true })
      },
    },
  },
})

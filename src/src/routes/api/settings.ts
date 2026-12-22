import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import {
  badRequest,
  forbidden,
  readJson,
  requireUser,
  tokenFrom,
} from '#/lib/auth'
import { ensureBot } from '#/lib/dootask-server'
import { getAlertSettings, updateAlertSettings } from '#/lib/repo/settings'

const patchSchema = z.object({
  failureAlertEnabled: z.boolean().optional(),
  alertAdminUserIds: z.array(z.number().int().positive()).optional(),
  debounceMinutes: z.number().int().min(1).max(120).optional(),
  initBot: z.boolean().optional(),
})

export const Route = createFileRoute('/api/settings')({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        const userOrRes = await requireUser(request)
        if (userOrRes instanceof Response) return userOrRes
        return Response.json({ settings: getAlertSettings() })
      },
      PATCH: async ({ request }: { request: Request }) => {
        const userOrRes = await requireUser(request)
        if (userOrRes instanceof Response) return userOrRes
        if (!userOrRes.isAdmin) return forbidden()

        const body = await readJson(request)
        const parsed = patchSchema.safeParse(body)
        if (!parsed.success) {
          return badRequest(
            parsed.error.issues[0]?.message || '设置参数无效',
            'VALIDATION_ERROR',
          )
        }

        if (parsed.data.initBot) {
          await ensureBot(tokenFrom(request))
        }

        const settings = updateAlertSettings(parsed.data)
        return Response.json({ settings })
      },
    },
  },
})

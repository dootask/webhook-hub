import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import {
  badRequest,
  forbidden,
  notFound,
  readJson,
  requireUser,
} from '#/lib/auth'
import {
  canAccessConnector,
  deleteConnector,
  enrichConnectorDto,
  getConnectorById,
  updateConnector,
} from '#/lib/repo/connectors'
import { listRulesByConnector } from '#/lib/repo/rules'

const updateSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  description: z.string().max(400).optional(),
  enabled: z.boolean().optional(),
  secret: z.string().max(200).optional(),
  fieldMapping: z.record(z.string(), z.string()).optional(),
  allowedUserIds: z.array(z.number().int().positive()).optional(),
})

export const Route = createFileRoute('/api/connectors/$id')({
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

        const record = getConnectorById(params.id)
        if (!record) return notFound('连接器不存在')
        if (!canAccessConnector(record, userOrRes)) return forbidden()

        const url = new URL(request.url)
        const revealSecret =
          url.searchParams.get('revealSecret') === '1' && userOrRes.isAdmin

        const rules = listRulesByConnector(record.id)
        return Response.json({
          item: enrichConnectorDto(record, revealSecret),
          rules,
        })
      },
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

        const body = await readJson(request)
        const parsed = updateSchema.safeParse(body)
        if (!parsed.success) {
          return badRequest(
            parsed.error.issues[0]?.message || '参数校验失败',
            'VALIDATION_ERROR',
          )
        }

        const updated = updateConnector(params.id, parsed.data)
        if (!updated) return notFound('连接器不存在')
        return Response.json({ item: enrichConnectorDto(updated, false) })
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

        const ok = deleteConnector(params.id)
        if (!ok) return notFound('连接器不存在')
        return Response.json({ ok: true })
      },
    },
  },
})

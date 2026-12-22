import { createFileRoute } from '@tanstack/react-router'
import { forbidden, notFound, readJson, requireUser } from '#/lib/auth'
import {
  enrichConnectorDto,
  getConnectorById,
  updateConnector,
} from '#/lib/repo/connectors'

export const Route = createFileRoute('/api/connectors/$id/toggle')({
  server: {
    handlers: {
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

        const existing = getConnectorById(params.id)
        if (!existing) return notFound('连接器不存在')

        const body = await readJson<{ enabled?: boolean }>(request)
        const nextEnabled =
          typeof body?.enabled === 'boolean' ? body.enabled : !existing.enabled

        const updated = updateConnector(params.id, { enabled: nextEnabled })
        if (!updated) return notFound('连接器不存在')
        return Response.json({ item: enrichConnectorDto(updated, false) })
      },
    },
  },
})

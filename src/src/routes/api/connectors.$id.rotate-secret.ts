import { createFileRoute } from '@tanstack/react-router'
import { forbidden, notFound, requireUser } from '#/lib/auth'
import {
  enrichConnectorDto,
  rotateConnectorSecret,
} from '#/lib/repo/connectors'

export const Route = createFileRoute('/api/connectors/$id/rotate-secret')({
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

        const updated = rotateConnectorSecret(params.id)
        if (!updated) return notFound('连接器不存在')
        return Response.json({ item: enrichConnectorDto(updated, true) })
      },
    },
  },
})

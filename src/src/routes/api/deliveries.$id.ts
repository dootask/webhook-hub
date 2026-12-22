import { createFileRoute } from '@tanstack/react-router'
import { forbidden, notFound, requireUser } from '#/lib/auth'
import { canAccessConnector, getConnectorById } from '#/lib/repo/connectors'
import { getDeliveryById } from '#/lib/repo/deliveries'

export const Route = createFileRoute('/api/deliveries/$id')({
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

        const delivery = getDeliveryById(params.id)
        if (!delivery) return notFound('投递记录不存在')

        const conn = getConnectorById(delivery.connectorId)
        if (conn && !canAccessConnector(conn, userOrRes)) {
          return forbidden()
        }

        return Response.json({ item: delivery })
      },
    },
  },
})

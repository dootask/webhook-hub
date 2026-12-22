import { createFileRoute } from '@tanstack/react-router'
import { forbidden, requireUser } from '#/lib/auth'
import { listConnectors } from '#/lib/repo/connectors'
import { clearDeliveries, listDeliveries } from '#/lib/repo/deliveries'

export const Route = createFileRoute('/api/deliveries')({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        const userOrRes = await requireUser(request)
        if (userOrRes instanceof Response) return userOrRes

        const url = new URL(request.url)
        const connectorId = url.searchParams.get('connectorId') || undefined
        const status = url.searchParams.get('status') || undefined
        const q = url.searchParams.get('q') || undefined
        const limit = Number.parseInt(url.searchParams.get('limit') || '50', 10)
        const offset = Number.parseInt(url.searchParams.get('offset') || '0', 10)

        const allowedConnectorIds = userOrRes.isAdmin
          ? null
          : listConnectors(userOrRes).map((c) => c.id)

        const data = listDeliveries({
          connectorId,
          status,
          q,
          allowedConnectorIds,
          limit: Number.isFinite(limit) ? limit : 50,
          offset: Number.isFinite(offset) ? offset : 0,
        })

        return Response.json(data)
      },
      DELETE: async ({ request }: { request: Request }) => {
        const userOrRes = await requireUser(request)
        if (userOrRes instanceof Response) return userOrRes
        if (!userOrRes.isAdmin) return forbidden()

        const url = new URL(request.url)
        const connectorId = url.searchParams.get('connectorId') || undefined
        const deleted = clearDeliveries(connectorId)
        return Response.json({ ok: true, deleted })
      },
    },
  },
})

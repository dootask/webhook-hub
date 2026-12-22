import { createFileRoute } from '@tanstack/react-router'
import { requireUser } from '#/lib/auth'
import { listConnectors } from '#/lib/repo/connectors'
import { getOverviewStats } from '#/lib/repo/deliveries'

export const Route = createFileRoute('/api/overview')({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        const userOrRes = await requireUser(request)
        if (userOrRes instanceof Response) return userOrRes

        const allowedIds = userOrRes.isAdmin
          ? null
          : listConnectors(userOrRes).map((c) => c.id)

        const stats = getOverviewStats(allowedIds)
        return Response.json(stats)
      },
    },
  },
})

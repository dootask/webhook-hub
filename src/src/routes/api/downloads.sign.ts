import { createFileRoute } from '@tanstack/react-router'
import { readJson, requireUser } from '#/lib/auth'
import { createDownloadToken } from '#/lib/download-tokens'
import { listConnectors } from '#/lib/repo/connectors'

export const Route = createFileRoute('/api/downloads/sign')({
  server: {
    handlers: {
      POST: async ({ request }: { request: Request }) => {
        const userOrRes = await requireUser(request)
        if (userOrRes instanceof Response) return userOrRes

        const body = await readJson<{
          connectorId?: string
          status?: string
          q?: string
        }>(request)

        const allowedConnectorIds = userOrRes.isAdmin
          ? null
          : listConnectors(userOrRes).map((c) => c.id)

        const token = createDownloadToken(
          {
            connectorId: body?.connectorId,
            status: body?.status,
            q: body?.q,
            allowedConnectorIds,
          },
          60_000,
        )

        return Response.json({
          url: `/apps/webhook-hub/api/downloads/${token}`,
          expiresInSeconds: 60,
        })
      },
    },
  },
})

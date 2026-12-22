import { createFileRoute } from '@tanstack/react-router'
import { consumeDownloadToken } from '#/lib/download-tokens'
import { buildDeliveriesCsv, listDeliveries } from '#/lib/repo/deliveries'

export const Route = createFileRoute('/api/downloads/$token')({
  server: {
    handlers: {
      GET: ({ params }: { params: { token: string } }) => {
        const entry = consumeDownloadToken(params.token)
        if (!entry) {
          return Response.json(
            { error: '下载链接已过期或无效，请重新导出' },
            { status: 410 },
          )
        }

        const { items } = listDeliveries({
          connectorId: entry.connectorId,
          status: entry.status,
          q: entry.q,
          allowedConnectorIds: entry.allowedConnectorIds,
          limit: 500,
          offset: 0,
        })

        const csv = buildDeliveriesCsv(items)
        const stamp = new Date().toISOString().slice(0, 10)
        return new Response(csv, {
          status: 200,
          headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="webhook-deliveries-${stamp}.csv"`,
            'Cache-Control': 'no-store',
          },
        })
      },
    },
  },
})

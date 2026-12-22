import { createFileRoute } from '@tanstack/react-router'
import { forbidden, notFound, requireUser, tokenFrom } from '#/lib/auth'
import { processWebhookIngest } from '#/lib/ingest'
import { getConnectorById } from '#/lib/repo/connectors'
import { getDeliveryById } from '#/lib/repo/deliveries'

export const Route = createFileRoute('/api/deliveries/$id/replay')({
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

        const original = getDeliveryById(params.id)
        if (!original) return notFound('原投递记录不存在')

        const connector = getConnectorById(original.connectorId)
        if (!connector) return notFound('所属连接器已被删除')

        const result = await processWebhookIngest({
          connector,
          rawBody: original.rawPayload,
          headers: original.requestHeaders,
          replayedFromId: original.id,
          skipSignatureCheck: true,
          operatorToken: tokenFrom(request),
        })

        return Response.json({
          httpStatus: result.httpStatus,
          delivery: result.delivery,
        })
      },
    },
  },
})

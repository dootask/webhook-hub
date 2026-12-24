import { createFileRoute } from '@tanstack/react-router'
import { processWebhookIngest } from '#/lib/ingest'
import { getConnectorBySlug } from '#/lib/repo/connectors'

export const Route = createFileRoute('/hooks/$slug')({
  server: {
    handlers: {
      POST: async ({
        request,
        params,
      }: {
        request: Request
        params: { slug: string }
      }) => {
        const connector = getConnectorBySlug(params.slug)
        if (!connector) {
          return Response.json(
            { ok: false, error: 'Connector not found', code: 'NOT_FOUND' },
            { status: 404 },
          )
        }

        const rawBody = await request.text()
        const headers: Record<string, string> = {}
        request.headers.forEach((value, key) => {
          headers[key.toLowerCase()] = value
        })
        const queryToken = new URL(request.url).searchParams.get('token')

        const result = await processWebhookIngest({
          connector,
          rawBody,
          headers,
          queryToken,
        })

        return Response.json(
          {
            ok:
              result.httpStatus === 200 &&
              result.delivery.status !== 'failed' &&
              result.delivery.status !== 'rejected',
            deliveryId: result.delivery.id,
            status: result.delivery.status,
            eventType: result.delivery.eventType,
            matchedRules: result.delivery.matchedRuleIds.length,
            error: result.delivery.errorMessage,
          },
          { status: result.httpStatus },
        )
      },
      GET: ({ params }: { params: { slug: string } }) => {
        const connector = getConnectorBySlug(params.slug)
        if (!connector) {
          return Response.json({ ok: false, error: 'Not found' }, { status: 404 })
        }
        return Response.json({
          ok: true,
          slug: connector.slug,
          provider: connector.provider,
          enabled: connector.enabled,
          hint: 'Send HTTP POST with JSON payload to trigger this webhook connector.',
        })
      },
    },
  },
})

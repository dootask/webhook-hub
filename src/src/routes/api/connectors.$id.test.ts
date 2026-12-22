import { createFileRoute } from '@tanstack/react-router'
import {
  badRequest,
  forbidden,
  notFound,
  readJson,
  requireUser,
  tokenFrom,
} from '#/lib/auth'
import { processWebhookIngest } from '#/lib/ingest'
import { PROVIDER_TEMPLATES } from '#/lib/providers'
import { getConnectorById } from '#/lib/repo/connectors'
import { buildSignedHeaders } from '#/lib/signature'

export const Route = createFileRoute('/api/connectors/$id/test')({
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

        const connector = getConnectorById(params.id)
        if (!connector) return notFound('连接器不存在')

        const body = await readJson<{
          sampleKey?: string
          payload?: unknown
          headers?: Record<string, string>
          simulateInvalidSignature?: boolean
        }>(request)

        const tpl = PROVIDER_TEMPLATES[connector.provider]
        const sample =
          tpl.samples.find((s) => s.key === body?.sampleKey) ?? tpl.samples[0]

        let rawBody: string
        if (body?.payload !== undefined) {
          rawBody =
            typeof body.payload === 'string'
              ? body.payload
              : JSON.stringify(body.payload, null, 2)
        } else {
          rawBody = JSON.stringify(sample.payload, null, 2)
        }

        if (!rawBody.trim()) {
          return badRequest('测试 Payload 不能为空')
        }

        const baseHeaders: Record<string, string> = {
          ...(sample.eventHeader ?? {}),
          ...(body?.headers ?? {}),
        }

        const signedHeaders = body?.simulateInvalidSignature
          ? {
              ...baseHeaders,
              'content-type': 'application/json',
              'X-Hub-Signature-256': 'sha256=invalid_test_signature',
              'X-Gitlab-Token': 'invalid_test_token',
              'X-Gitea-Signature': 'invalid_test_signature',
              'X-Webhook-Secret': 'invalid_test_secret',
            }
          : buildSignedHeaders({
              provider: connector.provider,
              secret: connector.secret,
              rawBody,
              baseHeaders,
            })

        const result = await processWebhookIngest({
          connector,
          rawBody,
          headers: signedHeaders,
          isTest: true,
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

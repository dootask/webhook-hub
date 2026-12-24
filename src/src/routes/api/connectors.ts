import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { badRequest, forbidden, readJson, requireUser } from '#/lib/auth'
import {
  createConnector,
  enrichConnectorDto,
  listConnectors,
} from '#/lib/repo/connectors'
import type { ProviderType } from '#/lib/types'

const createSchema = z.object({
  name: z.string().trim().min(1, '请输入连接器名称').max(80),
  slug: z.string().trim().max(48).optional(),
  provider: z.enum([
    'github',
    'gitlab',
    'gitea',
    'sentry',
    'prometheus',
    'jenkins',
    'yunxiao',
    'aliyun_cms',
    'tencent_monitor',
    'generic',
  ]),
  description: z.string().max(400).optional(),
  enabled: z.boolean().optional(),
  secret: z.string().max(200).optional(),
  fieldMapping: z.record(z.string(), z.string()).optional(),
  allowedUserIds: z.array(z.number().int().positive()).optional(),
})

export const Route = createFileRoute('/api/connectors')({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        const userOrRes = await requireUser(request)
        if (userOrRes instanceof Response) return userOrRes

        const items = listConnectors(userOrRes)
        return Response.json({ items })
      },
      POST: async ({ request }: { request: Request }) => {
        const userOrRes = await requireUser(request)
        if (userOrRes instanceof Response) return userOrRes
        if (!userOrRes.isAdmin) return forbidden()

        const body = await readJson(request)
        const parsed = createSchema.safeParse(body)
        if (!parsed.success) {
          return badRequest(
            parsed.error.issues[0]?.message || '参数校验失败',
            'VALIDATION_ERROR',
          )
        }

        const created = createConnector({
          ...parsed.data,
          provider: parsed.data.provider as ProviderType,
          owner: userOrRes,
        })

        return Response.json(
          { item: enrichConnectorDto(created, true) },
          { status: 201 },
        )
      },
    },
  },
})

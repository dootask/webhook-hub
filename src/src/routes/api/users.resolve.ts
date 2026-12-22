import { createFileRoute } from '@tanstack/react-router'
import { readJson, requireUser, tokenFrom } from '#/lib/auth'
import { resolveUsers } from '#/lib/dootask-server'

export const Route = createFileRoute('/api/users/resolve')({
  server: {
    handlers: {
      POST: async ({ request }: { request: Request }) => {
        const userOrRes = await requireUser(request)
        if (userOrRes instanceof Response) return userOrRes

        const body = await readJson<{ userIds?: Array<number> }>(request)
        const ids = Array.isArray(body?.userIds)
          ? body.userIds.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n > 0)
          : []
        const users = await resolveUsers(ids, tokenFrom(request))
        return Response.json({ users })
      },
    },
  },
})

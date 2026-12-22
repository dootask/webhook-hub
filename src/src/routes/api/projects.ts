import { createFileRoute } from '@tanstack/react-router'
import { requireUser, tokenFrom } from '#/lib/auth'
import { listDooTaskProjects } from '#/lib/dootask-server'

export const Route = createFileRoute('/api/projects')({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        const userOrRes = await requireUser(request)
        if (userOrRes instanceof Response) return userOrRes

        const items = await listDooTaskProjects(tokenFrom(request))
        return Response.json({ items })
      },
    },
  },
})

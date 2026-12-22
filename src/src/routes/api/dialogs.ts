import { createFileRoute } from '@tanstack/react-router'
import { requireUser, tokenFrom } from '#/lib/auth'
import { listDooTaskGroups } from '#/lib/dootask-server'

export const Route = createFileRoute('/api/dialogs')({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        const userOrRes = await requireUser(request)
        if (userOrRes instanceof Response) return userOrRes

        const url = new URL(request.url)
        const q = url.searchParams.get('q') || undefined
        const items = await listDooTaskGroups(tokenFrom(request), q)
        return Response.json({ items })
      },
    },
  },
})

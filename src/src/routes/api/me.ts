import { createFileRoute } from '@tanstack/react-router'
import { requireUser, tokenFrom } from '#/lib/auth'
import { ensureBot, syncUserBadge } from '#/lib/dootask-server'
import { getAlertSettings } from '#/lib/repo/settings'

export const Route = createFileRoute('/api/me')({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        const userOrRes = await requireUser(request)
        if (userOrRes instanceof Response) return userOrRes

        const token = tokenFrom(request)
        // 用户打开主入口时异步清零角标（与 badge_clear_on_open 互补）
        if (userOrRes.isAdmin) {
          void syncUserBadge(userOrRes.userid, 0)
          // 管理员访问时若尚未初始化机器人，静默尝试初始化
          if (token) {
            void ensureBot(token)
          }
        }

        const settings = getAlertSettings()
        return Response.json({
          user: userOrRes,
          settings,
          version: process.env.WEBHOOK_HUB_VERSION || '0.3.1',
        })
      },
    },
  },
})

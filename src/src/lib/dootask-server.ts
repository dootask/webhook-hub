import {
  DEFAULT_BOT_NAME,
  claimAlertDebounce,
  getAlertSettings,
  getBotConfig,
  setBotConfig,
} from '#/lib/repo/settings'
import type {
  DooTaskDialogLite,
  DooTaskProjectLite,
  UserLite,
} from '#/lib/types'

const TOKEN_TTL_MS = 60_000

function serverUrl(): string {
  return (process.env.DOOTASK_SERVER || 'http://nginx').replace(/\/+$/, '')
}

export function getAppId(): string {
  return process.env.DOOTASK_APP_ID?.trim() || 'webhook-hub'
}

export function normalizeAvatar(raw?: string): string | undefined {
  if (!raw) return undefined
  let s = raw.trim()
  if (!s) return undefined
  s = s.replace(/^\{\{RemoteURL\}\}\/?/, '/')
  const origin = serverUrl().replace(/\/+$/, '')
  if (origin && s.startsWith(origin)) s = s.slice(origin.length)
  s = s.replace(/^https?:\/\/(nginx|localhost|127\.0\.0\.1)(:\d+)?/i, '')
  return s || undefined
}

type DTClient = {
  get: <T = unknown>(api: string, params?: unknown) => Promise<T>
  post: <T = unknown>(api: string, body?: unknown) => Promise<T>
  sendBotMessage: <T = unknown>(message: {
    userid: number
    text: string
    bot_type?: string
    bot_name?: string
    silence?: boolean
  }) => Promise<T>
  setAppBadge: (
    userid: number,
    options: { count?: number; dot?: boolean; menuKey?: string },
  ) => Promise<unknown>
  getUserBasic: (userid: number) => Promise<{
    userid: number
    nickname?: string
    email?: string
    userimg?: string
  }>
  getUserInfo: (noCache?: boolean) => Promise<{
    userid: number
    identity?: Array<string>
    nickname?: string
    email?: string
    userimg?: string
  }>
}

async function makeClient(
  token: string,
  extra?: { appid?: string; secret?: string },
): Promise<DTClient | null> {
  try {
    const mod = await import('@dootask/tools')
    const Ctor = (
      mod as unknown as { DooTaskClient: new (o: unknown) => DTClient }
    ).DooTaskClient
    return new Ctor({
      token,
      server: serverUrl(),
      timeoutMs: 8000,
      ...(extra ?? {}),
    })
  } catch {
    return null
  }
}

export interface VerifiedUser {
  userid: number
  nickname: string
  email?: string
  avatar?: string
  identity: Array<string>
}

interface ServerState {
  tokenCache: Map<string, { value: VerifiedUser; expiresAt: number }>
  userCache: Map<number, UserLite>
  customTokenVerifier: ((token: string) => Promise<VerifiedUser | null>) | null
  customMessageSender:
    | ((params: {
        targetType: 'user' | 'group'
        targetId: number
        text: string
      }) => Promise<{ ok: boolean; error?: string }>)
    | null
  customTaskCreator:
    | ((params: {
        projectId: number
        name: string
        content: string
      }) => Promise<{ ok: boolean; taskId?: number; error?: string }>)
    | null
}

const SERVER_STATE_KEY = Symbol.for('webhook-hub.server-state')

function serverState(): ServerState {
  const g = globalThis as unknown as Record<symbol, ServerState | undefined>
  return (g[SERVER_STATE_KEY] ??= {
    tokenCache: new Map(),
    userCache: new Map(),
    customTokenVerifier: null,
    customMessageSender: null,
    customTaskCreator: null,
  })
}

export function setServerMocksForTesting(mocks: {
  tokenVerifier?: ((token: string) => Promise<VerifiedUser | null>) | null
  messageSender?: ServerState['customMessageSender']
  taskCreator?: ServerState['customTaskCreator']
}): void {
  const s = serverState()
  if ('tokenVerifier' in mocks) {
    s.customTokenVerifier = mocks.tokenVerifier ?? null
    s.tokenCache.clear()
  }
  if ('messageSender' in mocks) {
    s.customMessageSender = mocks.messageSender ?? null
  }
  if ('taskCreator' in mocks) {
    s.customTaskCreator = mocks.taskCreator ?? null
  }
}

export async function verifyUserToken(
  token: string | null,
): Promise<VerifiedUser | null> {
  if (!token) return null
  const s = serverState()
  if (s.customTokenVerifier) {
    return s.customTokenVerifier(token)
  }

  const now = Date.now()
  const hit = s.tokenCache.get(token)
  if (hit && hit.expiresAt > now) {
    return hit.value
  }

  try {
    const client = await makeClient(token)
    if (!client) return null
    const info = await client.getUserInfo(true)
    const userid = Number(info.userid)
    if (!Number.isFinite(userid) || userid <= 0) return null

    const value: VerifiedUser = {
      userid,
      nickname: info.nickname?.trim() || `用户#${userid}`,
      email: info.email || undefined,
      avatar: normalizeAvatar(info.userimg),
      identity: Array.isArray(info.identity) ? info.identity : [],
    }
    for (const [k, v] of s.tokenCache) {
      if (v.expiresAt <= now) s.tokenCache.delete(k)
    }
    s.tokenCache.set(token, { value, expiresAt: now + TOKEN_TTL_MS })
    s.userCache.set(userid, {
      userid,
      nickname: value.nickname,
      email: value.email,
      avatar: value.avatar,
    })
    return value
  } catch {
    return null
  }
}

export async function resolveUsers(
  userIds: Array<number>,
  operatorToken?: string | null,
): Promise<Record<number, UserLite>> {
  const s = serverState()
  const result: Record<number, UserLite> = {}
  const missing: Array<number> = []

  for (const rawId of userIds) {
    const id = Number(rawId)
    if (!Number.isInteger(id) || id <= 0) continue
    const cached = s.userCache.get(id)
    if (cached) result[id] = cached
    else if (!missing.includes(id)) missing.push(id)
  }

  const effectiveToken = operatorToken || getBotConfig().token
  if (missing.length > 0 && effectiveToken) {
    const client = await makeClient(effectiveToken)
    if (client) {
      await Promise.all(
        missing.map(async (id) => {
          try {
            const u = await client.getUserBasic(id)
            const lite: UserLite = {
              userid: id,
              nickname: u.nickname?.trim() || `用户#${id}`,
              email: u.email,
              avatar: normalizeAvatar(u.userimg),
            }
            s.userCache.set(id, lite)
            result[id] = lite
          } catch {
            result[id] = { userid: id, nickname: `用户#${id}` }
          }
        }),
      )
    }
  }

  for (const id of missing) {
    if (!(id in result)) {
      result[id] = { userid: id, nickname: `用户#${id}` }
    }
  }
  return result
}

function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

async function fetchBotToken(
  client: DTClient,
  botUserId: number,
): Promise<string | null> {
  try {
    const dlg = await client.post<{ id?: number }>('/api/dialog/open/user', {
      userid: botUserId,
    })
    const dialogId = Number(dlg.id) || null
    if (!dialogId) return null

    await client.post('/api/dialog/msg/sendtext', {
      dialog_id: dialogId,
      text: '/token',
    })

    for (let i = 0; i < 6; i++) {
      await delay(1500)
      const res = await client.get<{
        list?: Array<{
          type?: string
          msg?: { type?: string; data?: { token?: string } }
        }>
      }>('/api/dialog/msg/list', { dialog_id: dialogId, take: 10 })
      const list = Array.isArray(res.list) ? res.list : []
      for (const m of list) {
        if (
          m.type === 'template' &&
          m.msg?.type === '/token' &&
          m.msg.data?.token
        ) {
          return String(m.msg.data.token)
        }
      }
    }
    return null
  } catch (e) {
    console.error('[webhook-hub] fetchBotToken failed:', (e as Error).message)
    return null
  }
}

let ensureBotInFlight: Promise<{ userid: number | null; token: string } | null> | null =
  null

/**
 * 确保存在「集成助手」机器人并持久化其 bot_token 到 sys_settings。
 */
export async function ensureBot(
  operatorToken: string | null,
): Promise<{ userid: number | null; token: string } | null> {
  const cached = getBotConfig()
  if (cached.token) {
    return { userid: cached.userid, token: cached.token }
  }
  if (!operatorToken) return null
  if (ensureBotInFlight) return ensureBotInFlight

  ensureBotInFlight = (async () => {
    try {
      const client = await makeClient(operatorToken)
      if (!client) return null
      const name = cached.name || DEFAULT_BOT_NAME

      let botId: number | null = null
      try {
        const list = await client.get<{
          list?: Array<{ id?: number; name?: string }>
        }>('/api/users/bot/list')
        const found = (list.list ?? []).find((b) => b.name === name)
        if (found) botId = Number(found.id) || null
      } catch {
        /* 列表查询失败则走新建 */
      }

      if (!botId) {
        const created = await client.post<{ id?: number }>(
          '/api/users/bot/edit',
          { name },
        )
        botId = Number(created.id) || null
      }
      if (!botId) return null

      const token = await fetchBotToken(client, botId)
      if (!token) return null

      setBotConfig({ userid: botId, token, name })
      return { userid: botId, token }
    } catch (e) {
      console.error('[webhook-hub] ensureBot failed:', (e as Error).message)
      return null
    } finally {
      ensureBotInFlight = null
    }
  })()

  return ensureBotInFlight
}

/**
 * 列出当前用户所在的 DooTask 群组会话（支持关键词搜索）。
 */
export async function listDooTaskGroups(
  token: string | null,
  query?: string,
): Promise<Array<DooTaskDialogLite>> {
  if (!token) {
    if (process.env.NODE_ENV !== 'production') {
      const mock: Array<DooTaskDialogLite> = [
        { id: 2001, name: '研发架构与发布群（演示）', type: 'group', people: 18 },
        { id: 2002, name: 'SRE 线上值班告警群（演示）', type: 'group', people: 9 },
        { id: 2003, name: '产品与测试协同群（演示）', type: 'group', people: 24 },
      ]
      const q = query?.trim().toLowerCase()
      return q ? mock.filter((m) => m.name.toLowerCase().includes(q)) : mock
    }
    return []
  }

  const client = await makeClient(token)
  if (!client) return []

  try {
    let rawList: Array<Record<string, unknown>> = []
    if (query?.trim()) {
      const res = await client.get<unknown>('/api/dialog/search', {
        key: query.trim(),
        dialog_only: 1,
      })
      if (Array.isArray(res)) {
        rawList = res as Array<Record<string, unknown>>
      } else if (res && typeof res === 'object') {
        const obj = res as Record<string, unknown>
        if (Array.isArray(obj.data)) rawList = obj.data as Array<Record<string, unknown>>
        else if (Array.isArray(obj.list)) rawList = obj.list as Array<Record<string, unknown>>
      }
    } else {
      const res = await client.get<{
        data?: Array<Record<string, unknown>>
        list?: Array<Record<string, unknown>>
      }>('/api/dialog/lists', { pagesize: 100 })
      rawList = Array.isArray(res?.data)
        ? res.data
        : Array.isArray(res?.list)
          ? res.list
          : []
    }

    return rawList
      .filter((d) => {
        const id = Number(d.id)
        const type = String(d.type ?? '').toLowerCase()
        return Number.isFinite(id) && id > 0 && type === 'group'
      })
      .map((d) => ({
        id: Number(d.id),
        name: String(d.name ?? `群组 #${d.id}`),
        type: 'group' as const,
        avatar: normalizeAvatar(typeof d.avatar === 'string' ? d.avatar : undefined),
        people: typeof d.people === 'number' ? d.people : undefined,
      }))
  } catch (e) {
    console.error('[webhook-hub] listDooTaskGroups failed:', (e as Error).message)
    return []
  }
}

/**
 * 保存规则时，用操作人 token 自动尝试把「集成助手」机器人拉入目标群。
 */
export async function inviteBotToGroup(
  dialogId: number,
  operatorToken: string | null,
): Promise<{ ok: boolean; message: string }> {
  if (!dialogId || dialogId <= 0) {
    return { ok: false, message: '无效的目标群组 ID' }
  }
  if (!operatorToken) {
    return { ok: false, message: '缺少操作人凭据，跳过自动拉群' }
  }
  const bot = await ensureBot(operatorToken)
  if (!bot?.userid) {
    return { ok: false, message: '未能初始化「集成助手」机器人' }
  }
  try {
    const client = await makeClient(operatorToken)
    if (!client) return { ok: false, message: '无法连接主程序' }
    await client.post('/api/dialog/group/adduser', {
      dialog_id: dialogId,
      userids: [bot.userid],
    })
    return { ok: true, message: '已自动将「集成助手」机器人加入目标群组' }
  } catch (e) {
    const msg = String((e as Error).message || '')
    return {
      ok: false,
      message: msg || '自动拉群失败（请确认您是群主/管理员或手动邀请机器人入群）',
    }
  }
}

export async function sendBotCardToUser(
  userid: number,
  text: string,
  operatorToken: string | null = null,
): Promise<{ ok: boolean; error?: string }> {
  if (!userid || userid <= 0) return { ok: false, error: '无效的目标成员 ID' }
  const s = serverState()
  if (s.customMessageSender) {
    return s.customMessageSender({ targetType: 'user', targetId: userid, text })
  }

  try {
    const bot = await ensureBot(operatorToken)
    if (bot?.token) {
      const client = await makeClient(bot.token)
      if (client) {
        const dlg = await client.post<{ id?: number }>('/api/dialog/open/user', {
          userid,
        })
        const dialogId = Number(dlg.id) || null
        if (dialogId) {
          await client.post('/api/dialog/msg/sendtext', {
            dialog_id: dialogId,
            text,
            text_type: 'md',
          })
          return { ok: true }
        }
      }
    }

    if (operatorToken) {
      const client = await makeClient(operatorToken)
      if (client) {
        await client.sendBotMessage({
          userid,
          text,
          bot_name: DEFAULT_BOT_NAME,
        })
        return { ok: true }
      }
    }

    return {
      ok: false,
      error: '尚未初始化「集成助手」机器人凭据（请管理员在插件内保存任一规则自动激活）',
    }
  } catch (e) {
    return { ok: false, error: (e as Error).message || '发送私信失败' }
  }
}

export async function sendBotCardToGroup(
  dialogId: number,
  text: string,
  operatorToken: string | null = null,
): Promise<{ ok: boolean; error?: string }> {
  if (!dialogId || dialogId <= 0) return { ok: false, error: '无效的目标群组 ID' }
  const s = serverState()
  if (s.customMessageSender) {
    return s.customMessageSender({ targetType: 'group', targetId: dialogId, text })
  }

  try {
    const bot = await ensureBot(operatorToken)
    if (!bot?.token) {
      return {
        ok: false,
        error: '尚未初始化「集成助手」机器人凭据（请管理员在插件内保存任一规则自动激活）',
      }
    }
    const client = await makeClient(bot.token)
    if (!client) return { ok: false, error: '无法初始化 DooTask 客户端' }

    await client.post('/api/dialog/msg/sendtext', {
      dialog_id: dialogId,
      text,
      text_type: 'md',
    })
    return { ok: true }
  } catch (e) {
    return {
      ok: false,
      error: (e as Error).message || '发送群消息失败（请确认机器人已在目标群内）',
    }
  }
}

export async function listDooTaskProjects(
  token: string | null,
): Promise<Array<DooTaskProjectLite>> {
  if (!token) {
    if (process.env.NODE_ENV !== 'production') {
      return [
        { id: 101, name: '后端核心服务研发（演示项目）', desc: '本地演示项目' },
        { id: 102, name: '生产故障与告警跟进（演示项目）', desc: '本地演示项目' },
      ]
    }
    return []
  }

  const client = await makeClient(token)
  if (!client) return []

  try {
    const res = await client.get<{
      data?: Array<{ id?: number; name?: string; desc?: string }>
      list?: Array<{ id?: number; name?: string; desc?: string }>
    }>('/api/project/lists', {
      archived: 'no',
      getstatistics: 'no',
      pagesize: 100,
    })

    const rawList = Array.isArray(res?.data)
      ? res.data
      : Array.isArray(res?.list)
        ? res.list
        : Array.isArray(res)
          ? (res as Array<{ id?: number; name?: string; desc?: string }>)
          : []

    return rawList
      .filter((p) => Number(p.id) > 0 && p.name)
      .map((p) => ({
        id: Number(p.id),
        name: String(p.name),
        desc: p.desc ? String(p.desc) : undefined,
      }))
  } catch (e) {
    console.error('[webhook-hub] listDooTaskProjects failed:', (e as Error).message)
    return []
  }
}

export async function createDooTaskTask(params: {
  projectId: number
  name: string
  content: string
  operatorToken?: string | null
}): Promise<{ ok: boolean; taskId?: number; error?: string }> {
  const s = serverState()
  if (s.customTaskCreator) {
    return s.customTaskCreator({
      projectId: params.projectId,
      name: params.name,
      content: params.content,
    })
  }

  const token = params.operatorToken || getBotConfig().token
  if (!token) {
    return {
      ok: false,
      error:
        '后台自动建任务缺少有效凭据（请确保机器人已初始化并加入目标项目，或在投递日志详情里一键使用原生转任务）',
    }
  }

  try {
    const client = await makeClient(token)
    if (!client) return { ok: false, error: '无法初始化 DooTask 客户端' }
    const created = await client.post<{ id?: number; name?: string }>(
      '/api/project/task/add',
      {
        project_id: params.projectId,
        name: params.name,
        content: params.content,
      },
    )
    const taskId = Number(created?.id)
    if (!Number.isFinite(taskId) || taskId <= 0) {
      return { ok: false, error: '主程序未返回有效的任务 ID' }
    }
    return { ok: true, taskId }
  } catch (e) {
    return {
      ok: false,
      error:
        (e as Error).message ||
        '自动创建任务失败（机器人可能不是目标项目成员，可在日志详情手动转为 DooTask 任务）',
    }
  }
}

export function buildOpenDeliveryButton(
  deliveryId: string,
  label = '查看投递详情',
): string {
  const id = getAppId()
  const encoded = JSON.stringify({ tab: 'logs', deliveryId })
  return `> <div class="open-micro-app" data-app-id="${id}" data-app-key="home" data-app-query='${encoded}'>${label}</div>`
}

export async function syncUserBadge(
  userid: number,
  count: number,
): Promise<void> {
  const secret = process.env.APP_SECRET?.trim()
  if (!secret || !userid || userid <= 0) return
  try {
    const client = await makeClient('', { appid: getAppId(), secret })
    if (!client) return
    if (count > 0) {
      await client.setAppBadge(userid, { count, menuKey: 'home' })
    } else {
      await client.setAppBadge(userid, { count: 0, dot: false, menuKey: 'home' })
    }
  } catch (e) {
    console.error('[webhook-hub] syncUserBadge failed:', (e as Error).message)
  }
}

/**
 * 投递失败时向管理员发送防抖告警（同一连接器 N 分钟内不重复刷屏），并同步菜单角标。
 */
export async function notifyFailureAlert(params: {
  connectorId: string
  connectorName: string
  deliveryId: string
  status: string
  reason: string
  recentFailed24h: number
  fallbackAdminIds: Array<number>
  operatorToken?: string | null
}): Promise<void> {
  const settings = getAlertSettings()
  const recipients =
    settings.alertAdminUserIds.length > 0
      ? settings.alertAdminUserIds
      : params.fallbackAdminIds

  if (recipients.length === 0) return

  // 同步角标（不受防抖限制）
  for (const uid of recipients.slice(0, 20)) {
    void syncUserBadge(uid, params.recentFailed24h)
  }

  if (!settings.failureAlertEnabled) return

  const allowed = claimAlertDebounce(
    params.connectorId,
    settings.debounceMinutes,
  )
  if (!allowed) return

  const text = [
    `**【集成投递异常】${params.connectorName}**`,
    `- **状态**：${params.status}`,
    `- **原因**：${params.reason}`,
    `- **近 24h 失败**：${params.recentFailed24h} 次`,
    '',
    buildOpenDeliveryButton(params.deliveryId, '排查失败详情'),
  ].join('\n')

  for (const uid of recipients.slice(0, 10)) {
    try {
      await sendBotCardToUser(uid, text, params.operatorToken ?? null)
    } catch {
      // ignore
    }
  }
}

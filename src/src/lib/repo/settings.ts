import { getDb } from '#/lib/db'
import type { AlertSettings } from '#/lib/types'

export const SETTING_KEYS = {
  botUserId: 'bot_user_id',
  botToken: 'bot_token',
  botName: 'bot_name',
  failureAlertEnabled: 'failure_alert_enabled',
  alertAdminUserIds: 'alert_admin_user_ids',
  debounceMinutes: 'alert_debounce_minutes',
} as const

export const DEFAULT_BOT_NAME = '集成助手'

export function getSetting(key: string): string | null {
  const db = getDb()
  const row = db
    .prepare('SELECT value FROM sys_settings WHERE key = ?')
    .get(key) as { value: string } | undefined
  return row ? row.value : null
}

export function setSetting(key: string, value: string): void {
  const db = getDb()
  db.prepare(
    `INSERT INTO sys_settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run(key, value)
}

export function getBotConfig(): {
  userid: number | null
  token: string | null
  name: string
} {
  const uidStr = getSetting(SETTING_KEYS.botUserId)
  const token = getSetting(SETTING_KEYS.botToken)
  const name = getSetting(SETTING_KEYS.botName) || DEFAULT_BOT_NAME
  const userid = uidStr ? Number.parseInt(uidStr, 10) : null
  return {
    userid: userid && Number.isFinite(userid) && userid > 0 ? userid : null,
    token: token?.trim() ? token.trim() : null,
    name,
  }
}

export function setBotConfig(cfg: {
  userid: number | null
  token: string
  name?: string
}): void {
  if (cfg.userid) {
    setSetting(SETTING_KEYS.botUserId, String(cfg.userid))
  }
  setSetting(SETTING_KEYS.botToken, cfg.token)
  if (cfg.name) {
    setSetting(SETTING_KEYS.botName, cfg.name)
  }
}

export function getAlertSettings(): AlertSettings {
  const bot = getBotConfig()
  const enabledStr = getSetting(SETTING_KEYS.failureAlertEnabled)
  const idsStr = getSetting(SETTING_KEYS.alertAdminUserIds)
  const debounceStr = getSetting(SETTING_KEYS.debounceMinutes)

  let alertAdminUserIds: Array<number> = []
  if (idsStr) {
    try {
      const parsed = JSON.parse(idsStr)
      if (Array.isArray(parsed)) {
        alertAdminUserIds = parsed
          .map((n) => Number(n))
          .filter((n) => Number.isInteger(n) && n > 0)
      }
    } catch {
      // ignore
    }
  }

  const debounce = debounceStr ? Number.parseInt(debounceStr, 10) : 5

  return {
    failureAlertEnabled: enabledStr === null ? true : enabledStr === 'true',
    alertAdminUserIds,
    debounceMinutes:
      Number.isFinite(debounce) && debounce >= 1 && debounce <= 120
        ? debounce
        : 5,
    botConfigured: Boolean(bot.token),
    botName: bot.name,
    botUserId: bot.userid,
  }
}

export function updateAlertSettings(input: {
  failureAlertEnabled?: boolean
  alertAdminUserIds?: Array<number>
  debounceMinutes?: number
}): AlertSettings {
  if (typeof input.failureAlertEnabled === 'boolean') {
    setSetting(
      SETTING_KEYS.failureAlertEnabled,
      input.failureAlertEnabled ? 'true' : 'false',
    )
  }
  if (Array.isArray(input.alertAdminUserIds)) {
    const clean = Array.from(
      new Set(
        input.alertAdminUserIds
          .map((n) => Number(n))
          .filter((n) => Number.isInteger(n) && n > 0),
      ),
    )
    setSetting(SETTING_KEYS.alertAdminUserIds, JSON.stringify(clean))
  }
  if (
    typeof input.debounceMinutes === 'number' &&
    Number.isFinite(input.debounceMinutes)
  ) {
    const clamped = Math.max(1, Math.min(120, Math.round(input.debounceMinutes)))
    setSetting(SETTING_KEYS.debounceMinutes, String(clamped))
  }
  return getAlertSettings()
}

/**
 * 失败告警防抖检查：同一连接器在 debounceMinutes 分钟内不重复发告警。
 * 返回 true 表示允许发送并更新时间戳；false 表示在防抖窗口内跳过。
 */
export function claimAlertDebounce(
  connectorId: string,
  debounceMinutes: number,
  nowMs = Date.now(),
): boolean {
  const db = getDb()
  const row = db
    .prepare('SELECT last_alerted_at FROM alert_debounce WHERE connector_id = ?')
    .get(connectorId) as { last_alerted_at: string } | undefined

  if (row) {
    const lastMs = Date.parse(row.last_alerted_at)
    if (
      Number.isFinite(lastMs) &&
      nowMs - lastMs < debounceMinutes * 60_000
    ) {
      return false
    }
  }

  db.prepare(
    `INSERT INTO alert_debounce (connector_id, last_alerted_at) VALUES (?, ?)
     ON CONFLICT(connector_id) DO UPDATE SET last_alerted_at = excluded.last_alerted_at`,
  ).run(connectorId, new Date(nowMs).toISOString())
  return true
}

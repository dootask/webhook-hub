import { getDb } from '#/lib/db'
import { renderTemplate } from '#/lib/rules-engine'
import type { NormalizedEvent, RoutingRuleRecord } from '#/lib/types'

/**
 * 解析 HH:MM 为当日分钟数 [0, 1439]；无效格式返回 null。
 */
export function parseHHMM(raw: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(raw.trim())
  if (!m) return null
  const h = Number.parseInt(m[1], 10)
  const min = Number.parseInt(m[2], 10)
  if (h < 0 || h > 23 || min < 0 || min > 59) return null
  return h * 60 + min
}

/**
 * 判断当前本地时间（按容器 TZ）是否落入静默维护时段 [start, end)。
 * 同时支持跨午夜时段（如 23:00–08:00）与日间时段（如 12:00–14:00）。
 */
export function isInQuietHours(
  startHHMM: string,
  endHHMM: string,
  now: Date = new Date(),
): boolean {
  const start = parseHHMM(startHHMM)
  const end = parseHHMM(endHHMM)
  if (start === null || end === null || start === end) return false

  const current = now.getHours() * 60 + now.getMinutes()
  if (start < end) {
    // 日间窗口：如 12:00 - 14:00
    return current >= start && current < end
  }
  // 跨午夜窗口：如 23:00 - 08:00
  return current >= start || current < end
}

export function isCriticalSeverity(severity: string | undefined): boolean {
  const s = (severity ?? '').trim().toLowerCase()
  return s === 'critical' || s === 'error' || s === 'fatal'
}

export type RuleGuardOutcome =
  | {
      decision: 'allow'
      prevSuppressedCount: number
      fingerprint?: string
      bypassedQuietByCritical?: boolean
      bypassedByReplay?: boolean
    }
  | {
      decision: 'suppressed'
      reason: string
      quietWindow: string
    }
  | {
      decision: 'aggregated'
      reason: string
      fingerprint: string
      suppressedCount: number
      windowSec: number
    }

interface SuppressionRow {
  rule_id: string
  fingerprint: string
  window_started_at: string
  suppressed_count: number
  last_delivery_id: string | null
}

/**
 * 在规则命中后、执行动作前，依次判定：
 * 1. 手动重放默认绕过静默与去重
 * 2. 静默维护窗口（可选允许 critical / error 穿透）
 * 3. 同指纹聚合去重窗口（窗口内计数抑制，窗口过期放行并返回上一周期抑制数）
 */
export function evaluateRuleSuppression(params: {
  rule: RoutingRuleRecord
  normalized: NormalizedEvent
  rawPayload: unknown
  deliveryId: string
  isManualReplay?: boolean
  now?: Date
}): RuleGuardOutcome {
  const { rule, normalized, rawPayload, deliveryId } = params
  const now = params.now ?? new Date()
  const nowMs = now.getTime()

  if (params.isManualReplay) {
    return {
      decision: 'allow',
      prevSuppressedCount: 0,
      bypassedByReplay: true,
    }
  }

  // 1. 静默维护窗口判定
  let bypassedQuietByCritical = false
  if (rule.quietHoursEnabled) {
    const inQuiet = isInQuietHours(
      rule.quietHoursStart,
      rule.quietHoursEnd,
      now,
    )
    if (inQuiet) {
      if (rule.quietBypassCritical && isCriticalSeverity(normalized.severity)) {
        bypassedQuietByCritical = true
      } else {
        const quietWindow = `${rule.quietHoursStart}–${rule.quietHoursEnd}`
        return {
          decision: 'suppressed',
          reason: `处于静默维护窗口 ${quietWindow}`,
          quietWindow,
        }
      }
    }
  }

  // 2. 同指纹聚合去重判定
  const windowSec = Math.max(0, Number(rule.dedupWindowSec) || 0)
  if (windowSec > 0) {
    const tpl = rule.dedupKeyTemplate?.trim() || '{{event}}:{{title}}'
    const rendered = renderTemplate(tpl, normalized, rawPayload).trim()
    const fingerprint = rendered || `${normalized.event}:${normalized.title}`

    const db = getDb()
    const row = db
      .prepare(
        `SELECT * FROM rule_suppression_state
         WHERE rule_id = ? AND fingerprint = ?`,
      )
      .get(rule.id, fingerprint) as SuppressionRow | undefined

    if (row) {
      const startedMs = Date.parse(row.window_started_at)
      if (Number.isFinite(startedMs) && nowMs - startedMs < windowSec * 1000) {
        const nextCount = (row.suppressed_count || 0) + 1
        db.prepare(
          `UPDATE rule_suppression_state
           SET suppressed_count = ?, last_delivery_id = ?
           WHERE rule_id = ? AND fingerprint = ?`,
        ).run(nextCount, deliveryId, rule.id, fingerprint)

        return {
          decision: 'aggregated',
          reason: `聚合去重窗口内，累计抑制 ${nextCount} 次`,
          fingerprint,
          suppressedCount: nextCount,
          windowSec,
        }
      }

      // 窗口已过期：记录上一周期抑制数，并重置新窗口
      const prevSuppressedCount = row.suppressed_count || 0
      db.prepare(
        `UPDATE rule_suppression_state
         SET window_started_at = ?, suppressed_count = 0, last_delivery_id = ?
         WHERE rule_id = ? AND fingerprint = ?`,
      ).run(now.toISOString(), deliveryId, rule.id, fingerprint)

      return {
        decision: 'allow',
        prevSuppressedCount,
        fingerprint,
        bypassedQuietByCritical,
      }
    }

    // 首次出现该指纹：建立窗口并放行
    db.prepare(
      `INSERT INTO rule_suppression_state (
        rule_id, fingerprint, window_started_at, suppressed_count, last_delivery_id
      ) VALUES (?, ?, ?, 0, ?)`,
    ).run(rule.id, fingerprint, now.toISOString(), deliveryId)

    return {
      decision: 'allow',
      prevSuppressedCount: 0,
      fingerprint,
      bypassedQuietByCritical,
    }
  }

  return {
    decision: 'allow',
    prevSuppressedCount: 0,
    bypassedQuietByCritical,
  }
}

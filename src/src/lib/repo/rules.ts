import crypto from 'node:crypto'
import { getDb } from '#/lib/db'
import type {
  RoutingRuleRecord,
  RuleAction,
  RuleConditions,
} from '#/lib/types'

interface RuleRow {
  id: string
  connector_id: string
  name: string
  enabled: number
  priority: number
  conditions_json: string
  actions_json: string
  dedup_window_sec: number
  dedup_key_template: string
  quiet_hours_enabled: number
  quiet_hours_start: string
  quiet_hours_end: string
  quiet_bypass_critical: number
  created_at: string
  updated_at: string
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function rowToRecord(row: RuleRow): RoutingRuleRecord {
  return {
    id: row.id,
    connectorId: row.connector_id,
    name: row.name,
    enabled: row.enabled === 1,
    priority: row.priority,
    conditions: parseJson<RuleConditions>(row.conditions_json, {
      eventTypes: [],
      fieldConditions: [],
    }),
    actions: parseJson<Array<RuleAction>>(row.actions_json, []),
    dedupWindowSec: Number(row.dedup_window_sec) || 0,
    dedupKeyTemplate: row.dedup_key_template || '{{event}}:{{title}}',
    quietHoursEnabled: row.quiet_hours_enabled === 1,
    quietHoursStart: row.quiet_hours_start || '23:00',
    quietHoursEnd: row.quiet_hours_end || '08:00',
    quietBypassCritical:
      row.quiet_bypass_critical === undefined ? true : row.quiet_bypass_critical === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export function listRulesByConnector(
  connectorId: string,
): Array<RoutingRuleRecord> {
  const db = getDb()
  const rows = db
    .prepare(
      `SELECT * FROM routing_rules
       WHERE connector_id = ?
       ORDER BY priority ASC, created_at ASC`,
    )
    .all(connectorId) as Array<RuleRow>
  return rows.map(rowToRecord)
}

export function getRuleById(id: string): RoutingRuleRecord | null {
  const db = getDb()
  const row = db
    .prepare('SELECT * FROM routing_rules WHERE id = ?')
    .get(id) as RuleRow | undefined
  return row ? rowToRecord(row) : null
}

export function createRule(input: {
  connectorId: string
  name: string
  enabled?: boolean
  priority?: number
  conditions: RuleConditions
  actions: Array<RuleAction>
  dedupWindowSec?: number
  dedupKeyTemplate?: string
  quietHoursEnabled?: boolean
  quietHoursStart?: string
  quietHoursEnd?: string
  quietBypassCritical?: boolean
}): RoutingRuleRecord {
  const db = getDb()
  const id = `rule_${crypto.randomBytes(6).toString('hex')}`
  const now = new Date().toISOString()

  db.prepare(
    `INSERT INTO routing_rules (
      id, connector_id, name, enabled, priority, conditions_json, actions_json,
      dedup_window_sec, dedup_key_template, quiet_hours_enabled,
      quiet_hours_start, quiet_hours_end, quiet_bypass_critical,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.connectorId,
    input.name.trim(),
    input.enabled === false ? 0 : 1,
    Number.isFinite(input.priority) ? Number(input.priority) : 10,
    JSON.stringify(input.conditions),
    JSON.stringify(input.actions),
    Math.max(0, Math.round(Number(input.dedupWindowSec) || 0)),
    (input.dedupKeyTemplate ?? '{{event}}:{{title}}').trim() || '{{event}}:{{title}}',
    input.quietHoursEnabled ? 1 : 0,
    (input.quietHoursStart ?? '23:00').trim() || '23:00',
    (input.quietHoursEnd ?? '08:00').trim() || '08:00',
    input.quietBypassCritical === false ? 0 : 1,
    now,
    now,
  )

  return getRuleById(id)!
}

export function updateRule(
  id: string,
  patch: {
    name?: string
    enabled?: boolean
    priority?: number
    conditions?: RuleConditions
    actions?: Array<RuleAction>
    dedupWindowSec?: number
    dedupKeyTemplate?: string
    quietHoursEnabled?: boolean
    quietHoursStart?: string
    quietHoursEnd?: string
    quietBypassCritical?: boolean
  },
): RoutingRuleRecord | null {
  const existing = getRuleById(id)
  if (!existing) return null
  const now = new Date().toISOString()
  const db = getDb()

  db.prepare(
    `UPDATE routing_rules SET
      name = ?,
      enabled = ?,
      priority = ?,
      conditions_json = ?,
      actions_json = ?,
      dedup_window_sec = ?,
      dedup_key_template = ?,
      quiet_hours_enabled = ?,
      quiet_hours_start = ?,
      quiet_hours_end = ?,
      quiet_bypass_critical = ?,
      updated_at = ?
     WHERE id = ?`,
  ).run(
    patch.name !== undefined ? patch.name.trim() : existing.name,
    patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : existing.enabled ? 1 : 0,
    patch.priority !== undefined ? Number(patch.priority) : existing.priority,
    JSON.stringify(patch.conditions ?? existing.conditions),
    JSON.stringify(patch.actions ?? existing.actions),
    patch.dedupWindowSec !== undefined
      ? Math.max(0, Math.round(Number(patch.dedupWindowSec) || 0))
      : existing.dedupWindowSec,
    patch.dedupKeyTemplate !== undefined
      ? patch.dedupKeyTemplate.trim() || '{{event}}:{{title}}'
      : existing.dedupKeyTemplate,
    patch.quietHoursEnabled !== undefined
      ? patch.quietHoursEnabled
        ? 1
        : 0
      : existing.quietHoursEnabled
        ? 1
        : 0,
    patch.quietHoursStart !== undefined
      ? patch.quietHoursStart.trim() || '23:00'
      : existing.quietHoursStart,
    patch.quietHoursEnd !== undefined
      ? patch.quietHoursEnd.trim() || '08:00'
      : existing.quietHoursEnd,
    patch.quietBypassCritical !== undefined
      ? patch.quietBypassCritical
        ? 1
        : 0
      : existing.quietBypassCritical
        ? 1
        : 0,
    now,
    id,
  )

  return getRuleById(id)
}

export function deleteRule(id: string): boolean {
  const db = getDb()
  const info = db.prepare('DELETE FROM routing_rules WHERE id = ?').run(id)
  return info.changes > 0
}

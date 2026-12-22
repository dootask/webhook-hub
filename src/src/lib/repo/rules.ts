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
}): RoutingRuleRecord {
  const db = getDb()
  const id = `rule_${crypto.randomBytes(6).toString('hex')}`
  const now = new Date().toISOString()

  db.prepare(
    `INSERT INTO routing_rules (
      id, connector_id, name, enabled, priority, conditions_json, actions_json,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.connectorId,
    input.name.trim(),
    input.enabled === false ? 0 : 1,
    Number.isFinite(input.priority) ? Number(input.priority) : 10,
    JSON.stringify(input.conditions),
    JSON.stringify(input.actions),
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
      updated_at = ?
     WHERE id = ?`,
  ).run(
    patch.name !== undefined ? patch.name.trim() : existing.name,
    patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : existing.enabled ? 1 : 0,
    patch.priority !== undefined ? Number(patch.priority) : existing.priority,
    JSON.stringify(patch.conditions ?? existing.conditions),
    JSON.stringify(patch.actions ?? existing.actions),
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

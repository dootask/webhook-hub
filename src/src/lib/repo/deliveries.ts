import crypto from 'node:crypto'
import { getDb } from '#/lib/db'
import type {
  ActionExecutionResult,
  DeliveryRecord,
  DeliveryStatus,
  NormalizedEvent,
  OverviewStats,
  ProviderType,
} from '#/lib/types'

interface DeliveryRow {
  id: string
  connector_id: string
  connector_name: string
  connector_slug: string
  provider: string
  status: string
  http_status: number
  event_type: string
  signature_valid: number
  request_headers_json: string
  raw_payload: string
  normalized_json: string | null
  matched_rule_ids_json: string
  matched_rule_names_json: string
  action_results_json: string
  error_message: string | null
  duration_ms: number
  is_test: number
  replayed_from_id: string | null
  created_at: string
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function rowToRecord(row: DeliveryRow): DeliveryRecord {
  return {
    id: row.id,
    connectorId: row.connector_id,
    connectorName: row.connector_name,
    connectorSlug: row.connector_slug,
    provider: row.provider as ProviderType,
    status: row.status as DeliveryStatus,
    httpStatus: row.http_status,
    eventType: row.event_type,
    signatureValid: row.signature_valid === 1,
    requestHeaders: parseJson<Record<string, string>>(row.request_headers_json, {}),
    rawPayload: row.raw_payload,
    normalized: parseJson<NormalizedEvent | null>(row.normalized_json, null),
    matchedRuleIds: parseJson<Array<string>>(row.matched_rule_ids_json, []),
    matchedRuleNames: parseJson<Array<string>>(row.matched_rule_names_json, []),
    actionResults: parseJson<Array<ActionExecutionResult>>(
      row.action_results_json,
      [],
    ),
    errorMessage: row.error_message,
    durationMs: row.duration_ms,
    isTest: row.is_test === 1,
    replayedFromId: row.replayed_from_id,
    createdAt: row.created_at,
  }
}

export function insertDelivery(input: {
  id?: string
  connectorId: string
  connectorName: string
  connectorSlug: string
  provider: ProviderType
  status: DeliveryStatus
  httpStatus: number
  eventType: string
  signatureValid: boolean
  requestHeaders: Record<string, string>
  rawPayload: string
  normalized: NormalizedEvent | null
  matchedRuleIds: Array<string>
  matchedRuleNames: Array<string>
  actionResults: Array<ActionExecutionResult>
  errorMessage: string | null
  durationMs: number
  isTest?: boolean
  replayedFromId?: string | null
}): DeliveryRecord {
  const db = getDb()
  const id = input.id ?? `dlv_${crypto.randomBytes(6).toString('hex')}`
  const now = new Date().toISOString()

  db.prepare(
    `INSERT INTO deliveries (
      id, connector_id, connector_name, connector_slug, provider, status,
      http_status, event_type, signature_valid, request_headers_json, raw_payload,
      normalized_json, matched_rule_ids_json, matched_rule_names_json,
      action_results_json, error_message, duration_ms, is_test, replayed_from_id,
      created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.connectorId,
    input.connectorName,
    input.connectorSlug,
    input.provider,
    input.status,
    input.httpStatus,
    input.eventType,
    input.signatureValid ? 1 : 0,
    JSON.stringify(input.requestHeaders),
    input.rawPayload,
    input.normalized ? JSON.stringify(input.normalized) : null,
    JSON.stringify(input.matchedRuleIds),
    JSON.stringify(input.matchedRuleNames),
    JSON.stringify(input.actionResults),
    input.errorMessage,
    Math.max(0, Math.round(input.durationMs)),
    input.isTest ? 1 : 0,
    input.replayedFromId ?? null,
    now,
  )

  return getDeliveryById(id)!
}

export function getDeliveryById(id: string): DeliveryRecord | null {
  const db = getDb()
  const row = db
    .prepare('SELECT * FROM deliveries WHERE id = ?')
    .get(id) as DeliveryRow | undefined
  return row ? rowToRecord(row) : null
}

export interface DeliveryListFilter {
  connectorId?: string
  status?: string
  q?: string
  allowedConnectorIds?: Array<string> | null
  limit?: number
  offset?: number
}

export function listDeliveries(filter: DeliveryListFilter): {
  items: Array<DeliveryRecord>
  total: number
} {
  const db = getDb()
  const where: Array<string> = []
  const params: Array<unknown> = []

  if (filter.allowedConnectorIds !== null && filter.allowedConnectorIds !== undefined) {
    if (filter.allowedConnectorIds.length === 0) {
      return { items: [], total: 0 }
    }
    const placeholders = filter.allowedConnectorIds.map(() => '?').join(',')
    where.push(`connector_id IN (${placeholders})`)
    params.push(...filter.allowedConnectorIds)
  }

  if (filter.connectorId && filter.connectorId !== 'all') {
    where.push('connector_id = ?')
    params.push(filter.connectorId)
  }

  if (filter.status && filter.status !== 'all') {
    where.push('status = ?')
    params.push(filter.status)
  }

  if (filter.q && filter.q.trim()) {
    const kw = `%${filter.q.trim()}%`
    where.push(
      '(connector_name LIKE ? OR event_type LIKE ? OR raw_payload LIKE ? OR normalized_json LIKE ? OR error_message LIKE ?)',
    )
    params.push(kw, kw, kw, kw, kw)
  }

  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''
  const countRow = db
    .prepare(`SELECT COUNT(*) AS cnt FROM deliveries ${whereSql}`)
    .get(...params) as { cnt: number }

  const limit = Math.max(1, Math.min(200, filter.limit ?? 50))
  const offset = Math.max(0, filter.offset ?? 0)
  const rows = db
    .prepare(
      `SELECT * FROM deliveries ${whereSql} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
    )
    .all(...params, limit, offset) as Array<DeliveryRow>

  return {
    items: rows.map(rowToRecord),
    total: countRow.cnt,
  }
}

export function clearDeliveries(connectorId?: string): number {
  const db = getDb()
  if (connectorId && connectorId !== 'all') {
    const res = db
      .prepare('DELETE FROM deliveries WHERE connector_id = ?')
      .run(connectorId)
    return res.changes
  }
  const res = db.prepare('DELETE FROM deliveries').run()
  return res.changes
}

export function countRecentFailedDeliveries(hours = 24): number {
  const db = getDb()
  const since = new Date(Date.now() - hours * 3600_000).toISOString()
  const row = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM deliveries
       WHERE status IN ('failed', 'rejected', 'partial') AND created_at >= ?`,
    )
    .get(since) as { cnt: number }
  return row.cnt
}

export function getOverviewStats(
  allowedConnectorIds: Array<string> | null,
): OverviewStats {
  const db = getDb()

  let connFilterSql = ''
  let dlvFilterSql = ''
  const connParams: Array<unknown> = []
  const dlvParams: Array<unknown> = []

  if (allowedConnectorIds !== null) {
    if (allowedConnectorIds.length === 0) {
      return {
        activeConnectors: 0,
        totalConnectors: 0,
        deliveries24h: 0,
        successRate24h: 100,
        failed24h: 0,
        avgDurationMs24h: 0,
        trend7d: buildEmptyTrend7d(),
        providerBreakdown: [],
      }
    }
    const ph = allowedConnectorIds.map(() => '?').join(',')
    connFilterSql = `WHERE id IN (${ph})`
    dlvFilterSql = `AND connector_id IN (${ph})`
    connParams.push(...allowedConnectorIds)
    dlvParams.push(...allowedConnectorIds)
  }

  const connStats = db
    .prepare(
      `SELECT COUNT(*) AS total, SUM(CASE WHEN enabled = 1 THEN 1 ELSE 0 END) AS active
       FROM connectors ${connFilterSql}`,
    )
    .get(...connParams) as { total: number; active: number | null }

  const since24h = new Date(Date.now() - 24 * 3600_000).toISOString()
  const stats24h = db
    .prepare(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN status IN ('success', 'skipped', 'aggregated', 'suppressed') THEN 1 ELSE 0 END) AS ok_cnt,
         SUM(CASE WHEN status IN ('failed', 'rejected', 'partial') THEN 1 ELSE 0 END) AS fail_cnt,
         AVG(duration_ms) AS avg_ms
       FROM deliveries
       WHERE created_at >= ? ${dlvFilterSql}`,
    )
    .get(since24h, ...dlvParams) as {
    total: number
    ok_cnt: number | null
    fail_cnt: number | null
    avg_ms: number | null
  }

  const since7d = new Date(Date.now() - 6 * 24 * 3600_000)
  since7d.setHours(0, 0, 0, 0)
  const rows7d = db
    .prepare(
      `SELECT substr(created_at, 1, 10) AS day, status
       FROM deliveries
       WHERE created_at >= ? ${dlvFilterSql}`,
    )
    .all(since7d.toISOString(), ...dlvParams) as Array<{
    day: string
    status: string
  }>

  const trendMap = new Map<string, { total: number; success: number; failed: number }>()
  for (const d of buildEmptyTrend7d()) {
    trendMap.set(d.date, { total: 0, success: 0, failed: 0 })
  }
  for (const r of rows7d) {
    const entry = trendMap.get(r.day)
    if (!entry) continue
    entry.total += 1
    if (r.status === 'failed' || r.status === 'rejected' || r.status === 'partial') {
      entry.failed += 1
    } else {
      entry.success += 1
    }
  }

  const providerRows = db
    .prepare(
      `SELECT
         provider,
         COUNT(*) AS total,
         SUM(CASE WHEN status IN ('failed', 'rejected', 'partial') THEN 1 ELSE 0 END) AS failed
       FROM deliveries
       WHERE created_at >= ? ${dlvFilterSql}
       GROUP BY provider
       ORDER BY total DESC`,
    )
    .all(since7d.toISOString(), ...dlvParams) as Array<{
    provider: ProviderType
    total: number
    failed: number | null
  }>

  const total24h = stats24h.total
  const ok24h = stats24h.ok_cnt ?? 0
  const successRate24h =
    total24h > 0 ? Math.round((ok24h / total24h) * 1000) / 10 : 100

  return {
    activeConnectors: connStats.active ?? 0,
    totalConnectors: connStats.total,
    deliveries24h: total24h,
    successRate24h,
    failed24h: stats24h.fail_cnt ?? 0,
    avgDurationMs24h: Math.round(stats24h.avg_ms ?? 0),
    trend7d: Array.from(trendMap.entries()).map(([date, v]) => ({
      date,
      ...v,
    })),
    providerBreakdown: providerRows.map((p) => ({
      provider: p.provider,
      total: p.total,
      failed: p.failed ?? 0,
    })),
  }
}

function buildEmptyTrend7d(): Array<{
  date: string
  total: number
  success: number
  failed: number
}> {
  const out: Array<{ date: string; total: number; success: number; failed: number }> = []
  for (let i = 6; i >= 0; i--) {
    const d = new Date()
    d.setDate(d.getDate() - i)
    out.push({
      date: d.toISOString().slice(0, 10),
      total: 0,
      success: 0,
      failed: 0,
    })
  }
  return out
}

function csvEscape(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`
  }
  return value
}

export function buildDeliveriesCsv(items: Array<DeliveryRecord>): string {
  const header = [
    'ID',
    '时间',
    '连接器',
    '来源平台',
    '事件类型',
    '状态',
    'HTTP状态',
    '验签',
    '耗时(ms)',
    '标题',
    '命中规则',
    '错误信息',
  ]
  const lines = [header.map(csvEscape).join(',')]
  for (const d of items) {
    lines.push(
      [
        d.id,
        d.createdAt,
        d.connectorName,
        d.provider,
        d.eventType,
        d.status,
        String(d.httpStatus),
        d.signatureValid ? '通过' : '拒绝',
        String(d.durationMs),
        d.normalized?.title ?? '',
        d.matchedRuleNames.join(' / '),
        d.errorMessage ?? '',
      ]
        .map(csvEscape)
        .join(','),
    )
  }
  // UTF-8 BOM for Excel compatibility
  return `\uFEFF${lines.join('\r\n')}`
}

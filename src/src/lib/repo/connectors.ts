import crypto from 'node:crypto'
import { getDb } from '#/lib/db'
import { generateSecret, maskSecret } from '#/lib/signature'
import type {
  AuthUser,
  ConnectorDto,
  ConnectorRecord,
  DeliveryStatus,
  GenericFieldMapping,
  ProviderType,
} from '#/lib/types'

interface ConnectorRow {
  id: string
  name: string
  slug: string
  provider: string
  description: string
  enabled: number
  secret: string
  field_mapping_json: string
  owner_user_id: number
  owner_name: string
  allowed_user_ids_json: string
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

function rowToRecord(row: ConnectorRow): ConnectorRecord {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    provider: row.provider as ProviderType,
    description: row.description,
    enabled: row.enabled === 1,
    secret: row.secret,
    fieldMapping: parseJson<GenericFieldMapping>(row.field_mapping_json, {}),
    ownerUserId: row.owner_user_id,
    ownerName: row.owner_name,
    allowedUserIds: parseJson<Array<number>>(row.allowed_user_ids_json, []),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export function canAccessConnector(
  connector: ConnectorRecord,
  user: AuthUser,
): boolean {
  if (user.isAdmin) return true
  if (connector.ownerUserId === user.userid) return true
  if (connector.allowedUserIds.includes(user.userid)) return true
  // 普通成员默认可只读查看无限制的连接器（allowedUserIds 为空）
  return connector.allowedUserIds.length === 0
}

export function enrichConnectorDto(
  record: ConnectorRecord,
  includeSecret = false,
): ConnectorDto {
  const db = getDb()
  const ruleRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM routing_rules WHERE connector_id = ?')
    .get(record.id) as { cnt: number }

  const since24h = new Date(Date.now() - 24 * 3600_000).toISOString()
  const statsRow = db
    .prepare(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN status IN ('failed', 'rejected', 'partial') THEN 1 ELSE 0 END) AS failed
       FROM deliveries
       WHERE connector_id = ? AND created_at >= ?`,
    )
    .get(record.id, since24h) as { total: number; failed: number | null }

  const lastRow = db
    .prepare(
      `SELECT status, created_at FROM deliveries
       WHERE connector_id = ?
       ORDER BY created_at DESC LIMIT 1`,
    )
    .get(record.id) as { status: DeliveryStatus; created_at: string } | undefined

  const dto: ConnectorDto = {
    id: record.id,
    name: record.name,
    slug: record.slug,
    provider: record.provider,
    description: record.description,
    enabled: record.enabled,
    hasSecret: Boolean(record.secret.trim()),
    secretMasked: maskSecret(record.secret),
    fieldMapping: record.fieldMapping,
    ownerUserId: record.ownerUserId,
    ownerName: record.ownerName,
    allowedUserIds: record.allowedUserIds,
    ruleCount: ruleRow.cnt,
    lastDeliveryAt: lastRow?.created_at ?? null,
    lastDeliveryStatus: lastRow?.status ?? null,
    deliveries24h: statsRow.total,
    failed24h: statsRow.failed ?? 0,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  }

  if (includeSecret) {
    dto.secret = record.secret
  }
  return dto
}

export function listConnectors(user: AuthUser): Array<ConnectorDto> {
  const db = getDb()
  const rows = db
    .prepare('SELECT * FROM connectors ORDER BY updated_at DESC')
    .all() as Array<ConnectorRow>
  return rows
    .map(rowToRecord)
    .filter((c) => canAccessConnector(c, user))
    .map((c) => enrichConnectorDto(c, false))
}

export function getConnectorById(id: string): ConnectorRecord | null {
  const db = getDb()
  const row = db
    .prepare('SELECT * FROM connectors WHERE id = ?')
    .get(id) as ConnectorRow | undefined
  return row ? rowToRecord(row) : null
}

export function getConnectorBySlug(slug: string): ConnectorRecord | null {
  const db = getDb()
  const row = db
    .prepare('SELECT * FROM connectors WHERE slug = ?')
    .get(slug) as ConnectorRow | undefined
  return row ? rowToRecord(row) : null
}

function slugify(input: string, provider: ProviderType): string {
  const base = input
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 32)
  const suffix = crypto.randomBytes(3).toString('hex')
  return base ? `${base}-${suffix}` : `${provider}-${suffix}`
}

export function createConnector(input: {
  name: string
  slug?: string
  provider: ProviderType
  description?: string
  enabled?: boolean
  secret?: string
  fieldMapping?: GenericFieldMapping
  allowedUserIds?: Array<number>
  owner: AuthUser
}): ConnectorRecord {
  const db = getDb()
  const id = `conn_${crypto.randomBytes(6).toString('hex')}`
  const now = new Date().toISOString()

  let slug = (input.slug ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
  if (!slug) {
    slug = slugify(input.name, input.provider)
  }
  if (getConnectorBySlug(slug)) {
    slug = `${slug}-${crypto.randomBytes(2).toString('hex')}`
  }

  const secret =
    input.secret !== undefined ? input.secret.trim() : generateSecret(20)

  db.prepare(
    `INSERT INTO connectors (
      id, name, slug, provider, description, enabled, secret,
      field_mapping_json, owner_user_id, owner_name, allowed_user_ids_json,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.name.trim(),
    slug,
    input.provider,
    (input.description ?? '').trim(),
    input.enabled === false ? 0 : 1,
    secret,
    JSON.stringify(input.fieldMapping ?? {}),
    input.owner.userid,
    input.owner.nickname,
    JSON.stringify(input.allowedUserIds ?? []),
    now,
    now,
  )

  return getConnectorById(id)!
}

export function updateConnector(
  id: string,
  patch: {
    name?: string
    description?: string
    enabled?: boolean
    secret?: string
    fieldMapping?: GenericFieldMapping
    allowedUserIds?: Array<number>
  },
): ConnectorRecord | null {
  const existing = getConnectorById(id)
  if (!existing) return null

  const now = new Date().toISOString()
  const db = getDb()
  db.prepare(
    `UPDATE connectors SET
      name = ?,
      description = ?,
      enabled = ?,
      secret = ?,
      field_mapping_json = ?,
      allowed_user_ids_json = ?,
      updated_at = ?
     WHERE id = ?`,
  ).run(
    patch.name !== undefined ? patch.name.trim() : existing.name,
    patch.description !== undefined
      ? patch.description.trim()
      : existing.description,
    patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : existing.enabled ? 1 : 0,
    patch.secret !== undefined ? patch.secret.trim() : existing.secret,
    JSON.stringify(patch.fieldMapping ?? existing.fieldMapping),
    JSON.stringify(patch.allowedUserIds ?? existing.allowedUserIds),
    now,
    id,
  )

  return getConnectorById(id)
}

export function rotateConnectorSecret(id: string): ConnectorRecord | null {
  const newSecret = generateSecret(20)
  return updateConnector(id, { secret: newSecret })
}

export function deleteConnector(id: string): boolean {
  const db = getDb()
  const info = db.prepare('DELETE FROM connectors WHERE id = ?').run(id)
  return info.changes > 0
}

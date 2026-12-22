import crypto from 'node:crypto'

interface TokenEntry {
  connectorId?: string
  status?: string
  q?: string
  allowedConnectorIds: Array<string> | null
  expiresAt: number
}

const KEY = Symbol.for('webhook-hub.download-tokens')

function store(): Map<string, TokenEntry> {
  const g = globalThis as unknown as Record<
    symbol,
    Map<string, TokenEntry> | undefined
  >
  return (g[KEY] ??= new Map())
}

export function createDownloadToken(
  params: Omit<TokenEntry, 'expiresAt'>,
  ttlMs = 60_000,
): string {
  const s = store()
  const now = Date.now()
  for (const [k, v] of s) {
    if (v.expiresAt <= now) s.delete(k)
  }
  const token = crypto.randomBytes(18).toString('base64url')
  s.set(token, { ...params, expiresAt: now + ttlMs })
  return token
}

export function consumeDownloadToken(token: string): TokenEntry | null {
  const s = store()
  const entry = s.get(token)
  if (!entry) return null
  s.delete(token)
  if (entry.expiresAt <= Date.now()) return null
  return entry
}

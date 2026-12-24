import crypto from 'node:crypto'
import type { ProviderType } from '#/lib/types'

export interface SignatureVerifyResult {
  valid: boolean
  reason?: string
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8')
  const bufB = Buffer.from(b, 'utf8')
  if (bufA.length !== bufB.length) return false
  return crypto.timingSafeEqual(bufA, bufB)
}

export function computeHmacSha256Hex(rawBody: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex')
}

export function computeHmacSha1Hex(rawBody: string, secret: string): string {
  return crypto.createHmac('sha1', secret).update(rawBody, 'utf8').digest('hex')
}

function getHeader(
  headers: Record<string, string>,
  name: string,
): string | undefined {
  const lower = name.toLowerCase()
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) return v.trim()
  }
  return undefined
}

/**
 * 严格验签：连接器配置了 secret 时，必须与平台对应的签名或 Token 头完全匹配。
 */
export function verifyWebhookSignature(params: {
  provider: ProviderType
  secret: string
  rawBody: string
  headers: Record<string, string>
  queryToken?: string | null
}): SignatureVerifyResult {
  const secret = params.secret.trim()
  if (!secret) {
    return { valid: true }
  }

  const { provider, rawBody, headers, queryToken } = params
  const expectedHex = computeHmacSha256Hex(rawBody, secret)
  const expectedSha1Hex = computeHmacSha1Hex(rawBody, secret)
  const expectedPrefixed = `sha256=${expectedHex}`

  if (provider === 'github') {
    const sig = getHeader(headers, 'x-hub-signature-256')
    if (!sig) {
      return { valid: false, reason: '缺少 X-Hub-Signature-256 签名头' }
    }
    if (!timingSafeEqualStr(sig.toLowerCase(), expectedPrefixed.toLowerCase())) {
      return { valid: false, reason: 'X-Hub-Signature-256 签名校验失败' }
    }
    return { valid: true }
  }

  if (provider === 'gitlab') {
    const token = getHeader(headers, 'x-gitlab-token')
    if (!token) {
      return { valid: false, reason: '缺少 X-Gitlab-Token 请求头' }
    }
    if (!timingSafeEqualStr(token, secret)) {
      return { valid: false, reason: 'X-Gitlab-Token 校验失败' }
    }
    return { valid: true }
  }

  if (provider === 'gitea') {
    const sig = getHeader(headers, 'x-gitea-signature')
    if (!sig) {
      return { valid: false, reason: '缺少 X-Gitea-Signature 签名头' }
    }
    const normalized = sig.toLowerCase().replace(/^sha256=/, '')
    if (!timingSafeEqualStr(normalized, expectedHex.toLowerCase())) {
      return { valid: false, reason: 'X-Gitea-Signature 签名校验失败' }
    }
    return { valid: true }
  }

  if (provider === 'sentry') {
    const sentrySig = getHeader(headers, 'sentry-hook-signature')
    if (sentrySig) {
      const normalized = sentrySig.toLowerCase().replace(/^sha256=/, '')
      if (timingSafeEqualStr(normalized, expectedHex.toLowerCase())) {
        return { valid: true }
      }
      return { valid: false, reason: 'Sentry-Hook-Signature 签名校验失败' }
    }
    const token = getHeader(headers, 'x-webhook-secret')
    if (token && timingSafeEqualStr(token, secret)) {
      return { valid: true }
    }
    const sig256 = getHeader(headers, 'x-signature-256')
    if (sig256) {
      const normalized = sig256.toLowerCase().replace(/^sha256=/, '')
      if (timingSafeEqualStr(normalized, expectedHex.toLowerCase())) {
        return { valid: true }
      }
    }
    return {
      valid: false,
      reason: '缺少或无效的 Sentry-Hook-Signature / X-Webhook-Secret',
    }
  }

  if (provider === 'prometheus') {
    const token = getHeader(headers, 'x-webhook-secret')
    if (token && timingSafeEqualStr(token, secret)) {
      return { valid: true }
    }
    const auth = getHeader(headers, 'authorization')
    if (auth) {
      const m = /^Bearer\s+(\S+)$/i.exec(auth)
      if (m && timingSafeEqualStr(m[1], secret)) {
        return { valid: true }
      }
    }
    const sig256 = getHeader(headers, 'x-signature-256')
    if (sig256) {
      const normalized = sig256.toLowerCase().replace(/^sha256=/, '')
      if (timingSafeEqualStr(normalized, expectedHex.toLowerCase())) {
        return { valid: true }
      }
    }
    return {
      valid: false,
      reason: '缺少或无效的 X-Webhook-Secret / Authorization 凭据',
    }
  }

  if (provider === 'jenkins') {
    const jToken = getHeader(headers, 'x-jenkins-token')
    if (jToken) {
      return timingSafeEqualStr(jToken, secret)
        ? { valid: true }
        : { valid: false, reason: 'X-Jenkins-Token 校验失败' }
    }
    const wToken = getHeader(headers, 'x-webhook-secret')
    if (wToken) {
      return timingSafeEqualStr(wToken, secret)
        ? { valid: true }
        : { valid: false, reason: 'X-Webhook-Secret 校验失败' }
    }
    const sig256 = getHeader(headers, 'x-signature-256')
    if (sig256) {
      const normalized = sig256.toLowerCase().replace(/^sha256=/, '')
      return timingSafeEqualStr(normalized, expectedHex.toLowerCase())
        ? { valid: true }
        : { valid: false, reason: 'X-Signature-256 签名校验失败' }
    }
    return {
      valid: false,
      reason: '缺少 X-Jenkins-Token / X-Webhook-Secret / X-Signature-256',
    }
  }

  if (provider === 'yunxiao') {
    const yToken = getHeader(headers, 'x-yunxiao-token')
    if (yToken) {
      return timingSafeEqualStr(yToken, secret)
        ? { valid: true }
        : { valid: false, reason: 'X-Yunxiao-Token 校验失败' }
    }
    const codingSig = getHeader(headers, 'x-coding-signature')
    if (codingSig) {
      const lower = codingSig.toLowerCase()
      if (lower.startsWith('sha1=')) {
        return timingSafeEqualStr(lower.slice(5), expectedSha1Hex.toLowerCase())
          ? { valid: true }
          : { valid: false, reason: 'X-Coding-Signature (SHA1) 签名校验失败' }
      }
      const norm = lower.replace(/^sha256=/, '')
      if (
        timingSafeEqualStr(norm, expectedHex.toLowerCase()) ||
        timingSafeEqualStr(norm, expectedSha1Hex.toLowerCase())
      ) {
        return { valid: true }
      }
      return { valid: false, reason: 'X-Coding-Signature 签名校验失败' }
    }
    const wToken = getHeader(headers, 'x-webhook-secret')
    if (wToken) {
      return timingSafeEqualStr(wToken, secret)
        ? { valid: true }
        : { valid: false, reason: 'X-Webhook-Secret 校验失败' }
    }
    return {
      valid: false,
      reason: '缺少 X-Yunxiao-Token / X-Coding-Signature / X-Webhook-Secret',
    }
  }

  if (provider === 'aliyun_cms') {
    const wToken = getHeader(headers, 'x-webhook-secret')
    if (wToken) {
      return timingSafeEqualStr(wToken, secret)
        ? { valid: true }
        : { valid: false, reason: 'X-Webhook-Secret 校验失败' }
    }
    const sig256 = getHeader(headers, 'x-signature-256')
    if (sig256) {
      const normalized = sig256.toLowerCase().replace(/^sha256=/, '')
      return timingSafeEqualStr(normalized, expectedHex.toLowerCase())
        ? { valid: true }
        : { valid: false, reason: 'X-Signature-256 签名校验失败' }
    }
    if (queryToken?.trim()) {
      return timingSafeEqualStr(queryToken.trim(), secret)
        ? { valid: true }
        : { valid: false, reason: 'URL query token 校验失败' }
    }
    return {
      valid: false,
      reason: '缺少 X-Webhook-Secret 或 URL ?token= 凭据',
    }
  }

  if (provider === 'tencent_monitor') {
    const wToken = getHeader(headers, 'x-webhook-secret')
    if (wToken) {
      return timingSafeEqualStr(wToken, secret)
        ? { valid: true }
        : { valid: false, reason: 'X-Webhook-Secret 校验失败' }
    }
    const sig256 = getHeader(headers, 'x-signature-256')
    if (sig256) {
      const normalized = sig256.toLowerCase().replace(/^sha256=/, '')
      return timingSafeEqualStr(normalized, expectedHex.toLowerCase())
        ? { valid: true }
        : { valid: false, reason: 'X-Signature-256 签名校验失败' }
    }
    if (queryToken?.trim()) {
      return timingSafeEqualStr(queryToken.trim(), secret)
        ? { valid: true }
        : { valid: false, reason: 'URL query token 校验失败' }
    }
    return {
      valid: false,
      reason: '缺少 X-Webhook-Secret / X-Signature-256 / ?token= 凭据',
    }
  }

  // generic
  const token = getHeader(headers, 'x-webhook-secret')
  if (token) {
    if (timingSafeEqualStr(token, secret)) return { valid: true }
    return { valid: false, reason: 'X-Webhook-Secret 校验失败' }
  }
  const sig256 = getHeader(headers, 'x-signature-256')
  if (sig256) {
    const normalized = sig256.toLowerCase().replace(/^sha256=/, '')
    if (timingSafeEqualStr(normalized, expectedHex.toLowerCase())) {
      return { valid: true }
    }
    return { valid: false, reason: 'X-Signature-256 签名校验失败' }
  }
  return {
    valid: false,
    reason: '缺少 X-Webhook-Secret 或 X-Signature-256 签名头',
  }
}

/** 生成用于测试模拟器的合法签名请求头 */
export function buildSignedHeaders(params: {
  provider: ProviderType
  secret: string
  rawBody: string
  baseHeaders?: Record<string, string>
}): Record<string, string> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    ...(params.baseHeaders ?? {}),
  }
  const secret = params.secret.trim()
  if (!secret) return headers

  const hex = computeHmacSha256Hex(params.rawBody, secret)
  if (params.provider === 'github') {
    headers['X-Hub-Signature-256'] = `sha256=${hex}`
  } else if (params.provider === 'gitlab') {
    headers['X-Gitlab-Token'] = secret
  } else if (params.provider === 'gitea') {
    headers['X-Gitea-Signature'] = hex
  } else if (params.provider === 'sentry') {
    headers['Sentry-Hook-Signature'] = hex
  } else if (params.provider === 'jenkins') {
    headers['X-Jenkins-Token'] = secret
  } else if (params.provider === 'yunxiao') {
    headers['X-Yunxiao-Token'] = secret
  } else {
    headers['X-Webhook-Secret'] = secret
    headers['X-Signature-256'] = `sha256=${hex}`
  }
  return headers
}

const SENSITIVE_HEADER_KEYS = new Set([
  'authorization',
  'x-gitlab-token',
  'x-jenkins-token',
  'x-yunxiao-token',
  'x-webhook-secret',
  'cookie',
  'set-cookie',
  'x-api-key',
])

/** 请求头脱敏快照：绝不在日志里存明文密钥或 Cookie */
export function sanitizeHeaders(
  headers: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(headers)) {
    const lower = k.toLowerCase()
    if (SENSITIVE_HEADER_KEYS.has(lower)) {
      out[lower] = v ? '***REDACTED***' : ''
    } else {
      out[lower] = v.length > 256 ? `${v.slice(0, 256)}...` : v
    }
  }
  return out
}

export function maskSecret(secret: string): string {
  const s = secret.trim()
  if (!s) return ''
  if (s.length <= 8) return '••••••••'
  return `${s.slice(0, 4)}••••••••${s.slice(-4)}`
}

export function generateSecret(bytes = 24): string {
  return `whsec_${crypto.randomBytes(bytes).toString('hex')}`
}

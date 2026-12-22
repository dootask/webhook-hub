import { renderTemplate } from '#/lib/rules-engine'
import type {
  NormalizedEvent,
  OutboundWebhookAction,
  OutboundWebhookHeader,
} from '#/lib/types'

const BLOCKED_HOSTS = new Set([
  '169.254.169.254',
  'metadata.google.internal',
  'metadata.goog',
  '100.100.100.200',
  'metadata.azure.internal',
  '0.0.0.0',
  '::',
  '[::]',
])

export function validateOutboundUrl(rawUrl: string): {
  valid: boolean
  reason?: string
  parsed?: URL
} {
  const trimmed = rawUrl.trim()
  if (!trimmed) {
    return { valid: false, reason: '出站 Webhook URL 不能为空' }
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return { valid: false, reason: '出站 Webhook URL 格式无效' }
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      valid: false,
      reason: `不支持的协议 ${parsed.protocol}，仅允许 http:// 或 https://`,
    }
  }

  const host = parsed.hostname.toLowerCase()
  if (
    BLOCKED_HOSTS.has(host) ||
    host.startsWith('169.254.') ||
    host.endsWith('.metadata.google.internal')
  ) {
    return {
      valid: false,
      reason: `目标地址 ${host} 属于受保护的元数据/保留地址，已拒绝转发`,
    }
  }

  return { valid: true, parsed }
}

/** 脱敏展示 URL（隐藏密码与敏感查询参数） */
export function maskOutboundUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl.trim())
    if (u.username || u.password) {
      u.username = '***'
      u.password = '***'
    }
    for (const key of Array.from(u.searchParams.keys())) {
      if (/token|secret|key|auth|sign|password|pwd/i.test(key)) {
        u.searchParams.set(key, '***')
      }
    }
    return u.toString()
  } catch {
    return rawUrl.slice(0, 120)
  }
}

const SENSITIVE_OUTBOUND_HEADER_RE =
  /authorization|token|secret|api[-_]?key|cookie|password|signature/i

/** 对自定义出站请求头进行脱敏，确保日志快照绝不泄露明文凭据 */
export function sanitizeOutboundHeaders(
  headers: Array<OutboundWebhookHeader>,
): Record<string, string> {
  const out: Record<string, string> = {}
  for (const h of headers) {
    const k = h.key.trim()
    if (!k) continue
    if (SENSITIVE_OUTBOUND_HEADER_RE.test(k)) {
      out[k] = h.value ? '***REDACTED***' : ''
    } else {
      out[k] = h.value
    }
  }
  return out
}

export function renderOutboundBody(params: {
  template: string
  normalized: NormalizedEvent
  rawPayload: unknown
  connectorName: string
}): string {
  const trimmed = params.template.trim()
  if (!trimmed) {
    return JSON.stringify(
      {
        connector: params.connectorName,
        ...params.normalized,
      },
      null,
      2,
    )
  }

  const enriched: NormalizedEvent = {
    ...params.normalized,
    extra: {
      ...params.normalized.extra,
      connector: params.connectorName,
    },
  }

  // 支持 {{connector}} 与 {{timestamp}} 以及所有标准字段 / {{raw.xxx}}
  const preReplaced = trimmed
    .replace(/\{\{\s*connector\s*\}\}/g, params.connectorName)
    .replace(/\{\{\s*timestamp\s*\}\}/g, params.normalized.timestamp)

  return renderTemplate(preReplaced, enriched, params.rawPayload)
}

export interface OutboundExecutionResult {
  ok: boolean
  httpStatus: number | null
  attempts: number
  durationMs: number
  responseSnippet: string
  targetUrlMasked: string
  sanitizedHeaders: Record<string, string>
  error?: string
}

const RETRY_DELAYS_MS = [300, 900, 2100]

function defaultSleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599)
}

export async function executeOutboundWebhook(params: {
  action: OutboundWebhookAction
  normalized: NormalizedEvent
  rawPayload: unknown
  connectorName: string
  fetchFn?: typeof fetch
  sleepFn?: (ms: number) => Promise<void>
}): Promise<OutboundExecutionResult> {
  const startedAt = Date.now()
  const { action } = params
  const targetUrlMasked = maskOutboundUrl(action.url)
  const sanitizedHeaders = sanitizeOutboundHeaders(action.headers ?? [])

  const urlCheck = validateOutboundUrl(action.url)
  if (!urlCheck.valid) {
    return {
      ok: false,
      httpStatus: null,
      attempts: 0,
      durationMs: Date.now() - startedAt,
      responseSnippet: '',
      targetUrlMasked,
      sanitizedHeaders,
      error: urlCheck.reason || '非法出站 URL',
    }
  }

  const method = action.method === 'PUT' ? 'PUT' : 'POST'
  const timeoutMs = Math.max(
    1000,
    Math.min(15000, Number(action.timeoutMs) || 5000),
  )
  const maxRetries = Math.max(0, Math.min(3, Math.round(Number(action.maxRetries) || 0)))
  const fetchImpl = params.fetchFn ?? fetch
  const sleepImpl = params.sleepFn ?? defaultSleep

  const reqHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'DooTask-Webhook-Hub/0.2.0',
  }
  for (const h of action.headers ?? []) {
    const k = h.key.trim()
    if (k) reqHeaders[k] = h.value
  }

  const body = renderOutboundBody({
    template: action.bodyTemplate ?? '',
    normalized: params.normalized,
    rawPayload: params.rawPayload,
    connectorName: params.connectorName,
  })

  let lastStatus: number | null = null
  let lastSnippet = ''
  let lastError: string | undefined

  for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const res = await fetchImpl(action.url.trim(), {
        method,
        headers: reqHeaders,
        body,
        signal: controller.signal,
      })
      clearTimeout(timer)
      lastStatus = res.status
      const rawText = await res.text().catch(() => '')
      lastSnippet = rawText.slice(0, 300)

      if (res.ok) {
        return {
          ok: true,
          httpStatus: res.status,
          attempts: attempt,
          durationMs: Date.now() - startedAt,
          responseSnippet: lastSnippet,
          targetUrlMasked,
          sanitizedHeaders,
        }
      }

      lastError = `HTTP ${res.status}${lastSnippet ? `: ${lastSnippet.slice(0, 100)}` : ''}`
      // 仅对 429 和 5xx 重试；4xx（除 429）立即结束不重试
      if (!isRetryableStatus(res.status) || attempt > maxRetries) {
        return {
          ok: false,
          httpStatus: res.status,
          attempts: attempt,
          durationMs: Date.now() - startedAt,
          responseSnippet: lastSnippet,
          targetUrlMasked,
          sanitizedHeaders,
          error: lastError,
        }
      }
    } catch (err) {
      clearTimeout(timer)
      const msg = (err as Error)?.name === 'AbortError'
        ? `请求超时 (${timeoutMs}ms)`
        : (err as Error)?.message || '网络请求失败'
      lastError = msg
      lastStatus = null
      if (attempt > maxRetries) {
        return {
          ok: false,
          httpStatus: null,
          attempts: attempt,
          durationMs: Date.now() - startedAt,
          responseSnippet: lastSnippet,
          targetUrlMasked,
          sanitizedHeaders,
          error: lastError,
        }
      }
    }

    const backoff = RETRY_DELAYS_MS[attempt - 1] ?? 2100
    await sleepImpl(backoff)
  }

  return {
    ok: false,
    httpStatus: lastStatus,
    attempts: maxRetries + 1,
    durationMs: Date.now() - startedAt,
    responseSnippet: lastSnippet,
    targetUrlMasked,
    sanitizedHeaders,
    error: lastError || '出站转发失败',
  }
}

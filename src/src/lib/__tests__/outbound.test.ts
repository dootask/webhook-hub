import { beforeEach, describe, expect, it } from 'vitest'
import { resetDbForTesting } from '#/lib/db'
import { processWebhookIngest } from '#/lib/ingest'
import {
  executeOutboundWebhook,
  maskOutboundUrl,
  renderOutboundBody,
  sanitizeOutboundHeaders,
  validateOutboundUrl,
} from '#/lib/outbound'
import { createConnector } from '#/lib/repo/connectors'
import { createRule } from '#/lib/repo/rules'
import type { NormalizedEvent, OutboundWebhookAction } from '#/lib/types'

const sampleEvent: NormalizedEvent = {
  provider: 'github',
  event: 'push',
  title: 'fix: memory leak',
  summary: '1 commit pushed to main',
  actor: 'kuaifan',
  repo: 'dootask/core',
  branch: 'main',
  severity: 'info',
  status: 'pushed',
  url: 'https://github.com/dootask/core',
  timestamp: '2026-06-15T10:00:00.000Z',
  extra: {},
}

describe('outbound HTTP webhook forwarding', () => {
  beforeEach(() => {
    resetDbForTesting()
  })

  it('validates outbound URLs and blocks SSRF metadata endpoints and invalid protocols', () => {
    expect(validateOutboundUrl('https://hooks.example.com/v1/events').valid).toBe(true)
    expect(validateOutboundUrl('http://internal-ci.local:8080/hook').valid).toBe(true)
    expect(validateOutboundUrl('ftp://example.com/file').valid).toBe(false)
    expect(validateOutboundUrl('file:///etc/passwd').valid).toBe(false)
    expect(validateOutboundUrl('http://169.254.169.254/latest/meta-data/').valid).toBe(false)
    expect(validateOutboundUrl('http://metadata.google.internal/computeMetadata/v1/').valid).toBe(false)
    expect(validateOutboundUrl('http://100.100.100.200/latest/meta-data/').valid).toBe(false)
    expect(validateOutboundUrl('http://0.0.0.0:3000/').valid).toBe(false)
  })

  it('sanitizes sensitive headers and masks URL secrets', () => {
    const sanitized = sanitizeOutboundHeaders([
      { key: 'Authorization', value: 'Bearer secret-token' },
      { key: 'X-Api-Key', value: 'k_12345' },
      { key: 'X-Source', value: 'dootask' },
    ])
    expect(sanitized.Authorization).toBe('***REDACTED***')
    expect(sanitized['X-Api-Key']).toBe('***REDACTED***')
    expect(sanitized['X-Source']).toBe('dootask')

    expect(
      maskOutboundUrl('https://user:pass@hooks.example.com/cb?token=abc&env=prod'),
    ).toBe('https://***:***@hooks.example.com/cb?token=***&env=prod')
  })

  it('renders custom JSON body templates and defaults to normalized JSON when empty', () => {
    const defaultBody = JSON.parse(
      renderOutboundBody({
        template: '',
        normalized: sampleEvent,
        rawPayload: {},
        connectorName: 'GitHub Main',
      }),
    )
    expect(defaultBody.connector).toBe('GitHub Main')
    expect(defaultBody.repo).toBe('dootask/core')

    const custom = renderOutboundBody({
      template: '{"conn":"{{connector}}","title":"{{title}}","ts":"{{timestamp}}"}',
      normalized: sampleEvent,
      rawPayload: {},
      connectorName: 'GitHub Main',
    })
    expect(JSON.parse(custom)).toEqual({
      conn: 'GitHub Main',
      title: 'fix: memory leak',
      ts: '2026-06-15T10:00:00.000Z',
    })
  })

  it('retries on HTTP 5xx/429 with exponential backoff and does not retry on HTTP 400', async () => {
    const baseAction: OutboundWebhookAction = {
      type: 'outbound_webhook',
      enabled: true,
      url: 'https://hooks.example.com/notify',
      method: 'POST',
      headers: [{ key: 'Authorization', value: 'Bearer top-secret' }],
      bodyTemplate: '',
      timeoutMs: 3000,
      maxRetries: 2,
    }

    // 503 -> 429 -> 200 (succeeds on 3rd attempt)
    const delays: Array<number> = []
    let calls = 0
    const resRetry = await executeOutboundWebhook({
      action: baseAction,
      normalized: sampleEvent,
      rawPayload: {},
      connectorName: 'GH',
      sleepFn: async (ms) => {
        delays.push(ms)
      },
      fetchFn: (async () => {
        calls += 1
        if (calls === 1) return new Response('unavailable', { status: 503 })
        if (calls === 2) return new Response('rate limited', { status: 429 })
        return new Response('{"accepted":true}', { status: 200 })
      }) as typeof fetch,
    })

    expect(resRetry.ok).toBe(true)
    expect(resRetry.httpStatus).toBe(200)
    expect(resRetry.attempts).toBe(3)
    expect(delays).toEqual([300, 900])
    expect(resRetry.responseSnippet).toContain('accepted')

    // 400 Bad Request -> no retries
    let badCalls = 0
    const res400 = await executeOutboundWebhook({
      action: baseAction,
      normalized: sampleEvent,
      rawPayload: {},
      connectorName: 'GH',
      sleepFn: async () => {},
      fetchFn: (async () => {
        badCalls += 1
        return new Response('bad payload', { status: 400 })
      }) as typeof fetch,
    })

    expect(res400.ok).toBe(false)
    expect(res400.httpStatus).toBe(400)
    expect(res400.attempts).toBe(1)
    expect(badCalls).toBe(1)
  })

  it('executes Action C outbound webhook inside ingest pipeline and logs sanitized details', async () => {
    const conn = createConnector({
      name: 'Generic Outbound',
      slug: 'generic-out',
      provider: 'generic',
      secret: '',
      owner: { userid: 1, nickname: 'Admin', isAdmin: true },
    })

    createRule({
      connectorId: conn.id,
      name: 'Forward to CI',
      conditions: { eventTypes: [], fieldConditions: [] },
      actions: [
        {
          type: 'outbound_webhook',
          enabled: true,
          url: 'https://ci.example.com/trigger?token=xyz',
          method: 'PUT',
          headers: [{ key: 'X-Webhook-Secret', value: 'shhh' }],
          bodyTemplate: '{"event":"{{event}}","title":"{{title}}"}',
          timeoutMs: 3000,
          maxRetries: 1,
        },
      ],
    })

    let receivedMethod = ''
    let receivedBody = ''
    const res = await processWebhookIngest({
      connector: conn,
      rawBody: JSON.stringify({ event: 'deploy', title: 'v0.2.0 ready' }),
      headers: {},
      sleepFn: async () => {},
      fetchFn: (async (_url: unknown, init?: RequestInit) => {
        receivedMethod = String(init?.method ?? '')
        receivedBody = String(init?.body ?? '')
        return new Response('{"queued":true}', { status: 202 })
      }) as typeof fetch,
    })

    expect(res.delivery.status).toBe('success')
    expect(receivedMethod).toBe('PUT')
    expect(JSON.parse(receivedBody)).toEqual({
      event: 'deploy',
      title: 'v0.2.0 ready',
    })
    const act = res.delivery.actionResults[0]
    expect(act.actionType).toBe('outbound_webhook')
    expect(act.targetLabel).toBe('https://ci.example.com/trigger?token=***')
    expect(act.detail?.httpStatus).toBe(202)
    expect(act.detail?.attempts).toBe(1)
    expect(
      (act.detail?.sanitizedHeaders as Record<string, string>)['X-Webhook-Secret'],
    ).toBe('***REDACTED***')
  })
})

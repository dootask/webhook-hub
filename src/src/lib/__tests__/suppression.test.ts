import { beforeEach, describe, expect, it } from 'vitest'
import { resetDbForTesting } from '#/lib/db'
import { setServerMocksForTesting } from '#/lib/dootask-server'
import { processWebhookIngest } from '#/lib/ingest'
import { createConnector } from '#/lib/repo/connectors'
import { createRule } from '#/lib/repo/rules'
import { buildSignedHeaders } from '#/lib/signature'
import { isInQuietHours } from '#/lib/suppression'

function dateAt(h: number, m: number): Date {
  const d = new Date(2026, 5, 15, h, m, 0, 0)
  return d
}

describe('quiet hours & alert deduplication', () => {
  beforeEach(() => {
    resetDbForTesting()
    setServerMocksForTesting({
      messageSender: async () => ({ ok: true }),
      taskCreator: async () => ({ ok: true, taskId: 1 }),
    })
  })

  it('evaluates overnight quiet hours (23:00-08:00) accurately', () => {
    expect(isInQuietHours('23:00', '08:00', dateAt(23, 0))).toBe(true)
    expect(isInQuietHours('23:00', '08:00', dateAt(23, 45))).toBe(true)
    expect(isInQuietHours('23:00', '08:00', dateAt(3, 15))).toBe(true)
    expect(isInQuietHours('23:00', '08:00', dateAt(7, 59))).toBe(true)
    expect(isInQuietHours('23:00', '08:00', dateAt(8, 0))).toBe(false)
    expect(isInQuietHours('23:00', '08:00', dateAt(15, 30))).toBe(false)
  })

  it('evaluates daytime quiet hours (12:00-14:00) accurately', () => {
    expect(isInQuietHours('12:00', '14:00', dateAt(11, 59))).toBe(false)
    expect(isInQuietHours('12:00', '14:00', dateAt(12, 0))).toBe(true)
    expect(isInQuietHours('12:00', '14:00', dateAt(13, 30))).toBe(true)
    expect(isInQuietHours('12:00', '14:00', dateAt(14, 0))).toBe(false)
  })

  it('suppresses non-critical events in quiet hours, allows critical bypass, and allows manual replay', async () => {
    const conn = createConnector({
      name: 'Prom Quiet',
      slug: 'prom-quiet',
      provider: 'prometheus',
      secret: '',
      owner: { userid: 1, nickname: 'Admin', isAdmin: true },
    })

    createRule({
      connectorId: conn.id,
      name: 'Quiet Rule',
      conditions: { eventTypes: ['firing'], fieldConditions: [] },
      actions: [
        {
          type: 'dootask_message',
          enabled: true,
          targetType: 'user',
          targetUserIds: [1],
          targetDialogId: null,
          titleTemplate: '**{{title}}**',
          bodyTemplate: '{{summary}}',
        },
      ],
      quietHoursEnabled: true,
      quietHoursStart: '23:00',
      quietHoursEnd: '08:00',
      quietBypassCritical: true,
    })

    const warnPayload = JSON.stringify({
      status: 'firing',
      groupLabels: { alertname: 'HighMem' },
      commonLabels: { severity: 'warning' },
      alerts: [{ status: 'firing', labels: { severity: 'warning' } }],
    })

    // 02:00 warning -> suppressed
    const suppressedRes = await processWebhookIngest({
      connector: conn,
      rawBody: warnPayload,
      headers: {},
      now: dateAt(2, 0),
    })
    expect(suppressedRes.delivery.status).toBe('suppressed')
    expect(suppressedRes.delivery.actionResults[0]?.actionType).toBe('suppression')

    // 02:00 critical -> bypasses quiet hours
    const critPayload = JSON.stringify({
      status: 'firing',
      groupLabels: { alertname: 'DiskFull' },
      commonLabels: { severity: 'critical' },
      alerts: [{ status: 'firing', labels: { severity: 'critical' } }],
    })
    const critRes = await processWebhookIngest({
      connector: conn,
      rawBody: critPayload,
      headers: {},
      now: dateAt(2, 0),
    })
    expect(critRes.delivery.status).toBe('success')

    // Manual replay of warning during quiet hours -> bypasses quiet hours
    const replayRes = await processWebhookIngest({
      connector: conn,
      rawBody: warnPayload,
      headers: {},
      replayedFromId: suppressedRes.delivery.id,
      skipSignatureCheck: true,
      now: dateAt(2, 5),
    })
    expect(replayRes.delivery.status).toBe('success')
    expect(replayRes.delivery.actionResults[0]?.message).toContain('手动重放')
  })

  it('deduplicates same fingerprint within window and appends summary note on next cycle', async () => {
    const sentTexts: Array<string> = []
    setServerMocksForTesting({
      messageSender: async ({ text }) => {
        sentTexts.push(text)
        return { ok: true }
      },
    })

    const conn = createConnector({
      name: 'Sentry Dedup',
      slug: 'sentry-dedup',
      provider: 'sentry',
      secret: 'whsec_dedup',
      owner: { userid: 1, nickname: 'Admin', isAdmin: true },
    })

    createRule({
      connectorId: conn.id,
      name: 'Dedup 5m Rule',
      conditions: { eventTypes: [], fieldConditions: [] },
      actions: [
        {
          type: 'dootask_message',
          enabled: true,
          targetType: 'user',
          targetUserIds: [1],
          targetDialogId: null,
          titleTemplate: '**{{title}}**',
          bodyTemplate: '{{summary}}',
        },
      ],
      dedupWindowSec: 300,
      dedupKeyTemplate: '{{repo}}:{{title}}',
    })

    const rawBody = JSON.stringify({
      project: 'checkout-api',
      level: 'error',
      event: { title: 'TimeoutError: upstream 504' },
    })
    const headers = buildSignedHeaders({
      provider: 'sentry',
      secret: conn.secret,
      rawBody,
    })

    const t0 = new Date('2026-06-15T10:00:00.000Z')
    const t1 = new Date('2026-06-15T10:01:00.000Z')
    const t2 = new Date('2026-06-15T10:02:00.000Z')
    const tNextCycle = new Date('2026-06-15T10:06:00.000Z')

    // 1st event -> allowed
    const r0 = await processWebhookIngest({ connector: conn, rawBody, headers, now: t0 })
    expect(r0.delivery.status).toBe('success')
    expect(sentTexts).toHaveLength(1)

    // 2nd & 3rd events within 300s -> aggregated
    const r1 = await processWebhookIngest({ connector: conn, rawBody, headers, now: t1 })
    expect(r1.delivery.status).toBe('aggregated')
    expect(r1.delivery.actionResults[0]?.detail?.suppressedCount).toBe(1)

    const r2 = await processWebhookIngest({ connector: conn, rawBody, headers, now: t2 })
    expect(r2.delivery.status).toBe('aggregated')
    expect(r2.delivery.actionResults[0]?.detail?.suppressedCount).toBe(2)
    expect(sentTexts).toHaveLength(1)

    // 4th event after window expires -> allowed & includes summary note for 2 suppressed events
    const r3 = await processWebhookIngest({
      connector: conn,
      rawBody,
      headers,
      now: tNextCycle,
    })
    expect(r3.delivery.status).toBe('success')
    expect(sentTexts).toHaveLength(2)
    expect(sentTexts[1]).toContain('上一周期内已聚合去重 2 次同类事件')
  })
})

import { beforeEach, describe, expect, it } from 'vitest'
import { resetDbForTesting } from '#/lib/db'
import { setServerMocksForTesting } from '#/lib/dootask-server'
import { processWebhookIngest } from '#/lib/ingest'
import { createConnector } from '#/lib/repo/connectors'
import { createRule } from '#/lib/repo/rules'
import { buildSignedHeaders } from '#/lib/signature'

describe('webhook ingest pipeline', () => {
  beforeEach(() => {
    resetDbForTesting()
    setServerMocksForTesting({
      messageSender: async () => ({ ok: true }),
      taskCreator: async () => ({ ok: true, taskId: 888 }),
    })
  })

  it('rejects invalid signature with HTTP 401 and persists rejected delivery', async () => {
    const conn = createConnector({
      name: 'GH Test',
      slug: 'gh-test',
      provider: 'github',
      secret: 'whsec_test_123',
      owner: { userid: 1, nickname: 'Admin', isAdmin: true },
    })

    const res = await processWebhookIngest({
      connector: conn,
      rawBody: JSON.stringify({ ref: 'refs/heads/main' }),
      headers: {
        'x-github-event': 'push',
        'x-hub-signature-256': 'sha256=wrong',
      },
    })

    expect(res.httpStatus).toBe(401)
    expect(res.delivery.status).toBe('rejected')
    expect(res.delivery.signatureValid).toBe(false)
  })

  it('verifies signature, matches rule, executes message + task actions, and logs success', async () => {
    const sentMessages: Array<string> = []
    setServerMocksForTesting({
      messageSender: async ({ text }) => {
        sentMessages.push(text)
        return { ok: true }
      },
      taskCreator: async () => ({ ok: true, taskId: 505 }),
    })

    const conn = createConnector({
      name: 'Prom Test',
      slug: 'prom-test',
      provider: 'prometheus',
      secret: 'whsec_prom_999',
      owner: { userid: 1, nickname: 'Admin', isAdmin: true },
    })

    createRule({
      connectorId: conn.id,
      name: 'Critical Alert Rule',
      priority: 10,
      conditions: {
        eventTypes: ['firing'],
        fieldConditions: [
          { path: 'severity', operator: 'equals', value: 'critical' },
        ],
      },
      actions: [
        {
          type: 'dootask_message',
          enabled: true,
          targetType: 'group',
          targetUserIds: [],
          targetDialogId: 2001,
          targetDialogName: 'SRE群',
          titleTemplate: '**【告警触发】{{title}}**',
          bodyTemplate: '{{summary}}',
        },
        {
          type: 'dootask_task',
          enabled: true,
          projectId: 102,
          projectName: '故障跟进',
          titleTemplate: '[Alert] {{title}}',
          contentTemplate: '{{summary}}',
        },
      ],
    })

    const rawBody = JSON.stringify({
      status: 'firing',
      groupLabels: { alertname: 'DiskFull', cluster: 'prod' },
      commonLabels: { severity: 'critical' },
      alerts: [
        {
          status: 'firing',
          labels: { instance: 'db-01', severity: 'critical' },
          annotations: { summary: 'Disk usage 98%' },
        },
      ],
    })
    const headers = buildSignedHeaders({
      provider: 'prometheus',
      secret: conn.secret,
      rawBody,
    })

    const res = await processWebhookIngest({
      connector: conn,
      rawBody,
      headers,
    })

    expect(res.httpStatus).toBe(200)
    expect(res.delivery.status).toBe('success')
    expect(res.delivery.actionResults).toHaveLength(2)
    expect(res.delivery.actionResults.every((a) => a.ok)).toBe(true)
    expect(sentMessages[0]).toContain('**【告警触发】')
    expect(sentMessages[0]).toContain('open-micro-app')
    expect(sentMessages[0]).toContain('data-app-key="home"')
  })
})

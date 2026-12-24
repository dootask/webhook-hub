import { beforeEach, describe, expect, it } from 'vitest'
import { resetDbForTesting } from '#/lib/db'
import { setServerMocksForTesting } from '#/lib/dootask-server'
import { processWebhookIngest } from '#/lib/ingest'
import { normalizeWebhookEvent, parseWebhookBody } from '#/lib/parser'
import { PROVIDER_LIST, PROVIDER_TEMPLATES } from '#/lib/providers'
import { createConnector } from '#/lib/repo/connectors'
import { createRule } from '#/lib/repo/rules'
import {
  buildSignedHeaders,
  computeHmacSha1Hex,
  computeHmacSha256Hex,
  verifyWebhookSignature,
} from '#/lib/signature'
import {
  buildDooTaskCardContent,
  buildOutboundBodyContent,
  getProviderSampleEvent,
} from '#/lib/template-preview'

describe('v0.3.0 domestic DevOps & Cloud Monitoring templates', () => {
  beforeEach(() => {
    resetDbForTesting()
    setServerMocksForTesting({
      messageSender: async () => ({ ok: true }),
      taskCreator: async () => ({ ok: true, taskId: 1 }),
    })
  })

  it('registers all 10 built-in provider templates', () => {
    expect(PROVIDER_LIST).toHaveLength(10)
    const ids = PROVIDER_LIST.map((p) => p.id)
    expect(ids).toEqual(
      expect.arrayContaining([
        'github',
        'gitlab',
        'gitea',
        'sentry',
        'prometheus',
        'jenkins',
        'yunxiao',
        'aliyun_cms',
        'tencent_monitor',
        'generic',
      ]),
    )
  })

  it('verifies and parses Jenkins build notification', () => {
    const secret = 'whsec_jenkins_01'
    const payload = PROVIDER_TEMPLATES.jenkins.samples[0].payload
    const rawBody = JSON.stringify(payload)

    expect(
      verifyWebhookSignature({
        provider: 'jenkins',
        secret,
        rawBody,
        headers: { 'X-Jenkins-Token': secret },
      }).valid,
    ).toBe(true)

    expect(
      verifyWebhookSignature({
        provider: 'jenkins',
        secret,
        rawBody,
        headers: { 'X-Jenkins-Token': 'wrong' },
      }).valid,
    ).toBe(false)

    const evt = normalizeWebhookEvent({
      provider: 'jenkins',
      payload,
      headers: {},
    })
    expect(evt.provider).toBe('jenkins')
    expect(evt.event).toBe('build.finalized')
    expect(evt.severity).toBe('critical')
    expect(evt.branch).toBe('main')
    expect(evt.repo).toBe('dootask-backend-prod')
    expect(evt.title).toContain('#128')
  })

  it('verifies and parses Aliyun Yunxiao / Coding DevOps (token & HMAC-SHA1/SHA256)', () => {
    const secret = 'whsec_yunxiao_01'
    const payload = PROVIDER_TEMPLATES.yunxiao.samples[0].payload
    const rawBody = JSON.stringify(payload)

    expect(
      verifyWebhookSignature({
        provider: 'yunxiao',
        secret,
        rawBody,
        headers: { 'X-Yunxiao-Token': secret },
      }).valid,
    ).toBe(true)

    const sha1 = computeHmacSha1Hex(rawBody, secret)
    expect(
      verifyWebhookSignature({
        provider: 'yunxiao',
        secret,
        rawBody,
        headers: { 'X-Coding-Signature': `sha1=${sha1}` },
      }).valid,
    ).toBe(true)

    const sha256 = computeHmacSha256Hex(rawBody, secret)
    expect(
      verifyWebhookSignature({
        provider: 'yunxiao',
        secret,
        rawBody,
        headers: { 'X-Coding-Signature': `sha256=${sha256}` },
      }).valid,
    ).toBe(true)

    const evt = normalizeWebhookEvent({
      provider: 'yunxiao',
      payload,
      headers: { 'x-yunxiao-event': 'pipeline' },
    })
    expect(evt.provider).toBe('yunxiao')
    expect(evt.event).toBe('pipeline.failed')
    expect(evt.severity).toBe('critical')
    expect(evt.actor).toBe('林晨')
    expect(evt.branch).toBe('main')
  })

  it('verifies and parses Aliyun CMS including application/x-www-form-urlencoded body & ?token=', async () => {
    const secret = 'whsec_aliyun_cms'
    const formBody = new URLSearchParams({
      alertName: 'ECS-生产CPU告警',
      alertState: 'ALERT',
      triggerLevel: 'CRITICAL',
      metricName: 'cpu_total',
      instanceName: 'ecs-prod-01',
      curValue: '97.2%',
      expression: '$Average >= 90%',
    }).toString()

    // Parse form-urlencoded
    const parsed = parseWebhookBody(
      formBody,
      'application/x-www-form-urlencoded',
    )
    expect(parsed.ok).toBe(true)

    // Verify via ?token= query param
    expect(
      verifyWebhookSignature({
        provider: 'aliyun_cms',
        secret,
        rawBody: formBody,
        headers: {},
        queryToken: secret,
      }).valid,
    ).toBe(true)

    // End-to-end ingest with form-urlencoded & queryToken (ensuring queryToken is NOT leaked in headers)
    const conn = createConnector({
      name: 'Aliyun CMS',
      slug: 'aliyun-cms-test',
      provider: 'aliyun_cms',
      secret,
      owner: { userid: 1, nickname: 'Admin', isAdmin: true },
    })
    createRule({
      connectorId: conn.id,
      name: 'Alert Rule',
      conditions: { eventTypes: ['alert'], fieldConditions: [] },
      actions: [
        {
          type: 'dootask_message',
          enabled: true,
          targetType: 'user',
          targetUserIds: [1],
          targetDialogId: null,
          titleTemplate: '**【阿里云】{{title}}**',
          bodyTemplate: '{{summary}}',
        },
      ],
    })

    const res = await processWebhookIngest({
      connector: conn,
      rawBody: formBody,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      queryToken: secret,
    })
    expect(res.httpStatus).toBe(200)
    expect(res.delivery.status).toBe('success')
    expect(res.delivery.normalized?.severity).toBe('critical')
    expect(res.delivery.normalized?.title).toContain('ECS-生产CPU告警')
    expect(JSON.stringify(res.delivery.requestHeaders)).not.toContain(secret)
  })

  it('verifies and parses Tencent Cloud Monitor alert', () => {
    const secret = 'whsec_tencent_mon'
    const payload = PROVIDER_TEMPLATES.tencent_monitor.samples[0].payload
    const rawBody = JSON.stringify(payload)

    expect(
      verifyWebhookSignature({
        provider: 'tencent_monitor',
        secret,
        rawBody,
        headers: {},
        queryToken: secret,
      }).valid,
    ).toBe(true)

    const headers = buildSignedHeaders({
      provider: 'tencent_monitor',
      secret,
      rawBody,
    })
    expect(
      verifyWebhookSignature({
        provider: 'tencent_monitor',
        secret,
        rawBody,
        headers,
      }).valid,
    ).toBe(true)

    const evt = normalizeWebhookEvent({
      provider: 'tencent_monitor',
      payload,
      headers: {},
    })
    expect(evt.provider).toBe('tencent_monitor')
    expect(evt.event).toBe('firing')
    expect(evt.severity).toBe('critical')
    expect(evt.title).toContain('核心 MySQL 连接数高水位告警')
    expect(evt.summary).toContain('1842个')
  })

  it('keeps frontend live card preview and backend delivery output 100% consistent', async () => {
    const sentMessages: Array<string> = []
    setServerMocksForTesting({
      messageSender: async ({ text }) => {
        sentMessages.push(text)
        return { ok: true }
      },
    })

    const sample = getProviderSampleEvent('jenkins')
    const titleTpl = '**【Jenkins】{{repo}} {{status}}**'
    const bodyTpl = '- 分支：{{branch}}\n- 摘要：{{summary}}'

    const preview = buildDooTaskCardContent({
      titleTemplate: titleTpl,
      bodyTemplate: bodyTpl,
      normalized: sample.normalized,
      rawPayload: sample.rawPayload,
      connectorName: 'Jenkins Prod',
    })

    const conn = createConnector({
      name: 'Jenkins Prod',
      slug: 'jenkins-wysiwyg',
      provider: 'jenkins',
      secret: '',
      owner: { userid: 1, nickname: 'Admin', isAdmin: true },
    })
    createRule({
      connectorId: conn.id,
      name: 'WYSIWYG Rule',
      conditions: { eventTypes: [], fieldConditions: [] },
      actions: [
        {
          type: 'dootask_message',
          enabled: true,
          targetType: 'user',
          targetUserIds: [1],
          targetDialogId: null,
          titleTemplate: titleTpl,
          bodyTemplate: bodyTpl,
        },
      ],
    })

    await processWebhookIngest({
      connector: conn,
      rawBody: JSON.stringify(sample.rawPayload),
      headers: {},
    })

    expect(sentMessages[0]).toContain(preview.title)
    expect(sentMessages[0]).toContain(preview.body)

    // Outbound body preview consistency
    const outJson = buildOutboundBodyContent({
      template: '{"job":"{{repo}}","sev":"{{severity}}","conn":"{{connector}}"}',
      normalized: sample.normalized,
      rawPayload: sample.rawPayload,
      connectorName: 'Jenkins Prod',
    })
    expect(JSON.parse(outJson)).toEqual({
      job: 'dootask-backend-prod',
      sev: 'critical',
      conn: 'Jenkins Prod',
    })
  })
})

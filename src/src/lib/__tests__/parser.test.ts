import { describe, expect, it } from 'vitest'
import { getByPath, normalizeWebhookEvent } from '#/lib/parser'

describe('webhook payload parsers', () => {
  it('parses GitHub push and pull_request events', () => {
    const pushEvt = normalizeWebhookEvent({
      provider: 'github',
      headers: { 'x-github-event': 'push' },
      payload: {
        ref: 'refs/heads/main',
        pusher: { name: 'alice' },
        repository: { full_name: 'acme/api', html_url: 'https://github.com/acme/api' },
        head_commit: { message: 'fix: race condition' },
        commits: [{ id: '1' }, { id: '2' }],
      },
    })
    expect(pushEvt.event).toBe('push')
    expect(pushEvt.branch).toBe('main')
    expect(pushEvt.repo).toBe('acme/api')
    expect(pushEvt.actor).toBe('alice')
    expect(pushEvt.title).toContain('fix: race condition')

    const prEvt = normalizeWebhookEvent({
      provider: 'github',
      headers: { 'x-github-event': 'pull_request' },
      payload: {
        action: 'closed',
        number: 99,
        pull_request: {
          title: 'Add metrics',
          merged: true,
          base: { ref: 'main' },
          html_url: 'https://github.com/acme/api/pull/99',
        },
        repository: { full_name: 'acme/api' },
        sender: { login: 'bob' },
      },
    })
    expect(prEvt.event).toBe('pull_request.closed')
    expect(prEvt.status).toBe('merged')
    expect(prEvt.title).toContain('PR #99')
  })

  it('parses GitLab merge_request and pipeline events', () => {
    const mrEvt = normalizeWebhookEvent({
      provider: 'gitlab',
      headers: { 'x-gitlab-event': 'Merge Request Hook' },
      payload: {
        object_kind: 'merge_request',
        user: { name: 'Lin' },
        project: { path_with_namespace: 'team/pay' },
        object_attributes: {
          iid: 12,
          title: 'Fix payment lock',
          action: 'open',
          state: 'opened',
          target_branch: 'main',
          url: 'https://gitlab.local/team/pay/-/merge_requests/12',
        },
      },
    })
    expect(mrEvt.event).toBe('merge_request.open')
    expect(mrEvt.repo).toBe('team/pay')
    expect(mrEvt.branch).toBe('main')
    expect(mrEvt.title).toContain('MR !12')
  })

  it('parses Gitea release event', () => {
    const rel = normalizeWebhookEvent({
      provider: 'gitea',
      headers: { 'x-gitea-event': 'release' },
      payload: {
        action: 'published',
        release: { tag_name: 'v2.0.0', name: 'Major Release' },
        repository: { full_name: 'ops/gw' },
        sender: { login: 'ops' },
      },
    })
    expect(rel.provider).toBe('gitea')
    expect(rel.event).toBe('release.published')
    expect(rel.branch).toBe('v2.0.0')
  })

  it('parses Sentry exception with stacktrace', () => {
    const evt = normalizeWebhookEvent({
      provider: 'sentry',
      headers: { 'sentry-hook-resource': 'event_alert' },
      payload: {
        project: 'billing-api',
        level: 'error',
        culprit: 'pay.ts in charge',
        event: {
          title: 'TypeError: null pointer',
          environment: 'production',
          exception: {
            values: [
              {
                stacktrace: {
                  frames: [
                    { filename: 'pay.ts', function: 'charge', lineno: 42 },
                  ],
                },
              },
            ],
          },
        },
      },
    })
    expect(evt.severity).toBe('error')
    expect(evt.repo).toBe('billing-api')
    expect(evt.summary).toContain('pay.ts:42')
  })

  it('parses Prometheus Alertmanager grouped firing alerts', () => {
    const evt = normalizeWebhookEvent({
      provider: 'prometheus',
      headers: {},
      payload: {
        status: 'firing',
        groupLabels: { alertname: 'HighCPU', cluster: 'prod-1' },
        commonLabels: { severity: 'critical' },
        alerts: [
          {
            status: 'firing',
            labels: { instance: 'node-1', severity: 'critical' },
            annotations: { summary: 'CPU > 95%' },
          },
          {
            status: 'firing',
            labels: { instance: 'node-2', severity: 'critical' },
            annotations: { summary: 'CPU > 92%' },
          },
        ],
      },
    })
    expect(evt.event).toBe('firing')
    expect(evt.severity).toBe('critical')
    expect(evt.title).toContain('HighCPU')
    expect(evt.summary).toContain('node-1')
    expect(evt.summary).toContain('node-2')
  })

  it('extracts custom dot-path fields for Generic JSON Webhook', () => {
    const payload = {
      meta: { kind: 'order.paid', operator: 'sys' },
      data: { subject: '大额订单支付成功', items: [{ id: 'A1' }] },
    }
    expect(getByPath(payload, 'data.items.0.id')).toBe('A1')
    const evt = normalizeWebhookEvent({
      provider: 'generic',
      headers: {},
      payload,
      fieldMapping: {
        eventPath: 'meta.kind',
        titlePath: 'data.subject',
        actorPath: 'meta.operator',
      },
    })
    expect(evt.event).toBe('order.paid')
    expect(evt.title).toBe('大额订单支付成功')
    expect(evt.actor).toBe('sys')
  })
})

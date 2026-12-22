import { describe, expect, it } from 'vitest'
import { matchRules, renderTemplate } from '#/lib/rules-engine'
import type { NormalizedEvent, RoutingRuleRecord } from '#/lib/types'

const baseEvent: NormalizedEvent = {
  provider: 'github',
  event: 'pull_request.opened',
  title: '修复支付网关超时问题',
  summary: '调整连接池与超时重试参数',
  actor: 'kuaifan',
  repo: 'dootask/core',
  branch: 'main',
  severity: 'error',
  status: 'open',
  url: 'https://github.com/dootask/core/pull/101',
  timestamp: new Date().toISOString(),
  extra: {},
}

function makeRule(partial: Partial<RoutingRuleRecord>): RoutingRuleRecord {
  return {
    id: 'r1',
    connectorId: 'c1',
    name: 'Rule 1',
    enabled: true,
    priority: 10,
    conditions: { eventTypes: [], fieldConditions: [] },
    actions: [],
    dedupWindowSec: 0,
    dedupKeyTemplate: '{{event}}:{{title}}',
    quietHoursEnabled: false,
    quietHoursStart: '23:00',
    quietHoursEnd: '08:00',
    quietBypassCritical: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...partial,
  }
}

describe('routing rules engine', () => {
  it('matches event prefix and field operators (equals, not_equals, contains, regex)', () => {
    const r1 = makeRule({
      id: 'r1',
      priority: 20,
      conditions: {
        eventTypes: ['pull_request'],
        fieldConditions: [
          { path: 'branch', operator: 'equals', value: 'main' },
          { path: 'title', operator: 'contains', value: '支付' },
          { path: 'severity', operator: 'regex', value: 'error|critical' },
          { path: 'actor', operator: 'not_equals', value: 'bot' },
        ],
      },
    })
    const r2 = makeRule({
      id: 'r2',
      priority: 5,
      conditions: {
        eventTypes: ['pull_request.opened'],
        fieldConditions: [
          { path: 'raw.nested.flag', operator: 'equals', value: 'urgent' },
        ],
      },
    })
    const disabledRule = makeRule({
      id: 'r3',
      enabled: false,
      priority: 1,
    })

    const matched = matchRules(
      [r1, r2, disabledRule],
      baseEvent,
      { nested: { flag: 'urgent' } },
    )
    expect(matched.map((r) => r.id)).toEqual(['r2', 'r1'])
  })

  it('renders template placeholders from normalized event and raw payload', () => {
    const out = renderTemplate(
      '**【GitHub】{{repo}} ({{branch}})** - {{title}} by {{actor}} [{{raw.env}}]',
      baseEvent,
      { env: 'prod' },
    )
    expect(out).toBe(
      '**【GitHub】dootask/core (main)** - 修复支付网关超时问题 by kuaifan [prod]',
    )
  })
})

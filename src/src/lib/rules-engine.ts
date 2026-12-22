import { getByPath } from '#/lib/parser'
import type {
  FieldCondition,
  NormalizedEvent,
  RoutingRuleRecord,
} from '#/lib/types'

/**
 * 读取字段值：先查标准化事件（如 branch、severity、title、repo、actor、event、status），
 * 查不到再查原始 JSON Payload 的 dot-path。
 */
export function resolveConditionValue(
  path: string,
  normalized: NormalizedEvent,
  rawPayload: unknown,
): string {
  const trimmed = path.trim()
  if (!trimmed) return ''

  if (trimmed.startsWith('raw.')) {
    const val = getByPath(rawPayload, trimmed.slice(4))
    return val === undefined || val === null ? '' : String(val)
  }

  const fromNorm = getByPath(normalized, trimmed)
  if (fromNorm !== undefined && fromNorm !== null && typeof fromNorm !== 'object') {
    return String(fromNorm)
  }

  const fromRaw = getByPath(rawPayload, trimmed)
  if (fromRaw !== undefined && fromRaw !== null && typeof fromRaw !== 'object') {
    return String(fromRaw)
  }

  return ''
}

export function matchFieldCondition(
  cond: FieldCondition,
  normalized: NormalizedEvent,
  rawPayload: unknown,
): boolean {
  const actual = resolveConditionValue(cond.path, normalized, rawPayload)
  const expected = cond.value ?? ''

  switch (cond.operator) {
    case 'equals':
      return actual.toLowerCase() === expected.toLowerCase()
    case 'not_equals':
      return actual.toLowerCase() !== expected.toLowerCase()
    case 'contains':
      return actual.toLowerCase().includes(expected.toLowerCase())
    case 'regex':
      try {
        const re = new RegExp(expected, 'i')
        return re.test(actual)
      } catch {
        return false
      }
    default:
      return false
  }
}

export function matchEventTypes(
  eventTypes: Array<string>,
  event: string,
): boolean {
  const list = eventTypes.map((e) => e.trim().toLowerCase()).filter(Boolean)
  if (list.length === 0) return true
  const actual = event.trim().toLowerCase()
  return list.some((pattern) => {
    if (pattern === '*' || pattern === actual) return true
    // 允许 'pull_request' 匹配 'pull_request.opened' / 'pull_request.closed'
    if (actual.startsWith(`${pattern}.`)) return true
    return false
  })
}

export function matchRule(
  rule: RoutingRuleRecord,
  normalized: NormalizedEvent,
  rawPayload: unknown,
): boolean {
  if (!rule.enabled) return false
  if (!matchEventTypes(rule.conditions.eventTypes ?? [], normalized.event)) {
    return false
  }
  const fields = rule.conditions.fieldConditions ?? []
  for (const cond of fields) {
    if (!cond.path.trim()) continue
    if (!matchFieldCondition(cond, normalized, rawPayload)) {
      return false
    }
  }
  return true
}

export function matchRules(
  rules: Array<RoutingRuleRecord>,
  normalized: NormalizedEvent,
  rawPayload: unknown,
): Array<RoutingRuleRecord> {
  return [...rules]
    .sort((a, b) => a.priority - b.priority || a.createdAt.localeCompare(b.createdAt))
    .filter((r) => matchRule(r, normalized, rawPayload))
}

/**
 * 渲染模板变量：支持 {{event}} / {{title}} / {{actor}} / {{repo}} / {{branch}} /
 * {{severity}} / {{status}} / {{summary}} / {{url}} / {{provider}} 以及 {{raw.xxx}}。
 */
export function renderTemplate(
  template: string,
  normalized: NormalizedEvent,
  rawPayload: unknown,
): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_m, key: string) => {
    const v = resolveConditionValue(key, normalized, rawPayload)
    return v
  })
}

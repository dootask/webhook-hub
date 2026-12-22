import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'

const DB_SYMBOL = Symbol.for('webhook-hub.db.singleton')

function resolveDbPath(): string {
  if (process.env.WEBHOOK_HUB_DB_PATH) {
    return process.env.WEBHOOK_HUB_DB_PATH
  }
  const prodDir = '/app/data'
  if (process.env.NODE_ENV === 'production' || fs.existsSync(prodDir)) {
    return path.join(prodDir, 'webhook-hub.db')
  }
  return path.join(process.cwd(), 'data', 'webhook-hub.db')
}

function initSchema(db: Database.Database): void {
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')

  db.exec(`
    CREATE TABLE IF NOT EXISTS connectors (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      provider TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      enabled INTEGER NOT NULL DEFAULT 1,
      secret TEXT NOT NULL DEFAULT '',
      field_mapping_json TEXT NOT NULL DEFAULT '{}',
      owner_user_id INTEGER NOT NULL DEFAULT 0,
      owner_name TEXT NOT NULL DEFAULT '',
      allowed_user_ids_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_connectors_updated
      ON connectors(updated_at DESC);

    CREATE TABLE IF NOT EXISTS routing_rules (
      id TEXT PRIMARY KEY,
      connector_id TEXT NOT NULL REFERENCES connectors(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      priority INTEGER NOT NULL DEFAULT 10,
      conditions_json TEXT NOT NULL DEFAULT '{}',
      actions_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_rules_connector_priority
      ON routing_rules(connector_id, priority ASC);

    CREATE TABLE IF NOT EXISTS deliveries (
      id TEXT PRIMARY KEY,
      connector_id TEXT NOT NULL REFERENCES connectors(id) ON DELETE CASCADE,
      connector_name TEXT NOT NULL,
      connector_slug TEXT NOT NULL,
      provider TEXT NOT NULL,
      status TEXT NOT NULL,
      http_status INTEGER NOT NULL DEFAULT 200,
      event_type TEXT NOT NULL DEFAULT '',
      signature_valid INTEGER NOT NULL DEFAULT 1,
      request_headers_json TEXT NOT NULL DEFAULT '{}',
      raw_payload TEXT NOT NULL DEFAULT '{}',
      normalized_json TEXT,
      matched_rule_ids_json TEXT NOT NULL DEFAULT '[]',
      matched_rule_names_json TEXT NOT NULL DEFAULT '[]',
      action_results_json TEXT NOT NULL DEFAULT '[]',
      error_message TEXT,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      is_test INTEGER NOT NULL DEFAULT 0,
      replayed_from_id TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_deliveries_created
      ON deliveries(created_at DESC);

    CREATE INDEX IF NOT EXISTS idx_deliveries_connector_created
      ON deliveries(connector_id, created_at DESC);

    CREATE INDEX IF NOT EXISTS idx_deliveries_status_created
      ON deliveries(status, created_at DESC);

    CREATE TABLE IF NOT EXISTS sys_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS alert_debounce (
      connector_id TEXT PRIMARY KEY,
      last_alerted_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS rule_suppression_state (
      rule_id TEXT NOT NULL,
      fingerprint TEXT NOT NULL,
      window_started_at TEXT NOT NULL,
      suppressed_count INTEGER NOT NULL DEFAULT 0,
      last_delivery_id TEXT,
      PRIMARY KEY (rule_id, fingerprint)
    );
  `)

  // v0.2.0 幂等列迁移：兼容 0.1.0 存量数据库
  const ruleCols = db
    .prepare('PRAGMA table_info(routing_rules)')
    .all() as Array<{ name: string }>
  const existingCols = new Set(ruleCols.map((c) => c.name))
  const migrations: Array<[string, string]> = [
    ['dedup_window_sec', 'INTEGER NOT NULL DEFAULT 0'],
    ['dedup_key_template', "TEXT NOT NULL DEFAULT '{{event}}:{{title}}'"],
    ['quiet_hours_enabled', 'INTEGER NOT NULL DEFAULT 0'],
    ['quiet_hours_start', "TEXT NOT NULL DEFAULT '23:00'"],
    ['quiet_hours_end', "TEXT NOT NULL DEFAULT '08:00'"],
    ['quiet_bypass_critical', 'INTEGER NOT NULL DEFAULT 1'],
  ]
  for (const [col, def] of migrations) {
    if (!existingCols.has(col)) {
      db.exec(`ALTER TABLE routing_rules ADD COLUMN ${col} ${def}`)
    }
  }
}

function daysAgoIso(days: number, hourOffset = 10, minOffset = 15): string {
  const d = new Date()
  d.setDate(d.getDate() - days)
  d.setHours(hourOffset, minOffset, 0, 0)
  return d.toISOString()
}

function seedIfEmpty(db: Database.Database): void {
  if (process.env.WEBHOOK_HUB_SKIP_SEED === 'true') return
  const row = db.prepare('SELECT COUNT(*) AS cnt FROM connectors').get() as {
    cnt: number
  }
  if (row.cnt > 0) return

  const nowIso = new Date().toISOString()

  const insertConn = db.prepare(`
    INSERT INTO connectors (
      id, name, slug, provider, description, enabled, secret,
      field_mapping_json, owner_user_id, owner_name, allowed_user_ids_json,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)

  const insertRule = db.prepare(`
    INSERT INTO routing_rules (
      id, connector_id, name, enabled, priority, conditions_json, actions_json,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)

  const insertDelivery = db.prepare(`
    INSERT INTO deliveries (
      id, connector_id, connector_name, connector_slug, provider, status,
      http_status, event_type, signature_valid, request_headers_json, raw_payload,
      normalized_json, matched_rule_ids_json, matched_rule_names_json,
      action_results_json, error_message, duration_ms, is_test, replayed_from_id,
      created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)

  const tx = db.transaction(() => {
    // 1. GitHub Main
    insertConn.run(
      'conn_github_main',
      'GitHub 主仓库代码与发布',
      'github-main',
      'github',
      '接收主仓库 Push、PR 合并、Release 发布与 CI 构建失败事件，推送到研发协作群。',
      1,
      'whsec_demo_github_main_2026',
      '{}',
      1,
      '系统预置',
      '[]',
      daysAgoIso(7, 9, 0),
      nowIso,
    )

    // 2. Sentry Prod
    insertConn.run(
      'conn_sentry_prod',
      'Sentry 线上异常告警',
      'sentry-prod',
      'sentry',
      '接收生产环境未捕获异常与性能告警，自动推送堆栈摘要并支持一键转 DooTask 缺陷任务。',
      1,
      'whsec_demo_sentry_prod_2026',
      '{}',
      1,
      '系统预置',
      '[]',
      daysAgoIso(6, 10, 0),
      nowIso,
    )

    // 3. Prometheus Ops
    insertConn.run(
      'conn_prometheus_ops',
      'Prometheus 集群监控告警',
      'prometheus-ops',
      'prometheus',
      '对接 Alertmanager 接收节点 CPU、内存、磁盘及数据库关键指标 firing / resolved 告警。',
      1,
      'whsec_demo_prom_ops_2026',
      '{}',
      1,
      '系统预置',
      '[]',
      daysAgoIso(5, 11, 0),
      nowIso,
    )

    // Rules
    insertRule.run(
      'rule_gh_main_push',
      'conn_github_main',
      '主干分支推送与 PR 合并通知',
      1,
      10,
      JSON.stringify({
        eventTypes: ['push', 'pull_request.closed', 'release'],
        fieldConditions: [{ path: 'branch', operator: 'equals', value: 'main' }],
      }),
      JSON.stringify([
        {
          type: 'dootask_message',
          enabled: true,
          targetType: 'user',
          targetUserIds: [1],
          targetDialogId: null,
          targetDialogName: '',
          titleTemplate: '**【GitHub】{{repo}} {{event}}**',
          bodyTemplate:
            '- **标题**：{{title}}\n- **操作人**：{{actor}}\n- **分支**：{{branch}}\n- **摘要**：{{summary}}',
        },
      ]),
      daysAgoIso(7, 9, 5),
      nowIso,
    )

    insertRule.run(
      'rule_gh_ci_fail',
      'conn_github_main',
      'CI 构建失败告警',
      1,
      20,
      JSON.stringify({
        eventTypes: ['workflow_run'],
        fieldConditions: [{ path: 'severity', operator: 'equals', value: 'error' }],
      }),
      JSON.stringify([
        {
          type: 'dootask_message',
          enabled: true,
          targetType: 'user',
          targetUserIds: [1],
          targetDialogId: null,
          targetDialogName: '',
          titleTemplate: '**【CI 构建失败】{{repo}}**',
          bodyTemplate:
            '- **流水线**：{{title}}\n- **分支**：{{branch}}\n- **详情**：{{summary}}',
        },
      ]),
      daysAgoIso(7, 9, 10),
      nowIso,
    )

    insertRule.run(
      'rule_sentry_error',
      'conn_sentry_prod',
      '生产高危异常实时告警',
      1,
      10,
      JSON.stringify({
        eventTypes: ['event_alert', 'error', 'issue'],
        fieldConditions: [{ path: 'severity', operator: 'regex', value: 'error|fatal' }],
      }),
      JSON.stringify([
        {
          type: 'dootask_message',
          enabled: true,
          targetType: 'user',
          targetUserIds: [1],
          targetDialogId: null,
          targetDialogName: '',
          titleTemplate: '**【Sentry 异常】{{repo}} ({{severity}})**',
          bodyTemplate:
            '- **异常**：{{title}}\n- **项目**：{{repo}}\n- **堆栈与上下文**：{{summary}}',
        },
      ]),
      daysAgoIso(6, 10, 5),
      nowIso,
    )

    insertRule.run(
      'rule_prom_critical',
      'conn_prometheus_ops',
      'Critical 级别告警推送与值班通知',
      1,
      10,
      JSON.stringify({
        eventTypes: ['firing', 'resolved'],
        fieldConditions: [{ path: 'severity', operator: 'equals', value: 'critical' }],
      }),
      JSON.stringify([
        {
          type: 'dootask_message',
          enabled: true,
          targetType: 'user',
          targetUserIds: [1],
          targetDialogId: null,
          targetDialogName: '',
          titleTemplate: '**【告警通知 {{status}}】{{title}}**',
          bodyTemplate:
            '- **级别**：{{severity}}\n- **集群**：{{repo}}\n- **详情**：\n{{summary}}',
        },
      ]),
      daysAgoIso(5, 11, 5),
      nowIso,
    )

    // 8 realistic deliveries across 7 days
    const samples = [
      {
        id: 'dlv_demo_01',
        connectorId: 'conn_github_main',
        connectorName: 'GitHub 主仓库代码与发布',
        connectorSlug: 'github-main',
        provider: 'github',
        status: 'success',
        httpStatus: 200,
        eventType: 'pull_request.closed',
        signatureValid: 1,
        headers: { 'x-github-event': 'pull_request', 'x-hub-signature-256': 'sha256=demo1' },
        payload: {
          action: 'closed',
          number: 412,
          pull_request: {
            title: 'feat(sync): add incremental webhook cursor',
            merged: true,
            base: { ref: 'main' },
            html_url: 'https://github.com/dootask/core/pull/412',
          },
          repository: { full_name: 'dootask/core' },
          sender: { login: 'kuaifan' },
        },
        normalized: {
          provider: 'github',
          event: 'pull_request.closed',
          title: 'PR #412 feat(sync): add incremental webhook cursor',
          summary: 'PR 状态：merged',
          actor: 'kuaifan',
          repo: 'dootask/core',
          branch: 'main',
          severity: 'info',
          status: 'merged',
          url: 'https://github.com/dootask/core/pull/412',
          timestamp: daysAgoIso(6, 14, 22),
          extra: { merged: true },
        },
        matchedRuleIds: ['rule_gh_main_push'],
        matchedRuleNames: ['主干分支推送与 PR 合并通知'],
        actionResults: [
          {
            ruleId: 'rule_gh_main_push',
            ruleName: '主干分支推送与 PR 合并通知',
            actionType: 'dootask_message',
            targetLabel: '成员 #1',
            ok: true,
            message: '已推送 Markdown 卡片',
            durationMs: 48,
          },
        ],
        errorMessage: null,
        durationMs: 62,
        days: 6,
        hour: 14,
        min: 22,
      },
      {
        id: 'dlv_demo_02',
        connectorId: 'conn_sentry_prod',
        connectorName: 'Sentry 线上异常告警',
        connectorSlug: 'sentry-prod',
        provider: 'sentry',
        status: 'success',
        httpStatus: 200,
        eventType: 'event_alert',
        signatureValid: 1,
        headers: { 'sentry-hook-resource': 'event_alert' },
        payload: {
          action: 'triggered',
          project: 'checkout-api',
          level: 'error',
          culprit: 'src/services/payment.ts in chargeOrder',
          event: {
            title: 'TypeError: Cannot read properties of undefined (reading "transactionId")',
            environment: 'production',
          },
        },
        normalized: {
          provider: 'sentry',
          event: 'event_alert',
          title: 'TypeError: Cannot read properties of undefined (reading "transactionId")',
          summary: '位置：src/services/payment.ts in chargeOrder | 环境：production',
          actor: 'Sentry',
          repo: 'checkout-api',
          branch: 'production',
          severity: 'error',
          status: 'triggered',
          url: 'https://sentry.example.com/issues/77123/',
          timestamp: daysAgoIso(5, 16, 40),
          extra: {},
        },
        matchedRuleIds: ['rule_sentry_error'],
        matchedRuleNames: ['生产高危异常实时告警'],
        actionResults: [
          {
            ruleId: 'rule_sentry_error',
            ruleName: '生产高危异常实时告警',
            actionType: 'dootask_message',
            targetLabel: '成员 #1',
            ok: true,
            message: '已推送 Markdown 卡片',
            durationMs: 53,
          },
        ],
        errorMessage: null,
        durationMs: 71,
        days: 5,
        hour: 16,
        min: 40,
      },
      {
        id: 'dlv_demo_03',
        connectorId: 'conn_prometheus_ops',
        connectorName: 'Prometheus 集群监控告警',
        connectorSlug: 'prometheus-ops',
        provider: 'prometheus',
        status: 'success',
        httpStatus: 200,
        eventType: 'firing',
        signatureValid: 1,
        headers: { 'content-type': 'application/json' },
        payload: {
          status: 'firing',
          groupLabels: { alertname: 'HighNodeCPU', cluster: 'prod-cn-east' },
          commonLabels: { severity: 'critical' },
          alerts: [
            {
              status: 'firing',
              labels: { instance: '10.0.12.21:9100', severity: 'critical' },
              annotations: { summary: '节点 CPU 使用率达到 95.4%' },
            },
          ],
        },
        normalized: {
          provider: 'prometheus',
          event: 'firing',
          title: 'HighNodeCPU (1 条触发中)',
          summary: '- [firing] 10.0.12.21:9100: 节点 CPU 使用率达到 95.4%',
          actor: 'Alertmanager',
          repo: 'prod-cn-east',
          branch: '',
          severity: 'critical',
          status: 'firing',
          url: 'https://alertmanager.example.com/#/alerts',
          timestamp: daysAgoIso(4, 11, 5),
          extra: { alertCount: 1 },
        },
        matchedRuleIds: ['rule_prom_critical'],
        matchedRuleNames: ['Critical 级别告警推送与值班通知'],
        actionResults: [
          {
            ruleId: 'rule_prom_critical',
            ruleName: 'Critical 级别告警推送与值班通知',
            actionType: 'dootask_message',
            targetLabel: '成员 #1',
            ok: true,
            message: '已推送 Markdown 卡片',
            durationMs: 41,
          },
        ],
        errorMessage: null,
        durationMs: 55,
        days: 4,
        hour: 11,
        min: 5,
      },
      {
        id: 'dlv_demo_04',
        connectorId: 'conn_github_main',
        connectorName: 'GitHub 主仓库代码与发布',
        connectorSlug: 'github-main',
        provider: 'github',
        status: 'rejected',
        httpStatus: 401,
        eventType: 'push',
        signatureValid: 0,
        headers: { 'x-github-event': 'push', 'x-hub-signature-256': 'sha256=invalid_sig' },
        payload: { ref: 'refs/heads/main', repository: { full_name: 'dootask/core' } },
        normalized: null,
        matchedRuleIds: [],
        matchedRuleNames: [],
        actionResults: [],
        errorMessage: 'X-Hub-Signature-256 签名校验失败',
        durationMs: 4,
        days: 3,
        hour: 19,
        min: 12,
      },
      {
        id: 'dlv_demo_05',
        connectorId: 'conn_github_main',
        connectorName: 'GitHub 主仓库代码与发布',
        connectorSlug: 'github-main',
        provider: 'github',
        status: 'skipped',
        httpStatus: 200,
        eventType: 'push',
        signatureValid: 1,
        headers: { 'x-github-event': 'push' },
        payload: {
          ref: 'refs/heads/feat/ui-polish',
          repository: { full_name: 'dootask/core' },
          pusher: { name: 'chenyu' },
        },
        normalized: {
          provider: 'github',
          event: 'push',
          title: 'Push to feat/ui-polish',
          summary: '推送至分支 feat/ui-polish',
          actor: 'chenyu',
          repo: 'dootask/core',
          branch: 'feat/ui-polish',
          severity: 'info',
          status: 'pushed',
          url: '',
          timestamp: daysAgoIso(2, 15, 30),
          extra: {},
        },
        matchedRuleIds: [],
        matchedRuleNames: [],
        actionResults: [],
        errorMessage: null,
        durationMs: 9,
        days: 2,
        hour: 15,
        min: 30,
      },
      {
        id: 'dlv_demo_06',
        connectorId: 'conn_prometheus_ops',
        connectorName: 'Prometheus 集群监控告警',
        connectorSlug: 'prometheus-ops',
        provider: 'prometheus',
        status: 'success',
        httpStatus: 200,
        eventType: 'resolved',
        signatureValid: 1,
        headers: { 'content-type': 'application/json' },
        payload: {
          status: 'resolved',
          groupLabels: { alertname: 'HighNodeCPU', cluster: 'prod-cn-east' },
          commonLabels: { severity: 'critical' },
          alerts: [
            {
              status: 'resolved',
              labels: { instance: '10.0.12.21:9100', severity: 'critical' },
              annotations: { summary: '节点 CPU 使用率已恢复至 36.8%' },
            },
          ],
        },
        normalized: {
          provider: 'prometheus',
          event: 'resolved',
          title: 'HighNodeCPU (1 条已恢复)',
          summary: '- [resolved] 10.0.12.21:9100: 节点 CPU 使用率已恢复至 36.8%',
          actor: 'Alertmanager',
          repo: 'prod-cn-east',
          branch: '',
          severity: 'critical',
          status: 'resolved',
          url: 'https://alertmanager.example.com/#/alerts',
          timestamp: daysAgoIso(1, 10, 18),
          extra: { alertCount: 1 },
        },
        matchedRuleIds: ['rule_prom_critical'],
        matchedRuleNames: ['Critical 级别告警推送与值班通知'],
        actionResults: [
          {
            ruleId: 'rule_prom_critical',
            ruleName: 'Critical 级别告警推送与值班通知',
            actionType: 'dootask_message',
            targetLabel: '成员 #1',
            ok: true,
            message: '已推送 Markdown 卡片',
            durationMs: 39,
          },
        ],
        errorMessage: null,
        durationMs: 52,
        days: 1,
        hour: 10,
        min: 18,
      },
      {
        id: 'dlv_demo_07',
        connectorId: 'conn_sentry_prod',
        connectorName: 'Sentry 线上异常告警',
        connectorSlug: 'sentry-prod',
        provider: 'sentry',
        status: 'failed',
        httpStatus: 200,
        eventType: 'event_alert',
        signatureValid: 1,
        headers: { 'sentry-hook-resource': 'event_alert' },
        payload: {
          action: 'triggered',
          project: 'order-worker',
          level: 'fatal',
          culprit: 'src/queue/consumer.ts in ackJob',
          event: {
            title: 'RedisConnectionError: ETIMEDOUT 10.0.4.18:6379',
            environment: 'production',
          },
        },
        normalized: {
          provider: 'sentry',
          event: 'event_alert',
          title: 'RedisConnectionError: ETIMEDOUT 10.0.4.18:6379',
          summary: '位置：src/queue/consumer.ts in ackJob | 环境：production',
          actor: 'Sentry',
          repo: 'order-worker',
          branch: 'production',
          severity: 'fatal',
          status: 'triggered',
          url: 'https://sentry.example.com/issues/77209/',
          timestamp: daysAgoIso(0, 8, 45),
          extra: {},
        },
        matchedRuleIds: ['rule_sentry_error'],
        matchedRuleNames: ['生产高危异常实时告警'],
        actionResults: [
          {
            ruleId: 'rule_sentry_error',
            ruleName: '生产高危异常实时告警',
            actionType: 'dootask_message',
            targetLabel: '成员 #1',
            ok: false,
            message: '尚未初始化「集成助手」机器人凭据，请管理员保存任一规则后自动激活',
            durationMs: 12,
          },
        ],
        errorMessage: '1 个动作执行失败',
        durationMs: 28,
        days: 0,
        hour: 8,
        min: 45,
      },
      {
        id: 'dlv_demo_08',
        connectorId: 'conn_github_main',
        connectorName: 'GitHub 主仓库代码与发布',
        connectorSlug: 'github-main',
        provider: 'github',
        status: 'success',
        httpStatus: 200,
        eventType: 'push',
        signatureValid: 1,
        headers: { 'x-github-event': 'push' },
        payload: {
          ref: 'refs/heads/main',
          pusher: { name: 'linmiao' },
          repository: { full_name: 'dootask/core' },
          head_commit: { message: 'perf(db): add composite index on deliveries' },
          commits: [{ id: 'a91f02b', message: 'perf(db): add composite index on deliveries' }],
        },
        normalized: {
          provider: 'github',
          event: 'push',
          title: 'perf(db): add composite index on deliveries',
          summary: '共推送 1 个提交：perf(db): add composite index on deliveries',
          actor: 'linmiao',
          repo: 'dootask/core',
          branch: 'main',
          severity: 'info',
          status: 'pushed',
          url: 'https://github.com/dootask/core',
          timestamp: daysAgoIso(0, 10, 5),
          extra: { commitCount: 1 },
        },
        matchedRuleIds: ['rule_gh_main_push'],
        matchedRuleNames: ['主干分支推送与 PR 合并通知'],
        actionResults: [
          {
            ruleId: 'rule_gh_main_push',
            ruleName: '主干分支推送与 PR 合并通知',
            actionType: 'dootask_message',
            targetLabel: '成员 #1',
            ok: true,
            message: '已推送 Markdown 卡片',
            durationMs: 44,
          },
        ],
        errorMessage: null,
        durationMs: 58,
        days: 0,
        hour: 10,
        min: 5,
      },
    ]

    for (const s of samples) {
      insertDelivery.run(
        s.id,
        s.connectorId,
        s.connectorName,
        s.connectorSlug,
        s.provider,
        s.status,
        s.httpStatus,
        s.eventType,
        s.signatureValid,
        JSON.stringify(s.headers),
        JSON.stringify(s.payload),
        s.normalized ? JSON.stringify(s.normalized) : null,
        JSON.stringify(s.matchedRuleIds),
        JSON.stringify(s.matchedRuleNames),
        JSON.stringify(s.actionResults),
        s.errorMessage,
        s.durationMs,
        0,
        null,
        daysAgoIso(s.days, s.hour, s.min),
      )
    }
  })

  tx()
}

export function getDb(): Database.Database {
  const g = globalThis as unknown as Record<symbol, Database.Database | undefined>
  if (g[DB_SYMBOL]) {
    return g[DB_SYMBOL]!
  }

  const dbPath = resolveDbPath()
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true })
  }

  const db = new Database(dbPath)
  initSchema(db)
  seedIfEmpty(db)

  g[DB_SYMBOL] = db
  return db
}

export function resetDbForTesting(customDb?: Database.Database): Database.Database {
  const g = globalThis as unknown as Record<symbol, Database.Database | undefined>
  if (g[DB_SYMBOL]) {
    try {
      g[DB_SYMBOL]!.close()
    } catch {
      // ignore
    }
  }
  const db = customDb ?? new Database(':memory:')
  initSchema(db)
  g[DB_SYMBOL] = db
  return db
}

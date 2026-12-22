# 集成与自动化中心（`webhook-hub`）

面向研发与运维团队的 DooTask 入站 Webhook 与自动化集成中心插件（`v0.2.0`）。

## 核心能力

- **6 套开箱即用连接器模板**：GitHub（`X-Hub-Signature-256`）、GitLab（`X-Gitlab-Token`）、Gitea（`X-Gitea-Signature`）、Sentry、Prometheus / Alertmanager、通用 JSON Webhook（`X-Webhook-Secret` / `X-Signature-256`）。
- **独立公开免登录入站端点**：每个连接器自动分配 `/apps/webhook-hub/hooks/<slug>`，严格验签（失败返回 `HTTP 401` 并记录审计日志），密钥默认掩码展示并支持一键重置。
- **可视化路由与三类动作编排**：按事件类型与点路径字段条件（`equals` / `not_equals` / `contains` / `regex`）组合匹配，支持自由组合：
  - **动作 A**：通过「集成助手」机器人推送美化 Markdown 卡片至 DooTask 成员或群组（保存规则自动尝试拉群）。
  - **动作 B**：自动创建 DooTask 任务（并在日志详情始终支持原生 `addTask` 弹窗转任务）。
  - **动作 C**：出站 HTTP Webhook 转发（`POST` / `PUT`、SSRF 防护、自定义请求头自动脱敏、JSON 模板变量渲染、1–15s 超时及网络错误 / 429 / 5xx 指数退避自动重试）。
- **告警聚合防风暴与静默维护窗口**：支持按指纹模板配置同窗口聚合去重（下一周期放行自动附带上一周期抑制摘要），支持跨午夜/日间静默维护时段及 `critical` / `error` 严重告警穿透。
- **测试模拟器与一键重放**：内置各平台样例 Payload 自动签名模拟投递，支持投递日志检索（含「聚合去重」「静默抑制」状态）、详情抽屉查看与人工一键重放（绕过静默/去重）。
- **异常告警、菜单角标与统计看板**：投递失败支持 5 分钟防抖私信告警管理员、近 24h 失败数角标同步、近 7 天投递趋势与来源分布看板，以及 60 秒短链 CSV 导出。

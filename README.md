# Webhook & DevOps Hub (`webhook-hub`)

Inbound webhook hub and DevOps automation center for DooTask (`v0.3.0`).

## Features

- **10 Built-in Connector Templates**: GitHub, GitLab, Gitea, Sentry, Prometheus / Alertmanager, **Jenkins**, **Aliyun Yunxiao / Coding DevOps**, **Alibaba Cloud Monitor** (JSON & form-urlencoded), **Tencent Cloud Monitor**, and Generic JSON Webhook.
- **WYSIWYG Live Card & Outbound JSON Preview**: Clickable template variable chips and real-time DooTask bot chat card & outbound JSON body preview powered by a shared renderer.
- **Public Unauthenticated Ingest**: Each connector exposes `/apps/webhook-hub/hooks/<slug>` with strict signature verification (`HTTP 401` on mismatch), sanitized header snapshots, and full delivery auditing.
- **Visual Routing Rules & Multi-Action Orchestration**: Match by event type and dot-path field conditions (`equals`, `not_equals`, `contains`, `regex`) to combine:
  - **Action A**: DooTask bot Markdown cards (private message or group chat with automatic bot join).
  - **Action B**: Automatic DooTask task creation.
  - **Action C**: Outbound HTTP Webhook forwarding (`POST` / `PUT`, SSRF protection, sanitized custom headers, JSON body template, configurable timeout, and exponential backoff retries on network errors / 429 / 5xx).
- **Alert Storm Prevention & Quiet Hours**: Per-rule fingerprint deduplication window with next-cycle suppression summary, plus overnight/daytime quiet hours with optional `critical`/`error` bypass.
- **Simulator, Logs & One-Click Replay**: Send signed test payloads directly through the live ingest pipeline, inspect normalized events, suppression/dedup reasons, and outbound HTTP call results, replay deliveries (bypassing quiet hours/dedup), or convert any delivery into a DooTask task via native `addTask`.
- **Failure Alerts, App Badge & Analytics**: 5-minute debounced admin failure alerts via the "集成助手" bot, 24h failure badge sync, 7-day analytics dashboard, and 60s short-link CSV export.

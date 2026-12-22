# Webhook & DevOps Hub (`webhook-hub`)

Inbound webhook hub and DevOps automation center for DooTask.

## Features

- **6 Built-in Connector Templates**: GitHub (`X-Hub-Signature-256`), GitLab (`X-Gitlab-Token`), Gitea (`X-Gitea-Signature`), Sentry, Prometheus / Alertmanager, and Generic JSON Webhook (`X-Webhook-Secret` / `X-Signature-256`).
- **Public Unauthenticated Ingest**: Each connector exposes `/apps/webhook-hub/hooks/<slug>` with strict signature verification (`HTTP 401` on mismatch), sanitized header snapshots, and full delivery auditing.
- **Visual Routing Rules**: Match by event type and dot-path field conditions (`equals`, `not_equals`, `contains`, `regex`) to trigger DooTask bot Markdown cards (private message or group chat with automatic bot join) and/or DooTask task creation.
- **Simulator & One-Click Replay**: Send signed test payloads directly through the live ingest pipeline, inspect normalized events and action results, replay deliveries, or convert any delivery into a DooTask task via native `addTask`.
- **Failure Alerts, App Badge & Analytics**: 5-minute debounced admin failure alerts via the "集成助手" bot, 24h failure badge sync, 7-day analytics dashboard, and 60s short-link CSV export.

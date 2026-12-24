# Changelog

## 0.3.0

- **4 Domestic DevOps & Cloud Monitoring Connector Templates (6 -> 10)**: Added **Jenkins** (`X-Jenkins-Token` / `X-Webhook-Secret` / `X-Signature-256`), **Aliyun Yunxiao / Coding DevOps** (`X-Yunxiao-Token` / `X-Coding-Signature` HMAC-SHA1/SHA256), **Alibaba Cloud Monitor (`aliyun_cms`)** (supporting both JSON and `application/x-www-form-urlencoded` payloads + `?token=` verification), and **Tencent Cloud Monitor (`tencent_monitor`)** with dedicated parsers, setup guides, cURL examples, and test simulator payloads.
- **WYSIWYG Live Message Card & Outbound Body Preview**: Extracted a shared pure template renderer used by both the routing rule editor and backend delivery engine. Added clickable variable chips, a live DooTask bot chat card preview (with dedup hint and `.open-micro-app` button preview, collapsible on mobile), and a live formatted JSON preview for Action C outbound webhooks.
- **Mobile Header Alignment**: Preserved capsule-aligned mobile header and drawer button heights.

## 0.2.0

- Alert storm prevention (fingerprint deduplication) & quiet maintenance hours.
- Action C outbound HTTP webhook forwarding with SSRF guard and exponential backoff retries.
- Deep-link query cleanup (`tab` / `deliveryId`).

## 0.1.0

- Initial release of Webhook & DevOps Hub (`webhook-hub`).

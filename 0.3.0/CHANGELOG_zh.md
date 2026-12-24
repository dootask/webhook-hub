# 更新日志

## 0.3.0

- **新增 4 套国内高频研发/运维连接器模板（6 → 10 套）**：新增 **Jenkins 构建通知**（`X-Jenkins-Token` / `X-Webhook-Secret` / `X-Signature-256`）、**阿里云效 / Coding DevOps**（`X-Yunxiao-Token` / `X-Coding-Signature` HMAC-SHA1/SHA256）、**阿里云监控告警（`aliyun_cms`）**（同时兼容 JSON 与 `application/x-www-form-urlencoded` 回调体及 `?token=` 验签）以及 **腾讯云可观测/云监控告警（`tencent_monitor`）**，配套专属解析器、接入指引、cURL 示例与测试模拟器样例。
- **消息模板可视化实时卡片预览（所见即所得）**：抽取前后端共享纯函数模板渲染器；在路由规则编辑抽屉提供快捷变量芯片一键插入、DooTask 聊天卡片实时预览（含加粗标题、正文、去重提示与 `.open-micro-app` 按钮，移动端支持折叠展开），并为动作 C 出站 Webhook 提供实时格式化 JSON Body 预览。
- **移动端体验保持**：保留手机端顶栏与抽屉按钮对齐宿主胶囊高度修复。

## 0.2.0

- 告警聚合防风暴（同指纹去重）与静默维护窗口。
- 动作 C 出站 HTTP Webhook 转发（SSRF 防护、敏感头脱敏、指数退避重试）。
- 深链参数（`tab` / `deliveryId`）消费后自动清理。

## 0.1.0

- 集成与自动化中心（`webhook-hub`）首个正式版本发布。

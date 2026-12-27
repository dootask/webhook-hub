# 集成与自动化中心

把代码托管、持续集成、监控告警与业务系统的事件消息统一接入 DooTask 群聊，智能降噪过滤，重要通知不错过。

<!-- github-only-start -->
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/preview_dark.png">
  <img alt="集成与自动化中心界面预览" src="docs/preview.png">
</picture>
<!-- github-only-end -->

## 核心功能

- **10 套主流平台开箱模板**：预置 GitHub、GitLab、Gitea、Jenkins、云效、Sentry、Prometheus、阿里云与腾讯云监控及通用模板。
- **防风暴聚合与静默时段**：短时间内重复触发的相同告警自动合并，夜间或非工作时段按策略静默，告别消息轰炸。
- **消息卡片实时预览**：配置规则时即时预览推送到 DooTask 群聊的排版效果，支持一键模拟测试。
- **灵活转发与失败重放**：支持按条件同时转发到多个群聊或外部接收地址，历史记录随时查看并一键重放。
- **安全校验与全量投递日志**：支持接入密钥校验，完整留存每一次接收与发送明细，排查联动问题一目了然。

## 适用场景

- 研发团队：代码提交、合并请求、构建发布结果实时同步至项目群
- 运维团队：服务器与云监控异常告警降噪聚合，快速定位线上故障
- 业务运营：将第三方表单、商城或外部系统事件自动推送到协作群

## 快速上手

1. 点击「新建接入」，选择对应平台模板并绑定目标 DooTask 群聊。
2. 复制生成的接入地址与密钥，粘贴到第三方平台的通知配置中。
3. 点击「模拟测试」确认群内卡片效果，后续可在日志页监控与重放记录。

<!-- github-only-start -->
---

## 关于 DooTask

本插件为开源项目协作与即时通讯平台 **[DooTask](https://github.com/kuaifan/dootask)** 的官方生态应用，安装 DooTask 后即可在应用商店一键启用。

- 主程序源码：[https://github.com/kuaifan/dootask](https://github.com/kuaifan/dootask)
- 官方网站：[https://www.dootask.com](https://www.dootask.com)
<!-- github-only-end -->

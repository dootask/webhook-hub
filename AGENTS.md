# Webhook & DevOps Hub (`webhook-hub`) — Engineering Notes

## Layout & BasePath
- AppID: `webhook-hub`
- Image: `dootask/webhook-hub:0.3.1` (keep `0.1.0/`, `0.2.0/`, `0.3.0/` immutable, release new versions under `0.3.1/`)
- BasePath: `/apps/webhook-hub` (aligned across `src/vite.config.ts`, `src/src/router.tsx`, `0.3.1/nginx.conf`, `0.3.1/config.yml`, `0.3.1/openapi.yaml`)
- Runtime: Single-process TanStack Start (Vite + Nitro SSR) on port `3000`, SQLite WAL at `/app/data/webhook-hub.db` (singleton on `globalThis[Symbol.for('webhook-hub.db.singleton')]`).

## Critical Conventions
1. **DooTask Server Paths**: All `DooTaskClient` calls MUST include `/api/` prefix (e.g. `/api/dialog/lists`, `/api/dialog/group/adduser`, `/api/dialog/msg/sendtext`, `/api/project/lists`, `/api/project/task/add`). `0.1.0/config.yml` `permissions` MUST NOT include `api/` prefix.
2. **CSS Hash Parity**: `src/src/styles.css` starts with `@import 'tailwindcss' source('./');`. Both `src/.gitignore` and `src/.dockerignore` ignore `.output`, `.tanstack`, `node_modules`, `data`, `*.db*`. After `pnpm build`, verify client and SSR CSS asset hashes match.
3. **Auto Language**: Follow `?lang={system_lang}` + `@dootask/tools` `getLanguage()` / `onLanguageChange()` (`zh*` -> `zh`, else `en`). Never render a manual language switcher.
4. **Host Alignment**: Transparent `body`, `html.style.colorScheme` synced with theme, DooTask green primary tokens, capsule + safe area CSS variables via `host-layout.ts` (never CSS `env()`), centralized `onNativeBack`, `dialog.confirm` for destructive/critical actions, `openUserCard` on user chips, `collisionPadding` on Radix popovers/selects.

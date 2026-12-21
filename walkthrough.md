# Security Summary

## Reviewed Files & Scope
- `server.ts` (auth, webhooks, SSE authentication, Live Chat reply/inbound/sync, media attachment validation, security headers, body limits, atomic JSON persistence)
- `src/utils/sseClient.ts`, `src/main.tsx`, `src/App.tsx`
- `src/components/LiveChatView.tsx`, `src/components/BotMessagingHubView.tsx`, `src/components/IntegrationsView.tsx`, `src/components/ModuleWebhooksPanel.tsx`, `src/components/OmnichannelBroadcastPanel.tsx`, `src/components/ProxyPoolPanel.tsx`
- `src/components/WordPressIntegration.tsx`
- `public/telepulse-crm/telepulse-crm.php`, `public/telepulse-crm/readme.txt`, `public/telepulse-crm.zip`
- `public/optin-form.html`, `public/robots.txt`, `index.html`, `.env.example`

## Issues Resolved

| Issue | Status | Mitigation |
| --- | --- | --- |
| Hardcoded fallback admin password in `server.ts` | Fixed | Removed default fallback password; unset `ADMIN_PASSWORD` now leaves password unconfigured so first-run bootstrap flow executes safely. |
| Optional Telegram webhook secret allowing forged `/start` consent | Fixed | `/telegram-webhook` now fails closed (`503` if `TELEGRAM_WEBHOOK_SECRET` is unset, `401` on mismatch via timing-safe comparison). |
| Non-timing-safe webhook secret comparisons | Fixed | Added `verifyTimingSafeSecret()` using `crypto.timingSafeEqual` across Telegram, omnichannel inbound, and OTP gateway webhooks. |
| Bearer tokens passed in SSE query strings & unauthenticated SSE clients | Fixed | Removed `?token=` query auth; added single-use 30s tickets (`POST /api/events/ticket`) and wired `openAuthenticatedEventSource` across all 6 SSE consumers. |
| Unvalidated Live Chat attachments (potential SVG/HTML/script payloads) | Fixed | Enforced allowlisted MIME types, blocked executable/SVG/HTML extensions, and capped attachment payload size (~8 MB) on both client and server. |
| Unauthenticated `/api/health` leaking session counts/engine metadata | Fixed | Returns only `{ status, serverTime }` when unauthenticated. |
| Missing HTTP hardening headers & broad 25 MB body limit | Fixed | Disabled `x-powered-by`, added CSP/HSTS/nosniff/Referrer-Policy headers, and scoped 25 MB body limits to specific upload/bulk prefixes (`1mb` default). |
| WordPress plugin missing CSRF nonces, overly broad `edit_posts` capability, unvalidated SMS URL (SSRF risk), exposed secret inputs, and hardcoded credentials | Fixed | Upgraded plugin to `2.4.0`: added `check_ajax_referer` nonces to all 9 AJAX handlers and JS calls, restricted menus/AJAX to `manage_options`, added `sanitize_callback` on `register_setting`, added `is_safe_external_url()` SSRF validation (blocking localhost/private/metadata IPs), masked secret inputs as `type="password"`, removed hardcoded Telegram API ID/hash and stale preview URL, and rebuilt `public/telepulse-crm.zip`. |
| Unsafe DOM insertion (`innerHTML`) in WordPress plugin & `WordPressIntegration.tsx` snippet | Fixed | Replaced dynamic `innerHTML` rendering with `document.createElement` + `textContent` and included WordPress nonce in the generated snippet. |
| Live Chat missing real file reading, fake voice timer, dropped media on backend, and sequential MTProto sync stalls | Fixed | Implemented real `MediaRecorder` voice capture, `FileReader` document reading, attachment persistence + Telegram Bot API media sending (`sendPhoto`/`sendDocument`/`sendVoice`), optimistic composer clearing, and parallelized `Promise.allSettled` MTProto dialog syncing. |
| Opt-in form spam susceptibility & missing bilingual clarity | Fixed | Added `website_url` honeypot check on form and backend `POST /api/subscribers`, plus bilingual English/বাংলা labels and privacy notice. |
| Exposed Telegram API hash in git history / prior plugin bundle | Needs Follow-Up | Rotate/regenerate `api_hash` on `my.telegram.org` and update server `.env`. |
| Hardcoded admin emails in `firestore.rules` & `firestoreSyncService.ts` | Needs Follow-Up | Review before deploying `firestore.rules` and manage admin access via `ADMIN_GOOGLE_EMAIL` / custom claims. |
| Renamed JPEG used as `favicon.ico` & single-file `server.ts` / JSON persistence | Needs Follow-Up | Replace `public/favicon.ico` with a real ICO/PNG; consider modularizing `server.ts` and migrating to PostgreSQL/Firestore for multi-instance scaling. |

## Safeguards Verified

| Control | Verification |
| --- | --- |
| Fail-closed Telegram webhook | `POST /telegram-webhook` without `TELEGRAM_WEBHOOK_SECRET` returns `HTTP 503`. |
| Ticket-based SSE authentication | `POST /api/events/ticket`, `GET /api/events`, and `GET /api/events?ticket=bad` all return `HTTP 401`. |
| Protected Live Chat reply API | Unauthenticated `POST /api/inbox/reply` returns `HTTP 401`. |
| Minimized health endpoint & security headers | `GET /api/health` returns only `{ status: "ok", serverTime }` with `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `X-Permitted-Cross-Domain-Policies: none`, `Content-Security-Policy`, and no `X-Powered-By`. |
| Hardcoded credential removal | Repository grep (excluding `node_modules`, `dist`, `.git`, `.pylibs`, zips) confirms no remaining hardcoded fallback password or exposed Telegram API hash. |
| Type checking & production bundle | `tsc --noEmit` and `vite build` both succeeded with zero errors. |

## PoC Verification

1. **Unauthenticated SSE access rejected**:
   - Command: `curl -sS -o /dev/null -w "%{http_code}" http://127.0.0.1:3000/api/events` and `?ticket=bad`
   - Result: `401` for both, confirming query-string bearer bypass is closed and invalid tickets are rejected.
2. **Fail-closed Telegram webhook**:
   - Command: `curl -sS -X POST -H "Content-Type: application/json" -d '{"message":{"text":"/start"}}' http://127.0.0.1:3000/telegram-webhook`
   - Result: `HTTP 503` with `{"ok":false,"error":"Telegram webhook secret is not configured on the server (set TELEGRAM_WEBHOOK_SECRET)."}` — forged `/start` requests cannot create consent records.
3. **Unauthenticated health information minimization**:
   - Command: `curl -sS -i http://127.0.0.1:3000/api/health`
   - Result: `200 OK` returning only `{"status":"ok","serverTime":"..."}` with CSP, nosniff, and no `X-Powered-By`.
4. **WordPress AJAX CSRF & SSRF hardening trace**:
   - Every `wp_ajax_*` handler in `public/telepulse-crm/telepulse-crm.php` invokes `check_ajax_referer('telepulse_ajax_nonce', 'nonce')` and `current_user_can('manage_options')` prior to reading credentials or calling Telegram/SMS APIs.
   - Any non-HTTP(S), localhost, private RFC1918, or metadata (`169.254.169.254`) URL passed to `sms_url` or `app_url` is rejected by `is_safe_external_url()` and outbound SMS GET calls use `redirection => 0`.
5. **Client/Server Live Chat attachment filtering**:
   - Client blocks unsafe document extensions and non-image photo MIME types with an 8 MB limit; server re-validates MIME prefixes, extensions, and payload length inside `sanitizeChatAttachment()` before storing or broadcasting.
6. **Note on live PHP syntax execution**:
   - `php` CLI is not installed in this container, so `php -l` should be run on the target hosting server or WordPress server after uploading `public/telepulse-crm.zip`.

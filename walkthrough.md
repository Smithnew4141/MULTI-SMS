# Security Summary

- **Strict Role-Based Access Control (RBAC)**:
  - Restricted `Live Chat` (`live_chat` tab, SSE `inbox:new_message` updates, chat inbox unread indicators, and chat history endpoints) exclusively to `admin` and `editor` roles; completely removed Live Chat visibility and routing for `moderator` and `viewer` roles.
  - Restricted Omnichannel header metadata (`"Omnichannel Live Chat · ..."`) and active Userbot count banners (`"Customer Live Chat (...) / N Userbots Active · Omnichannel"`) exclusively to the `admin` role.
  - Enforced server-side `requireAdminToken` guards on destructive Live Chat History deletion (`DELETE /api/crm/chat-history`) and Activity/Audit Log deletion (`DELETE /api/audit-logs`), as well as `requireTeamManagerToken` / `requireAuthToken` guards across `/api/events`, `/api/audit-logs`, `/api/optin-leads/*`, `/api/omnichannel/google-voice/create-account`, and `/api/omnichannel/instagram/login`.
- **1-Click 8-Platform Authentication & Admin Approval**:
  - Supported 1-click sign-in across Telegram, WhatsApp, Viber, Facebook, TikTok, Snapchat, Instagram, and Gmail via `POST /api/auth/one-click-login`, reusing existing verified platform sessions or credentials only for approved accounts, and routing unapproved accounts through the Administrator approval queue before granting portal access.
- **Google Maps, Google Voice (US/CA Proxy), & Instagram Hardening**:
  - Expanded Google Maps Places contact extraction worldwide up to `5,000` places with pagination and immediate halt handling on `429`/`403`/`400` responses; kept all Google Maps API credentials server-side.
  - Implemented 1-click Google Voice account provisioning (`POST /api/omnichannel/google-voice/create-account`) enforcing automated US/Canada proxy node selection (`verifyUsCaProxyNode`) and SSRF/private-IP blocking.
  - Implemented Instagram account credential / Graph API connection (`POST /api/omnichannel/instagram/login`) for bulk promotional dispatch.
- **Firestore Security Rules & File Hygiene**:
  - Updated and deployed `firestore.rules` (validated with `@firebase/eslint-plugin-security-rules`) enforcing owner-scoped reads/writes and immutable schema boundaries across all collections.
  - Removed obsolete repository artifacts (`/bun.lock` and unreferenced `/public/assets/aistudio/`) and added client **Clear Cache** and **Refresh** header controls.

## PoC Verification

All TypeScript compilation (`npx tsc --noEmit` -> exit 0), production bundling (`npm run build` -> succeeded), and Firestore rules linting (`npx eslint firestore.rules` -> exit 0) completed cleanly after the final edits. Live endpoint verification against `http://127.0.0.1:3000`:

```text
=== GET /api/health ===
{"status":"ok","engine":"TelePulse Multi-Session MTProto 2.0 Engine","activeSessions":1,"totalSessions":1,"serverTime":"2026-12-12T03:45:46.892Z"}
HTTP_STATUS:200

=== GET /api/events ===
{"success":false,"error":"Authentication required. Please log in with valid credentials."}
HTTP_STATUS:401

=== GET /api/audit-logs ===
{"success":false,"error":"Authentication required. Please log in with valid credentials."}
HTTP_STATUS:401

=== DELETE /api/crm/chat-history ===
{"success":false,"error":"Administrator authentication required."}
HTTP_STATUS:401

=== POST /api/omnichannel/google-voice/create-account ===
{"success":false,"error":"Authentication required."}
HTTP_STATUS:401

=== POST /api/omnichannel/instagram/login ===
{"success":false,"error":"Authentication required."}
HTTP_STATUS:401

=== POST /api/optin-leads/use-as-contacts ===
{"success":false,"error":"Authentication required."}
HTTP_STATUS:401

=== POST /api/auth/one-click-login ===
{"success":false,"error":"Unsupported login platform."}
HTTP_STATUS:400
```

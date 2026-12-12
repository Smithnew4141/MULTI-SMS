# Telegram Opt-In Broadcast System — Setup & System Guide

This system is a consent-based (Opt-In) Telegram Bot messaging and auto-recovery platform integrated with TelePulse CRM. It only dispatches direct campaigns to users who have explicitly pressed `/start` on your Telegram Bot or provided a verified `chat_id`.

## Active Files & Modules

| File / Path | Purpose |
|---|---|
| `public/optin-form.html` (`/optin-form.html`) | Public web opt-in form — collects name, phone, explicit consent checkbox, and submits to `/api/subscribers` |
| `server.ts` (`/api/subscribers`, `/telegram-webhook`, `/api/bot/set-webhook`, `/api/bot/broadcast-verified`, `/api/bot/campaign-logs`) | Handles subscriber intake, live `getUpdates` polling + HTTPS webhooks, verified-only HTML broadcast (1200ms rate throttle & auto-unsubscribe), and campaign logs |
| `src/components/BotMessagingHubView.tsx` | Bot token management, webhook registration, Verified Subscribers HTML Broadcast composer, Campaign Logs tab, and Consent Recovery queue |

## Step-by-Step Setup & Usage

1. **Create a Bot**: Message `@BotFather` on Telegram, run `/newbot` to create your bot, and copy the bot token.
2. **Connect Bot in TelePulse**: Open **Bot System & Recovery**, paste your Bot Token, click **Verify Token**, and click **Connect & Save Bot** (or set `BOT_TOKEN` and optional `TELEGRAM_WEBHOOK_SECRET` in `.env`).
3. **Launch the Web Opt-In Form**:
   - The form is live at `/optin-form.html` and automatically loads your connected Bot Username and `/api/subscribers`.
   - When a customer submits their Name, Phone Number, and checks the consent box, a `pending` subscriber record is created and they are redirected to `https://t.me/<BOT_USERNAME>?start=cust_<subscriberId>`.
4. **Automatic Consent Verification (Live Polling + Optional Webhook)**:
   - As soon as the user taps `/start` in Telegram (via the 5-second background poller or `/telegram-webhook`), their status updates to `verified`, their `chatId` links to CRM Contacts, and any queued messages are auto-delivered.
   - On a public HTTPS domain, click **Register Webhook** in **Bot System & Recovery** to activate `/telegram-webhook` directly (background polling pauses automatically while webhook mode is active), or register manually:
     ```bash
     curl "https://api.telegram.org/bot<BOT_TOKEN>/setWebhook?url=https://yourdomain.com/telegram-webhook"
     ```
5. **Verified Subscriber Broadcasts & Campaign Logs**:
   - Use **Verified Subscribers Broadcast (HTML & Auto-Unsubscribe)** in **Bot System & Recovery** to send HTML (`<b>`, `<i>`, `<a href="...">`) or plain text campaigns exclusively to `verified` and non-unsubscribed subscribers (default 1200ms delay).
   - If a user blocks the bot or returns `chat not found`, the system automatically marks them as `unsubscribed` and records campaign metrics in **Campaign Logs** (and `/users/{uid}/campaignLogs` when signed into Firebase).
   - You can also trigger verified broadcasts via API:
     ```bash
     curl -X POST http://localhost:3000/api/bot/broadcast-verified -H "Content-Type: application/json" -d '{"message":"<b>New Offer!</b>","parseMode":"HTML","delayMs":1200}'
     ```

## Consent & Subscriber Schema

**Pending & Verified Web Subscribers (`botRecoveryStore.pendingWebSubscribers` & `subscribers`):**
```
{
  subscriberId: string,
  name: string,
  phone: string,
  chatId: string | null,
  status: "pending" | "verified" | "unsubscribed",
  consentGiven: boolean,
  consentDate: string,
  source: "web_optin_form" | "bot_start" | "deep_link_optin" | "contact_share"
}
```

## Notes

- Contacts in `pending` state (who have never sent `/start` to your bot) are never cold-DM'd; instead they are queued in **Consent Recovery** with a personalized deep link and delivered immediately after opt-in.
- Users who send `/stop`, `STOP`, `/unsubscribe`, or block the bot are automatically marked `opted_out` and excluded from future broadcasts.
- Bulk dispatch applies configurable per-message rate throttling and `429 retry_after` cooldown protection to stay within Telegram API limits.

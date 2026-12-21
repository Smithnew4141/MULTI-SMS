# TelePulse Enterprise — Linux SSH Deployment Guide

This package is a clean, production-ready source archive. It intentionally excludes `node_modules/`, `dist/`, `.env`, local `.mtproto-session.json`, `.telepulse-*.json`, `.git/`, and `.gmp_cache/` so no secrets or stale session state are shipped.

## 1. Prerequisites on Your Server (Ubuntu / Debian)

```bash
sudo apt update && sudo apt install -y unzip curl nginx certbot python3-certbot-nginx
# Install Node.js 22 LTS (recommended)
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
sudo npm install -g pm2
```

(Optional, only if using the Python Telethon engine: `sudo apt install -y python3 python3-pip`.)

## 2. Upload & Extract the Website

Upload `telepulse-website-deploy.zip` to your server (for example via `scp` or SFTP), then run:

```bash
sudo mkdir -p /var/www/telepulse
sudo unzip -o telepulse-website-deploy.zip -d /var/www/telepulse
cd /var/www/telepulse
```

## 3. Install Dependencies

```bash
npm ci || npm install --legacy-peer-deps
```

## 4. Configure Environment Secrets (`.env`)

Copy `.env.example` to `.env` and fill in strong, unique secrets:

```bash
cp .env.example .env
chmod 600 .env
nano .env
```

Recommended secrets to generate on the server:

```bash
# Generate 32-byte hex secrets
openssl rand -hex 32   # use separately for SESSION_SECRET, TELEGRAM_WEBHOOK_SECRET, OMNICHANNEL_WEBHOOK_SECRET, OTP_WEBHOOK_SECRET
```

Key variables to set in `.env`:

- `NODE_ENV=production`
- `PORT=3000`
- `ADMIN_PASSWORD=` *(Strong password — there is no longer a hardcoded default password. If left empty, complete first-run setup via the bootstrap-admin flow.)*
- `ADMIN_GOOGLE_EMAIL=` *(Your Google admin email, if using Google admin sign-in)*
- `SESSION_SECRET=` *(Random 32-byte hex)*
- `TELEGRAM_WEBHOOK_SECRET=` *(Required — `/telegram-webhook` fails closed with HTTP 503 if unset)*
- `OMNICHANNEL_WEBHOOK_SECRET=` *(Required for `/api/omnichannel/inbound`)*
- `OTP_WEBHOOK_SECRET=` *(Required for `/api/otp-gateway/webhook`)*
- `BOT_TOKEN=` *(Your `@BotFather` token)*
- `TELEGRAM_API_ID=` / `TELEGRAM_API_HASH=` *(Create fresh values at https://my.telegram.org — rotate any previously exposed credentials)*
- `RESEND_API_KEY=` & `RESEND_FROM_EMAIL=` *(Optional, for email delivery)*
- `GOOGLE_VOICE_RELAY_URL=` *(Optional, external relay for Google Voice SMS)*

## 5. Build & Start with PM2

```bash
npm run build
NODE_ENV=production pm2 start npm --name telepulse -- start
pm2 save
pm2 startup
```

Check status & logs:

```bash
pm2 status
pm2 logs telepulse --lines 50
curl -sS http://127.0.0.1:3000/api/health
```

Expected health response (unauthenticated):
```json
{"status":"ok","serverTime":"..."}
```

## 6. Configure Nginx Reverse Proxy + SSL + SSE Streaming

Create `/etc/nginx/sites-available/telepulse`:

```nginx
server {
    listen 80;
    server_name your-domain.com www.your-domain.com;

    client_max_body_size 30m;

    location /api/events {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_buffering off;
        proxy_cache off;
        chunked_transfer_encoding off;
        proxy_read_timeout 86400s;
    }

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Enable the site and install free HTTPS via Let's Encrypt:

```bash
sudo ln -sf /etc/nginx/sites-available/telepulse /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d your-domain.com -d www.your-domain.com
```

## 7. Security & Operations Checklist After Launch

1. **Rotate credentials**: If your previous Telegram API hash (`my.telegram.org`) or bot token was ever shared or committed, revoke/regenerate it immediately.
2. **WordPress Plugin**: Re-upload the refreshed plugin from `public/telepulse-crm.zip` (`v2.4.0`), then configure your own API ID, API Hash, Bot Token, and Cloud App URL in **WordPress Admin → TelePulse CRM → এপিআই কনফিগারেশন**.
3. **Register Telegram Webhook**: Point your bot webhook to `https://your-domain.com/telegram-webhook` with `secret_token` set to `TELEGRAM_WEBHOOK_SECRET`.
4. **Firebase / Multi-Instance**: Single-server deployments persist state locally to `.telepulse-*.json` atomically. If you run multiple instances behind a load balancer, migrate state to PostgreSQL or Firestore and review `firestore.rules` admin emails before deploying rules.
5. **Favicon**: Replace `public/favicon.ico` (currently a renamed JPEG) with a real `.ico` or `.png` icon for crisp browser tab rendering.
6. **Updating later**:
   ```bash
   cd /var/www/telepulse
   npm ci || npm install --legacy-peer-deps
   npm run build
   pm2 restart telepulse
   ```

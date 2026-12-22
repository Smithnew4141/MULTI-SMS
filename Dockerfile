# Build stage for Telepluse CRM (Google Cloud Run / Google Cloud Server)
FROM node:22-slim AS builder

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

# Runtime stage
FROM node:22-slim AS runner

WORKDIR /app

# Install Python 3 for optional Telethon MTProto worker script
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-pip \
  && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production
ENV PORT=8080
ENV PYTHONPATH=/app/.pylibs

COPY package*.json ./
RUN npm ci

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/public ./public
COPY --from=builder /app/server.ts ./server.ts
COPY --from=builder /app/server ./server
COPY --from=builder /app/scripts ./scripts
COPY --from=builder /app/src/types.ts ./src/types.ts
COPY --from=builder /app/src/utils ./src/utils
COPY --from=builder /app/requirements.txt ./requirements.txt
COPY --from=builder /app/tsconfig.json ./tsconfig.json
COPY --from=builder /app/vite.config.ts ./vite.config.ts

RUN pip3 install --no-cache-dir --break-system-packages --target=/app/.pylibs -r requirements.txt \
  && mkdir -p /app/.telepulse-media

EXPOSE 8080

CMD ["npm", "start"]

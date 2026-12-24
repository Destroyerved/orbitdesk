FROM node:22-slim

WORKDIR /app

COPY package.json package-lock.json ./
COPY packages/protocol/package.json packages/protocol/
COPY server/package.json server/
COPY host/package.json host/
COPY client-desktop/package.json client-desktop/
COPY cli/package.json cli/

RUN ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci --ignore-scripts

COPY packages/protocol packages/protocol
COPY packages/ui packages/ui
COPY server server
COPY web web
COPY website website
COPY scripts/sync-web.mjs scripts/sync-web.mjs

RUN node scripts/sync-web.mjs && \
    npm prune --omit=dev && \
    mkdir -p /data && \
    chown -R node:node /app /data

USER node

ENV NODE_ENV=production \
    ORBIT_HOST=0.0.0.0 \
    ORBIT_PORT=7443 \
    ORBIT_DATA=/data

EXPOSE 7443
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.ORBIT_PORT || 7443) + '/healthz').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server/src/index.js"]

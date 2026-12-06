# syntax=docker/dockerfile:1
FROM node:22.22-alpine AS web
WORKDIR /app/web
COPY web/package.json web/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build

FROM node:22.22-alpine
ENV NODE_ENV=production DATA_DIR=/data PORT=8787
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
# tsx is a devDependency but is how the server runs: install prod deps, then add only tsx.
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev --no-audit --no-fund \
 && npm i --no-save --no-audit --no-fund tsx@"$(node -p "require('./package.json').devDependencies.tsx.replace(/^[^0-9]*/,'')")"
COPY server/ ./
# The server serves ../../web/dist relative to server/src, so keep this layout.
COPY --from=web /app/web/dist /app/web/dist
RUN mkdir /data && chown node:node /data
USER node
# Mount a volume at /data to keep the SQLite file across restarts.
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s CMD wget -qO- http://127.0.0.1:8787/healthz || exit 1
CMD ["npx", "tsx", "src/index.ts"]

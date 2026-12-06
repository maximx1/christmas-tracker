# syntax=docker/dockerfile:1
#
# One image that serves both the API and the built web app.
# No native modules: SQLite is Node's built-in node:sqlite and Node runs the TypeScript server
# directly, so nothing here needs a compiler or tsx.

# ---- build the web app ----
FROM node:26-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# ---- install only what the server needs at runtime ----
FROM node:26-bookworm-slim AS runtime-deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# ---- the image that runs ----
FROM node:26-bookworm-slim
ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0 \
    DB_PATH=/data/christmas.db
WORKDIR /app

COPY --from=runtime-deps /app/node_modules ./node_modules
COPY package.json ./
COPY server ./server
COPY docs/API.md ./docs/API.md
COPY --from=build /app/web/dist ./web/dist

# The database lives in /data; mount a volume there so it outlives the container.
RUN mkdir /data && chown node:node /data
VOLUME /data
USER node
EXPOSE 3000

# Healthy means the process is up and answering.
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + process.env.PORT + '/api/v1/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"

# Run the server directly (not through npm) so it receives stop signals and shuts down cleanly.
CMD ["node", "server/index.ts"]

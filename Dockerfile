# Shared build stage: Vite creates the static frontend and esbuild bundles the
# existing Express/tRPC application without changing its runtime architecture.
FROM node:22-bookworm-slim AS build
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@10.18.0 --activate
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
RUN CI=1 pnpm install --frozen-lockfile
COPY . .
RUN pnpm build && ./node_modules/.bin/esbuild scripts/create-local-admin.ts --platform=node --packages=external --bundle --format=esm --outfile=dist/create-local-admin.js

# The backend keeps the existing Node server and its Drizzle migration tooling.
FROM node:22-bookworm-slim AS backend
ENV NODE_ENV=production PORT=3000
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json /app/pnpm-lock.yaml /app/pnpm-workspace.yaml ./
COPY --from=build /app/dist ./dist
COPY --from=build /app/drizzle ./drizzle
COPY --from=build /app/drizzle.config.ts ./drizzle.config.ts
COPY docker/backend-entrypoint.sh /usr/local/bin/backend-entrypoint
RUN chmod 0555 /usr/local/bin/backend-entrypoint && chown -R node:node /app
USER node
EXPOSE 3000
ENTRYPOINT ["backend-entrypoint"]

# The frontend is static and proxies same-origin API and OAuth requests to Node.
FROM nginx:stable-alpine AS frontend
COPY --from=build /app/dist/public /usr/share/nginx/html
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/ || exit 1

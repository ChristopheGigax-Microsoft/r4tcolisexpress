FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages ./packages
COPY apps ./apps
RUN npm ci && npm run build

FROM node:22-bookworm-slim AS api
WORKDIR /app
COPY --from=build /app/package*.json ./
COPY --from=build /app/apps/api/package.json ./apps/api/package.json
COPY --from=build /app/apps/api/dist ./apps/api/dist
COPY --from=build /app/packages/contracts ./packages/contracts
RUN npm ci --omit=dev --workspace @r4t/api --workspace @r4t/contracts
RUN mkdir -p /app/.private/media && chown node:node /app/.private/media
USER node
EXPOSE 3001
CMD ["node", "apps/api/dist/server.js"]

FROM nginxinc/nginx-unprivileged:stable-alpine AS web
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 8080

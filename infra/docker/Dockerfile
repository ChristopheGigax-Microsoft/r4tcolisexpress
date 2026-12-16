FROM node:22-bookworm-slim AS build
WORKDIR /app/src
COPY src/package.json src/package-lock.json src/tsconfig.base.json ./
COPY src/contracts ./contracts
COPY src/backend ./backend
COPY src/frontend ./frontend
RUN npm ci && npm run build

FROM node:22-bookworm-slim AS api
WORKDIR /app/src
COPY --from=build /app/src/package*.json ./
COPY --from=build /app/src/backend/package.json ./backend/package.json
COPY --from=build /app/src/backend/dist ./backend/dist
COPY --from=build /app/src/contracts ./contracts
RUN npm ci --omit=dev --workspace @r4t/api --workspace @r4t/contracts
RUN mkdir -p /app/.private/media && chown node:node /app/.private/media
USER node
EXPOSE 3001
CMD ["node", "backend/dist/server.js"]

FROM nginxinc/nginx-unprivileged:stable-alpine AS web
COPY --from=build /app/src/frontend/dist /usr/share/nginx/html
COPY infra/docker/nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 8080

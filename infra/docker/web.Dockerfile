# Builds the React app and serves it with nginx, which also proxies /api to the API.
# Build context: repository root.

FROM node:22-alpine AS build
RUN npm install -g pnpm@9.12.3
WORKDIR /repo

COPY package.json pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/web/package.json apps/web/
RUN pnpm install --filter @supportdesk/web...

COPY apps/web apps/web
RUN pnpm --filter @supportdesk/web build

# Test image (not built by compose).
FROM build AS test
CMD ["pnpm", "--filter", "@supportdesk/web", "test"]

FROM nginx:1.27-alpine AS runtime
COPY infra/docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY infra/docker/security-headers.conf /etc/nginx/snippets/security-headers.conf
COPY --from=build /repo/apps/web/dist /usr/share/nginx/html
EXPOSE 80

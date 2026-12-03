# Builds the NestJS API image. The same image runs the API, the worker and migrations.
# Build context: repository root.

FROM node:22-alpine AS build
RUN npm install -g pnpm@9.12.3
WORKDIR /repo

# Install dependencies first for better layer caching.
COPY package.json pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
RUN pnpm install --filter @supportdesk/api...

COPY packages/shared packages/shared
COPY apps/api apps/api
RUN pnpm --filter @supportdesk/shared build \
 && pnpm --filter @supportdesk/api build \
 && pnpm --filter @supportdesk/api deploy --prod /out

# Test image (not built by compose): unit tests, plus e2e when E2E_BASE_URL is set.
FROM build AS test
CMD ["pnpm", "--filter", "@supportdesk/api", "test"]

FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /out ./
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=5 \
  CMD wget -qO- http://127.0.0.1:3000/api/v1/health || exit 1
CMD ["node", "dist/main.js"]

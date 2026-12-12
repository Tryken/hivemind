# syntax=docker/dockerfile:1
# Hivemind server image: NestJS API + built web app in one container (F-30, F-51).

FROM public.ecr.aws/docker/library/node:22-alpine AS build
WORKDIR /repo
RUN corepack enable
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
COPY packages/ui/package.json packages/ui/
RUN pnpm install --frozen-lockfile --filter @ab/server... --filter @ab/web...
COPY tsconfig.base.json vitest.shared.ts ./
COPY design design
COPY packages packages
COPY apps/server apps/server
COPY apps/web apps/web
RUN pnpm --filter @ab/web build && pnpm --filter @ab/server build
RUN pnpm --filter @ab/server deploy --prod --legacy /out

FROM public.ecr.aws/docker/library/node:22-alpine
ENV NODE_ENV=production \
    PORT=3000 \
    WEB_DIST=/app/web \
    MIGRATIONS_FOLDER=/app/drizzle
WORKDIR /app
COPY --from=build /out/node_modules node_modules
COPY --from=build /repo/apps/server/dist dist
COPY --from=build /repo/apps/server/drizzle drizzle
COPY --from=build /repo/apps/web/dist web
ARG APP_VERSION=0.0.0
ENV APP_VERSION=${APP_VERSION}
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
CMD ["node", "dist/main.js"]

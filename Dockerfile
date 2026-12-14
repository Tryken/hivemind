# syntax=docker/dockerfile:1
# Hivemind server image: NestJS API + built web app in one container (F-30, F-51).

# glibc base (onnxruntime-node has no musl build)
FROM public.ecr.aws/docker/library/node:22-bookworm-slim AS build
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
# Download multilingual-e5-small (quantised ONNX) once at build time into /models/multilingual-e5-small
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl && rm -rf /var/lib/apt/lists/* \
 && B=https://huggingface.co/Xenova/multilingual-e5-small/resolve/main && D=/models/multilingual-e5-small \
 && mkdir -p $D/onnx && for f in config.json tokenizer.json tokenizer_config.json special_tokens_map.json; do curl -fsSL -o $D/$f $B/$f; done \
 && curl -fsSL -o $D/onnx/model_quantized.onnx $B/onnx/model_quantized.onnx

FROM public.ecr.aws/docker/library/node:22-bookworm-slim
ENV NODE_ENV=production \
    PORT=3000 \
    WEB_DIST=/app/web \
    MIGRATIONS_FOLDER=/app/drizzle
WORKDIR /app
COPY --from=build /out/node_modules node_modules
# HIVE-72: embedding model baked in, no internet at runtime
COPY --from=build /models /app/models
ENV MODEL_DIR=/app/models
COPY --from=build /repo/apps/server/dist dist
COPY --from=build /repo/apps/server/drizzle drizzle
COPY --from=build /repo/apps/web/dist web
ARG APP_VERSION=0.0.0
ENV APP_VERSION=${APP_VERSION}
# The data volume is root-owned when Docker creates it: the entrypoint hands /app/data to `node` and then
# drops root (setpriv is part of util-linux). Without it the server cannot write attachments or design files.
# own name: the official node image already ships /usr/local/bin/docker-entrypoint.sh
COPY docker-entrypoint.sh /usr/local/bin/hivemind-entrypoint.sh
RUN sed -i 's/\r$//' /usr/local/bin/hivemind-entrypoint.sh \
 && chmod +x /usr/local/bin/hivemind-entrypoint.sh \
 && mkdir -p /app/data && chown node:node /app/data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/local/bin/hivemind-entrypoint.sh"]
CMD ["node", "dist/main.js"]

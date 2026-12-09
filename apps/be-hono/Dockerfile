# Nathara HSE BE — Hono 5 di runtime Bun (SA-HSE-0011 §9).
# Draft untuk DevOps: service `hse-api:4000` di network external `staging-shared`.
# TANPA postgres/redis/minio per-app. Secret via file VPS 600 / compose env.
FROM oven/bun:1.4.4-alpine AS builder
WORKDIR /app
COPY . .
RUN bun install --frozen-lockfile

FROM oven/bun:1.4.4-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/bun.lock ./bun.lock
COPY --from=builder /app/tsconfig.base.json ./tsconfig.base.json
COPY --from=builder /app/apps/be-hono ./apps/be-hono
COPY --from=builder /app/packages/db ./packages/db
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD bun -e 'const r=await fetch("http://127.0.0.1:4000/v1/health"); process.exit(r.ok?0:1)'
CMD ["bun", "run", "src/index.ts"]

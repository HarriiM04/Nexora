FROM node:24-alpine AS builder
WORKDIR /app
COPY services/worker/package.json services/worker/package-lock.json* ./
RUN npm install
COPY prisma ./prisma
COPY services/worker/tsconfig.json ./
COPY services/worker/src ./src
RUN npx prisma generate --schema=./prisma/schema.prisma && npx tsc

FROM node:24-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

COPY --from=builder --chown=node:node /app/package.json ./
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/dist ./dist
COPY --from=builder --chown=node:node /app/prisma ./prisma

USER node
CMD ["node", "dist/index.js"]

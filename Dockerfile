# ---------- Stage 1: install production dependencies ----------
FROM node:20-alpine AS deps
WORKDIR /usr/src/app
COPY app/package*.json ./
RUN npm ci --omit=dev

# ---------- Stage 2: runtime image ----------
FROM node:20-alpine
WORKDIR /usr/src/app

# Run as non-root for security
RUN addgroup -S appgrp && adduser -S appuser -G appgrp

COPY --from=deps /usr/src/app/node_modules ./node_modules
COPY app/ .

ENV NODE_ENV=production \
    PORT=3000

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD wget -qO- http://localhost:3000/health || exit 1

USER appuser
CMD ["node", "server.js"]

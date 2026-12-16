FROM node:22-alpine

WORKDIR /app

# Install production dependencies first for optimal Docker layer caching
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# Copy application source, static frontend, and SQL migrations
COPY src ./src
COPY public ./public
COPY db ./db
COPY scripts ./scripts

ENV NODE_ENV=production
ENV PORT=3000

USER node
EXPOSE 3000

HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1

CMD ["node", "src/server.js"]

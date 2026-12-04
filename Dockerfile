FROM node:20-alpine AS builder
RUN apk add --no-cache python3 make g++ pkgconfig pixman-dev cairo-dev pango-dev jpeg-dev giflib-dev
WORKDIR /app
COPY package*.json ./
RUN npm install --ignore-scripts && npm rebuild
COPY . .
RUN npx nest build

FROM node:20-alpine
RUN apk add --no-cache dumb-init pixman cairo pango jpeg giflib
RUN addgroup -g 1001 -S mediclick && adduser -S mediclick -u 1001
WORKDIR /app
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./
COPY --from=builder /app/public ./public
COPY --from=builder /app/src/database/migrations ./migrations
USER mediclick
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=10s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://127.0.0.1:3000/api/v1/health || exit 1
# dumb-init ensures SIGTERM is forwarded to Node.js for graceful shutdown
# 8 hilos para bcrypt, criptografía y archivos (por defecto Node usa 4)
ENV UV_THREADPOOL_SIZE=8
CMD ["dumb-init", "node", "dist/main"]

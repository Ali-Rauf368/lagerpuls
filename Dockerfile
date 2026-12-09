# syntax=docker/dockerfile:1.7
# ---- build: compile the API and the React app
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --ignore-scripts
COPY server server
COPY web web
RUN npm run build

# ---- runtime: production dependencies only, non-root
FROM node:24-alpine
ENV NODE_ENV=production PORT=4100 STATIC_DIR=/app/web/dist
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --omit=dev --ignore-scripts -w server && npm cache clean --force
COPY --from=build /app/server/dist server/dist
COPY --from=build /app/web/dist web/dist
USER node
EXPOSE 4100
HEALTHCHECK --interval=15s --timeout=3s --retries=5 CMD wget -qO- http://localhost:4100/api/health || exit 1
CMD ["node", "server/dist/index.js"]

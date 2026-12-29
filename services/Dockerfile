# One image for every Node service. compose.yaml chooses which one to run.
FROM node:24-alpine AS build
WORKDIR /app/services
COPY services/package.json services/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY services/tsconfig*.json ./
COPY services/src ./src
RUN npm run build && npm prune --omit=dev

FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app/services
COPY --from=build /app/services/package.json ./
COPY --from=build /app/services/node_modules ./node_modules
COPY --from=build /app/services/dist ./dist
COPY infra/db /app/infra/db
RUN mkdir -p /data/reports && chown -R node:node /data
USER node
CMD ["node", "dist/api/main.js"]

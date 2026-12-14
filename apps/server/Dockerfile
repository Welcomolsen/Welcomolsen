# Image du serveur de synchronisation FORDIV (à construire depuis la racine du dépôt)
FROM node:24-alpine AS build
WORKDIR /src
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared ./packages/shared
COPY apps/server ./apps/server
COPY apps/client/package.json ./apps/client/package.json
RUN npm ci --workspace @fordiv/server --include-workspace-root=false \
 && npm run build -w @fordiv/server

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production DB_PATH=/data/fordiv.db PORT=8787
COPY --from=build /src/apps/server/dist ./dist
RUN npm init -y >/dev/null && npm install --omit=dev fastify@5 @fastify/cors@11 && npm cache clean --force
VOLUME /data
EXPOSE 8787
USER node
CMD ["node", "--disable-warning=ExperimentalWarning", "dist/main.mjs"]

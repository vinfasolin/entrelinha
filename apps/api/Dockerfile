FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/sandbox/package.json apps/sandbox/
RUN npm ci -w @entrelinha/api
COPY apps/api apps/api
RUN npm run build -w @entrelinha/api

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/sandbox/package.json apps/sandbox/
RUN npm ci -w @entrelinha/api --omit=dev && npm cache clean --force
COPY --from=build /app/apps/api/dist apps/api/dist
COPY database database
COPY contract contract
USER node
EXPOSE 3333
HEALTHCHECK --interval=10s --timeout=3s CMD wget -qO- http://127.0.0.1:3333/health || exit 1
CMD ["node", "apps/api/dist/server.js"]

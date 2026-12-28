FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/sandbox/package.json apps/sandbox/
RUN npm ci -w @entrelinha/sandbox --omit=dev && npm cache clean --force
COPY apps/sandbox/src apps/sandbox/src
USER node
EXPOSE 4010
HEALTHCHECK --interval=5s --timeout=3s CMD wget -qO- http://127.0.0.1:4010/gateway/api/v1/health || exit 1
CMD ["node", "apps/sandbox/src/server.ts"]

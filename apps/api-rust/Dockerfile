FROM rust:1-alpine AS build
RUN apk add --no-cache musl-dev cmake make perl gcc g++
WORKDIR /app
COPY apps/api-rust .
RUN --mount=type=cache,target=/usr/local/cargo/registry --mount=type=cache,target=/app/target \
    cargo build --release --locked && cp target/release/entrelinha-api /entrelinha-api

# Só os arquivos da página de documentação, na mesma versão usada pela API em Node.
FROM node:22-alpine AS docs
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/sandbox/package.json apps/sandbox/
RUN npm ci -w @entrelinha/api --omit=dev --ignore-scripts

FROM alpine:3
WORKDIR /app
COPY --from=build /entrelinha-api /usr/local/bin/entrelinha-api
COPY database database
COPY contract contract
COPY --from=docs /app/node_modules/swagger-ui-dist/swagger-ui.css /app/node_modules/swagger-ui-dist/swagger-ui-bundle.js swagger-ui/
USER nobody
EXPOSE 3333
HEALTHCHECK --interval=10s --timeout=3s CMD wget -qO- http://127.0.0.1:3333/health || exit 1
CMD ["entrelinha-api"]

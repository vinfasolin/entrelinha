FROM rust:1-alpine AS build
RUN apk add --no-cache musl-dev cmake make perl gcc g++
WORKDIR /app
COPY apps/api-rust .
RUN --mount=type=cache,target=/usr/local/cargo/registry --mount=type=cache,target=/app/target \
    cargo build --release --locked && cp target/release/entrelinha-api /entrelinha-api

FROM alpine:3
WORKDIR /app
COPY --from=build /entrelinha-api /usr/local/bin/entrelinha-api
COPY database database
COPY contract contract
USER nobody
EXPOSE 3333
HEALTHCHECK --interval=10s --timeout=3s CMD wget -qO- http://127.0.0.1:3333/health || exit 1
CMD ["entrelinha-api"]

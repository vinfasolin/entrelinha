mod auth;
mod catalog;
mod config;
mod error;
mod gateway;
mod history;
mod limit;
mod migrate;
mod orders;
mod payments;
mod validation;
mod webhook;

use std::{env, fs, net::SocketAddr, path::PathBuf, sync::Arc, time::{Duration, Instant}};

use axum::{
    Json, Router,
    body::Bytes,
    extract::{ConnectInfo, DefaultBodyLimit, Path, Query, Request, State, rejection::BytesRejection},
    http::{HeaderMap, HeaderName, HeaderValue, Method, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use config::Config;
use error::{AppError, Result};
use gateway::Gateway;
use limit::{Limiter, client_ip};
use serde_json::{Value, json};
use sqlx::{PgPool, postgres::PgPoolOptions};
use tracing::Instrument;
use uuid::Uuid;

#[derive(Clone)]
pub struct AppState {
    db: PgPool,
    gateway: Arc<Gateway>,
    config: Arc<Config>,
    writes: Arc<Limiter>,
    logins: Arc<Limiter>,
    openapi: Arc<Value>,
}

fn order_id(raw: &str) -> Result<Uuid> {
    Uuid::try_parse(raw).map_err(|_| AppError::field("id", "Identificador inválido."))
}

fn json_body(body: std::result::Result<Bytes, BytesRejection>) -> Result<Value> {
    let invalid = |status| AppError::Known(status, "invalid_body", "Corpo da requisição inválido.".into());
    let bytes = body.map_err(|e| invalid(e.status()))?;
    serde_json::from_slice(&bytes).map_err(|_| invalid(StatusCode::BAD_REQUEST))
}

async fn create_order(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: std::result::Result<Bytes, BytesRejection>,
) -> Result<Response> {
    let body = json_body(body)?;
    let key = headers
        .get("idempotency-key")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| Uuid::try_parse(v).ok())
        .ok_or_else(|| AppError::field("", "Envie um UUID no cabeçalho Idempotency-Key."))?;
    let input = validation::parse_order(&body)?;
    let user = auth::user(&state.db, &headers).await?;
    let (id, created) = orders::create(&state.db, &input, key, state.config.order_ttl_minutes, user.as_ref()).await?;
    let status = if created { StatusCode::CREATED } else { StatusCode::OK };
    let location = [(header::LOCATION, format!("/api/v1/orders/{id}"))];
    Ok((status, location, Json(json!({ "data": orders::find(&state.db, id, user.as_ref()).await? }))).into_response())
}

async fn show_order(State(state): State<AppState>, Path(id): Path<String>, headers: HeaderMap) -> Result<Json<Value>> {
    let id = order_id(&id)?;
    let user = auth::user(&state.db, &headers).await?;
    Ok(Json(json!({ "data": orders::find(&state.db, id, user.as_ref()).await? })))
}

async fn start_payment(State(state): State<AppState>, Path(id): Path<String>, headers: HeaderMap) -> Result<Response> {
    let id = order_id(&id)?;
    let user = auth::user(&state.db, &headers).await?;
    orders::assert_access(&state.db, id, user.as_ref()).await?;
    let created = payments::start(&state.db, &state.gateway, id).await?;
    let status = if created { StatusCode::CREATED } else { StatusCode::OK };
    Ok((status, Json(json!({ "data": orders::find(&state.db, id, user.as_ref()).await? }))).into_response())
}

async fn cancel_order(
    State(state): State<AppState>,
    Path(id): Path<String>,
    headers: HeaderMap,
) -> Result<Json<Value>> {
    let id = order_id(&id)?;
    let user = auth::user(&state.db, &headers).await?;
    orders::assert_access(&state.db, id, user.as_ref()).await?;
    payments::cancel(&state.db, &state.gateway, id).await?;
    Ok(Json(json!({ "data": orders::find(&state.db, id, user.as_ref()).await? })))
}

async fn simulate(
    State(state): State<AppState>,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: std::result::Result<Bytes, BytesRejection>,
) -> Result<Json<Value>> {
    if !state.config.simulation_enabled {
        return Err(AppError::route_not_found());
    }
    let id = order_id(&id)?;
    let approve = match json_body(body)?["action"].as_str() {
        Some("approve") => true,
        Some("decline") => false,
        _ => return Err(AppError::field("action", "Invalid option: expected one of \"approve\"|\"decline\"")),
    };
    let user = auth::user(&state.db, &headers).await?;
    orders::assert_access(&state.db, id, user.as_ref()).await?;
    payments::simulate(&state.db, &state.gateway, id, approve).await?;
    Ok(Json(json!({ "data": orders::find(&state.db, id, user.as_ref()).await? })))
}

async fn my_orders(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<history::Query>,
) -> Result<Json<Value>> {
    let user = auth::require_user(&state.db, &headers).await?;
    Ok(Json(history::orders(&state.db, query, Some(user.id)).await?))
}

async fn all_orders(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<history::Query>,
) -> Result<Json<Value>> {
    auth::require_admin(&state.db, &headers).await?;
    Ok(Json(history::orders(&state.db, query, None).await?))
}

async fn transactions(State(state): State<AppState>, Path(id): Path<String>, headers: HeaderMap) -> Result<Json<Value>> {
    let id = order_id(&id)?;
    let user = auth::user(&state.db, &headers).await?;
    orders::assert_access(&state.db, id, user.as_ref()).await?;
    Ok(Json(json!({ "data": history::transactions(&state.db, id).await? })))
}

async fn signed_in(state: &AppState, status: StatusCode, user: auth::User) -> Result<Response> {
    let cookie = auth::open_session(&state.db, &user, state.config.cookie_secure).await?;
    Ok((status, [(header::SET_COOKIE, cookie)], Json(json!({ "data": user }))).into_response())
}

async fn register(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    body: std::result::Result<Bytes, BytesRejection>,
) -> Result<Response> {
    state.logins.check(client_ip(&headers, peer.ip(), state.config.trust_proxy_hops))?;
    let user = auth::register(&state.db, &json_body(body)?).await?;
    signed_in(&state, StatusCode::CREATED, user).await
}

async fn login(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    body: std::result::Result<Bytes, BytesRejection>,
) -> Result<Response> {
    state.logins.check(client_ip(&headers, peer.ip(), state.config.trust_proxy_hops))?;
    let user = auth::login(&state.db, &json_body(body)?).await?;
    signed_in(&state, StatusCode::OK, user).await
}

async fn logout(State(state): State<AppState>, headers: HeaderMap) -> Result<Response> {
    let cookie = auth::close_session(&state.db, &headers).await?;
    Ok((StatusCode::NO_CONTENT, [(header::SET_COOKIE, cookie)]).into_response())
}

async fn me(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<Value>> {
    Ok(Json(json!({ "data": auth::user(&state.db, &headers).await? })))
}

async fn receive_webhook(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: std::result::Result<Bytes, BytesRejection>,
) -> Result<Json<Value>> {
    if state.config.webhook_secret.is_empty() {
        return Err(AppError::route_not_found());
    }
    let body = body
        .map_err(|e| AppError::Known(e.status(), "invalid_body", "Corpo da requisição inválido.".into()))?;
    let signature = headers.get(webhook::SIGNATURE_HEADER).and_then(|v| v.to_str().ok()).unwrap_or_default();
    let event = webhook::parse(&body, signature, &state.config.webhook_secret)?;
    let outcome = payments::apply_webhook(&state.db, &state.gateway, &event).await?;
    Ok(Json(json!({ "data": { "outcome": outcome } })))
}

async fn health(State(state): State<AppState>) -> Result<Json<Value>> {
    sqlx::query("SELECT 1").execute(&state.db).await?;
    Ok(Json(json!({ "status": "ok" })))
}

async fn public_config(State(state): State<AppState>) -> Json<Value> {
    Json(json!({ "data": { "gateway": state.gateway.name, "simulationEnabled": state.config.simulation_enabled } }))
}

async fn limit_writes(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    request: Request,
    next: Next,
) -> Result<Response> {
    if request.method() != Method::GET {
        state.writes.check(client_ip(request.headers(), peer.ip(), state.config.trust_proxy_hops))?;
    }
    Ok(next.run(request).await)
}

/// O mesmo id vai para o log e para o cliente, o que permite rastrear um erro relatado.
async fn request_log(request: Request, next: Next) -> Response {
    let id = Uuid::new_v4().to_string();
    let (method, path) = (request.method().clone(), request.uri().path().to_owned());
    let start = Instant::now();
    let span = tracing::info_span!("request", id, %method, path);
    let mut response = next.run(request).instrument(span.clone()).await;
    span.in_scope(|| tracing::info!(status = response.status().as_u16(), ms = start.elapsed().as_millis() as u64, "resposta"));
    if let Ok(value) = HeaderValue::from_str(&id) {
        response.headers_mut().insert("x-request-id", value);
    }
    response
}

/// Mesmos cabeçalhos que o helmet aplica na versão Node.
async fn security_headers(request: Request, next: Next) -> Response {
    const HEADERS: [(&str, &str); 12] = [
        ("content-security-policy", "default-src 'self';base-uri 'self';font-src 'self' https: data:;form-action 'self';frame-ancestors 'self';img-src 'self' data:;object-src 'none';script-src 'self';script-src-attr 'none';style-src 'self' https: 'unsafe-inline';upgrade-insecure-requests"),
        ("cross-origin-opener-policy", "same-origin"),
        ("cross-origin-resource-policy", "same-origin"),
        ("origin-agent-cluster", "?1"),
        ("referrer-policy", "no-referrer"),
        ("strict-transport-security", "max-age=31536000; includeSubDomains"),
        ("x-content-type-options", "nosniff"),
        ("x-dns-prefetch-control", "off"),
        ("x-download-options", "noopen"),
        ("x-frame-options", "SAMEORIGIN"),
        ("x-permitted-cross-domain-policies", "none"),
        ("x-xss-protection", "0"),
    ];
    let mut response = next.run(request).await;
    for (name, value) in HEADERS {
        response.headers_mut().insert(HeaderName::from_static(name), HeaderValue::from_static(value));
    }
    response
}

#[tokio::main]
async fn main() {
    let config = Config::load();
    tracing_subscriber::fmt().json().with_env_filter(&config.log_level).init();

    let db = PgPoolOptions::new().max_connections(config.db_pool).connect(&config.database_url).await.expect("banco");
    // Migrações e contrato são os mesmos da API em Node.
    let resources = PathBuf::from(env::var("RESOURCES_DIR").unwrap_or_else(|_| ".".into()));
    migrate::run(&db, &resources.join("database/migrations")).await.expect("migrações");
    let openapi = fs::read(resources.join("contract/openapi.json")).expect("contrato OpenAPI");
    let openapi: Value = serde_json::from_slice(&openapi).expect("contrato OpenAPI");
    let writes = Arc::new(Limiter::new(config.writes_per_minute));
    let logins = Arc::new(Limiter::new(config.logins_per_minute));
    let gateway = Gateway::new(&config.gateway_base_url, &config.gateway_token, config.gateway_timeout_ms);
    let port = config.port;
    let state = AppState {
        db: db.clone(),
        gateway: Arc::new(gateway),
        config: Arc::new(config),
        writes,
        logins,
        openapi: Arc::new(openapi),
    };

    let api = Router::new()
        .route("/config", get(public_config))
        .route("/products", get(catalog::list))
        .route("/products/{slug}", get(catalog::show))
        .route("/openapi.json", get(async |State(state): State<AppState>| Json((*state.openapi).clone())))
        .route("/auth/register", post(register))
        .route("/auth/login", post(login))
        .route("/auth/logout", post(logout))
        .route("/auth/me", get(me))
        .route("/admin/orders", get(all_orders))
        .route("/orders", get(my_orders).post(create_order))
        .route("/orders/{id}", get(show_order))
        .route("/orders/{id}/payments", get(transactions).post(start_payment))
        .route("/orders/{id}/cancel", post(cancel_order))
        .route("/orders/{id}/simulate", post(simulate))
        .layer(middleware::from_fn_with_state(state.clone(), limit_writes))
        // Fora do limite por IP: a assinatura é que protege esta rota.
        .route("/webhooks/payments", post(receive_webhook));
    let app = Router::new()
        .nest("/api/v1", api)
        .route("/health", get(health))
        .fallback(async || AppError::route_not_found())
        .layer(DefaultBodyLimit::max(32 * 1024))
        .layer(middleware::from_fn(security_headers))
        .layer(middleware::from_fn(request_log))
        .with_state(state);

    tokio::spawn(async move {
        let mut timer = tokio::time::interval(Duration::from_secs(15));
        loop {
            timer.tick().await;
            if let Err(error) = payments::expire_overdue(&db).await {
                tracing::error!(?error, "falha ao expirar pedidos");
            }
        }
    });

    let listener = tokio::net::TcpListener::bind(("0.0.0.0", port)).await.expect("porta");
    tracing::info!(port, "API no ar");
    axum::serve(listener, app.into_make_service_with_connect_info::<SocketAddr>())
        .with_graceful_shutdown(async {
            #[cfg(unix)]
            {
                let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()).unwrap();
                tokio::select! { _ = term.recv() => {}, _ = tokio::signal::ctrl_c() => {} }
            }
            #[cfg(not(unix))]
            tokio::signal::ctrl_c().await.unwrap();
        })
        .await
        .expect("servidor");
}

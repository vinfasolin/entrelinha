mod addresses;
mod auth;
mod catalog;
mod config;
mod docs;
mod error;
mod fulfillment;
mod gateway;
mod history;
mod limit;
mod migrate;
mod orders;
mod payments;
mod shipping;
mod validation;
mod webhook;

use std::{collections::BTreeMap, env, fs, net::SocketAddr, path::PathBuf, sync::Arc, time::{Duration, Instant}};

use axum::{
    Json, Router,
    body::Bytes,
    extract::{ConnectInfo, DefaultBodyLimit, Path, Query, Request, State, rejection::BytesRejection},
    http::{HeaderMap, HeaderName, HeaderValue, Method, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Redirect, Response},
    routing::{get, post, put},
};
use config::Config;
use docs::Docs;
use error::{AppError, Result};
use gateway::Gateway;
use limit::{Limiter, client_ip};
use serde::Deserialize;
use serde_json::{Value, json};
use shipping::{AddressLookup, Freight, MelhorEnvio};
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
    freight: Arc<Freight>,
    quotes: Arc<Limiter>,
    addresses: Arc<AddressLookup>,
    lookups: Arc<Limiter>,
    docs: Arc<Docs>,
    openapi: Arc<Value>,
}

fn uuid(raw: &str) -> Result<Uuid> {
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
    // Toda compra pertence a uma conta. A loja cria a conta no próprio checkout.
    let user = auth::require_user(&state.db, &headers).await?;
    let ttl = state.config.order_ttl_minutes;
    let (id, created) = orders::create(&state.db, &state.freight, &input, key, ttl, &user).await?;
    let status = if created { StatusCode::CREATED } else { StatusCode::OK };
    let location = [(header::LOCATION, format!("/api/v1/orders/{id}"))];
    Ok((status, location, Json(json!({ "data": orders::find(&state.db, id, Some(&user)).await? }))).into_response())
}

async fn show_order(State(state): State<AppState>, Path(id): Path<String>, headers: HeaderMap) -> Result<Json<Value>> {
    let id = uuid(&id)?;
    let user = auth::user(&state.db, &headers).await?;
    Ok(Json(json!({ "data": orders::find(&state.db, id, user.as_ref()).await? })))
}

/// Sem corpo, vale Pix. Nenhum dado de cartão é aceito nem guardado.
async fn start_payment(
    State(state): State<AppState>,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: std::result::Result<Bytes, BytesRejection>,
) -> Result<Response> {
    let id = uuid(&id)?;
    let empty = body.as_ref().is_ok_and(Bytes::is_empty);
    let body = if empty { json!({}) } else { json_body(body)? };
    let method = body
        .get("method")
        .map_or(Some("pix"), Value::as_str)
        .filter(|m| ["pix", "credit_card", "debit_card", "boleto"].contains(m))
        .ok_or_else(|| AppError::field("method", "Escolha Pix, cartão ou boleto."))?;
    let user = auth::user(&state.db, &headers).await?;
    orders::assert_access(&state.db, id, user.as_ref()).await?;
    let created = payments::start(&state.db, &state.gateway, id, method).await?;
    let status = if created { StatusCode::CREATED } else { StatusCode::OK };
    Ok((status, Json(json!({ "data": orders::find(&state.db, id, user.as_ref()).await? }))).into_response())
}

async fn cancel_order(
    State(state): State<AppState>,
    Path(id): Path<String>,
    headers: HeaderMap,
) -> Result<Json<Value>> {
    let id = uuid(&id)?;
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
    let id = uuid(&id)?;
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

async fn advance_fulfillment(
    State(state): State<AppState>,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: std::result::Result<Bytes, BytesRejection>,
) -> Result<Json<Value>> {
    let body = json_body(body)?;
    let user = auth::require_admin(&state.db, &headers).await?;
    let id = uuid(&id)?;
    fulfillment::advance(&state.db, id, &fulfillment::parse(&body)?).await?;
    Ok(Json(json!({ "data": orders::find(&state.db, id, Some(&user)).await? })))
}

// Cada consulta de CEP ou frete pode virar uma chamada a um serviço externo: não deixa abusar dele.
async fn find_address(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Path(zip): Path<String>,
) -> Result<Json<Value>> {
    state.lookups.check(client_ip(&headers, peer.ip(), state.config.trust_proxy_hops))?;
    let mut errors = validation::Errors::default();
    let zip = errors.zip(Some(&zip), "zip");
    errors.finish()?;
    Ok(Json(json!({ "data": state.addresses.find(&zip).await? })))
}

#[derive(Deserialize)]
struct QuoteQuery {
    zip: Option<String>,
    items: Option<String>,
}

/// Itens no formato "variante:quantidade", separados por vírgula.
fn quote_items(errors: &mut validation::Errors, raw: Option<&str>) -> BTreeMap<i32, i32> {
    let Some(raw) = raw else {
        errors.add("items", "Informe os itens.");
        return BTreeMap::new();
    };
    let number = |text: &str, max: usize| {
        let valid = (1..=max).contains(&text.len()) && text.bytes().all(|b| b.is_ascii_digit());
        if valid { text.parse::<i32>().ok() } else { None }
    };
    let items: Option<Vec<_>> = raw
        .split(',')
        .map(|item| item.split_once(':').and_then(|(id, quantity)| Some((number(id, 9)?, number(quantity, 2)?))))
        .collect();
    match items {
        Some(items) if items.len() <= 20 => items.into_iter().collect(),
        _ => {
            errors.add("items", "Use o formato variante:quantidade.");
            BTreeMap::new()
        }
    }
}

async fn quote_shipping(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Query(query): Query<QuoteQuery>,
) -> Result<Json<Value>> {
    state.quotes.check(client_ip(&headers, peer.ip(), state.config.trust_proxy_hops))?;
    let mut errors = validation::Errors::default();
    let zip = errors.zip(query.zip.as_deref(), "zip");
    let items = quote_items(&mut errors, query.items.as_deref());
    errors.finish()?;
    Ok(Json(json!({ "data": state.freight.quote(&state.db, &zip, &items).await? })))
}

async fn docs_page(State(state): State<AppState>) -> Response {
    state.docs.file("")
}

async fn docs_file(State(state): State<AppState>, Path(file): Path<String>) -> Response {
    state.docs.file(&file)
}

async fn transactions(State(state): State<AppState>, Path(id): Path<String>, headers: HeaderMap) -> Result<Json<Value>> {
    let id = uuid(&id)?;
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

async fn update_profile(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: std::result::Result<Bytes, BytesRejection>,
) -> Result<Json<Value>> {
    let body = json_body(body)?;
    let user = auth::require_user(&state.db, &headers).await?;
    Ok(Json(json!({ "data": auth::update_profile(&state.db, user.id, &body).await? })))
}

async fn change_email(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    body: std::result::Result<Bytes, BytesRejection>,
) -> Result<Json<Value>> {
    state.logins.check(client_ip(&headers, peer.ip(), state.config.trust_proxy_hops))?;
    let body = json_body(body)?;
    let user = auth::require_user(&state.db, &headers).await?;
    Ok(Json(json!({ "data": auth::change_email(&state.db, user.id, &body).await? })))
}

async fn change_password(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    body: std::result::Result<Bytes, BytesRejection>,
) -> Result<StatusCode> {
    state.logins.check(client_ip(&headers, peer.ip(), state.config.trust_proxy_hops))?;
    let body = json_body(body)?;
    let user = auth::require_user(&state.db, &headers).await?;
    auth::change_password(&state.db, &headers, user.id, &body).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn list_addresses(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<Value>> {
    let user = auth::require_user(&state.db, &headers).await?;
    Ok(Json(json!({ "data": addresses::list(&state.db, user.id).await? })))
}

async fn add_address(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: std::result::Result<Bytes, BytesRejection>,
) -> Result<Response> {
    let body = json_body(body)?;
    let user = auth::require_user(&state.db, &headers).await?;
    let saved = addresses::add(&state.db, user.id, &validation::parse_address(&body)?).await?;
    Ok((StatusCode::CREATED, Json(json!({ "data": saved }))).into_response())
}

async fn update_address(
    State(state): State<AppState>,
    Path(id): Path<String>,
    headers: HeaderMap,
    body: std::result::Result<Bytes, BytesRejection>,
) -> Result<Json<Value>> {
    let body = json_body(body)?;
    let user = auth::require_user(&state.db, &headers).await?;
    let id = uuid(&id)?;
    let saved = addresses::update(&state.db, user.id, id, &validation::parse_address(&body)?).await?;
    Ok(Json(json!({ "data": saved })))
}

async fn default_address(
    State(state): State<AppState>,
    Path(id): Path<String>,
    headers: HeaderMap,
) -> Result<Json<Value>> {
    let user = auth::require_user(&state.db, &headers).await?;
    Ok(Json(json!({ "data": addresses::make_default(&state.db, user.id, uuid(&id)?).await? })))
}

async fn remove_address(
    State(state): State<AppState>,
    Path(id): Path<String>,
    headers: HeaderMap,
) -> Result<StatusCode> {
    let user = auth::require_user(&state.db, &headers).await?;
    addresses::remove(&state.db, user.id, uuid(&id)?).await?;
    Ok(StatusCode::NO_CONTENT)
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
async fn security_headers(State(https): State<bool>, request: Request, next: Next) -> Response {
    const HEADERS: [(&str, &str); 11] = [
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
    const POLICY: &str = "default-src 'self';base-uri 'self';font-src 'self' https: data:;form-action 'self';frame-ancestors 'self';img-src 'self' data:;object-src 'none';script-src 'self';script-src-attr 'none';style-src 'self' https: 'unsafe-inline'";
    const SECURE_POLICY: &str = "default-src 'self';base-uri 'self';font-src 'self' https: data:;form-action 'self';frame-ancestors 'self';img-src 'self' data:;object-src 'none';script-src 'self';script-src-attr 'none';style-src 'self' https: 'unsafe-inline';upgrade-insecure-requests";
    let mut response = next.run(request).await;
    // Sem HTTPS, a diretiva extra faria o navegador buscar os arquivos da documentação em um endereço que não existe.
    let policy = if https { SECURE_POLICY } else { POLICY };
    response.headers_mut().insert(header::CONTENT_SECURITY_POLICY, HeaderValue::from_static(policy));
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
    let limiter = |max, message| Arc::new(Limiter::new(max, message));
    let writes = limiter(config.writes_per_minute, "Muitas tentativas. Aguarde um minuto.");
    let logins = limiter(config.logins_per_minute, "Muitas tentativas. Aguarde um minuto.");
    let quotes = limiter(config.writes_per_minute, "Muitas cotações. Aguarde um minuto.");
    let lookups = limiter(config.writes_per_minute, "Muitas consultas. Preencha o endereço ou aguarde um minuto.");
    let carrier = (!config.melhor_envio_token.is_empty()).then(|| {
        MelhorEnvio::new(
            &config.melhor_envio_base_url,
            &config.melhor_envio_token,
            &config.melhor_envio_contact,
            &config.shipping_origin_zip,
        )
    });
    let https = config.cookie_secure;
    let gateway = Gateway::new(&config.gateway_base_url, &config.gateway_token, config.gateway_timeout_ms);
    let port = config.port;
    let state = AppState {
        db: db.clone(),
        gateway: Arc::new(gateway),
        config: Arc::new(config),
        writes,
        logins,
        freight: Arc::new(Freight::new(carrier)),
        quotes,
        addresses: Arc::default(),
        lookups,
        docs: Arc::new(Docs::load(&resources.join("swagger-ui"))),
        openapi: Arc::new(openapi),
    };

    let api = Router::new()
        .route("/config", get(public_config))
        .route("/products", get(catalog::list))
        .route("/products/{slug}", get(catalog::show))
        .route("/openapi.json", get(async |State(state): State<AppState>| Json((*state.openapi).clone())))
        .route("/docs", get(async || Redirect::permanent("/api/v1/docs/")))
        .route("/docs/", get(docs_page))
        .route("/docs/{file}", get(docs_file))
        .route("/shipping/address/{zip}", get(find_address))
        .route("/shipping/quote", get(quote_shipping))
        .route("/auth/register", post(register))
        .route("/auth/login", post(login))
        .route("/auth/logout", post(logout))
        .route("/auth/me", get(me).put(update_profile))
        .route("/auth/email", put(change_email))
        .route("/auth/password", put(change_password))
        .route("/addresses", get(list_addresses).post(add_address))
        .route("/addresses/{id}", put(update_address).delete(remove_address))
        .route("/addresses/{id}/default", post(default_address))
        .route("/admin/orders", get(all_orders))
        .route("/admin/orders/{id}/fulfillment", post(advance_fulfillment))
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
        .layer(middleware::from_fn_with_state(https, security_headers))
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

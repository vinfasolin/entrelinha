mod addresses;
mod auth;
mod catalog;
mod config;
mod docs;
mod error;
mod fulfillment;
mod gateway;
mod history;
mod http;
mod limit;
mod migrate;
mod orders;
mod payments;
mod routes;
mod shipping;
mod validation;
mod webhook;

use std::{env, fs, net::SocketAddr, path::PathBuf, sync::Arc, time::Duration};

use config::Config;
use docs::Docs;
use gateway::Gateway;
use limit::Limiter;
use routes::AppState;
use serde_json::Value;
use shipping::{Freight, MelhorEnvio};
use sqlx::postgres::PgPoolOptions;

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

    let app = routes::router(state);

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

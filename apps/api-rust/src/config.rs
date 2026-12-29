use std::{env, str::FromStr};

#[derive(Clone)]
pub struct Config {
    pub database_url: String,
    pub port: u16,
    pub db_pool: u32,
    pub log_level: String,
    pub order_ttl_minutes: f64,
    pub gateway_base_url: String,
    pub gateway_token: String,
    pub gateway_timeout_ms: u64,
    pub simulation_enabled: bool,
    pub writes_per_minute: u32,
    pub logins_per_minute: u32,
    pub webhook_secret: String,
    /// Vazio: o frete usa a tabela estimada.
    pub melhor_envio_token: String,
    pub melhor_envio_base_url: String,
    pub melhor_envio_contact: String,
    pub shipping_origin_zip: String,
    pub cookie_secure: bool,
    pub trust_proxy_hops: usize,
}

fn required(name: &str) -> String {
    env::var(name).ok().filter(|v| !v.is_empty()).unwrap_or_else(|| panic!("Defina {name}."))
}

fn or<T: FromStr>(name: &str, default: T) -> T {
    match env::var(name) {
        Ok(value) => value.parse().unwrap_or_else(|_| panic!("{name} inválido.")),
        Err(_) => default,
    }
}

impl Config {
    pub fn load() -> Self {
        let webhook_secret: String = or("WEBHOOK_SECRET", String::new());
        assert!(webhook_secret.is_empty() || webhook_secret.len() >= 16, "WEBHOOK_SECRET precisa de 16 caracteres.");
        let shipping_origin_zip: String = or("SHIPPING_ORIGIN_ZIP", "01310100".into());
        assert!(
            shipping_origin_zip.len() == 8 && shipping_origin_zip.bytes().all(|b| b.is_ascii_digit()),
            "SHIPPING_ORIGIN_ZIP precisa de 8 dígitos."
        );
        Self {
            database_url: required("DATABASE_URL"),
            port: or("PORT", 3333),
            db_pool: or("DB_POOL", 10),
            log_level: or("LOG_LEVEL", "info".into()),
            order_ttl_minutes: or("ORDER_TTL_MINUTES", 15.0),
            gateway_base_url: required("GATEWAY_BASE_URL"),
            gateway_token: required("GATEWAY_TOKEN"),
            gateway_timeout_ms: or("GATEWAY_TIMEOUT_MS", 8000),
            simulation_enabled: or("ENABLE_PAYMENT_SIMULATION", false),
            writes_per_minute: or("WRITES_PER_MINUTE", 40),
            logins_per_minute: or("LOGINS_PER_MINUTE", 10),
            webhook_secret,
            melhor_envio_token: or("MELHOR_ENVIO_TOKEN", String::new()),
            melhor_envio_base_url: or("MELHOR_ENVIO_BASE_URL", "https://sandbox.melhorenvio.com.br".into()),
            melhor_envio_contact: or("MELHOR_ENVIO_CONTACT", String::new()),
            shipping_origin_zip,
            cookie_secure: or("COOKIE_SECURE", false),
            trust_proxy_hops: or("TRUST_PROXY_HOPS", 0),
        }
    }
}

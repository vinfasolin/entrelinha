use std::{
    collections::HashMap,
    net::IpAddr,
    sync::Mutex,
    time::{Duration, Instant},
};

use axum::http::{HeaderMap, StatusCode};

use crate::error::{AppError, Result};

const WINDOW: Duration = Duration::from_secs(60);

/// Janela fixa de um minuto por IP.
pub struct Limiter {
    max: u32,
    message: &'static str,
    hits: Mutex<HashMap<IpAddr, (Instant, u32)>>,
}

impl Limiter {
    pub fn new(max: u32, message: &'static str) -> Self {
        Self { max, message, hits: Mutex::default() }
    }

    pub fn check(&self, ip: IpAddr) -> Result<()> {
        let now = Instant::now();
        let mut hits = self.hits.lock().unwrap_or_else(|e| e.into_inner());
        if hits.len() > 10_000 {
            hits.retain(|_, (start, _)| now.duration_since(*start) < WINDOW);
        }
        let entry = hits.entry(ip).or_insert((now, 0));
        if now.duration_since(entry.0) >= WINDOW {
            *entry = (now, 0);
        }
        entry.1 += 1;
        if entry.1 > self.max {
            return Err(AppError::Known(
                StatusCode::TOO_MANY_REQUESTS,
                "rate_limited",
                self.message.into(),
            ));
        }
        Ok(())
    }
}

/// Atrás de proxy, o IP real é o que o proxy mais externo confiável acrescentou.
/// O restante do cabeçalho vem do cliente e pode ser forjado.
pub fn client_ip(headers: &HeaderMap, peer: IpAddr, trusted_hops: usize) -> IpAddr {
    let forwarded = headers.get("x-forwarded-for").and_then(|v| v.to_str().ok()).unwrap_or_default();
    let mut chain = forwarded.split(',').rev().map(|ip| ip.trim().parse());
    match trusted_hops {
        0 => peer,
        hops => chain.nth(hops - 1).and_then(|ip| ip.ok()).unwrap_or(peer),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_after_the_limit() {
        let limiter = Limiter::new(2, "");
        let ip = "10.0.0.1".parse().unwrap();
        assert!(limiter.check(ip).is_ok() && limiter.check(ip).is_ok() && limiter.check(ip).is_err());
        assert!(limiter.check("10.0.0.2".parse().unwrap()).is_ok());
    }

    #[test]
    fn ignores_forged_forwarded_addresses() {
        let mut headers = HeaderMap::new();
        headers.insert("x-forwarded-for", "1.1.1.1, 2.2.2.2".parse().unwrap());
        let peer: IpAddr = "10.0.0.1".parse().unwrap();
        assert_eq!(client_ip(&headers, peer, 0), peer);
        assert_eq!(client_ip(&headers, peer, 1), "2.2.2.2".parse::<IpAddr>().unwrap());
    }
}

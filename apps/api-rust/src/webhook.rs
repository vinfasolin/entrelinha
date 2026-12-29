use axum::{body::Bytes, http::StatusCode};
use hmac::{Hmac, KeyInit, Mac};
use serde::Deserialize;
use sha2::Sha256;
use uuid::Uuid;

use crate::{
    auth::unhex,
    error::{AppError, Result},
};

pub const SIGNATURE_HEADER: &str = "x-webhook-signature";
const TOLERANCE_SECONDS: i64 = 300;

#[derive(Deserialize)]
pub struct Event {
    pub id: String,
    #[serde(rename = "type")]
    kind: String,
    pub data: EventData,
}

#[derive(Deserialize)]
pub struct EventData {
    pub id: String,
    pub reference: Uuid,
    pub amount: f64,
    pub status: String,
}

/// Cabeçalho "t=<segundos>,v1=<hex>", com HMAC-SHA256 de "<t>.<corpo bruto>".
fn verify(body: &[u8], header: &str, secret: &str, now: i64) -> bool {
    let Some((time, signature)) = header.strip_prefix("t=").and_then(|h| h.split_once(",v1=")) else { return false };
    let (Ok(seconds), Some(signature)) = (time.parse::<i64>(), unhex(signature)) else { return false };
    if (now - seconds).abs() > TOLERANCE_SECONDS {
        return false;
    }
    let Ok(mut mac) = Hmac::<Sha256>::new_from_slice(secret.as_bytes()) else { return false };
    mac.update(format!("{time}.").as_bytes());
    mac.update(body);
    mac.verify_slice(&signature).is_ok()
}

pub fn parse(body: &Bytes, header: &str, secret: &str) -> Result<Event> {
    if !verify(body, header, secret, chrono::Utc::now().timestamp()) {
        return Err(AppError::Known(StatusCode::UNAUTHORIZED, "invalid_signature", "Assinatura inválida.".into()));
    }
    let json: serde_json::Value = serde_json::from_slice(body).map_err(|_| {
        AppError::Known(StatusCode::BAD_REQUEST, "invalid_body", "Corpo da requisição inválido.".into())
    })?;
    serde_json::from_value::<Event>(json)
        .ok()
        .filter(|e| {
            (1..=100).contains(&e.id.chars().count())
                && e.kind == "payment.updated"
                && e.data.amount > 0.0
                && ["approved", "declined", "failed", "cancelled"].contains(&e.data.status.as_str())
        })
        .ok_or_else(|| {
            AppError::Known(StatusCode::UNPROCESSABLE_ENTITY, "invalid_event", "Evento em formato desconhecido.".into())
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::auth::hex;

    #[test]
    fn accepts_only_recent_and_intact_messages() {
        let mut mac = Hmac::<Sha256>::new_from_slice(b"segredo").unwrap();
        mac.update(b"1000.{}");
        let header = format!("t=1000,v1={}", hex(&mac.finalize().into_bytes()));
        assert!(verify(b"{}", &header, "segredo", 1100));
        assert!(!verify(b"{}", &header, "segredo", 1301));
        assert!(!verify(b"{ }", &header, "segredo", 1100));
        assert!(!verify(b"{}", &header, "outro", 1100));
        assert!(!verify(b"{}", "", "segredo", 1100));
    }
}

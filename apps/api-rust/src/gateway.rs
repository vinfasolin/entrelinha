use std::time::Duration;

use axum::http::StatusCode;
use serde::Deserialize;
use serde_json::{Value, json};

use crate::error::AppError;

pub struct Gateway {
    pub name: &'static str,
    base_url: String,
    token: String,
    client: reqwest::Client,
}

#[derive(Deserialize)]
pub struct GatewayPayment {
    pub id: String,
    pub status: String,
    pub pix_code: Option<String>,
    environment: String,
    amount: Option<f64>,
    reference: Option<String>,
}

#[derive(Debug)]
pub enum GatewayError {
    Timeout,
    #[allow(dead_code)] // o detalhe só aparece no log, via Debug
    Failed(String),
}

impl From<reqwest::Error> for GatewayError {
    fn from(error: reqwest::Error) -> Self {
        if error.is_timeout() { Self::Timeout } else { Self::Failed(error.without_url().to_string()) }
    }
}

impl From<GatewayError> for AppError {
    fn from(error: GatewayError) -> Self {
        tracing::warn!(?error, "falha no gateway");
        match error {
            GatewayError::Timeout => Self::Known(
                StatusCode::GATEWAY_TIMEOUT,
                "gateway_timeout",
                "O serviço de pagamento demorou a responder. Tente novamente.".into(),
            ),
            GatewayError::Failed(_) => Self::Known(
                StatusCode::BAD_GATEWAY,
                "gateway_error",
                "O serviço de pagamento está indisponível. Tente novamente.".into(),
            ),
        }
    }
}

impl Gateway {
    pub fn new(base_url: &str, token: &str, timeout_ms: u64) -> Self {
        let url = reqwest::Url::parse(base_url).expect("GATEWAY_BASE_URL inválida");
        let official = url.host_str() == Some("www.juntosefaz.com.br");
        Self {
            name: if official { "juntosefaz" } else { "sandbox-local" },
            base_url: base_url.to_owned(),
            token: token.to_owned(),
            client: reqwest::Client::builder()
                .timeout(Duration::from_millis(timeout_ms))
                .redirect(reqwest::redirect::Policy::none())
                .build()
                .expect("cliente HTTP"),
        }
    }

    pub async fn create(&self, method: &str, amount_cents: i32, reference: &str, description: &str) -> Result<GatewayPayment, GatewayError> {
        let amount = f64::from(amount_cents) / 100.0;
        let payment = self
            .post("/payments", json!({
                "amount": amount, "currency": "BRL", "method": method,
                "reference": reference, "description": description,
            }))
            .await?;
        if payment.amount != Some(amount) || payment.reference.as_deref() != Some(reference) {
            return Err(GatewayError::Failed("valor ou referência divergente".into()));
        }
        Ok(payment)
    }

    pub async fn act(&self, id: &str, action: &str, expected: &str) -> Result<(), GatewayError> {
        let payment = self.post(&format!("/payments/{id}/{action}"), json!({})).await?;
        if payment.id != id || payment.status != expected {
            return Err(GatewayError::Failed("id ou status divergente".into()));
        }
        Ok(())
    }

    async fn post(&self, path: &str, body: Value) -> Result<GatewayPayment, GatewayError> {
        let response =
            self.client.post(format!("{}{path}", self.base_url)).bearer_auth(&self.token).json(&body).send().await?;
        if !response.status().is_success() {
            return Err(GatewayError::Failed(format!("HTTP {}", response.status())));
        }
        let payment: GatewayPayment = response.json().await?;
        let known = ["pending", "approved", "declined", "failed", "cancelled"].contains(&payment.status.as_str());
        if payment.id.is_empty() || payment.environment != "staging" || !known {
            return Err(GatewayError::Failed("formato inesperado".into()));
        }
        Ok(payment)
    }
}

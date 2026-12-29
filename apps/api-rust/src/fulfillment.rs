use std::sync::LazyLock;

use regex::Regex;
use serde_json::Value;
use sqlx::PgPool;
use uuid::Uuid;

use crate::error::{AppError, Result};

static TRACKING_CODE: LazyLock<Regex> = LazyLock::new(|| Regex::new("^[A-Z0-9-]{5,40}$").unwrap());

#[derive(Debug, PartialEq)]
pub enum Step {
    Shipped(Option<String>),
    Delivered,
}

pub fn parse(body: &Value) -> Result<Step> {
    match body["status"].as_str() {
        Some("delivered") => Ok(Step::Delivered),
        Some("shipped") => {
            let Some(raw) = body.get("trackingCode") else { return Ok(Step::Shipped(None)) };
            let code = raw.as_str().ok_or_else(|| AppError::field("trackingCode", "Invalid input"))?;
            if code.is_empty() {
                return Ok(Step::Shipped(None));
            }
            let code = code.trim().to_uppercase();
            if !TRACKING_CODE.is_match(&code) {
                return Err(AppError::field("trackingCode", "Use de 5 a 40 letras e números."));
            }
            Ok(Step::Shipped(Some(code)))
        }
        _ => Err(AppError::field("status", "Invalid discriminator value. Expected 'shipped' | 'delivered'")),
    }
}

/// Cada estado só pode vir do anterior: não há entrega sem envio, nem volta.
pub async fn advance(db: &PgPool, order_id: Uuid, step: &Step) -> Result<()> {
    let mut tx = db.begin().await?;
    let current: Option<Option<String>> =
        sqlx::query_scalar("SELECT fulfillment FROM orders WHERE id = $1 FOR UPDATE")
            .bind(order_id)
            .fetch_optional(&mut *tx)
            .await?;
    let current = current.ok_or_else(|| AppError::not_found("Pedido"))?;
    let previous = if matches!(step, Step::Shipped(_)) { "preparing" } else { "shipped" };
    if current.as_deref() != Some(previous) {
        return Err(AppError::conflict("invalid_transition", "O envio deste pedido não permite essa mudança."));
    }
    let query = match step {
        Step::Shipped(code) => sqlx::query(
            "UPDATE orders SET fulfillment = 'shipped', tracking_code = $2, shipped_at = now(), updated_at = now()
             WHERE id = $1",
        )
        .bind(order_id)
        .bind(code),
        Step::Delivered => sqlx::query(
            "UPDATE orders SET fulfillment = 'delivered', delivered_at = now(), updated_at = now() WHERE id = $1",
        )
        .bind(order_id),
    };
    query.execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn reads_the_next_step() {
        let shipped = |code: Value| parse(&json!({ "status": "shipped", "trackingCode": code }));
        assert_eq!(shipped(json!(" br123456789br ")).unwrap(), Step::Shipped(Some("BR123456789BR".into())));
        assert_eq!(shipped(json!("")).unwrap(), Step::Shipped(None));
        assert!(shipped(json!("a b")).is_err() && shipped(json!(1)).is_err());
        assert_eq!(parse(&json!({ "status": "delivered" })).unwrap(), Step::Delivered);
        assert!(parse(&json!({ "status": "preparing" })).is_err());
    }
}

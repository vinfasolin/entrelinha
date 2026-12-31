use axum::http::StatusCode;
use chrono::{DateTime, Utc};
use sqlx::{FromRow, PgConnection, PgPool};
use uuid::Uuid;

use crate::{
    error::{AppError, Result},
    gateway::{Gateway, GatewayError},
    orders,
    webhook::Event,
};

#[derive(FromRow)]
struct PaymentRow {
    id: Uuid,
    order_id: Uuid,
    provider: String,
    provider_id: Option<String>,
    status: String,
    amount_cents: i32,
    created_at: DateTime<Utc>,
}

/// Estados finais não têm saída: um pagamento recusado nunca volta a ser aprovado.
fn can_transition(from: &str, to: &str) -> bool {
    match from {
        "creating" => ["pending", "declined", "failed", "cancelled", "expired"].contains(&to),
        "pending" => ["approved", "declined", "failed", "cancelled", "expired"].contains(&to),
        _ => false,
    }
}

async fn record(tx: &mut PgConnection, id: Uuid, from: Option<&str>, to: &str, source: &str) -> Result<()> {
    sqlx::query("INSERT INTO payment_events (payment_id, from_status, to_status, source) VALUES ($1, $2, $3, $4)")
        .bind(id)
        .bind(from)
        .bind(to)
        .bind(source)
        .execute(tx)
        .await?;
    Ok(())
}

async fn transition(tx: &mut PgConnection, payment: &PaymentRow, to: &str, source: &str) -> Result<()> {
    sqlx::query("UPDATE payments SET status = $2, updated_at = now() WHERE id = $1")
        .bind(payment.id)
        .bind(to)
        .execute(&mut *tx)
        .await?;
    record(tx, payment.id, Some(&payment.status), to, source).await
}

async fn lock_open_order(tx: &mut PgConnection, id: Uuid) -> Result<orders::OrderRow> {
    let order = orders::lock(tx, id).await?.ok_or_else(|| AppError::not_found("Pedido"))?;
    if order.status != "awaiting_payment" || order.expires_at <= Utc::now() {
        return Err(AppError::conflict("order_closed", "Este pedido não aceita mais pagamento."));
    }
    Ok(order)
}

async fn active(tx: &mut PgConnection, order_id: Uuid) -> Result<Option<PaymentRow>> {
    Ok(sqlx::query_as(
        "SELECT * FROM payments WHERE order_id = $1 AND status IN ('creating', 'pending', 'approved') FOR UPDATE",
    )
    .bind(order_id)
    .fetch_optional(tx)
    .await?)
}

/// Trava sempre o pedido antes do pagamento, mantendo a ordem dos locks.
async fn lock_payment(tx: &mut PgConnection, id: Uuid) -> Result<Option<PaymentRow>> {
    sqlx::query("SELECT 1 FROM orders WHERE id = (SELECT order_id FROM payments WHERE id = $1) FOR UPDATE")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    Ok(sqlx::query_as("SELECT * FROM payments WHERE id = $1 FOR UPDATE").bind(id).fetch_optional(tx).await?)
}

/// Aplica o estado final ao pagamento e ao pedido na mesma transação.
async fn settle(db: &PgPool, id: Uuid, to: &str, source: &str) -> Result<bool> {
    let mut tx = db.begin().await?;
    let payment = lock_payment(&mut tx, id).await?.ok_or_else(|| AppError::not_found("Pagamento"))?;
    let applied = settle_in(&mut tx, &payment, to, source).await?;
    tx.commit().await?;
    Ok(applied)
}

async fn settle_in(tx: &mut PgConnection, payment: &PaymentRow, to: &str, source: &str) -> Result<bool> {
    if !can_transition(&payment.status, to) {
        return Ok(false);
    }
    if to == "approved" {
        let order = orders::lock(tx, payment.order_id).await?;
        let payable = order.is_some_and(|o| {
            o.status == "awaiting_payment" && o.expires_at > Utc::now() && o.total_cents == payment.amount_cents
        });
        if !payable {
            return Ok(false);
        }
        orders::close(tx, payment.order_id, "paid").await?;
    }
    if to == "cancelled" {
        orders::close(tx, payment.order_id, "cancelled").await?;
    }
    transition(tx, payment, to, source).await?;
    Ok(true)
}

/// Aplica um aviso do gateway, já autenticado. Eventos repetidos ou atrasados
/// não têm efeito: a chave primária e a máquina de estados garantem isso.
pub async fn apply_webhook(db: &PgPool, gateway: &Gateway, event: &Event) -> Result<&'static str> {
    let mut tx = db.begin().await?;
    let payment = lock_payment(&mut tx, event.data.reference).await?.ok_or_else(|| AppError::not_found("Pagamento"))?;
    let seen: Option<i32> =
        sqlx::query_scalar("SELECT 1 FROM webhook_events WHERE id = $1").bind(&event.id).fetch_optional(&mut *tx).await?;
    if seen.is_some() {
        return Ok("duplicate");
    }
    if payment.status == "creating" {
        // O aviso chegou antes da resposta da criação: o gateway deve reenviar.
        return Err(AppError::conflict("payment_in_progress", "O pagamento ainda está sendo criado."));
    }
    if payment.provider != gateway.name
        || payment.provider_id.as_deref() != Some(&event.data.id)
        || f64::from(payment.amount_cents) != (event.data.amount * 100.0).round()
    {
        return Err(AppError::Known(
            StatusCode::UNPROCESSABLE_ENTITY,
            "payment_mismatch",
            "O evento não corresponde ao pagamento.".into(),
        ));
    }
    let applied = settle_in(&mut tx, &payment, &event.data.status, "webhook").await?;
    let outcome = if applied { "applied" } else { "ignored" };
    sqlx::query("INSERT INTO webhook_events (id, payment_id, status, outcome) VALUES ($1, $2, $3, $4)")
        .bind(&event.id)
        .bind(payment.id)
        .bind(&event.data.status)
        .bind(outcome)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    if !applied {
        tracing::warn!(payment = %payment.id, from = payment.status, to = event.data.status, "webhook ignorado");
    }
    Ok(outcome)
}

/// A chamada ao gateway fica fora da transação; a linha "creating", gravada
/// antes, é o que impede uma segunda cobrança simultânea.
pub async fn start(db: &PgPool, gateway: &Gateway, order_id: Uuid, method: &str) -> Result<bool> {
    let mut tx = db.begin().await?;
    let order = lock_open_order(&mut tx, order_id).await?;
    if let Some(current) = active(&mut tx, order_id).await? {
        let stale = current.status == "creating" && (Utc::now() - current.created_at).num_seconds() > 60;
        if !stale {
            tx.commit().await?;
            return Ok(false);
        }
        transition(&mut tx, &current, "failed", "recovery").await?;
    }
    let payment: PaymentRow = sqlx::query_as(
        "INSERT INTO payments (order_id, provider, method, amount_cents, created_at)
         VALUES ($1, $2, $3, $4, clock_timestamp()) RETURNING *",
    )
    .bind(order_id)
    .bind(gateway.name)
    .bind(method)
    .bind(order.total_cents)
    .fetch_one(&mut *tx)
    .await?;
    record(&mut tx, payment.id, None, "creating", "checkout").await?;
    tx.commit().await?;

    let created = gateway
        .create(method, payment.amount_cents, &payment.id.to_string(), &format!("Pedido {order_id}"))
        .await;
    let remote = match created {
        Ok(remote) => remote,
        Err(error) => {
            settle(db, payment.id, "failed", "gateway").await?;
            return Err(error.into());
        }
    };

    // Uma cobrança recém-criada não pode nascer aprovada: ninguém pagou ainda.
    let status = if remote.status == "approved" { "failed" } else { remote.status.as_str() };
    let mut tx = db.begin().await?;
    let current = lock_payment(&mut tx, payment.id).await?.ok_or_else(|| AppError::not_found("Pagamento"))?;
    if !can_transition(&current.status, status) {
        return Err(AppError::conflict("payment_closed", "O pedido foi encerrado antes de o pagamento ser gerado."));
    }
    sqlx::query("UPDATE payments SET provider_id = $2, pix_code = $3 WHERE id = $1")
        .bind(payment.id)
        .bind(&remote.id)
        .bind(&remote.pix_code)
        .execute(&mut *tx)
        .await?;
    transition(&mut tx, &current, status, "gateway").await?;
    tx.commit().await?;
    Ok(true)
}

async fn act(db: &PgPool, gateway: &Gateway, payment: &PaymentRow, action: &str, to: &str, source: &str) -> Result<()> {
    if payment.provider != gateway.name {
        return Err(AppError::conflict("gateway_mismatch", "Este pagamento foi gerado em outro gateway."));
    }
    let remote_id = payment.provider_id.as_deref().ok_or(GatewayError::Failed("pagamento sem id remoto".into()))?;
    // Se falhar, o estado local fica intacto: na dúvida, nada é aprovado.
    gateway.act(remote_id, action, to).await?;
    if settle(db, payment.id, to, source).await? {
        Ok(())
    } else {
        Err(AppError::conflict("payment_closed", "Este pagamento já foi encerrado."))
    }
}

async fn current(db: &PgPool, order_id: Uuid) -> Result<Option<PaymentRow>> {
    let mut tx = db.begin().await?;
    lock_open_order(&mut tx, order_id).await?;
    let payment = active(&mut tx, order_id).await?;
    tx.commit().await?;
    Ok(payment)
}

pub async fn cancel(db: &PgPool, gateway: &Gateway, order_id: Uuid) -> Result<()> {
    match current(db, order_id).await? {
        Some(p) if p.status == "creating" => {
            Err(AppError::conflict("payment_in_progress", "O pagamento está sendo gerado. Aguarde um instante."))
        }
        Some(p) => act(db, gateway, &p, "cancel", "cancelled", "customer").await,
        None => {
            let mut tx = db.begin().await?;
            lock_open_order(&mut tx, order_id).await?;
            if active(&mut tx, order_id).await?.is_some() {
                return Err(AppError::conflict("payment_in_progress", "Um novo pagamento acabou de ser gerado. Tente de novo."));
            }
            orders::close(&mut tx, order_id, "cancelled").await?;
            tx.commit().await?;
            Ok(())
        }
    }
}

pub async fn simulate(db: &PgPool, gateway: &Gateway, order_id: Uuid, approve: bool) -> Result<()> {
    let payment = current(db, order_id)
        .await?
        .filter(|p| p.status == "pending")
        .ok_or_else(|| AppError::conflict("no_pending_payment", "Não há pagamento pendente neste pedido."))?;
    let (action, to) = if approve { ("approve", "approved") } else { ("decline", "declined") };
    act(db, gateway, &payment, action, to, "simulation").await
}

/// Encerra pedidos vencidos e devolve o estoque. Seguro com várias instâncias.
pub async fn expire_overdue(db: &PgPool) -> Result<usize> {
    let mut tx = db.begin().await?;
    let ids: Vec<Uuid> = sqlx::query_scalar(
        "SELECT id FROM orders WHERE status = 'awaiting_payment' AND expires_at <= now()
         ORDER BY expires_at LIMIT 50 FOR UPDATE SKIP LOCKED",
    )
    .fetch_all(&mut *tx)
    .await?;
    for id in &ids {
        if let Some(payment) = active(&mut tx, *id).await? {
            transition(&mut tx, &payment, "expired", "expiration").await?;
        }
        orders::close(&mut tx, *id, "expired").await?;
    }
    tx.commit().await?;
    Ok(ids.len())
}

#[cfg(test)]
mod tests {
    use super::can_transition;

    #[test]
    fn final_states_never_change() {
        assert!(can_transition("pending", "approved"));
        assert!(!can_transition("creating", "approved"));
        for state in ["approved", "declined", "failed", "cancelled", "expired"] {
            assert!(!can_transition(state, "approved"));
        }
    }
}

use std::collections::BTreeMap;

use chrono::{DateTime, Utc};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::{FromRow, PgConnection, PgPool, types::Json as SqlJson};
use uuid::Uuid;

use crate::{
    addresses,
    auth::{User, hex},
    error::{AppError, Result},
    shipping::Freight,
    validation::CreateOrder,
};

#[derive(FromRow)]
pub struct OrderRow {
    pub status: String,
    pub total_cents: i32,
    pub expires_at: DateTime<Utc>,
}

pub async fn lock(tx: &mut PgConnection, id: Uuid) -> Result<Option<OrderRow>> {
    Ok(sqlx::query_as("SELECT status, total_cents, expires_at FROM orders WHERE id = $1 FOR UPDATE")
        .bind(id)
        .fetch_optional(tx)
        .await?)
}

/// Só sai de "awaiting_payment"; os demais estados são finais.
pub async fn close(tx: &mut PgConnection, id: Uuid, status: &str) -> Result<()> {
    let changed = sqlx::query(
        "UPDATE orders SET status = $2, updated_at = now(),
                fulfillment = CASE WHEN $2 = 'paid' THEN 'preparing' END
         WHERE id = $1 AND status = 'awaiting_payment'",
    )
    .bind(id)
    .bind(status)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if changed > 0 && status != "paid" {
        // Trava as variantes em ordem fixa, como na criação, para evitar deadlock.
        sqlx::query(
            "SELECT v.id FROM product_variants v JOIN order_items i ON i.variant_id = v.id
             WHERE i.order_id = $1 ORDER BY v.id FOR UPDATE OF v",
        )
        .bind(id)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "UPDATE product_variants v SET stock = v.stock + i.quantity
             FROM order_items i WHERE i.order_id = $1 AND i.variant_id = v.id",
        )
        .bind(id)
        .execute(&mut *tx)
        .await?;
    }
    Ok(())
}

#[derive(FromRow)]
struct ViewRow {
    user_id: Option<Uuid>,
    id: Uuid,
    status: String,
    total_cents: i32,
    expires_at: DateTime<Utc>,
    created_at: DateTime<Utc>,
    customer_email: String,
    delivery: SqlJson<Value>,
    fulfillment: Option<SqlJson<Value>>,
    recipient: SqlJson<Value>,
    items: SqlJson<Value>,
    payment: Option<SqlJson<Value>>,
}

pub fn iso(date: DateTime<Utc>) -> String {
    date.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

/// O link do pedido pode ser compartilhado: dados pessoais saem mascarados.
fn mask_email(email: &str) -> String {
    let first = email.chars().next().unwrap_or_default();
    let domain = email.split_once('@').map_or("", |(_, d)| d);
    format!("{first}•••@{domain}")
}

/// Só o dono e o administrador veem o pedido. Os antigos, feitos sem conta, continuam
/// abertos a quem tem o link, que contém um UUID aleatório.
fn can_access(owner: Option<Uuid>, user: Option<&User>) -> bool {
    owner.is_none_or(|owner| user.is_some_and(|u| u.id == owner || u.is_admin()))
}

/// Responde 404, e não 403, para não confirmar que o pedido de outra pessoa existe.
pub async fn assert_access(db: &PgPool, id: Uuid, user: Option<&User>) -> Result<()> {
    let owner: Option<Option<Uuid>> =
        sqlx::query_scalar("SELECT user_id FROM orders WHERE id = $1").bind(id).fetch_optional(db).await?;
    match owner {
        Some(owner) if can_access(owner, user) => Ok(()),
        _ => Err(AppError::not_found("Pedido")),
    }
}

pub async fn find(db: &PgPool, id: Uuid, user: Option<&User>) -> Result<Value> {
    let row: Option<ViewRow> = sqlx::query_as(
        "SELECT o.id, o.user_id, o.status, o.total_cents, o.expires_at, o.created_at, o.customer_email,
                json_build_object('service', o.shipping_service, 'priceCents', o.shipping_cents,
                                  'days', o.shipping_days) AS delivery,
                CASE WHEN o.fulfillment IS NOT NULL THEN json_build_object('status', o.fulfillment,
                  'trackingCode', o.tracking_code, 'shippedAt', o.shipped_at, 'deliveredAt', o.delivered_at) END AS fulfillment,
                json_build_object('name', o.customer_name, 'address', o.shipping) AS recipient,
                (SELECT json_agg(json_build_object('productName', i.product_name, 'size', i.size,
                          'unitPriceCents', i.unit_price_cents, 'quantity', i.quantity) ORDER BY i.variant_id)
                   FROM order_items i WHERE i.order_id = o.id) AS items,
                (SELECT json_build_object('id', p.id, 'status', p.status, 'provider', p.provider, 'method', p.method,
                          'amountCents', p.amount_cents, 'pixCode', p.pix_code)
                   FROM payments p WHERE p.order_id = o.id ORDER BY p.created_at DESC LIMIT 1) AS payment
         FROM orders o WHERE o.id = $1",
    )
    .bind(id)
    .fetch_optional(db)
    .await?;
    let o = row.filter(|o| can_access(o.user_id, user)).ok_or_else(|| AppError::not_found("Pedido"))?;
    // Só para o dono com conta e para o administrador; nulo para quem tem apenas o link.
    let sees_recipient = user.is_some_and(|u| o.user_id == Some(u.id) || u.is_admin());
    Ok(json!({
        "id": o.id, "status": o.status, "totalCents": o.total_cents,
        "expiresAt": iso(o.expires_at), "createdAt": iso(o.created_at),
        "customerEmail": mask_email(&o.customer_email), "items": o.items.0, "payment": o.payment.map(|p| p.0),
        "delivery": o.delivery.0, "fulfillment": o.fulfillment.map(|f| f.0),
        "recipient": sees_recipient.then_some(o.recipient.0),
    }))
}

#[derive(FromRow)]
struct VariantRow {
    id: i32,
    size: String,
    stock: i32,
    name: String,
    price_cents: i32,
}

/// Cria o pedido e reserva o estoque na mesma transação. Devolve o id e se foi criado agora.
pub async fn create(
    db: &PgPool,
    freight: &Freight,
    input: &CreateOrder,
    key: Uuid,
    ttl_minutes: f64,
    user: &User,
) -> Result<(Uuid, bool)> {
    let body = serde_json::to_vec(input).map_err(|e| AppError::Unexpected(e.to_string()))?;
    let hash = hex(&Sha256::digest(&body));

    let quantities: BTreeMap<i32, i32> = input.items.iter().map(|i| (i.variant_id, i.quantity)).collect();

    // Fora da transação, para não segurar locks enquanto a transportadora responde.
    let repeated: Option<i32> =
        sqlx::query_scalar("SELECT 1 FROM orders WHERE idempotency_key = $1").bind(key).fetch_optional(db).await?;
    let options = match repeated {
        Some(_) => vec![],
        None => freight.quote(db, &input.shipping.zip, &quantities).await?,
    };

    let mut tx = db.begin().await?;
    // Serializa requisições simultâneas com a mesma chave.
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))")
        .bind(key.to_string())
        .execute(&mut *tx)
        .await?;
    let existing: Option<(Uuid, String)> =
        sqlx::query_as("SELECT id, request_hash FROM orders WHERE idempotency_key = $1")
            .bind(key)
            .fetch_optional(&mut *tx)
            .await?;
    if let Some((id, previous)) = existing {
        if previous != hash {
            return Err(AppError::conflict("idempotency_conflict", "Esta chave já foi usada com outros dados."));
        }
        tx.commit().await?;
        return Ok((id, false));
    }

    let variants: Vec<VariantRow> = sqlx::query_as(
        "SELECT v.id, v.size, v.stock, p.name, p.price_cents
         FROM product_variants v JOIN products p ON p.id = v.product_id
         WHERE v.id = ANY($1::int[]) AND p.active ORDER BY v.id FOR UPDATE OF v",
    )
    .bind(quantities.keys().copied().collect::<Vec<_>>())
    .fetch_all(&mut *tx)
    .await?;
    if variants.len() != quantities.len() {
        return Err(AppError::product_unavailable());
    }
    if let Some(v) = variants.iter().find(|v| v.stock < quantities[&v.id]) {
        let left = if v.stock == 0 { "esgotou".into() } else { format!("tem só {} em estoque", v.stock) };
        return Err(AppError::conflict("out_of_stock", format!("{} ({}) {left}.", v.name, v.size)));
    }

    let delivery = options
        .iter()
        .find(|o| o.service == input.delivery)
        .filter(|o| input.expected_shipping_cents.is_none_or(|expected| expected == o.price_cents))
        .ok_or_else(|| AppError::conflict("shipping_changed", "O frete mudou. Confira o novo valor e tente de novo."))?;
    let total: i32 = delivery.price_cents + variants.iter().map(|v| v.price_cents * quantities[&v.id]).sum::<i32>();
    let id: Uuid = sqlx::query_scalar(
        "INSERT INTO orders (customer_name, customer_email, customer_phone, shipping, total_cents,
                             idempotency_key, request_hash, expires_at, user_id,
                             shipping_cents, shipping_service, shipping_days)
         VALUES ($1, $2, $3, $4, $5, $6, $7, now() + $8 * interval '1 minute', $9, $10, $11, $12) RETURNING id",
    )
    .bind(&input.customer.name)
    .bind(&input.customer.email)
    .bind(&input.customer.phone)
    .bind(SqlJson(&input.shipping))
    .bind(total)
    .bind(key)
    .bind(hash)
    .bind(ttl_minutes)
    .bind(user.id)
    .bind(delivery.price_cents)
    .bind(delivery.service)
    .bind(delivery.days)
    .fetch_one(&mut *tx)
    .await?;
    for v in &variants {
        let quantity = quantities[&v.id];
        sqlx::query(
            "INSERT INTO order_items (order_id, variant_id, product_name, size, unit_price_cents, quantity)
             VALUES ($1, $2, $3, $4, $5, $6)",
        )
        .bind(id)
        .bind(v.id)
        .bind(&v.name)
        .bind(&v.size)
        .bind(v.price_cents)
        .bind(quantity)
        .execute(&mut *tx)
        .await?;
        sqlx::query("UPDATE product_variants SET stock = stock - $2 WHERE id = $1")
            .bind(v.id)
            .bind(quantity)
            .execute(&mut *tx)
            .await?;
    }
    addresses::remember_customer(&mut tx, user.id, &input.customer.phone, &input.shipping).await?;
    tx.commit().await?;
    Ok((id, true))
}

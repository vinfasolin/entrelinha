use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{FromRow, PgPool, types::Json as SqlJson};
use uuid::Uuid;

use crate::{error::Result, orders::iso, validation::Errors};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Query {
    status: Option<String>,
    fulfillment: Option<String>,
    page: Option<String>,
    page_size: Option<String>,
}

fn number(errors: &mut Errors, raw: Option<&str>, path: &str, default: i64, max: i64) -> i64 {
    let Some(value) = raw.map_or(Some(default), |r| r.trim().parse().ok()) else {
        errors.add(path, "Informe um número inteiro.");
        return default;
    };
    if value < 1 {
        errors.add(path, "Too small: expected number to be >=1");
    } else if value > max {
        errors.add(path, format!("Too big: expected number to be <={max}"));
    }
    value
}

#[derive(FromRow)]
struct Row {
    id: Uuid,
    status: String,
    fulfillment: Option<String>,
    total_cents: i32,
    created_at: DateTime<Utc>,
    customer_name: String,
    item_count: Option<i32>,
    first_item: Option<String>,
}

/// Sem `user_id`, lista os pedidos de todos: uso restrito ao administrador.
pub async fn orders(db: &PgPool, query: Query, user_id: Option<Uuid>) -> Result<Value> {
    let mut errors = Errors::default();
    if let Some(status) = &query.status
        && !["awaiting_payment", "paid", "cancelled", "expired"].contains(&status.as_str())
    {
        errors.add("status", "Invalid option: expected one of \"awaiting_payment\"|\"paid\"|\"cancelled\"|\"expired\"");
    }
    if let Some(fulfillment) = &query.fulfillment
        && !["preparing", "shipped", "delivered"].contains(&fulfillment.as_str())
    {
        errors.add("fulfillment", "Invalid option: expected one of \"preparing\"|\"shipped\"|\"delivered\"");
    }
    let page = number(&mut errors, query.page.as_deref(), "page", 1, 100_000);
    let page_size = number(&mut errors, query.page_size.as_deref(), "pageSize", 10, 50);
    errors.finish()?;

    let list = sqlx::query_as::<_, Row>(
        "SELECT o.id, o.status, o.fulfillment, o.total_cents, o.created_at, o.customer_name,
                (SELECT sum(i.quantity)::int FROM order_items i WHERE i.order_id = o.id) AS item_count,
                (SELECT i.product_name FROM order_items i WHERE i.order_id = o.id ORDER BY i.variant_id LIMIT 1) AS first_item
         FROM orders o WHERE ($1::text IS NULL OR o.status = $1) AND ($2::uuid IS NULL OR o.user_id = $2)
           AND ($3::text IS NULL OR o.fulfillment = $3)
         ORDER BY o.created_at DESC, o.id LIMIT $4 OFFSET $5",
    )
    .bind(&query.status)
    .bind(user_id)
    .bind(&query.fulfillment)
    .bind(page_size)
    .bind((page - 1) * page_size)
    .fetch_all(db);
    let count = sqlx::query_scalar::<_, i64>(
        "SELECT count(*) FROM orders o WHERE ($1::text IS NULL OR o.status = $1) AND ($2::uuid IS NULL OR o.user_id = $2)
           AND ($3::text IS NULL OR o.fulfillment = $3)",
    )
    .bind(&query.status)
    .bind(user_id)
    .bind(&query.fulfillment)
    .fetch_one(db);
    let (list, total) = tokio::try_join!(list, count)?;
    let data: Vec<Value> = list
        .into_iter()
        .map(|o| {
            json!({
                "id": o.id, "status": o.status, "fulfillment": o.fulfillment, "totalCents": o.total_cents, "createdAt": iso(o.created_at),
                "customerName": o.customer_name, "itemCount": o.item_count, "firstItem": o.first_item,
            })
        })
        .collect();
    Ok(json!({ "data": data, "pagination": { "page": page, "pageSize": page_size, "total": total } }))
}

#[derive(FromRow)]
struct TransactionRow {
    id: Uuid,
    status: String,
    provider: String,
    method: String,
    amount_cents: i32,
    created_at: DateTime<Utc>,
    events: SqlJson<Value>,
}

/// Todas as tentativas de pagamento do pedido, com a trilha de estados de cada uma.
pub async fn transactions(db: &PgPool, order_id: Uuid) -> Result<Value> {
    let rows: Vec<TransactionRow> = sqlx::query_as(
        r#"SELECT p.id, p.status, p.provider, p.method, p.amount_cents, p.created_at,
                (SELECT json_agg(json_build_object('from', e.from_status, 'to', e.to_status, 'source', e.source,
                          'createdAt', to_char(e.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
                          ORDER BY e.id)
                   FROM payment_events e WHERE e.payment_id = p.id) AS events
         FROM payments p WHERE p.order_id = $1 ORDER BY p.created_at DESC"#,
    )
    .bind(order_id)
    .fetch_all(db)
    .await?;
    Ok(rows
        .into_iter()
        .map(|p| {
            json!({
                "id": p.id, "status": p.status, "method": p.method, "provider": p.provider, "amountCents": p.amount_cents,
                "createdAt": iso(p.created_at), "events": p.events.0,
            })
        })
        .collect())
}

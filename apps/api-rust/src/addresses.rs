use serde::Serialize;
use sqlx::{FromRow, PgConnection, PgPool};
use uuid::Uuid;

use crate::{
    error::{AppError, Result},
    validation::{Address, SaveAddress},
};

#[derive(FromRow, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedAddress {
    id: Uuid,
    label: String,
    zip: String,
    street: String,
    number: String,
    complement: String,
    district: String,
    city: String,
    state: String,
    is_default: bool,
}

const LIMIT: i64 = 10;

// Toda consulta filtra pelo dono: o endereço de outra pessoa responde 404.

pub async fn list(db: &PgPool, user: Uuid) -> Result<Vec<SavedAddress>> {
    Ok(sqlx::query_as("SELECT * FROM addresses WHERE user_id = $1 ORDER BY is_default DESC, created_at, id")
        .bind(user)
        .fetch_all(db)
        .await?)
}

/// Uma mudança por vez em cada conta: a trava fica na linha da pessoa.
async fn lock(tx: &mut PgConnection, user: Uuid) -> Result<()> {
    sqlx::query("SELECT 1 FROM users WHERE id = $1 FOR UPDATE").bind(user).execute(tx).await?;
    Ok(())
}

/// O primeiro endereço da conta vira o padrão.
pub async fn add(db: &PgPool, user: Uuid, input: &SaveAddress) -> Result<SavedAddress> {
    let mut tx = db.begin().await?;
    lock(&mut tx, user).await?;
    let total: i64 =
        sqlx::query_scalar("SELECT count(*) FROM addresses WHERE user_id = $1").bind(user).fetch_one(&mut *tx).await?;
    if total >= LIMIT {
        let message = format!("Você já tem {LIMIT} endereços. Exclua um para salvar outro.");
        return Err(AppError::conflict("address_limit", message));
    }
    let saved = insert(&mut tx, user, &input.label, &input.address, total == 0).await?;
    tx.commit().await?;
    Ok(saved)
}

pub async fn update(db: &PgPool, user: Uuid, id: Uuid, input: &SaveAddress) -> Result<SavedAddress> {
    let a = &input.address;
    sqlx::query_as(
        "UPDATE addresses SET label = $3, zip = $4, street = $5, number = $6, complement = $7, district = $8, city = $9, state = $10
         WHERE id = $1 AND user_id = $2 RETURNING *",
    )
    .bind(id)
    .bind(user)
    .bind(&input.label)
    .bind(&a.zip)
    .bind(&a.street)
    .bind(&a.number)
    .bind(&a.complement)
    .bind(&a.district)
    .bind(&a.city)
    .bind(&a.state)
    .fetch_optional(db)
    .await?
    .ok_or_else(|| AppError::not_found("Endereço"))
}

pub async fn make_default(db: &PgPool, user: Uuid, id: Uuid) -> Result<SavedAddress> {
    let mut tx = db.begin().await?;
    lock(&mut tx, user).await?;
    // Primeiro libera a vaga: o índice único não aceita dois padrões nem por um instante.
    sqlx::query("UPDATE addresses SET is_default = false WHERE user_id = $1 AND is_default AND id <> $2")
        .bind(user)
        .bind(id)
        .execute(&mut *tx)
        .await?;
    let saved: Option<SavedAddress> =
        sqlx::query_as("UPDATE addresses SET is_default = true WHERE id = $1 AND user_id = $2 RETURNING *")
            .bind(id)
            .bind(user)
            .fetch_optional(&mut *tx)
            .await?;
    let saved = saved.ok_or_else(|| AppError::not_found("Endereço"))?;
    tx.commit().await?;
    Ok(saved)
}

/// Ao excluir o padrão, o mais recente assume o lugar.
pub async fn remove(db: &PgPool, user: Uuid, id: Uuid) -> Result<()> {
    let mut tx = db.begin().await?;
    lock(&mut tx, user).await?;
    let was_default: Option<bool> =
        sqlx::query_scalar("DELETE FROM addresses WHERE id = $1 AND user_id = $2 RETURNING is_default")
            .bind(id)
            .bind(user)
            .fetch_optional(&mut *tx)
            .await?;
    if was_default.ok_or_else(|| AppError::not_found("Endereço"))? {
        sqlx::query(
            "UPDATE addresses SET is_default = true
             WHERE id = (SELECT id FROM addresses WHERE user_id = $1 ORDER BY created_at DESC, id LIMIT 1)",
        )
        .bind(user)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    Ok(())
}

async fn insert(tx: &mut PgConnection, user: Uuid, label: &str, a: &Address, is_default: bool) -> Result<SavedAddress> {
    Ok(sqlx::query_as(
        "INSERT INTO addresses (user_id, is_default, label, zip, street, number, complement, district, city, state)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *",
    )
    .bind(user)
    .bind(is_default)
    .bind(label)
    .bind(&a.zip)
    .bind(&a.street)
    .bind(&a.number)
    .bind(&a.complement)
    .bind(&a.district)
    .bind(&a.city)
    .bind(&a.state)
    .fetch_one(tx)
    .await?)
}

/// Dentro da transação do pedido: guarda o telefone e, na primeira compra, o endereço como padrão.
pub async fn remember_customer(tx: &mut PgConnection, user: Uuid, phone: &str, address: &Address) -> Result<()> {
    // Também trava a linha da conta, como as mudanças de endereço.
    sqlx::query("UPDATE users SET phone = $2 WHERE id = $1").bind(user).bind(phone).execute(&mut *tx).await?;
    let known: Option<i32> = sqlx::query_scalar("SELECT 1 FROM addresses WHERE user_id = $1 LIMIT 1")
        .bind(user)
        .fetch_optional(&mut *tx)
        .await?;
    if known.is_none() {
        insert(tx, user, "Principal", address, true).await?;
    }
    Ok(())
}

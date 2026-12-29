use axum::{
    Json,
    extract::{Path, Query, State},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::{FromRow, types::Json as SqlJson};

use crate::{
    AppState,
    error::{AppError, Result},
};

#[derive(Serialize, Deserialize)]
struct Variant {
    id: i32,
    size: String,
    stock: i32,
}

#[derive(Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
struct Product {
    slug: String,
    name: String,
    category: String,
    description: String,
    composition: String,
    care: String,
    price_cents: i32,
    illustration: String,
    color: String,
    variants: SqlJson<Vec<Variant>>,
}

macro_rules! select_products {
    ($tail:literal) => {
        concat!(
            "SELECT p.slug, p.name, p.category, p.description, p.composition, p.care,
                    p.price_cents, p.illustration, p.color,
                    json_agg(json_build_object('id', v.id, 'size', v.size, 'stock', v.stock)
                             ORDER BY v.position) AS variants
             FROM products p JOIN product_variants v ON v.product_id = p.id
             WHERE p.active ",
            $tail
        )
    };
}

#[derive(Deserialize)]
pub struct Filter {
    category: Option<String>,
}

pub async fn list(State(state): State<AppState>, Query(filter): Query<Filter>) -> Result<Json<Value>> {
    if let Some(category) = &filter.category
        && !["vestuario", "acessorios"].contains(&category.as_str())
    {
        return Err(AppError::field("category", "Invalid option: expected one of \"vestuario\"|\"acessorios\""));
    }
    let products: Vec<Product> = sqlx::query_as(select_products!(
        "AND ($1::text IS NULL OR p.category = $1) GROUP BY p.id ORDER BY p.id"
    ))
    .bind(filter.category)
    .fetch_all(&state.db)
    .await?;
    Ok(Json(json!({ "data": products })))
}

pub async fn show(State(state): State<AppState>, Path(slug): Path<String>) -> Result<Json<Value>> {
    let product: Option<Product> = sqlx::query_as(select_products!("AND p.slug = $1 GROUP BY p.id"))
        .bind(slug)
        .fetch_optional(&state.db)
        .await?;
    let product = product.ok_or_else(|| AppError::not_found("Produto"))?;
    Ok(Json(json!({ "data": product })))
}

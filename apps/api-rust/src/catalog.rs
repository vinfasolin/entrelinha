use axum::{
    Json,
    extract::{Path, Query, State},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::{FromRow, types::Json as SqlJson};

use crate::{
    error::{AppError, Result},
    routes::AppState,
    validation::Errors,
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
    photos: SqlJson<Value>,
    variants: SqlJson<Vec<Variant>>,
}

macro_rules! select_products {
    ($($tail:literal),+) => {
        concat!(
            "SELECT p.slug, p.name, p.category, p.description, p.composition, p.care,
                    p.price_cents, p.photos,
                    json_agg(json_build_object('id', v.id, 'size', v.size, 'stock', v.stock)
                             ORDER BY v.position) AS variants
             FROM products p JOIN product_variants v ON v.product_id = p.id
             WHERE p.active ",
            $($tail),+
        )
    };
}

#[derive(Deserialize)]
pub struct Filter {
    category: Option<String>,
    q: Option<String>,
    sort: Option<String>,
}

macro_rules! search_products {
    ($order:literal) => {
        select_products!(
            "AND ($1::text IS NULL OR p.category = $1)
               AND unaccent(p.name || ' ' || p.description || ' ' || p.composition) ILIKE unaccent($2)
             GROUP BY p.id ORDER BY ",
            $order
        )
    };
}

fn escape_like(text: &str) -> String {
    text.replace('\\', r"\\").replace('%', r"\%").replace('_', r"\_")
}

pub async fn list(State(state): State<AppState>, Query(filter): Query<Filter>) -> Result<Json<Value>> {
    let mut errors = Errors::default();
    if let Some(category) = &filter.category
        && !["vestuario", "acessorios"].contains(&category.as_str())
    {
        errors.add("category", "Invalid option: expected one of \"vestuario\"|\"acessorios\"");
    }
    let search = filter.q.as_deref().unwrap_or_default().trim();
    if search.chars().count() > 80 {
        errors.add("q", "Too big: expected string to have <=80 characters");
    }
    // Lista fechada: a ordenação nunca é montada com texto do cliente.
    let query = match filter.sort.as_deref().unwrap_or("featured") {
        "featured" => search_products!("p.id"),
        "price_asc" => search_products!("p.price_cents, p.id"),
        "price_desc" => search_products!("p.price_cents DESC, p.id"),
        "name" => search_products!("p.name, p.id"),
        _ => {
            errors.add("sort", "Invalid option: expected one of \"featured\"|\"price_asc\"|\"price_desc\"|\"name\"");
            ""
        }
    };
    errors.finish()?;
    let products: Vec<Product> = sqlx::query_as(query)
        .bind(&filter.category)
        .bind(format!("%{}%", escape_like(search)))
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

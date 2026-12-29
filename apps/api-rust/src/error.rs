use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde::Serialize;
use serde_json::json;

#[derive(Debug, Serialize, PartialEq)]
pub struct FieldError {
    pub path: String,
    pub message: String,
}

#[derive(Debug)]
pub enum AppError {
    /// Erro previsto, seguro para ser exibido ao cliente.
    Known(StatusCode, &'static str, String),
    Validation(Vec<FieldError>),
    Unexpected(String),
}

pub type Result<T> = std::result::Result<T, AppError>;

impl AppError {
    pub fn conflict(code: &'static str, message: impl Into<String>) -> Self {
        Self::Known(StatusCode::CONFLICT, code, message.into())
    }
    pub fn not_found(what: &str) -> Self {
        Self::Known(StatusCode::NOT_FOUND, "not_found", format!("{what} não encontrado."))
    }
    pub fn product_unavailable() -> Self {
        Self::Known(
            StatusCode::UNPROCESSABLE_ENTITY,
            "product_unavailable",
            "Um dos itens não está mais disponível.".into(),
        )
    }
    pub fn route_not_found() -> Self {
        Self::Known(StatusCode::NOT_FOUND, "route_not_found", "Rota não encontrada.".into())
    }
    pub fn field(path: &str, message: &str) -> Self {
        Self::Validation(vec![FieldError { path: path.into(), message: message.into() }])
    }
}

impl From<sqlx::Error> for AppError {
    fn from(error: sqlx::Error) -> Self {
        Self::Unexpected(error.to_string())
    }
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        match self {
            Self::Known(status, code, message) => {
                (status, Json(json!({ "error": { "code": code, "message": message } }))).into_response()
            }
            Self::Validation(fields) => (
                StatusCode::UNPROCESSABLE_ENTITY,
                Json(json!({ "error": {
                    "code": "validation_error", "message": "Confira os campos informados.", "fields": fields
                } })),
            )
                .into_response(),
            Self::Unexpected(detail) => {
                tracing::error!(detail, "erro inesperado");
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(json!({ "error": { "code": "internal_error", "message": "Erro interno. Tente novamente." } })),
                )
                    .into_response()
            }
        }
    }
}

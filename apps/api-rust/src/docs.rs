//! Página navegável do contrato, com os arquivos do Swagger UI copiados na imagem Docker.
use std::{fs, path::Path};

use axum::{
    body::Bytes,
    http::header::CONTENT_TYPE,
    response::{IntoResponse, Response},
};

use crate::error::AppError;

const PAGE: &str = r#"<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Entrelinha API</title>
  <link rel="stylesheet" href="swagger-ui.css">
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="swagger-ui-bundle.js"></script>
  <script src="init.js"></script>
</body>
</html>
"#;
const INIT: &str = "SwaggerUIBundle({ url: '../openapi.json', dom_id: '#swagger-ui' });\n";

/// Lidos uma vez, ao iniciar. Vazio quando a API roda sem eles, fora do Docker.
#[derive(Default)]
pub struct Docs {
    css: Bytes,
    bundle: Bytes,
}

impl Docs {
    pub fn load(folder: &Path) -> Self {
        let read = |name| fs::read(folder.join(name)).map(Bytes::from);
        match (read("swagger-ui.css"), read("swagger-ui-bundle.js")) {
            (Ok(css), Ok(bundle)) => Self { css, bundle },
            _ => {
                tracing::warn!("Swagger UI ausente: a página de documentação fica desligada");
                Self::default()
            }
        }
    }

    pub fn file(&self, name: &str) -> Response {
        let (kind, body) = match name {
            _ if self.bundle.is_empty() => return AppError::route_not_found().into_response(),
            "" => ("text/html; charset=utf-8", Bytes::from_static(PAGE.as_bytes())),
            "init.js" => ("text/javascript; charset=utf-8", Bytes::from_static(INIT.as_bytes())),
            "swagger-ui.css" => ("text/css; charset=utf-8", self.css.clone()),
            "swagger-ui-bundle.js" => ("text/javascript; charset=utf-8", self.bundle.clone()),
            _ => return AppError::route_not_found().into_response(),
        };
        ([(CONTENT_TYPE, kind)], body).into_response()
    }
}

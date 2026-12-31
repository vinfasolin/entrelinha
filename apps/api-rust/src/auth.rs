use std::sync::{LazyLock, OnceLock};

use axum::http::{HeaderMap, StatusCode, header};
use regex::Regex;
use scrypt::{Params, scrypt};
use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use sqlx::{FromRow, PgPool};
use unicode_normalization::UnicodeNormalization;
use uuid::Uuid;

use crate::{
    error::{AppError, Result},
    validation::Errors,
};

const COOKIE: &str = "entrelinha_session";
const SESSION_DAYS: i32 = 7;

#[derive(FromRow, Serialize, Clone)]
pub struct User {
    #[serde(skip)]
    pub id: Uuid,
    pub name: String,
    pub email: String,
    pub role: String,
    /// Nulo até a primeira compra.
    pub phone: Option<String>,
}

impl User {
    pub fn is_admin(&self) -> bool {
        self.role == "admin"
    }
}

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

pub fn unhex(text: &str) -> Option<Vec<u8>> {
    if !text.is_ascii() || text.len() % 2 != 0 {
        return None;
    }
    (0..text.len()).step_by(2).map(|i| u8::from_str_radix(&text[i..i + 2], 16).ok()).collect()
}

/// Compara sem revelar, pelo tempo gasto, em que posição está a diferença.
pub fn same_bytes(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0, |acc, (x, y)| acc | (x ^ y)) == 0
}

fn random<const N: usize>() -> Result<[u8; N]> {
    let mut bytes = [0; N];
    getrandom::fill(&mut bytes).map_err(|e| AppError::Unexpected(e.to_string()))?;
    Ok(bytes)
}

fn derive(password: &str, salt: &[u8]) -> Result<[u8; 32]> {
    let unexpected = |e: String| AppError::Unexpected(e);
    // N=32768, r=8, p=3: os mesmos parâmetros da API em Node.
    let params = Params::new(15, 8, 3).map_err(|e| unexpected(e.to_string()))?;
    let password: String = password.nfkc().collect();
    let mut key = [0; 32];
    scrypt(password.as_bytes(), salt, &params, &mut key).map_err(|e| unexpected(e.to_string()))?;
    Ok(key)
}

/// O cálculo é pesado de propósito; fora das threads do servidor, não trava as outras requisições.
async fn blocking<T: Send + 'static>(work: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tokio::task::spawn_blocking(work).await.map_err(|e| AppError::Unexpected(e.to_string()))?
}

fn hash_password(password: &str) -> Result<String> {
    let salt = random::<16>()?;
    Ok(format!("scrypt${}${}", hex(&salt), hex(&derive(password, &salt)?)))
}

fn verify_password(password: &str, stored: &str) -> Result<bool> {
    let mut parts = stored.split('$').skip(1).map(|p| unhex(p).unwrap_or_default());
    let (salt, key) = (parts.next().unwrap_or_default(), parts.next().unwrap_or_default());
    Ok(same_bytes(&derive(password, &salt)?, &key))
}

fn token_hash(token: &str) -> String {
    hex(&Sha256::digest(token.as_bytes()))
}

fn session_token(headers: &HeaderMap) -> Option<&str> {
    let cookies = headers.get(header::COOKIE)?.to_str().ok()?;
    cookies.split(';').find_map(|c| c.trim().strip_prefix(COOKIE)?.strip_prefix('='))
}

/// A mesma lista aparece na loja (`apps/web/src/password-rules.ts`). A regra que vale é a da API.
fn missing_rules(password: &str) -> Vec<&'static str> {
    static RULES: LazyLock<[(&str, Regex); 5]> = LazyLock::new(|| {
        [
            ("10 caracteres", "(?s)^.{10,}$"),
            ("letra maiúscula", r"\p{Lu}"),
            ("letra minúscula", r"\p{Ll}"),
            ("número", "[0-9]"),
            ("caractere especial", r"[^\p{L}\p{M}\p{N}\s]"),
        ]
        .map(|(label, pattern)| (label, Regex::new(pattern).unwrap()))
    });
    RULES.iter().filter(|(_, rule)| !rule.is_match(password)).map(|(label, _)| *label).collect()
}

fn new_password(errors: &mut Errors, value: &Value, path: &str) -> String {
    let Some(password) = value.as_str() else {
        errors.add(path, "Informe uma senha.");
        return String::new();
    };
    if password.chars().count() > 128 {
        errors.add(path, "Use até 128 caracteres.");
    }
    let missing = missing_rules(password);
    if !missing.is_empty() {
        errors.add(path, format!("Falta na senha: {}.", missing.join(", ")));
    }
    password.to_owned()
}

fn current_password(errors: &mut Errors, body: &Value) -> String {
    let password = body["currentPassword"].as_str().unwrap_or_default();
    if password.is_empty() {
        errors.add("currentPassword", "Informe sua senha atual.");
    } else if password.chars().count() > 128 {
        errors.add("currentPassword", "Use até 128 caracteres.");
    }
    password.to_owned()
}

/// Trocar o que dá acesso à conta exige a senha atual, mesmo com a sessão aberta.
async fn confirm_password(db: &PgPool, id: Uuid, password: String) -> Result<()> {
    let stored: String =
        sqlx::query_scalar("SELECT password_hash FROM users WHERE id = $1").bind(id).fetch_one(db).await?;
    if blocking(move || verify_password(&password, &stored)).await? {
        Ok(())
    } else {
        Err(AppError::field("currentPassword", "Senha atual incorreta."))
    }
}

pub async fn update_profile(db: &PgPool, id: Uuid, body: &Value) -> Result<User> {
    let mut errors = Errors::default();
    let name = errors.name(&body["name"], "name");
    let phone = match body.get("phone") {
        Some(Value::Null) => None,
        phone => Some(errors.digits(phone.unwrap_or_default(), "phone", &[10, 11], "Informe o telefone com DDD.")),
    };
    errors.finish()?;
    Ok(sqlx::query_as("UPDATE users SET name = $2, phone = $3 WHERE id = $1 RETURNING id, name, email, role, phone")
        .bind(id)
        .bind(name)
        .bind(phone)
        .fetch_one(db)
        .await?)
}

pub async fn change_email(db: &PgPool, id: Uuid, body: &Value) -> Result<User> {
    let mut errors = Errors::default();
    let email = errors.email(&body["email"], "email");
    let password = current_password(&mut errors, body);
    errors.finish()?;
    confirm_password(db, id, password).await?;
    let changed = sqlx::query_as("UPDATE users SET email = $2 WHERE id = $1 RETURNING id, name, email, role, phone")
        .bind(id)
        .bind(email)
        .fetch_one(db)
        .await;
    // Quem decide é o índice único: consultar antes deixaria passar duas trocas simultâneas.
    changed.map_err(|error| match error.as_database_error() {
        Some(e) if e.is_unique_violation() => {
            AppError::conflict("email_taken", "Já existe uma conta com este e-mail.")
        }
        _ => error.into(),
    })
}

/// Encerra as outras sessões: quem troca a senha pode estar expulsando alguém.
pub async fn change_password(db: &PgPool, headers: &HeaderMap, id: Uuid, body: &Value) -> Result<()> {
    let mut errors = Errors::default();
    let password = current_password(&mut errors, body);
    let new = new_password(&mut errors, &body["newPassword"], "newPassword");
    errors.finish()?;
    confirm_password(db, id, password).await?;
    let hash = blocking(move || hash_password(&new)).await?;
    let mut tx = db.begin().await?;
    sqlx::query("UPDATE users SET password_hash = $2 WHERE id = $1").bind(id).bind(hash).execute(&mut *tx).await?;
    sqlx::query("DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2")
        .bind(id)
        .bind(token_hash(session_token(headers).unwrap_or_default()))
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

pub async fn register(db: &PgPool, body: &Value) -> Result<User> {
    let mut errors = Errors::default();
    let name = errors.name(&body["name"], "name");
    let email = errors.email(&body["email"], "email");
    let password = new_password(&mut errors, &body["password"], "password");
    errors.finish()?;

    let hash = blocking(move || hash_password(&password)).await?;
    let user: Option<User> = sqlx::query_as(
        "INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3)
         ON CONFLICT (email) DO NOTHING RETURNING id, name, email, role, phone",
    )
    .bind(name)
    .bind(email)
    .bind(hash)
    .fetch_optional(db)
    .await?;
    user.ok_or_else(|| AppError::conflict("email_taken", "Já existe uma conta com este e-mail."))
}

pub async fn login(db: &PgPool, body: &Value) -> Result<User> {
    static DECOY: OnceLock<String> = OnceLock::new();

    let mut errors = Errors::default();
    let email = errors.email(&body["email"], "email");
    let password = body["password"].as_str().unwrap_or_default().to_owned();
    if password.is_empty() {
        errors.add("password", "Informe sua senha.");
    } else if password.chars().count() > 128 {
        errors.add("password", "Use até 128 caracteres.");
    }
    errors.finish()?;

    let stored: Option<String> =
        sqlx::query_scalar("SELECT password_hash FROM users WHERE email = $1").bind(&email).fetch_optional(db).await?;
    let known = stored.is_some();
    let valid = blocking(move || {
        // Sem conta, compara com um hash qualquer, para o tempo de resposta não revelar isso.
        let stored = match stored {
            Some(stored) => stored,
            None => match DECOY.get() {
                Some(decoy) => decoy.clone(),
                None => DECOY.get_or_init(|| hash_password("-").unwrap_or_default()).clone(),
            },
        };
        verify_password(&password, &stored)
    })
    .await?;
    if !known || !valid {
        return Err(AppError::Known(
            StatusCode::UNAUTHORIZED,
            "invalid_credentials",
            "E-mail ou senha incorretos.".into(),
        ));
    }
    Ok(sqlx::query_as("SELECT id, name, email, role, phone FROM users WHERE email = $1")
        .bind(email)
        .fetch_one(db)
        .await?)
}

/// Devolve o valor do cabeçalho Set-Cookie.
pub async fn open_session(db: &PgPool, user: &User, secure: bool) -> Result<String> {
    let token = hex(&random::<32>()?);
    sqlx::query("DELETE FROM sessions WHERE user_id = $1 AND expires_at <= now()").bind(user.id).execute(db).await?;
    sqlx::query(
        "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + $3 * interval '1 day')",
    )
    .bind(token_hash(&token))
    .bind(user.id)
    .bind(f64::from(SESSION_DAYS))
    .execute(db)
    .await?;
    let secure = if secure { "; Secure" } else { "" };
    Ok(format!("{COOKIE}={token}; Max-Age={}; Path=/api; HttpOnly{secure}; SameSite=Lax", SESSION_DAYS * 86_400))
}

pub async fn close_session(db: &PgPool, headers: &HeaderMap) -> Result<String> {
    if let Some(token) = session_token(headers) {
        sqlx::query("DELETE FROM sessions WHERE token_hash = $1").bind(token_hash(token)).execute(db).await?;
    }
    Ok(format!("{COOKIE}=; Max-Age=0; Path=/api; HttpOnly; SameSite=Lax"))
}

/// Quem está fazendo a requisição, ou None para visitantes.
pub async fn user(db: &PgPool, headers: &HeaderMap) -> Result<Option<User>> {
    let Some(token) = session_token(headers) else { return Ok(None) };
    Ok(sqlx::query_as(
        "SELECT u.id, u.name, u.email, u.role, u.phone FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = $1 AND s.expires_at > now()",
    )
    .bind(token_hash(token))
    .fetch_optional(db)
    .await?)
}

pub async fn require_user(db: &PgPool, headers: &HeaderMap) -> Result<User> {
    user(db, headers).await?.ok_or_else(|| {
        AppError::Known(StatusCode::UNAUTHORIZED, "unauthenticated", "Entre na sua conta para continuar.".into())
    })
}

pub async fn require_admin(db: &PgPool, headers: &HeaderMap) -> Result<User> {
    let user = require_user(db, headers).await?;
    if !user.is_admin() {
        return Err(AppError::Known(StatusCode::FORBIDDEN, "forbidden", "Você não tem acesso a esta área.".into()));
    }
    Ok(user)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn password_roundtrip() {
        let stored = hash_password("uma senha longa").unwrap();
        assert!(verify_password("uma senha longa", &stored).unwrap());
        assert!(!verify_password("outra senha", &stored).unwrap());
        assert!(!verify_password("uma senha longa", "").unwrap());
    }

    #[test]
    fn lists_what_a_password_lacks() {
        for (password, missing) in [
            ("Uma senha l0nga!", vec![]),
            ("Ação2026#ok", vec![]),
            ("Abc1!", vec!["10 caracteres"]),
            ("Uma senha longa!", vec!["número"]),
            ("123456789", vec!["10 caracteres", "letra maiúscula", "letra minúscula", "caractere especial"]),
            // Acento decomposto não conta como caractere especial.
            ("Canca\u{303}o antiga 1", vec!["caractere especial"]),
        ] {
            assert_eq!(missing_rules(password), missing, "{password}");
        }
    }

    #[test]
    fn reads_only_the_session_cookie() {
        let mut headers = HeaderMap::new();
        headers.insert(header::COOKIE, "a=1; entrelinha_session=abc; b=2".parse().unwrap());
        assert_eq!(session_token(&headers), Some("abc"));
    }
}

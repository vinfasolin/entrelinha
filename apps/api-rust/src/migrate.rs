use std::{collections::HashSet, fs, path::Path};

use sqlx::{AssertSqlSafe, PgPool};

/// Aplica os arquivos SQL pendentes. Usa a mesma pasta, a mesma tabela de
/// controle e a mesma trava da API em Node, então as duas podem dividir o banco.
pub async fn run(db: &PgPool, directory: &Path) -> Result<(), Box<dyn std::error::Error>> {
    let mut files: Vec<_> = fs::read_dir(directory)?
        .filter_map(|entry| entry.ok()?.file_name().into_string().ok())
        .filter(|name| name.ends_with(".sql"))
        .collect();
    files.sort();

    let mut tx = db.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(727001)").execute(&mut *tx).await?;
    sqlx::query(
        "CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())",
    )
    .execute(&mut *tx)
    .await?;
    let applied: HashSet<String> =
        sqlx::query_scalar("SELECT name FROM schema_migrations").fetch_all(&mut *tx).await?.into_iter().collect();
    for name in files.into_iter().filter(|f| !applied.contains(f)) {
        // Arquivos versionados no repositório, sem entrada de usuário.
        let sql = fs::read_to_string(directory.join(&name))?;
        sqlx::raw_sql(AssertSqlSafe(sql)).execute(&mut *tx).await?;
        sqlx::query("INSERT INTO schema_migrations (name) VALUES ($1)").bind(&name).execute(&mut *tx).await?;
        tracing::info!(name, "migração aplicada");
    }
    tx.commit().await?;
    Ok(())
}

//! Endereço pelo CEP e frete. As regras e as mensagens são as mesmas da API em Node.
use std::{
    collections::{BTreeMap, HashMap},
    sync::Mutex,
    time::{Duration, Instant},
};

use axum::http::StatusCode;
use serde::Serialize;
use serde_json::{Value, json};
use sqlx::{FromRow, PgPool};

use crate::error::{AppError, Result};

/// Falha de um serviço externo: vai para o log, nunca para o cliente.
type External<T> = std::result::Result<T, String>;

const CACHE_LIMIT: usize = 1000;

/// Faixas de CEP por UF, pelos cinco primeiros dígitos.
const RANGES: [(u32, u32, &str); 30] = [
    (1000, 19999, "SP"), (20000, 28999, "RJ"), (29000, 29999, "ES"), (30000, 39999, "MG"), (40000, 48999, "BA"),
    (49000, 49999, "SE"), (50000, 56999, "PE"), (57000, 57999, "AL"), (58000, 58999, "PB"), (59000, 59999, "RN"),
    (60000, 63999, "CE"), (64000, 64999, "PI"), (65000, 65999, "MA"), (66000, 68899, "PA"), (68900, 68999, "AP"),
    (69000, 69299, "AM"), (69300, 69399, "RR"), (69400, 69899, "AM"), (69900, 69999, "AC"), (70000, 72799, "DF"),
    (72800, 72999, "GO"), (73000, 73699, "DF"), (73700, 76799, "GO"), (76800, 76999, "RO"), (77000, 77999, "TO"),
    (78000, 78899, "MT"), (79000, 79999, "MS"), (80000, 87999, "PR"), (88000, 89999, "SC"), (90000, 99999, "RS"),
];

/// Descobre a UF sem consultar ninguém: o frete não depende de serviço externo.
pub fn state_of(zip: &str) -> Option<&'static str> {
    let prefix: u32 = zip.get(..5).unwrap_or(zip).parse().ok()?;
    RANGES.iter().find(|(from, to, _)| (*from..=*to).contains(&prefix)).map(|(_, _, state)| *state)
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShippingOption {
    pub service: &'static str,
    name: String,
    pub price_cents: i32,
    /// Dias úteis.
    pub days: i32,
    source: &'static str,
}

/// Tabela própria, com valores estimados e origem em São Paulo. É a reserva para
/// quando não há token da transportadora ou ela não responde.
/// Cada serviço traz o preço em centavos e o prazo em dias úteis.
type Zone = (&'static [&'static str], (i32, i32), (i32, i32));
const ZONES: [Zone; 5] = [
    (&["SP"], (1290, 4), (1990, 1)),
    (&["RJ", "MG", "ES", "PR", "SC", "RS"], (1790, 6), (2990, 2)),
    (&["DF", "GO", "MT", "MS"], (2190, 8), (3690, 3)),
    (&["BA", "SE", "AL", "PE", "PB", "RN", "CE", "PI", "MA"], (2490, 10), (4290, 4)),
    (&["PA", "AP", "AM", "RR", "AC", "RO", "TO"], (2990, 13), (5290, 6)),
];
const STEP_GRAMS: i32 = 500;

pub fn estimate(zip: &str, grams: i32) -> Vec<ShippingOption> {
    let state = state_of(zip).unwrap_or_default();
    let Some((_, economy, express)) = ZONES.iter().find(|(states, ..)| states.contains(&state)) else { return vec![] };
    // O preço base cobre 500 g; cada 500 g a mais, ou fração, soma o último valor.
    let extra_steps = ((grams + STEP_GRAMS - 1) / STEP_GRAMS - 1).max(0);
    [("economy", "Econômica", economy, 300), ("express", "Expressa", express, 600)]
        .map(|(service, name, (price, days), extra)| ShippingOption {
            service,
            name: name.into(),
            price_cents: price + extra_steps * extra,
            days: *days,
            source: "estimate",
        })
        .into()
}

/// Uma peça embalada e quantas vão no pedido.
#[derive(Clone, FromRow, Serialize)]
struct Parcel {
    id: i32,
    width_cm: i32,
    height_cm: i32,
    length_cm: i32,
    weight_grams: i32,
    price_cents: i32,
    #[sqlx(default)]
    quantity: i32,
}

pub struct MelhorEnvio {
    base_url: String,
    token: String,
    user_agent: String,
    origin_zip: String,
    client: reqwest::Client,
}

impl MelhorEnvio {
    /// O contato no User-Agent é exigido pela documentação.
    pub fn new(base_url: &str, token: &str, contact: &str, origin_zip: &str) -> Self {
        Self {
            base_url: base_url.to_owned(),
            token: token.to_owned(),
            user_agent: format!("Entrelinha ({contact})"),
            origin_zip: origin_zip.to_owned(),
            client: reqwest::Client::builder()
                .timeout(Duration::from_secs(5))
                .redirect(reqwest::redirect::Policy::none())
                .build()
                .expect("cliente HTTP"),
        }
    }

    async fn quote(&self, zip: &str, parcels: &[Parcel]) -> External<Vec<ShippingOption>> {
        // Só CEP, medidas e valor: nenhum dado de quem compra sai daqui.
        let products: Vec<Value> = parcels
            .iter()
            .map(|p| {
                json!({
                    "id": p.id.to_string(), "width": p.width_cm, "height": p.height_cm, "length": p.length_cm,
                    "weight": f64::from(p.weight_grams) / 1000.0,
                    "insurance_value": f64::from(p.price_cents) / 100.0, "quantity": p.quantity,
                })
            })
            .collect();
        let response = self
            .client
            .post(format!("{}/api/v2/me/shipment/calculate", self.base_url))
            .header("Accept", "application/json")
            .header("User-Agent", &self.user_agent)
            .bearer_auth(&self.token)
            .json(&json!({
                "from": { "postal_code": self.origin_zip }, "to": { "postal_code": zip }, "products": products,
                "options": { "receipt": false, "own_hand": false }, "services": "1,2",
            }))
            .send()
            .await
            .map_err(without_url)?;
        if !response.status().is_success() {
            return Err(format!("Melhor Envio respondeu {}", response.status()));
        }
        parse_quotes(&response.json().await.map_err(without_url)?)
    }
}

fn without_url(error: reqwest::Error) -> String {
    error.without_url().to_string()
}

/// Ausente quando o serviço não atende o trecho ou o pacote; nesse caso vem "error".
fn positive(quote: &Value, key: &str) -> External<Option<f64>> {
    let Some(value) = quote.get(key) else { return Ok(None) };
    let number = value.as_f64().or_else(|| value.as_str()?.trim().parse().ok());
    number.filter(|n| *n > 0.0 && n.is_finite()).map(Some).ok_or_else(|| format!("{key} inválido"))
}

fn parse_quotes(body: &Value) -> External<Vec<ShippingOption>> {
    let mut options = vec![];
    for quote in body.as_array().ok_or("resposta em formato inesperado")? {
        let price = positive(quote, "custom_price")?;
        let days = positive(quote, "custom_delivery_time")?;
        let name = quote["name"].as_str().ok_or("serviço sem nome")?;
        // Serviços dos Correios no Melhor Envio.
        let service = match quote["id"].as_i64() {
            Some(1) => "economy",
            Some(2) => "express",
            _ => continue,
        };
        let failed = quote["error"].as_str().is_some_and(|e| !e.is_empty());
        if let (false, Some(price), Some(days)) = (failed, price, days) {
            let price_cents = (price * 100.0).round() as i32;
            options.push(ShippingOption { service, name: name.into(), price_cents, days: days as i32, source: "melhor-envio" });
        }
    }
    if options.is_empty() {
        return Err("Melhor Envio não devolveu nenhum serviço".into());
    }
    options.sort_by_key(|o| o.price_cents);
    Ok(options)
}

/// Cota na transportadora. Sem token, ou se ela falhar, usa a tabela estimada: a venda não para.
pub struct Freight {
    carrier: Option<MelhorEnvio>,
    cache: Mutex<HashMap<String, (Vec<ShippingOption>, Instant)>>,
    failed_at: Mutex<Option<Instant>>,
}

impl Freight {
    const CACHE: Duration = Duration::from_secs(600);
    /// Depois de uma falha, usa a estimativa por este tempo em vez de fazer cada cliente esperar.
    const COOLDOWN: Duration = Duration::from_secs(30);

    pub fn new(carrier: Option<MelhorEnvio>) -> Self {
        Self { carrier, cache: Mutex::default(), failed_at: Mutex::default() }
    }

    pub async fn quote(&self, db: &PgPool, zip: &str, items: &BTreeMap<i32, i32>) -> Result<Vec<ShippingOption>> {
        let mut parcels: Vec<Parcel> = sqlx::query_as(
            "SELECT v.id, p.width_cm, p.height_cm, p.length_cm, p.weight_grams, p.price_cents
             FROM product_variants v JOIN products p ON p.id = v.product_id
             WHERE v.id = ANY($1::int[]) AND p.active ORDER BY v.id",
        )
        .bind(items.keys().copied().collect::<Vec<_>>())
        .fetch_all(db)
        .await?;
        if parcels.len() != items.len() {
            return Err(AppError::product_unavailable());
        }
        for parcel in &mut parcels {
            parcel.quantity = items[&parcel.id];
        }
        Ok(self.price(zip, &parcels).await)
    }

    async fn price(&self, zip: &str, parcels: &[Parcel]) -> Vec<ShippingOption> {
        let fallback = || estimate(zip, parcels.iter().map(|p| p.weight_grams * p.quantity).sum());
        let Some(carrier) = &self.carrier else { return fallback() };

        // A cotação vista na sacola vale também ao fechar o pedido, logo depois.
        let key = json!([zip, parcels]).to_string();
        if let Some((options, since)) = lock(&self.cache).get(&key)
            && since.elapsed() < Self::CACHE
        {
            return options.clone();
        }
        if lock(&self.failed_at).is_some_and(|at| at.elapsed() < Self::COOLDOWN) {
            return fallback();
        }
        match carrier.quote(zip, parcels).await {
            Ok(options) => {
                remember(&self.cache, key, (options.clone(), Instant::now()));
                options
            }
            Err(error) => {
                *lock(&self.failed_at) = Some(Instant::now());
                tracing::warn!(error, "cotação de frete falhou, usando a estimativa");
                fallback()
            }
        }
    }
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

fn remember<T>(cache: &Mutex<HashMap<String, T>>, key: String, value: T) {
    let mut cache = lock(cache);
    if cache.len() >= CACHE_LIMIT {
        cache.clear();
    }
    cache.insert(key, value);
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Address {
    zip: String,
    street: String,
    district: String,
    city: String,
    state: String,
}

/// Consulta serviços públicos e gratuitos. O segundo só é usado se o primeiro falhar.
pub struct AddressLookup {
    via_cep: String,
    brasil_api: String,
    client: reqwest::Client,
    cache: Mutex<HashMap<String, Address>>,
}

impl Default for AddressLookup {
    fn default() -> Self {
        Self::at("https://viacep.com.br", "https://brasilapi.com.br")
    }
}

impl AddressLookup {
    fn at(via_cep: &str, brasil_api: &str) -> Self {
        let client = reqwest::Client::builder().timeout(Duration::from_secs(3)).build().expect("cliente HTTP");
        Self { via_cep: via_cep.into(), brasil_api: brasil_api.into(), client, cache: Mutex::default() }
    }

    pub async fn find(&self, zip: &str) -> Result<Address> {
        if let Some(address) = lock(&self.cache).get(zip) {
            return Ok(address.clone());
        }
        let sources = [
            (format!("{}/ws/{zip}/json/", self.via_cep), ["logradouro", "bairro", "localidade", "uf"]),
            (format!("{}/api/cep/v1/{zip}", self.brasil_api), ["street", "neighborhood", "city", "state"]),
        ];
        for (url, keys) in sources {
            match self.ask(&url, zip, keys).await {
                Ok(Some(address)) => {
                    remember(&self.cache, zip.into(), address.clone());
                    return Ok(address);
                }
                Ok(None) => {
                    return Err(AppError::Known(
                        StatusCode::NOT_FOUND,
                        "zip_not_found",
                        "CEP não encontrado. Confira o número ou preencha o endereço.".into(),
                    ));
                }
                Err(error) => tracing::warn!(error, "consulta de CEP falhou"),
            }
        }
        Err(AppError::Known(
            StatusCode::BAD_GATEWAY,
            "address_unavailable",
            "Não deu para buscar o endereço agora. Preencha os campos.".into(),
        ))
    }

    /// None: o serviço respondeu que o CEP não existe. O ViaCEP avisa em "erro"; a BrasilAPI, com 404.
    async fn ask(&self, url: &str, zip: &str, keys: [&str; 4]) -> External<Option<Address>> {
        let response = self.client.get(url).send().await.map_err(without_url)?;
        if response.status() == StatusCode::NOT_FOUND && url.starts_with(&self.brasil_api) {
            return Ok(None);
        }
        if !response.status().is_success() {
            return Err(format!("serviço de CEP respondeu {}", response.status()));
        }
        let body: Value = response.json().await.map_err(without_url)?;
        if !matches!(body["erro"], Value::Null | Value::Bool(false)) {
            return Ok(None);
        }
        let [street, district, city, state] = keys.map(|k| body[k].as_str().unwrap_or_default().trim().to_owned());
        // Dado externo só é aceito se fizer sentido para o CEP pedido.
        if city.is_empty() || state_of(zip) != Some(state.as_str()) {
            return Err("endereço incompatível com o CEP".into());
        }
        Ok(Some(Address { zip: zip.into(), street, district, city, state }))
    }
}

#[cfg(test)]
mod tests {
    use std::sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    };

    use axum::{Json, Router, response::IntoResponse};

    use super::*;

    /// Serviço externo de mentira: responde sempre o mesmo e conta as chamadas.
    async fn stub(status: u16, body: Value) -> (String, Arc<AtomicUsize>) {
        let calls = Arc::new(AtomicUsize::new(0));
        let counter = calls.clone();
        let app = Router::new().fallback(async move || {
            counter.fetch_add(1, Ordering::SeqCst);
            (StatusCode::from_u16(status).unwrap(), Json(body)).into_response()
        });
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await });
        (url, calls)
    }
    fn code<T: std::fmt::Debug>(result: Result<T>) -> &'static str {
        match result {
            Err(AppError::Known(_, code, _)) => code,
            other => panic!("inesperado: {other:?}"),
        }
    }
    fn parcel() -> Vec<Parcel> {
        vec![Parcel { id: 1, width_cm: 25, height_cm: 3, length_cm: 30, weight_grams: 200, price_cents: 8990, quantity: 1 }]
    }

    #[test]
    fn finds_the_state_of_a_zip() {
        for (zip, state) in [
            ("01310100", "SP"), ("19999999", "SP"), ("20000000", "RJ"), ("69005010", "AM"), ("69300000", "RR"),
            ("69400000", "AM"), ("69900000", "AC"), ("70040010", "DF"), ("72800000", "GO"), ("73000000", "DF"),
            ("73700000", "GO"), ("99999999", "RS"),
        ] {
            assert_eq!(state_of(zip), Some(state), "{zip}");
        }
        assert_eq!((state_of("00000000"), state_of("00999999"), state_of("")), (None, None, None));
    }

    #[test]
    fn charges_extra_only_after_each_500_grams() {
        let economy = |grams| estimate("01310100", grams)[0].price_cents;
        assert_eq!([1, 500, 501, 1000, 1001].map(economy), [1290, 1290, 1590, 1590, 1890]);
    }

    #[test]
    fn every_state_has_a_faster_and_dearer_express() {
        for (from, ..) in RANGES {
            let options = estimate(&format!("{from:05}000"), 300);
            assert!(options[1].price_cents > options[0].price_cents && options[1].days < options[0].days, "{from}");
        }
    }

    #[test]
    fn reads_carrier_quotes() {
        let quotes = json!([
            { "id": 2, "name": "SEDEX", "custom_price": "31.90", "custom_delivery_time": 2 },
            { "id": 1, "name": "PAC", "custom_price": 18.5, "custom_delivery_time": "6" },
            { "id": 3, "name": "Outro", "custom_price": 1, "custom_delivery_time": 1 },
        ]);
        let options = parse_quotes(&quotes).unwrap();
        let summary: Vec<_> = options.iter().map(|o| (o.service, o.price_cents, o.days)).collect();
        assert_eq!(summary, [("economy", 1850, 6), ("express", 3190, 2)]);
        for bad in [json!([]), json!({}), json!([{ "id": 1, "name": "PAC", "error": "Não atende" }]),
            json!([{ "id": 1, "name": "PAC", "custom_price": 0, "custom_delivery_time": 1 }])]
        {
            assert!(parse_quotes(&bad).is_err(), "{bad}");
        }
    }

    #[tokio::test]
    async fn asks_the_carrier_once_per_parcel_and_zip() {
        let (url, calls) = stub(200, json!([{ "id": 1, "name": "PAC", "custom_price": "18.50", "custom_delivery_time": 6 }])).await;
        let freight = Freight::new(Some(MelhorEnvio::new(&url, "t", "c", "01310100")));
        assert_eq!(freight.price("20040002", &parcel()).await[0].price_cents, 1850);
        freight.price("20040002", &parcel()).await;
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        freight.price("01310100", &parcel()).await;
        assert_eq!(calls.load(Ordering::SeqCst), 2);
    }

    #[tokio::test]
    async fn estimates_when_the_carrier_fails_without_insisting() {
        let (url, calls) = stub(500, json!({})).await;
        let freight = Freight::new(Some(MelhorEnvio::new(&url, "t", "c", "01310100")));
        for _ in 0..3 {
            assert_eq!(freight.price("01310100", &parcel()).await, estimate("01310100", 200));
        }
        assert_eq!(calls.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn looks_up_an_address_once() {
        let paulista = json!({ "logradouro": "Avenida Paulista ", "bairro": "Bela Vista", "localidade": "São Paulo", "uf": "SP" });
        let (url, calls) = stub(200, paulista).await;
        let lookup = AddressLookup::at(&url, "http://127.0.0.1:1");
        assert_eq!(lookup.find("01310100").await.unwrap().street, "Avenida Paulista");
        lookup.find("01310100").await.unwrap();
        assert_eq!(calls.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn falls_back_to_the_second_service_and_checks_the_answer() {
        let rio = json!({ "street": "Rua A", "neighborhood": "Centro", "city": "Rio de Janeiro", "state": "RJ" });
        let (down, _) = stub(500, json!({})).await;
        let (second, _) = stub(200, rio).await;
        let lookup = AddressLookup::at(&down, &second);
        assert_eq!(lookup.find("20040002").await.unwrap().city, "Rio de Janeiro");
        // O segundo serviço devolve RJ para um CEP de SP: ninguém deu uma resposta confiável.
        assert_eq!(code(lookup.find("01310100").await), "address_unavailable");
    }

    #[tokio::test]
    async fn tells_an_unknown_zip_from_a_service_failure() {
        let (missing, _) = stub(200, json!({ "erro": "true" })).await;
        assert_eq!(code(AddressLookup::at(&missing, "http://127.0.0.1:1").find("01310999").await), "zip_not_found");
        let (not_found, _) = stub(404, json!({})).await;
        assert_eq!(code(AddressLookup::at("http://127.0.0.1:1", &not_found).find("01310999").await), "zip_not_found");
    }
}

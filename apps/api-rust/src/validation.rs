use std::{collections::HashSet, sync::LazyLock};

use regex::Regex;
use serde::Serialize;
use serde_json::Value;

use crate::error::{AppError, FieldError, Result};

#[derive(Serialize)]
pub struct CreateOrder {
    pub customer: Customer,
    pub shipping: Shipping,
    pub items: Vec<Item>,
}
#[derive(Serialize)]
pub struct Customer {
    pub name: String,
    pub email: String,
    pub phone: String,
}
#[derive(Serialize)]
pub struct Shipping {
    pub zip: String,
    pub street: String,
    pub number: String,
    pub complement: String,
    pub city: String,
    pub state: String,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub variant_id: i32,
    pub quantity: i32,
}

static EMAIL: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^[A-Za-z0-9_'+\-.]*[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}$").unwrap()
});
const STATES: [&str; 27] = [
    "AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA", "PB", "PR", "PE", "PI",
    "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO",
];

#[derive(Default)]
pub struct Errors(Vec<FieldError>);

impl Errors {
    pub fn add(&mut self, path: impl Into<String>, message: impl Into<String>) {
        self.0.push(FieldError { path: path.into(), message: message.into() });
    }

    pub fn finish(self) -> Result<()> {
        if self.0.is_empty() { Ok(()) } else { Err(AppError::Validation(self.0)) }
    }

    pub fn name(&mut self, value: &Value, path: &str) -> String {
        let name = value.as_str().map(str::trim);
        match name.map(|n| n.chars().count()) {
            None => self.add(path, "Informe seu nome."),
            Some(0..3) => self.add(path, "Informe seu nome completo."),
            Some(121..) => self.add(path, "Use até 120 caracteres."),
            _ => {}
        }
        name.unwrap_or_default().to_owned()
    }

    pub fn email(&mut self, value: &Value, path: &str) -> String {
        let email = value.as_str().map(|e| e.trim().to_lowercase());
        match &email {
            None => self.add(path, "Informe seu e-mail."),
            Some(e) if !is_email(e) => self.add(path, "E-mail inválido."),
            _ => {}
        }
        email.unwrap_or_default()
    }

    fn text(&mut self, body: &Value, group: &str, key: &str, max: usize, missing: &str) -> String {
        let path = format!("{group}.{key}");
        let Some(value) = body[group][key].as_str() else {
            self.add(path, missing);
            return String::new();
        };
        let value = value.trim();
        let length = value.chars().count();
        if length == 0 {
            self.add(path, missing);
        } else if length > max {
            self.add(path, format!("Too big: expected string to have <={max} characters"));
        }
        value.to_owned()
    }

    fn digits(&mut self, body: &Value, group: &str, key: &str, lengths: &[usize], message: &str) -> String {
        let digits: String =
            body[group][key].as_str().unwrap_or_default().chars().filter(char::is_ascii_digit).collect();
        if !lengths.contains(&digits.len()) {
            self.add(format!("{group}.{key}"), message);
        }
        digits
    }
}

fn is_email(value: &str) -> bool {
    !value.starts_with('.') && !value.contains("..") && EMAIL.is_match(value)
}

pub fn parse_order(body: &Value) -> Result<CreateOrder> {
    let mut e = Errors::default();

    let name = e.name(&body["customer"]["name"], "customer.name");
    let email = e.email(&body["customer"]["email"], "customer.email");
    let phone = e.digits(body, "customer", "phone", &[10, 11], "Informe o telefone com DDD.");

    let zip = e.digits(body, "shipping", "zip", &[8], "O CEP tem 8 dígitos.");
    let street = e.text(body, "shipping", "street", 160, "Informe a rua.");
    let number = e.text(body, "shipping", "number", 20, "Informe o número.");
    let complement = body["shipping"]["complement"].as_str().unwrap_or_default().trim().to_owned();
    if complement.chars().count() > 80 {
        e.add("shipping.complement", "Too big: expected string to have <=80 characters");
    }
    let city = e.text(body, "shipping", "city", 80, "Informe a cidade.");
    let state = body["shipping"]["state"].as_str().map(|s| s.trim().to_uppercase());
    if state.is_none() {
        e.add("shipping.state", "Informe a UF.");
    }
    let state = state.unwrap_or_default();
    if !state.is_empty() && !STATES.contains(&state.as_str()) {
        e.add("shipping.state", "UF inválida.");
    }

    let raw = body["items"].as_array().map(Vec::as_slice).unwrap_or_default();
    let mut items = Vec::with_capacity(raw.len());
    for (index, item) in raw.iter().enumerate() {
        let variant_id = item["variantId"].as_i64().and_then(|v| i32::try_from(v).ok()).filter(|v| *v > 0);
        let quantity = item["quantity"].as_i64().filter(|q| (1..=10).contains(q));
        if variant_id.is_none() {
            e.add(format!("items.{index}.variantId"), "Item inválido.");
        }
        if quantity.is_none() {
            e.add(format!("items.{index}.quantity"), "Quantidade inválida.");
        }
        if let (Some(variant_id), Some(quantity)) = (variant_id, quantity) {
            items.push(Item { variant_id, quantity: quantity as i32 });
        }
    }
    if raw.is_empty() {
        e.add("items", "A sacola está vazia.");
    } else if raw.len() > 20 {
        e.add("items", "Too big: expected array to have <=20 items");
    } else if items.iter().map(|i| i.variant_id).collect::<HashSet<_>>().len() != items.len() {
        e.add("items", "Há itens repetidos.");
    }

    e.finish()?;
    Ok(CreateOrder {
        customer: Customer { name, email, phone },
        shipping: Shipping { zip, street, number, complement, city, state },
        items,
    })
}

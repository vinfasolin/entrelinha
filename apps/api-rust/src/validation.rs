use std::{collections::HashSet, sync::LazyLock};

use regex::Regex;
use serde::Serialize;
use serde_json::Value;

use crate::{
    error::{AppError, FieldError, Result},
    shipping::state_of,
};

/// A ordem dos campos importa: o resumo que compara pedidos repetidos precisa ser igual ao da API em Node.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateOrder {
    pub customer: Customer,
    pub shipping: Address,
    pub delivery: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expected_shipping_cents: Option<i32>,
    pub items: Vec<Item>,
}
#[derive(Serialize)]
pub struct Customer {
    pub name: String,
    pub email: String,
    pub phone: String,
}
#[derive(Serialize)]
pub struct Address {
    pub zip: String,
    pub street: String,
    pub number: String,
    pub complement: String,
    pub district: String,
    pub city: String,
    pub state: String,
}
/// Endereço da conta, com o nome que a pessoa deu.
pub struct SaveAddress {
    pub label: String,
    pub address: Address,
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

    fn text(&mut self, fields: &Value, prefix: &str, key: &str, max: usize, missing: &str) -> String {
        let path = format!("{prefix}{key}");
        let Some(value) = fields[key].as_str() else {
            self.add(path, missing);
            return String::new();
        };
        let value = value.trim();
        let length = value.chars().count();
        if length == 0 {
            self.add(path, missing);
        } else if length > max {
            self.add(path, format!("Use até {max} caracteres."));
        }
        value.to_owned()
    }

    pub fn zip(&mut self, raw: Option<&str>, path: &str) -> String {
        let zip: String = raw.unwrap_or_default().chars().filter(char::is_ascii_digit).collect();
        if zip.len() != 8 {
            self.add(path, "O CEP tem 8 dígitos.");
        } else if state_of(&zip).is_none() {
            self.add(path, "Este CEP não existe.");
        }
        zip
    }

    pub fn digits(&mut self, value: &Value, path: &str, lengths: &[usize], message: &str) -> String {
        let digits: String = value.as_str().unwrap_or_default().chars().filter(char::is_ascii_digit).collect();
        if !lengths.contains(&digits.len()) {
            self.add(path, message);
        }
        digits
    }

    /// O mesmo endereço vale para o pedido (`prefix` "shipping.") e para a conta (sem prefixo).
    fn address(&mut self, fields: &Value, prefix: &str, required: &[&str]) -> Address {
        let zip = self.zip(fields["zip"].as_str(), &format!("{prefix}zip"));
        let street = self.text(fields, prefix, "street", 160, "Informe a rua.");
        let number = self.text(fields, prefix, "number", 20, "Informe o número.");
        let complement = fields["complement"].as_str().unwrap_or_default().trim().to_owned();
        if complement.chars().count() > 80 {
            self.add(format!("{prefix}complement"), "Use até 80 caracteres.");
        }
        let district = self.text(fields, prefix, "district", 80, "Informe o bairro.");
        let city = self.text(fields, prefix, "city", 80, "Informe a cidade.");
        let path = format!("{prefix}state");
        let state = fields["state"].as_str().map(|s| s.trim().to_uppercase());
        match &state {
            None => self.add(&path, "Informe a UF."),
            Some(s) if !STATES.contains(&s.as_str()) => self.add(&path, "UF inválida."),
            _ => {}
        }
        let state = state.unwrap_or_default();
        // Só faz sentido comparar quando todos os campos vieram.
        if required.iter().all(|key| fields[key].is_string()) && state_of(&zip) != Some(state.as_str()) {
            self.add(path, "A UF não corresponde ao CEP.");
        }
        Address { zip, street, number, complement, district, city, state }
    }
}

const ADDRESS: [&str; 6] = ["zip", "street", "number", "district", "city", "state"];

pub fn parse_address(body: &Value) -> Result<SaveAddress> {
    let mut e = Errors::default();
    let label = e.text(body, "", "label", 30, "Dê um nome ao endereço.");
    let required = [&["label"], ADDRESS.as_slice()].concat();
    let address = e.address(body, "", &required);
    e.finish()?;
    Ok(SaveAddress { label, address })
}

fn is_email(value: &str) -> bool {
    !value.starts_with('.') && !value.contains("..") && EMAIL.is_match(value)
}

pub fn parse_order(body: &Value) -> Result<CreateOrder> {
    let mut e = Errors::default();

    let name = e.name(&body["customer"]["name"], "customer.name");
    let email = e.email(&body["customer"]["email"], "customer.email");
    let phone = e.digits(&body["customer"]["phone"], "customer.phone", &[10, 11], "Informe o telefone com DDD.");

    let shipping = e.address(&body["shipping"], "shipping.", &ADDRESS);

    let delivery = body.get("delivery").map_or(Some("economy"), Value::as_str).unwrap_or_default().to_owned();
    if !["economy", "express"].contains(&delivery.as_str()) {
        e.add("delivery", "Invalid option: expected one of \"economy\"|\"express\"");
    }
    // Valor mostrado a quem compra. Se não for mais este, o pedido é recusado em vez de cobrar outro.
    let expected_shipping_cents = body.get("expectedShippingCents").and_then(|value| {
        let cents = value.as_i64().and_then(|v| i32::try_from(v).ok()).filter(|v| *v >= 0);
        if cents.is_none() {
            e.add("expectedShippingCents", "Valor de frete inválido.");
        }
        cents
    });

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
        shipping,
        delivery,
        expected_shipping_cents,
        items,
    })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn paths(result: Result<SaveAddress>) -> Vec<String> {
        match result {
            Err(AppError::Validation(fields)) => fields.into_iter().map(|f| f.path).collect(),
            _ => vec![],
        }
    }

    #[test]
    fn checks_a_saved_address() {
        let body = json!({
            "label": " Casa da mãe ", "zip": "01310-100", "street": "Av. Paulista", "number": "1000",
            "district": "Bela Vista", "city": "São Paulo", "state": "sp",
        });
        let saved = parse_address(&body).ok().unwrap();
        assert_eq!((saved.label.as_str(), saved.address.zip.as_str(), saved.address.state.as_str()), ("Casa da mãe", "01310100", "SP"));

        let changed = |key: &str, value: Value| {
            let mut body = body.clone();
            body[key] = value;
            paths(parse_address(&body))
        };
        assert_eq!(changed("label", json!(" ")), ["label"]);
        assert_eq!(changed("label", json!("a".repeat(31))), ["label"]);
        assert_eq!(changed("state", json!("RJ")), ["state"]);
        assert_eq!(changed("number", Value::Null), ["number"]);
    }
}

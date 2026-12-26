//! The data dictionary of a dataset: what each column means, and which columns have personal data
//! (`professional-evolution.md`, stage 16).

use std::net::IpAddr;

use serde::{Deserialize, Serialize};

use super::profile::{ColumnProfile, SplitHint, ValueCount};
use crate::error::{DomainError, ErrorCode};

/// The maximum number of characters of one description.
const MAX_DESCRIPTION: usize = 2_000;

/// The maximum number of columns with a note.
const MAX_NOTES: usize = 5_000;

/// The share of the frequent values that must have the form of a kind of personal data.
const SHARE: f64 = 0.8;

/// The type of the personal data of a column.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PersonalKind {
    Email,
    Phone,
    /// The number of an identity document or of a passport.
    Document,
    /// The number of a payment card.
    Card,
    Ip,
    Name,
    Address,
    BirthDate,
    /// The user marked the column, and Datara did not find a type.
    Other,
}

/// What the user wrote about a column.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ColumnNote {
    pub name: String,
    #[serde(default)]
    pub description: String,
    /// `None` lets Datara decide if the column has personal data.
    #[serde(default)]
    pub personal: Option<bool>,
}

/// The descriptions of a dataset and of its columns.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Catalog {
    #[serde(default)]
    pub description: String,
    // shortcut: a note belongs to a name. A renamed column needs its note again. Follow the rename
    // step when users ask.
    #[serde(default)]
    pub columns: Vec<ColumnNote>,
}

/// A column with personal data.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PersonalColumn {
    pub column: String,
    pub kind: PersonalKind,
}

/// What the search for personal data reads of a column. Without a profile, there are no values.
#[derive(Debug, Clone, Copy)]
pub struct ColumnFacts<'a> {
    pub name: &'a str,
    pub data_type: &'a str,
    /// The most frequent values.
    pub values: &'a [ValueCount],
    /// The profile found names of persons in the values.
    pub person: bool,
}

impl<'a> From<&'a ColumnProfile> for ColumnFacts<'a> {
    fn from(column: &'a ColumnProfile) -> Self {
        Self {
            name: &column.name,
            data_type: &column.data_type,
            values: &column.top_values,
            person: matches!(&column.split, Some(SplitHint::Columns { mode, .. }) if mode.is_name()),
        }
    }
}

impl Catalog {
    /// Checks the texts before they are saved.
    ///
    /// # Errors
    ///
    /// `VALIDATION_FAILED` for a description that is too long, or for too many columns.
    pub fn validate(&self) -> Result<(), DomainError> {
        let long = |text: &str| text.chars().count() > MAX_DESCRIPTION;
        if long(&self.description) || self.columns.iter().any(|c| long(&c.description)) {
            return Err(DomainError::new(
                ErrorCode::ValidationFailed,
                format!("A description can have a maximum of {MAX_DESCRIPTION} characters."),
            ));
        }
        if self.columns.len() > MAX_NOTES {
            return Err(DomainError::new(
                ErrorCode::ValidationFailed,
                "The dictionary has too many columns.",
            ));
        }
        Ok(())
    }

    /// The columns with personal data. The decision of the user comes before the decision of Datara.
    #[must_use]
    pub fn personal<'a>(
        &self,
        columns: impl IntoIterator<Item = ColumnFacts<'a>>,
    ) -> Vec<PersonalColumn> {
        let kind = |column: ColumnFacts| {
            let note = self.columns.iter().find(|n| n.name == column.name);
            match note.and_then(|n| n.personal) {
                Some(false) => None,
                Some(true) if most(column, is_hidden) => None,
                Some(true) => Some(detect(column).unwrap_or(PersonalKind::Other)),
                None => detect(column),
            }
        };
        columns
            .into_iter()
            .filter_map(|c| {
                kind(c).map(|kind| PersonalColumn {
                    column: c.name.to_owned(),
                    kind,
                })
            })
            .collect()
    }
}

/// The words of a column name in lowercase, without accents: `FechaNacimiento` gives two words.
fn words(name: &str) -> Vec<String> {
    let mut words = vec![String::new()];
    let mut previous = ' ';
    for c in name.chars() {
        if !c.is_alphanumeric() || (c.is_uppercase() && previous.is_lowercase()) {
            words.push(String::new());
        }
        if c.is_alphanumeric() {
            let plain = match c.to_lowercase().next().unwrap_or(c) {
                'á' | 'à' | 'ã' | 'â' => 'a',
                'é' | 'è' | 'ê' => 'e',
                'í' => 'i',
                'ó' | 'õ' | 'ô' => 'o',
                'ú' | 'ü' => 'u',
                'ñ' => 'n',
                'ç' => 'c',
                other => other,
            };
            if let Some(word) = words.last_mut() {
                word.push(plain);
            }
        }
        previous = c;
    }
    words.retain(|w| !w.is_empty());
    words
}

const EMAIL: [&str; 4] = ["email", "correo", "mail", "mails"];
const PHONE: [&str; 11] = [
    "telefono",
    "telefonos",
    "tel",
    "celular",
    "movil",
    "phone",
    "telephone",
    "mobile",
    "cellphone",
    "whatsapp",
    "fax",
];
const DOCUMENT: [&str; 15] = [
    "cedula",
    "documento",
    "dni",
    "nie",
    "nif",
    "curp",
    "rfc",
    "cpf",
    "ssn",
    "passport",
    "pasaporte",
    "identificacion",
    "identidad",
    "cuil",
    "nuip",
];
/// A document that is not of a person.
const PAPERS: [&str; 8] = [
    "factura", "invoice", "pedido", "order", "orden", "compra", "venta", "contrato",
];
const ADDRESS: [&str; 6] = [
    "direccion",
    "domicilio",
    "address",
    "street",
    "calle",
    "residencia",
];
const BIRTH: [&str; 7] = [
    "nacimiento",
    "birth",
    "birthdate",
    "birthday",
    "dob",
    "cumpleanos",
    "nac",
];
/// Words that change the meaning of the words for a birth or an address.
const NOT_BIRTH: [&str; 9] = [
    "lugar", "place", "pais", "country", "ciudad", "city", "peso", "weight", "rate",
];
const SURNAME: [&str; 8] = [
    "apellido",
    "apellidos",
    "surname",
    "lastname",
    "firstname",
    "fullname",
    "nombrecompleto",
    "username",
];
const NAME: [&str; 3] = ["nombre", "nombres", "name"];
/// The words for a person. A column `Nombre cliente` has the name of a person, and `Nombre
/// producto` does not.
const PERSON: [&str; 31] = [
    "completo",
    "full",
    "first",
    "last",
    "middle",
    "primer",
    "segundo",
    "cliente",
    "customer",
    "client",
    "empleado",
    "employee",
    "vendedor",
    "seller",
    "salesperson",
    "persona",
    "person",
    "paciente",
    "patient",
    "alumno",
    "estudiante",
    "student",
    "usuario",
    "user",
    "contacto",
    "contact",
    "pasajero",
    "passenger",
    "titular",
    "propietario",
    "owner",
];

/// The first character of a code that takes the place of a value.
pub const CODE_MARK: char = '#';

/// The number of characters of a code, with its mark.
pub const CODE_CHARS: usize = 13;

/// A code or a text with asterisks, from the step that hides personal data.
fn is_hidden(text: &str) -> bool {
    let code = |rest: &str| {
        text.len() == CODE_CHARS
            && rest
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
    };
    text.contains("***") || text.strip_prefix(CODE_MARK).is_some_and(code)
}

/// The share of the frequent values that pass a check is large.
fn most(column: ColumnFacts, check: fn(&str) -> bool) -> bool {
    let values = &column.values;
    let fit = values.iter().filter(|v| check(v.value.trim())).count();
    // A count of at most ten values.
    #[allow(clippy::cast_precision_loss)]
    let share = fit as f64 / values.len().max(1) as f64;
    share >= SHARE
}

/// Finds the type of the personal data of a column from its name and its frequent values.
#[must_use]
pub fn detect(column: ColumnFacts) -> Option<PersonalKind> {
    let words = words(column.name);
    let has = |list: &[&str]| words.iter().any(|w| list.contains(&w.as_str()));
    let most = |check| most(column, check);
    if most(is_hidden) {
        return None;
    }
    // The values are the best proof. A column without values has only its name.
    let empty = column.values.is_empty();
    let is_text = column.data_type == "String";

    if most(is_email) || (empty && has(&EMAIL)) {
        return Some(PersonalKind::Email);
    }
    if most(is_ip) {
        return Some(PersonalKind::Ip);
    }
    // One value in ten has a correct check digit by chance, so some values are necessary.
    if column.values.len() >= 3 && most(is_card) {
        return Some(PersonalKind::Card);
    }
    if has(&PHONE) && (empty || most(|v| (7..=15).contains(&digits(v)))) || most(is_foreign_phone) {
        return Some(PersonalKind::Phone);
    }
    if has(&DOCUMENT) && !has(&PAPERS) && (empty || most(|v| digits(v) >= 5)) {
        return Some(PersonalKind::Document);
    }
    if has(&BIRTH) && !has(&NOT_BIRTH) {
        return Some(PersonalKind::BirthDate);
    }
    if is_text && has(&ADDRESS) && (empty || most(|v| v.contains(' '))) {
        return Some(PersonalKind::Address);
    }
    if column.person || (is_text && (has(&SURNAME) || (has(&NAME) && has(&PERSON)))) {
        return Some(PersonalKind::Name);
    }
    None
}

fn digits(text: &str) -> usize {
    text.chars().filter(char::is_ascii_digit).count()
}

fn is_email(text: &str) -> bool {
    text.split_once('@').is_some_and(|(user, host)| {
        !user.is_empty()
            && !text.contains(char::is_whitespace)
            && !host.contains('@')
            && host.split('.').count() > 1
            && host.split('.').all(|part| !part.is_empty())
    })
}

fn is_ip(text: &str) -> bool {
    text.parse::<IpAddr>().is_ok()
}

/// A phone with the code of its country, for example `+57 300 123 4567`.
fn is_foreign_phone(text: &str) -> bool {
    text.strip_prefix('+').is_some_and(|rest| {
        (8..=15).contains(&digits(rest))
            && rest
                .chars()
                .all(|c| c.is_ascii_digit() || " -().".contains(c))
    })
}

/// 13 to 19 digits with a correct check digit (Luhn).
fn is_card(text: &str) -> bool {
    let plain: String = text.chars().filter(|c| !matches!(c, ' ' | '-')).collect();
    if !(13..=19).contains(&plain.len()) || !plain.bytes().all(|b| b.is_ascii_digit()) {
        return false;
    }
    let sum: u32 = plain
        .bytes()
        .rev()
        .enumerate()
        .map(|(i, b)| {
            let digit = u32::from(b - b'0');
            match digit * 2 {
                _ if i % 2 == 0 => digit,
                double if double > 9 => double - 9,
                double => double,
            }
        })
        .sum();
    sum.is_multiple_of(10)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dataset::transform::SplitMode;

    fn column(name: &str, data_type: &str, values: &[&str]) -> ColumnProfile {
        ColumnProfile {
            name: name.into(),
            data_type: data_type.into(),
            null_count: 0,
            distinct_count: values.len() as u64,
            min: None,
            max: None,
            whitespace_count: 0,
            variant_count: 0,
            total_count: 0,
            outlier_count: 0,
            numeric: None,
            top_values: values
                .iter()
                .map(|v| ValueCount {
                    value: (*v).into(),
                    count: 1,
                })
                .collect(),
            histogram: vec![],
            hint: None,
            placeholders: vec![],
            typos: vec![],
            split: None,
        }
    }

    #[test]
    fn personal_data_is_found_in_two_languages() {
        use PersonalKind::{Address, BirthDate, Card, Document, Email, Ip, Name, Phone};
        let cards = [
            "4111 1111 1111 1111",
            "5500-0000-0000-0004",
            "340000000000009",
        ];
        let cases: [(&str, &str, &[&str], Option<PersonalKind>); 34] = [
            // The values are sufficient.
            (
                "contacto",
                "String",
                &["ana@example.com", "luis@example.co"],
                Some(Email),
            ),
            ("origen", "String", &["10.0.0.1", "2001:db8::1"], Some(Ip)),
            ("pago", "String", &cards, Some(Card)),
            (
                "a",
                "String",
                &["+57 300 123 4567", "+1 (555) 010-0000"],
                Some(Phone),
            ),
            // The name and the values.
            ("Teléfono", "Int64", &["3001234567"], Some(Phone)),
            ("mobile_phone", "String", &["300 123 4567"], Some(Phone)),
            ("Número de cédula", "Int64", &["1020304050"], Some(Document)),
            ("Passport", "String", &["AB123456"], Some(Document)),
            ("FechaNacimiento", "Date", &["1990-01-01"], Some(BirthDate)),
            ("birth_date", "String", &[], Some(BirthDate)),
            ("Dirección", "String", &["Calle 10 # 5-20"], Some(Address)),
            ("Street Address", "String", &["5 Main St"], Some(Address)),
            ("Apellidos", "String", &["Gómez"], Some(Name)),
            ("Nombre del cliente", "String", &["Ana"], Some(Name)),
            ("Customer Name", "String", &["Ana Ruiz"], Some(Name)),
            ("firstName", "String", &["Ana"], Some(Name)),
            // These columns are not personal data.
            ("email_opened", "Boolean", &["true", "false"], None),
            ("telefono", "String", &["sí", "no"], None),
            ("tipo de documento", "String", &["CC", "TI"], None),
            ("documento factura", "Int64", &["100234"], None),
            ("producto", "String", &["Café", "Té"], None),
            ("Nombre", "String", &["Café", "Té"], None),
            ("Nombre producto", "String", &["Café molido"], None),
            ("Product Name", "String", &["Green tea"], None),
            ("lugar de nacimiento", "String", &["Cali"], None),
            ("Ciudad", "String", &["Cali"], None),
            ("version", "String", &["1.2.3", "1.2.4"], None),
            ("order_id", "Int64", &["1001", "1002", "1003"], None),
            (
                "codigo de barras",
                "Int64",
                &["7702004003508", "7702004003515", "7702004003511"],
                None,
            ),
            ("valor", "Float64", &["10.5"], None),
            ("name", "String", &[], None),
            ("mailing", "String", &["weekly"], None),
            // The step that hides the values made these.
            ("telefono", "String", &["#a1b2c3d4e5f6"], None),
            ("Apellidos", "String", &["G***z"], None),
        ];
        for (name, data_type, values, kind) in cases {
            assert_eq!(
                detect((&column(name, data_type, values)).into()),
                kind,
                "{name}"
            );
        }
        // The split of the names of persons uses the values.
        let mut people = column("autor", "String", &["Ana Ruiz", "Luis Gómez"]);
        people.split = Some(SplitHint::Columns {
            separator: String::new(),
            mode: SplitMode::OneSurname,
            names: vec!["Nombre".into(), "Apellido".into()],
            example: "Ana Ruiz".into(),
            example_parts: vec!["Ana".into(), "Ruiz".into()],
        });
        assert_eq!(detect((&people).into()), Some(Name));
    }

    #[test]
    fn the_user_decides_first() {
        let columns = [
            column("email", "String", &["a@b.co"]),
            column("salario", "Int64", &["10"]),
            column("telefono", "Int64", &["3001234567"]),
        ];
        let note = |name: &str, personal| ColumnNote {
            name: name.into(),
            description: String::new(),
            personal,
        };
        let catalog = Catalog {
            description: String::new(),
            columns: vec![
                note("email", Some(false)),
                note("salario", Some(true)),
                note("telefono", None),
            ],
        };
        let found: Vec<_> = catalog
            .personal(columns.iter().map(ColumnFacts::from))
            .into_iter()
            .map(|p| (p.column, p.kind))
            .collect();
        assert_eq!(
            found,
            [
                ("salario".to_owned(), PersonalKind::Other),
                ("telefono".to_owned(), PersonalKind::Phone)
            ]
        );
        let long = Catalog {
            description: "a".repeat(MAX_DESCRIPTION + 1),
            columns: vec![],
        };
        assert!(long.validate().is_err());
    }
}

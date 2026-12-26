//! Splits texts into parts and finds the columns that hold more than one fact (spec 11.22).

use std::borrow::Cow;
use std::collections::HashSet;

use datara_domain::dataset::profile::SplitHint;
use datara_domain::dataset::transform::SplitMode;
use polars::prelude::*;

/// The share of the values that must have the same shape before Datara suggests a split.
const SHARE: f64 = 0.95;

/// The words that belong to the surname after them, for example `de la Cruz`.
const PARTICLES: [&str; 19] = [
    "de", "del", "la", "las", "los", "da", "do", "dos", "das", "di", "du", "van", "von", "der",
    "den", "ter", "san", "santa", "bin",
];

/// The words after a surname that belong to it, for example `King Jr.`.
const SUFFIXES: [&str; 6] = ["jr", "sr", "ii", "iii", "iv", "phd"];

/// Frequent second given names. A name that is also a frequent surname, such as `Martín`, is not here.
const SECOND_NAMES: [&str; 56] = [
    "alberto",
    "alejandra",
    "alejandro",
    "andrea",
    "andrés",
    "andres",
    "ángel",
    "angel",
    "antonio",
    "beatriz",
    "camila",
    "carlos",
    "carolina",
    "cristina",
    "daniel",
    "daniela",
    "david",
    "eduardo",
    "elena",
    "enrique",
    "esteban",
    "felipe",
    "fernanda",
    "fernando",
    "francisco",
    "gabriela",
    "guillermo",
    "isabel",
    "javier",
    "jesús",
    "jesus",
    "jorge",
    "josé",
    "jose",
    "juan",
    "julián",
    "julian",
    "lucía",
    "lucia",
    "luis",
    "manuel",
    "maría",
    "maria",
    "mario",
    "miguel",
    "pablo",
    "paola",
    "patricia",
    "ricardo",
    "roberto",
    "sebastián",
    "sebastian",
    "sofía",
    "sofia",
    "valentina",
    "victoria",
];

/// The titles before a name.
const TITLES: [&str; 26] = [
    "mr", "mrs", "ms", "miss", "master", "dr", "dra", "sr", "sra", "srta", "don", "doña", "prof",
    "rev", "col", "capt", "major", "ing", "lic", "sir", "lady", "mme", "mlle", "jonkheer",
    "countess", "arq",
];

/// Changes each text of a text column with a function. `None` makes the cell null.
pub(super) fn map_text(
    text: Expr,
    change: impl Fn(&str) -> Option<Cow<'_, str>> + Send + Sync + 'static,
) -> Expr {
    text.map(
        move |column| {
            let texts = column.str()?;
            let changed: StringChunked = texts.apply(|text| text.and_then(&change));
            Ok(changed.into_column())
        },
        |_, field| Ok(field.clone()),
    )
}

/// The parts of a text. A part without text is `None`, and so is a part that does not exist.
pub(super) fn parts<'a>(
    text: &'a str,
    separator: &str,
    count: usize,
    mode: SplitMode,
) -> Vec<Option<&'a str>> {
    let mut found: Vec<&str> = match mode {
        SplitMode::First if separator.trim().is_empty() => {
            let mut rest = text.trim();
            let mut found = Vec::new();
            while found.len() + 1 < count {
                let Some((part, after)) = rest.split_once(char::is_whitespace) else {
                    break;
                };
                found.push(part);
                rest = after.trim_start();
            }
            found.push(rest);
            found
        }
        SplitMode::First => text.splitn(count, separator).collect(),
        SplitMode::Last => {
            let mut rest = text.trim();
            let mut found = Vec::new();
            while found.len() + 1 < count {
                let split = if separator.trim().is_empty() {
                    rest.rsplit_once(char::is_whitespace)
                } else {
                    rest.rsplit_once(separator)
                };
                let Some((before, part)) = split else { break };
                found.push(part);
                rest = before.trim_end();
            }
            found.push(rest);
            found.reverse();
            found
        }
        SplitMode::OneSurname | SplitMode::TwoSurnames => {
            let (title, given, surname) = person(text, mode);
            if count == 2 {
                // Without a column for the title, it stays before the given names.
                let given = if title.is_empty() {
                    given
                } else {
                    from(text, title, given)
                };
                vec![given, surname]
            } else {
                vec![title, given, surname]
            }
        }
    };
    found.resize(count, "");
    found
        .into_iter()
        .map(|part| Some(part.trim()).filter(|p| !p.is_empty()))
        .collect()
}

/// The text from the start of `first` to the end of `last`. The two are parts of `text`.
fn from<'a>(text: &'a str, first: &'a str, last: &'a str) -> &'a str {
    let offset = |part: &str| part.as_ptr() as usize - text.as_ptr() as usize;
    let end = if last.is_empty() {
        offset(first) + first.len()
    } else {
        offset(last) + last.len()
    };
    text.get(offset(first)..end).unwrap_or(first)
}

/// The title, the given names and the surname of a person. `Braund, Mr. Owen` has the surname first.
fn person(text: &str, mode: SplitMode) -> (&str, &str, &str) {
    let text = text.trim();
    if let Some((surname, rest)) = text.split_once(',') {
        let (title, given) = title(rest.trim());
        return (title, given, surname.trim());
    }
    let (title, name) = title(text);
    let units = units(name);
    let surnames = match (mode, units.len()) {
        (_, 0 | 1) => return (title, name, ""),
        // `Juan Carlos García` has two given names, and `Ana López Pérez` has two surnames.
        (SplitMode::TwoSurnames, 3)
            if SECOND_NAMES.contains(&plain(&name[units[1]..units[2]]).as_str()) =>
        {
            1
        }
        (SplitMode::TwoSurnames, 3..) => 2,
        _ => 1,
    };
    let start = units[units.len() - surnames];
    (title, name[..start].trim_end(), &name[start..])
}

fn plain(word: &str) -> String {
    word.trim_matches(|c: char| !c.is_alphanumeric())
        .to_lowercase()
}

/// Cuts the title from the start of a name.
fn title(name: &str) -> (&str, &str) {
    match name.split_once(char::is_whitespace) {
        Some((first, rest)) if TITLES.contains(&plain(first).as_str()) => {
            (first, rest.trim_start())
        }
        _ => ("", name),
    }
}

/// The start of each name or surname of a text. `de la Cruz` and `Ortega y Gasset` are one unit.
fn units(name: &str) -> Vec<usize> {
    let mut starts = Vec::new();
    // `true` if the next word belongs to the unit before it.
    let mut open = false;
    let mut at = 0;
    for word in name.split_whitespace() {
        let start = at + name[at..].find(word).unwrap_or(0);
        at = start + word.len();
        let lower = plain(word);
        let joins = lower == "y" || SUFFIXES.contains(&lower.as_str());
        if !open && !(joins && !starts.is_empty()) {
            starts.push(start);
        }
        open = lower == "y" || PARTICLES.contains(&lower.as_str());
    }
    starts
}

/// The new columns of a split step.
pub(super) fn split(
    column: &str,
    separator: &str,
    count: u32,
    mode: SplitMode,
    names: &[String],
) -> Vec<Expr> {
    let count = count as usize;
    names
        .iter()
        .enumerate()
        .map(|(index, name)| {
            let separator = separator.to_owned();
            map_text(col(column), move |text| {
                parts(text, &separator, count, mode)
                    .get(index)
                    .copied()
                    .flatten()
                    .map(Cow::Borrowed)
            })
            .alias(name.as_str())
        })
        .collect()
}

/// Finds how to divide the texts of a column. `values` are different texts without blanks.
pub(super) fn hint(name: &str, values: &[&str]) -> Option<SplitHint> {
    if values.len() < 3 || share(values, |v| v.contains("://")) > 0.1 {
        return None;
    }
    names_hint(name, values)
        .or_else(|| columns_hint(name, values))
        .or_else(|| list_hint(values))
}

fn share(values: &[&str], fits: impl Fn(&str) -> bool) -> f64 {
    #[expect(clippy::cast_precision_loss, reason = "a share needs no exact count")]
    let share = values.iter().filter(|v| fits(v)).count() as f64 / values.len() as f64;
    share
}

/// The words of a column name: `Nombre_cliente` and `nombreCliente` have two.
fn words(name: &str) -> Vec<String> {
    let mut words = vec![String::new()];
    let mut lower = false;
    for c in name.chars() {
        if !c.is_alphanumeric() || (c.is_uppercase() && lower) {
            words.push(String::new());
        }
        lower = c.is_lowercase();
        if let Some(word) = words.last_mut()
            && c.is_alphanumeric()
        {
            word.extend(c.to_lowercase());
        }
    }
    words.retain(|w| !w.is_empty());
    words
}

/// Spanish words for a person in the name of a column.
const PERSONS_ES: [&str; 15] = [
    "nombre",
    "nombres",
    "cliente",
    "empleado",
    "vendedor",
    "paciente",
    "pasajero",
    "alumno",
    "estudiante",
    "persona",
    "titular",
    "autor",
    "asesor",
    "jugador",
    "contacto",
];
const PERSONS_EN: [&str; 16] = [
    "name",
    "fullname",
    "customer",
    "client",
    "employee",
    "seller",
    "salesperson",
    "patient",
    "passenger",
    "student",
    "person",
    "author",
    "agent",
    "manager",
    "player",
    "contact",
];
/// A column with one of these words has the name of another thing, or only a part of a name.
const NOT_PERSONS: [&str; 44] = [
    "product",
    "producto",
    "company",
    "empresa",
    "city",
    "ciudad",
    "country",
    "pais",
    "país",
    "brand",
    "marca",
    "store",
    "tienda",
    "file",
    "archivo",
    "category",
    "categoria",
    "categoría",
    "user",
    "usuario",
    "segment",
    "segmento",
    "type",
    "tipo",
    "department",
    "departamento",
    "region",
    "región",
    "state",
    "estado",
    "item",
    "articulo",
    "artículo",
    "project",
    "proyecto",
    "first",
    "last",
    "apellido",
    "surname",
    "given",
    "code",
    "codigo",
    "id",
    "email",
];

/// Tells if a text has the shape of the name of a person with a surname.
fn is_person(text: &str) -> bool {
    let count = text.split_whitespace().count();
    (2..=8).contains(&count)
        && text
            .chars()
            .all(|c| c.is_alphabetic() || c.is_whitespace() || "'’.,()-\"".contains(c))
}

fn names_hint(name: &str, values: &[&str]) -> Option<SplitHint> {
    let words = words(name);
    let has = |list: &[&str]| words.iter().any(|w| list.contains(&w.as_str()));
    let spanish = has(&PERSONS_ES);
    if !(spanish || has(&PERSONS_EN)) || has(&NOT_PERSONS) || share(values, is_person) < 0.9 {
        return None;
    }
    // Names with four words are usual only with two surnames.
    let long: Vec<usize> = values
        .iter()
        .filter(|v| !v.contains(','))
        .map(|v| units(title(v.trim()).1).len())
        .filter(|n| *n > 2)
        .collect();
    let four = long.iter().filter(|n| **n > 3).count();
    let mode = if !long.is_empty() && (spanish || four * 3 >= long.len()) {
        SplitMode::TwoSurnames
    } else {
        SplitMode::OneSurname
    };
    let titles = share(values, |v| !person(v, mode).0.is_empty()) >= 0.3;
    let names: &[&str] = match (spanish, titles) {
        (true, true) => &["Título", "Nombre", "Apellido"],
        (true, false) => &["Nombre", "Apellido"],
        (false, true) => &["Title", "First name", "Last name"],
        (false, false) => &["First name", "Last name"],
    };
    let names = names.iter().map(|n| (*n).to_owned()).collect();
    Some(columns(values, "", mode, names))
}

/// The text with the most parts is the clearest example.
fn columns(values: &[&str], separator: &str, mode: SplitMode, names: Vec<String>) -> SplitHint {
    let count = names.len();
    let filled = |v: &str| parts(v, separator, count, mode).iter().flatten().count();
    let example = values
        .iter()
        .take(200)
        .copied()
        .max_by_key(|v| (filled(v), std::cmp::Reverse(v.len())))
        .unwrap_or_default();
    SplitHint::Columns {
        separator: separator.to_owned(),
        mode,
        example: example.to_owned(),
        example_parts: parts(example, separator, count, mode)
            .into_iter()
            .map(|p| p.unwrap_or_default().to_owned())
            .collect(),
        names,
    }
}

/// Finds a separator that is the same number of times in almost all values.
fn columns_hint(name: &str, values: &[&str]) -> Option<SplitHint> {
    // The clear separators are first. The last ones are also a part of many words.
    for (separator, clear) in [
        ("|", true),
        (";", true),
        (" - ", true),
        (" / ", true),
        (",", true),
        ("@", false),
        ("/", false),
        ("-", false),
        ("_", false),
        (":", false),
    ] {
        let count = values[0].matches(separator).count();
        // `full-time` and `part-time` are categories, not two facts.
        if !(1..=5).contains(&count) || (!clear && values.len() <= 20) {
            continue;
        }
        if share(values, |v| v.matches(separator).count() == count) < SHARE {
            continue;
        }
        let digits = |v: &str| {
            v.split(separator).all(|p| {
                let p = p.trim();
                !p.is_empty()
                    && p.chars()
                        .all(|c| c.is_ascii_hexdigit() || "+.- ".contains(c))
            })
        };
        // A telephone number, a time or a UUID is one fact. Two coordinates are two facts.
        if separator != "," && share(values, digits) > 0.5 {
            continue;
        }
        return Some(columns(
            values,
            separator,
            SplitMode::First,
            part_names(name, separator, count + 1),
        ));
    }
    None
}

/// The names of the parts: `City, State` gives `City` and `State`.
fn part_names(name: &str, separator: &str, count: usize) -> Vec<String> {
    if separator == "@" {
        return vec!["User".to_owned(), "Domain".to_owned()];
    }
    let own: Vec<&str> = name
        .split([',', ';', '/', '|', '-'])
        .map(str::trim)
        .filter(|p| !p.is_empty())
        .collect();
    let different: HashSet<&&str> = own.iter().collect();
    if own.len() == count && different.len() == count {
        own.into_iter().map(ToOwned::to_owned).collect()
    } else {
        (1..=count).map(|n| format!("{name}_{n}")).collect()
    }
}

/// Finds a list in each text: the number of parts changes, and the same parts are in many texts.
fn list_hint(values: &[&str]) -> Option<SplitHint> {
    for separator in ["|", ";", ",", "/"] {
        if share(values, |v| v.contains(separator)) < 0.3 {
            continue;
        }
        let parts: Vec<&str> = values
            .iter()
            .flat_map(|v| v.split(separator))
            .map(str::trim)
            .filter(|p| !p.is_empty())
            .collect();
        let different = parts.iter().collect::<HashSet<_>>().len();
        // The parts of a sentence are long, and they do not repeat.
        let short = parts.iter().filter(|p| p.chars().count() <= 40).count();
        if short * 20 < parts.len() * 19 || different * 2 > parts.len() {
            continue;
        }
        let example = values
            .iter()
            .copied()
            .find(|v| v.contains(separator))
            .unwrap_or_default();
        return Some(SplitHint::Rows {
            separator: separator.to_owned(),
            example: example.to_owned(),
        });
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn name(text: &str, mode: SplitMode) -> [String; 2] {
        let found = parts(text, "", 2, mode);
        [0, 1].map(|n| found[n].unwrap_or("-").to_owned())
    }

    #[test]
    fn a_name_gives_the_given_names_and_the_surnames() {
        let two = |text| name(text, SplitMode::TwoSurnames);
        assert_eq!(two("Ana López"), ["Ana", "López"]);
        assert_eq!(two("  Ana   López  Pérez "), ["Ana", "López  Pérez"]);
        assert_eq!(
            two("Juan Esteban Cardona Ruiz"),
            ["Juan Esteban", "Cardona Ruiz"]
        );
        assert_eq!(
            two("Ana María de la Torre López"),
            ["Ana María", "de la Torre López"]
        );
        assert_eq!(two("José Ortega y Gasset"), ["José", "Ortega y Gasset"]);
        assert_eq!(two("Shakira"), ["Shakira", "-"]);
        assert_eq!(two("Juan Carlos García"), ["Juan Carlos", "García"]);
        assert_eq!(two("María José de la Cruz"), ["María José", "de la Cruz"]);
        assert_eq!(two("Ana Martín López"), ["Ana", "Martín López"]);
        assert_eq!(two(" "), ["-", "-"]);
        let one = |text| name(text, SplitMode::OneSurname);
        assert_eq!(one("Mary Ann Smith"), ["Mary Ann", "Smith"]);
        assert_eq!(one("Ludwig van Beethoven"), ["Ludwig", "van Beethoven"]);
        assert_eq!(one("Martin Luther King Jr."), ["Martin Luther", "King Jr."]);
        assert_eq!(one("Dr. Ana Mora"), ["Dr. Ana", "Mora"]);
        assert_eq!(
            one("Braund, Mr. Owen Harris"),
            ["Mr. Owen Harris", "Braund"]
        );
        let title = |text| parts(text, "", 3, SplitMode::OneSurname);
        assert_eq!(
            title("Braund, Mr. Owen Harris"),
            [Some("Mr."), Some("Owen Harris"), Some("Braund")]
        );
        assert_eq!(title("Ana Mora"), [None, Some("Ana"), Some("Mora")]);
    }

    #[test]
    fn a_separator_splits_from_the_start_or_from_the_end() {
        let first = |text| parts(text, "-", 2, SplitMode::First);
        assert_eq!(
            first("Cali - Valle - CO"),
            [Some("Cali"), Some("Valle - CO")]
        );
        assert_eq!(first("Cali"), [Some("Cali"), None]);
        assert_eq!(first("Cali-"), [Some("Cali"), None]);
        assert_eq!(
            parts("Cali - Valle - CO", "-", 2, SplitMode::Last),
            [Some("Cali - Valle"), Some("CO")]
        );
        // A space is one or more spaces.
        assert_eq!(
            parts("a   b c d", " ", 3, SplitMode::First),
            [Some("a"), Some("b"), Some("c d")]
        );
        assert_eq!(
            parts("a  b   c", " ", 2, SplitMode::Last),
            [Some("a  b"), Some("c")]
        );
    }

    fn found(name: &str, values: &[&str]) -> Option<(String, SplitMode, Vec<String>)> {
        match hint(name, values)? {
            SplitHint::Columns {
                separator,
                mode,
                names,
                ..
            } => Some((separator, mode, names)),
            SplitHint::Rows { separator, .. } => {
                Some((separator, SplitMode::First, vec!["rows".to_owned()]))
            }
        }
    }

    #[test]
    fn a_column_with_the_names_of_persons_is_found() {
        let people = ["Ana López", "Juan Esteban Cardona Ruiz", "Luis Mora Díaz"];
        let (_, mode, names) = found("Nombre", &people).unwrap();
        assert_eq!(
            (mode, names),
            (
                SplitMode::TwoSurnames,
                vec!["Nombre".into(), "Apellido".into()]
            )
        );
        let titanic = [
            "Braund, Mr. Owen Harris",
            "Heikkinen, Miss. Laina",
            "Allen, Mr. William Henry",
        ];
        let (_, mode, names) = found("Name", &titanic).unwrap();
        assert_eq!(mode, SplitMode::OneSurname);
        assert_eq!(names, ["Title", "First name", "Last name"]);
        for other in ["Product name", "Nombre_producto", "first_name", "City"] {
            assert_eq!(found(other, &people), None, "{other}");
        }
        assert_eq!(
            found("name", &["iPhone 12 Pro", "Galaxy S 21", "Pixel 7 A"]),
            None
        );
    }

    #[test]
    fn equal_parts_make_columns_and_lists_make_rows() {
        let places = ["Cali, Valle", "Bogotá, Cundinamarca", "Pasto, Nariño"];
        assert_eq!(
            found("City, State", &places),
            Some((
                ",".into(),
                SplitMode::First,
                vec!["City".into(), "State".into()]
            ))
        );
        assert_eq!(found("place", &places).unwrap().2, ["place_1", "place_2"]);
        let genres = [
            "Action, Comedy",
            "Drama",
            "Comedy, Drama, Action",
            "Action",
            "Drama, Comedy",
        ];
        assert_eq!(found("genres", &genres).unwrap().2, ["rows"]);
        assert_eq!(
            found("work", &["full-time", "part-time", "self-made"]),
            None
        );
        assert_eq!(
            found("url", &["http://a.co/x", "http://b.co/y", "http://c.co/z"]),
            None
        );
        let phones: Vec<String> = (100..130).map(|n| format!("{n}-555-1234")).collect();
        let phones: Vec<&str> = phones.iter().map(String::as_str).collect();
        assert_eq!(found("phone", &phones), None);
        let notes = [
            "It came late, but it works",
            "Good",
            "Bad, the box was open",
            "Fine, thanks",
        ];
        assert_eq!(found("comment", &notes), None);
    }
}

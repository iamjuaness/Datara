//! Reads a file at a web address: a data file, the JSON answer of a service or a shared Google
//! sheet. Datara opens an address only when the user types it or starts a refresh.

use std::fs::File;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::Duration;

use datara_domain::error::{DomainError, ErrorCode};
use reqwest::header::{CONTENT_DISPOSITION, CONTENT_TYPE, HeaderMap};
use reqwest::{Client, Response, StatusCode, Url};

/// The largest file that Datara reads from the web.
const MAX_BYTES: u64 = 2 * 1024 * 1024 * 1024;

const EXTENSIONS: [&str; 14] = [
    "csv", "tsv", "txt", "xlsx", "xls", "parquet", "sqlite", "sqlite3", "db", "json", "jsonl",
    "ndjson", "geojson", "zip",
];

/// Reads the file at `address` into `folder` and returns its path. The extension of the file is
/// the extension of its true format.
pub(crate) async fn download(address: &str, folder: &Path) -> Result<PathBuf, DomainError> {
    let url = file_address(check(address)?);
    let response = client()?.get(url).send().await.map_err(|e| no_answer(&e))?;
    match response.status() {
        status if status.is_success() => {}
        StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => {
            return Err(failed(
                "The address needs a password or a key. Share the file with a public link, or read it in the notebook.",
            ));
        }
        StatusCode::NOT_FOUND | StatusCode::GONE => {
            return Err(failed("There is no file at this address."));
        }
        status => {
            return Err(failed(format!(
                "The server did not send the file. Its answer was {status}."
            )));
        }
    }
    save(response, folder).await
}

pub(crate) fn client() -> Result<Client, DomainError> {
    Client::builder()
        .user_agent("Datara")
        .connect_timeout(Duration::from_secs(20))
        .read_timeout(Duration::from_secs(60))
        .build()
        .map_err(|e| no_answer(&e))
}

/// Writes the file of an answer into `folder` and returns its path.
pub(crate) async fn save(mut response: Response, folder: &Path) -> Result<PathBuf, DomainError> {
    if response.content_length().is_some_and(|n| n > MAX_BYTES) {
        return Err(too_large());
    }
    let mut start = Vec::new();
    while start.len() < 512
        && let Some(chunk) = response.chunk().await.map_err(|e| no_answer(&e))?
    {
        start.extend_from_slice(&chunk);
    }
    if is_page(&start) {
        return Err(failed(
            "The address is a web page, not a data file. Copy the address of the file. For a Google sheet, share it with all the persons who have the link.",
        ));
    }
    let name = file_name(response.url(), response.headers(), &start);
    let path = folder.join(name);
    let saved = async {
        std::fs::create_dir_all(folder).map_err(|e| not_saved(&e))?;
        let mut file = File::create(&path).map_err(|e| not_saved(&e))?;
        let mut size = start.len() as u64;
        file.write_all(&start).map_err(|e| not_saved(&e))?;
        while let Some(chunk) = response.chunk().await.map_err(|e| no_answer(&e))? {
            size += chunk.len() as u64;
            if size > MAX_BYTES {
                return Err(too_large());
            }
            file.write_all(&chunk).map_err(|e| not_saved(&e))?;
        }
        Ok(())
    }
    .await;
    if let Err(error) = saved {
        // The error of the read is the error to report.
        let _ = std::fs::remove_file(&path);
        return Err(error);
    }
    Ok(path)
}

fn failed(message: impl Into<String>) -> DomainError {
    DomainError::new(ErrorCode::ImportFailed, message.into())
}

fn too_large() -> DomainError {
    failed("The file is larger than 2 GB. Download it and open it from your disk.")
}

fn not_saved(err: &std::io::Error) -> DomainError {
    failed("The file from the web could not be saved.").with_detail(err.to_string())
}

/// The detail does not have the address, because an address can have a key.
pub(crate) fn no_answer(err: &reqwest::Error) -> DomainError {
    let cause = if err.is_timeout() {
        "the server took too much time"
    } else if err.is_connect() {
        "there is no connection with the server"
    } else {
        "the server closed the connection"
    };
    failed("Datara could not read the address. Check the address and your connection.")
        .with_detail(cause)
}

fn check(address: &str) -> Result<Url, DomainError> {
    let invalid = |message: &str| DomainError::new(ErrorCode::ValidationFailed, message);
    let url = Url::parse(address.trim())
        .ok()
        .filter(|url| matches!(url.scheme(), "http" | "https") && url.has_host())
        .ok_or_else(|| {
            invalid("Enter a full address, for example https://example.com/sales.csv.")
        })?;
    if url.password().is_some() {
        // The address goes to the project, and the project can go to another person.
        return Err(invalid(
            "Remove the user and the password from the address.",
        ));
    }
    Ok(url)
}

/// The usual link of some services opens a page. This gives the address of its file.
fn file_address(mut url: Url) -> Url {
    let parts: Vec<String> = url
        .path_segments()
        .map(|parts| parts.map(str::to_owned).collect())
        .unwrap_or_default();
    let parts: Vec<&str> = parts.iter().map(String::as_str).collect();
    let host = url.host_str().unwrap_or_default().to_owned();
    let other = match (host.as_str(), parts.as_slice()) {
        ("docs.google.com", ["spreadsheets", "d", "e", id, ..]) => Some(format!(
            "https://docs.google.com/spreadsheets/d/e/{id}/pub?output=xlsx"
        )),
        ("docs.google.com", ["spreadsheets", "d", id, ..]) => Some(format!(
            "https://docs.google.com/spreadsheets/d/{id}/export?format=xlsx"
        )),
        ("drive.google.com", ["file", "d", id, ..]) => Some(format!(
            "https://drive.google.com/uc?export=download&id={id}"
        )),
        ("github.com", [owner, repository, "blob", rest @ ..]) => Some(format!(
            "https://github.com/{owner}/{repository}/raw/{}",
            rest.join("/")
        )),
        _ => None,
    };
    if let Some(other) = other.and_then(|text| Url::parse(&text).ok()) {
        return other;
    }
    if matches!(host.as_str(), "dropbox.com" | "www.dropbox.com") {
        let pairs: Vec<(String, String)> = url
            .query_pairs()
            .filter(|(key, _)| key != "dl")
            .map(|(key, value)| (key.into_owned(), value.into_owned()))
            .collect();
        url.query_pairs_mut()
            .clear()
            .extend_pairs(pairs)
            .append_pair("dl", "1");
    }
    url
}

fn is_page(start: &[u8]) -> bool {
    let text = String::from_utf8_lossy(start).trim_start().to_lowercase();
    text.starts_with("<!doctype html") || text.starts_with("<html")
}

/// The name of the file, with an extension that agrees with its format.
fn file_name(url: &Url, headers: &HeaderMap, start: &[u8]) -> String {
    let header = |name| headers.get(name).and_then(|v| v.to_str().ok());
    let name = header(CONTENT_DISPOSITION)
        .and_then(sent_name)
        .or_else(|| {
            url.path_segments()
                .and_then(|mut parts| parts.rfind(|p| !p.is_empty()))
                .map(decode)
        })
        .map(|name| clean(&name))
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| url.host_str().map(clean).unwrap_or_default());
    let known = Path::new(&name)
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .is_some_and(|e| EXTENSIONS.contains(&e.as_str()));
    if known {
        return name;
    }
    format!(
        "{name}.{}",
        format_of(header(CONTENT_TYPE).unwrap_or_default(), start)
    )
}

fn format_of(content_type: &str, start: &[u8]) -> &'static str {
    let first = start.iter().find(|b| !b.is_ascii_whitespace());
    match start {
        [b'P', b'K', 3, 4, ..] if content_type.ends_with("/zip") => "zip",
        [b'P', b'K', 3, 4, ..] => "xlsx",
        [0xD0, 0xCF, 0x11, 0xE0, ..] => "xls",
        [b'P', b'A', b'R', b'1', ..] => "parquet",
        _ if start.starts_with(b"SQLite format 3") => "sqlite",
        _ if content_type.contains("tab-separated") => "tsv",
        _ if content_type.contains("csv") => "csv",
        _ if content_type.contains("json") || matches!(first, Some(b'{' | b'[')) => "json",
        _ => "csv",
    }
}

/// The name in `attachment; filename="sales.xlsx"; filename*=UTF-8''sales%202024.xlsx`.
fn sent_name(header: &str) -> Option<String> {
    let value = |key: &str| {
        header
            .split(';')
            .filter_map(|part| part.trim().split_once('='))
            .find(|(name, _)| name.trim().eq_ignore_ascii_case(key))
            .map(|(_, value)| value.trim().trim_matches('"'))
    };
    if let Some((_, text)) = value("filename*").and_then(|v| v.split_once("''")) {
        return Some(decode(text));
    }
    value("filename").map(str::to_owned)
}

/// Reads the `%20` codes of an address.
fn decode(text: &str) -> String {
    let mut bytes = Vec::with_capacity(text.len());
    let mut rest = text.as_bytes();
    while let [first, tail @ ..] = rest {
        let code = (*first == b'%')
            .then(|| tail.get(..2))
            .flatten()
            .and_then(|hex| std::str::from_utf8(hex).ok())
            .and_then(|hex| u8::from_str_radix(hex, 16).ok());
        bytes.push(code.unwrap_or(*first));
        rest = if code.is_some() { &tail[2..] } else { tail };
    }
    String::from_utf8_lossy(&bytes).into_owned()
}

/// Removes the characters that a file name cannot have, so the file stays in its folder.
fn clean(name: &str) -> String {
    let name: String = name
        .chars()
        .map(|c| {
            if c.is_control() || r#"\/:*?"<>|"#.contains(c) {
                '_'
            } else {
                c
            }
        })
        .collect();
    let name = name.trim_matches(['.', ' ']);
    // The end has the extension.
    let extra = name.chars().count().saturating_sub(100);
    name.chars().skip(extra).collect()
}

#[cfg(test)]
mod tests {
    use std::io::{Read, Write};
    use std::net::TcpListener;

    use super::*;

    /// Answers one request with `head` and `body`, and gives the address of the server.
    fn server(head: &str, body: &str) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let answer = format!(
            "HTTP/1.1 {head}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        );
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let _ = stream.read(&mut [0; 4096]);
            let _ = stream.write_all(answer.as_bytes());
        });
        format!("http://{address}")
    }

    #[tokio::test]
    async fn a_file_keeps_its_name_and_gets_the_extension_of_its_format() {
        let dir = tempfile::tempdir().unwrap();
        for (head, path, body, expected) in [
            (
                "200 OK",
                "/files/ventas%202024.csv?key=1",
                "a,b\n1,2\n",
                "ventas 2024.csv",
            ),
            (
                "200 OK\r\nContent-Type: application/json",
                "/api/sales",
                "[{\"a\":1}]",
                "sales.json",
            ),
            ("200 OK", "/api/sales/", " {\"a\":1}", "sales.json"),
            (
                "200 OK\r\nContent-Type: text/csv; charset=utf-8",
                "/",
                "a\n1\n",
                "127.0.0.1.csv",
            ),
            (
                "200 OK\r\nContent-Disposition: attachment; filename=\"x.csv\"; filename*=UTF-8''..%2Fa%C3%B1o.csv",
                "/export",
                "a\n1\n",
                "_año.csv",
            ),
        ] {
            let address = server(head, body) + path;
            let file = download(&address, dir.path()).await.unwrap();
            assert_eq!(file, dir.path().join(expected), "{path}");
            assert_eq!(std::fs::read_to_string(&file).unwrap(), body);
        }
    }

    #[tokio::test]
    async fn an_address_without_a_file_tells_the_cause() {
        let dir = tempfile::tempdir().unwrap();
        for (head, body, expected) in [
            ("200 OK", "\n<!DOCTYPE html><html></html>", "is a web page"),
            ("403 Forbidden", "", "needs a password"),
            ("404 Not Found", "", "no file at this address"),
            ("500 Internal Server Error", "", "500 Internal Server Error"),
        ] {
            let error = download(&server(head, body), dir.path()).await.unwrap_err();
            assert!(error.message().contains(expected), "{}", error.message());
        }
        for address in [
            "sales.csv",
            "file:///c:/x.csv",
            "https://ana:secret@example.com/a.csv",
        ] {
            let error = download(address, dir.path()).await.unwrap_err();
            assert_eq!(error.code(), ErrorCode::ValidationFailed, "{address}");
        }
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
    }

    #[test]
    fn a_link_to_a_page_becomes_the_address_of_its_file() {
        for (link, expected) in [
            (
                "https://docs.google.com/spreadsheets/d/abc_1/edit?gid=7#gid=7",
                "https://docs.google.com/spreadsheets/d/abc_1/export?format=xlsx",
            ),
            (
                "https://docs.google.com/spreadsheets/d/e/2PACX/pubhtml",
                "https://docs.google.com/spreadsheets/d/e/2PACX/pub?output=xlsx",
            ),
            (
                "https://github.com/owner/data/blob/main/csv/a%20b.csv",
                "https://github.com/owner/data/raw/main/csv/a%20b.csv",
            ),
            (
                "https://www.dropbox.com/scl/fi/x/a.csv?rlkey=k&dl=0",
                "https://www.dropbox.com/scl/fi/x/a.csv?rlkey=k&dl=1",
            ),
            (
                "https://drive.google.com/file/d/xyz/view?usp=sharing",
                "https://drive.google.com/uc?export=download&id=xyz",
            ),
            (
                "https://example.com/a.csv?x=1",
                "https://example.com/a.csv?x=1",
            ),
        ] {
            assert_eq!(file_address(Url::parse(link).unwrap()).as_str(), expected);
        }
    }
}

//! The connection with the API of Kaggle (stage 26). It sends data only for an action of the user.

use std::path::{Path, PathBuf};
use std::time::{Duration, UNIX_EPOCH};

use datara_domain::error::{DomainError, ErrorCode};
use datara_domain::kaggle::{
    Kaggle, KaggleNotebook, KaggleSource, NotebookRun, PushedNotebook, Submission,
};
use reqwest::{Response, StatusCode};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::ai::KeyringStore;
use crate::web;

const API: &str = "https://api.kaggle.com/v1";
const COMPETITIONS: &str = "competitions.CompetitionApiService";
const KERNELS: &str = "kernels.KernelsApiService";

/// The time limit of the upload of a submission.
const UPLOAD_TIMEOUT: Duration = Duration::from_secs(30 * 60);

/// The key of a Kaggle account. The debug text never shows it.
#[derive(Clone, PartialEq, Eq)]
enum KaggleKey {
    /// The new type of key: one text.
    Token(String),
    /// The type of `kaggle.json`: a user and a key.
    Pair { username: String, key: String },
}

impl std::fmt::Debug for KaggleKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("KaggleKey")
    }
}

impl KaggleKey {
    /// Reads the text of `kaggle.json`, or one key.
    /// The message of an error never has the text.
    fn parse(text: &str) -> Result<Self, DomainError> {
        #[derive(Deserialize)]
        struct File {
            username: String,
            key: String,
        }
        let text = text.trim();
        let good =
            |t: &str| (8..=500).contains(&t.len()) && t.chars().all(|c| c.is_ascii_graphic());
        if let Ok(file) = serde_json::from_str::<File>(text)
            && !file.username.is_empty()
            && !file.username.contains([':', '/'])
            && good(&file.key)
        {
            return Ok(Self::Pair {
                username: file.username,
                key: file.key,
            });
        }
        if good(text) && !text.starts_with('{') {
            return Ok(Self::Token(text.to_owned()));
        }
        Err(DomainError::new(
            ErrorCode::ValidationFailed,
            "This is not a Kaggle key. Paste the token, or the complete text of the file kaggle.json.",
        ))
    }
}

/// Uses the key that the credential store has.
#[derive(Debug, Clone)]
pub struct KaggleClient {
    api: String,
    store: KeyringStore,
}

impl KaggleClient {
    #[must_use]
    pub fn new(store: KeyringStore) -> Self {
        Self {
            api: API.to_owned(),
            store,
        }
    }

    fn key(&self) -> Result<Option<KaggleKey>, DomainError> {
        // A text that Datara cannot read is the same as no key: the user writes it again.
        let saved = self.store.kaggle_key()?;
        Ok(saved.and_then(|text| KaggleKey::parse(&text).ok()))
    }

    fn need_key(&self) -> Result<KaggleKey, DomainError> {
        self.key()?
            .ok_or_else(|| failed("Add your Kaggle key first."))
    }
}

/// Sends a request, and gives the answer if Kaggle accepted it.
async fn call(
    api: &str,
    key: Option<&KaggleKey>,
    service: &str,
    method: &str,
    body: &Value,
) -> Result<Response, DomainError> {
    let request = web::client()?
        .post(format!("{api}/{service}/{method}"))
        .json(body);
    let request = match key {
        Some(KaggleKey::Token(token)) => request.bearer_auth(token),
        Some(KaggleKey::Pair { username, key }) => request.basic_auth(username, Some(key)),
        None => request,
    };
    let response = request.send().await.map_err(|e| no_answer(&e))?;
    let status = response.status();
    if status.is_success() {
        return Ok(response);
    }
    let body: Value = response.json().await.unwrap_or_default();
    Err(refused(status, &body))
}

async fn json_of(response: Response) -> Result<Value, DomainError> {
    let status = response.status();
    let body: Value = response.json().await.map_err(|e| no_answer(&e))?;
    // Kaggle can send an error with the status 200.
    match body.get("code").and_then(Value::as_u64) {
        Some(code) if code >= 400 => Err(refused(status, &body)),
        _ => Ok(body),
    }
}

/// The reason of Kaggle, with the next step of the user.
fn refused(status: StatusCode, body: &Value) -> DomainError {
    let reason = body["error"]["message"]
        .as_str()
        .or_else(|| body["message"].as_str())
        .map(|m| m.chars().take(300).collect::<String>())
        .filter(|m| !m.is_empty());
    let message = match status {
        StatusCode::UNAUTHORIZED => {
            "Kaggle did not accept the key. Make a new one in the settings of your Kaggle account."
        }
        StatusCode::FORBIDDEN => {
            "Kaggle did not give access. Open the page of the competition on Kaggle, join it and accept its rules. Then try again."
        }
        StatusCode::NOT_FOUND => "Kaggle does not have this page. Check the address.",
        StatusCode::TOO_MANY_REQUESTS => "Kaggle received too many requests. Try again later.",
        _ => "Kaggle did not accept the request.",
    };
    // The reason of an unknown key says nothing to the user.
    match reason.filter(|_| status != StatusCode::UNAUTHORIZED) {
        Some(reason) => failed(format!("{message} Kaggle says: {reason}")),
        None => failed(message),
    }
}

fn failed(message: impl Into<String>) -> DomainError {
    DomainError::new(ErrorCode::SourceUnavailable, message.into())
}

fn no_answer(error: &reqwest::Error) -> DomainError {
    let cause = web::no_answer(error);
    let error = failed("Datara could not connect to Kaggle. Check your internet connection.");
    match cause.detail() {
        Some(detail) => error.with_detail(detail),
        None => error,
    }
}

fn text(value: &Value) -> Option<String> {
    match value {
        Value::String(text) if !text.is_empty() => Some(text.clone()),
        Value::Number(number) => Some(number.to_string()),
        _ => None,
    }
}

/// The name of the user. A token does not have it, so Kaggle gives it.
async fn username(api: &str, key: &KaggleKey) -> Result<String, DomainError> {
    match key {
        KaggleKey::Pair { username, .. } => Ok(username.clone()),
        KaggleKey::Token(token) => {
            let body = json!({ "token": token });
            let answer = call(
                api,
                Some(key),
                "security.OAuthService",
                "IntrospectToken",
                &body,
            )
            .await?;
            let answer = json_of(answer).await?;
            text(&answer["username"])
                .filter(|_| answer["active"].as_bool().unwrap_or(false))
                .ok_or_else(|| refused(StatusCode::UNAUTHORIZED, &Value::Null))
        }
    }
}

/// Asks Kaggle for something that only a user with a key can see.
async fn check_key(api: &str, key: &KaggleKey) -> Result<(), DomainError> {
    username(api, key).await?;
    let body = json!({ "group": "COMPETITION_LIST_TAB_ENTERED", "pageSize": 1 });
    call(api, Some(key), COMPETITIONS, "ListCompetitions", &body).await?;
    Ok(())
}

async fn download(
    api: &str,
    key: Option<&KaggleKey>,
    source: &KaggleSource,
    folder: &Path,
) -> Result<PathBuf, DomainError> {
    let answer = match source {
        KaggleSource::Competition(name) => {
            let body = json!({ "competitionName": name });
            call(api, key, COMPETITIONS, "DownloadDataFiles", &body).await?
        }
        KaggleSource::Dataset { owner, name } => {
            let body = json!({ "ownerSlug": owner, "datasetSlug": name });
            call(
                api,
                key,
                "datasets.DatasetApiService",
                "DownloadDataset",
                &body,
            )
            .await?
        }
    };
    web::save(answer, folder).await
}

async fn submit(
    api: &str,
    key: &KaggleKey,
    competition: &str,
    file: &Path,
    note: &str,
) -> Result<String, DomainError> {
    let not_read = |e: std::io::Error| {
        failed("The file of the submission could not be read.").with_detail(e.to_string())
    };
    // shortcut: the file goes from the memory. Send it in parts if submissions get larger than the memory.
    let content = tokio::fs::read(file).await.map_err(not_read)?;
    let modified = std::fs::metadata(file)
        .and_then(|m| m.modified())
        .map_err(not_read)?
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs());
    let start = json!({
        "competitionName": competition,
        "fileName": file.file_name().map(|n| n.to_string_lossy()),
        "contentLength": content.len(),
        "lastModifiedEpochSeconds": modified,
    });
    let start = call(
        api,
        Some(key),
        COMPETITIONS,
        "StartSubmissionUpload",
        &start,
    )
    .await?;
    let start = json_of(start).await?;
    let (Some(token), Some(address)) = (text(&start["token"]), text(&start["createUrl"])) else {
        return Err(failed("Kaggle did not give a place for the file."));
    };
    // The address is of the storage of Kaggle, so the key does not go there.
    let sent = web::client()?
        .put(address)
        .timeout(UPLOAD_TIMEOUT)
        .body(content)
        .send()
        .await
        .map_err(|e| no_answer(&e))?;
    if !sent.status().is_success() {
        return Err(failed(format!(
            "Kaggle did not receive the complete file. Its answer was {}.",
            sent.status()
        )));
    }
    let body = json!({
        "competitionName": competition,
        "blobFileTokens": token,
        "submissionDescription": note,
    });
    let answer = call(api, Some(key), COMPETITIONS, "CreateSubmission", &body).await?;
    Ok(message(&json_of(answer).await?))
}

fn message(answer: &Value) -> String {
    text(&answer["message"]).unwrap_or_else(|| "Kaggle received the submission.".to_owned())
}

async fn submissions(
    api: &str,
    key: &KaggleKey,
    competition: &str,
) -> Result<Vec<Submission>, DomainError> {
    let body = json!({ "competitionName": competition, "pageSize": 20 });
    let answer = call(api, Some(key), COMPETITIONS, "ListSubmissions", &body).await?;
    let answer = json_of(answer).await?;
    let list = answer["submissions"].as_array().cloned();
    Ok(list
        .unwrap_or_default()
        .iter()
        .map(|s| Submission {
            date: text(&s["date"]).unwrap_or_default(),
            file: text(&s["fileName"]).unwrap_or_default(),
            note: text(&s["description"]).unwrap_or_default(),
            // Kaggle leaves out a field with its first value, which is `PENDING`.
            status: status(&s["status"], "pending"),
            public_score: text(&s["publicScore"]),
            private_score: text(&s["privateScore"]),
            error: text(&s["errorDescription"]),
        })
        .collect())
}

/// `SUBMISSION_STATUS_COMPLETE` and `COMPLETE` become `complete`.
fn status(value: &Value, first: &str) -> String {
    let text = text(value).unwrap_or_else(|| first.to_owned());
    let text = text.to_lowercase();
    let last = text.rsplit("status_").next().unwrap_or(&text);
    if last.starts_with("cancel") {
        "cancelled".to_owned()
    } else {
        last.to_owned()
    }
}

/// The short name that Kaggle makes from a title.
fn short_name(title: &str) -> String {
    let text: String = title
        .to_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect();
    let parts: Vec<&str> = text.split('-').filter(|p| !p.is_empty()).collect();
    parts.join("-")
}

async fn push(
    api: &str,
    key: &KaggleKey,
    notebook: &KaggleNotebook,
    source: &KaggleSource,
) -> Result<PushedNotebook, DomainError> {
    let name = format!(
        "{}/{}",
        username(api, key).await?,
        short_name(&notebook.title)
    );
    let (competitions, datasets) = match source {
        KaggleSource::Competition(name) => (vec![name.clone()], vec![]),
        KaggleSource::Dataset { owner, name } => (vec![], vec![format!("{owner}/{name}")]),
    };
    let body = json!({
        "slug": name,
        "newTitle": notebook.title,
        "text": notebook.text,
        "language": "python",
        "kernelType": "notebook",
        "isPrivate": true,
        "enableGpu": false,
        "enableInternet": notebook.internet,
        "competitionDataSources": competitions,
        "datasetDataSources": datasets,
    });
    let answer = json_of(call(api, Some(key), KERNELS, "SaveKernel", &body).await?).await?;
    if let Some(error) = text(&answer["error"]) {
        return Err(failed(format!(
            "Kaggle did not accept the notebook: {error}"
        )));
    }
    let bad = ["invalidCompetitionSources", "invalidDatasetSources"]
        .iter()
        .any(|k| answer[*k].as_array().is_some_and(|list| !list.is_empty()));
    if bad {
        return Err(failed(
            "Kaggle saved the notebook, but it could not add the data. Open the page of the data on Kaggle, accept its rules and send the notebook again.",
        ));
    }
    let version = text(&answer["versionNumber"]).and_then(|v| v.parse().ok());
    Ok(PushedNotebook {
        address: text(&answer["url"])
            .unwrap_or_else(|| format!("https://www.kaggle.com/code/{name}")),
        name,
        version: version.unwrap_or(1),
    })
}

/// `owner/name` in two parts.
fn parts(name: &str) -> Result<(&str, &str), DomainError> {
    name.split_once('/')
        .ok_or_else(|| failed("The name of the notebook is not correct."))
}

async fn run(api: &str, key: &KaggleKey, name: &str) -> Result<NotebookRun, DomainError> {
    let (owner, name) = parts(name)?;
    let body = json!({ "userName": owner, "kernelSlug": name });
    let answer = call(api, Some(key), KERNELS, "GetKernelSessionStatus", &body).await?;
    let answer = json_of(answer).await?;
    Ok(NotebookRun {
        status: status(&answer["status"], "queued"),
        message: text(&answer["failureMessage"]),
    })
}

async fn submit_notebook(
    api: &str,
    key: &KaggleKey,
    competition: &str,
    name: &str,
    version: u64,
    note: &str,
) -> Result<String, DomainError> {
    let (owner, name) = parts(name)?;
    let body = json!({
        "competitionName": competition,
        "kernelOwner": owner,
        "kernelSlug": name,
        "kernelVersion": version,
        "fileName": "submission.csv",
        "submissionDescription": note,
    });
    let answer = call(api, Some(key), COMPETITIONS, "CreateCodeSubmission", &body).await?;
    Ok(message(&json_of(answer).await?))
}

impl Kaggle for KaggleClient {
    fn has_key(&self) -> Result<bool, DomainError> {
        Ok(self.key()?.is_some())
    }

    async fn set_key(&self, key: &str) -> Result<(), DomainError> {
        let key = KaggleKey::parse(key)?;
        check_key(&self.api, &key).await?;
        let text = match key {
            KaggleKey::Token(token) => token,
            KaggleKey::Pair { username, key } => {
                json!({ "username": username, "key": key }).to_string()
            }
        };
        self.store.set_kaggle_key(&text)
    }

    fn delete_key(&self) -> Result<(), DomainError> {
        self.store.delete_kaggle_key()
    }

    async fn download(&self, source: &KaggleSource, folder: &Path) -> Result<PathBuf, DomainError> {
        let key = match source {
            KaggleSource::Competition(_) => Some(self.need_key()?),
            KaggleSource::Dataset { .. } => self.key()?,
        };
        download(&self.api, key.as_ref(), source, folder).await
    }

    async fn submit(
        &self,
        competition: &str,
        file: &Path,
        note: &str,
    ) -> Result<String, DomainError> {
        submit(&self.api, &self.need_key()?, competition, file, note).await
    }

    async fn submissions(&self, competition: &str) -> Result<Vec<Submission>, DomainError> {
        submissions(&self.api, &self.need_key()?, competition).await
    }

    async fn push(
        &self,
        notebook: &KaggleNotebook,
        source: &KaggleSource,
    ) -> Result<PushedNotebook, DomainError> {
        push(&self.api, &self.need_key()?, notebook, source).await
    }

    async fn run(&self, name: &str) -> Result<NotebookRun, DomainError> {
        run(&self.api, &self.need_key()?, name).await
    }

    async fn submit_notebook(
        &self,
        competition: &str,
        name: &str,
        version: u64,
        note: &str,
    ) -> Result<String, DomainError> {
        submit_notebook(
            &self.api,
            &self.need_key()?,
            competition,
            name,
            version,
            note,
        )
        .await
    }
}

#[cfg(test)]
mod tests {
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::{Arc, Mutex};

    use super::*;

    type Requests = Arc<Mutex<Vec<String>>>;

    /// Answers each request with the next answer, and keeps the requests. `{host}` in an answer is
    /// the address of the server.
    fn server(answers: &[(&str, &str)]) -> (String, Requests) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let host = format!("http://{}", listener.local_addr().unwrap());
        let requests = Requests::default();
        let answers: Vec<String> = answers
            .iter()
            .map(|(head, body)| {
                let body = body.replace("{host}", &host);
                format!(
                    "HTTP/1.1 {}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    head.replace("{host}", &host),
                    body.len()
                )
            })
            .collect();
        let seen = requests.clone();
        std::thread::spawn(move || {
            for answer in answers {
                let (mut stream, _) = listener.accept().unwrap();
                let mut request = Vec::new();
                let mut part = [0; 4096];
                loop {
                    let read = stream.read(&mut part).unwrap();
                    request.extend_from_slice(&part[..read]);
                    let text = String::from_utf8_lossy(&request).to_string();
                    let Some((head, body)) = text.split_once("\r\n\r\n") else {
                        continue;
                    };
                    let length = head
                        .to_lowercase()
                        .lines()
                        .find_map(|l| l.strip_prefix("content-length: ")?.parse::<usize>().ok())
                        .unwrap_or(0);
                    if body.len() >= length || read == 0 {
                        seen.lock().unwrap().push(text);
                        break;
                    }
                }
                stream.write_all(answer.as_bytes()).unwrap();
            }
        });
        (host, requests)
    }

    fn pair() -> KaggleKey {
        KaggleKey::parse(r#"{"username":"ana","key":"secret-012345"}"#).unwrap()
    }

    #[tokio::test]
    async fn a_download_goes_to_the_storage_without_the_key() {
        let (storage, at_storage) = server(&[(
            "200 OK\r\nContent-Type: application/zip\r\nContent-Disposition: attachment; filename=titanic.zip",
            "PK\u{3}\u{4}data",
        )]);
        let redirect = format!("302 Found\r\nLocation: {storage}/titanic.zip?sign=1");
        let (api, at_kaggle) = server(&[(redirect.as_str(), "")]);
        let dir = tempfile::tempdir().unwrap();
        let source = KaggleSource::Competition("titanic".to_owned());
        let path = download(&api, Some(&pair()), &source, dir.path())
            .await
            .unwrap();
        assert_eq!(path, dir.path().join("titanic.zip"));
        let first = at_kaggle.lock().unwrap()[0].clone();
        assert!(first.starts_with("POST /competitions.CompetitionApiService/DownloadDataFiles"));
        assert!(first.to_lowercase().contains("authorization: basic "));
        assert!(
            first.ends_with(r#"{"competitionName":"titanic"}"#),
            "{first}"
        );
        let second = at_storage.lock().unwrap()[0].to_lowercase();
        assert!(!second.contains("authorization"), "{second}");
    }

    #[tokio::test]
    async fn a_submission_goes_in_three_steps_and_its_score_comes_back() {
        let (api, requests) = server(&[
            ("200 OK", r#"{"token":"t1","createUrl":"{host}/upload"}"#),
            ("200 OK", ""),
            (
                "200 OK",
                r#"{"message":"Successfully submitted to Titanic","ref":7}"#,
            ),
            (
                "200 OK",
                r#"{"submissions":[{"ref":7,"date":"2026-12-26T10:00:00Z","fileName":"submission.csv","description":"first","status":"COMPLETE","publicScore":"0.77511"},{"ref":6,"date":"2026-12-25T10:00:00Z"}]}"#,
            ),
        ]);
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("submission.csv");
        std::fs::write(&file, "Id,Survived\n1,0\n").unwrap();
        let answer = submit(&api, &pair(), "titanic", &file, "first")
            .await
            .unwrap();
        assert_eq!(answer, "Successfully submitted to Titanic");
        let seen = requests.lock().unwrap().clone();
        assert!(seen[0].contains(r#""contentLength":16"#), "{}", seen[0]);
        assert!(seen[1].starts_with("PUT /upload") && seen[1].ends_with("Id,Survived\n1,0\n"));
        assert!(!seen[1].to_lowercase().contains("authorization"));
        assert!(seen[2].contains(r#""blobFileTokens":"t1""#));
        let list = submissions(&api, &pair(), "titanic").await.unwrap();
        assert_eq!(list[0].status, "complete");
        assert_eq!(list[0].public_score.as_deref(), Some("0.77511"));
        assert_eq!(
            (list[1].status.as_str(), &list[1].public_score),
            ("pending", &None)
        );
    }

    #[tokio::test]
    async fn a_private_notebook_goes_with_its_data_and_then_to_the_competition() {
        let (api, requests) = server(&[
            ("200 OK", r#"{"active":true,"username":"ana"}"#),
            (
                "200 OK",
                r#"{"ref":"/code/ana/risk-model","url":"https://www.kaggle.com/code/ana/risk-model","versionNumber":3}"#,
            ),
            ("200 OK", r#"{"status":"RUNNING"}"#),
            ("200 OK", r#"{"ref":9}"#),
        ]);
        let key = KaggleKey::Token("KGAT_012345".to_owned());
        let notebook = KaggleNotebook {
            title: "Risk  model!".to_owned(),
            text: "{}".to_owned(),
            source: "titanic".to_owned(),
            internet: false,
        };
        let source = KaggleSource::parse(&notebook.source).unwrap();
        let pushed = push(&api, &key, &notebook, &source).await.unwrap();
        assert_eq!(
            (pushed.name.as_str(), pushed.version),
            ("ana/risk-model", 3)
        );
        let state = run(&api, &key, &pushed.name).await.unwrap();
        assert_eq!(state.status, "running");
        let answer = submit_notebook(&api, &key, "titanic", &pushed.name, 3, "")
            .await
            .unwrap();
        assert_eq!(answer, "Kaggle received the submission.");
        let seen = requests.lock().unwrap().clone();
        assert!(seen[1].contains(r#""isPrivate":true"#));
        assert!(seen[1].contains(r#""competitionDataSources":["titanic"]"#));
        assert!(seen[3].contains(r#""kernelSlug":"risk-model""#));
    }

    #[tokio::test]
    async fn an_error_of_kaggle_tells_the_next_step() {
        for (head, body, expected) in [
            (
                "401 Unauthorized",
                r#"{"error":{"code":401,"message":"Unauthenticated"}}"#,
                "did not accept the key",
            ),
            (
                "403 Forbidden",
                r#"{"message":"You must accept the rules."}"#,
                "Kaggle says: You must accept the rules.",
            ),
            ("404 Not Found", "", "Check the address"),
            (
                "200 OK",
                r#"{"code":400,"message":"No quota."}"#,
                "Kaggle says: No quota.",
            ),
        ] {
            let (api, _) = server(&[(head, body)]);
            let error = submissions(&api, &pair(), "titanic").await.unwrap_err();
            assert!(error.message().contains(expected), "{}", error.message());
        }
    }

    #[test]
    fn a_key_is_a_token_or_the_text_of_the_file() {
        let pair = KaggleKey::parse(r#" {"username":"ana","key":"0123456789"} "#).unwrap();
        assert!(matches!(&pair, KaggleKey::Pair { username, .. } if username == "ana"));
        assert_eq!(format!("{pair:?}"), "KaggleKey");
        assert!(matches!(
            KaggleKey::parse("KGAT_012345"),
            Ok(KaggleKey::Token(_))
        ));
        for text in ["", "short", r#"{"username":"ana"}"#, "two words 123"] {
            let error = KaggleKey::parse(text).unwrap_err();
            assert!(text.is_empty() || !error.message().contains(text));
        }
    }
}

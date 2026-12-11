//! Fast Note Sync REST adapter.
use super::protocol;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::time::Duration;

const MAX_BODY: usize = 8 * 1024 * 1024;
const PAGE_SIZE: usize = 100;
const CLIENT_TYPE: &str = "TineFastSync";

#[derive(Deserialize, Serialize)]
pub(crate) struct Connection {
    pub(super) server: String,
    pub(super) token: String,
    pub(super) vault: String,
}

#[derive(Deserialize)]
struct Envelope<T> {
    code: i32,
    status: bool,
    data: Option<T>,
    details: Option<serde_json::Value>,
}
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct NoteEntry {
    path: String,
    path_hash: String,
    version: i64,
    mtime: i64,
    size: i64,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Pager {
    page: usize,
    page_size: usize,
    total_rows: usize,
}
#[derive(Deserialize)]
struct RemoteList {
    list: Option<Vec<NoteEntry>>,
    pager: Pager,
}
#[derive(Serialize)]
pub(crate) struct ListResult {
    notes: Vec<NoteEntry>,
    page: usize,
    total: usize,
    pages: usize,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct RemoteNote {
    pub(super) path: String,
    pub(super) path_hash: String,
    pub(super) content: String,
    pub(super) content_hash: String,
    pub(super) version: i64,
}
#[derive(Serialize)]
pub(crate) struct Inspection {
    pub(super) path: String,
    pub(super) outcome: &'static str,
    pub(super) version: i64,
    pub(super) fingerprint: String,
    pub(super) remote_bytes: usize,
}
pub(super) struct Fns {
    origin: reqwest::Url,
    client: reqwest::Client,
    pub(super) connection: Connection,
}
impl Fns {
    pub(super) fn new(mut connection: Connection) -> Result<Self, String> {
        let origin =
            reqwest::Url::parse(connection.server.trim()).map_err(|_| "Invalid server URL")?;
        // HTTPS only. Never send authorization to a redirect or put it in URLs.
        if origin.scheme() != "https"
            || origin.host_str().is_none()
            || !origin.username().is_empty()
            || origin.password().is_some()
            || origin.query().is_some()
            || origin.fragment().is_some()
        {
            return Err("Use an HTTPS server URL without credentials, query or fragment.".into());
        }
        connection.token = normalize_token(&connection.token)?.to_owned();
        if connection.token.trim().is_empty()
            || connection.token.len() > 8192
            || connection.vault.trim().is_empty()
            || connection.vault.len() > 256
        {
            return Err("Provide a REST-enabled token and vault name.".into());
        }
        let mut builder = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .https_only(true)
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(30));
        #[cfg(target_os = "windows")]
        {
            builder = builder.tls_backend_native();
        }
        #[cfg(any(
            target_os = "linux",
            target_os = "macos",
            target_os = "android",
            target_os = "ios"
        ))]
        {
            let _ = rustls::crypto::ring::default_provider().install_default();
            builder = builder.tls_backend_rustls();
        }
        let client = builder
            .build()
            .map_err(|_| "Could not initialize secure connection")?;
        Ok(Self {
            origin,
            client,
            connection,
        })
    }

    fn request(&self, endpoint: &str, params: &[(&str, &str)]) -> reqwest::RequestBuilder {
        let mut url = self.origin.clone();
        let path = format!("{}/api/{}", url.path().trim_end_matches('/'), endpoint);
        url.set_path(&path);
        url.query_pairs_mut()
            .append_pair("vault", &self.connection.vault)
            .extend_pairs(params.iter().copied());
        self.client.get(url)
            .bearer_auth(self.connection.token.trim())
            .header("X-Client", CLIENT_TYPE)
            .header("X-Client-Name", "Tine Fast Sync")
            .header("User-Agent", "TineFastSync/0.1")
    }

    async fn get<T: serde::de::DeserializeOwned>(
        &self,
        endpoint: &str,
        params: &[(&str, &str)],
    ) -> Result<T, String> {
        let mut response = self.request(endpoint, params).send()
            .await
            .map_err(|_| "Server unreachable or TLS verification failed")?;
        if !response.status().is_success() {
            return Err(format!(
                "Server returned HTTP {}",
                response.status().as_u16()
            ));
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|_| "Incomplete server response")?
        {
            if chunk.len() > MAX_BODY.saturating_sub(bytes.len()) {
                return Err("Server response exceeds limit".into());
            }
            bytes.extend_from_slice(&chunk);
        }
        decode_response(&bytes)
    }

    pub(super) async fn list(&self, page: usize) -> Result<ListResult, String> {
        if page == 0 || page > 100_000 {
            return Err("Invalid page number".into());
        }
        let p = page.to_string();
        let size = PAGE_SIZE.to_string();
        let result: RemoteList = self
            .get(
                "notes",
                &[
                    ("page", &p),
                    ("pageSize", &size),
                    ("sortBy", "path"),
                    ("sortOrder", "asc"),
                ],
            )
            .await?;
        if result.pager.page_size == 0 || result.pager.page != page {
            return Err("Invalid pagination".into());
        }
        let notes = result
            .list
            .unwrap_or_default()
            .into_iter()
            .filter(|n| protocol::safe_path(&n.path) && protocol::hash32(&n.path) == n.path_hash)
            .collect();
        Ok(ListResult {
            notes,
            page,
            total: result.pager.total_rows,
            pages: result
                .pager
                .total_rows
                .div_ceil(result.pager.page_size)
                .max(1),
        })
    }

    pub(super) async fn note(&self, path: &str) -> Result<RemoteNote, String> {
        if !protocol::safe_path(path) {
            return Err("Unsupported or unsafe Markdown path".into());
        }
        let note: RemoteNote = self.get("note", &[("path", path)]).await?;
        if note.path != path
            || note.path_hash != protocol::hash32(path)
            || note.content_hash != protocol::hash32(&note.content)
        {
            return Err("Server returned an inconsistent note".into());
        }
        Ok(note)
    }
}

// Accept a copied Authorization value as well as a raw token. Do not log credentials.
fn normalize_token(input: &str) -> Result<&str, String> {
    let input = input.trim();
    let token = match input.split_once(char::is_whitespace) {
        Some((prefix, rest)) if prefix.eq_ignore_ascii_case("Bearer") => rest.trim(),
        _ => input,
    };
    if token.is_empty()
        || token.eq_ignore_ascii_case("Bearer")
        || token.chars().any(char::is_whitespace)
        || token.starts_with('{')
        || token.starts_with('"')
        || token.starts_with('[')
    {
        return Err("Paste only the API token from Fast Note Sync, not a configuration block, token ID, or URL.".into());
    }
    Ok(token)
}

// Decode failure envelopes before attempting to deserialize a success DTO.
fn decode_response<T: serde::de::DeserializeOwned>(bytes: &[u8]) -> Result<T, String> {
    let envelope: Envelope<serde_json::Value> =
        serde_json::from_slice(bytes).map_err(|_| "Unexpected Fast Note Sync response")?;
    if !envelope.status || envelope.code != 1 {
        // Never echo arbitrary server details: they can contain paths or secrets.
        let details = envelope.details.as_ref().and_then(|v| v.as_str()).unwrap_or_default();
        return Err(match envelope.code {
            315 if details.starts_with("Vault access restricted:") =>
                "Fast Note Sync (315): token does not allow this Vault. Check the exact Vault name and token Vault restrictions.".into(),
            315 =>
                "Fast Note Sync (315): token scope restricted. Create a dedicated REST token with client TineFastSync and note read (note_r) permission for this Vault.".into(),
            314 =>
                "Fast Note Sync (314): token bound to another client. Create a dedicated manual API token for TineFastSync.".into(),
            312 => "Fast Note Sync (312): token IP restriction. Check the allowed client IP.".into(),
            313 => "Fast Note Sync (313): token User-Agent restriction. Check the allowed TineFastSync/0.1 identifier.".into(),
            308 if details.starts_with("Token has been rotated") =>
                "Fast Note Sync (308): token was rotated. Copy the new API token from the server.".into(),
            308 if details.starts_with("Token has been revoked") =>
                "Fast Note Sync (308): token was revoked or no longer exists. Create a new manual API token.".into(),
            308 => "Fast Note Sync (308): invalid API token. Copy the complete newly created token (not its name or ID) from the same server.".into(),
            307 | 309 => "Fast Note Sync: missing API token. Paste the complete token from your server.".into(),
            310 => "Fast Note Sync (310): token expired. Create a new token.".into(),
            code => format!("Fast Note Sync refused request (code {code})"),
        });
    }
    serde_json::from_value(envelope.data.ok_or("Missing response data")?)
        .map_err(|_| "Unexpected Fast Note Sync response data".into())
}

pub(super) fn fingerprint(content: &str) -> String {
    format!("{:x}", Sha256::digest(content.as_bytes()))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn decodes_server_list_and_note_contract() {
        let list: Envelope<RemoteList> = serde_json::from_value(serde_json::json!({
            "code":1,"status":true,"data":{"list":[{"path":"pages/你好.md",
            "pathHash":protocol::hash32("pages/你好.md"),"version":4,"mtime":1700000000000i64,"size":14}],
            "pager":{"page":1,"pageSize":100,"totalRows":1}}
        })).unwrap();
        let list = list.data.unwrap();
        assert_eq!(list.pager.total_rows, 1);
        assert_eq!(list.list.unwrap()[0].path, "pages/你好.md");
        let note: Envelope<RemoteNote> = serde_json::from_value(serde_json::json!({
            "code":1,"status":true,"data":{"path":"pages/你好.md",
            "pathHash":protocol::hash32("pages/你好.md"),"content":"- 🚀\n",
            "contentHash":protocol::hash32("- 🚀\n"),"version":4}
        }))
        .unwrap();
        let note = note.data.unwrap();
        assert_eq!(note.version, 4);
        assert_eq!(note.content_hash, protocol::hash32(&note.content));
        assert_ne!(fingerprint("Aa"), fingerprint("BB"));
    }
    #[test]
    fn accepts_raw_and_bearer_tokens_but_not_config_blocks() {
        assert_eq!(normalize_token(" token.example.sig ").unwrap(), "token.example.sig");
        assert_eq!(normalize_token("Bearer token.example.sig").unwrap(), "token.example.sig");
        assert_eq!(normalize_token("bearer  token.example.sig").unwrap(), "token.example.sig");
        assert!(normalize_token("{\"token\":\"abc\"}").is_err());
        assert!(normalize_token("token id").is_err());
        assert!(normalize_token("Bearer ").is_err());
    }

    #[test]
    fn explains_invalid_and_rotated_tokens_without_exposing_details() {
        for (details, expected) in [
            ("Token has been rotated", "rotated"),
            ("Token has been revoked or no longer exists", "revoked"),
            ("unexpected private data", "invalid API token"),
        ] {
            let bytes = serde_json::to_vec(&serde_json::json!({
                "code":308,"status":false,"details":details
            })).unwrap();
            let error = decode_response::<RemoteList>(&bytes).err().unwrap();
            assert!(error.contains(expected));
            assert!(!error.contains("private"));
        }
    }

    #[test]
    fn explains_scope_errors_without_echoing_server_details() {
        for (details, expected) in [
            ("Permission denied: /api/notes", "note_r"),
            ("Vault access restricted: private-vault", "Vault"),
        ] {
            let bytes = serde_json::to_vec(&serde_json::json!({
                "code":315,"status":false,"details":details,"data":{"unexpected":"private"}
            })).unwrap();
            let error = decode_response::<RemoteList>(&bytes).err().unwrap();
            assert!(error.contains(expected));
            assert!(!error.contains(details));
            assert!(!error.contains("private"));
        }
    }
    #[test]
    fn sends_native_client_identity_and_bearer_token() {
        let fns = Fns::new(Connection {
            server: "https://example.com".into(),
            token: "test-token".into(),
            vault: "test".into(),
        }).unwrap();
        let request = fns.request("notes", &[]).build().unwrap();
        assert_eq!(request.headers()["x-client"], "TineFastSync");
        assert_eq!(request.headers()["authorization"], "Bearer test-token");
        assert_eq!(request.url().path(), "/api/notes");
        assert!(!request.url().as_str().contains("test-token"));
    }
    #[test]
    fn refuses_insecure_or_embedded_credentials() {
        for server in [
            "http://nas.local",
            "https://u:p@nas.local",
            "https://nas.local?token=x",
            "https://nas.local/#x",
        ] {
            let result = Fns::new(Connection {
                server: server.to_string(),
                token: "example".into(),
                vault: "test".into(),
            });
            assert!(result.is_err());
        }
    }
}

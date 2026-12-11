//! Device-local connection settings, isolated by graph and application identity.
//! macOS uses the native keychain for the entire tuple; no token on disk elsewhere.
use super::transport::Connection;
use std::path::Path;

fn account(root: &Path) -> String {
    use sha2::{Digest, Sha256};
    format!("fast-sync-{:x}", Sha256::digest(root.as_os_str().as_encoded_bytes()))
}

#[cfg(target_os = "macos")]
fn service() -> String {
    format!("{}.fast-sync", crate::app_identity::APP_IDENTIFIER)
}

#[cfg(target_os = "macos")]
pub(super) fn save(_app: &tauri::AppHandle, root: &Path, connection: Connection) -> Result<bool, String> {
    let bytes = serde_json::to_vec(&connection).map_err(|_| "Could not encode sync settings")?;
    security_framework::passwords::set_generic_password(&service(), &account(root), &bytes)
        .map_err(|_| "Could not save to macOS Keychain. Unlock it and try again.")?;
    Ok(true)
}

#[cfg(target_os = "macos")]
pub(super) fn load(_app: &tauri::AppHandle, root: &Path) -> Result<Option<Connection>, String> {
    use security_framework::passwords::{generic_password, PasswordOptions};
    match generic_password(PasswordOptions::new_generic_password(&service(), &account(root))) {
        Ok(bytes) if bytes.len() <= 32 * 1024 => serde_json::from_slice(&bytes).map(Some)
            .map_err(|_| "Saved sync configuration is unreadable. Forget it and save again.".into()),
        Ok(_) => Err("Saved sync configuration is too large.".into()),
        Err(error) if error.code() == -25300 => Ok(None),
        Err(_) => Err("Could not read macOS Keychain. Unlock it and try again.".into()),
    }
}

#[cfg(target_os = "macos")]
pub(super) fn forget(_app: &tauri::AppHandle, root: &Path) -> Result<(), String> {
    match security_framework::passwords::delete_generic_password(&service(), &account(root)) {
        Ok(()) => Ok(()),
        Err(error) if error.code() == -25300 => Ok(()),
        Err(_) => Err("Could not remove saved sync configuration from Keychain.".into()),
    }
}

#[cfg(not(target_os = "macos"))]
pub(super) fn save(app: &tauri::AppHandle, root: &Path, connection: Connection) -> Result<bool, String> {
    let key = account(root);
    // Intentionally select only non-secret fields, even if Connection evolves.
    let value = serde_json::json!({"server": connection.server, "vault": connection.vault});
    crate::settings::update_settings(app, |json| { json[&key] = value.clone(); })
        .map_err(|_| "Could not save server and Vault settings")?;
    Ok(false)
}

#[cfg(not(target_os = "macos"))]
pub(super) fn load(app: &tauri::AppHandle, root: &Path) -> Result<Option<Connection>, String> {
    let key = account(root);
    let entry = crate::settings::settings_path(app)
        .and_then(|p| crate::settings::read_settings_value_at(&p))
        .and_then(|json| json.get(&key).cloned());
    let Some(entry) = entry else { return Ok(None) };
    let server = entry.get("server").and_then(|v| v.as_str()).ok_or("Invalid saved server")?;
    let vault = entry.get("vault").and_then(|v| v.as_str()).ok_or("Invalid saved Vault")?;
    Ok(Some(Connection { server: server.into(), vault: vault.into(), token: String::new() }))
}

#[cfg(not(target_os = "macos"))]
pub(super) fn forget(app: &tauri::AppHandle, root: &Path) -> Result<(), String> {
    let key = account(root);
    crate::settings::update_settings(app, |json| {
        if let Some(obj) = json.as_object_mut() { obj.remove(&key); }
    }).map_err(|_| "Could not remove saved sync configuration".into())
}

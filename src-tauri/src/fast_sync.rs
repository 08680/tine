//! Experimental Fast Note Sync client: phase 1, REST preview and guarded import.
mod config;
mod protocol;
mod storage;
mod transport;
use crate::state::{off_ui, slot_for_context, GraphContext};
use tine_store::PageId;
use transport::{fingerprint, Connection, Fns, Inspection, ListResult};

#[tauri::command]
pub(crate) async fn fast_sync_list(
    connection: Connection,
    page: usize,
    ctx: GraphContext<'_>,
) -> Result<ListResult, String> {
    let slot = slot_for_context(&ctx)?;
    let result = Fns::new(connection)?.list(page).await?;
    if slot
        .background_cancelled
        .load(std::sync::atomic::Ordering::Acquire)
    {
        return Err(crate::state::STALE_BINDING.into());
    }
    Ok(result)
}

#[tauri::command]
pub(crate) async fn fast_sync_inspect(
    connection: Connection,
    path: String,
    ctx: GraphContext<'_>,
) -> Result<Inspection, String> {
    let slot = slot_for_context(&ctx)?;
    let remote = Fns::new(connection)?.note(&path).await?;
    off_ui(move || {
        let id = PageId::from(path.clone());
        let local = crate::page_commands::with_host(&slot, |host| host.read(&id))?
            .map_err(|_| "Could not safely read local page")?;
        if local.page.as_str() != path && local.bytes.is_some() {
            return Err("Local page has a different path spelling".into());
        }
        Ok(Inspection {
            path,
            outcome: protocol::classify(
                local.bytes.as_deref(),
                Some(remote.content.as_bytes()),
                None,
            ),
            version: remote.version,
            fingerprint: fingerprint(&remote.content),
            remote_bytes: remote.content.len(),
        })
    })
    .await
}

#[tauri::command]
pub(crate) async fn fast_sync_import(
    connection: Connection,
    path: String,
    version: i64,
    expected_fingerprint: String,
    ctx: GraphContext<'_>,
) -> Result<(), String> {
    let slot = slot_for_context(&ctx)?;
    let remote = Fns::new(connection)?.note(&path).await?;
    if remote.version != version || fingerprint(&remote.content) != expected_fingerprint {
        return Err("Remote note changed; inspect it again before importing.".into());
    }
    off_ui(move || {
        let id = PageId::from(path.clone());
        crate::page_commands::with_host(&slot, |host| {
            storage::import_missing(&slot.store, host, &path, remote.content.into_bytes())
        })??;
        if let (Some(link), Ok(read)) = (slot.window.get(), slot.store.page(&id)) {
            link.pages_changed(vec![crate::watcher::GraphChange {
                path,
                name: read.doc.name,
                kind: read.doc.kind,
                created: true,
                removed: false,
            }]);
        }
        Ok(())
    })
    .await
}

#[tauri::command]
pub(crate) async fn fast_sync_save_config(connection: Connection, app: tauri::AppHandle, ctx: GraphContext<'_>) -> Result<bool, String> {
    let slot = slot_for_context(&ctx)?;
    off_ui(move || config::save(&app, &slot.root_key, Fns::new(connection)?.connection)).await
}

#[tauri::command]
pub(crate) async fn fast_sync_load_config(app: tauri::AppHandle, ctx: GraphContext<'_>) -> Result<Option<Connection>, String> {
    let slot = slot_for_context(&ctx)?;
    off_ui(move || config::load(&app, &slot.root_key)).await
}

#[tauri::command]
pub(crate) async fn fast_sync_forget_config(app: tauri::AppHandle, ctx: GraphContext<'_>) -> Result<(), String> {
    let slot = slot_for_context(&ctx)?;
    off_ui(move || config::forget(&app, &slot.root_key)).await
}

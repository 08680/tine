//! Graph mutation is deliberately limited to no-replace import through the
//! existing host. No direct filesystem APIs.
use super::protocol;
use tine_store::{Content, EditKind, FileId, Input, PageHost, PageId, Store};

pub(super) fn import_missing(
    store: &Store,
    host: &PageHost,
    path: &str,
    bytes: Vec<u8>,
) -> Result<(), String> {
    if !protocol::safe_path(path) {
        return Err("Unsupported path".into());
    }
    let id = PageId::from(path);
    let local = host
        .read(&id)
        .map_err(|_| "Could not safely read local page")?;
    if local.bytes.is_some() || local.revision.is_some() {
        return Err("Local page is present or open; no overwrite allowed.".into());
    }
    let mut plan = store.page_plan(Some(EditKind::CreatePage));
    plan.create(&FileId::from(path.to_owned()), Content::Bytes(bytes));
    let mut op = plan.plan().map_err(|_| "Local page creation was refused")?;
    op.policy = Input::Refuse;
    host.apply(op).map_err(|_| {
        "Import refused or publication uncertain; inspect again before retrying".into()
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    #[test]
    fn imports_missing_and_refuses_overwrite() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("graph");
        let app = tmp.path().join("app");
        std::fs::create_dir_all(root.join("pages")).unwrap();
        std::fs::create_dir_all(root.join("logseq")).unwrap();
        std::fs::create_dir_all(&app).unwrap();
        std::fs::write(root.join("pages/existing.md"), "- local\n").unwrap();
        let store = Arc::new(Store::open(&root, Default::default()).unwrap().0);
        store.whole_graph().unwrap();
        let host = PageHost::start_for_tests(&store, &app).unwrap();
        assert!(import_missing(&store, &host, "pages/new.md", b"- remote\n".to_vec()).is_ok());
        assert_eq!(
            std::fs::read(root.join("pages/new.md")).unwrap(),
            b"- remote\n"
        );
        assert!(import_missing(
            &store,
            &host,
            "pages/existing.md",
            b"- overwrite\n".to_vec()
        )
        .is_err());
        assert!(import_missing(&store, &host, "pages/new.md", b"- overwrite\n".to_vec()).is_err());
        assert!(import_missing(&store, &host, "../escape.md", b"- bad\n".to_vec()).is_err());
        assert_eq!(
            std::fs::read(root.join("pages/existing.md")).unwrap(),
            b"- local\n"
        );
        assert!(!tmp.path().join("escape.md").exists());
        // Dropping the host stops its driver through the normal binding lifecycle.
    }
}

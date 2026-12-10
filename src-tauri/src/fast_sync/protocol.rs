//! Portable FNS protocol primitives. No disk, network or clock access.
pub(crate) fn hash32(text: &str) -> String {
    text.encode_utf16()
        .fold(0i32, |h, u| h.wrapping_mul(31).wrapping_add(i32::from(u)))
        .to_string()
}

/// Conservative portable Markdown paths only. Reject private directories,
/// Windows alternate streams/reserved names, and ambiguous path spellings.
pub(crate) fn safe_path(path: &str) -> bool {
    if path.len() > 1024 || !path.to_ascii_lowercase().ends_with(".md") {
        return false;
    }
    path.split('/').all(|part| {
        let stem = part
            .split('.')
            .next()
            .unwrap_or_default()
            .to_ascii_uppercase();
        !part.is_empty()
            && !part.starts_with('.')
            && !part.starts_with(' ')
            && !part.ends_with([' ', '.'])
            && part.len() <= 255
            && !part
                .chars()
                .any(|c| c.is_control() || "\\:*?\"<>|".contains(c))
            && !matches!(
                stem.as_str(),
                "CON"
                    | "PRN"
                    | "AUX"
                    | "NUL"
                    | "COM1"
                    | "COM2"
                    | "COM3"
                    | "COM4"
                    | "COM5"
                    | "COM6"
                    | "COM7"
                    | "COM8"
                    | "COM9"
                    | "LPT1"
                    | "LPT2"
                    | "LPT3"
                    | "LPT4"
                    | "LPT5"
                    | "LPT6"
                    | "LPT7"
                    | "LPT8"
                    | "LPT9"
            )
            && !matches!(
                part.to_ascii_lowercase().as_str(),
                "logseq" | "tine" | "assets" | "node_modules"
            )
    })
}

/// Absence of a baseline is not evidence that one side is newer. Compare
/// full bytes, not the server's collision-prone 32-bit hash.
pub(crate) fn classify(
    local: Option<&[u8]>,
    remote: Option<&[u8]>,
    base: Option<&[u8]>,
) -> &'static str {
    if local == remote {
        return "identical";
    }
    match (local, remote, base) {
        (None, Some(_), None) => "remote-only",
        (Some(_), None, None) => "local-only",
        (Some(l), Some(r), Some(b)) if l == b && r != b => "download",
        (Some(l), Some(r), Some(b)) if r == b && l != b => "upload",
        // Deletion is a separate explicit operation, never inferred here.
        _ => "conflict",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn server_vectors() {
        for (s, h) in [
            ("Hello", "69609650"),
            ("你好", "652829"),
            ("Fast Note Sync 🚀", "475362430"),
            ("", "0"),
        ] {
            assert_eq!(hash32(s), h);
        }
    }
    #[test]
    fn collisions_not_equality() {
        assert_eq!(hash32("Aa"), hash32("BB"));
        assert_eq!(classify(Some(b"Aa"), Some(b"BB"), None), "conflict");
    }
    #[test]
    fn checks_paths() {
        for p in [
            "pages/你好.md",
            "journals/2026_12_10.md",
            "Note.md",
            "nested/a b.MD",
        ] {
            assert!(safe_path(p), "{p}");
        }
        for p in [
            "../a.md",
            "/a.md",
            "a//b.md",
            "a\\b.md",
            "C:/a.md",
            ".git/a.md",
            "logseq/a.md",
            "assets/a.md",
            "a/NUL.md",
            "a/.. /b.md",
            "a.md:stream",
            "a.org",
        ] {
            assert!(!safe_path(p), "{p}");
        }
    }
    #[test]
    fn baseline_and_deletions() {
        assert_eq!(classify(Some(b"a"), Some(b"b"), Some(b"a")), "download");
        assert_eq!(classify(Some(b"a"), Some(b"b"), Some(b"b")), "upload");
        assert_eq!(classify(Some(b"a"), Some(b"b"), None), "conflict");
        assert_eq!(classify(None, Some(b"b"), Some(b"a")), "conflict");
        assert_eq!(classify(Some(b"a"), None, Some(b"a")), "conflict");
        assert_eq!(classify(None, Some(b"b"), None), "remote-only");
        assert_eq!(classify(Some(b"a"), Some(b"a"), None), "identical");
    }
}

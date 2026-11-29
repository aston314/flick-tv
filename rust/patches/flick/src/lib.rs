//! Flick Rust modules used by the local Android TV player.
//!
//! The desktop UI, link downloader and remote-library modules are intentionally
//! outside this product adapter. Torrent and subtitle logic stay aligned with
//! upstream Flick.

pub mod library;
pub mod subtitles;
pub mod torrent;

/// Keep downloaded subtitle names confined to one safe file component.
pub fn safe_file_name(name: &str) -> Option<String> {
    let base = name.rsplit(['/', '\\']).next().unwrap_or_default();
    let cleaned = base
        .chars()
        .map(|c| {
            if c.is_control() || r#"<>:"/\\|?*"#.contains(c) {
                '_'
            } else {
                c
            }
        })
        .collect::<String>();
    let cleaned = cleaned
        .trim()
        .trim_start_matches('.')
        .trim_end_matches(['.', ' '])
        .trim();
    if cleaned.is_empty() {
        return None;
    }
    let device = cleaned
        .split('.')
        .next()
        .unwrap_or_default()
        .trim_end()
        .to_ascii_uppercase();
    let reserved = matches!(device.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (device.len() == 4
            && (device.starts_with("COM") || device.starts_with("LPT"))
            && device.as_bytes()[3].is_ascii_digit()
            && device.as_bytes()[3] != b'0');
    if reserved {
        return None;
    }
    let mut end = cleaned.len().min(180);
    while !cleaned.is_char_boundary(end) {
        end -= 1;
    }
    Some(cleaned[..end].to_owned())
}

#[cfg(test)]
mod tests {
    #[test]
    fn safe_file_name_rejects_paths_and_reserved_names() {
        assert_eq!(
            super::safe_file_name("../../字幕.srt").as_deref(),
            Some("字幕.srt")
        );
        assert_eq!(super::safe_file_name("CON.txt"), None);
        assert_eq!(super::safe_file_name("..."), None);
    }
}

//! Removes personal data from text before the text goes to a log.

use std::path::Path;

/// Replaces the user's home folder in `text` with `~`.
///
/// The home folder path contains the user name, which is personal data.
// shortcut: exact, case-sensitive match only. Add patterns for credentials when providers exist.
#[must_use]
pub fn redact_home(text: &str, home: Option<&Path>) -> String {
    let Some(home) = home.and_then(Path::to_str).filter(|h| !h.is_empty()) else {
        return text.to_owned();
    };
    let mut result = text.replace(home, "~");
    let alternate = if home.contains('\\') {
        home.replace('\\', "/")
    } else {
        home.replace('/', "\\")
    };
    if alternate != home {
        result = result.replace(&alternate, "~");
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn replaces_home_with_both_separators() {
        let home = Path::new(r"C:\Users\ana");
        let text = r"C:\Users\ana\data.csv and C:/Users/ana/x.db";
        assert_eq!(redact_home(text, Some(home)), r"~\data.csv and ~/x.db");
    }

    #[test]
    fn keeps_text_without_home() {
        assert_eq!(redact_home("no path", None), "no path");
        assert_eq!(redact_home("a/b", Some(Path::new(""))), "a/b");
    }
}

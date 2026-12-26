//! Hides personal data (`professional-evolution.md`, stage 16).

use datara_domain::dataset::catalog::{CODE_CHARS, CODE_MARK};
use sha2::{Digest, Sha256};

/// 32 characters without the ones that look equal.
const ALPHABET: &[u8; 32] = b"abcdefghijkmnpqrstuvwxyz23456789";

/// The number of characters that stay at the end of a long text.
const VISIBLE: usize = 4;

/// The code of a value. Without the key, nobody can try values to find the one of a code. Spaces at
/// the ends and the case do not change the code, because two tables can write one value in two ways.
pub(super) fn code(key: &str, value: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(key.as_bytes());
    // The separator keeps the end of the key apart from the start of the value.
    hasher.update([0]);
    hasher.update(value.trim().to_lowercase().as_bytes());
    let digest = hasher.finalize();
    // Each character has 5 bits of its own byte: 60 bits, so 1 000 000 values have no equal codes.
    std::iter::once(CODE_MARK)
        .chain(
            digest
                .iter()
                .take(CODE_CHARS - 1)
                .map(|b| char::from(ALPHABET[usize::from(b % 32)])),
        )
        .collect()
}

/// A text with asterisks. Its length does not tell the length of the value.
pub(super) fn partial(value: &str) -> String {
    let value = value.trim();
    if let Some((user, host)) = value.split_once('@') {
        let first: String = user.chars().take(1).collect();
        return format!("{first}***@{host}");
    }
    let chars: Vec<char> = value.chars().collect();
    // A short text would show too much of its value.
    if chars.len() < VISIBLE * 2 {
        return "***".to_owned();
    }
    let last: String = chars[chars.len() - VISIBLE..].iter().collect();
    format!("***{last}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn equal_values_have_equal_codes_and_the_key_changes_them() {
        let ana = code("key", "Ana Ruiz");
        assert_eq!(ana.len(), CODE_CHARS);
        assert_eq!(ana, code("key", " ANA RUIZ "));
        assert_ne!(ana, code("other", "Ana Ruiz"));
        assert_ne!(ana, code("key", "Ana Ruis"));
        assert_ne!(code("ab", "c"), code("a", "bc"));
    }

    #[test]
    fn asterisks_hide_the_most_of_a_value() {
        let cases = [
            ("ana.ruiz@example.com", "a***@example.com"),
            ("3001234567", "***4567"),
            ("1234567", "***"),
            ("Ñuñoa José", "***José"),
            ("", "***"),
        ];
        for (value, hidden) in cases {
            assert_eq!(partial(value), hidden);
        }
    }
}

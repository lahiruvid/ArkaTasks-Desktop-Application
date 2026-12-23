//! Reads the `Beds type` column, for example "2 matrimoniali + 1 singolo". Only a text that
//! is understood completely counts: a wrong number of beds is worse than none.

use serde::Serialize;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
pub struct Beds {
    pub single: u8,
    pub double: u8,
}

const DOUBLE: [&str; 7] = [
    "double",
    "doubles",
    "doppio",
    "matrimoniale",
    "matrimoniali",
    "queen",
    "king",
];
const SINGLE: [&str; 5] = ["single", "singles", "singolo", "singoli", "singola"];
/// One "twin" is two single beds.
const TWIN: [&str; 1] = ["twin"];
/// Words that say nothing about the kind or the number of beds.
const FILLER: [&str; 6] = ["bed", "beds", "letto", "letti", "x", "size"];
const MOST_BEDS: u8 = 20;

/// `None` when any part of the text is not clear.
pub fn read_beds(text: &str) -> Option<Beds> {
    let text = text.to_lowercase();
    let mut beds = Beds::default();
    for part in text
        .split(['+', ',', '/', '&'])
        .flat_map(|part| part.split(" e "))
        .flat_map(|part| part.split(" and "))
    {
        let part = read_part(part)?;
        beds.single = beds.single.checked_add(part.single)?;
        beds.double = beds.double.checked_add(part.double)?;
    }
    let total = beds.single.checked_add(beds.double)?;
    (1..=MOST_BEDS).contains(&total).then_some(beds)
}

/// One kind of bed with at most one number, such as "2 x single beds".
fn read_part(text: &str) -> Option<Beds> {
    let mut count = None;
    let mut kind = None;
    for word in split_words(text) {
        if FILLER.contains(&word) {
            continue;
        }
        if let Ok(number) = word.parse::<u8>() {
            if count.replace(number).is_some() {
                return None;
            }
        } else {
            let one = if DOUBLE.contains(&word) {
                Beds {
                    single: 0,
                    double: 1,
                }
            } else if SINGLE.contains(&word) {
                Beds {
                    single: 1,
                    double: 0,
                }
            } else if TWIN.contains(&word) {
                Beds {
                    single: 2,
                    double: 0,
                }
            } else {
                return None;
            };
            if kind.replace(one).is_some() {
                return None;
            }
        }
    }
    let (kind, count) = (kind?, count.unwrap_or(1));
    Some(Beds {
        single: kind.single.checked_mul(count)?,
        double: kind.double.checked_mul(count)?,
    })
}

/// Splits at spaces and between a number and a letter: "2x single" is "2", "x", "single".
fn split_words(text: &str) -> Vec<&str> {
    let mut words = Vec::new();
    for word in text.split_whitespace() {
        let digits = word.len() - word.trim_start_matches(|c: char| c.is_ascii_digit()).len();
        let (number, rest) = word.split_at(digits);
        words.extend([number, rest].into_iter().filter(|part| !part.is_empty()));
    }
    words
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_clear_texts() {
        for (text, single, double) in [
            ("1 double", 0, 1),
            ("2 Double beds + 1 Single", 1, 2),
            ("Matrimoniale", 0, 1),
            ("2 letti matrimoniali e 1 letto singolo", 1, 2),
            ("2x single, 1x double", 2, 1),
            ("twin", 2, 0),
            ("1 king size", 0, 1),
        ] {
            assert_eq!(read_beds(text), Some(Beds { single, double }), "{text}");
        }
    }

    #[test]
    fn sets_nothing_when_a_part_is_not_clear() {
        for text in [
            "",
            "3",
            "sofa bed",
            "1 double + cot",
            "2 3 double",
            "double single",
            "1 double or 2 single",
            "0 double",
            "99 double",
            "300 double",
            "matrimoniale?",
        ] {
            assert_eq!(read_beds(text), None, "{text}");
        }
    }
}

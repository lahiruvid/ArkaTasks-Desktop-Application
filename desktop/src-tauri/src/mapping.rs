//! Turns a Krossbooking place into the row that is saved in Supabase. Pure functions.

use std::collections::HashSet;

use serde::Serialize;
use serde_json::json;

use crate::krossbooking::{KbError, KbProperty};

/// More beds than this in one apartment is a mistake in the data, not a place.
const MAX_BEDS: u32 = 50;

/// One element of `p_rows` of `public.kb_apply_sync`.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PlaceRow {
    pub external_id: String,
    pub name: String,
    pub single_beds: u32,
    pub double_beds: u32,
    pub size_hint: Option<String>,
    /// Only the fields used above. Never guest or personal data.
    pub raw: serde_json::Value,
}

/// Maps a whole pull. One place without an id or name, or the same place twice, fails all
/// of it: a half-read list would archive the places that are missing from it.
pub fn map_properties(properties: &[KbProperty]) -> Result<Vec<PlaceRow>, KbError> {
    let mut seen = HashSet::new();
    properties
        .iter()
        .map(|property| {
            let row = map_property(property)?;
            if !seen.insert(row.external_id.clone()) {
                return Err(KbError::BadPlaces("the same place came twice"));
            }
            Ok(row)
        })
        .collect()
}

pub fn map_property(property: &KbProperty) -> Result<PlaceRow, KbError> {
    let external_id = property.id.trim();
    if external_id.is_empty() {
        return Err(KbError::BadPlaces("a place has no ID"));
    }
    let name = one_line(&property.name);
    if name.is_empty() {
        return Err(KbError::BadPlaces("a place has no name"));
    }
    let mut single_beds = 0u32;
    let mut double_beds = 0u32;
    for bed in &property.beds {
        match bed_kind(&bed.kind) {
            BedKind::Single => single_beds = single_beds.saturating_add(bed.count),
            BedKind::Bunk => {
                single_beds = single_beds.saturating_add(bed.count.saturating_mul(2));
            }
            BedKind::Double => double_beds = double_beds.saturating_add(bed.count),
            // Sofa beds and cots stay visible in `raw`; the owner counts them by hand.
            BedKind::Other => {}
        }
    }
    if single_beds > MAX_BEDS || double_beds > MAX_BEDS {
        return Err(KbError::BadPlaces("a place has an impossible bed count"));
    }
    let size_hint = property
        .size
        .as_deref()
        .map(one_line)
        .filter(|size| !size.is_empty());
    let beds: Vec<_> = property
        .beds
        .iter()
        .map(|bed| json!({ "kind": bed.kind, "count": bed.count }))
        .collect();
    Ok(PlaceRow {
        external_id: external_id.to_owned(),
        raw: json!({ "name": name, "beds": beds, "size": size_hint }),
        name,
        single_beds,
        double_beds,
        size_hint,
    })
}

#[derive(Debug, PartialEq, Eq)]
enum BedKind {
    Single,
    Double,
    Bunk,
    Other,
}

/// English and Italian bed names.
fn bed_kind(kind: &str) -> BedKind {
    let kind = kind.to_lowercase();
    let has = |words: &[&str]| words.iter().any(|word| kind.contains(word));
    if has(&["sofa", "divano", "cot", "crib", "culla"]) {
        BedKind::Other
    } else if has(&["bunk", "castello"]) {
        BedKind::Bunk
    } else if has(&["double", "queen", "king", "matrimonial", "francese"]) {
        BedKind::Double
    } else if has(&["single", "twin", "singol"]) {
        BedKind::Single
    } else {
        BedKind::Other
    }
}

fn one_line(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::krossbooking::KbBed;

    fn place(id: &str, name: &str, beds: &[(&str, u32)]) -> KbProperty {
        KbProperty {
            id: id.into(),
            name: name.into(),
            beds: beds
                .iter()
                .map(|(kind, count)| KbBed {
                    kind: (*kind).into(),
                    count: *count,
                })
                .collect(),
            size: None,
        }
    }

    #[test]
    fn maps_name_and_bed_counts() {
        let mut property = place(
            " 42 ",
            "  Casa \n Aurora ",
            &[("Single bed", 1), ("Queen", 1), ("Letto matrimoniale", 1)],
        );
        property.size = Some(" Bilocale ".into());
        let row = map_property(&property).unwrap();
        assert_eq!(row.external_id, "42");
        assert_eq!(row.name, "Casa Aurora");
        assert_eq!((row.single_beds, row.double_beds), (1, 2));
        assert_eq!(row.size_hint.as_deref(), Some("Bilocale"));
    }

    #[test]
    fn knows_english_and_italian_bed_names() {
        for (name, kind) in [
            ("single", BedKind::Single),
            ("Twin bed", BedKind::Single),
            ("Letto singolo", BedKind::Single),
            ("King size", BedKind::Double),
            ("Letto alla francese", BedKind::Double),
            ("Letto a castello", BedKind::Bunk),
            ("Double sofa bed", BedKind::Other),
            ("Divano letto matrimoniale", BedKind::Other),
            ("Hammock", BedKind::Other),
        ] {
            assert_eq!(bed_kind(name), kind, "{name}");
        }
    }

    #[test]
    fn a_bunk_bed_is_two_single_beds() {
        let row = map_property(&place("1", "A", &[("Bunk bed", 2), ("Single", 1)])).unwrap();
        assert_eq!(row.single_beds, 5);
    }

    #[test]
    fn unknown_beds_are_not_counted_but_stay_visible() {
        let row = map_property(&place("1", "A", &[("Sofa bed", 1)])).unwrap();
        assert_eq!((row.single_beds, row.double_beds), (0, 0));
        assert_eq!(row.raw["beds"][0]["kind"], "Sofa bed");
    }

    #[test]
    fn bad_data_fails_the_whole_pull() {
        let good = place("1", "A", &[]);
        for bad in [
            place(" ", "B", &[]),
            place("2", "  ", &[]),
            place("1", "Again", &[]),
            place("3", "Hotel", &[("single", 4_000_000_000)]),
        ] {
            assert!(map_properties(&[good.clone(), bad]).is_err());
        }
        assert_eq!(map_properties(&[good]).unwrap().len(), 1);
        assert!(map_properties(&[]).unwrap().is_empty());
    }
}

//! Finds the tables in a sheet or in a text file that also has titles, notes, totals and empty
//! rows (spec 11.21).
//!
//! The method first cuts the cells at the empty rows and at the empty columns. Then it removes
//! from each block the rows that are not data: the title above the names and the totals and notes
//! below the data. The user sees the result and can change it.

use datara_domain::import::Area;

/// The kind of a cell. The names of a table are text and most tables have some values.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Kind {
    Empty,
    Text,
    /// A whole number from 1900 to 2100. It can be the name of a column.
    Year,
    Value,
}

/// The maximum number of tables in the result.
const MAX_TABLES: usize = 20;

/// The maximum number of empty rows inside one table.
const MAX_GAP: usize = 2;

/// The words that start a row of totals.
const TOTALS: [&str; 9] = [
    "total",
    "totals",
    "totales",
    "subtotal",
    "subtotales",
    "sub-total",
    "gran total",
    "grand total",
    "suma",
];

/// The cells of a file, row by row.
pub(crate) struct Grid<'a> {
    pub width: usize,
    pub kinds: Vec<Kind>,
    /// The text of the cell at a row and a column.
    pub text: Box<dyn Fn(usize, usize) -> Option<String> + 'a>,
}

/// A part of the grid. All limits are inside the part.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Block {
    top: usize,
    bottom: usize,
    left: usize,
    right: usize,
}

struct Found {
    block: Block,
    header_rows: usize,
}

impl Grid<'_> {
    fn height(&self) -> usize {
        self.kinds.len().checked_div(self.width).unwrap_or(0)
    }

    fn row(&self, row: usize, block: &Block) -> &[Kind] {
        &self.kinds[row * self.width + block.left..=row * self.width + block.right]
    }

    fn filled(&self, row: usize, block: &Block) -> usize {
        self.row(row, block)
            .iter()
            .filter(|k| **k != Kind::Empty)
            .count()
    }

    fn kind(&self, row: usize, column: usize) -> Kind {
        self.kinds[row * self.width + column]
    }

    /// The block without the empty rows and columns at its sides. `None` if it has no cells.
    fn trim(&self, block: Block) -> Option<Block> {
        let mut used = vec![false; block.right - block.left + 1];
        let (mut top, mut bottom) = (None, 0);
        for row in block.top..=block.bottom {
            for (index, kind) in self.row(row, &block).iter().enumerate() {
                if *kind != Kind::Empty {
                    used[index] = true;
                    top.get_or_insert(row);
                    bottom = row;
                }
            }
        }
        Some(Block {
            top: top?,
            bottom,
            left: block.left + used.iter().position(|u| *u)?,
            right: block.left + used.iter().rposition(|u| *u)?,
        })
    }

    /// Cuts a block at its empty rows and columns until no part has one.
    fn cut(&self, block: Block, parts: &mut Vec<Block>) {
        let Some(block) = self.trim(block) else {
            return;
        };
        let mut bands: Vec<Block> = Vec::new();
        for row in block.top..=block.bottom {
            if self.filled(row, &block) == 0 {
                continue;
            }
            match bands.last_mut() {
                Some(band) if band.bottom + 1 == row => band.bottom = row,
                Some(band) if self.continues(band, row, &block) => band.bottom = row,
                _ => bands.push(Block {
                    top: row,
                    bottom: row,
                    ..block
                }),
            }
        }
        if bands.len() > 1 {
            for band in bands {
                self.cut(band, parts);
            }
            return;
        }
        let empty = |column: usize| {
            (block.top..=block.bottom).all(|row| self.kind(row, column) == Kind::Empty)
        };
        match (block.left..=block.right).find(|c| empty(*c)) {
            Some(column) => {
                self.cut(
                    Block {
                        right: column - 1,
                        ..block
                    },
                    parts,
                );
                self.cut(
                    Block {
                        left: column + 1,
                        ..block
                    },
                    parts,
                );
            }
            None => parts.push(block),
        }
    }

    /// Tells if a row after some empty rows is more data of the table above: it has values in the
    /// same columns. The names of a new table are text.
    fn continues(&self, band: &Block, row: usize, block: &Block) -> bool {
        if row - band.bottom - 1 > MAX_GAP {
            return false;
        }
        let (above, below) = (self.row(band.bottom, block), self.row(row, block));
        let is_value = |k: &Kind| matches!(k, Kind::Value | Kind::Year);
        let same = above
            .iter()
            .zip(below)
            .any(|(a, b)| is_value(a) && is_value(b));
        let outside = above
            .iter()
            .zip(below)
            .filter(|(a, b)| **a == Kind::Empty && **b != Kind::Empty)
            .count();
        same && outside * 2 < self.filled(row, block)
    }

    /// The table of a block, without the titles above it and the totals and notes below it.
    fn table(&self, block: Block) -> Option<Found> {
        let mut counts: Vec<usize> = (block.top..=block.bottom)
            .map(|row| self.filled(row, &block))
            .collect();
        let filled = counts.clone();
        counts.sort_unstable();
        // Some titles above a short table must not hide its usual number of cells.
        let usual = counts[(counts.len() - 1) * 3 / 4];
        if usual < 2 {
            return None;
        }
        let first = filled.iter().position(|n| *n >= 2 && n * 2 > usual)?;
        let mut top = block.top + first;
        let mut bottom = block.bottom;
        while bottom > top && self.is_footer(bottom, &block, usual) {
            bottom -= 1;
        }
        let mut header_rows = usize::from(self.is_header(top, bottom, &block));
        if header_rows == 1 {
            // A group name above some names, for example `2025` above `Sales` and `Units`.
            if top > block.top && self.is_group(top - 1, &block) {
                top -= 1;
                header_rows = 2;
            } else if self.has_second_header(top, bottom, &block) {
                header_rows = 2;
            }
        }
        let block = self.trim(Block {
            top,
            bottom,
            ..block
        })?;
        (block.bottom - block.top + 1 > header_rows && block.right > block.left)
            .then_some(Found { block, header_rows })
    }

    /// Tells if a row below the data is a total or a note.
    fn is_footer(&self, row: usize, block: &Block, usual: usize) -> bool {
        let filled = self.filled(row, block);
        if filled == 0 || filled * 2 < usual {
            return true;
        }
        let Some(column) = (block.left..=block.right).find(|c| self.kind(row, *c) != Kind::Empty)
        else {
            return true;
        };
        let text = (self.text)(row, column).unwrap_or_default();
        is_total(&text) || (filled == 1 && self.kind(row, column) == Kind::Text && is_note(&text))
    }

    /// Tells if a row holds the names of the columns: each cell is text, or a year above other
    /// values. A table with only text also has names in its first row.
    fn is_header(&self, row: usize, bottom: usize, block: &Block) -> bool {
        (block.left..=block.right).all(|column| match self.kind(row, column) {
            Kind::Empty | Kind::Text => true,
            Kind::Value => false,
            Kind::Year => {
                row < bottom
                    && (row + 1..=bottom.min(row + 20)).any(|r| self.kind(r, column) == Kind::Value)
            }
        })
    }

    /// Tells if a row above the names holds the names of groups of columns.
    fn is_group(&self, row: usize, block: &Block) -> bool {
        self.filled(row, block) >= 2
            && self.row(row, block).iter().all(|k| *k != Kind::Value)
            // A title starts at the first column. A group name starts after the first name.
            && self.kind(row, block.left) == Kind::Empty
    }

    /// Tells if the row below the names has more names: the names have empty cells, and the next
    /// row has only text above values.
    fn has_second_header(&self, row: usize, bottom: usize, block: &Block) -> bool {
        row + 2 <= bottom
            && self.row(row, block).contains(&Kind::Empty)
            && self
                .row(row + 1, block)
                .iter()
                .all(|k| matches!(k, Kind::Empty | Kind::Text))
            && (block.left..=block.right).any(|column| {
                self.kind(row + 1, column) == Kind::Text
                    && self.kind(row + 2, column) == Kind::Value
            })
    }

    /// Changes the limits of a table to an area. A side without more cells stays open.
    fn area(&self, found: &Found) -> Area {
        let Block {
            top,
            bottom,
            left,
            right,
        } = found.block;
        let below = (bottom + 1..self.height()).any(|row| {
            self.row(row, &found.block)
                .iter()
                .any(|k| *k != Kind::Empty)
        });
        let beside = right + 1 < self.width
            && (0..self.height()).any(|row| {
                self.kinds[row * self.width + right + 1..(row + 1) * self.width]
                    .iter()
                    .any(|k| *k != Kind::Empty)
            });
        let number = |index: usize| u32::try_from(index + 1).unwrap_or(u32::MAX);
        Area {
            first_row: number(top),
            last_row: below.then(|| number(bottom)),
            first_column: number(left),
            last_column: beside.then(|| number(right)),
            header_rows: u32::try_from(found.header_rows).unwrap_or(0),
        }
    }

    /// Finds the tables, the largest first. The empty cells at the start of the grid count, so the
    /// positions are the positions in the file.
    pub(crate) fn tables(&self) -> Vec<Area> {
        if self.width == 0 || self.height() == 0 {
            return Vec::new();
        }
        let all = Block {
            top: 0,
            bottom: self.height() - 1,
            left: 0,
            right: self.width - 1,
        };
        let mut parts = Vec::new();
        self.cut(all, &mut parts);
        let mut found: Vec<Found> = parts.iter().filter_map(|b| self.table(*b)).collect();
        let size = |b: &Block| (b.bottom - b.top + 1) * (b.right - b.left + 1);
        if found.is_empty() {
            // A list has one column.
            found.extend(
                parts
                    .iter()
                    .max_by_key(|b| size(b))
                    .filter(|b| b.bottom > b.top)
                    .map(|b| Found {
                        block: *b,
                        header_rows: usize::from(self.is_header(b.top, b.bottom, b)),
                    }),
            );
        }
        found.sort_by_key(|f| std::cmp::Reverse(size(&f.block)));
        found.truncate(MAX_TABLES);
        found.iter().map(|f| self.area(f)).collect()
    }
}

/// Tells if the only table starts at the first cell of the file, has one row of names and has no
/// other cells after it.
pub(crate) fn is_clean(tables: &[Area], first_row: u32, first_column: u32) -> bool {
    tables
        == [Area {
            first_row,
            last_row: None,
            first_column,
            last_column: None,
            header_rows: 1,
        }]
}

/// Tells if the text starts with a word for a total, for example `Total 2025`.
pub(crate) fn is_total(text: &str) -> bool {
    let text = text.trim().to_lowercase();
    TOTALS.iter().any(|word| {
        text.strip_prefix(word)
            .is_some_and(|rest| !rest.starts_with(char::is_alphanumeric))
    })
}

fn is_note(text: &str) -> bool {
    let text = text.trim().to_lowercase();
    let starts = ["*", "(", "nota", "note", "fuente", "source"];
    text.chars().count() > 40 || starts.iter().any(|s| text.starts_with(s))
}

/// The kind of a text cell of a file. A date, a number with a symbol and a time are values.
pub(crate) fn text_kind(text: &str) -> Kind {
    let text = text.trim();
    if text.is_empty() {
        Kind::Empty
    } else if !text.contains(|c: char| c.is_ascii_digit()) || text.contains(char::is_alphabetic) {
        Kind::Text
    } else if text.len() == 4 && text.parse().is_ok_and(is_year) {
        Kind::Year
    } else {
        Kind::Value
    }
}

pub(crate) fn is_year(value: i64) -> bool {
    (1900..=2100).contains(&value)
}

/// The names of the columns from the rows of names. A group name goes to each column until the
/// next group name. A column without a name gets `column_1`, `column_2`…, and an equal name gets
/// a number, because a table needs unique names.
pub(crate) fn names(header: &[Vec<Option<String>>], width: usize) -> Vec<String> {
    let mut parts: Vec<Vec<String>> = vec![Vec::new(); width];
    for (index, row) in header.iter().enumerate() {
        let is_last = index + 1 == header.len();
        let mut group = String::new();
        for (column, part) in parts.iter_mut().enumerate() {
            let text = row.get(column).cloned().flatten().unwrap_or_default();
            let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
            if !text.is_empty() || is_last {
                group = text;
            }
            if !group.is_empty() {
                part.push(group.clone());
            }
        }
    }
    let mut names: Vec<String> = Vec::with_capacity(width);
    for (index, part) in parts.into_iter().enumerate() {
        let text = if part.is_empty() {
            format!("column_{}", index + 1)
        } else {
            part.join(" ")
        };
        let mut name = text.clone();
        let mut suffix = 2;
        while names.contains(&name) {
            name = format!("{text}_{suffix}");
            suffix += 1;
        }
        names.push(name);
    }
    names
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tables(rows: &[&str]) -> Vec<Area> {
        let cells: Vec<Vec<&str>> = rows.iter().map(|r| r.split('|').collect()).collect();
        let width = cells.iter().map(Vec::len).max().unwrap_or(0);
        let text = |row: usize, column: usize| {
            let text = cells[row].get(column).copied().unwrap_or_default().trim();
            (!text.is_empty()).then(|| text.to_owned())
        };
        let kinds = (0..cells.len())
            .flat_map(|r| (0..width).map(move |c| (r, c)))
            .map(|(r, c)| text_kind(&text(r, c).unwrap_or_default()))
            .collect();
        Grid {
            width,
            kinds,
            text: Box::new(text),
        }
        .tables()
    }

    fn area(rows: (u32, Option<u32>), columns: (u32, Option<u32>), header_rows: u32) -> Area {
        Area {
            first_row: rows.0,
            last_row: rows.1,
            first_column: columns.0,
            last_column: columns.1,
            header_rows,
        }
    }

    #[test]
    fn a_clean_table_is_open_at_the_end() {
        assert_eq!(
            tables(&["city|sales", "Cali|10", "Bogotá|20"]),
            [area((1, None), (1, None), 1)]
        );
        assert_eq!(
            tables(&["Ana|10", "Luis|20"]),
            [area((1, None), (1, None), 0)]
        );
    }

    #[test]
    fn titles_totals_and_notes_are_not_data() {
        let found = tables(&[
            "Sales report 2025||",
            "Prepared by the finance team||",
            "||",
            "City|Day|Sales",
            "Cali|2025-01-01|10",
            "Bogotá|2025-01-02|20",
            "Total||30",
            "Source: the finance system||",
        ]);
        assert_eq!(found, [area((4, Some(6)), (1, None), 1)]);
    }

    #[test]
    fn a_title_without_an_empty_row_is_not_data() {
        let found = tables(&["Report|||", "City|Day|Sales|Units", "Cali|1/1/2025|10|1"]);
        assert_eq!(found, [area((2, None), (1, None), 1)]);
    }

    #[test]
    fn tables_side_by_side_and_one_below_are_different_tables() {
        let found = tables(&[
            "city|sales||product|price|cost",
            "Cali|10||Pen|1|2",
            "Bogotá|20||Ink|3|4",
            "Tunja|20||Cap|3|4",
            "|||||",
            "shop|staff||||",
            "North|4||||",
        ]);
        assert_eq!(
            found,
            [
                area((1, None), (4, None), 1),
                area((1, Some(4)), (1, Some(2)), 1),
                area((6, None), (1, Some(2)), 1),
            ]
        );
    }

    #[test]
    fn an_empty_row_inside_the_data_does_not_cut_the_table() {
        let found = tables(&["city|sales", "Cali|10", "|", "Bogotá|20", "Tunja|5"]);
        assert_eq!(found, [area((1, None), (1, None), 1)]);
    }

    #[test]
    fn two_rows_of_names_make_one_name() {
        let found = tables(&[
            "|2024||2025|",
            "Region|Sales|Units|Sales|Units",
            "North|10.5|1|20.5|2",
        ]);
        assert_eq!(found, [area((1, None), (1, None), 2)]);
        let found = tables(&[
            "Region|2024||2025|",
            "|Sales|Units|Sales|Units",
            "North|10.5|1|20.5|2",
        ]);
        assert_eq!(found, [area((1, None), (1, None), 2)]);
        let row = |cells: &[&str]| -> Vec<Option<String>> {
            cells
                .iter()
                .map(|c| (!c.is_empty()).then(|| (*c).to_owned()))
                .collect()
        };
        assert_eq!(
            names(
                &[
                    row(&["", "2024", "", "2025", ""]),
                    row(&["Region", "Sales", "Units", "Sales", "Sales"])
                ],
                6
            ),
            [
                "Region",
                "2024 Sales",
                "2024 Units",
                "2025 Sales",
                "2025 Sales_2",
                "2025"
            ]
        );
        assert_eq!(
            names(&[row(&[" a ", "", "a"])], 3),
            ["a", "column_2", "a_2"]
        );
    }

    #[test]
    fn years_can_be_names_and_a_list_has_one_column() {
        let found = tables(&["Country|2023|2024", "Chile|1.5|2.5", "Peru|3.5|4.5"]);
        assert_eq!(found, [area((1, None), (1, None), 1)]);
        assert_eq!(
            tables(&["name", "Ana", "Luis"]),
            [area((1, None), (1, None), 1)]
        );
        assert!(tables(&["", ""]).is_empty());
        assert!(tables(&["only a title"]).is_empty());
    }

    #[test]
    fn a_word_that_starts_like_total_is_not_a_total() {
        assert!(is_total("Total 2025") && is_total(" TOTAL:") && is_total("Gran total"));
        assert!(!is_total("Totalgaz") && !is_total("Cali"));
    }
}

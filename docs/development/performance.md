# Performance

This page tells how to measure the engine, and it keeps the last measures.

## Measure the engine

The test `one_million_rows` makes a file with 1,000,000 rows and 12 columns. Then it measures the work of the app on that file. The file is always the same.

1. Close the programs that use the processor.
2. Run this command. The first build takes some minutes.

```sh
cargo test --release -p datara-infrastructure --test speed --locked -- --ignored --nocapture
```

**Caution:** two worktrees with the same `CARGO_TARGET_DIR` can share a binary. Cargo then measures the old code. Look for the line `Compiling datara-infrastructure` before you use a result.

## Measures of Stage 13

Computer: Intel i7-8665U with 4 cores and 16 GB of memory, on Windows 11. The build used `opt-level = 2` without LTO.

| Work on 1,000,000 rows | Before | After |
| --- | --- | --- |
| Import a CSV file | 4.7 s | 2.1 s |
| Profile and quality of all columns | 8.5 s | 1.4 s |
| Search a word, first page | 3.1 s | 0.38 s |
| Search a word, next page | 3.1 s | 0.21 s |
| Table with 3 steps, next page | 0.28 s | 0.22 s |
| Table with 3 steps, first page | 0.36 s | 0.35 s |
| Table without steps | 0.03 s | 0.03 s |
| Dashboard of 8 visuals | 0.25 s | 0.24 s |
| Apply 3 steps | 1.2 s | 1.2 s |

## Why it is faster

- **Import.** Polars read the file two times: first to find the types, then to read the values. Datara now reads the cells as text one time. Then it finds the type of each column, with some columns at the same time. A code such as `05001` also keeps its zeros.
- **Profile.** All facts of a column come from one group of its different values and one sort. Some columns run at the same time. If a column has a different value in each row, Datara does not look for equal rows.
- **Search.** A word cannot be in a number or in a date, so Datara reads only the text columns. The search does not make a lowercase copy of each cell.
- **Next page.** Datara keeps the number of rows of the last 32 requests, so it does not run all steps again to count them.

## Limits

- An import and an apply hold the complete table in memory.
- A search reads all text cells. It has no index.

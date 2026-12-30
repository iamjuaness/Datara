# Splits texts into columns. A part without text is blank.
split_text <- function(x, separator, count, from_end = FALSE) {
  fixed <- strip(separator) != ""
  pattern <- if (fixed) separator else "[\\h\\v]+"
  cut_text <- function(text) {
    parts <- character(0)
    rest <- if (fixed && !from_end) text else strip(text)
    while (!is.na(text) && length(parts) + 1 < count) {
      found <- gregexpr(pattern, rest, fixed = fixed, perl = !fixed)[[1]]
      if (found[1] < 0) break
      at <- if (from_end) length(found) else 1
      before <- substr(rest, 1, found[at] - 1)
      after <- substring(rest, found[at] + attr(found, "match.length")[at])
      parts <- if (from_end) c(after, parts) else c(parts, before)
      rest <- if (from_end) before else after
    }
    parts <- strip(if (from_end) c(rest, parts) else c(parts, rest))
    parts[parts == ""] <- NA
    length(parts) <- count
    parts
  }
  rows <- matrix(vapply(x, cut_text, character(count), USE.NAMES = FALSE), nrow = count)
  as_tibble(setNames(lapply(seq_len(count), \(i) rows[i, ]), paste0("part_", seq_len(count))))
}

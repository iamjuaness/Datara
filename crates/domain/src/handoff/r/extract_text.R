# Gives the first group of a pattern, or the complete match. A text that does not fit is blank.
extract_text <- function(x, pattern, group) {
  found <- regexpr(pattern, x, perl = TRUE)
  start <- if (group) attr(found, "capture.start")[, 1] else as.vector(found)
  size <- if (group) attr(found, "capture.length")[, 1] else attr(found, "match.length")
  result <- substring(x, start, start + size - 1)
  result[is.na(x) | found < 0 | start < 0] <- NA
  result
}

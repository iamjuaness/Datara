# Makes one row for each part of a text.
split_rows <- function(df, column, separator) {
  fixed <- strip(separator) != ""
  parts <- lapply(df[[column]], \(text) {
    if (is.na(text)) return(NA_character_)
    if (strip(text) == "") return("")
    found <- strip(strsplit(text, if (fixed) separator else "[\\h\\v]+", fixed = fixed, perl = !fixed)[[1]])
    found[found != ""]
  })
  result <- df[rep(seq_len(nrow(df)), lengths(parts)), ]
  result[[column]] <- unlist(parts)
  result
}

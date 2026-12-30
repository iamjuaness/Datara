# The texts that start with a word for a total, for example `Subtotal North`.
is_total <- function(x) {
  word <- "^\\s*(grand |gran |sub-?)?(total|totals|totales)\\b"
  grepl(word, x, ignore.case = TRUE, perl = TRUE)
}

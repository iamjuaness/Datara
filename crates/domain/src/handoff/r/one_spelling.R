# Gives the most frequent spelling to texts that differ in case, accents and spaces.
one_spelling <- function(x) {
  plain <- gsub("[\\h\\v]+", " ", tolower(strip(x)), perl = TRUE)
  plain <- chartr("áàâäéèêëíìîïóòôöúùûü", "aaaaeeeeiiiioooouuuu", plain)
  values <- unique(x[!is.na(x)])
  counts <- tabulate(match(x, values), length(values))
  best <- values[order(-counts, values, method = "radix")]
  best[match(plain, plain[match(best, x)])]
}

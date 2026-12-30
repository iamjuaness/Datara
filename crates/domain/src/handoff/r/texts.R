# Gives the value as text. A blank is an empty text.
texts <- function(x) {
  if (is.numeric(x)) x <- whole_text(x)
  ifelse(is.na(x), "", x)
}

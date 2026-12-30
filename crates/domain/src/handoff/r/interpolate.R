# Fills the blanks on the straight line between the near values.
interpolate <- function(x, whole_number = FALSE) {
  known <- which(!is.na(x))
  if (length(known) < 2) return(x)
  line <- approx(known, x[known], xout = seq_along(x))$y
  if (whole_number) line <- round_half(line, 0)
  ifelse(is.na(x), line, x)
}

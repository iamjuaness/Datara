# Fills a blank cell with the last value above it.
fill_down <- function(x) {
  place <- cummax(ifelse(is.na(x), 0, seq_along(x)))
  x[ifelse(place == 0, NA, place)]
}

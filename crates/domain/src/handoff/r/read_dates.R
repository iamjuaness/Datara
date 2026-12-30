# Reads dates. A text that does not fit the pattern is blank.
read_dates <- function(x, pattern, shape, time = FALSE) {
  x[!grepl(shape, x, perl = TRUE)] <- NA
  if (time) as.POSIXct(x, format = pattern, tz = "UTC") else as.Date(x, format = pattern)
}

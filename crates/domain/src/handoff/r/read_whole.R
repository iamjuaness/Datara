# Reads whole numbers. Other texts are blank.
read_whole <- function(x) {
  x[!grepl("^[+-]?[0-9]+$", x)] <- NA
  as.numeric(x)
}

# Reads a table. All the numbers become decimal numbers, which are exact up to 2^53.
read_table <- function(file) {
  df <- as_tibble(read_parquet(file.path(folder, file)))
  for (name in names(df)) {
    x <- df[[name]]
    if (inherits(x, "integer64") || is.integer(x)) {
      x <- as.numeric(x)
      if (any(abs(x) > 2^53, na.rm = TRUE)) stop("A number of ", name, " is too large for R.")
      df[[name]] <- x
    } else if (inherits(x, "POSIXct")) {
      attr(x, "tzone") <- "UTC"
      df[[name]] <- x
    }
  }
  df
}

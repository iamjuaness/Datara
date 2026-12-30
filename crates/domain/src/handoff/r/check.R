# Stops the script if the table is not the same as the table of Datara.
check <- function(df, file, ordered = TRUE) {
  expected <- read_table(file)
  if (!identical(names(df), names(expected)) || nrow(df) != nrow(expected)) {
    stop("The table is not the same as ", file, ".")
  }
  if (!ordered) {
    # The order of the rows after an inner join is not a rule in all tools.
    sorted <- \(x) x[do.call(order, c(unname(as.list(x)), method = "radix")), ]
    df <- sorted(df)
    expected <- sorted(expected)
  }
  for (name in names(expected)) {
    a <- df[[name]]
    b <- expected[[name]]
    same <- if (is.numeric(b)) {
      abs(a - b) <= 1e-9 * pmax(1, abs(b)) | is_true(a == b)
    } else {
      a == b
    }
    if (!all(is_true(same) | (is.na(a) & is.na(b)))) {
      stop("The column ", name, " is not the same as in ", file, ".")
    }
  }
}

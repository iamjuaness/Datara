# Fills the blanks of each group. A group without values uses the complete column.
fill_groups <- function(df, column, calculate, by = character(0), bands = list(), overall = TRUE) {
  x <- df[[column]]
  result <- x
  everywhere <- calculate(x)
  for (rows in split(seq_along(x), group_numbers(df, by, bands))) {
    result[rows] <- if (overall && all(is.na(x[rows]))) everywhere[rows] else calculate(x[rows])
  }
  result
}

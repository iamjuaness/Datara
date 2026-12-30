# Uses a function on the rows of each group. The rows keep their order in the table.
window_values <- function(df, calculate, by = character(0), order_by = NULL, descending = FALSE) {
  rows <- seq_len(nrow(df))
  if (!is.null(order_by)) {
    rows <- order(df[[order_by]], decreasing = descending, na.last = TRUE, method = "radix")
  }
  parts <- if (length(by) && length(rows)) split(rows, group_numbers(df, by)[rows]) else list(rows)
  values <- lapply(parts, \(part) calculate(df[part, ]))
  do.call(c, unname(values))[order(unlist(parts, use.names = FALSE))]
}

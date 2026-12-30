# Makes one row for each cell of the columns, one column after the other.
unpivot <- function(df, columns, name, value) {
  bind_rows(lapply(columns, \(column) {
    rows <- df[setdiff(names(df), columns)]
    rows[[name]] <- rep(column, nrow(df))
    rows[[value]] <- df[[column]]
    rows
  }))
}

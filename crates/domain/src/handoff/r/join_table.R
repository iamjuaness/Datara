# Adds the columns of another table. A blank key has no match.
join_table <- function(df, other, join, left, right, prefix = NULL) {
  keys <- setNames(other[right], paste0(".key_", seq_along(right)))
  if (is.null(prefix)) {
    added <- other[setdiff(names(other), right)]
    taken <- names(added) %in% names(df)
    names(added)[taken] <- paste0(names(added)[taken], "_right")
  } else {
    added <- setNames(other, paste0(prefix, names(other)))
  }
  join(
    df, bind_cols(keys, added),
    by = setNames(names(keys), left), na_matches = "never", relationship = "many-to-many"
  )
}

# Gives a number to the group of each row. A blank is a group too.
group_numbers <- function(df, by = character(0), bands = list()) {
  keys <- setNames(df[by], paste0("key_", seq_along(by)))
  for (i in seq_along(bands)) {
    keys[[paste0("range_", i)]] <- findInterval(df[[bands[[i]][[1]]]], bands[[i]][[2]])
  }
  group_indices(group_by(keys, across(everything())))
}

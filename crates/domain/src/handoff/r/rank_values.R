# The position of each value. Equal values have the same position.
rank_values <- function(x, descending = FALSE, dense = FALSE) {
  place <- match(x, sort(unique(x), decreasing = descending, method = "radix"))
  if (dense) return(as.numeric(place))
  as.numeric(cumsum(c(0, tabulate(place)))[place] + 1)
}

# Gives the smallest and the largest usual value for each row.
outlier_limits <- function(df, column, method, limit, by = character(0)) {
  limits <- function(x) {
    x <- x[is.finite(x)]
    if (!length(x)) return(c(NA, NA))
    if (method == "iqr") {
      quarters <- quantile(x, c(0.25, 0.75), names = FALSE)
      return(quarters + c(-1, 1) * limit * (quarters[2] - quarters[1]))
    }
    if (method == "percentile") {
      return(quantile(x, c(limit / 100, 1 - limit / 100), names = FALSE))
    }
    center <- if (method == "zscore") mean(x) else median(x)
    spread <- if (method == "zscore") sd(x) else median(abs(x - center)) / 0.6745
    # Values that are all equal have no outliers.
    if (!is_true(spread > 0)) spread <- NA
    center + c(-1, 1) * limit * spread
  }
  low <- high <- rep(NA_real_, nrow(df))
  groups <- if (length(by)) group_numbers(df, by) else rep(1, nrow(df))
  for (rows in split(seq_len(nrow(df)), groups)) {
    found <- limits(df[[column]][rows])
    low[rows] <- found[1]
    high[rows] <- found[2]
  }
  list(low = low, high = high)
}

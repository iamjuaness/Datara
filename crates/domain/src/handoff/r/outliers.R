# The rows with a number below Q1 - 1.5 IQR or above Q3 + 1.5 IQR.
outliers <- function(x) {
  quarters <- quantile(x[is.finite(x)], c(0.25, 0.75), names = FALSE)
  far <- 1.5 * (quarters[2] - quarters[1])
  is_true(is.finite(x) & (x < quarters[1] - far | x > quarters[2] + far))
}

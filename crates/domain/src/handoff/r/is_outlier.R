is_outlier <- function(x, limits) {
  is_true(is.finite(x) & (x < limits$low | x > limits$high))
}

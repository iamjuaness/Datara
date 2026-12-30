# Changes the scale of the numbers.
scale_values <- function(x, how) {
  if (how == "log") return(log(ifelse(is_true(x > 0), x, NA)))
  finite <- x[is.finite(x)]
  if (!length(finite)) return(rep(NA_real_, length(x)))
  quarters <- quantile(finite, c(0.25, 0.75), names = FALSE)
  center <- switch(how, standard = mean(finite), min_max = min(finite), robust = median(finite))
  spread <- switch(how,
    standard = sd(finite), min_max = max(finite) - min(finite), robust = quarters[2] - quarters[1]
  )
  (x - center) / if (is_true(spread > 0)) spread else 1
}

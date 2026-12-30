# In R, a blank to the power of 0 is 1. Here it is blank.
power <- function(a, b) ifelse(is.na(a + b), NA_real_, a^b)

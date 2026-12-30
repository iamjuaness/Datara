# The time between two dates in days.
days_between <- function(after, before) as.numeric(difftime(after, before, units = "days"))

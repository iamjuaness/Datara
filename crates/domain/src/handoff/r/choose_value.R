# Gives `yes` where the condition is true, and `no` in the other rows.
choose_value <- function(condition, yes, no) {
  if (length(condition) == 1) return(if (is_true(condition)) yes else no)
  if_else(is_true(condition), yes, no)
}

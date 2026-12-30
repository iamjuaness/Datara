# Writes whole numbers as text.
whole_text <- function(x) ifelse(is.na(x), NA_character_, sprintf("%.0f", x))

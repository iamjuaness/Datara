# The first text in the order of the characters, which is the same on each computer.
first_text <- function(x, last = FALSE) {
  sort(x, decreasing = last, method = "radix")[1]
}

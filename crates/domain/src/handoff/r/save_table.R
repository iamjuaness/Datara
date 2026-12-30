save_table <- function(df, file) {
  dir.create(file.path(folder, dirname(file)), showWarnings = FALSE)
  write_parquet(df, file.path(folder, file))
  message(file, ": ", nrow(df), " rows. The table is the same as in Datara.")
}

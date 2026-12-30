def split_rows(df, column, separator):
    """Makes one row for each part of a text."""

    def parts(text):
        if pd.isna(text) or not text.strip():
            return [None if pd.isna(text) else ""]
        found = text.split(separator if separator.strip() else None)
        return [part.strip() for part in found if part.strip()]

    lists = [parts(text) for text in df[column]]
    result = df.iloc[np.repeat(np.arange(len(df)), [len(p) for p in lists])].reset_index(drop=True)
    values = [part for found in lists for part in found]
    result[column] = pd.Series(values, index=result.index, dtype="large_string[pyarrow]")
    return result

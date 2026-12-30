def one_spelling(column):
    """Gives the most frequent spelling to texts that differ in case, accents and spaces."""

    def plain(text):
        text = re.sub(r"\s+", " ", text.lower().strip())
        return text.translate(str.maketrans("áàâäéèêëíìîïóòôöúùûü", "aaaaeeeeiiiioooouuuu"))

    best = {}
    counts = Counter(text for text in column if not pd.isna(text))
    for text, _ in sorted(counts.items(), key=lambda item: (-item[1], item[0])):
        best.setdefault(plain(text), text)
    return each_text(column, lambda text: best[plain(text)])

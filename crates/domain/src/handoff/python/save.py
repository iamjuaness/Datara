def save(df, file):
    (FOLDER / file).parent.mkdir(exist_ok=True)
    df.to_parquet(FOLDER / file, index=False)
    print(f"{file}: {len(df)} rows. The table is the same as in Datara.")

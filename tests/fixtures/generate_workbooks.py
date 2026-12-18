"""Writes the Excel fixtures of the integration tests (spec 12.3).

Run it again only to change a fixture: python tests/fixtures/generate_workbooks.py
It needs openpyxl.
"""

from datetime import date, datetime
from pathlib import Path

from openpyxl import Workbook

HERE = Path(__file__).parent


def multi_sheet() -> None:
    book = Workbook()
    notes = book.active
    notes.title = "Summary"
    notes["A1"] = "Monthly sales. The data is on the Sales sheet."
    sales = book.create_sheet("Sales")
    # The table starts at B2: the reader must find the used range.
    rows = [
        ("product", "quantity", "price", "active"),
        ("Coffee", 3, 4.5, True),
        ("Tea", None, 2.25, False),
        ("Cocoa", 5, 3, True),
    ]
    for r, row in enumerate(rows, start=2):
        for c, value in enumerate(row, start=2):
            sales.cell(row=r, column=c, value=value)
    returns = book.create_sheet("Returns")
    returns.append(("product", "quantity"))
    returns.append(("Tea", 1))
    book.save(HERE / "sales_multi_sheet.xlsx")


def dates() -> None:
    book = Workbook()
    sheet = book.active
    sheet.title = "Dates"
    sheet.append(("sold_on", "sold_at", "regional_text"))
    sheet.append((date(2026, 2, 1), datetime(2026, 2, 1, 9, 0), "01/02/2026"))
    sheet.append((date(2026, 2, 15), datetime(2026, 2, 15, 10, 30), "15/02/2026"))
    sheet.append((None, None, None))
    for row in sheet.iter_rows(min_row=2, max_col=1):
        row[0].number_format = "dd/mm/yyyy"
    book.save(HERE / "sales_dates.xlsx")


def empty() -> None:
    book = Workbook()
    book.active.title = "Empty"
    book.save(HERE / "sales_empty.xlsx")


if __name__ == "__main__":
    multi_sheet()
    dates()
    empty()

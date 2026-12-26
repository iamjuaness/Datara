"""Tests of the database reader.

SQLite has the interface of the other drivers, so it takes the place of a server in most tests. The
CI also starts the four real servers and gives their addresses in `DATARA_TEST_DATABASES`.
"""

import datetime
import json
import os
import sqlite3
from decimal import Decimal

import pyarrow as pa
import pyarrow.parquet as pq
import pytest

import databases
import worker

SETTINGS = {"kind": "sqlserver", "host": "h", "port": None, "database": "d", "user": "u", "password": "secret-1", "security": "off"}


def call(operation, parameters, previous=""):
    request = {"protocol_version": "1.0", "request_id": "r1", "operation": operation, "input": {"dataset_path": previous}, "parameters": parameters}
    return worker.handle(json.dumps(request))


@pytest.fixture
def shop(tmp_path, monkeypatch):
    """A SQLite database in the place of SQL Server, because both use `?` and `[name]`."""
    path = tmp_path / "shop.db"
    with sqlite3.connect(path) as db:
        db.execute("CREATE TABLE orders (id INTEGER, city TEXT, total REAL, updated INTEGER)")
        db.executemany("INSERT INTO orders VALUES (?, ?, ?, ?)", [(i, None if i == 3 else f"c{i % 3}", i * 1.5, i // 10) for i in range(50)])
    monkeypatch.setattr(databases, "connect", lambda _settings, _folder: sqlite3.connect(path))
    monkeypatch.setattr(databases, "BATCH_ROWS", 7)
    return path


def read(tmp_path, name, query, previous="", **parameters):
    output = str(tmp_path / f"{name}.parquet")
    response = call("databases.read", {"connection": SETTINGS, "folder": str(tmp_path / name), "query": query, "output_path": output, **parameters}, previous)
    return response, output


@pytest.mark.parametrize(
    ("kind", "query"),
    [
        ("postgres", "DELETE FROM orders"),
        ("postgres", "SELECT 1; DROP TABLE orders"),
        ("sqlserver", "SELECT 1 DELETE FROM orders COMMIT"),
        ("sqlserver", "WITH a AS (SELECT 1 x) UPDATE t SET x = 1"),
        ("sqlserver", "SELECT * INTO copy FROM orders"),
        ("mysql", "SELECT * FROM orders INTO OUTFILE '/tmp/x'"),
        ("oracle", ""),
    ],
)
def test_a_query_that_writes_is_refused(kind, query):
    with pytest.raises(databases.DatabaseError, match="only reads"):
        databases.checked(kind, query)


def test_the_words_of_a_text_are_not_commands():
    query = "-- delete; it\nSELECT 'a;b', [update], \"drop\" /* ; */ FROM t WHERE x = 'delete';\n"
    assert databases.checked("sqlserver", query) == query.strip().rstrip(";")
    assert databases.checked("oracle", "(select 1 from dual)")


def test_each_value_keeps_its_type():
    column = databases.column
    assert column("postgres", [Decimal("10.50"), None], 2).to_pylist() == [10.5, None]
    assert column("postgres", [Decimal(7), Decimal("NaN")], None).to_pylist() == [7, None]
    assert column("postgres", [Decimal(7)], 0).type == pa.int64()
    assert column("postgres", [Decimal("12345678901234567890")], 0).to_pylist() == ["12345678901234567890"]
    assert column("oracle", [1, 2.5], -127).to_pylist() == [1.0, 2.5]
    assert column("mysql", ["0000-00-00", datetime.date(2026, 1, 2)], None).to_pylist() == [None, datetime.date(2026, 1, 2)]
    assert column("mysql", [datetime.timedelta(hours=9, minutes=5), b"\x01\xff"], None).to_pylist() == ["9:05:00", "01ff"]
    assert column("postgres", [{"a": "ñ"}, [1, 2]], None).to_pylist() == ['{"a": "ñ"}', "[1, 2]"]
    noon = datetime.datetime(2026, 1, 1, 12, tzinfo=datetime.timezone(datetime.timedelta(hours=-5)))
    assert column("postgres", [noon], None).to_pylist() == [datetime.datetime(2026, 1, 1, 12)]
    assert column("sqlserver", [noon], None).to_pylist() == [datetime.datetime(2026, 1, 1, 17)]
    assert databases.common_type([pa.null(), pa.int64(), pa.float64()]) == pa.float64()
    assert databases.common_type([pa.null()]) == pa.string()


def test_a_query_becomes_a_file_with_unique_names(shop, tmp_path):
    response, output = read(tmp_path, "a", "SELECT o.id, p.id, o.city, NULL AS note, o.total FROM orders o JOIN orders p ON o.id = p.id ORDER BY o.id")
    assert response["result"] == {"read": 50, "rows": 50}
    table = pq.read_table(output)
    assert table.column_names == ["id", "id_2", "city", "note", "total"]
    assert table["city"][3].as_py() is None and table["total"][3].as_py() == 4.5
    assert [str(t) for t in table.schema.types] == ["int64", "int64", "string", "string", "double"]


def test_a_preview_reads_only_some_rows_and_an_empty_result_has_columns(shop, tmp_path):
    _, output = read(tmp_path, "a", "SELECT * FROM orders", limit=10)
    assert pq.read_table(output).num_rows == 10
    _, output = read(tmp_path, "b", "SELECT * FROM orders WHERE id < 0")
    assert pq.read_table(output).column_names == ["id", "city", "total", "updated"]


def saved_by_datara(path):
    """The app saves each read again, and Polars writes the texts as `string_view`."""
    table = pq.read_table(path)
    types = [(f.name, pa.string_view() if f.type == pa.string() else f.type) for f in table.schema]
    pq.write_table(table.cast(pa.schema(types)), path)


@pytest.mark.parametrize("sync", [{"column": "updated", "key": "id"}, {"column": "updated", "key": None}])
def test_an_incremental_read_gives_the_rows_of_a_complete_read(shop, tmp_path, sync):
    query = "SELECT * FROM orders WHERE city <> '%d' OR city IS NULL"
    _, first = read(tmp_path, "a", query, sync=sync)
    saved_by_datara(first)
    with sqlite3.connect(shop) as db:
        # A new row with the last value, a newer row, and a changed row if the key can find it.
        db.execute("INSERT INTO orders VALUES (50, 'new', 1, 4), (51, 'new', 2, 9)")
        if sync["key"]:
            db.execute("UPDATE orders SET city = 'changed', updated = 9 WHERE id = 2")
    response, second = read(tmp_path, "b", query, first, sync=sync)
    _, complete = read(tmp_path, "c", query)
    rows = [sorted(pq.read_table(p).to_pylist(), key=lambda r: r["id"]) for p in (second, complete)]
    assert rows[0] == rows[1]
    assert response["result"] == {"read": 13 if sync["key"] else 12, "rows": 52}


def test_a_changed_source_gives_a_complete_read_and_a_bad_key_is_refused(shop, tmp_path):
    sync = {"column": "updated", "key": "id"}
    _, first = read(tmp_path, "a", "SELECT * FROM orders", sync=sync)
    saved_by_datara(first)
    response, second = read(tmp_path, "b", "SELECT id, updated FROM orders", first, sync=sync)
    assert response["result"] == {"read": 50, "rows": 50}
    assert pq.read_table(second).column_names == ["id", "updated"]
    response, _ = read(tmp_path, "c", "SELECT * FROM orders", first, sync={"column": "updated", "key": "city"})
    assert "cannot identify a row" in response["error"]["message"]
    response, _ = read(tmp_path, "d", "SELECT * FROM orders", sync={"column": "missing", "key": None})
    assert response["error"]["message"] == "The query has no column `missing`."


def test_an_error_of_the_driver_has_no_password(tmp_path, monkeypatch):
    def refuse(_settings, _folder):
        raise OSError("login failed: secret-1\nSSL certificate problem")

    monkeypatch.setattr(databases, "connect", refuse)
    response = call("databases.test", {"connection": SETTINGS, "folder": str(tmp_path)})
    assert response["error"]["code"] == "VALIDATION_FAILED"
    message = response["error"]["message"]
    assert message.startswith("SQL Server: login failed: *** SSL certificate problem. To use a server without")


@pytest.mark.parametrize(
    ("message", "code"),
    [
        ("connection failed: connection to server at 127.0.0.1, port 5432 failed: Connection refused (0x0000274D/10061)", "SOURCE_UNAVAILABLE"),
        ("(2003, \"Can't connect to MySQL server on 'h' ([WinError 10061] No se puede establecer una conexi\u00f3n)\")", "SOURCE_UNAVAILABLE"),
        ("(2013, 'Lost connection to MySQL server during query')", "SOURCE_UNAVAILABLE"),
        ("Login timeout expired", "SOURCE_UNAVAILABLE"),
        ("DPY-4011: the database or network closed the connection", "SOURCE_UNAVAILABLE"),
        ("FATAL: password authentication failed for user \"ana\"", "VALIDATION_FAILED"),
        ("cannot connect: Login failed for user 'ana'", "VALIDATION_FAILED"),
        ("relation \"orders\" does not exist", "VALIDATION_FAILED"),
    ],
)
def test_only_a_server_that_does_not_answer_can_be_tried_again(tmp_path, monkeypatch, message, code):
    def refuse(_settings, _folder):
        raise OSError(message)

    monkeypatch.setattr(databases, "connect", refuse)
    response = call("databases.test", {"connection": SETTINGS, "folder": str(tmp_path)})
    assert response["error"]["code"] == code


# The real servers.

SERVERS = json.loads(os.environ.get("DATARA_TEST_DATABASES", "[]"))
TYPES = {
    "postgres": "id int PRIMARY KEY, name text, price numeric(10,2), day date, moment timestamptz, ok boolean, big numeric(25,0), at time, more jsonb",
    "mysql": "id int PRIMARY KEY, name varchar(50), price decimal(10,2), day date, moment datetime(6), ok bit(1), big decimal(25,0), at time, more json",
    "sqlserver": "id int PRIMARY KEY, name nvarchar(50), price decimal(10,2), day date, moment datetime2, ok bit, big decimal(25,0), at time(0), more nvarchar(max)",
    "oracle": "id number(9) PRIMARY KEY, name varchar2(50), price number(10,2), day date, moment timestamp, ok number(1), big number(25), at varchar2(8), more clob",
}
DAY = {"oracle": "DATE '2026-01-0{0}'"}
MOMENT = {"sqlserver": "'2026-01-0{0} 08:30:00.123456'", "oracle": "TIMESTAMP '2026-01-0{0} 08:30:00.123456'"}


@pytest.mark.parametrize("settings", SERVERS, ids=lambda s: s["kind"])
def test_a_real_server(settings, tmp_path):
    kind = settings["kind"]

    def execute(*commands):
        connection = databases.connect(settings, str(tmp_path))
        if kind == "postgres":
            connection.read_only = False
        cursor = connection.cursor()
        for command in (["SET SESSION TRANSACTION READ WRITE"] if kind == "mysql" else []) + list(commands):
            cursor.execute(command)
        connection.commit()
        connection.close()

    def row(number, name):
        day, moment = DAY.get(kind, "'2026-01-0{0}'").format(number), MOMENT.get(kind, "'2026-01-0{0} 08:30:00.123456'").format(number)
        true = {"postgres": "true", "mysql": "b'1'"}.get(kind, "1")
        prefix = "N" if kind == "sqlserver" else ""
        return f"INSERT INTO datara_test VALUES ({number}, {prefix}'{name}', 10.5, {day}, {moment}, {true}, 1234567890123456789012345, '09:05:00', '{{\"a\": 1}}')"

    def get(name, query, previous="", **parameters):
        output = str(tmp_path / f"{name}.parquet")
        request = {"connection": settings, "folder": str(tmp_path / name), "query": query, "output_path": output, **parameters}
        response = call("databases.read", request, previous)
        assert response["status"] == "completed", response
        return response["result"], pq.read_table(output), output

    drop = "BEGIN EXECUTE IMMEDIATE 'DROP TABLE datara_test'; EXCEPTION WHEN OTHERS THEN NULL; END;" if kind == "oracle" else "DROP TABLE IF EXISTS datara_test"
    execute(drop, f"CREATE TABLE datara_test ({TYPES[kind]})", row(1, "Peña 100%"), row(2, "Ana"), "INSERT INTO datara_test (id) VALUES (3)")
    try:
        version = call("databases.test", {"connection": settings, "folder": str(tmp_path)})
        assert version["status"] == "completed", version
        tables = call("databases.tables", {"connection": settings, "folder": str(tmp_path)})["result"]["tables"]
        found = next(t for t in tables if t["name"].lower() == "datara_test")

        _, table, first = get("all", found["query"], sync=None)
        rows = {r["id" if kind != "oracle" else "ID"]: list(r.values()) for r in table.to_pylist()}
        assert rows[1][1:3] == ["Peña 100%", 10.5]
        assert str(rows[1][3])[:10] == "2026-01-01"
        assert rows[1][4] == datetime.datetime(2026, 1, 1, 8, 30, 0, 123456)
        assert rows[1][5] in (True, 1, "01")
        assert rows[1][6] == "1234567890123456789012345"
        assert rows[1][7].endswith("9:05:00") and json.loads(rows[1][8]) == {"a": 1}
        assert rows[3][1:] == [None] * 8

        # A `%` in the query, with and without a value for the driver.
        name, moment, key = ("NAME", "MOMENT", "ID") if kind == "oracle" else ("name", "moment", "id")
        query = f"SELECT * FROM datara_test WHERE name LIKE '%a%' OR name LIKE '%new%'"
        _, table, first = get("some", query, sync={"column": moment, "key": key})
        assert table.num_rows == 2
        execute(row(4, "new"), f"UPDATE datara_test SET name = 'Ana new', moment = {MOMENT.get(kind, chr(39) + '2026-01-0{0} 08:30:00.5' + chr(39)).format(5)} WHERE id = 1")
        result, table, _ = get("sync", query, first, sync={"column": moment, "key": key})
        assert result == {"read": 3, "rows": 3}
        assert sorted(table[name].to_pylist()) == ["Ana", "Ana new", "new"]
        _, table, _ = get("preview", query, limit=1)
        assert table.num_rows == 1

        # The database does not change, also when a query passes the check.
        if kind in ("postgres", "mysql"):
            connection = databases.connect(settings, str(tmp_path))
            with pytest.raises(Exception, match="(?i)read.only"):
                connection.cursor().execute("DELETE FROM datara_test")
            databases.close(kind, connection)

        wrong = call("databases.test", {"connection": {**settings, "password": "wrong-password"}, "folder": str(tmp_path)})
        assert wrong["status"] == "failed" and wrong["error"]["code"] == "VALIDATION_FAILED", wrong
        assert "wrong-password" not in json.dumps(wrong)
    finally:
        execute(drop)

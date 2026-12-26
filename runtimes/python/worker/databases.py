"""Reads PostgreSQL, MySQL, SQL Server and Oracle and writes Parquet (ADR-022).

Each driver has the interface DB-API 2.0. This file never writes to a database: each query is one
SELECT, in a transaction that ends with a rollback.
"""

from __future__ import annotations

import datetime
import decimal
import json
import os
import re
import ssl
from collections.abc import Iterator
from typing import Any

CONNECT_SECONDS = 15
BATCH_ROWS = 20_000

# A binary value shows as text. More bytes have no use in a table.
MAX_BINARY = 32

PORTS = {"postgres": 5432, "mysql": 3306, "sqlserver": 1433, "oracle": 1521}

NAMES = {"postgres": "PostgreSQL", "mysql": "MySQL", "sqlserver": "SQL Server", "oracle": "Oracle"}

QUOTES = {"postgres": '""', "mysql": "``", "sqlserver": "[]", "oracle": '""'}

# The text that takes the place of a value in a query.
MARKERS = {"postgres": "%s", "mysql": "%s", "sqlserver": "?", "oracle": ":1"}

TABLES = {
    "postgres": "SELECT table_schema, table_name FROM information_schema.tables "
    "WHERE table_schema NOT IN ('pg_catalog', 'information_schema') ORDER BY 1, 2",
    "mysql": "SELECT table_schema, table_name FROM information_schema.tables "
    "WHERE table_schema NOT IN ('mysql', 'information_schema', 'performance_schema', 'sys') ORDER BY 1, 2",
    "sqlserver": "SELECT TABLE_SCHEMA, TABLE_NAME FROM INFORMATION_SCHEMA.TABLES ORDER BY 1, 2",
    "oracle": "SELECT owner, object_name FROM all_objects WHERE object_type IN ('TABLE', 'VIEW', 'MATERIALIZED VIEW') "
    "AND owner IN (SELECT username FROM all_users WHERE oracle_maintained = 'N') ORDER BY 1, 2",
}

VERSIONS = {
    "postgres": "SELECT version()",
    "mysql": "SELECT version()",
    "sqlserver": "SELECT @@VERSION",
    "oracle": "SELECT banner FROM v$version",
}

# Strings, quoted names and comments. The words in them are not commands.
QUOTED = re.compile(r"'(?:[^']|'')*'|\"[^\"]*\"|`[^`]*`|\[[^\]]*\]|--[^\n]*|/\*.*?\*/", re.DOTALL)

# SQL Server permits many commands without a `;`, and it has no read-only transaction. Each of these
# words is a reserved word there, so a column with this name needs brackets.
COMMANDS = re.compile(
    r"\b(insert|update|delete|merge|into|drop|alter|create|truncate|exec|execute|commit|grant|revoke|deny|backup|restore|shutdown)\b",
    re.IGNORECASE,
)


class DatabaseError(Exception):
    """An error that the user can correct. The message is safe to show."""

    def __init__(self, message: str, code: str = "VALIDATION_FAILED"):
        super().__init__(message)
        self.code = code


def checked(kind: str, query: str) -> str:
    """The query without its last `;`. Refuses a text that is not one SELECT."""
    query = query.strip().rstrip(";").rstrip()
    plain = QUOTED.sub(" ", query)
    writes = kind == "sqlserver" and COMMANDS.search(plain)
    # In MySQL, `SELECT … INTO OUTFILE` writes a file on the server.
    writes = writes or (kind == "mysql" and re.search(r"\binto\b", plain, re.IGNORECASE))
    if ";" in plain or writes or not re.match(r"[\s(]*(select|with)\b", plain, re.IGNORECASE):
        raise DatabaseError("Datara only reads the database. Write one query that starts with SELECT or WITH.")
    return query


def quoted(kind: str, name: str) -> str:
    start, end = QUOTES[kind]
    return start + name.replace(end, end * 2) + end


def certificate_context(verify: bool) -> ssl.SSLContext:
    context = ssl.create_default_context()
    if not verify:
        context.check_hostname = False
        context.verify_mode = ssl.CERT_NONE
    return context


def certificate_file(folder: str) -> str:
    """The certificates that this computer trusts, in a file. The PostgreSQL driver cannot read the store of Windows."""
    certificates = ssl.create_default_context().get_ca_certs(binary_form=True)
    if not certificates:
        return "system"
    path = os.path.join(folder, "certificates.pem")
    with open(path, "w", encoding="ascii") as file:
        file.writelines(ssl.DER_cert_to_PEM_cert(c) for c in certificates)
    return path


def connect(c: dict[str, Any], folder: str):
    """Opens a connection. `security` is `verify`, `encrypt` or `off`."""
    kind, user, password, security = c["kind"], c["user"], c.get("password") or "", c["security"]
    host, database, port = c["host"], c["database"], int(c.get("port") or PORTS[c["kind"]])
    if kind == "postgres":
        import psycopg

        mode = {"verify": "verify-full", "encrypt": "require", "off": "disable"}[security]
        trust = {"sslrootcert": certificate_file(folder)} if security == "verify" else {}
        connection = psycopg.connect(
            host=host, port=port, dbname=database, user=user, password=password, sslmode=mode,
            connect_timeout=CONNECT_SECONDS, application_name="Datara", **trust,
        )  # fmt: skip
        connection.read_only = True
        return connection
    if kind == "mysql":
        import pymysql

        secure = {"ssl_disabled": True} if security == "off" else {"ssl": certificate_context(security == "verify")}
        return pymysql.connect(
            host=host, port=port, database=database or None, user=user, password=password, charset="utf8mb4",
            connect_timeout=CONNECT_SECONDS, cursorclass=pymysql.cursors.SSCursor,
            init_command="SET SESSION TRANSACTION READ ONLY", **secure,
        )  # fmt: skip
    if kind == "sqlserver":
        import mssql_python

        def braces(value: str) -> str:
            return "{" + value.replace("}", "}}") + "}"

        # A named instance, for example `SERVER\SQLEXPRESS`, finds its own port.
        server = host if "\\" in host else f"{host},{port}"
        parts = {"Server": braces(server), "Database": braces(database or "master")}
        # Without a user, the driver uses the Windows account.
        parts |= {"UID": braces(user), "PWD": braces(password)} if user else {"Trusted_Connection": "yes"}
        parts["Encrypt"] = "no" if security == "off" else "yes"
        parts["TrustServerCertificate"] = "no" if security == "verify" else "yes"
        login_timeout = 103  # SQL_ATTR_LOGIN_TIMEOUT
        text = ";".join(f"{key}={value}" for key, value in parts.items())
        return mssql_python.connect(text, autocommit=False, attrs_before={login_timeout: CONNECT_SECONDS})
    import oracledb

    oracledb.defaults.fetch_lobs = False
    secure = {} if security == "off" else {
        "protocol": "tcps", "ssl_context": certificate_context(security == "verify"), "ssl_server_dn_match": security == "verify",
    }  # fmt: skip
    return oracledb.connect(
        host=host, port=port, service_name=database, user=user, password=password,
        tcp_connect_timeout=CONNECT_SECONDS, **secure,
    )  # fmt: skip


def close(kind: str, connection) -> None:
    """Ends the transaction without a change, and the connection."""
    try:
        if kind == "mysql":
            # The normal close reads all the rows that the query still has.
            connection._force_close()
            return
        connection.rollback()
        connection.close()
    except Exception:  # noqa: BLE001 - the server already closed it, and there is nothing to save.
        pass


# A server that does not answer now. The numbers are the errors of a Windows connection, because their
# text is in the language of the computer. A login that the server refuses is never here: a second
# attempt with an incorrect password can block the account.
UNAVAILABLE = re.compile(
    r"refused|timed? ?out|unreachable|reset by|closed the connection|connection (was |is )?(closed|lost)|lost connection"
    r"|can't connect|cannot connect|could not translate|getaddrinfo|network-related|starting up|shutting down"
    r"|too many (clients|connections)|\b(10051|10053|10054|10060|10061|10065|11001)\b",
    re.IGNORECASE,
)
REFUSED = re.compile(r"password|authentication|access denied|login failed|logon denied", re.IGNORECASE)


def explain(kind: str, error: Exception, password: str | None) -> DatabaseError:
    """The message of the driver in one line, with the next step for a frequent cause."""
    message = " ".join(str(a) for a in error.args if a) or type(error).__name__
    # The driver then tells again about each address of the server.
    message = " ".join(message.split()).split(" Multiple connection attempts failed")[0][:400]
    if password:
        message = message.replace(password, "***")
    if re.search(r"certificate|\bssl\b|\btls\b|encrypt", message, re.IGNORECASE):
        message = message.rstrip(".") + ". To use a server without a certificate that this computer trusts, select another security option."
    code = "SOURCE_UNAVAILABLE" if UNAVAILABLE.search(message) and not REFUSED.search(message) else "VALIDATION_FAILED"
    return DatabaseError(f"{NAMES[kind]}: {message}", code)


def unique(names: list[str]) -> list[str]:
    """A name for each column. A query with a join can give the same name two times."""
    found: list[str] = []
    for position, name in enumerate(names, 1):
        base = name = name or f"column_{position}"
        number = 2
        while name in found:
            name, number = f"{base}_{number}", number + 1
        found.append(name)
    return found


def batches(kind: str, connection, query: str, values: list[Any], size: int) -> Iterator[tuple[list[str], list[Any], list[Any]]]:
    """The names, the scales and the rows of a query, in parts. The first part can have no rows."""
    # A cursor with a name leaves the rows in the PostgreSQL server until Datara reads them.
    cursor = connection.cursor("datara") if kind == "postgres" else connection.cursor()
    cursor.arraysize = size
    if values:
        if kind == "oracle":
            import oracledb

            # The default type of a date and time has no fraction of a second.
            if isinstance(values[0], datetime.datetime):
                cursor.setinputsizes(oracledb.DB_TYPE_TIMESTAMP)
        cursor.execute(query, values)
    else:
        cursor.execute(query)
    names = unique([d[0] for d in cursor.description])
    scales = [d[5] for d in cursor.description]
    rows = cursor.fetchmany(size)
    yield names, scales, rows
    while len(rows) == size:
        rows = cursor.fetchmany(size)
        yield names, scales, rows


def cell_text(value: Any) -> str:
    if isinstance(value, (bytes, bytearray, memoryview)):
        data = bytes(value)
        return data[:MAX_BINARY].hex() + ("…" if len(data) > MAX_BINARY else "")
    if isinstance(value, (list, dict, tuple)):
        return json.dumps(value, ensure_ascii=False, default=str)
    return str(value)


def column(kind: str, values: list[Any], scale: int | None):
    """One column of a part. A type that Datara does not have becomes text."""
    import pyarrow as pa

    kinds = {type(v) for v in values}
    kinds.discard(type(None))
    if not kinds:
        return pa.nulls(len(values))
    if datetime.datetime in kinds or datetime.date in kinds:
        # MySQL permits the date 0000-00-00, and its driver gives it as text.
        times = [v if isinstance(v, datetime.date) else None for v in values]
        if datetime.datetime not in kinds:
            return pa.array(times, pa.date32())
        if any(v is not None and v.tzinfo for v in times):
            # PostgreSQL gives the time of the server. In SQL Server, each value can have its own zone.
            utc = datetime.timezone.utc
            times = [v and (v.astimezone(utc) if kind == "sqlserver" else v).replace(tzinfo=None) for v in times]
        return pa.array(times, pa.timestamp("us"))
    if decimal.Decimal in kinds:
        whole = not scale and all(v is None or v == v.to_integral_value() for v in values if v is None or v.is_finite())
        values = [None if v is None or (whole and not v.is_finite()) else int(v) if whole else float(v) for v in values]
        kinds = {int if whole else float}
    if kinds <= {int, float} or kinds == {bool} or kinds == {str}:
        try:
            return pa.array(values, pa.float64()) if float in kinds else pa.array(values)
        except (OverflowError, pa.ArrowInvalid):
            pass  # The number has more than 19 digits. As text, it keeps them.
    return pa.array([None if v is None else cell_text(v) for v in values], pa.string())


def common_type(types: list[Any]):
    """The type that holds all the parts of a column."""
    import pyarrow as pa

    found = {t for t in types if not pa.types.is_null(t)}
    if len(found) == 1:
        return found.pop()
    if found and all(pa.types.is_integer(t) or pa.types.is_floating(t) for t in found):
        return pa.float64()
    return pa.string()


class Parts:
    """The parts of a result in a folder. The memory holds one part, so the size of a table has no limit."""

    def __init__(self, folder: str):
        self.folder, self.paths, self.schemas, self.rows = folder, [], [], 0

    def add(self, table) -> None:
        import pyarrow as pa

        path = os.path.join(self.folder, f"part-{len(self.paths)}.arrow")
        with pa.OSFile(path, "wb") as file, pa.ipc.new_file(file, table.schema) as writer:
            writer.write_table(table)
        self.paths.append(path)
        self.schemas.append(table.schema)
        self.rows += table.num_rows

    def schema(self):
        import pyarrow as pa

        return pa.schema([(name, common_type([s.field(name).type for s in self.schemas])) for name in self.schemas[0].names])

    def tables(self) -> Iterator[Any]:
        import pyarrow as pa

        for path in self.paths:
            with pa.OSFile(path, "rb") as file, pa.ipc.open_file(file) as reader:
                yield reader.read_all()


def fetch(kind: str, connection, query: str, values: list[Any], parts: Parts, limit: int | None = None) -> None:
    import pyarrow as pa

    size = min(BATCH_ROWS, limit or BATCH_ROWS)
    for names, scales, rows in batches(kind, connection, query, values, size):
        rows = rows[: limit - parts.rows] if limit else rows
        columns = list(zip(*rows)) if rows else [()] * len(names)
        parts.add(pa.table([column(kind, list(c), s) for c, s in zip(columns, scales)], names=names))
        if limit and parts.rows >= limit:
            return


def write(parts: Parts, output: str) -> None:
    import pyarrow.parquet as pq

    schema = parts.schema()
    with pq.ParquetWriter(output, schema, compression="zstd") as writer:
        for table in parts.tables():
            # `safe=False` permits a whole number of more than 15 digits in a column of decimals.
            writer.write_table(table.cast(schema, safe=False))


def plain(table):
    """The same table with ordinary text. Datara writes `string_view`, and some functions of Arrow do not read it."""
    import pyarrow as pa

    views = (pa.string_view(), pa.large_string())
    return table.cast(pa.schema([(f.name, pa.string() if f.type in views else f.type) for f in table.schema]))


def last_value(path: str, sync: dict[str, Any]) -> Any:
    """The highest value of the column that shows the new rows. `None` if a complete read is necessary."""
    import pyarrow.compute as pc
    import pyarrow.parquet as pq

    if sync["column"] not in pq.read_schema(path).names:
        return None
    return pc.max(plain(pq.read_table(path, columns=[sync["column"]]))[sync["column"]]).as_py()


def with_previous(path: str, sync: dict[str, Any], last: Any, new: Parts, folder: str) -> Parts | None:
    """The rows of the last read that are still current, and then the new rows. `None` if the columns changed."""
    import pyarrow as pa
    import pyarrow.compute as pc
    import pyarrow.parquet as pq

    file = pq.ParquetFile(path)
    if file.schema_arrow.names != new.schemas[0].names:
        return None
    key, changed = sync.get("key"), None
    if key:
        known = plain(file.read(columns=[key]))[key]
        changed = pa.concat_arrays([c for t in new.tables() for c in t[key].cast(known.type).chunks])
        for keys in (known, changed):
            if keys.null_count or pc.count_distinct(keys).as_py() != len(keys):
                raise DatabaseError(f"The column `{key}` has blank or repeated values, so it cannot identify a row. Select another key.")
    merged = Parts(os.path.join(folder, "merged"))
    os.makedirs(merged.folder, exist_ok=True)
    for batch in file.iter_batches(BATCH_ROWS * 5):
        table = plain(pa.Table.from_batches([batch]))
        if key:
            keep = pc.invert(pc.is_in(table[key], value_set=changed))
        else:
            # The new read starts at the last value, because rows with the same value can arrive later.
            older = pc.less(table[sync["column"]], pa.scalar(last, table.schema.field(sync["column"]).type))
            keep = pc.fill_null(older, True)
        merged.add(table.filter(keep))
    for table in new.tables():
        merged.add(table)
    return merged


def read(connection, kind: str, parameters: dict[str, Any], previous: str | None, folder: str) -> dict[str, int]:
    """Reads a query to a Parquet file. With `sync` and a previous read, it reads only the new rows."""
    query, output = checked(kind, parameters["query"]), parameters["output_path"]
    sync, limit = parameters.get("sync"), parameters.get("limit")
    last = last_value(previous, sync) if sync and previous else None
    if last is not None:
        new = Parts(os.path.join(folder, "new"))
        os.makedirs(new.folder, exist_ok=True)
        # The driver reads a `%` of a query with values as the start of a marker.
        inner = query.replace("%", "%%") if MARKERS[kind] == "%s" else query
        only_new = f"SELECT * FROM (\n{inner}\n) datara WHERE datara.{quoted(kind, sync['column'])} >= {MARKERS[kind]}"
        fetch(kind, connection, only_new, [last], new)
        merged = with_previous(previous, sync, last, new, folder)
        if merged:
            write(merged, output)
            return {"read": new.rows, "rows": merged.rows}
        connection.rollback()
    parts = Parts(folder)
    fetch(kind, connection, query, [], parts, limit)
    if sync and not limit:
        missing = [c for c in (sync["column"], sync.get("key")) if c and c not in parts.schemas[0].names]
        if missing:
            raise DatabaseError(f"The query has no column `{missing[0]}`.")
    write(parts, output)
    return {"read": parts.rows, "rows": parts.rows}


def run(operation: str, parameters: dict[str, Any], previous: str) -> dict[str, Any]:
    """The operations of a connection: `databases.test`, `databases.tables` and `databases.read`."""
    settings = parameters["connection"]
    kind, folder = settings["kind"], parameters["folder"]
    os.makedirs(folder, exist_ok=True)
    connection = None
    try:
        if operation == "databases.read":
            checked(kind, parameters["query"])
        connection = connect(settings, folder)
        if operation == "databases.read":
            return read(connection, kind, parameters, previous or None, folder)
        sql = TABLES[kind] if operation == "databases.tables" else VERSIONS[kind]
        cursor = connection.cursor()
        cursor.execute(sql)
        rows = cursor.fetchall()
        if operation == "databases.test":
            return {"version": " ".join(str(rows[0][0]).split())[:200]}
        return {
            "tables": [
                {"schema": s, "name": n, "query": f"SELECT * FROM {quoted(kind, s)}.{quoted(kind, n)}"} for s, n in rows
            ]
        }
    except DatabaseError:
        raise
    except Exception as error:  # noqa: BLE001 - each driver has its own errors, and the user needs the text.
        raise explain(kind, error, settings.get("password")) from None
    finally:
        if connection is not None:
            close(kind, connection)

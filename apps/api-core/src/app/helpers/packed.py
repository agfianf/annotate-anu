"""Many rows of numbers from Postgres straight into numpy.

Row by row, the driver makes a Python object of every number, which takes far longer than the query. Here Postgres puts all rows into one string of bytes, which numpy reads as it is.
"""

from math import nan
from typing import Literal

import numpy as np
from sqlalchemy import ColumnElement, Float, Integer, Select, cast, func, literal
from sqlalchemy.dialects.postgresql import BIT, BYTEA
from sqlalchemy.ext.asyncio import AsyncConnection

#: `number` has NaN where the database has nothing. `id` is the 16 bytes of a UUID, `bits` an uint8 for each 8 bits
Form = Literal["number", "whole", "id", "bits"]

Columns = dict[str, tuple[Form, ColumnElement]]


def _packed(form: Form, value: ColumnElement) -> tuple[ColumnElement, list[tuple]]:
    """How Postgres writes the value, and how numpy reads it."""
    if form == "number":
        return func.float8send(func.coalesce(cast(value, Float), literal(nan, Float))), [(">f8",)]
    if form == "whole":
        return func.int4send(cast(value, Integer)), [(">i4",)]
    if form == "id":
        return func.uuid_send(value), [("S16",)]
    size = value.type.length
    none = cast(literal(0), Integer).cast(BIT(size))
    # Four bytes say how many bits there are
    return func.bit_send(func.coalesce(value, none)), [("V4",), ("u1", (size // 8,))]


async def read_columns(
    connection: AsyncConnection, source: Select, columns: Columns
) -> dict[str, np.ndarray]:
    """These columns of all rows of `source`, whose own columns do not matter. The rows are in no order."""
    row, fields = None, []
    for name, (form, value) in columns.items():
        part, kinds = _packed(form, value)
        row = part if row is None else row.op("||", return_type=BYTEA)(part)
        fields += [(f"{name}:{n}", *kind) for n, kind in enumerate(kinds, start=1 - len(kinds))]
    every = func.string_agg(row, cast(literal(b""), BYTEA))
    packed = await connection.scalar(source.with_only_columns(every))
    rows = np.frombuffer(packed or b"", dtype=fields)
    return {
        name: rows[f"{name}:0"].astype(rows[f"{name}:0"].dtype.newbyteorder("="))
        for name in columns
    }

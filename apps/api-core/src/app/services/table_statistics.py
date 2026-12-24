"""Fresh planner statistics right after a large write.

Until autovacuum gets to a table, Postgres plans queries as if the rows just written were not there, and can pick a very slow plan. ANALYZE samples the table, so it takes about as long on a large one as on a small one.
"""

from fastapi import BackgroundTasks, Request
from sqlalchemy import Table, text
from sqlalchemy.ext.asyncio import AsyncEngine

from app.helpers.logger import logger

#: A request that writes more rows than this gets the tables it wrote analyzed
LARGE_WRITE_ROWS = 5000


async def analyze(engine: AsyncEngine, *tables: Table) -> None:
    """Refresh the statistics of `tables`. A failure is only logged: the data is already saved."""
    names = ", ".join(table.name for table in tables)
    try:
        async with engine.connect() as connection:
            await connection.execution_options(isolation_level="AUTOCOMMIT")
            # A table another session is already analyzing is left to it rather than waited for
            await connection.execute(text(f"ANALYZE (SKIP_LOCKED) {names}"))
    except Exception as error:
        logger.warning(f"Could not analyze {names}: {error}")


def analyze_after_large_write(
    background: BackgroundTasks, request: Request, rows: int, *tables: Table
) -> None:
    """After a large write, analyze the tables once the response is sent, by when it is committed."""
    if rows > LARGE_WRITE_ROWS:
        background.add_task(analyze, request.state.engine, *tables)

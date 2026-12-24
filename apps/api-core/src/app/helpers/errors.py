"""What to tell a client about an exception nobody meant for them.

The text of an unexpected exception can hold SQL, parameters, file paths or internal addresses. It goes to the log under a reference number, and only the number is answered.
"""

from uuid import uuid4

from app.helpers.logger import logger


class RefusalError(ValueError):
    """Work refused for a reason worded for the user."""


def reference_message(error_id: str) -> str:
    return f"Something went wrong on the server. Error reference: {error_id}"


def unexpected_message(error: BaseException, doing: str) -> str:
    """Log an unexpected exception and give the message to answer with in its place."""
    error_id = uuid4().hex[:12]
    logger.error(f"Unhandled exception {error_id} while {doing}", exc_info=error)
    return reference_message(error_id)


def public_message(error: BaseException, doing: str) -> str:
    """The exception's own words if this code wrote them for the user, a reference otherwise.

    A plain `ValueError` does not count: libraries raise those too, some with a server path in them.
    """
    if isinstance(error, RefusalError):
        return str(error)
    return unexpected_message(error, doing)

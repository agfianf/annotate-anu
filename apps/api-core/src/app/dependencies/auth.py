"""Authentication dependencies for route protection."""

from collections.abc import Callable
from typing import Annotated, TypeVar
from uuid import UUID

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy.ext.asyncio import AsyncConnection

from app.core.security import (
    decode_token,
    is_from_before,
    is_personal_token,
    verify_token_type,
)
from app.dependencies.database import get_async_conn
from app.repositories.user import UserAsyncRepository
from app.schemas.auth import UserBase
from app.services.access_token import AccessTokenService

# OAuth2 scheme for bearer token
oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/v1/auth/login")

Endpoint = TypeVar("Endpoint", bound=Callable)


def only_reads(endpoint: Endpoint) -> Endpoint:
    """Mark a POST route that changes nothing, so that a read-only token may use it. Goes below the route decorator."""
    endpoint.only_reads = True
    return endpoint


def _may_change_something(request: Request) -> bool:
    """Whether a request may change data. Every method but GET and HEAD counts, unless its route is marked with `only_reads`."""
    return request.method not in ("GET", "HEAD") and not getattr(
        request.scope.get("endpoint"), "only_reads", False
    )


async def get_current_user(
    request: Request,
    token: Annotated[str, Depends(oauth2_scheme)],
    connection: Annotated[AsyncConnection, Depends(get_async_conn)],
) -> UserBase:
    """Validate a JWT or a personal access token and return its user.

    Parameters
    ----------
    request : Request
        The request, which a read-only token may not use to change something
    token : str
        JWT access token or personal access token from Authorization header
    connection : AsyncConnection
        Database connection

    Returns
    -------
    UserBase
        Current authenticated user

    Raises
    ------
    HTTPException
        401 if token is invalid, older than the user's password, or user not found, 403 if a read-only token is used to change something
    """
    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )

    if is_personal_token(token):
        found = await AccessTokenService.authenticate(connection, token)
        if not found:
            raise credentials_exception
        owner, row = found
        if row["is_read_only"] and _may_change_something(request):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="This access token can only read",
            )
        return owner

    # Decode token
    payload = decode_token(token)
    if not payload:
        raise credentials_exception

    # Verify it's an access token
    if not verify_token_type(payload, "access"):
        raise credentials_exception

    # Get user ID from token
    user_id_str = payload.get("sub")
    if not user_id_str:
        raise credentials_exception

    try:
        user_id = UUID(user_id_str)
    except ValueError:
        raise credentials_exception

    # Get user from database
    found = await UserAsyncRepository.get_with_password_change(connection, user_id)
    if not found:
        raise credentials_exception
    user, password_changed_at = found

    # A new password ends what was signed in with the old one
    if is_from_before(payload, password_changed_at):
        raise credentials_exception

    return user


async def get_current_active_user(
    current_user: Annotated[UserBase, Depends(get_current_user)],
) -> UserBase:
    """Ensure current user is active.

    Parameters
    ----------
    current_user : UserBase
        Current authenticated user

    Returns
    -------
    UserBase
        Active user

    Raises
    ------
    HTTPException
        403 if user is not active
    """
    if not current_user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account is deactivated",
        )
    return current_user


def refuse_personal_token(token: str) -> None:
    """Raise 403 for what needs the person and not a program that acts for them."""
    if is_personal_token(token):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="An access token cannot do this. Sign in with your password",
        )


async def get_signed_in_user(
    token: Annotated[str, Depends(oauth2_scheme)],
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
) -> UserBase:
    """Ensure the current user signed in with their password, and is not a program with a personal access token."""
    refuse_personal_token(token)
    return current_user


async def get_admin_user(
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
) -> UserBase:
    """Ensure current user is an admin.

    Parameters
    ----------
    current_user : UserBase
        Current authenticated user

    Returns
    -------
    UserBase
        Admin user

    Raises
    ------
    HTTPException
        403 if user is not an admin
    """
    if current_user.role != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin access required",
        )
    return current_user


async def get_signed_in_admin(
    token: Annotated[str, Depends(oauth2_scheme)],
    current_user: Annotated[UserBase, Depends(get_admin_user)],
) -> UserBase:
    """Ensure the current user is an admin who signed in with their password.

    For deciding who gets in and with which role: with a token that leaked, somebody could otherwise make an admin account of their own, which stays when the token is withdrawn.
    """
    refuse_personal_token(token)
    return current_user

"""Personal access tokens: how a program acts as a user without their password."""

from datetime import datetime, timedelta, timezone
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy.ext.asyncio import AsyncConnection

from app.core.security import create_personal_token, hash_token
from app.repositories.access_token import AccessTokenRepository
from app.repositories.user import UserAsyncRepository
from app.schemas.access_token import AccessTokenCreate, AccessTokenCreated, AccessTokenResponse
from app.schemas.auth import UserBase

#: An agent sends many requests a second, and each note of a use is a write
NOTE_USE_EVERY = timedelta(minutes=1)


class AccessTokenService:
    """Business rules for personal access tokens."""

    @staticmethod
    async def create(
        connection: AsyncConnection, user_id: UUID, payload: AccessTokenCreate
    ) -> AccessTokenCreated:
        token = create_personal_token()
        row = await AccessTokenRepository.create(
            connection,
            {
                "user_id": user_id,
                "name": payload.name,
                "token_hash": hash_token(token),
                "is_read_only": payload.is_read_only,
                "expires_at": datetime.now(timezone.utc) + timedelta(days=payload.expires_in_days),
            },
        )
        return AccessTokenCreated(**row, token=token)

    @staticmethod
    async def list_own(connection: AsyncConnection, user_id: UUID) -> list[AccessTokenResponse]:
        rows = await AccessTokenRepository.list_for_user(connection, user_id)
        return [AccessTokenResponse(**row) for row in rows]

    @staticmethod
    async def withdraw(
        connection: AsyncConnection, token_id: UUID, user_id: UUID
    ) -> AccessTokenResponse:
        row = await AccessTokenRepository.revoke(connection, token_id, user_id)
        if not row:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Token not found")
        return AccessTokenResponse(**row)

    @staticmethod
    async def authenticate(connection: AsyncConnection, token: str) -> tuple[UserBase, dict] | None:
        """The owner of a token and its row, or None when it is unknown, expired or withdrawn.

        Whether the owner is still active is up to the caller, as it is for a sign-in. Commits, so call it before anything else is written on the connection.
        """
        row = await AccessTokenRepository.get_valid(connection, hash_token(token))
        if not row:
            return None
        owner = await UserAsyncRepository.get_by_id(connection, row["user_id"])
        if not owner:
            return None

        last_used = row["last_used_at"]
        if not last_used or last_used < datetime.now(timezone.utc) - NOTE_USE_EVERY:
            await AccessTokenRepository.note_use(connection, row["id"], NOTE_USE_EVERY)
            # At once: routes that only read never commit, and until then other requests with this token would wait for the row
            await connection.commit()
        return owner, row

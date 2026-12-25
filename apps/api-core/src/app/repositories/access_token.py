"""Repository layer for personal access tokens."""

from datetime import timedelta
from uuid import UUID

from sqlalchemy import func, insert, or_, select, update
from sqlalchemy.ext.asyncio import AsyncConnection

from app.models.access_token import personal_access_tokens as tokens


class AccessTokenRepository:
    """Async repository for personal access tokens."""

    @staticmethod
    async def create(connection: AsyncConnection, data: dict) -> dict:
        result = await connection.execute(insert(tokens).values(**data).returning(tokens))
        return dict(result.mappings().one())

    @staticmethod
    async def list_for_user(connection: AsyncConnection, user_id: UUID) -> list[dict]:
        """Every token of a user, newest first, the expired and withdrawn ones included."""
        result = await connection.execute(
            select(tokens).where(tokens.c.user_id == user_id).order_by(tokens.c.created_at.desc())
        )
        return [dict(row) for row in result.mappings()]

    @staticmethod
    async def get_valid(connection: AsyncConnection, token_hash: str) -> dict | None:
        """The token with this hash, unless it has expired or was withdrawn."""
        result = await connection.execute(
            select(tokens).where(
                tokens.c.token_hash == token_hash,
                tokens.c.revoked_at.is_(None),
                tokens.c.expires_at > func.now(),
            )
        )
        row = result.mappings().first()
        return dict(row) if row else None

    @staticmethod
    async def note_use(
        connection: AsyncConnection, token_id: UUID, unless_within: timedelta
    ) -> None:
        """Store that a token is used now, unless that was noted within `unless_within` already."""
        await connection.execute(
            update(tokens)
            .where(
                tokens.c.id == token_id,
                or_(
                    tokens.c.last_used_at.is_(None),
                    tokens.c.last_used_at < func.now() - unless_within,
                ),
            )
            .values(last_used_at=func.now())
        )

    @staticmethod
    async def revoke(connection: AsyncConnection, token_id: UUID, user_id: UUID) -> dict | None:
        """Withdraw a token of this user. One that was withdrawn before keeps its time."""
        result = await connection.execute(
            update(tokens)
            .where(tokens.c.id == token_id, tokens.c.user_id == user_id)
            .values(revoked_at=func.coalesce(tokens.c.revoked_at, func.now()))
            .returning(tokens)
        )
        row = result.mappings().first()
        return dict(row) if row else None

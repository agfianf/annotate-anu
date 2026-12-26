"""Repository layer for user data access."""

from datetime import datetime, timezone
from uuid import UUID

from sqlalchemy import delete, func, insert, literal_column, select, union_all, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncConnection

from app.models.job import jobs
from app.models.project import project_members
from app.models.task import tasks
from app.models.user import refresh_tokens, users
from app.schemas.auth import UserBase


class UserStatements:
    """SQL statement builders for user operations."""

    @staticmethod
    def select_by_id(user_id: UUID):
        """Build SELECT statement for user by ID.

        Parameters
        ----------
        user_id : UUID
            User identifier

        Returns
        -------
        Select
            SQLAlchemy select statement
        """
        return select(users).where(
            users.c.id == user_id,
            users.c.deleted_at.is_(None),
        )

    @staticmethod
    def select_by_email(email: str):
        """Build SELECT statement for user by email.

        Parameters
        ----------
        email : str
            User email

        Returns
        -------
        Select
            SQLAlchemy select statement
        """
        return select(users).where(
            users.c.email == email,
            users.c.deleted_at.is_(None),
        )

    @staticmethod
    def select_by_username(username: str):
        """Build SELECT statement for user by username.

        Parameters
        ----------
        username : str
            Username

        Returns
        -------
        Select
            SQLAlchemy select statement
        """
        return select(users).where(
            users.c.username == username,
            users.c.deleted_at.is_(None),
        )

    @staticmethod
    def insert_user(data: dict):
        """Build INSERT statement for new user.

        Parameters
        ----------
        data : dict
            User data

        Returns
        -------
        Insert
            SQLAlchemy insert statement
        """
        return insert(users).values(**data).returning(users)

    @staticmethod
    def update_user(user_id: UUID, data: dict):
        """Build UPDATE statement for user.

        Parameters
        ----------
        user_id : UUID
            User identifier
        data : dict
            Updated fields

        Returns
        -------
        Update
            SQLAlchemy update statement
        """
        data["updated_at"] = datetime.now(timezone.utc)
        return update(users).where(users.c.id == user_id).values(**data).returning(users)


class RefreshTokenStatements:
    """SQL statement builders for refresh token operations."""

    @staticmethod
    def insert_token(data: dict):
        """Build INSERT statement for refresh token."""
        return insert(refresh_tokens).values(**data).returning(refresh_tokens)

    @staticmethod
    def select_by_hash(token_hash: str):
        """Build SELECT statement for token by hash."""
        return select(refresh_tokens).where(
            refresh_tokens.c.token_hash == token_hash,
            refresh_tokens.c.is_revoked == False,  # noqa: E712
        )

    @staticmethod
    def revoke_token(token_hash: str):
        """Build UPDATE statement to revoke a token."""
        return (
            update(refresh_tokens)
            .where(refresh_tokens.c.token_hash == token_hash)
            .values(is_revoked=True)
        )

    @staticmethod
    def revoke_all_user_tokens(user_id: UUID, keep_hash: str | None = None):
        """Build UPDATE statement to revoke all user tokens, except the one with `keep_hash`."""
        stmt = update(refresh_tokens).where(refresh_tokens.c.user_id == user_id)
        if keep_hash is not None:
            stmt = stmt.where(refresh_tokens.c.token_hash != keep_hash)
        return stmt.values(is_revoked=True)


class UserAsyncRepository:
    """Async repository for user operations."""

    @staticmethod
    async def get_by_id(
        connection: AsyncConnection, user_id: UUID, *, for_sign_in: bool = False
    ) -> UserBase | None:
        """Retrieve user by ID.

        Parameters
        ----------
        connection : AsyncConnection
            Database connection
        user_id : UUID
            User identifier
        for_sign_in : bool
            Keep the password from changing until the transaction ends, as in :meth:`get_by_email`

        Returns
        -------
        UserBase | None
            User data or None if not found
        """
        stmt = UserStatements.select_by_id(user_id)
        if for_sign_in:
            stmt = stmt.with_for_update(read=True)
        result = await connection.execute(stmt)
        row = result.fetchone()

        if not row:
            return None

        return UserBase(**dict(row._mapping))

    @staticmethod
    async def get_with_password_change(
        connection: AsyncConnection, user_id: UUID
    ) -> tuple[UserBase, datetime | None] | None:
        """A user, and when their password last changed. Apart from :class:`UserBase`, which goes on to routes that have no use for the time."""
        result = await connection.execute(UserStatements.select_by_id(user_id))
        row = result.mappings().first()
        return (UserBase(**row), row["password_changed_at"]) if row else None

    @staticmethod
    async def get_password_hash(connection: AsyncConnection, user_id: UUID) -> str | None:
        """The stored password hash of a user, which :class:`UserBase` leaves out on purpose.

        Read it to change it: the row stays locked until the transaction ends, so a second change and a sign-in wait and then see the new hash.
        """
        stmt = UserStatements.select_by_id(user_id).with_only_columns(users.c.hashed_password)
        return await connection.scalar(stmt.with_for_update(key_share=True))

    @staticmethod
    async def get_by_email(
        connection: AsyncConnection, email: str, *, for_sign_in: bool = False
    ) -> dict | None:
        """Retrieve user by email (includes hashed_password for auth).

        Parameters
        ----------
        connection : AsyncConnection
            Database connection
        email : str
            User email
        for_sign_in : bool
            Keep the password from changing until the transaction ends, so that a change finds the session of this sign-in and can end it. Sign-ins do not wait for each other

        Returns
        -------
        dict | None
            User data including hashed_password, or None if not found
        """
        stmt = UserStatements.select_by_email(email)
        if for_sign_in:
            stmt = stmt.with_for_update(read=True)
        result = await connection.execute(stmt)
        row = result.fetchone()

        if not row:
            return None

        return dict(row._mapping)

    @staticmethod
    async def get_by_username(connection: AsyncConnection, username: str) -> dict | None:
        """Retrieve user by username.

        Parameters
        ----------
        connection : AsyncConnection
            Database connection
        username : str
            Username

        Returns
        -------
        dict | None
            User data or None if not found
        """
        stmt = UserStatements.select_by_username(username)
        result = await connection.execute(stmt)
        row = result.fetchone()

        if not row:
            return None

        return dict(row._mapping)

    @staticmethod
    async def create(connection: AsyncConnection, data: dict) -> UserBase:
        """Create new user.

        Parameters
        ----------
        connection : AsyncConnection
            Database connection
        data : dict
            User data

        Returns
        -------
        UserBase
            Created user

        Raises
        ------
        ValueError
            If email or username already exists
        """
        try:
            stmt = UserStatements.insert_user(data)
            result = await connection.execute(stmt)
            row = result.fetchone()
            return UserBase(**dict(row._mapping))
        except IntegrityError as e:
            error_msg = str(e.orig)
            if "email" in error_msg:
                raise ValueError(f"Email '{data.get('email')}' is already registered")
            elif "username" in error_msg:
                raise ValueError(f"Username '{data.get('username')}' is already taken")
            raise ValueError("User already exists")

    @staticmethod
    async def update(connection: AsyncConnection, user_id: UUID, data: dict) -> UserBase | None:
        """Update existing user.

        Parameters
        ----------
        connection : AsyncConnection
            Database connection
        user_id : UUID
            User identifier
        data : dict
            Updated fields

        Returns
        -------
        UserBase | None
            Updated user or None if not found
        """
        stmt = UserStatements.update_user(user_id, data)
        result = await connection.execute(stmt)
        row = result.fetchone()

        if not row:
            return None

        return UserBase(**dict(row._mapping))

    @staticmethod
    async def list_all(connection: AsyncConnection) -> list[dict]:
        """Every account, newest first, soft-deleted ones included (the admin view)."""
        result = await connection.execute(select(users).order_by(users.c.created_at.desc()))
        return [dict(row) for row in result.mappings().all()]

    @staticmethod
    async def list_active_outside_project(
        connection: AsyncConnection, project_id: int
    ) -> list[dict]:
        """Accounts that could be added to a project: active, not deleted and without a membership."""
        member_ids = select(project_members.c.user_id).where(
            project_members.c.project_id == project_id
        )
        result = await connection.execute(
            select(users.c.id, users.c.email, users.c.username, users.c.full_name)
            .where(
                users.c.is_active.is_(True),
                users.c.deleted_at.is_(None),
                users.c.id.not_in(member_ids),
            )
            .order_by(users.c.full_name, users.c.username)
        )
        return [dict(row) for row in result.mappings().all()]

    @staticmethod
    async def set_fields(connection: AsyncConnection, user_id: UUID, data: dict) -> dict | None:
        """Write `data` as it is on any account, soft-deleted ones included. Unlike :meth:`update`, `updated_at` is left alone."""
        result = await connection.execute(
            update(users).where(users.c.id == user_id).values(**data).returning(users)
        )
        row = result.mappings().first()
        return dict(row) if row else None

    @staticmethod
    async def delete(connection: AsyncConnection, user_id: UUID) -> bool:
        """Delete an account; the database cascades to what it owns."""
        result = await connection.execute(
            delete(users).where(users.c.id == user_id).returning(users.c.id)
        )
        return result.scalar_one_or_none() is not None

    @staticmethod
    async def get_user_count(connection: AsyncConnection) -> int:
        """Get total count of non-deleted users.

        Parameters
        ----------
        connection : AsyncConnection
            Database connection

        Returns
        -------
        int
            Total count of users
        """
        stmt = select(func.count()).select_from(users).where(users.c.deleted_at.is_(None))
        result = await connection.execute(stmt)
        return result.scalar() or 0


class UserAssignmentRepository:
    """The tasks and jobs assigned to a user."""

    @staticmethod
    async def counts(
        connection: AsyncConnection, user_id: UUID, done_statuses: list[str]
    ) -> dict[str, int]:
        """Assigned tasks, assigned jobs, and assigned jobs in one of `done_statuses`."""
        own_jobs = select(func.count()).select_from(jobs).where(jobs.c.assignee_id == user_id)
        result = await connection.execute(
            select(
                select(func.count())
                .select_from(tasks)
                .where(tasks.c.assignee_id == user_id)
                .scalar_subquery()
                .label("assigned_tasks"),
                own_jobs.scalar_subquery().label("assigned_jobs"),
                own_jobs.where(jobs.c.status.in_(done_statuses))
                .scalar_subquery()
                .label("completed_jobs"),
            )
        )
        return dict(result.mappings().one())

    @staticmethod
    async def recent(connection: AsyncConnection, user_id: UUID) -> list[dict]:
        """The user's five latest tasks and five latest jobs, merged newest first. A job is named after its id."""
        recent_tasks = (
            select(
                tasks.c.id,
                literal_column("'task'").label("type"),
                tasks.c.name,
                tasks.c.status,
                tasks.c.updated_at,
            )
            .where(tasks.c.assignee_id == user_id)
            .order_by(tasks.c.updated_at.desc(), tasks.c.id.desc())
            .limit(5)
        )
        recent_jobs = (
            select(
                jobs.c.id,
                literal_column("'job'").label("type"),
                func.concat("Job #", jobs.c.id).label("name"),
                jobs.c.status,
                jobs.c.updated_at,
            )
            .where(jobs.c.assignee_id == user_id)
            .order_by(jobs.c.updated_at.desc(), jobs.c.id.desc())
            .limit(5)
        )
        result = await connection.execute(
            union_all(recent_tasks, recent_jobs)
            .order_by(
                literal_column("updated_at").desc(),
                literal_column("type"),
                literal_column("id").desc(),
            )
            .limit(10)
        )
        return [dict(row) for row in result.mappings().all()]


class RefreshTokenRepository:
    """Repository for refresh token operations."""

    @staticmethod
    async def create(connection: AsyncConnection, data: dict) -> None:
        """Store refresh token hash."""
        stmt = RefreshTokenStatements.insert_token(data)
        await connection.execute(stmt)

    @staticmethod
    async def get_by_hash(connection: AsyncConnection, token_hash: str) -> dict | None:
        """Get token by hash."""
        stmt = RefreshTokenStatements.select_by_hash(token_hash)
        result = await connection.execute(stmt)
        row = result.fetchone()
        return dict(row._mapping) if row else None

    @staticmethod
    async def revoke(connection: AsyncConnection, token_hash: str) -> None:
        """Revoke a refresh token."""
        stmt = RefreshTokenStatements.revoke_token(token_hash)
        await connection.execute(stmt)

    @staticmethod
    async def revoke_all_for_user(
        connection: AsyncConnection, user_id: UUID, keep_hash: str | None = None
    ) -> None:
        """Revoke all tokens for a user (logout everywhere), except the one with `keep_hash`."""
        stmt = RefreshTokenStatements.revoke_all_user_tokens(user_id, keep_hash)
        await connection.execute(stmt)

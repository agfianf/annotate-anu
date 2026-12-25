"""Personal access tokens of the signed-in user."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, status

from app.dependencies.auth import get_signed_in_user
from app.dependencies.database import TransactionConn
from app.helpers.response_api import JsonResponse
from app.schemas.access_token import AccessTokenCreate, AccessTokenCreated, AccessTokenResponse
from app.schemas.auth import UserBase
from app.services.access_token import AccessTokenService

router = APIRouter(prefix="/api/v1/auth/tokens", tags=["Authentication"])

#: A token manages no tokens: whoever finds one could otherwise make a second that outlives it, or withdraw the others
SignedInUser = Annotated[UserBase, Depends(get_signed_in_user)]


@router.post(
    "",
    response_model=JsonResponse[AccessTokenCreated, None],
    status_code=status.HTTP_201_CREATED,
)
async def create_token(
    payload: AccessTokenCreate, current_user: SignedInUser, connection: TransactionConn
):
    """Create a token with which a program can act as you. This answer is the only one that holds it."""
    created = await AccessTokenService.create(connection, current_user.id, payload)
    return JsonResponse(data=created, message="Token created", status_code=status.HTTP_201_CREATED)


@router.get("", response_model=JsonResponse[list[AccessTokenResponse], None])
async def list_tokens(current_user: SignedInUser, connection: TransactionConn):
    """Your tokens, newest first, the expired and withdrawn ones included."""
    found = await AccessTokenService.list_own(connection, current_user.id)
    return JsonResponse(
        data=found, message=f"Found {len(found)} token(s)", status_code=status.HTTP_200_OK
    )


@router.delete("/{token_id}", response_model=JsonResponse[AccessTokenResponse, None])
async def withdraw_token(token_id: UUID, current_user: SignedInUser, connection: TransactionConn):
    """Withdraw a token of yours. It is refused from the next request on."""
    withdrawn = await AccessTokenService.withdraw(connection, token_id, current_user.id)
    return JsonResponse(data=withdrawn, message="Token withdrawn", status_code=status.HTTP_200_OK)

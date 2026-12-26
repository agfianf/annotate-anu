"""What every tool module builds on: declaring tools, reaching the API, asking the user, and answering with pictures."""

from collections.abc import Callable
from dataclasses import dataclass, field
from hashlib import sha256
from typing import Annotated, Any, Literal, TypeVar

import httpx
from mcp.server.mcpserver import (
    AcceptedElicitation,
    CancelledElicitation,
    Context,
    Elicit,
    ElicitationResult,
    Resolve,
)
from mcp.server.mcpserver.exceptions import ToolError
from mcp.types import CallToolResult, ImageContent, TextContent, ToolAnnotations
from pydantic import BaseModel, BeforeValidator, Field

from .auth import BearerToken, SignedInUser
from .client import Api
from .config import Settings, Transport

Kind = Literal["read", "write", "destructive"]
Visibility = tuple[Literal["model", "app"], ...]
Fn = TypeVar("Fn", bound=Callable[..., Any])


@dataclass(frozen=True)
class ToolSpec:
    fn: Callable[..., Any]
    title: str
    kind: Kind
    idempotent: bool
    transport: Transport | None
    app: str | None
    visibility: Visibility | None = None

    @property
    def annotations(self) -> ToolAnnotations:
        if self.kind == "read":
            return ToolAnnotations(title=self.title, read_only_hint=True, open_world_hint=False)
        return ToolAnnotations(
            title=self.title,
            read_only_hint=False,
            destructive_hint=self.kind == "destructive",
            idempotent_hint=self.idempotent,
            open_world_hint=False,
        )


@dataclass
class Toolset:
    """The tools of one module, in the order they are declared. The server decides which of them to offer."""

    name: str
    specs: list[ToolSpec] = field(default_factory=list)

    def tool(
        self,
        title: str,
        kind: Kind,
        *,
        idempotent: bool = False,
        transport: Transport | None = None,
        app: str | None = None,
        visibility: Visibility | None = None,
    ) -> Callable[[Fn], Fn]:
        """Declare a tool. Its name is the function's, its description the docstring.

        `kind` is "read" when nothing changes, "destructive" when something is lost or hard to take back, otherwise "write". `transport` limits it to one transport. `app` is the `ui://` page that shows its result, and `visibility` says who may call a tool with a page: `("app",)` asks the host to hide it from the model, which not every host does.
        """

        def keep(fn: Fn) -> Fn:
            self.specs.append(ToolSpec(fn, title, kind, idempotent, transport, app, visibility))
            return fn

        return keep


@dataclass
class Backend:
    """What lives as long as the server does."""

    http: httpx.AsyncClient
    settings: Settings
    transport: Transport
    user: SignedInUser


def get_api(ctx: Context[Backend]) -> Api:
    """AnnotateANU as the caller sees it."""
    backend = ctx.request_context.lifespan_context
    if backend.transport == "stdio":
        fixed = backend.settings.access_token
        tokens = BearerToken(fixed.get_secret_value()) if fixed else backend.user
        return Api(backend.http, backend.settings, tokens)
    scheme, _, token = (ctx.headers or {}).get("authorization", "").partition(" ")
    if scheme.lower() != "bearer" or not token.strip():
        raise ToolError("This request has no AnnotateANU token")
    return Api(backend.http, backend.settings, BearerToken(token.strip()))


#: The first parameter of a tool that talks to AnnotateANU. The agent does not see it.
ApiDep = Annotated[Api, Resolve(get_api)]


class Confirmation(BaseModel):
    confirm: bool = Field(description="Go ahead?")


#: What a tool gets from a resolver that ends in `ask_user`: the whole outcome, so that a no can be told from a broken call.
Answer = ElicitationResult[Confirmation]

ConfirmFlag = Annotated[
    str | None,
    # An agent that says `true` gets the question like everybody else, not a complaint about types
    BeforeValidator(lambda given: str(given) if isinstance(given, bool) else given),
    Field(
        max_length=20,
        description="Leave out at first. If the call is refused with a question and a code, give the code once the user has agreed to exactly that",
    ),
]


def ask_user(
    ctx: Context[Any], question: str, confirm: str | None
) -> Confirmation | Elicit[Confirmation]:
    """Have a person agree to a change. For use in a resolver, with the tool's own `confirm` argument.

    A client that can ask does so, whatever the agent claims in `confirm`. For the others the agent has to ask in the conversation first, and gives the code of the question back. So it cannot skip the question, and a yes to old numbers does not count for new ones. The question has to come out the same when the call is resumed, so build it from the arguments and from what the API says, never from a time or a random id.
    """
    capabilities = ctx.client_capabilities
    elicitation = capabilities.elicitation if capabilities else None
    # A client that names no mode means forms
    if elicitation and (elicitation.form is not None or elicitation.url is None):
        return Elicit(question, Confirmation)
    code = sha256(question.encode()).hexdigest()[:6]
    if confirm == code:
        return Confirmation(confirm=True)
    raise ToolError(
        f'{question} Nothing was changed yet. Ask the user, and once they agree call again with confirm="{code}"'
    )


def require(answer: Answer) -> None:
    """Go on only with a yes."""
    if isinstance(answer, AcceptedElicitation) and answer.data.confirm:
        return
    if isinstance(answer, CancelledElicitation):
        raise ToolError("The user closed the question without an answer. Nothing was changed")
    raise ToolError(
        "The user said no. Nothing was changed. Do not ask again unless they bring it up"
    )


def check_unchanged(asked: object, now: object) -> None:
    """Refuse when what the user agreed to is no longer what would happen.

    A question can stay open for minutes, and older clients are asked in the middle of the call. So a tool works out again what it is about to do, after the answer and right before doing it.
    """
    if asked != now:
        raise ToolError(
            "Nothing was changed: while the user was deciding, what they were asked about has changed. Look again, then call again so that they are asked about it as it is now"
        )


def quoted(name: str) -> str:
    """A name in a question to the user. Others chose it, so it must not pass for a part of the question."""
    flat = " ".join(name.split())
    return repr(flat if len(flat) <= 60 else f"{flat[:59]}…")


def with_pictures(answer: BaseModel, *pictures: ImageContent) -> CallToolResult:
    """Pictures together with their data. Declare the tool as returning `Annotated[CallToolResult, TheModel]`."""
    text = TextContent(type="text", text=answer.model_dump_json(exclude_none=True))
    return CallToolResult(
        content=[*pictures, text], structured_content=answer.model_dump(mode="json")
    )

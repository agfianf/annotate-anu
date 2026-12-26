"""The `annotateanu-mcp` command."""

import argparse
import getpass
import sys

import httpx
from pydantic import ValidationError

from . import __version__
from .auth import save_credentials
from .config import Settings


def login(settings: Settings, email: str | None) -> int:
    """Sign in once and keep the refresh token, so that no password has to stand in a client's settings."""
    email = email or settings.email or input("Email: ").strip()
    password = getpass.getpass("Password: ")
    try:
        response = httpx.post(
            f"{settings.core_url}/api/v1/auth/login",
            data={"username": email, "password": password},
            timeout=settings.request_timeout,
        )
    except httpx.HTTPError:
        print(f"AnnotateANU does not answer at {settings.core_url}", file=sys.stderr)
        return 1
    if response.is_error:
        print("AnnotateANU refused this email or password", file=sys.stderr)
        return 1
    answer = response.json()["data"]
    save_credentials(settings.credentials_file, settings.core_url, answer["refresh_token"])
    print(f"Signed in as {answer['user']['username']}. Saved in {settings.credentials_file}")
    return 0


def serve_http(settings: Settings) -> int:
    import uvicorn

    from .server import create_http_app

    uvicorn.run(create_http_app(settings), host=settings.http_host, port=settings.http_port)
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(
        prog="annotateanu-mcp", description="MCP server of AnnotateANU"
    )
    parser.add_argument("--version", action="version", version=__version__)
    commands = parser.add_subparsers(dest="command")
    commands.add_parser("stdio", help="Answer one client over standard input and output (default)")
    commands.add_parser("http", help="Answer clients over Streamable HTTP, each with its own token")
    sign_in = commands.add_parser("login", help="Sign in for stdio and keep the sign-in")
    sign_in.add_argument("--email")
    commands.add_parser("logout", help="Forget the sign-in")
    arguments = parser.parse_args()

    try:
        settings = Settings()
    except ValidationError as error:
        print(error, file=sys.stderr)
        return 2
    if arguments.command == "login":
        return login(settings, arguments.email)
    if arguments.command == "logout":
        settings.credentials_file.unlink(missing_ok=True)
        print("Signed out")
        return 0
    if arguments.command == "http":
        return serve_http(settings)

    from .server import create_server

    create_server(settings).run()
    return 0

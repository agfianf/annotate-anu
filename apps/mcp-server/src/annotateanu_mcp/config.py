"""Settings, read from `ANNOTATEANU_*` environment variables."""

from pathlib import Path
from typing import Annotated, Literal

from pydantic import Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

Transport = Literal["stdio", "http"]


def _config_home() -> Path:
    return Path.home() / ".config" / "annotateanu-mcp"


class Settings(BaseSettings):
    """Where AnnotateANU is, who signs in, and what an agent may do there."""

    model_config = SettingsConfigDict(
        env_prefix="ANNOTATEANU_", env_ignore_empty=True, extra="ignore"
    )

    core_url: str = Field("http://localhost:18711", description="api-core")
    sam3_url: str = Field("http://localhost:18710", description="The SAM3 service")
    web_url: str = Field(
        "http://localhost:18712", description="The web app, for links that a person can open"
    )

    # Who signs in over stdio. Over HTTP every request brings its own token and none of these is used.
    email: str | None = None
    password: SecretStr | None = None
    access_token: SecretStr | None = Field(None, description="From the Profile page of the web app")
    credentials_file: Path = Field(
        default_factory=lambda: _config_home() / "credentials.json",
        description="What `annotateanu-mcp login` saves",
    )

    # What an agent may do
    read_only: bool = Field(False, description="Leave out every tool that changes something")
    toolsets: Annotated[list[str], NoDecode] = Field(
        default_factory=list, description="Only these toolsets, separated by commas. Empty is all"
    )
    upload_roots: Annotated[list[Path], NoDecode] = Field(
        default_factory=list,
        description="Folders on this machine that images may be uploaded from, separated by commas. Empty turns uploading off. stdio only",
    )
    download_dir: Path | None = Field(
        None, description="Folder that exports and dataset versions are saved in. stdio only"
    )

    request_timeout: float = Field(60, gt=0, description="Seconds for one request to api-core")
    inference_timeout: float = Field(180, gt=0, description="Seconds for one request to a model")
    max_image_side: int = Field(
        1280, ge=256, le=2576, description="Longest side of a picture sent to the agent, in pixels"
    )

    # HTTP transport
    http_host: str = "127.0.0.1"
    http_port: int = 18714
    allowed_hosts: Annotated[list[str], NoDecode] = Field(
        default_factory=list,
        description="Host headers to answer besides localhost, separated by commas, such as `mcp.example.com` or `10.0.0.5:*`",
    )
    allowed_origins: Annotated[list[str], NoDecode] = Field(default_factory=list)
    state_key: SecretStr | None = Field(
        None,
        description="At least 32 bytes, the same on every instance. Seals a question to the user between two requests",
    )

    @field_validator("core_url", "sam3_url", "web_url")
    @classmethod
    def _no_trailing_slash(cls, value: str) -> str:
        return value.rstrip("/")

    @field_validator("toolsets", "upload_roots", "allowed_hosts", "allowed_origins", mode="before")
    @classmethod
    def _split(cls, value: object) -> object:
        if isinstance(value, str):
            return [part.strip() for part in value.split(",") if part.strip()]
        return value

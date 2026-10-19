"""Settings. This is the only module that reads the environment."""

import json
from functools import lru_cache
from typing import Annotated, Literal

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

Surface = Literal["contributor", "console", "all"]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    app_env: Literal["local", "test", "staging", "prod"] = "local"
    api_surface: Surface = "all"
    # v2 runs its own local mongod on 27019 (27018 belongs to another project).
    mongodb_uri: str = "mongodb://localhost:27019/?directConnection=true"
    mongodb_db: str = "arctic_v2"
    jwt_secret: str = "dev-secret-change-me-32-bytes-long!"
    jwt_ttl_minutes: int = 720
    cors_origins: Annotated[list[str], NoDecode] = Field(
        default=["http://localhost:5183", "http://localhost:5184", "http://localhost:5173"]
    )
    log_level: str = "INFO"
    media_bucket: str | None = None  # unset locally: media is served from disk

    @property
    def dev_login_enabled(self) -> bool:
        return self.app_env == "local"

    @field_validator("cors_origins", mode="before")
    @classmethod
    def comma_list(cls, value: object) -> object:
        """CORS_ORIGINS may be a JSON list or a comma-separated list."""
        if not isinstance(value, str):
            return value
        if value.lstrip().startswith("["):
            return json.loads(value)
        return [v.strip() for v in value.split(",") if v.strip()]

    def model_post_init(self, _: object) -> None:
        if self.api_surface == "all" and self.app_env not in ("local", "test"):
            raise ValueError("API_SURFACE=all is for local development only")


@lru_cache
def get_settings() -> Settings:
    return Settings()

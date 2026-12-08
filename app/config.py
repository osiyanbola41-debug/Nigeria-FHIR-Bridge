"""Application configuration loaded from environment variables."""

from functools import lru_cache
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Runtime settings for Nigeria FHIR Bridge (zero external paid API keys)."""

    app_name: str = "Nigeria FHIR Bridge"
    app_version: str = "1.0.0"
    fhir_base_url: str = "https://hapi.fhir.org/baseR4"
    allow_external_sync: bool = True
    nin_oid_system: str = "urn:oid:2.16.840.1.113883.3.9143.1"
    hfr_system_uri: str = "https://hfr.health.gov.ng"
    request_timeout_seconds: float = 20.0

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )


@lru_cache
def get_settings() -> Settings:
    """Return cached application settings instance."""
    return Settings()

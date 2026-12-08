"""Application configuration loaded from environment variables."""

from functools import lru_cache
from typing import Optional
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Runtime settings for Nigeria FHIR Bridge (zero external paid API keys)."""

    app_name: str = "Nigeria FHIR Bridge"
    app_version: str = "1.2.0"
    environment_mode: str = "sandbox"  # "sandbox" | "production"
    fhir_base_url: str = "https://hapi.fhir.org/baseR4"
    allow_external_sync: bool = True
    nin_oid_system: str = "urn:oid:2.16.840.1.113883.3.9143.1"
    hfr_system_uri: str = "https://hfr.health.gov.ng"
    request_timeout_seconds: float = 20.0
    max_batch_rows: int = 500

    # Configurable Nigeria-Core reference profile URIs (omitted by default unless verified
    # against digitalhealth-gov-ng/Nigeria-Core StructureDefinitions and enabled).
    include_profile_meta: bool = False
    ng_core_patient_profile: Optional[str] = None
    ng_core_encounter_profile: Optional[str] = None
    ng_core_condition_profile: Optional[str] = None
    ng_core_observation_profile: Optional[str] = None
    ng_core_immunization_profile: Optional[str] = None
    ng_core_medication_profile: Optional[str] = None

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )


@lru_cache
def get_settings() -> Settings:
    """Return cached application settings instance."""
    return Settings()

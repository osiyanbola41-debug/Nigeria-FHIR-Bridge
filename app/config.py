"""Application configuration loaded from environment variables."""

from functools import lru_cache
from typing import Optional
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Runtime settings for Nigeria FHIR Bridge (zero external paid API keys)."""

    app_name: str = "Nigeria FHIR Bridge"
    app_version: str = "1.3.0"
    environment_mode: str = "sandbox"  # "sandbox" | "production"
    fhir_base_url: str = "https://hapi.fhir.org/baseR4"
    allow_external_sync: bool = True
    nin_oid_system: str = "urn:oid:2.16.840.1.113883.3.9143.1"
    hfr_system_uri: str = "https://hfr.health.gov.ng"
    nhia_system_uri: str = "https://www.nhia.gov.ng/enrollee"
    request_timeout_seconds: float = 20.0
    max_batch_rows: int = 500

    # Offline SQLite outbox & NDPA 2023 / GAID 2025 privacy configuration
    outbox_db_path: str = "nigeria_fhir_outbox.db"
    outbox_max_attempts: int = 5
    anonymize_salt: str = "nigeria-fhir-bridge-ndpa-salt-change-in-prod"

    # Optional Health Facility Registry (HFR) External API integration
    # Approve read-only API keys at https://hfr.fmohconnect.gov.ng/developers
    hfr_api_base_url: str = "https://hfr.fmohconnect.gov.ng/api/v1"
    hfr_api_key: Optional[str] = None

    # Profile preset: "base_r4" | "nphcda_immunization_ig" | "nigeria_core_experimental"
    profile_preset: str = "base_r4"

    # Configurable profile URIs (omitted by default unless explicitly enabled)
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

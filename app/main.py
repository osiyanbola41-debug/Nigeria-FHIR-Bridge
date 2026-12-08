"""FastAPI entrypoint for Nigeria FHIR Bridge."""

from __future__ import annotations

from pathlib import Path
from typing import Any, Dict

from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse

from app.client import FHIRClientError, push_transaction_bundle
from app.config import Settings, get_settings
from app.mapper import map_encounter_bundle, map_patient_to_fhir
from app.schemas import LegacyEncounterRecord, LegacyPatientRecord

BASE_DIR = Path(__file__).resolve().parent.parent
STATIC_INDEX = BASE_DIR / "static" / "index.html"

app = FastAPI(
    title="Nigeria FHIR Bridge",
    description=(
        "Deterministic HL7 FHIR R4 Middleware Translator & Sandbox UI aligned with "
        "the Nigeria Digital-in-Health Initiative (NDHI) and Nigeria Core FHIR profiles."
    ),
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/", include_in_schema=False)
async def serve_dashboard() -> FileResponse:
    """Serve the zero-build interactive web tester dashboard."""
    if not STATIC_INDEX.exists():
        raise HTTPException(status_code=404, detail="Dashboard file static/index.html not found.")
    return FileResponse(STATIC_INDEX, media_type="text/html")


@app.get("/health", tags=["System"])
async def health_check(settings: Settings = Depends(get_settings)) -> Dict[str, Any]:
    """Return service health and non-sensitive runtime configuration."""
    return {
        "status": "ok",
        "service": settings.app_name,
        "version": settings.app_version,
        "fhir_base_url": settings.fhir_base_url,
        "allow_external_sync": settings.allow_external_sync,
    }


@app.post("/api/v1/translate/patient", tags=["Translation"])
async def translate_patient(
    record: LegacyPatientRecord,
    settings: Settings = Depends(get_settings),
) -> JSONResponse:
    """Deterministically convert a legacy clinic patient record into HL7 FHIR R4 Patient JSON."""
    patient_json = map_patient_to_fhir(record, settings=settings)
    return JSONResponse(content=patient_json, media_type="application/fhir+json")


@app.post("/api/v1/translate/bundle", tags=["Translation"])
async def translate_bundle(
    record: LegacyEncounterRecord,
    settings: Settings = Depends(get_settings),
) -> JSONResponse:
    """Convert a legacy clinic encounter into an atomic FHIR R4 transaction Bundle."""
    bundle_json = map_encounter_bundle(record, settings=settings)
    return JSONResponse(content=bundle_json, media_type="application/fhir+json")


@app.post("/api/v1/sync/bundle", tags=["FHIR Sync"])
async def sync_bundle(
    record: LegacyEncounterRecord,
    settings: Settings = Depends(get_settings),
) -> Dict[str, Any]:
    """Translate a legacy encounter and submit the FHIR Bundle to the configured HAPI FHIR server."""
    bundle_json = map_encounter_bundle(record, settings=settings)
    try:
        sync_result = await push_transaction_bundle(bundle_json, settings=settings)
    except FHIRClientError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={
                "error": exc.message,
                "operation_outcome": exc.operation_outcome,
            },
        ) from exc

    return {
        "synced": True,
        "submitted_bundle": bundle_json,
        **sync_result,
    }

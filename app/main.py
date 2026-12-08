"""FastAPI entrypoint for Nigeria FHIR Bridge."""

from __future__ import annotations

import csv
import io
from pathlib import Path
from typing import Any, Dict, List

from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field, ValidationError

from app.client import FHIRClientError, push_transaction_bundle
from app.config import Settings, get_settings
from app.mapper import map_encounter_bundle, map_patient_to_fhir
from app.schemas import (
    BatchTranslationRequest,
    LegacyEncounterRecord,
    LegacyPatientRecord,
    apply_column_mapping,
)
from app.validator import validate_fhir_payload

BASE_DIR = Path(__file__).resolve().parent.parent
STATIC_INDEX = BASE_DIR / "static" / "index.html"

app = FastAPI(
    title="Nigeria FHIR Bridge",
    description=(
        "Deterministic HL7 FHIR R4 Middleware Translator & Developer Workbench aligned with "
        "the Nigeria Digital-in-Health Initiative (NDHI) and Nigeria Core FHIR profiles."
    ),
    version="1.1.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


class CsvTranslationRequest(BaseModel):
    """Raw CSV text plus optional custom EMR column mapping."""

    csv_text: str = Field(..., min_length=3)
    column_mapping: Dict[str, str] = Field(default_factory=dict)


def _run_batch_rows(
    rows: List[Dict[str, Any]],
    column_mapping: Dict[str, str],
    settings: Settings,
) -> Dict[str, Any]:
    results: List[Dict[str, Any]] = []
    valid_count = 0
    error_count = 0

    for idx, raw_row in enumerate(rows):
        remapped = apply_column_mapping(raw_row, column_mapping)
        try:
            record = LegacyEncounterRecord.model_validate(remapped)
            bundle = map_encounter_bundle(record, settings=settings)
            valid_count += 1
            results.append(
                {
                    "row_index": idx + 1,
                    "ok": True,
                    "hospital_patient_id": record.hospital_patient_id,
                    "resource_count": len(bundle.get("entry", [])),
                    "bundle": bundle,
                    "errors": [],
                }
            )
        except ValidationError as exc:
            error_count += 1
            errors = [
                f"{'.'.join(str(p) for p in err.get('loc', [])) or 'record'}: {err.get('msg')}"
                for err in exc.errors()
            ]
            results.append(
                {
                    "row_index": idx + 1,
                    "ok": False,
                    "hospital_patient_id": str(remapped.get("hospital_patient_id") or f"Row {idx + 1}"),
                    "resource_count": 0,
                    "bundle": None,
                    "errors": errors,
                }
            )

    return {
        "total": len(rows),
        "valid_count": valid_count,
        "error_count": error_count,
        "results": results,
    }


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
    """Convert a full legacy clinic visit into an atomic FHIR R4 transaction Bundle."""
    bundle_json = map_encounter_bundle(record, settings=settings)
    return JSONResponse(content=bundle_json, media_type="application/fhir+json")


@app.post("/api/v1/translate/batch", tags=["Batch Conversion"])
async def translate_batch(
    payload: BatchTranslationRequest,
    settings: Settings = Depends(get_settings),
) -> Dict[str, Any]:
    """Convert a batch of legacy JSON records with optional custom EMR column remapping."""
    return _run_batch_rows(payload.records, payload.column_mapping, settings)


@app.post("/api/v1/translate/csv", tags=["Batch Conversion"])
async def translate_csv(
    payload: CsvTranslationRequest,
    settings: Settings = Depends(get_settings),
) -> Dict[str, Any]:
    """Parse raw CSV clinic exports, apply custom column mappings, and convert each row to FHIR R4."""
    reader = csv.DictReader(io.StringIO(payload.csv_text.strip()))
    rows = [dict(row) for row in reader if any(str(v).strip() for v in row.values())]
    if not rows:
        raise HTTPException(status_code=422, detail="CSV input contains no data rows.")
    if len(rows) > 500:
        raise HTTPException(status_code=422, detail="CSV batch exceeds 500-row limit per request.")
    return _run_batch_rows(rows, payload.column_mapping, settings)


@app.post("/api/v1/validate/fhir", tags=["Validation"])
async def validate_fhir(
    payload: Dict[str, Any],
    settings: Settings = Depends(get_settings),
) -> Dict[str, Any]:
    """Validate any FHIR R4 Patient or Bundle JSON against fhir.resources R4B and Nigeria Core rules."""
    return validate_fhir_payload(payload, settings=settings)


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

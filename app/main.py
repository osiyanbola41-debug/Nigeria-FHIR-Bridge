"""FastAPI entrypoint for Nigeria FHIR Bridge."""

from __future__ import annotations

import csv
import io
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import Depends, FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field, ValidationError

from app.client import FHIRClientError, push_transaction_bundle
from app.config import Settings, get_settings
from app.mapper import map_encounter_bundle, map_patient_to_fhir
from app.schemas import (
    ALLOWED_TARGET_FIELDS,
    BatchTranslationRequest,
    InvalidColumnMappingError,
    LegacyEncounterRecord,
    LegacyPatientRecord,
    REQUIRED_MAPPED_FIELDS,
    apply_column_mapping,
    validate_column_mapping,
)
from app.validator import validate_fhir_payload

BASE_DIR = Path(__file__).resolve().parent.parent
STATIC_INDEX = BASE_DIR / "static" / "index.html"

app = FastAPI(
    title="Nigeria FHIR Bridge",
    description=(
        "Deterministic HL7 FHIR R4 Middleware Translator & Developer Workbench aligned with "
        "Nigerian healthcare data conventions and referencing digitalhealth-gov-ng/Nigeria-Core."
    ),
    version="1.2.0",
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


def _extract_primary_error(exc: ValidationError) -> tuple[Optional[str], str, List[Dict[str, str]]]:
    formatted: List[Dict[str, str]] = []
    for err in exc.errors():
        loc = ".".join(str(p) for p in err.get("loc", [])) or "record"
        msg = str(err.get("msg", "Validation error")).removeprefix("Value error, ")
        formatted.append({"field": loc, "message": msg})
    first = formatted[0] if formatted else {"field": None, "message": "Validation failed."}
    return first["field"], first["message"], formatted


def _run_batch_rows(
    rows: List[Dict[str, Any]],
    column_mapping: Dict[str, str],
    settings: Settings,
    include_profile_meta: Optional[bool] = None,
) -> Dict[str, Any]:
    if len(rows) > settings.max_batch_rows:
        raise HTTPException(
            status_code=422,
            detail={
                "error": "batch_limit_exceeded",
                "message": f"Batch contains {len(rows)} rows, exceeding the maximum allowed {settings.max_batch_rows} rows per request.",
                "max_rows": settings.max_batch_rows,
                "received_rows": len(rows),
            },
        )

    available_headers: List[str] = []
    if rows and isinstance(rows[0], dict):
        available_headers = list(rows[0].keys())

    try:
        validate_column_mapping(column_mapping, available_headers=available_headers)
    except InvalidColumnMappingError as exc:
        raise HTTPException(
            status_code=422,
            detail={
                "error": "invalid_column_mapping",
                "message": exc.message,
                "unknown_target_fields": exc.unknown_target_fields,
                "missing_required_mappings": exc.missing_required_mappings,
                "allowed_target_fields": sorted(ALLOWED_TARGET_FIELDS),
            },
        ) from exc

    results: List[Dict[str, Any]] = []
    succeeded = 0
    failed = 0
    warnings_count = 0

    for idx, raw_row in enumerate(rows):
        remapped = apply_column_mapping(raw_row, column_mapping)
        try:
            record = LegacyEncounterRecord.model_validate(remapped)
            bundle = map_encounter_bundle(
                record,
                settings=settings,
                include_profile_meta=include_profile_meta,
            )
            succeeded += 1
            row_warnings = record.warnings
            warnings_count += len(row_warnings)
            results.append(
                {
                    "row_index": idx + 1,
                    "status": "ok",
                    "hospital_patient_id": record.hospital_patient_id,
                    "field": None,
                    "message": "Translated and validated cleanly.",
                    "warnings": row_warnings,
                    "errors": [],
                    "resource_count": len(bundle.get("entry", [])),
                    "bundle": bundle,
                }
            )
        except ValidationError as exc:
            failed += 1
            primary_field, primary_msg, err_list = _extract_primary_error(exc)
            results.append(
                {
                    "row_index": idx + 1,
                    "status": "error",
                    "hospital_patient_id": str(remapped.get("hospital_patient_id") or f"Row {idx + 1}"),
                    "field": primary_field,
                    "message": primary_msg,
                    "warnings": [],
                    "errors": err_list,
                    "resource_count": 0,
                    "bundle": None,
                }
            )

    return {
        "total": len(rows),
        "succeeded": succeeded,
        "failed": failed,
        "warnings_count": warnings_count,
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
    """Return service health, environment mode, and non-sensitive runtime configuration."""
    return {
        "status": "ok",
        "service": settings.app_name,
        "version": settings.app_version,
        "environment_mode": settings.environment_mode,
        "is_public_sandbox": "hapi.fhir.org" in settings.fhir_base_url.lower(),
        "fhir_base_url": settings.fhir_base_url,
        "allow_external_sync": settings.allow_external_sync,
        "include_profile_meta": settings.include_profile_meta,
        "max_batch_rows": settings.max_batch_rows,
        "reference_repository": "https://github.com/digitalhealth-gov-ng/Nigeria-Core",
    }


@app.get("/api/v1/schema/fields", tags=["System"])
async def get_schema_fields() -> Dict[str, Any]:
    """Return canonical target fields and required mapping metadata for EMR integrators."""
    required = sorted(REQUIRED_MAPPED_FIELDS)
    optional = sorted(ALLOWED_TARGET_FIELDS - REQUIRED_MAPPED_FIELDS)
    return {
        "required_fields": required,
        "optional_fields": optional,
        "allowed_target_fields": sorted(ALLOWED_TARGET_FIELDS),
        "date_formats": ["YYYY-MM-DD", "DD/MM/YYYY", "DD-MM-YYYY"],
    }


@app.post("/api/v1/translate/patient", tags=["Translation"])
async def translate_patient(
    record: LegacyPatientRecord,
    include_profile_meta: Optional[bool] = Query(default=None),
    settings: Settings = Depends(get_settings),
) -> JSONResponse:
    """Deterministically convert a legacy clinic patient record into HL7 FHIR R4 Patient JSON."""
    patient_json = map_patient_to_fhir(
        record,
        settings=settings,
        include_profile_meta=include_profile_meta,
    )
    return JSONResponse(content=patient_json, media_type="application/fhir+json")


@app.post("/api/v1/translate/bundle", tags=["Translation"])
async def translate_bundle(
    record: LegacyEncounterRecord,
    include_profile_meta: Optional[bool] = Query(default=None),
    settings: Settings = Depends(get_settings),
) -> JSONResponse:
    """Convert a full legacy clinic visit into an atomic FHIR R4 transaction Bundle."""
    bundle_json = map_encounter_bundle(
        record,
        settings=settings,
        include_profile_meta=include_profile_meta,
    )
    return JSONResponse(content=bundle_json, media_type="application/fhir+json")


@app.post("/api/v1/translate/batch", tags=["Batch Conversion"])
async def translate_batch(
    payload: BatchTranslationRequest,
    include_profile_meta: Optional[bool] = Query(default=None),
    settings: Settings = Depends(get_settings),
) -> Dict[str, Any]:
    """Convert up to max_batch_rows legacy JSON records with upfront column_mapping checks."""
    return _run_batch_rows(
        payload.records,
        payload.column_mapping,
        settings,
        include_profile_meta=include_profile_meta,
    )


@app.post("/api/v1/translate/csv", tags=["Batch Conversion"])
async def translate_csv(
    payload: CsvTranslationRequest,
    include_profile_meta: Optional[bool] = Query(default=None),
    settings: Settings = Depends(get_settings),
) -> Dict[str, Any]:
    """Parse raw CSV clinic exports, validate column_mapping upfront, and convert each row."""
    cleaned_csv = payload.csv_text.lstrip("\ufeff").strip()
    reader = csv.DictReader(io.StringIO(cleaned_csv))
    rows: List[Dict[str, Any]] = []
    for row in reader:
        clean_row = {
            k: (v if v is not None else "")
            for k, v in row.items()
            if k is not None
        }
        if any(str(v).strip() for v in clean_row.values()):
            rows.append(clean_row)
    if not rows:
        raise HTTPException(
            status_code=422,
            detail={
                "error": "empty_csv",
                "message": "CSV input contains no data rows.",
            },
        )
    return _run_batch_rows(
        rows,
        payload.column_mapping,
        settings,
        include_profile_meta=include_profile_meta,
    )


@app.post("/api/v1/validate/fhir", tags=["Validation"])
async def validate_fhir(
    payload: Dict[str, Any],
    require_profile_meta: bool = Query(default=False),
    settings: Settings = Depends(get_settings),
) -> Dict[str, Any]:
    """Validate any FHIR R4 Patient or Bundle against Base R4B schemas and Nigeria-Core advisories."""
    return validate_fhir_payload(
        payload,
        settings=settings,
        require_profile_meta=require_profile_meta,
    )


@app.post("/api/v1/sync/bundle", tags=["FHIR Sync"])
async def sync_bundle(
    record: LegacyEncounterRecord,
    include_profile_meta: Optional[bool] = Query(default=None),
    settings: Settings = Depends(get_settings),
) -> Dict[str, Any]:
    """Translate a legacy encounter and submit the FHIR Bundle to the configured FHIR server."""
    bundle_json = map_encounter_bundle(
        record,
        settings=settings,
        include_profile_meta=include_profile_meta,
    )
    try:
        sync_result = await push_transaction_bundle(bundle_json, settings=settings)
    except FHIRClientError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={
                "error_type": exc.error_type,
                "error": exc.message,
                "fhir_server": exc.fhir_server,
                "environment_mode": settings.environment_mode,
                "issues": exc.issues,
                "operation_outcome": exc.operation_outcome,
            },
        ) from exc

    return {
        "synced": True,
        "submitted_bundle": bundle_json,
        **sync_result,
    }

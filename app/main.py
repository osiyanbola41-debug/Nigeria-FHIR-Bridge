"""FastAPI entrypoint for Nigeria FHIR Bridge."""

from __future__ import annotations

import csv
import io
from functools import lru_cache
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import Depends, FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response
from pydantic import BaseModel, Field, ValidationError

from app.client import FHIRClientError, push_transaction_bundle
from app.config import Settings, get_settings
from app.hfr import lookup_hfr_facilities
from app.mapper import (
    build_ips_patient_summary,
    compute_dhis2_idsr_rollups,
    map_encounter_bundle,
    map_patient_to_fhir,
)
from app.package_export import build_standalone_zip_bytes
from app.presets import PROFILE_PRESETS, list_mapping_presets
from app.privacy import build_fhir_audit_event
from app.queue import OutboxQueue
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
        "Deterministic HL7 FHIR R4 Middleware Translator, Offline SQLite Outbox, IPS/QR Summary "
        "Exporter & Developer Workbench aligned with NDPA 2023 and Nigerian health ecosystems."
    ),
    version="1.3.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@lru_cache
def _get_outbox_queue(db_path: str) -> OutboxQueue:
    return OutboxQueue(db_path=db_path)


def get_outbox(settings: Settings = Depends(get_settings)) -> OutboxQueue:
    return _get_outbox_queue(settings.outbox_db_path)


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


def _extract_bundle_patient_id(bundle_json: Dict[str, Any], fallback: str) -> str:
    for entry in bundle_json.get("entry") or []:
        res = entry.get("resource") if isinstance(entry, dict) else None
        if isinstance(res, dict) and res.get("resourceType") == "Patient":
            identifiers = res.get("identifier") or []
            if isinstance(identifiers, list) and identifiers:
                last_id = identifiers[-1]
                if isinstance(last_id, dict) and last_id.get("value"):
                    return str(last_id["value"])
    return fallback


def _run_batch_rows(
    rows: List[Dict[str, Any]],
    column_mapping: Dict[str, str],
    settings: Settings,
    include_profile_meta: Optional[bool] = None,
    profile_preset: Optional[str] = None,
    anonymize: bool = False,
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
                profile_preset=profile_preset,
                anonymize=anonymize,
            )
            succeeded += 1
            row_warnings = record.warnings
            warnings_count += len(row_warnings)
            results.append(
                {
                    "row_index": idx + 1,
                    "status": "ok",
                    "hospital_patient_id": (
                        bundle["entry"][0]["resource"]["identifier"][-1]["value"]
                        if anonymize
                        else record.hospital_patient_id
                    ),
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
        "anonymized": anonymize,
        "profile_preset": profile_preset or settings.profile_preset,
        "dhis2_idsr_summary": compute_dhis2_idsr_rollups(rows, results),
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
        "profile_preset": settings.profile_preset,
        "hfr_api_configured": bool(settings.hfr_api_key),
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


@app.get("/api/v1/presets", tags=["Presets & Registries"])
async def get_presets() -> Dict[str, Any]:
    """Return curated OpenMRS/SORMAS/NHMIS mapping templates and IG profile presets."""
    return {
        "mapping_presets": list_mapping_presets(),
        "profile_presets": list(PROFILE_PRESETS.values()),
    }


@app.get("/api/v1/hfr/facilities", tags=["Presets & Registries"])
async def search_hfr_facilities(
    query: Optional[str] = Query(default=None),
    state: Optional[str] = Query(default=None),
    settings: Settings = Depends(get_settings),
    outbox: OutboxQueue = Depends(get_outbox),
) -> Dict[str, Any]:
    """Lookup Nigerian Health Facility Registry (HFR) codes via live API or offline fallback."""
    result = await lookup_hfr_facilities(query=query, state=state, settings=settings)
    outbox.record_audit_event(
        build_fhir_audit_event(
            action_type="hfr_lookup",
            actor="Workbench Operator",
            resource_ref=f"Location?identifier={query or state or 'ALL'}",
            outcome_desc=f"HFR lookup via {result['source']} ({len(result['facilities'])} match(es)).",
        )
    )
    return result


@app.post("/api/v1/translate/patient", tags=["Translation"])
async def translate_patient(
    record: LegacyPatientRecord,
    include_profile_meta: Optional[bool] = Query(default=None),
    profile_preset: Optional[str] = Query(default=None),
    anonymize: bool = Query(default=False),
    settings: Settings = Depends(get_settings),
) -> JSONResponse:
    """Deterministically convert a legacy clinic patient record into HL7 FHIR R4 Patient JSON."""
    patient_json = map_patient_to_fhir(
        record,
        settings=settings,
        include_profile_meta=include_profile_meta,
        profile_preset=profile_preset,
        anonymize=anonymize,
    )
    return JSONResponse(content=patient_json, media_type="application/fhir+json")


@app.post("/api/v1/translate/bundle", tags=["Translation"])
async def translate_bundle(
    record: LegacyEncounterRecord,
    include_profile_meta: Optional[bool] = Query(default=None),
    profile_preset: Optional[str] = Query(default=None),
    anonymize: bool = Query(default=False),
    settings: Settings = Depends(get_settings),
    outbox: OutboxQueue = Depends(get_outbox),
) -> JSONResponse:
    """Convert a full legacy clinic visit into an atomic FHIR R4 transaction Bundle."""
    bundle_json = map_encounter_bundle(
        record,
        settings=settings,
        include_profile_meta=include_profile_meta,
        profile_preset=profile_preset,
        anonymize=anonymize,
    )
    stored_patient_id = _extract_bundle_patient_id(bundle_json, record.hospital_patient_id)
    outbox.record_audit_event(
        build_fhir_audit_event(
            action_type="anonymize" if anonymize else "translate",
            actor="API Client",
            resource_ref=f"Patient/{stored_patient_id}",
            outcome_desc=f"Translated bundle ({len(bundle_json.get('entry', []))} resources, preset={profile_preset or settings.profile_preset}, anonymize={anonymize}).",
        )
    )
    return JSONResponse(content=bundle_json, media_type="application/fhir+json")


@app.post("/api/v1/export/patient-summary", tags=["Patient Portability"])
async def export_patient_summary(
    record: LegacyEncounterRecord,
    anonymize: bool = Query(default=False),
    settings: Settings = Depends(get_settings),
    outbox: OutboxQueue = Depends(get_outbox),
) -> Dict[str, Any]:
    """Generate an IPS FHIR Document Bundle and compact offline QR card summary."""
    summary = build_ips_patient_summary(record, settings=settings, anonymize=anonymize)
    stored_patient_id = _extract_bundle_patient_id(summary["ips_bundle"], record.hospital_patient_id)
    outbox.record_audit_event(
        build_fhir_audit_event(
            action_type="ips_export",
            actor="Clinic Clinician / Patient",
            resource_ref=f"Patient/{stored_patient_id}",
            outcome_desc=f"Exported IPS Patient Summary & QR payload (anonymize={anonymize}).",
        )
    )
    return summary


@app.post("/api/v1/translate/batch", tags=["Batch Conversion"])
async def translate_batch(
    payload: BatchTranslationRequest,
    include_profile_meta: Optional[bool] = Query(default=None),
    profile_preset: Optional[str] = Query(default=None),
    anonymize: bool = Query(default=False),
    settings: Settings = Depends(get_settings),
) -> Dict[str, Any]:
    """Convert up to max_batch_rows legacy JSON records with upfront column_mapping checks."""
    return _run_batch_rows(
        payload.records,
        payload.column_mapping,
        settings,
        include_profile_meta=include_profile_meta,
        profile_preset=profile_preset,
        anonymize=anonymize,
    )


@app.post("/api/v1/translate/csv", tags=["Batch Conversion"])
async def translate_csv(
    payload: CsvTranslationRequest,
    include_profile_meta: Optional[bool] = Query(default=None),
    profile_preset: Optional[str] = Query(default=None),
    anonymize: bool = Query(default=False),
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
        profile_preset=profile_preset,
        anonymize=anonymize,
    )


@app.post("/api/v1/validate/fhir", tags=["Validation"])
async def validate_fhir(
    payload: Dict[str, Any],
    require_profile_meta: bool = Query(default=False),
    profile_preset: str = Query(default="base_r4"),
    settings: Settings = Depends(get_settings),
) -> Dict[str, Any]:
    """Validate any FHIR R4 Patient or Bundle against Base R4B schemas and Nigerian IG rules."""
    return validate_fhir_payload(
        payload,
        settings=settings,
        require_profile_meta=require_profile_meta,
        profile_preset=profile_preset,
    )


@app.post("/api/v1/sync/bundle", tags=["FHIR Sync"])
async def sync_bundle(
    record: LegacyEncounterRecord,
    include_profile_meta: Optional[bool] = Query(default=None),
    profile_preset: Optional[str] = Query(default=None),
    anonymize: bool = Query(default=False),
    settings: Settings = Depends(get_settings),
    outbox: OutboxQueue = Depends(get_outbox),
) -> Dict[str, Any]:
    """Translate a legacy encounter and submit the FHIR Bundle to the configured FHIR server."""
    bundle_json = map_encounter_bundle(
        record,
        settings=settings,
        include_profile_meta=include_profile_meta,
        profile_preset=profile_preset,
        anonymize=anonymize,
    )
    stored_patient_id = _extract_bundle_patient_id(bundle_json, record.hospital_patient_id)
    try:
        sync_result = await push_transaction_bundle(bundle_json, settings=settings)
        outbox.record_audit_event(
            build_fhir_audit_event(
                action_type="dispatch_ok",
                actor="Sync Client",
                resource_ref=f"Patient/{stored_patient_id}",
                outcome_desc=f"HTTP {sync_result['status_code']} synced to {settings.fhir_base_url}.",
            )
        )
    except FHIRClientError as exc:
        outbox.record_audit_event(
            build_fhir_audit_event(
                action_type="dispatch_fail",
                actor="Sync Client",
                resource_ref=f"Patient/{stored_patient_id}",
                outcome="8",
                outcome_desc=exc.message,
                ndpa_breach_alert=exc.status_code in {401, 403},
            ),
            ndpa_breach_alert=exc.status_code in {401, 403},
        )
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


@app.post("/api/v1/outbox/enqueue", tags=["Offline Outbox"])
async def enqueue_bundle(
    record: LegacyEncounterRecord,
    include_profile_meta: Optional[bool] = Query(default=None),
    profile_preset: Optional[str] = Query(default=None),
    anonymize: bool = Query(default=False),
    settings: Settings = Depends(get_settings),
    outbox: OutboxQueue = Depends(get_outbox),
) -> Dict[str, Any]:
    """Translate a clinical visit and queue the FHIR Bundle locally in SQLite for store-and-forward sync."""
    preset_id = profile_preset or settings.profile_preset
    bundle_json = map_encounter_bundle(
        record,
        settings=settings,
        include_profile_meta=include_profile_meta,
        profile_preset=preset_id,
        anonymize=anonymize,
    )
    stored_patient_id = _extract_bundle_patient_id(bundle_json, record.hospital_patient_id)
    item = outbox.enqueue(
        facility_code=record.facility_code,
        hospital_patient_id=stored_patient_id,
        target_url=settings.fhir_base_url,
        bundle=bundle_json,
        anonymized=anonymize,
        profile_preset=preset_id,
        max_attempts=settings.outbox_max_attempts,
    )
    outbox.record_audit_event(
        build_fhir_audit_event(
            action_type="queue",
            actor="Offline Outbox Worker",
            resource_ref=f"Outbox/{item['id']}",
            outcome_desc=f"Queued Bundle for {record.facility_code} (anonymize={anonymize}).",
        )
    )
    return {"queued": True, "item": item, "summary": outbox.get_summary()}


@app.get("/api/v1/outbox", tags=["Offline Outbox"])
async def list_outbox(
    status: Optional[str] = Query(default=None),
    outbox: OutboxQueue = Depends(get_outbox),
) -> Dict[str, Any]:
    """List local SQLite outbox queue items and status counts."""
    return {
        "summary": outbox.get_summary(),
        "items": outbox.list_items(status=status),
    }


@app.post("/api/v1/outbox/retry", tags=["Offline Outbox"])
async def retry_due_outbox(
    force: bool = Query(default=True),
    settings: Settings = Depends(get_settings),
    outbox: OutboxQueue = Depends(get_outbox),
) -> Dict[str, Any]:
    """Dispatch pending/retrying Bundles in SQLite outbox with exponential backoff."""
    async def _sender(bundle: Dict[str, Any]) -> Dict[str, Any]:
        return await push_transaction_bundle(bundle, settings=settings)

    result = await outbox.process_due_items(_sender, force_all_pending=force)
    for item in result["results"]:
        ok = item["status"] == "dispatched"
        outbox.record_audit_event(
            build_fhir_audit_event(
                action_type="dispatch_ok" if ok else "dispatch_fail",
                actor="Offline Outbox Worker",
                resource_ref=f"Outbox/{item['id']}",
                outcome="0" if ok else "4",
                outcome_desc=(
                    f"Outbox dispatched cleanly on attempt {item['attempts']}."
                    if ok
                    else f"Outbox retry failed ({item['status']}): {item['last_error']}"
                ),
            )
        )
    return result


@app.post("/api/v1/outbox/{item_id}/retry", tags=["Offline Outbox"])
async def retry_single_outbox_item(
    item_id: str,
    settings: Settings = Depends(get_settings),
    outbox: OutboxQueue = Depends(get_outbox),
) -> Dict[str, Any]:
    """Manually retry a single queued outbox item by ID."""
    async def _sender(bundle: Dict[str, Any]) -> Dict[str, Any]:
        return await push_transaction_bundle(bundle, settings=settings)

    try:
        item = await outbox.process_item(item_id, _sender)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return {"item": item, "summary": outbox.get_summary()}


@app.delete("/api/v1/outbox/dispatched", tags=["Offline Outbox"])
async def purge_dispatched_items(
    outbox: OutboxQueue = Depends(get_outbox),
) -> Dict[str, Any]:
    """Remove already-dispatched items from the local SQLite outbox."""
    removed = outbox.purge_dispatched()
    return {"removed": removed, "summary": outbox.get_summary()}


@app.get("/api/v1/audit/events", tags=["NDPA Privacy & Audit"])
async def list_audit_events(
    limit: int = Query(default=50, ge=1, le=200),
    outbox: OutboxQueue = Depends(get_outbox),
) -> Dict[str, Any]:
    """Return NDPA 2023 / GAID 2025 AuditEvent entries for DPO & citizen access logs."""
    return {"events": outbox.list_audit_events(limit=limit)}


@app.get("/api/v1/export/standalone-zip", tags=["Release & Packaging"])
async def download_standalone_zip() -> Response:
    """Download a clean standalone Python repository archive excluding preview/Node wrapper files."""
    zip_bytes = build_standalone_zip_bytes(BASE_DIR)
    return Response(
        content=zip_bytes,
        media_type="application/zip",
        headers={"Content-Disposition": 'attachment; filename="nigeria-fhir-bridge-standalone.zip"'},
    )

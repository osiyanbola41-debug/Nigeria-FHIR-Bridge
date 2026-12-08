"""Nigeria FHIR Bridge package exports for direct in-process Python usage (PEP 562 lazy loading)."""

from importlib import import_module
from typing import Any

__version__ = "1.3.0"

_EXPORTS: dict[str, tuple[str, str]] = {
    "build_ips_patient_summary": ("app.mapper", "build_ips_patient_summary"),
    "compute_dhis2_idsr_rollups": ("app.mapper", "compute_dhis2_idsr_rollups"),
    "map_encounter_bundle": ("app.mapper", "map_encounter_bundle"),
    "map_patient_to_fhir": ("app.mapper", "map_patient_to_fhir"),
    "translate_visit_bundle": ("app.mapper", "translate_visit_bundle"),
    "normalize_gender": ("app.normalizers", "normalize_gender"),
    "normalize_nhia_id": ("app.normalizers", "normalize_nhia_id"),
    "normalize_nigerian_phone": ("app.normalizers", "normalize_nigerian_phone"),
    "normalize_nigerian_phone_with_diagnostics": (
        "app.normalizers",
        "normalize_nigerian_phone_with_diagnostics",
    ),
    "normalize_nigerian_state": ("app.normalizers", "normalize_nigerian_state"),
    "normalize_nin": ("app.normalizers", "normalize_nin"),
    "parse_legacy_date": ("app.normalizers", "parse_legacy_date"),
    "get_mapping_preset": ("app.presets", "get_mapping_preset"),
    "list_mapping_presets": ("app.presets", "list_mapping_presets"),
    "resolve_profile_preset": ("app.presets", "resolve_profile_preset"),
    "anonymize_patient_fields": ("app.privacy", "anonymize_patient_fields"),
    "build_fhir_audit_event": ("app.privacy", "build_fhir_audit_event"),
    "build_ndpa_consent_resource": ("app.privacy", "build_ndpa_consent_resource"),
    "OutboxQueue": ("app.queue", "OutboxQueue"),
    "validate_fhir_payload": ("app.validator", "validate_fhir_payload"),
}

__all__ = ["__version__", *_EXPORTS.keys()]


def __getattr__(name: str) -> Any:
    if name in _EXPORTS:
        module_path, attr_name = _EXPORTS[name]
        module = import_module(module_path)
        return getattr(module, attr_name)
    raise AttributeError(f"module 'app' has no attribute {name!r}")

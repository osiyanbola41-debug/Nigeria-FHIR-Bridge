"""Two-tier HL7 FHIR R4 validator: Base FHIR R4B schema checks + optional Nigeria-Core reference advisories."""

from __future__ import annotations

import re
from typing import Any, Dict, List

from fhir.resources.R4B.bundle import Bundle
from fhir.resources.R4B.patient import Patient
from pydantic import ValidationError

from app.config import Settings, get_settings

_E164_NG_RE = re.compile(r"^\+234[1-9]\d{9}$")
_ISO_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}")


def _make_check(
    rule_id: str,
    tier: str,
    status: str,
    title: str,
    path: str,
    message: str,
) -> Dict[str, str]:
    return {
        "rule_id": rule_id,
        "tier": tier,  # "base_fhir_r4" | "reference_advisory"
        "status": status,  # "pass" | "warn" | "fail"
        "title": title,
        "path": path,
        "message": message,
    }


def _validate_patient_rules(
    patient: Dict[str, Any],
    base_path: str,
    cfg: Settings,
    require_profile_meta: bool,
) -> List[Dict[str, str]]:
    checks: List[Dict[str, str]] = []

    identifiers = patient.get("identifier", [])
    has_mr = any(
        id_item.get("type", {}).get("coding", [{}])[0].get("code") == "MR"
        for id_item in identifiers
    )
    has_nin = any(id_item.get("system") == cfg.nin_oid_system for id_item in identifiers)
    checks.append(
        _make_check(
            "NG-IDENTIFIERS",
            "base_fhir_r4",
            "pass" if has_mr else "fail",
            "Hospital Folder Identifier (MR)",
            f"{base_path}.identifier",
            (
                f"Hospital Folder MR identifier present ({'with NIN OID' if has_nin else 'optional NIN omitted'})."
                if has_mr
                else "Missing local Hospital Folder Number (MR) identifier slice."
            ),
        )
    )

    telecoms = patient.get("telecom", [])
    phones = [t.get("value", "") for t in telecoms if t.get("system") == "phone"]
    if not phones:
        checks.append(
            _make_check(
                "NG-PHONE-E164",
                "reference_advisory",
                "warn",
                "Nigerian Phone (+234) Omitted",
                f"{base_path}.telecom",
                "No phone telecom present on Patient (allowed in Base FHIR R4; recommended when clinic captures patient phone).",
            )
        )
    else:
        valid_phone = all(_E164_NG_RE.match(str(p)) for p in phones)
        checks.append(
            _make_check(
                "NG-PHONE-E164",
                "base_fhir_r4",
                "pass" if valid_phone else "fail",
                "Nigerian E.164 Phone (+234)",
                f"{base_path}.telecom[0].value",
                f"Valid E.164 Nigerian phone: {phones[0]}"
                if valid_phone
                else "Phone number in Patient.telecom is not formatted as Nigerian E.164 (+234XXXXXXXXXX).",
            )
        )

    dob = str(patient.get("birthDate", ""))
    checks.append(
        _make_check(
            "FHIR-BIRTHDATE-ISO",
            "base_fhir_r4",
            "pass" if _ISO_DATE_RE.match(dob) else "fail",
            "ISO-8601 Birth Date",
            f"{base_path}.birthDate",
            f"Valid ISO date ({dob})." if _ISO_DATE_RE.match(dob) else "birthDate must follow YYYY-MM-DD.",
        )
    )

    addresses = patient.get("address", [])
    first_addr = addresses[0] if addresses else {}
    has_lga_state = bool(first_addr.get("district")) and bool(first_addr.get("state"))
    checks.append(
        _make_check(
            "NG-ADDRESS-LGA-STATE",
            "reference_advisory",
            "pass" if has_lga_state and first_addr.get("country") == "NG" else "warn",
            "Nigerian LGA & State Address Convention",
            f"{base_path}.address[0]",
            f"LGA={first_addr.get('district')}, State={first_addr.get('state')}, Country=NG."
            if has_lga_state
            else "Nigerian clinic addresses typically map LGA to district, State to state, and country='NG'.",
        )
    )

    profiles = patient.get("meta", {}).get("profile", [])
    if profiles:
        checks.append(
            _make_check(
                "NG-CORE-PROFILE-META",
                "reference_advisory",
                "pass",
                "Reference Meta.profile Declared",
                f"{base_path}.meta.profile",
                f"Profile URI(s) declared: {', '.join(str(p) for p in profiles)}. Ensure exact match with digitalhealth-gov-ng/Nigeria-Core before strict server submission.",
            )
        )
    else:
        checks.append(
            _make_check(
                "NG-CORE-PROFILE-META",
                "reference_advisory",
                "fail" if require_profile_meta else "warn",
                "Base FHIR R4 (Meta.profile Omitted)",
                f"{base_path}.meta.profile",
                (
                    "Meta.profile is required when require_profile_meta=true."
                    if require_profile_meta
                    else "Meta.profile intentionally omitted so resource validates as standard Base FHIR R4 without claiming unverified profile conformance."
                ),
            )
        )

    return checks


def validate_fhir_payload(
    payload: Dict[str, Any],
    settings: Settings | None = None,
    require_profile_meta: bool = False,
) -> Dict[str, Any]:
    """Validate an HL7 FHIR R4 Patient or Bundle with clear separation between Base R4 and reference advisories."""
    cfg = settings or get_settings()
    resource_type = payload.get("resourceType")
    checks: List[Dict[str, str]] = []

    if resource_type not in {"Patient", "Bundle"}:
        checks.append(
            _make_check(
                "FHIR-RESOURCE-TYPE",
                "base_fhir_r4",
                "fail",
                "Supported Root Resource",
                "resourceType",
                f"Expected 'Patient' or 'Bundle', got '{resource_type}'.",
            )
        )
        return {
            "valid": False,
            "base_fhir_r4_valid": False,
            "reference_target": "https://github.com/digitalhealth-gov-ng/Nigeria-Core",
            "resource_type": resource_type,
            "summary": {"pass": 0, "warn": 0, "fail": 1},
            "checks": checks,
        }

    # 1. Strict Base HL7 FHIR R4B schema validation via fhir.resources
    try:
        if resource_type == "Patient":
            Patient.model_validate(payload)
        else:
            Bundle.model_validate(payload)
        checks.append(
            _make_check(
                "FHIR-R4-SCHEMA",
                "base_fhir_r4",
                "pass",
                "Base HL7 FHIR R4B Schema",
                "$",
                f"Passed strict fhir.resources.R4B.{resource_type} schema validation.",
            )
        )
    except ValidationError as exc:
        for err in exc.errors()[:5]:
            loc = ".".join(str(p) for p in err.get("loc", []))
            checks.append(
                _make_check(
                    "FHIR-R4-SCHEMA",
                    "base_fhir_r4",
                    "fail",
                    "Base HL7 FHIR R4B Schema Error",
                    loc or "$",
                    err.get("msg", "Invalid FHIR element."),
                )
            )

    # 2. Resource & Reference checks
    if resource_type == "Patient":
        checks.extend(_validate_patient_rules(payload, "Patient", cfg, require_profile_meta))
    else:
        bundle_type = payload.get("type")
        checks.append(
            _make_check(
                "FHIR-BUNDLE-TRANSACTION",
                "reference_advisory",
                "pass" if bundle_type == "transaction" else "warn",
                "Atomic Transaction Bundle",
                "Bundle.type",
                "Bundle.type is 'transaction'."
                if bundle_type == "transaction"
                else f"Bundle.type is '{bundle_type}'; atomic clinic submissions recommend 'transaction'.",
            )
        )

        entries = payload.get("entry", [])
        full_urls = {e.get("fullUrl") for e in entries if e.get("fullUrl")}
        patient_entries = [
            (idx, e.get("resource", {}))
            for idx, e in enumerate(entries)
            if isinstance(e.get("resource"), dict) and e["resource"].get("resourceType") == "Patient"
        ]

        if not patient_entries:
            checks.append(
                _make_check(
                    "NG-BUNDLE-PATIENT",
                    "base_fhir_r4",
                    "fail",
                    "Patient Entry Present",
                    "Bundle.entry",
                    "Transaction Bundle does not contain a Patient resource.",
                )
            )
        else:
            for idx, p_res in patient_entries:
                checks.extend(
                    _validate_patient_rules(
                        p_res,
                        f"Bundle.entry[{idx}].resource",
                        cfg,
                        require_profile_meta,
                    )
                )

        broken_refs: List[str] = []
        for idx, entry in enumerate(entries):
            res = entry.get("resource", {})
            if not isinstance(res, dict):
                continue
            for ref_field in ("subject", "patient", "encounter"):
                ref_obj = res.get(ref_field)
                if isinstance(ref_obj, dict):
                    ref_val = ref_obj.get("reference")
                    if isinstance(ref_val, str) and ref_val.startswith("urn:uuid:") and ref_val not in full_urls:
                        broken_refs.append(f"entry[{idx}].{ref_field} -> {ref_val}")

        checks.append(
            _make_check(
                "FHIR-REF-INTEGRITY",
                "base_fhir_r4",
                "pass" if not broken_refs else "fail",
                "Internal Bundle urn:uuid References",
                "Bundle.entry[*].reference",
                "All internal subject/patient/encounter urn:uuid references resolve inside the Bundle."
                if not broken_refs
                else f"Unresolved internal references: {', '.join(broken_refs)}",
            )
        )

        vital_obs = [
            e.get("resource", {})
            for e in entries
            if isinstance(e.get("resource"), dict)
            and e["resource"].get("resourceType") == "Observation"
            and any(
                c.get("code") == "vital-signs"
                for cat in e["resource"].get("category", [])
                for c in cat.get("coding", [])
            )
        ]
        if vital_obs:
            loinc_ok = all(
                any(c.get("system") == "http://loinc.org" for c in obs.get("code", {}).get("coding", []))
                for obs in vital_obs
            )
            checks.append(
                _make_check(
                    "FHIR-VITALS-LOINC",
                    "base_fhir_r4",
                    "pass" if loinc_ok else "fail",
                    "Vital Signs LOINC Terminology",
                    "Observation.code.coding",
                    f"{len(vital_obs)} vital-sign Observation(s) encoded with LOINC."
                    if loinc_ok
                    else "One or more vital-sign Observations are missing http://loinc.org coding.",
                )
            )

        encounter_entries = [
            (idx, e.get("resource", {}))
            for idx, e in enumerate(entries)
            if isinstance(e.get("resource"), dict) and e["resource"].get("resourceType") == "Encounter"
        ]
        if encounter_entries:
            hfr_ok = all(
                bool(enc.get("serviceProvider", {}).get("identifier", {}).get("value"))
                for _, enc in encounter_entries
            )
            checks.append(
                _make_check(
                    "NG-ENCOUNTER-HFR",
                    "reference_advisory",
                    "pass" if hfr_ok else "warn",
                    "Encounter Facility HFR Identifier",
                    "Encounter.serviceProvider.identifier",
                    "Encounter.serviceProvider carries an HFR facility identifier."
                    if hfr_ok
                    else "Encounter.serviceProvider.identifier is missing; Nigerian facility reporting recommends attaching the HFR facility code.",
                )
            )

    summary = {
        "pass": sum(1 for c in checks if c["status"] == "pass"),
        "warn": sum(1 for c in checks if c["status"] == "warn"),
        "fail": sum(1 for c in checks if c["status"] == "fail"),
    }
    base_valid = all(c["status"] != "fail" for c in checks if c["tier"] == "base_fhir_r4")
    return {
        "valid": summary["fail"] == 0,
        "base_fhir_r4_valid": base_valid,
        "reference_target": "https://github.com/digitalhealth-gov-ng/Nigeria-Core",
        "resource_type": resource_type,
        "summary": summary,
        "checks": checks,
    }

"""Deterministic Nigeria Core HL7 FHIR R4 schema & profile validator."""

from __future__ import annotations

import re
from typing import Any, Dict, List

from fhir.resources.R4B.bundle import Bundle
from fhir.resources.R4B.patient import Patient
from pydantic import ValidationError

from app.config import Settings, get_settings

_E164_NG_RE = re.compile(r"^\+234[789]\d{9}$")
_ISO_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}")


def _make_check(
    rule_id: str,
    status: str,
    title: str,
    path: str,
    message: str,
) -> Dict[str, str]:
    return {
        "rule_id": rule_id,
        "status": status,
        "title": title,
        "path": path,
        "message": message,
    }


def _validate_patient_rules(
    patient: Dict[str, Any],
    base_path: str,
    cfg: Settings,
) -> List[Dict[str, str]]:
    checks: List[Dict[str, str]] = []

    profiles = patient.get("meta", {}).get("profile", [])
    has_ng_profile = any("ng-core-patient" in str(p) for p in profiles)
    checks.append(
        _make_check(
            "NG-CORE-PATIENT-PROFILE",
            "pass" if has_ng_profile else "warn",
            "Nigeria Core Patient Profile",
            f"{base_path}.meta.profile",
            "ng-core-patient profile URI declared."
            if has_ng_profile
            else "Missing Nigeria Core Patient canonical profile URI in meta.profile.",
        )
    )

    identifiers = patient.get("identifier", [])
    has_mr = any(
        id_item.get("type", {}).get("coding", [{}])[0].get("code") == "MR"
        for id_item in identifiers
    )
    has_nin = any(id_item.get("system") == cfg.nin_oid_system for id_item in identifiers)
    checks.append(
        _make_check(
            "NG-IDENTIFIERS",
            "pass" if has_mr else "fail",
            "Patient Identifier Slicing (MR & NIN)",
            f"{base_path}.identifier",
            (
                f"Hospital Folder MR present ({'with NIN OID' if has_nin else 'optional NIN omitted'})."
                if has_mr
                else "Missing local Hospital Folder Number (MR) identifier slice."
            ),
        )
    )

    telecoms = patient.get("telecom", [])
    phones = [t.get("value", "") for t in telecoms if t.get("system") == "phone"]
    valid_phone = bool(phones) and all(_E164_NG_RE.match(str(p)) for p in phones)
    checks.append(
        _make_check(
            "NG-PHONE-E164",
            "pass" if valid_phone else "fail",
            "Nigerian E.164 Phone (+234)",
            f"{base_path}.telecom[0].value",
            f"Valid E.164 Nigerian phone: {phones[0]}"
            if valid_phone
            else "Missing or non-E.164 Nigerian phone number (+234[789]XXXXXXXXX).",
        )
    )

    dob = str(patient.get("birthDate", ""))
    checks.append(
        _make_check(
            "FHIR-BIRTHDATE-ISO",
            "pass" if _ISO_DATE_RE.match(dob) else "fail",
            "ISO-8601 Birth Date",
            f"{base_path}.birthDate",
            f"Valid ISO date ({dob})." if _ISO_DATE_RE.match(dob) else "birthDate must be YYYY-MM-DD.",
        )
    )

    addresses = patient.get("address", [])
    first_addr = addresses[0] if addresses else {}
    has_lga_state = bool(first_addr.get("district")) and bool(first_addr.get("state"))
    checks.append(
        _make_check(
            "NG-ADDRESS-LGA-STATE",
            "pass" if has_lga_state and first_addr.get("country") == "NG" else "warn",
            "Nigerian LGA & State Address",
            f"{base_path}.address[0]",
            f"LGA={first_addr.get('district')}, State={first_addr.get('state')}, Country=NG."
            if has_lga_state
            else "Nigeria Core addresses should include district (LGA), state, and country='NG'.",
        )
    )

    return checks


def validate_fhir_payload(
    payload: Dict[str, Any],
    settings: Settings | None = None,
) -> Dict[str, Any]:
    """Validate an HL7 FHIR R4 Patient or Bundle against fhir.resources R4B and Nigeria Core rules."""
    cfg = settings or get_settings()
    resource_type = payload.get("resourceType")
    checks: List[Dict[str, str]] = []

    if resource_type not in {"Patient", "Bundle"}:
        checks.append(
            _make_check(
                "FHIR-RESOURCE-TYPE",
                "fail",
                "Supported Root Resource",
                "resourceType",
                f"Expected 'Patient' or 'Bundle', got '{resource_type}'.",
            )
        )
        return {
            "valid": False,
            "resource_type": resource_type,
            "summary": {"pass": 0, "warn": 0, "fail": 1},
            "checks": checks,
        }

    # 1. Strict HL7 FHIR R4B schema validation via fhir.resources
    try:
        if resource_type == "Patient":
            Patient.model_validate(payload)
        else:
            Bundle.model_validate(payload)
        checks.append(
            _make_check(
                "FHIR-R4-SCHEMA",
                "pass",
                "HL7 FHIR R4B Pydantic Schema",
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
                    "fail",
                    "HL7 FHIR R4B Schema Error",
                    loc or "$",
                    err.get("msg", "Invalid FHIR element."),
                )
            )

    # 2. Nigeria Core semantic & referential integrity rules
    if resource_type == "Patient":
        checks.extend(_validate_patient_rules(payload, "Patient", cfg))
    else:
        bundle_type = payload.get("type")
        checks.append(
            _make_check(
                "FHIR-BUNDLE-TRANSACTION",
                "pass" if bundle_type == "transaction" else "warn",
                "Atomic Transaction Bundle",
                "Bundle.type",
                "Bundle.type is 'transaction'."
                if bundle_type == "transaction"
                else f"Bundle.type is '{bundle_type}'; NDHI atomic submissions recommend 'transaction'.",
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
                    "fail",
                    "Patient Entry Present",
                    "Bundle.entry",
                    "Transaction Bundle does not contain a Patient resource.",
                )
            )
        else:
            for idx, p_res in patient_entries:
                checks.extend(_validate_patient_rules(p_res, f"Bundle.entry[{idx}].resource", cfg))

        # Check internal urn:uuid reference integrity across Encounter/Condition/Observation/Immunization/MedicationRequest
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
                "pass" if not broken_refs else "fail",
                "Internal Bundle urn:uuid References",
                "Bundle.entry[*].reference",
                "All internal subject/patient/encounter urn:uuid references resolve inside the Bundle."
                if not broken_refs
                else f"Unresolved internal references: {', '.join(broken_refs)}",
            )
        )

        # Check Vital Signs LOINC/UCUM compliance if any vital observations exist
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
                    "pass" if loinc_ok else "fail",
                    "Vital Signs LOINC Terminology",
                    "Observation.code.coding",
                    f"{len(vital_obs)} vital-sign Observation(s) encoded with LOINC."
                    if loinc_ok
                    else "One or more vital-sign Observations are missing http://loinc.org coding.",
                )
            )

    summary = {
        "pass": sum(1 for c in checks if c["status"] == "pass"),
        "warn": sum(1 for c in checks if c["status"] == "warn"),
        "fail": sum(1 for c in checks if c["status"] == "fail"),
    }
    return {
        "valid": summary["fail"] == 0,
        "resource_type": resource_type,
        "summary": summary,
        "checks": checks,
    }

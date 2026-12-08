"""Two-tier HL7 FHIR R4 validator: Base FHIR R4B schema + NPHCDA-ImmunizationIG / IPS / NDPA / Nigeria-Core advisories."""

from __future__ import annotations

import re
from typing import Any, Dict, List

from fhir.resources.R4B.bundle import Bundle
from fhir.resources.R4B.patient import Patient
from pydantic import ValidationError

from app.config import Settings, get_settings

_E164_NG_RE = re.compile(r"^\+234[1-9]\d{9}$")
_ISO_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}")
_FHIR_DATETIME_RE = re.compile(
    r"^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$"
)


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


def _as_dict(value: Any) -> Dict[str, Any]:
    return value if isinstance(value, dict) else {}


def _as_list(value: Any) -> List[Any]:
    return value if isinstance(value, list) else []


def _first_coding_code(concept: Any) -> Any:
    codings = _as_list(_as_dict(concept).get("coding"))
    if not codings:
        return None
    return _as_dict(codings[0]).get("code")


def _validate_patient_rules(
    patient: Dict[str, Any],
    base_path: str,
    cfg: Settings,
    require_profile_meta: bool,
    profile_preset: str,
) -> List[Dict[str, str]]:
    checks: List[Dict[str, str]] = []

    identifiers = [_as_dict(item) for item in _as_list(patient.get("identifier"))]
    has_mr = any(
        _first_coding_code(id_item.get("type")) == "MR"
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

    telecoms = [_as_dict(t) for t in _as_list(patient.get("telecom"))]
    phones = [t.get("value", "") for t in telecoms if t.get("system") == "phone"]
    if not phones:
        checks.append(
            _make_check(
                "NG-PHONE-E164",
                "reference_advisory",
                "warn",
                "Nigerian Phone (+234) Omitted",
                f"{base_path}.telecom",
                "No phone telecom present on Patient (allowed in Base FHIR R4 or NDPA anonymized mode).",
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

    dob = str(patient.get("birthDate") or "")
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

    addresses = _as_list(patient.get("address"))
    first_addr = _as_dict(addresses[0]) if addresses else {}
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

    profiles = _as_list(_as_dict(patient.get("meta")).get("profile"))
    if profiles:
        is_experimental_ng_core = any("Nigeria-Core" in str(p) or "NgPatient" in str(p) for p in profiles)
        checks.append(
            _make_check(
                "NG-CORE-PROFILE-META",
                "reference_advisory",
                "warn" if is_experimental_ng_core else "pass",
                "Profile Meta.profile Declared",
                f"{base_path}.meta.profile",
                (
                    f"Declared {profiles[0]} (Experimental Nigeria-Core CI 0.0.0 build — not a frozen national standard)."
                    if is_experimental_ng_core
                    else f"Profile URI(s) declared: {', '.join(str(p) for p in profiles)}."
                ),
            )
        )
    else:
        checks.append(
            _make_check(
                "NG-CORE-PROFILE-META",
                "reference_advisory",
                "fail" if (require_profile_meta or profile_preset == "nphcda_immunization_ig") else "warn",
                "Base FHIR R4 (Meta.profile Omitted)",
                f"{base_path}.meta.profile",
                (
                    "Meta.profile is required under the selected strict/IG validation mode."
                    if (require_profile_meta or profile_preset == "nphcda_immunization_ig")
                    else "Meta.profile intentionally omitted so resource validates as standard Base FHIR R4 without claiming unverified profile conformance."
                ),
            )
        )

    return checks


def validate_fhir_payload(
    payload: Dict[str, Any],
    settings: Settings | None = None,
    require_profile_meta: bool = False,
    profile_preset: str = "base_r4",
) -> Dict[str, Any]:
    """Validate an HL7 FHIR R4 Patient or Bundle (transaction or IPS document)."""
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
            "profile_preset": profile_preset,
            "reference_target": "https://github.com/digitalhealth-gov-ng/Nigeria-Core",
            "resource_type": resource_type,
            "summary": {"pass": 0, "warn": 0, "fail": 1},
            "checks": checks,
        }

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

    if resource_type == "Patient":
        checks.extend(
            _validate_patient_rules(payload, "Patient", cfg, require_profile_meta, profile_preset)
        )
    else:
        bundle_type = payload.get("type")
        is_ips_document = bundle_type == "document"
        checks.append(
            _make_check(
                "FHIR-BUNDLE-TYPE",
                "reference_advisory",
                "pass" if bundle_type in {"transaction", "document"} else "warn",
                "IPS Document Bundle" if is_ips_document else "Atomic Transaction Bundle",
                "Bundle.type",
                (
                    "Bundle.type is 'document' (IPS Patient Summary structure)."
                    if is_ips_document
                    else "Bundle.type is 'transaction'."
                    if bundle_type == "transaction"
                    else f"Bundle.type is '{bundle_type}'; clinic submissions recommend 'transaction' or 'document' for IPS."
                ),
            )
        )

        entries = [_as_dict(e) for e in _as_list(payload.get("entry"))]
        full_urls = {e.get("fullUrl") for e in entries if e.get("fullUrl")}

        if is_ips_document:
            first_res = _as_dict(entries[0].get("resource")) if entries else {}
            comp_codings = [_as_dict(c) for c in _as_list(_as_dict(first_res.get("type")).get("coding"))]
            comp_ok = (
                first_res.get("resourceType") == "Composition"
                and any(c.get("code") == "60591-5" for c in comp_codings)
            )
            checks.append(
                _make_check(
                    "IPS-COMPOSITION-ROOT",
                    "base_fhir_r4",
                    "pass" if comp_ok else "fail",
                    "IPS Composition Entry[0] (LOINC 60591-5)",
                    "Bundle.entry[0].resource",
                    "IPS Document anchored by Composition LOINC 60591-5."
                    if comp_ok
                    else "IPS Document Bundles must start with a Composition coded LOINC 60591-5.",
                )
            )
            sections = [_as_dict(s) for s in _as_list(first_res.get("section"))]
            cmp1_ok = bool(sections) and all(
                bool(sec.get("text"))
                or bool(_as_list(sec.get("entry")))
                or bool(_as_list(sec.get("section")))
                or bool(sec.get("emptyReason"))
                for sec in sections
            )
            checks.append(
                _make_check(
                    "IPS-COMPOSITION-CMP1",
                    "base_fhir_r4",
                    "pass" if cmp1_ok else "fail",
                    "IPS Composition.section Invariant (cmp-1)",
                    "Composition.section",
                    "Every IPS Composition.section includes text, entry, subsection, or emptyReason."
                    if cmp1_ok
                    else "FHIR R4 cmp-1 violation: Composition.section must include at least one of text, entry, section, or emptyReason.",
                )
            )

        patient_entries = [
            (idx, _as_dict(e.get("resource")))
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
                    "Bundle does not contain a Patient resource.",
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
                        profile_preset,
                    )
                )

        broken_refs: List[str] = []
        for idx, entry in enumerate(entries):
            res = entry.get("resource", {})
            if not isinstance(res, dict):
                continue
            for ref_field in ("subject", "patient", "encounter", "beneficiary"):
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
                "All internal subject/patient/encounter/beneficiary urn:uuid references resolve inside the Bundle."
                if not broken_refs
                else f"Unresolved internal references: {', '.join(broken_refs)}",
            )
        )

        # NPHCDA Immunization IG specific check when requested or when Immunization exists
        imm_entries = [
            e.get("resource", {})
            for e in entries
            if isinstance(e.get("resource"), dict) and e["resource"].get("resourceType") == "Immunization"
        ]
        if imm_entries or profile_preset == "nphcda_immunization_ig":
            if not imm_entries:
                checks.append(
                    _make_check(
                        "NPHCDA-IMM-PRESENCE",
                        "reference_advisory",
                        "warn",
                        "NPHCDA-ImmunizationIG Event Presence",
                        "Bundle.entry",
                        "NPHCDA-ImmunizationIG preset selected, but Bundle contains no Immunization resource.",
                    )
                )
            else:
                imm_ok = all(
                    bool(im.get("occurrenceDateTime"))
                    and bool(
                        _as_dict(im.get("vaccineCode")).get("text")
                        or _as_list(_as_dict(im.get("vaccineCode")).get("coding"))
                    )
                    for im in imm_entries
                )
                checks.append(
                    _make_check(
                        "NPHCDA-IMM-SCHEDULE",
                        "base_fhir_r4",
                        "pass" if imm_ok else "fail",
                        "NPHCDA Immunization Vaccine & Occurrence",
                        "Immunization.vaccineCode",
                        f"{len(imm_entries)} Immunization event(s) carry vaccine coding/text and occurrenceDateTime."
                        if imm_ok
                        else "Immunization entry missing vaccineCode or occurrenceDateTime.",
                    )
                )

        # NHIA Coverage & NDPA Consent checks
        cov_entries = [
            _as_dict(e.get("resource"))
            for e in entries
            if isinstance(e.get("resource"), dict) and e["resource"].get("resourceType") == "Coverage"
        ]
        if cov_entries:
            cov_ok = all(
                bool(c.get("subscriberId"))
                and bool(_as_dict(c.get("beneficiary")).get("reference"))
                for c in cov_entries
            )
            checks.append(
                _make_check(
                    "NHIA-COVERAGE-LINK",
                    "base_fhir_r4",
                    "pass" if cov_ok else "fail",
                    "NHIA Coverage Subscriber & Beneficiary",
                    "Coverage.subscriberId",
                    "NHIA Coverage includes subscriberId and Patient beneficiary link."
                    if cov_ok
                    else "Coverage entry missing subscriberId or beneficiary Patient reference.",
                )
            )

        consent_entries = [
            _as_dict(e.get("resource"))
            for e in entries
            if isinstance(e.get("resource"), dict) and e["resource"].get("resourceType") == "Consent"
        ]
        if consent_entries:
            consent_ok = all(
                bool(c.get("policyRule")) and c.get("status") in {"active", "inactive", "rejected"}
                for c in consent_entries
            )
            checks.append(
                _make_check(
                    "NDPA-2023-CONSENT",
                    "reference_advisory",
                    "pass" if consent_ok else "fail",
                    "NDPA 2023 / GAID 2025 Consent Policy",
                    "Consent.policyRule",
                    "FHIR Consent encodes NDPA 2023 / GAID 2025 Article 18 policyRule and explicit status."
                    if consent_ok
                    else "Consent resource missing valid NDPA policyRule or status.",
                )
            )

        vital_obs = [
            _as_dict(e.get("resource"))
            for e in entries
            if isinstance(e.get("resource"), dict)
            and e["resource"].get("resourceType") == "Observation"
            and any(
                _as_dict(c).get("code") == "vital-signs"
                for cat in _as_list(e["resource"].get("category"))
                for c in _as_list(_as_dict(cat).get("coding"))
            )
        ]
        if vital_obs:
            loinc_ok = all(
                any(
                    _as_dict(c).get("system") == "http://loinc.org"
                    for c in _as_list(_as_dict(obs.get("code")).get("coding"))
                )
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
            (idx, _as_dict(e.get("resource")))
            for idx, e in enumerate(entries)
            if isinstance(e.get("resource"), dict) and e["resource"].get("resourceType") == "Encounter"
        ]
        if encounter_entries:
            enc_dates_ok = all(
                bool(_FHIR_DATETIME_RE.match(str(_as_dict(enc.get("period")).get("start") or "")))
                for _, enc in encounter_entries
            )
            checks.append(
                _make_check(
                    "FHIR-ENCOUNTER-DATE-ISO",
                    "base_fhir_r4",
                    "pass" if enc_dates_ok else "fail",
                    "ISO-8601 Encounter Period Start",
                    "Encounter.period.start",
                    "Encounter.period.start conforms to FHIR R4 date/dateTime."
                    if enc_dates_ok
                    else "Encounter.period.start must follow YYYY-MM-DD or YYYY-MM-DDThh:mm:ss+zz:zz.",
                )
            )

            hfr_ok = all(
                bool(_as_dict(_as_dict(enc.get("serviceProvider")).get("identifier")).get("value"))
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
        "profile_preset": profile_preset,
        "reference_target": "https://github.com/digitalhealth-gov-ng/Nigeria-Core",
        "resource_type": resource_type,
        "summary": summary,
        "checks": checks,
    }

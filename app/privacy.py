"""NDPA 2023 & GAID 2025 privacy-by-design helpers: salted anonymization, Consent, and AuditEvent."""

from __future__ import annotations

import hashlib
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from fhir.resources.R4B.codeableconcept import CodeableConcept
from fhir.resources.R4B.coding import Coding
from fhir.resources.R4B.consent import Consent, ConsentProvision, ConsentVerification
from fhir.resources.R4B.reference import Reference

from app.normalizers import compute_age_years


def salted_pseudonym(value: str, salt: str, prefix: str = "NDPA") -> str:
    """Deterministically hash sensitive PII with a deployment salt (irreversible pseudonym)."""
    digest = hashlib.sha256(f"{salt}:{value}".encode("utf-8")).hexdigest()[:12].upper()
    return f"{prefix}-{digest}"


def anonymize_patient_fields(
    *,
    hospital_patient_id: str,
    facility_code: str,
    surname: str,
    other_names: str,
    nin: Optional[str],
    phone_number: Optional[str],
    address_line: str,
    nhia_enrollee_id: Optional[str],
    salt: str,
) -> Dict[str, Any]:
    """Return NDPA 2023 de-identified demographic substitutes while preserving deterministic linkage."""
    seed = f"{facility_code}:{hospital_patient_id}:{nin or ''}"
    pseudo_tag = salted_pseudonym(seed, salt, prefix="ANON")
    return {
        "hospital_patient_id": salted_pseudonym(f"{facility_code}:{hospital_patient_id}", salt, prefix="MR-ANON"),
        "surname": "Redacted",
        "other_names": pseudo_tag,
        "nin": salted_pseudonym(nin, salt, prefix="NIN-HASH") if nin else None,
        "phone_number": None,
        "address_line": "[REDACTED - NDPA 2023 De-Identified]",
        "nhia_enrollee_id": (
            salted_pseudonym(nhia_enrollee_id, salt, prefix="NHIA-HASH")
            if nhia_enrollee_id
            else None
        ),
        "pseudonym_id": pseudo_tag,
    }


def build_ndpa_consent_resource(
    *,
    patient_ref: str,
    patient_display: str,
    birth_date_iso: str,
    consent_status: str = "active",
    consent_purpose: str = "TREAT",
    guardian_name: Optional[str] = None,
    guardian_relationship: Optional[str] = None,
    consent_timestamp: Optional[str] = None,
    facility_code: str = "",
    anonymize_guardian: bool = False,
) -> tuple[Dict[str, Any], List[str]]:
    """Build an HL7 FHIR R4 Consent aligned with NDPA 2023 & GAID 2025 Article 18."""
    warnings: List[str] = []
    norm_status = (consent_status or "active").strip().lower()
    if norm_status not in {"active", "inactive", "rejected"}:
        norm_status = "active"

    purpose_key = (consent_purpose or "TREAT").strip().upper()
    purpose_displays = {
        "TREAT": "Treatment & Clinical Care Exchange",
        "HRES": "Healthcare Research (Secondary)",
        "HMARK": "Public Health Surveillance & Program Reporting",
    }
    purpose_display = purpose_displays.get(purpose_key, "Treatment & Clinical Care Exchange")

    raw_guardian_name = guardian_name.strip() if isinstance(guardian_name, str) and guardian_name.strip() else None
    has_guardian = bool(raw_guardian_name)
    effective_guardian_name = None if anonymize_guardian else raw_guardian_name

    age_years = compute_age_years(birth_date_iso)
    is_minor = age_years < 18
    verifications: List[ConsentVerification] = [
        ConsentVerification(
            verified=(norm_status == "active" and (not is_minor or has_guardian)),
            verificationDate=consent_timestamp or datetime.now(timezone.utc).isoformat(),
        )
    ]

    if is_minor and norm_status == "active" and not has_guardian:
        warnings.append(
            f"GAID 2025 Minor Consent Check: Patient age is {age_years} (<18); guardian_name should be recorded for verifiable parental/guardian consent."
        )

    provision = ConsentProvision(
        type="permit" if norm_status == "active" else "deny",
        purpose=[
            Coding(
                system="http://terminology.hl7.org/CodeSystem/v3-ActReason",
                code=purpose_key,
                display=purpose_display,
            )
        ],
    )

    performer_refs: Optional[List[Reference]] = None
    rel_label = f" ({guardian_relationship})" if guardian_relationship else " (Parent/Guardian)"
    if effective_guardian_name:
        performer_refs = [Reference(display=f"{effective_guardian_name}{rel_label}")]
    elif anonymize_guardian and has_guardian:
        performer_refs = [Reference(display=f"Parent/Guardian [REDACTED]{rel_label}")]
    else:
        performer_refs = [Reference(reference=patient_ref, display=patient_display)]

    consent = Consent(
        status=norm_status,
        scope=CodeableConcept(
            coding=[
                Coding(
                    system="http://terminology.hl7.org/CodeSystem/consentscope",
                    code="patient-privacy",
                    display="Privacy Consent",
                )
            ],
            text="NDPA 2023 & GAID 2025 Article 18 Explicit Privacy Consent",
        ),
        category=[
            CodeableConcept(
                coding=[
                    Coding(
                        system="http://loinc.org",
                        code="59284-0",
                        display="Consent Document",
                    )
                ],
                text="Withdrawable Electronic Health Data Consent",
            )
        ],
        patient=Reference(reference=patient_ref, display=patient_display),
        dateTime=consent_timestamp or datetime.now(timezone.utc).isoformat(),
        performer=performer_refs,
        organization=[Reference(display=f"HFR Facility {facility_code}")] if facility_code else None,
        policyRule=CodeableConcept(
            coding=[
                Coding(
                    system="https://ndpc.gov.ng/ndpa-2023",
                    code="GAID-2025-ART18",
                    display="Nigeria Data Protection Act 2023 / GAID 2025 Article 18",
                )
            ],
            text="NDPA 2023 & GAID 2025",
        ),
        verification=verifications,
        provision=provision,
    )

    return consent.model_dump(mode="json", by_alias=True, exclude_none=True), warnings


def build_fhir_audit_event(
    *,
    action_type: str,
    actor: str,
    resource_ref: str,
    outcome: str = "0",
    outcome_desc: str = "Action completed cleanly.",
    source_site: str = "Nigeria FHIR Bridge",
    ndpa_breach_alert: bool = False,
) -> Dict[str, Any]:
    """Build a structured FHIR R4 AuditEvent suitable for GAID 2025 72h telemetry & citizen access logs."""
    fhir_action_map = {
        "translate": ("C", "Create FHIR Resource/Bundle"),
        "anonymize": ("E", "NDPA 2023 Salted De-Identification"),
        "ips_export": ("R", "Patient IPS & QR Summary Export"),
        "queue": ("C", "Queued in Local SQLite Outbox"),
        "dispatch_ok": ("E", "Dispatched to Target FHIR Server"),
        "dispatch_fail": ("E", "Outbox Dispatch Failure / Breach Watch"),
        "consent_update": ("U", "GAID Art. 18 Consent Status Updated"),
        "hfr_lookup": ("R", "HFR Facility Registry Verification"),
    }
    action_code, label = fhir_action_map.get(action_type, ("E", action_type))

    return {
        "resourceType": "AuditEvent",
        "type": {
            "system": "http://terminology.hl7.org/CodeSystem/audit-event-type",
            "code": "rest",
            "display": "RESTful Operation",
        },
        "subtype": [
            {
                "system": "https://ndpc.gov.ng/gaid-2025/audit",
                "code": action_type,
                "display": label,
            }
        ],
        "action": action_code,
        "recorded": datetime.now(timezone.utc).isoformat(),
        "outcome": outcome,
        "outcomeDesc": outcome_desc,
        "agent": [
            {
                "who": {"display": actor},
                "requestor": True,
            }
        ],
        "source": {
            "site": source_site,
            "observer": {"display": "Nigeria FHIR Bridge Audit Ledger"},
        },
        "entity": [
            {
                "what": {"reference": resource_ref},
                "name": f"NDPA_72H_WATCH={'ALERT' if ndpa_breach_alert else 'NORMAL'}",
            }
        ],
    }

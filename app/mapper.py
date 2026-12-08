"""Deterministic HL7 FHIR R4 resource, Bundle, IPS summary, and NHIA/referral mappers."""

from __future__ import annotations

import json
import math
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from fhir.resources.R4B.address import Address
from fhir.resources.R4B.allergyintolerance import AllergyIntolerance
from fhir.resources.R4B.bundle import Bundle, BundleEntry, BundleEntryRequest
from fhir.resources.R4B.codeableconcept import CodeableConcept
from fhir.resources.R4B.coding import Coding
from fhir.resources.R4B.composition import Composition, CompositionSection
from fhir.resources.R4B.condition import Condition
from fhir.resources.R4B.contactpoint import ContactPoint
from fhir.resources.R4B.coverage import Coverage, CoverageClass
from fhir.resources.R4B.diagnosticreport import DiagnosticReport
from fhir.resources.R4B.dosage import Dosage
from fhir.resources.R4B.duration import Duration
from fhir.resources.R4B.encounter import Encounter
from fhir.resources.R4B.humanname import HumanName
from fhir.resources.R4B.identifier import Identifier
from fhir.resources.R4B.immunization import Immunization, ImmunizationProtocolApplied
from fhir.resources.R4B.medicationrequest import (
    MedicationRequest,
    MedicationRequestDispenseRequest,
)
from fhir.resources.R4B.meta import Meta
from fhir.resources.R4B.observation import Observation, ObservationComponent
from fhir.resources.R4B.patient import Patient
from fhir.resources.R4B.period import Period
from fhir.resources.R4B.quantity import Quantity
from fhir.resources.R4B.reference import Reference
from fhir.resources.R4B.servicerequest import ServiceRequest
from fhir.resources.R4B.timing import Timing

from app.config import Settings, get_settings
from app.normalizers import compute_age_years
from app.presets import resolve_profile_preset
from app.privacy import anonymize_patient_fields, build_ndpa_consent_resource
from app.schemas import LegacyEncounterRecord, LegacyPatientRecord, VisitType

_VISIT_TYPE_TO_ACT_CODE = {
    VisitType.OUTPATIENT: ("AMB", "ambulatory", "Outpatient Consultation"),
    VisitType.EMERGENCY: ("EMER", "emergency", "Emergency Encounter"),
    VisitType.INPATIENT: ("IMP", "inpatient encounter", "Inpatient Admission"),
}

_INTERPRETATION_MAP = {
    "normal": ("N", "Normal"),
    "n": ("N", "Normal"),
    "high": ("H", "High"),
    "h": ("H", "High"),
    "low": ("L", "Low"),
    "l": ("L", "Low"),
    "positive": ("POS", "Positive"),
    "pos": ("POS", "Positive"),
    "negative": ("NEG", "Negative"),
    "neg": ("NEG", "Negative"),
}


def _to_fhir_dict(resource: Any) -> Dict[str, Any]:
    """Serialize a fhir.resources model into a clean JSON-compatible dictionary."""
    if hasattr(resource, "model_dump"):
        return resource.model_dump(mode="json", by_alias=True, exclude_none=True)
    return json.loads(resource.json(by_alias=True, exclude_none=True))


def _deterministic_uuid(namespace_key: str) -> str:
    """Generate a reproducible UUIDv5 for atomic transaction bundle internal references."""
    return str(uuid.uuid5(uuid.NAMESPACE_URL, f"https://nigeria-fhir-bridge.org/{namespace_key}"))


def _resolve_meta(
    resource_key: str,
    cfg: Settings,
    include_profile_meta: Optional[bool],
    profile_preset: Optional[str],
) -> Optional[Meta]:
    """Attach Meta.profile only when preset or explicit settings enable it."""
    preset = resolve_profile_preset(profile_preset or cfg.profile_preset)
    preset_profiles: Dict[str, str] = preset.get("profiles", {})
    if preset.get("id") != "base_r4" and resource_key in preset_profiles:
        return Meta(profile=[preset_profiles[resource_key]])

    enabled = cfg.include_profile_meta if include_profile_meta is None else include_profile_meta
    custom_map = {
        "patient": cfg.ng_core_patient_profile,
        "encounter": cfg.ng_core_encounter_profile,
        "condition": cfg.ng_core_condition_profile,
        "observation": cfg.ng_core_observation_profile,
        "immunization": cfg.ng_core_immunization_profile,
        "medicationrequest": cfg.ng_core_medication_profile,
    }
    uri = custom_map.get(resource_key)
    if enabled and uri and uri.strip():
        return Meta(profile=[uri.strip()])
    return None


def build_patient_resource(
    record: LegacyPatientRecord,
    settings: Settings | None = None,
    include_profile_meta: Optional[bool] = None,
    profile_preset: Optional[str] = None,
    anonymize: bool = False,
) -> Patient:
    """Build and schema-validate an HL7 FHIR R4/R4B Patient resource."""
    cfg = settings or get_settings()

    if anonymize:
        anon = anonymize_patient_fields(
            hospital_patient_id=record.hospital_patient_id,
            facility_code=record.facility_code,
            surname=record.surname,
            other_names=record.other_names,
            nin=record.nin,
            phone_number=record.phone_number,
            address_line=record.address_line,
            nhia_enrollee_id=None,
            salt=cfg.anonymize_salt,
        )
        folder_id = anon["hospital_patient_id"]
        nin_val = anon["nin"]
        surname = anon["surname"]
        other_names = anon["other_names"]
        phone_val = None
        address_line = anon["address_line"]
    else:
        folder_id = record.hospital_patient_id
        nin_val = record.nin
        surname = record.surname
        other_names = record.other_names
        phone_val = record.phone_number
        address_line = record.address_line

    facility_patient_system = f"urn:ng:hfr:{record.facility_code}:patient-id"
    identifiers: List[Identifier] = []

    if nin_val:
        identifiers.append(
            Identifier(
                use="official",
                type=CodeableConcept(
                    coding=[
                        Coding(
                            system="http://terminology.hl7.org/CodeSystem/v2-0203",
                            code="NI",
                            display="National unique individual identifier",
                        )
                    ],
                    text="National Identification Number (NIN)" + (" [NDPA Pseudonym]" if anonymize else ""),
                ),
                system=cfg.nin_oid_system,
                value=nin_val,
            )
        )

    identifiers.append(
        Identifier(
            use="usual",
            type=CodeableConcept(
                coding=[
                    Coding(
                        system="http://terminology.hl7.org/CodeSystem/v2-0203",
                        code="MR",
                        display="Medical record number",
                    )
                ],
                text="Hospital Patient Folder Number" + (" [NDPA Pseudonym]" if anonymize else ""),
            ),
            system=facility_patient_system,
            value=folder_id,
            assigner=Reference(display=f"HFR Facility {record.facility_code}"),
        )
    )

    given_names = [part for part in other_names.split(" ") if part]
    full_name = f"{other_names} {surname}".strip()
    formatted_address = f"{address_line}, {record.lga} LGA, {record.state}, Nigeria"

    telecom: Optional[List[ContactPoint]] = None
    if phone_val:
        telecom = [ContactPoint(system="phone", value=phone_val, use="mobile")]

    return Patient(
        meta=_resolve_meta("patient", cfg, include_profile_meta, profile_preset),
        identifier=identifiers,
        active=True,
        name=[
            HumanName(
                use="anonymous" if anonymize else "official",
                text=full_name,
                family=surname,
                given=given_names,
            )
        ],
        telecom=telecom,
        gender=record.gender,
        birthDate=record.date_of_birth,
        address=[
            Address(
                use="home",
                type="physical",
                text=formatted_address,
                line=[address_line],
                district=record.lga,
                state=record.state,
                country="NG",
            )
        ],
        managingOrganization=Reference(
            identifier=Identifier(system=cfg.hfr_system_uri, value=record.facility_code),
            display=f"HFR Facility {record.facility_code}",
        ),
    )


def map_patient_to_fhir(
    record: LegacyPatientRecord,
    settings: Settings | None = None,
    include_profile_meta: Optional[bool] = None,
    profile_preset: Optional[str] = None,
    anonymize: bool = False,
) -> Dict[str, Any]:
    """Deterministically translate a legacy patient record into validated FHIR R4 Patient JSON."""
    patient = build_patient_resource(
        record,
        settings=settings,
        include_profile_meta=include_profile_meta,
        profile_preset=profile_preset,
        anonymize=anonymize,
    )
    return _to_fhir_dict(patient)


def _vital_sign_category() -> List[CodeableConcept]:
    return [
        CodeableConcept(
            coding=[
                Coding(
                    system="http://terminology.hl7.org/CodeSystem/observation-category",
                    code="vital-signs",
                    display="Vital Signs",
                )
            ]
        )
    ]


def _build_vital_observations(
    record: LegacyEncounterRecord,
    patient_ref: str,
    encounter_ref: str,
    encounter_uuid: str,
    full_name: str,
    obs_meta: Optional[Meta],
) -> List[BundleEntry]:
    if not record.vitals:
        return []

    entries: List[BundleEntry] = []
    v = record.vitals

    if v.systolic_bp is not None or v.diastolic_bp is not None:
        components: List[ObservationComponent] = []
        if v.systolic_bp is not None:
            components.append(
                ObservationComponent(
                    code=CodeableConcept(
                        coding=[Coding(system="http://loinc.org", code="8480-6", display="Systolic blood pressure")]
                    ),
                    valueQuantity=Quantity(
                        value=v.systolic_bp, unit="mmHg", system="http://unitsofmeasure.org", code="mm[Hg]"
                    ),
                )
            )
        if v.diastolic_bp is not None:
            components.append(
                ObservationComponent(
                    code=CodeableConcept(
                        coding=[Coding(system="http://loinc.org", code="8462-4", display="Diastolic blood pressure")]
                    ),
                    valueQuantity=Quantity(
                        value=v.diastolic_bp, unit="mmHg", system="http://unitsofmeasure.org", code="mm[Hg]"
                    ),
                )
            )

        bp_obs = Observation(
            meta=obs_meta,
            status="final",
            category=_vital_sign_category(),
            code=CodeableConcept(
                coding=[
                    Coding(
                        system="http://loinc.org",
                        code="85354-9",
                        display="Blood pressure panel with all children optional",
                    )
                ],
                text="Blood Pressure",
            ),
            subject=Reference(reference=patient_ref, display=full_name),
            encounter=Reference(reference=encounter_ref),
            effectiveDateTime=record.encounter_date,
            component=components,
        )
        bp_uuid = _deterministic_uuid(f"vital-bp:{encounter_uuid}")
        entries.append(
            BundleEntry(
                fullUrl=f"urn:uuid:{bp_uuid}",
                resource=bp_obs,
                request=BundleEntryRequest(method="POST", url="Observation"),
            )
        )

    scalar_vitals = [
        ("temp", v.temperature_c, "8310-5", "Body temperature", "Body Temperature", "Cel", "Cel"),
        ("weight", v.weight_kg, "29463-7", "Body weight", "Body Weight", "kg", "kg"),
        ("muac", v.muac_cm, "56072-2", "Circumference Mid upper arm - right", "Mid-Upper Arm Circumference (MUAC)", "cm", "cm"),
    ]

    for key, val, loinc, loinc_display, text, unit_label, ucum in scalar_vitals:
        if val is None:
            continue
        obs = Observation(
            meta=obs_meta,
            status="final",
            category=_vital_sign_category(),
            code=CodeableConcept(
                coding=[Coding(system="http://loinc.org", code=loinc, display=loinc_display)],
                text=text,
            ),
            subject=Reference(reference=patient_ref, display=full_name),
            encounter=Reference(reference=encounter_ref),
            effectiveDateTime=record.encounter_date,
            valueQuantity=Quantity(value=val, unit=unit_label, system="http://unitsofmeasure.org", code=ucum),
        )
        obs_uuid = _deterministic_uuid(f"vital-{key}:{encounter_uuid}")
        entries.append(
            BundleEntry(
                fullUrl=f"urn:uuid:{obs_uuid}",
                resource=obs,
                request=BundleEntryRequest(method="POST", url="Observation"),
            )
        )

    return entries


def _build_lab_entries(
    record: LegacyEncounterRecord,
    patient_ref: str,
    encounter_ref: str,
    encounter_uuid: str,
    full_name: str,
    obs_meta: Optional[Meta],
) -> List[BundleEntry]:
    if not record.lab_results:
        return []

    entries: List[BundleEntry] = []
    result_refs: List[Reference] = []

    for idx, lab in enumerate(record.lab_results):
        codings: List[Coding] = []
        if lab.loinc_code:
            codings.append(Coding(system="http://loinc.org", code=lab.loinc_code, display=lab.test_name))

        interp_concepts: List[CodeableConcept] | None = None
        if lab.interpretation:
            norm_key = lab.interpretation.strip().lower()
            code, display = _INTERPRETATION_MAP.get(norm_key, ("IND", lab.interpretation.strip()))
            interp_concepts = [
                CodeableConcept(
                    coding=[
                        Coding(
                            system="http://terminology.hl7.org/CodeSystem/v3-ObservationInterpretation",
                            code=code,
                            display=display,
                        )
                    ],
                    text=lab.interpretation.strip(),
                )
            ]

        obs_kwargs: Dict[str, Any] = {
            "meta": obs_meta,
            "status": "final",
            "category": [
                CodeableConcept(
                    coding=[
                        Coding(
                            system="http://terminology.hl7.org/CodeSystem/observation-category",
                            code="laboratory",
                            display="Laboratory",
                        )
                    ]
                )
            ],
            "code": CodeableConcept(coding=codings if codings else None, text=lab.test_name),
            "subject": Reference(reference=patient_ref, display=full_name),
            "encounter": Reference(reference=encounter_ref),
            "effectiveDateTime": record.encounter_date,
            "interpretation": interp_concepts,
        }

        try:
            numeric_val = float(lab.value)
            if not math.isfinite(numeric_val):
                raise ValueError("Non-finite lab value")
            obs_kwargs["valueQuantity"] = Quantity(
                value=numeric_val,
                unit=lab.unit or "1",
                system="http://unitsofmeasure.org" if lab.unit else None,
                code=lab.unit or None,
            )
        except ValueError:
            obs_kwargs["valueString"] = lab.value

        obs = Observation(**obs_kwargs)
        obs_uuid = _deterministic_uuid(f"lab:{encounter_uuid}:{idx}:{lab.test_name}")
        obs_ref = f"urn:uuid:{obs_uuid}"
        result_refs.append(Reference(reference=obs_ref, display=lab.test_name))
        entries.append(
            BundleEntry(
                fullUrl=obs_ref,
                resource=obs,
                request=BundleEntryRequest(method="POST", url="Observation"),
            )
        )

    report = DiagnosticReport(
        status="final",
        category=[
            CodeableConcept(
                coding=[
                    Coding(
                        system="http://terminology.hl7.org/CodeSystem/v2-0074",
                        code="LAB",
                        display="Laboratory",
                    )
                ]
            )
        ],
        code=CodeableConcept(text="Clinic Laboratory Diagnostic Panel"),
        subject=Reference(reference=patient_ref, display=full_name),
        encounter=Reference(reference=encounter_ref),
        effectiveDateTime=record.encounter_date,
        result=result_refs,
    )
    report_uuid = _deterministic_uuid(f"diagnostic-report:{encounter_uuid}")
    entries.append(
        BundleEntry(
            fullUrl=f"urn:uuid:{report_uuid}",
            resource=report,
            request=BundleEntryRequest(method="POST", url="DiagnosticReport"),
        )
    )

    return entries


def _build_immunization_entries(
    record: LegacyEncounterRecord,
    patient_ref: str,
    encounter_ref: str,
    encounter_uuid: str,
    full_name: str,
    imm_meta: Optional[Meta],
) -> List[BundleEntry]:
    entries: List[BundleEntry] = []
    for idx, imm in enumerate(record.immunizations):
        codings: List[Coding] = []
        if imm.vaccine_code:
            codings.append(
                Coding(system="http://hl7.org/fhir/sid/cvx", code=imm.vaccine_code, display=imm.vaccine_name)
            )
        immunization = Immunization(
            meta=imm_meta,
            status="completed",
            vaccineCode=CodeableConcept(coding=codings if codings else None, text=imm.vaccine_name),
            patient=Reference(reference=patient_ref, display=full_name),
            encounter=Reference(reference=encounter_ref),
            occurrenceDateTime=imm.administration_date or record.encounter_date,
            lotNumber=imm.lot_number,
            protocolApplied=(
                [ImmunizationProtocolApplied(doseNumberPositiveInt=imm.dose_number)]
                if imm.dose_number is not None
                else None
            ),
        )
        imm_uuid = _deterministic_uuid(f"immunization:{encounter_uuid}:{idx}:{imm.vaccine_name}")
        entries.append(
            BundleEntry(
                fullUrl=f"urn:uuid:{imm_uuid}",
                resource=immunization,
                request=BundleEntryRequest(method="POST", url="Immunization"),
            )
        )
    return entries


def _build_medication_entries(
    record: LegacyEncounterRecord,
    patient_ref: str,
    encounter_ref: str,
    encounter_uuid: str,
    full_name: str,
    med_meta: Optional[Meta],
) -> List[BundleEntry]:
    entries: List[BundleEntry] = []
    for idx, med in enumerate(record.medications):
        dosage = Dosage(
            text=med.dosage_text,
            route=CodeableConcept(text=med.route) if med.route else None,
            timing=Timing(code=CodeableConcept(text=med.frequency)) if med.frequency else None,
        )
        dispense = (
            MedicationRequestDispenseRequest(
                expectedSupplyDuration=Duration(
                    value=med.duration_days, unit="days", system="http://unitsofmeasure.org", code="d"
                )
            )
            if med.duration_days is not None
            else None
        )
        med_req = MedicationRequest(
            meta=med_meta,
            status="active",
            intent="order",
            medicationCodeableConcept=CodeableConcept(text=med.medication_name),
            subject=Reference(reference=patient_ref, display=full_name),
            encounter=Reference(reference=encounter_ref),
            authoredOn=record.encounter_date,
            dosageInstruction=[dosage],
            dispenseRequest=dispense,
        )
        med_uuid = _deterministic_uuid(f"medication:{encounter_uuid}:{idx}:{med.medication_name}")
        entries.append(
            BundleEntry(
                fullUrl=f"urn:uuid:{med_uuid}",
                resource=med_req,
                request=BundleEntryRequest(method="POST", url="MedicationRequest"),
            )
        )
    return entries


def _build_allergy_entries(
    record: LegacyEncounterRecord,
    patient_ref: str,
    encounter_uuid: str,
    full_name: str,
) -> List[BundleEntry]:
    entries: List[BundleEntry] = []
    for idx, allergy in enumerate(record.allergies):
        crit = (allergy.criticality or "high").strip().lower()
        if crit not in {"low", "high", "unable-to-assess"}:
            crit = "unable-to-assess"
        allergy_res = AllergyIntolerance(
            clinicalStatus=CodeableConcept(
                coding=[
                    Coding(
                        system="http://terminology.hl7.org/CodeSystem/allergyintolerance-clinical",
                        code="active",
                        display="Active",
                    )
                ]
            ),
            verificationStatus=CodeableConcept(
                coding=[
                    Coding(
                        system="http://terminology.hl7.org/CodeSystem/allergyintolerance-verification",
                        code="confirmed",
                        display="Confirmed",
                    )
                ]
            ),
            criticality=crit,
            code=CodeableConcept(text=allergy.substance),
            patient=Reference(reference=patient_ref, display=full_name),
            note=[{"text": allergy.reaction}] if allergy.reaction else None,
        )
        allergy_uuid = _deterministic_uuid(f"allergy:{encounter_uuid}:{idx}:{allergy.substance}")
        entries.append(
            BundleEntry(
                fullUrl=f"urn:uuid:{allergy_uuid}",
                resource=allergy_res,
                request=BundleEntryRequest(method="POST", url="AllergyIntolerance"),
            )
        )
    return entries


def _build_nhia_coverage_entry(
    record: LegacyEncounterRecord,
    patient_ref: str,
    encounter_uuid: str,
    full_name: str,
    cfg: Settings,
    anonymize: bool,
) -> Optional[BundleEntry]:
    if not record.nhia_coverage:
        return None
    cov_in = record.nhia_coverage
    enrollee_id = cov_in.enrollee_id
    if anonymize:
        enrollee_id = anonymize_patient_fields(
            hospital_patient_id=record.hospital_patient_id,
            facility_code=record.facility_code,
            surname=record.surname,
            other_names=record.other_names,
            nin=record.nin,
            phone_number=record.phone_number,
            address_line=record.address_line,
            nhia_enrollee_id=enrollee_id,
            salt=cfg.anonymize_salt,
        )["nhia_enrollee_id"]

    coverage = Coverage(
        identifier=[Identifier(system=cfg.nhia_system_uri, value=enrollee_id)],
        status=cov_in.status if cov_in.status in {"active", "cancelled", "draft", "entered-in-error"} else "active",
        type=CodeableConcept(
            coding=[
                Coding(
                    system="http://terminology.hl7.org/CodeSystem/v3-ActCode",
                    code="PUBLICPOL",
                    display="Public Health Program",
                )
            ],
            text=cov_in.scheme_name,
        ),
        subscriber=Reference(reference=patient_ref, display=full_name),
        subscriberId=enrollee_id,
        beneficiary=Reference(reference=patient_ref, display=full_name),
        payor=[Reference(display=cov_in.payor_name or "National Health Insurance Authority (NHIA)")],
        class_fhir=[
            CoverageClass(
                type=CodeableConcept(
                    coding=[
                        Coding(
                            system="http://terminology.hl7.org/CodeSystem/coverage-class",
                            code="plan",
                            display="Plan",
                        )
                    ]
                ),
                value=cov_in.plan_code or "NHIA-GIFSHIP",
                name=cov_in.scheme_name,
            )
        ],
    )
    cov_uuid = _deterministic_uuid(f"nhia-coverage:{encounter_uuid}:{enrollee_id}")
    return BundleEntry(
        fullUrl=f"urn:uuid:{cov_uuid}",
        resource=coverage,
        request=BundleEntryRequest(method="POST", url="Coverage"),
    )


def _build_referral_entry(
    record: LegacyEncounterRecord,
    patient_ref: str,
    encounter_ref: str,
    encounter_uuid: str,
    full_name: str,
    cfg: Settings,
) -> Optional[BundleEntry]:
    if not record.referral:
        return None
    ref = record.referral
    priority = ref.priority if ref.priority in {"routine", "urgent", "asap", "stat"} else "urgent"

    performer_ref = Reference(
        display=ref.target_facility_name,
        identifier=(
            Identifier(system=cfg.hfr_system_uri, value=ref.target_hfr_code)
            if ref.target_hfr_code
            else None
        ),
    )

    sr = ServiceRequest(
        status="active",
        intent="order",
        category=[
            CodeableConcept(
                coding=[
                    Coding(
                        system="http://snomed.info/sct",
                        code="3457005",
                        display="Patient referral",
                    )
                ],
                text="Upward Facility Referral",
            )
        ],
        priority=priority,
        code=CodeableConcept(text=f"Clinical Referral to {ref.target_facility_name}"),
        subject=Reference(reference=patient_ref, display=full_name),
        encounter=Reference(reference=encounter_ref),
        authoredOn=record.encounter_date,
        requester=Reference(
            identifier=Identifier(system=cfg.hfr_system_uri, value=record.facility_code),
            display=f"HFR Facility {record.facility_code}",
        ),
        performer=[performer_ref],
        reasonCode=[CodeableConcept(text=ref.reason)],
    )
    sr_uuid = _deterministic_uuid(f"referral:{encounter_uuid}:{ref.target_facility_name}")
    return BundleEntry(
        fullUrl=f"urn:uuid:{sr_uuid}",
        resource=sr,
        request=BundleEntryRequest(method="POST", url="ServiceRequest"),
    )


def map_encounter_bundle(
    record: LegacyEncounterRecord,
    settings: Settings | None = None,
    include_profile_meta: Optional[bool] = None,
    profile_preset: Optional[str] = None,
    anonymize: bool = False,
) -> Dict[str, Any]:
    """Translate a legacy Nigerian clinic visit into an atomic HL7 FHIR R4 transaction Bundle."""
    cfg = settings or get_settings()
    patient = build_patient_resource(
        record,
        settings=cfg,
        include_profile_meta=include_profile_meta,
        profile_preset=profile_preset,
        anonymize=anonymize,
    )

    folder_id = patient.identifier[-1].value
    full_name = patient.name[0].text or f"{record.other_names} {record.surname}".strip()

    patient_uuid = _deterministic_uuid(
        f"patient:{record.facility_code}:{record.hospital_patient_id}:{'anon' if anonymize else 'raw'}"
    )
    encounter_uuid = _deterministic_uuid(
        f"encounter:{record.facility_code}:{record.hospital_patient_id}:{record.encounter_date}:{record.visit_type.value}:{'anon' if anonymize else 'raw'}"
    )
    condition_uuid = _deterministic_uuid(
        f"condition:{encounter_uuid}:{record.icd10_code or record.diagnosis_text}"
    )

    patient_ref = f"urn:uuid:{patient_uuid}"
    encounter_ref = f"urn:uuid:{encounter_uuid}"
    act_code, act_display, visit_label = _VISIT_TYPE_TO_ACT_CODE[record.visit_type]

    encounter = Encounter(
        meta=_resolve_meta("encounter", cfg, include_profile_meta, profile_preset),
        status="finished",
        class_fhir=Coding(
            system="http://terminology.hl7.org/CodeSystem/v3-ActCode",
            code=act_code,
            display=act_display,
        ),
        type=[
            CodeableConcept(
                coding=[
                    Coding(
                        system="http://terminology.hl7.org/CodeSystem/v3-ActCode",
                        code=act_code,
                        display=visit_label,
                    )
                ],
                text=visit_label,
            )
        ],
        subject=Reference(reference=patient_ref, display=full_name),
        period=Period(start=record.encounter_date),
        serviceProvider=Reference(
            identifier=Identifier(system=cfg.hfr_system_uri, value=record.facility_code),
            display=f"HFR Facility {record.facility_code}",
        ),
    )

    condition_codings: List[Coding] = []
    if record.icd10_code:
        condition_codings.append(
            Coding(system="http://hl7.org/fhir/sid/icd-10", code=record.icd10_code, display=record.diagnosis_text)
        )

    condition = Condition(
        meta=_resolve_meta("condition", cfg, include_profile_meta, profile_preset),
        clinicalStatus=CodeableConcept(
            coding=[Coding(system="http://terminology.hl7.org/CodeSystem/condition-clinical", code="active", display="Active")]
        ),
        verificationStatus=CodeableConcept(
            coding=[Coding(system="http://terminology.hl7.org/CodeSystem/condition-ver-status", code="confirmed", display="Confirmed")]
        ),
        category=[
            CodeableConcept(
                coding=[
                    Coding(
                        system="http://terminology.hl7.org/CodeSystem/condition-category",
                        code="encounter-diagnosis",
                        display="Encounter Diagnosis",
                    )
                ]
            )
        ],
        code=CodeableConcept(coding=condition_codings if condition_codings else None, text=record.diagnosis_text),
        subject=Reference(reference=patient_ref, display=full_name),
        encounter=Reference(reference=encounter_ref),
        recordedDate=record.encounter_date,
    )

    facility_patient_system = f"urn:ng:hfr:{record.facility_code}:patient-id"

    entries: List[BundleEntry] = [
        BundleEntry(
            fullUrl=patient_ref,
            resource=patient,
            request=BundleEntryRequest(
                method="POST",
                url="Patient",
                ifNoneExist=f"identifier={facility_patient_system}|{folder_id}",
            ),
        ),
        BundleEntry(
            fullUrl=encounter_ref,
            resource=encounter,
            request=BundleEntryRequest(method="POST", url="Encounter"),
        ),
        BundleEntry(
            fullUrl=f"urn:uuid:{condition_uuid}",
            resource=condition,
            request=BundleEntryRequest(method="POST", url="Condition"),
        ),
    ]

    obs_meta = _resolve_meta("observation", cfg, include_profile_meta, profile_preset)
    imm_meta = _resolve_meta("immunization", cfg, include_profile_meta, profile_preset)
    med_meta = _resolve_meta("medicationrequest", cfg, include_profile_meta, profile_preset)

    entries.extend(_build_vital_observations(record, patient_ref, encounter_ref, encounter_uuid, full_name, obs_meta))
    entries.extend(_build_lab_entries(record, patient_ref, encounter_ref, encounter_uuid, full_name, obs_meta))
    entries.extend(_build_immunization_entries(record, patient_ref, encounter_ref, encounter_uuid, full_name, imm_meta))
    entries.extend(_build_medication_entries(record, patient_ref, encounter_ref, encounter_uuid, full_name, med_meta))
    entries.extend(_build_allergy_entries(record, patient_ref, encounter_uuid, full_name))

    cov_entry = _build_nhia_coverage_entry(record, patient_ref, encounter_uuid, full_name, cfg, anonymize)
    if cov_entry:
        entries.append(cov_entry)

    ref_entry = _build_referral_entry(record, patient_ref, encounter_ref, encounter_uuid, full_name, cfg)
    if ref_entry:
        entries.append(ref_entry)

    bundle_dict = _to_fhir_dict(Bundle(type="transaction", entry=entries))

    if record.consent:
        consent_dict, consent_warnings = build_ndpa_consent_resource(
            patient_ref=patient_ref,
            patient_display=full_name,
            birth_date_iso=record.date_of_birth,
            consent_status=record.consent.status,
            consent_purpose=record.consent.purpose,
            guardian_name=record.consent.guardian_name,
            guardian_relationship=record.consent.guardian_relationship,
            consent_timestamp=record.consent.timestamp,
            facility_code=record.facility_code,
            anonymize_guardian=anonymize,
        )
        for cw in consent_warnings:
            if cw not in record._normalization_warnings:
                record._normalization_warnings.append(cw)
        consent_uuid = _deterministic_uuid(f"consent:{encounter_uuid}:{record.consent.status}")
        bundle_dict["entry"].append(
            {
                "fullUrl": f"urn:uuid:{consent_uuid}",
                "resource": consent_dict,
                "request": {"method": "POST", "url": "Consent"},
            }
        )

    return bundle_dict


def translate_visit_bundle(
    payload: Dict[str, Any] | LegacyEncounterRecord,
    *,
    profile_preset: Optional[str] = None,
    include_profile_meta: Optional[bool] = None,
    anonymize: bool = False,
    settings: Settings | None = None,
) -> Dict[str, Any]:
    """Direct importable Python helper recommended for in-process EMR/pipeline developers."""
    record = (
        payload
        if isinstance(payload, LegacyEncounterRecord)
        else LegacyEncounterRecord.model_validate(payload)
    )
    return map_encounter_bundle(
        record,
        settings=settings,
        include_profile_meta=include_profile_meta,
        profile_preset=profile_preset,
        anonymize=anonymize,
    )


def build_ips_patient_summary(
    record: LegacyEncounterRecord,
    *,
    settings: Settings | None = None,
    anonymize: bool = False,
) -> Dict[str, Any]:
    """Generate an HL7 IPS-aligned Document Bundle plus compact offline QR payload & clinic card summary."""
    cfg = settings or get_settings()
    tx_bundle = map_encounter_bundle(record, settings=cfg, anonymize=anonymize)
    tx_entries = tx_bundle.get("entry", [])

    patient_entry = next(e for e in tx_entries if e["resource"]["resourceType"] == "Patient")
    patient_ref = patient_entry["fullUrl"]
    patient_res = patient_entry["resource"]
    patient_name = patient_res["name"][0]["text"]

    condition_refs = [
        Reference(reference=e["fullUrl"], display=e["resource"]["code"]["text"])
        for e in tx_entries
        if e["resource"]["resourceType"] == "Condition"
    ]
    med_refs = [
        Reference(reference=e["fullUrl"], display=e["resource"]["medicationCodeableConcept"]["text"])
        for e in tx_entries
        if e["resource"]["resourceType"] == "MedicationRequest"
    ]
    allergy_refs = [
        Reference(reference=e["fullUrl"], display=e["resource"]["code"]["text"])
        for e in tx_entries
        if e["resource"]["resourceType"] == "AllergyIntolerance"
    ]
    imm_refs = [
        Reference(reference=e["fullUrl"], display=e["resource"]["vaccineCode"]["text"])
        for e in tx_entries
        if e["resource"]["resourceType"] == "Immunization"
    ]
    obs_refs = [
        Reference(reference=e["fullUrl"], display=e["resource"]["code"].get("text", "Observation"))
        for e in tx_entries
        if e["resource"]["resourceType"] in {"Observation", "DiagnosticReport"}
    ]

    sections: List[CompositionSection] = [
        CompositionSection(
            title="Active Problems & Diagnoses",
            code=CodeableConcept(coding=[Coding(system="http://loinc.org", code="11450-4", display="Problem list - Reported")]),
            entry=condition_refs or None,
            emptyReason=(
                CodeableConcept(
                    coding=[Coding(system="http://terminology.hl7.org/CodeSystem/list-empty-reason", code="nilknown", display="No active problems recorded")]
                )
                if not condition_refs
                else None
            ),
        ),
        CompositionSection(
            title="Medication Summary",
            code=CodeableConcept(coding=[Coding(system="http://loinc.org", code="10160-0", display="History of Medication use Narrative")]),
            entry=med_refs or None,
            emptyReason=(
                CodeableConcept(
                    coding=[Coding(system="http://terminology.hl7.org/CodeSystem/list-empty-reason", code="nilknown", display="Nil Known")]
                )
                if not med_refs
                else None
            ),
        ),
        CompositionSection(
            title="Allergies and Intolerances",
            code=CodeableConcept(coding=[Coding(system="http://loinc.org", code="48765-2", display="Allergies and adverse reactions Document")]),
            entry=allergy_refs or None,
            emptyReason=(
                CodeableConcept(
                    coding=[Coding(system="http://terminology.hl7.org/CodeSystem/list-empty-reason", code="nilknown", display="No known allergies recorded")]
                )
                if not allergy_refs
                else None
            ),
        ),
        CompositionSection(
            title="Immunization History",
            code=CodeableConcept(coding=[Coding(system="http://loinc.org", code="11369-6", display="History of Immunization Narrative")]),
            entry=imm_refs or None,
            emptyReason=(
                CodeableConcept(
                    coding=[Coding(system="http://terminology.hl7.org/CodeSystem/list-empty-reason", code="nilknown", display="No immunizations recorded")]
                )
                if not imm_refs
                else None
            ),
        ),
    ]
    if obs_refs:
        sections.append(
            CompositionSection(
                title="Vital Signs & Diagnostic Results",
                code=CodeableConcept(coding=[Coding(system="http://loinc.org", code="30954-2", display="Relevant diagnostic tests/laboratory data Narrative")]),
                entry=obs_refs,
            )
        )

    now_iso = datetime.now(timezone.utc).isoformat()
    composition = Composition(
        status="final",
        type=CodeableConcept(
            coding=[Coding(system="http://loinc.org", code="60591-5", display="Patient summary Document")],
            text="International Patient Summary (IPS - Nigeria)",
        ),
        subject=Reference(reference=patient_ref, display=patient_name),
        date=now_iso,
        author=[
            Reference(
                identifier=Identifier(system=cfg.hfr_system_uri, value=record.facility_code),
                display=f"HFR Facility {record.facility_code}",
            )
        ],
        title=f"Nigeria Patient Summary Card - {patient_name}",
        section=sections,
    )

    comp_uuid = _deterministic_uuid(f"ips-composition:{patient_ref}:{record.encounter_date}")
    doc_entries: List[Dict[str, Any]] = [
        {"fullUrl": f"urn:uuid:{comp_uuid}", "resource": _to_fhir_dict(composition)},
        *[{"fullUrl": e["fullUrl"], "resource": e["resource"]} for e in tx_entries],
    ]

    ips_bundle = {
        "resourceType": "Bundle",
        "identifier": {
            "system": "https://nigeria-fhir-bridge.org/ips",
            "value": f"IPS-{comp_uuid[:12].upper()}",
        },
        "type": "document",
        "timestamp": now_iso,
        "entry": doc_entries,
    }

    compact_qr_obj = {
        "v": "IPS-NG-V1",
        "hfr": record.facility_code,
        "mr": patient_res["identifier"][-1]["value"],
        "name": patient_name,
        "dob": record.date_of_birth,
        "sex": record.gender,
        "dx": f"{record.icd10_code or ''} {record.diagnosis_text}".strip(),
        "rx": [m.medication_name for m in record.medications[:4]],
        "imm": [f"{i.vaccine_name}#D{i.dose_number or 1}" for i in record.immunizations[:5]],
        "alg": [a.substance for a in record.allergies[:4]] or ["None recorded"],
        "nhia": record.nhia_coverage.enrollee_id if (record.nhia_coverage and not anonymize) else None,
        "ref": record.referral.target_facility_name if record.referral else None,
        "anon": anonymize,
    }

    return {
        "ips_bundle": ips_bundle,
        "qr_payload": json.dumps(compact_qr_obj, separators=(",", ":")),
        "summary_card": compact_qr_obj,
        "generated_at": now_iso,
    }


def compute_dhis2_idsr_rollups(
    rows: List[Dict[str, Any]],
    batch_results: List[Dict[str, Any]],
) -> Dict[str, Any]:
    """Compute deterministic monthly NHMIS/DHIS2 & IDSR aggregate counts from valid batch rows."""
    malaria_confirmed = {"under_5": 0, "age_5_17": 0, "age_18_plus": 0, "total": 0}
    muac_screened = 0
    muac_sam = 0
    muac_mam = 0
    immunization_tallies: Dict[str, int] = {}
    referrals_initiated = 0

    for row_data, res in zip(rows, batch_results):
        if res.get("status") != "ok":
            continue
        bundle = res.get("bundle") or {}
        entries = bundle.get("entry") or []
        patient_res = next(
            (e["resource"] for e in entries if e.get("resource", {}).get("resourceType") == "Patient"),
            {},
        )
        dob = patient_res.get("birthDate", "1990-01-01")
        age = compute_age_years(dob)

        for entry in entries:
            resource = entry.get("resource", {})
            rtype = resource.get("resourceType")
            if rtype == "Condition":
                icd = (resource.get("code", {}).get("coding") or [{}])[0].get("code", "")
                text = str(resource.get("code", {}).get("text", "")).lower()
                if icd.startswith("B50") or icd.startswith("B51") or icd.startswith("B54") or "malaria" in text:
                    malaria_confirmed["total"] += 1
                    if age < 5:
                        malaria_confirmed["under_5"] += 1
                    elif age < 18:
                        malaria_confirmed["age_5_17"] += 1
                    else:
                        malaria_confirmed["age_18_plus"] += 1
            elif rtype == "Observation":
                loinc = (resource.get("code", {}).get("coding") or [{}])[0].get("code", "")
                if loinc == "56072-2":
                    muac_val = resource.get("valueQuantity", {}).get("value")
                    if isinstance(muac_val, (int, float)):
                        muac_screened += 1
                        if muac_val < 11.5:
                            muac_sam += 1
                        elif muac_val < 12.5:
                            muac_mam += 1
            elif rtype == "Immunization":
                vname = resource.get("vaccineCode", {}).get("text", "Unknown Vaccine")
                immunization_tallies[vname] = immunization_tallies.get(vname, 0) + 1
            elif rtype == "ServiceRequest":
                referrals_initiated += 1

    return {
        "malaria_confirmed_by_age": malaria_confirmed,
        "muac_nutrition_screening": {
            "total_screened": muac_screened,
            "severe_acute_malnutrition_lt_11_5cm": muac_sam,
            "moderate_acute_malnutrition_11_5_to_12_4cm": muac_mam,
        },
        "immunization_doses_by_antigen": immunization_tallies,
        "referrals_initiated": referrals_initiated,
    }

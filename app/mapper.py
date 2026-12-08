"""Deterministic HL7 FHIR R4 resource and Bundle mappers aligned with Nigerian healthcare conventions."""

from __future__ import annotations

import json
import uuid
from typing import Any, Dict, List, Optional

from fhir.resources.R4B.address import Address
from fhir.resources.R4B.bundle import Bundle, BundleEntry, BundleEntryRequest
from fhir.resources.R4B.codeableconcept import CodeableConcept
from fhir.resources.R4B.coding import Coding
from fhir.resources.R4B.condition import Condition
from fhir.resources.R4B.contactpoint import ContactPoint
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
from fhir.resources.R4B.timing import Timing

from app.config import Settings, get_settings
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


def _optional_meta(
    profile_uri: Optional[str],
    cfg: Settings,
    include_profile_meta: Optional[bool] = None,
) -> Optional[Meta]:
    """Attach Meta.profile only when explicitly enabled AND a verified profile URI is configured."""
    enabled = cfg.include_profile_meta if include_profile_meta is None else include_profile_meta
    if enabled and profile_uri and profile_uri.strip():
        return Meta(profile=[profile_uri.strip()])
    return None


def build_patient_resource(
    record: LegacyPatientRecord,
    settings: Settings | None = None,
    include_profile_meta: Optional[bool] = None,
) -> Patient:
    """Build and schema-validate an HL7 FHIR R4/R4B Patient resource."""
    cfg = settings or get_settings()
    facility_patient_system = f"urn:ng:hfr:{record.facility_code}:patient-id"

    identifiers: List[Identifier] = []

    if record.nin:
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
                    text="National Identification Number (NIN)",
                ),
                system=cfg.nin_oid_system,
                value=record.nin,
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
                text="Hospital Patient Folder Number",
            ),
            system=facility_patient_system,
            value=record.hospital_patient_id,
            assigner=Reference(display=f"HFR Facility {record.facility_code}"),
        )
    )

    given_names = [part for part in record.other_names.split(" ") if part]
    full_name = f"{record.other_names} {record.surname}".strip()
    formatted_address = f"{record.address_line}, {record.lga} LGA, {record.state}, Nigeria"

    telecom: Optional[List[ContactPoint]] = None
    if record.phone_number:
        telecom = [
            ContactPoint(
                system="phone",
                value=record.phone_number,
                use="mobile",
            )
        ]

    return Patient(
        meta=_optional_meta(cfg.ng_core_patient_profile, cfg, include_profile_meta),
        identifier=identifiers,
        active=True,
        name=[
            HumanName(
                use="official",
                text=full_name,
                family=record.surname,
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
                line=[record.address_line],
                district=record.lga,
                state=record.state,
                country="NG",
            )
        ],
        managingOrganization=Reference(
            identifier=Identifier(
                system=cfg.hfr_system_uri,
                value=record.facility_code,
            ),
            display=f"HFR Facility {record.facility_code}",
        ),
    )


def map_patient_to_fhir(
    record: LegacyPatientRecord,
    settings: Settings | None = None,
    include_profile_meta: Optional[bool] = None,
) -> Dict[str, Any]:
    """Deterministically translate a legacy patient record into validated FHIR R4 Patient JSON."""
    patient = build_patient_resource(
        record,
        settings=settings,
        include_profile_meta=include_profile_meta,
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
                        coding=[
                            Coding(
                                system="http://loinc.org",
                                code="8480-6",
                                display="Systolic blood pressure",
                            )
                        ]
                    ),
                    valueQuantity=Quantity(
                        value=v.systolic_bp,
                        unit="mmHg",
                        system="http://unitsofmeasure.org",
                        code="mm[Hg]",
                    ),
                )
            )
        if v.diastolic_bp is not None:
            components.append(
                ObservationComponent(
                    code=CodeableConcept(
                        coding=[
                            Coding(
                                system="http://loinc.org",
                                code="8462-4",
                                display="Diastolic blood pressure",
                            )
                        ]
                    ),
                    valueQuantity=Quantity(
                        value=v.diastolic_bp,
                        unit="mmHg",
                        system="http://unitsofmeasure.org",
                        code="mm[Hg]",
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
            valueQuantity=Quantity(
                value=val,
                unit=unit_label,
                system="http://unitsofmeasure.org",
                code=ucum,
            ),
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
            codings.append(
                Coding(
                    system="http://loinc.org",
                    code=lab.loinc_code,
                    display=lab.test_name,
                )
            )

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
                Coding(
                    system="http://hl7.org/fhir/sid/cvx",
                    code=imm.vaccine_code,
                    display=imm.vaccine_name,
                )
            )
        immunization = Immunization(
            meta=imm_meta,
            status="completed",
            vaccineCode=CodeableConcept(
                coding=codings if codings else None,
                text=imm.vaccine_name,
            ),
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
                    value=med.duration_days,
                    unit="days",
                    system="http://unitsofmeasure.org",
                    code="d",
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


def map_encounter_bundle(
    record: LegacyEncounterRecord,
    settings: Settings | None = None,
    include_profile_meta: Optional[bool] = None,
) -> Dict[str, Any]:
    """Translate patient, encounter, diagnosis, vitals, labs, immunizations, and meds into a FHIR R4 Bundle."""
    cfg = settings or get_settings()
    patient = build_patient_resource(
        record,
        settings=cfg,
        include_profile_meta=include_profile_meta,
    )

    patient_uuid = _deterministic_uuid(f"patient:{record.facility_code}:{record.hospital_patient_id}")
    encounter_uuid = _deterministic_uuid(
        f"encounter:{record.facility_code}:{record.hospital_patient_id}:{record.encounter_date}:{record.visit_type.value}"
    )
    condition_uuid = _deterministic_uuid(
        f"condition:{encounter_uuid}:{record.icd10_code or record.diagnosis_text}"
    )

    patient_ref = f"urn:uuid:{patient_uuid}"
    encounter_ref = f"urn:uuid:{encounter_uuid}"
    full_name = f"{record.other_names} {record.surname}".strip()

    act_code, act_display, visit_label = _VISIT_TYPE_TO_ACT_CODE[record.visit_type]

    encounter = Encounter(
        meta=_optional_meta(cfg.ng_core_encounter_profile, cfg, include_profile_meta),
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
            identifier=Identifier(
                system=cfg.hfr_system_uri,
                value=record.facility_code,
            ),
            display=f"HFR Facility {record.facility_code}",
        ),
    )

    condition_codings: List[Coding] = []
    if record.icd10_code:
        condition_codings.append(
            Coding(
                system="http://hl7.org/fhir/sid/icd-10",
                code=record.icd10_code,
                display=record.diagnosis_text,
            )
        )

    condition = Condition(
        meta=_optional_meta(cfg.ng_core_condition_profile, cfg, include_profile_meta),
        clinicalStatus=CodeableConcept(
            coding=[
                Coding(
                    system="http://terminology.hl7.org/CodeSystem/condition-clinical",
                    code="active",
                    display="Active",
                )
            ]
        ),
        verificationStatus=CodeableConcept(
            coding=[
                Coding(
                    system="http://terminology.hl7.org/CodeSystem/condition-ver-status",
                    code="confirmed",
                    display="Confirmed",
                )
            ]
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
        code=CodeableConcept(
            coding=condition_codings if condition_codings else None,
            text=record.diagnosis_text,
        ),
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
                ifNoneExist=f"identifier={facility_patient_system}|{record.hospital_patient_id}",
            ),
        ),
        BundleEntry(
            fullUrl=encounter_ref,
            resource=encounter,
            request=BundleEntryRequest(
                method="POST",
                url="Encounter",
            ),
        ),
        BundleEntry(
            fullUrl=f"urn:uuid:{condition_uuid}",
            resource=condition,
            request=BundleEntryRequest(
                method="POST",
                url="Condition",
            ),
        ),
    ]

    obs_meta = _optional_meta(cfg.ng_core_observation_profile, cfg, include_profile_meta)
    imm_meta = _optional_meta(cfg.ng_core_immunization_profile, cfg, include_profile_meta)
    med_meta = _optional_meta(cfg.ng_core_medication_profile, cfg, include_profile_meta)

    entries.extend(
        _build_vital_observations(record, patient_ref, encounter_ref, encounter_uuid, full_name, obs_meta)
    )
    entries.extend(
        _build_lab_entries(record, patient_ref, encounter_ref, encounter_uuid, full_name, obs_meta)
    )
    entries.extend(
        _build_immunization_entries(record, patient_ref, encounter_ref, encounter_uuid, full_name, imm_meta)
    )
    entries.extend(
        _build_medication_entries(record, patient_ref, encounter_ref, encounter_uuid, full_name, med_meta)
    )

    bundle = Bundle(type="transaction", entry=entries)
    return _to_fhir_dict(bundle)

"""Deterministic HL7 FHIR R4 resource and Bundle mappers aligned with Nigeria Core profiles."""

from __future__ import annotations

import json
import uuid
from typing import Any, Dict, List

from fhir.resources.R4B.address import Address
from fhir.resources.R4B.bundle import Bundle, BundleEntry, BundleEntryRequest
from fhir.resources.R4B.codeableconcept import CodeableConcept
from fhir.resources.R4B.coding import Coding
from fhir.resources.R4B.condition import Condition
from fhir.resources.R4B.contactpoint import ContactPoint
from fhir.resources.R4B.encounter import Encounter
from fhir.resources.R4B.humanname import HumanName
from fhir.resources.R4B.identifier import Identifier
from fhir.resources.R4B.meta import Meta
from fhir.resources.R4B.patient import Patient
from fhir.resources.R4B.period import Period
from fhir.resources.R4B.reference import Reference

from app.config import Settings, get_settings
from app.schemas import LegacyEncounterRecord, LegacyPatientRecord, VisitType

_VISIT_TYPE_TO_ACT_CODE = {
    VisitType.OUTPATIENT: ("AMB", "ambulatory", "Outpatient Consultation"),
    VisitType.EMERGENCY: ("EMER", "emergency", "Emergency Encounter"),
    VisitType.INPATIENT: ("IMP", "inpatient encounter", "Inpatient Admission"),
}

_NG_CORE_PATIENT_PROFILE = "https://nigeria-fhir.health.gov.ng/StructureDefinition/ng-core-patient"
_NG_CORE_ENCOUNTER_PROFILE = "https://nigeria-fhir.health.gov.ng/StructureDefinition/ng-core-encounter"
_NG_CORE_CONDITION_PROFILE = "https://nigeria-fhir.health.gov.ng/StructureDefinition/ng-core-condition"


def _to_fhir_dict(resource: Any) -> Dict[str, Any]:
    """Serialize a fhir.resources model into a clean JSON-compatible dictionary."""
    if hasattr(resource, "model_dump"):
        return resource.model_dump(mode="json", by_alias=True, exclude_none=True)
    return json.loads(resource.json(by_alias=True, exclude_none=True))


def _deterministic_uuid(namespace_key: str) -> str:
    """Generate a reproducible UUIDv5 for atomic transaction bundle internal references."""
    return str(uuid.uuid5(uuid.NAMESPACE_URL, f"https://nigeria-fhir-bridge.org/{namespace_key}"))


def build_patient_resource(
    record: LegacyPatientRecord,
    settings: Settings | None = None,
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

    return Patient(
        meta=Meta(profile=[_NG_CORE_PATIENT_PROFILE]),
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
        telecom=[
            ContactPoint(
                system="phone",
                value=record.phone_number,
                use="mobile",
            )
        ],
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
) -> Dict[str, Any]:
    """Deterministically translate a legacy patient record into validated FHIR R4 Patient JSON."""
    patient = build_patient_resource(record, settings=settings)
    return _to_fhir_dict(patient)


def map_encounter_bundle(
    record: LegacyEncounterRecord,
    settings: Settings | None = None,
) -> Dict[str, Any]:
    """Translate patient, encounter, and diagnosis into a FHIR R4 transaction Bundle."""
    cfg = settings or get_settings()
    patient = build_patient_resource(record, settings=cfg)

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
        meta=Meta(profile=[_NG_CORE_ENCOUNTER_PROFILE]),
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
        meta=Meta(profile=[_NG_CORE_CONDITION_PROFILE]),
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

    bundle = Bundle(
        type="transaction",
        entry=[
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
        ],
    )

    return _to_fhir_dict(bundle)

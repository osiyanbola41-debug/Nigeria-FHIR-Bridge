"""Comprehensive pytest suite for deterministic Nigerian normalizers and HL7 FHIR R4 mappers."""

import pytest
from fhir.resources.R4B.bundle import Bundle
from fhir.resources.R4B.patient import Patient
from pydantic import ValidationError

from app.config import Settings
from app.mapper import map_encounter_bundle, map_patient_to_fhir
from app.normalizers import (
    normalize_gender,
    normalize_nigerian_phone,
    normalize_nigerian_phone_with_diagnostics,
    normalize_nigerian_state,
    parse_encounter_datetime,
    parse_legacy_date,
)
from app.schemas import LegacyEncounterRecord, LegacyPatientRecord


def _sample_patient_dict(**overrides):
    base = {
        "facility_code": "NG-LA-HFR-00412",
        "hospital_patient_id": "LGH/2026/08419",
        "nin": "28491038471",
        "surname": "Adebayo",
        "other_names": "Chinedu Oluwaseun",
        "gender": "M",
        "date_of_birth": "14/08/1988",
        "phone_number": "0803 123 4567",
        "address_line": "14 Bode Thomas Street",
        "lga": "Surulere",
        "state": "Lagos",
    }
    base.update(overrides)
    return base


def _sample_encounter_dict(**overrides):
    base = {
        **_sample_patient_dict(),
        "encounter_date": "2026-10-14",
        "visit_type": "outpatient",
        "diagnosis_text": "Uncomplicated Plasmodium falciparum malaria",
        "icd10_code": "B50.9",
        "vitals": {
            "systolic_bp": 126,
            "diastolic_bp": 80,
            "temperature_c": 38.6,
            "weight_kg": 74.5,
            "muac_cm": 27.4,
        },
        "lab_results": [
            {
                "test_name": "Malaria RDT (Pf)",
                "loinc_code": "70569-9",
                "value": "Positive",
                "interpretation": "Positive",
            }
        ],
        "immunizations": [
            {
                "vaccine_name": "Yellow Fever",
                "vaccine_code": "37",
                "dose_number": 1,
                "lot_number": "NG-YF-2026-04",
            }
        ],
        "medications": [
            {
                "medication_name": "Artemether-Lumefantrine 20/120mg",
                "dosage_text": "4 tablets twice daily after meals for 3 days",
                "route": "Oral",
                "frequency": "BID",
                "duration_days": 3,
            }
        ],
    }
    base.update(overrides)
    return base


@pytest.mark.parametrize(
    ("raw_phone", "expected_e164"),
    [
        ("08031234567", "+2348031234567"),
        ("0803 123 4567", "+2348031234567"),
        ("(0701)-234-5678", "+2347012345678"),
        ("08123456789", "+2348123456789"),
        ("09098765432", "+2349098765432"),
        ("09151112233", "+2349151112233"),
        ("2348031234567", "+2348031234567"),
        ("+234 (803) 123-4567", "+2348031234567"),
    ],
)
def test_nigerian_mobile_phone_normalization_clean(raw_phone: str, expected_e164: str) -> None:
    res = normalize_nigerian_phone_with_diagnostics(raw_phone)
    assert res.value == expected_e164
    assert res.warnings == []


def test_unusual_valid_prefix_produces_warning_not_error() -> None:
    res = normalize_nigerian_phone_with_diagnostics("01123456789")
    assert res.value == "+2341123456789"
    assert len(res.warnings) == 1
    assert "Unusual or fixed-line" in res.warnings[0]


def test_optional_phone_omitted_succeeds_with_warning() -> None:
    res = normalize_nigerian_phone_with_diagnostics("")
    assert res.value is None
    assert len(res.warnings) == 1

    record = LegacyPatientRecord(**_sample_patient_dict(phone_number=None))
    fhir_json = map_patient_to_fhir(record)
    validated = Patient.model_validate(fhir_json)
    assert validated.telecom is None
    assert len(record.warnings) == 1


@pytest.mark.parametrize(
    "invalid_phone",
    [
        "N/A",
        "none",
        "00000000000",
        "12345",
        "0803abc1234",
        "+14155551234",
        "+2342348031234567",
        "0803123",
        "00123456789",
    ],
)
def test_invalid_nigerian_phone_rejected(invalid_phone: str) -> None:
    with pytest.raises(ValueError):
        normalize_nigerian_phone(invalid_phone)


@pytest.mark.parametrize(
    ("raw_date", "expected_iso"),
    [
        ("14/08/1988", "1988-08-14"),  # Explicitly DD/MM/YYYY day-first
        ("03/11/1995", "1995-11-03"),  # Day 3, Month 11 (not March 11)
        ("1988-08-14", "1988-08-14"),
        ("03-11-1995", "1995-11-03"),
    ],
)
def test_legacy_date_parsing_day_first(raw_date: str, expected_iso: str) -> None:
    assert parse_legacy_date(raw_date) == expected_iso


@pytest.mark.parametrize("bad_date", ["31/02/2024", "2024-13-01", "2099-01-01", ""])
def test_invalid_and_future_dates_rejected(bad_date: str) -> None:
    with pytest.raises(ValueError):
        parse_legacy_date(bad_date, allow_future=False)


@pytest.mark.parametrize(
    ("raw_dt", "expected_iso"),
    [
        ("2026-10-14", "2026-10-14"),
        ("14/10/2026", "2026-10-14"),
        ("2026-10-14T09:30", "2026-10-14T09:30:00+01:00"),
        ("2026-10-14 09:30", "2026-10-14T09:30:00+01:00"),
        ("14/10/2026 09:30", "2026-10-14T09:30:00+01:00"),
        ("14-10-2026 09:30", "2026-10-14T09:30:00+01:00"),
        ("2026-10-14T09:30Z", "2026-10-14T09:30:00+00:00"),
    ],
)
def test_encounter_datetime_normalization(raw_dt: str, expected_iso: str) -> None:
    assert parse_encounter_datetime(raw_dt) == expected_iso


@pytest.mark.parametrize(
    "bad_dt",
    [
        "",
        "2026-02-31T09:30",
        "14/10/2026 25:00",
        "2026-10-14T25:00",
        "2099-01-01",
        "14/10/2099 09:30",
    ],
)
def test_invalid_or_future_encounter_datetime_rejected(bad_dt: str) -> None:
    with pytest.raises(ValueError):
        parse_encounter_datetime(bad_dt)


def test_encounter_date_earlier_than_birth_date_rejected() -> None:
    with pytest.raises(ValidationError):
        LegacyEncounterRecord(
            **_sample_encounter_dict(date_of_birth="14/08/1988", encounter_date="1985-01-01")
        )


@pytest.mark.parametrize(
    ("raw_gender", "expected"),
    [
        ("M", "male"),
        ("Male", "male"),
        ("F", "female"),
        ("female", "female"),
        ("Other", "other"),
        ("Unknown", "unknown"),
    ],
)
def test_gender_normalization(raw_gender: str, expected: str) -> None:
    assert normalize_gender(raw_gender) == expected


@pytest.mark.parametrize(
    ("raw_state", "expected_state", "expect_warning"),
    [
        ("Lagos State", "Lagos", False),
        ("fct", "FCT Abuja", False),
        ("Abuja", "FCT Abuja", False),
        ("Nassarawa", "Nasarawa", False),
        ("Lagoss", "Lagoss", True),
    ],
)
def test_nigerian_state_normalization_and_advisory(
    raw_state: str, expected_state: str, expect_warning: bool
) -> None:
    res = normalize_nigerian_state(raw_state)
    assert res.value == expected_state
    assert bool(res.warnings) is expect_warning


def test_patient_mapping_base_r4_omits_unverified_meta_profile_by_default() -> None:
    record = LegacyPatientRecord(**_sample_patient_dict())
    fhir_json = map_patient_to_fhir(record)

    validated = Patient.model_validate(fhir_json)
    assert validated.resource_type == "Patient"
    assert validated.meta is None
    assert validated.gender == "male"
    assert str(validated.birthDate) == "1988-08-14"
    assert validated.telecom[0].value == "+2348031234567"
    assert validated.address[0].district == "Surulere"
    assert validated.address[0].state == "Lagos"
    assert validated.address[0].country == "NG"
    assert len(validated.identifier) == 2


def test_patient_mapping_includes_meta_profile_when_explicitly_configured() -> None:
    cfg = Settings(
        include_profile_meta=True,
        ng_core_patient_profile="https://example.org/StructureDefinition/ng-patient-verified",
    )
    record = LegacyPatientRecord(**_sample_patient_dict())
    fhir_json = map_patient_to_fhir(record, settings=cfg)
    assert fhir_json["meta"]["profile"] == [
        "https://example.org/StructureDefinition/ng-patient-verified"
    ]


def test_missing_optional_nin_handled_gracefully() -> None:
    record = LegacyPatientRecord(**_sample_patient_dict(nin=""))
    fhir_json = map_patient_to_fhir(record)
    validated = Patient.model_validate(fhir_json)
    assert len(validated.identifier) == 1
    assert validated.identifier[0].type.coding[0].code == "MR"


def test_invalid_nin_length_rejected() -> None:
    with pytest.raises(ValidationError):
        LegacyPatientRecord(**_sample_patient_dict(nin="12345"))


def test_extended_clinical_bundle_schema_and_deterministic_refs() -> None:
    record = LegacyEncounterRecord(**_sample_encounter_dict(visit_type="emergency"))
    bundle_json = map_encounter_bundle(record)

    validated = Bundle.model_validate(bundle_json)
    assert validated.type == "transaction"

    resource_types = [entry.resource.resource_type for entry in validated.entry]
    assert resource_types.count("Observation") == 5
    assert "DiagnosticReport" in resource_types
    assert "Immunization" in resource_types
    assert "MedicationRequest" in resource_types

    patient_full_url = validated.entry[0].fullUrl
    encounter_full_url = validated.entry[1].fullUrl

    for entry in validated.entry[2:]:
        res = entry.resource
        if hasattr(res, "subject"):
            assert res.subject.reference == patient_full_url
        if hasattr(res, "patient"):
            assert res.patient.reference == patient_full_url
        if hasattr(res, "encounter") and res.encounter is not None:
            assert res.encounter.reference == encounter_full_url

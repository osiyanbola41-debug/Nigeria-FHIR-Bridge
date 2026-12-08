"""Comprehensive pytest suite for deterministic Nigerian EMR -> HL7 FHIR R4 translation."""

import pytest
from fastapi.testclient import TestClient
from fhir.resources.R4B.bundle import Bundle
from fhir.resources.R4B.patient import Patient
from pydantic import ValidationError

from app.main import app
from app.mapper import map_encounter_bundle, map_patient_to_fhir
from app.schemas import (
    LegacyEncounterRecord,
    LegacyPatientRecord,
    normalize_gender,
    normalize_nigerian_phone,
    parse_legacy_date,
)

client = TestClient(app)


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
    }
    base.update(overrides)
    return base


@pytest.mark.parametrize(
    ("raw_phone", "expected_e164"),
    [
        ("08031234567", "+2348031234567"),
        ("0803 123 4567", "+2348031234567"),
        ("0701-234-5678", "+2347012345678"),
        ("08123456789", "+2348123456789"),
        ("09098765432", "+2349098765432"),
        ("09151112233", "+2349151112233"),
        ("2348031234567", "+2348031234567"),
        ("+2348031234567", "+2348031234567"),
    ],
)
def test_nigerian_phone_normalization(raw_phone: str, expected_e164: str) -> None:
    assert normalize_nigerian_phone(raw_phone) == expected_e164


@pytest.mark.parametrize("invalid_phone", ["", "12345", "06012345678", "+14155551234", "0803123"])
def test_invalid_nigerian_phone_rejected(invalid_phone: str) -> None:
    with pytest.raises(ValueError):
        normalize_nigerian_phone(invalid_phone)


@pytest.mark.parametrize(
    ("raw_date", "expected_iso"),
    [
        ("14/08/1988", "1988-08-14"),
        ("1988-08-14", "1988-08-14"),
        ("03-11-1995", "1995-11-03"),
    ],
)
def test_legacy_date_parsing(raw_date: str, expected_iso: str) -> None:
    assert parse_legacy_date(raw_date) == expected_iso


def test_future_dob_rejected() -> None:
    with pytest.raises(ValueError):
        parse_legacy_date("2099-01-01", allow_future=False)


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


def test_patient_mapping_and_strict_fhir_validation() -> None:
    record = LegacyPatientRecord(**_sample_patient_dict())
    fhir_json = map_patient_to_fhir(record)

    # Strict re-validation using fhir.resources R4B Patient model
    validated = Patient.model_validate(fhir_json)
    assert validated.resource_type == "Patient"
    assert validated.gender == "male"
    assert str(validated.birthDate) == "1988-08-14"
    assert validated.telecom[0].value == "+2348031234567"
    assert validated.address[0].district == "Surulere"
    assert validated.address[0].state == "Lagos"
    assert validated.address[0].country == "NG"
    assert len(validated.identifier) == 2
    assert validated.identifier[0].value == "28491038471"
    assert validated.identifier[1].value == "LGH/2026/08419"


def test_missing_optional_nin_handled_gracefully() -> None:
    record = LegacyPatientRecord(**_sample_patient_dict(nin=""))
    fhir_json = map_patient_to_fhir(record)
    validated = Patient.model_validate(fhir_json)

    assert len(validated.identifier) == 1
    assert validated.identifier[0].type.coding[0].code == "MR"
    assert validated.identifier[0].value == "LGH/2026/08419"


def test_invalid_nin_length_rejected() -> None:
    with pytest.raises(ValidationError):
        LegacyPatientRecord(**_sample_patient_dict(nin="12345"))


def test_encounter_transaction_bundle_schema_valid() -> None:
    record = LegacyEncounterRecord(**_sample_encounter_dict(visit_type="emergency"))
    bundle_json = map_encounter_bundle(record)

    validated = Bundle.model_validate(bundle_json)
    assert validated.type == "transaction"
    assert len(validated.entry) == 3

    resource_types = [entry.resource.resource_type for entry in validated.entry]
    assert resource_types == ["Patient", "Encounter", "Condition"]

    encounter_entry = validated.entry[1].resource
    assert encounter_entry.class_fhir.code == "EMER"

    condition_entry = validated.entry[2].resource
    assert condition_entry.code.coding[0].code == "B50.9"
    assert condition_entry.subject.reference == validated.entry[0].fullUrl
    assert condition_entry.encounter.reference == validated.entry[1].fullUrl


def test_fastapi_endpoints() -> None:
    health_res = client.get("/health")
    assert health_res.status_code == 200
    assert health_res.json()["status"] == "ok"

    patient_res = client.post("/api/v1/translate/patient", json=_sample_patient_dict())
    assert patient_res.status_code == 200
    assert patient_res.json()["resourceType"] == "Patient"

    bundle_res = client.post("/api/v1/translate/bundle", json=_sample_encounter_dict())
    assert bundle_res.status_code == 200
    bundle_body = bundle_res.json()
    assert bundle_body["resourceType"] == "Bundle"
    assert bundle_body["type"] == "transaction"

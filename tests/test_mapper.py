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

    validated = Patient.model_validate(fhir_json)
    assert validated.resource_type == "Patient"
    assert validated.gender == "male"
    assert str(validated.birthDate) == "1988-08-14"
    assert validated.telecom[0].value == "+2348031234567"
    assert validated.address[0].district == "Surulere"
    assert validated.address[0].state == "Lagos"
    assert validated.address[0].country == "NG"
    assert len(validated.identifier) == 2


def test_missing_optional_nin_handled_gracefully() -> None:
    record = LegacyPatientRecord(**_sample_patient_dict(nin=""))
    fhir_json = map_patient_to_fhir(record)
    validated = Patient.model_validate(fhir_json)
    assert len(validated.identifier) == 1
    assert validated.identifier[0].type.coding[0].code == "MR"


def test_invalid_nin_length_rejected() -> None:
    with pytest.raises(ValidationError):
        LegacyPatientRecord(**_sample_patient_dict(nin="12345"))


def test_extended_clinical_bundle_schema_valid() -> None:
    record = LegacyEncounterRecord(**_sample_encounter_dict(visit_type="emergency"))
    bundle_json = map_encounter_bundle(record)

    validated = Bundle.model_validate(bundle_json)
    assert validated.type == "transaction"

    resource_types = [entry.resource.resource_type for entry in validated.entry]
    assert "Patient" in resource_types
    assert "Encounter" in resource_types
    assert "Condition" in resource_types
    assert resource_types.count("Observation") == 5  # BP, Temp, Weight, MUAC, Malaria RDT
    assert "DiagnosticReport" in resource_types
    assert "Immunization" in resource_types
    assert "MedicationRequest" in resource_types

    # Verify MUAC LOINC code
    muac_obs = [
        e.resource
        for e in validated.entry
        if e.resource.resource_type == "Observation"
        and e.resource.code.coding
        and e.resource.code.coding[0].code == "56072-2"
    ]
    assert len(muac_obs) == 1
    assert muac_obs[0].valueQuantity.value == 27.4


def test_batch_csv_and_custom_column_mapping() -> None:
    csv_text = (
        "HFR_Code,Folder_No,Last_Name,First_Names,Sex,DOB_DMY,GSM,Street,LGA_Name,State_Name,Visit_Date,Care_Setting,Diagnosis,ICD10,MUAC_cm\n"
        "NG-LA-HFR-00412,LGH/2026/08419,Adebayo,Chinedu,M,14/08/1988,08031234567,14 Bode Thomas St,Surulere,Lagos,2026-10-14,outpatient,Malaria,B50.9,26.1\n"
        "NG-LA-HFR-00412,LGH/2026/08420,Bad,Row,M,14/08/1988,123,14 Street,Surulere,Lagos,2026-10-14,outpatient,Malaria,B50.9,\n"
    )
    mapping = {
        "HFR_Code": "facility_code",
        "Folder_No": "hospital_patient_id",
        "Last_Name": "surname",
        "First_Names": "other_names",
        "Sex": "gender",
        "DOB_DMY": "date_of_birth",
        "GSM": "phone_number",
        "Street": "address_line",
        "LGA_Name": "lga",
        "State_Name": "state",
        "Visit_Date": "encounter_date",
        "Care_Setting": "visit_type",
        "Diagnosis": "diagnosis_text",
        "ICD10": "icd10_code",
        "MUAC_cm": "vitals.muac_cm",
    }

    res = client.post("/api/v1/translate/csv", json={"csv_text": csv_text, "column_mapping": mapping})
    assert res.status_code == 200
    body = res.json()
    assert body["total"] == 2
    assert body["valid_count"] == 1
    assert body["error_count"] == 1
    assert body["results"][0]["ok"] is True
    assert body["results"][1]["ok"] is False


def test_validator_endpoint() -> None:
    bundle_res = client.post("/api/v1/translate/bundle", json=_sample_encounter_dict())
    assert bundle_res.status_code == 200
    val_res = client.post("/api/v1/validate/fhir", json=bundle_res.json())
    assert val_res.status_code == 200
    report = val_res.json()
    assert report["valid"] is True
    assert report["summary"]["fail"] == 0

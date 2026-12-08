"""Automated pytest suite for batch CSV/JSON diagnostics, column mapping validation, FHIR validator, and API endpoints."""

from fastapi.testclient import TestClient

from app.client import FHIRClientError
from app.main import app

client = TestClient(app)


def _valid_visit_payload(**overrides):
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
        "encounter_date": "2026-10-14",
        "visit_type": "outpatient",
        "diagnosis_text": "Uncomplicated Plasmodium falciparum malaria",
        "icd10_code": "B50.9",
        "vitals": {"temperature_c": 38.6, "muac_cm": 27.4},
    }
    base.update(overrides)
    return base


def test_health_endpoint_reports_sandbox_and_reference_repo() -> None:
    res = client.get("/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert body["environment_mode"] == "sandbox"
    assert body["include_profile_meta"] is False
    assert body["max_batch_rows"] == 500
    assert body["reference_repository"] == "https://github.com/digitalhealth-gov-ng/Nigeria-Core"


def test_translate_patient_and_bundle_endpoints() -> None:
    p_res = client.post("/api/v1/translate/patient", json=_valid_visit_payload())
    assert p_res.status_code == 200
    assert p_res.json()["resourceType"] == "Patient"

    b_res = client.post("/api/v1/translate/bundle", json=_valid_visit_payload())
    assert b_res.status_code == 200
    assert b_res.json()["resourceType"] == "Bundle"
    assert b_res.json()["type"] == "transaction"


def test_batch_rejects_unknown_target_fields_upfront_with_422() -> None:
    res = client.post(
        "/api/v1/translate/batch",
        json={
            "records": [{"Folder_No": "LGH/1", "Last_Name": "Adebayo"}],
            "column_mapping": {
                "Folder_No": "hospital_folder_num",
                "Last_Name": "surname",
            },
        },
    )
    assert res.status_code == 422
    detail = res.json()["detail"]
    assert detail["error"] == "invalid_column_mapping"
    assert "hospital_folder_num" in detail["unknown_target_fields"]
    assert "facility_code" in detail["missing_required_mappings"]


def test_batch_rejects_missing_required_mappings_upfront_with_422() -> None:
    res = client.post(
        "/api/v1/translate/batch",
        json={
            "records": [{"Folder_No": "LGH/1", "Last_Name": "Adebayo"}],
            "column_mapping": {
                "Folder_No": "hospital_patient_id",
                "Last_Name": "surname",
            },
        },
    )
    assert res.status_code == 422
    detail = res.json()["detail"]
    assert detail["error"] == "invalid_column_mapping"
    assert detail["unknown_target_fields"] == []
    assert "date_of_birth" in detail["missing_required_mappings"]


def test_batch_enforces_max_500_row_limit() -> None:
    oversized = [_valid_visit_payload() for _ in range(501)]
    res = client.post("/api/v1/translate/batch", json={"records": oversized})
    assert res.status_code == 422
    detail = res.json()["detail"]
    assert detail["error"] == "batch_limit_exceeded"
    assert detail["max_rows"] == 500
    assert detail["received_rows"] == 501


def test_csv_partial_failure_diagnostics_and_warnings() -> None:
    csv_text = "\n".join(
        [
            "HFR_Code,Folder_No,Last_Name,First_Names,Sex,DOB_DMY,GSM,Street,LGA_Name,State_Name,Visit_Date,Care_Setting,Diagnosis,ICD10,MUAC_cm",
            "NG-LA-HFR-00412,LGH/2026/08419,Adebayo,Chinedu,M,14/08/1988,08031234567,14 Bode Thomas St,Surulere,Lagos,2026-10-14,outpatient,Malaria,B50.9,26.1",
            "NG-KN-HFR-00108,AKTH/2026/0314,Ibrahim,Zainab,F,18/03/2025,01123456789,22 Zoo Road,Tarauni,Kano,2026-10-15,outpatient,Routine check,Z23,13.2",
            "NG-FC-HFR-00019,NHA/2026/09912,Okafor,Emeka,M,31/02/2024,08031234567,10 Garki Road,Abuja Municipal,FCT Abuja,2026-10-15,emergency,Chest pain,R07.9,",
        ]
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

    res = client.post(
        "/api/v1/translate/csv",
        json={"csv_text": csv_text, "column_mapping": mapping},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["total"] == 3
    assert body["succeeded"] == 2
    assert body["failed"] == 1
    assert body["warnings_count"] == 1

    # Row 1: clean success
    assert body["results"][0]["status"] == "ok"
    assert body["results"][0]["warnings"] == []
    assert body["results"][0]["bundle"]["resourceType"] == "Bundle"

    # Row 2: valid unusual prefix -> succeeds with non-blocking warning
    assert body["results"][1]["status"] == "ok"
    assert len(body["results"][1]["warnings"]) == 1

    # Row 3: invalid calendar date 31/02/2024 -> isolated row-level error
    assert body["results"][2]["status"] == "error"
    assert body["results"][2]["field"] == "date_of_birth"
    assert "Invalid calendar date" in body["results"][2]["message"]
    assert body["results"][2]["bundle"] is None


def test_validate_fhir_two_tier_checks() -> None:
    bundle = client.post("/api/v1/translate/bundle", json=_valid_visit_payload()).json()

    res = client.post("/api/v1/validate/fhir", json=bundle)
    assert res.status_code == 200
    report = res.json()
    assert report["valid"] is True
    assert report["base_fhir_r4_valid"] is True

    # Strict profile check fails when require_profile_meta=true and Meta.profile is absent
    strict_res = client.post("/api/v1/validate/fhir?require_profile_meta=true", json=bundle)
    assert strict_res.status_code == 200
    strict_report = strict_res.json()
    assert strict_report["base_fhir_r4_valid"] is True
    assert strict_report["valid"] is False

    # Broken internal urn:uuid reference fails Base FHIR R4 check
    broken = dict(bundle)
    broken["entry"] = list(bundle["entry"])
    broken["entry"][1] = {
        **broken["entry"][1],
        "resource": {
            **broken["entry"][1]["resource"],
            "subject": {"reference": "urn:uuid:does-not-exist"},
        },
    }
    broken_res = client.post("/api/v1/validate/fhir", json=broken)
    assert broken_res.status_code == 200
    broken_report = broken_res.json()
    assert broken_report["base_fhir_r4_valid"] is False
    assert any(c["rule_id"] == "FHIR-REF-INTEGRITY" and c["status"] == "fail" for c in broken_report["checks"])


def test_sync_bundle_returns_structured_operation_outcome_error(monkeypatch) -> None:
    async def _fake_push(*_args, **_kwargs):
        raise FHIRClientError(
            status_code=400,
            error_type="upstream_operation_outcome",
            message="HAPI-0389: Validation failed",
            fhir_server="https://hapi.fhir.org/baseR4",
            operation_outcome={
                "resourceType": "OperationOutcome",
                "issue": [{"severity": "error", "code": "invalid", "diagnostics": "HAPI-0389: Validation failed"}],
            },
            issues=[{"severity": "error", "code": "invalid", "diagnostics": "HAPI-0389: Validation failed"}],
        )

    monkeypatch.setattr("app.main.push_transaction_bundle", _fake_push)
    res = client.post("/api/v1/sync/bundle", json=_valid_visit_payload())
    assert res.status_code == 400
    detail = res.json()["detail"]
    assert detail["error_type"] == "upstream_operation_outcome"
    assert detail["environment_mode"] == "sandbox"
    assert detail["operation_outcome"]["resourceType"] == "OperationOutcome"


def test_schema_fields_discovery_and_excel_utf8_bom_csv() -> None:
    schema_res = client.get("/api/v1/schema/fields")
    assert schema_res.status_code == 200
    schema_body = schema_res.json()
    assert "facility_code" in schema_body["required_fields"]
    assert "phone_number" in schema_body["optional_fields"]

    bom_csv = "\ufefffacility_code,hospital_patient_id,surname,other_names,gender,date_of_birth,address_line,lga,state,encounter_date,visit_type,diagnosis_text\nNG-LA-HFR-00412,LGH/1,Adebayo,Chinedu,M,14/08/1988,14 Bode Thomas St,Surulere,Lagos State,2026-10-14,outpatient,Malaria"
    csv_res = client.post("/api/v1/translate/csv", json={"csv_text": bom_csv, "column_mapping": {}})
    assert csv_res.status_code == 200
    body = csv_res.json()
    assert body["succeeded"] == 1
    assert body["results"][0]["bundle"]["entry"][0]["resource"]["address"][0]["state"] == "Lagos"

    report = client.post("/api/v1/validate/fhir", json=body["results"][0]["bundle"]).json()
    assert any(c["rule_id"] == "NG-ENCOUNTER-HFR" and c["status"] == "pass" for c in report["checks"])


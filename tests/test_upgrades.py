"""Automated pytest coverage for NDPA 2023 privacy, IPS/QR export, SQLite outbox, presets, NHIA/referral, and synthetic CLI."""

import asyncio
import io
import zipfile

from fastapi.testclient import TestClient

from app import translate_visit_bundle
from app.generate_synthetic import generate_synthetic_records
from app.main import app
from app.package_export import build_standalone_zip_bytes
from app.queue import OutboxQueue

client = TestClient(app)


def _rich_visit(**overrides):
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
        "vitals": {"temperature_c": 38.6, "weight_kg": 74.5, "muac_cm": 12.1},
        "allergies": [{"substance": "Penicillin", "criticality": "high", "reaction": "Urticaria"}],
        "immunizations": [{"vaccine_name": "Yellow Fever", "vaccine_code": "37", "dose_number": 1}],
        "medications": [{"medication_name": "Artemether-Lumefantrine 20/120mg", "dosage_text": "4 tabs BID x3d"}],
        "nhia_coverage": {"enrollee_id": "NHIA-LA-2026-88412", "scheme_name": "NHIA GIFSHIP"},
        "referral": {
            "target_facility_name": "Lagos University Teaching Hospital (LUTH)",
            "target_hfr_code": "NG-LA-HFR-00001",
            "reason": "Specialist malaria follow-up",
            "priority": "urgent",
        },
        "consent": {"status": "active", "purpose": "TREAT"},
    }
    base.update(overrides)
    return base


def test_direct_library_anonymize_and_nhia_referral_consent() -> None:
    bundle = translate_visit_bundle(_rich_visit(), profile_preset="nphcda_immunization_ig", anonymize=True)
    assert bundle["resourceType"] == "Bundle"
    types = [e["resource"]["resourceType"] for e in bundle["entry"]]
    assert "AllergyIntolerance" in types
    assert "Coverage" in types
    assert "ServiceRequest" in types
    assert "Consent" in types

    patient = bundle["entry"][0]["resource"]
    assert patient["name"][0]["family"] == "Redacted"
    assert patient["name"][0]["text"].startswith("ANON-")
    assert "telecom" not in patient
    assert "[REDACTED - NDPA 2023 De-Identified]" in patient["address"][0]["line"][0]
    assert "NPHCDA-ImmunizationIG" in patient["meta"]["profile"][0]


def test_ips_patient_summary_and_qr_export() -> None:
    res = client.post("/api/v1/export/patient-summary", json=_rich_visit())
    assert res.status_code == 200
    body = res.json()
    ips = body["ips_bundle"]
    assert ips["type"] == "document"
    assert ips["entry"][0]["resource"]["resourceType"] == "Composition"
    assert ips["entry"][0]["resource"]["type"]["coding"][0]["code"] == "60591-5"
    assert '"v":"IPS-NG-V1"' in body["qr_payload"]


def test_presets_and_dhis2_rollups() -> None:
    presets_res = client.get("/api/v1/presets")
    assert presets_res.status_code == 200
    presets = presets_res.json()["mapping_presets"]
    sormas = next(p for p in presets if p["id"] == "sormas")

    csv_res = client.post(
        "/api/v1/translate/csv?anonymize=true",
        json={"csv_text": sormas["sample_csv"], "column_mapping": sormas["column_mapping"]},
    )
    assert csv_res.status_code == 200
    body = csv_res.json()
    assert body["succeeded"] == 2
    assert body["anonymized"] is True
    assert "dhis2_idsr_summary" in body


def test_sqlite_outbox_queue_enqueue_retry_and_dispatch(tmp_path) -> None:
    db_file = tmp_path / "test_outbox.db"
    queue = OutboxQueue(db_path=db_file)
    bundle = translate_visit_bundle(_rich_visit())
    item = queue.enqueue(
        facility_code="NG-LA-HFR-00412",
        hospital_patient_id="LGH/2026/08419",
        target_url="https://hapi.fhir.org/baseR4",
        bundle=bundle,
    )
    assert item["status"] == "pending"

    async def _succeed(_bundle):
        return {"status_code": 200}

    summary = asyncio.run(queue.process_due_items(_succeed, force_all_pending=True))
    assert summary["processed_count"] == 1
    assert summary["summary"]["dispatched"] == 1


def test_synthetic_36_states_plus_fct_and_standalone_zip() -> None:
    records = generate_synthetic_records(count=37, seed=42, anonymize=False)
    states = {r["source_record"]["state"] for r in records}
    assert len(states) == 37
    assert "FCT Abuja" in states

    zip_bytes = build_standalone_zip_bytes()
    with zipfile.ZipFile(io.BytesIO(zip_bytes), "r") as zf:
        names = set(zf.namelist())
        assert "nigeria-fhir-bridge/pyproject.toml" in names
        assert "nigeria-fhir-bridge/.github/workflows/ci.yml" in names
        assert "nigeria-fhir-bridge/package.json" not in names
        assert "nigeria-fhir-bridge/server.ts" not in names

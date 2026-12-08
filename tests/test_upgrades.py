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


def test_ips_empty_immunizations_satisfies_cmp1() -> None:
    res = client.post(
        "/api/v1/export/patient-summary",
        json=_rich_visit(immunizations=[]),
    )
    assert res.status_code == 200
    ips = res.json()["ips_bundle"]
    comp = ips["entry"][0]["resource"]
    imm_sec = next(s for s in comp["section"] if s["title"] == "Immunization History")
    assert "emptyReason" in imm_sec
    val = client.post("/api/v1/validate/fhir", json=ips).json()
    assert val["base_fhir_r4_valid"] is True
    assert any(c["rule_id"] == "IPS-COMPOSITION-CMP1" and c["status"] == "pass" for c in val["checks"])


def test_anonymized_audit_events_do_not_leak_raw_patient_id() -> None:
    raw_id = "LGH/2026/08419"
    res1 = client.post("/api/v1/translate/bundle?anonymize=true", json=_rich_visit())
    assert res1.status_code == 200
    res2 = client.post("/api/v1/export/patient-summary?anonymize=true", json=_rich_visit())
    assert res2.status_code == 200

    events = client.get("/api/v1/audit/events?limit=10").json()["events"]
    recent_refs = [ev["resource_ref"] for ev in events[:2]]
    assert all(ref.startswith("Patient/MR-ANON-") for ref in recent_refs)
    assert all(raw_id not in ref for ref in recent_refs)


def test_non_finite_lab_values_fallback_to_value_string() -> None:
    visit = _rich_visit(
        lab_results=[
            {"test_name": "Viral Load", "value": "Infinity"},
            {"test_name": "Negative Overflow", "value": "-Infinity"},
            {"test_name": "Control Test", "value": "NaN"},
        ]
    )
    bundle = translate_visit_bundle(visit)
    lab_obs = [
        e["resource"]
        for e in bundle["entry"]
        if e["resource"]["resourceType"] == "Observation"
        and e["resource"]["category"][0]["coding"][0]["code"] == "laboratory"
    ]
    assert len(lab_obs) == 3
    assert [obs["valueString"] for obs in lab_obs] == ["Infinity", "-Infinity", "NaN"]


def test_minor_consent_verified_preserved_and_warnings_propagated_under_anonymize() -> None:
    from app.mapper import map_encounter_bundle
    from app.schemas import LegacyEncounterRecord

    minor_with_guardian = LegacyEncounterRecord(
        **_rich_visit(
            date_of_birth="10/05/2018",
            consent={"status": "active", "purpose": "TREAT", "guardian_name": "Mrs. Ngozi Adebayo"},
        )
    )
    bundle = map_encounter_bundle(minor_with_guardian, anonymize=True)
    consent = next(e["resource"] for e in bundle["entry"] if e["resource"]["resourceType"] == "Consent")
    assert consent["verification"][0]["verified"] is True
    assert "Ngozi" not in consent["performer"][0]["display"]
    assert not any("Minor Consent" in w for w in minor_with_guardian.warnings)

    minor_no_guardian = LegacyEncounterRecord(
        **_rich_visit(
            date_of_birth="10/05/2018",
            consent={"status": "active", "purpose": "TREAT", "guardian_name": None},
        )
    )
    bundle2 = map_encounter_bundle(minor_no_guardian, anonymize=True)
    consent2 = next(e["resource"] for e in bundle2["entry"] if e["resource"]["resourceType"] == "Consent")
    assert consent2["verification"][0]["verified"] is False
    assert any("Minor Consent" in w for w in minor_no_guardian.warnings)


def test_validator_handles_empty_coding_arrays_and_null_subobjects_without_500() -> None:
    payload = {
        "resourceType": "Bundle",
        "type": "transaction",
        "entry": [
            {
                "fullUrl": "urn:uuid:11111111-1111-4111-8111-111111111111",
                "resource": {
                    "resourceType": "Patient",
                    "identifier": [{"type": {"coding": []}, "value": "MR-1"}],
                    "birthDate": "1990-01-01",
                    "address": [None],
                    "meta": None,
                },
            },
            {
                "fullUrl": "urn:uuid:22222222-2222-4222-8222-222222222222",
                "resource": {
                    "resourceType": "Encounter",
                    "status": "finished",
                    "period": None,
                    "serviceProvider": None,
                },
            },
        ],
    }
    res = client.post("/api/v1/validate/fhir", json=payload)
    assert res.status_code == 200
    assert res.json()["base_fhir_r4_valid"] is False


# Nigeria FHIR Bridge

**100% Deterministic, Zero-AI, Open-Source HL7 FHIR R4 Middleware, Offline Store-and-Forward Outbox & Developer Workbench for Nigerian Healthcare**

Nigeria FHIR Bridge translates messy clinic exports (CSV, OpenMRS, SORMAS, NHMIS/DHIS2, custom EMR JSON) into validated HL7 FHIR R4 transaction Bundles, IPS Patient Summaries with printable offline QR cards, NDPA 2023/GAID 2025 Consent & AuditEvents, NHIA insurance Coverage, and upward referrals—with **zero LLM SDKs, zero paid external API keys, and zero external service lock-in**.

---

## Key Capabilities

- **Strict & Transparent Nigerian Normalizers**:
  - E.164 mobile phone normalization (`+234XXXXXXXXXX`) with diagnostic warnings for fixed-line or omitted numbers and strict rejection of malformed digits.
  - Day-first Nigerian date parsing (`DD/MM/YYYY`, `DD-MM-YYYY`, `YYYY-MM-DD`) rejecting impossible calendar dates (`31/02/2024`) and future birth dates.
  - 36 Nigerian States + `FCT Abuja` normalizer, 11-digit NIMC NIN slicer, NHIA enrollee ID validator, ICD-10, and LOINC/UCUM clinical terminology mapping.
- **Curated Nigerian EMR & Surveillance Presets (`mappings/`)**:
  - One-click mapping templates for **OpenMRS FHIR2/Bahmni**, **SORMAS IDSR Surveillance**, and **NHMIS/DHIS2 PHC Registers**, plus automatic deterministic **DHIS2 / IDSR aggregate rollups** (malaria by age bracket, MUAC SAM/MAM screening, EPI antigen tallies).
- **SQLite Offline Store-and-Forward Outbox (`app/queue.py`)**:
  - Crash-safe local SQLite persistence queue for intermittent clinic connectivity, with exponential backoff retries (`pending` -> `retrying` -> `dispatched` / `dead_letter`).
- **Patient-Mediated Exchange: IPS + Printable 40 mm x 40 mm QR Card**:
  - `POST /api/v1/export/patient-summary` generates an HL7 **International Patient Summary (IPS)** Document Bundle (`Composition` LOINC `60591-5`) plus a compact `IPS-NG-V1` offline QR payload for paper immunization/discharge slips.
- **NHIA Coverage, Upward Referrals & Optional HFR Lookup**:
  - Maps NHIA enrollee plans to FHIR `Coverage`, upward clinic referrals to `ServiceRequest`, and supports optional FMOH Health Facility Registry (HFR) verification when `HFR_API_KEY` is configured (`https://hfr.fmohconnect.gov.ng/developers`).
- **NDPA 2023 & GAID 2025 Privacy-by-Design (`app/privacy.py`)**:
  - Deterministic salted `anonymize=true` de-identification, withdrawable FHIR `Consent` (including minor `<18` guardian verification advisories under GAID Article 18), and structured `AuditEvent` telemetry for 72-hour breach watch and citizen access logs.
- **Profile Alignment Posture**:
  - Defaults cleanly to **Base HL7 FHIR R4** (`profile_preset=base_r4`).
  - Opt-in **`nphcda_immunization_ig`** preset (`NgImmPatient`, `NgImmImmunization`, `NgImmEncounter`).
  - Experimental **`nigeria_core_experimental`** labeling for `digitalhealth-gov-ng/Nigeria-Core` (continuous build `0.0.0`).

---

## Quick Start

### 1. Run Locally (Python 3.11+)

```bash
pip install -e ".[dev]"
uvicorn app.main:app --reload --port 8000
```

Open `http://localhost:8000` for the web workbench or `http://localhost:8000/docs` for Swagger OpenAPI docs.

### 2. Import Directly Inside Python

```python
from app import translate_visit_bundle

bundle = translate_visit_bundle(
    {
        "facility_code": "NG-LA-HFR-00412",
        "hospital_patient_id": "LGH/2026/08419",
        "surname": "Adebayo",
        "other_names": "Chinedu",
        "gender": "M",
        "date_of_birth": "14/08/1988",
        "address_line": "14 Bode Thomas St",
        "lga": "Surulere",
        "state": "Lagos",
        "encounter_date": "2026-10-15",
        "visit_type": "outpatient",
        "diagnosis_text": "Uncomplicated malaria",
        "icd10_code": "B50.9",
    },
    anonymize=True,
)
```

### 3. Synthetic 36-State + FCT Dataset CLI

```bash
python -m app.generate_synthetic --count 37 --seed 42 --anonymize --output synthetic_ng_fhir.json
```

### 4. Run Tests & Dockerized HAPI FHIR Sandbox

```bash
pytest -v
docker compose up --build
```

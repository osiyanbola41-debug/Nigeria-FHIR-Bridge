# Nigeria FHIR Bridge

An open-source, **100% deterministic HL7 FHIR R4 Middleware Translator & Developer Workbench** designed to help Nigerian clinics, Primary Health Centres (PHCs), and hospitals convert legacy EMR patient records into standardized HL7 FHIR R4 JSON aligned with the **Nigeria Digital-in-Health Initiative (NDHI)** and **Nigeria Core FHIR profiles**.

> **Zero AI / Zero Paid API Keys:** Every mapping, normalization rule, batch conversion, and FHIR schema audit runs deterministically in local Python code with zero LLM dependencies and zero ongoing API costs.

---

## Key Developer Capabilities

- **Extended Nigerian Clinical Resource Mapping**:
  - `Patient` (NIMC 11-digit NIN OID `urn:oid:2.16.840.1.113883.3.9143.1`, HFR facility folder ID `MR`, E.164 `+234` phone normalization, `DD/MM/YYYY` -> `YYYY-MM-DD`, LGA + State address)
  - `Encounter` (`AMB` outpatient, `EMER` emergency, `IMP` inpatient)
  - `Condition` (ICD-10 coding + encounter diagnosis)
  - `Observation` — **Vital Signs** (Blood Pressure `85354-9`, Temp `8310-5` in `Cel`, Weight `29463-7` in `kg`, MUAC `56072-2` in `cm`)
  - `Observation` + `DiagnosticReport` — **Laboratory Panels** (Malaria RDT, HbA1c, Fasting Blood Glucose, etc.)
  - `Immunization` — **Nigeria EPI Vaccines** (CVX code, lot number, dose number)
  - `MedicationRequest` — **Prescriptions** (dosage instructions, oral/IV route, frequency, duration)
- **Batch CSV & JSON Converter with Custom Column Mapper**: Remap arbitrary hospital CSV exports (`Folder_No`, `GSM`, `DOB_DMY`, `MUAC_cm`) to canonical bridge fields without touching legacy database code (`POST /api/v1/translate/csv` & `POST /api/v1/translate/batch`).
- **Nigeria Core FHIR R4 Schema Validator**: Rule-by-rule audit checking `fhir.resources` R4B schemas, Nigeria Core profiles, E.164 phones, LOINC vitals terminology, and `urn:uuid` bundle reference integrity (`POST /api/v1/validate/fhir`).
- **Live Client Code Snippet Generator**: Built-in cURL, Python (`httpx`), and Node.js (`fetch`) snippets synced to your active payload.

---

## System Architecture

```
+----------------------------+       JSON / CSV         +-----------------------------------+
|  Legacy Clinic EMR / CSV   | -----------------------> |      Nigeria FHIR Bridge          |
|  (Custom Headers, 0803...) |                          |      (FastAPI + Pydantic v2)      |
+----------------------------+                          |                                   |
                                                        |  1. Column Remapper & Normalizer  |
+----------------------------+                          |  2. fhir.resources R4B Mappers    |
|  Developer Workbench (/)   | <---- HTML/JSON -------> |     (Patient, Encounter, Vitals,  |
|  static/index.html         |                          |      Labs, Immunization, Meds)    |
+----------------------------+                          |  3. Nigeria Core R4 Validator     |
                                                        +-----------------+-----------------+
                                                                          |
                                                        HTTP POST         | application/fhir+json
                                                                          v
                                                        +-----------------------------------+
                                                        |   Open-Source FHIR R4 Server      |
                                                        |   - HAPI FHIR Sandbox / Docker    |
                                                        +-----------------------------------+
```

---

## Quickstart (Local Python 3.11+ & Docker)

### Local Python

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
pytest -v
uvicorn app.main:app --reload --port 8000
```

### Docker Compose (Bridge + Local HAPI FHIR R4 Server)

```bash
docker compose up --build
```

- Workbench UI: `http://localhost:8000`
- Interactive OpenAPI Docs: `http://localhost:8000/docs`
- Local HAPI FHIR R4 Server: `http://localhost:8080/fhir`

---

## REST API Endpoints

| Endpoint | Method | Purpose |
| :--- | :--- | :--- |
| `/health` | `GET` | Service status and active FHIR target |
| `/api/v1/translate/patient` | `POST` | Translate demographics to FHIR R4 `Patient` |
| `/api/v1/translate/bundle` | `POST` | Translate full clinical visit (Patient, Encounter, Condition, Vitals, Labs, Immunizations, Meds) to FHIR R4 transaction `Bundle` |
| `/api/v1/translate/batch` | `POST` | Convert up to 500 JSON records with optional `column_mapping` |
| `/api/v1/translate/csv` | `POST` | Parse raw CSV text + `column_mapping` into per-row FHIR Bundles |
| `/api/v1/validate/fhir` | `POST` | Audit any FHIR R4 `Patient` or `Bundle` against Nigeria Core rules |
| `/api/v1/sync/bundle` | `POST` | Translate and push atomic transaction `Bundle` to HAPI FHIR |

---

## License

Released under the [MIT License](LICENSE).

# Nigeria FHIR Bridge

An open-source, **100% deterministic HL7 FHIR R4 Middleware Translator & Developer Workbench** designed to help Nigerian clinics, Primary Health Centres (PHCs), and hospitals convert legacy EMR patient records into standardized HL7 FHIR R4 JSON aligned with the **Nigeria Digital-in-Health Initiative (NDHI)** and **Nigeria Core FHIR profiles**.

> **Zero AI / Zero Paid API Keys:** Every mapping, normalization rule, batch CSV/JSON conversion, and FHIR schema audit runs deterministically in local Python code with zero LLM dependencies and zero ongoing API costs.

---

## Key Developer Capabilities

- **Extended Nigerian Clinical Resource Mapping**:
  - `Patient` — NIMC 11-digit NIN OID (`urn:oid:2.16.840.1.113883.3.9143.1`), HFR facility folder ID (`MR`), strict E.164 `+234` phone normalization, `DD/MM/YYYY` -> `YYYY-MM-DD`, and LGA + State structured address (`country: "NG"`).
  - `Encounter` — HL7 v3-ActCode mapping (`AMB` outpatient, `EMER` emergency, `IMP` inpatient) linked to HFR `serviceProvider`.
  - `Condition` — Encounter diagnosis with normalized ICD-10 coding (`http://hl7.org/fhir/sid/icd-10`).
  - `Observation` (**Vital Signs**) — Blood Pressure panel (`85354-9` with systolic `8480-6` & diastolic `8462-4` in `mm[Hg]`), Body Temperature (`8310-5` in `Cel`), Body Weight (`29463-7` in `kg`), and Mid-Upper Arm Circumference / MUAC (`56072-2` in `cm`).
  - `Observation` + `DiagnosticReport` (**Laboratory Panels**) — Supports Malaria RDT/Microscopy, HbA1c, Fasting Blood Glucose, and other clinic lab panels with LOINC coding and `v3-ObservationInterpretation`.
  - `Immunization` — Nigeria EPI & routine vaccines with CVX coding, dose number (`protocolApplied`), and lot number.
  - `MedicationRequest` — Outpatient/inpatient prescriptions with dosage instructions, route, frequency, and expected supply duration (`UCUM` days `d`).
- **Batch CSV & JSON Converter with Custom Column Mapping**: Remap arbitrary hospital CSV exports (`Folder_No`, `GSM`, `DOB_DMY`, `MUAC_cm`) to canonical bridge fields without altering legacy EMR databases (`POST /api/v1/translate/csv` & `POST /api/v1/translate/batch`).
- **Nigeria Core FHIR R4 Schema Validator**: Rule-by-rule audit verifying `fhir.resources` R4B schemas, Nigeria Core profile URIs, NIN/MR identifier slicing, E.164 phones, LOINC vital-sign terminology, and `urn:uuid` internal reference integrity (`POST /api/v1/validate/fhir`).
- **Live Client Code Snippet Generator**: Built-in `cURL`, Python (`httpx`), and Node.js (`fetch`) snippets synced to your active payload in the web workbench.

---

## System Architecture

```
+----------------------------+       JSON / CSV         +-----------------------------------+
|  Legacy Clinic EMR / CSV   | -----------------------> |      Nigeria FHIR Bridge          |
|  (Custom Headers, 0803...) |                          |      (FastAPI + Pydantic v2)      |
+----------------------------+                          |                                   |
                                                        |  1. Column Remapper & Normalizer  |
+----------------------------+                          |     (+234, ISO-8601, NIN, ICD-10) |
|  Developer Workbench (/)   | <---- HTML/JSON -------> |  2. fhir.resources R4B Mappers    |
|  static/index.html         |                          |     (Patient, Encounter, Vitals,  |
+----------------------------+                          |      Labs, Immunization, Meds)    |
                                                        |  3. Nigeria Core R4 Validator     |
                                                        +-----------------+-----------------+
                                                                          |
                                                        HTTP POST         | application/fhir+json
                                                        (app/client.py)   |
                                                                          v
                                                        +-----------------------------------+
                                                        |   Open-Source FHIR R4 Server      |
                                                        |   - HAPI FHIR Sandbox / Docker    |
                                                        |   - Returns OperationOutcome/Resp |
                                                        +-----------------------------------+
```

---

## Quickstart (Local Python 3.11+ & Docker)

### Local Python

```bash
git clone https://github.com/your-org/nigeria-fhir-bridge.git
cd nigeria-fhir-bridge

python3 -m venv .venv
source .venv/bin/activate  # On Windows: .venv\Scripts\activate

pip install -r requirements.txt
cp .env.example .env

pytest -v
uvicorn app.main:app --reload --port 8000
```

### Docker Compose (Bridge + Local HAPI FHIR R4 Server)

Spin up both `nigeria-fhir-bridge` (port `8000`) and a full local open-source `hapiproject/hapi:latest` FHIR R4 server (port `8080`) with one command:

```bash
docker compose up --build
```

- Developer Workbench UI: **http://localhost:8000**
- Interactive OpenAPI / Swagger Docs: **http://localhost:8000/docs**
- Local HAPI FHIR R4 Server: **http://localhost:8080/fhir**

---

## REST API Endpoints

| Endpoint | Method | Purpose |
| :--- | :--- | :--- |
| `/health` | `GET` | Service status and active FHIR server target |
| `/api/v1/translate/patient` | `POST` | Translate demographics to HL7 FHIR R4 `Patient` |
| `/api/v1/translate/bundle` | `POST` | Translate full clinical visit (Patient, Encounter, Condition, Vitals, Labs, Immunizations, Meds) to FHIR R4 transaction `Bundle` |
| `/api/v1/translate/batch` | `POST` | Convert up to 500 JSON records with optional `column_mapping` |
| `/api/v1/translate/csv` | `POST` | Parse raw CSV text + `column_mapping` into per-row FHIR Bundles |
| `/api/v1/validate/fhir` | `POST` | Audit any FHIR R4 `Patient` or `Bundle` against Nigeria Core rules |
| `/api/v1/sync/bundle` | `POST` | Translate and push atomic transaction `Bundle` to HAPI FHIR |

---

## cURL API Examples

### 1. Translate Full Clinical Visit (`POST /api/v1/translate/bundle`)

```bash
curl -s -X POST http://localhost:8000/api/v1/translate/bundle \
  -H "Content-Type: application/json" \
  -d '{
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
    "vitals": {
      "systolic_bp": 126,
      "diastolic_bp": 80,
      "temperature_c": 38.6,
      "weight_kg": 74.5
    },
    "lab_results": [
      {
        "test_name": "Malaria RDT (Pf)",
        "loinc_code": "70569-9",
        "value": "Positive",
        "interpretation": "Positive"
      }
    ],
    "medications": [
      {
        "medication_name": "Artemether-Lumefantrine 20/120mg",
        "dosage_text": "4 tablets twice daily after meals for 3 days",
        "route": "Oral",
        "frequency": "BID",
        "duration_days": 3
      }
    ]
  }' | python3 -m json.tool
```

### 2. Convert Legacy Hospital CSV with Custom Column Mapping (`POST /api/v1/translate/csv`)

```bash
curl -s -X POST http://localhost:8000/api/v1/translate/csv \
  -H "Content-Type: application/json" \
  -d '{
    "csv_text": "HFR_Code,Folder_No,Last_Name,First_Names,Sex,DOB_DMY,GSM,Street,LGA_Name,State_Name,Visit_Date,Care_Setting,Diagnosis,ICD10,MUAC_cm\nNG-KN-HFR-00108,AKTH/PED/2026/0314,Ibrahim,Zainab Sadiq,F,18/03/2025,07085550192,22 Zoo Road,Tarauni,Kano,2026-10-15,outpatient,Routine immunization check,Z23,13.2",
    "column_mapping": {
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
      "MUAC_cm": "vitals.muac_cm"
    }
  }' | python3 -m json.tool
```

### 3. Validate Any FHIR R4 Resource (`POST /api/v1/validate/fhir`)

```bash
curl -s -X POST http://localhost:8000/api/v1/validate/fhir \
  -H "Content-Type: application/json" \
  -d @nigeria-fhir-bundle.json | python3 -m json.tool
```

---

## Contributing New Nigeria Core FHIR Profiles

Contributions for additional NDHI / Nigeria Core profiles (such as `AllergyIntolerance`, `CarePlan`, `Practitioner`, or `ServiceRequest`) are welcome:

1. **Define Input Schema (`app/schemas.py`)**: Add a Pydantic v2 model with deterministic validators for local identifiers, codes, and dates.
2. **Implement Deterministic Mapper (`app/mapper.py`)**: Import the `fhir.resources.R4B` model, attach the Nigeria Core `Meta.profile` URI, and link `subject` / `encounter` via deterministic `urn:uuid:...` references.
3. **Add Validator Rules (`app/validator.py`)**: Add profile, coding system, and reference checks for the new resource.
4. **Add Unit Tests (`tests/test_mapper.py`)**: Verify valid records with `Model.model_validate(...)` and negative edge cases before opening a Pull Request.

---

## License

Released under the [MIT License](LICENSE).

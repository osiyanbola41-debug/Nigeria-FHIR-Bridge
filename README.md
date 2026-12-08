# Nigeria FHIR Bridge

An open-source, **100% deterministic HL7 FHIR R4 Middleware Translator & Developer Workbench** designed to help Nigerian clinics, Primary Health Centres (PHCs), and hospitals convert legacy EMR records into standardized HL7 FHIR R4 JSON aligned with Nigerian healthcare data conventions and referencing [`digitalhealth-gov-ng/Nigeria-Core`](https://github.com/digitalhealth-gov-ng/Nigeria-Core).

> **Zero AI / Zero Paid API Keys:** Every normalization rule, batch CSV/JSON conversion, and FHIR schema check runs deterministically in local Python code with zero LLM dependencies and zero ongoing API costs.

---

## HL7 FHIR R4 & Nigeria-Core Reference Alignment

- **Base HL7 FHIR R4 by Default**: Generated `Patient`, `Encounter`, `Condition`, `Observation`, `DiagnosticReport`, `Immunization`, and `MedicationRequest` resources conform to Base HL7 FHIR R4/R4B schemas (`fhir.resources.R4B`).
- **Configurable `Meta.profile` Tagging**: `Meta.profile` is **omitted by default** (`INCLUDE_PROFILE_META=false`) so strict FHIR servers never reject valid bundles due to unverified or evolving profile canonical URLs. Once you verify exact `StructureDefinition.url` values in [`digitalhealth-gov-ng/Nigeria-Core`](https://github.com/digitalhealth-gov-ng/Nigeria-Core), set `INCLUDE_PROFILE_META=true` and configure `NG_CORE_*_PROFILE` in `.env`.
- **Nigerian Data Conventions**:
  - **Phone Normalization (`+234XXXXXXXXXX`)**: Optional when omitted (`Patient.telecom` omitted cleanly); strips spaces, dashes, and parentheses; converts `0XXXXXXXXXX` and `234XXXXXXXXXX` into `+234XXXXXXXXXX`; strictly rejects garbage (`N/A`, `00000000000`, wrong length, multi-country traps); accepts standard mobile prefixes (`70`, `71`, `80`, `81`, `90`, `91`) cleanly while surfacing non-blocking warnings for valid 10-digit unusual/fixed-line numbers.
  - **Explicit Day-First Dates (`YYYY-MM-DD`)**: Slash-separated dates strictly follow Nigerian day-first order (`DD/MM/YYYY`), alongside `DD-MM-YYYY` and `YYYY-MM-DD`, rejecting impossible calendar dates (`31/02/2024`) and future birth dates.
  - **Identifiers & Geography**: Optional 11-digit NIMC **NIN** (`urn:oid:2.16.840.1.113883.3.9143.1`), local Hospital Folder ID (`MR`) scoped to the facility's **HFR code**, **LGA** mapped to `Address.district`, **State** mapped to `Address.state`, and `country: "NG"`.

---

## Sandbox vs. Production Data Privacy Guidance

> [!WARNING] **Never send real patient data (PHI/PII) to a public FHIR sandbox.**
> By default (`ENVIRONMENT_MODE=sandbox`), `FHIR_BASE_URL` points to the public test server `https://hapi.fhir.org/baseR4`. Use **synthetic Nigerian placeholder records only** in sandbox mode.
>
> For clinic or production use:
> 1. Run a private local/on-premise FHIR server via `docker compose up --build` (or point `FHIR_BASE_URL` to your facility's protected HTTPS FHIR endpoint).
> 2. Set `ENVIRONMENT_MODE=production` and terminate TLS behind an authenticated reverse proxy (API gateway / mTLS / SMART-on-FHIR).
> 3. Disable external pushes completely for offline translation-only deployments by setting `ALLOW_EXTERNAL_SYNC=false`.

---

## System Architecture

```
+----------------------------+       JSON / CSV         +-----------------------------------+
|  Legacy Clinic EMR / CSV   | -----------------------> |      Nigeria FHIR Bridge          |
|  (Custom Headers, 0803...) |                          |      (FastAPI + Pydantic v2)      |
+----------------------------+                          |                                   |
                                                        |  1. Upfront column_mapping Gate   |
+----------------------------+                          |  2. Normalizers (+234, DD/MM/YYYY)|
|  Developer Workbench (/)   | <---- HTML/JSON -------> |  3. fhir.resources R4B Mappers    |
|  static/index.html         |                          |  4. Two-Tier FHIR Validator       |
+----------------------------+                          +-----------------+-----------------+
                                                                          |
                                                        HTTP POST         | application/fhir+json
                                                        (app/client.py)   |
                                                                          v
                                                        +-----------------------------------+
                                                        |   Open-Source FHIR R4 Server      |
                                                        |   - HAPI Sandbox (Synthetic Only) |
                                                        |   - Private Docker HAPI FHIR R4   |
                                                        +-----------------------------------+
```

---

## Quickstart (Local Python 3.11+ & Docker)

### Local Python

```bash
python3 -m venv .venv
source .venv/bin/activate  # Windows: .venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env
pytest -v
uvicorn app.main:app --reload --port 8000
```

### Docker Compose (Bridge + Local Private HAPI FHIR R4)

```bash
docker compose up --build
```

- Workbench UI: **http://localhost:8000**
- Interactive OpenAPI Docs: **http://localhost:8000/docs**
- Local Private HAPI FHIR R4 Server: **http://localhost:8080/fhir**

---

## End-to-End Sample Input & FHIR R4 Output

### Sample Legacy Clinic Request (`POST /api/v1/translate/bundle`)

```json
{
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
    "temperature_c": 38.6,
    "muac_cm": 27.4
  },
  "medications": [
    {
      "medication_name": "Artemether-Lumefantrine 20/120mg",
      "dosage_text": "4 tablets twice daily after meals for 3 days",
      "route": "Oral",
      "frequency": "BID",
      "duration_days": 3
    }
  ]
}
```

### Resulting HL7 FHIR R4 Transaction Bundle Snippet

```json
{
  "resourceType": "Bundle",
  "type": "transaction",
  "entry": [
    {
      "fullUrl": "urn:uuid:...",
      "resource": {
        "resourceType": "Patient",
        "identifier": [
          {
            "use": "official",
            "system": "urn:oid:2.16.840.1.113883.3.9143.1",
            "value": "28491038471"
          },
          {
            "use": "usual",
            "system": "urn:ng:hfr:NG-LA-HFR-00412:patient-id",
            "value": "LGH/2026/08419"
          }
        ],
        "telecom": [{ "system": "phone", "value": "+2348031234567", "use": "mobile" }],
        "gender": "male",
        "birthDate": "1988-08-14",
        "address": [
          {
            "line": ["14 Bode Thomas Street"],
            "district": "Surulere",
            "state": "Lagos",
            "country": "NG"
          }
        ]
      },
      "request": {
        "method": "POST",
        "url": "Patient",
        "ifNoneExist": "identifier=urn:ng:hfr:NG-LA-HFR-00412:patient-id|LGH/2026/08419"
      }
    }
  ]
}
```

---

## REST API Endpoints

| Endpoint | Method | Purpose |
| :--- | :--- | :--- |
| `/health` | `GET` | Service status, `environment_mode`, `include_profile_meta`, and reference target |
| `/api/v1/translate/patient` | `POST` | Translate demographics to HL7 FHIR R4 `Patient` |
| `/api/v1/translate/bundle` | `POST` | Translate full visit (`Patient`, `Encounter`, `Condition`, `Observation`, `DiagnosticReport`, `Immunization`, `MedicationRequest`) |
| `/api/v1/translate/batch` | `POST` | Convert up to 500 JSON records with upfront `column_mapping` validation and row-level diagnostics |
| `/api/v1/translate/csv` | `POST` | Parse CSV clinic exports with upfront `column_mapping` checks and per-row `status`/`field`/`message`/`warnings` |
| `/api/v1/validate/fhir` | `POST` | Two-tier validation: Base HL7 FHIR R4B schema + `digitalhealth-gov-ng/Nigeria-Core` reference advisories |
| `/api/v1/sync/bundle` | `POST` | Translate and submit atomic Bundle to configured FHIR server with structured `OperationOutcome` errors |

---

## License

Released under the [MIT License](LICENSE).

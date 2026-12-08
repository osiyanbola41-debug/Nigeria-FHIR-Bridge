# Nigeria FHIR Bridge

An open-source, **100% deterministic HL7 FHIR R4 Middleware Translator & Sandbox UI** designed to help Nigerian clinics, Primary Health Centres (PHCs), and hospitals convert legacy EMR patient records into standardized HL7 FHIR R4 JSON aligned with the **Nigeria Digital-in-Health Initiative (NDHI)** and **Nigeria Core FHIR profiles**.

> **Zero AI / Zero Paid API Keys:** Every mapping, normalization rule, and FHIR schema check runs deterministically in local Python code with zero LLM dependencies and zero ongoing API costs.

---

## Why Nigeria FHIR Bridge?

Across Nigeria, thousands of public and private clinics operate fragmented legacy EMRs, desktop databases, or spreadsheet-based registers with inconsistent formatting:
- **Phone numbers** stored as `0803 123 4567`, `0701-234-5678`, or `234803...` instead of strict E.164 (`+2348031234567`).
- **Dates of birth** recorded in `DD/MM/YYYY` alongside `YYYY-MM-DD`.
- **Patient identifiers** split between local hospital folder numbers (`LGH/2026/08419`), Health Facility Registry (**HFR**) codes, and optional 11-digit **NIN** values.
- **Addresses** structured around Nigerian **Local Government Areas (LGAs)** and **States**.

**Nigeria FHIR Bridge** sits cleanly in front of legacy clinic exports as an open-source microservice, translating raw records into schema-validated HL7 FHIR R4 `Patient`, `Encounter`, and `Condition` resources packaged inside an atomic `Bundle` (`type: "transaction"`).

---

## System Architecture

```
+----------------------------+       JSON / REST        +-----------------------------------+
|  Legacy Clinic EMR / CSV   | -----------------------> |      Nigeria FHIR Bridge          |
|  (Folder ID, 0803..., LGA) |                          |      (FastAPI + Pydantic v2)      |
+----------------------------+                          |                                   |
                                                        |  1. app/schemas.py                |
+----------------------------+                          |     - E.164 Phone (+234...)       |
|  Browser Tester UI (/)     | <---- HTML/JSON -------> |     - ISO-8601 Date & Gender      |
|  static/index.html         |                          |     - NIN & ICD-10 Validation     |
+----------------------------+                          |  2. app/mapper.py                 |
                                                        |     - fhir.resources R4B Models   |
                                                        |     - Atomic Transaction Bundle   |
                                                        +-----------------+-----------------+
                                                                          |
                                                        HTTP POST         | Content-Type:
                                                        (app/client.py)   | application/fhir+json
                                                                          v
                                                        +-----------------------------------+
                                                        |   Open-Source FHIR R4 Server      |
                                                        |   - HAPI FHIR Sandbox / Docker    |
                                                        |   - Returns OperationOutcome/Resp |
                                                        +-----------------------------------+
```

---

## Quickstart (Local Python 3.11+)

```bash
# 1. Clone the repository
git clone https://github.com/your-org/nigeria-fhir-bridge.git
cd nigeria-fhir-bridge

# 2. Create and activate a virtual environment
python3 -m venv .venv
source .venv/bin/activate  # On Windows: .venv\Scripts\activate

# 3. Install free open-source dependencies
pip install -r requirements.txt

# 4. Copy environment template
cp .env.example .env

# 5. Run the test suite
pytest -v

# 6. Start the FastAPI server & interactive web tester
uvicorn app.main:app --reload --port 8000
```

Open **http://localhost:8000** in your browser to use the interactive translator UI, or visit **http://localhost:8000/docs** for interactive OpenAPI/Swagger documentation.

---

## Docker Quickstart (Bridge + Local HAPI FHIR R4 Server)

Spin up both `nigeria-fhir-bridge` (port `8000`) and a full local open-source `hapiproject/hapi:latest` FHIR R4 server (port `8080`) with one command:

```bash
docker compose up --build
```

Once HAPI FHIR passes its healthcheck (~45s on first boot), `nigeria-fhir-bridge` is available at **http://localhost:8000** and syncs directly to your local HAPI FHIR instance at `http://hapi-fhir:8080/fhir`.

---

## cURL API Examples

### 1. Translate Patient Demographics Only (`POST /api/v1/translate/patient`)

```bash
curl -s -X POST http://localhost:8000/api/v1/translate/patient \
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
    "state": "Lagos"
  }' | python3 -m json.tool
```

### 2. Translate Full Clinic Visit to FHIR Transaction Bundle (`POST /api/v1/translate/bundle`)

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
    "icd10_code": "B50.9"
  }' | python3 -m json.tool
```

### 3. Translate & Sync to HAPI FHIR Server (`POST /api/v1/sync/bundle`)

```bash
curl -s -X POST http://localhost:8000/api/v1/sync/bundle \
  -H "Content-Type: application/json" \
  -d '{
    "facility_code": "NG-LA-HFR-00412",
    "hospital_patient_id": "LGH/2026/08419",
    "surname": "Adebayo",
    "other_names": "Chinedu Oluwaseun",
    "gender": "M",
    "date_of_birth": "14/08/1988",
    "phone_number": "08031234567",
    "address_line": "14 Bode Thomas Street",
    "lga": "Surulere",
    "state": "Lagos",
    "encounter_date": "2026-10-14",
    "visit_type": "outpatient",
    "diagnosis_text": "Uncomplicated Plasmodium falciparum malaria",
    "icd10_code": "B50.9"
  }' | python3 -m json.tool
```

---

## Contributing New Nigeria Core FHIR Profiles

We welcome contributions to expand coverage for additional NDHI / Nigeria Core FHIR profiles (such as **Immunization**, **Laboratory Observations**, **MedicationRequest**, and **AllergyIntolerance**):

1. **Define Input Schema (`app/schemas.py`)**: Add a Pydantic model (e.g., `LegacyImmunizationRecord`) with deterministic validators for vaccine codes (CVX/SNOMED), lot numbers, and Nigerian date formats.
2. **Implement Deterministic Mapper (`app/mapper.py`)**: Import the corresponding `fhir.resources.R4B` model (e.g., `from fhir.resources.R4B.immunization import Immunization`), attach the Nigeria Core `Meta.profile` URI, and link `patient` / `encounter` via deterministic `urn:uuid:...` references.
3. **Expose Route (`app/main.py`)**: Add a dedicated endpoint (e.g., `POST /api/v1/translate/immunization`) returning `application/fhir+json`.
4. **Add Unit Tests (`tests/test_mapper.py`)**: Verify valid records with `Model.model_validate(...)` and negative edge cases before opening a Pull Request.

---

## License

Released under the [MIT License](LICENSE).

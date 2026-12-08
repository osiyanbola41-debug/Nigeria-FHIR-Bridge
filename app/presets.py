"""Curated Nigerian EMR/Surveillance mapping presets and IG profile metadata."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Dict, List, Optional

MAPPINGS_DIR = Path(__file__).resolve().parent.parent / "mappings"

PROFILE_PRESETS: Dict[str, Dict[str, Any]] = {
    "base_r4": {
        "id": "base_r4",
        "label": "Base HL7 FHIR R4 (Recommended Default)",
        "status": "production_safe",
        "description": "Omits unverified Meta.profile URIs so Bundles validate cleanly on any standard R4 server.",
        "include_profile_meta": False,
        "profiles": {},
    },
    "nphcda_immunization_ig": {
        "id": "nphcda_immunization_ig",
        "label": "NPHCDA-ImmunizationIG (WHO SMART Aligned)",
        "status": "domain_ig",
        "reference_url": "https://build.fhir.org/ig/Nigeria-FHIR-Community/NPHCDA-ImmunizationIG/",
        "description": "Attaches NPHCDA Immunization IG StructureDefinition URLs (NgImmPatient, NgImmImmunization, NgImmEncounter).",
        "include_profile_meta": True,
        "profiles": {
            "patient": "https://build.fhir.org/ig/Nigeria-FHIR-Community/NPHCDA-ImmunizationIG/StructureDefinition/NgImmPatient",
            "encounter": "https://build.fhir.org/ig/Nigeria-FHIR-Community/NPHCDA-ImmunizationIG/StructureDefinition/NgImmEncounter",
            "immunization": "https://build.fhir.org/ig/Nigeria-FHIR-Community/NPHCDA-ImmunizationIG/StructureDefinition/NgImmImmunization",
        },
    },
    "nigeria_core_experimental": {
        "id": "nigeria_core_experimental",
        "label": "Nigeria-Core CI Build 0.0.0 (Experimental)",
        "status": "experimental_ci_0_0_0",
        "reference_url": "https://github.com/digitalhealth-gov-ng/Nigeria-Core",
        "description": "Unauthorized continuous build (v0.0.0). Use strictly for sandbox inspection until NDHI publishes a frozen national release.",
        "include_profile_meta": True,
        "profiles": {
            "patient": "https://nigeria-fhir.health.gov.ng/StructureDefinition/NgPatient",
            "encounter": "https://nigeria-fhir.health.gov.ng/StructureDefinition/NgEncounter",
            "condition": "https://nigeria-fhir.health.gov.ng/StructureDefinition/NgCondition",
            "observation": "https://nigeria-fhir.health.gov.ng/StructureDefinition/NgObservation",
            "immunization": "https://nigeria-fhir.health.gov.ng/StructureDefinition/NgImmunization",
            "medicationrequest": "https://nigeria-fhir.health.gov.ng/StructureDefinition/NgMedicationRequest",
        },
    },
}

_BUILTIN_FALLBACK_PRESETS: List[Dict[str, Any]] = [
    {
        "id": "openmrs",
        "name": "OpenMRS FHIR2 / Bahmni Clinic Export",
        "description": "Maps standard OpenMRS patient & encounter CSV extracts into canonical Bridge fields.",
        "source_system": "OpenMRS",
        "column_mapping": {
            "Facility_HFR_ID": "facility_code",
            "Patient_Identifier": "hospital_patient_id",
            "NIN_Number": "nin",
            "Family_Name": "surname",
            "Given_Name": "other_names",
            "Gender": "gender",
            "Birthdate": "date_of_birth",
            "Phone_No": "phone_number",
            "Address_1": "address_line",
            "City_Village_LGA": "lga",
            "State_Province": "state",
            "Encounter_Datetime": "encounter_date",
            "Visit_Type": "visit_type",
            "Primary_Diagnosis": "diagnosis_text",
            "ICD10_Concept": "icd10_code",
            "BP_Systolic": "vitals.systolic_bp",
            "BP_Diastolic": "vitals.diastolic_bp",
            "Temp_C": "vitals.temperature_c",
            "Weight_kg": "vitals.weight_kg",
        },
    },
    {
        "id": "sormas",
        "name": "SORMAS IDSR Surveillance Case Export",
        "description": "Maps SORMAS outbreak & IDSR surveillance CSV extracts into FHIR R4 Bundles.",
        "source_system": "SORMAS",
        "column_mapping": {
            "Reporting_Facility_HFR": "facility_code",
            "Case_EPID_No": "hospital_patient_id",
            "Person_NIN": "nin",
            "Person_LastName": "surname",
            "Person_FirstName": "other_names",
            "Person_Sex": "gender",
            "Person_Birthdate": "date_of_birth",
            "Person_Phone": "phone_number",
            "Person_Street": "address_line",
            "District_LGA": "lga",
            "Region_State": "state",
            "Report_Date": "encounter_date",
            "Care_Setting": "visit_type",
            "Disease_Confirmed": "diagnosis_text",
            "Disease_ICD10": "icd10_code",
            "Body_Temp_C": "vitals.temperature_c",
        },
    },
    {
        "id": "nhmis_dhis2",
        "name": "NHMIS / DHIS2 PHC Register Export",
        "description": "Maps PHC NHMIS register & DHIS2 Tracker columns including MUAC & NHIA ID.",
        "source_system": "NHMIS / DHIS2",
        "column_mapping": {
            "HFR_Facility_Code": "facility_code",
            "PHC_Card_No": "hospital_patient_id",
            "NIMC_NIN": "nin",
            "Client_Surname": "surname",
            "Client_OtherNames": "other_names",
            "Sex": "gender",
            "DOB_DDMMYYYY": "date_of_birth",
            "Caregiver_GSM": "phone_number",
            "Settlement_Address": "address_line",
            "LGA": "lga",
            "State": "state",
            "Clinic_Date": "encounter_date",
            "Service_Point": "visit_type",
            "Provisional_Diagnosis": "diagnosis_text",
            "ICD10_Code": "icd10_code",
            "Temp_Celsius": "vitals.temperature_c",
            "Weight_kg": "vitals.weight_kg",
            "MUAC_cm": "vitals.muac_cm",
            "NHIA_ID": "nhia_enrollee_id",
        },
    },
]


def list_mapping_presets() -> List[Dict[str, Any]]:
    """Load curated EMR/surveillance CSV presets from /mappings/*.json cleanly."""
    if MAPPINGS_DIR.exists():
        loaded: List[Dict[str, Any]] = []
        for path in sorted(MAPPINGS_DIR.glob("*.json")):
            try:
                loaded.append(json.loads(path.read_text(encoding="utf-8")))
            except (OSError, ValueError):
                continue
        if loaded:
            return loaded
    return _BUILTIN_FALLBACK_PRESETS


def get_mapping_preset(preset_id: str) -> Optional[Dict[str, Any]]:
    """Return a single mapping preset by ID."""
    target = preset_id.strip().lower()
    for preset in list_mapping_presets():
        if str(preset.get("id", "")).lower() == target:
            return preset
    return None


def resolve_profile_preset(preset_id: Optional[str]) -> Dict[str, Any]:
    """Resolve profile preset metadata safely, defaulting to Base FHIR R4."""
    key = (preset_id or "base_r4").strip().lower()
    return PROFILE_PRESETS.get(key, PROFILE_PRESETS["base_r4"])

"""Pydantic input models and upfront batch column_mapping validation."""

from __future__ import annotations

from enum import Enum
from typing import Any, Dict, Iterable, List, Optional

from pydantic import BaseModel, Field, PrivateAttr, field_validator

from app.normalizers import (
    normalize_gender,
    normalize_icd10,
    normalize_loinc,
    normalize_nigerian_phone_with_diagnostics,
    normalize_nigerian_state,
    normalize_nin,
    parse_encounter_datetime,
    parse_legacy_date,
)


class VisitType(str, Enum):
    """Supported legacy clinic encounter types mapped to HL7 v3-ActCode."""

    OUTPATIENT = "outpatient"
    EMERGENCY = "emergency"
    INPATIENT = "inpatient"


ALLOWED_TARGET_FIELDS = {
    "facility_code",
    "hospital_patient_id",
    "nin",
    "surname",
    "other_names",
    "gender",
    "date_of_birth",
    "phone_number",
    "address_line",
    "lga",
    "state",
    "encounter_date",
    "visit_type",
    "diagnosis_text",
    "icd10_code",
    "vitals.systolic_bp",
    "vitals.diastolic_bp",
    "vitals.temperature_c",
    "vitals.weight_kg",
    "vitals.muac_cm",
}

REQUIRED_MAPPED_FIELDS = {
    "facility_code",
    "hospital_patient_id",
    "surname",
    "other_names",
    "gender",
    "date_of_birth",
    "address_line",
    "lga",
    "state",
    "encounter_date",
    "visit_type",
    "diagnosis_text",
}


class InvalidColumnMappingError(Exception):
    """Raised when batch column_mapping contains unknown targets or omits required fields."""

    def __init__(
        self,
        message: str,
        unknown_target_fields: List[str],
        missing_required_mappings: List[str],
    ):
        super().__init__(message)
        self.message = message
        self.unknown_target_fields = unknown_target_fields
        self.missing_required_mappings = missing_required_mappings


def validate_column_mapping(
    column_mapping: Dict[str, str],
    available_headers: Optional[Iterable[str]] = None,
) -> None:
    """Validate batch column_mapping upfront before translating individual rows."""
    if not column_mapping:
        return

    unknown_targets = sorted(
        {
            target
            for target in column_mapping.values()
            if target not in ALLOWED_TARGET_FIELDS and target != "__ignore__"
        }
    )

    mapped_targets = {
        target for target in column_mapping.values() if target != "__ignore__"
    }
    passthrough_headers = (
        {
            h
            for h in available_headers
            if h not in column_mapping and h in ALLOWED_TARGET_FIELDS
        }
        if available_headers is not None
        else set()
    )
    effective_fields = mapped_targets | passthrough_headers
    missing_required = sorted(REQUIRED_MAPPED_FIELDS - effective_fields)

    if unknown_targets or missing_required:
        parts: List[str] = []
        if unknown_targets:
            parts.append(f"unknown target fields: {', '.join(unknown_targets)}")
        if missing_required:
            parts.append(f"missing required mappings: {', '.join(missing_required)}")
        raise InvalidColumnMappingError(
            message=f"Invalid column_mapping ({'; '.join(parts)}).",
            unknown_target_fields=unknown_targets,
            missing_required_mappings=missing_required,
        )


class VitalSignsInput(BaseModel):
    """Optional vital signs recorded during a Nigerian clinic visit."""

    systolic_bp: Optional[float] = Field(default=None, ge=40, le=320, examples=[128])
    diastolic_bp: Optional[float] = Field(default=None, ge=20, le=200, examples=[82])
    temperature_c: Optional[float] = Field(default=None, ge=30.0, le=45.0, examples=[38.4])
    weight_kg: Optional[float] = Field(default=None, gt=0.5, le=350.0, examples=[72.5])
    muac_cm: Optional[float] = Field(
        default=None,
        ge=5.0,
        le=60.0,
        description="Mid-Upper Arm Circumference in cm (LOINC 56072-2).",
        examples=[13.8],
    )


class LabResultInput(BaseModel):
    """Legacy laboratory test result mapped to FHIR Observation + DiagnosticReport."""

    test_name: str = Field(..., min_length=2, max_length=150, examples=["Malaria RDT (Pf)"])
    loinc_code: Optional[str] = Field(default=None, examples=["70569-9"])
    value: str = Field(..., min_length=1, max_length=100, examples=["Positive"])
    unit: Optional[str] = Field(default=None, max_length=40, examples=["mg/dL"])
    interpretation: Optional[str] = Field(default=None, examples=["Positive"])

    @field_validator("loinc_code")
    @classmethod
    def validate_loinc(cls, value: Optional[str]) -> Optional[str]:
        return normalize_loinc(value)


class ImmunizationInput(BaseModel):
    """Legacy immunization/vaccination event aligned with routine vaccine schedules."""

    vaccine_name: str = Field(..., min_length=2, max_length=150, examples=["Pentavalent (DTP-HepB-Hib)"])
    vaccine_code: Optional[str] = Field(default=None, max_length=40, examples=["198"])
    dose_number: Optional[int] = Field(default=None, ge=1, le=12, examples=[2])
    lot_number: Optional[str] = Field(default=None, max_length=64, examples=["NG-EPI-2026-88B"])
    administration_date: Optional[str] = Field(default=None, examples=["2026-10-14"])

    @field_validator("administration_date")
    @classmethod
    def validate_admin_date(cls, value: Optional[str]) -> Optional[str]:
        if value is None or not value.strip():
            return None
        return parse_encounter_datetime(value)


class MedicationInput(BaseModel):
    """Legacy prescription order mapped to FHIR MedicationRequest."""

    medication_name: str = Field(..., min_length=2, max_length=180, examples=["Artemether-Lumefantrine 20/120mg"])
    dosage_text: str = Field(..., min_length=2, max_length=250, examples=["4 tablets twice daily after meals for 3 days"])
    route: Optional[str] = Field(default="Oral", max_length=60, examples=["Oral"])
    frequency: Optional[str] = Field(default=None, max_length=80, examples=["BID (Twice Daily)"])
    duration_days: Optional[int] = Field(default=None, ge=1, le=365, examples=[3])


class LegacyPatientRecord(BaseModel):
    """Legacy Nigerian clinic/EMR patient demographic record."""

    facility_code: str = Field(..., min_length=2, max_length=64, examples=["NG-LA-HFR-00412"])
    hospital_patient_id: str = Field(..., min_length=1, max_length=64, examples=["LGH/2026/08419"])
    nin: Optional[str] = Field(default=None, examples=["28491038471"])
    surname: str = Field(..., min_length=1, max_length=100, examples=["Adebayo"])
    other_names: str = Field(..., min_length=1, max_length=150, examples=["Chinedu Oluwaseun"])
    gender: str = Field(..., examples=["M"])
    date_of_birth: str = Field(..., examples=["14/08/1988"])
    phone_number: Optional[str] = Field(default=None, examples=["08031234567"])
    address_line: str = Field(..., min_length=2, max_length=250, examples=["14 Bode Thomas Street, Surulere"])
    lga: str = Field(..., min_length=2, max_length=100, examples=["Surulere"])
    state: str = Field(..., min_length=2, max_length=64, examples=["Lagos"])

    _normalization_warnings: List[str] = PrivateAttr(default_factory=list)

    @field_validator("facility_code", "hospital_patient_id", "surname", "other_names", "address_line", "lga")
    @classmethod
    def strip_non_empty(cls, value: str) -> str:
        cleaned = " ".join(str(value).strip().split())
        if not cleaned:
            raise ValueError("Field cannot be blank or whitespace only.")
        return cleaned

    @field_validator("state")
    @classmethod
    def validate_state(cls, value: str) -> str:
        return str(normalize_nigerian_state(value).value or value)

    @field_validator("nin")
    @classmethod
    def validate_nin(cls, value: Optional[str]) -> Optional[str]:
        return normalize_nin(value)

    @field_validator("gender")
    @classmethod
    def validate_gender(cls, value: str) -> str:
        return normalize_gender(value)

    @field_validator("date_of_birth")
    @classmethod
    def validate_dob(cls, value: str) -> str:
        return parse_legacy_date(value, allow_future=False)

    @field_validator("phone_number")
    @classmethod
    def validate_phone(cls, value: Optional[str]) -> Optional[str]:
        return normalize_nigerian_phone_with_diagnostics(value).value

    def model_post_init(self, __context: Any) -> None:
        # Capture non-blocking phone & state warnings without breaking Pydantic validation
        warnings_list: List[str] = []
        if self.phone_number is None:
            warnings_list.append("phone_number omitted; Patient.telecom was left empty.")
        else:
            warnings_list.extend(normalize_nigerian_phone_with_diagnostics(self.phone_number).warnings)

        warnings_list.extend(normalize_nigerian_state(self.state).warnings)
        self._normalization_warnings = warnings_list

    @property
    def warnings(self) -> List[str]:
        """Return non-blocking normalization warnings collected for this record."""
        return list(self._normalization_warnings)


class LegacyEncounterRecord(LegacyPatientRecord):
    """Legacy Nigerian clinic visit combining patient, encounter, diagnosis, vitals, labs, vaccines, and meds."""

    encounter_date: str = Field(..., examples=["2026-10-14"])
    visit_type: VisitType = Field(..., examples=["outpatient"])
    diagnosis_text: str = Field(..., min_length=2, max_length=300, examples=["Uncomplicated Plasmodium falciparum malaria"])
    icd10_code: Optional[str] = Field(default=None, examples=["B50.9"])
    vitals: Optional[VitalSignsInput] = Field(default=None)
    lab_results: List[LabResultInput] = Field(default_factory=list)
    immunizations: List[ImmunizationInput] = Field(default_factory=list)
    medications: List[MedicationInput] = Field(default_factory=list)

    @field_validator("visit_type", mode="before")
    @classmethod
    def normalize_visit_type(cls, value: object) -> str:
        if isinstance(value, VisitType):
            return value.value
        if isinstance(value, str):
            return value.strip().lower()
        raise ValueError("visit_type must be one of: outpatient, emergency, inpatient.")

    @field_validator("encounter_date")
    @classmethod
    def validate_encounter_date(cls, value: str) -> str:
        return parse_encounter_datetime(value)

    @field_validator("diagnosis_text")
    @classmethod
    def clean_diagnosis(cls, value: str) -> str:
        cleaned = " ".join(str(value).strip().split())
        if not cleaned:
            raise ValueError("diagnosis_text cannot be blank.")
        return cleaned

    @field_validator("icd10_code")
    @classmethod
    def validate_icd10(cls, value: Optional[str]) -> Optional[str]:
        return normalize_icd10(value)


class BatchTranslationRequest(BaseModel):
    """Batch legacy export conversion request with optional custom EMR column mapping."""

    records: List[Dict[str, Any]] = Field(..., min_length=1)
    column_mapping: Dict[str, str] = Field(
        default_factory=dict,
        description="Optional mapping of legacy export column names to canonical bridge field names.",
    )


def apply_column_mapping(
    raw_row: Dict[str, Any],
    column_mapping: Dict[str, str],
) -> Dict[str, Any]:
    """Remap legacy column headers into canonical LegacyEncounterRecord structure."""
    mapped: Dict[str, Any] = {}
    for raw_key, raw_val in raw_row.items():
        target_key = column_mapping.get(raw_key, raw_key)
        if target_key == "__ignore__":
            continue
        if "." in target_key:
            parent, child = target_key.split(".", 1)
            nested = mapped.setdefault(parent, {})
            if isinstance(nested, dict):
                nested[child] = raw_val
        else:
            mapped[target_key] = raw_val

    vitals = mapped.get("vitals")
    if isinstance(vitals, dict):
        cleaned_vitals = {
            k: v for k, v in vitals.items() if v is not None and str(v).strip() != ""
        }
        if cleaned_vitals:
            mapped["vitals"] = cleaned_vitals
        else:
            mapped.pop("vitals", None)

    return mapped

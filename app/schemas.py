"""Pydantic input models and deterministic Nigerian data normalizers."""

from __future__ import annotations

import re
from datetime import date, datetime
from enum import Enum
from typing import Any, Dict, List, Optional

from pydantic import BaseModel, Field, field_validator


class VisitType(str, Enum):
    """Supported legacy clinic encounter types mapped to HL7 v3-ActCode."""

    OUTPATIENT = "outpatient"
    EMERGENCY = "emergency"
    INPATIENT = "inpatient"


_GENDER_MAP = {
    "m": "male",
    "male": "male",
    "f": "female",
    "female": "female",
    "o": "other",
    "other": "other",
    "u": "unknown",
    "unk": "unknown",
    "unknown": "unknown",
}

_PHONE_DIGIT_RE = re.compile(r"[^\d+]")
_NIN_RE = re.compile(r"^\d{11}$")
_ICD10_RE = re.compile(r"^[A-TV-Z][0-9][0-9AB](?:\.[0-9A-TV-Z]{1,4})?$")
_LOINC_RE = re.compile(r"^\d{1,7}-\d$")


def normalize_nigerian_phone(raw_phone: str) -> str:
    """Normalize Nigerian local/national phone numbers to strict E.164 (+234...)."""
    cleaned = _PHONE_DIGIT_RE.sub("", raw_phone.strip())
    if not cleaned:
        raise ValueError("Phone number cannot be empty.")

    if cleaned.startswith("+234"):
        digits = cleaned[4:]
    elif cleaned.startswith("234") and len(cleaned) >= 13:
        digits = cleaned[3:]
    elif cleaned.startswith("0") and len(cleaned) == 11:
        digits = cleaned[1:]
    else:
        raise ValueError(
            "Invalid Nigerian phone number. Expected 11-digit local format "
            "(080/081/070/090/091) or +234 E.164 format."
        )

    if len(digits) != 10 or not digits.isdigit() or digits[0] not in {"7", "8", "9"}:
        raise ValueError(
            "Invalid Nigerian mobile subscriber number after country code (+234). "
            "Expected 10 digits starting with 7, 8, or 9."
        )

    return f"+234{digits}"


def normalize_gender(raw_gender: str) -> str:
    """Map legacy clinic gender strings to HL7 FHIR R4 administrative gender."""
    key = raw_gender.strip().lower()
    if key not in _GENDER_MAP:
        raise ValueError(
            f"Unsupported gender '{raw_gender}'. Expected one of: "
            "M, F, Male, Female, Other, Unknown."
        )
    return _GENDER_MAP[key]


def parse_legacy_date(raw_date: str, allow_future: bool = False) -> str:
    """Parse YYYY-MM-DD or DD/MM/YYYY (or DD-MM-YYYY) into ISO-8601 YYYY-MM-DD."""
    text = raw_date.strip()
    if not text:
        raise ValueError("Date value cannot be empty.")

    parsed: Optional[date] = None
    for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y"):
        try:
            parsed = datetime.strptime(text, fmt).date()
            break
        except ValueError:
            continue

    if parsed is None:
        raise ValueError(
            f"Invalid date '{raw_date}'. Supported formats: YYYY-MM-DD or DD/MM/YYYY."
        )

    if not allow_future and parsed > date.today():
        raise ValueError(f"Date '{parsed.isoformat()}' cannot be in the future.")

    return parsed.isoformat()


def parse_encounter_datetime(raw_dt: str) -> str:
    """Parse date or ISO datetime string into FHIR R4 dateTime / date string."""
    text = raw_dt.strip()
    if not text:
        raise ValueError("Encounter date cannot be empty.")

    iso_candidate = text.replace("Z", "+00:00")
    try:
        dt = datetime.fromisoformat(iso_candidate)
        if dt.tzinfo is None:
            return dt.strftime("%Y-%m-%dT%H:%M:%S+01:00")
        return dt.isoformat()
    except ValueError:
        pass

    for fmt in ("%d/%m/%Y %H:%M", "%d/%m/%Y %H:%M:%S"):
        try:
            dt = datetime.strptime(text, fmt)
            return dt.strftime("%Y-%m-%dT%H:%M:%S+01:00")
        except ValueError:
            continue

    return parse_legacy_date(text, allow_future=True)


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
    interpretation: Optional[str] = Field(
        default=None,
        description="Optional interpretation code or label (Normal, High, Low, Positive, Negative).",
        examples=["Positive"],
    )

    @field_validator("loinc_code")
    @classmethod
    def validate_loinc(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            return None
        if not _LOINC_RE.match(cleaned):
            raise ValueError(f"Invalid LOINC code '{value}'. Expected numeric format like '70569-9'.")
        return cleaned


class ImmunizationInput(BaseModel):
    """Legacy immunization/vaccination event aligned with Nigeria EPI schedules."""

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
    phone_number: str = Field(..., examples=["08031234567"])
    address_line: str = Field(..., min_length=2, max_length=250, examples=["14 Bode Thomas Street, Surulere"])
    lga: str = Field(..., min_length=2, max_length=100, examples=["Surulere"])
    state: str = Field(..., min_length=2, max_length=64, examples=["Lagos"])

    @field_validator("facility_code", "hospital_patient_id", "surname", "other_names", "address_line", "lga", "state")
    @classmethod
    def strip_non_empty(cls, value: str) -> str:
        cleaned = " ".join(value.strip().split())
        if not cleaned:
            raise ValueError("Field cannot be blank or whitespace only.")
        return cleaned

    @field_validator("nin")
    @classmethod
    def validate_nin(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = re.sub(r"[\s-]", "", value.strip())
        if not cleaned:
            return None
        if not _NIN_RE.match(cleaned):
            raise ValueError("NIN must be exactly 11 digits when provided.")
        return cleaned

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
    def validate_phone(cls, value: str) -> str:
        return normalize_nigerian_phone(value)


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
        cleaned = " ".join(value.strip().split())
        if not cleaned:
            raise ValueError("diagnosis_text cannot be blank.")
        return cleaned

    @field_validator("icd10_code")
    @classmethod
    def validate_icd10(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip().upper()
        if not cleaned:
            return None
        if not _ICD10_RE.match(cleaned):
            raise ValueError(
                f"Invalid ICD-10 code '{value}'. Expected format such as 'B50.9' or 'I10'."
            )
        return cleaned


class BatchTranslationRequest(BaseModel):
    """Batch legacy export conversion request with optional custom EMR column mapping."""

    records: List[Dict[str, Any]] = Field(..., min_length=1, max_length=500)
    column_mapping: Dict[str, str] = Field(
        default_factory=dict,
        description="Optional mapping of legacy export column names to canonical bridge field names.",
    )


def apply_column_mapping(
    raw_row: Dict[str, Any],
    column_mapping: Dict[str, str],
) -> Dict[str, Any]:
    """Remap legacy column headers into canonical LegacyEncounterRecord structure.

    Supports dotted nested keys such as 'vitals.temperature_c' or 'vitals.muac_cm'.
    """
    mapped: Dict[str, Any] = {}
    for raw_key, raw_val in raw_row.items():
        target_key = column_mapping.get(raw_key, raw_key)
        if "." in target_key:
            parent, child = target_key.split(".", 1)
            nested = mapped.setdefault(parent, {})
            if isinstance(nested, dict):
                nested[child] = raw_val
        else:
            mapped[target_key] = raw_val

    # Clean empty optional nested vitals strings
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

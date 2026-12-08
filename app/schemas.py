"""Pydantic input models and deterministic Nigerian data normalizers."""

from __future__ import annotations

import re
from datetime import date, datetime
from enum import Enum
from typing import Optional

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


def normalize_nigerian_phone(raw_phone: str) -> str:
    """Normalize Nigerian local/national phone numbers to strict E.164 (+234...).

    Examples:
        0803 123 4567  -> +2348031234567
        0701-234-5678  -> +2347012345678
        2348091112222  -> +2348091112222
        +2348123456789 -> +2348123456789
    """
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

    # Try full ISO-8601 datetime first
    iso_candidate = text.replace("Z", "+00:00")
    try:
        dt = datetime.fromisoformat(iso_candidate)
        if dt.tzinfo is None:
            return dt.strftime("%Y-%m-%dT%H:%M:%S+01:00")
        return dt.isoformat()
    except ValueError:
        pass

    # Fall back to DD/MM/YYYY HH:MM or pure date
    for fmt in ("%d/%m/%Y %H:%M", "%d/%m/%Y %H:%M:%S"):
        try:
            dt = datetime.strptime(text, fmt)
            return dt.strftime("%Y-%m-%dT%H:%M:%S+01:00")
        except ValueError:
            continue

    return parse_legacy_date(text, allow_future=True)


class LegacyPatientRecord(BaseModel):
    """Legacy Nigerian clinic/EMR patient demographic record."""

    facility_code: str = Field(
        ...,
        min_length=2,
        max_length=64,
        description="Nigeria Health Facility Registry (HFR) facility identifier.",
        examples=["NG-LA-HFR-00412"],
    )
    hospital_patient_id: str = Field(
        ...,
        min_length=1,
        max_length=64,
        description="Local clinic folder or medical record number.",
        examples=["LGH/2026/08419"],
    )
    nin: Optional[str] = Field(
        default=None,
        description="Optional 11-digit National Identification Number (NIMC).",
        examples=["28491038471"],
    )
    surname: str = Field(..., min_length=1, max_length=100, examples=["Adebayo"])
    other_names: str = Field(..., min_length=1, max_length=150, examples=["Chinedu Oluwaseun"])
    gender: str = Field(..., examples=["M"])
    date_of_birth: str = Field(..., examples=["14/08/1988"])
    phone_number: str = Field(..., examples=["08031234567"])
    address_line: str = Field(..., min_length=2, max_length=250, examples=["14 Bode Thomas Street, Surulere"])
    lga: str = Field(..., min_length=2, max_length=100, description="Local Government Area", examples=["Surulere"])
    state: str = Field(..., min_length=2, max_length=64, description="Nigerian State or FCT", examples=["Lagos"])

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
    """Legacy Nigerian clinic visit combining patient demographics, encounter, and diagnosis."""

    encounter_date: str = Field(..., examples=["2026-10-14"])
    visit_type: VisitType = Field(..., examples=["outpatient"])
    diagnosis_text: str = Field(..., min_length=2, max_length=300, examples=["Uncomplicated Plasmodium falciparum malaria"])
    icd10_code: Optional[str] = Field(default=None, examples=["B50.9"])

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

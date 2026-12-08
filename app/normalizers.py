"""Deterministic, transparent normalizers for messy Nigerian clinic data."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date, datetime
from typing import List, Optional

STANDARD_NG_MOBILE_PREFIXES = {"70", "71", "80", "81", "90", "91"}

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

_FORMAT_STRIP_RE = re.compile(r"[\s\-().]+")
_NIN_RE = re.compile(r"^\d{11}$")
_ICD10_RE = re.compile(r"^[A-TV-Z][0-9][0-9AB](?:\.[0-9A-TV-Z]{1,4})?$")
_LOINC_RE = re.compile(r"^\d{1,7}-\d$")


@dataclass(frozen=True)
class NormalizationResult:
    """Structured normalization result carrying normalized value and non-blocking warnings."""

    value: Optional[str]
    warnings: List[str] = field(default_factory=list)


def normalize_nigerian_phone_with_diagnostics(
    raw_phone: Optional[str],
) -> NormalizationResult:
    """Normalize optional Nigerian phone input to E.164 (+234XXXXXXXXXX) with warnings.

    Rules:
    - Omitted or blank phone inputs return ``value=None`` with a non-blocking advisory
      warning so patient records without a phone number still convert cleanly.
    - Strips spaces, dashes, parentheses, and dots cleanly.
    - Rejects non-digit garbage (e.g., ``N/A``, ``none``), all-zero/repeated digits
      (``0000000000``), truncated/overlong lengths, and foreign/multi-country traps.
    - Accepts standard Nigerian mobile prefixes (``70``, ``71``, ``80``, ``81``, ``90``,
      ``91``) cleanly; normalizes valid 10-digit national numbers with other prefixes
      (e.g., landlines or newer NCC blocks) while surfacing a non-blocking warning.
    """
    if raw_phone is None or not str(raw_phone).strip():
        return NormalizationResult(
            value=None,
            warnings=["phone_number omitted; Patient.telecom was left empty."],
        )

    raw_text = str(raw_phone).strip()
    cleaned = _FORMAT_STRIP_RE.sub("", raw_text)

    if not cleaned:
        return NormalizationResult(
            value=None,
            warnings=["phone_number omitted; Patient.telecom was left empty."],
        )

    # Reject non-numeric garbage or embedded '+' signs
    if cleaned.count("+") > 1 or ("+" in cleaned and not cleaned.startswith("+")):
        raise ValueError(
            f"Invalid Nigerian phone number '{raw_text}': malformed '+' placement."
        )

    digits_check = cleaned[1:] if cleaned.startswith("+") else cleaned
    if not digits_check.isdigit():
        raise ValueError(
            f"Invalid Nigerian phone number '{raw_text}': contains non-numeric characters."
        )

    if cleaned.startswith("+"):
        if not cleaned.startswith("+234"):
            raise ValueError(
                f"Invalid Nigerian phone number '{raw_text}': foreign or unsupported country code (expected +234)."
            )
        national_digits = cleaned[4:]
        if national_digits.startswith("234") and len(national_digits) > 10:
            raise ValueError(
                f"Invalid Nigerian phone number '{raw_text}': duplicate country code '+234234...'."
            )
    elif cleaned.startswith("234") and len(cleaned) >= 11:
        national_digits = cleaned[3:]
    elif cleaned.startswith("0") and len(cleaned) == 11:
        national_digits = cleaned[1:]
    else:
        raise ValueError(
            f"Invalid Nigerian phone number '{raw_text}'. Expected 11-digit local format "
            "(e.g. 08031234567) or +234 followed by 10 national digits."
        )

    if len(national_digits) != 10:
        raise ValueError(
            f"Invalid Nigerian phone number '{raw_text}': expected 10 national digits after +234, got {len(national_digits)}."
        )

    if national_digits[0] == "0" or len(set(national_digits)) == 1:
        raise ValueError(
            f"Invalid Nigerian phone number '{raw_text}': cannot be all zeros, repeating digits, or start with 0 after +234."
        )

    normalized = f"+234{national_digits}"
    prefix = national_digits[:2]
    if prefix in STANDARD_NG_MOBILE_PREFIXES:
        return NormalizationResult(value=normalized, warnings=[])

    return NormalizationResult(
        value=normalized,
        warnings=[
            f"Unusual or fixed-line Nigerian prefix '{prefix}' on '{raw_text}' normalized to '{normalized}'."
        ],
    )


def normalize_nigerian_phone(raw_phone: str) -> str:
    """Strictly normalize a required Nigerian phone string to E.164 (+234XXXXXXXXXX)."""
    result = normalize_nigerian_phone_with_diagnostics(raw_phone)
    if result.value is None:
        raise ValueError("Phone number cannot be empty.")
    return result.value


def normalize_gender(raw_gender: str) -> str:
    """Map legacy clinic gender strings to HL7 FHIR R4 administrative gender."""
    key = str(raw_gender).strip().lower()
    if key not in _GENDER_MAP:
        raise ValueError(
            f"Unsupported gender '{raw_gender}'. Expected one of: "
            "M, F, Male, Female, Other, Unknown."
        )
    return _GENDER_MAP[key]


def parse_legacy_date(raw_date: str, allow_future: bool = False) -> str:
    """Parse YYYY-MM-DD, DD/MM/YYYY, or DD-MM-YYYY into ISO-8601 YYYY-MM-DD.

    Slash-separated dates explicitly follow Nigerian day-first convention (DD/MM/YYYY),
    so ``14/08/1988`` parses as ``1988-08-14`` and impossible dates like ``31/02/2024`` fail.
    """
    text = str(raw_date).strip()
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
            f"Invalid calendar date '{raw_date}'. Supported formats: YYYY-MM-DD, DD/MM/YYYY (day-first), or DD-MM-YYYY."
        )

    if not allow_future and parsed > date.today():
        raise ValueError(f"Date '{parsed.isoformat()}' cannot be in the future.")

    return parsed.isoformat()


def parse_encounter_datetime(raw_dt: str) -> str:
    """Parse date or ISO datetime string into FHIR R4 dateTime / date string."""
    text = str(raw_dt).strip()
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


def normalize_nin(raw_nin: Optional[str]) -> Optional[str]:
    """Validate optional 11-digit Nigerian National Identification Number (NIMC)."""
    if raw_nin is None:
        return None
    cleaned = re.sub(r"[\s-]", "", str(raw_nin).strip())
    if not cleaned:
        return None
    if not _NIN_RE.match(cleaned):
        raise ValueError("NIN must be exactly 11 digits when provided.")
    return cleaned


def normalize_icd10(raw_icd10: Optional[str]) -> Optional[str]:
    """Normalize and validate optional ICD-10 diagnosis code."""
    if raw_icd10 is None:
        return None
    cleaned = str(raw_icd10).strip().upper()
    if not cleaned:
        return None
    if not _ICD10_RE.match(cleaned):
        raise ValueError(
            f"Invalid ICD-10 code '{raw_icd10}'. Expected format such as 'B50.9' or 'I10'."
        )
    return cleaned


def normalize_loinc(raw_loinc: Optional[str]) -> Optional[str]:
    """Validate optional LOINC code format."""
    if raw_loinc is None:
        return None
    cleaned = str(raw_loinc).strip()
    if not cleaned:
        return None
    if not _LOINC_RE.match(cleaned):
        raise ValueError(
            f"Invalid LOINC code '{raw_loinc}'. Expected numeric format like '70569-9'."
        )
    return cleaned


NIGERIAN_STATES = {
    "Abia",
    "Adamawa",
    "Akwa Ibom",
    "Anambra",
    "Bauchi",
    "Bayelsa",
    "Benue",
    "Borno",
    "Cross River",
    "Delta",
    "Ebonyi",
    "Edo",
    "Ekiti",
    "Enugu",
    "FCT Abuja",
    "Gombe",
    "Imo",
    "Jigawa",
    "Kaduna",
    "Kano",
    "Katsina",
    "Kebbi",
    "Kogi",
    "Kwara",
    "Lagos",
    "Nasarawa",
    "Niger",
    "Ogun",
    "Ondo",
    "Osun",
    "Oyo",
    "Plateau",
    "Rivers",
    "Sokoto",
    "Taraba",
    "Yobe",
    "Zamfara",
}

_STATE_CANONICAL_LOOKUP = {state.lower(): state for state in NIGERIAN_STATES}
_STATE_ALIASES = {
    "fct": "FCT Abuja",
    "abuja": "FCT Abuja",
    "abuja fct": "FCT Abuja",
    "fct abuja": "FCT Abuja",
    "fct - abuja": "FCT Abuja",
    "federal capital territory": "FCT Abuja",
    "nassarawa": "Nasarawa",
    "akwa-ibom": "Akwa Ibom",
    "cross-river": "Cross River",
}


def normalize_nigerian_state(raw_state: str) -> NormalizationResult:
    """Normalize common Nigerian state/FCT variants cleanly with advisory warning on unknown names."""
    cleaned = " ".join(str(raw_state).strip().split())
    if len(cleaned) < 2:
        raise ValueError("State must be at least 2 characters.")

    lowered = cleaned.lower()
    if lowered.endswith(" state") and len(lowered) > 6:
        lowered_base = lowered[:-6].strip()
    else:
        lowered_base = lowered

    if lowered_base in _STATE_ALIASES:
        return NormalizationResult(value=_STATE_ALIASES[lowered_base], warnings=[])
    if lowered_base in _STATE_CANONICAL_LOOKUP:
        return NormalizationResult(value=_STATE_CANONICAL_LOOKUP[lowered_base], warnings=[])

    return NormalizationResult(
        value=cleaned,
        warnings=[
            f"Unrecognized Nigerian state '{cleaned}' retained verbatim; verify spelling against Nigeria 36 states + FCT."
        ],
    )


_NHIA_RE = re.compile(r"^[A-Za-z0-9\-/]{5,32}$")


def normalize_nhia_id(raw_nhia: Optional[str]) -> Optional[str]:
    """Validate optional NHIA enrollee/policy number cleanly."""
    if raw_nhia is None:
        return None
    cleaned = re.sub(r"\s+", "", str(raw_nhia).strip()).upper()
    if not cleaned:
        return None
    if not _NHIA_RE.match(cleaned):
        raise ValueError(
            f"Invalid NHIA Enrollee ID '{raw_nhia}'. Expected 5-32 alphanumeric/dash/slash characters."
        )
    return cleaned


def compute_age_years(dob_iso: str, reference_date: Optional[str] = None) -> int:
    """Compute completed integer years of age from ISO birthDate."""
    dob = date.fromisoformat(dob_iso[:10])
    ref = date.fromisoformat(reference_date[:10]) if reference_date else date.today()
    years = ref.year - dob.year - ((ref.month, ref.day) < (dob.month, dob.day))
    return max(0, years)



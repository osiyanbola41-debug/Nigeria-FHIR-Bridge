"""Deterministic 100% synthetic Nigerian FHIR R4 dataset generator across all 36 states + FCT."""

from __future__ import annotations

import argparse
import json
import random
from datetime import date, timedelta
from pathlib import Path
from typing import Any, Dict, List

from app.mapper import translate_visit_bundle
from app.normalizers import NIGERIAN_STATES

_SURNAMES = [
    "Adebayo", "Okafor", "Ibrahim", "Bello", "Okonkwo", "Ogunleye", "Eze", "Danjuma",
    "Nwachukwu", "Suleiman", "Balogun", "Chukwu", "Abdullahi", "Adeyemi", "Ojo", "Musa",
]
_GIVEN_NAMES = [
    ("M", "Chinedu Oluwaseun"),
    ("F", "Zainab Amina"),
    ("F", "Ngozi Blessing"),
    ("M", "Tunde Babatunde"),
    ("F", "Chioma Grace"),
    ("M", "Yusuf Abdullahi"),
    ("M", "Osaze Emmanuel"),
    ("F", "Amaka Joy"),
]
_PREFIXES = ["0803", "0805", "0806", "0812", "0701", "0708", "0902", "0915"]
_DIAGNOSES = [
    ("Uncomplicated Plasmodium falciparum malaria", "B50.9", "Artemether-Lumefantrine 20/120mg"),
    ("Essential (primary) hypertension", "I10", "Amlodipine 10mg Tablet"),
    ("Routine childhood immunization encounter", "Z23", None),
    ("Acute upper respiratory infection", "J06.9", "Amoxicillin 500mg Capsule"),
    ("Moderate acute malnutrition screening", "E44.0", "Ready-to-Use Therapeutic Food"),
]

_STATE_CODE_ABBR: Dict[str, str] = {
    state: "".join(word[0] for word in state.split())[:2].upper().ljust(2, "X")
    for state in sorted(NIGERIAN_STATES)
}


def generate_synthetic_records(
    count: int = 37,
    seed: int = 42,
    anonymize: bool = False,
) -> List[Dict[str, Any]]:
    """Generate synthetic Nigerian clinical visit payloads covering all 36 states + FCT Abuja."""
    rng = random.Random(seed)
    states_sorted = sorted(NIGERIAN_STATES)
    outputs: List[Dict[str, Any]] = []
    ref_today = date(2026, 10, 15)

    for idx in range(count):
        state = states_sorted[idx % len(states_sorted)]
        abbr = _STATE_CODE_ABBR[state]
        facility_code = f"NG-{abbr}-HFR-{(idx % 900) + 100:05d}"
        gender, given = rng.choice(_GIVEN_NAMES)
        surname = rng.choice(_SURNAMES)
        age_days = rng.randint(240, 24000)
        dob = (ref_today - timedelta(days=age_days)).strftime("%d/%m/%Y")
        dx_text, icd10, med_name = rng.choice(_DIAGNOSES)

        raw_record: Dict[str, Any] = {
            "facility_code": facility_code,
            "hospital_patient_id": f"{abbr}/2026/{idx + 1001:05d}",
            "nin": f"{rng.randint(10000000000, 99999999999)}" if idx % 3 != 1 else None,
            "surname": surname,
            "other_names": given,
            "gender": gender,
            "date_of_birth": dob,
            "phone_number": f"{rng.choice(_PREFIXES)}{rng.randint(1000000, 9999999)}",
            "address_line": f"{rng.randint(1, 120)} Synthetic Clinic Road",
            "lga": f"{state.split()[0]} Central",
            "state": state,
            "encounter_date": "2026-10-15",
            "visit_type": rng.choice(["outpatient", "outpatient", "emergency", "inpatient"]),
            "diagnosis_text": dx_text,
            "icd10_code": icd10,
            "vitals": {
                "temperature_c": round(rng.uniform(36.4, 39.2), 1),
                "weight_kg": round(rng.uniform(8.5, 86.0), 1),
                "muac_cm": round(rng.uniform(11.2, 29.0), 1) if age_days < 2000 else None,
            },
            "medications": (
                [{"medication_name": med_name, "dosage_text": "Per Nigerian Standard Treatment Guidelines", "route": "Oral", "duration_days": 5}]
                if med_name
                else []
            ),
            "immunizations": (
                [{"vaccine_name": "Pentavalent (DTP-HepB-Hib)", "vaccine_code": "198", "dose_number": 2}]
                if icd10 == "Z23"
                else []
            ),
        }
        bundle = translate_visit_bundle(raw_record, anonymize=anonymize)
        outputs.append({"source_record": raw_record, "fhir_bundle": bundle})

    return outputs


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Generate 100% synthetic Nigerian FHIR R4 bundles across all 36 states and FCT Abuja."
    )
    parser.add_argument("--count", type=int, default=37, help="Number of synthetic visits to generate (default: 37).")
    parser.add_argument("--seed", type=int, default=42, help="Deterministic PRNG seed.")
    parser.add_argument("--anonymize", action="store_true", help="Apply NDPA 2023 salted de-identification.")
    parser.add_argument("-o", "--output", type=str, default="", help="Optional output JSON file path.")
    args = parser.parse_args()

    dataset = generate_synthetic_records(count=args.count, seed=args.seed, anonymize=args.anonymize)
    payload_text = json.dumps(dataset, indent=2)
    if args.output:
        Path(args.output).write_text(payload_text, encoding="utf-8")
        print(f"Wrote {len(dataset)} synthetic Nigerian FHIR bundles to {args.output}")
    else:
        print(payload_text)


if __name__ == "__main__":
    main()

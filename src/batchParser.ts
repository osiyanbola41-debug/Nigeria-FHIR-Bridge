import {
  computeAgeYears,
  translateLegacyRecord,
  type FieldErrorItem,
  type LegacyEncounterInput,
  type TranslationOptions,
  type VisitType,
} from "./fhirMapper.ts";

export interface CanonicalFieldMeta {
  key: string;
  label: string;
  required: boolean;
}

export const CANONICAL_FIELDS: CanonicalFieldMeta[] = [
  { key: "facility_code", label: "HFR Facility Code", required: true },
  { key: "hospital_patient_id", label: "Hospital Folder ID", required: true },
  { key: "nin", label: "NIN (11 digits)", required: false },
  { key: "surname", label: "Surname", required: true },
  { key: "other_names", label: "Other Names", required: true },
  { key: "gender", label: "Gender", required: true },
  { key: "date_of_birth", label: "Date of Birth", required: true },
  { key: "phone_number", label: "Mobile Phone (Optional)", required: false },
  { key: "address_line", label: "Street Address", required: true },
  { key: "lga", label: "LGA", required: true },
  { key: "state", label: "State", required: true },
  { key: "encounter_date", label: "Encounter Date", required: true },
  { key: "visit_type", label: "Visit Type", required: true },
  { key: "diagnosis_text", label: "Diagnosis Text", required: true },
  { key: "icd10_code", label: "ICD-10 Code", required: false },
  { key: "vitals.systolic_bp", label: "Systolic BP (mmHg)", required: false },
  { key: "vitals.diastolic_bp", label: "Diastolic BP (mmHg)", required: false },
  { key: "vitals.temperature_c", label: "Temperature (°C)", required: false },
  { key: "vitals.weight_kg", label: "Weight (kg)", required: false },
  { key: "vitals.muac_cm", label: "MUAC (cm)", required: false },
  { key: "nhia_enrollee_id", label: "NHIA Enrollee ID", required: false },
  { key: "nhia_scheme_name", label: "NHIA Scheme Name", required: false },
  { key: "referral_target_facility", label: "Referral Target Facility", required: false },
  { key: "referral_target_hfr_code", label: "Referral Target HFR Code", required: false },
  { key: "referral_reason", label: "Referral Reason", required: false },
  { key: "consent_status", label: "NDPA Consent Status", required: false },
  { key: "consent_purpose", label: "NDPA Consent Purpose", required: false },
  { key: "consent_guardian_name", label: "Consent Guardian Name (<18)", required: false },
];

export const ALLOWED_TARGET_FIELDS = new Set(CANONICAL_FIELDS.map((f) => f.key));
export const REQUIRED_MAPPED_FIELDS = new Set(
  CANONICAL_FIELDS.filter((f) => f.required).map((f) => f.key)
);

export interface ColumnMappingValidationResult {
  valid: boolean;
  unknown_target_fields: string[];
  missing_required_mappings: string[];
  allowed_target_fields: string[];
  message: string;
}

export function validateColumnMapping(
  columnMapping: Record<string, string>,
  availableHeaders?: string[]
): ColumnMappingValidationResult {
  const allowedList = Array.from(ALLOWED_TARGET_FIELDS).sort();
  if (!columnMapping || Object.keys(columnMapping).length === 0) {
    return {
      valid: true,
      unknown_target_fields: [],
      missing_required_mappings: [],
      allowed_target_fields: allowedList,
      message: "",
    };
  }

  const unknownTargets = Array.from(
    new Set(
      Object.values(columnMapping).filter(
        (target) => target !== "__ignore__" && !ALLOWED_TARGET_FIELDS.has(target)
      )
    )
  ).sort();

  const mappedTargets = new Set(
    Object.values(columnMapping).filter((target) => target !== "__ignore__")
  );
  const passthroughHeaders = new Set(
    (availableHeaders ?? []).filter(
      (h) => !(h in columnMapping) && ALLOWED_TARGET_FIELDS.has(h)
    )
  );
  const effectiveFields = new Set([...mappedTargets, ...passthroughHeaders]);
  const missingRequired = Array.from(REQUIRED_MAPPED_FIELDS)
    .filter((req) => !effectiveFields.has(req))
    .sort();

  if (unknownTargets.length > 0 || missingRequired.length > 0) {
    const parts: string[] = [];
    if (unknownTargets.length > 0) {
      parts.push(`unknown target fields: ${unknownTargets.join(", ")}`);
    }
    if (missingRequired.length > 0) {
      parts.push(`missing required mappings: ${missingRequired.join(", ")}`);
    }
    return {
      valid: false,
      unknown_target_fields: unknownTargets,
      missing_required_mappings: missingRequired,
      allowed_target_fields: allowedList,
      message: `Invalid column_mapping (${parts.join("; ")}).`,
    };
  }

  return {
    valid: true,
    unknown_target_fields: [],
    missing_required_mappings: [],
    allowed_target_fields: allowedList,
    message: "",
  };
}

const HEADER_ALIASES: Record<string, string> = {
  hfr_code: "facility_code",
  facility_id: "facility_code",
  facility_hfr_id: "facility_code",
  reporting_facility_hfr: "facility_code",
  hfr_facility_code: "facility_code",
  facility_code: "facility_code",
  folder_no: "hospital_patient_id",
  folder_number: "hospital_patient_id",
  patient_id: "hospital_patient_id",
  patient_identifier: "hospital_patient_id",
  case_epid_no: "hospital_patient_id",
  phc_card_no: "hospital_patient_id",
  hospital_patient_id: "hospital_patient_id",
  nin_no: "nin",
  nin_number: "nin",
  person_nin: "nin",
  nimc_nin: "nin",
  nin: "nin",
  last_name: "surname",
  family_name: "surname",
  person_lastname: "surname",
  client_surname: "surname",
  surname: "surname",
  first_names: "other_names",
  given_name: "other_names",
  person_firstname: "other_names",
  client_othernames: "other_names",
  other_names: "other_names",
  sex: "gender",
  person_sex: "gender",
  gender: "gender",
  dob_dmy: "date_of_birth",
  dob_ddmmyyyy: "date_of_birth",
  birthdate: "date_of_birth",
  person_birthdate: "date_of_birth",
  dob: "date_of_birth",
  date_of_birth: "date_of_birth",
  gsm: "phone_number",
  phone_no: "phone_number",
  person_phone: "phone_number",
  caregiver_gsm: "phone_number",
  mobile: "phone_number",
  phone: "phone_number",
  phone_number: "phone_number",
  street: "address_line",
  address_1: "address_line",
  person_street: "address_line",
  settlement_address: "address_line",
  address: "address_line",
  address_line: "address_line",
  lga_name: "lga",
  city_village_lga: "lga",
  district_lga: "lga",
  lga: "lga",
  state_name: "state",
  state_province: "state",
  region_state: "state",
  state: "state",
  visit_date: "encounter_date",
  encounter_datetime: "encounter_date",
  report_date: "encounter_date",
  clinic_date: "encounter_date",
  encounter_date: "encounter_date",
  care_setting: "visit_type",
  service_point: "visit_type",
  visit_type: "visit_type",
  diagnosis: "diagnosis_text",
  primary_diagnosis: "diagnosis_text",
  disease_confirmed: "diagnosis_text",
  provisional_diagnosis: "diagnosis_text",
  diagnosis_text: "diagnosis_text",
  icd10: "icd10_code",
  icd10_concept: "icd10_code",
  disease_icd10: "icd10_code",
  icd10_code: "icd10_code",
  systolic: "vitals.systolic_bp",
  bp_systolic: "vitals.systolic_bp",
  systolic_bp: "vitals.systolic_bp",
  diastolic: "vitals.diastolic_bp",
  bp_diastolic: "vitals.diastolic_bp",
  diastolic_bp: "vitals.diastolic_bp",
  temp_c: "vitals.temperature_c",
  body_temp_c: "vitals.temperature_c",
  temp_celsius: "vitals.temperature_c",
  temperature_c: "vitals.temperature_c",
  weight_kg: "vitals.weight_kg",
  muac_cm: "vitals.muac_cm",
  nhia_id: "nhia_enrollee_id",
  nhia_enrollee_id: "nhia_enrollee_id",
};

export function parseCsvRows(csvText: string): {
  headers: string[];
  rows: Record<string, string>[];
} {
  const lines: string[][] = [];
  let currentRow: string[] = [];
  let currentVal = "";
  let inQuotes = false;

  const text = csvText.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
  if (!text) return { headers: [], rows: [] };

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    const nextChar = text[i + 1];

    if (char === '"') {
      if (inQuotes && nextChar === '"') {
        currentVal += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === "," && !inQuotes) {
      currentRow.push(currentVal.trim());
      currentVal = "";
    } else if (char === "\n" && !inQuotes) {
      currentRow.push(currentVal.trim());
      if (currentRow.some((cell) => cell.length > 0)) {
        lines.push(currentRow);
      }
      currentRow = [];
      currentVal = "";
    } else {
      currentVal += char;
    }
  }
  currentRow.push(currentVal.trim());
  if (currentRow.some((cell) => cell.length > 0)) {
    lines.push(currentRow);
  }

  if (lines.length < 2) {
    return { headers: lines[0] ?? [], rows: [] };
  }

  const headers = lines[0];
  const rows = lines.slice(1).map((cells) => {
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      obj[h] = cells[idx] ?? "";
    });
    return obj;
  });

  return { headers, rows };
}

export function autoSuggestMapping(headers: string[]): Record<string, string> {
  const mapping: Record<string, string> = {};
  for (const h of headers) {
    const norm = h.trim().toLowerCase().replace(/[\s-]+/g, "_");
    if (HEADER_ALIASES[norm]) {
      mapping[h] = HEADER_ALIASES[norm];
    }
  }
  return mapping;
}

export function applyColumnMapping(
  rawRow: Record<string, unknown>,
  columnMapping: Record<string, string>
): LegacyEncounterInput {
  const mapped: Record<string, unknown> = {};
  const vitals: Record<string, unknown> = {};

  for (const [rawKey, rawVal] of Object.entries(rawRow)) {
    const targetKey = columnMapping[rawKey] ?? rawKey;
    if (!targetKey || targetKey === "__ignore__") continue;

    if (targetKey.startsWith("vitals.")) {
      const subKey = targetKey.slice("vitals.".length);
      const strVal = String(rawVal ?? "").trim();
      if (strVal !== "") {
        const num = Number(strVal);
        vitals[subKey] = Number.isNaN(num) ? strVal : num;
      }
    } else {
      mapped[targetKey] = rawVal;
    }
  }

  const existingVitals =
    typeof mapped.vitals === "object" && mapped.vitals !== null
      ? (mapped.vitals as Record<string, unknown>)
      : {};
  const mergedVitals = { ...existingVitals, ...vitals };
  if (Object.keys(mergedVitals).length > 0) {
    mapped.vitals = mergedVitals;
  }

  const rawPhone = mapped.phone_number;
  const phoneVal =
    rawPhone == null || String(rawPhone).trim() === "" ? null : String(rawPhone);

  const nhiaId = String(mapped.nhia_enrollee_id ?? "").trim();
  const nhiaScheme = String(mapped.nhia_scheme_name ?? "").trim();
  const refFac = String(mapped.referral_target_facility ?? "").trim();
  const refHfr = String(mapped.referral_target_hfr_code ?? "").trim();
  const refReason = String(mapped.referral_reason ?? "").trim();
  const cStatus = String(mapped.consent_status ?? "").trim();
  const cPurpose = String(mapped.consent_purpose ?? "").trim();
  const cGuardian = String(mapped.consent_guardian_name ?? "").trim();

  return {
    facility_code: String(mapped.facility_code ?? ""),
    hospital_patient_id: String(mapped.hospital_patient_id ?? ""),
    nin: mapped.nin ? String(mapped.nin) : null,
    surname: String(mapped.surname ?? ""),
    other_names: String(mapped.other_names ?? ""),
    gender: String(mapped.gender ?? ""),
    date_of_birth: String(mapped.date_of_birth ?? ""),
    phone_number: phoneVal,
    address_line: String(mapped.address_line ?? ""),
    lga: String(mapped.lga ?? ""),
    state: String(mapped.state ?? ""),
    encounter_date: String(mapped.encounter_date ?? ""),
    visit_type: (String(mapped.visit_type ?? "outpatient").toLowerCase() || "outpatient") as VisitType,
    diagnosis_text: String(mapped.diagnosis_text ?? ""),
    icd10_code: mapped.icd10_code ? String(mapped.icd10_code) : null,
    vitals: mapped.vitals as LegacyEncounterInput["vitals"],
    lab_results: Array.isArray(mapped.lab_results) ? mapped.lab_results : [],
    immunizations: Array.isArray(mapped.immunizations) ? mapped.immunizations : [],
    medications: Array.isArray(mapped.medications) ? mapped.medications : [],
    nhia_coverage: nhiaId
      ? {
          enrollee_id: nhiaId,
          scheme_name: nhiaScheme || "NHIA Formal Sector Social Health Insurance",
        }
      : (mapped.nhia_coverage as LegacyEncounterInput["nhia_coverage"]) ?? null,
    referral:
      refFac && refReason
        ? {
            target_facility_name: refFac,
            target_hfr_code: refHfr || null,
            reason: refReason,
          }
        : (mapped.referral as LegacyEncounterInput["referral"]) ?? null,
    consent:
      cStatus || cPurpose || cGuardian
        ? {
            status: (cStatus as "active" | "inactive" | "rejected") || "active",
            purpose: (cPurpose as "TREAT" | "HRES" | "HMARK") || "TREAT",
            guardian_name: cGuardian || null,
          }
        : (mapped.consent as LegacyEncounterInput["consent"]) ?? null,
  };
}

export interface BatchRowResult {
  row_index: number;
  status: "ok" | "error";
  hospital_patient_id: string;
  field: string | null;
  message: string;
  warnings: string[];
  errors: FieldErrorItem[];
  resource_count: number;
  bundle: Record<string, unknown> | null;
}

export interface Dhis2IdsrSummary {
  malaria_confirmed_by_age: {
    under_5: number;
    age_5_17: number;
    age_18_plus: number;
    total: number;
  };
  muac_nutrition_screening: {
    total_screened: number;
    severe_acute_malnutrition_lt_11_5cm: number;
    moderate_acute_malnutrition_11_5_to_12_4cm: number;
  };
  immunization_doses_by_antigen: Record<string, number>;
  referrals_initiated: number;
}

export interface BatchTranslationResponse {
  total: number;
  succeeded: number;
  failed: number;
  warnings_count: number;
  anonymized: boolean;
  profile_preset: string;
  dhis2_idsr_summary: Dhis2IdsrSummary;
  results: BatchRowResult[];
}

export function computeDhis2IdsrSummary(results: BatchRowResult[]): Dhis2IdsrSummary {
  const malaria = { under_5: 0, age_5_17: 0, age_18_plus: 0, total: 0 };
  let muacScreened = 0;
  let muacSam = 0;
  let muacMam = 0;
  const immTallies: Record<string, number> = {};
  let referrals = 0;

  for (const row of results) {
    if (row.status !== "ok" || !row.bundle) continue;
    const entries = (row.bundle.entry as Array<{ resource?: Record<string, unknown> }>) ?? [];
    const patientRes = entries.find((e) => e.resource?.resourceType === "Patient")?.resource;
    const dob = String(patientRes?.birthDate ?? "1990-01-01");
    const age = computeAgeYears(dob);

    for (const entry of entries) {
      const res = entry.resource ?? {};
      if (res.resourceType === "Condition") {
        const codeObj = res.code as { coding?: Array<{ code?: string }>; text?: string } | undefined;
        const icd = String(codeObj?.coding?.[0]?.code ?? "");
        const txt = String(codeObj?.text ?? "").toLowerCase();
        if (icd.startsWith("B50") || icd.startsWith("B51") || icd.startsWith("B54") || txt.includes("malaria")) {
          malaria.total += 1;
          if (age < 5) malaria.under_5 += 1;
          else if (age < 18) malaria.age_5_17 += 1;
          else malaria.age_18_plus += 1;
        }
      } else if (res.resourceType === "Observation") {
        const loinc = String(
          ((res.code as { coding?: Array<{ code?: string }> } | undefined)?.coding?.[0]?.code) ?? ""
        );
        if (loinc === "56072-2") {
          const val = (res.valueQuantity as { value?: number } | undefined)?.value;
          if (typeof val === "number") {
            muacScreened += 1;
            if (val < 11.5) muacSam += 1;
            else if (val < 12.5) muacMam += 1;
          }
        }
      } else if (res.resourceType === "Immunization") {
        const vName = String((res.vaccineCode as { text?: string } | undefined)?.text ?? "Unknown");
        immTallies[vName] = (immTallies[vName] ?? 0) + 1;
      } else if (res.resourceType === "ServiceRequest") {
        referrals += 1;
      }
    }
  }

  return {
    malaria_confirmed_by_age: malaria,
    muac_nutrition_screening: {
      total_screened: muacScreened,
      severe_acute_malnutrition_lt_11_5cm: muacSam,
      moderate_acute_malnutrition_11_5_to_12_4cm: muacMam,
    },
    immunization_doses_by_antigen: immTallies,
    referrals_initiated: referrals,
  };
}

export function runBatchTranslation(
  rows: Record<string, unknown>[],
  columnMapping: Record<string, string>,
  options: TranslationOptions = {}
): BatchTranslationResponse {
  let warnings_count = 0;

  const results: BatchRowResult[] = rows.map((rawRow, idx) => {
    const normalizedInput = applyColumnMapping(rawRow, columnMapping);
    const outcome = translateLegacyRecord(normalizedInput, options);
    const entryList = Array.isArray(outcome.bundleResource?.entry)
      ? (outcome.bundleResource.entry as Array<{ resource?: { identifier?: Array<{ value?: string }> } }>)
      : [];

    if (outcome.ok) {
      warnings_count += outcome.warnings.length;
      const mappedMr = entryList[0]?.resource?.identifier?.slice(-1)[0]?.value;
      return {
        row_index: idx + 1,
        status: "ok",
        hospital_patient_id:
          (options.anonymize ? mappedMr : normalizedInput.hospital_patient_id) || `Row ${idx + 1}`,
        field: null,
        message: "Translated and validated cleanly.",
        warnings: outcome.warnings,
        errors: [],
        resource_count: entryList.length,
        bundle: outcome.bundleResource,
      };
    }

    const firstErr = outcome.fieldErrors[0] ?? {
      field: "record",
      message: outcome.errors[0] ?? "Validation failed.",
    };

    return {
      row_index: idx + 1,
      status: "error",
      hospital_patient_id: normalizedInput.hospital_patient_id || `Row ${idx + 1}`,
      field: firstErr.field,
      message: firstErr.message,
      warnings: [],
      errors: outcome.fieldErrors,
      resource_count: 0,
      bundle: null,
    };
  });

  const succeeded = results.filter((r) => r.status === "ok").length;
  return {
    total: results.length,
    succeeded,
    failed: results.length - succeeded,
    warnings_count,
    anonymized: Boolean(options.anonymize),
    profile_preset: options.profilePreset ?? "base_r4",
    dhis2_idsr_summary: computeDhis2IdsrSummary(results),
    results,
  };
}

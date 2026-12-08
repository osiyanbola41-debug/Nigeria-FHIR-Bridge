import {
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
  facility_code: "facility_code",
  folder_no: "hospital_patient_id",
  folder_number: "hospital_patient_id",
  patient_id: "hospital_patient_id",
  hospital_patient_id: "hospital_patient_id",
  nin_no: "nin",
  nin: "nin",
  last_name: "surname",
  surname: "surname",
  first_names: "other_names",
  other_names: "other_names",
  sex: "gender",
  gender: "gender",
  dob_dmy: "date_of_birth",
  dob: "date_of_birth",
  date_of_birth: "date_of_birth",
  gsm: "phone_number",
  mobile: "phone_number",
  phone: "phone_number",
  phone_number: "phone_number",
  street: "address_line",
  address: "address_line",
  address_line: "address_line",
  lga_name: "lga",
  lga: "lga",
  state_name: "state",
  state: "state",
  visit_date: "encounter_date",
  encounter_date: "encounter_date",
  care_setting: "visit_type",
  visit_type: "visit_type",
  diagnosis: "diagnosis_text",
  diagnosis_text: "diagnosis_text",
  icd10: "icd10_code",
  icd10_code: "icd10_code",
  systolic: "vitals.systolic_bp",
  systolic_bp: "vitals.systolic_bp",
  diastolic: "vitals.diastolic_bp",
  diastolic_bp: "vitals.diastolic_bp",
  temp_c: "vitals.temperature_c",
  temperature_c: "vitals.temperature_c",
  weight_kg: "vitals.weight_kg",
  muac_cm: "vitals.muac_cm",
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

export interface BatchTranslationResponse {
  total: number;
  succeeded: number;
  failed: number;
  warnings_count: number;
  results: BatchRowResult[];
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
      ? outcome.bundleResource.entry
      : [];

    if (outcome.ok) {
      warnings_count += outcome.warnings.length;
      return {
        row_index: idx + 1,
        status: "ok",
        hospital_patient_id: normalizedInput.hospital_patient_id || `Row ${idx + 1}`,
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
    results,
  };
}

import { useEffect, useMemo, useState, type ChangeEvent } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  FileCode2,
  Info,
  Plus,
  Send,
  ShieldCheck,
  Trash2,
  Upload,
} from "lucide-react";
import {
  translateLegacyRecord,
  type LegacyEncounterInput,
  type VisitType,
} from "./fhirMapper";
import {
  autoSuggestMapping,
  CANONICAL_FIELDS,
  parseCsvRows,
  runBatchTranslation,
  validateColumnMapping,
  type BatchRowResult,
} from "./batchParser";
import { validateFhirPayload, type FhirValidationReport } from "./validator";
import { generateClientSnippet, type SnippetLanguage } from "./codeSnippets";

type AppTab = "translator" | "batch" | "validator" | "reference";
type OutputMode = "bundle" | "patient" | SnippetLanguage;
type BatchInputFormat = "csv" | "json";
type BatchRowFilter = "all" | "ok" | "error";

interface RepoFile {
  path: string;
  content: string;
}

interface SyncState {
  status: "idle" | "loading" | "success" | "error";
  summary: string;
  payload: unknown;
}

interface SavedMappingPreset {
  name: string;
  mapping: Record<string, string>;
}

const MAPPING_STORAGE_KEY = "nigeria_fhir_bridge_mapping_presets_v1";

const SAMPLE_PRESETS: Record<string, { label: string; data: LegacyEncounterInput }> = {
  lagos: {
    label: "Lagos Malaria + Vitals + Rx",
    data: {
      facility_code: "NG-LA-HFR-00412",
      hospital_patient_id: "LGH/2026/08419",
      nin: "28491038471",
      surname: "Adebayo",
      other_names: "Chinedu Oluwaseun",
      gender: "M",
      date_of_birth: "14/08/1988",
      phone_number: "0803 123 4567",
      address_line: "14 Bode Thomas Street",
      lga: "Surulere",
      state: "Lagos",
      encounter_date: "2026-10-14",
      visit_type: "outpatient",
      diagnosis_text: "Uncomplicated Plasmodium falciparum malaria",
      icd10_code: "B50.9",
      vitals: {
        systolic_bp: 126,
        diastolic_bp: 80,
        temperature_c: 38.6,
        weight_kg: 74.5,
        muac_cm: null,
      },
      lab_results: [
        {
          test_name: "Malaria RDT (Pf)",
          loinc_code: "70569-9",
          value: "Positive",
          unit: "",
          interpretation: "Positive",
        },
      ],
      immunizations: [],
      medications: [
        {
          medication_name: "Artemether-Lumefantrine 20/120mg",
          dosage_text: "4 tablets twice daily after meals for 3 days",
          route: "Oral",
          frequency: "BID (Twice Daily)",
          duration_days: 3,
        },
      ],
    },
  },
  kano: {
    label: "Kano Pediatric EPI + MUAC",
    data: {
      facility_code: "NG-KN-HFR-00108",
      hospital_patient_id: "AKTH/PED/2026/0314",
      nin: "",
      surname: "Ibrahim",
      other_names: "Zainab Sadiq",
      gender: "F",
      date_of_birth: "18/03/2025",
      phone_number: "0708-555-0192",
      address_line: "22 Zoo Road",
      lga: "Tarauni",
      state: "Kano",
      encounter_date: "2026-10-15",
      visit_type: "outpatient",
      diagnosis_text: "Routine childhood immunization encounter",
      icd10_code: "Z23",
      vitals: {
        systolic_bp: null,
        diastolic_bp: null,
        temperature_c: 36.8,
        weight_kg: 9.4,
        muac_cm: 13.2,
      },
      lab_results: [],
      immunizations: [
        {
          vaccine_name: "Pentavalent (DTP-HepB-Hib)",
          vaccine_code: "198",
          dose_number: 3,
          lot_number: "NG-EPI-2026-88B",
          administration_date: "2026-10-15",
        },
      ],
      medications: [],
    },
  },
  abuja: {
    label: "Abuja NCD + Lab Panel",
    data: {
      facility_code: "NG-FC-HFR-00019",
      hospital_patient_id: "NHA/INP/2026/0402",
      nin: "73910284910",
      surname: "Okonkwo",
      other_names: "Ngozi Blessing",
      gender: "F",
      date_of_birth: "1979-05-22",
      phone_number: "08123456789",
      address_line: "8 Aminu Kano Crescent, Wuse II",
      lga: "Abuja Municipal",
      state: "FCT Abuja",
      encounter_date: "2026-10-12",
      visit_type: "inpatient",
      diagnosis_text: "Essential (primary) hypertension",
      icd10_code: "I10",
      vitals: {
        systolic_bp: 162,
        diastolic_bp: 98,
        temperature_c: 37.1,
        weight_kg: 81.0,
        muac_cm: null,
      },
      lab_results: [
        {
          test_name: "Fasting Blood Glucose",
          loinc_code: "1558-6",
          value: "108",
          unit: "mg/dL",
          interpretation: "Normal",
        },
      ],
      immunizations: [],
      medications: [
        {
          medication_name: "Amlodipine 10mg Tablet",
          dosage_text: "1 tablet once daily in the morning",
          route: "Oral",
          frequency: "OD (Once Daily)",
          duration_days: 30,
        },
      ],
    },
  },
};

const SAMPLE_BATCH_CSV = [
  "HFR_Code,Folder_No,NIN_No,Last_Name,First_Names,Sex,DOB_DMY,GSM,Street,LGA_Name,State_Name,Visit_Date,Care_Setting,Diagnosis,ICD10,Temp_C,MUAC_cm",
  "NG-LA-HFR-00412,LGH/2026/08419,28491038471,Adebayo,Chinedu Oluwaseun,M,14/08/1988,0803 123 4567,14 Bode Thomas St,Surulere,Lagos,2026-10-14,outpatient,Uncomplicated Plasmodium falciparum malaria,B50.9,38.6,",
  "NG-KN-HFR-00108,AKTH/PED/2026/0314,,Ibrahim,Zainab Sadiq,F,18/03/2025,,22 Zoo Road,Tarauni,Kano,2026-10-15,outpatient,Routine childhood immunization encounter,Z23,36.8,13.2",
  "NG-FC-HFR-00019,NHA/2026/09912,12345,Okafor,Emeka John,M,22/05/1982,0803111,10 Garki Road,Abuja Municipal,FCT Abuja,2026-10-15,emergency,Acute chest pain,R07.9,37.2,",
].join("\n");

const BROKEN_FHIR_SAMPLE = {
  resourceType: "Bundle",
  type: "collection",
  entry: [
    {
      fullUrl: "urn:uuid:11111111-1111-5111-8111-111111111111",
      resource: {
        resourceType: "Patient",
        identifier: [],
        telecom: [{ system: "phone", value: "08031234567" }],
        birthDate: "14/08/1988",
        address: [{ line: ["14 Bode Thomas St"] }],
      },
    },
    {
      fullUrl: "urn:uuid:22222222-2222-5222-8222-222222222222",
      resource: {
        resourceType: "Observation",
        status: "final",
        category: [{ coding: [{ code: "vital-signs" }] }],
        code: { text: "Temperature" },
        subject: { reference: "urn:uuid:missing-patient-ref" },
      },
    },
  ],
};

const API_ENDPOINTS = [
  {
    method: "GET",
    path: "/health",
    desc: "Service status, environment_mode (sandbox/production), max_batch_rows, and FHIR target",
  },
  {
    method: "GET",
    path: "/api/v1/schema/fields",
    desc: "Canonical target fields, required/optional mapping rules, and supported Nigerian date formats",
  },
  {
    method: "POST",
    path: "/api/v1/translate/patient",
    desc: "Legacy demographics -> Base HL7 FHIR R4 Patient JSON (optional ?include_profile_meta=true)",
  },
  {
    method: "POST",
    path: "/api/v1/translate/bundle",
    desc: "Full clinical visit -> atomic FHIR R4 transaction Bundle (Patient, Encounter, Condition, Vitals, Labs, EPI, Rx)",
  },
  {
    method: "POST",
    path: "/api/v1/translate/batch",
    desc: "Batch JSON records with upfront column_mapping checks, 500-row cap, and per-row error diagnostics",
  },
  {
    method: "POST",
    path: "/api/v1/translate/csv",
    desc: "Raw CSV clinic export with upfront column_mapping checks and row-isolated error reporting",
  },
  {
    method: "POST",
    path: "/api/v1/validate/fhir",
    desc: "Two-tier Base FHIR R4B schema & Nigeria-Core reference advisory validator (?require_profile_meta=true)",
  },
  {
    method: "POST",
    path: "/api/v1/sync/bundle",
    desc: "Translate and push Bundle to configured HAPI FHIR server with structured OperationOutcome errors",
  },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>("translator");
  const [formData, setFormData] = useState<LegacyEncounterInput>(SAMPLE_PRESETS.lagos.data);
  const [includeProfileMeta, setIncludeProfileMeta] = useState<boolean>(false);
  const [outputMode, setOutputMode] = useState<OutputMode>("bundle");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [fhirTarget, setFhirTarget] = useState<string>("https://hapi.fhir.org/baseR4");
  const [environmentMode, setEnvironmentMode] = useState<string>("sandbox");
  const [maxBatchRows, setMaxBatchRows] = useState<number>(500);
  const [syncState, setSyncState] = useState<SyncState>({
    status: "idle",
    summary: "",
    payload: null,
  });

  // Batch CSV/JSON + Custom Column Mapper state
  const [batchFormat, setBatchFormat] = useState<BatchInputFormat>("csv");
  const [batchRawText, setBatchRawText] = useState<string>(SAMPLE_BATCH_CSV);
  const [columnMapping, setColumnMapping] = useState<Record<string, string>>(() =>
    autoSuggestMapping(parseCsvRows(SAMPLE_BATCH_CSV).headers)
  );
  const [batchFilter, setBatchFilter] = useState<BatchRowFilter>("all");
  const [inspectedRow, setInspectedRow] = useState<BatchRowResult | null>(null);
  const [presetNameInput, setPresetNameInput] = useState<string>("");
  const [savedPresets, setSavedPresets] = useState<SavedMappingPreset[]>(() => {
    try {
      const raw = localStorage.getItem(MAPPING_STORAGE_KEY);
      return raw ? (JSON.parse(raw) as SavedMappingPreset[]) : [];
    } catch {
      return [];
    }
  });

  // Validator state
  const [requireProfileMeta, setRequireProfileMeta] = useState<boolean>(false);
  const [validatorJsonText, setValidatorJsonText] = useState<string>(() =>
    JSON.stringify(
      translateLegacyRecord(SAMPLE_PRESETS.lagos.data, { includeProfileMeta: false })
        .bundleResource ?? {},
      null,
      2
    )
  );
  const [validatorReport, setValidatorReport] = useState<FhirValidationReport | null>(() =>
    validateFhirPayload(
      translateLegacyRecord(SAMPLE_PRESETS.lagos.data, { includeProfileMeta: false })
        .bundleResource ?? {},
      { requireProfileMeta: false }
    )
  );
  const [validatorParseError, setValidatorParseError] = useState<string | null>(null);

  // Repo explorer state
  const [repoFiles, setRepoFiles] = useState<RepoFile[]>([]);
  const [selectedFilePath, setSelectedFilePath] = useState<string>("app/normalizers.py");
  const [repoLoading, setRepoLoading] = useState<boolean>(false);

  const translation = useMemo(
    () => translateLegacyRecord(formData, { includeProfileMeta }),
    [formData, includeProfileMeta]
  );

  const isPublicSandbox = useMemo(
    () => fhirTarget.toLowerCase().includes("hapi.fhir.org") || environmentMode === "sandbox",
    [fhirTarget, environmentMode]
  );

  useEffect(() => {
    fetch("/health")
      .then((res) => res.json())
      .then((data) => {
        if (data?.fhir_base_url) setFhirTarget(data.fhir_base_url);
        if (data?.environment_mode) setEnvironmentMode(data.environment_mode);
        if (typeof data?.max_batch_rows === "number") setMaxBatchRows(data.max_batch_rows);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (activeTab === "reference" && repoFiles.length === 0 && !repoLoading) {
      setRepoLoading(true);
      fetch("/api/v1/repo-files")
        .then((res) => res.json())
        .then((data) => {
          if (Array.isArray(data?.files)) setRepoFiles(data.files);
        })
        .catch(() => {})
        .finally(() => setRepoLoading(false));
    }
  }, [activeTab, repoFiles.length, repoLoading]);

  const parsedBatchSource = useMemo(() => {
    if (batchFormat === "csv") {
      const parsed = parseCsvRows(batchRawText);
      return { headers: parsed.headers, rows: parsed.rows, parseError: null as string | null };
    }
    try {
      const parsedJson = JSON.parse(batchRawText);
      if (!Array.isArray(parsedJson)) {
        return {
          headers: [],
          rows: [],
          parseError: "JSON batch input must be an array of objects.",
        };
      }
      const keySet = new Set<string>();
      parsedJson.forEach((item) => {
        if (item && typeof item === "object") {
          Object.keys(item as Record<string, unknown>).forEach((k) => keySet.add(k));
        }
      });
      return {
        headers: Array.from(keySet),
        rows: parsedJson as Record<string, unknown>[],
        parseError: null as string | null,
      };
    } catch (err) {
      return { headers: [], rows: [], parseError: (err as Error).message };
    }
  }, [batchFormat, batchRawText]);

  const mappingValidation = useMemo(() => {
    if (parsedBatchSource.headers.length === 0) return null;
    return validateColumnMapping(columnMapping, parsedBatchSource.headers);
  }, [columnMapping, parsedBatchSource.headers]);

  const batchLimitExceeded = parsedBatchSource.rows.length > maxBatchRows;

  const batchResult = useMemo(() => {
    if (
      parsedBatchSource.parseError ||
      parsedBatchSource.rows.length === 0 ||
      batchLimitExceeded ||
      (mappingValidation && !mappingValidation.valid)
    ) {
      return null;
    }
    return runBatchTranslation(parsedBatchSource.rows, columnMapping, { includeProfileMeta });
  }, [parsedBatchSource, columnMapping, includeProfileMeta, batchLimitExceeded, mappingValidation]);

  const filteredBatchRows = useMemo(() => {
    if (!batchResult) return [];
    if (batchFilter === "ok") return batchResult.results.filter((r) => r.status === "ok");
    if (batchFilter === "error") return batchResult.results.filter((r) => r.status === "error");
    return batchResult.results;
  }, [batchResult, batchFilter]);

  const updateField = <K extends keyof LegacyEncounterInput>(
    field: K,
    value: LegacyEncounterInput[K]
  ) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
  };

  const updateVital = (key: keyof NonNullable<LegacyEncounterInput["vitals"]>, raw: string) => {
    const val = raw.trim() === "" ? null : Number(raw);
    setFormData((prev) => ({
      ...prev,
      vitals: {
        ...(prev.vitals ?? {}),
        [key]: val,
      },
    }));
  };

  const loadPreset = (key: string) => {
    const preset = SAMPLE_PRESETS[key];
    if (!preset) return;
    setFormData(structuredClone(preset.data));
    setSyncState({ status: "idle", summary: "", payload: null });
  };

  const activeOutputText = useMemo(() => {
    if (outputMode === "curl" || outputMode === "python" || outputMode === "node") {
      const origin =
        typeof window !== "undefined" ? window.location.origin : "http://localhost:8000";
      return generateClientSnippet(outputMode, origin, formData);
    }
    if (!translation.ok) {
      return JSON.stringify(
        {
          resourceType: "OperationOutcome",
          issue: translation.fieldErrors.map((err) => ({
            severity: "error",
            code: "invalid",
            expression: [err.field],
            diagnostics: err.message,
          })),
        },
        null,
        2
      );
    }
    const target =
      outputMode === "bundle" ? translation.bundleResource : translation.patientResource;
    return JSON.stringify(target ?? {}, null, 2);
  }, [formData, outputMode, translation]);

  const handleCopy = async (text: string, key: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1600);
  };

  const handleDownloadJson = (data: unknown, filename: string) => {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/fhir+json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSyncToHapi = async () => {
    if (!translation.ok) return;
    setSyncState({
      status: "loading",
      summary: `Submitting FHIR R4 transaction Bundle to ${fhirTarget}...`,
      payload: null,
    });
    try {
      const qs = includeProfileMeta ? "?include_profile_meta=true" : "";
      const res = await fetch(`/api/v1/sync/bundle${qs}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(formData),
      });
      const data = await res.json();
      if (!res.ok) {
        const detail = data?.detail ?? data;
        const errType = detail?.error_type ? `[${detail.error_type}] ` : "";
        setSyncState({
          status: "error",
          summary: `${errType}${detail?.error || JSON.stringify(detail)}`,
          payload: detail?.operation_outcome || detail?.issues || null,
        });
        return;
      }
      setSyncState({
        status: "success",
        summary: `HTTP ${data.status_code} · Synced to ${data.fhir_server} (${data.response_resource_type || "Bundle"})`,
        payload: data.fhir_response,
      });
    } catch (err) {
      setSyncState({ status: "error", summary: (err as Error).message, payload: null });
    }
  };

  const handleBatchFileUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result ?? "");
      const isJson = file.name.toLowerCase().endsWith(".json") || text.trim().startsWith("[");
      setBatchFormat(isJson ? "json" : "csv");
      setBatchRawText(text);
      if (!isJson) {
        setColumnMapping(autoSuggestMapping(parseCsvRows(text).headers));
      } else {
        try {
          const arr = JSON.parse(text);
          if (Array.isArray(arr) && arr[0] && typeof arr[0] === "object") {
            setColumnMapping(autoSuggestMapping(Object.keys(arr[0] as Record<string, unknown>)));
          }
        } catch {
          // handled by parsedBatchSource
        }
      }
      setInspectedRow(null);
    };
    reader.readAsText(file);
  };

  const handleSaveMappingPreset = () => {
    const name = presetNameInput.trim();
    if (!name) return;
    const next = [
      ...savedPresets.filter((p) => p.name !== name),
      { name, mapping: columnMapping },
    ];
    setSavedPresets(next);
    setPresetNameInput("");
    try {
      localStorage.setItem(MAPPING_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
  };

  const runValidator = (strictMetaOverride?: boolean) => {
    const strictMeta = strictMetaOverride ?? requireProfileMeta;
    try {
      const parsed = JSON.parse(validatorJsonText) as Record<string, unknown>;
      setValidatorParseError(null);
      setValidatorReport(validateFhirPayload(parsed, { requireProfileMeta: strictMeta }));
    } catch (err) {
      setValidatorParseError(`Invalid JSON syntax: ${(err as Error).message}`);
      setValidatorReport(null);
    }
  };

  const selectedRepoFile =
    repoFiles.find((f) => f.path === selectedFilePath) || repoFiles[0] || null;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Three-Zone Top Bar Contract */}
      <header className="bg-white border-b border-slate-200 px-6 h-16 flex items-center justify-between gap-8">
        <a
          href="#translator"
          onClick={(e) => {
            e.preventDefault();
            setActiveTab("translator");
          }}
          className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
        >
          Nigeria FHIR Bridge
        </a>

        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
          {(
            [
              { id: "translator", label: "Translator" },
              { id: "batch", label: "Batch & Mapper" },
              { id: "validator", label: "Validator" },
              { id: "reference", label: "API Reference" },
            ] as const
          ).map((navItem) => (
            <button
              key={navItem.id}
              type="button"
              onClick={() => setActiveTab(navItem.id)}
              className={`whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                activeTab === navItem.id
                  ? "text-emerald-800 underline underline-offset-8 decoration-2 font-semibold"
                  : "hover:text-slate-900"
              }`}
            >
              {navItem.label}
            </button>
          ))}
        </nav>

        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={() => {
              setActiveTab("translator");
              loadPreset("lagos");
            }}
            className="px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Load Clinical Sample
          </button>
        </div>
      </header>

      {/* Mobile Navigation */}
      <div className="md:hidden bg-white border-b border-slate-200 px-4 py-2 flex items-center gap-2 overflow-x-auto">
        {(
          [
            { id: "translator", label: "Translator" },
            { id: "batch", label: "Batch & Mapper" },
            { id: "validator", label: "Validator" },
            { id: "reference", label: "API Reference" },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap shrink-0 ${
              activeTab === tab.id ? "bg-emerald-700 text-white" : "bg-slate-100 text-slate-700"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <main className="max-w-[1440px] mx-auto px-4 sm:px-6 py-6">
        {/* TAB 1: CLINICAL TRANSLATOR & SNIPPETS */}
        {activeTab === "translator" && (
          <>
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 mb-6">
              <div>
                <h1 className="text-2xl font-bold tracking-tight text-slate-900 text-balance">
                  Clinical EMR to HL7 FHIR R4 Developer Workbench
                </h1>
                <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  <span>Base HL7 FHIR R4</span>
                  <span aria-hidden="true">·</span>
                  <span>Reference Target: digitalhealth-gov-ng/Nigeria-Core</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-slate-600">
                    {environmentMode.toUpperCase()}: {fhirTarget}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {Object.entries(SAMPLE_PRESETS).map(([key, preset]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => loadPreset(key)}
                    className="px-3.5 py-2 text-xs font-semibold bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* Left Form */}
              <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200">
                  <h2 className="text-sm font-bold text-slate-900">01. Legacy Clinic Visit Record</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Synthetic records only · Day-first dates (DD/MM/YYYY) and ISO dates supported
                  </p>
                </div>

                <div className="p-5 space-y-5">
                  <div>
                    <h3 className="text-xs font-bold text-slate-700 mb-3">Facility & Patient Identifiers</h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <label className="block">
                        <span className="block text-xs font-semibold text-slate-600 mb-1">HFR Facility Code</span>
                        <input
                          type="text"
                          value={formData.facility_code}
                          onChange={(e) => updateField("facility_code", e.target.value)}
                          className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:border-emerald-700"
                        />
                      </label>
                      <label className="block">
                        <span className="block text-xs font-semibold text-slate-600 mb-1">Hospital Folder ID</span>
                        <input
                          type="text"
                          value={formData.hospital_patient_id}
                          onChange={(e) => updateField("hospital_patient_id", e.target.value)}
                          className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:border-emerald-700"
                        />
                      </label>
                      <label className="block sm:col-span-2">
                        <span className="block text-xs font-semibold text-slate-600 mb-1">
                          National Identification Number (NIN)
                          <span className="font-normal text-slate-400 ml-1">Optional · 11 digits</span>
                        </span>
                        <input
                          type="text"
                          value={formData.nin ?? ""}
                          onChange={(e) => updateField("nin", e.target.value)}
                          className="w-full h-9 px-3 text-sm font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-emerald-700"
                        />
                      </label>
                    </div>
                  </div>

                  <div className="pt-4 border-t border-slate-100">
                    <h3 className="text-xs font-bold text-slate-700 mb-3">Demographics & Address</h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <label className="block">
                        <span className="block text-xs font-semibold text-slate-600 mb-1">Surname</span>
                        <input
                          type="text"
                          value={formData.surname}
                          onChange={(e) => updateField("surname", e.target.value)}
                          className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:border-emerald-700"
                        />
                      </label>
                      <label className="block">
                        <span className="block text-xs font-semibold text-slate-600 mb-1">Other Names</span>
                        <input
                          type="text"
                          value={formData.other_names}
                          onChange={(e) => updateField("other_names", e.target.value)}
                          className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:border-emerald-700"
                        />
                      </label>
                      <label className="block">
                        <span className="block text-xs font-semibold text-slate-600 mb-1">Gender</span>
                        <input
                          type="text"
                          value={formData.gender}
                          onChange={(e) => updateField("gender", e.target.value)}
                          className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:border-emerald-700"
                        />
                      </label>
                      <label className="block">
                        <span className="block text-xs font-semibold text-slate-600 mb-1">
                          Date of Birth <span className="font-normal text-slate-400">DD/MM/YYYY or ISO</span>
                        </span>
                        <input
                          type="text"
                          value={formData.date_of_birth}
                          onChange={(e) => updateField("date_of_birth", e.target.value)}
                          className="w-full h-9 px-3 text-sm font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-emerald-700"
                        />
                      </label>
                      <label className="block sm:col-span-2">
                        <span className="block text-xs font-semibold text-slate-600 mb-1">
                          Mobile Phone
                          <span className="font-normal text-slate-400 ml-1">
                            Optional · E.164 +234 (blank omits Patient.telecom)
                          </span>
                        </span>
                        <input
                          type="text"
                          placeholder="e.g. 0803 123 4567 or leave blank"
                          value={formData.phone_number ?? ""}
                          onChange={(e) => updateField("phone_number", e.target.value)}
                          className="w-full h-9 px-3 text-sm font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-emerald-700"
                        />
                      </label>
                      <label className="block sm:col-span-2">
                        <span className="block text-xs font-semibold text-slate-600 mb-1">Street Address</span>
                        <input
                          type="text"
                          value={formData.address_line}
                          onChange={(e) => updateField("address_line", e.target.value)}
                          className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:border-emerald-700"
                        />
                      </label>
                      <label className="block">
                        <span className="block text-xs font-semibold text-slate-600 mb-1">LGA</span>
                        <input
                          type="text"
                          value={formData.lga}
                          onChange={(e) => updateField("lga", e.target.value)}
                          className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:border-emerald-700"
                        />
                      </label>
                      <label className="block">
                        <span className="block text-xs font-semibold text-slate-600 mb-1">State</span>
                        <input
                          type="text"
                          value={formData.state}
                          onChange={(e) => updateField("state", e.target.value)}
                          className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:border-emerald-700"
                        />
                      </label>
                    </div>
                  </div>

                  <div className="pt-4 border-t border-slate-100">
                    <h3 className="text-xs font-bold text-slate-700 mb-3">Encounter, Diagnosis & Vitals</h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <label className="block">
                        <span className="block text-xs font-semibold text-slate-600 mb-1">Encounter Date</span>
                        <input
                          type="text"
                          value={formData.encounter_date}
                          onChange={(e) => updateField("encounter_date", e.target.value)}
                          className="w-full h-9 px-3 text-sm font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-emerald-700"
                        />
                      </label>
                      <label className="block">
                        <span className="block text-xs font-semibold text-slate-600 mb-1">Visit Type</span>
                        <select
                          value={formData.visit_type}
                          onChange={(e) => updateField("visit_type", e.target.value as VisitType)}
                          className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:border-emerald-700"
                        >
                          <option value="outpatient">Outpatient (AMB)</option>
                          <option value="emergency">Emergency (EMER)</option>
                          <option value="inpatient">Inpatient (IMP)</option>
                        </select>
                      </label>
                      <label className="block">
                        <span className="block text-xs font-semibold text-slate-600 mb-1">Diagnosis</span>
                        <input
                          type="text"
                          value={formData.diagnosis_text}
                          onChange={(e) => updateField("diagnosis_text", e.target.value)}
                          className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:border-emerald-700"
                        />
                      </label>
                      <label className="block">
                        <span className="block text-xs font-semibold text-slate-600 mb-1">ICD-10 Code</span>
                        <input
                          type="text"
                          value={formData.icd10_code ?? ""}
                          onChange={(e) => updateField("icd10_code", e.target.value)}
                          className="w-full h-9 px-3 text-sm font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-emerald-700"
                        />
                      </label>
                      <label className="block">
                        <span className="block text-xs font-semibold text-slate-600 mb-1">BP (Systolic / Diastolic mmHg)</span>
                        <div className="grid grid-cols-2 gap-2">
                          <input
                            type="number"
                            placeholder="Sys"
                            value={formData.vitals?.systolic_bp ?? ""}
                            onChange={(e) => updateVital("systolic_bp", e.target.value)}
                            className="w-full h-9 px-2.5 text-sm font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-emerald-700"
                          />
                          <input
                            type="number"
                            placeholder="Dia"
                            value={formData.vitals?.diastolic_bp ?? ""}
                            onChange={(e) => updateVital("diastolic_bp", e.target.value)}
                            className="w-full h-9 px-2.5 text-sm font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-emerald-700"
                          />
                        </div>
                      </label>
                      <label className="block">
                        <span className="block text-xs font-semibold text-slate-600 mb-1">Temp (°C) / Weight (kg) / MUAC (cm)</span>
                        <div className="grid grid-cols-3 gap-1.5">
                          <input
                            type="number"
                            step="0.1"
                            placeholder="°C"
                            value={formData.vitals?.temperature_c ?? ""}
                            onChange={(e) => updateVital("temperature_c", e.target.value)}
                            className="w-full h-9 px-2 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-emerald-700"
                          />
                          <input
                            type="number"
                            step="0.1"
                            placeholder="kg"
                            value={formData.vitals?.weight_kg ?? ""}
                            onChange={(e) => updateVital("weight_kg", e.target.value)}
                            className="w-full h-9 px-2 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-emerald-700"
                          />
                          <input
                            type="number"
                            step="0.1"
                            placeholder="MUAC"
                            value={formData.vitals?.muac_cm ?? ""}
                            onChange={(e) => updateVital("muac_cm", e.target.value)}
                            className="w-full h-9 px-2 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-emerald-700"
                          />
                        </div>
                      </label>
                    </div>
                  </div>

                  {/* Lab Results */}
                  <div className="pt-4 border-t border-slate-100">
                    <div className="flex items-center justify-between mb-2">
                      <h3 className="text-xs font-bold text-slate-700">Lab Results (Observation + DiagnosticReport)</h3>
                      <button
                        type="button"
                        onClick={() =>
                          updateField("lab_results", [
                            ...(formData.lab_results ?? []),
                            { test_name: "HbA1c", loinc_code: "4548-4", value: "6.4", unit: "%", interpretation: "Normal" },
                          ])
                        }
                        className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:text-emerald-800 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" /> Add Lab
                      </button>
                    </div>
                    {(formData.lab_results ?? []).map((lab, idx) => (
                      <div key={idx} className="grid grid-cols-12 gap-2 mb-2 items-center">
                        <input
                          type="text"
                          placeholder="Test name"
                          value={lab.test_name}
                          onChange={(e) => {
                            const next = [...(formData.lab_results ?? [])];
                            next[idx] = { ...next[idx], test_name: e.target.value };
                            updateField("lab_results", next);
                          }}
                          className="col-span-4 h-8 px-2 text-xs border border-slate-300 rounded"
                        />
                        <input
                          type="text"
                          placeholder="LOINC"
                          value={lab.loinc_code ?? ""}
                          onChange={(e) => {
                            const next = [...(formData.lab_results ?? [])];
                            next[idx] = { ...next[idx], loinc_code: e.target.value };
                            updateField("lab_results", next);
                          }}
                          className="col-span-3 h-8 px-2 text-xs font-mono border border-slate-300 rounded"
                        />
                        <input
                          type="text"
                          placeholder="Value"
                          value={lab.value}
                          onChange={(e) => {
                            const next = [...(formData.lab_results ?? [])];
                            next[idx] = { ...next[idx], value: e.target.value };
                            updateField("lab_results", next);
                          }}
                          className="col-span-2 h-8 px-2 text-xs font-mono border border-slate-300 rounded"
                        />
                        <input
                          type="text"
                          placeholder="Unit"
                          value={lab.unit ?? ""}
                          onChange={(e) => {
                            const next = [...(formData.lab_results ?? [])];
                            next[idx] = { ...next[idx], unit: e.target.value };
                            updateField("lab_results", next);
                          }}
                          className="col-span-2 h-8 px-2 text-xs font-mono border border-slate-300 rounded"
                        />
                        <button
                          type="button"
                          aria-label="Remove lab result"
                          onClick={() => {
                            const next = (formData.lab_results ?? []).filter((_, i) => i !== idx);
                            updateField("lab_results", next);
                          }}
                          className="col-span-1 text-slate-400 hover:text-red-600 flex justify-center cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>

                  {/* Immunizations */}
                  <div className="pt-4 border-t border-slate-100">
                    <div className="flex items-center justify-between mb-2">
                      <h3 className="text-xs font-bold text-slate-700">Immunizations (Routine EPI)</h3>
                      <button
                        type="button"
                        onClick={() =>
                          updateField("immunizations", [
                            ...(formData.immunizations ?? []),
                            { vaccine_name: "Yellow Fever", vaccine_code: "37", dose_number: 1, lot_number: "NG-YF-26" },
                          ])
                        }
                        className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:text-emerald-800 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" /> Add Vaccine
                      </button>
                    </div>
                    {(formData.immunizations ?? []).map((imm, idx) => (
                      <div key={idx} className="grid grid-cols-12 gap-2 mb-2 items-center">
                        <input
                          type="text"
                          placeholder="Vaccine"
                          value={imm.vaccine_name}
                          onChange={(e) => {
                            const next = [...(formData.immunizations ?? [])];
                            next[idx] = { ...next[idx], vaccine_name: e.target.value };
                            updateField("immunizations", next);
                          }}
                          className="col-span-5 h-8 px-2 text-xs border border-slate-300 rounded"
                        />
                        <input
                          type="text"
                          placeholder="CVX"
                          value={imm.vaccine_code ?? ""}
                          onChange={(e) => {
                            const next = [...(formData.immunizations ?? [])];
                            next[idx] = { ...next[idx], vaccine_code: e.target.value };
                            updateField("immunizations", next);
                          }}
                          className="col-span-2 h-8 px-2 text-xs font-mono border border-slate-300 rounded"
                        />
                        <input
                          type="number"
                          placeholder="Dose"
                          value={imm.dose_number ?? ""}
                          onChange={(e) => {
                            const next = [...(formData.immunizations ?? [])];
                            next[idx] = { ...next[idx], dose_number: e.target.value ? Number(e.target.value) : null };
                            updateField("immunizations", next);
                          }}
                          className="col-span-2 h-8 px-2 text-xs font-mono border border-slate-300 rounded"
                        />
                        <input
                          type="text"
                          placeholder="Lot #"
                          value={imm.lot_number ?? ""}
                          onChange={(e) => {
                            const next = [...(formData.immunizations ?? [])];
                            next[idx] = { ...next[idx], lot_number: e.target.value };
                            updateField("immunizations", next);
                          }}
                          className="col-span-2 h-8 px-2 text-xs font-mono border border-slate-300 rounded"
                        />
                        <button
                          type="button"
                          aria-label="Remove immunization"
                          onClick={() => {
                            const next = (formData.immunizations ?? []).filter((_, i) => i !== idx);
                            updateField("immunizations", next);
                          }}
                          className="col-span-1 text-slate-400 hover:text-red-600 flex justify-center cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>

                  {/* Medications */}
                  <div className="pt-4 border-t border-slate-100">
                    <div className="flex items-center justify-between mb-2">
                      <h3 className="text-xs font-bold text-slate-700">Prescriptions (MedicationRequest)</h3>
                      <button
                        type="button"
                        onClick={() =>
                          updateField("medications", [
                            ...(formData.medications ?? []),
                            {
                              medication_name: "Paracetamol 500mg",
                              dosage_text: "2 tablets three times daily",
                              route: "Oral",
                              frequency: "TID",
                              duration_days: 5,
                            },
                          ])
                        }
                        className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:text-emerald-800 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" /> Add Medication
                      </button>
                    </div>
                    {(formData.medications ?? []).map((med, idx) => (
                      <div key={idx} className="grid grid-cols-12 gap-2 mb-2 items-center">
                        <input
                          type="text"
                          placeholder="Medication"
                          value={med.medication_name}
                          onChange={(e) => {
                            const next = [...(formData.medications ?? [])];
                            next[idx] = { ...next[idx], medication_name: e.target.value };
                            updateField("medications", next);
                          }}
                          className="col-span-4 h-8 px-2 text-xs border border-slate-300 rounded"
                        />
                        <input
                          type="text"
                          placeholder="Dosage instructions"
                          value={med.dosage_text}
                          onChange={(e) => {
                            const next = [...(formData.medications ?? [])];
                            next[idx] = { ...next[idx], dosage_text: e.target.value };
                            updateField("medications", next);
                          }}
                          className="col-span-5 h-8 px-2 text-xs border border-slate-300 rounded"
                        />
                        <input
                          type="number"
                          placeholder="Days"
                          value={med.duration_days ?? ""}
                          onChange={(e) => {
                            const next = [...(formData.medications ?? [])];
                            next[idx] = {
                              ...next[idx],
                              duration_days: e.target.value ? Number(e.target.value) : null,
                            };
                            updateField("medications", next);
                          }}
                          className="col-span-2 h-8 px-2 text-xs font-mono border border-slate-300 rounded"
                        />
                        <button
                          type="button"
                          aria-label="Remove medication"
                          onClick={() => {
                            const next = (formData.medications ?? []).filter((_, i) => i !== idx);
                            updateField("medications", next);
                          }}
                          className="col-span-1 text-slate-400 hover:text-red-600 flex justify-center cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </section>

              {/* Right Output + Code Snippets */}
              <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">
                      02. Validated FHIR R4 Output & Client Snippets
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Base HL7 FHIR R4 by default · toggle Meta.profile for reference URIs
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={includeProfileMeta}
                        onChange={(e) => setIncludeProfileMeta(e.target.checked)}
                        className="rounded border-slate-300 text-emerald-700 focus:ring-emerald-700"
                      />
                      Include Reference Meta.profile
                    </label>

                    <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg" role="tablist">
                      {(
                        [
                          { id: "bundle", label: "Bundle" },
                          { id: "patient", label: "Patient" },
                          { id: "curl", label: "cURL" },
                          { id: "python", label: "Python" },
                          { id: "node", label: "Node.js" },
                        ] as const
                      ).map((mode) => (
                        <button
                          key={mode.id}
                          type="button"
                          role="tab"
                          aria-selected={outputMode === mode.id}
                          onClick={() => setOutputMode(mode.id)}
                          className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                            outputMode === mode.id
                              ? "bg-white text-slate-900 shadow-sm"
                              : "text-slate-600 hover:text-slate-900"
                          }`}
                        >
                          {mode.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="p-5 space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {translation.checks.map((check) => {
                      const styles =
                        check.status === "pass"
                          ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                          : check.status === "info"
                          ? "bg-amber-50 border-amber-200 text-amber-900"
                          : "bg-red-50 border-red-200 text-red-900";
                      return (
                        <div key={check.id} className={`flex items-start gap-2.5 p-2.5 rounded-lg border text-xs ${styles}`}>
                          {check.status === "pass" ? (
                            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
                          ) : check.status === "info" ? (
                            <Info className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                          ) : (
                            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
                          )}
                          <div className="min-w-0">
                            <div className="font-bold">{check.label}</div>
                            <div className="font-mono text-[11px] opacity-90 truncate">{check.detail}</div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {translation.ok && translation.warnings.length > 0 && (
                    <div className="flex items-start gap-2.5 p-3 rounded-lg border border-amber-200 bg-amber-50 text-amber-950 text-xs">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                      <div>
                        <div className="font-bold">Non-Blocking Normalization Advisory</div>
                        <div className="mt-0.5">{translation.warnings.join(" ")}</div>
                      </div>
                    </div>
                  )}

                  <pre className="bg-slate-900 text-slate-100 rounded-lg p-4 text-xs leading-relaxed overflow-auto max-h-[520px] font-mono">
                    {activeOutputText}
                  </pre>

                  {isPublicSandbox && (
                    <div className="flex items-start gap-2.5 p-3 rounded-lg border border-amber-200 bg-amber-50 text-amber-950 text-xs">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                      <div>
                        <span className="font-bold">Public Sandbox Notice:</span> Configured target{" "}
                        <span className="font-mono">{fhirTarget}</span> is a public test server.
                        Only push synthetic test data—never real patient PHI.
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={() => handleCopy(activeOutputText, "active-out")}
                      className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      {copiedKey === "active-out" ? "Copied Output" : "Copy Output"}
                    </button>

                    <button
                      type="button"
                      disabled={!translation.ok}
                      onClick={() =>
                        handleDownloadJson(
                          translation.bundleResource,
                          `fhir-bundle-${formData.hospital_patient_id.replace(/[^a-zA-Z0-9_-]/g, "_")}.json`
                        )
                      }
                      className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 text-slate-800 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download Bundle (.json)
                    </button>

                    <button
                      type="button"
                      disabled={!translation.ok}
                      onClick={() => {
                        const json = translation.bundleResource ?? {};
                        setValidatorJsonText(JSON.stringify(json, null, 2));
                        setValidatorReport(validateFhirPayload(json, { requireProfileMeta }));
                        setValidatorParseError(null);
                        setActiveTab("validator");
                      }}
                      className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 text-slate-800 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      Audit in Validator
                    </button>

                    <button
                      type="button"
                      disabled={!translation.ok || syncState.status === "loading"}
                      onClick={handleSyncToHapi}
                      className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <Send className="w-3.5 h-3.5" />
                      {syncState.status === "loading"
                        ? "Syncing..."
                        : isPublicSandbox
                        ? "Test Push to Sandbox"
                        : "Push to FHIR Server"}
                    </button>
                  </div>

                  {syncState.status !== "idle" && (
                    <div
                      className={`p-3.5 rounded-lg border text-xs ${
                        syncState.status === "success"
                          ? "bg-emerald-50 border-emerald-200 text-emerald-950"
                          : syncState.status === "error"
                          ? "bg-red-50 border-red-200 text-red-950"
                          : "bg-slate-50 border-slate-200 text-slate-800"
                      }`}
                    >
                      <div className="font-semibold">{syncState.summary}</div>
                      {syncState.payload !== null && (
                        <pre className="mt-2.5 p-3 bg-slate-900 text-slate-100 rounded-md overflow-auto max-h-56 text-[11px] font-mono">
                          {JSON.stringify(syncState.payload, null, 2)}
                        </pre>
                      )}
                    </div>
                  )}
                </div>
              </section>
            </div>
          </>
        )}

        {/* TAB 2: BATCH CSV / JSON CONVERTER & CUSTOM COLUMN MAPPER */}
        {activeTab === "batch" && (
          <div className="space-y-5">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div>
                <h1 className="text-2xl font-bold tracking-tight text-slate-900">
                  Batch CSV / JSON Converter & Custom EMR Column Mapper
                </h1>
                <p className="text-xs text-slate-500 mt-1">
                  Upfront column_mapping validation, max{" "}
                  <span className="font-mono tabular-nums">{maxBatchRows}</span> rows per batch, and row-isolated error & warning diagnostics.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 rounded-lg cursor-pointer whitespace-nowrap">
                  <Upload className="w-3.5 h-3.5" />
                  Upload CSV / JSON
                  <input type="file" accept=".csv,.json" onChange={handleBatchFileUpload} className="sr-only" />
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setBatchFormat("csv");
                    setBatchRawText(SAMPLE_BATCH_CSV);
                    setColumnMapping(autoSuggestMapping(parseCsvRows(SAMPLE_BATCH_CSV).headers));
                    setInspectedRow(null);
                  }}
                  className="px-3.5 py-2 text-xs font-semibold bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 rounded-lg whitespace-nowrap cursor-pointer"
                >
                  Load Sample Clinic CSV
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* Left: Raw Input + Column Mapper */}
              <div className="lg:col-span-5 space-y-5">
                <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3">
                    <h2 className="text-sm font-bold text-slate-900">01. Legacy Export Data</h2>
                    <div className="inline-flex p-1 bg-slate-100 rounded-lg">
                      {(["csv", "json"] as const).map((fmt) => (
                        <button
                          key={fmt}
                          type="button"
                          onClick={() => setBatchFormat(fmt)}
                          className={`px-3 py-1 text-xs font-semibold rounded-md uppercase cursor-pointer ${
                            batchFormat === fmt ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"
                          }`}
                        >
                          {fmt}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="p-4">
                    <textarea
                      rows={9}
                      value={batchRawText}
                      onChange={(e) => setBatchRawText(e.target.value)}
                      className="w-full p-3 text-xs font-mono bg-slate-900 text-slate-100 rounded-lg border border-slate-800 focus:outline-none"
                    />
                    {parsedBatchSource.parseError && (
                      <div className="mt-2 text-xs text-red-700 font-medium">{parsedBatchSource.parseError}</div>
                    )}
                    {batchLimitExceeded && (
                      <div className="mt-2 p-2.5 rounded-lg border border-red-200 bg-red-50 text-xs text-red-900">
                        Batch contains <span className="font-mono font-bold">{parsedBatchSource.rows.length}</span> rows, exceeding the{" "}
                        <span className="font-mono font-bold">{maxBatchRows}</span>-row per-request limit.
                      </div>
                    )}
                  </div>
                </section>

                <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-bold text-slate-900">02. Custom Column Mapping Rules</h2>
                      <p className="text-xs text-slate-500">Map hospital headers to canonical Nigeria FHIR Bridge fields</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDownloadJson(columnMapping, "emr-column-mapping.json")}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
                    >
                      <Download className="w-3 h-3" /> Export JSON
                    </button>
                  </div>

                  <div className="p-4 space-y-3">
                    {mappingValidation && !mappingValidation.valid && (
                      <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-red-950 text-xs space-y-1">
                        <div className="font-bold flex items-center gap-1.5">
                          <AlertCircle className="w-4 h-4 text-red-700 shrink-0" />
                          Upfront Column Mapping Error (HTTP 422 in API)
                        </div>
                        {mappingValidation.unknown_target_fields.length > 0 && (
                          <div>
                            Unknown targets:{" "}
                            <span className="font-mono">{mappingValidation.unknown_target_fields.join(", ")}</span>
                          </div>
                        )}
                        {mappingValidation.missing_required_mappings.length > 0 && (
                          <div>
                            Missing required mappings:{" "}
                            <span className="font-mono">{mappingValidation.missing_required_mappings.join(", ")}</span>
                          </div>
                        )}
                      </div>
                    )}

                    <div className="flex flex-wrap gap-2">
                      <input
                        type="text"
                        placeholder="Preset name (e.g. Lagos-HIS-v2)"
                        value={presetNameInput}
                        onChange={(e) => setPresetNameInput(e.target.value)}
                        className="flex-1 min-w-[160px] h-8 px-2.5 text-xs border border-slate-300 rounded-md"
                      />
                      <button
                        type="button"
                        onClick={handleSaveMappingPreset}
                        className="px-3 h-8 text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white rounded-md cursor-pointer whitespace-nowrap"
                      >
                        Save Preset
                      </button>
                      {savedPresets.length > 0 && (
                        <select
                          defaultValue=""
                          onChange={(e) => {
                            const found = savedPresets.find((p) => p.name === e.target.value);
                            if (found) setColumnMapping({ ...found.mapping });
                          }}
                          className="h-8 px-2 text-xs border border-slate-300 rounded-md bg-white"
                        >
                          <option value="" disabled>
                            Load Preset...
                          </option>
                          {savedPresets.map((p) => (
                            <option key={p.name} value={p.name}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>

                    <div className="max-h-72 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
                      {parsedBatchSource.headers.map((header) => (
                        <div key={header} className="flex items-center justify-between gap-3 px-3 py-2 text-xs">
                          <span className="font-mono font-semibold text-slate-800 truncate">{header}</span>
                          <select
                            value={columnMapping[header] ?? "__ignore__"}
                            onChange={(e) =>
                              setColumnMapping((prev) => ({
                                ...prev,
                                [header]: e.target.value,
                              }))
                            }
                            className="w-56 h-8 px-2 text-xs border border-slate-300 rounded bg-white"
                          >
                            <option value="__ignore__">— Ignore Column —</option>
                            {CANONICAL_FIELDS.map((f) => (
                              <option key={f.key} value={f.key}>
                                {f.label} ({f.key}){f.required ? " *" : ""}
                              </option>
                            ))}
                          </select>
                        </div>
                      ))}
                    </div>
                  </div>
                </section>
              </div>

              {/* Right: Results Grid & Inspector */}
              <div className="lg:col-span-7 space-y-5">
                <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-4 text-xs">
                      <span className="font-bold text-slate-900">
                        Total: <span className="font-mono tabular-nums">{batchResult?.total ?? 0}</span>
                      </span>
                      <span className="font-semibold text-emerald-700">
                        Succeeded: <span className="font-mono tabular-nums">{batchResult?.succeeded ?? 0}</span>
                      </span>
                      <span className="font-semibold text-red-700">
                        Failed: <span className="font-mono tabular-nums">{batchResult?.failed ?? 0}</span>
                      </span>
                      <span className="font-semibold text-amber-700">
                        Warnings: <span className="font-mono tabular-nums">{batchResult?.warnings_count ?? 0}</span>
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <div className="inline-flex p-1 bg-slate-100 rounded-lg">
                        {(
                          [
                            { id: "all", label: "All" },
                            { id: "ok", label: "Succeeded" },
                            { id: "error", label: "Failed" },
                          ] as const
                        ).map((f) => (
                          <button
                            key={f.id}
                            type="button"
                            onClick={() => setBatchFilter(f.id)}
                            className={`px-2.5 py-1 text-xs font-semibold rounded-md cursor-pointer ${
                              batchFilter === f.id ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"
                            }`}
                          >
                            {f.label}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        disabled={!batchResult || batchResult.succeeded === 0}
                        onClick={() => {
                          if (!batchResult) return;
                          const bundles = batchResult.results
                            .filter((r) => r.status === "ok" && r.bundle)
                            .map((r) => r.bundle);
                          handleDownloadJson(bundles, "nigeria-fhir-batch-bundles.json");
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white rounded-lg cursor-pointer whitespace-nowrap"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Download Valid Bundles
                      </button>
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-xs font-bold text-slate-600">
                          <th className="py-2.5 px-4">Row</th>
                          <th className="py-2.5 px-4">Folder ID</th>
                          <th className="py-2.5 px-4">Status & Row Diagnostics</th>
                          <th className="py-2.5 px-4 text-right">Resources</th>
                          <th className="py-2.5 px-4 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-xs">
                        {filteredBatchRows.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="py-8 text-center text-slate-500">
                              {mappingValidation && !mappingValidation.valid
                                ? "Resolve required column_mapping fields to translate rows."
                                : batchLimitExceeded
                                ? `Reduce batch size below ${maxBatchRows} rows.`
                                : "No rows match the selected filter."}
                            </td>
                          </tr>
                        ) : (
                          filteredBatchRows.map((row) => (
                            <tr key={row.row_index} className="hover:bg-slate-50/70">
                              <td className="py-2.5 px-4 font-mono tabular-nums text-slate-600">
                                {row.row_index}
                              </td>
                              <td className="py-2.5 px-4 font-mono font-semibold text-slate-900">
                                {row.hospital_patient_id}
                              </td>
                              <td className="py-2.5 px-4">
                                {row.status === "ok" ? (
                                  <div className="space-y-1">
                                    <span className="inline-flex items-center gap-1.5 text-emerald-700 font-semibold">
                                      <CheckCircle2 className="w-3.5 h-3.5" /> OK
                                    </span>
                                    {row.warnings.length > 0 && (
                                      <div className="text-[11px] text-amber-800">
                                        Warning: {row.warnings.join(" ")}
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  <div className="space-y-1 text-red-700">
                                    <div className="inline-flex items-start gap-1.5">
                                      <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                                      <span>
                                        {row.field && (
                                          <span className="font-mono font-bold mr-1">[{row.field}]</span>
                                        )}
                                        {row.message}
                                      </span>
                                    </div>
                                    {row.errors.length > 1 && (
                                      <div className="text-[11px] text-red-600 pl-5">
                                        +{row.errors.length - 1} additional field error(s):{" "}
                                        {row.errors
                                          .slice(1)
                                          .map((e) => `${e.field}`)
                                          .join(", ")}
                                      </div>
                                    )}
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                                {row.resource_count}
                              </td>
                              <td className="py-2.5 px-4 text-right">
                                {row.status === "ok" && row.bundle && (
                                  <button
                                    type="button"
                                    onClick={() => setInspectedRow(row)}
                                    className="text-emerald-700 hover:underline font-semibold cursor-pointer"
                                  >
                                    Inspect
                                  </button>
                                )}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>

                {inspectedRow && inspectedRow.bundle && (
                  <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                    <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between">
                      <h3 className="text-xs font-bold text-slate-900">
                        Row {inspectedRow.row_index} · {inspectedRow.hospital_patient_id} FHIR R4 Bundle
                      </h3>
                      <button
                        type="button"
                        onClick={() => setInspectedRow(null)}
                        className="text-xs text-slate-500 hover:text-slate-900 cursor-pointer"
                      >
                        Close
                      </button>
                    </div>
                    <pre className="p-4 bg-slate-900 text-slate-100 text-xs font-mono overflow-auto max-h-80">
                      {JSON.stringify(inspectedRow.bundle, null, 2)}
                    </pre>
                  </section>
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: TWO-TIER FHIR R4 SCHEMA & REFERENCE VALIDATOR */}
        {activeTab === "validator" && (
          <div className="space-y-5">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div>
                <h1 className="text-2xl font-bold tracking-tight text-slate-900">
                  HL7 FHIR R4 & Reference Advisory Validator
                </h1>
                <p className="text-xs text-slate-500 mt-1">
                  Separates strict Base HL7 FHIR R4 structure checks from non-blocking advisories aligned with digitalhealth-gov-ng/Nigeria-Core.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <label className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={requireProfileMeta}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setRequireProfileMeta(next);
                      runValidator(next);
                    }}
                    className="rounded border-slate-300 text-emerald-700 focus:ring-emerald-700"
                  />
                  Require Meta.profile (Strict)
                </label>

                <button
                  type="button"
                  onClick={() => {
                    const target = translation.bundleResource ?? {};
                    setValidatorJsonText(JSON.stringify(target, null, 2));
                    setValidatorParseError(null);
                    setValidatorReport(validateFhirPayload(target, { requireProfileMeta }));
                  }}
                  className="px-3.5 py-2 text-xs font-semibold bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 rounded-lg cursor-pointer"
                >
                  Load Current Translator Bundle
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setValidatorJsonText(JSON.stringify(BROKEN_FHIR_SAMPLE, null, 2));
                    setValidatorParseError(null);
                    setValidatorReport(
                      validateFhirPayload(BROKEN_FHIR_SAMPLE, { requireProfileMeta })
                    );
                  }}
                  className="px-3.5 py-2 text-xs font-semibold bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 rounded-lg cursor-pointer"
                >
                  Load Broken Sample (Demo Errors)
                </button>
                <button
                  type="button"
                  onClick={() => runValidator()}
                  className="px-4 py-2 text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg cursor-pointer"
                >
                  Validate FHIR JSON
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              <section className="lg:col-span-6 bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200">
                  <h2 className="text-sm font-bold text-slate-900">FHIR R4 Patient or Bundle JSON</h2>
                </div>
                <div className="p-4">
                  <textarea
                    rows={22}
                    value={validatorJsonText}
                    onChange={(e) => setValidatorJsonText(e.target.value)}
                    className="w-full p-3.5 text-xs font-mono bg-slate-900 text-slate-100 rounded-lg border border-slate-800 focus:outline-none"
                  />
                </div>
              </section>

              <section className="lg:col-span-6 bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
                  <h2 className="text-sm font-bold text-slate-900">Two-Tier Audit Report</h2>
                  {validatorReport && (
                    <div className="flex items-center gap-3 text-xs font-mono tabular-nums">
                      <span className="text-emerald-700 font-bold">PASS: {validatorReport.summary.pass}</span>
                      <span className="text-amber-700 font-bold">WARN: {validatorReport.summary.warn}</span>
                      <span className="text-red-700 font-bold">FAIL: {validatorReport.summary.fail}</span>
                    </div>
                  )}
                </div>

                <div className="p-5 space-y-3">
                  {validatorParseError && (
                    <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-red-900 text-xs">
                      {validatorParseError}
                    </div>
                  )}
                  {validatorReport && (
                    <>
                      <div
                        className={`p-3 rounded-lg border text-xs font-semibold flex items-center justify-between gap-2 ${
                          validatorReport.valid
                            ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                            : "bg-red-50 border-red-200 text-red-900"
                        }`}
                      >
                        <span className="flex items-center gap-2">
                          {validatorReport.valid ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                          ) : (
                            <AlertCircle className="w-4 h-4 text-red-700 shrink-0" />
                          )}
                          <span>
                            {validatorReport.valid
                              ? `VALID · ${validatorReport.resource_type} passes Base HL7 FHIR R4 checks`
                              : `INVALID · ${validatorReport.summary.fail} check(s) failed`}
                          </span>
                        </span>
                        <span className="font-mono text-[11px] opacity-80">
                          Base R4: {validatorReport.base_fhir_r4_valid ? "PASS" : "FAIL"}
                        </span>
                      </div>

                      <div className="text-[11px] text-slate-500 font-mono">
                        Reference target: {validatorReport.reference_target}
                      </div>

                      <div className="space-y-2">
                        {validatorReport.checks.map((c, i) => {
                          const style =
                            c.status === "pass"
                              ? "bg-emerald-50/70 border-emerald-200 text-emerald-950"
                              : c.status === "warn"
                              ? "bg-amber-50/70 border-amber-200 text-amber-950"
                              : "bg-red-50/70 border-red-200 text-red-950";
                          return (
                            <div key={`${c.rule_id}-${i}`} className={`p-3 rounded-lg border text-xs ${style}`}>
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-bold flex items-center gap-1.5">
                                  {c.status === "pass" ? (
                                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                                  ) : c.status === "warn" ? (
                                    <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                                  ) : (
                                    <AlertCircle className="w-3.5 h-3.5 text-red-700 shrink-0" />
                                  )}
                                  {c.title}
                                </span>
                                <span className="font-mono text-[11px] opacity-75">
                                  {c.tier === "base_fhir_r4" ? "Base FHIR R4" : "Reference Advisory"} · {c.rule_id}
                                </span>
                              </div>
                              <div className="mt-1 font-mono text-[11px] opacity-85">{c.path}</div>
                              <div className="mt-0.5 text-xs">{c.message}</div>
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}
                </div>
              </section>
            </div>
          </div>
        )}

        {/* TAB 4: API REFERENCE & REPOSITORY */}
        {activeTab === "reference" && (
          <div className="space-y-6">
            <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200">
                <h1 className="text-lg font-bold text-slate-900">REST API Endpoints (FastAPI + Docker)</h1>
                <p className="text-xs text-slate-500 mt-0.5">
                  100% deterministic microservice endpoints with zero external AI or paid API dependencies
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-bold text-slate-600">
                      <th className="py-2.5 px-6">Method</th>
                      <th className="py-2.5 px-6">Endpoint</th>
                      <th className="py-2.5 px-6">Description</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {API_ENDPOINTS.map((ep) => (
                      <tr key={ep.path} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-6 font-mono font-bold text-emerald-800">{ep.method}</td>
                        <td className="py-2.5 px-6 font-mono text-slate-900">{ep.path}</td>
                        <td className="py-2.5 px-6 text-slate-700">{ep.desc}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-base font-bold text-slate-900">nigeria-fhir-bridge Open-Source Repository</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Python 3.11+ FastAPI backend, strict normalizers, pytest suites, Docker Compose, and static workbench
                  </p>
                </div>
                {selectedRepoFile && (
                  <button
                    type="button"
                    onClick={() => handleCopy(selectedRepoFile.content, selectedRepoFile.path)}
                    className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    {copiedKey === selectedRepoFile.path
                      ? `Copied ${selectedRepoFile.path}`
                      : `Copy ${selectedRepoFile.path}`}
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 min-h-[480px]">
                <aside className="md:col-span-3 border-b md:border-b-0 md:border-r border-slate-200 bg-slate-50 p-3 space-y-1">
                  {repoLoading && <div className="text-xs text-slate-500 p-2">Loading repository files...</div>}
                  {repoFiles.map((file) => (
                    <button
                      key={file.path}
                      type="button"
                      onClick={() => setSelectedFilePath(file.path)}
                      className={`w-full flex items-center gap-2 px-3 py-2 text-left text-xs font-mono rounded-md transition-colors cursor-pointer ${
                        selectedRepoFile?.path === file.path
                          ? "bg-white text-emerald-800 font-semibold border border-slate-200"
                          : "text-slate-700 hover:bg-slate-100"
                      }`}
                    >
                      <FileCode2 className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{file.path}</span>
                    </button>
                  ))}
                </aside>
                <div className="md:col-span-9 p-4 bg-slate-900 text-slate-100 overflow-auto max-h-[580px]">
                  <pre className="text-xs leading-relaxed font-mono">
                    {selectedRepoFile ? selectedRepoFile.content : "Select a file to view source."}
                  </pre>
                </div>
              </div>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}

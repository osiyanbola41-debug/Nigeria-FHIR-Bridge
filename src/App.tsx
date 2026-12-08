import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  Download,
  FileCode2,
  Info,
  Send,
} from "lucide-react";
import {
  translateLegacyRecord,
  type LegacyEncounterInput,
  type VisitType,
} from "./fhirMapper";

type AppTab = "translator" | "spec" | "repository";
type JsonViewMode = "bundle" | "patient" | "legacy";

interface RepoFile {
  path: string;
  content: string;
}

interface SyncState {
  status: "idle" | "loading" | "success" | "error";
  summary: string;
  payload: unknown;
}

const SAMPLE_PRESETS: Record<string, { label: string; data: LegacyEncounterInput }> = {
  lagos: {
    label: "Lagos Outpatient",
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
    },
  },
  kano: {
    label: "Kano Emergency",
    data: {
      facility_code: "NG-KN-HFR-00108",
      hospital_patient_id: "AKTH/EM/2026/1192",
      nin: "",
      surname: "Ibrahim",
      other_names: "Amina Sadiq",
      gender: "Female",
      date_of_birth: "03/11/1995",
      phone_number: "0708-555-0192",
      address_line: "22 Zoo Road",
      lga: "Tarauni",
      state: "Kano",
      encounter_date: "2026-10-15",
      visit_type: "emergency",
      diagnosis_text: "Acute severe bronchial asthma exacerbation",
      icd10_code: "J45.901",
    },
  },
  abuja: {
    label: "Abuja Inpatient",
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
    },
  },
};

const MAPPING_SPEC_ROWS = [
  {
    legacy: "facility_code",
    rule: "Trimmed HFR facility identifier",
    fhirPath: "Patient.managingOrganization.identifier.value & Encounter.serviceProvider",
  },
  {
    legacy: "hospital_patient_id",
    rule: "Scoped to facility URI urn:ng:hfr:{facility}:patient-id (MR)",
    fhirPath: "Patient.identifier[1].value",
  },
  {
    legacy: "nin",
    rule: "Optional 11-digit validation -> urn:oid:2.16.840.1.113883.3.9143.1 (NI)",
    fhirPath: "Patient.identifier[0].value",
  },
  {
    legacy: "surname, other_names",
    rule: "Split given names array + official family name",
    fhirPath: "Patient.name[0].family / Patient.name[0].given",
  },
  {
    legacy: "gender",
    rule: "M/Male -> male, F/Female -> female, Other/Unknown normalized",
    fhirPath: "Patient.gender",
  },
  {
    legacy: "date_of_birth",
    rule: "Parses DD/MM/YYYY or YYYY-MM-DD -> ISO-8601 YYYY-MM-DD",
    fhirPath: "Patient.birthDate",
  },
  {
    legacy: "phone_number",
    rule: "Normalizes 080/081/070/090/091 or 234 -> strict E.164 +234XXXXXXXXXX",
    fhirPath: "Patient.telecom[0].value",
  },
  {
    legacy: "address_line, lga, state",
    rule: "Structured Nigerian address with LGA mapped to district & country NG",
    fhirPath: "Patient.address[0].line / district / state / country",
  },
  {
    legacy: "visit_type, encounter_date",
    rule: "outpatient -> AMB, emergency -> EMER, inpatient -> IMP (v3-ActCode)",
    fhirPath: "Encounter.class.code & Encounter.period.start",
  },
  {
    legacy: "diagnosis_text, icd10_code",
    rule: "Uppercases & validates ICD-10 pattern under http://hl7.org/fhir/sid/icd-10",
    fhirPath: "Condition.code.coding[0].code & Condition.code.text",
  },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>("translator");
  const [formData, setFormData] = useState<LegacyEncounterInput>(SAMPLE_PRESETS.lagos.data);
  const [jsonView, setJsonView] = useState<JsonViewMode>("bundle");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [fhirTarget, setFhirTarget] = useState<string>("https://hapi.fhir.org/baseR4");
  const [syncState, setSyncState] = useState<SyncState>({
    status: "idle",
    summary: "",
    payload: null,
  });

  const [repoFiles, setRepoFiles] = useState<RepoFile[]>([]);
  const [selectedFilePath, setSelectedFilePath] = useState<string>("app/mapper.py");
  const [repoLoading, setRepoLoading] = useState<boolean>(false);

  const translation = useMemo(() => translateLegacyRecord(formData), [formData]);

  useEffect(() => {
    fetch("/health")
      .then((res) => res.json())
      .then((data) => {
        if (data?.fhir_base_url) {
          setFhirTarget(data.fhir_base_url);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (activeTab === "repository" && repoFiles.length === 0 && !repoLoading) {
      setRepoLoading(true);
      fetch("/api/v1/repo-files")
        .then((res) => res.json())
        .then((data) => {
          if (Array.isArray(data?.files)) {
            setRepoFiles(data.files);
          }
        })
        .catch(() => {})
        .finally(() => setRepoLoading(false));
    }
  }, [activeTab, repoFiles.length, repoLoading]);

  const updateField = <K extends keyof LegacyEncounterInput>(
    field: K,
    value: LegacyEncounterInput[K]
  ) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
  };

  const loadPreset = (key: string) => {
    const preset = SAMPLE_PRESETS[key];
    if (!preset) return;
    setFormData({ ...preset.data });
    setSyncState({ status: "idle", summary: "", payload: null });
  };

  const activeJsonString = useMemo(() => {
    if (jsonView === "legacy") {
      return JSON.stringify(formData, null, 2);
    }
    if (!translation.ok) {
      return JSON.stringify(
        {
          resourceType: "OperationOutcome",
          issue: translation.errors.map((msg) => ({
            severity: "error",
            code: "invalid",
            diagnostics: msg,
          })),
        },
        null,
        2
      );
    }
    const target =
      jsonView === "bundle" ? translation.bundleResource : translation.patientResource;
    return JSON.stringify(target ?? {}, null, 2);
  }, [formData, jsonView, translation]);

  const handleCopy = async (text: string, key: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1600);
  };

  const handleDownloadBundle = () => {
    if (!translation.ok || !translation.bundleResource) return;
    const blob = new Blob([JSON.stringify(translation.bundleResource, null, 2)], {
      type: "application/fhir+json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const safeId = formData.hospital_patient_id.replace(/[^a-zA-Z0-9_-]/g, "_");
    a.href = url;
    a.download = `fhir-bundle-${safeId || "patient"}.json`;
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
      const res = await fetch("/api/v1/sync/bundle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(formData),
      });
      const data = await res.json();
      if (!res.ok) {
        const msg = data?.detail?.error || JSON.stringify(data?.detail || data);
        setSyncState({
          status: "error",
          summary: msg,
          payload: data?.detail?.operation_outcome || null,
        });
        return;
      }

      setSyncState({
        status: "success",
        summary: `HTTP ${data.status_code} · Synced to ${data.fhir_server} (${data.response_resource_type || "Bundle"})`,
        payload: data.fhir_response,
      });
    } catch (err) {
      setSyncState({
        status: "error",
        summary: (err as Error).message,
        payload: null,
      });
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
          <button
            type="button"
            onClick={() => setActiveTab("translator")}
            className={`whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              activeTab === "translator"
                ? "text-emerald-800 underline underline-offset-8 decoration-2"
                : "hover:text-slate-900"
            }`}
          >
            Translator
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("spec")}
            className={`whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              activeTab === "spec"
                ? "text-emerald-800 underline underline-offset-8 decoration-2"
                : "hover:text-slate-900"
            }`}
          >
            Mapping Spec
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("repository")}
            className={`whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              activeTab === "repository"
                ? "text-emerald-800 underline underline-offset-8 decoration-2"
                : "hover:text-slate-900"
            }`}
          >
            Repository
          </button>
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
            Load Sample Record
          </button>
        </div>
      </header>

      {/* Mobile Tab Switcher */}
      <div className="md:hidden bg-white border-b border-slate-200 px-4 py-2 flex items-center gap-2">
        {(["translator", "spec", "repository"] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setActiveTab(tab)}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md capitalize whitespace-nowrap ${
              activeTab === tab
                ? "bg-emerald-700 text-white"
                : "bg-slate-100 text-slate-700"
            }`}
          >
            {tab === "spec" ? "Mapping Spec" : tab}
          </button>
        ))}
      </div>

      <main className="max-w-[1440px] mx-auto px-4 sm:px-6 py-6">
        {activeTab === "translator" && (
          <>
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 mb-6">
              <div>
                <h1 className="text-2xl font-bold tracking-tight text-slate-900 text-balance">
                  Legacy Clinic EMR to HL7 FHIR R4 Translator
                </h1>
                <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  <span>NDHI Aligned</span>
                  <span aria-hidden="true">·</span>
                  <span>Nigeria Core FHIR R4 Profiles</span>
                  <span aria-hidden="true">·</span>
                  <span>100% Deterministic Rule Engine</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-slate-600">Target: {fhirTarget}</span>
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
              {/* Left Column: Legacy Clinic EMR Input Form */}
              <section
                className="lg:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden"
                aria-label="Legacy Clinic Record Input"
              >
                <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">
                      01. Legacy Clinic EMR Record
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Raw hospital register fields converted deterministically in real time
                    </p>
                  </div>
                </div>

                <div className="p-5 space-y-5">
                  <div>
                    <h3 className="text-xs font-bold text-slate-700 mb-3">
                      Facility & Patient Identifiers
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <label className="block">
                        <span className="block text-xs font-semibold text-slate-600 mb-1">
                          HFR Facility Code
                        </span>
                        <input
                          type="text"
                          value={formData.facility_code}
                          onChange={(e) => updateField("facility_code", e.target.value)}
                          className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/15"
                        />
                      </label>
                      <label className="block">
                        <span className="block text-xs font-semibold text-slate-600 mb-1">
                          Hospital Patient Folder ID
                        </span>
                        <input
                          type="text"
                          value={formData.hospital_patient_id}
                          onChange={(e) => updateField("hospital_patient_id", e.target.value)}
                          className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/15"
                        />
                      </label>
                      <label className="block sm:col-span-2">
                        <span className="block text-xs font-semibold text-slate-600 mb-1">
                          National Identification Number (NIN)
                          <span className="font-normal text-slate-400 ml-1">
                            Optional · 11 digits
                          </span>
                        </span>
                        <input
                          type="text"
                          value={formData.nin ?? ""}
                          onChange={(e) => updateField("nin", e.target.value)}
                          placeholder="Leave blank if patient has no NIN"
                          className="w-full h-9 px-3 text-sm font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/15"
                        />
                      </label>
                    </div>
                  </div>

                  <div className="pt-4 border-t border-slate-100">
                    <h3 className="text-xs font-bold text-slate-700 mb-3">
                      Demographics & Contact
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <label className="block">
                        <span className="block text-xs font-semibold text-slate-600 mb-1">
                          Surname
                        </span>
                        <input
                          type="text"
                          value={formData.surname}
                          onChange={(e) => updateField("surname", e.target.value)}
                          className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/15"
                        />
                      </label>
                      <label className="block">
                        <span className="block text-xs font-semibold text-slate-600 mb-1">
                          Other Names
                        </span>
                        <input
                          type="text"
                          value={formData.other_names}
                          onChange={(e) => updateField("other_names", e.target.value)}
                          className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/15"
                        />
                      </label>
                      <label className="block">
                        <span className="block text-xs font-semibold text-slate-600 mb-1">
                          Gender (M, F, Male, Female)
                        </span>
                        <input
                          type="text"
                          value={formData.gender}
                          onChange={(e) => updateField("gender", e.target.value)}
                          className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/15"
                        />
                      </label>
                      <label className="block">
                        <span className="block text-xs font-semibold text-slate-600 mb-1">
                          Date of Birth (DD/MM/YYYY)
                        </span>
                        <input
                          type="text"
                          value={formData.date_of_birth}
                          onChange={(e) => updateField("date_of_birth", e.target.value)}
                          className="w-full h-9 px-3 text-sm font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/15"
                        />
                      </label>
                      <label className="block sm:col-span-2">
                        <span className="block text-xs font-semibold text-slate-600 mb-1">
                          Nigerian Mobile Number
                          <span className="font-normal text-slate-400 ml-1">
                            080 / 081 / 070 / 090 / 091 or +234
                          </span>
                        </span>
                        <input
                          type="text"
                          value={formData.phone_number}
                          onChange={(e) => updateField("phone_number", e.target.value)}
                          className="w-full h-9 px-3 text-sm font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/15"
                        />
                      </label>
                    </div>
                  </div>

                  <div className="pt-4 border-t border-slate-100">
                    <h3 className="text-xs font-bold text-slate-700 mb-3">
                      Residential Address
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <label className="block sm:col-span-2">
                        <span className="block text-xs font-semibold text-slate-600 mb-1">
                          Street Address
                        </span>
                        <input
                          type="text"
                          value={formData.address_line}
                          onChange={(e) => updateField("address_line", e.target.value)}
                          className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/15"
                        />
                      </label>
                      <label className="block">
                        <span className="block text-xs font-semibold text-slate-600 mb-1">
                          Local Government Area (LGA)
                        </span>
                        <input
                          type="text"
                          value={formData.lga}
                          onChange={(e) => updateField("lga", e.target.value)}
                          className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/15"
                        />
                      </label>
                      <label className="block">
                        <span className="block text-xs font-semibold text-slate-600 mb-1">
                          State
                        </span>
                        <input
                          type="text"
                          value={formData.state}
                          onChange={(e) => updateField("state", e.target.value)}
                          className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/15"
                        />
                      </label>
                    </div>
                  </div>

                  <div className="pt-4 border-t border-slate-100">
                    <h3 className="text-xs font-bold text-slate-700 mb-3">
                      Clinical Encounter & Diagnosis
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <label className="block">
                        <span className="block text-xs font-semibold text-slate-600 mb-1">
                          Encounter Date
                        </span>
                        <input
                          type="text"
                          value={formData.encounter_date}
                          onChange={(e) => updateField("encounter_date", e.target.value)}
                          className="w-full h-9 px-3 text-sm font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/15"
                        />
                      </label>
                      <label className="block">
                        <span className="block text-xs font-semibold text-slate-600 mb-1">
                          Visit Type
                        </span>
                        <select
                          value={formData.visit_type}
                          onChange={(e) =>
                            updateField("visit_type", e.target.value as VisitType)
                          }
                          className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/15"
                        >
                          <option value="outpatient">Outpatient (AMB)</option>
                          <option value="emergency">Emergency (EMER)</option>
                          <option value="inpatient">Inpatient (IMP)</option>
                        </select>
                      </label>
                      <label className="block">
                        <span className="block text-xs font-semibold text-slate-600 mb-1">
                          Diagnosis Description
                        </span>
                        <input
                          type="text"
                          value={formData.diagnosis_text}
                          onChange={(e) => updateField("diagnosis_text", e.target.value)}
                          className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/15"
                        />
                      </label>
                      <label className="block">
                        <span className="block text-xs font-semibold text-slate-600 mb-1">
                          ICD-10 Code (Optional)
                        </span>
                        <input
                          type="text"
                          value={formData.icd10_code ?? ""}
                          onChange={(e) => updateField("icd10_code", e.target.value)}
                          className="w-full h-9 px-3 text-sm font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-700/15"
                        />
                      </label>
                    </div>
                  </div>
                </div>
              </section>

              {/* Right Column: Validated FHIR R4 JSON Output */}
              <section
                className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden"
                aria-label="Validated HL7 FHIR R4 Output"
              >
                <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">
                      02. Validated HL7 FHIR R4 Output
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Nigeria Core Profile Bundle with atomic internal urn:uuid references
                    </p>
                  </div>

                  <div
                    className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg"
                    role="tablist"
                    aria-label="JSON output mode"
                  >
                    {(
                      [
                        { id: "bundle", label: "Transaction Bundle" },
                        { id: "patient", label: "Patient Resource" },
                        { id: "legacy", label: "Legacy Input" },
                      ] as const
                    ).map((mode) => (
                      <button
                        key={mode.id}
                        type="button"
                        role="tab"
                        aria-selected={jsonView === mode.id}
                        onClick={() => setJsonView(mode.id)}
                        className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                          jsonView === mode.id
                            ? "bg-white text-slate-900 shadow-sm"
                            : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        {mode.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="p-5 space-y-4">
                  {/* Validation Checks Grid */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {translation.checks.map((check) => {
                      const styles =
                        check.status === "pass"
                          ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                          : check.status === "info"
                          ? "bg-amber-50 border-amber-200 text-amber-900"
                          : "bg-red-50 border-red-200 text-red-900";
                      return (
                        <div
                          key={check.id}
                          className={`flex items-start gap-2.5 p-2.5 rounded-lg border text-xs ${styles}`}
                        >
                          {check.status === "pass" ? (
                            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
                          ) : check.status === "info" ? (
                            <Info className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                          ) : (
                            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
                          )}
                          <div className="min-w-0">
                            <div className="font-bold">{check.label}</div>
                            <div className="font-mono text-[11px] opacity-90 truncate">
                              {check.detail}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Code Viewer */}
                  <pre className="bg-slate-900 text-slate-100 rounded-lg p-4 text-xs leading-relaxed overflow-auto max-h-[520px] font-mono">
                    {activeJsonString}
                  </pre>

                  {/* Action Toolbar */}
                  <div className="flex flex-wrap items-center gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={() => handleCopy(activeJsonString, "json")}
                      className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      {copiedKey === "json" ? "Copied FHIR JSON" : "Copy FHIR JSON"}
                    </button>

                    <button
                      type="button"
                      disabled={!translation.ok}
                      onClick={handleDownloadBundle}
                      className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 text-slate-800 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download FHIR Bundle (.json)
                    </button>

                    <button
                      type="button"
                      disabled={!translation.ok || syncState.status === "loading"}
                      onClick={handleSyncToHapi}
                      className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <Send className="w-3.5 h-3.5" />
                      {syncState.status === "loading"
                        ? "Syncing to HAPI FHIR..."
                        : "Test Push to HAPI FHIR Sandbox"}
                    </button>
                  </div>

                  {/* Upstream HAPI FHIR Response */}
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

        {activeTab === "spec" && (
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-5 border-b border-slate-200">
              <h1 className="text-xl font-bold text-slate-900">
                Deterministic Mapping Specification
              </h1>
              <p className="text-sm text-slate-500 mt-1">
                Every field transformation is rule-based, auditable, and aligned with Nigeria Core FHIR R4 profiles.
              </p>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-bold text-slate-600">
                    <th className="py-3 px-6">Legacy EMR Field</th>
                    <th className="py-3 px-6">Deterministic Normalization Rule</th>
                    <th className="py-3 px-6">HL7 FHIR R4 Path</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {MAPPING_SPEC_ROWS.map((row) => (
                    <tr key={row.legacy} className="hover:bg-slate-50/80">
                      <td className="py-3 px-6 font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">
                        {row.legacy}
                      </td>
                      <td className="py-3 px-6 text-slate-700 text-xs sm:text-sm">
                        {row.rule}
                      </td>
                      <td className="py-3 px-6 font-mono text-xs text-emerald-800">
                        {row.fhirPath}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {activeTab === "repository" && (
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
              <div>
                <h1 className="text-lg font-bold text-slate-900">
                  nigeria-fhir-bridge Open-Source Repository
                </h1>
                <p className="text-xs text-slate-500 mt-0.5">
                  Python 3.11+ FastAPI backend, pytest suite, Docker Compose, and standalone static UI
                </p>
              </div>
              {selectedRepoFile && (
                <button
                  type="button"
                  onClick={() => handleCopy(selectedRepoFile.content, selectedRepoFile.path)}
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  {copiedKey === selectedRepoFile.path
                    ? `Copied ${selectedRepoFile.path}`
                    : `Copy ${selectedRepoFile.path}`}
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 min-h-[540px]">
              <aside className="md:col-span-3 border-b md:border-b-0 md:border-r border-slate-200 bg-slate-50 p-3 space-y-1">
                {repoLoading && (
                  <div className="text-xs text-slate-500 p-2">Loading repository files...</div>
                )}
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

              <div className="md:col-span-9 p-4 bg-slate-900 text-slate-100 overflow-auto max-h-[640px]">
                <pre className="text-xs leading-relaxed font-mono">
                  {selectedRepoFile ? selectedRepoFile.content : "Select a file to view source."}
                </pre>
              </div>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}

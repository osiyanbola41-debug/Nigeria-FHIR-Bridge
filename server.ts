import express from "express";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";
import { createServer as createViteServer } from "vite";
import {
  PROFILE_PRESET_DEFS,
  buildIpsPatientSummary,
  translateLegacyRecord,
  type LegacyEncounterInput,
  type ProfilePresetId,
} from "./src/fhirMapper.ts";
import {
  ALLOWED_TARGET_FIELDS,
  REQUIRED_MAPPED_FIELDS,
  parseCsvRows,
  runBatchTranslation,
  validateColumnMapping,
} from "./src/batchParser.ts";
import { validateFhirPayload } from "./src/validator.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = 3000;
const ENVIRONMENT_MODE = (process.env.ENVIRONMENT_MODE || "sandbox").trim().toLowerCase();
const FHIR_BASE_URL = (process.env.FHIR_BASE_URL || "https://hapi.fhir.org/baseR4").replace(
  /\/+$/,
  ""
);
const ALLOW_EXTERNAL_SYNC = (process.env.ALLOW_EXTERNAL_SYNC || "true").toLowerCase() !== "false";
const INCLUDE_PROFILE_META = (process.env.INCLUDE_PROFILE_META || "false").toLowerCase() === "true";
const MAX_BATCH_ROWS = Number(process.env.MAX_BATCH_ROWS || "500") || 500;
const ANONYMIZE_SALT = process.env.ANONYMIZE_SALT || "nigeria-fhir-bridge-ndpa-salt-change-in-prod";
const HFR_API_BASE_URL = (
  process.env.HFR_API_BASE_URL || "https://hfr.fmohconnect.gov.ng/api/v1"
).replace(/\/+$/, "");
const HFR_API_KEY = process.env.HFR_API_KEY || "";
const OUTBOX_STORE_PATH = path.resolve(__dirname, "nigeria_fhir_outbox_node.json");

const SYNTHETIC_HFR_DIRECTORY = [
  {
    facility_code: "NG-LA-HFR-00412",
    facility_name: "Surulere Model Primary Health Centre (Synthetic)",
    facility_level: "Primary",
    ownership: "Public",
    state: "Lagos",
    lga: "Surulere",
  },
  {
    facility_code: "NG-LA-HFR-00001",
    facility_name: "Lagos University Teaching Hospital - LUTH (Reference)",
    facility_level: "Tertiary",
    ownership: "Public",
    state: "Lagos",
    lga: "Idi-Araba / Mushin",
  },
  {
    facility_code: "NG-KN-HFR-00108",
    facility_name: "Tarauni Maternal & Child Clinic (Synthetic)",
    facility_level: "Primary",
    ownership: "Public",
    state: "Kano",
    lga: "Tarauni",
  },
  {
    facility_code: "NG-FC-HFR-00019",
    facility_name: "Wuse General Specialist Annex (Synthetic)",
    facility_level: "Secondary",
    ownership: "Public",
    state: "FCT Abuja",
    lga: "Abuja Municipal",
  },
  {
    facility_code: "NG-OY-HFR-00214",
    facility_name: "Ring Road Specialist Outpatient Unit (Synthetic)",
    facility_level: "Secondary",
    ownership: "Public",
    state: "Oyo",
    lga: "Ibadan North",
  },
  {
    facility_code: "NG-ED-HFR-00077",
    facility_name: "Oredo Viral Hemorrhagic Isolation Ward (Synthetic)",
    facility_level: "Tertiary",
    ownership: "Public",
    state: "Edo",
    lga: "Oredo",
  },
  {
    facility_code: "NG-RV-HFR-00309",
    facility_name: "Diobu Community Health Centre (Synthetic)",
    facility_level: "Primary",
    ownership: "Public",
    state: "Rivers",
    lga: "Port Harcourt",
  },
];

const REPO_FILE_LIST = [
  "pyproject.toml",
  "requirements.txt",
  ".github/workflows/ci.yml",
  "app/__init__.py",
  "app/config.py",
  "app/presets.py",
  "app/privacy.py",
  "app/normalizers.py",
  "app/schemas.py",
  "app/mapper.py",
  "app/validator.py",
  "app/queue.py",
  "app/hfr.py",
  "app/client.py",
  "app/generate_synthetic.py",
  "app/package_export.py",
  "app/main.py",
  "mappings/openmrs_export.json",
  "mappings/sormas_surveillance.json",
  "mappings/nhmis_dhis2.json",
  "static/index.html",
  "tests/test_mapper.py",
  "tests/test_batch_and_api.py",
  "tests/test_upgrades.py",
  "Dockerfile",
  "docker-compose.yml",
  ".env.example",
  ".gitignore",
  "CONTRIBUTING.md",
  "LICENSE",
  "README.md",
];

interface OutboxItem {
  id: string;
  created_at: string;
  updated_at: string;
  facility_code: string;
  hospital_patient_id: string;
  anonymized: boolean;
  profile_preset: string;
  target_url: string;
  bundle: Record<string, unknown>;
  status: "pending" | "retrying" | "dispatched" | "dead_letter";
  attempts: number;
  max_attempts: number;
  next_retry_at: string;
  last_status_code: number | null;
  last_error: string | null;
}

interface AuditRecord {
  id: string;
  timestamp: string;
  action: string;
  actor: string;
  resource_ref: string;
  outcome: string;
  ndpa_breach_alert: boolean;
  event: Record<string, unknown>;
}

interface OutboxStoreState {
  items: OutboxItem[];
  audit_events: AuditRecord[];
}

function loadStore(): OutboxStoreState {
  try {
    if (fs.existsSync(OUTBOX_STORE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(OUTBOX_STORE_PATH, "utf-8"));
      return {
        items: Array.isArray(parsed.items) ? parsed.items : [],
        audit_events: Array.isArray(parsed.audit_events) ? parsed.audit_events : [],
      };
    }
  } catch {
    // ignore corrupt local state
  }
  return { items: [], audit_events: [] };
}

function saveStore(state: OutboxStoreState): void {
  fs.writeFileSync(OUTBOX_STORE_PATH, JSON.stringify(state, null, 2), "utf-8");
}

function updateStore<T>(mutator: (state: OutboxStoreState) => T): T {
  const state = loadStore();
  const res = mutator(state);
  saveStore(state);
  return res;
}

function buildAuditRecord(
  actionType: string,
  actor: string,
  resourceRef: string,
  outcomeDesc: string,
  outcome = "0",
  ndpaBreachAlert = false
): AuditRecord {
  const timestamp = new Date().toISOString();
  const id = `AUD-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
  const event = {
    resourceType: "AuditEvent",
    type: {
      system: "http://terminology.hl7.org/CodeSystem/audit-event-type",
      code: "rest",
      display: "RESTful Operation",
    },
    subtype: [{ system: "https://ndpc.gov.ng/gaid-2025/audit", code: actionType }],
    action: actionType === "translate" || actionType === "queue" ? "C" : "E",
    recorded: timestamp,
    outcome,
    outcomeDesc,
    agent: [{ who: { display: actor }, requestor: true }],
    source: { site: "Nigeria FHIR Bridge" },
    entity: [
      {
        what: { reference: resourceRef },
        name: `NDPA_72H_WATCH=${ndpaBreachAlert ? "ALERT" : "NORMAL"}`,
      },
    ],
  };
  return {
    id,
    timestamp,
    action: actionType,
    actor,
    resource_ref: resourceRef,
    outcome,
    ndpa_breach_alert: ndpaBreachAlert,
    event,
  };
}

function recordAudit(
  actionType: string,
  actor: string,
  resourceRef: string,
  outcomeDesc: string,
  outcome = "0",
  ndpaBreachAlert = false
): void {
  updateStore((store) => {
    store.audit_events.unshift(
      buildAuditRecord(actionType, actor, resourceRef, outcomeDesc, outcome, ndpaBreachAlert)
    );
    store.audit_events = store.audit_events.slice(0, 150);
  });
}

function extractBundlePatientId(bundle: Record<string, unknown>, fallback: string): string {
  const entries = Array.isArray(bundle.entry)
    ? (bundle.entry as Array<{ resource?: Record<string, unknown> }>)
    : [];
  const patientEntry = entries.find((e) => e.resource?.resourceType === "Patient");
  const identifiers = Array.isArray(patientEntry?.resource?.identifier)
    ? (patientEntry?.resource?.identifier as Array<{ value?: string }>)
    : [];
  const mrVal = identifiers.slice(-1)[0]?.value;
  return (mrVal && String(mrVal).trim()) || fallback || "Unknown";
}

function summarizeOutbox(items: OutboxItem[]) {
  const counts = { pending: 0, retrying: 0, dispatched: 0, dead_letter: 0, total: items.length };
  for (const item of items) {
    if (item.status in counts) counts[item.status] += 1;
  }
  return counts;
}

function parseOptionalBool(raw: unknown): boolean | undefined {
  if (typeof raw !== "string") return undefined;
  const norm = raw.trim().toLowerCase();
  if (norm === "true" || norm === "1") return true;
  if (norm === "false" || norm === "0") return false;
  return undefined;
}

function parseProfilePreset(raw: unknown): ProfilePresetId {
  if (typeof raw !== "string") return "base_r4";
  const norm = raw.trim().toLowerCase();
  if (norm === "nphcda_immunization_ig" || norm === "nigeria_core_experimental") {
    return norm;
  }
  return "base_r4";
}

function parseOperationOutcomeIssues(payload: unknown): Array<{
  severity: string;
  code: string;
  diagnostics: string;
}> {
  if (!payload || typeof payload !== "object") return [];
  const obj = payload as Record<string, unknown>;
  if (obj.resourceType !== "OperationOutcome" || !Array.isArray(obj.issue)) return [];
  return obj.issue
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((item) => ({
      severity: String(item.severity ?? "information"),
      code: String(item.code ?? "informational"),
      diagnostics: String(
        item.diagnostics ??
          (item.details as { text?: string } | undefined)?.text ??
          "No diagnostic details provided."
      ),
    }));
}

async function dispatchBundleUpstream(bundle: Record<string, unknown>) {
  if (!ALLOW_EXTERNAL_SYNC) {
    return {
      ok: false as const,
      statusCode: 403,
      errorType: "sync_disabled",
      error: "External FHIR server sync is disabled (ALLOW_EXTERNAL_SYNC=false).",
      issues: [],
      body: null,
    };
  }
  try {
    const upstream = await fetch(FHIR_BASE_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/fhir+json",
        Accept: "application/fhir+json",
      },
      body: JSON.stringify(bundle),
      signal: AbortSignal.timeout(20000),
    });
    const rawText = await upstream.text();
    let parsedBody: Record<string, unknown>;
    try {
      parsedBody = JSON.parse(rawText);
    } catch {
      parsedBody = { raw_text: rawText };
    }
    const issues = parseOperationOutcomeIssues(parsedBody);
    if (!upstream.ok) {
      const firstDiag =
        issues[0]?.diagnostics || `Upstream FHIR server returned HTTP ${upstream.status}.`;
      return {
        ok: false as const,
        statusCode: upstream.status,
        errorType: issues.length > 0 ? "upstream_operation_outcome" : "upstream_http_error",
        error: firstDiag,
        issues,
        body: parsedBody,
      };
    }
    return { ok: true as const, statusCode: upstream.status, issues, body: parsedBody };
  } catch (err) {
    const isTimeout = (err as Error).name === "TimeoutError";
    return {
      ok: false as const,
      statusCode: isTimeout ? 504 : 502,
      errorType: isTimeout ? "upstream_timeout" : "upstream_unreachable",
      error: `Could not reach FHIR server at ${FHIR_BASE_URL}: ${(err as Error).message}`,
      issues: [],
      body: null,
    };
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "2mb" }));

  app.get("/health", (_req, res) => {
    res.json({
      status: "ok",
      service: "Nigeria FHIR Bridge",
      version: "1.3.0",
      environment_mode: ENVIRONMENT_MODE,
      is_public_sandbox: FHIR_BASE_URL.toLowerCase().includes("hapi.fhir.org"),
      fhir_base_url: FHIR_BASE_URL,
      allow_external_sync: ALLOW_EXTERNAL_SYNC,
      include_profile_meta: INCLUDE_PROFILE_META,
      profile_preset: "base_r4",
      hfr_api_configured: Boolean(HFR_API_KEY),
      max_batch_rows: MAX_BATCH_ROWS,
      reference_repository: "https://github.com/digitalhealth-gov-ng/Nigeria-Core",
    });
  });

  app.get("/api/v1/schema/fields", (_req, res) => {
    const required = Array.from(REQUIRED_MAPPED_FIELDS).sort();
    const optional = Array.from(ALLOWED_TARGET_FIELDS)
      .filter((f) => !REQUIRED_MAPPED_FIELDS.has(f))
      .sort();
    res.json({
      required_fields: required,
      optional_fields: optional,
      allowed_target_fields: Array.from(ALLOWED_TARGET_FIELDS).sort(),
      date_formats: ["YYYY-MM-DD", "DD/MM/YYYY", "DD-MM-YYYY"],
    });
  });

  app.get("/api/v1/presets", (_req, res) => {
    const mappingsDir = path.resolve(__dirname, "mappings");
    const mappingPresets: unknown[] = [];
    if (fs.existsSync(mappingsDir)) {
      for (const file of fs.readdirSync(mappingsDir).sort()) {
        if (file.endsWith(".json")) {
          try {
            mappingPresets.push(JSON.parse(fs.readFileSync(path.join(mappingsDir, file), "utf-8")));
          } catch {
            // skip malformed JSON
          }
        }
      }
    }
    res.json({
      mapping_presets: mappingPresets,
      profile_presets: Object.values(PROFILE_PRESET_DEFS),
    });
  });

  app.get("/api/v1/hfr/facilities", async (req, res) => {
    const query = String(req.query.query ?? "").trim();
    const state = String(req.query.state ?? "").trim();
    const qLower = query.toLowerCase();
    const sLower = state.toLowerCase();

    if (HFR_API_KEY) {
      try {
        const params = new URLSearchParams();
        if (query) params.set("search", query);
        if (state) params.set("state", state);
        const hfrRes = await fetch(`${HFR_API_BASE_URL}/facilities?${params.toString()}`, {
          headers: { "X-API-Key": HFR_API_KEY, Accept: "application/json" },
          signal: AbortSignal.timeout(10000),
        });
        if (hfrRes.ok) {
          const payload = (await hfrRes.json()) as { data?: Array<Record<string, unknown>> };
          const items = Array.isArray(payload?.data) ? payload.data : [];
          recordAudit(
            "hfr_lookup",
            "Workbench Operator",
            `Location?search=${query || state || "ALL"}`,
            `Live HFR API returned ${items.length} facilities.`
          );
          res.json({
            source: "live_hfr_api",
            api_key_configured: true,
            facilities: items.slice(0, 25).map((item) => ({
              facility_code: String(item.facility_code ?? item.hfr_id ?? item.id ?? ""),
              facility_name: String(item.facility_name ?? item.name ?? ""),
              facility_level: String(item.facility_level ?? item.level ?? "Unknown"),
              ownership: String(item.ownership ?? "Unknown"),
              state: String(item.state ?? ""),
              lga: String(item.lga ?? ""),
            })),
          });
          return;
        }
      } catch {
        // fallback cleanly
      }
    }

    const filtered = SYNTHETIC_HFR_DIRECTORY.filter(
      (f) =>
        (!qLower ||
          f.facility_code.toLowerCase().includes(qLower) ||
          f.facility_name.toLowerCase().includes(qLower) ||
          f.lga.toLowerCase().includes(qLower)) &&
        (!sLower || f.state.toLowerCase().includes(sLower))
    );
    recordAudit(
      "hfr_lookup",
      "Workbench Operator",
      `Location?search=${query || state || "ALL"}`,
      `Offline synthetic HFR lookup matched ${filtered.length} facility record(s).`
    );
    res.json({
      source: "offline_synthetic_directory",
      api_key_configured: Boolean(HFR_API_KEY),
      note: HFR_API_KEY
        ? "Live HFR endpoint unavailable; served cached synthetic reference entries."
        : "Set HFR_API_KEY from https://hfr.fmohconnect.gov.ng/developers for live FMOH facility verification.",
      facilities: filtered,
    });
  });

  app.post("/api/v1/translate/patient", (req, res) => {
    const includeProfileMeta =
      parseOptionalBool(req.query.include_profile_meta) ?? INCLUDE_PROFILE_META;
    const profilePreset = parseProfilePreset(req.query.profile_preset);
    const anonymize = parseOptionalBool(req.query.anonymize) ?? false;
    const result = translateLegacyRecord(req.body as LegacyEncounterInput, {
      includeProfileMeta,
      profilePreset,
      anonymize,
      anonymizeSalt: ANONYMIZE_SALT,
    });
    if (!result.ok || !result.patientResource) {
      res.status(422).json({ detail: result.errors.join(" | ") });
      return;
    }
    res.setHeader("Content-Type", "application/fhir+json");
    res.json(result.patientResource);
  });

  app.post("/api/v1/translate/bundle", (req, res) => {
    const includeProfileMeta =
      parseOptionalBool(req.query.include_profile_meta) ?? INCLUDE_PROFILE_META;
    const profilePreset = parseProfilePreset(req.query.profile_preset);
    const anonymize = parseOptionalBool(req.query.anonymize) ?? false;
    const body = req.body as LegacyEncounterInput;
    const result = translateLegacyRecord(body, {
      includeProfileMeta,
      profilePreset,
      anonymize,
      anonymizeSalt: ANONYMIZE_SALT,
    });
    if (!result.ok || !result.bundleResource) {
      res.status(422).json({ detail: result.errors.join(" | ") });
      return;
    }
    const bundlePatientId = extractBundlePatientId(
      result.bundleResource,
      body.hospital_patient_id || "Unknown"
    );
    recordAudit(
      anonymize ? "anonymize" : "translate",
      "API Client",
      `Patient/${bundlePatientId}`,
      `Translated bundle (preset=${profilePreset}, anonymize=${anonymize}).`
    );
    res.setHeader("Content-Type", "application/fhir+json");
    res.json(result.bundleResource);
  });

  app.post("/api/v1/export/patient-summary", (req, res) => {
    const anonymize = parseOptionalBool(req.query.anonymize) ?? false;
    const body = req.body as LegacyEncounterInput;
    const summary = buildIpsPatientSummary(body, {
      anonymize,
      anonymizeSalt: ANONYMIZE_SALT,
    });
    if (!summary) {
      res.status(422).json({ detail: "Invalid encounter record; could not generate IPS summary." });
      return;
    }
    const ipsPatientId = extractBundlePatientId(
      summary.ips_bundle,
      body.hospital_patient_id || "Unknown"
    );
    recordAudit(
      "ips_export",
      "Clinic Clinician / Patient",
      `Patient/${ipsPatientId}`,
      `Exported IPS Document Bundle + offline QR card (anonymize=${anonymize}).`
    );
    res.json(summary);
  });

  app.post("/api/v1/translate/batch", (req, res) => {
    const includeProfileMeta =
      parseOptionalBool(req.query.include_profile_meta) ?? INCLUDE_PROFILE_META;
    const profilePreset = parseProfilePreset(req.query.profile_preset);
    const anonymize = parseOptionalBool(req.query.anonymize) ?? false;
    const body = req.body as {
      records?: Record<string, unknown>[];
      column_mapping?: Record<string, string>;
    };
    if (!Array.isArray(body?.records) || body.records.length === 0) {
      res.status(422).json({ detail: "records must be a non-empty array." });
      return;
    }
    if (body.records.length > MAX_BATCH_ROWS) {
      res.status(422).json({
        detail: {
          error: "batch_limit_exceeded",
          message: `Batch contains ${body.records.length} rows, exceeding the maximum allowed ${MAX_BATCH_ROWS} rows per request.`,
          max_rows: MAX_BATCH_ROWS,
          received_rows: body.records.length,
        },
      });
      return;
    }
    const headers =
      body.records[0] && typeof body.records[0] === "object" ? Object.keys(body.records[0]) : [];
    const mappingCheck = validateColumnMapping(body.column_mapping ?? {}, headers);
    if (!mappingCheck.valid) {
      res.status(422).json({
        detail: {
          error: "invalid_column_mapping",
          message: mappingCheck.message,
          unknown_target_fields: mappingCheck.unknown_target_fields,
          missing_required_mappings: mappingCheck.missing_required_mappings,
          allowed_target_fields: mappingCheck.allowed_target_fields,
        },
      });
      return;
    }

    res.json(
      runBatchTranslation(body.records, body.column_mapping ?? {}, {
        includeProfileMeta,
        profilePreset,
        anonymize,
        anonymizeSalt: ANONYMIZE_SALT,
      })
    );
  });

  app.post("/api/v1/translate/csv", (req, res) => {
    const includeProfileMeta =
      parseOptionalBool(req.query.include_profile_meta) ?? INCLUDE_PROFILE_META;
    const profilePreset = parseProfilePreset(req.query.profile_preset);
    const anonymize = parseOptionalBool(req.query.anonymize) ?? false;
    const body = req.body as {
      csv_text?: string;
      column_mapping?: Record<string, string>;
    };
    if (!body?.csv_text || !body.csv_text.trim()) {
      res.status(422).json({
        detail: { error: "empty_csv", message: "csv_text cannot be empty." },
      });
      return;
    }
    const { headers, rows } = parseCsvRows(body.csv_text);
    if (rows.length === 0) {
      res.status(422).json({
        detail: { error: "empty_csv", message: "CSV input contains no data rows." },
      });
      return;
    }
    if (rows.length > MAX_BATCH_ROWS) {
      res.status(422).json({
        detail: {
          error: "batch_limit_exceeded",
          message: `Batch contains ${rows.length} rows, exceeding the maximum allowed ${MAX_BATCH_ROWS} rows per request.`,
          max_rows: MAX_BATCH_ROWS,
          received_rows: rows.length,
        },
      });
      return;
    }
    const mappingCheck = validateColumnMapping(body.column_mapping ?? {}, headers);
    if (!mappingCheck.valid) {
      res.status(422).json({
        detail: {
          error: "invalid_column_mapping",
          message: mappingCheck.message,
          unknown_target_fields: mappingCheck.unknown_target_fields,
          missing_required_mappings: mappingCheck.missing_required_mappings,
          allowed_target_fields: mappingCheck.allowed_target_fields,
        },
      });
      return;
    }

    res.json(
      runBatchTranslation(rows, body.column_mapping ?? {}, {
        includeProfileMeta,
        profilePreset,
        anonymize,
        anonymizeSalt: ANONYMIZE_SALT,
      })
    );
  });

  app.post("/api/v1/validate/fhir", (req, res) => {
    const requireProfileMeta = parseOptionalBool(req.query.require_profile_meta) ?? false;
    const profilePreset = parseProfilePreset(req.query.profile_preset);
    const report = validateFhirPayload((req.body ?? {}) as Record<string, unknown>, {
      requireProfileMeta,
      profilePreset,
    });
    res.json(report);
  });

  app.post("/api/v1/sync/bundle", async (req, res) => {
    const includeProfileMeta =
      parseOptionalBool(req.query.include_profile_meta) ?? INCLUDE_PROFILE_META;
    const profilePreset = parseProfilePreset(req.query.profile_preset);
    const anonymize = parseOptionalBool(req.query.anonymize) ?? false;
    const body = req.body as LegacyEncounterInput;

    const result = translateLegacyRecord(body, {
      includeProfileMeta,
      profilePreset,
      anonymize,
      anonymizeSalt: ANONYMIZE_SALT,
    });
    if (!result.ok || !result.bundleResource) {
      res.status(422).json({ detail: { error: result.errors.join(" | ") } });
      return;
    }

    const isPublicSandbox = FHIR_BASE_URL.toLowerCase().includes("hapi.fhir.org");
    const syncPatientId = extractBundlePatientId(
      result.bundleResource,
      body.hospital_patient_id || "Unknown"
    );
    const pushRes = await dispatchBundleUpstream(result.bundleResource);
    if (!pushRes.ok) {
      recordAudit(
        "dispatch_fail",
        "Sync Client",
        `Patient/${syncPatientId}`,
        pushRes.error,
        "8",
        pushRes.statusCode === 401 || pushRes.statusCode === 403
      );
      res.status(pushRes.statusCode).json({
        detail: {
          error_type: pushRes.errorType,
          error: pushRes.error,
          fhir_server: FHIR_BASE_URL,
          environment_mode: ENVIRONMENT_MODE,
          issues: pushRes.issues,
          operation_outcome: pushRes.body,
        },
      });
      return;
    }

    recordAudit(
      "dispatch_ok",
      "Sync Client",
      `Patient/${syncPatientId}`,
      `HTTP ${pushRes.statusCode} synced to ${FHIR_BASE_URL}.`
    );
    res.json({
      synced: true,
      status_code: pushRes.statusCode,
      environment_mode: ENVIRONMENT_MODE,
      is_public_sandbox: isPublicSandbox,
      fhir_server: FHIR_BASE_URL,
      response_resource_type: pushRes.body?.resourceType || "Bundle",
      issues: pushRes.issues,
      submitted_bundle: result.bundleResource,
      fhir_response: pushRes.body,
    });
  });

  // Offline Store-and-Forward Outbox Queue + AuditEvent API
  app.post("/api/v1/outbox/enqueue", (req, res) => {
    const includeProfileMeta =
      parseOptionalBool(req.query.include_profile_meta) ?? INCLUDE_PROFILE_META;
    const profilePreset = parseProfilePreset(req.query.profile_preset);
    const anonymize = parseOptionalBool(req.query.anonymize) ?? false;
    const body = req.body as LegacyEncounterInput;

    const result = translateLegacyRecord(body, {
      includeProfileMeta,
      profilePreset,
      anonymize,
      anonymizeSalt: ANONYMIZE_SALT,
    });
    if (!result.ok || !result.bundleResource) {
      res.status(422).json({ detail: result.errors.join(" | ") });
      return;
    }

    const storedId = extractBundlePatientId(
      result.bundleResource,
      body.hospital_patient_id || "Unknown"
    );

    const nowIso = new Date().toISOString();
    const item: OutboxItem = {
      id: `OUT-${crypto.randomBytes(5).toString("hex").toUpperCase()}`,
      created_at: nowIso,
      updated_at: nowIso,
      facility_code: body.facility_code,
      hospital_patient_id: storedId,
      anonymized: anonymize,
      profile_preset: profilePreset,
      target_url: FHIR_BASE_URL,
      bundle: result.bundleResource,
      status: "pending",
      attempts: 0,
      max_attempts: 5,
      next_retry_at: nowIso,
      last_status_code: null,
      last_error: null,
    };

    const updatedSummary = updateStore((store) => {
      store.items.unshift(item);
      store.audit_events.unshift(
        buildAuditRecord(
          "queue",
          "Offline Outbox Worker",
          `Outbox/${item.id}`,
          `Queued Bundle for ${body.facility_code} (anonymize=${anonymize}).`
        )
      );
      store.audit_events = store.audit_events.slice(0, 150);
      return summarizeOutbox(store.items);
    });

    const { bundle: _omit, ...meta } = item;
    res.json({ queued: true, item: meta, summary: updatedSummary });
  });

  app.get("/api/v1/outbox", (req, res) => {
    const statusFilter = typeof req.query.status === "string" ? req.query.status.trim() : "";
    const store = loadStore();
    const filtered = statusFilter
      ? store.items.filter((i) => i.status === statusFilter)
      : store.items;
    res.json({
      summary: summarizeOutbox(store.items),
      items: filtered.map(({ bundle: _b, ...rest }) => rest),
    });
  });

  app.post("/api/v1/outbox/retry", async (req, res) => {
    const force = parseOptionalBool(req.query.force) ?? false;
    const nowMs = Date.now();
    const initialStore = loadStore();
    const due = initialStore.items.filter((i) => {
      if (i.status !== "pending" && i.status !== "retrying") return false;
      if (force) return true;
      const nextRetryMs = Date.parse(i.next_retry_at || "");
      return Number.isNaN(nextRetryMs) || nextRetryMs <= nowMs;
    });
    const backoffSeconds = [30, 120, 480, 1800, 7200];
    let processedCount = 0;

    for (const candidate of due) {
      const pushRes = await dispatchBundleUpstream(candidate.bundle);
      updateStore((freshStore) => {
        const item = freshStore.items.find((i) => i.id === candidate.id);
        if (!item || item.status === "dispatched") return;
        processedCount += 1;
        item.attempts += 1;
        item.updated_at = new Date().toISOString();
        item.last_status_code = pushRes.statusCode;
        if (pushRes.ok) {
          item.status = "dispatched";
          item.last_error = null;
          freshStore.audit_events.unshift(
            buildAuditRecord(
              "dispatch_ok",
              "Offline Outbox Worker",
              `Outbox/${item.id}`,
              `Dispatched cleanly on attempt ${item.attempts}.`
            )
          );
        } else {
          item.status = item.attempts >= item.max_attempts ? "dead_letter" : "retrying";
          item.last_error = pushRes.error;
          const delay = backoffSeconds[Math.min(item.attempts - 1, backoffSeconds.length - 1)];
          item.next_retry_at = new Date(Date.now() + delay * 1000).toISOString();
          freshStore.audit_events.unshift(
            buildAuditRecord(
              "dispatch_fail",
              "Offline Outbox Worker",
              `Outbox/${item.id}`,
              `Retry failed (${item.status}): ${pushRes.error}`,
              "4"
            )
          );
        }
        freshStore.audit_events = freshStore.audit_events.slice(0, 150);
      });
    }

    const finalStore = loadStore();
    res.json({
      processed_count: processedCount,
      summary: summarizeOutbox(finalStore.items),
      items: finalStore.items.map(({ bundle: _b, ...rest }) => rest),
    });
  });

  app.post("/api/v1/outbox/:itemId/retry", async (req, res) => {
    const initialStore = loadStore();
    const candidate = initialStore.items.find((i) => i.id === req.params.itemId);
    if (!candidate) {
      res.status(404).json({ detail: `Outbox item '${req.params.itemId}' not found.` });
      return;
    }
    if (candidate.status === "dispatched") {
      const { bundle: _b, ...meta } = candidate;
      res.json({ item: meta, skipped: true, summary: summarizeOutbox(initialStore.items) });
      return;
    }

    const backoffSeconds = [30, 120, 480, 1800, 7200];
    const pushRes = await dispatchBundleUpstream(candidate.bundle);
    const resultData = updateStore((freshStore) => {
      const item = freshStore.items.find((i) => i.id === req.params.itemId);
      if (!item) return null;
      if (item.status === "dispatched") {
        const { bundle: _b, ...meta } = item;
        return { item: meta, skipped: true, summary: summarizeOutbox(freshStore.items) };
      }
      item.attempts += 1;
      item.updated_at = new Date().toISOString();
      item.last_status_code = pushRes.statusCode;
      if (pushRes.ok) {
        item.status = "dispatched";
        item.last_error = null;
        freshStore.audit_events.unshift(
          buildAuditRecord(
            "dispatch_ok",
            "Offline Outbox Worker",
            `Outbox/${item.id}`,
            `Manual retry dispatched cleanly on attempt ${item.attempts}.`
          )
        );
      } else {
        item.status = item.attempts >= item.max_attempts ? "dead_letter" : "retrying";
        item.last_error = pushRes.error;
        const delay = backoffSeconds[Math.min(item.attempts - 1, backoffSeconds.length - 1)];
        item.next_retry_at = new Date(Date.now() + delay * 1000).toISOString();
        freshStore.audit_events.unshift(
          buildAuditRecord(
            "dispatch_fail",
            "Offline Outbox Worker",
            `Outbox/${item.id}`,
            `Manual retry failed (${item.status}): ${pushRes.error}`,
            "4"
          )
        );
      }
      freshStore.audit_events = freshStore.audit_events.slice(0, 150);
      const { bundle: _b, ...meta } = item;
      return { item: meta, summary: summarizeOutbox(freshStore.items) };
    });

    if (!resultData) {
      res.status(404).json({ detail: `Outbox item '${req.params.itemId}' not found.` });
      return;
    }
    res.json(resultData);
  });

  app.delete("/api/v1/outbox/dispatched", (_req, res) => {
    const store = loadStore();
    const before = store.items.length;
    store.items = store.items.filter((i) => i.status !== "dispatched");
    saveStore(store);
    res.json({ removed: before - store.items.length, summary: summarizeOutbox(store.items) });
  });

  app.get("/api/v1/audit/events", (req, res) => {
    const limit = Math.min(200, Math.max(1, Number(req.query.limit || "50") || 50));
    const store = loadStore();
    res.json({ events: store.audit_events.slice(0, limit) });
  });

  app.get("/api/v1/export/standalone-zip", async (_req, res) => {
    const zip = new JSZip();
    const rootFolder = zip.folder("nigeria-fhir-bridge");
    if (rootFolder) {
      for (const relPath of REPO_FILE_LIST) {
        const fullPath = path.resolve(__dirname, relPath);
        if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
          rootFolder.file(relPath, fs.readFileSync(fullPath));
        }
      }
    }
    const zipBuffer = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
    res.setHeader("Content-Type", "application/zip");
    res.setHeader(
      "Content-Disposition",
      'attachment; filename="nigeria-fhir-bridge-standalone.zip"'
    );
    res.send(zipBuffer);
  });

  app.get("/api/v1/repo-files", (_req, res) => {
    const files = REPO_FILE_LIST.map((relPath) => {
      const fullPath = path.resolve(__dirname, relPath);
      const exists = fs.existsSync(fullPath);
      return {
        path: relPath,
        content: exists ? fs.readFileSync(fullPath, "utf-8") : "",
      };
    });
    res.json({ files });
  });

  if (process.env.NODE_ENV === "production") {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Nigeria FHIR Bridge preview server listening on http://localhost:${PORT}`);
  });
}

startServer();

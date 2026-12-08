import express from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer as createViteServer } from "vite";
import { translateLegacyRecord, type LegacyEncounterInput } from "./src/fhirMapper.ts";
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

const REPO_FILE_LIST = [
  "requirements.txt",
  "app/__init__.py",
  "app/config.py",
  "app/normalizers.py",
  "app/schemas.py",
  "app/mapper.py",
  "app/validator.py",
  "app/client.py",
  "app/main.py",
  "static/index.html",
  "tests/test_mapper.py",
  "tests/test_batch_and_api.py",
  "Dockerfile",
  "docker-compose.yml",
  ".env.example",
  ".gitignore",
  "LICENSE",
  "README.md",
];

function parseOptionalBool(raw: unknown): boolean | undefined {
  if (typeof raw !== "string") return undefined;
  const norm = raw.trim().toLowerCase();
  if (norm === "true" || norm === "1") return true;
  if (norm === "false" || norm === "0") return false;
  return undefined;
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

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "2mb" }));

  app.get("/health", (_req, res) => {
    res.json({
      status: "ok",
      service: "Nigeria FHIR Bridge",
      version: "1.2.0",
      environment_mode: ENVIRONMENT_MODE,
      is_public_sandbox: FHIR_BASE_URL.toLowerCase().includes("hapi.fhir.org"),
      fhir_base_url: FHIR_BASE_URL,
      allow_external_sync: ALLOW_EXTERNAL_SYNC,
      include_profile_meta: INCLUDE_PROFILE_META,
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

  app.post("/api/v1/translate/patient", (req, res) => {
    const includeProfileMeta =
      parseOptionalBool(req.query.include_profile_meta) ?? INCLUDE_PROFILE_META;
    const result = translateLegacyRecord(req.body as LegacyEncounterInput, {
      includeProfileMeta,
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
    const result = translateLegacyRecord(req.body as LegacyEncounterInput, {
      includeProfileMeta,
    });
    if (!result.ok || !result.bundleResource) {
      res.status(422).json({ detail: result.errors.join(" | ") });
      return;
    }
    res.setHeader("Content-Type", "application/fhir+json");
    res.json(result.bundleResource);
  });

  app.post("/api/v1/translate/batch", (req, res) => {
    const includeProfileMeta =
      parseOptionalBool(req.query.include_profile_meta) ?? INCLUDE_PROFILE_META;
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
      runBatchTranslation(body.records, body.column_mapping ?? {}, { includeProfileMeta })
    );
  });

  app.post("/api/v1/translate/csv", (req, res) => {
    const includeProfileMeta =
      parseOptionalBool(req.query.include_profile_meta) ?? INCLUDE_PROFILE_META;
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

    res.json(runBatchTranslation(rows, body.column_mapping ?? {}, { includeProfileMeta }));
  });

  app.post("/api/v1/validate/fhir", (req, res) => {
    const requireProfileMeta = parseOptionalBool(req.query.require_profile_meta) ?? false;
    const report = validateFhirPayload((req.body ?? {}) as Record<string, unknown>, {
      requireProfileMeta,
    });
    res.json(report);
  });

  app.post("/api/v1/sync/bundle", async (req, res) => {
    if (!ALLOW_EXTERNAL_SYNC) {
      res.status(403).json({
        detail: {
          error_type: "sync_disabled",
          error: "External FHIR server sync is disabled (ALLOW_EXTERNAL_SYNC=false).",
          fhir_server: FHIR_BASE_URL,
          environment_mode: ENVIRONMENT_MODE,
          issues: [],
          operation_outcome: null,
        },
      });
      return;
    }

    const includeProfileMeta =
      parseOptionalBool(req.query.include_profile_meta) ?? INCLUDE_PROFILE_META;
    const result = translateLegacyRecord(req.body as LegacyEncounterInput, {
      includeProfileMeta,
    });
    if (!result.ok || !result.bundleResource) {
      res.status(422).json({ detail: { error: result.errors.join(" | ") } });
      return;
    }

    const isPublicSandbox = FHIR_BASE_URL.toLowerCase().includes("hapi.fhir.org");

    try {
      const upstream = await fetch(FHIR_BASE_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/fhir+json",
          Accept: "application/fhir+json",
        },
        body: JSON.stringify(result.bundleResource),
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
        res.status(upstream.status).json({
          detail: {
            error_type: issues.length > 0 ? "upstream_operation_outcome" : "upstream_http_error",
            error: firstDiag,
            fhir_server: FHIR_BASE_URL,
            environment_mode: ENVIRONMENT_MODE,
            issues,
            operation_outcome: parsedBody,
          },
        });
        return;
      }

      res.json({
        synced: true,
        status_code: upstream.status,
        environment_mode: ENVIRONMENT_MODE,
        is_public_sandbox: isPublicSandbox,
        fhir_server: FHIR_BASE_URL,
        response_resource_type: parsedBody.resourceType || "Bundle",
        issues,
        submitted_bundle: result.bundleResource,
        fhir_response: parsedBody,
      });
    } catch (err) {
      const isTimeout = (err as Error).name === "TimeoutError";
      res.status(isTimeout ? 504 : 502).json({
        detail: {
          error_type: isTimeout ? "upstream_timeout" : "upstream_unreachable",
          error: `Could not reach FHIR server at ${FHIR_BASE_URL}: ${(err as Error).message}`,
          fhir_server: FHIR_BASE_URL,
          environment_mode: ENVIRONMENT_MODE,
          issues: [],
          operation_outcome: null,
        },
      });
    }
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

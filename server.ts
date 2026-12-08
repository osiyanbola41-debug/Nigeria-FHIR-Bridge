import express from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer as createViteServer } from "vite";
import { translateLegacyRecord, type LegacyEncounterInput } from "./src/fhirMapper.ts";
import { parseCsvRows, runBatchTranslation } from "./src/batchParser.ts";
import { validateFhirPayload } from "./src/validator.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = 3000;
const FHIR_BASE_URL = (process.env.FHIR_BASE_URL || "https://hapi.fhir.org/baseR4").replace(/\/+$/, "");
const ALLOW_EXTERNAL_SYNC = (process.env.ALLOW_EXTERNAL_SYNC || "true").toLowerCase() !== "false";

const REPO_FILE_LIST = [
  "requirements.txt",
  "app/__init__.py",
  "app/config.py",
  "app/schemas.py",
  "app/mapper.py",
  "app/validator.py",
  "app/client.py",
  "app/main.py",
  "static/index.html",
  "tests/test_mapper.py",
  "Dockerfile",
  "docker-compose.yml",
  ".env.example",
  ".gitignore",
  "LICENSE",
  "README.md",
];

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "2mb" }));

  app.get("/health", (_req, res) => {
    res.json({
      status: "ok",
      service: "Nigeria FHIR Bridge",
      version: "1.1.0",
      fhir_base_url: FHIR_BASE_URL,
      allow_external_sync: ALLOW_EXTERNAL_SYNC,
    });
  });

  app.post("/api/v1/translate/patient", (req, res) => {
    const result = translateLegacyRecord(req.body as LegacyEncounterInput);
    if (!result.ok || !result.patientResource) {
      res.status(422).json({ detail: result.errors.join(" | ") });
      return;
    }
    res.setHeader("Content-Type", "application/fhir+json");
    res.json(result.patientResource);
  });

  app.post("/api/v1/translate/bundle", (req, res) => {
    const result = translateLegacyRecord(req.body as LegacyEncounterInput);
    if (!result.ok || !result.bundleResource) {
      res.status(422).json({ detail: result.errors.join(" | ") });
      return;
    }
    res.setHeader("Content-Type", "application/fhir+json");
    res.json(result.bundleResource);
  });

  app.post("/api/v1/translate/batch", (req, res) => {
    const body = req.body as {
      records?: Record<string, unknown>[];
      column_mapping?: Record<string, string>;
    };
    if (!Array.isArray(body?.records) || body.records.length === 0) {
      res.status(422).json({ detail: "records must be a non-empty array." });
      return;
    }
    if (body.records.length > 500) {
      res.status(422).json({ detail: "Batch exceeds 500-row limit per request." });
      return;
    }
    res.json(runBatchTranslation(body.records, body.column_mapping ?? {}));
  });

  app.post("/api/v1/translate/csv", (req, res) => {
    const body = req.body as {
      csv_text?: string;
      column_mapping?: Record<string, string>;
    };
    if (!body?.csv_text || !body.csv_text.trim()) {
      res.status(422).json({ detail: "csv_text cannot be empty." });
      return;
    }
    const { rows } = parseCsvRows(body.csv_text);
    if (rows.length === 0) {
      res.status(422).json({ detail: "CSV input contains no data rows." });
      return;
    }
    res.json(runBatchTranslation(rows, body.column_mapping ?? {}));
  });

  app.post("/api/v1/validate/fhir", (req, res) => {
    const report = validateFhirPayload((req.body ?? {}) as Record<string, unknown>);
    res.json(report);
  });

  app.post("/api/v1/sync/bundle", async (req, res) => {
    if (!ALLOW_EXTERNAL_SYNC) {
      res.status(403).json({
        detail: { error: "External FHIR server sync is disabled (ALLOW_EXTERNAL_SYNC=false)." },
      });
      return;
    }

    const result = translateLegacyRecord(req.body as LegacyEncounterInput);
    if (!result.ok || !result.bundleResource) {
      res.status(422).json({ detail: { error: result.errors.join(" | ") } });
      return;
    }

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

      if (!upstream.ok) {
        const issues = Array.isArray(parsedBody.issue) ? parsedBody.issue : [];
        const firstDiag =
          (issues[0] as { diagnostics?: string } | undefined)?.diagnostics ||
          `Upstream FHIR server returned HTTP ${upstream.status}.`;
        res.status(upstream.status).json({
          detail: {
            error: firstDiag,
            operation_outcome: parsedBody,
          },
        });
        return;
      }

      res.json({
        synced: true,
        status_code: upstream.status,
        fhir_server: FHIR_BASE_URL,
        response_resource_type: parsedBody.resourceType || "Bundle",
        submitted_bundle: result.bundleResource,
        fhir_response: parsedBody,
      });
    } catch (err) {
      res.status(502).json({
        detail: {
          error: `Network error contacting FHIR server at ${FHIR_BASE_URL}: ${(err as Error).message}`,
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

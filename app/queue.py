"""Zero-dependency SQLite offline store-and-forward outbox queue & NDPA AuditEvent store."""

from __future__ import annotations

import json
import sqlite3
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Awaitable, Callable, Dict, List, Optional

from app.client import FHIRClientError

_BACKOFF_SECONDS = [30, 120, 480, 1800, 7200]


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _backoff_for_attempt(attempt: int) -> int:
    idx = max(0, min(attempt - 1, len(_BACKOFF_SECONDS) - 1))
    return _BACKOFF_SECONDS[idx]


class OutboxQueue:
    """Crash-safe SQLite store-and-forward persistence for clinics with intermittent connectivity."""

    def __init__(self, db_path: str | Path = "nigeria_fhir_outbox.db"):
        self.db_path = str(db_path)
        self._init_schema()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        return conn

    def _init_schema(self) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS outbox_items (
                    id TEXT PRIMARY KEY,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    facility_code TEXT NOT NULL,
                    hospital_patient_id TEXT NOT NULL,
                    anonymized INTEGER NOT NULL DEFAULT 0,
                    profile_preset TEXT NOT NULL DEFAULT 'base_r4',
                    target_url TEXT NOT NULL,
                    bundle_json TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'pending',
                    attempts INTEGER NOT NULL DEFAULT 0,
                    max_attempts INTEGER NOT NULL DEFAULT 5,
                    next_retry_at TEXT NOT NULL,
                    last_status_code INTEGER,
                    last_error TEXT
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS audit_events (
                    id TEXT PRIMARY KEY,
                    timestamp TEXT NOT NULL,
                    action TEXT NOT NULL,
                    actor TEXT NOT NULL,
                    resource_ref TEXT NOT NULL,
                    outcome TEXT NOT NULL,
                    ndpa_breach_alert INTEGER NOT NULL DEFAULT 0,
                    event_json TEXT NOT NULL
                )
                """
            )

    def enqueue(
        self,
        *,
        facility_code: str,
        hospital_patient_id: str,
        target_url: str,
        bundle: Dict[str, Any],
        anonymized: bool = False,
        profile_preset: str = "base_r4",
        max_attempts: int = 5,
    ) -> Dict[str, Any]:
        item_id = f"OUT-{uuid.uuid4().hex[:10].upper()}"
        now_iso = _utc_now().isoformat()
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO outbox_items (
                    id, created_at, updated_at, facility_code, hospital_patient_id,
                    anonymized, profile_preset, target_url, bundle_json,
                    status, attempts, max_attempts, next_retry_at, last_status_code, last_error
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?, ?, NULL, NULL)
                """,
                (
                    item_id,
                    now_iso,
                    now_iso,
                    facility_code,
                    hospital_patient_id,
                    1 if anonymized else 0,
                    profile_preset,
                    target_url,
                    json.dumps(bundle),
                    max_attempts,
                    now_iso,
                ),
            )
        return self.get_item(item_id)  # type: ignore[return-value]

    def _row_to_dict(self, row: sqlite3.Row, include_bundle: bool = False) -> Dict[str, Any]:
        data: Dict[str, Any] = {
            "id": row["id"],
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
            "facility_code": row["facility_code"],
            "hospital_patient_id": row["hospital_patient_id"],
            "anonymized": bool(row["anonymized"]),
            "profile_preset": row["profile_preset"],
            "target_url": row["target_url"],
            "status": row["status"],
            "attempts": row["attempts"],
            "max_attempts": row["max_attempts"],
            "next_retry_at": row["next_retry_at"],
            "last_status_code": row["last_status_code"],
            "last_error": row["last_error"],
        }
        if include_bundle:
            data["bundle"] = json.loads(row["bundle_json"])
        return data

    def list_items(self, status: Optional[str] = None, limit: int = 100) -> List[Dict[str, Any]]:
        with self._connect() as conn:
            if status:
                rows = conn.execute(
                    "SELECT * FROM outbox_items WHERE status = ? ORDER BY created_at DESC LIMIT ?",
                    (status, limit),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT * FROM outbox_items ORDER BY created_at DESC LIMIT ?",
                    (limit,),
                ).fetchall()
        return [self._row_to_dict(r, include_bundle=False) for r in rows]

    def get_item(self, item_id: str, include_bundle: bool = False) -> Optional[Dict[str, Any]]:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM outbox_items WHERE id = ?", (item_id,)).fetchone()
        return self._row_to_dict(row, include_bundle=include_bundle) if row else None

    def get_summary(self) -> Dict[str, int]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT status, COUNT(*) as cnt FROM outbox_items GROUP BY status"
            ).fetchall()
        counts = {"pending": 0, "retrying": 0, "dispatched": 0, "dead_letter": 0}
        for r in rows:
            counts[str(r["status"])] = int(r["cnt"])
        counts["total"] = sum(counts.values())
        return counts

    async def process_item(
        self,
        item_id: str,
        sender_fn: Callable[[Dict[str, Any]], Awaitable[Dict[str, Any]]],
    ) -> Dict[str, Any]:
        item = self.get_item(item_id, include_bundle=True)
        if not item:
            raise KeyError(f"Outbox item '{item_id}' not found.")
        if item["status"] == "dispatched":
            return item

        now = _utc_now()
        attempts = int(item["attempts"]) + 1
        max_attempts = int(item["max_attempts"])

        try:
            resp = await sender_fn(item["bundle"])
            status_code = int(resp.get("status_code", 200))
            with self._connect() as conn:
                conn.execute(
                    """
                    UPDATE outbox_items
                    SET status = 'dispatched', attempts = ?, updated_at = ?, last_status_code = ?, last_error = NULL
                    WHERE id = ?
                    """,
                    (attempts, now.isoformat(), status_code, item_id),
                )
        except FHIRClientError as exc:
            new_status = "dead_letter" if attempts >= max_attempts else "retrying"
            next_retry = (now + timedelta(seconds=_backoff_for_attempt(attempts))).isoformat()
            with self._connect() as conn:
                conn.execute(
                    """
                    UPDATE outbox_items
                    SET status = ?, attempts = ?, updated_at = ?, next_retry_at = ?, last_status_code = ?, last_error = ?
                    WHERE id = ?
                    """,
                    (new_status, attempts, now.isoformat(), next_retry, exc.status_code, exc.message, item_id),
                )
        except Exception as exc:  # pragma: no cover - defensive fallback
            new_status = "dead_letter" if attempts >= max_attempts else "retrying"
            next_retry = (now + timedelta(seconds=_backoff_for_attempt(attempts))).isoformat()
            with self._connect() as conn:
                conn.execute(
                    """
                    UPDATE outbox_items
                    SET status = ?, attempts = ?, updated_at = ?, next_retry_at = ?, last_error = ?
                    WHERE id = ?
                    """,
                    (new_status, attempts, now.isoformat(), next_retry, str(exc), item_id),
                )

        return self.get_item(item_id, include_bundle=False)  # type: ignore[return-value]

    async def process_due_items(
        self,
        sender_fn: Callable[[Dict[str, Any]], Awaitable[Dict[str, Any]]],
        force_all_pending: bool = False,
    ) -> Dict[str, Any]:
        now_iso = _utc_now().isoformat()
        with self._connect() as conn:
            if force_all_pending:
                rows = conn.execute(
                    "SELECT id FROM outbox_items WHERE status IN ('pending', 'retrying') ORDER BY created_at ASC"
                ).fetchall()
            else:
                rows = conn.execute(
                    """
                    SELECT id FROM outbox_items
                    WHERE status IN ('pending', 'retrying') AND next_retry_at <= ?
                    ORDER BY created_at ASC
                    """,
                    (now_iso,),
                ).fetchall()

        processed: List[Dict[str, Any]] = []
        for r in rows:
            processed.append(await self.process_item(r["id"], sender_fn))
        return {
            "processed_count": len(processed),
            "results": processed,
            "summary": self.get_summary(),
        }

    def purge_dispatched(self) -> int:
        with self._connect() as conn:
            cur = conn.execute("DELETE FROM outbox_items WHERE status = 'dispatched'")
            return int(cur.rowcount)

    def record_audit_event(self, event: Dict[str, Any], ndpa_breach_alert: bool = False) -> Dict[str, Any]:
        event_id = f"AUD-{uuid.uuid4().hex[:10].upper()}"
        subtype_code = (event.get("subtype") or [{}])[0].get("code", event.get("action", "E"))
        actor = (event.get("agent") or [{}])[0].get("who", {}).get("display", "Clinic Operator")
        resource_ref = (event.get("entity") or [{}])[0].get("what", {}).get("reference", "Patient/Unknown")
        timestamp = str(event.get("recorded") or _utc_now().isoformat())
        outcome = str(event.get("outcome") or "0")

        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO audit_events (id, timestamp, action, actor, resource_ref, outcome, ndpa_breach_alert, event_json)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    event_id,
                    timestamp,
                    subtype_code,
                    actor,
                    resource_ref,
                    outcome,
                    1 if ndpa_breach_alert else 0,
                    json.dumps(event),
                ),
            )
        return {"id": event_id, "timestamp": timestamp, "action": subtype_code, "actor": actor, "resource_ref": resource_ref, "outcome": outcome, "ndpa_breach_alert": ndpa_breach_alert, "event": event}

    def list_audit_events(self, limit: int = 100) -> List[Dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM audit_events ORDER BY timestamp DESC LIMIT ?",
                (limit,),
            ).fetchall()
        return [
            {
                "id": r["id"],
                "timestamp": r["timestamp"],
                "action": r["action"],
                "actor": r["actor"],
                "resource_ref": r["resource_ref"],
                "outcome": r["outcome"],
                "ndpa_breach_alert": bool(r["ndpa_breach_alert"]),
                "event": json.loads(r["event_json"]),
            }
            for r in rows
        ]

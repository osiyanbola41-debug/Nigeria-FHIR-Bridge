"""Async HTTP client for forwarding validated FHIR R4 Bundles to an open-source FHIR server."""

from __future__ import annotations

from typing import Any, Dict, List

import httpx

from app.config import Settings, get_settings


class FHIRClientError(Exception):
    """Raised when communicating with the upstream FHIR server fails."""

    def __init__(self, status_code: int, message: str, operation_outcome: Dict[str, Any] | None = None):
        super().__init__(message)
        self.status_code = status_code
        self.message = message
        self.operation_outcome = operation_outcome


def parse_operation_outcome(payload: Any) -> List[Dict[str, str]]:
    """Extract structured issues from a FHIR OperationOutcome payload."""
    if not isinstance(payload, dict) or payload.get("resourceType") != "OperationOutcome":
        return []

    issues: List[Dict[str, str]] = []
    for item in payload.get("issue", []):
        if not isinstance(item, dict):
            continue
        issues.append(
            {
                "severity": str(item.get("severity", "information")),
                "code": str(item.get("code", "informational")),
                "diagnostics": str(
                    item.get("diagnostics")
                    or item.get("details", {}).get("text")
                    or "No diagnostic details provided."
                ),
            }
        )
    return issues


async def push_transaction_bundle(
    bundle_payload: Dict[str, Any],
    settings: Settings | None = None,
) -> Dict[str, Any]:
    """POST a validated FHIR R4 transaction Bundle to the configured FHIR server."""
    cfg = settings or get_settings()
    if not cfg.allow_external_sync:
        raise FHIRClientError(
            status_code=403,
            message="External FHIR server sync is disabled (ALLOW_EXTERNAL_SYNC=false).",
        )

    base_url = cfg.fhir_base_url.rstrip("/")
    headers = {
        "Content-Type": "application/fhir+json",
        "Accept": "application/fhir+json",
    }

    try:
        async with httpx.AsyncClient(timeout=cfg.request_timeout_seconds) as client:
            response = await client.post(base_url, json=bundle_payload, headers=headers)
    except httpx.TimeoutException as exc:
        raise FHIRClientError(
            status_code=504,
            message=f"Timed out connecting to FHIR server at {base_url}: {exc}",
        ) from exc
    except httpx.HTTPError as exc:
        raise FHIRClientError(
            status_code=502,
            message=f"Network error contacting FHIR server at {base_url}: {exc}",
        ) from exc

    try:
        body = response.json()
    except ValueError:
        body = {"raw_text": response.text}

    if response.status_code >= 400:
        issues = parse_operation_outcome(body)
        summary = issues[0]["diagnostics"] if issues else f"Upstream FHIR server returned HTTP {response.status_code}."
        raise FHIRClientError(
            status_code=response.status_code,
            message=summary,
            operation_outcome=body if isinstance(body, dict) else None,
        )

    return {
        "status_code": response.status_code,
        "fhir_server": base_url,
        "response_resource_type": body.get("resourceType") if isinstance(body, dict) else None,
        "issues": parse_operation_outcome(body),
        "fhir_response": body,
    }

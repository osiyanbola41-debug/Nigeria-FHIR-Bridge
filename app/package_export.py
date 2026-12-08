"""Pure-stdlib ZIP exporter generating a clean standalone Python nigeria-fhir-bridge repository."""

from __future__ import annotations

import io
import zipfile
from pathlib import Path
from typing import List

STANDALONE_REPO_DIRS = ["app", "mappings", "static", "tests", ".github"]
STANDALONE_REPO_FILES = [
    "pyproject.toml",
    "requirements.txt",
    "Dockerfile",
    "docker-compose.yml",
    ".env.example",
    ".gitignore",
    "LICENSE",
    "CONTRIBUTING.md",
    "README.md",
]

EXCLUDED_NAMES = {"__pycache__", ".pytest_cache", ".mypy_cache", ".DS_Store"}


def collect_standalone_paths(root_dir: Path | None = None) -> List[Path]:
    """Collect clean Python repository files while excluding all AI Studio/Node preview artifacts."""
    root = (root_dir or Path(__file__).resolve().parent.parent).resolve()
    files: List[Path] = []

    for rel in STANDALONE_REPO_FILES:
        candidate = root / rel
        if candidate.is_file():
            files.append(candidate)

    for folder in STANDALONE_REPO_DIRS:
        dir_path = root / folder
        if not dir_path.is_dir():
            continue
        for item in sorted(dir_path.rglob("*")):
            if item.is_file():
                if any(part in EXCLUDED_NAMES for part in item.parts):
                    continue
                if item.suffix in {".pyc", ".db", ".sqlite"}:
                    continue
                files.append(item)

    return files


def build_standalone_zip_bytes(root_dir: Path | None = None) -> bytes:
    """Build an in-memory ZIP archive rooted at nigeria-fhir-bridge/."""
    root = (root_dir or Path(__file__).resolve().parent.parent).resolve()
    paths = collect_standalone_paths(root)
    buffer = io.BytesIO()

    with zipfile.ZipFile(buffer, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
        for file_path in paths:
            rel_path = file_path.relative_to(root).as_posix()
            zf.write(file_path, arcname=f"nigeria-fhir-bridge/{rel_path}")

    return buffer.getvalue()

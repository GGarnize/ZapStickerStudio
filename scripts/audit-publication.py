"""Report publication risks without showing matched content or opening local sessions."""

import argparse
from collections import Counter
import json
import os
from pathlib import Path, PurePosixPath
import re
import subprocess
import zipfile

ROOT = Path(__file__).resolve().parents[1]
SKIP = {"node_modules", ".git", ".gradle", ".quasar", "__pycache__"}
PRIVATE_DIR = {".backups", ".cache", ".claude", "sessions", "credentials", "auth_info_baileys", ".zapsticker-session"}
KEY_EXT = {".dpapi", ".aead", ".pem", ".key", ".pfx", ".p12", ".jks", ".keystore", ".password"}
MEDIA = {".mp4", ".mkv", ".mov", ".webm", ".ogg", ".mp3", ".wav", ".flac", ".opus", ".webp", ".png", ".jpg", ".jpeg", ".gif", ".m4a"}
TEXT = {".md", ".txt", ".json", ".js", ".mjs", ".ts", ".vue", ".html", ".css", ".py", ".java", ".bat", ".ps1", ".sh", ".yml", ".yaml", ".xml", ".properties", ".gradle", ".conf", ".template", ".toml"}
MAX_TEXT = 12 * 1024 ** 2

SPECIFIC = {
    "private-key-marker": rb"-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----",
    "provider-token": rb"\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{45,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{18,}|sk_live_[0-9a-zA-Z]{18,}|AIza[0-9A-Za-z_-]{35})\b",
    "authenticated-url": rb"\b(?:https?|postgres(?:ql)?|redis|mysql|mongodb(?:\+srv)?)://[^\s:/@'\"<>]+:[^\s/@'\"<>]+@",
    "rescue-code": rb"(?i)\bRESGATAR\s+[0-9a-f]{8}(?:-[0-9a-f]{8}){3}\b",
    "phone-or-jid": rb"(?i)(?<![A-Za-z0-9_])(?:[1-9]\d{8,14}(?::\d+)?@s\.whatsapp\.net|https://wa\.me/[1-9]\d{8,14}|\+55[\s(.-]*\d{2}[)\s.-]*9?\d{4}[-.\s]?\d{4})(?!\d)",
    "assignment-with-literal": rb"""(?im)\b(?:ZSS_[A-Z0-9_]*(?:KEY|SECRET|PASSWORD|TOKEN|BOT_NUMBER|RECIPIENTS|CREDENTIALS)|[A-Z0-9_]*(?:API_KEY|CLIENT_SECRET|ACCESS_TOKEN))\s*["']?\s*[:=]\s*(?:["']([A-Za-z0-9+/@,._=-]{8,})["']|([A-Za-z0-9+/@,._=-]{8,})\s*(?:$|[;,#]))""",
    "operational-basic-auth": rb"(?i)\bBasic\s+[A-Za-z0-9+/]{32,}={0,2}(?=$|[\s\"'])",
    "session-material": rb'(?i)"(?:advSecretKey|noiseKey|signedIdentityKey|registrationId|signalIdentities)"\s*:'
}
RULES = {name: re.compile(pattern) for name, pattern in SPECIFIC.items()}


def private_kind(path):
    name = path.name.lower()
    if path.suffix.lower() in KEY_EXT or name.endswith(".dpapi.lock"):
        return "key-session-signing"
    if name in {"creds.json", "ledger.json", "invites.json", "operator.key", "local.properties"} or re.search(r"(?i)(?:auth|operator|redeem|invite|secret|credentials)[-_].*\.(?:json|ini|txt)", name):
        return "operational-state"
    if (name == ".env" or name.startswith(".env.")) and not name.endswith(".example"):
        return "environment"
    if name.endswith((".log", ".tmp", ".bak", ".backup")):
        return "log-temp-backup"
    if path.suffix.lower() in MEDIA:
        return "media-screenshot"
    if path.suffix.lower() in {".zip", ".apk", ".tgz", ".tar", ".gz", ".7z"}:
        return "archive-installer"
    return None


def safe_path(path):
    if private_kind(path) or any(part in PRIVATE_DIR for part in path.parts):
        return str(path.parts[0]) + "/<redigido>" if len(path.parts) > 1 else "<arquivo-redigido>"
    return re.sub(r"(?i)\d{7,}|[a-f0-9]{24,}|[A-Za-z0-9_-]{32,}", "<redigido>", path.as_posix())


def matches(data):
    result = []
    for name, pattern in RULES.items():
        for match in pattern.finditer(data):
            if name == "assignment-with-literal":
                literal = next((group for group in match.groups() if group), b"").lower()
                if literal.startswith((b"example", b"placeholder", b"synthetic", b"ficticio", b"replace", b"ignored", b"undefined", b"generate-a-distinct-secret-")):
                    continue
            result.append((name, data.count(b"\n", 0, match.start()) + 1))
    return result


def git(*args):
    return subprocess.run(["git", *args], cwd=ROOT, capture_output=True, check=True).stdout


def git_scope():
    if not (ROOT / ".git").exists():
        return {"available": False}, set()
    refs = git("for-each-ref", "--format=%(refname)").splitlines()
    tracked = set(git("ls-files", "-z").decode("utf-8", "replace").split("\0")) - {""}
    untracked = set(git("ls-files", "--others", "--exclude-standard", "-z").decode("utf-8", "replace").split("\0")) - {""}
    commits = int(git("rev-list", "--all", "--reflog", "--count").strip() or b"0")
    objects = git("count-objects", "-v").decode()
    object_count = sum(int(re.search(rf"(?m)^{field}: (\d+)", objects)[1]) for field in ("count", "in-pack"))
    return {
        "available": True, "tracked": len(tracked), "untracked_candidates": len(untracked), "commits_refs_and_reflogs": commits,
        "local_branches": sum(ref.startswith(b"refs/heads/") for ref in refs),
        "local_tags": sum(ref.startswith(b"refs/tags/") for ref in refs),
        "cached_remote_refs": sum(ref.startswith(b"refs/remotes/") for ref in refs), "local_objects_total": object_count,
        "history_requiring_redacted_gitleaks": bool(object_count),
    }, tracked | untracked


def workspace(stage=None):
    info, public = git_scope()
    private = Counter()
    public_media = []
    findings = []
    texts = 0
    skipped = Counter()
    for base, folders, filenames in os.walk(ROOT, followlinks=False):
        folders[:] = [name for name in folders if name not in SKIP and not (Path(base) / name).is_symlink()]
        for name in filenames:
            file = Path(base) / name
            path = file.relative_to(ROOT)
            if file.is_symlink():
                skipped["symlinks"] += 1
                continue
            candidate = path.as_posix() in public
            kind = private_kind(path)
            if kind:
                private[kind] += 1
                if candidate:
                    public_media.append({"location": safe_path(path), "kind": kind})
            is_private = any(part in PRIVATE_DIR for part in path.parts) or kind in {
                "key-session-signing", "operational-state", "environment", "log-temp-backup"
            }
            if not candidate or is_private or (path.suffix.lower() not in TEXT and name not in {"Dockerfile", ".gitignore", ".dockerignore", ".env.example"}):
                if candidate and not kind:
                    skipped["candidate_binary_or_other"] += 1
                continue
            if file.stat().st_size > MAX_TEXT:
                skipped["oversize_text"] += 1
                continue
            texts += 1
            data = file.read_bytes()
            findings.extend({"location": safe_path(path), "line": line, "rule": rule} for rule, line in matches(data))
            if stage:
                output = stage / path
                output.parent.mkdir(parents=True, exist_ok=True)
                output.write_bytes(data)
    return {"git": info, "candidate_text_files_scanned": texts, "classified_workspace_files": dict(private),
            "candidate_media_or_private": public_media, "candidate_findings": findings, "not_content_scanned": dict(skipped),
            "private_content_opened": False}


def artifact(archive):
    findings = []
    contents = Counter()
    with zipfile.ZipFile(archive) as file:
        for item in file.infolist():
            path = PurePosixPath(item.filename)
            if item.is_dir():
                continue
            contents[path.suffix.lower()] += 1
            if path.is_absolute() or ".." in path.parts or private_kind(path) in {
                "key-session-signing", "environment", "operational-state", "log-temp-backup"
            }:
                findings.append({"location": safe_path(path), "rule": "private-or-unsafe-path"})
                continue
            if path.suffix.lower() in TEXT and item.file_size <= MAX_TEXT:
                findings.extend({"location": safe_path(path), "rule": rule, "line": line}
                                for rule, line in matches(file.read(item)))
    return {"entries_by_extension": dict(contents), "findings": findings}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--artifact", type=Path, action="append", default=[])
    parser.add_argument("--output", type=Path)
    parser.add_argument("--stage-gitleaks")
    args = parser.parse_args()
    stage = None
    if args.stage_gitleaks:
        if not re.fullmatch(r"[a-z0-9-]{1,40}", args.stage_gitleaks):
            raise ValueError("Nome do diretório de auditoria inválido.")
        stage = ROOT / ".cache/v522" / args.stage_gitleaks
        stage.mkdir(parents=True, exist_ok=False)
    report = workspace(stage)
    report["archives"] = [artifact(path) for path in args.artifact]
    output = json.dumps(report, indent=2, ensure_ascii=True)
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(output + "\n", encoding="utf-8")
        print(json.dumps({"git": report["git"], "texts": report["candidate_text_files_scanned"],
                          "classified": report["classified_workspace_files"],
                          "findings": len(report["candidate_findings"]),
                          "archive_findings": [len(item["findings"]) for item in report["archives"]]}))
    else:
        print(output)


if __name__ == "__main__":
    main()

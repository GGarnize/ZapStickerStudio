"""Stage only the local Web artifact, with per-file hashes and a deterministic ZIP."""

from hashlib import sha256
import json
from pathlib import Path
import re
import shutil
import sys
import zipfile

from importlib.machinery import SourceFileLoader
from importlib.util import module_from_spec, spec_from_loader

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "desktop/dist/web-production"
WEB = "desktop/dist/web-production"
CORE_SHA = "9f57947a5bd530d8f00c5b3f2cb2a3492faa7e5d823315342d6a8656d0a6b7b7"
TEMPLATE_FILES = ("Dockerfile", ".dockerignore", "hosting/nginx/default.conf.template")
PAGES = {"index.html", "sobre.html", "sobre.css"}
ALLOWED_ASSETS = re.compile(r"(?:index|auxiliary|ffmpeg-core|wasm|worker)-[A-Za-z0-9_-]+\.(?:js|css|wasm)|[A-Za-z0-9_-]+\.woff2")
spec = spec_from_loader("redacted_audit", SourceFileLoader("redacted_audit", str(ROOT / "scripts/audit-publication.py")))
scanner = module_from_spec(spec)
spec.loader.exec_module(scanner)


def assets():
    if DIST.is_symlink() or not DIST.is_dir() or (DIST / "assets").is_symlink():
        raise ValueError("Diretório Web inválido.")
    if {file.name for file in DIST.iterdir()} != PAGES | {"assets"}:
        raise ValueError("A saída contém nomes fora do manifesto Web.")
    entries = [DIST / name for name in PAGES]
    for file in (DIST / "assets").iterdir():
        if not ALLOWED_ASSETS.fullmatch(file.name):
            raise ValueError("Asset fora do manifesto Web.")
        entries.append(file)
    if not all(file.is_file() and not file.is_symlink() for file in entries):
        raise ValueError("Link ou entrada que não é arquivo na saída.")
    wasm = [file for file in entries if file.suffix == ".wasm"]
    if len(wasm) != 1 or sha256(wasm[0].read_bytes()).hexdigest() != CORE_SHA:
        raise ValueError("Core WASM diferente do artefato aprovado para validação local.")
    html = (DIST / "index.html").read_text(encoding="utf-8")
    if html.count("connect-src 'self' blob:;") != 1 or "worker-src 'self'" not in html:
        raise ValueError("CSP do portal inclui configuração de rede fora do perfil público.")
    for file in entries:
        if file.suffix in {".html", ".css", ".js"} and scanner.matches(file.read_bytes()):
            raise ValueError("A auditoria redigida bloqueou um asset textual; verifique localmente.")
    return entries


def main():
    if len(sys.argv) != 2 or not re.fullmatch(r"[a-z0-9-]{1,40}", sys.argv[1]):
        raise ValueError("Informe um nome novo com letras minúsculas, números ou hífen.")
    files = assets()
    destinations = {str(file.relative_to(ROOT).as_posix()): file for file in files}
    destinations.update({name: ROOT / name for name in TEMPLATE_FILES})
    base = ROOT / ".cache/v522/packages" / sys.argv[1]
    root = base / "context"
    root.mkdir(parents=True, exist_ok=False)
    manifest = []
    for name, origin in sorted(destinations.items()):
        target = root / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(origin, target)
        data = target.read_bytes()
        manifest.append({"path": name, "bytes": len(data), "sha256": sha256(data).hexdigest()})
    with zipfile.ZipFile(base / "portal-context.zip", "x") as archive:
        for entry in manifest:
            info = zipfile.ZipInfo(entry["path"], (1980, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            archive.writestr(info, (root / entry["path"]).read_bytes(), zipfile.ZIP_DEFLATED, compresslevel=9)
    archive_hash = sha256((base / "portal-context.zip").read_bytes()).hexdigest()
    (base / "sha256.json").write_text(json.dumps({"archive_sha256": archive_hash, "files": manifest}, indent=2) + "\n", encoding="utf-8")
    print(f"{len(manifest)} arquivos autorizados. SHA-256 do ZIP: {archive_hash}")


if __name__ == "__main__":
    main()

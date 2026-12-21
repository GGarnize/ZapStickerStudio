"""Pack fixed WASM sources and, when present, match them to an isolated build."""

from argparse import ArgumentParser
from gzip import GzipFile
from hashlib import file_digest
from io import BytesIO
import json
from pathlib import Path
import re
import tarfile


ROOT = Path(__file__).resolve().parents[1]
RECIPE = ROOT / 'hosting/wasm-candidate'


def digest(file):
    if not file.is_file() or file.is_symlink():
        raise ValueError(f'Entrada ausente ou inválida: {file.name}')
    with file.open('rb') as stream:
        return file_digest(stream, 'sha256').hexdigest()


def verified_outputs(build):
    known = {'esm/ffmpeg-core.js', 'esm/ffmpeg-core.wasm', 'umd/ffmpeg-core.js', 'umd/ffmpeg-core.wasm'}
    checksums = dict(line.split('  ', 1)[::-1] for line in (build / 'SHA256SUMS').read_text().splitlines())
    if known != checksums.keys() or any(digest(build / name) != checksums[name] for name in known):
        raise ValueError('Hashes da saída WASM divergentes do manifesto do build.')
    return checksums


def package(inputs, output, build):
    lock = json.loads((RECIPE / 'sources.lock.json').read_bytes())
    files = {}
    for name, source in lock.items():
        if not re.fullmatch(r'[a-z0-9-]+', name) or not re.fullmatch(r'[a-f0-9]{40}', source['commit']):
            raise ValueError('Referência de fonte inválida.')
        file = inputs / f'{name}.tar.gz'
        if digest(file) != source['sha256']:
            raise ValueError(f'Fonte diferente do lock: {name}')
        files[f'inputs/{file.name}'] = file
    for name in ('Dockerfile', '.dockerignore', 'build.sh', 'INPUTS.sha256', 'sources.lock.json', 'README.md'):
        files[name] = RECIPE / name

    binaries = verified_outputs(build) if build else {}
    if build:
        for name in ('SHA256SUMS', 'toolchain.txt', 'config.h', 'config.mak'):
            files[f'build-evidence/{name}'] = build / name

    manifest = {'status': 'isolated-build' if build else 'source-inputs-only', 'binary_sha256': binaries,
                'file_sha256': {name: digest(file) for name, file in sorted(files.items())}}
    manifest_bytes = (json.dumps(manifest, indent=2) + '\n').encode()
    with output.open('xb') as target, GzipFile(fileobj=target, mode='wb', filename='', mtime=0) as compressed, \
            tarfile.open(fileobj=compressed, mode='w|') as archive:
        for name, file in sorted(files.items()):
            entry = tarfile.TarInfo(name)
            entry.size = file.stat().st_size
            with file.open('rb') as stream:
                archive.addfile(entry, stream)
        entry = tarfile.TarInfo('source-manifest.json')
        entry.size = len(manifest_bytes)
        archive.addfile(entry, BytesIO(manifest_bytes))
    print(f'{output.name}: SHA-256 {digest(output)}')


if __name__ == '__main__':
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('inputs', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--build', type=Path)
    args = parser.parse_args()
    package(args.inputs, args.output, args.build)

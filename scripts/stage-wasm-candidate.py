"""Prepare or package a WASM integration strictly inside an isolated Web snapshot."""

from argparse import ArgumentParser
from hashlib import file_digest, sha256
import json
from pathlib import Path
import runpy
import shutil
import tarfile
from zipfile import ZipFile


ROOT = Path(__file__).resolve().parents[1]
LOCAL = ROOT / '.cache/v523'
BASE_WASM = '9f57947a5bd530d8f00c5b3f2cb2a3492faa7e5d823315342d6a8656d0a6b7b7'


def sha(path):
    with path.open('rb') as file:
        return file_digest(file, 'sha256').hexdigest()


def build_pair(build):
    verify = runpy.run_path(str(ROOT / 'scripts/package-wasm-sources.py'))['verified_outputs']
    return verify(build)


def install(snapshot, build):
    sums = build_pair(build)
    installed = snapshot / 'desktop/node_modules/@ffmpeg/core/dist/esm'
    if not installed.is_dir() or not installed.resolve().is_relative_to(snapshot):
        raise ValueError('O pacote Web deve estar instalado na cópia isolada.')
    pairs = ('ffmpeg-core.js', 'ffmpeg-core.wasm')
    old = sha(installed / pairs[1])
    if old not in {BASE_WASM, sums['esm/ffmpeg-core.wasm']}:
        raise ValueError('A cópia isolada não contém o core legado esperado.')
    for name in pairs:
        target = installed / name
        if target.is_symlink() or not target.is_file():
            raise ValueError('Asset ausente ou de origem inválida no pacote instalado.')
        shutil.copyfile(build / 'esm' / name, target)
    print('Par ESM instalado apenas na cópia local isolada.')


def stage(snapshot, build, archive, editor_sources, context):
    sums = build_pair(build)
    with tarfile.open(archive, 'r:gz') as source:
        with source.extractfile('source-manifest.json') as manifest:
            if json.load(manifest)['binary_sha256'] != sums:
                raise ValueError('Os fontes não correspondem ao binário candidato.')
    guard = runpy.run_path(str(snapshot / 'scripts/prepare-web-publication.py'))['assets']
    guard.__globals__['CORE_SHA'] = sums['esm/ffmpeg-core.wasm']
    files = guard()
    core = [file for file in files if file.name.startswith('ffmpeg-core-') and file.suffix == '.js']
    if len(core) != 1 or sha(core[0]) != sums['esm/ffmpeg-core.js']:
        raise ValueError('O JS do core servido diverge do par ESM verificado.')
    manifest_path = editor_sources.with_name(editor_sources.stem + '-manifest.json')
    editor_manifest = json.loads(manifest_path.read_bytes())
    with ZipFile(editor_sources) as source:
        if editor_manifest['findings'] or len(source.namelist()) != len(editor_manifest['files']) or any(
            sha256(source.read(name)).hexdigest() != expected for name, expected in editor_manifest['files'].items()
        ):
            raise ValueError('ZIP do editor diferente do snapshot auditado.')
        for name in ('desktop/index.html', 'desktop/quasar.config.ts', 'desktop/package.json', 'desktop/package-lock.json'):
            if (snapshot / name).read_bytes() != source.read(name):
                raise ValueError('Configuração do build diferente do snapshot auditado.')
        for directory in ('desktop/src', 'desktop/public', 'src', 'web-companion'):
            for file in (snapshot / directory).rglob('*'):
                if file.is_file() and file.read_bytes() != source.read(file.relative_to(snapshot).as_posix()):
                    raise ValueError('O ZIP de código contém fonte diferente do build Web.')

    context.mkdir(parents=True, exist_ok=False)
    for file in files:
        target = context / file.relative_to(snapshot)
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(file, target)
    for name in ('Dockerfile', 'hosting/nginx/default.conf.template'):
        target = context / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(snapshot / name, target)

    web = context / 'desktop/dist/web-production'
    notices = web / 'licencas'
    notices.mkdir()
    for name, original in (('GPLv3.txt', snapshot / 'LICENSE'), ('avisos.txt', snapshot / 'THIRD_PARTY_NOTICES.md'),
                           ('codigo-editor.zip', editor_sources),
                           ('fontes-ffmpeg-wasm.tar.gz', archive)):
        shutil.copyfile(original, notices / name)
    dependency_licenses = []
    modules = snapshot / 'desktop/node_modules'
    for package in ('vue', 'vue-router', 'quasar', '@quasar/extras', '@vue/shared', '@vue/reactivity',
                    '@vue/runtime-core', '@vue/runtime-dom'):
        dependency_licenses.append(f'=== {package} ===\n' + (modules / package / 'LICENSE').read_text(encoding='utf-8'))
    for filename in ('ffmpegwasm-MIT.txt', 'material-icons-Apache-2.0.txt'):
        dependency_licenses.append(f'=== {filename} ===\n' + (ROOT / 'hosting/wasm-candidate' / filename).read_text(encoding='utf-8'))
    (notices / 'dependencias-web.txt').write_text('\n'.join(dependency_licenses), encoding='utf-8')
    metadata = {'distribution': 'V5.2.3 candidate for local validation', 'binary_sha256': sums,
                'source_sha256': sha(notices / 'fontes-ffmpeg-wasm.tar.gz'),
                'editor_source_sha256': sha(notices / 'codigo-editor.zip')}
    (notices / 'core.json').write_text(json.dumps(metadata, indent=2) + '\n', encoding='utf-8')
    (notices / 'index.html').write_text('''<!doctype html>
<html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Licenças e fontes do core WASM</title><link rel="stylesheet" href="/sobre.css">
<main><h1>Licenças e fontes do candidato local</h1>
<ul><li><a href="GPLv3.txt">GPL versão 3</a></li><li><a href="avisos.txt">Avisos de terceiros</a></li>
<li><a href="dependencias-web.txt">Licenças de dependências Web</a></li>
<li><a href="fontes-ffmpeg-wasm.tar.gz">Fontes correspondentes do FFmpeg WASM</a></li>
<li><a href="codigo-editor.zip">Código correspondente do editor</a></li>
<li><a href="core.json">Versão e hashes dos artefatos</a></li></ul><a href="/sobre.html">Sobre o projeto</a></main></html>
''', encoding='utf-8')
    about = web / 'sobre.html'
    old_about = about.read_text(encoding='utf-8')
    marker = '</main>'
    if old_about.count(marker) != 1:
        raise ValueError('Não foi possível vincular a oferta de fonte à página Sobre.')
    about.write_text(old_about.replace(marker, '<p><a href="/licencas/index.html">Fontes e licenças do candidato</a></p></main>'), encoding='utf-8')
    ignore = (snapshot / '.dockerignore').read_text(encoding='utf-8')
    prefix = 'desktop/dist/web-production/licencas'
    ignore += f'\n!{prefix}/\n{prefix}/**\n'
    ignore += ''.join(f'!{prefix}/{file.name}\n' for file in sorted(notices.iterdir()))
    (context / '.dockerignore').write_text(ignore, encoding='utf-8', newline='\n')
    files = {file.relative_to(context).as_posix(): sha(file) for file in sorted(context.rglob('*')) if file.is_file()}
    context.with_suffix('.sha256.json').write_text(json.dumps(files, indent=2) + '\n', encoding='utf-8')
    print(f'Contexto local com {len(files)} arquivos e fonte vinculada ao SHA-256 do binário.')


if __name__ == '__main__':
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('snapshot', type=Path)
    parser.add_argument('build', type=Path)
    parser.add_argument('--stage', type=Path)
    parser.add_argument('--sources', type=Path)
    parser.add_argument('--editor-source', type=Path)
    args = parser.parse_args()
    snapshot = args.snapshot.resolve()
    if snapshot.parent != LOCAL.resolve() or not snapshot.name.startswith('public-'):
        parser.error('Selecione uma cópia Web independente em .cache/v523/public-*')
    if len({bool(args.sources), bool(args.editor_source), bool(args.stage)}) != 1:
        parser.error('Informe juntos o contexto e as ofertas de fonte do editor e do WASM.')
    if args.stage:
        stage(snapshot, args.build, args.sources, args.editor_source, args.stage)
    else:
        install(snapshot, args.build)

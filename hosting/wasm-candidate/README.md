# Reconstrução do core candidato

Receita derivada do release ffmpeg.wasm `v12.15`, commit `71aa99d37c02a7b4c435275ca9ef50e612f6efa1`. O build single-thread usa Emscripten 3.1.40, imagem `linux/amd64` fixada no Dockerfile, com `-O3 -msimd128`. O manifesto `sources.lock.json` registra os commits e hashes dos arquivos-fonte. `INPUTS.sha256` fixa também os pacotes do ambiente de build. O core distribuído no portal atual permanece separado.

1. Em diretório dedicado, coloque `Dockerfile`, `.dockerignore`, `build.sh` e `INPUTS.sha256`. Para cada item de `sources.lock.json`, salve o arquivo apontado por `url` em `inputs/<chave>.tar.gz` e confira o SHA-256. O tarball `recipe.tar.gz` inclui os scripts e as cópias modificadas de `fftools` e os bindings.
2. Obtenha os pacotes Ubuntu Jammy amd64 de compilação fixados nas entradas `deb/` de `INPUTS.sha256` e salve-os em `inputs/deb/`. São pacotes de ferramentas do build, sem código incorporado ao portal. O conjunto pode ser recuperado dos repositórios oficiais Jammy a partir da imagem base com `apt-get update` e `apt-get --download-only --no-install-recommends install pkg-config autoconf automake libtool ragel`. Se a revisão disponível mudou, recupere a versão indicada no manifesto no arquivo Ubuntu. O Dockerfile falha se algum hash divergir.
3. Compile sem rede, a partir desse diretório. O Docker obtém a imagem base fixada, depois a compilação usa somente as entradas verificadas.

```sh
docker buildx build --platform linux/amd64 --network none --output type=local,dest=./bin .
```

As saídas esperadas são os pares `esm/ffmpeg-core.js` e `esm/ffmpeg-core.wasm`, os equivalentes UMD, `SHA256SUMS`, `config.mak`, `config.h` e `toolchain.txt`. Para o portal, use apenas o par ESM aprovado. O `build.sh` registra as adaptações em relação ao upstream, incluindo bibliotecas atualizadas, etapas de compilação e opções. Os fontes das bibliotecas incorporadas, inclusive o SDL usado pelo port do Emscripten e o runtime Emscripten, ficam no pacote de fontes. Preserve os avisos e licenças originais que acompanham cada arquivo.

A aprovação pública exige validar a correspondência do core servido ao manifesto de fontes, anexar os avisos e textos necessários e revisar advisories ainda abertos. Uma compilação local bem-sucedida não libera a publicação por si só.

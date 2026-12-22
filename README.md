# ZapSticker Studio Web v5.3.1-beta.1

Editor local de vídeo para figurinhas com modo simples e editor avançado. A conversão roda no navegador com FFmpeg WASM. WebP e ZIP podem ser exportados sem conta. A compatibilidade da reprodução no WhatsApp depende do cliente. Este snapshot prioriza o código Web. A entrega por bot, os instaladores Desktop, o APK e as configurações operacionais são mantidos fora deste candidato.

O pacote precisa de Node.js 22.13 ou posterior, npm e um navegador moderno. O FFmpeg WASM do lock serve para desenvolvimento local. O portal distribui o FFmpeg 5.1.11 escalar, com fontes correspondentes e hashes em `/licencas/`. A entrega experimental está desabilitada no build público. Consulte [licenciamento](docs/licenciamento.md).

```sh
npm --prefix desktop ci
npm --prefix desktop run build:web
npm --prefix desktop run typecheck
node --experimental-strip-types --test test/v501-media.test.ts test/v5171-adaptive.test.ts
```

Para editar com recarga automática, use `npm --prefix desktop run dev:web`. Para uma prévia local fiel ao contêiner, gere o build Web de produção, execute `python scripts/prepare-web-publication.py local` e use a pasta de contexto indicada pelo script. O Nginx serve o portal na porta 8080 e oferece `/healthz`. O Dockerfile do candidato WASM inclui as fontes e ferramentas fixadas por manifesto. Veja `hosting/wasm-candidate/README.md`.

O teste `test/v523-wasm-regression.mjs` gera os próprios vídeos com o FFmpeg nativo no PATH. Ele requer Playwright Core, Chromium e Firefox. Instale o Playwright fora da árvore versionada, aponte `ZSS_PLAYWRIGHT` para `playwright-core/index.mjs` e use `playwright-core install chromium firefox` dessa instalação. Execute `node test/v523-wasm-regression.mjs <esm-original> <esm-candidato> <relatorio.json>`. Use `-` em uma das posições para testar apenas uma variante.

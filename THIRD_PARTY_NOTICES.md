# Avisos de terceiros

Os parâmetros de conversão do perfil Compatibilidade foram adaptados de
[whatsapp-figurinhas-com-som v0.5.0](https://github.com/coelhobugado/whatsapp-figurinhas-com-som/tree/957c442f5666563172fa5047c29e1b1c1c0cbd70).

```text
MIT License

Copyright (c) 2026 Gabriel Fonseca Silva

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Build Web

Vue, Vue Router, Quasar e o wrapper `@ffmpeg/ffmpeg` são distribuídos sob MIT. A fonte Material Icons tem licença Apache-2.0. O WASM legado do ambiente de desenvolvimento declara GPL-2.0-or-later. O snapshot não inclui esses binários. O pacote correspondente ao candidato recompilado reúne suas próprias licenças e materiais de build. Consulte [licenciamento](docs/licenciamento.md).

Os parâmetros identificados em `src/media/conversion-async.ts` preservam MIT e a atribuição acima. A receita Docker e o script em `hosting/wasm-candidate` preservam os termos MIT da receita ffmpeg.wasm usada como referência e a atribuição no texto `ffmpegwasm-MIT.txt`. A cópia Apache-2.0 em `material-icons-Apache-2.0.txt` acompanha o aviso da fonte de ícones. Os fontes do core e suas licenças ficam no pacote correspondente separado.

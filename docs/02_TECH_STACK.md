# 02 - TECH STACK & ARQUITETURA DE SISTEMA
**Status:** Definitivo

> Nenhuma nova tecnologia entra no projeto sem refletir aqui.

---

## 1. Principios

1. Performance nativa no core, build e emulacao.
2. UI rica, mas desacoplada do backend.
3. Sem GC no loop principal do runtime/exporter.
4. O fluxo de build em runtime continua 100% Rust no app; scripts externos entram apenas como toolchains oficiais de terceiros.

---

## 2. Stack Definitiva

### Desktop / Frontend
- Tauri JS API `2.11.0`, CLI `2.11.2` e dialog plugin `2.7.1`, fixados no lock npm
- React
- TypeScript
- Vite
- TailwindCSS
- Zustand para estado de editor
- react-resizable-panels para layout redimensionavel (docking/splitters)
- ESLint para lint estatico do frontend

### Backend / Core
- Rust `1.97.0`
- Tauri Rust `2.11.5`, build `2.6.3`, opener `2.5.4` e dialog `2.7.1`, fixados no Cargo lock
- IPC Tauri para toda operacao de filesystem, build e emulacao
- `serde` / `serde_json` para schema UGDM
- Rascunhos desktop: `scenePersistence.ts` mantém formato/contexto/revisão e usa IPC `scene_draft_storage`, no backend existente, para escrita atômica + sincronização + leitura de confirmação em `<projeto>/.rds/scene-drafts/<SHA256(scenePath)>.json`. `localStorage` é entrada legada de migração; sua leitura não comprova durabilidade após matar WebKit. Sem novo banco, dependência ou autosave paralelo; a cena editável só muda pelo save canônico. Falha antes do recibo deixa o rascunho não confirmado. Isso não garante sobrevivência a perda do disco ou falha de energia em qualquer filesystem.

### Master System (Experimental, Linux e Windows)

No Windows, a [validação no Tauri](handoffs/PROMPT_IMPLEMENTACAO_UX_2D_2026-12-13.md#blocos-20261220) cobre compilação, entrada e recuperação após falha no Saci do Vento. Projetos importados do SMSForge exigem validação separada.

O adaptador Tauri abre projetos com `.mddev/project.json` da plataforma `sega_master_system` no shell comum do editor. O build é do próprio Studio (S2, 01/12/2026). SDCC `4.6.0` (binário oficial do SourceForge, GPL-2.0-or-later com exceção de linking nas bibliotecas do dispositivo) e devkitSMS no commit `b434941552d3c76b1d82460fc6a5ed435b8358be` (Unlicense) entram pelo host lock, aprovados pelo operador em 01/12/2026. Nos dois sistemas o host-manager compila `SMSlib.lib` e `PSGlib.lib` com o mesmo SDCC que gera os objetos do projeto. No Windows, o Make do pacote SGDK executa as receitas oficiais do devkitSMS com o pré-processador do SDCC. O Windows usa o `makesms.exe` do devkitSMS e o Linux compila `makesms` com o compilador C nativo. `compiler/sms_toolchain.rs` localiza a cadeia (`RDS_SDCC_HOME`/`RDS_DEVKITSMS_HOME` ou o cache ativo) e monta o plano no estilo do devkitSMS: `sdcc -c` por arquivo, link com `crt0_sms.rel`, `SMSlib.lib` e `PSGlib.lib`, e `makesms`. Bancos de código, defines, includes e padding vêm do manifesto, com validação de limites; o mapa do linker e o tamanho da ROM são conferidos depois. O plano roda numa cópia do projeto dentro da sessão, sem Python, sem Bubblewrap e sem `SMSFORGE_ROOT`. Em Unix, `scripts/smsforge-build.sh` só executa a lista de argv sob admissão do Fôlego e um escopo systemd limitado. As saídas ficam em `$RDS_WORK_ROOT/sessions/smsforge`, com padrão em `~/RetroDevStudio-work`, e cada build grava `build_record.json` (`retrodev.sms_build/v1`) com a identidade da cadeia. A criação do modelo de luta ainda copia o doador da instalação do SMSForge quando o operador abre um projeto local (S4). O modelo novo do Studio, Saci do Vento, é arte original e não distribui os personagens dessa receita. O emissor `compiler/sms_emitter.rs` gera o C desse jogo a partir do grafo. O Gearsystem é o segundo core de paridade aprovado em 06/12/2026 e fica sem pin até existir um SHA; o core padrão continua o Genesis Plus GX. O botão Testar carrega o cartucho no emulador interno do Studio (Libretro, abaixo). O Emulicious e o Java da instalação local do SMSForge ficam como abertura externa opcional. No Deck o build exige admissão do Fôlego. A conservação dos fluxos de Mega Drive e SNES é conferida nos gates e nos ensaios do [aceite por plataforma](06_AI_MEMORY_BANK.md#aceite-atual-md-sms).

O modelo de luta materializa as entradas locais da receita Alis Guardiões G6e. O canvas apresenta o tilemap e os sprites extraídos dos bancos e tabelas do modelo. As posições iniciais são constantes inteiras do manifesto, consumidas pelo C do novo projeto. O recibo do build desse modelo exige a assinatura SEGA e um código de região de Master System no cartucho. O seletor **Portar…** guarda a preferência local por projeto para a futura conversão entre plataformas.

A área Teste recebe amostras do emulador interno pelo IPC `emulator_sms_sample`: quadro do core, os 8 KiB de RAM do Z80 expostos pela API de memória e, lidos do savestate do Genesis Plus GX 1.7 (`emulator/vdp_snapshot.rs`, modo 4), os 16 KiB de VRAM, as 32 cores da CRAM e os registradores do VDP. O parser recusa o estado quando a RAM do savestate não confere com a exposta pelo core ou quando o VDP não está no modo 4; o FPS do painel usa a diferença de quadros do core entre amostras. Na abertura externa opcional, o painel volta a ler o processo do Emulicious. O adaptador Java usa a versão local de SHA-256 `db185a1ed0af3bdab5ebdeb254612d02d3848bac155dbc89333d1b04e21c371d` e conta os eventos de quadro concluído do depurador. FPS usa a diferença entre contagens e o tempo monotônico. O painel decodifica os padrões SMS 4 bpp diretamente dos 16 KiB de VRAM e permite percorrer os 8 KiB de RAM. O Rust rejeita amostras antigas e identificadores de outra execução. Uma versão desconhecida do JAR pode executar o jogo com telemetria indisponível.

### Emulacao
- Libretro API via FFI no Rust
- Cores oficiais consumidos como binarios externos
- Mega Drive: Genesis Plus GX ou Picodrive
- Master System (Experimental, 30/11/2026): o Genesis Plus GX fixado em `libretro_md` continua o core padrão; `.sms` e cabeçalho `TMR SEGA` de região SMS selecionam o modo. O Gearsystem é o segundo core de paridade, sem binário no lock e sem SHA (06/12/2026). A telemetria de VRAM/CRAM só lê o savestate do Genesis Plus GX
- SNES: Snes9x ou bsnes

### Toolchains Alvo
- SGDK para Mega Drive
- PVSnesLib para SNES
- Provisionamento bloqueado pelo manifesto comum em Windows e Linux a partir do upstream oficial

### Crates de suporte aprovadas no backend
- `base64` para codificacao de imagens processadas (Photo2SGDK)
- `libloading` para carregar cores Libretro
- `sevenz-rust2` para leitura de corpus/projetos compactados; downloads e extracao de toolchains pertencem exclusivamente ao host-manager, nao ao runtime Rust
- Auditoria Rust do PR #113: `serde_json` 1.0.157 cobre [RUSTSEC-2026-0649](https://rustsec.org/advisories/RUSTSEC-2026-0649.html), [0650](https://rustsec.org/advisories/RUSTSEC-2026-0650.html) e [0659](https://rustsec.org/advisories/RUSTSEC-2026-0659.html). `sevenz-rust2` 0.21.1 cobre [RUSTSEC-2026-0624](https://rustsec.org/advisories/RUSTSEC-2026-0624.html) e preserva os formatos de compactação ativados pelo importador de projetos GameMaker.
- `image` para staging/conversao de asset real no caminho SNES e processamento Photo2SGDK (quantizacao, palette snapping Mega Drive)
- Conversão e edição de imagem (qualificadas em Linux/Tauri, Experimental,2026-10-30): Photo2SGDK oferece agrupamento ponderado, cores frequentes sem dithering e Floyd–Steinberg por quadro, adaptados de SGDKForge/SMSForge ao RGB333 MD. Nenhuma dependência nova/Python/OpenCV/Pillow/modelo neural no runtime. PixelEditor reutiliza PixelDoc/histórico/writer; campo opcional paletteLines mantém retrodev.pixel/v1 compatível. Uso/limpeza de cores inclui todos os quadros e camadas ocultas; resize de quadro faz fit com recuperação, recorte é explícito. GIF usa uma paleta e recorte transparente comum, sem truncar quadros.28passos nativos/ROM/core e comparação independente53quadros PASS; limites/proveniência no Memory Bank.
- Residência MD autoral: source_kind=builtin usa native_frame_upload, estimativa conservadora de dois quadros por instância animada conforme SPR_addSprite do SGDK pinado; não soma o atlas completo como residente. Todas as instâncias continuam contadas, contextos desconhecidos permanecem conservadores e excesso residente real continua fatal. Não é telemetria real do VDP.
- Entrada de imagens da web (validada em Linux, Experimental, 2026-10-30): uso direto de `reqwest =0.13.4`, versão já transitiva no lock, com `blocking` e `native-tls-no-alpn`. Necessário para recuperar o GIF original quando o navegador fornece URL e um PNG estático no clipboard. TLS do sistema, leitura limitada, timeout, validação de URL/DNS/redirect, sem cookies ou credenciais; sem ampliar CSP nem depender de curl do host. Lock/TLS verificados; auditorias npm/Cargo e licenças PASS, com os 12 avisos Cargo preexistentes permitidos.
- Área de transferência de imagens (validada em Tauri/X11, Experimental, 2026-10-30): `arboard =3.7.0` com `wayland-data-control`, o provedor usado pelo plugin oficial do Tauri, compatível com os pins Tauri 2.11.5/Rust 1.97. Necessário porque Tauri/WebKitGTK recebeu `paste` com `types/files/items` vazios para PNG nativo. Uso direto somente para leitura permite recuperar também HTML com a URL original de GIFs: a API Rust do plugin compatível 2.3.3 não expõe essa leitura; 2.4+ exigiria Tauri ^2.12. Um IPC delimitado ao gesto de colar, fora da thread de UI, sem polling, escrita no clipboard, permissões JS amplas ou pacote npm. Pixels/origem entram no mesmo Photo2SGDK/writer/plano de paletas. Quinze passos nativos do fluxo e gates completos PASS. KDE abriu/fechou pelo atalho; colagem no desktop Wayland físico não qualificada por indisponibilidade do serviço de entrada de QA.
- Launcher Linux pós-reboot (correção2026-10-30): boot_id do kernel identifica leases de outra inicialização; mutex do host-manager e arquivo/recibo preservados. Notificação opcional `notify-send` já fornecida pelo host para `RDS_DESKTOP_LAUNCH=1`, sem pacote/dependência do app nem shell para o conteúdo. Sem boot confiável, a recuperação automática é recusada. Validação/limites no Memory Bank.
- Launcher KDE na mesma inicialização (12/12/2026). O escopo de usuário do systemd reúne o editor e seu coordenador. A recuperação da trava usa o boot, as visões de processo e cgroup do kernel e a confirmação de que o escopo está vazio. Registros antigos sem esses dados continuam protegidos pelo mutex e disponíveis para inspeção.
- QA nativo da entrada de imagens: o roteiro Tauri existente usa `scripts/image-clipboard-fixture.py` como produtor GTK3/PyGObject de clipboard e arraste do host Linux, com ImageMagick para uma representação HTML+PNG. Receita versionada, sem dependência Python/ImageMagick no aplicativo e sem um segundo harness de produto; imagens, projetos, ROMs e evidências permanecem no runtime privado.
- `tree-sitter` 0.25 + `tree-sitter-c` 0.24 (aprovado pelo operador em 2026-10-27) para o grafo C sem perdas de projetos SGDK importados (`core/sgdk_c_graph.rs`, Experimental): parser C real, round-trip byte-a-byte e build do C editado nos nodes

### Editor de codigo C/SGDK (Experimental, em execucao desde 2026-11-10)

- **Incremento 1 (vinculos e sincronizacao): nenhuma dependencia nova.** Reutiliza `tree-sitter`/`tree-sitter-c` ja aprovados (checagem de texto completo), `serde_json`, o emissor SGDK e o `editorStore`. O source map de build passou ao schema 2 (vinculos por instancia), lendo mapas e delimitadores v1; o arquivo continua `rds-node-source-map.v1.json`.
- **Incremento 2 (pendente, ainda NAO instalado): Monaco Editor e clangd.** So entram com versao fixada no lock npm, `npm run security:licenses`/`security:audit` verdes, workers empacotados localmente sob a CSP atual (`script-src 'self'`, sem CDN) e clangd provisionado pelo host-manager via `toolchains/host-requirements.lock.json` (pin + SHA-256), nunca baixado ad hoc. O editor deve continuar utilizavel sem clangd.

### Entrada de ROM compactada (Experimental, 2026-10-31)

`tools/reverse/rom_input.rs` adapta arquivo bruto/ZIP/7z para o loader e InspectionPanel existentes, sem outro recuperador ou crate. Reutiliza o `7z` já exigido pelo host lock/host-manager, instalado no sistema (QA Linux: pacote7zip26.03-1, executável SHA256 `f802383f13b8331aabaf779def00a356c8d2b8148255170b75b03028f4d23ad4`), chamado por argumentos, sem shell, stdin fechado, um thread e limite de memória64MiB (`-smemx64m`). É opcional: sem ferramenta compatível, mensagem orienta selecionar ROM descompactada; não há download automático. Windows ainda não qualificado e requer `7z` no PATH.

Limites: arquivo128MiB, ROM32MiB, lista1MiB/2048 entradas, total declarado256MiB, diagnóstico8KiB,60s por processo. Cancelamento mata/aguarda apenas o processo próprio. Membros inseguros/duplicados/links/senha são recusados; extração somente em stdout limitado, nunca em caminhos do compactado. Snapshot imutável e manifesto/recibo por SHA no work_dir canônico preservam arquivo, membro e normalização; fontes originais não são alteradas. Não há recuperação automática integral de composição ou gameplay. Contrato de `smemx` conferido no [parser oficial do 7-Zip](https://github.com/ip7z/7zip/blob/main/CPP/7zip/UI/Common/ArchiveCommandLine.cpp). Nenhuma dependência npm/Cargo nova.

### Ferramentas aprovadas de validacao e processo
- `scripts/check-tree.cjs` para validar a estrutura raiz
- `eslint` para lint do frontend
- `npx tsc --noEmit` para typecheck do frontend
- `cargo clippy -- -D warnings` para lint do backend Rust
- `cargo-audit 0.22.2` como auditor de desenvolvimento/CI, sem entrar no runtime
- `cargo test --lib -- --nocapture` e `npm test` para suites automatizadas

### Ambiente de desenvolvimento reproduzivel

- Node.js `24.18.0` LTS e npm `11.16.0`, fixados por `.node-version`, `package.json` e lock do host.
- Rust `1.97.0` com Clippy/Rustfmt, fixado por `rust-toolchain.toml`; `src-tauri/Cargo.lock` e obrigatorio para esta aplicacao Tauri.
- SGDK `2.11`, PVSnesLib `4.5.0`, SDCC `4.6.0`, devkitSMS (commit `b4349415`), Libretro `1.22.2`, Ghidra `12.1`, JDK 21 e `tauri-driver 2.0.6` compoem o profile full.
- `toolchains/host-requirements.lock.json` fixa tags/commits e hashes. Execucao normal nao consulta `latest`.
- Binarios ativos vivem no filesystem nativo por lock digest; o cartao mantem codigo e cache portatil de downloads por SHA-256. Desde 01/12/2026 o Cargo target e um so por host (`<cache>/cargo-target`), e builds da fonte (m68k-elf, SGDK, PVSnesLib, devkitSMS) sao reaproveitados entre digests por identidade (`objects/source-<sha>`): receita, artefatos, dependencias declaradas e builds anteriores da plataforma. Mudar outra parte do lock nao recompila toolchains.
- Hosts v1: Windows 10/11 x64 e Arch/Manjaro/BigLinux x64. Outros hosts retornam `UNSUPPORTED` sem instalacao.
- npm opera com `strict-allow-scripts`; somente o `esbuild` fixado pode executar install script e `fsevents` e explicitamente negado.
- Override transitivo `brace-expansion` fixado em `5.0.12` (2026-09-30): patch das recusas de servico GHSA-q2hr-2g5m-vwhr, GHSA-qhr7-859c-m2p7 e GHSA-6j4f-fj2g-mc7p. Atualizacao de dependencia existente; nenhuma dependencia nova.
- Updater publico esta desabilitado ate existir certificado, canal, endpoint imutavel e politica de assinatura reais.

---

## 3. Regras Rigidas

1. Nao usar Electron.
2. Nao usar Python no runtime do app para `scene -> ROM`.
3. Nao gerar codigo C por concatenacao espaguete fora de AST/emitter estruturado.
4. Dependencias de terceiros nao devem ser commitadas no repositorio.
5. SDKs e cores devem ser baixados apenas do upstream oficial e mediante consentimento do usuario.
6. No Windows, o caminho SNES deve detectar e preferir Git Bash/MSYS2 real; nao usar o shim `C:\Windows\System32\bash.exe`.
7. Nenhum gate novo entra no CI sem reproduzir localmente o comando e corrigir os erros reais expostos.

---

## 4. Fluxo Macro Atual

1. Usuario clica em `Build & Run`.
2. Frontend consulta status de dependencias externas.
3. Se faltar SGDK/PVSnesLib ou core Libretro, o app oferece instalacao sob demanda.
4. Backend Rust le UGDM e gera workspace por target.
5. Toolchain oficial compila a ROM.
6. Backend carrega a ROM no core Libretro real.
7. Framebuffer vai para o frontend.

---

## 5. Observacoes de Estado

- O projeto segue com `Libretro API via FFI no Rust` como decisao arquitetural consolidada.
- O caminho SNES atual suporta o exporter simples validado no hardware profile atual; metasprites e combinacoes mais amplas continuam fora do baseline atual.
- O blocker institucional restante e a certificacao Windows no mesmo commit/lock, seguida por signing/updater/licencas de redistribuicao para qualquer release publico.
- O baseline de validacao local/CI inclui estrutura, Rustfmt, lint, typecheck, auditorias npm/RustSec, testes frontend e testes Rust.
- `scripts/host-manager.mjs` e o unico orquestrador de provisionamento. `src-tauri/src/tools/dependency_manager.rs` apenas projeta o report comum no Runtime Setup.
- Retomada em host vazio: `scripts/new-host.{sh,ps1,mjs}` apenas compoem os bootstraps/host-manager e comandos existentes, com Node built-ins e shells do OS; nenhuma dependencia nova. Ativacao local por processo, Cargo target compartilhado por host, logs privados e jobs limitados. Ver `docs/handoffs/NOVO_HOST_INICIO.md`.
- Manutencao de dependencias de desenvolvimento em 2026-10-24: Vite `6.4.5`, Vitest/UI/Browser `4.1.12` e override Undici `7.30.1` para os advisories atuais; sem novo pacote de runtime, sem mudanca de major e sem excecao de auditoria. Lock e integridades regenerados; gates desta rodada devem ser lidos no relatorio de validacao, nao nos numeros historicos.
- Manutenção da auditoria npm em 09/12/2026. O lock resolve `cross-spawn` em `7.1.2` dentro da faixa do ESLint, e o override do Vitest Browser resolve `ws` em `8.23.1`. São dependências transitivas de desenvolvimento. O gate continua em `npm audit --audit-level=high`. [Advisories cross-spawn](https://github.com/moxystudio/node-cross-spawn/security/advisories) · [Advisory ws](https://github.com/advisories/GHSA-37g9-w4hg-h9qr)
- Toolchains ativos vivem no cache nativo por lock digest; `toolchains/` no cartao guarda contrato, compatibilidade legada validada e cache portatil ignorado pelo Git.
- Bibliotecas Rust internas por path (`crates/<nome>`, sem workspace na raiz) hoje consumidas por `src-tauri/Cargo.toml`: `rex-addressing`, `rex-kosinski`, `rex-gameplay`, `rex-mugen` e `rex-enigma` (decoder Enigma puro, 0 dependencias externas, aprovado pelo operador em 2026-10-06 para a leitura somente-leitura dos layouts Sonic; Experimental). Nenhum crate externo novo; `Cargo.lock` ganha apenas a entrada local sem `source`.
- Modulos Rust internos genericos de Mega Drive, sem dependencia nova (2026-10-07; Experimental): `rex_nemesis` (decoder Nemesis puro, limites/cancelamento/erros estruturados) e `rex_mdgfx` (tiles 4bpp, pecas de mapping, CRAM, composicao indexada). Nao conhecem jogo algum; perfis (`sonic_ss_walls`) fornecem origem e prova. Candidatos a crate em `crates/` se um segundo consumidor aparecer.
- Tambem sem dependencia nova (2026-10-08; Experimental): `rex_sigscan` (localizador por assinatura de bytes com capturas) e `rex_platformer_jump` (+ adaptador `rex_jump_ipc`): perfil de pulo localizado por assinatura e constantes editaveis sem crescer a ROM.

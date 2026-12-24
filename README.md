# RetroDev Studio

> **Retomada em host vazio:** comece por [instalação e próximo agente](docs/handoffs/NOVO_HOST_INICIO.md), pelo Memory Bank e pela [reavaliação atualizada](docs/handoffs/REAVALIACAO_PRODUTO_2026-10-24.md). Esta branch preserva o Studio recuperado; `main` não é automaticamente essa ponta. Projetos/evidências privadas exigem o backup complementar. Confira a certificação do host atual no Memory Bank; READY de outro OS não serve como prova. Usabilidade humana continua pendente.

> O RetroDev Studio reúne criação e preservação de jogos de Mega Drive, Super Nintendo e Master System. A [premissa de arquitetura universal](docs/06_AI_MEMORY_BANK.md#arquitetura-universal) orienta todas as plataformas atuais e futuras. A autoria visual e os Nós são compartilhados. Cada console deve aproveitar seus recursos próprios, com [cobertura verificada por operação](docs/03_ROADMAP_MVP.md#portabilidade-saci).
>
> O suporte a Master System é Experimental. O Studio usa SDCC/devkitSMS e emulação interna nos fluxos compatíveis. A [receita de luta do SMSForge](docs/handoffs/NOVO_HOST_INICIO.md#criar-um-jogo-de-luta-de-master-system-no-steam-deck) tem escopo próprio. O [plano de autoria por Nós](docs/studio_grafico/PLANO_AUTORIA_SMS_NOS_V005_2026-12-19.md#arquitetura-universal) descreve o trabalho para criar a partir de um projeto vazio. Consulte o [aceite por plataforma](docs/06_AI_MEMORY_BANK.md#aceite-atual-md-sms).

![Status](https://img.shields.io/badge/Status-Beta_Tecnica_%2F_Hardening-orange.svg)
![Alvos](https://img.shields.io/badge/Alvos-Mega_Drive_%7C_SNES_%7C_Master_System-blue.svg)
![Desktop](https://img.shields.io/badge/Desktop-Tauri_2-0ea5e9.svg)
![Pipeline](https://img.shields.io/badge/Pipeline-Build_%E2%86%92_ROM_%E2%86%92_Emulacao-green.svg)
![Licenca](https://img.shields.io/badge/Licenca-Proprietaria-red.svg)

---

## Estado Atual

- Fase ativa real: `release candidate / beta tecnica em hardening`.
- Marco histórico em `main`: PR #5 mergeado em `a31357072c93431ce441ff51a88a51004365ca88`, com readiness então aprovado. Não descreve a ponta desta branch nem autoriza promoção atual; consulte o Memory Bank e o handoff de retomada.
- O foco atual nao e abrir escopo novo; e manter o fluxo canonico `Build -> ROM -> Emulacao` repetivel e documentado com honestidade.
- O estado operacional canonico fica em [docs/06_AI_MEMORY_BANK.md](./docs/06_AI_MEMORY_BANK.md).
- A matriz permanente de fases, superficies e importadores fica em [docs/03_ROADMAP_MVP.md](./docs/03_ROADMAP_MVP.md).
- As regras de processo e sincronizacao documental ficam em [docs/09_AGENT_DEV_MODE.md](./docs/09_AGENT_DEV_MODE.md).

Se este `README` divergir do estado real, prevalecem:
`docs/06_AI_MEMORY_BANK.md` -> `docs/03_ROADMAP_MVP.md` -> `docs/09_AGENT_DEV_MODE.md`.

---

## O Produto Hoje

RetroDev Studio ja passou de prototipo. O produto hoje consegue:

- criar e abrir projetos `.rds`
- editar cena e ativos
- compilar ROM para `Mega Drive` e `SNES`
- carregar ROM no emulador integrado
- validar o caminho principal por gates locais, readiness e smoke desktop

O produto ainda nao deve ser descrito como engine totalmente pronta para producao comercial. A prioridade atual e consistencia, ergonomia e repetibilidade dos fluxos certificados.

Na interface, o botão **Tema** permite escolher **Super Nintendo, Super Famicom, Mega Drive Night ou Mega Drive 16-bit**. A preferência visual é lembrada neste dispositivo; cores dos jogos permanecem no projeto. Áreas, etapas do modo Guiado e ferramentas principais combinam pictogramas de criação com nomes visíveis. Aparência ainda Experimental; validação técnica e aceite humano têm resultados próprios no Memory Bank.

Na frente SGDK/no-code, o PR #5 removeu fake da prova Stable e foi integrado em `main`. O jogo no-code real e gerado 100% por nodes, compila com SGDK oficial, gera ROM persistente e roda no Genesis Plus GX; o corpus real cobre 122 projetos, com 68 builds/ROMs/emulacoes reais e 54 bridges formais; `BLAZE_ENGINE` tem modo compativel real com build, ROM e emulacao. A camada semantica SGDK agora tambem expoe `canonical_model.logic_systems` para funcoes, FSMs, transicoes, acoes, source mappings e bridges formais. A exposicao publica de maturidade ainda deve seguir o roadmap e as badges reais da UI, sem promocao automatica de superficies experimentais.

GameMaker agora tem adapter **Experimental** importavel para GMX/GMZ/GMEZ: rooms, instances, sprites e objetos viram cena UGDM editavel, e GML fica preservado como bridge semantica visivel. Isto ainda nao significa conversao GameMaker completa para SGDK/ROM; essa promocao exige build SGDK, ROM, emulacao e relatorio de equivalencia dedicados.

---

## Fluxo Canonico

```text
Projeto (.rds / UGDM)
    -> editor desktop
    -> validacao por hardware profile
    -> build workspace por target
    -> ROM
    -> emulacao Libretro
```

```mermaid
flowchart LR
    A["Projeto UGDM (.rds)"] --> B["Editor Desktop"]
    B --> C["Validacao por hardware profile"]
    C --> D["Workspace por target"]
    D --> E["ROM"]
    E --> F["Emulacao Libretro"]
```

### Targets atuais

- `megadrive` -> `SGDK`
- `snes` -> `PVSnesLib`

### Stack principal

| Camada | Tecnologia |
|--------|------------|
| Desktop | Tauri 2 |
| Frontend | React + TypeScript + Vite + TailwindCSS + Zustand |
| Backend | Rust |
| Emulacao | Libretro via FFI |
| Mega Drive SDK | SGDK |
| SNES SDK | PVSnesLib |
| Modelo de dados | UGDM JSON (`.rds`, `scenes/*.json`) |

---

## Superficies Visiveis

### Core ja integrado ao fluxo principal

- Menu inicial / criacao e abertura de projetos `.rds`
- Scene workspace com `Hierarchy`, `Layers`, `Inspector` e pintura real de tilemap (pencil/eraser/picker/rect/fill) com WYSIWYG do atlas
- Game workspace com `Build & Run` e emulador integrado
- Explorer workspace
- Logic workspace / NodeGraph canonico (certificacao local, sem prova institucional dedicada ainda)
- Debug workspace com `Runtime Setup`, `Patch Studio`, `Paleta Contextual` e `Deep Profiler`

### Ainda marcadas como `Experimental`

- Asset Browser
- ArtStudio
- RetroFX
- Reverse Workspace
- Asset Extractor
- Memory Viewer
- VRAM Viewer
- Importadores externos fora do eixo principal do MVP
  - GameMaker GMX/GMZ/GMEZ: Experimental/importavel, com GML preservado como bridge

Essas superficies existem de verdade no produto, mas continuam com rotulo de maturidade controlado para nao prometer mais do que o fluxo atual entrega. A lista canonica e mais detalhada fica no roadmap central.

---

## Host limpo e ambiente de desenvolvimento

Sem Node/Rust previamente instalados, após obter o checkout com Git:

```bash
# Linux x64 Arch/Manjaro/BigLinux
bash scripts/new-host.sh --plan
bash scripts/new-host.sh --install --certify --build
```

```powershell
# Windows x64
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\new-host.ps1 -Mode Plan
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\new-host.ps1 -Mode Install -Certify -Build
```

Os launchers reutilizam o bootstrap/host-manager canônico, ativam as versões fixadas, limitam jobs e separam cache/temporários/recibos. Não baixam corpus nem alteram o perfil global do shell. Outros hosts permanecem explicitamente não suportados pelo provisionamento full. Para uso diário: `bash scripts/new-host.sh --run npm run tauri dev` (Windows: `-Mode Run npm run tauri dev`). Veja [política de recursos, backup e limites](docs/handoffs/NOVO_HOST_INICIO.md).

Para uma fotografia consolidada de readiness no Windows:

1. `npm run release:readiness:baseline`
2. inspecionar `src-tauri/target-test/validation/release-readiness.md`

Para a rodada institucional de promocao RC:

1. `npm run test:e2e:desktop:qa-rc`
2. `npm run release:readiness:promotion`
3. inspecionar `src-tauri/target-test/validation/manual-qa-status.json`
4. inspecionar `src-tauri/target-test/validation/release-readiness.md`

Para distribuicao interna auditavel de artefatos ja gerados:

1. `npm run build:debug`
2. `npm run build:portable`
3. `npm run build:msi`
4. `npm run release:readiness`
5. `npm run release:manifest`
6. inspecionar `src-tauri/target-test/validation/release-manifest.json`

Esse manifesto registra versao, commit, branch, hashes SHA256, tamanhos, readiness,
toolchains, CI quando disponivel, signing e updater. Ele nao transforma a rodada
em producao publica: publicacao publica exige certificado real, etapa de signing
verificavel e estrategia/canal de updater definidos. Sem certificado real, o
manifesto permanece explicitamente `unsigned`.

---

## Documentos De Verdade

- [docs/06_AI_MEMORY_BANK.md](./docs/06_AI_MEMORY_BANK.md): estado operacional real, prioridade imediata e entrada canonica.
- [docs/03_ROADMAP_MVP.md](./docs/03_ROADMAP_MVP.md): fases, superficies e importadores com matriz central de maturidade.
- [docs/09_AGENT_DEV_MODE.md](./docs/09_AGENT_DEV_MODE.md): regras de processo, sincronizacao documental e gates.
- [docs/07_TEST_AND_COMPLIANCE.md](./docs/07_TEST_AND_COMPLIANCE.md): compliance, readiness e validacao oficial.
- [docs/08_TREE_ARCHITECTURE.md](./docs/08_TREE_ARCHITECTURE.md): organizacao canonica de arquivos.

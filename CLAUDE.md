# CLAUDE.md - RetroDev Studio

## Projeto
O RetroDev Studio é uma plataforma desktop para autoria de jogos retrô, preservação e engenharia reversa orientada a patches. Integra Mega Drive, Master System e Super Nintendo, com cobertura por operação.
Usa Tauri, React, TypeScript, Rust, SGDK, SDCC/devkitSMS, PVSnesLib e Libretro.

## Premissa obrigatória de arquitetura universal

Todo agente deve seguir a [premissa central](docs/06_AI_MEMORY_BANK.md#arquitetura-universal) para plataformas atuais e futuras. Manter a autoria visual, o UGDM e os Nós comuns. Explorar ao máximo os recursos exclusivos de cada console por perfil e emissor. Preservar os recursos avançados e a fonte original na troca de alvo. Mostrar incompatibilidades e perdas, exigir escolha explícita para adaptar e [verificar o resultado por alvo](docs/09_AGENT_DEV_MODE.md#revisao-por-alvo).

## Estado Atual
**Hardening/QA do MVP**.
O foco real nao e criar feature nova; e fechar o fluxo canonico `Build -> ROM -> Emulacao` com dependencias oficiais e manter o baseline de validacao verde.

## Hierarquia De Verdade
Se houver conflito entre documentos, siga esta ordem:
1. `docs/06_AI_MEMORY_BANK.md`
2. `docs/03_ROADMAP_MVP.md`
3. `docs/09_AGENT_DEV_MODE.md`
4. `docs/08_TREE_ARCHITECTURE.md`
5. `docs/02_TECH_STACK.md`
6. `docs/07_TEST_AND_COMPLIANCE.md`
7. `README.md` e `CLAUDE.md`

`README.md` e este arquivo servem para onboarding. Eles nao podem sobrepor o estado operacional canonicamente registrado.

## Leitura Obrigatoria Antes De Qualquer Acao
1. `docs/06_AI_MEMORY_BANK.md`
2. `docs/03_ROADMAP_MVP.md`
3. `docs/08_TREE_ARCHITECTURE.md`
4. `docs/00_AI_DIRECTIVES.md`
5. `docs/09_AGENT_DEV_MODE.md` quando a tarefa tocar processo, CI, documentacao de estado, multi-agente ou conflito entre documentos
6. `docs/14_REX_ARQUITETURA_UNIVERSAL.md` quando a tarefa tocar REX, perfis, `tools/reverse/decomp/`, a ponte canvas/ROM ou provas de gameplay

Responda com `[Contexto Carregado]` antes de propor qualquer acao relevante.

## Regras Criticas
Em retomada de host vazio, comece por `docs/handoffs/NOVO_HOST_INICIO.md`, use o launcher `scripts/new-host.sh` ou `scripts/new-host.ps1` e siga a missao de coesao `docs/handoffs/PROMPT_RETOMADA_COESAO_PRODUTO_2026-10-24.md`. Nao assumir que `main` contem a ponta recuperada; nao certificar o novo OS com resultados antigos. Um job pesado por vez; corpus e evidencias preservados. O estado real permanece no Memory Bank/roadmap.

- Nao antecipe fases futuras do roadmap.
- Nao declare feature parcial como pronta.
- Mantenha superficies parciais claramente marcadas como `Experimental`.
- Nao introduza dependencia nova sem aprovacao do usuario e reflexo em `docs/02_TECH_STACK.md`.
- Nao crie arquivos fora da arvore definida em `docs/08_TREE_ARCHITECTURE.md`.
- Nao use Electron, Redux ou Python no runtime do app.
- Nao distribua ROM comercial; use BYOR e patches IPS/BPS.
- Nao altere "Decisoes Arquiteturais Consolidadas" do Memory Bank sem ordem expressa.

## Barra Minima Antes De Declarar Entrega
- `npm run check:tree`
- `npm run lint`
- `npx tsc --noEmit`
- `npm test`
- `cargo clippy -- -D warnings`
- `cargo test --lib -- --nocapture`
- Validacao manual com dependencias oficiais quando a mudanca tocar build, emulacao ou toolchains reais

## Ao Encerrar Sessao
Se algo relevante foi feito, atualize ou proponha atualizacao de `docs/06_AI_MEMORY_BANK.md`.
- Quando a entrega estiver validada com gates verdes e houver mudancas rastreaveis do escopo, crie commit(s) coerentes e faca `git push` no branch atual, salvo instrucao contraria do usuario ou necessidade explicita de curadoria adicional.

## Comandos Uteis
- Validar estrutura: `npm run check:tree`
- Lint frontend: `npm run lint`
- TypeScript: `npx tsc --noEmit`
- Testes frontend: `npm test`
- Lint Rust: `cargo clippy -- -D warnings`
- Testes Rust: `cargo test --lib -- --nocapture`
- Compilacao: `npm run build:debug` | `build:msi` | `build:portable` | `build:all` (script canonico: `scripts/build.mjs`)

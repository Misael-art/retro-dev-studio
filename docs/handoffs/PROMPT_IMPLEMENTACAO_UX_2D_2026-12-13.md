# Prompt de implementação do RetroDev Studio · UX01 a UX13

Assuma a implementação das correções do [diagnóstico de autoria 2D de 13/12/2026](../studio_grafico/DIAGNOSTICO_UX_2D_2026-12-13.md) no repositório RetroDev Studio. **Comece pela UX01.** Reproduza a falha, escreva o teste de regressão, corrija o produto, verifique no Tauri e prossiga em ordem de prioridade. Entregue alterações funcionais, provas reproduzíveis e continuidade para a próxima sessão. Responda em português.

O objetivo é que uma pessoa aprenda uma vez a construir, editar, testar e voltar ao trabalho em qualquer console. **Preserve toda função existente**, inclusive avançada, experimental, condicional ou pouco visível. A interface deve explorar o máximo comprovado de cada plataforma sem reduzir o conjunto de ferramentas ao console mais limitado.

## 1. Prepare a execução

1. Siga os `AGENTS.md` aplicáveis e o [handoff de host](NOVO_HOST_INICIO.md). Leia o [Memory Bank](../06_AI_MEMORY_BANK.md), o [roadmap](../03_ROADMAP_MVP.md), a [arquitetura](../08_TREE_ARCHITECTURE.md), as [diretrizes](../00_AI_DIRECTIVES.md) e o [modo de desenvolvimento](../09_AGENT_DEV_MODE.md). Para REX, ponte com ROM ou provas de gameplay, leia a [arquitetura universal](../14_REX_ARQUITETURA_UNIVERSAL.md). Responda com `[Contexto Carregado]` após a leitura.
2. Leia o diagnóstico integral. O arquivo de referência é `docs/studio_grafico/DIAGNOSTICO_UX_2D_2026-12-13.md`. Use a [fila detalhada](../studio_grafico/DIAGNOSTICO_UX_2D_2026-12-13.md#tarefas) para localizar componentes, dependências e critérios de cada ID. Confronte o [aceite por plataforma](../06_AI_MEMORY_BANK.md#aceite-atual-md-sms) com os registros posteriores e a [ordem do roadmap](../03_ROADMAP_MVP.md#continuidade-de-trabalho). Os prompts anteriores servem de referência histórica. A numeração UX indica a ordem de correção dentro do escopo vigente.
3. Na raiz registrada, confira branch, alterações locais, remoto, PR e verificações. Preserve trabalho alheio. A revisão examinada foi `003ff092d9e80f78815e5fa46fe70cc617e5403e`. O diagnóstico foi publicado em `d35f8fb1`. Compare com o HEAD, sem retroceder a árvore. Se uma correção já existe, comprove-a, complete a cobertura que faltar e siga adiante.
4. Execute `npm run host:diagnose` pelo ambiente gerenciado. No Linux use `bash scripts/new-host.sh --run npm run host:diagnose`. Sem READY, siga o protocolo oficial de reparo antes de editar o produto. Antes de cargas pesadas siga as medições, reservas e limites térmicos do host, consulte `folego session capacity` e use `folego session run` pelo ambiente gerenciado quando disponível. Uma carga pesada por vez, começando com um job. Mantenha projetos de teste e evidências brutas no destino de trabalho externo às fontes.

## 2. Faça a UX01 primeiro · voltar ao uso correto do atlas

**Primeiro resultado esperado** — ao voltar de Pixels, Arquivos mostra a mesma raposa, o mesmo atlas e a paleta vinculada. É possível continuar a edição imediatamente. Limite este lote à continuidade da navegação e aos testes correspondentes. Preserve o layout aprovado e os emissores.

### Reproduza antes de corrigir

- Gere cópias novas com `bash scripts/new-host.sh --run node scripts/qa/create-pose-authoring-demo.mjs`. Registre os caminhos retornados. Abra a sala simples no aplicativo Tauri pelo launcher oficial, no Linux `bash scripts/open-development.sh`. Identifique o SHA do executável e a revisão que o produziu. Guarde a sala densa para repetir a prova.
- Entre em **Arquivos → `assets/sprites/fox-five-frame-32-runtime.png` → Raposa · editar → Editar em Pixels → Efeitos e paletas prontas → Voltar**. O atlas tem cinco quadros e dois usos, `raposa` e `testemunha`. Registre a seleção antes da ida e após a volta.
- Nas capturas F04–07, “Voltar a Cena” abre Arquivos. O arquivo continua selecionado, reaparece “Escolha uma instância”, somem Animar e a paleta, e Editar em Pixels e Ver na cena ficam desabilitados. Faça o teste falhar por esse comportamento antes da alteração, se ele ainda ocorrer. Verifique o destino e o resultado da próxima ação.
- Use os controles reais `workspace-rail-explorer`, `explorer-asset-use`, `explorer-edit-asset`, `pixel-task-colors` e `studio-return-origin`. Confira a origem em `pixel-edit-context`. A presença no DOM é insuficiente. Verifique a disponibilidade efetiva, incluindo `disabled`, `aria-disabled`, foco e ativação.

### Corrija na origem

Rastreie `selectedUseIndex` e `chosenUse` em [ExplorerWorkspace](../../src/components/explorer/ExplorerWorkspace.tsx), `navigateStudio` e `workspaceToStudioTask` em [studioContext](../../src/core/studioContext.ts), `setActiveWorkspace` em [editorStore](../../src/core/store/editorStore.ts), [StudioContextBar](../../src/components/common/StudioContextBar.tsx) e as ligações em [App](../../src/App.tsx). Confirme em que transição a identidade se perde antes de escolher a mudança mínima.

Restaure o uso por identidade estável de projeto, cena, recurso, entidade e vínculo. Revalide-o ao retornar, inclusive após recarga assíncrona. Índice da lista, nome exibido e caminho do PNG isolado são insuficientes. A legenda e o destino devem vir da mesma origem efetiva. Preserve foco, busca, rolagem, seleção, zoom, câmeras, painéis, rascunhos e histórico. Navegar por si só deve deixar cena, arquivos e pilha de edição intactos.

| Prova obrigatória | Resultado que autoriza avançar |
| --- | --- |
| Três ciclos com cada raposa, por mouse e teclado | “Voltar a Arquivos” leva à origem correta. A paleta e as ações compatíveis funcionam. Uma edição restrita ao uso escolhido deixa o outro intacto. Desfazer, refazer, salvar e reabrir confirmam o escopo. |
| Reordenar usos, remover o escolhido, trocar vínculo, cena ou projeto com nomes iguais | A ordem é irrelevante. Se o vínculo expirou, mantenha o arquivo quando válido, explique e peça nova escolha. Jamais eleja automaticamente o outro uso ou vaze a seleção entre projetos. |
| Animar → `passo` → `o2` → Ver duração no C → voltar | Com a sala intacta, `o2` mantém 3 ticks e `o4` mantém 2, embora usem a mesma imagem. Preserve a edição vinculada em C e o acesso a `character-open-duration-code`. `code-return-pose` retorna à ocorrência certa sem ciclo de “Voltar a Lógica”. |
| Abrir Efeitos e Depurar, voltar e repetir na sala densa | A barra informa a bancada real. Confira F12 e F18. O ponteiro alcança os controles, o foco é visível e a próxima ação atua no objeto correto. |

Amplie `ExplorerWorkspace.test.tsx`, `studioContext.test.ts` e `StudioContextBar.test.tsx`. Preserve `CharacterTimelinePanel.test.tsx`. No [roteiro Tauri](../../scripts/e2e-tauri-build-run.mjs), integre a ida e volta ao cenário adequado. Reaproveite os gestos de Arquivos e os percursos `pose-cadence` com `RDS_POSE_PROOF=workspace` e `journey` conforme o [fluxo de desktop](../../.github/workflows/desktop-e2e.yml). Mantenha as provas existentes de substituição de atlas, duração e persistência.

Para executar o primeiro conjunto de testes no Linux, use o ambiente gerenciado e o protocolo de capacidade do host.

```bash
bash scripts/new-host.sh --run npm test -- --maxWorkers=1 \
  src/components/explorer/ExplorerWorkspace.test.tsx \
  src/core/studioContext.test.ts \
  src/components/common/StudioContextBar.test.tsx \
  src/components/artstudio/CharacterTimelinePanel.test.tsx
```

## 3. Siga a fila até o fim do escopo autorizado

Conclua e verifique um incremento por vez. Aplique os critérios de acessibilidade desde UX01 e faça a revisão transversal na UX10. Corrija regressões introduzidas antes de avançar. Se uma dependência externa impedir uma prova, registre o impedimento, preserve o estado parcial e continue os itens independentes na ordem abaixo. Não promova uma etapa dependente sem satisfazer sua condição de entrada.

### P0 · confiança na edição e no resultado

A UX01 pertence a P0. Execute os quatro itens seguintes após a correção do retorno.

| Ordem | Entrega e prova decisiva |
| --- | --- |
| **UX02** | Unifique custos do rodapé, inspetor e perfis. Na sala SMS de referência, mostre **2 instâncias · 16/64 peças** de 8 × 16 e o pico por linha à parte. Diferencie camadas editoriais dos planos físicos. Valide um fundo no SMS, A/B e Window no MD e os fundos do modo SNES integrado. |
| **UX03** | Unifique a disponibilidade por ação entre catálogo, editor, importação, reabertura, validação e compilador. Alinhe `nodeEngine`, `platform_support` e `sms_emitter` sem outra lista de restrições. No SMS, teste `event_hblank`, `effect_raster`, `effect_parallax`, `code_block` e conflito de trajetória com física. A mesma recusa deve explicar a mesma causa. |
| **UX04** | Em RetroFX, separe exemplo, simulação, rascunho, configuração salva e emissão por alvo. Teste `retrofx: null`, listas vazias, dados configurados e alterações pendentes. Cena nula tem zero efeitos ativos. Abrir não grava exemplos. Verifique Ondular visível, cancelamento, falha de escrita, recarga e a receita de luta SMS. |
| **UX05** | Integre revisão, orçamento, compilação, exportação e identidade da ROM. Reproduza a estimativa de DMA em 106% com verificações de arquivo aprovadas. Mostre unidade, origem e correção possível. Preserve a distinção entre aviso e bloqueio. Teste sem ROM, falha de build, ROM antiga, de outro alvo e da revisão atual. |

### P1 · produtividade em todas as bancadas

| Ordem | Entrega e prova decisiva |
| --- | --- |
| **UX06** | Garanta as sete áreas nos quatro perfis, com rolagem perceptível, indicador ativo correto, atalhos e restauração do layout. A busca por Fantasma, câmera, colisão, novo mapa, onda e texto deve abrir a mesma ação da ferramenta ou explicar a restrição. |
| **UX07** | Execute a [fase de referência](../studio_grafico/DIAGNOSTICO_UX_2D_2026-12-13.md#organizacao). Integre criação de mapa, cobertura da câmera, tileset novo ou compartilhado, pintura, espelhos, otimização, colisão, materiais, planos, prioridade, trajetória e câmera. Teste outro objeto além da raposa, escopo local/compartilhado, um Desfazer por traço e precisão numérica. Emissor plano incapaz de preservar o vão deve recusar a conversão. Respeite PROD10–12. |
| **UX08** | Preserve importação de folha, clipes, GIF, fundo, atlas compartilhado, 14 ferramentas, 13 filtros, acabamentos, paletas, máscaras, recortes, quadros, cels, pivôs, caixas e eventos. Diferencie FPS da prévia, duração por ocorrência e tempo emitido. Informe quando o alvo não reproduz uma animação existente. |
| **UX09** | Prove botão lógico → ação → contato → som e HUD nos destinos elegíveis. Preserve Nós, Código, Dividido, Compositor e vínculos de entidade, quadro e origem. Teste importação somente leitura e recusa de tradução. Respeite os estágios PROD19 e PROD22. |
| **UX10** | Revise todas as rotas com teclado, alternativa ao arraste, foco, Esc, nomes acessíveis, idioma, contraste, cor e índice, temas, escalas e movimento reduzido. A dica de bloqueio deve funcionar por ponteiro e foco e ser descrita à tecnologia assistiva. |
| **UX11** | Faça assistente, troca de console, Portar e compilação múltipla distinguirem suas consequências. Compare destinos sem gravar. Mostre perdas, variantes, orçamento, custo, paletas e vínculos. Preserve a bancada compatível, o original e o retorno ao objeto. Teste Saci e a receita de luta separadamente, sem troca silenciosa. |

### P2 · capacidade comprovada por destino

| Ordem | Entrega e condição de entrada |
| --- | --- |
| **UX12** | Após UX11, onde houver emissor elegível, reutilize `ditherTransparency` e o Padrão do Fantasma para gerar variante reversível. Em 16 × 16 opaco, cada fase abre 128 pixels complementares. Teste máscara irregular, seleção parcial, outro quadro, camada bloqueada, movimento, dois fundos e dois usos. Confira paleta e resultado no core. Sem caminho completo, mantenha a aplicação bloqueada com motivo. |
| **UX13** | Dentro do [roadmap de produção](../03_ROADMAP_MVP.md#ferramentas-producao-r8), aprofunde MD por modo e pior quadro, SMS por mapa e colisão, SNES por BG3 e prioridade. Exija uma cena de êxito e outra de excesso ou conflito por capacidade. Compare custo antes/depois sob condições iguais. Registre como dependências futuras os perfis ainda sem autorização ou integração. |

## 4. Preserve uma linguagem de criação comum

- **Onde trabalhar** — mantenha Construir, Teste, Arquivos, Lógica, Arte, Efeitos e Depurar à esquerda. A seleção de um objeto nunca elimina essas áreas. Na coluna local, empilhe Cena, Pixels e Animar acima das ferramentas de criação. Mantenha os instrumentos das outras bancadas no mesmo lugar.
- **Como trabalhar** — ícone legível e nome curto escolhem a ferramenta. A faixa horizontal mostra destinos relacionados, opções, variante e alcance. O palco oferece manipulação direta. O inspetor à direita permite precisão sobre os mesmos dados e histórico. A base abriga tempo e transporte. O rodapé comunica unidade, estado, maior risco e revisão. Use hierarquia, contraste, espaçamento e painéis ajustáveis para preservar a área de trabalho.
- **Como adaptar** — parta da intenção mais abrangente e consulte [operação, perfil e receita](../studio_grafico/DIAGNOSTICO_UX_2D_2026-12-13.md#portabilidade). Diferencie ler, editar, simular, salvar, traduzir e executar. Priorize a técnica nativa elegível e depois a melhor adaptação comprovada. Mostre antes/depois, alcance e custo. Exija escolha explícita para perda relevante e permita desfazer. Conserve o original.
- **Quando bloquear** — mantenha o recurso visível no mesmo lugar e desabilite só a ação inviável. Explique console, causa e alternativa por mouse, foco e leitor de tela. Diferencie falta de seleção, SDK ausente, limitação física, orçamento excedido e tradução pendente. Exemplo de dica para Ondular — “Master System · Esta receita ainda não gera ondulação por linha. Você pode visualizar a simulação.” Ofereça essa alternativa apenas onde funcionar.
- **Até onde ir** — aplique a [matriz por console](../studio_grafico/DIAGNOSTICO_UX_2D_2026-12-13.md#consoles). Recorte, pontilhado, luminosidade e mistura de cores têm resultados diferentes. Separe modos SNES 0–7, FastROM e chips como Super FX. O horizonte de 32 bits, incluindo GBA, orienta o desenho 2D. Não antecipe plataformas, chips ou um motor 3D. Preserve efeitos de profundidade compatíveis e o selo Experimental onde faltar integração.
- **Onde implementar** — reutilize `editorStore`, `studioContext`, `surfaceRegistry`, `scenePersistence`, `runtimeLink`, plano de paletas, perfis, adaptadores, compilador e emulação existentes. Cada acesso deve acionar a mesma operação canônica. Evite store paralela, editor concorrente, reescrita geral ou duplicação de regras no frontend.

## 5. Comprove que nenhuma capacidade se perdeu

Antes de cada lote, use o [inventário de contexto](../studio_grafico/INVENTARIO_CONTEXTO_2026-12-11.md), a [tabela de acesso](../studio_grafico/AUDITORIA_ACESSO_CONTROLES_2026-12-11.tsv), o código atual e a versão executável de referência. Os 3.459 registros incluem repetições. As 813 referências em arquivos alterados na auditoria indicam onde começar a revisão. Atualize o recorte pelo diff atual e inclua as funções posteriores.

Para cada comando afetado, registre **ID e vínculo | rota anterior → rota nova | atalho e teclado | condição e motivo | resultado e escopo | desfazer/refazer | persistência | prova no desktop e na ROM quando aplicável**. Classifique como preservado, movido com acesso comprovado, condicionado com motivo, somente prévia ou regressão. Uma função antes operacional que passa a ser apenas prévia ou fica inacessível é regressão. Restaure a capacidade antes de concluir o lote. Preserve formatos, projetos existentes, importação, exportação, atalhos, layouts, validações e recuperação de rascunhos. Não remova um teste ou relaxe uma recusa para obter resultado verde.

1. **Teste técnico.** Rode os testes direcionados antes e depois da correção. Para a entrega de código, execute em série os gates do projeto no ambiente gerenciado. Registre versões, comandos, falhas e correções.

   ```bash
   npm run check:tree
   npm run lint
   npx tsc --noEmit
   npm test
   (cd src-tauri && cargo clippy -- -D warnings)
   (cd src-tauri && cargo test --lib -- --nocapture)
   cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
   ```

   Se tocar host, infraestrutura, compilação, toolchains ou emulação, inclua `npm run host:certify` e a validação real pertinente. Ao alterar dependências ou segurança, inclua `npm run security:audit` e `cargo audit --file src-tauri/Cargo.lock`.
2. **Desktop.** Após cada mudança de comportamento, percorra o fluxo afetado no Tauri. Compare a mesma cena, seleção, escala e tamanho antes/depois. Valide ativação nativa, área clicável, foco e sobreposição. Repita a [matriz de prova](../studio_grafico/DIAGNOSTICO_UX_2D_2026-12-13.md#prova) em 949 × 593, 1366 × 768, 2560 × 1080 e Deck 1280 × 800 a 135%, com temas, zoom, Linux e Windows. Diferencie janela física, display virtual e ambiente não testado.
3. **Autoria até a ROM.** Percorra Construir → Arquivos → Pixels → Animar → Teste → retorno. Nas alterações autorais, mude um valor por vez, salve, reabra, compare dados e código, compile e confira o SHA carregado, core, entradas, quadros e comportamento. Para edições apenas de interface, prove que navegar não altera os dados do jogo. Repita o [Saci do Vento](../03_ROADMAP_MVP.md#portabilidade-saci) em MD, SMS e SNES e a receita Duelo Aurora separadamente quando disponível. Use projetos autorais ou material BYOR autorizado. Não baixe ROMs comerciais.
4. **Uso por pessoas.** Siga o [roteiro de validação humana](../studio_grafico/ROTEIRO_VALIDACAO_HUMANA.md) quando houver participantes. Registre à parte o que continua sem observação humana. Uma execução automatizada mede o comportamento técnico.

## 6. Feche cada lote e continue

Registre **UX e prioridade | causa e arquivos | antes/depois | funções preservadas | testes e ambiente | revisão e evidências | limites | próximo comando**. Diferencie resultado compilado, ROM carregada, efeito observado e avaliação humana. Marque cada prova como passou, falhou, bloqueada ou não executada. Só declare um item concluído quando os critérios correspondentes estiverem comprovados.

Revise o diff, atualize a continuidade no handoff e no Memory Bank sem alterar decisões consolidadas. Faça commits pequenos com arquivos explícitos, siga as regras do repositório para publicar na branch autorizada, reutilize o PR correspondente e confirme o SHA remoto. Preserve caminhos privados, capturas brutas, SDKs e ROMs fora do Git público. Não faça merge, release ou deploy por este pedido.

Prossiga da UX01 às demais tarefas elegíveis sem pedir confirmação entre correções rotineiras. Se faltar uma condição real, indique a ação exata para retomada e o que ainda pode ser feito independentemente. Ao encerrar, apresente uma linha por UX01–UX13 com estado, evidência e pendência. **Critérios inegociáveis — zero edição da instância errada, zero perda silenciosa de dados ou funções e zero ROM antiga apresentada como atual.**

## Registro da execução iniciada em 13/12/2026

### UX01 · P0 · Experimental

Base `1ec04658`, sem alteração de produto desde `003ff092`. No BigLinux do Deck, Full READY, KDE virtual 1366 × 768 (1366 × 740 úteis), o launcher abriu o executável de referência `e16e99301b97cc44ffc6b0e94acd9db6ac9e261741aea276bfcbebf578289ba7`. A primeira tentativa clicou antes da listagem. A repetição aguardou o atlas e registrou F04–07 em cópia simples. A imagem permaneceu, a instância desapareceu, Editar e Ver na cena ficaram desabilitados e Animar e a paleta sumiram. A comparação dos diretórios não encontrou alterações. A série terminou as capturas, com desconexão de XWayland no encerramento do display.

O índice local era perdido na desmontagem e permitia eleger a única instância restante se a escolhida fosse removida. O editor agora guarda a origem em memória no projeto. Arquivos resolve o vínculo atual por diretório, caminho e ID de cena, arquivo, entidade e campo do componente. Uma mudança de vínculo exige nova escolha. A tarefa efetiva da bancada define legenda e destino na pilha existente.

| Comando e rota preservada | Condição, teclado e alcance | Prova |
| --- | --- | --- |
| `explorer-asset-use` → `explorer-edit-asset` → `pixel-task-colors` → `studio-return-origin` | Seleção nativa, Tab e Enter. Voltar a Arquivos recupera a escolha após listar arquivos, com foco no acionador ou pedido de nova escolha. Navegação sem edição de cena, sem passo de desfazer e sem gravação do projeto. | Falha no desktop de referência e no teste antes da correção. Roteiro `workspace` ampliado para três ciclos por uso e conferência da próxima ação. |
| `explorer-open-animate`, `explorer-view-in-scene`, `explorer-open-logic`, Abrir paleta, Ver usos, substituição de atlas | Mesma bancada e teclado. Componente, clipe e paleta da instância válida. Prévia e substituição mantêm confirmação e escopo próprios. | Conferir novamente persistência, desfazer/refazer e controle intacto em `asset-replace` e `journey`. |
| `character-open-duration-code` → `code-return-pose` | Botões de transporte e código preservados. Retorno à ocorrência consome a origem correspondente. O editor C mantém o rascunho e seu histórico. | Repetir `journey`, inclusive entradas inválidas, Esc, 3 → 6 → 4 ticks em o2 e o4 intacta. |
| `workspace-rail-retrofx`, `workspace-rail-debug` | Efeitos e Depurar usam a bancada efetiva na trilha e no retorno por clique e teclado. | Testes da barra. Conferir F12 e F18 no novo binário. |

Recorte inicial do inventário de acesso nos quatro caminhos listados na tabela de 11/12 com mudanças nesta fatia, 69 registros (23 de Arquivos, 10 de Código, 28 de contexto e 8 da barra). A contagem não certifica conservação. Os quatro testes que falharam antes da correção passaram no primeiro lote de 37, incluindo a Timeline. O monitor físico, Windows, a avaliação humana e uma ROM nova não foram verificados nesta etapa.

### Checkpoint de 14/12/2026 · Experimental

Incrementos publicados no [PR 113](https://github.com/Misael-art/retro-dev-studio/pull/113) até `48ae24d283d52c8d6923cfc3046191e06cfe9070`. No SHA acima, o recorte do TSV de 11/12 tem 968 registros em 18 arquivos do diff de produto desde `1ec04658`. A revisão de `ArtStudioPanel` acrescentou 79 referências, chegando a 1047 em 19 arquivos. São referências com repetições, sem equivalência automática com funções aprovadas. Os vínculos abaixo complementam os da UX01 (`7ca62323`). O retorno após listagem assíncrona precisou de ajuste para focar o seletor antes do texto de aviso. O reteste passou em 28 casos.

| UX · prioridade · revisão | Causa, controle, rota anterior → atual e condição | Alcance, teclado, conservação e prova faltante |
| --- | --- | --- |
| UX02 · P0 · `e7cf6a9e`, `2eff9687` | Contagem ambígua. Rodapés e Hardware → mesmas rotas com `sceneHardwareSummary`. `viewport-scene-sprites` e `scene-hardware-summary` separam instâncias, peças no SMS e SNES, pico, camadas e fundos. | Leitura sem escrita ou histórico. Teste SMS com 2 instâncias, 16/64 peças e pico 8/8, revisão vencida sem estimativa. O teste do rodapé MD detectou que faltava a contagem do validador. Foi restaurada, sem alegar medição da SAT. Conferir as janelas nos três destinos. |
| UX03 · P0 · `18dc32d8` | Recusas divergentes. Catálogo de Nós → mesmo botão com motivo de tradução por console. Contrato em `data/nodegraph_authoring/platform_support.json`, consumido por `nodeEngine`, trajetória, `platform_support` e `sms_emitter`. | Tab, Enter e clique condicionados. Ler grafos existentes continua possível. A recusa não cria histórico. Testes TS de quatro nós SMS e caminho com física. Conferir Rust, leitura de projeto importado, modelos e reabertura no desktop. |
| UX04 · P0 · `a4a917e8`, `ad86da75` | Configuração ausente recebia exemplos. Efeitos → simulação explícita, rascunho e `retrofx-save`. `retrofx-tab-wave` permanece visível, com motivo fora de MD. Impacto e Paralaxe do round continuam com o adaptador. | Tab e Enter. Cancelar antes de aplicar não grava. Salvar usa histórico e persistência da cena. Rascunho de sessão em memória por projeto e cena, sem substituir configuração alterada. Testes de nulo, listas vazias, dados, recusa e falha de escrita. Repetir recarga em disco, round e emissão. |
| UX05 · P0 · `61bc820b`, `2eff9687` | Revisão de referências não explicava o custo. Entrega → referências, `delivery-budget`, `delivery-freshness`, `delivery-build`, conferir e exportar. | Botões nativos. Verificações sem edição. Compilar e testar usa o fluxo do app. Erro da revisão e outro console invalidam a conferência mesmo com SHA igual. Testes com 7850/7372 bytes por quadro (106%) e arquivos aprovados. Conferir o artefato no core. |
| UX06 · P1 · `310041bd` | Filtro de perfil ocultava áreas e bloqueava atalhos. `workspace-rail-*` mantém sete áreas por padrão, com setas de rolagem e filtro opcional `workspace-show-all-areas`. Busca → mesmo botão de Fantasma, câmera, colisão, novo mapa, onda ou texto, ou explicação contextual. | Atalhos existentes, Tab, setas, Enter e Esc. Filtro mantém a bancada ativa. Busca não implementa outra edição. Testes de perfis e das seis consultas. Conferir cliques, área útil e restauração de layouts. |
| UX07 · P1 · `310041bd` | Grade inicial podia ser menor que a tela. `tilemap-new-toggle` → formulário original e `tilemap-cover-camera`, com dimensões numéricas e biblioteca nova ou compartilhada. | Botão só amplia os campos. Criar mantém histórico e persistência de mapa. Verificados H40, H32 e arredondamento. Faltam a fase completa, traços, prioridade, materiais e recusa de conversão com vão. PROD10–12 sem promoção. |
| UX08 · P1 · `a324945b` | `viewport-open-animation` e `explorer-open-animate` diferenciam ausência de clipe e reprodução indisponível. Pixels → FPS da prévia e gravação explícita de ms no documento. | Range por setas, aplicar por botão. A gravação conserva o histórico do documento. Ticks e eventos continuam por ocorrência. Conferir importações, cels, caixas, filtros, acabamentos e tempo real após troca de alvo. |
| UX09 · P1 · `a324945b` | `character-add-sound` podia reaproveitar identificador de outro WAV. Mesmo seletor → identificador livre na cena. Mudança de foco durante importação deixa o arquivo na biblioteca original sem criar vínculo. | Tab e Enter, prévia e evento separados. Atualização de entidade usa o histórico existente. Teste de colisão de nomes e eventos por tick. Faltam contato, áudio e HUD em execução e leitura de referências importadas. PROD19 e PROD22 preservados. |
| UX10 · P1 · `bf553bd4` | `CommandHint` estava oculto da tecnologia assistiva. Ponteiro ou foco → descrição associada ao dono, Esc fecha sem apagar descrição anterior. | Sem edição nem histórico. Teste de foco, ponteiro e Esc. Faltam leitor de tela, alternativas ao arraste, contraste, temas e escalas no desktop. |
| UX11 · P1 · `f3b1ba0c` | Seletor → comparar e escolher a gravação. `port-destination` → comparar e `port-save` guarda preferência local em Portar. Compilar MD e SNES explicita os dois destinos. | Cancelar e Esc sem alteração. Troca explícita modifica configuração fora do histórico da cena e invalida a ROM. Luta SMS fixa. Comparação parcial usa perfil, plano atual quando válido e recusas conhecidas. Não calcula o custo final no destino. Conferir assistente, Saci e Duelo Aurora. |
| UX12 · P2 · `29d0d1fe` | `pixel-preview-ghost` → prévia com fases par e ímpar. `pixel-apply-image` condicionado à integração MD do editor. | Prévia sem escrita. Manter original e desfazer do documento. Teste de 128 aberturas complementares por fase, máscara, recorte, outra imagem e bloqueio de camada. Aplicação SMS e SNES sem integração. Não promovida a variante na ROM. Faltam dois usos, movimento, fundos e core. |
| UX13 · P2 · `48ae24d2` | Mapa de scanline → mesmo preditor, casos no limite e uma peça acima para MD H32/H40, SMS e SNES. | Testes de previsão, sem alterar emissores. Faltam pior quadro, mapas e colisões SMS, BG3 e prioridade SNES com custo comparável em jogo. Perfis futuros continuam fora deste lote. |

**UX01 · complemento `b96f5723`.** Em Pixels, as cópias de um atlas comum eram identificadas apenas pelo caminho. Em arte vinculada, a chave podia sobreviver à substituição do PNG. O `PixelEditor` conserva seu próprio histórico e usa a identidade composta de projeto, cena, entidade, arquivo e propriedade. `ArtStudioPanel` revalida o vínculo antes de salvar e novamente ao aplicar o resultado assíncrono. Repita a troca entre as duas instâncias após editar, inclusive ao desfazer a substituição do atlas.

#### Ambiente e limites de prova

Deck, BigLinux, kernel 6.18.63-3-MANJARO, WebKitGTK 2.54.2, Node 24.18.0, npm 11.16.0, Vitest 4.1.12, Rust/Cargo 1.97.0. Recibos de sessão privados do launcher. Um job por vez, reserva de 4 GiB de RAM e 10 GiB em disco. Trip passivo 100 °C e limiar preventivo 90 °C. A carga de desenvolvimento aquecida exige mais 2800 MiB de RAM e 6000 MiB em disco. O Fôlego recusou a preparação local por falta de margem. Durante carga concorrente o alerta do host suspendeu a fila local antes de novas admissões.

Passaram `host:diagnose`, estrutura, formato Rust e os lotes de 37, 28, 124 e 115 casos direcionados, com interseções. O lint e o TypeScript passaram em estados intermediários. O lote de 122 relatou 121 aprovados e a regressão do valor do validador MD. Os números não são cumulativos. Sem nova ROM compilada ou carregada localmente. O único percurso visual local deste registro é a reprodução anterior em KDE virtual. Permanecem abertas a matriz completa das quatro geometrias após a correção, telas físicas, os roteiros com participantes e a prova de edição até a ROM nos três consoles. Nenhuma etapa foi promovida a aceite.

Depois do alívio de carga, o reteste da revisão de código `b96f5723` passou em **168/168** casos em nove arquivos, incluindo a regressão do valor de sprites, a troca explícita de console, o conflito de rascunho de efeitos e o isolamento em Pixels. Passou também `npx tsc --noEmit` com heap limitado. No Deck, a suíte completa `npm test -- --maxWorkers=1` passou em 173 arquivos, 1.647 testes aprovados e 14 ignorados, em 980 s. A repetição local do lint foi adiada por carga concorrente. A capacidade para compilar, rodar os testes Rust e certificar continuou insuficiente. A [CI de 48ae24d2](https://github.com/Misael-art/retro-dev-studio/actions/runs/49205335913) passou em Linux e Windows. No [Desktop E2E Windows](https://github.com/Misael-art/retro-dev-studio/actions/runs/49205335900) passaram o build, os testes básicos MD e SNES, o percurso de gameplay de referência e a jornada que edita a pose, reabre e observa a ROM nas duas salas. Esses resultados antecedem o complemento de isolamento de Pixels.

A etapa `workspace_layout` falhou em `48ae24d2`. O log registrou `missing ) after argument list` nas quatro combinações de sala e janela. A prova separada de cópia e reordenação de atlas vinculado passou. O quarto trecho enviado ao WebDriver por `verifySharedAtlasReturn` continha aspas inválidas no seletor. A análise individual dos quatro scripts reproduziu a falha sintática e passou após a correção `8b8685f9`. Uma simulação da expressão aceitou a instância correta e rejeitou outra instância, foco incorreto, botão desabilitado e bloqueio por ARIA. Conferir a nova execução no PR antes de aceitar o retorno em desktop. O fluxo reinicia a validação desktop por branch quando há novo push.

Retomar com `bash scripts/new-host.sh --run npm run host:diagnose`, medir o host, consultar capacidade e executar em série os gates da seção 5. Quando houver reserva, `bash scripts/open-development.sh --prepare`, depois `bash scripts/open-development.sh`. Registrar a nova identidade e repetir a seção 2 nas duas salas antes de aceitar qualquer dependência. Conferir a evidência de `pose-cadence` nos modos `workspace` e `journey`, o percurso de substituição e a matriz por console. A CI de uma revisão anterior não aprova o código atual.

#### Complemento da comparação de destinos em 14/12/2026

**UX03, UX07, UX11 e UX13 · `f8f059f7` e `8b3de37c`.** A comparação anterior descrevia os dois perfis e examinava apenas parte das restrições no frontend. Agora o seletor de compilação e Portar consultam `validate_scene_draft` sobre a mesma serialização da cena. A opção de prévia aplica em memória as configurações de `update_project_target`. O build geral, o emissor SMS e a prévia chamam a mesma verificação de suporte de grafos resolvidos, trajetórias, planos, prioridade, materiais, encaixes e ondas. O emissor já recusava descontinuidades no piso SMS. A comparação passou a invocar a mesma função e a informar que o vão não seria preservado.

| Controle e acesso | Resultado, histórico e persistência | Prova |
| --- | --- | --- |
| `studio-build-target` → comparar → `port-save`, Cancelar ou Esc | Exibe estimativas de VRAM, bancos, pico e DMA quando há teto, com avisos separados dos bloqueios. Só Trocar console grava. A comparação não substitui a validação da cena no editor. | Teste em App com a mesma serialização e manutenção da bancada. Teste isolado com resposta SNES atrasada após seleção de SMS. |
| Portar → `port-destination` → `port-budget` (Tab e rolagem) | Preferência local mantida. A receita SMSForge mantém o destino de compilação fixo e não usa a projeção do round como orçamento de uma cena comum. | Teste do diálogo do SMSForge. Custo estático da cena não certifica o pior quadro, a paleta emitida ou a ROM. |
| Arquivos → Pixels → Arquivos → Ver na cena → Efeitos → Depurar → Construir | A prova `dee54a55` confere a trilha e o indicador de bancada com a testemunha, compara MD e SMS e cancela por Esc. Espera a mesma revisão, histórico, cena, seleção e console. | Conferir a etapa `workspace_layout` no novo SHA e comparar com o Deck quando houver margem de RAM. |

Passaram 33 casos direcionados, um caso isolado de resposta fora de ordem, TypeScript, sintaxe do roteiro e formato Rust. O primeiro check de formato apontou uma quebra de linha em `editor_validation.rs`, corrigida e verificada. Os testes Rust acrescentados exercitam piso contínuo, vão, destino inválido e igualdade de `project.rds` antes e depois. Conferir o resultado na CI do novo SHA. A prova física, os usos humanos e a comparação de variantes no core continuam em aberto.

**Conservação.** O diff desde `1ec04658` alcançou 1.072 registros de 20 arquivos no inventário de 11/12. Nas 19 superfícies TSX alteradas, o confronto de identificadores literais `data-testid` distintos por arquivo encontrou os 469 anteriores e oito novos. O recorte exclui seletores em consultas e identificadores dinâmicos. Não mede visibilidade, sobreposição nem ativação.

#### UX01 e UX07 · Desktop E2E Windows de `1f0bcc34`

[Execução da branch](https://github.com/Misael-art/retro-dev-studio/actions/runs/49209011699) aprovada. [Execução do PR](https://github.com/Misael-art/retro-dev-studio/actions/runs/49209015384) com falha em `reference_goal`. Nas duas passaram o retorno do atlas, os layouts e a jornada de edição, reabertura e observação da ROM MD nas duas salas. O recibo do PR, artefato `16717195550`, SHA-256 `b7327e372f4c1986ea2f654751c2bb3ee1b8d5a20f94c0e334653e8a84524dc6`, tem quatro registros `shared_atlas_return` aprovados. Janelas medidas em escala 1, salas simples e densa, 1366 × 768 com mouse e 949 × 593 com teclado, três ciclos por ator. A saída para a cena manteve a testemunha e o histórico. Passou também a reordenação de atlas vinculado na execução da branch. O cenário separado `palette_and_atlas` foi omitido nessa execução. Falta a matriz física e a prova com usuários.

O diagnóstico da pintura no PR registrou a célula sem valor, modo Pintar, mapa correto e ponto (261, 595) sobre um Canvas de 436 × 305 na leitura. A captura posterior mostra o Canvas menor, fora do ponto. Em `663da845` o roteiro espera quatro leituras consecutivas do mesmo retângulo desobstruído antes de um único gesto. O prazo de cinco segundos e a verificação da célula, colisão, desfazer e refazer foram mantidos. Simulação do trecho com mudança de tamanho e obstrução passou e a oscilação contínua não foi aceita. Repetir no Windows com os percursos adicionais de contexto e comparação. O resultado de `1f0bcc34` não certifica esses complementos.

No Deck, passaram a estrutura, lint, TypeScript, formato Rust, sintaxe do roteiro e o novo lote completo do frontend com 1.648 aprovados e 14 ignorados em 976,53 s. A interrupção da fila durante o TypeScript não interrompeu o processo gerenciado. O recibo do launcher registrou PASS. A capacidade para o build e os gates Rust locais permaneceu abaixo da reserva de RAM exigida.

#### Provas de ff83fe23 e correção de acesso à arte vinculada

[CI Linux e Windows](https://github.com/Misael-art/retro-dev-studio/actions/runs/49212804638) aprovada, Clippy nos dois destinos, testes Rust de Linux com 1.254 aprovados e 139 ignorados, Windows com 1.240 aprovados e 138 ignorados. A prévia sem escrita e a recusa de piso descontínuo passaram nos dois. [Desktop da branch](https://github.com/Misael-art/retro-dev-studio/actions/runs/49212797691) e [do PR](https://github.com/Misael-art/retro-dev-studio/actions/runs/49212804580) aprovados. Artefato do PR `16718307631`, SHA-256 verificado `07047da589396ae13adb95ccd6c62858b80f4599024973838854a07958c8d85d`.

- **UX01, UX06, UX10 e UX11.** Os quatro relatórios de sala e janela do Windows registram `shared_atlas_return` e `workspace_context_and_target_preview` aprovados. Três ciclos por uso, ativação por ponteiro a 1366 × 768 e Enter a 949 × 593. Ao abrir Efeitos, Depurar e Construir, a seleção e a bancada coincidiram. A comparação de MD e SMS cancelada com Esc conservou console, cena, testemunha, revisão e histórico. Edição da ocorrência, reabertura, ROM, retorno a o2 e reordenação de atlas passaram.
- **UX02, UX03 e UX05.** Passaram as provas de avisos, excedentes, erro, saúde e validação defasada em MD e SNES. A estimativa do destino SMS não executa uma ROM SMS.
- **UX07.** A célula 1001 mudou 0 → 2 → 0 → 2 com as 88 células de colisão preservadas. No quadro 40, o hash da região mudou de `11cc6cc5` para `1bd5bd07`. ROMs carregadas `f0cd516725fcac26f530bef37c6ceda9f7a479bb0284956be999ccd096d53e5c` e `358e2203f155c3740f43dc75c64508bf959c7bdfba5b1c02aba37e3435a58d49`.
- **UX04 e UX07–12.** A matriz padrão não inclui todas as jornadas. [Autoria](https://github.com/Misael-art/retro-dev-studio/actions/runs/49216040874) passou em iluminação e substituição de atlas, traços de terreno e emendas, salto e gravidade, Ondular e HUD. Falhou na comparação dos efeitos indexados. [Autoria avançada](https://github.com/Misael-art/retro-dev-studio/actions/runs/49216043971) passou em contato do anel, som temporizado, flash e painéis flutuantes. Falhou no acesso à água e na revisão visual após a edição avançada. Ambas usaram a opção de comparação visual.

**Revisões seguintes · `f0edeee6` e `6ae9b3ac`.** O controle de arte vinculada havia saído em `6f129d26`. Pixels → `pixel-linked-art` restaura o seletor quando há cópia sem documento vinculado e outro uso elegível. A seleção por ID revalida a cena e muda o foco sem editar. O quadriculado de transparência continua padrão. Na comparação, `pixel-compare-solid` e `pixel-compare-light` usam Tab e Espaço e alternam o fundo em ambas as poses sem alterar documento ou histórico. O roteiro verifica o quadriculado, mantém as cores de fundo uniforme exigidas, abre os ajustes de cor antes da ilha transparente e recolhe a gaveta temporária de Projeto antes de usar as ferramentas. No Deck, os dois casos vermelhos antes da correção passaram com os demais em 67 testes. O recorte literal agora conserva os 469 identificadores e acrescenta 11. Repetir as matrizes `all`, `authoring` e `advanced-authoring` na nova revisão. Não promover validação humana nem paridade das plataformas.

No Deck passaram também `check:tree`, sintaxe do roteiro, TypeScript e lint da revisão de Pixels.

#### UX01 e UX08–12 · Carga de Pixels e provas de e51e0acd

Em `e51e0acd`, passaram [CI](https://github.com/Misael-art/retro-dev-studio/actions/runs/49219908022), [desktop do PR](https://github.com/Misael-art/retro-dev-studio/actions/runs/49219907988), [autoria Windows com comparação visual](https://github.com/Misael-art/retro-dev-studio/actions/runs/49219898897) e, no Deck, 1.649 testes do frontend com 14 ignorados. Artefato de autoria `16721796591`, SHA-256 conferido `ce8614c42b35a3478c1f0e31d47f851ad4f56a6e456a4d3cfd7989039a9b727e`. Foram observados no Mega Drive efeitos indexados, iluminação, substituição de atlas, terreno, emenda, saltos, gravidade, ondulação e HUD. No Fantasma em movimento, Genesis Plus GX, quadros 181 a 220, mudaram os 32 pixels esperados da máscara parcial em dez quadros. Nos outros 30 não houve diferença. A testemunha foi preservada. ROM original `1c7e4ece82f9dd5def3f982c01de62d91c7e92db538f934b67e02c17bf3b98a4` e editada `ed449a55ecb8956124763e90e3d9991406f030178cf8a28024c1b6c86fdb822c`.

Na [autoria avançada](https://github.com/Misael-art/retro-dev-studio/actions/runs/49219903674) passaram água vinculada, gelo, contato do anel, som, flash e painéis flutuantes. A revisão das doze vistas parou na troca de uso da imagem para cenário. No [desktop da branch](https://github.com/Misael-art/retro-dev-studio/actions/runs/49219899010), Comportamentos estava fechado e a altura da timeline não passou na comparação após Enter e seta. Manter esses resultados separados do sucesso do PR.

- `697b048d` · Pixels → uso da imagem, edição, salvar e Ctrl+S. Um teste com resposta retardada demonstrou que Ctrl+S podia enviar um documento vazio enquanto o atlas abria. Outro detectou que a repetição de efeitos em StrictMode deixava a leitura cancelada. Agora a barra, o Canvas e o atalho aguardam a origem, o seletor de arte e a navegação permanecem acessíveis e uma falha permite repetir a leitura. A espera não gera edição, histórico ou persistência. Os dois testes falharam antes e passaram depois entre 69 aprovados no Deck.
- `83575d88` · O roteiro espera os cinco quadros da raposa, exige a segunda pose após as duas trocas nativas, confere a comparação de Fantasma, abre Comportamentos após montar Nós e mede a seta após confirmar o tamanho automático e o foco da timeline. Mantidos os limites de deslocamento. Sintaxe do arquivo e dos quatro trechos injetados aprovada. Repetir os três percursos desktop, verificar o candidato Linux pelo SHA e seguir com o roteiro físico e humano. Continuam as condições da seção 5 para o aceite.

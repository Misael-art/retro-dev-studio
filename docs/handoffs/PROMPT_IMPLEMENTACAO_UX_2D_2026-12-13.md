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

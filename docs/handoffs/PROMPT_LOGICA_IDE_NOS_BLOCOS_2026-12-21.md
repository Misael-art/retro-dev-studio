# Implementar sincronização entre IDE, Nós e Blocos

## Contrato curto

Você é o agente de implementação do RetroDev Studio. Trabalhe autonomamente até implementar, testar, revisar e documentar. Entregue mudanças funcionais no desktop real. Este arquivo descreve trabalho solicitado, ainda sem aceite. Responda com `[Contexto Carregado]` após as leituras obrigatórias e antes de propor alterações.

O autor deve poder começar em qualquer uma das três vistas, editar uma regra e continuar nas outras duas sem perder intenção, seleção, parâmetros, ligações, texto ou histórico. Na divisão Blocos + Nós, cada passo deve estar visualmente alinhado ao nó correspondente. Mostre o sprite afetado no início da regra e a ação no próprio passo e no nó. Quando houver animação, reproduza a cadência efetiva do jogo. Preserve a autoria universal e as ferramentas profissionais de cada alvo. Mantenha Experimental onde faltar prova.

**Escopo separado.** O polimento do Vale dos Ipês está registrado no Memory Bank para outro lote. Use cópias dos modelos como testes. Não altere arte, gameplay, conversor gráfico ou Fighters of Masters para fazer este trabalho passar.

**Partida.** Em 21/12/2026, produto `d0710d0b`, registro `9901ea68`. Confira raiz registrada, HEAD, diferenças locais, remoto, PR e checks atuais. Não restaure essa revisão sobre trabalho posterior. Siga AGENTS.md local e pai, leituras obrigatórias, Fôlego e host-manager. Use o ambiente gerenciado e um job. Diagnostique o host desta sessão. Se não estiver READY, siga o protocolo de reparo antes de editar produto. Não importe resultados de outro host. Consulte o aceite e a arquitetura universal em docs/06_AI_MEMORY_BANK.md e a revisão por alvo em docs/09_AGENT_DEV_MODE.md.

**Método para contexto pequeno.** Leia os documentos obrigatórios por trechos e registre o que leu. Depois mantenha em contexto este contrato, a ficha e somente a etapa ativa. Para extrair uma etapa use, por exemplo, `sed -n '/^## E2 /,/^## E3 /p' docs/handoffs/PROMPT_LOGICA_IDE_NOS_BLOCOS_2026-12-21.md`. Localize símbolos com `rg -n` e abra 40–100 linhas de cada vez. Não despeje logs, arquivos gigantes, base64 ou dumps de grafo no chat. Guarde evidências no diretório privado de sessão do projeto.

Antes de cada etapa reproduza o caso, escreva um teste que falhe pelo motivo esperado, faça a menor mudança integrada, rode o teste e as regressões anteriores e revise o diff. Se o caso já passar, preserve a prova e avance. Não altere expectativas para obter verde. Separe observado, hipótese e não verificado. Se um símbolo mudou, procure o owner em uso e seus chamadores. Não invente APIs, semântica, IDs, tempos ou suporte. Diante de duas tentativas sem progresso, reduza o caso, releia o contrato do owner e investigue a primeira divergência.

**Ficha de retomada.** Mantenha uma ficha de até 15 linhas no runtime de sessão. Registre no handoff existente o caminho e um resumo a cada lote verificável e antes de compactar. Se for retomar, leia a ficha, reconfira HEAD, diff e último teste. Não recomece do zero nem descarte alterações.

~~~text
HEAD / branch / host / READY / reserva Fôlego
Etapa e caso mínimo / objetivo observável
Última prova verde e primeiro erro real / evidência
Owner e símbolos confirmados / arquivos tocados
Invariantes e decisões / hipótese ainda sem prova
Cobertura IDE ↔ Nós ↔ Blocos / MD / SMS / SNES
Próximo comando exato / resultado esperado / bloqueio
~~~

Execute E0 → E4 sem esperar aprovação rotineira. Ao concluir cada etapa, atualize a ficha e siga para a próxima. Se um gate estiver bloqueado, continue trabalho independente seguro e preserve o bloqueio.

## E0 — Mapear o caminho real e congelar a referência

- Consulte docs/handoffs/PROMPT_IMPLEMENTACAO_UX_2D_2026-12-13.md, âncoras `blocos-20261220` e `vale-20261220`. Compare o binário de referência e o launcher atual. Registre versão, SHA e capturas de cada vista antes da mudança.
- Confira em src/components/nodegraph/ os símbolos `LogicViewTabs` e `RegionEditor` em InstanceCodeView.tsx, GameCodeLogic.tsx, LogicAuthoringWorkspace.tsx e NodeGraphEditor.tsx. Na referência, `both` é Blocos + Nós e `split` é Nós + Código. Verifique também como a IDE global chega ao código da instância. Não confunda o editor de arquivos livres com uma região vinculada.
- Use uma cópia de Saci do Vento e outra do Vale, além de uma cena mínima com duas instâncias do mesmo sprite, IDs diferentes e nomes iguais. Rastreie uma regra de andar à direita do gesto até a cena salva, o código emitido e a ROM. Descubra se o emissor do modelo usa a mesma projeção mostrada na IDE.
- Faça uma matriz curta por tipo de evento, condição, ação e alvo. Registre leitura, edição, ida e volta, restrição, emissão e prova em runtime. Comece por Mantém, Apertou agora, Está no chão, Mover e Definir impulso. Enumere a lacuna para o restante do catálogo. Não encerre com o inventário.

**Saída.** Caso mínimo reproduzível, IDs e revisão rastreáveis, falhas anteriores separadas e evidência de referência.

## E1 — Uma edição, três representações

- Confira src/core/nodegraph/{blockRules,ruleSummary,nodeDefinitions}.ts, src/components/nodegraph/{BlockRules,NodeGraphEditor}.tsx e src/core/store/editorStore.ts. Identifique `setGraph`, histórico do grafo, seleção, rascunho de cena e salvamento. Em src/core/ confira codeFocusStore.ts, codeDocument.ts, codeEditApply.ts e ipc/codeDocumentService.ts. No Rust siga src-tauri/src/compiler/code_binding.rs, ast_generator.rs e o emissor ativo.
- Preserve cena e grafo UGDM como modelo autoral das regiões representáveis. Blocos projeta e edita esse grafo. Código volta pela transação e pelo recibo versionado já existentes. Não crie outro store, histórico, motor, parser por regex, arquivo paralelo ou sincronização por polling. Não use rótulo, ordem visual ou linha do C como identidade.
- Vincule projeto, sessão, cena, instância, regra, nó, região e ocorrência quando aplicável. Ao confirmar mudança válida, atualize as outras duas vistas abertas sem precisar trocar de aba, salvar ou recompilar. Invalide projeções antigas. Trate concorrência, eventos em eco, foco e respostas fora de ordem. Uma edição efetiva deve ser desfeita uma única vez, inclusive após trocar de vista. Navegar, selecionar e animar não sujam a cena.
- Em código parcial, inválido ou divergente mantenha o rascunho e a última revisão válida identificados. Preserve o fluxo de aplicar, revisar conflito e recuperar. Recibo obsoleto não escreve. Para C válido fora do subconjunto, respeite o contrato de `code_block` onde suportado, sem execução duplicada. Em Blocos mostre um trecho avançado vinculado e navegável, sem apagar texto ou fingir conversão. Nunca execute C livre para criar uma miniatura.
- Expanda a cobertura estrutural pela semântica real dos nós. Preserve ordem, portas, ramificações, condições, IDs, grupos, referências, escopo de prefab e dados exclusivos. Se uma transformação não tiver inversa segura, ofereça leitura fiel, motivo e salto ao editor adequado. Não descarte ramos nem achate o grafo. Mantenha suporte profissional dos demais alvos.

**Prova.** Exercite IDE→Nós, IDE→Blocos, Nós→IDE, Nós→Blocos, Blocos→IDE e Blocos→Nós. Em cada origem altere +2 para +3 e Mantém para Apertou agora. Confira alvo, sinal, ordem e ligações nas duas saídas, reemissão e execução única. Insira, remova e reordene operações quando suportado. Compare a semântica após ida e volta, desfazer, refazer, salvar e reabrir. Teste troca rápida de cena, duas instâncias iguais, edição pendente, erro de sintaxe, conflito e referência somente leitura. Registre cada célula sem suporte.

## E2 — Divisão Blocos + Nós realmente alinhada

Trabalhe na vista `both`, preservando os outros quatro modos. Use o mesmo vínculo da E1. Faça um arranjo temporário da regra com cabeçalhos, evento, condições e ações na mesma ordem e com o centro de cada par na mesma linha. Meça a maior altura natural do par, incluindo campos expandidos, miniaturas e mensagens. Sincronize rolagem, foco, seleção, destaque e revelação nos dois sentidos sem realimentação. Uma seleção não deve fechar a divisão. Preserve zoom, pan e posições livres ao sair. Alinhar a vista não pode alterar coordenadas salvas, histórico ou ROM.

Garanta divisor ajustável, teclado, foco visível e leitura no Deck. Em espaço estreito ofereça acesso claro aos dois lados e mantenha a correspondência ativa. Para grafos sem correspondência 1:1 mostre a hierarquia e destaque o conjunto relacionado, sem inventar equivalências.

**Prova.** Meça os retângulos reais dos pares por ID, com tolerância proposta de até 2 px CSS entre centros verticais no modo lado a lado estabilizado. Teste 1280×800 e 1920×1080, redimensionamento, rolagem longa, expansão, zoom, seleção inversa, inserção, exclusão, undo e troca de instância. Capture antes/depois com a mesma regra. Compare o grafo salvo antes e depois da navegação.

## E3 — Miniaturas fiéis ao jogo

- Em BlockRules.tsx mostre o sprite afetado no início de cada regra e no passo correspondente. Em `NodeCard` de NodeGraphEditor.tsx repita no evento e nos nós de ação. Exiba a ação efetiva, por exemplo andar à esquerda com orientação correta. Resolva o alvo da operação, que pode diferir do dono da regra. Para múltiplos alvos ou ramos mantenha associações explícitas. Se não houver sprite, não invente um. Se não houver animação aplicável use pose estática. Se faltar um recurso, sinalize o motivo.
- Compartilhe o componente, o resolvedor e a base temporal. Reutilize a leitura de arte do Studio. Confira recorte, transparência, paleta, flips, pivô, escala inteira e nitidez. Preserve conectores, hitboxes da interface, arraste e navegação. Reserve espaço fixo. Não carregue a folha nem gere timers por cartão. Pause o trabalho invisível, limpe recursos na troca de projeto e ofereça pausa e movimento reduzido.
- Inspecione `projectFps`, src/components/artstudio/useSpriteAnimator.ts, `sprite_animations`, `animation_frame_time` e tempos por ocorrência em ast_generator.rs. Compare com o emissor e o runtime de cada alvo. Uma ação Mover pode apenas deslocar, sem trocar o clipe. Resolva o comportamento real, inclusive máquinas de estado específicas. Nunca deduza uma animação pelo nome “andar”.
- Use o relógio lógico do jogo e duração em ticks, incluindo poses repetidas, espera, loop, fim, direção e velocidade. Calcule a pose a partir do tempo acumulado, sem avançar um quadro por repaint. Em emulação vinculada valide identidade da ROM, sessão e estado, pausa e avanço de um quadro. Fora dela reproduza a cadência determinística conhecida, indicando prévia quando o estado depender de input ou runtime não observado. Não anuncie sincronia exata sem medir.

**Prova.** Com relógio controlado compare índice, ocorrência, duração, direção e deslocamento a cada tick por pelo menos dois ciclos. Teste FPS do projeto diferente do clipe, durações desiguais, pausa, retomada, aba oculta, troca de alvo e atualização de arte. Nos três consoles confronte as duas miniaturas com quadros e ticks da ROM da mesma revisão, incluindo uma ação animada e uma estática. Investigue qualquer deriva, mesmo quando o FPS médio coincidir. Meça custo com muitas regras visíveis.

## E4 — Aceite e entrega

1. Amplie os testes existentes, incluindo blockRules.test.ts, codeDocument.test.ts, NodeGraphEditor.authoring.test.tsx e GameCodeLogic.test.tsx. Localize os cenários `blocks-sms`, `code-draft-roundtrip` e `pose-cadence` em scripts/e2e-tauri-build-run.mjs e confirme as plataformas realmente cobertas. Execute os gates vigentes do AGENTS.md em lotes sequenciais, sem ignorar falhas ou alterar expectativas para passar.
2. No Tauri real pelo launcher, percorra criação → edição pelas três origens → salvar/reabrir → Build → ROM → Emulação em MD, SMS e SNES. Relacione SHA do binário, cena, revisão, ROM carregada, núcleo, inputs e quadros. Teste a criação direta do Vale no MD em 256×224 e a troca de alvo preservando a cena. No ensaio independente Saci SMS com X inicial 32 e passo +3, após oito atualizações exija X=56 em Mantém e X=35 em Apertou agora. Provoque falha controlada numa cópia, confirme recuperação da ROM anterior pelo hash, corrija e compile novamente.
3. Verifique que ferramentas avançadas, recursos exclusivos, rascunhos e dados de outros alvos sobreviveram. Registre o que foi observado em editor, arquivo, compilador e emulador separadamente. Na base havia falhas em sonicLogicGraphs.test.ts e na auditoria de dependências. Reconfirme antes de classificá-las como anteriores.
4. Atualize o Memory Bank e o handoff vigente com SHA, comandos, capturas comparáveis, matriz das seis direções, medições por alvo, falhas, limites e próximo comando. Revise arquivos explícitos e siga a política Git da coleção. Não publique ROMs ou dados privados. Entregue em português o que funciona, como reproduzir e o que permanece Experimental. Não declare paridade total se uma direção, um tipo de lógica ou um alvo ficou sem prova.

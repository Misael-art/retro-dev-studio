# Autoria universal por Nós · Do projeto vazio ao jogo de luta

**Plano de implementação · 19/12/2026 · Experimental · Diagnóstico em `81f42081` · Diretriz ampliada a partir de `be13567f`**

<a id="arquitetura-universal"></a>

## Premissa obrigatória em todos os lotes e plataformas

Aplicar a [arquitetura universal do Studio](../06_AI_MEMORY_BANK.md#arquitetura-universal) a Mega Drive, Master System, Super Nintendo e todos os consoles futuros. **Uma pessoa aprende a criar no Studio uma vez e pode explorar o que cada console faz melhor.** O Master System é o primeiro destino de prova desta sequência. A V005 orienta os testes. As regras e ferramentas devem servir a outros projetos e gêneros.

Cada lote tem uma parte comum e uma parte por destino. Na primeira, definir o que o autor quer fazer, os dados editáveis e o resultado esperado. Na segunda, escolher as técnicas que entregam a melhor qualidade dentro dos orçamentos do modo selecionado. Registrar os custos medidos e as alternativas consideradas. Uma limitação de um console não restringe o catálogo ou a execução dos demais.

### Como decidir o que oferecer

| Situação da operação no modo escolhido | Ação do Studio | Prova para a entrega |
|---|---|---|
| Nativa | Expor controles básicos e avançados. Usar os recursos do perfil e gerar a operação no emissor correspondente | Observar a edição na ROM e medir o custo com a cena em uso |
| Adaptável | Mostrar prévia, custo e diferenças. Aplicar a alternativa somente após escolha do autor, preservando o original | Comparar antes e depois, cancelar, aplicar, desfazer e voltar ao destino de origem |
| Incompatível com o hardware | Manter a ferramenta visível com o limite explicado. Bloquear a combinação inválida e mostrar alternativas disponíveis | Exercitar o limite, o excesso e a indicação do objeto ou quadro responsável |
| Integração pendente ou apenas prévia | Sinalizar Experimental e indicar a etapa que falta. Conservar os dados e impedir que uma operação omitida resulte em sucesso | Confirmar o diagnóstico no catálogo, na edição, após reabrir e ao compilar |

Registrar a maturidade separadamente. Um recurso nativo do hardware pode continuar Experimental no Studio. Uma adaptação validada em um modo não vale automaticamente nos outros. A visualização do código continua opcional.

### Aplicação aos consoles

As linhas abaixo orientam o projeto e as medições. Para saber o que já funciona, consultar a [matriz de cobertura](../03_ROADMAP_MVP.md#portabilidade-saci) e as evidências da revisão em uso.

| Destino | O que explorar na bancada comum | Onde integrar e o que medir |
|---|---|---|
| Mega Drive | Planos A/B, Window, prioridade, rolagem por linhas e colunas, efeitos de paleta e áudio FM/PSG | [Perfil MD](../../src-tauri/src/hardware/md_profile.rs) e [emissor SGDK](../../src-tauri/src/compiler/sgdk_emitter.rs). Medir VRAM, DMA, sprites por linha e tempo de quadro por modo |
| Super Nintendo | Camadas e paletas por modo, composição de sprites, janelas, mistura de cores, efeitos por linha e áudio SPC | [Perfil SNES](../../src-tauri/src/hardware/snes_profile.rs) e [emissor PVSnesLib](../../src-tauri/src/compiler/snes_emitter.rs). Medir VRAM, OAM, DMA/HDMA, memória de áudio e tempo de quadro |
| Master System | Composição de fundo e sprites, prioridade de tiles, paletas, faixas de rolagem viáveis, bancos de cartucho e áudio PSG | [Perfil SMS](../../src-tauri/src/hardware/sms_profile.rs) e [emissor SDCC/devkitSMS](../../src-tauri/src/compiler/sms_emitter.rs). Medir padrões residentes, peças por linha, transferências e cadência |
| Futuro console | Inventariar modos, controles, capacidades próprias e limites antes de escolher uma representação. Expor seus diferenciais nas bancadas comuns | Seguir o [roteiro de integração](../03_ROADMAP_MVP.md#integracao-de-plataformas). Fixar orçamentos e provas próprios, com uma jornada compartilhada e uma especialização exclusiva |

**Exemplo prático.** O autor liga “acertou” a “retirar vida” e “destacar o rival”. O dano deve conservar o valor e o instante definidos pela regra. O destaque pode usar uma técnica de cor própria do modo ou uma troca de paleta. Se a troca também afetar outro objeto, mostrar quais usos serão atingidos e oferecer uma alternativa reversível. Se faltar tradução segura, indicar o nó e interromper a emissão. Voltar ao primeiro alvo deve recuperar o efeito e os ajustes originais.

### Responsabilidade por grupo de lotes

| Lotes | Comum ao editor | Verificação por destino |
|---|---|---|
| N00–N01 | Mesmo caso inicial, catálogo, vínculos e diagnósticos | Confrontar disponibilidade com tradutor real, inclusive condições implícitas. Recusar alvo desconhecido |
| N02–N03 | Regras, tipos, tempo, escopos, busca, ajuda e reutilização | Verificar precisão, custos e unidades. Preservar o sentido de ticks e segundos ao mudar de padrão de vídeo |
| N04–N06 | Arte fonte, poses, caixas, comandos, combate e histórico | Planejar cores, peças, orientação e controles pelo perfil. Repetir o teste de dano em cada destino que declare suporte |
| N07–N08 | Fluxo de telas, composição, câmera e HUD | Escolher planos, prioridades, estratégia de transferência e bancos por modo. Testar a cena mais exigente e uma opção exclusiva |
| N09–N11 | Repertório, IA, narrativa, eventos e vínculos de áudio | Medir limites de simultaneidade, canais e sincronismo. Preservar regras e prever adaptações explícitas para recursos de apresentação |
| N12–N14 | Rastreabilidade, manutenção e reprodução das jornadas | Vincular cada resultado à ROM, modo, core e revisão corretos. Usar a cadência e os limites aprovados para cada alvo |

**Regra de aceite por lote.** Registrar operação, intenção comum, alvo e modo, técnica escolhida, custo, suporte, evidência e lacuna. Para os alvos afetados, testar a ida e volta com a mesma fonte, uma especialização do hardware e uma recusa. Conferir histórico e referências após salvar e reabrir. A implementação pode avançar por destino conforme o roadmap. Uma plataforma pendente não recebe aceite por analogia.

## Primeira aplicação no Master System

**Objetivo de produto.** Uma pessoa escolhe **Novo → Master System → Vazio**, desenha ou importa seus recursos, constrói as regras em **Lógica**, monta as cenas e publica uma ROM pelo Studio. Ela consegue localizar e alterar qualquer regra do jogo, testar a mudança e revertê-la sem digitar código. A V005 de Master of Fighters é a referência privada para avaliar a cobertura da engine. Os exemplos públicos usam dois atores originais.

Este plano detalha a [autoria SMS no roadmap](../03_ROADMAP_MVP.md#autoria-sms-nos) e a [organização da lógica](PLANO_AUTO_ORGANIZACAO_LOGICA_ENGINE_2026-11-08.md). Mantém o [aceite por plataforma](../06_AI_MEMORY_BANK.md#aceite-atual-md-sms), os registros posteriores e a fila UX em vigor. Os lotes são propostas. A implementação e o aceite de cada um continuam pendentes.

## O que conta como autoria sem código

- A pessoa pode escrever nomes e diálogos, escolher arquivos, desenhar, ligar portas, gravar uma sequência de controle, ajustar caixas e digitar valores com unidades. Toda expressão, condição, repetição e transição tem edição visual. O projeto reabre sem intervenção em C, JSON, terminal, símbolos do linker ou opções do compilador.
- A lógica de jogo reside nos grafos e nos dados aos quais eles se referem. Arte, mapa, paleta, áudio e poses continuam nas bancadas comuns. Selecionar uma ação abre o recurso vinculado e voltar recupera a regra, a seleção e o zoom. O código gerado serve à inspeção opcional.
- A engine pode gerar C, tabelas e chamadas a rotinas genéricas. O teste parte de uma pasta nova, sem template de luta, overlay, projeto SMSForge, fontes do doador, ROM incorporada, macros próprias do jogo ou edição de arquivos gerados. O caminho de criação deve funcionar com `SMSFORGE_ROOT` ausente.
- A referência autoriza medir o alcance do produto. Manter fora do Git público os projetos pessoais, históricos de entrada, capturas, ROMs e recursos de terceiros. Usar recursos próprios ou autorizados. Sem material disponível, registrar o item de fidelidade pendente e continuar os testes sintéticos.
- **Critério decisivo** — abrir a regra do golpe, trocar o dano de 12 para 8, salvar, reabrir e reproduzir a mesma entrada. A vida inicial de 100 deve cair para 88 na primeira ROM e para 92 na segunda. Desfazer durante a edição e testar refazer. Após uma nova abertura, restaurar o valor pelo histórico persistido, se disponível, ou por uma revisão salva no Studio. Confirmar 88 de novo.

## Por que começar pelo compilador

Na revisão base, o [simulador local](../../src/core/nodegraph/nodeEngine.ts) avalia uma atribuição de vida e percorre uma troca de cena. O [emissor SMS](../../src-tauri/src/compiler/sms_emitter.rs) recusa `SetVar` e comparações gerais. A [conversão em operações](../../src-tauri/src/compiler/ast_generator.rs) pode seguir para o próximo nó quando falta a tradução de `load_scene`. O evento **Ao iniciar** também introduz uma guarda interna com comparação e escrita de variável. A tabela de recusas, isoladamente, não detecta todos esses casos.

O emissor já contempla movimento simples, botões de dois controles, velocidade literal, chão contínuo, sobreposição e ocultação. A montagem de sprites ainda seleciona ciclos embutidos do Saci e do redemoinho. O [adaptador de luta G6e](../../src-tauri/src/compiler/smsforge/fighting.rs) liga seis parâmetros a outra receita. Compilar fontes externas, editar esses parâmetros e executar uma luta autoral são três provas independentes.

<a id="fila"></a>
## Sequência de entrega

Cada linha produz um incremento verificável. Trabalhar na ordem abaixo. A coluna de dependências indica o que precisa estar comprovado para aceitar o lote. Um bloqueio da referência privada permite avançar nas provas sintéticas, mantendo a linha de paridade em aberto.

| Lote | Depende de | Resultado observável | Prova mínima |
|---|---|---|---|
| N00 | — | Referência e projeto vazio identificados | Novo, salvar, fechar, reabrir, comparar cena e registrar lacunas |
| N01 | N00 | O editor explica o que chega à ROM | Nenhuma ação alcançável desaparece silenciosamente |
| N02 | N01 | Estado, tempo e condições editáveis | Inicializar uma vez, contar, comparar, pausar e reiniciar |
| N03 | N01–02 | Regras encontráveis e reutilizáveis | Dois atores usam a mesma regra com parâmetros independentes |
| N04 | N01 | Arte e arena próprias | Editar um pixel e uma pose, observar a mudança na ROM |
| N05 | N02–04 | Controle e movimento de dois atores | Troca de lados, caminhada, pulo, bloqueio e bordas |
| N06 | N02–05 | Primeiro duelo completo | Teste de dano, guarda, fim e reinício sem código |
| N07 | N02–04, N06 | Várias cenas, interface e escolhas | Título → seleção → luta → resultado → retorno |
| N08 | N04, N07 | Bancos e composição em escala | Trocar de cena e pose através de bancos sem corromper o HUD |
| N09 | N02–03, N06, N08 | Repertório, IA e modos de jogo | Mesmo comando humano ou da CPU passa pelas mesmas regras |
| N10 | N02, N07–09 | Campanha, diálogos e sequências | Vitória, recompensa única, retorno, cancelamento e derrota |
| N11 | N07–10 | Música, efeitos e apresentação | Capturar início, interrupção, troca, silêncio e retorno |
| N12 | N01–11 | Diagnóstico por regra e desempenho | Localizar divergência por quadro e medir a ROM final |
| N13 | N00–12 | Reconstrução privada a partir do vazio | Matriz de jornadas completa com evidências vinculadas à revisão |
| N14 | N13 | Aceite independente | Outra pessoa cria, encontra, altera, restaura e recompila |

**Marcos.** Até N03, a regra é confiável e encontrável. Até N06, existe um duelo pequeno autoral. Até N11, existe um jogo de teste com todas as famílias de ferramentas. N12–14 avaliam escala, fidelidade e manutenção humana. Cada marco continua Experimental até seu próprio aceite. Medir custo e reversibilidade desde N01.

## Onde implementar

| Responsabilidade | Componentes existentes | Contrato a preservar |
|---|---|---|
| Projeto e cena | [project_mgr](../../src-tauri/src/core/project_mgr.rs), [UGDM](../../src-tauri/src/ugdm/components.rs), [scenePersistence](../../src/core/scenePersistence.ts), [sceneHistory](../../src/core/sceneHistory.ts) | Identidades estáveis, referências relativas, versões legíveis, gravação recuperável e histórico compartilhado |
| Autoria | [NodeGraphEditor](../../src/components/nodegraph/NodeGraphEditor.tsx), [catálogo](../../src/core/nodegraph/nodeCatalog.ts), [comportamentos](../../src/core/nodegraph/behaviorLibrary.ts), [resumo](../../src/core/nodegraph/ruleSummary.ts), [contexto](../../src/core/studioContext.ts) | Um único grafo por definição, vínculos por instância, seleção e histórico do editor existente |
| Validação e tradução | [restrições](../../data/nodegraph_authoring/platform_support.json), [validador Rust](../../src-tauri/src/compiler/platform_support.rs), [AST](../../src-tauri/src/compiler/ast_generator.rs), [emissor SMS](../../src-tauri/src/compiler/sms_emitter.rs) | Verificar UGDM, portas, referências, parâmetros e operações implícitas antes do SDCC |
| Arte e orçamento | [palettePlan](../../src/core/palettePlan.ts), [perfil SMS](../../src-tauri/src/hardware/sms_profile.rs), [cor](../../src-tauri/src/hardware/sms_color.rs), [arte](../../src-tauri/src/hardware/sms_art.rs) | Dados comuns no projeto e limites do alvo na validação, conversão e prévia |
| Build e execução | [orquestrador](../../src-tauri/src/compiler/build_orch.rs), [toolchain SMS](../../src-tauri/src/compiler/sms_toolchain.rs), [proveniência](../../src-tauri/src/compiler/build_provenance.rs), [runtimeLink](../../src/core/runtimeLink.ts) | Caminho único até SDCC, devkitSMS, makesms e core interno. Separar geração, execução e observação |

Estender esses responsáveis em pequenos incrementos. Preservar o editor universal, o `editorStore`, o eixo de navegação global à esquerda, a faixa de contexto superior e as bancadas ajustáveis. Novas propriedades persistidas exigem versão, valor padrão seguro, migração testada em cópia e recusa explicada de versão incompatível. Criar índices derivados reconstruíveis, sem outra base editável de regras. Manter o importador S4 independente desta jornada.

### Contratos que passam de um lote ao seguinte

| Dado | O que a pessoa edita | Regra de implementação |
|---|---|---|
| Definição de comportamento | Nome, finalidade, entradas, saídas e valores sugeridos | Grafo versionado em `graphs/` do projeto. Manter IDs de portas e nós ao renomear, validar usos ao substituir ou remover |
| Instância | Ator, controle, rival, recursos e ajustes locais | Vínculos tipados por instância. Recompilar usos afetados sem compartilhar variáveis mutáveis entre atores |
| Movimento de luta | Comando, estado permitido, poses, contato, custo e consequência | Compor nós e referências a ocorrências de animação. Uma regra compartilhada recebe dados por golpe. Não duplicar temporização em tabelas que a pessoa precise sincronizar |
| Fluxo de telas | Cena inicial, evento, condição, destino, retorno e valores transferidos | Referências por identidade. Compilar só destinos resolvidos e validar o conjunto ao renomear, excluir ou mover cenas |
| Revisão e recuperação | Salvar, comparar, restaurar, desfazer e refazer | Integrar aos históricos e à persistência existentes. Conservar a revisão anterior até confirmar a escrita do conjunto. Testar falha entre salvar um grafo e a cena que o referencia |

**Exemplo de leitura no editor.** Ao procurar “dano”, a pessoa encontra “Arena → Lutador 2 → Golpe curto → Acerto”. O resumo mostra “Quando o golpe toca o rival, se a guarda permitir, retirar 12 pontos de vida uma vez”. O cartão abre a caixa no quadro ativo. A alternativa de defesa aponta para reação e recuperação. O inspetor mostra onde o valor é usado, qual instância será alterada e como reproduzir o acerto. Voltar ao grafo conserva a seleção.

<a id="inicio"></a>
## N00 a N03 · Construir e entender uma regra

<a id="execucao-n00-n01"></a>
### Avanço de 20/12/2026 · SMS vazio até a ROM · Experimental

Em `5d8f0334`, o caso de N00 antes recusado em `sprite.asset` gerou uma ROM autoral de 32 KiB após reabrir a cena. O Genesis Plus GX mostrou a diagonal. Verificar a contagem dos 32 pontos na captura após a revisão `46e6684b`. Para a próxima prova, usar o [procedimento de N04](#arte) e a escolha por ator de N05. Registrar no [handoff](../handoffs/PROMPT_IMPLEMENTACAO_UX_2D_2026-12-13.md#nos-n00-n01) a diferença entre prévia, emissão e observação. Continuam exigidos os testes de saída de cada lote.

A tabela abaixo preserva o diagnóstico anterior.

### Execução de 20/12/2026 · Experimental

| Prova | Resultado observado | Próximo critério |
|---|---|---|
| N00 · Vazio, Tauri Linux em `566fbf1e` | SMS sem SMSForge. Cena inicial reaberta. Em Pixels, diagonal de 32 pixels em 32 × 32. Após criar o sprite, salvar e reabrir, persistiram a arte e os seis nós com quatro ligações de movimento para esquerda e direita. **Testar projeto** parou em `main → novo_sprite → sprite.asset` sem gerar ROM | N04 deve converter a folha autoral no [emissor SMS](../../src-tauri/src/compiler/sms_emitter.rs) e medir padrões, peças e paleta. A recusa reproduzível fecha o caso vazio de diagnóstico |
| N01 · Controle positivo e negativo no mesmo Tauri | Saci criado pelo assistente, compilado por SDCC e exibido pelo Genesis Plus GX. Com `load_scene` antes de mover, a nova tentativa apontou `saci → door → load_scene`. A aba Lógica continuou aberta com aviso e a sessão anterior foi preservada | Conferir a mensagem explícita de ROM anterior sem seleção no próximo executável. Manter o caso negativo quando o suporte mudar |
| N02 · Contador | Em **Lógica → Contador**, escolher **A cada atualização (+1)**, início e limite. A prévia isolada permite avançar, pausar, retomar e reiniciar antes de aplicar. A opção manual preserva projetos anteriores. O teste local usa dois donos, muda P2, serializa, conta três vezes, pausa duas, retoma e reinicia | Testar a mesma regra em cada emissor. O SMS continua com recusa explícita. Faltam escopo de partida, temporizadores, transições e prova da posição na ROM |
| N03 · Localização | Buscar pela combinação de ator, grupo, nome, sinônimo ou parâmetro. Em **Lido em** ou **Alterado em**, abrir a ocorrência do contador na cena ativa | Conferir no desktop com grupos recolhidos e atores de IDs de nós iguais. Faltam referências entre cenas, parâmetros de definição compartilhada e prova completa de desfazer e reabrir |

Consultar [evidências por revisão e pendências](../handoffs/PROMPT_IMPLEMENTACAO_UX_2D_2026-12-13.md#nos-n00-n01). A prévia local não confere suporte de ROM. N04–N14 mantêm seus critérios abaixo.

### Execução de 19/12/2026 · N00 e N01 em andamento

**Segundo incremento · `d8c21cda`.** O [contrato compartilhado](../../data/nodegraph_authoring/platform_support.json) registra as 146 portas das 59 definições atuais. Uma nova plataforma deve classificar as operações e validar no seu emissor quais portas consome. Ligações de movimento, câmera ou rolagem marcadas como prévia não podem chegar à ROM como literais ignorando o fio. A mesma variável pode alimentar duas entradas. Uma entrada de valor só aceita uma fonte. Ações de uma etapa ordenada continuam permitidas.

A [matriz local](../../src/core/nodegraph/nodeEngine.test.ts) cruza nove regras seguidas por deslocamento com três plataformas. O teste distingue recusa de tradução e recurso ausente. Um caso sem erro de tradução ainda precisa da geração e da observação no console correspondente. No SMS, as folhas embutidas têm identidade própria. Renomear um ator não deve trocar a arte. Para N04, converter a recusa de uma folha autoral em prova positiva só depois de observar o pixel modificado na ROM. Para N02, a prévia já verifica reuso de operandos, divisão inteira em direção a zero e diagnóstico da entrada `b`. Continuam pendentes escopos, ciclos de atualização e execução equivalente no alvo.

A revisão `c4b5e864` inicia a implementação sobre `e4854c21`. O [registro de continuidade](../handoffs/PROMPT_IMPLEMENTACAO_UX_2D_2026-12-13.md#nos-n00-n01) separa a prova no executável anterior dos testes do código novo.

| Verificação | Resultado ou critério de retomada |
|---|---|
| N00 · Início vazio | No Tauri Linux de referência, o assistente criou uma cena SMS vazia a 256 × 192 e 60 Hz, sem depender do SMSForge. A orientação antiga apontava para uma árvore recolhida. O novo roteiro de desktop exige criar, fechar e reabrir em cada alvo e conferir a cena em disco. |
| N01 · Contrato | O [contrato de tradução](../../data/nodegraph_authoring/platform_support.json) distingue a recusa com motivo (`nodes`) da autorização para continuar as verificações (`conditional`). A soma deve cobrir cada definição uma vez por alvo. Uma combinação desconhecida bloqueia a geração. A lista condicional inclui operações sujeitas a parâmetros, perfis e validação posterior. Nenhuma entrada comprova execução na ROM. |
| N01 · Edição | Conferir o motivo no catálogo e no cartão, o foco de **Ir à regra**, a proteção do original quando a leitura seria parcial e a recusa de comportamentos que expandem para operações indisponíveis. Em uma primeira imagem no SMS, verificar os dois ramos do movimento horizontal. A receita fixa do Duelo Aurora continua separada. |
| N01 · Tradução | Conferir no compilador a recusa de ação sem tradução, ligação perdida, saída de execução ambígua e controle de início indisponível. Testar uma ROM boa seguida da falha. Permanecem abertas a verificação exaustiva das portas, das configurações e das operações geradas e a prova no emulador. |

**Ensaio sintético comum.** Usar dois atores originais de 16 × 16, Lua e Sol, sobre um fundo com marcas a cada 8 pixels. A origem é o canto superior esquerdo. No SMS, começar em (48, 128) e (176, 128), sem gravidade. Cada ator tem 100 de vida, pose de repouso, estado livre e contador zero. O quadro 0 é a primeira apresentação estável após a carga. Nos quadros 1 a 4, manter direita em P1 e esquerda em P2, dois pixels por atualização. Esperar X igual a 56 e 168 no quadro 4. Soltar P1, manter P2 por mais dois quadros e esperar 56 e 164 no quadro 6. Soltar ambos no quadro 7. Conservar Y e vida. O contador de movimento de cada ator deve marcar 4 e 6, respectivamente, quando N02 for integrado. A pose de caminhada só deve aparecer durante o deslocamento quando N04 e N05 estiverem integrados. Este é um resultado esperado para o teste. Registrar separadamente as observações reais por alvo e a cadência do modo selecionado.

### N00 · Fixar os testes antes de editar o produto

1. Identificar SHA do Studio, binário Tauri, lock da toolchain, perfil de vídeo, core e SHA-256 do cartucho de referência. Distinguir a versão oficial de mixagens, pilotos e recompilações. Registrar separadamente observação no emulador, especificação, defeito conhecido e hipótese.
2. No Tauri, criar um SMS vazio em pasta de teste. Registrar a cena inicial, adicionar um objeto, desenhar, ligar uma ação de movimento, salvar, reabrir e pedir **Testar projeto**. Anotar cada bloqueio com o controle e o estado anterior. Preservar projetos do usuário.
3. Repetir os testes de controle no Saci e no Duelo Aurora em cópias, identificar quem gera cada ROM e verificar as ferramentas disponíveis. Inventariar todas as telas, caminhos, ações, animações, sons e condições de saída da referência em uma matriz privada.
4. Fixar dois atores originais, um fundo com marcadores e entradas reproduzíveis. Registrar posição, vida, pose, estado, contador e quadro de apresentação esperados. Conservar um caso negativo por família de recurso. Se o projeto vazio falhar, N00 termina com a reprodução e o responsável identificados.

### N01 · Impedir sucesso enganoso

- Cruzar definições de nós, catálogo, comportamentos compostos, importação, validação local, AST e emissor. Classificar por alvo e configuração em **executável**, **condicional**, **somente prévia** ou **incompatível**. Distinguir alvo, integração pendente, recurso ausente e excesso de orçamento.
- Cobrir cada tipo de nó e cada operação gerada com decisão explícita. Separar anotações visuais, nós de dados e operações intencionalmente sem efeito de uma tradução ausente. Rejeitar ação desconhecida, ligação perdida e expansão parcial com caminho cena → entidade → grafo → nó → campo. Manter projetos antigos editáveis.
- Antes da tradução completa, bloquear `load_scene`, `var_set`, comparações, sequências e dependências implícitas incompatíveis. Não autorizar um grafo só porque não consta na tabela de recusas. Uma falha de geração deve impedir o uso automático da última ROM como resultado novo.
- Mostrar o motivo no catálogo, no cartão e na lista de problemas, com foco por teclado e ação **Ir à regra**. Manter ferramentas visíveis. Distinguir **Simulação local**, **Gerado** e **Observado na ROM**.

**Teste de saída.** Executar grafos mínimos de movimento, variável, posição, animação com recurso válido e ausente, troca de cena, sequência com ações, golpe, música e efeito sonoro. Acrescentar **Ao iniciar → mover** e **ação sem tradução → mover**. Um ramo descartado, uma recusa sem origem ou uma ROM antiga exibida como nova reprova o lote. Ao liberar cada operação posterior, converter o teste negativo correspondente em prova positiva e manter o caso inválido.

### N02 · Estado, tempo e fluxo

- Estender os nós existentes de variável, matemática, comparação, condição, temporizador, estado e transição. Oferecer seletores de escopo **partida**, **cena** e **instância**, tipos, valor inicial, unidade, limites e política de reinício. Resolver nomes por identificador. Impedir leitura sem definição, escrita em tipo incompatível, divisão por zero e ciclos ilimitados.
- Definir aritmética inteira, arredondamento, saturação ou erro por campo e custo de memória. Gerar armazenamento estático dimensionado. **Ao iniciar** roda uma vez por escopo. Separar atualização lógica, quadro de vídeo, pausa de impacto e pausa do menu. Usar a mesma semântica na prévia determinística e no alvo.
- Definir uma ordem estável para eventos simultâneos, prioridade de transições e efeitos de entrada e saída. Expor no inspetor a regra que ganhou e a razão. Sequências usam esperas limitadas, cancelamento e reinício explícitos.

**Teste de saída.** Criar um contador por ator. Alterar só P2. Contar três atualizações, congelar por duas, retomar, testar o limite e reiniciar duas vezes. Exibir o resultado na ROM por uma mudança de posição observável até o HUD existir. Conferir no emulador que a inicialização não se repete por quadro.

### N03 · Localização e manutenção desde o primeiro grafo

- Oferecer a árvore **Jogo → Cena → Objeto → Comportamento → Regra** com filtros por participante, evento, recurso, variável, estado, problema e alvo. A busca por nome ou sinônimo abre o uso exato, expande o grupo e centraliza o cartão. **Usado por**, **Lido em** e **Alterado em** atravessam cenas, prefabs e instâncias.
- Reusar o resumo **Quando → Se → Fazer → Senão**. Abrir o grafo completo para ramos complexos, com o mesmo identificador de origem. Cada nó oferece nome em português, frase curta, portas tipadas, unidade, intervalo, exemplo visual, valor atual quando observado e motivo de indisponibilidade. Distinguir “pressionou”, “mantém” e “soltou”.
- Separar **Agrupar** (organização visual) de **Reutilizar comportamento** (definição compartilhada com entradas, parâmetros, resultados e vínculos). Expor **Editar definição**, **Alterar só esta instância** e **Tornar independente**, com lista prévia de afetados. Evitar expansão recursiva e cópias silenciosas.
- Conservar comentários, títulos, grupos recolhíveis, alinhamento, nós fixados, zoom, histórico e navegação de volta. Organizar automaticamente deve preservar ligações, ordem de prioridade e comportamento. Renomear atualiza usos. Excluir oferece substituir, cancelar ou sinalizar referências quebradas antes de salvar.

**Teste de saída.** Criar a regra “Perder vida” uma vez e usá-la em P1 e P2. Localizar a partir da variável, alterar um parâmetro local, alterar a definição compartilhada, desfazer, reabrir e confirmar os dois usos. Trocar de tema e de bancada sem perder a seleção. Comparar o programa gerado antes e depois de reorganizar apenas a vista.

## N04 a N06 · Primeiro duelo autoral

<a id="arte"></a>
### N04 · Primeira integração de Pixels · 20/12/2026 · Experimental

1. Em **Pixels**, desenhe e salve uma folha de sprite. A imagem mantém o documento editável associado. Em **Cena → Sprite Inicial**, o Studio consulta o mesmo catálogo que a biblioteca. O vínculo, o tamanho de cada quadro e a duração das ocorrências vêm do documento quando disponível. Uma folha de 32 × 32 com dois quadros lado a lado gera um objeto de 32 × 32, mesmo que o PNG tenha 64 × 32.
2. No Master System, abra **Paleta do recurso → Cores na ROM**. Compare as amostras e confira se dois tons passam a ter a mesma cor. Para aceitar a conversão, escolha **Salvar com PNG em RGB222**. A alteração afeta a imagem compartilhada. O documento continua com as cores originais. O salvamento comum volta a gerar o PNG com essas cores. O emissor recusa cores fora da grade de 0, 85, 170 e 255 e transparência parcial.
3. Teste com uma sequência horizontal por folha, posições distintas e um limite de 15 cores opacas no total. O índice 0 permanece transparente. Quando a cena define a paleta, confira se PAL0 contém os tons usados. Sem paletas declaradas e sem modelos embutidos, o emissor reúne as cores usadas na cena. Os quadros reutilizam pares de padrões iguais e ignoram peças totalmente transparentes. A verificação por linha usa a posição inicial e considera a pose mais exigente de cada objeto. Uma colisão de orçamento durante o movimento ainda precisa de observação no emulador.
4. Para o ensaio negativo, coloque nove peças visíveis na mesma linha. Confira o objeto, o quadro e a linha indicados. Mova o objeto excedente na vertical, recompile e compare com a tentativa recusada. Verifique a permanência do pixel e da duração ao reabrir a cena.

Esta primeira integração não cobre troca de clipe por Nó, pivôs arbitrários, caixas, espelhamento, vínculos de pose ou eventos de quadro. O orçamento de 256 padrões residentes é uma escolha do emissor atual. A arte do round externo continua sob a receita SMSForge. Conferir as [provas por revisão](../handoffs/PROMPT_IMPLEMENTACAO_UX_2D_2026-12-13.md#nos-n00-n01) antes de marcar o aceite.

### N04 · Montar arte e arena próprias

- Em Cena, Pixels, Animar e Paletas, criar ou importar fundo e duas folhas próprias. Registrar recortes, pivôs, transparência, ordem, duração por ocorrência, repetição, prioridade, orientação, caixas de corpo, ataque e vulnerabilidade. Permitir edição por alças e números sobre os mesmos dados.
- Resolver recurso e quadro por identidade. Converter padrões de 8 × 8, compor peças de sprite, planejar padrões espelhados, paletas e transferências antes de gerar. Reservar o comportamento legado do Saci ao seu recurso explícito. Nunca escolher o desenho pelo nome do arquivo nem substituir arte ausente por um exemplo.
- Validar o perfil de modo 4, 256 × 192, um plano de fundo, dois bancos de 16 entradas RGB222, transparência, até 64 sprites e oito por linha. Visualizar a linha mais carregada, peças efetivas, cores afetadas e ocupação por pose de ambos os atores. Distinguir restrições do emissor atual e limites físicos.

**Teste de saída.** Usar dois arquivos com o mesmo nome em pastas diferentes, editar um pixel em P2 e a duração de uma ocorrência, compilar e conferir a cor e o quadro da mudança. Preservar P1 e demais ocorrências. Exercitar o limite e um excesso por linha. A ação inválida explica qual pose excedeu o orçamento, sem truncar peças.

### N05 · Escolha do controle · 20/12/2026 · Experimental

Em **Lógica → Comportamentos → Movimento e salto**, escolha a entidade e o controle. Aplique P1 em um ator e P2 no outro. Os dois podem usar as mesmas direções. Para testar só a caminhada, deixe **Saltar** vazio. Salve, reabra e confira o resumo de cada instância. No SNES, o salto condicionado ao chão continua indisponível.

A revisão `0a0bb811` mantém P1 nos projetos antigos. No SNES, as portas 0 e 1 recebem, respectivamente, P1 e P2. `padsDown` indica o início do toque e `padsCurrent` indica botão mantido. Uma porta sem tradução gera erro. A prova local separa os grafos nos três alvos. Faltam duas entradas independentes medidas em ROM, o mapeamento das ações lógicas e os demais critérios de N05.

### N05 · Controlar os dois atores

Cadastrar ações de P1, P2 e CPU separadas dos botões físicos. Oferecer pressionar, manter, soltar, repetição, duração, duplo toque e sequência direcional relativa ao rival. Visualizar histórico de entrada, janela em atualizações, prioridade e consumo por comando. Resolver empates de posição pela última orientação válida.

Usar a máquina de estados existente para repouso, caminhada, agachamento, salto, avanço, recuo e guarda. Vincular animação, deslocamento, contato com o chão, borda, separação e empurrão. Ancorar o corpo no pivô mesmo ao trocar de lado. A caixa de corpo impede atravessamento sem impedir o salto autorizado.

**Teste de saída.** Repetir com controles invertidos e após cruzamento. Testar um toque antes, dentro e após o limite do gesto, botão mantido sem repetição, disputa com outro comando, avanço até contato e recuo junto à borda. Medir posição e pose por atualização.

### N06 · Resolver um golpe e encerrar uma rodada

1. Em Animar, marcar preparação, janela ativa e recuperação. Em Lógica, ligar o comando a uma ação de ataque com dano, custo, reação, bloqueio, recuo e pausa. Usar o comportamento de golpe e o nó `authored_strike` como ponto de integração. Reutilizar o editor de caixas.
2. Em cada passo, coletar entradas dos dois lados, selecionar intenções, atualizar posições e poses, obter as caixas, levantar todos os contatos, resolver guarda e simultaneidade sobre o mesmo estado anterior, aplicar efeitos uma vez e publicar imagem, HUD e eventos. Definir quando um ataque pode voltar a acertar. A ordem das entidades no arquivo não decide o vencedor.
3. Montar barras de vida, relógio, chamada inicial, condições de vitória, empate, tempo esgotado, contagem de vitórias e reinício. Mostrar o estado da rodada e a regra de transição. Preservar a possibilidade de editar cada condição.

**Teste de saída.** Executar a prova 12 → 8 → 12 descrita no início. Repetir acerto, erro de alcance por um pixel, guarda, interrupção, contato simultâneo, golpe ativo por vários ticks sem dano duplicado e fim por tempo. Trocar P1/P2, jogar duas rodadas e reiniciar sem resíduos. Este é o primeiro marco jogável. Não requer entrar no editor de código.

## N07 a N11 · Estrutura do jogo

### N07 · Navegação, interface e estados entre cenas

- Estender a árvore de cenas e as transições existentes. Resolver a partir da entrada todas as cenas alcançáveis, recursos e referências. Compilar o conjunto, validar destino e ponto de entrada, indicar cenas órfãs e detectar ciclos automáticos sem espera. Permitir retornos intencionais.
- Expor visualmente **Entrar**, **Sair**, **Ir para**, **Voltar**, passagem de valores e política de reinício. Consumir a confirmação na tela atual, exigir nova pressão na seguinte e impedir que o mesmo comando atravesse duas telas.
- Criar texto, glifos, números, barras, retratos, cursor, lista circular, escolhas indisponíveis com motivo, opções, temporização e foco por controle. Vincular textos e medidores a variáveis. Reusar o HUD declarativo e o compositor de cena. Validar limites de caracteres, quebra e atualização parcial.

**Teste de saída.** Criar o percurso título → menu → seleção → apresentação → luta → resultado → menu. Cancelar em cada ponto permitido. Trocar opção, confirmar cedo, segurar e soltar o botão, voltar e repetir. Ausência de destino bloqueia o build com link ao nó. Confirmar a troca na saída de vídeo e a retenção seletiva de estado.

### N08 · Escala, memória e composição

- Gerar um inventário por cena e transição com bytes de código, dados, pilha, RAM, padrões, paletas, tabela de sprites, fontes e som. Separar residentes e transferidos. Validar o pico da transição com entrada e saída coexistindo. Deduplicar apenas recursos equivalentes, preservando os vínculos de edição.
- Integrar planejamento de bancos ao `sms_toolchain` e conferir mapa do linker, empacotamento, cabeçalho e limites do mapper. Prever código fixo, troca e restauração de banco, leitura durante interrupções e tempo de transferência. Gravar a decisão no recibo. Nenhum banco é selecionado por caminho ou nome de jogo.
- Oferecer prévia de prioridades, rolagem, câmera, faixas de paralaxe realizáveis no plano único e regiões fixas do HUD. Identificar qual composição usa tiles ou sprites. Marcar uma técnica como incompatível até a prova real. Preservar as opções avançadas dos outros alvos.

**Teste de saída.** Gerar cenas sintéticas com recursos suficientes para cruzar bancos. Alternar cena, pose e orientação durante som quando N11 estiver disponível. Repetir a troca sem crescimento de memória ou padrões obsoletos. Um recurso acima do orçamento deve indicar custo, responsável e opções de ajuste. Proibir perda automática de quadros, cores ou colisões.

### N09 · Repertório, oponente e modos

Definir visualmente o conjunto de movimentos de cada ator. Cada entrada liga comando, pré-condição, prioridade, custo, poses, impactos, cancelamentos e retorno. Usar os mesmos dados para a lista de golpes e a execução. Incluir ações aéreas, defesa, arremesso, especiais, projéteis com limite de instâncias, invulnerabilidade, atordoamento e combos conforme o inventário da referência.

Gerar decisões da CPU por estados e condições de distância, ameaça, recurso e tempo de reação. Registrar semente quando houver sorteio. Encaminhar a intenção às mesmas regras que recebem P1/P2. Parametrizar controle local, oponente automático, treino e regras de vitória por modo. Diferenciar retrato informativo de personagem selecionável.

**Teste de saída.** Para cada comando, registrar condição válida, uma inválida e uma disputa de prioridade. Testar lados trocados, golpe curto e mantido, fim de projétil, guarda interrompendo combo e contagem por jogador. Repetir o mesmo replay com a mesma semente. A CPU não pode ignorar custo ou recuperação.

### N10 · Campanha e sequências

- Estender o [painel de sequências](../../src/components/nodegraph/EventSequencePanel.tsx) e `timeline_sequence`. Compor ações paralelas limitadas, esperas, trajetos, troca de pose, fala, espera de entrada, escolha, interrupção, luta e continuação pelo resultado. Mostrar duração, bloqueios e próximo destino. Reusar os mecanismos de caminho e câmera compatíveis.
- Definir progresso, inventário, recompensa e marcadores com escopo explícito. Uma recompensa já recebida na mesma passagem não pode ser reaplicada ao reentrar numa tela. Reiniciar deliberadamente a campanha restaura seus valores iniciais. Implementar persistência entre sessões somente se exigida pela referência.
- Expor o mapa da narrativa a partir das ligações reais. Filtrar por cena, personagem, condição e final. Revelar destinos quebrados, ramos sem saída e eventos que esperam indefinidamente sem uma entrada válida.

**Teste de saída.** Criar dois caminhos de História, um com prólogo e outro com entrada direta. Testar avançar, pular, cancelar, perder, vencer, receber recompensa e retornar à seleção. Repetir sem reaplicar ganhos por engano. Trocar uma fala e uma espera e observar ambas na ROM.

### N11 · Áudio e apresentação

Integrar a [entrada de áudio](../../src/core/audioImport.ts) e o [pipeline de áudio](../../src-tauri/src/core/audio_pipeline.rs) às operações de música e som do emissor SMS. Oferecer biblioteca com prévia do alvo, seleção de faixa, início, parada, repetição, prioridade, reserva de canais PSG e retorno da trilha após efeito. Mostrar incompatibilidades e custo de banco. Descrever em Nós os eventos de contagem, combate, interface, transição e opção de música.

Vincular clarão, poeira, tremor, impacto, textos e movimentos da apresentação a eventos e ocorrências editáveis. Permitir prévia quadro a quadro, pular ou concluir naturalmente uma sequência com limpeza de efeitos pendentes.

**Teste de saída.** Conferir o primeiro quadro de cada troca, confirmação, silêncio intencional, dois efeitos concorrentes, retorno da música, ajuste nas opções, cancelamento e ausência de sons duplicados após reinício. Registrar evento PSG e áudio do core junto ao vídeo. Separar sincronismo medido da avaliação humana de mixagem.

## N12 a N14 · Provar a entrega

### N12 · Depuração e desempenho

Começar a guardar identidade e custo nos lotes anteriores. Completar a integração com o [mapa de geração](../../src/core/nodegraph/buildProvenance.ts) e [vínculo de execução](../../src-tauri/src/compiler/runtime_link.rs). Usar os símbolos reais da toolchain SMS. Um vínculo identifica projeto, cena, entidade, instância, grafo, nó, revisão e hash da ROM. Mudou a ROM, o projeto ou a sessão do core, invalidar o vínculo obsoleto.

Oferecer passo por quadro, entrada de P1/P2, observação de estado, vida, pose, caixas e regra associada. Indicar **deduzido**, **simulado** ou **medido**. Um mapa de código sem telemetria não prova execução do nó. Permitir saltar do primeiro desvio ao comportamento correspondente. Medir o custo de instrumentar e repetir o ensaio de desempenho na ROM final sem instrumentação invasiva.

**Teste de saída da V005 em SMS NTSC.** Meta de 60 FPS, mínimo de 58 em cada janela válida, sem arredondar. Para outros alvos e modos, fixar a cadência e o critério de desempenho próprios antes de medir. Medir repouso, deslocamento, cruzamento, defesa, ataques de ambos, efeitos simultâneos e transições sob carga. Registrar entradas, atualizações, publicações distintas, tempo de parede, campos perdidos, pior quadro, VBlank, uso por linha e latência até a imagem. Conferir o core em velocidade nominal. Contagem de interrupções, média global e FPS mostrado pelo emulador são evidências insuficientes. Se a referência perder prazos, preservar a regra de jogo e documentar a divergência de cadência.

### N13 · Reconstruir a partir da interface

Criar outro projeto vazio, com a versão de produto já testada. Registrar o percurso da pessoa autora desde o assistente. Usar os componentes genéricos, preencher parâmetros e construir o fluxo pela interface. Admitir importação de mídias autorizadas. Qualquer necessidade de editar arquivo, chamar terminal, importar lógica C ou introduzir um nó exclusivo para a V005 abre uma lacuna no lote responsável. Corrigir na engine, repetir o caso mínimo e retomar a autoria.

| Jornada da referência | O que conferir na ROM | Lotes |
|---|---|---|
| Abertura, dedicatória e título | Caminho integral, interrupção, confirmação nova e tema | N07, N10–11 |
| Menu e opções | Circulação, confirmar, voltar, música e vitórias por luta | N02, N07, N11 |
| Seleção e confronto | Escolhas reais, ilustrações informativas, rival correto, falas e contagem | N04, N07–11 |
| Arcade, Versus e treino | CPU, dois controles locais, alvo de treino e saídas | N05–09 |
| História | Rotas por escolha, prólogo, encontro, recompensa, diálogo e retorno | N07, N09–11 |
| Arena e luta | Câmera, poses, caixas, comandos, prioridades, recursos, projéteis, defesa e simultaneidade | N04–09 |
| HUD, som e resultado | Vida, tempo, combos por lado, efeitos, vitória, derrota e reinício | N06–11 |
| Manutenção e distribuição local | Reabrir em outra pasta, alterar um uso, reconstruir sem o doador e recuperar a revisão anterior | N00–03, N08, N12–14 |

Para cada linha, enumerar os casos individuais do inventário N00. Cobrir cada golpe disponível, ator jogável, modo, escolha, tela e saída observados na versão oficial. Registrar à parte elementos descritos apenas em documentos, variantes posteriores e falhas preexistentes. Não transformar hipótese em obrigação de equivalência.

**Teste de saída.** Reproduzir as mesmas entradas no cartucho de referência e no autoral. Comparar por atualização lógica e por campo apresentado. Medir estados discretos, valores, posição, imagens e áudio conforme critérios fixados antes da execução. Documentar cada diferença e sua causa. Aceite funcional exige regras e resultados correspondentes. Fidelidade visual e sonora exige conferência própria com material autorizado. Igualdade binária não é o objetivo. Um item sem evidência permanece pendente.

### N14 · Aceite de autoria e manutenção

Uma segunda pessoa recebe o projeto, sem explicação oral de quem o fez. Pedir que encontre o dano pelo nome do golpe, explique gatilho e consequência, altere só P2, localize os demais usos, troque uma pose, modifique uma fala e um som, restaure os valores e gere a ROM. Pedir também que crie uma regra em um projeto novo usando a ajuda do nó. Registrar caminho, tempo, erros, pedidos de ajuda e perda de contexto.

**Aprovar** quando todas as tarefas terminarem pela interface sem código, sem alterar usos não selecionados, com desfazer e refazer verificáveis, foco acessível, arquivos coerentes após reabertura e efeitos observados na ROM. Conferir layouts do Deck e desktop, teclado e mouse, zoom, listas grandes, painéis recolhidos e alternância de bancada. A prova automatizada não substitui esse teste humano.

<a id="provas"></a>
## Evidências, regressões e retomada

- **Por mudança de comportamento** — testar o modelo e a serialização, simulação, tradução das operações, casos negativos e geração. Usar dados sintéticos nos testes versionados. No Tauri pelo launcher oficial, salvar e reabrir, usar **Testar projeto**, comparar SHA-256 gerado e carregado, avançar no Genesis Plus GX e observar a consequência. Manter provas de edição A → B → A. Tratar uma referência externa como comparação separada.
- **Por integração** — repetir o Saci em SMS, MD e SNES, Duelo Aurora por sua receita e a jornada MD afetada. Conferir que uma recusa específica de SMS preserva a edição nos demais alvos. Validar Linux e Windows nos fluxos de build e desktop aplicáveis. Conservar os [gates do projeto](../09_AGENT_DEV_MODE.md) e a certificação do host para mudanças no build, toolchain ou emulação.
- **Por sessão** — seguir [o protocolo do host](../handoffs/NOVO_HOST_INICIO.md) e o Fôlego. Uma carga pesada por vez. Preservar ambiente, limites medidos, hashes, comandos, recibos e falhas relevantes fora da árvore fonte. Em caso de regressão, conservar a última revisão verificada, isolar a mudança e repetir o caso anterior sem sobrescrever a referência.
- **Por caso de teste** — guardar ID, revisão, pré-condição, passos na interface, entrada, resultado previsto, observado, primeiro desvio, artefato e responsável. Separar **editado**, **persistido**, **simulado**, **compilado**, **observado no core**, **medido** e **aceito por pessoa**. Fechar o lote somente quando todas as provas que lhe cabem estiverem presentes.

**Cobertura automatizada.** Estender [nodeEngine.test.ts](../../src/core/nodegraph/nodeEngine.test.ts), [behaviorLibrary.test.ts](../../src/core/nodegraph/behaviorLibrary.test.ts) e [NodeGraphEditor.authoring.test.tsx](../../src/components/nodegraph/NodeGraphEditor.authoring.test.tsx). Usar as mesmas entradas sintéticas nos testes Rust de `platform_support`, `ast_generator`, `sms_emitter` e `build_orch`. No [roteiro Tauri](../../scripts/e2e-tauri-build-run.mjs), criar um caso sem doador e verificar a ROM exata depois de salvar e reabrir. Se o roteiro ainda não aceitar o alvo, estendê-lo antes de considerar a prova automatizada.

**Interrupções.** Se o orçamento não comportar a cena, medir o maior custo e rever residência, transferência e representação antes de reduzir conteúdo. Se o build for interrompido, isolar o resultado incompleto e preservar o último projeto íntegro. Se uma operação comum regredir em MD ou SNES, corrigir no responsável compartilhado e repetir os três alvos. Registrar qualquer mudança de escopo separadamente.

**Primeiro incremento executável.** Rodar `bash scripts/new-host.sh --run npm run host:diagnose`, conferir o HEAD e cumprir N00. Em N01 começar pela regressão de uma ação de troca de cena seguida por movimento. Demonstrar a ausência da troca na base e exigir diagnóstico com origem até N07 implementar a transição. A cada entrega, registrar no [Memory Bank](../06_AI_MEMORY_BANK.md) a revisão, o resultado, os limites, o próximo caso e o comando de retomada. Atualizar a matriz do roadmap quando mudar a capacidade comprovada.

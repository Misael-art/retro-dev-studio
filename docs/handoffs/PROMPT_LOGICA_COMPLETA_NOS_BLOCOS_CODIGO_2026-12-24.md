# Implementar a Lógica completa · Nós, Blocos e Código

## Contrato

Você é o agente de implementação do RetroDev Studio. Faça de Nós, Blocos e Código uma só linguagem de criação de jogos, simples para uma criança e completa para um profissional, que aproveite de verdade o Mega Drive, o Super Nintendo e o Master System. Entregue comportamento funcionando no desktop real e na ROM, com testes e registro.

Leia primeiro o [diagnóstico](../studio_grafico/DIAGNOSTICO_LOGICA_NOS_BLOCOS_CODIGO_2026-12-24.md), a [tabela LOG00–LOG24](../03_ROADMAP_MVP.md#logica-completa-log) e o [catálogo de peças prontas](../studio_grafico/CATALOGO_PECAS_PRONTAS_2026-12-24.md). A tabela manda em entregas e aceites, e este arquivo diz como executar. Ele sucede o [prompt de 21/12](PROMPT_LOGICA_IDE_NOS_BLOCOS_2026-12-21.md), cujas provas e pendências continuam válidas.

**Escopo do envio.** Se o operador indicar lotes, execute só esses. Sem indicação, siga a ordem abaixo, sem parar entre lotes para confirmações de rotina. Pare e pergunte apenas nos casos de "Decisões do operador".

**Estado de partida.** Código `ffc8f7bc`, branch `codex/new-host-cohesion-20261024`. Todos os números e defeitos do diagnóstico são dessa revisão. Reconfirme o que for usar, porque o código pode ter avançado.

## Antes de editar

1. Faça as leituras obrigatórias do `CLAUDE.md` do projeto e responda com `[Contexto Carregado]`. Leia arquivos grandes por trechos.
2. Confira HEAD, remoto e `git status`. Não toque em mudanças que não sejam suas. O relatório `RELATORIO_RECONSTRUCAO_CAMPANHA_MOF_SMS_2026-12-16.md` e o prompt de auditoria correspondente são de outra frente.
3. Rode `npm run host:diagnose`. Com estado diferente de `READY`, siga o reparo oficial ou registre o bloqueio antes de mudar produto. Node pode não estar no PATH: use o do ambiente gerenciado, em `~/.cache/retrodevstudio/bootstrap/`.
4. Registre o que já falha antes da sua mudança. Em 22/12 havia 7 falhas em `sonicLogicGraphs.test.ts` e um aviso crítico de auditoria no Vite 6.4.5. Não as atribua ao seu trabalho nem as esconda.

**Cuidado com o computador.** Antes de build, suíte longa ou jornada Tauri, meça carga, PSI, memória disponível, swap, disco e temperatura. Uma carga pesada por vez, começando com um job. Preserve o maior entre 4 GiB e 25% da RAM, e 10 GiB de disco além da saída. Adie com menos de 10 °C de folga do limite passivo ou acima de 90 °C no Deck. Use `folego session capacity` e `folego session run` nas cargas pesadas. Não encerre processos de terceiros, não limpe caches compartilhados e não instale nada global. Repasse esta orientação a qualquer agente que você criar.

## Regras que não mudam

- O UGDM e o grafo são a única fonte. Blocos e Código são projeções. Não crie outro modelo, store, histórico, catálogo, serializador ou compilador.
- Evolua os donos atuais: [nodeDefinitions.ts](../../src/core/nodegraph/nodeDefinitions.ts), [nodeCatalog.ts](../../src/core/nodegraph/nodeCatalog.ts), [blockRules.ts](../../src/core/nodegraph/blockRules.ts), [ruleSummary.ts](../../src/core/nodegraph/ruleSummary.ts), [behaviorLibrary.ts](../../src/core/nodegraph/behaviorLibrary.ts), [platform_support.json](../../data/nodegraph_authoring/platform_support.json), [ast_generator.rs](../../src-tauri/src/compiler/ast_generator.rs), [code_binding.rs](../../src-tauri/src/compiler/code_binding.rs), [runtime_link.rs](../../src-tauri/src/compiler/runtime_link.rs) e os três emissores.
- Compartilhe a intenção e especialize a técnica. Não reduza um console para igualar outro, e não apague recurso exclusivo ao trocar de alvo.
- Nenhuma ação alcançável some em silêncio. Sem tradução, a interface e o build recusam com motivo e origem.
- Projetos antigos abrem sem perda. Mudança de formato exige versão, migração e teste com projeto real anterior.
- Uma edição gera um único Desfazer. Navegar, selecionar e tocar prévia não alteram o projeto.
- Tudo permanece `Experimental` até a prova do projeto. O êxito em um console não vale para outro.
- Sem Electron, Redux ou Python no app. Sem ROM comercial. `docs/04_HARDWARE_SPECS.md` e as Decisões Arquiteturais Consolidadas ficam como estão.
- Textos do produto em português correto. Primeiro a palavra comum, depois o termo técnico em "Detalhes".

## Método por lote

1. Reproduza o caso e escreva um teste que falhe pelo motivo esperado.
2. Faça a menor mudança que integre editor, contrato, emissor e execução.
3. Rode o teste, as regressões do lote e a prova por alvo. Olhe a tela em imagem real, não só o teste.
4. Revise o diff e procure código morto, texto técnico exposto e regra duplicada.
5. Atualize o Memory Bank e a linha do lote no roadmap com revisão, binário, alvo, resultado e limite. Commit coerente e push no branch atual, conforme o `CLAUDE.md`. Não faça merge em `main`.

Diante de duas tentativas sem avanço, reduza o caso e releia o contrato. Não afrouxe expectativa para obter verde. Se um gate estiver bloqueado, registre e siga em trabalho independente seguro.

**Ficha de retomada.** Mantenha até 15 linhas no diretório privado da sessão e um resumo no fim deste arquivo:

~~~text
HEAD / branch / host / Fôlego
Lote, marco e caso atual / resultado esperado
Última prova verde / primeira falha real / evidência
Arquivos tocados / decisões / hipóteses sem prova
MD | SNES | SMS: editor, build, ROM, core
Próximo comando exato / bloqueio
~~~

## Ordem de execução

### Marco A · Uma regra de verdade

"Quando apertar B, se o herói está no chão, pular, tocar som e animar", igual em Blocos, Nós e Código, com efeito na ROM dos três consoles. Ele atravessa vários lotes. Conclua a fatia antes de ampliar cada um.

**LOG00 · Régua**
- Leve a medição do diagnóstico para um teste Vitest. Percorra `NODE_DEFS`, conte os tipos autorais, verifique Blocos, `isCardEditableParam` e a lista `conditional` de cada alvo. Compare com um piso versionado que só pode subir.
- Monte uma cena de referência por console com a mesma lógica em nós e em C escrito à mão. Meça o custo pelo contador vertical ao fim da lógica, ou por contador do core, e anote o método e a margem de erro. Confirme antes o que cada SDK oferece.
- Reproduza os defeitos da seção 4 do diagnóstico em teste antes de corrigir.

**LOG01 · Confiança**
- Impulso: `MOVEMENT_SUBPIXELS` vale 16. O campo deve mostrar a unidade real, com altura estimada, e o valor inicial deve tirar o herói do chão. Não reescreva valores salvos em projetos antigos.
- Grupo visual não é vínculo de dono. Em `inspectRule`, trave só o trecho de comportamento ou rascunho e deixe o resto editável.
- Passe a lista real de sons e a gravação para Blocos em `NodeGraphEditor.tsx`.
- Resolva `%` de forma igual na prévia e no compilador: implemente nos três alvos ou recuse nos dois lados.
- Inclua "Combate" e "Código" na paleta lateral. Revise todos os textos do catálogo, inclusive os trechos em galego. Use a frequência do projeto no lugar de 60 fixo.

**LOG02 · Ficha da operação**
- Cada parâmetro declara tipo (objeto, animação, som, variável, cena, botão, número, duração, velocidade, posição, paleta, tile, escolha), unidade, faixa, valor inicial e editor. Cada operação declara frase, ajuda, exemplo, família, suporte e custo por alvo.
- Gere daí os campos do cartão, de Blocos, do Inspector, a busca, a ajuda e a validação nos dois lados. Remova a lista fixa de `cardEditableParam` quando a ficha a substituir.
- Migre por família, com teste de abertura de projetos existentes em cada passo.

**Fatias de LOG03, LOG04, LOG06, LOG08, LOG12 e LOG13 para o marco**
- `sprite_anim`, `action_sound`, condição e "senão" editáveis em Blocos e Nós.
- Região de código da regra em SNES e SMS, com recibo e recusa de versão antiga.
- Efeito sonoro PSG no Master System e captura de som nos três cores.
- Jogo ao lado da regra, com destaque do passo executado. Use o vínculo de execução e leve-o aos alvos que ainda não o têm.
- Primeiro desenho novo de bloco e a primeira missão, "Faça o herói pular".

**Prova do marco A.** Criar a regra a partir do projeto vazio em cada uma das três vistas, conferir as outras duas, desfazer, salvar, reabrir, compilar e observar pulo, animação e som na ROM. Repetir nos três consoles, no Tauri real, em 1280×800.

### Prova das peças · Primeira etapa de LOG22

Faça logo depois do marco A. Ela testa se peças prontas se combinam e se a tela é simples. Leia o [catálogo](../studio_grafico/CATALOGO_PECAS_PRONTAS_2026-12-24.md) inteiro antes.

- **Desenho primeiro.** Monte a proposta visual da área Peças em 1280×800 e 949×593: encontrar, experimentar, soltar, ajustar e entender. Mostre ao operador e espere a aprovação antes de mudar a interface.
- **Formato.** Evolua `BehaviorDefinition` em `behaviorLibrary.ts`, com versão e migração. A peça continua gerando nós comuns, com procedência e edição manual preservada, como hoje. Não crie outro catálogo, store ou runtime. Os botões passam a vir do perfil do console, porque a lista atual só conhece os do Mega Drive.
- **Dono do movimento e do estado.** Gere um por personagem, a partir do grafo. As peças pedem mudanças e ele decide pela ordem. Migre "Movimento e salto" para esse dono, com teste de projeto antigo, antes de criar a primeira peça nova.
- **Corrida gradual.** Aceleração, velocidade máxima, freio, virada e controle no ar, com valores em subpixel. Confira a trajetória na RAM.
- **Rajada com comando.** Meia-lua e botão, espelhada conforme o lado do herói, com comando simples opcional. Limite de rajadas na tela, reciclagem, pose e trava dos pés. O Master System ainda recusa `input_command` e `spawn_entity`: implemente os dois no emissor, com prova própria.
- **Juntas.** O mesmo herói acelera, freia, faz a rajada parado e correndo, é atingido durante ela e volta a correr. Use a mesma entrada gravada nos três consoles e atores originais do Studio.

**Decisão.** Estados iguais nos três, custo dentro do quadro e inserção sem abrir os nós: siga. Caso contrário, pare, descreva a causa com evidência e proponha a mudança ao operador antes da terceira peça.

### Prova do golpe · Primeira etapa de LOG19

Faça logo depois da prova das peças e antes do restante. Reaproveite dela comandos, estados, contato e cópias. Ela testa se a abordagem aguenta um jogo grande. Leia a [seção 10 do diagnóstico](../studio_grafico/DIAGNOSTICO_LOGICA_NOS_BLOCOS_CODIGO_2026-12-24.md#prova-luta).

- Monte uma fatia mínima de LOG15: a ficha de um golpe, com linha do tempo, caixas sobre o desenho, comando, dano, guarda, reação e som. Evolua a bancada de frame data, `AnimationDef`, `pose_runtime.rs` e `authored_strike`. Não crie outro editor de animação nem dependa de personagem MUGEN.
- As regras ficam em um motor de luta genérico, que lê fichas. Nenhum teste de nome, modelo ou personagem dentro da regra. O motor é o mesmo na prévia e nos três emissores, e a comparação entre eles vira teste.
- Use dois atores originais do Studio com estes valores: ativo nos tempos 9 e 10, livre no 25, dano 12. A 24 px, contato no 9 e defensor livre no 29. Defendido, sem dano e defensor livre no 18. A 38 px acerta e a 39 px erra, nos dois lados.
- Prove em Master System, Mega Drive e Super Nintendo, com desenho e contato no mesmo quadro. Registre custo e quantos passos a pessoa deu na tela.

**Decisão.** Números iguais nos três e tela simples: siga. Caso contrário, pare, descreva a causa com evidência e proponha a mudança ao operador antes de LOG03 em diante.

### Marco B · Um jogo inteiro sem código

- **LOG03.** Todos os parâmetros editáveis. Valores ligáveis onde o alvo aceita, incluindo Mover, câmera e rolagem. Reveja `previewInput` no contrato somente quando o emissor passar a traduzir.
- **LOG04.** Todas as operações autorais em Blocos, com encaixes para "se/senão", repetição, estados e sequência. Construa com React e o design system atual. Não adote biblioteca de blocos com modelo próprio. Um trecho sem inversa segura vira bloco vinculado, com motivo e "abrir em Nós" ou "abrir em Código".
- **LOG05.** Soltar botão, acaso com semente, "ou", leitura de propriedades, variável por instância, listas, mensagens, reserva e reciclagem de cópias, `timer` e `load_scene`. Defina a semântica uma vez e implemente nos três emissores. O limite de cópias aparece na criação.
- **LOG06 e LOG07.** Código por região nos três alvos, editor aprovado pelo operador, dupla Blocos + Código e três vistas juntas. Escreva um gerador de grafos com semente fixa que percorra as seis direções e compare o significado, não a posição.
- **LOG08 e LOG12.** Completar palco, valores ao vivo, ajuste com o jogo rodando, avanço por quadro, retorno de alguns segundos, música e prioridade de canais. `emulator_write_test_memory` já recusa sessão trocada e limita o tamanho. Preserve essas guardas.

**Prova do marco B.** Título, fase com inimigo e coletável, vida, vitória e retorno, criados a partir do vazio sem abrir Código, nos três consoles.

### Marco C · Efeitos como peças

- **LOG09.** Introduza a representação tipada entre `ast_generator.rs` e os emissores, uma família por vez, com o caminho antigo disponível para comparar. Cada simplificação precisa de um teste que mostre os mesmos estados com a mesma entrada. Cuidado com divisão de negativos: dividir por 16 e deslocar 4 bits dão resultados diferentes.
- **LOG10.** Um planejador por quadro reúne os planos que já existem para paleta, VRAM, DMA e sprites. "Portar…" usa o mesmo resultado, grava a adaptação como variante e mantém o original.
- **LOG11.** Extraia `wind_runtime.rs`, `ipes.rs` e os arquivos `ipes_*.c` para operações e comportamentos comuns, sem depender de `template_id` nem de nome de arquivo. Compare quadro a quadro com a versão atual. Só retire o caminho antigo quando a nova versão for igual ou a diferença for aceita pelo operador. Depois siga o catálogo de efeitos do diagnóstico, um efeito por vez, com prévia, custo e recusa por alvo.

**Prova do marco C.** Um projeto novo, sem ligação com os modelos, usa vento, paralaxe, degradê e impacto. Saci e Vale refeitos passam nas jornadas existentes.

### Peças prontas · LOG20 a LOG24

O catálogo manda na lista, no resultado por console e na onda. Ele é uma análise técnica: confira cada linha no SDK e no core antes de implementar, e corrija a tabela quando a prova mostrar outra coisa.

- **LOG20.** Complete a área: busca por intenção, apelido e referência, prévia com boneco original, cenário de teste que não altera o projeto, alvos que acendem ao arrastar, "Usar em…" para teclado, toque e controle, e Minhas peças. Migre as ações rápidas e os padrões SGDK e retire as galerias antigas quando nada depender delas.
- **LOG21.** Complete estados, sensores, interrupções e botões compartilhados. O teste de pares cresce com cada peça nova.
- **LOG22.** Onda 1, dentro do marco B. O jogo sem código desse marco deve ser montado com peças.
- **LOG23.** Onda 2 com o marco C. Ondas 3 e 4 depois do marco E. Na onda 4, faça antes um estudo curto de memória, custo e controle, e apresente ao operador.
- **LOG24.** Conjuntos, "Como funciona" e uma missão por peça. No conjunto Lutador, a Rajada é um golpe da ficha de LOG15, sem segunda versão da mecânica.

**Uma peça só está pronta com:** ficha completa, ajustes com nomes comuns, aviso de poses e sons ausentes, entrada gravada, resultado e custo medidos por console, pares testados, versão sem piscar quando houver cintilação, abertura em Nós e Blocos, Desfazer único e reabertura do projeto. Sem isso, ela não aparece como disponível naquele console.

**Direitos.** Use nomes próprios para as peças. O jogo de referência aparece só como texto de aprendizado. Não copie personagem, desenho, som, música, logotipo, fase ou tabela de valores extraída de ROM.

### Marco E · Luta de referência

A referência é um jogo privado do operador, em `SMSForge/SMS_projects/master_of_fighters`, fora deste repositório. Leia sem alterar. Não copie arte, som, ROM, nomes ou capturas para o Git, para exemplos ou para testes versionados. Siga N05–N14 do [plano de autoria por Nós](../studio_grafico/PLANO_AUTORIA_SMS_NOS_V005_2026-12-19.md), que já detalha as jornadas.

- **LOG15.** Ficha completa: normais em pé, abaixado e no ar, toque e segurar, gestos, barra, agarrão, contra-ataque, golpe de vários acertos, queda e combo. Um lutador novo não pode exigir regra nova.
- **LOG16.** Motor de poses por console. No Master System, estude o cache de quatro espaços por lutador, o pré-carregamento e o uso do fundo quando passam de 8 sprites por linha. Escreva um motor genérico, medido contra a referência.
- **LOG17.** Mapa de telas, seleção, prólogo, falas, recompensa e sequências com pular e voltar.
- **LOG18.** Planejar bancos e recompilar só o que mudou. Mudar um dano não pode reconverter arte.
- **LOG19.** Uma rodada, depois o jogo completo no Master System, depois o porte. O porte parte das fichas e da arte original, nunca da ROM. Gere a lista do que passou sozinho, do que foi adaptado e do que pede arte ou som novos.

**Prova do marco E.** A mesma gravação de comandos produz os mesmos estados da referência em cada quadro lógico. Separe regra, imagem, som e cadência no resultado. A referência não cumpre o próprio piso de 58 FPS. Registre a diferença e não reduza regra ou arte para fechar a conta.

### Marco D · Vitrine por console

- **LOG13.** Fechar desenho, missões, acessibilidade e textos. Preparar o roteiro do ensaio com crianças: autorização dos responsáveis, sem nome, imagem ou voz gravados. O ensaio é feito por pessoas. Até lá, marque como pendente.
- **LOG14.** Um jogo original curto por console, com arte e som próprios ou de licença verificada. Explorar o que cada um faz de melhor, dentro do orçamento medido no pior quadro.

## Como a tela deve se comportar

- Jogo à esquerda, regra à direita, e a troca Blocos, Nós e Código sem perder o lugar. Em tela larga, até três vistas juntas.
- Cada bloco lê como frase. Forma, cor, ícone e texto indicam a família. Encaixe impossível explica o motivo.
- Botões do controle desenhados conforme o console. Altura do pulo em blocos do cenário, velocidade em palavras e o número exato em "Detalhes".
- Texto de trabalho a partir de 14 px e alvo de toque de pelo menos 40 px. Teclado, toque e controle fazem as mesmas operações. Respeite a redução de movimento do sistema.
- Miniatura uma vez por regra, repetida só quando o objeto muda. O espaço liberado vai para o jogo e para a frase.
- Erro diz o que aconteceu, onde e o que fazer. Nunca mostre só um código interno.
- Persona Guiado em projeto novo, com troca visível. Preserve a escolha de quem já usa outra.

## Gates e provas

A cada entrega: `npm run check:tree`, `npm run lint`, `npx tsc --noEmit`, `npm test`, `cargo clippy -- -D warnings` e `cargo test --lib -- --nocapture`. Mudança em build, emulação ou toolchain também pede `npm run host:certify`. No Tauri, use e amplie os cenários `blocks-sms`, `logic-face-code` e `pose-cadence` de `scripts/e2e-tauri-build-run.mjs`.

Registre por operação e alvo: revisão, SHA do binário, SHA da ROM, core, comando, resultado e captura. Confirme que o binário testado contém a sua mudança. Em 22/12 o `6da649a3…` não continha `ffc8f7bc`.

## Decisões do operador

Pergunte antes de:
- instalar Monaco, clangd ou qualquer dependência nova;
- acrescentar a seção do Master System em `docs/04_HARDWARE_SPECS.md`;
- aceitar diferença visual ou sonora entre um efeito antigo e a versão por peças;
- mudar fase, promover maturidade, publicar release ou fazer merge em `main`;
- mudar a interface para a área Peças, com o desenho em mãos;
- mostrar nomes de jogos conhecidos como referência dentro do app publicado;
- seguir adiante se a prova das peças ou a prova do golpe falhar;
- afastar-se das metas propostas de desempenho ou do ensaio com crianças.

Enquanto espera, siga nos lotes que não dependem da resposta.

## Encerramento

Entregue ao operador, em português simples: o que ele já consegue fazer, em quais consoles foi provado, o que ainda não funciona, os números de antes e depois e o próximo passo. Um lote só fecha com o aceite inteiro da tabela. Prova parcial é registrada como parcial.

## Ficha de execução

Sem execução até 24/12/2026.

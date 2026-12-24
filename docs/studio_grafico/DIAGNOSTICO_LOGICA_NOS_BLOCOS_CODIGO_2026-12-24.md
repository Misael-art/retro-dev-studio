# Diagnóstico · Nós, Blocos e Código como uma só linguagem

24/12/2026 · Revisão lida: `ffc8f7bc` · Estado: **Experimental, sem mudança de maturidade**

Pedido do operador: tornar completo o suporte a Nós, Blocos e Código, sincronizados, do simples ao avançado, com linguagem e visual que uma criança entenda, efeitos de alto nível em Super Nintendo, Mega Drive e Master System, e um motor que converta a criação para cada console aproveitando o que ele tem.

- O que implementar: [LOG00–LOG24 no roadmap](../03_ROADMAP_MVP.md#logica-completa-log).
- Como executar: [prompt para o agente de implementação](../handoffs/PROMPT_LOGICA_COMPLETA_NOS_BLOCOS_CODIGO_2026-12-24.md).

## 1. Resposta curta

A base está certa e deve ser mantida: um grafo no projeto é a fonte, Blocos e Código são projeções dele, e TypeScript e Rust leem o mesmo contrato de suporte. O que falta é cobertura, conversão e apresentação.

1. **As três vistas não têm o mesmo alcance.** De 45 tipos de nó autorais, Blocos edita 8. Código existe só no Mega Drive. No Master System, 10 dos 45 chegam à ROM.
2. **A maior parte dos nós avançados aparece, mas não se edita no cartão.** Dos 38 tipos com parâmetros, 30 não têm nenhum campo editável ali. São 11 parâmetros editáveis em 91.
3. **Os efeitos mais bonitos não são peças de autoria.** O vento do Saci e o Vale dos Ipês saem de C e Rust escritos à mão, ligados pelo modelo do projeto ou pelo nome dos arquivos. O autor não consegue repeti-los com nós em um jogo próprio.
4. **Não existe motor de otimização.** O compilador traduz nó a nó. "Portar…" compara orçamentos e não converte nada.
5. **A tela parece um formulário.** Faltam o jogo ao lado da regra, figuras no lugar de termos técnicos e um caminho de aprendizado.

A recomendação é começar por uma única regra completa, "apertar o botão faz o herói pular, com som e animação", idêntica nas três vistas e nos três consoles. Ela obriga a resolver a base de todos os outros lotes e dá algo para mostrar cedo.

**Correção no mesmo dia.** A pergunta sobre um [jogo de luta completo](#prova-luta) mostrou que blocos melhores não bastam para um projeto grande. Faltavam fichas de personagem, motor de sprites grandes, direção de telas e escala de cartucho. LOG15–LOG19 foram acrescentados.

**Peças prontas.** O operador propôs uma área com mecânicas e efeitos conhecidos para arrastar e adaptar. O [catálogo](CATALOGO_PECAS_PRONTAS_2026-12-24.md) avalia 77 ideias por console, e LOG20–LOG24 registram a entrega.

## 2. Como foi avaliado

Lido: documentos canônicos, editor, compilador, emissores e capturas do Tauri de 22/12. Medido: o catálogo e o contrato de suporte reais, carregados em Node fora do repositório. Comparado: as funções dos SDKs fixados no ambiente do projeto com o que os emissores chamam.

**Não foi executado** nesta avaliação: Tauri, compilação de ROM, core, suítes de teste e hardware físico. Onde a conclusão vem só de leitura, o texto diz.

## 3. Cobertura medida

A conta exclui 14 dos 59 tipos: os nós de ROM recuperada, os de ponte e MUGEN, `hardware_budget_check` e `camera_bounds`. O contrato de suporte libera a tradução "com condições", então os números por console são o teto, não uma prova em ROM.

| Onde | Tipos autorais cobertos | O que falta |
| --- | --- | --- |
| Blocos | 8 de 45 | Som, animação, variáveis, câmera, estados, repetição, cenário, efeitos, colisão entre dois objetos |
| Cartão de nó com algum campo editável | 8 de 38 com parâmetros | 30 tipos, listados no anexo |
| Mega Drive | 43 de 45 | `load_scene`, `timer` |
| Super Nintendo | 37 de 45 | Os dois acima, trajetos, esmagamento, golpe, troca de paleta e `code_block` |
| Master System | 10 de 45 | Início, variáveis, comparação, estados, animação, som, música, câmera, posição, criação de objetos, sequências |
| Código por região | Só Mega Drive | Super Nintendo e Master System |

Dois limites da medição. "Editável" vale para o cartão, o painel de regras e Blocos; o painel de sequências e os formulários de comportamento editam alguns campos a mais. E os 7 comportamentos prontos (movimento de plataforma, passagem, contador, coletável, objetivo, golpe, troca de paleta) escondem parte da lacuna, porque montam vários nós de uma vez.

### O que ainda não dá para dizer

Nenhum tipo do catálogo expressa estas ideias comuns:

- "quando **soltar** o botão";
- "um número **ao acaso**";
- "isto **ou** aquilo";
- "a posição, a velocidade ou a animação de um objeto" como valor em uma conta;
- "criar mais um tiro": `spawn_entity` reposiciona e mostra um objeto que já existe, sem reserva de cópias;
- uma variável própria de cada inimigo, listas e mensagens entre objetos.

"Ir para outra cena" e "esperar um tempo" existem no catálogo, mas nenhum dos três consoles executa. Ligar um valor calculado em Mover, na câmera ou na rolagem do cenário serve só à prévia, e o build recusa.

## 4. Defeitos a corrigir antes de ampliar

| Defeito | Evidência | Efeito para quem cria |
| --- | --- | --- |
| "Definir impulso" nasce com `vy = -6` e mostra "px/quadro" | [blockRules.ts](../../src/core/nodegraph/blockRules.ts), [BlockRules.tsx](../../src/components/nodegraph/BlockRules.tsx). A física usa 1/16 de pixel, e -6 ÷ 16 vira 0 pixel inteiro. Conta feita sobre o emissor, não na ROM | O primeiro pulo que a pessoa monta não sai do chão |
| Agrupar nós deixa a regra só para leitura em Blocos | `inspectRule` trata grupo visual como vínculo. Reproduzido | Organizar a tela tira a edição |
| Som não pode ser escolhido em Blocos | [NodeGraphEditor.tsx](../../src/components/nodegraph/NodeGraphEditor.tsx) passa a lista vazia e uma ação sem efeito | O campo está lá e não funciona |
| `%` funciona na prévia e é recusado no build | [nodeEngine.ts](../../src/core/nodegraph/nodeEngine.ts) e [ast_generator.rs](../../src-tauri/src/compiler/ast_generator.rs) | A prévia promete o que a ROM não entrega |
| Golpe, troca de paleta e bloco de código ficam fora da paleta lateral | [nodeCatalog.ts](../../src/core/nodegraph/nodeCatalog.ts): os grupos "Combate" e "Código" não estão em `NODE_PALETTE_GROUP_ORDER`. Por leitura | Só se chega a eles por outro caminho |
| Textos sem acento e trechos em galego | "Botao", "Condicoes", "Entrada da rexion", "Enderezo", "so lectura" | Parece inacabado e atrapalha quem está aprendendo a ler |
| Texto fixo "60x por segundo" | `describeNodeAction` | Errado em projeto PAL |

## 5. Sincronização

O que já funciona deve ser preservado: recibos de edição, descarte de resposta atrasada, rascunho de código, um único histórico de desfazer e seleção compartilhada. As lacunas são estas.

- **Falta a vista das três juntas** e a dupla Blocos + Código. Hoje há Blocos, Blocos + Nós, Nós, Código e Nós + Código.
- **Blocos só lê cadeias retas.** "Senão" aparece como texto. Uma regra tocada por comportamento, grupo ou rascunho fica toda travada, quando bastaria travar o trecho afetado.
- **Código é um campo de texto simples** por região, sem cores, sugestões nem erro na linha. O incremento 2 da frente EC já prevê o editor, e a dependência nova (Monaco e clangd) precisa da sua aprovação.
- **IDE e Blocos ao vivo ainda não têm prova** na jornada de desktop, conforme o Memory Bank.

A regra a adotar é a do MakeCode, que mantém como bloco cinza o trecho de código que não sabe converter ([documentação](https://makecode.microbit.org/blocks/javascript-blocks)). Assim nada se perde, e o restante da regra continua editável. O GB Studio segue um caminho parecido, com eventos visuais e [scripts avançados em GBVM](https://gbstudio.dev/docs/scripting/gbvm) para quem precisa descer um nível.

## 6. Efeitos por console

A comparação com os SDKs mostra que muita coisa está instalada e sem uso. Foi feita por busca de nomes, portanto ausência aqui significa "não encontrei chamada", e cada item precisa ser reconferido antes de implementar.

| SDK | Já usado pelos emissores | Disponível e sem chamada encontrada |
| --- | --- | --- |
| SGDK | Rolagem por linha e por coluna, música XGM e PCM, fila DMA, Window | Sombra e brilho, mapas grandes (`MAP_*`), XGM2, fades de paleta, SRAM, configuração de controles, número aleatório |
| PVSnesLib | Paralaxe por HDMA, sprites, rolagem de fundo, SPC | Modo 7, HDMA de degradê, ondas e janelas, color math, mosaico, fades, motor de mapas e objetos, sprites dinâmicos, SRAM |
| devkitSMS | Sprites, tiles, física e entrada básicas | Toda a música e os efeitos PSG, rolagem de fundo, coluna de mapa em tempo real, interrupção de linha, "soltou o botão", metasprites, fades, SRAM, pausa |

Cada efeito deve virar **uma intenção com uma técnica por console**. O autor escolhe "céu em degradê" e o Studio decide como fazer, mostrando o custo.

| Efeito que o autor escolhe | Mega Drive | Super Nintendo | Master System |
| --- | --- | --- | --- |
| Céu em degradê | Troca de cor por linha | HDMA sobre a cor de fundo | Troca de cor por interrupção de linha, com poucas faixas |
| Paralaxe de muitas camadas | Rolagem por linha em dois planos | Três fundos e HDMA | Faixas do único fundo |
| Água, calor e ondas | Rolagem por linha e por coluna | HDMA de ondas | Rolagem por faixa, só horizontal |
| Névoa e transparência | Sombra e brilho, ou trama de pixels | Color math | Trama de pixels ou alternância de quadros, com aviso de cintilação |
| Holofote e transição em círculo | Sombra e brilho, ou Window retangular | Janelas por HDMA | Troca de tiles |
| Chão em perspectiva, girar e ampliar | Quadros prontos ou rolagem por linha | Modo 7 | Quadros prontos |
| Chefe gigante | Plano de fundo como corpo, sprites nas pontas | Fundo como corpo, ou Modo 7 | Fundo como corpo, com cenário simples |
| Mundo grande | Mapa em fluxo por DMA | Motor de mapas | Coluna nova a cada passo da câmera |
| Tremor, clarão e congelamento de impacto | Câmera, paleta e pausa de lógica | Igual, mais brilho e mosaico | Igual, dentro de 32 cores |

As técnicas de HDMA e color math estão descritas na [wiki SNESdev](https://snes.nesdev.org/wiki/HDMA_examples). O custo de cada linha da tabela precisa ser medido no core antes de virar promessa na interface.

O primeiro passo é desmontar o que já existe: o vento e a vegetação do Saci e as flores, inimigos e cenários do Vale passam a nós e comportamentos comuns, e os modelos são refeitos com essas peças. Enquanto a versão nova não produzir o mesmo resultado, a antiga continua ativa.

## 7. O motor de conversão

"Máximo desempenho" precisa ser algo que se possa medir. A proposta tem quatro partes, todas dentro do compilador atual.

1. **Entender a intenção.** O grafo vira uma representação com tipos, unidades e faixas de valores. Hoje as variáveis do autor saem como inteiros de 32 bits, com `volatile` no Mega Drive, e a física divide por 16 a cada quadro. Em processadores de 8 e 16 bits, reduzir uma variável de 0 a 9 para 8 bits já é ganho.
2. **Simplificar sem mudar o jogo.** Resolver contas constantes, remover o que nunca executa, juntar leituras repetidas, reduzir o tamanho das variáveis e distribuir trabalho pesado entre quadros.
3. **Escolher a técnica e repartir o console.** Um planejador único decide quem usa paletas, memória de vídeo, sprites por linha, transferência por quadro, canais de som e canais HDMA. Quando não couber, a mensagem diz o que tirar.
4. **Provar.** A ROM otimizada e a ROM simples recebem a mesma entrada e precisam passar pelos mesmos estados. O custo sai de medição no pior quadro da cena.

Metas propostas, a confirmar com a primeira medição do lote LOG00: nenhum quadro perdido na cena de referência de cada console, e lógica gerada custando até 1,25 vez a versão escrita à mão.

**Trocar de console** passa a mostrar um plano por item: funciona igual, adaptado, precisa da sua escolha ou impossível neste hardware. A adaptação vira uma variante do projeto, e o original volta intacto.

### O que o motor não garante

Ele pode tirar barreiras, usar bem o hardware e avisar dos limites. Não cria sozinho a arte, a música, o ritmo e o acabamento que fazem um jogo famoso. Títulos que usaram chip extra no cartucho, como Star Fox no Super Nintendo e Virtua Racing no Mega Drive, ficam fora da comparação com o hardware base. A comparação honesta com homebrews modernos se faz com três jogos de vitrine, um por console, medidos e jogados por pessoas.

## 8. Experiência e pedagogia

O que as capturas de 22/12 mostram: blocos em forma de linhas de formulário, a mesma miniatura repetida em cada passo, "Delta X/Y" e "px/quadro", letras de 10 a 12 px, nenhum desenho de controle, muito espaço vazio em Blocos + Nós e nenhum jogo rodando ao lado. A interface abre na persona "Pro".

### Como deve ficar

```text
┌ Missão: faça o herói pular ───────────── ▶ Testar   ↶ ↷ ┐
│                          │                               │
│   JOGO AO VIVO           │  QUANDO  (B) apertar          │
│   mostra a regra         │    SE  herói está no chão     │
│   acontecendo            │      pular  ▁▃▆  altura: 3    │
│                          │      tocar  ♪ pulo   ▶        │
│   Mega Drive ▾           │      animar  [salto]          │
│   custo ▮▮▯▯▯ cabe       │    SENÃO …                    │
│                          ├───────────────────────────────┤
│                          │  Blocos · Nós · Código        │
└──────────────────────────┴───────────────────────────────┘
```

- **O jogo fica ao lado da regra.** Ao acontecer, o bloco, o nó e a linha de código acendem juntos. O núcleo já aceita escrita na RAM durante a sessão, o que abre caminho para mudar a altura do pulo com o jogo rodando.
- **Uma frase por bloco**, em português corrente: "Quando apertar B, se o herói está no chão, pular alto". O número técnico aparece ao abrir "Detalhes".
- **Unidades que se entendem.** Altura do pulo em blocos do cenário e velocidade em "devagar, normal, rápido", com o valor exato para quem quiser.
- **Encaixe visível.** Cores e formas por família, com ícone e texto, sem depender só da cor. Peças que não combinam não encaixam e dizem o motivo.
- **Três profundidades para a mesma criação.** Blocos para começar, Nós para fluxos grandes, Código para controle fino. Todo bloco tem "ver como Nós" e "ver como Código", com uma explicação curta do trecho.
- **Missões curtas**, cada uma com um resultado na tela: andar, pular, coletar, vencer, criar um inimigo, fazer chover, montar um chefe. Todas usam as mesmas ferramentas do projeto livre.
- **Erros que ajudam.** O que aconteceu, onde, e um botão que resolve quando houver solução segura.

O aceite não pode ser opinião da equipe. A proposta é observar pelo menos cinco crianças leitoras, com autorização dos responsáveis e sem coleta de dados pessoais. A meta inicial é que quatro delas façam o herói pular com som em até dez minutos, sem ajuda.

## 9. Decisões que são do operador

| Decisão | Recomendação |
| --- | --- |
| Começar esta frente agora ou depois do fechamento do MVP | Começar por LOG00 e LOG01, que corrigem defeitos e cabem no hardening. Decidir o restante com esse resultado |
| Monaco e clangd como dependências novas | Aprovar no início do LOG06, com versão fixada e auditoria de licença. Blocos e Nós não dependem disso |
| Usar uma biblioteca pronta de blocos | Não usar. Ela traria modelo e histórico próprios, que concorreriam com o grafo do projeto |
| Mostrar nomes de jogos conhecidos nas peças prontas | Usar só como texto de aprendizado, com nomes próprios nas peças e sem arte, som ou logotipo. Confirmar antes de publicar o app |
| Persona inicial em projeto novo | Guiado, com troca visível. Quem já escolheu Pro continua em Pro |
| Seção do Master System em `docs/04` | O documento é imutável sem ordem expressa. Até lá, os limites ficam no perfil `sms_profile.rs` |

<a id="prova-luta"></a>
## 10. Prova real · Um jogo de luta completo

O operador perguntou se *Master of Fighters*, jogo de luta privado feito em C no SMSForge, poderia ser criado inteiro em Blocos e Nós e depois portado pelo motor de conversão. **Com LOG00–LOG14, não.** A primeira versão deste plano ampliava o vocabulário geral e deixava de fora o que um jogo desse porte exige. LOG15–LOG19 corrigem isso.

Leitura feita na v6 de 20/12/2026, sem executar a ROM nem recompilar. Os resultados de execução citados vêm dos registros do próprio jogo.

| O que o jogo tem | Medida |
| --- | --- |
| Código escrito à mão | 14.359 linhas em 69 arquivos |
| Parte sem chamada direta ao hardware, por busca de nomes | 4.732 linhas, cerca de um terço |
| Cartucho | 4 MiB, dos quais 2 MiB são a abertura |
| Hayato | 18 golpes e 116 desenhos com orientação, de 8 a 30 peças de sprite cada |
| Técnicas de máquina | Assembly Z80, cache de poses por lutador, partes do corpo no fundo para caber em 8 sprites por linha, rolagem por faixa, som PSG e FM |
| Cadência em combate | 46,19 a 52,93 FPS, contra o piso de 58 definido pelo projeto |
| Pose no quadro do acerto | Atrasada em 8 dos 18 golpes e inconclusiva em 4 |
| Compilação completa registrada | 836 segundos |

### Por que só blocos não resolvem

Um golpe leva comando, tempos, caixas, dano, altura, guarda, empurrão, queda, som e pose. Montado com nós genéricos, ficaria entre 15 e 25 nós, por estimativa. Seriam mais de 300 nós para um lutador, e isso não é amigável.

O próprio jogo mostra a saída. As regras são únicas e cada lutador é uma **ficha de dados**, de modo que um personagem novo acrescenta uma ficha e não novas ramificações. O Studio deve oferecer essa ficha como tela, com cada golpe em uma linha do tempo sobre o desenho:

```text
CORTE CURTO   comando: (1) segurar        força 12   alcance 38 px
 preparar ▒▒▒▒▒▒▒▒▒  acertar ██  recuperar ░░░░░░░░░░░░░░   25 tempos
 se acertar: empurra 4, som lâmina     se defender: sem dano
 [desenho com as caixas]   ▶ testar contra: parado · defendendo · pulando
```

Blocos e Nós ficam para o que é regra e exceção: "quando este golpe acertar, encher a barra", "quando a vida acabar, terminar a rodada". A ficha, os nós e o código editam os mesmos dados.

### O que dá para prometer

| Pergunta | Resposta |
| --- | --- |
| Hoje dá para fazer? | Não. O Master System aceita 10 dos 45 tipos de nó, e o adaptador atual de luta ajusta poucos parâmetros de uma receita em C |
| Com o plano corrigido? | O alvo é sim, sem escrever C. Só vale depois da prova de LOG19 |
| Sem erros? | Ninguém pode garantir. O alvo é nenhum erro silencioso: golpe sem pose, caixa fora do desenho, tela sem saída e estouro de recurso são barrados antes da ROM, com o local e a correção |
| Igual em desempenho no Master System? | A versão à mão ainda não atinge a própria meta. O motor de personagens do LOG16 precisa ser medido contra ela |

### O que o porte leva sozinho

| Camada | Do Master System para Mega Drive e Super Nintendo |
| --- | --- |
| Fichas, tempos, caixas, dano, comandos, rodada, CPU, menus e falas | Automático. São dados e regras em 60 Hz nos três alvos. Os botões extras podem separar fraco e forte, por escolha do autor |
| Telas de 256 × 192 | Adaptação com prévia. As duas outras telas têm mais linhas, e alguém decide o que aparece nelas |
| Desenhos e cores | Conversão automática a partir da arte original, com cores próximas. As partes jogadas no fundo voltam a ser sprite. Partir da ROM não serve |
| Paralaxe por faixas | A intenção passa. A técnica é refeita com os planos de cada console |
| Efeitos e música PSG | Direto no Mega Drive, que tem um chip PSG do mesmo tipo. No Super Nintendo, novo arranjo com amostras |
| Música FM do YM2413 | Novo arranjo nos dois consoles, com ajuste de ouvido |
| Assembly, bancos e cache de poses | Não se porta. Cada console usa o motor do Studio |
| Cartucho | O Super Nintendo do Studio gera hoje 256 KiB no caminho comum e 1 MiB no Vale. Precisa crescer |

O porte automático entrega **o mesmo jogo com aparência de Master System**. Um jogo que pareça feito para o Mega Drive ou o Super Nintendo pede arte com mais cores, desenhos maiores, mais camadas e trilha própria. O Studio pode guardar essas versões lado a lado, com as mesmas regras, e trocar só o que o autor refizer.

### A prova que decide

Antes de investir em todos os lotes, montar um único golpe pela ficha e rodar nos três consoles. O Corte curto já tem valores registrados na bancada do jogo: a 24 px, contato no tempo 9, 12 de dano e adversária livre no tempo 29. Defendido, não tira vida, e ela fica livre no 18 contra 25 do atacante. A 38 px acerta, a 39 px erra, dos dois lados. Se a tela não for simples ou os números não baterem, o plano muda antes de crescer.

O jogo usa personagens e temas de terceiros. Serve como referência privada, fora do repositório e dos exemplos distribuídos.

## Anexo · Tipos autorais por vista e console

"Campos" mostra parâmetros editáveis no cartão sobre o total. "Sim" por console significa liberado pelo contrato, com condições. A tabela saiu da medição de 24/12/2026 em `ffc8f7bc`, e o LOG00 a transforma em teste do repositório.

| Tipo | Blocos | Campos | Mega Drive | Super Nintendo | Master System |
| --- | --- | --- | --- | --- | --- |
| `event_start` | Sim | sem parâmetros | Sim | Sim | — |
| `event_update` | Sim | 0/1 | Sim | Sim | Sim |
| `input_pressed` | Sim | 1/2 | Sim | Sim | Sim |
| `input_held` | Sim | 1/2 | Sim | Sim | Sim |
| `input_command` | — | 0/7 | Sim | Sim | — |
| `sprite_move` | Sim | 2/3 | Sim | Sim | Sim |
| `set_velocity` | Sim | 2/3 | Sim | Sim | Sim |
| `set_position` | — | 0/3 | Sim | Sim | — |
| `spawn_entity` | — | 0/3 | Sim | Sim | — |
| `path_start` | — | 1/1 | Sim | — | — |
| `path_stop` | — | 1/1 | Sim | — | — |
| `destroy_entity` | — | 0/1 | Sim | Sim | Sim |
| `sprite_anim` | — | 0/2 | Sim | Sim | — |
| `set_animation_state` | — | 0/2 | Sim | Sim | — |
| `condition_on_ground` | Sim | 0/1 | Sim | Sim | Sim |
| `condition_crushed` | — | 0/1 | Sim | — | — |
| `condition_overlap` | — | 0/2 | Sim | Sim | Sim |
| `authored_strike` | — | 0/4 | Sim | — | — |
| `palette_swap` | — | 0/5 | Sim | — | — |
| `camera_follow` | — | 0/2 | Sim | Sim | — |
| `camera_control` | — | 2/5 | Sim | Sim | — |
| `timer` | — | 0/2 | — | — | — |
| `set_tile` | — | 0/4 | Sim | Sim | — |
| `effect_parallax` | — | 0/3 | Sim | Sim | — |
| `effect_raster` | — | 0/2 | Sim | Sim | — |
| `logic_and` | — | sem parâmetros | Sim | Sim | — |
| `action_sound` | — | 1/1 | Sim | Sim | — |
| `action_music` | — | 0/3 | Sim | Sim | — |
| `scroll_tilemap` | — | 0/3 | Sim | Sim | — |
| `load_scene` | — | 0/1 | — | — | — |
| `move_camera` | — | 0/3 | Sim | Sim | — |
| `var_set` | — | 0/2 | Sim | Sim | — |
| `var_get` | — | 0/1 | Sim | Sim | — |
| `logic_math` | — | 0/1 | Sim | Sim | — |
| `condition_compare` | — | 0/1 | Sim | Sim | — |
| `fsm_state` | — | 0/2 | Sim | Sim | — |
| `fsm_transition` | — | 0/1 | Sim | Sim | — |
| `flow_if` | — | sem parâmetros | Sim | Sim | Sim |
| `flow_while` | — | sem parâmetros | Sim | Sim | — |
| `flow_for` | — | 0/2 | Sim | Sim | — |
| `timeline_sequence` | — | 0/5 | Sim | Sim | — |
| `code_block` | — | 0/3 | Sim | — | — |
| `event_vblank` | Sim | sem parâmetros | Sim | Sim | Sim |
| `event_hblank` | — | sem parâmetros | Sim | Sim | — |
| `event_dma_done` | — | sem parâmetros | Sim | Sim | — |

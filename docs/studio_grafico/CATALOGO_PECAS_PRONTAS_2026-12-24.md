# Catálogo de peças prontas · Mecânicas e efeitos para arrastar

24/12/2026 · Código lido: `ffc8f7bc` · Estado: **planejamento, nada implementado**

Pedido do operador: uma área comum com as mecânicas e os efeitos mais conhecidos dos jogos, para arrastar, inserir e adaptar no projeto. Exemplos dados: a corrida com aceleração gradual de Super Mario Bros. 3 e o Hadouken de Street Fighter, mais uma lista de mecânicas e técnicas de imagem.

- Entregas e aceites: [LOG20–LOG24 no roadmap](../03_ROADMAP_MVP.md#pecas-prontas-log).
- Execução: [prompt da Lógica completa](../handoffs/PROMPT_LOGICA_COMPLETA_NOS_BLOCOS_CODIGO_2026-12-24.md).
- Base do plano: [diagnóstico](DIAGNOSTICO_LOGICA_NOS_BLOCOS_CODIGO_2026-12-24.md).

## 1. Avaliação

A ideia deve entrar no plano e ser a porta de entrada da Lógica. Uma criança começa por "quero que ele corra assim", e não por "ler botão, somar velocidade, limitar". Ela também resolve a produtividade: o autor parte de algo que funciona e muda o que quiser.

As 77 ideias da lista foram classificadas por console:

| Resultado | Mega Drive | Super Nintendo | Master System |
| --- | --- | --- | --- |
| **Sim**: a mesma ideia, com a técnica do console | 44 | 49 | 34 |
| **Ajuste**: funciona com limite ou troca declarada | 14 | 10 | 23 |
| **2D**: nasceu em 3D ou em outra máquina e entra como versão 2D | 17 | 17 | 17 |
| **Não**: sem versão honesta neste hardware | 2 | 1 | 3 |

A classificação é técnica, feita pela lista, pelos SDKs instalados e pelos limites de cada console. **Nenhuma peça foi provada em ROM.** Cada linha só vira promessa na interface depois da prova por alvo.

Três condições decidem se a ideia funciona:

1. **As peças precisam se combinar.** Hoje os comportamentos somam efeitos. O único aviso de conflito entre eles é o de dois movimentos no mesmo objeto. Corrida, pulo duplo, arrancada e parede no mesmo herói brigariam entre si.
2. **As peças precisam de bases comuns.** Fazer 77 implementações separadas criaria 77 fontes de defeito. As ideias se apoiam em 17 bases, e a peça é uma receita sobre elas.
3. **A peça não traz a arte.** Pendurar na borda pede o desenho do herói pendurado. A peça mostra quais poses e sons faltam e usa uma figura provisória até o autor trocar.

## 2. O que já existe para aproveitar

| Onde | O que tem | O que falta |
| --- | --- | --- |
| `behaviorLibrary.ts` e o painel Comportamentos | 7 comportamentos com formulário, frase do resultado, edição, remoção e dependências | Fica na lateral, sem busca, prévia ou arrastar. Só conhece os botões do Mega Drive |
| Ações rápidas de `NodeGraphEditor.tsx` | 10 modelos, entre eles o comando de luta com quarto de lua | Depois de inseridos, viram nós soltos |
| Galeria SGDK | 8 padrões, como rolagem por linha e rampa | Só Mega Drive, com vocabulário técnico |
| Nós `input_command`, `spawn_entity`, `effect_raster` e `effect_parallax` | Comando com gesto, criação de cópias e efeitos no Mega Drive e no Super Nintendo | Nenhum dos quatro no Master System |
| Emissores | Colisão com parede no movimento | Não há nó para saber que o herói encosta na parede ou na borda |
| Arrastar | Já funciona entre blocos | O Canvas ainda não recebe um comportamento arrastado |

O comportamento atual é o ponto de partida do formato. Ações rápidas e padrões SGDK migram para ele, e as três galerias viram uma.

## 3. O que é uma peça

Uma peça é um comportamento com uma ficha completa. Ela gera nós comuns, visíveis e editáveis em Nós, Blocos e Código.

| Campo | Exemplo na Corrida gradual |
| --- | --- |
| Intenção em uma frase | "Quanto mais tempo segura a direção, mais rápido corre" |
| Como em | Super Mario Bros. 3. A busca também aceita apelidos, como "hadouken" ou "spin dash" |
| Onde se solta | No personagem, no cenário, na cena ou na tela do jogador |
| Jeitos prontos | Leve, equilibrado, pesado |
| Ajustes | Velocidade máxima, tempo até ela, freio, controle no ar. Em palavras, com o número em Detalhes |
| Botões | Desenhados conforme o console, com aviso quando já estão em uso |
| Poses e sons | Andar, correr, derrapar. Mostra o que falta |
| Estados | Quando pode começar, o que interrompe e o que a interrompe |
| Técnica por console | Como cada alvo realiza, com custo medido e limite |
| Missão | "Faça o herói atravessar o buraco usando a corrida" |
| Prova | Entrada gravada e resultado esperado, repetidos em cada console |

**Adaptar tem três níveis.** Mudar os ajustes. Acrescentar uma regra nos encaixes da peça, como "quando chegar à velocidade máxima, tocar som". Abrir a peça e mudar os nós. Uma peça aberta continua identificada e avisa antes de uma atualização substituir o que o autor mudou. O resultado pode ser guardado em **Minhas peças** e usado em outro projeto.

## 4. Como as peças se combinam

Cada personagem passa a ter um único dono do movimento e do estado. A peça **pede** uma mudança, e o dono decide pela ordem das peças. Nenhuma peça grava velocidade ou pose por fora.

- Cada peça declara os estados em que pode agir: no chão, no ar, na parede, atacando, atingido.
- Ela também declara o que interrompe e o que bloqueia. A rajada trava os pés. A arrancada corta a corrida. Ser atingido interrompe quase tudo.
- Os modificadores se somam ao movimento atual. Tolerância na borda e pulo guardado são desse tipo.
- Duas peças no mesmo botão abrem uma escolha simples: trocar o botão, separar toque de segurar ou exigir uma direção.
- A ordem aparece como uma pilha no personagem e pode ser mudada arrastando.
- Um teste percorre os pares de peças que podem viver juntos e confere que nenhum herói trava, atravessa parede ou fica sem controle.

O dono é gerado pelo grafo atual. Não há segundo motor, store ou formato.

### As bases

Quantidade de ideias da lista que usam cada base:

| Base | O que oferece | Ideias |
| --- | --- | --- |
| comandos | Apertar, segurar, soltar, sequência de direções e janela de tempo | 56 |
| estados | O que o personagem está fazendo e quem pode interromper quem | 32 |
| sensores | Encostar no chão, na parede, no teto e na borda, e o tipo de piso | 22 |
| movimento | Velocidade, aceleração, freio e curvas | 21 |
| contato | Caixas de golpe e de corpo, e a reação | 20 |
| telas | Menus, cursor e indicadores | 15 |
| camadas | Faixas, janelas e mistura de planos | 13 |
| cópias | Criar tiros, faíscas e inimigos e reaproveitar os que saíram | 12 |
| medidores | Barras de carga, fôlego, energia e munição | 11 |
| decisão | Visão e decisão de inimigos e aliados | 10 |
| poses | Quadros próprios, tamanhos prontos e personagens grandes | 9 |
| tempo | Pausar, congelar e deixar lento | 8 |
| câmera | Seguir, adiantar, travar e tremer | 7 |
| paleta | Trocar e animar cores | 6 |
| mapa | Trocar peças do cenário durante o jogo | 4 |
| memória | Gravar e voltar a um estado | 2 |
| música | Acompanhar o tempo da música | 1 |

Onze delas (comandos, estados, sensores, movimento, contato, cópias, medidores, câmera, camadas, paleta e poses) atendem por completo 48 das 76 peças possíveis. Por isso as bases vêm antes da quantidade. Cada peça ainda precisa dos próprios ajustes e da própria prova.

## 5. A área Peças

```text
┌ PEÇAS ───────────────────────┐┌ JOGO ───────────────────────────────┐
│ 🔍 correr, hadouken, chuva…  ││                                     │
│ Mover Lutar Atirar Explorar  ││            ╭───────────╮            │
│ Regras Quebra-cabeça Imagem  ││            │   herói   │◀─ solte    │
│                              ││            ╰───────────╯   aqui     │
│ ┌──────────┐ ┌──────────┐    ││                                     │
│ │ ▶ prévia │ │ ▶ prévia │    │├ HERÓI · peças ──────────────────────┤
│ │ Corrida  │ │ Rajada   │    ││ 1 Rajada com comando  ↓↘→ + (B)  ⋮  │
│ │ gradual  │ │ comando  │    ││ 2 Pulo duplo          (A) (A)     ⋮  │
│ │ MD SN MS │ │ MD SN MS │    ││ 3 Corrida gradual     ◀▶          ⋮  │
│ └──────────┘ └──────────┘    ││ velocidade ▁▃▆  freio ▁▃  custo ▮▮▯  │
│ Conjuntos · Minhas peças     ││ falta: pose de derrapar  [usar esta]│
└──────────────────────────────┘└─────────────────────────────────────┘
```

1. **Encontrar.** Por intenção, por apelido ou por jogo conhecido. A prévia mostra um boneco original do Studio fazendo o movimento, com os botões acendendo.
2. **Experimentar.** Um toque abre um pequeno cenário jogável, sem alterar o projeto.
3. **Soltar.** Ao arrastar, só os lugares possíveis acendem. Um lugar errado diz o motivo. Sem arrastar, "Usar em…" faz o mesmo por teclado, toque e controle.
4. **Ajustar com o jogo rodando.** Três ou quatro controles visíveis e o restante em Detalhes.
5. **Entender.** "Como funciona" mostra a peça por dentro, com um passo aceso por vez em Blocos, Nós ou Código.

Inserir gera um único Desfazer. O selo de cada console diz funciona igual, com ajuste ou não disponível, e o motivo aparece antes de soltar. Peça ainda sem prova naquele console aparece como Experimental.

**Conjuntos** soltam várias peças já combinadas: herói de plataforma, corredor veloz, explorador, lutador, atirador, nave, aventura vista de cima, peças que caem e clima de fase. O Lutador usa a ficha de golpes de LOG15. Dentro dele, a Rajada vira um golpe da ficha, sem uma segunda versão da mecânica.

## 6. Catálogo

**Sim**, **Ajuste**, **2D** e **Não** seguem a tabela da avaliação. A onda indica a ordem de execução. "Como em" repete a referência dada pelo operador, sem conferência histórica.

### Movimento

| Peça | Como em | MD | SNES | SMS | Bases que usa | Onda | Observação |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Corrida com aceleração gradual | Super Mario Bros. 3 | Sim | Sim | Sim | comandos, movimento, sensores | 1 | Curva de aceleração e freio. A barra de impulso é opcional |
| Pulo duplo | Dragon Buster | Sim | Sim | Sim | comandos, movimento, sensores | 1 | Número de pulos ajustável |
| Deslize baixo | Mega Man 3 | Sim | Sim | Sim | comandos, estados, movimento, sensores | 1 | Caixa menor e sensor de teto para não levantar preso |
| Arrancada carregada no lugar | Sonic the Hedgehog 2 | Sim | Sim | Ajuste | comandos, estados, movimento, sensores, câmera | 2 | No SMS a velocidade depende do mapa em fluxo |
| Arrancada e pulo na parede | Mega Man X | Sim | Sim | Sim | comandos, estados, movimento, sensores | 1 | Duas peças que podem ser usadas separadas |
| Tiro carregado | R-Type | Sim | Sim | Sim | comandos, estados, medidores, cópias, contato | 1 | Usa apertar, segurar e soltar |
| Gancho de balanço | Bionic Commando | Sim | Sim | Ajuste | comandos, estados, movimento, sensores, cópias | 3 | A corda gasta sprites. No SMS, poucos elos por linha |
| Pendurar e subir na borda | Prince of Persia | Sim | Sim | Sim | comandos, estados, movimento, sensores, poses | 2 | Precisa de poses próprias |
| Quicar para baixo | Zelda II, DuckTales | Sim | Sim | Sim | comandos, estados, movimento, contato | 1 | Escolher em que se pode quicar |
| Tolerância ao sair da borda | Donkey Kong Country | Sim | Sim | Sim | comandos, movimento, sensores | 1 | Vem ligada nos conjuntos de plataforma, junto do pulo guardado |
| Queda acelerada | Super Smash Bros. | Sim | Sim | Sim | comandos, movimento | 1 |  |
| Mirar parado | Contra III, Gunstar Heroes | Sim | Sim | Ajuste | comandos, estados | 1 | Com dois botões, o SMS usa segurar em vez de botão próprio |
| Rolar sem levar dano | Dark Souls | Sim | Sim | Sim | comandos, estados, movimento, contato, medidores | 2 | Fôlego opcional |
| Recuo rápido | Castlevania: Symphony of the Night | Sim | Sim | Ajuste | comandos, estados, movimento | 1 | No SMS, dois toques para trás |
| Correr e escalar sem parar | Assassin's Creed | 2D | 2D | 2D | comandos, estados, movimento, sensores, poses | 4 | Segurar um botão atravessa obstáculos baixos |
| Escalar com fôlego | Zelda: Breath of the Wild | 2D | 2D | 2D | comandos, estados, movimento, sensores, medidores | 2 | Paredes marcadas no mapa |
| Virar bola e soltar bombas | Metroid | Sim | Sim | Sim | comandos, estados, movimento, sensores, cópias, contato | 2 | Troca de forma com caixa menor |
| Salto com explosão | Quake | 2D | 2D | 2D | comandos, movimento, cópias, contato | 3 | Empurrão proporcional à distância |
| Embalo entre saltos | Quake | 2D | 2D | 2D | comandos, movimento, sensores | 4 | Pular no tempo certo conserva velocidade |

### Combate

| Peça | Como em | MD | SNES | SMS | Bases que usa | Onda | Observação |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Rajada com comando | Street Fighter | Sim | Sim | Sim | comandos, estados, cópias, contato | 1 | Meia-lua e botão, com limite de rajadas e comando simples opcional |
| Emendar golpe em especial | Street Fighter II | Sim | Sim | Sim | comandos, estados, contato, poses | 2 | Janela de cancelamento na linha do tempo |
| Aparar no instante exato | Street Fighter III | Sim | Sim | Sim | comandos, estados, contato, tempo | 2 | Janela mostrada no palco |
| Travar no alvo | Zelda: Ocarina of Time | 2D | 2D | 2D | comandos, estados, contato, decisão | 3 | Mantém o olhar no inimigo e anda de lado |
| Contra-ataque avisado | Batman: Arkham Asylum | 2D | 2D | 2D | comandos, estados, contato, decisão, poses | 4 | Poucos inimigos ativos, sobretudo no SMS |
| Pausa de impacto | Street Fighter II | Sim | Sim | Sim | contato, tempo | 1 | Tremor e clarão opcionais |
| Levantar rápido | Virtua Fighter 2, Street Fighter Alpha | Sim | Sim | Sim | comandos, estados, contato | 2 |  |
| Soltar-se do agarrão | Super Street Fighter II Turbo, Tekken | Sim | Sim | Sim | comandos, estados, contato | 2 | Depende da peça de agarrão |
| Lançar e bater no ar | X-Men: Children of the Atom | Sim | Sim | Ajuste | comandos, estados, movimento, contato, câmera, poses | 3 | No SMS, os dois no alto disputam sprites por linha |
| Provocar e recarregar | Art of Fighting | Sim | Sim | Sim | comandos, estados, medidores | 2 |  |
| Golpe giratório carregado | Zelda: A Link to the Past | Sim | Sim | Sim | comandos, estados, medidores, contato | 1 |  |
| Botões próprios para golpe e bomba | Halo | Sim | Sim | Ajuste | comandos, estados, cópias, contato | 2 | No SMS, combinação de direção e botão |
| Recarga no ponto certo | Gears of War | Sim | Sim | Sim | comandos, medidores, telas | 2 | Barra com faixa de acerto |
| Esquiva que deixa o mundo lento | Bayonetta | Sim | Sim | Sim | comandos, estados, contato, tempo | 3 | Inimigos avançam menos quadros que o herói |
| Câmera lenta | Max Payne | Sim | Sim | Sim | comandos, tempo, medidores | 3 | Um relógio para o herói e outro para o mundo |

### Tiro, furtividade e mira

| Peça | Como em | MD | SNES | SMS | Bases que usa | Onda | Observação |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Mover e mirar separado | Robotron: 2084 | Ajuste | Sim | Ajuste | comandos, estados, cópias, contato | 2 | SNES usa os quatro botões. MD usa seis botões ou trava. SMS usa trava ou segundo controle |
| Esconder e espreitar | Metal Gear | Sim | Sim | Sim | comandos, estados, sensores, decisão | 3 | Campo de visão visível durante a criação |
| Mira sobre o ombro | Resident Evil 4 | Não | Não | Não | — | — | Depende de câmera 3D |
| Cobertura que gruda | Gears of War | 2D | 2D | 2D | comandos, estados, sensores, contato | 3 | Encostar em objetos marcados |
| Mira livre | Marathon, Quake | 2D | 2D | 2D | comandos, telas, cópias | 3 | Vira cursor. Mouse no MD e no SNES, direcional no SMS |
| Espiar pela quina | Thief, Rainbow Six | 2D | 2D | 2D | comandos, estados, sensores, câmera | 3 | A câmera avança sem o herói sair |
| Sumir na vegetação | Metal Gear Solid 3 | 2D | 2D | 2D | estados, sensores, decisão, camadas | 3 | Usa a frente do cenário para cobrir o herói |
| Marcar inimigo | Battlefield 2 | 2D | 2D | 2D | comandos, decisão, telas | 4 | Mesma peça de Sinalizar |
| Sinalizar para o parceiro | Apex Legends | 2D | 2D | 2D | comandos, decisão, telas | 4 | Para dois jogadores no mesmo console |

### Aventura e RPG

| Peça | Como em | MD | SNES | SMS | Bases que usa | Onda | Observação |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Barra de tempo na batalha | Final Fantasy IV | Sim | Sim | Sim | medidores, telas, decisão | 3 |  |
| Acertar o tempo do golpe | Super Mario RPG | Sim | Sim | Sim | comandos, contato, telas | 3 |  |
| Botão que muda com a situação | Zelda: Ocarina of Time | Sim | Sim | Sim | comandos, sensores, telas | 1 | Mostra a ação disponível na tela |
| Menu em anel | Secret of Mana | Sim | Sim | Ajuste | comandos, tempo, telas | 3 | No SMS, menos itens por vez |
| Empurrar blocos | Sokoban | Sim | Sim | Sim | comandos, sensores, mapa | 1 | Desfazer jogada opcional |
| Visão de pistas | Assassin's Creed, Batman | 2D | 2D | 2D | comandos, paleta, camadas | 3 | Troca de cores destaca objetos marcados |
| Salvar rápido | Quake, Half-Life | Ajuste | Ajuste | Ajuste | comandos, memória, telas | 3 | Guarda estados escolhidos em SRAM, não a máquina inteira |
| Rebobinar | Blinx, Prince of Persia | Ajuste | Ajuste | Ajuste | comandos, tempo, memória | 4 | Poucos segundos e poucos objetos. O SMS tem 8 KiB de RAM |

### Estratégia, corrida e esporte

| Peça | Como em | MD | SNES | SMS | Bases que usa | Onda | Observação |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Selecionar vários com caixa | Warcraft | Ajuste | Ajuste | Ajuste | comandos, telas, decisão | 4 | Cursor por direcional ou mouse, com poucas unidades |
| Ordem automática no alvo | Warcraft II | Ajuste | Ajuste | Ajuste | comandos, telas, decisão, sensores | 4 | Mesmo botão anda, ataca ou coleta |
| Pausa para dar ordens | Baldur's Gate | Sim | Sim | Sim | comandos, tempo, telas, decisão | 3 |  |
| Derrapar e ganhar turbo | Mario Kart 64 | 2D | 2D | 2D | comandos, estados, movimento, medidores | 4 | Pista vista de cima. No SNES, também sobre o plano que gira |
| Equilíbrio para ligar manobras | Tony Hawk's Pro Skater 2 | 2D | 2D | 2D | comandos, estados, medidores, telas | 4 |  |

### Quebra-cabeça, ritmo e construção

| Peça | Como em | MD | SNES | SMS | Bases que usa | Onda | Observação |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Peças que giram e caem | Tetris | Sim | Sim | Sim | comandos, mapa, telas | 2 | Tabuleiro, rotação e linhas em peças separadas |
| Notas no ritmo | GuitarFreaks, Guitar Hero | Ajuste | Ajuste | Ajuste | comandos, música, telas, cópias | 3 | Usa botões do controle e relógio da música |
| Portais que conservam velocidade | Portal | 2D | 2D | 2D | comandos, movimento, sensores, mapa, cópias | 4 |  |
| Cavar e colocar blocos | Minecraft | 2D | 2D | 2D | comandos, sensores, mapa, medidores | 3 | O tamanho do mundo alterável depende da RAM |

### Imagem · técnicas da era 8 bits

| Peça | Como em | MD | SNES | SMS | Bases que usa | Onda | Observação |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Fundo em faixas | Sonic the Hedgehog 8 bits, TMNT II | Sim | Sim | Sim | camadas, câmera | 1 | MD e SNES também usam planos reais |
| Cores que correm | Mega Man 2, Phantasy Star | Sim | Sim | Sim | paleta | 1 | Água, lava e luzes sem quadro novo |
| Clarão e escurecer | Castlevania, Alex Kidd in Miracle World | Sim | Sim | Ajuste | paleta | 1 | O SMS tem só quatro níveis por cor, e os degraus aparecem |
| Passar atrás do cenário | Super Mario Bros. 3 | Sim | Sim | Sim | camadas, sensores | 1 | No SMS quem decide é o tile do fundo, não o sprite |
| Tremor de tela | Contra, Ninja Gaiden | Sim | Sim | Sim | câmera, tempo | 1 | Força, duração e opção de desligar |

### Imagem · técnicas da era 16 bits

| Peça | Como em | MD | SNES | SMS | Bases que usa | Onda | Observação |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Chão que gira e amplia | F-Zero, Super Castlevania IV | Ajuste | Sim | Ajuste | camadas, câmera | 3 | Nativo só no SNES e só no fundo. Nos outros, quadros prontos ou faixas |
| Ondulação | Sonic the Hedgehog, Street Fighter II | Sim | Sim | Ajuste | camadas | 2 | No SMS, faixas mais grossas e só na horizontal |
| Transparência por trama | Sonic the Hedgehog, Comix Zone | Sim | Sim | Sim | poses, camadas | 1 | Piscar pode cintilar em telas atuais. A trama é a escolha inicial |
| Mistura de cores | Super Metroid, Yoshi's Island | Ajuste | Sim | Não | camadas, paleta | 2 | MD usa sombra e brilho. No SMS, usar a trama |
| Janela e holofote | Super Mario World, Donkey Kong Country | Ajuste | Sim | Ajuste | camadas | 2 | MD e SMS recortam por linhas ou tiles |
| Aproximar e afastar sprite | Art of Fighting, Gunstar Heroes | Ajuste | Ajuste | Ajuste | poses | 3 | Tamanhos prontos, com custo mostrado |
| Reflexo no chão ou na água | Streets of Rage 2, Ristar | Sim | Sim | Ajuste | poses, camadas, paleta | 3 | O SMS não espelha sprite e precisa do desenho invertido |

### Imagem · ideias da era 32 bits

| Peça | Como em | MD | SNES | SMS | Bases que usa | Onda | Observação |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Girar e esticar personagem | Symphony of the Night, Guardian Heroes | Ajuste | Ajuste | Ajuste | poses | 4 | Quadros prontos. No SNES, um chefe pode usar o plano que gira |
| Brilho somado e rastros | Symphony of the Night, Mega Man X4 | Ajuste | Sim | Ajuste | camadas, paleta, cópias | 3 | Rastro alternado no MD e no SMS |
| Partículas | Metal Slug 3, Rayman | Ajuste | Ajuste | Ajuste | cópias, movimento | 2 | Teto por console e por linha |
| Cenário 3D com câmera livre | Klonoa, Xenogears | Não | Ajuste | Não | camadas, câmera | 4 | No SNES, aproximação com o plano que gira |
| Deformar a tela inteira | Chrono Cross, Silhouette Mirage | Ajuste | Ajuste | Ajuste | camadas | 3 | Redemoinho e onda por linhas, sem malha livre |

## 7. Ordem de execução

| Onda | Peças | Motivo |
| --- | --- | --- |
| 1 | 21 | As mais pedidas em plataforma e ação, mais os efeitos de imagem baratos. Provam as bases |
| 2 | 18 | Movimento avançado, defesa e combo, janelas e partículas |
| 3 | 24 | Furtividade, RPG, ritmo, construção e efeitos que pedem planejamento de memória de vídeo |
| 4 | 13 | Muitas unidades, voltar no tempo, portais e deformações. Cada uma passa por um estudo curto antes |

**Primeira prova: as duas peças pedidas.** Corrida gradual e Rajada com comando, arrastadas para o mesmo herói, nos três consoles. Ele acelera, freia, faz a rajada parado e correndo, e volta a correr. Se elas brigarem, custarem demais ou exigirem abrir os nós, a abordagem muda antes da peça número três.

## 8. Limites

- **Direitos.** Uma mecânica pode servir de inspiração. Personagens, desenhos, sons, músicas, logotipos e fases dos jogos citados não entram no Studio. As peças têm nomes próprios, e a referência aparece só como texto de aprendizado.
- **Sensação de jogo.** Os valores prontos são afinados pelo Studio, observando o jogo rodar. Não se promete cópia exata do original.
- **Efeitos 3D.** Mira sobre o ombro fica fora dos três. Onde a tabela diz 2D, a peça entrega a decisão do jogador e não a câmera 3D.
- **Cintilação.** Peças que alternam quadros ou piscam trazem uma versão sem piscar e respeitam a opção de reduzir movimento.
- **Tamanho da ROM.** Só o que o jogo usa entra na compilação.

# Auditoria de acesso às funções do RetroDev Studio

Deck, 11/12/2026. Fonte examinada em `c6fc39fa` com as alterações locais do editor. Evidência visual das capturas do operador em Cena e Pixels, captura Tauri anterior de Arquivos e mockups revisados. O parecer de código descreve as rotas que existem hoje. Os destinos sugeridos dependem de aprovação visual. [Inventário de origem e proposta](INVENTARIO_CONTEXTO_2026-12-11.md) · [Roadmap](../03_ROADMAP_MVP.md#continuidade-de-trabalho).

## Escopo e como consultar

O [anexo por função, controle e propriedade](AUDITORIA_ACESSO_CONTROLES_2026-12-11.tsv) contém 3.459 registros. São 2.232 ocorrências de interface e catálogo, incluindo os 13 filtros, as sete tarefas de Pixels já catalogadas e os 59 tipos de nó acrescentados nesta revisão, e 1.227 declarações de dados. Cada linha traz localização atual, contexto, referência de código, condição local quando identificável, parecer e fundamento. Agrupe pela coluna **Onde está hoje** ou filtre por nome, referência e parecer. Ocorrências de uma mesma ação em núcleos, menus e bancadas podem aparecer mais de uma vez e precisam ser comparadas antes de consolidar.

A classificação em lote usa declarações de controles, catálogos e condições JSX como `disabled`, `hidden`, abas, ramos e listas. O **parecer desta página** resulta da revisão dos fluxos e pontos críticos no código e nas capturas disponíveis. **Adequado** significa que a função pertence ao contexto indicado e tem entrada coerente na evidência examinada. **Rever** identifica um problema concreto de acesso, identificação, duplicação ou continuidade. **Condicionado** exige contexto, alvo, receita, recurso ou sessão em estado específico. **Conferir no estado/fluxo** assinala fronteira da revisão estática. **Contrato** é dado interno ou exposto por algum adaptador e precisa ser rastreado até a UI antes de ser tratado como ação utilizável.

A análise cobre o checkout, os controles encontrados, inclusive duplicações, e as declarações TypeScript coletadas. Visibilidade e funcionamento no desktop ainda precisam ser conferidos para combinações de perfil, resolução, alvo, projeto vazio ou importado e recursos particulares. Registros de telemetria, campos tipados, entradas condicionais de catálogo e campos das interfaces IPC representam evidências distintas. As capturas têm revisão própria. Esta auditoria não abre nova sessão Tauri nem altera código de produto.

## Resultado crítico de efeitos e paletas

A primeira proposta perdeu ferramentas da coluna. A correção visual restaurou as 14, mas ainda deixou **Cores e filtros** recolhido abaixo da paleta, com apenas **Fogo · Frio · Raio** como indicação. Isso falha na descoberta dos efeitos prontos. A captura de Pixels mostra a aba de tarefa existente, enquanto o código aponta para o catálogo dentro do painel de opções e abaixo de transparência, Fantasma e brilho/contraste.

| Função | Tela e caminho hoje | Contexto | Parecer |
| --- | --- | --- | --- |
| 13 efeitos prontos | Arte → Editor de pixels → Cores e filtros → painel de opções → Ajustar cor e iluminação | Documento indexado de sprite ou fundo, escopo ativo, camada desbloqueada e confirmação da prévia | **Rever.** Dar entrada direta e visível **Efeitos e paletas prontas** na faixa de tarefas de Pixels. Mostrar nome, miniatura, alcance e Aplicar. O catálogo continua utilizável quando a coluna lateral está recolhida. |
| Fogo, Frio, Raio, Raio X, Luz e Radioativo | Mesmo catálogo, botões com amostras e dica | Transformação da arte em rampas, realces e tons, com aproximação à paleta indexada | **Rever.** Apresentar por nome na primeira abertura do catálogo. Explicitar o que será gravado e o que só muda na prévia. |
| Preto e branco, Sépia, Invertido, Anime / cel shading, Saturação, Desfoque gaussiano e Pixels maiores | Mesmo catálogo | Transformação do documento, sujeita à seleção e alocação de cores | **Rever.** Preservar em busca e navegação por teclado, inclusive ao compactar. |
| Brilho e contraste | Pixels → Cores e filtros → Ajustar cor e iluminação | Ajustes manuais com Visualizar ajustes | **Adequado** como correção da arte. Identificar o grupo, mantendo o catálogo pronto acessível por entrada própria. |
| Cor transparente, remapear cor e isolar/mostrar todas | Pixels → coluna e Cores e filtros | Ferramenta de recorte por ilha, troca de índice ou isolamento de trabalho | **Rever** a distinção. Isolar muda o que o editor protege e realça. Remapear altera o recurso após confirmação. |
| Fantasma par/ímpar | Pixels → Cores e filtros → Transparência e isolamento | Sprite, edição por transparência alternada; plano fica sem a opção nesse ramo | **Rever.** Tornar descoberta ao buscar Fantasma e explicar a restrição contextual. |
| Unificar paletas | Pixels → Cores e filtros | Reduz o recurso inteiro, inclusive camadas ocultas e outros quadros, para uma paleta comum | **Adequado** como ação global de cor se o alcance for informado antes de confirmar. Distinguir de aplicar filtro a uma seleção. |
| Paleta de elementos | Cena → ferramenta Paletas ou Ferramentas → Paleta Contextual | Sprites e prefabs podem virar pincel; tiles dependem do mapa; áudio e outros tipos têm destinos próprios | **Rever.** Nomear **Paleta de elementos** em Construir, com entrada visível e opções por tipo de recurso. |
| Paleta do documento e bancos adicionais | Pixels → Cores do recurso; Arte → Paletas | Índice, transparência, linha e edição de cor do documento. Bancos vazios aparecem sob Adicionar outra paleta | **Adequado** para editar índices. **Rever** a relação com os bancos e presets do projeto e explicitar o alcance ao aplicar. |
| Atribuição, fonte, ajuste e variante | Propriedades → seção Paleta e plano de paletas | Recurso/instância, paleta em uso, banco, cores do arquivo e variante quando elegível. Iluminação do sprite tem ramo Mega Drive | **Rever.** Biblioteca com indicação de recurso, banco, outros usos e opção efetivamente suportada. O comparador do mockup é uma proposta. |
| Cor de fundo | Cena → faixa Cor de fundo e controles de paleta da Cena | Visibilidade da prévia e valor de fundo do projeto são ações distintas | **Rever.** Ao selecionar o fundo isolado, abrir o seletor que grava a cor só na confirmação. |
| Troca temporária de paleta | Lógica → nó Trocar paleta temporariamente e plano de paletas | Evento de jogo, alvo, duração, banco e escopo autoral | **Adequado** como nó de runtime. Oferecer atalho no objeto elegível e mostrar a diferença para a edição de arte. |
| Paralaxe, raster e onda | Barra global → Efeitos → RetroFX | Planos, camadas e parâmetros do efeito na cena, de acordo com o alvo e a receita | **Adequado** ter editor proprietário. **Rever** a chegada pelo plano e o aviso de capacidade quando Raster ou Onda não puderem operar. |

Fontes [Catálogo de filtros](../../src/core/pixelImageOps.ts#L58) · [Efeitos em Pixels](../../src/components/artstudio/PixelImagePanel.tsx#L176) · [Montagem das tarefas](../../src/components/artstudio/PixelEditor.tsx#L995) · [Paleta de elementos](../../src/components/tools/ContextualPalette.tsx#L655) · [Paleta da seleção](../../src/components/inspector/PalettePanel.tsx#L496) · [Nós](../../src/core/nodegraph/nodeCatalog.ts#L126) · [RetroFX](../../src/components/retrofx/RetroFXDesigner.tsx).

## Navegação, projeto e área de trabalho

| Função | Tela atual | Contexto | Parecer |
| --- | --- | --- | --- |
| Novo, abrir, reabrir e fechar projeto | Assistente, Menu Projeto e atalhos | Sessão, caminho, modelo, projeto recente, arquivos de origem | **Adequado.** Manter Menu e assistente como entradas para as mesmas ações. |
| Importação e modelos | Assistente, Arquivos, revisão de origem e Depurar | SMSForge, MUGEN, projeto legado, ROM própria, arte ou fonte | **Condicionado.** Cada origem tem garantias diferentes. Dar nome e estado à ação no tipo de arquivo compatível. |
| Alvo, região, portabilidade e vídeo | Barra de alvo, Menu Projeto, diálogos e revisão | Configuração do projeto, plataforma original e conversão | **Rever.** O alvo da sessão, a conversão e o perfil do hardware precisam estar identificados. |
| Salvar, rascunho e recuperação | Barra, Menu, Propriedades, Arquivos, Pixels e avisos | Cena, documento de arte, configuração e cópias | **Rever.** Mostrar o objeto que será salvo. Salvar estado do emulador tem outro contexto. |
| Histórico e restauração | Caixa de histórico, Cena, Pixels e Teste | Desfazer/Refazer, recuperação, backup ou estado de emulação | **Adequado** separar os históricos. **Rever** a sinalização de qual está ativo. |
| Validar, gerar C, compilar, executar, exportar | Barra, Menu, Teste e Revisar e exportar | Revisão salva, alvo, toolchain, emulador, ROM e artefatos | **Adequado** ter Testar projeto e Revisar e exportar como entradas. Mostrar diferenças de revisão e falhas junto à ação. |
| Tema, Console, avisos, ajuda | Barra global, Menu e rodapé | Preferências do usuário e diagnóstico da sessão | **Adequado.** Conservar caminho global e restauração de foco. |
| Atalhos e Busca de comandos | Menu, configurações e paleta de comandos | Comandos registrados e resultados de arquivos | **Rever.** O catálogo de filtros e as tarefas de Pixels têm registros próprios; a busca global não os usa como catálogo. Não usar busca como único acesso. |
| Navegação global e de contexto | Coluna Projeto/Autoria/Avançado, barra contextual, Cena/Pixels/Animar | Identidade da bancada, fluxo de autoria, continuidade da seleção | **Rever.** Preservar a coluna global; empilhar Cena, Pixels e Animar logo acima das ferramentas, com uma entrada Cena. |
| Minimizar, maximizar, restaurar e fechar | Moldura do KDE, barra interna e Menu Janela | Janela desktop inteira | **Rever.** A moldura foi validada no Deck e a barra interna repete os três controles também em Pixels e Arquivos. Conferir alternativa nos hosts que precisarem dela. |
| Salvar perfil, alternar disposição, encaixar, flutuar, agrupar | Espaço de trabalho, Disposição e cabeçalhos dos grupos | Preferências por perfil, geometria, painel ativo e foco | **Adequado** como gestão do espaço. **Rever** como localizar o painel depois de ocultar ou mudar de perfil. |
| Recolher ou reabrir Timeline, Propriedades e ferramentas | Ícones no próprio grupo encaixado; opções de disposição | Painel recolhido, outro encaixe ou destino Oculto | **Rever.** Coibir caso em que o ícone permanece na borda antiga ou some com o painel. Usar ícones de retorno à esquerda e ação de reabertura nomeada. |

Fontes [Shell da aplicação](../../src/App.tsx#L2100) · [Janela na barra global](../../src/App.tsx#L6368) · [Painéis encaixáveis](../../src/components/common/SceneWorkspaceDock.tsx#L138).

## Construir e Cena

| Função | Tela atual | Contexto | Parecer |
| --- | --- | --- | --- |
| Hierarquia, busca, cenas e seleção | Projeto/Camadas → Projeto | Cenas, entidades, câmeras, sprites, tilemaps e importados | **Adequado** ter hierarquia à esquerda. Conservar busca e indicação do item ao recolher. |
| Criar, duplicar, mover e remover | Hierarquia, propriedades e comandos de edição | Entidade, cena ou camada. Edição persistida e Undo | **Adequado** em contexto. **Rever** o caminho de duplicar/editar quando a seleção veio de outro painel. |
| Ordenar, ocultar, bloquear, renomear e agrupar camadas | Projeto/Camadas, Composição e Propriedades | Camada e ordem persistidas | **Rever** a distinção entre visibilidade gravada e isolamento/prévia do Canvas. |
| Selecionar, Pintar, Apagar e Colisão | Coluna da Cena e controles da bancada de mapa | Objeto, tile e colisão conforme modo, foco e alvo | **Rever.** A criação do mapa adiciona controles acima do palco. Usar uma coluna com a mesma ordem. |
| Mover objeto/camada, restaurar template, Transformar | Coluna, alças do palco e Propriedades | Posição, escopo e operação por seleção; receita pode restringir | **Adequado** conjugar manipulação e valores no mesmo dado. **Rever** a descoberta quando há receita bloqueada. |
| Componentes, prefab, instância e exceções | Propriedades | Modelo, instância, componentes, alterações locais e restauração | **Adequado** no objeto. Conservar indicação de quantos usos e qual escopo será alterado. |
| Sprites, planos, Janela e cor de fundo | Faixa de visibilidade da Cena | Prévia composta por alvo e condição; prioridade do objeto é editada em outro controle | **Rever.** Distinguir o olho da ação que abre a edição do item; manter o plano selecionado. |
| Foco, Solo, enquadrar, pan, clamp e zoom | Rodapé e palco | Geometria da **vista editorial** e área disponível | **Rever.** Auto por padrão e recomputação ao mudar painéis. Preservar controle manual e separar zoom da câmera do jogo. |
| Configurar câmera | Rodapé, Propriedades e configurador | Alvo, viewport, limites, zonas, suavidade, antecipação e transições | **Rever.** Levar entrada primária à faixa do Canvas; manter parâmetros com a câmera selecionada. |
| Trajeto, modos do caminho e gatilhos | Ferramenta Trajeto, Propriedades e Lógica | Pontos, curvas, alças, tempo, repetição, espera e acionamento, conforme a implementação do alvo | **Adequado** que Cena edite geometria e Lógica dispare. **Rever** o acesso mútuo a partir do mesmo objeto. |
| Composição e inspeção do ponto | Ferramentas da Cena e área contextual | Pilha no ponto, origem, prioridade, isolamento, planos e atributos | **Adequado** ter inspeção de leitura. **Rever** contextualização quando o painel está fechado ou o clique não seleciona item. |
| Diagnóstico espacial e guias | Diagnóstico da Cena e controles de edição de guias | Grade, subgrade, atração, limites, nomes, colisões, staging, câmera e referência | **Adequado** como painel contextual externo ao palco. Conferir redimensionamento, teclado e caminho de reabertura. |
| Colisão de cenário e materiais | Ferramenta Colisão, materiais e Propriedades | Célula, camada, corpo, flags e materiais; caixas temporais ficam em Animar | **Rever.** Explicitar qual tipo de colisão o usuário está editando e quais atributos o alvo suporta. |
| Áudio | Arquivos, Propriedades, nós, Animar e Teste | BGM, SFX, vínculo no objeto, evento da ocorrência ou volume do emulador | **Rever.** Entrada de Cena abre o escopo certo sem copiar o editor. Mostrar vínculo da cena e ações por tipo de áudio. |
| Input | Lógica, Propriedades e emulador | Evento de botão, comando com janela de quadros ou mapeamento de controle do Teste | **Rever.** Entrada de Cena aponta para Lógica do objeto ou configuração do projeto. O Teste restaura seu próprio mapeamento. |
| HUD, texto e vínculo com C | Inspetor do componente, Arquivos/Código e Lógica | Texto, fontes, trecho correspondente, associação ao objeto | **Adequado** no componente. **Condicionado** quando fonte ou perfil são somente leitura. |

Fontes [Barra de autoria](../../src/components/viewport/CanvasAuthoringBar.tsx) · [Viewport](../../src/components/viewport/ViewportPanel.tsx) · [Diagnóstico da Cena](../../src/components/viewport/SceneGuideControls.tsx) · [Propriedades](../../src/components/inspector/InspectorPanel.tsx) · [Câmera](../../src/components/inspector/CameraConfigurator.tsx).

## Tilemaps

| Função | Tela atual | Contexto | Parecer |
| --- | --- | --- | --- |
| Criar mapa, dimensões e tamanho de tile | Cena → Novo mapa de tiles | Nome, linhas/colunas, tamanho e restrições do alvo; tileset novo ou existente | **Rever.** Usar a faixa existente e formulário ancorado; atuais controles inline custam altura. |
| Criar/editar, posicionar e Sync | Cena → bancada do tilemap ativo | Criar conteúdo ou carimbar no mapa; Sync altera a propagação e o escopo compartilhado | **Rever.** Mostrar modo e alcance ao lado do mapa. Com **Este mapa**, sincronizar copia a alteração para células locais com o mesmo tile; desligar limita à célula pintada. **Todos os mapas** tem confirmação e reversão próprias. |
| Biblioteca e escolha do tile | Bancada, Paleta Contextual e painel da composição | Tileset ativo, imagem, índice, usos, brush/stamp e tile selecionado | **Rever.** Biblioteca com nome próprio e vínculo distinguível da biblioteca de sprites e das cores. |
| Grade, snap, zoom, lápis, borracha e preenchimento | Canvas e bancada do mapa | Edição da célula, passo de grade, capacidade e modo de ferramenta | **Rever.** Alinhar aos controles da Cena; validar que edição in-place e criação continuam acessíveis após consolidar. |
| Flip, prioridade, banco e capa de hardware | Bancada, painel de plano e Propriedades | Tile colocado versus tile fonte, layout e limites do console | **Condicionado.** Mostrar quais flags pertencem à ocorrência e o que muda o tileset. |
| Otimizar, remover duplicatas/não usados, estimar e exportar | Bancada, painel Otimizar tiles de Pixels e Revisar/exportar | Tileset/atlas, reindexação, VRAM, PNG ou dados do mapa e suporte da receita | **Rever.** Identificar o recurso antes de aplicar. No mapa, Otimizar fica desabilitado em edição compartilhada para conservar os índices. Separar da otimização de atlas. |
| Metadados de colisão | Editor de Colisão, Materiais e Propriedades | Tile, célula, camada sólida/one-way e vínculo ao mapa | **Condicionado.** Não prometer efeito de ROM além do emissor do alvo. Informar o alcance e a compatibilidade. |

Fontes [Formulário](../../src/components/viewport/NewTilemapControl.tsx) · [Bancada](../../src/components/viewport/TilemapWorkbench.tsx) · [Planos](../../src/components/inspector/TilemapPlaneControls.tsx) · [Materiais](../../src/components/viewport/MaterialBrushPanel.tsx).

## Pixels, preparação de arte e Animar

| Função | Tela atual | Contexto | Parecer |
| --- | --- | --- | --- |
| Abrir sprite/atlas ou fundo, copiar, criar e trocar documento | Arte → Editor de pixels, seletor vinculado e ações da entidade | Origem da Cena, arte do projeto, rascunho, dimensões e tipo do documento | **Rever.** A captura mostrava Player como origem e `novo_sprite` como edição. Resolver o vínculo primeiro e manter seletor de Biblioteca de arte sempre identificável. |
| Lápis, Borracha, Balde e Trocar cor | Pixels → coluna Desenhar | Desenho, apagar índice, preenchimento contíguo, troca dentro do escopo | **Rever** disposição. Manter abaixo de Cena, Pixels e Animar, com atalhos P/E/B/A. |
| Reta, Retângulo, Círculo e Pontilhado | Mesma coluna | Forma, limites, preenchimento e par de cores; L/R/C/D | **Rever** disposição. Conservar opções adjacentes e reconhecer a ferramenta ativa. |
| Clarear, Seleção, Mover e Conta-gotas | Mesma coluna | Rampas, região selecionada, camada e amostra; U/S/M/I | **Rever** disposição e alcance por seleção/camada bloqueada. |
| Apagar fundo e Cor transparente | Mesma coluna | Recorte por tolerância ou ilha; K/T | **Rever** a indicação. Preservar ferramentas na coluna e apontar opções para tolerância e prévia. |
| Tamanho do pincel, espelhos, formas cheias, trava de paleta, guia e grade | Pixels → faixa de opções | Desenho ou inspeção do Canvas; controle pertinente ao modo em uso | **Adequado** mostrar parâmetros conforme ferramenta. Conservar recuperação com painel recolhido. |
| Seleção, recorte, copiar, colar, virar, inverter e girar | Coluna, opções de edição, painel Imagem e fundo e transformação | Seleção ativa, camada, limites do documento e método visual | **Rever** a distribuição entre atalhos, alças e painel. Conservar alternativa por teclado e valores. |
| Deformar e restaurar | Pixels → Transformar seleção | Sprite, seleção ou pose, prévia, aplicação e escopo do documento/ocorrência quando disponível | **Rever.** A tarefa é filtrada para fundo. Mostrar a restrição com motivo e conservar transformações de imagem suportadas. |
| Redimensionar, reconverter, importar fundo e conversões | Imagem e fundo ou Preparar no Art Studio | Dimensões da arte, original disponível, aspecto e recorte | **Adequado** no documento/origem. **Rever** textos extensos no topo e apontar o original quando a reconversão não puder operar. |
| Colagem, adesivo, texto, moldura e contorno | Colagem e texto | Cor, fonte, tamanho, camada, posição e espessura | **Adequado** como tarefa própria. Preservar acesso ao contexto da camada e à paleta. |
| Criar, duplicar, reordenar, ocultar, travar, apagar e mesclar camadas | Pixels → Camadas | Camada ou cel correntes, opacidade, mescla, escopo e quadro | **Adequado** como contexto. **Rever** reabertura e estado/bloqueio enquanto desenha. |
| Quadros, duplicar/remover, duração, FPS, prévia | Timeline de Pixels e Propriedades | Quadros do documento, tempos, playback e navegação | **Adequado** separar palco e prévia. **Rever** compactação, altura, rótulo da duração e acesso enquanto o Canvas permanece visível. |
| Índices, tiles repetidos/espelhados e uso de VRAM | Pixels → Otimizar tiles e relatório | Recurso e alvo, repetição, conflitos e saída de tiles | **Condicionado.** Manter os diagnósticos e expor efeitos no recurso antes de aplicar. |
| Campos par/ímpar, aspecto e modos de uso do quadro | Pixels → controles de sprite e edição de quadros | Sprite MD entrelaçado e documento compatível | **Condicionado.** Mostrar a capacidade e os limites. O estado deve sobreviver a troca de tarefa conforme regra do editor. |
| Salvar no projeto, baixar PNG, aplicar na entidade, Undo e Redo | Menu de documento e integrações com Cena | Rascunho, origem preservada, exportação e vínculo explícito | **Rever** distribuição no cabeçalho. Priorizar ações primárias; metadados e estado no rodapé. |
| Ingestão, slicing, atlas, preview e qualidade | Arte → Preparar, Arquivos e ImageIngress | Imagens e atlas, tamanho de célula, validação e substituição | **Adequado** manter jornada de preparação. **Rever** entradas por imagem/arquivo e preservar origem e estado ao retornar. |
| Acervo de animações, seleção de ator, busca e transporte | Animar na Cena ou no Art Studio | Ator, sequência, play, pause, passo, velocidade, zoom e loop | **Rever.** Harmonizar as entradas e preservar ator, sequência e ocorrência ao alternar. |
| Onion, grade, pivô, chão e silhueta | Faixa de prévia de Animar | Visibilidade e medição da pose | **Adequado** junto ao transporte. Separar leitura de alteração autoral. |
| FPS, duração em ticks, fase, sequência e edição de ocorrência | Timeline e Propriedades da ocorrência | Startup/Active/Recovery, reorder, duplicação, tempo do alvo e identidade | **Adequado** ter edições no item. **Rever** a timeline ampla, repetição de campos e escala consistente dos cartões. |
| Caixas, sockets, alinhamento, encaixe no chão, candidatos e comparação | Animar → Quadro/Caixas/Candidatos/Diagnóstico | Ocorrência, atlas, caixa de ataque/corpo, ponto de fixação, posição e outras poses | **Adequado** nas abas de Animar. **Condicionado** para fontes, modelos, fases e receitas sem autorias correspondentes. |
| Evento de quadro, som, C e diagnóstico | Animar, Lógica e Código | Evento temporal e dado emitido conforme alvo/receita | **Rever** o caminho do quadro ao evento/trecho e volta. Conferir emissão na ROM. |

Fontes [Ferramentas de Pixels](../../src/components/artstudio/PixelEditor.tsx#L89) · [Tarefas e opções](../../src/components/artstudio/PixelImagePanel.tsx) · [Art Studio](../../src/components/artstudio/ArtStudioPanel.tsx) · [Timeline](../../src/components/artstudio/CharacterTimelinePanel.tsx).

## Arquivos, Lógica, Teste e Depurar

| Função | Tela atual | Contexto | Parecer |
| --- | --- | --- | --- |
| Navegar árvore, busca, filtro e seleção | Arquivos e Asset Browser | Pasta, cena, asset, código ou item gerado | **Rever.** Acrescentar galeria com miniatura útil para imagens e preservar a árvore/lista e seleção. |
| Prévia, dimensão, metadados, origem e zoom | Arquivos → detalhe do recurso | Arquivo de imagem ou outro formato com renderização suportada | **Rever.** Centralizar prévia em Auto, nearest-neighbor quando couber, e explicar arquivos sem prévia. |
| Usos, vínculo, abrir na Cena e lógica | Arquivos → painel do arquivo | Usos existentes; quando há vários, selecionar a instância; Lógica depende do uso | **Adequado** exigir o uso escolhido. **Rever** o acesso a partir da imagem e o motivo pelo qual um destino não aparece. |
| Mover, renomear, substituir atlas e corrigir referência | Arquivos, cartão de seleção, Propriedades e painel de substituição | Caminho, consumidores, mapeamento de células e comparações | **Adequado** pedir mapeamento e revisão quando há risco de alterar vínculos. **Rever** caminhos redundantes sem identidade compartilhada. |
| Encaminhar recurso para edição | Arquivos, seletores de Arte/Mapa/Paletas e propriedades | Sprite/atlas, fundo, tileset, paleta, cena, áudio ou fonte | **Rever.** Montar ações por tipo e compatibilidade usando o editor que já existe. Retornar à mesma seleção de Arquivos. |
| Grafo, nós e conexões | Lógica → editor, paleta e categorias | Tipo de nó, entidade, IO, parâmetros, dados e execução; 59 tipos no anexo | **Adequado** editar no grafo. **Rever** a busca em categorias, avisos de suporte e o alcance a partir da Cena e do objeto. |
| Variáveis, condições, estados, transições e sequências | Lógica, Comportamento e sequência de eventos | Gatilhos por entidade/estado, tempo, loops e ações | **Adequado** manter autoria no dono. Ligar ao contexto de Input, Áudio, sprite e ocorrência. |
| C, fonte, lógica recuperada, MUGEN e REX | Lógica/Código, Arquivos e Depurar | Região ou trecho, ligação à evidência, perfil exato, leitura ou subconjunto de edição | **Condicionado.** Mostrar a distinção entre editável, herdado e somente leitura, com caminho para os diagnósticos. |
| Câmera legada, carregar cena e nós de hardware | Catálogo de Lógica | Nós legados ou específicos do alvo, execução e emissão | **Condicionado.** `load_scene` é declarado sem execução na ROM e `camera_bounds` legado indisponível. HBlank/DMA têm comportamento descrito para Mega Drive. Evitar inferir paridade da presença no catálogo. |
| Abrir ROM, jogar, fazer passo, pausar, parar e enquadrar | Teste, topbar e menu | ROM e revisão em execução, estado do core, ações de sessão | **Adequado** concentrar transporte junto à prévia. **Rever** distinção entre a ROM em Teste e a cena alterada ainda sem build. |
| Estados, rewind, Replay, velocidade, áudio e input | Teste → transporte e diálogos | Estado da ROM, controle ativo, slot, captura, reprodução e compatibilidade | **Condicionado.** Exibir motivo quando ROM/core ausente ou ação reservada ao modo pausado. |
| Hardware, inspeção da ROM e telemetria | Teste, Hardware e Depurar | VRAM, scanline, DMA, memória, sprites, paleta, capacidades, medições e referências | **Adequado** separar do desenho do jogo. **Rever** as rotas quando o painel fecha, vai a outra borda ou o modo Avançado está desativado. |
| Capacidade, instalação de runtime e diagnósticos | Ferramentas, Depurar, assistente e revisão | Alvo, toolchain, runtime, build, artefatos e relatórios | **Condicionado.** Avisar por que o recurso não está disponível e apontar para a causa. |
| Ferramentas avançadas, REX, formatos e patch | Ferramentas e Depurar → categorias | Perfil, ROM fornecida, origem, relatório de decompilação, dados/patch, recursos de arquivos específicos | **Rever.** O filtro Avançado pode remover entradas do catálogo daquela sessão. Preservar um índice enxergável com motivo ou requisito. Manter leitura por padrão nos casos sem edição suportada. |

Fontes [Arquivos e ações por tipo](../../src/components/explorer/ExplorerWorkspace.tsx#L807) · [Editor de nós](../../src/components/nodegraph/NodeGraphEditor.tsx) · [Diagnóstico do projeto](../../src/components/tools/ProjectDiagnostics.tsx) · [Filtro Avançado](../../src/components/tools/ToolsPanel.tsx#L3039).

## Critérios antes de alterar o projeto

1. Aprovar a revisão de Pixels e Arquivos com uma captura por bancada. Pixels precisa mostrar as 14 ferramentas sob Cena, Pixels e Animar, a Biblioteca de arte, a rota direta de efeitos prontos e a Paleta do recurso. Mostrar também o estado do catálogo aberto, com prévia e escopo de aplicação. A Cena conserva o arranjo aprovado e identifica a Paleta de elementos.
2. Comparar os caminhos antigos e propostos no anexo. Cada ação com contexto válido precisa de entrada nomeada no dono. Atalhos de outras áreas chamam o mesmo editor com o item correto. Incompatibilidades devem explicar o motivo; operações destrutivas ou de alcance compartilhado mostram o que será alterado.
3. Conferir os estados sem projeto, sem seleção, com sprite, fundo, tilemap compartilhado, arquivo usado por várias entidades, camada bloqueada, importado/legado, ferramenta avançada desativada e painéis recolhidos ou ocultos. Usar monitor largo e janela compacta, mouse e teclado. Em Mega Drive, Master System e SNES, conferir rótulo, mesmo percurso e disponibilidade condicionada ao hardware e à receita.
4. Validar em Tauri antes do aceite de uso. Para ações de runtime, conferir a mesma revisão da cena ou do recurso na ROM. Em revisão exclusivamente visual, registrar o que foi comprovado como acesso e continuidade sem atribuir cobertura de hardware.

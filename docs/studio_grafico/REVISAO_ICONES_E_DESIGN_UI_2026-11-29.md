# Revisão de Ícones e Oportunidades de Design da UI · 2026-11-29

**Escopo:** Auditoria visual e funcional do shell, barra lateral, barra superior, wizard de criação, hierarquia, inspetor, editor de pixels e timeline do **RetroDev Studio** (Mega Drive, SNES e Master System).
**Referência estética:** [KyleBing/retro-game-console-icons](https://github.com/KyleBing/retro-game-console-icons) (silhuetas de hardware altamente reconhecíveis, proporções limpas, camadas tonais suaves e leitura imediata sem depender de texto).
**Princípio pedagógico:** Cada ícone deve traduzir a função e o modo de uso da ferramenta sem exigir leitura prévia, mantendo legibilidade em resoluções compactas (1280×800 / 1366×768) e nos 4 temas do estúdio (`super-nintendo`, `super-famicom`, `mega-drive-night`, `mega-drive-16bit`).

---

## 1. Achados da Auditoria Atual

### 1.1 Três linguagens visuais concorrentes
1. **Traços finos monocromáticos (`strokeWidth={1.5}`)** em [Icon.tsx](../../src/components/common/Icon.tsx) (subconjunto Iconoir 7.11.1 + traços locais).
2. **Pictogramas multi-camada ad-hoc** (`studio-*`, `cursor`, `brush`, `eraser`, `collision`, `save`, `export`) dentro do mesmo `<svg strokeWidth={1.5}>`: a `32px` no rail lateral o traço fino contrasta mal com áreas preenchidas; a `16–18px` na topbar ficam visualmente carregados.
3. **Emojis e glifos Unicode soltos** espalhados pela interface:
   - `👁`, `🚫`, `🔒`, `🔓`, `▲`, `▼`, `✕` em `LayerPanel.tsx`
   - `◈`, `▦`, `⊙`, `♫`, `▬`, `○`, `🔒`, `🔓` em `HierarchyPanel.tsx`
   - `✏️`, `🧹`, `🛡️` na barra de status do `ViewportPanel.tsx`
   - `📐`, `🧩` no `InspectorPanel.tsx`
   - `🔊`, `⚔`, `✕`, `▶`, `❚❚` em `CharacterTimelinePanel.tsx` e `PixelEditor.tsx`
   - `⚠`, `✓`, `✖`, `👉`, `◷` em `DeliveryPanel.tsx`, `HudTextInspector.tsx`, `ContextualPalette.tsx`, `PalettePanel.tsx`, `TestAdjustPanel.tsx`, `RuntimeInspectOverlay.tsx` e `StudioContextBar.tsx`

### 1.2 Ambiguidades semânticas (ícones que exigem leitura de texto)
- **`studio-game` sobrecarregado:** usado ao mesmo tempo para o workspace *Teste*, botões *Testar projeto* e *Testar esta cena*, *Continuar teste*, *Sega Master System* no Wizard, perfis de importação e template platformer.
- **`export` invertido:** o ícone de saída da caixa é usado tanto para *Importar projeto* (`ProjectStartWizard.tsx`) quanto para *Revisar e exportar* (`App.tsx`).
- **`fork` ambíguo:** representa *Trajeto (P)* no `CanvasAuthoringBar.tsx` e *Condição lógica* no `nodeCatalog.ts`.
- **`chip` genérico:** cobre hardware, estado FSM, código C, bridge de fonte, nós recuperados REX, inspeção de ROM e importador SGDK.
- **Ferramenta Linha no Pixel Editor:** reutiliza `minus` rotacionado `-rotate-45` (`PixelEditor.tsx`).
- **Disparidade nos cartões de console:** no `ProjectStartWizard.tsx`, Mega Drive e SNES usam desenhos em CSS rígido (`<span><i><b><em><u>` em `index.css`), enquanto Master System cai no ícone genérico `studio-game`.

### 1.3 Oportunidades adicionais de Design de UI
- **TopBar e Rail:** botão `Menu` em `UnifiedTopBar.tsx` sem ícone `"menu"`; seletores de grupo (`Projeto`, `Autoria`, `Avançado`) e selo `Exp.` em `WorkspaceActivityBar.tsx` com `text-[8px]`, abaixo do conforto de leitura.
- **Consistência com tokens:** substituição gradual de emojis/cores ad-hoc por `<Icon />` e tokens `--rds-*` para garantir contraste automático nos temas claros e escuros.

---

## 2. Arquitetura de Ícones (Inspirada em `retro-game-console-icons`)

Em vez de rasterizar PNGs fixos, a estética de `KyleBing/retro-game-console-icons` é traduzida para **SVGs vetoriais em camadas** dentro de [Icon.tsx](../../src/components/common/Icon.tsx), adaptáveis aos tokens CSS dos temas:

1. **Nível Hero / Hardware & Domínio (`28–48px` e badges `16–20px`):**
   - `console-megadrive`, `console-snes`, `console-sms`: silhuetas frontais/anguladas estilizadas com carcaça em dois tons, slot de cartucho, detalhe cromático característico de cada geração e contraste preservado em temas claro e escuro.
   - `studio-scene`, `studio-game`, `studio-files`, `studio-logic`, `studio-art`, `studio-fx`, `studio-debug`: pictogramas com base sólida suave + elemento funcional nítido e sem ruído.
2. **Nível Ferramenta & Ação (`16–20px`):**
   - Novos ícones semânticos dedicados: `import`, `path` (curva Bézier com alças), `line` (segmento com endpoints), `playtest` (cartucho/play para compilar e rodar), `tilemap`, `lock`, `unlock`, `eye`, `chevron-up`, `chevron-down`, `close`, `sword` (caixa de ataque), `ruler` (normalizar), `puzzle` (extrair tiles).
3. **Nível Micro-indicador (`12–14px`):**
   - `eye`/`eye-off`, `lock`/`unlock`, `warning-triangle`, `check-circle`, `close`, `sound`, `sword` substituindo todos os emojis e glifos Unicode desalinhados.

---

## 3. Roadmap de Execução

| Fase | Escopo | Arquivos-alvo | Estado |
| --- | --- | --- | --- |
| **Frente 1** | Fundação vetorial em `Icon.tsx` (novos ícones semânticos + consoles inspirados em KyleBing), consoles no `ProjectStartWizard.tsx` e desambiguação na TopBar/Canvas/PixelEditor | `src/components/common/Icon.tsx`, `src/components/common/ProjectStartWizard.tsx`, `src/App.tsx`, `src/components/viewport/CanvasAuthoringBar.tsx`, `src/components/artstudio/PixelEditor.tsx`, `src/styles/index.css` | Concluída |
| **Frente 2** | Substituição completa de emojis/Unicode por `<Icon />` nos painéis e overlays | `LayerPanel.tsx`, `HierarchyPanel.tsx`, `InspectorPanel.tsx`, `HudTextInspector.tsx`, `PalettePanel.tsx`, `DeliveryPanel.tsx`, `CharacterTimelinePanel.tsx`, `ViewportPanel.tsx`, `RuntimeInspectOverlay.tsx`, `TestAdjustPanel.tsx`, `ContextualPalette.tsx`, `StudioContextBar.tsx` | Concluída |
| **Frente 3** | Polimento de shell (ícone `menu` na `UnifiedTopBar`, legibilidade do `WorkspaceActivityBar`, contraste/alinhamento dos triggers) + suíte de testes | `UnifiedTopBar.tsx`, `WorkspaceActivityBar.tsx`, `src/components/common/Icon.test.tsx`, testes existentes | Concluída |
| **Frente 4 (futura)** | Revisão do ícone do executável (`scripts/create-icon-v2.mjs` / `src-tauri/icons/`) e consolidação dos overrides legados em `src/styles/index.css` | `scripts/create-icon-v2.mjs`, `src/styles/index.css` | Planejado |

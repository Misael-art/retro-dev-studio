import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Icon, { type IconName } from "./Icon";
import ProjectStartWizard from "./ProjectStartWizard";
import UnifiedTopBar from "./UnifiedTopBar";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ALL_ICONS: IconName[] = [
  "studio-scene", "studio-game", "studio-files", "studio-logic",
  "studio-art", "studio-fx", "studio-debug",
  "console-megadrive", "console-snes", "console-sms",
  "cursor", "brush", "eraser", "collision", "save", "pause", "export", "import",
  "playtest", "path", "line", "tilemap", "swap",
  "fill-color", "color-picker", "circle", "crop", "minus",
  "mirror-horizontal", "mirror-vertical", "scale-area", "warp-area", "rotate-area",
  "flash", "keyboard", "fork", "arrows", "jump", "sound", "music", "variable",
  "calculator", "eye", "eye-off", "lock", "unlock", "close", "chevron-up", "chevron-down",
  "sword", "ruler", "puzzle", "spawn", "film", "camera", "grid", "clock", "layers",
  "chip", "undo", "redo", "organize", "link", "group", "bug", "check-circle", "drag",
  "folder", "gamepad", "info-circle", "magic-wand", "maximize", "menu", "network",
  "open-new-window", "palette", "pin", "pin-slash", "play", "refresh", "search",
  "settings", "sidebar-collapse", "sidebar-expand", "square", "terminal", "warning-triangle",
];

describe("Icon system & UI iconography", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("exposes named icons and keeps decorative geometry out of the reading order", () => {
    act(() => root.render(<>
      <span id="tool">Pintar</span>
      <Icon name="brush" aria-labelledby="tool" />
      <Icon name="save" aria-label="Salvar" />
      <Icon name="pause" />
    </>));
    expect(container.querySelectorAll('svg[role="img"]:not([aria-hidden])')).toHaveLength(2);
    expect(container.querySelector('[data-icon="pause"]')?.getAttribute("aria-hidden")).toBe("true");
    expect(container.querySelectorAll('svg[focusable="false"]')).toHaveLength(3);
  });

  it("renders every registered IconName with valid SVG geometry", () => {
    act(() => {
      root.render(
        <div>
          {ALL_ICONS.map((name) => (
            <Icon key={name} name={name} size={24} />
          ))}
        </div>
      );
    });

    for (const name of ALL_ICONS) {
      const svg = container.querySelector(`svg[data-icon="${name}"]`);
      expect(svg, `missing svg for ${name}`).not.toBeNull();
      expect(svg?.querySelectorAll("path, rect, circle, g").length).toBeGreaterThan(0);
    }
  });

  it("renders dedicated console icons for MD, SNES, and SMS in ProjectStartWizard", () => {
    act(() => {
      root.render(
        <ProjectStartWizard
          activeProject={false}
          busy={false}
          loading={false}
          name="demo"
          target="megadrive"
          templates={[]}
          selectedTemplate={null}
          canCreateSelected={false}
          profiles={[]}
          selectedProfile={null}
          destination="/tmp/demo"
          collision={null}
          suggestedName={null}
          error=""
          firstSuccess={null}
          advancedTemplates={null}
          importDetails={null}
          onName={vi.fn()}
          onTarget={vi.fn()}
          onTemplate={vi.fn()}
          onProfile={vi.fn()}
          onBegin={vi.fn()}
          onCreate={vi.fn()}
          onImport={vi.fn()}
          onOpen={vi.fn()}
          onNewSmsFighter={vi.fn()}
          onOpenSmsForge={vi.fn()}
          onOpenDetected={vi.fn()}
          onSuggestedName={vi.fn()}
          onChooseImportDestination={vi.fn()}
          onClose={vi.fn()}
        />
      );
    });

    const newBtn = container.querySelector('[data-testid="wizard-intent-template"]') as HTMLButtonElement;
    act(() => newBtn.click());

    expect(container.querySelector('[data-testid="wizard-target-megadrive"] svg[data-icon="console-megadrive"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="wizard-target-snes"] svg[data-icon="console-snes"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="wizard-target-sms"] svg[data-icon="console-sms"]')).not.toBeNull();
  });

  it("renders menu icon inside UnifiedTopBar trigger", () => {
    act(() => {
      root.render(
        <UnifiedTopBar
          appName="RetroDev Studio"
          breadcrumbs={["Projeto", "Cena"]}
          menuSections={[]}
        />
      );
    });
    const trigger = container.querySelector('[data-testid="unified-topbar-menu-trigger"]');
    expect(trigger?.querySelector('svg[data-icon="menu"]')).not.toBeNull();
  });
});

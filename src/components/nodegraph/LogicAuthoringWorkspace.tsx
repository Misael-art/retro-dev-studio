import { lazy, Suspense, useRef, type ReactNode } from "react";
import { Group, Panel, type PanelImperativeHandle } from "react-resizable-panels";
import { useCodeFocusStore } from "../../core/codeFocusStore";
import { useEditorStore } from "../../core/store/editorStore";
import PoseDurationField from "../artstudio/PoseDurationField";
import LayoutSplitter from "../common/LayoutSplitter";
import { InstanceCodeView, LogicViewTabs } from "./InstanceCodeView";

const NodeGraphEditor = lazy(() => import("./NodeGraphEditor"));

export default function LogicAuthoringWorkspace({ showNativePoses, code }: { showNativePoses: boolean; code?: ReactNode }) {
  const view = useCodeFocusStore((state) => state.logicView);
  const session = useEditorStore(s => JSON.stringify([s.projectSessionId, s.activeProjectDir, s.activeScenePath]));
  const codePanel = useRef<PanelImperativeHandle | null>(null);
  const lastCodeWidth = useRef(42);
  return (
    <div className="flex h-full w-full flex-col">
      <LogicViewTabs />
      <div id={`logic-view-panel-${view}`} role="tabpanel" aria-labelledby={`logic-view-tab-${view}`} className="min-h-0 flex-1">
        <Group orientation="horizontal" id="logic-authoring-panes" className="h-full" onLayoutChanged={(sizes) => {
          if (view === "split" && sizes["logic-code"] && sizes["logic-nodes"]) lastCodeWidth.current = sizes["logic-code"];
        }}>
            <Panel key="nodes" id="logic-nodes" defaultSize={view === "split" ? `${100 - lastCodeWidth.current}%` : "100%"}
              style={view === "code" ? { display: "none" } : undefined} minSize={view === "split" ? "36%" : 0} className="overflow-hidden">
              <div className="flex h-full min-h-0 flex-col">
                {showNativePoses ? <div className="shrink-0 border-b border-[#313244] px-2 py-1"><PoseDurationField testId="nodes-pose-duration" /></div> : null}
                <div className="relative min-h-0 flex-1">
                  <Suspense fallback={<p className="p-3 text-sm">Carregando Nós…</p>}>
                    <NodeGraphEditor key={session} />
                  </Suspense>
                </div>
              </div>
            </Panel>
          {view === "split" ? (
            <LayoutSplitter key="divider" id="logic-view-divider" ariaLabel="Redimensionar Nós e Código" onResizeIntent={(intent) => {
              const panel = codePanel.current;
              if (!panel) return;
              if (intent.type === "step") panel.resize(panel.getSize().inPixels - intent.delta);
              else if (intent.type === "minimum") panel.resize("28%");
              else if (intent.type === "maximum") panel.resize("64%");
              else panel.resize("42%");
            }} />
          ) : null}
          {view === "split" || view === "code" ? (
            <Panel key="code" id="logic-code" panelRef={codePanel} defaultSize={view === "split" ? `${lastCodeWidth.current}%` : "100%"}
              minSize={view === "split" ? "28%" : 0} className="overflow-hidden">
              {code ?? <InstanceCodeView />}
            </Panel>
          ) : null}
        </Group>
      </div>
    </div>
  );
}

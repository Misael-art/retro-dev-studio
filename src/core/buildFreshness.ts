// Estado verificável da última mudança (Experimental, REQ-21). Mudar o conteúdo não implica que a ROM
// em execução já mudou: o rótulo só diz "Confirmado na ROM atual" quando o build da revisão atual
// é exatamente a ROM carregada no core.
export type BuildFreshness =
  | { kind: "no-build"; label: string }
  | { kind: "rebuild-needed"; label: string }
  | { kind: "running-previous"; label: string }
  | { kind: "built-not-running"; label: string }
  | { kind: "tested"; label: string }
  | { kind: "confirmed"; label: string };

export function describeBuildFreshness(input: {
  scopeIssue?: string | null;
  sceneRevision: number;
  lastBuildSceneRevision: number | null;
  builtRomSha256: string | null;
  runningRomSha256: string | null;
  testedBuild?: { romSha256: string; sceneRevision: number } | null;
  nativeCode?: { revision: number; builtRevision: number } | null;
}): BuildFreshness {
  if (input.scopeIssue) return { kind: "rebuild-needed", label: input.scopeIssue };
  const { sceneRevision, lastBuildSceneRevision, builtRomSha256, runningRomSha256 } = input;
  if (input.nativeCode && builtRomSha256) {
    if (input.nativeCode.revision !== input.nativeCode.builtRevision) {
      return { kind: "rebuild-needed", label: "Código C alterado · recompile antes de revisar/exportar" };
    }
    if (runningRomSha256 === builtRomSha256) return { kind: "confirmed", label: "Último build C em execução · cena de referência" };
    if (runningRomSha256) return { kind: "running-previous", label: "Executando outra ROM · último build C preservado" };
    if (input.testedBuild?.romSha256 === builtRomSha256) return { kind: "tested", label: "Último build C testado · cena de referência" };
    return { kind: "built-not-running", label: "Último build C pronto · ainda não executado" };
  }
  if (lastBuildSceneRevision === null || !builtRomSha256) {
    return { kind: "no-build", label: "Prévia atualizada · ainda sem build nesta sessão" };
  }
  if (sceneRevision !== lastBuildSceneRevision) {
    return runningRomSha256
      ? { kind: "running-previous", label: "Recompilação necessária · executando build anterior" }
      : { kind: "rebuild-needed", label: "Prévia atualizada · recompilação necessária" };
  }
  if (!runningRomSha256) {
    if (input.testedBuild?.romSha256 === builtRomSha256 && input.testedBuild.sceneRevision === lastBuildSceneRevision) {
      return { kind: "tested", label: "Build atual testado · execução encerrada" };
    }
    return { kind: "built-not-running", label: "Build atual pronto · ainda não executado" };
  }
  if (runningRomSha256 !== builtRomSha256) {
    return { kind: "running-previous", label: "Executando build anterior" };
  }
  return { kind: "confirmed", label: "Confirmado na ROM atual" };
}

/** Reject evidence from a different build context before considering SHA equality. */
export function buildScopeIssue(state: import("./store/editorStore").StoreState): string | null {
  const { lastBuildArtifact: artifact, lastBuildFailure: failure, lastBuildSourceMap: map } = state;
  if (failure && failure.projectDir === state.activeProjectDir && failure.projectSessionId === state.projectSessionId
    && failure.sceneRevision === state.sceneRevision && failure.target === state.activeTarget
    && failure.scenePath === state.activeScenePath) return "Falha na compilação desta revisão · compile novamente";
  const target = artifact ? artifact.target : map?.target;
  if (target && target !== state.activeTarget) return "ROM de outro console · compile para o console atual";
  if ((artifact?.projectDir && artifact.projectDir !== state.activeProjectDir)
    || (artifact?.projectSessionId != null && artifact.projectSessionId !== state.projectSessionId && artifact.nativeCodeRevision == null)) {
    return "ROM de outra sessão do projeto · compile novamente";
  }
  return null;
}

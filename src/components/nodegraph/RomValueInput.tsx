import { useEffect, useRef, useState } from "react";

interface Props {
  testId: string;
  label: string;
  value: number | string;
  /** "min..max" do campo (faixa segura vinda do núcleo); só informativo e para sinalizar fora da faixa. */
  faixa?: string;
  onCommit: (value: number) => void;
}

/**
 * Campo numérico de um nó editável da ponte ROM ↔ nodes. Permite digitar negativos (o "-" sozinho não
 * vira 0), só confirma inteiros e NÃO limita o valor: fora da faixa o valor entra no grafo e a ponte
 * mostra o problema, em vez de o campo corrigir em silêncio.
 */
export default function RomValueInput({ testId, label, value, faixa, onCommit }: Props) {
  const [text, setText] = useState(String(value));
  useEffect(() => {
    setText(String(value));
  }, [value]);
  const m = faixa ? /^(-?\d+)\.\.(-?\d+)$/.exec(faixa) : null;
  const n = /^-?\d+$/.test(text.trim()) ? Number(text.trim()) : null;
  const fora = n !== null && m !== null && (n < Number(m[1]) || n > Number(m[2]));
  const invalido = n === null || fora;
  return (
    <input
      data-testid={testId}
      aria-label={label}
      aria-invalid={invalido}
      title={faixa ? `faixa segura ${faixa}` : undefined}
      inputMode="numeric"
      value={text}
      onMouseDown={(event) => event.stopPropagation()}
      onChange={(event) => {
        const next = event.target.value;
        setText(next);
        if (/^-?\d+$/.test(next.trim())) onCommit(Number(next.trim()));
      }}
      onBlur={() => {
        if (n === null) setText(String(value));
      }}
      className={`w-20 rounded border bg-[#11111b] px-1 py-0.5 text-right font-mono text-[#cdd6f4] outline-none focus:border-[#f9e2af] ${invalido ? "border-[#f38ba8]" : "border-[#a6e3a1]/60"}`}
    />
  );
}

interface IntegerParamProps {
  testId: string;
  label?: string;
  value: number | string;
  min: number;
  max: number;
  className?: string;
  onCommit: (value: number) => void;
}

/**
 * Inteiro de nó (`sprite_move`, velocidade, regras). O "-" sozinho não vira 0:
 * um campo controlado com `parseInt(texto) || 0` apagava o sinal antes do dígito
 * (TPL-13). Fora da faixa o rascunho permanece até o foco sair; aí o limite entra.
 * Seta no campo move o cursor e não é comando do jogo.
 */
export function IntegerParamInput({ testId, label, value, min, max, className, onCommit }: IntegerParamProps) {
  const [text, setText] = useState(String(value));
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(String(value));
  }, [value]);

  const commit = (raw: string, force: boolean) => {
    const trimmed = raw.trim();
    if (!/^[+-]?\d+$/.test(trimmed)) {
      if (force) setText(String(value));
      return;
    }
    const parsed = Number.parseInt(trimmed, 10);
    if (parsed < min || parsed > max) {
      if (!force) return;
      const clamped = Math.min(max, Math.max(min, parsed));
      setText(String(clamped));
      if (clamped !== Number(value)) onCommit(clamped);
      return;
    }
    if (parsed !== Number(value)) onCommit(parsed);
    if (force) setText(String(parsed));
  };

  return (
    <input
      data-testid={testId}
      aria-label={label}
      inputMode="numeric"
      value={text}
      onMouseDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onFocus={() => { focused.current = true; }}
      onBlur={(event) => {
        focused.current = false;
        commit(event.currentTarget.value, true);
      }}
      onChange={(event) => {
        const next = event.target.value;
        setText(next);
        commit(next, false);
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Enter") {
          event.preventDefault();
          commit(event.currentTarget.value, true);
        }
      }}
      className={className}
    />
  );
}

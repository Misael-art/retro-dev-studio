interface Props {
  id: string;
  label?: string;
  text: string;
  disabled?: boolean;
  change: (text: string) => void;
  apply: () => void;
  discard: () => void;
  onBlur?: () => void;
}

export default function CodeRegionInput({ id, label, text, disabled, change, apply, discard, onBlur }: Props) {
  return <textarea id={id} data-testid={id} aria-label={label} value={text} spellCheck={false}
    disabled={disabled} rows={Math.min(16, Math.max(2, text.split("\n").length))}
    onChange={event => change(event.target.value)} onBlur={onBlur}
    onKeyDown={event => {
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); apply(); }
      if (event.key === "Escape") discard();
    }}
    className="block w-full resize-y rounded bg-[var(--rds-surface-input)] px-2 py-1 font-mono text-xs text-[var(--rds-text-primary)] outline-none focus:ring-1 focus:ring-[var(--rds-focus-ring)]" />;
}

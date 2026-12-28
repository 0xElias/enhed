import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, RotateCcw } from "lucide-react";
import { parseEuroToCent } from "../../lib/format";
import { useEscapeKey } from "../../lib/useEscapeKey";
import type { Einheit, Objekt } from "../../types/domain";
import { SegmentedControl } from "./ActionControls";

type Selection = number | "";

interface FilterColumnProps {
  label: string;
  count: number;
  results: number | null;
  reset: () => void;
  right?: boolean;
  children: ReactNode;
}

// Das Portal liegt außerhalb der scrollbaren Tabelle. Auch bei großer Schrift
// und kurzen Fenstern bleiben die Filter und der Abschluss erreichbar.
export function FilterColumn({ label, count, results, reset, right, children }: FilterColumnProps) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();
  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }
  useEscapeKey(open, close);

  function position() {
    if (!trigger.current || !panel.current) return;
    const rect = trigger.current.getBoundingClientRect();
    const width = panel.current.offsetWidth;
    const left = right ? rect.right - width : rect.left;
    const top = Math.max(12, Math.min(rect.bottom + 6, window.innerHeight - 300));
    panel.current.style.left = Math.max(12, Math.min(left, window.innerWidth - width - 12)) + "px";
    panel.current.style.top = top + "px";
    panel.current.style.maxHeight = window.innerHeight - top - 12 + "px";
  }
  useLayoutEffect(position);
  useLayoutEffect(() => {
    if (!open) return;
    function dismiss(event: Event) {
      const target = event.target as Node;
      if (!panel.current?.contains(target) && !trigger.current?.contains(target)) setOpen(false);
    }
    panel.current?.querySelector<HTMLElement>("input[type=search], select, input, button")?.focus({ preventScroll: true });
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    window.addEventListener("scroll", position, true);
    window.addEventListener("resize", position);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
      window.removeEventListener("scroll", position, true);
      window.removeEventListener("resize", position);
    };
  }, [open, right]);

  return (
    <th scope="col" className={right ? "py-2.5 px-3 text-right" : "py-2.5 px-3"}>
      <button
        ref={trigger}
        type="button"
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={open ? id : undefined}
        title={label + " filtern"}
        onClick={() => setOpen(!open)}
        className={`inline-flex items-center gap-1.5 rounded px-1.5 py-2 -mx-1.5 -my-2 uppercase tracking-wide hover:bg-[var(--bg-hover)] ${count || open ? "text-[var(--accent-text)]" : ""}`}
      >
        {label}
        {count > 0 && (
          <span className="rounded-full bg-[var(--accent)] px-1.5 text-[var(--accent-fg)] tabular-nums">
            {count}<span className="sr-only"> Filter aktiv</span>
          </span>
        )}
        <ChevronDown className={`size-3.5 shrink-0 ${open ? "rotate-180" : ""}`} />
      </button>
      {open && createPortal(
        <div
          ref={panel}
          id={id}
          role="dialog"
          aria-label={label + " filtern"}
          className="surface-panel fixed z-50 flex w-[21rem] max-w-[calc(100vw-24px)] flex-col overflow-hidden shadow-lg text-sm text-[var(--text-secondary)]"
        >
          <div className="space-y-3 overflow-y-auto p-4">{children}</div>
          <div className="flex items-center justify-between gap-2 border-t border-[var(--border-hairline)] px-3 py-2">
            <button type="button" className="btn-ghost text-xs" disabled={!count} onClick={reset}>
              Zurücksetzen
            </button>
            <button type="button" className="btn-secondary text-xs tabular-nums" onClick={close}>
              <span aria-live="polite">{results === null ? "Fertig" : results + " Treffer"}</span>
            </button>
          </div>
        </div>,
        document.body,
      )}
    </th>
  );
}

export function YearFilter({ years, value, onChange }: {
  years: number[];
  value: Selection;
  onChange: (year: Selection) => void;
}) {
  return (
    <select aria-label="Zeitraum wählen" value={value}
      onChange={(e) => onChange(Number(e.target.value) || "")}
      className="input-field w-auto py-1.5 text-sm font-medium tabular-nums">
      <option value="">Alle Jahre</option>
      {years.map((year) => <option key={year} value={year}>Jahr {year}</option>)}
    </select>
  );
}

export function ResetFilters({ count, reset }: { count: number; reset: () => void }) {
  return (
    <button type="button" onClick={reset} disabled={!count}
      className="btn-ghost text-xs tabular-nums disabled:invisible">
      <RotateCcw className="size-3.5" />
      Filter zurücksetzen ({count})
    </button>
  );
}

export function SearchFilter({ label, value, onChange }: {
  label: string;
  value: string;
  onChange: (text: string) => void;
}) {
  return (
    <label className="block text-xs font-medium">
      {label}
      <input type="search" placeholder="Suchen …" value={value} onChange={(e) => onChange(e.target.value)}
        className="input-field mt-1.5" />
    </label>
  );
}

export function PropertyFilter({ objekte, einheiten, objektId, einheitId, onObjekt, onEinheit }: {
  objekte: Objekt[];
  einheiten: Einheit[];
  objektId: Selection;
  einheitId: Selection;
  onObjekt: (id: Selection) => void;
  onEinheit: (id: Selection) => void;
}) {
  return (
    <>
      <label className="block">Objekt
        <select className="input-field mt-1" value={objektId} onChange={(e) => {
          const next = Number(e.target.value) || "";
          onObjekt(next);
          if (!einheiten.some((u) => u.id === einheitId && u.objekt_id === next)) onEinheit("");
        }}>
          <option value="">Alle Objekte</option>
          {objekte.map((o) => <option key={o.id} value={o.id}>{o.bezeichnung}</option>)}
        </select>
      </label>
      <label className="block">Einheit
        <select className="input-field mt-1" value={einheitId} onChange={(e) => onEinheit(Number(e.target.value) || "")}>
          <option value="">Alle Einheiten</option>
          {objekte.filter((o) => !objektId || o.id === objektId).map((o) => (
            <optgroup key={o.id} label={o.bezeichnung}>
              {einheiten.filter((u) => u.objekt_id === o.id).map((u) => (
                <option key={u.id} value={u.id}>{u.bezeichnung}</option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
    </>
  );
}

export function useAmountFilter() {
  const [direction, setDirection] = useState<"alle" | "einnahmen" | "ausgaben">("alle");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const min = parseEuroToCent(from);
  const max = parseEuroToCent(to);
  const count = [direction !== "alle", from.trim(), to.trim()].filter(Boolean).length;
  const invalid = (from.trim() && (min === null || min < 0)) || (to.trim() && (max === null || max < 0));
  const matches = useMemo(() => (cent: number) =>
    (direction !== "einnahmen" || cent > 0) && (direction !== "ausgaben" || cent < 0) &&
    (min === null || min < 0 || Math.abs(cent) >= min) &&
    (max === null || max < 0 || Math.abs(cent) <= max), [direction, min, max]);

  function reset() {
    setDirection("alle");
    setFrom("");
    setTo("");
  }
  const controls = (
    <>
      <SegmentedControl ariaLabel="Richtung" size="sm" options={[
        { value: "alle", label: "Alle" },
        { value: "einnahmen", label: "Einnahmen" },
        { value: "ausgaben", label: "Ausgaben" },
      ]} value={direction} onChange={setDirection} />
      <div className="grid grid-cols-2 gap-3 text-xs">
        <label>Mindestbetrag (€)
          <input className="input-field mt-1 tabular-nums" inputMode="decimal" value={from}
            placeholder="z. B. 100" onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label>Höchstbetrag (€)
          <input className="input-field mt-1 tabular-nums" inputMode="decimal" value={to}
            placeholder="z. B. 2500" onChange={(e) => setTo(e.target.value)} />
        </label>
      </div>
      <div className="flex flex-wrap gap-1">
        {[0, 100, 500, 1000].map((n) => (
          <button type="button" key={n} onClick={() => setFrom(n ? String(n) : "")}
            aria-pressed={n ? min === n * 100 : !from}
            className="rounded-md px-2 py-1.5 text-xs font-medium tabular-nums hover:bg-[var(--bg-hover)] aria-pressed:bg-[var(--accent-soft)] aria-pressed:text-[var(--accent-text)]">
            {n ? "Ab " + n.toLocaleString("de-DE") + " €" : "Kein Mindestbetrag"}
          </button>
        ))}
      </div>
      {invalid ? (
        <p role="alert">Bitte Beträge ohne Minuszeichen eingeben, z. B. 25,50. Ungültige Grenzen werden ignoriert.</p>
      ) : min !== null && max !== null && min > max && (
        <p role="alert">Der Mindestbetrag ist größer als der Höchstbetrag.</p>
      )}
    </>
  );
  return { count, matches, reset, controls };
}

import type { AbschlussTab } from "../types/domain";
import { AnlageVView } from "./AnlageVView";
import { NkAbrechnungView } from "./NkAbrechnungView";
import { ZaehlerView, type ZaehlerViewProps } from "./ZaehlerView";

interface AbschlussViewProps extends ZaehlerViewProps {
  activeTab: AbschlussTab;
  onTabChange: (tab: AbschlussTab) => void;
  onOpenBuchung?: (buchungId: number) => void;
  onOpenFinanzierungen?: () => void;
}

const TABS: { id: AbschlussTab; label: string }[] = [
  { id: "steuer", label: "Steuer (Anlage V)" },
  { id: "nk", label: "NK-Abrechnung" },
  { id: "zaehler", label: "Zähler" },
];

export function AbschlussView({
  activeTab,
  onTabChange,
  onOpenBuchung,
  onOpenFinanzierungen,
  ...zaehlerProps
}: AbschlussViewProps) {
  return (
    <div className="w-full space-y-5">
      <div className="space-y-4">
        <div className="min-w-0 min-h-[3.5rem] flex flex-col justify-center">
          <h1 className="text-2xl font-bold tracking-[-0.025em] text-[var(--text-primary)]">
            Abschluss &amp; Steuer
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Steuerliche Jahresauswertung (Anlage V), Betriebskostenabrechnung
            (BetrKV) und Zählerstände.
          </p>
        </div>

        <div
          className="flex flex-wrap items-end gap-x-6 gap-y-1 border-b border-[var(--border-hairline)] min-h-[2.75rem]"
          role="tablist"
          aria-label="Abschluss und Steuer"
        >
          {TABS.map((tab) => {
            const aktiv = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={aktiv}
                onClick={() => onTabChange(tab.id)}
                className={`-mb-px border-b-2 pb-2.5 text-sm font-medium transition-colors cursor-pointer ${
                  aktiv
                    ? "border-[var(--accent)] text-[var(--accent-text)]"
                    : "border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {activeTab === "steuer" ? (
        <AnlageVView
          embedded
          onOpenBuchung={onOpenBuchung}
          onOpenFinanzierungen={onOpenFinanzierungen}
        />
      ) : activeTab === "nk" ? (
        <NkAbrechnungView />
      ) : (
        <ZaehlerView {...zaehlerProps} />
      )}
    </div>
  );
}

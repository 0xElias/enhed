import type { BelegeImportTab } from "../types/domain";
import { BankImportView } from "./BankImportView";
import { BelegeView } from "./BelegeView";

interface BelegeImportViewProps {
  focusBelegId?: number | null;
  onFocusBelegHandled?: () => void;
  activeTab: BelegeImportTab;
  onTabChange: (tab: BelegeImportTab) => void;
}

const TABS: { id: BelegeImportTab; label: string }[] = [
  { id: "belege", label: "Belege" },
  { id: "bankimport", label: "Kontoauszug (CSV)" },
];

export function BelegeImportView({
  activeTab,
  focusBelegId,
  onFocusBelegHandled,
  onTabChange,
}: BelegeImportViewProps) {
  return (
    <div className="w-full space-y-5">
      <div className="space-y-4">
        <div className="min-w-0 min-h-[3.5rem] flex flex-col justify-center">
          <h1 className="text-2xl font-bold tracking-[-0.025em] text-[var(--text-primary)]">
            Belege &amp; Import
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Legen Sie Rechnungen ab oder gleichen Sie Zahlungen aus dem Kontoauszug Ihrer Bank ab.
          </p>
        </div>

        <div
          className="flex flex-wrap items-end gap-x-6 gap-y-1 border-b border-[var(--border-hairline)] min-h-[2.75rem]"
          role="tablist"
          aria-label="Belege und Import"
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

      {activeTab === "belege" ? (
        <BelegeView embedded focusBelegId={focusBelegId} onFocusBelegHandled={onFocusBelegHandled} />
      ) : (
        <BankImportView embedded />
      )}
    </div>
  );
}

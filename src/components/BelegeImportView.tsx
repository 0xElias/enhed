import type { BelegeImportTab } from "../types/domain";
import { BankImportView } from "./BankImportView";
import { BelegeView } from "./BelegeView";

interface BelegeImportViewProps {
  activeTab: BelegeImportTab;
  onTabChange: (tab: BelegeImportTab) => void;
  initialFile?: File | null;
  onInitialFileHandled?: () => void;
}

const TABS: { id: BelegeImportTab; label: string }[] = [
  { id: "belege", label: "Belege" },
  { id: "bankimport", label: "Bank-CSV" },
];

export function BelegeImportView({
  activeTab,
  onTabChange,
  initialFile,
  onInitialFileHandled,
}: BelegeImportViewProps) {
  return (
    <div className="w-full space-y-5">
      <div className="space-y-4">
        <div>
          <h1 className="text-2xl font-bold tracking-[-0.025em] text-[var(--text-primary)]">
            Belege &amp; Import
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Belege hochladen und SHA-256-gesichert ablegen oder Bank-CSVs
            einlesen und abgleichen.
          </p>
        </div>

        <div
          className="flex items-center gap-6 border-b border-[var(--border-hairline)]"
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
        <BelegeView
          embedded
          initialFile={initialFile}
          onInitialFileHandled={onInitialFileHandled}
        />
      ) : (
        <BankImportView embedded />
      )}
    </div>
  );
}

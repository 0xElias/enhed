import type { BelegeImportTab } from "../types/domain";
import { BankImportView } from "./BankImportView";
import { BelegeView } from "./BelegeView";
import { PageHeader } from "./ui/PageHeader";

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
      <PageHeader
        title="Belege & Import"
        subtitle="Legen Sie Rechnungen ab oder gleichen Sie Zahlungen aus dem Kontoauszug Ihrer Bank ab."
        tabs={{
          ariaLabel: "Belege und Import",
          items: TABS,
          activeTab,
          onTabChange,
        }}
      />

      {activeTab === "belege" ? (
        <BelegeView embedded focusBelegId={focusBelegId} onFocusBelegHandled={onFocusBelegHandled} />
      ) : (
        <BankImportView embedded />
      )}
    </div>
  );
}

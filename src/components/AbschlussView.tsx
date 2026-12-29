import type { AbschlussTab } from "../types/domain";
import { AnlageVView } from "./AnlageVView";
import { NkAbrechnungView } from "./NkAbrechnungView";
import { PageHeader } from "./ui/PageHeader";
import { ZaehlerView, type ZaehlerViewProps } from "./ZaehlerView";

interface AbschlussViewProps extends ZaehlerViewProps {
  activeTab: AbschlussTab;
  onTabChange: (tab: AbschlussTab) => void;
  onOpenBuchung?: (buchungId: number) => void;
  onOpenFinanzierungen?: () => void;
}

const TABS: { id: AbschlussTab; label: string }[] = [
  { id: "steuer", label: "Steuer (Anlage V)" },
  { id: "nk", label: "Nebenkostenabrechnung" },
  { id: "zaehler", label: "Zählerstände" },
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
      <PageHeader
        title="Abschluss & Steuer"
        subtitle="Bereiten Sie die Anlage V vor, rechnen Sie Nebenkosten ab oder erfassen Sie Zählerstände."
        tabs={{
          ariaLabel: "Abschluss und Steuer",
          items: TABS,
          activeTab,
          onTabChange,
        }}
      />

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

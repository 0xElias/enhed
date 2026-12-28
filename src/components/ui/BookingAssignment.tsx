import { formatDatum } from "../../lib/format";
import type { Objekt, Einheit, Vertrag } from "../../types/domain";

interface AssignmentProps {
  objekte: Objekt[];
  einheiten: Einheit[];
  vertraege: Vertrag[];
  objektId: number;
  einheitId: number | null;
  vertragId: number | null;
  onObjekt: (id: number) => void;
  onEinheit: (id: number | null) => void;
  onVertrag: (id: number | null) => void;
  showVertrag?: boolean;
}

export function BookingAssignment({
  objekte, einheiten, vertraege, objektId, einheitId, vertragId,
  onObjekt, onEinheit, onVertrag, showVertrag = true,
}: AssignmentProps) {
  const units = einheiten.filter((e) => e.objekt_id === objektId);
  const contracts = vertraege.filter((v) =>
    units.some((e) => e.id === v.einheit_id) && (!einheitId || v.einheit_id === einheitId),
  );
  const invalid = vertragId && !contracts.some((v) => v.id === vertragId);
  const label = "block min-w-0 text-xs font-semibold text-[var(--text-secondary)]";
  return (
    <>
      <label className={label}>Objekt *
        <select required value={objektId} className="input-field mt-1 font-normal"
          onChange={(e) => {
            onObjekt(Number(e.target.value));
            onEinheit(null);
            onVertrag(null);
          }}>
          {objekte.map((o) => <option key={o.id} value={o.id}>{o.bezeichnung}</option>)}
        </select>
      </label>
      <label className={label}>Einheit (optional)
        <select value={einheitId ?? ""} className="input-field mt-1 font-normal"
          onChange={(e) => {
            onEinheit(Number(e.target.value) || null);
            onVertrag(null);
          }}>
          <option value="">Gesamtobjekt</option>
          {units.map((u) => <option key={u.id} value={u.id}>{u.bezeichnung}</option>)}
        </select>
      </label>
      {showVertrag && (
        <label className={label}>Vertrag (optional)
          <select value={invalid ? "" : vertragId ?? ""} required={Boolean(invalid)}
            className="input-field mt-1 font-normal"
            onChange={(e) => {
              const v = contracts.find((v) => v.id === Number(e.target.value));
              onVertrag(v?.id ?? null);
              if (v) onEinheit(v.einheit_id);
            }}>
            {invalid && <option value="" disabled>Bitte Vertrag prüfen</option>}
            <option value={invalid ? "none" : ""}>Kein Vertrag</option>
            {contracts.map((v) => (
              <option key={v.id} value={v.id}>
                {v.mietername} · {units.find((u) => u.id === v.einheit_id)?.bezeichnung} · ab {formatDatum(v.vertragsbeginn)}
              </option>
            ))}
          </select>
        </label>
      )}
    </>
  );
}

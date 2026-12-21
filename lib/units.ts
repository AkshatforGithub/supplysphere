import { ceil4, round4 } from "./num";
import { q, type Db } from "./db";

export type Conversion = { item_id: number | null; from_unit: string; to_unit: string; factor: number };
export type UnitInfo = { code: string; discrete: boolean };

/** Factor that turns 1 `from` into `to` for this item, using item rules first, then global ones (either direction). */
export function factorFor(itemId: number, from: string, to: string, convs: Conversion[]): number | null {
  if (from === to) return 1;
  const scoped = [convs.filter((c) => c.item_id === itemId), convs.filter((c) => c.item_id === null)];
  for (const set of scoped) {
    const direct = set.find((c) => c.from_unit === from && c.to_unit === to);
    if (direct) return Number(direct.factor);
    const inverse = set.find((c) => c.from_unit === to && c.to_unit === from);
    if (inverse) return 1 / Number(inverse.factor);
  }
  return null;
}

export class UnitError extends Error {}

/**
 * Convert qty in `unit` into the item's base unit. Discrete base units (ea, box) are rounded up:
 * you cannot issue 2.3 bearings.
 */
export function toBase(
  item: { id: number; base_unit: string },
  qty: number,
  unit: string,
  convs: Conversion[],
  units: UnitInfo[],
): number {
  const f = factorFor(item.id, unit, item.base_unit, convs);
  if (f === null) throw new UnitError(`No conversion from ${unit} to ${item.base_unit} for item ${item.id}`);
  const raw = qty * f;
  const discrete = units.find((u) => u.code === item.base_unit)?.discrete ?? false;
  return discrete ? Math.ceil(round4(raw)) : ceil4(raw);
}

export async function loadUnits(db?: Db) {
  const [convs, units] = await Promise.all([
    q<Conversion>("SELECT item_id, from_unit, to_unit, factor FROM unit_conversions", [], db),
    q<UnitInfo>("SELECT code, discrete FROM units", [], db),
  ]);
  return { convs, units };
}

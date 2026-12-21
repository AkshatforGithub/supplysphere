import { toBase, factorFor, type Conversion, type UnitInfo } from "./units";

export type BomLineInput = { component_id: number; qty: number; unit: string; scrap_pct: number };
export type ItemLite = { id: number; sku: string; kind: string; base_unit: string };

/**
 * Validate a BOM before it can be saved/activated.
 * `activeChildren` maps item id -> component ids of that item's active BOM (to find cycles across levels).
 */
export function validateBom(
  itemId: number,
  lines: BomLineInput[],
  ctx: { items: Map<number, ItemLite>; convs: Conversion[]; activeChildren: Map<number, number[]> },
): string[] {
  const errors: string[] = [];
  const item = ctx.items.get(itemId);
  if (!item) return ["Output item does not exist"];
  if (item.kind === "raw") errors.push(`${item.sku} is a raw material and cannot have a BOM`);
  if (lines.length === 0) errors.push("A BOM needs at least one component");

  const seen = new Set<number>();
  for (const l of lines) {
    const comp = ctx.items.get(l.component_id);
    if (!comp) {
      errors.push(`Component ${l.component_id} does not exist`);
      continue;
    }
    if (l.component_id === itemId) errors.push(`${comp.sku} cannot be a component of itself`);
    if (seen.has(l.component_id)) errors.push(`${comp.sku} is listed twice`);
    seen.add(l.component_id);
    if (!(l.qty > 0)) errors.push(`${comp.sku}: quantity must be greater than zero`);
    if (!(l.scrap_pct >= 0 && l.scrap_pct < 100)) errors.push(`${comp.sku}: scrap % must be between 0 and 99.99`);
    if (factorFor(comp.id, l.unit, comp.base_unit, ctx.convs) === null) {
      errors.push(`${comp.sku}: no conversion from ${l.unit} to ${comp.base_unit}`);
    }
  }

  // cycle check: walking down from each component must never reach the output item
  const reaches = (from: number, path: number[]): number[] | null => {
    if (from === itemId) return path;
    for (const child of ctx.activeChildren.get(from) ?? []) {
      if (path.includes(child)) continue;
      const found = reaches(child, [...path, child]);
      if (found) return found;
    }
    return null;
  };
  for (const l of lines) {
    if (l.component_id === itemId) continue;
    const path = reaches(l.component_id, [l.component_id]);
    if (path) {
      const skus = [itemId, ...path].map((id) => ctx.items.get(id)?.sku ?? id);
      errors.push(`Circular BOM: ${skus.join(" → ")}`);
    }
  }
  return errors;
}

/**
 * Component quantities (in each component's base unit) needed to build woQty of the output.
 * qty per output × (woQty / output_qty) × (1 + scrap%), converted, discrete units rounded up.
 */
export function explode(
  bom: { output_qty: number; lines: BomLineInput[] },
  woQty: number,
  items: Map<number, ItemLite>,
  convs: Conversion[],
  units: UnitInfo[],
): { component_id: number; qty: number }[] {
  return bom.lines.map((l) => {
    const comp = items.get(l.component_id);
    if (!comp) throw new Error(`Unknown component ${l.component_id}`);
    const gross = Number(l.qty) * (woQty / Number(bom.output_qty)) * (1 + Number(l.scrap_pct) / 100);
    return { component_id: l.component_id, qty: toBase(comp, gross, l.unit, convs, units) };
  });
}

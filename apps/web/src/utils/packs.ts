// Pack-unit display helpers for the inventory UI. The API already returns
// packDisplay/thresholdDisplay strings, but the drawers/quick-edit need live
// client-side previews as the user types, and we pluralize the pack unit here
// (the server stores it singular, e.g. "bag").

interface PackFields {
  packSize: number
  unit: string
  packUnit: string
}

export function pluralizePackUnit(packUnit: string, n: number): string {
  return n === 1 ? packUnit : `${packUnit}s`
}

// Round packs for display: whole numbers for count items, 1dp for weight.
export function roundPacks(packs: number, unit: string): number {
  return unit === 'count' ? Math.round(packs) : Math.round(packs * 10) / 10
}

// "40 × 10kg bags (400kg total)" / "30 × 18 crates (540 total)"
export function formatPackLine(packs: number, ing: PackFields): string {
  const total = packs * ing.packSize
  const rounded = roundPacks(packs, ing.unit)
  const label = pluralizePackUnit(ing.packUnit, rounded)
  if (ing.unit === 'count') {
    return `${rounded} × ${ing.packSize} ${label} (${Math.round(total)} total)`
  }
  return `${rounded} × ${ing.packSize}${ing.unit} ${label} (${Math.round(total)}${ing.unit} total)`
}

// "18 bags" — short pack count for the low-stock banner / reorder text.
export function formatPackCount(packs: number, ing: PackFields): string {
  const rounded = roundPacks(packs, ing.unit)
  return `${rounded} ${pluralizePackUnit(ing.packUnit, rounded)}`
}

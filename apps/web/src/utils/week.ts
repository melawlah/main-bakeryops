// Mirrors apps/api/src/lib/week.ts exactly (Monday-Sunday) — duplicated
// rather than shared across the package boundary since it's a small,
// stable, pure-Date algorithm with no server dependency. Needed here for
// client-side week navigation on the orders page (see OrdersPage.tsx for
// why that's client-side rather than a server round trip per week).
export function getMostRecentMonday(date: Date = new Date()): Date {
  const d = new Date(date)
  const day = d.getDay()
  const diffFromMonday = day === 0 ? 6 : day - 1
  d.setDate(d.getDate() - diffFromMonday)
  d.setHours(0, 0, 0, 0)
  return d
}

export function getWeekEnd(weekStart: Date): Date {
  const d = new Date(weekStart)
  d.setDate(d.getDate() + 7)
  return d
}

export function addWeeks(date: Date, weeks: number): Date {
  const d = new Date(date)
  d.setDate(d.getDate() + weeks * 7)
  return d
}

export function formatWeekRange(weekStart: Date): string {
  const weekEndInclusive = new Date(weekStart)
  weekEndInclusive.setDate(weekEndInclusive.getDate() + 6)
  const startLabel = weekStart.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  const endLabel = weekEndInclusive.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  return `Week of ${startLabel} – ${endLabel}`
}

// Week runs Monday to Sunday. Shared by dashboard.service.ts and
// prisma/seed.ts so "this week" means exactly the same thing in both
// places — the seed dates itself relative to this same boundary so
// dashboard data looks real regardless of which day of the week it's run.
export function getMostRecentMonday(date: Date = new Date()): Date {
  const d = new Date(date)
  const day = d.getDay() // 0 = Sunday, 1 = Monday, ..., 6 = Saturday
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

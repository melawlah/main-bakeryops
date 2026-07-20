import type { ShiftTemplate } from '@bakeryops/shared'

// "17:00" (24h) → "5:00 PM". Tolerant of malformed input (returns as-is).
export function formatTime12h(hhmm: string): string {
  const [hStr, mStr] = hhmm.split(':')
  const h = Number(hStr)
  const m = Number(mStr)
  if (Number.isNaN(h) || Number.isNaN(m)) return hhmm
  const period = h < 12 ? 'AM' : 'PM'
  const h12 = h % 12 === 0 ? 12 : h % 12
  return `${h12}:${String(m).padStart(2, '0')} ${period}`
}

// "5:00 PM — 1:00 AM  ·  8 hours  ·  crosses midnight"
export function formatShiftRange(shift: Pick<ShiftTemplate, 'startTime' | 'endTime' | 'durationHours' | 'crossesMidnight'>): string {
  const parts = [
    `${formatTime12h(shift.startTime)} — ${formatTime12h(shift.endTime)}`,
    `${shift.durationHours} ${shift.durationHours === 1 ? 'hour' : 'hours'}`,
  ]
  if (shift.crossesMidnight) parts.push('crosses midnight')
  return parts.join('  ·  ')
}

// Auto-calc used by the shift editor: whether end is on the next day, and the
// resulting duration in hours. Mirrors staff.service.ts's server-side calc.
export function computeShiftMeta(startTime: string, endTime: string, crossesMidnightOverride?: boolean): {
  crossesMidnight: boolean
  durationHours: number
} {
  const [sh, sm] = startTime.split(':').map(Number)
  const [eh, em] = endTime.split(':').map(Number)
  if ([sh, sm, eh, em].some((n) => Number.isNaN(n))) {
    return { crossesMidnight: crossesMidnightOverride ?? false, durationHours: 0 }
  }
  const start = sh * 60 + sm
  const end = eh * 60 + em
  const crossesMidnight = crossesMidnightOverride ?? end <= start
  const minutes = crossesMidnight ? 24 * 60 - start + end : end - start
  return { crossesMidnight, durationHours: Math.round((minutes / 60) * 100) / 100 }
}

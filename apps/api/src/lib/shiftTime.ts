import { fromZonedTime } from 'date-fns-tz'

// Converting a shift template's naive "HH:MM" into a real instant.
//
// Shift templates store wall-clock strings that mean the *bakery's* clock. This
// used to be `date.setHours(h, m)`, which silently used the **server process's**
// timezone, and broke two different ways:
//   • On Railway (UTC) a 17:00 shift stored as 17:00Z — three hours early,
//     because 17:00 ADT is 20:00Z. That was the live production bug.
//   • On a machine already in ADT it produced the right time of day but could
//     land on the wrong calendar day, since a UTC-midnight productionDate is
//     the previous day at 21:00 local.
// Both vanish once the zone is explicit and comes from the bakery row.
//
// Kept dependency-free (like lib/week.ts) so it can be unit-tested without
// dragging in Prisma, Redis or the WhatsApp client.
export const DEFAULT_TIMEZONE = 'America/Moncton'

interface CalendarDay {
  year: number
  month: number
  day: number
}

// A production date is a day marker, stored as midnight in whichever timezone
// the generating process ran in (UTC on Railway, ADT locally). Reading it with
// UTC getters resolves both to the same calendar day, because local midnight
// across the Americas is still the same date in UTC (03:00–08:00Z).
// NOTE: that equivalence does NOT hold for zones east of UTC, where local
// midnight falls on the previous UTC day. Revisit if a bakery is added there.
function utcCalendarDay(date: Date): CalendarDay {
  return { year: date.getUTCFullYear(), month: date.getUTCMonth(), day: date.getUTCDate() }
}

function nextCalendarDay(parts: CalendarDay): CalendarDay {
  return utcCalendarDay(new Date(Date.UTC(parts.year, parts.month, parts.day + 1)))
}

// "2026-08-07T17:00:00" — a naive wall-clock string for fromZonedTime to read in
// the bakery's zone, which is what applies the correct (DST-aware) offset.
function wallClockString(parts: CalendarDay, hhmm: string): string {
  const [h = 0, m = 0] = hhmm.split(':').map(Number)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${parts.year}-${pad(parts.month + 1)}-${pad(parts.day)}T${pad(h)}:${pad(m)}:00`
}

// The real start/end instants for a shift on a given production date.
export function shiftInstants(
  productionDate: Date,
  shift: { startTime: string; endTime: string; crossesMidnight: boolean },
  timezone: string = DEFAULT_TIMEZONE,
): { shiftDate: Date; shiftEndDate: Date } {
  const startDay = utcCalendarDay(productionDate)
  // An overnight shift ends on the following calendar day. Rolling the date
  // before conversion (rather than adding 24h afterwards) stays correct across
  // a DST boundary, where those two differ by an hour.
  const endDay = shift.crossesMidnight ? nextCalendarDay(startDay) : startDay
  return {
    shiftDate: fromZonedTime(wallClockString(startDay, shift.startTime), timezone),
    shiftEndDate: fromZonedTime(wallClockString(endDay, shift.endTime), timezone),
  }
}

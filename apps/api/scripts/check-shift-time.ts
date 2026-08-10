// Regression check for the production timezone bug (part 26): a shift's stored
// instants must not depend on the server process timezone. Run under several:
//   for tz in UTC America/Moncton Asia/Tokyo; do TZ=$tz npx tsx scripts/check-shift-time.ts; done
import { shiftInstants } from '../src/lib/shiftTime.js'

const TZ = 'America/Moncton'
const cases = [
  {
    label: 'Baker 1  17:00→02:00 overnight (prod bug case)',
    productionDate: new Date('2026-08-07T00:00:00.000Z'), // UTC-midnight marker (Railway)
    shift: { startTime: '17:00', endTime: '02:00', crossesMidnight: true },
    expectStart: '2026-08-07T20:00:00.000Z', // 17:00 ADT
    expectEnd: '2026-08-08T05:00:00.000Z', // 02:00 ADT next day
  },
  {
    label: 'Baker 1  same, ADT-midnight marker (local dev)',
    productionDate: new Date('2026-08-07T03:00:00.000Z'),
    shift: { startTime: '17:00', endTime: '02:00', crossesMidnight: true },
    expectStart: '2026-08-07T20:00:00.000Z',
    expectEnd: '2026-08-08T05:00:00.000Z',
  },
  {
    label: 'Baker 3  02:00→07:00 same-day',
    productionDate: new Date('2026-08-06T00:00:00.000Z'),
    shift: { startTime: '02:00', endTime: '07:00', crossesMidnight: false },
    expectStart: '2026-08-06T05:00:00.000Z',
    expectEnd: '2026-08-06T10:00:00.000Z',
  },
  {
    label: 'Winter AST (UTC-4), 17:00 shift',
    productionDate: new Date('2026-01-14T00:00:00.000Z'),
    shift: { startTime: '17:00', endTime: '01:00', crossesMidnight: true },
    expectStart: '2026-01-14T21:00:00.000Z', // 17:00 AST = 21:00Z
    expectEnd: '2026-01-15T05:00:00.000Z',
  },
]

let failures = 0
console.log(`process TZ = ${process.env.TZ ?? '(system)'}`)
for (const c of cases) {
  const { shiftDate, shiftEndDate } = shiftInstants(c.productionDate, c.shift, TZ)
  const okStart = shiftDate.toISOString() === c.expectStart
  const okEnd = shiftEndDate.toISOString() === c.expectEnd
  if (!okStart || !okEnd) failures++
  console.log(
    `  ${okStart && okEnd ? 'PASS' : 'FAIL'}  ${c.label}\n` +
      `        start ${shiftDate.toISOString()} (want ${c.expectStart})\n` +
      `        end   ${shiftEndDate.toISOString()} (want ${c.expectEnd})`,
  )
}
console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILURE(S)`)

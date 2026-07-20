import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { WeeklyHours } from '@bakeryops/shared'
import { apiClient } from '../../lib/api'
import { addWeeks, formatWeekRange, getMostRecentMonday } from '../../utils/week'

function formatDay(date: Date): string {
  return date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
}

function formatTime(date: Date): string {
  return date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase()
}

// ✓ clocked (in+out) / ⚠ clocked in only / — no clock record.
function clockBadge(clockIn?: Date, clockOut?: Date): { label: string; className: string } {
  if (clockIn && clockOut) return { label: '✓ clocked', className: 'text-espresso/50' }
  if (clockIn) return { label: '⚠ clocked in only', className: 'text-golden-crust' }
  return { label: '— no clock', className: 'text-espresso/30' }
}

function TimesheetsTab() {
  const [weekStart, setWeekStart] = useState<Date>(() => getMostRecentMonday())
  const [hours, setHours] = useState<WeeklyHours[] | null>(null)
  const weekIso = useMemo(() => weekStart.toISOString(), [weekStart])

  const load = useCallback(async () => {
    const data = await apiClient.get<WeeklyHours[]>(`/api/staff/hours?weekOf=${weekIso}`)
    setHours(data)
  }, [weekIso])

  useEffect(() => {
    load()
  }, [load])

  const totalHours = useMemo(() => (hours ?? []).reduce((sum, h) => sum + h.totalHours, 0), [hours])
  const staffWithHours = useMemo(() => (hours ?? []).filter((h) => h.totalHours > 0).length, [hours])

  function exportCsv() {
    if (!hours) return
    const rows: string[][] = [['Staff', 'Date', 'Shift', 'Hours worked', 'Clock in', 'Clock out']]
    for (const person of hours) {
      if (person.shifts.length === 0) {
        rows.push([person.userName, '', '', String(person.totalHours), '', ''])
        continue
      }
      for (const shift of person.shifts) {
        rows.push([
          person.userName,
          formatDay(new Date(shift.date)),
          shift.shiftName,
          String(shift.hoursWorked),
          shift.clockIn ? formatTime(new Date(shift.clockIn)) : '',
          shift.clockOut ? formatTime(new Date(shift.clockOut)) : '',
        ])
      }
    }
    const csv = rows.map((r) => r.map((cell) => `"${cell.replace(/"/g, '""')}"`).join(',')).join('\n')
    const blob = new Blob([csv], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `timesheet-${weekStart.toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2 text-sm text-espresso/50">
          <button
            type="button"
            aria-label="Previous week"
            onClick={() => setWeekStart((w) => addWeeks(w, -1))}
            className="flex h-6 w-6 items-center justify-center rounded hover:bg-espresso/5"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span>{formatWeekRange(weekStart)}</span>
          <button
            type="button"
            aria-label="Next week"
            onClick={() => setWeekStart((w) => addWeeks(w, 1))}
            className="flex h-6 w-6 items-center justify-center rounded hover:bg-espresso/5"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
        <button
          type="button"
          onClick={exportCsv}
          className="rounded-lg border border-espresso/20 px-4 py-2 text-sm text-espresso hover:bg-espresso/5"
        >
          Export timesheet →
        </button>
      </div>

      <div className="mt-4 rounded-xl bg-warm-dough p-4 text-sm text-espresso">
        Total labour hours this week: <span className="font-medium">{Math.round(totalHours * 100) / 100} hrs</span>{' '}
        across {staffWithHours} staff
      </div>

      {!hours ? (
        <div className="mt-4 h-40 animate-pulse rounded-xl bg-warm-dough" />
      ) : (
        <div className="mt-4 flex flex-col gap-3">
          {hours.map((person) => (
            <div key={person.userId} className="rounded-xl border border-espresso/10 bg-white p-4">
              <div className="flex items-baseline justify-between">
                <div className="font-medium text-espresso">{person.userName}</div>
                <div className="text-sm text-espresso/50">Total: {person.totalHours} hrs this week</div>
              </div>
              {person.shifts.length === 0 ? (
                <p className="mt-2 text-sm text-espresso/30">No shifts this week</p>
              ) : (
                <div className="mt-3 flex flex-col gap-1.5">
                  {person.shifts.map((shift, i) => {
                    const badge = clockBadge(
                      shift.clockIn ? new Date(shift.clockIn) : undefined,
                      shift.clockOut ? new Date(shift.clockOut) : undefined,
                    )
                    return (
                      <div key={i} className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                        <span className="w-28 text-espresso/60">{formatDay(new Date(shift.date))}</span>
                        <span className="w-40 text-espresso">{shift.shiftName}</span>
                        <span className="w-40 text-espresso/50">
                          {shift.clockIn ? formatTime(new Date(shift.clockIn)) : '—'}
                          {shift.clockOut ? ` – ${formatTime(new Date(shift.clockOut))}` : ''}
                        </span>
                        <span className="w-16 text-espresso">{shift.hoursWorked} hrs</span>
                        <span className={badge.className}>{badge.label}</span>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export default TimesheetsTab

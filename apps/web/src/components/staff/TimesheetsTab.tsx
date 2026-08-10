import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { TeamMemberWithClock, WeeklyHours } from '@bakeryops/shared'
import { useAuth } from '../../context/AuthContext'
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

// "YYYY-MM-DDTHH:mm" in local time — the format <input type="datetime-local">
// requires. Built from local getters so the control shows the manager's clock.
function toDateTimeLocal(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function TimesheetsTab({ onToast }: { onToast?: (m: string) => void }) {
  const { isAdmin } = useAuth()
  const [weekStart, setWeekStart] = useState<Date>(() => getMostRecentMonday())
  const [hours, setHours] = useState<WeeklyHours[] | null>(null)
  // Who is currently clocked in — /hours has no live status, /team does.
  const [team, setTeam] = useState<TeamMemberWithClock[]>([])
  const [manualFor, setManualFor] = useState<string | null>(null)
  const [manualTime, setManualTime] = useState('')
  const [isSavingManual, setIsSavingManual] = useState(false)
  const weekIso = useMemo(() => weekStart.toISOString(), [weekStart])

  const load = useCallback(async () => {
    const data = await apiClient.get<WeeklyHours[]>(`/api/staff/hours?weekOf=${weekIso}`)
    setHours(data)
    // Only owners/admins can read /team (and only they get the button).
    if (isAdmin) {
      try {
        setTeam(await apiClient.get<TeamMemberWithClock[]>('/api/staff/team'))
      } catch {
        setTeam([])
      }
    }
  }, [weekIso, isAdmin])

  function openManual(userId: string) {
    setManualFor(userId)
    // Default to now; the manager edits it to when they actually left.
    setManualTime(toDateTimeLocal(new Date()))
  }

  async function saveManualClockOut(userId: string, userName: string) {
    if (!manualTime) return
    setIsSavingManual(true)
    try {
      await apiClient.post('/api/staff/clock/manual-out', {
        userId,
        clockOutTime: new Date(manualTime).toISOString(),
      })
      setManualFor(null)
      await load()
      onToast?.(`${userName} clocked out`)
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Could not clock out. Try again.')
    } finally {
      setIsSavingManual(false)
    }
  }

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
              <div className="flex items-baseline justify-between gap-3">
                <div className="font-medium text-espresso">{person.userName}</div>
                <div className="flex items-baseline gap-3">
                  <div className="text-sm text-espresso/50">Total: {person.totalHours} hrs this week</div>
                  {isAdmin && team.find((m) => m.id === person.userId)?.isClockedIn && manualFor !== person.userId && (
                    <button
                      type="button"
                      onClick={() => openManual(person.userId)}
                      className="shrink-0 text-xs text-espresso/40 transition-colors hover:text-brick-oven"
                    >
                      Manual clock out
                    </button>
                  )}
                </div>
              </div>

              {manualFor === person.userId && (
                <div className="mt-3 rounded-lg bg-warm-dough p-3">
                  <p className="text-sm font-medium text-espresso">Manual clock out — {person.userName}</p>
                  <label className="mt-2 block text-xs text-espresso/50" htmlFor={`mco-${person.userId}`}>
                    Actual clock out time
                  </label>
                  <input
                    id={`mco-${person.userId}`}
                    type="datetime-local"
                    value={manualTime}
                    max={toDateTimeLocal(new Date())}
                    onChange={(e) => setManualTime(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-espresso/10 bg-white px-3 py-2 text-sm text-espresso outline-none focus:border-brick-oven/50 sm:w-64"
                  />
                  <div className="mt-3 flex items-center gap-3">
                    <button
                      type="button"
                      disabled={isSavingManual || !manualTime}
                      onClick={() => saveManualClockOut(person.userId, person.userName)}
                      className="min-h-11 rounded-lg bg-brick-oven px-4 text-sm font-medium text-white disabled:opacity-50"
                    >
                      {isSavingManual ? 'Saving...' : 'Save'}
                    </button>
                    <button
                      type="button"
                      disabled={isSavingManual}
                      onClick={() => setManualFor(null)}
                      className="px-3 py-2 text-sm text-espresso/50 hover:text-espresso"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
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

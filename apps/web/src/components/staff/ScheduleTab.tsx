import { useCallback, useEffect, useMemo, useState } from 'react'
import { Calendar, ChevronLeft, ChevronRight } from 'lucide-react'
import type {
  Schedule,
  SchedulePeriod,
  ShiftNotificationJob,
  ShiftTemplate,
  StaffAssignment,
  StaffUnavailability,
  TeamMemberWithClock,
} from '@bakeryops/shared'
import { useAuth } from '../../context/AuthContext'
import { apiClient } from '../../lib/api'
import { addWeeks, formatWeekRange, getMostRecentMonday } from '../../utils/week'
import { formatTime12h } from '../../utils/shift'

const PERIODS: { value: SchedulePeriod; label: string; weeks: number }[] = [
  { value: 'weekly', label: 'Weekly', weeks: 1 },
  { value: 'biweekly', label: '2 weeks', weeks: 2 },
  { value: 'monthly', label: 'Monthly', weeks: 4 },
]

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

function dayHeading(date: Date): string {
  return date.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' })
}

// ✓ available (green), ✗ unavailable (red), ? pending/unknown (golden).
function availabilityMark(status: string | undefined): { mark: string; className: string } {
  if (status === 'AVAILABLE') return { mark: '✓', className: 'text-green-600' }
  if (status === 'UNAVAILABLE') return { mark: '✗', className: 'text-brick-oven' }
  return { mark: '?', className: 'text-golden-crust' }
}

function ScheduleTab({ onToast }: { onToast: (m: string) => void }) {
  const { isAdmin } = useAuth()
  const [period, setPeriod] = useState<SchedulePeriod>('weekly')
  const [weekStart, setWeekStart] = useState<Date>(() => getMostRecentMonday())
  const [schedule, setSchedule] = useState<Schedule | null>(null)
  const [shifts, setShifts] = useState<ShiftTemplate[]>([])
  const [team, setTeam] = useState<TeamMemberWithClock[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [openCell, setOpenCell] = useState<string | null>(null)
  const [dayIdx, setDayIdx] = useState(0)
  const [creating, setCreating] = useState(false)
  const [showAddDay, setShowAddDay] = useState(false)
  const [newDayDate, setNewDayDate] = useState('')
  const [addingDay, setAddingDay] = useState(false)
  const [unavail, setUnavail] = useState<StaffUnavailability[]>([])
  const [notifCounts, setNotifCounts] = useState<Record<string, number>>({})

  const weekIso = useMemo(() => weekStart.toISOString(), [weekStart])
  const stepWeeks = PERIODS.find((p) => p.value === period)!.weeks

  const load = useCallback(async () => {
    setIsLoading(true)
    try {
      const [sched, sh, tm, un] = await Promise.all([
        apiClient.get<Schedule | null>(`/api/staff/schedule?weekOf=${weekIso}`),
        apiClient.get<ShiftTemplate[]>('/api/staff/shifts'),
        apiClient.get<TeamMemberWithClock[]>('/api/staff/team'),
        apiClient.get<StaffUnavailability[]>(`/api/staff/unavailability?weekOf=${weekIso}`),
      ])
      setSchedule(sched)
      setShifts(sh)
      setTeam(tm)
      setUnavail(un)
      setDayIdx(0)
    } catch {
      onToast('Could not load the schedule. Try again.')
    } finally {
      setIsLoading(false)
    }
  }, [weekIso, onToast])

  useEffect(() => {
    load()
  }, [load])

  // Count scheduled reminders per assignment (small N — one call each).
  useEffect(() => {
    const assignments = schedule?.assignments ?? []
    if (assignments.length === 0) {
      setNotifCounts({})
      return
    }
    let cancelled = false
    Promise.all(
      assignments.map((a) =>
        apiClient
          .get<ShiftNotificationJob[]>(`/api/staff/assignments/${a.id}/notifications`)
          .then((jobs) => [a.id, jobs.filter((j) => j.status === 'scheduled').length] as const)
          .catch(() => [a.id, 0] as const),
      ),
    ).then((pairs) => {
      if (!cancelled) setNotifCounts(Object.fromEntries(pairs))
    })
    return () => {
      cancelled = true
    }
  }, [schedule])

  const productionDates = useMemo(
    () => (schedule?.productionDates ?? []).map((d) => new Date(d)),
    [schedule],
  )

  function assignmentFor(shiftId: string, date: Date): StaffAssignment | undefined {
    return schedule?.assignments.find((a) => a.shiftTemplateId === shiftId && sameDay(new Date(a.productionDate), date))
  }

  function availabilityStatus(userId: string, date: Date): string | undefined {
    return schedule?.availabilityRequests.find(
      (r) => r.userId === userId && sameDay(new Date(r.productionDate), date),
    )?.status
  }

  function nameFor(userId: string): string {
    return team.find((t) => t.id === userId)?.name ?? 'Unknown'
  }

  function unavailFor(userId: string): StaffUnavailability | undefined {
    return unavail.find((u) => u.userId === userId)
  }

  async function markUnavailable(userId: string) {
    try {
      await apiClient.post('/api/staff/unavailability', { userId, weekOf: weekIso })
      await load()
      onToast('Marked unavailable this week')
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not mark unavailable.')
    }
  }

  async function markAvailable(id: string) {
    try {
      await apiClient.delete(`/api/staff/unavailability/${id}`)
      await load()
      onToast('Marked available')
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not update availability.')
    }
  }

  async function handleCreate() {
    setCreating(true)
    try {
      await apiClient.post<Schedule>('/api/staff/schedule', {
        weekOf: weekIso,
        periodType: period,
        productionDates: [],
      })
      await load()
      onToast('Schedule created')
    } catch {
      onToast('Could not create the schedule. Try again.')
    } finally {
      setCreating(false)
    }
  }

  function toDateInputValue(d: Date): string {
    const y = d.getFullYear()
    const m = String(d.getMonth() + 1).padStart(2, '0')
    const day = String(d.getDate()).padStart(2, '0')
    return `${y}-${m}-${day}`
  }
  const weekEndDate = useMemo(() => {
    const d = new Date(weekStart)
    d.setDate(d.getDate() + 6)
    return d
  }, [weekStart])

  async function handleAddDay() {
    if (!schedule || !newDayDate) return
    setAddingDay(true)
    try {
      const updated = await apiClient.post<Schedule>(`/api/staff/schedule/${schedule.id}/days`, { date: newDayDate })
      setSchedule(updated)
      setShowAddDay(false)
      setNewDayDate('')
      onToast('Production day added')
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not add the day. Try again.')
    } finally {
      setAddingDay(false)
    }
  }

  async function assign(shiftId: string, date: Date, userId: string) {
    if (!schedule) return
    try {
      await apiClient.post(`/api/staff/schedule/${schedule.id}/assign`, {
        userId,
        shiftTemplateId: shiftId,
        productionDate: date.toISOString(),
      })
      setOpenCell(null)
      await load()
    } catch {
      onToast('Could not assign. Try again.')
    }
  }

  async function unassign(assignmentId: string) {
    try {
      await apiClient.delete(`/api/staff/assignments/${assignmentId}`)
      setOpenCell(null)
      await load()
    } catch {
      onToast('Could not remove assignment. Try again.')
    }
  }

  async function sendAvailability() {
    if (!schedule) return
    try {
      await apiClient.post(`/api/staff/schedule/${schedule.id}/send-availability`, {})
      await load()
      onToast('Availability requests sent')
    } catch {
      onToast('Could not send requests. Try again.')
    }
  }

  function renderSlot(shift: ShiftTemplate, date: Date) {
    const cellKey = `${shift.id}|${date.toISOString()}`
    const assignment = assignmentFor(shift.id, date)
    const isOpen = openCell === cellKey

    return (
      <div key={shift.id} className="rounded-xl border border-espresso/10 bg-white p-3">
        <div className="text-xs font-medium text-espresso">
          {shift.name}{' '}
          <span className="font-normal text-espresso/40">
            {formatTime12h(shift.startTime)}–{formatTime12h(shift.endTime)}
          </span>
        </div>

        {assignment ? (
          <>
            <button
              type="button"
              disabled={!isAdmin}
              onClick={() => setOpenCell(isOpen ? null : cellKey)}
              className="mt-1.5 flex items-center gap-1.5 text-sm text-espresso disabled:cursor-default"
            >
              {nameFor(assignment.userId)}
              <span className={availabilityMark(availabilityStatus(assignment.userId, date)).className}>
                {availabilityMark(availabilityStatus(assignment.userId, date)).mark}
              </span>
            </button>
            {(notifCounts[assignment.id] ?? 0) > 0 && (
              <div className="mt-1 text-[10px] text-espresso/30">
                🔔 {notifCounts[assignment.id]} reminder{notifCounts[assignment.id] === 1 ? '' : 's'} scheduled
              </div>
            )}
          </>
        ) : (
          <div className="mt-1.5 text-sm text-espresso/30">— unassigned —</div>
        )}

        {isAdmin && (
          <button
            type="button"
            onClick={() => setOpenCell(isOpen ? null : cellKey)}
            className="mt-1 text-xs font-medium text-brick-oven hover:text-brick-oven/80"
          >
            assign
          </button>
        )}

        {isOpen && isAdmin && (
          <div className="mt-2 rounded-lg border border-espresso/10 bg-flour-white p-2">
            {assignment && (
              <button
                type="button"
                onClick={() => unassign(assignment.id)}
                className="mb-1 block w-full rounded px-2 py-1 text-left text-xs text-brick-oven hover:bg-brick-oven/5"
              >
                Remove {nameFor(assignment.userId)}
              </button>
            )}
            {team.map((member) => {
              const memberUnavailable = !!unavailFor(member.id)
              return (
                <button
                  key={member.id}
                  type="button"
                  disabled={memberUnavailable}
                  onClick={() => assign(shift.id, date, member.id)}
                  className={`block w-full rounded px-2 py-1 text-left text-sm ${
                    memberUnavailable
                      ? 'cursor-not-allowed text-espresso/30'
                      : 'text-espresso hover:bg-warm-dough'
                  }`}
                >
                  {member.name}
                  {memberUnavailable && <span className="text-xs italic"> · unavailable</span>}
                </button>
              )
            })}
          </div>
        )}
      </div>
    )
  }

  function renderDayColumn(date: Date) {
    return (
      <div key={date.toISOString()} className="flex flex-col gap-3">
        <div>
          <div className="font-medium text-espresso">{dayHeading(date)}</div>
          <div className="text-xs text-espresso/40">Production night</div>
        </div>
        {shifts.map((shift) => renderSlot(shift, date))}
      </div>
    )
  }

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-medium text-espresso">Staff schedule</h1>
          <div className="mt-1 flex items-center gap-2 text-sm text-espresso/50">
            <button
              type="button"
              aria-label="Previous period"
              onClick={() => setWeekStart((w) => addWeeks(w, -stepWeeks))}
              className="flex h-6 w-6 items-center justify-center rounded hover:bg-espresso/5"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span>{formatWeekRange(weekStart)}</span>
            <button
              type="button"
              aria-label="Next period"
              onClick={() => setWeekStart((w) => addWeeks(w, stepWeeks))}
              className="flex h-6 w-6 items-center justify-center rounded hover:bg-espresso/5"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex gap-1.5">
          {PERIODS.map((p) => (
            <button
              key={p.value}
              type="button"
              onClick={() => setPeriod(p.value)}
              className={`rounded-full px-3 py-1 text-xs ${
                period === p.value ? 'bg-espresso text-white' : 'bg-warm-dough text-espresso/60'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <div className="mt-6 h-64 animate-pulse rounded-2xl bg-warm-dough" />
      ) : !schedule ? (
        <div className="mt-6 flex flex-col items-center gap-3 py-16 text-center">
          <Calendar className="h-8 w-8 text-espresso/20" />
          <p className="text-sm text-espresso/50">No schedule yet for this period</p>
          {isAdmin ? (
            <button
              type="button"
              disabled={creating}
              onClick={handleCreate}
              className="mt-2 min-h-12 rounded-lg bg-brick-oven px-4 text-sm font-medium text-white disabled:opacity-60"
            >
              {creating ? 'Creating...' : 'Create schedule →'}
            </button>
          ) : (
            <p className="text-xs text-espresso/40">Ask an owner or admin to create the schedule.</p>
          )}
        </div>
      ) : (
        <div className="mt-6">
          {isAdmin && (
            <div className="mb-4">
              <div className="flex flex-wrap items-center gap-3">
                {schedule.status === 'DRAFT' ? (
                  <button
                    type="button"
                    onClick={sendAvailability}
                    className="rounded-lg bg-espresso px-4 py-2 text-sm font-medium text-white"
                  >
                    Send availability requests to all staff
                  </button>
                ) : (
                  <div className="text-sm text-espresso/50">Requests sent — waiting for responses</div>
                )}
                <button
                  type="button"
                  onClick={() => setShowAddDay((v) => !v)}
                  className="rounded-lg border border-espresso/20 px-3 py-2 text-sm text-espresso/50 transition-colors hover:border-espresso/40 hover:text-espresso"
                >
                  + Add day
                </button>
              </div>

              {showAddDay && (
                <div className="mt-4 rounded-xl bg-warm-dough p-4">
                  <p className="mb-3 text-sm font-medium text-espresso">Add production day</p>
                  <div className="flex flex-wrap items-end gap-3">
                    <div>
                      <label className="mb-1 block text-xs text-espresso/50">Date</label>
                      <input
                        type="date"
                        value={newDayDate}
                        onChange={(e) => setNewDayDate(e.target.value)}
                        min={toDateInputValue(weekStart)}
                        max={toDateInputValue(weekEndDate)}
                        className="rounded-lg border border-espresso/10 bg-white px-3 py-2 text-sm text-espresso outline-none focus:border-brick-oven/50"
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={addingDay || !newDayDate}
                        onClick={handleAddDay}
                        className="rounded-lg bg-brick-oven px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
                      >
                        {addingDay ? 'Adding...' : 'Add'}
                      </button>
                      <button
                        type="button"
                        disabled={addingDay}
                        onClick={() => {
                          setShowAddDay(false)
                          setNewDayDate('')
                        }}
                        className="text-sm text-espresso/50 hover:text-espresso"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                  <p className="mt-2 text-xs text-espresso/40">
                    Adds an empty column to the grid; assign staff to it as usual.
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Staff availability for the week — mark someone off for the whole
              week (they grey out in the assign picker). */}
          <div className="mb-6 rounded-xl border border-espresso/10 bg-white p-4">
            <div className="text-xs font-medium uppercase tracking-wider text-espresso/50">Staff availability</div>
            <div className="mt-3 flex flex-col gap-2">
              {team
                .filter((m) => m.role === 'STAFF')
                .map((member) => {
                  const off = unavailFor(member.id)
                  return (
                    <div key={member.id} className="flex items-center justify-between gap-2 text-sm">
                      <span className={off ? 'italic text-espresso/30' : 'text-espresso'}>
                        {member.name}
                        {off && ' · Unavailable this week'}
                      </span>
                      {isAdmin &&
                        (off ? (
                          <button
                            type="button"
                            onClick={() => markAvailable(off.id)}
                            className="shrink-0 text-xs text-brick-oven hover:text-brick-oven/80"
                          >
                            Mark available
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => markUnavailable(member.id)}
                            className="shrink-0 text-xs text-espresso/40 hover:text-brick-oven"
                          >
                            Mark unavailable
                          </button>
                        ))}
                    </div>
                  )
                })}
            </div>
          </div>

          {/* Desktop: all production days as columns */}
          <div
            className="hidden gap-4 md:grid"
            style={{ gridTemplateColumns: `repeat(${Math.max(productionDates.length, 1)}, minmax(0, 1fr))` }}
          >
            {productionDates.map(renderDayColumn)}
          </div>

          {/* Mobile: one day at a time with a pager */}
          <div className="md:hidden">
            {productionDates.length > 1 && (
              <div className="mb-3 flex items-center justify-between">
                <button
                  type="button"
                  aria-label="Previous day"
                  disabled={dayIdx === 0}
                  onClick={() => setDayIdx((i) => Math.max(0, i - 1))}
                  className="flex h-8 w-8 items-center justify-center rounded hover:bg-espresso/5 disabled:opacity-30"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <span className="text-xs text-espresso/50">
                  Day {dayIdx + 1} of {productionDates.length}
                </span>
                <button
                  type="button"
                  aria-label="Next day"
                  disabled={dayIdx >= productionDates.length - 1}
                  onClick={() => setDayIdx((i) => Math.min(productionDates.length - 1, i + 1))}
                  className="flex h-8 w-8 items-center justify-center rounded hover:bg-espresso/5 disabled:opacity-30"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            )}
            {productionDates[dayIdx] && renderDayColumn(productionDates[dayIdx])}
          </div>
        </div>
      )}
    </div>
  )
}

export default ScheduleTab

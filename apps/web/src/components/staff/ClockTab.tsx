import { useCallback, useEffect, useMemo, useState } from 'react'
import { Clock } from 'lucide-react'
import type { ClockEvent, ClockEventResult, ClockStatus, TeamMemberWithClock } from '@bakeryops/shared'
import { useAuth } from '../../context/AuthContext'
import { apiClient } from '../../lib/api'

function formatTime(date: Date): string {
  return date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase()
}

function formatDuration(fromMs: number): string {
  const totalMins = Math.max(0, Math.floor((Date.now() - fromMs) / 60000))
  const h = Math.floor(totalMins / 60)
  const m = totalMins % 60
  if (h === 0) return `${m} min${m === 1 ? '' : 's'}`
  return `${h} hr${h === 1 ? '' : 's'} ${m} min${m === 1 ? '' : 's'}`
}

function durationBetween(a: Date, b: Date): string {
  const mins = Math.max(0, Math.round((b.getTime() - a.getTime()) / 60000))
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return `${h} hr${h === 1 ? '' : 's'} ${m} min${m === 1 ? '' : 's'}`
}

// Best-effort browser geolocation; resolves null if denied/unavailable so
// clock-in still works without coordinates.
function getPosition(): Promise<{ lat: number; lng: number } | null> {
  return new Promise((resolve) => {
    if (!('geolocation' in navigator)) return resolve(null)
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 8000 },
    )
  })
}

interface Summary {
  clockIn: Date
  clockOut: Date
  duration: string
}

function ClockTab({ onToast }: { onToast: (m: string) => void }) {
  const { isAdmin } = useAuth()
  const [view, setView] = useState<'me' | 'team'>('me')

  const [status, setStatus] = useState<ClockStatus | null>(null)
  const [today, setToday] = useState<ClockEvent[]>([])
  const [team, setTeam] = useState<TeamMemberWithClock[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [rangeWarning, setRangeWarning] = useState<{ distance: number; threshold: number } | null>(null)
  const [summary, setSummary] = useState<Summary | null>(null)

  const loadMe = useCallback(async () => {
    const [st, history] = await Promise.all([
      apiClient.get<ClockStatus>('/api/staff/clock/status'),
      apiClient.get<ClockEvent[]>(`/api/staff/clock/history?weekOf=${new Date().toISOString()}`),
    ])
    setStatus(st)
    const startOfDay = new Date()
    startOfDay.setHours(0, 0, 0, 0)
    setToday(history.filter((e) => new Date(e.clockedAt) >= startOfDay))
  }, [])

  const loadTeam = useCallback(async () => {
    setTeam(await apiClient.get<TeamMemberWithClock[]>('/api/staff/team'))
  }, [])

  useEffect(() => {
    if (view === 'me') loadMe()
    else loadTeam()
  }, [view, loadMe, loadTeam])

  async function clockIn() {
    setBusy(true)
    setRangeWarning(null)
    try {
      const pos = await getPosition()
      const result = await apiClient.post<ClockEventResult>('/api/staff/clock', {
        type: 'CLOCK_IN',
        latitude: pos?.lat,
        longitude: pos?.lng,
      })
      if (result.isWithinRange === false && typeof result.distanceFromBakery === 'number') {
        setRangeWarning({
          distance: result.distanceFromBakery,
          threshold: result.rangeThresholdMetres ?? 200,
        })
      }
      await loadMe()
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not clock in. Try again.')
    } finally {
      setBusy(false)
    }
  }

  async function clockOut() {
    setBusy(true)
    try {
      const inAt = status?.clockedInAt ? new Date(status.clockedInAt) : null
      const pos = await getPosition()
      const result = await apiClient.post<ClockEventResult>('/api/staff/clock', {
        type: 'CLOCK_OUT',
        latitude: pos?.lat,
        longitude: pos?.lng,
      })
      const out = new Date(result.clockedAt)
      if (inAt) {
        setSummary({ clockIn: inAt, clockOut: out, duration: durationBetween(inAt, out) })
      }
      await loadMe()
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not clock out. Try again.')
    } finally {
      setBusy(false)
    }
  }

  function teamStatusLine(member: TeamMemberWithClock): string {
    if (member.isClockedIn && member.lastClockEvent) {
      const at = new Date(member.lastClockEvent.clockedAt)
      return `Clocked in since ${formatTime(at)} · ${formatDuration(at.getTime())}`
    }
    if (member.lastClockEvent) {
      return `Clocked out at ${formatTime(new Date(member.lastClockEvent.clockedAt))}`
    }
    return 'Not clocked in'
  }

  const clockedInAtMs = useMemo(
    () => (status?.clockedInAt ? new Date(status.clockedInAt).getTime() : null),
    [status],
  )

  return (
    <div className="mx-auto max-w-md">
      {isAdmin && (
        <div className="mb-6 flex gap-1.5">
          <button
            type="button"
            onClick={() => setView('me')}
            className={`rounded-full px-4 py-1.5 text-sm ${view === 'me' ? 'bg-espresso text-white' : 'bg-warm-dough text-espresso/60'}`}
          >
            My status
          </button>
          <button
            type="button"
            onClick={() => setView('team')}
            className={`rounded-full px-4 py-1.5 text-sm ${view === 'team' ? 'bg-espresso text-white' : 'bg-warm-dough text-espresso/60'}`}
          >
            Team status
          </button>
        </div>
      )}

      {view === 'team' ? (
        !team ? (
          <div className="h-40 animate-pulse rounded-xl bg-warm-dough" />
        ) : (
          <div className="flex flex-col gap-2">
            {team.map((member) => (
              <div key={member.id} className="flex items-center justify-between rounded-xl border border-espresso/10 bg-white p-4">
                <span className="text-sm font-medium text-espresso">{member.name}</span>
                <span className={`text-sm ${member.isClockedIn ? 'text-green-600' : 'text-espresso/40'}`}>
                  {teamStatusLine(member)}
                </span>
              </div>
            ))}
          </div>
        )
      ) : summary ? (
        <div className="flex flex-col items-center gap-4 py-8 text-center">
          <h2 className="font-display text-2xl text-espresso">Shift complete</h2>
          <p className="text-espresso/70">
            {formatTime(summary.clockIn)} — {formatTime(summary.clockOut)} · {summary.duration}
          </p>
          <button
            type="button"
            onClick={() => setSummary(null)}
            className="min-h-12 rounded-lg bg-brick-oven px-8 text-sm font-medium text-white"
          >
            Done
          </button>
        </div>
      ) : !status ? (
        <div className="h-48 animate-pulse rounded-xl bg-warm-dough" />
      ) : status.isClockedIn ? (
        <div className="flex flex-col items-center gap-4 py-6 text-center">
          <Clock className="h-16 w-16 text-green-600" />
          <div>
            <div className="text-lg font-medium text-espresso">Clocked in</div>
            {clockedInAtMs && (
              <div className="mt-1 text-sm text-espresso/50">
                {formatTime(new Date(clockedInAtMs))} — {formatDuration(clockedInAtMs)} ago
              </div>
            )}
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={clockOut}
            style={{ minHeight: 64 }}
            className="w-full rounded-xl bg-espresso text-base font-medium text-white disabled:opacity-60"
          >
            {busy ? 'Clocking out...' : 'Clock out →'}
          </button>
        </div>
      ) : (
        <div className="flex flex-col items-center gap-4 py-6 text-center">
          <Clock className="h-16 w-16 text-espresso/20" />
          <div className="text-lg font-medium text-espresso">You are not clocked in</div>
          {rangeWarning && (
            <div className="w-full rounded-xl border border-golden-crust/30 bg-golden-crust/10 p-3 text-sm text-golden-crust">
              You clocked in but appear to be {rangeWarning.distance}m from the bakery (threshold is{' '}
              {rangeWarning.threshold}m). This has been flagged.
            </div>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={clockIn}
            style={{ minHeight: 64 }}
            className="w-full rounded-xl bg-brick-oven text-base font-medium text-white disabled:opacity-60"
          >
            {busy ? 'Clocking in...' : 'Clock in →'}
          </button>
        </div>
      )}

      {/* Today's clock history */}
      {view === 'me' && today.length > 0 && (
        <div className="mt-8">
          <div className="text-xs font-medium uppercase tracking-wider text-espresso/40">Today</div>
          <div className="mt-2 flex flex-col gap-1.5">
            {today.map((e) => (
              <div key={e.id} className="flex items-center gap-3 text-sm">
                <span className="w-20 text-espresso/50">{formatTime(new Date(e.clockedAt))}</span>
                <span className="text-espresso">{e.type === 'CLOCK_IN' ? 'Clocked in' : 'Clocked out'}</span>
                {e.isWithinRange === true && (
                  <span className="text-green-600">✓ at bakery{e.distanceFromBakery != null ? ` (${e.distanceFromBakery}m away)` : ''}</span>
                )}
                {e.isWithinRange === false && (
                  <span className="text-golden-crust">⚠ {e.distanceFromBakery}m away</span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

export default ClockTab

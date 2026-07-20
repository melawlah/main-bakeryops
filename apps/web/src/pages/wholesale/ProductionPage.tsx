import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Check, ChevronLeft, ChevronRight, Minus, Plus, Wheat } from 'lucide-react'
import type {
  MixIngredient,
  PremixStatus,
  PremixLogEntry,
  Product,
  ProductionDay,
  ProductionPlanPreview,
  ProductionRun,
  ProductionRunCompletionSummary,
  ProductionWeek,
} from '@bakeryops/shared'
import AppLayout from '../../components/layout/AppLayout'
import PremixSection from '../../components/production/PremixSection'
import Toast from '../../components/ui/Toast'
import { apiClient } from '../../lib/api'
import { addWeeks, formatWeekRange, getMostRecentMonday } from '../../utils/week'

// Trim trailing zeros so 1.08 → "1.08", 120 → "120", 16.8 → "16.8".
function formatQty(n: number): string {
  return String(Number(n.toFixed(3)))
}

function formatDayLabel(date: Date): string {
  return date.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' })
}

function formatTime(date: Date): string {
  return date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase()
}

function formatLogTimestamp(date: Date): string {
  const weekday = date.toLocaleDateString('en-US', { weekday: 'short' })
  return `${weekday} ${formatTime(date)}`
}

function premixLogText(entry: PremixLogEntry): string {
  const who = entry.createdByName ?? 'Someone'
  if (entry.action === 'add') return `${who} added ${entry.count} premixes`
  if (entry.action === 'set') return `${who} set count to ${entry.count}`
  return `Auto-deducted ${entry.count} after run`
}

interface Deduction {
  name: string
  unit: string
  deducted: number
}

// Mirrors production.service.ts's completion logic so an already-completed
// day (reloaded, with no in-memory completion summary) can still show its
// deduction list. Low-stock alerts are only shown from the fresh server
// summary — recomputing those would need a live inventory read.
function computeDeductions(
  mixesCompleted: number,
  mixIngredients: MixIngredient[],
  hasStandard: boolean,
  hasMini: boolean,
): Deduction[] {
  return mixIngredients
    .filter((mi) => mi.ingredient.trackStock)
    .filter((mi) => {
      const ing = mi.ingredient
      if (ing.category !== 'packaging') return true
      if (ing.name === 'Bread Bags') return hasStandard
      if (ing.name === 'Mini Loaf Bags' || ing.name === 'Mini Stickers') return hasMini
      return true
    })
    .map((mi) => ({ name: mi.ingredient.name, unit: mi.ingredient.unit, deducted: mi.quantityPerMix * mixesCompleted }))
    .filter((d) => d.deducted > 0)
}

function SkeletonCards() {
  return (
    <div className="mt-6 flex flex-col gap-4">
      <div className="h-8 w-64 animate-pulse rounded bg-warm-dough" />
      <div className="h-40 animate-pulse rounded-2xl bg-warm-dough" />
      <div className="h-40 animate-pulse rounded-2xl bg-warm-dough" />
    </div>
  )
}

// PremixSection now lives in components/production/PremixSection.tsx so the
// page structure stays clean and the section can never be conditionally
// hidden (it renders always, defaulting to 0 while premix data loads).

interface DayCardProps {
  day: ProductionDay
  premixCount: number
  mixIngredients: MixIngredient[]
  hasStandard: boolean
  hasMini: boolean
  completionSummary?: ProductionRunCompletionSummary
  onStartRun: (dayId: string) => Promise<void>
  onUpdateMixes: (runId: string, mixesCompleted: number) => Promise<void>
  onEditDayMixes: (dayId: string, mixesAssigned: number) => Promise<void>
  onCompleteRun: (runId: string) => Promise<void>
}

function DayCard({
  day,
  premixCount,
  mixIngredients,
  hasStandard,
  hasMini,
  completionSummary,
  onStartRun,
  onUpdateMixes,
  onEditDayMixes,
  onCompleteRun,
}: DayCardProps) {
  const [showCompleteConfirm, setShowCompleteConfirm] = useState(false)
  const [showFullDeductions, setShowFullDeductions] = useState(false)
  const [editingMixes, setEditingMixes] = useState(false)
  const [mixesInput, setMixesInput] = useState(String(day.mixesAssigned))
  const [busy, setBusy] = useState(false)

  const activeRun = day.runs.find((r) => r.status === 'IN_PROGRESS')
  const [localMixes, setLocalMixes] = useState(activeRun?.mixesCompleted ?? 0)
  useEffect(() => {
    if (activeRun) setLocalMixes(activeRun.mixesCompleted)
  }, [activeRun?.id, activeRun?.mixesCompleted])

  const dayLabel = formatDayLabel(new Date(day.date))

  async function changeMixes(next: number) {
    if (!activeRun) return
    const clamped = Math.max(0, Math.min(day.mixesAssigned, next))
    if (clamped === localMixes) return
    setLocalMixes(clamped)
    await onUpdateMixes(activeRun.id, clamped)
  }

  async function saveMixesEdit() {
    const n = Number(mixesInput)
    if (!Number.isInteger(n) || n < 1 || n > 12) return
    setBusy(true)
    try {
      await onEditDayMixes(day.id, n)
      setEditingMixes(false)
    } finally {
      setBusy(false)
    }
  }

  // --- View: completed day ---
  if (day.status === 'COMPLETED') {
    const completedMixes = day.runs
      .filter((r) => r.status === 'COMPLETED')
      .reduce((sum, r) => sum + r.mixesCompleted, 0)
    const completedAt = day.completedAt ? new Date(day.completedAt) : null

    const deductions: Deduction[] =
      completionSummary?.deductions.map((d) => ({ name: d.name, unit: d.unit, deducted: d.deducted })) ??
      computeDeductions(completedMixes, mixIngredients, hasStandard, hasMini)
    const previewDeductions = showFullDeductions ? deductions : deductions.slice(0, 4)
    const lowStockAlerts = completionSummary?.lowStockAlerts ?? []

    return (
      <div className="rounded-2xl border border-espresso/10 bg-white p-5">
        <div className="flex items-center gap-2">
          <h3 className="font-medium text-espresso">{dayLabel}</h3>
          <Check className="h-4 w-4 text-green-600" />
        </div>
        <p className="mt-1 text-sm text-espresso/50">
          {completedMixes} mixes completed{completedAt ? ` · ${formatTime(completedAt)}` : ''}
        </p>

        {deductions.length > 0 && (
          <div className="mt-4">
            <div className="text-xs font-medium uppercase tracking-wider text-espresso/50">Inventory deducted</div>
            <div className="mt-2 flex flex-col gap-1">
              {previewDeductions.map((d) => (
                <div key={d.name} className="flex items-center justify-between text-sm">
                  <span className="text-espresso/70">{d.name}</span>
                  <span className="text-espresso">
                    {formatQty(d.deducted)}
                    {d.unit === 'count' ? '' : d.unit}
                  </span>
                </div>
              ))}
            </div>
            {deductions.length > 4 && (
              <button
                type="button"
                onClick={() => setShowFullDeductions((v) => !v)}
                className="mt-2 text-xs font-medium text-brick-oven hover:text-brick-oven/80"
              >
                {showFullDeductions ? 'Show less' : 'View full deduction summary'}
              </button>
            )}
          </div>
        )}

        {lowStockAlerts.map((a) => (
          <div
            key={a.ingredientId}
            className="mt-3 flex items-start gap-2 rounded-lg border border-golden-crust/20 bg-golden-crust/10 p-2.5 text-sm text-golden-crust"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              {a.name} is now below reorder threshold — {formatQty(a.currentStock)}
              {a.unit === 'count' ? '' : a.unit} remaining
            </span>
          </div>
        ))}
      </div>
    )
  }

  // --- View: production run in progress ---
  if (activeRun) {
    return (
      <div className="rounded-2xl bg-espresso p-6 text-white">
        <div className="text-sm uppercase tracking-wider text-white/50">Production in progress</div>
        <h3 className="mt-1 text-lg font-medium">{dayLabel}</h3>

        <div className="mt-6 text-center">
          <div className="text-xs uppercase tracking-wider text-white/50">Mixes completed</div>
          <div className="mt-2 text-4xl font-medium">
            {localMixes} <span className="text-xl text-white/50">of {day.mixesAssigned}</span>
          </div>

          <div className="mt-5 flex items-center justify-center gap-4">
            <button
              type="button"
              aria-label="Decrease mixes completed"
              disabled={localMixes <= 0}
              onClick={() => changeMixes(localMixes - 1)}
              className="flex h-14 w-14 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20 disabled:opacity-30"
            >
              <Minus className="h-6 w-6" />
            </button>
            <button
              type="button"
              aria-label="Increase mixes completed"
              disabled={localMixes >= day.mixesAssigned}
              onClick={() => changeMixes(localMixes + 1)}
              className="flex h-14 w-14 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20 disabled:opacity-30"
            >
              <Plus className="h-6 w-6" />
            </button>
          </div>
        </div>

        {showCompleteConfirm ? (
          <div className="mt-6 rounded-xl bg-white/10 p-4">
            <p className="text-sm">
              Complete this run? {localMixes} mixes will be recorded and inventory will be deducted automatically.
            </p>
            <div className="mt-3 flex items-center gap-3">
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  if (!activeRun) return
                  setBusy(true)
                  try {
                    await onCompleteRun(activeRun.id)
                  } finally {
                    setBusy(false)
                  }
                }}
                className="rounded-lg bg-white px-4 py-2 text-sm font-medium text-espresso disabled:opacity-60"
              >
                {busy ? 'Completing...' : 'Yes, complete'}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setShowCompleteConfirm(false)}
                className="text-sm text-white/60 hover:text-white"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            disabled={localMixes <= 0}
            onClick={() => setShowCompleteConfirm(true)}
            className="mt-6 min-h-12 w-full rounded-lg bg-white text-sm font-medium text-espresso disabled:opacity-40"
          >
            Complete production run →
          </button>
        )}
      </div>
    )
  }

  // --- View: ready to start (PENDING / PREMIX_RECORDED) ---
  const premixSufficient = premixCount >= day.mixesAssigned
  return (
    <div className="rounded-2xl border border-espresso/10 bg-white p-5">
      <h3 className="font-medium text-espresso">{dayLabel}</h3>

      {editingMixes ? (
        <div className="mt-2 flex items-center gap-2">
          <label className="text-sm text-espresso/60">Mixes for this day:</label>
          <input
            type="number"
            value={mixesInput}
            onChange={(e) => setMixesInput(e.target.value)}
            autoFocus
            className="min-h-10 w-20 rounded-lg border border-espresso/15 bg-flour-white px-3 text-espresso outline-none focus:border-brick-oven/50"
          />
          <button
            type="button"
            disabled={busy}
            onClick={saveMixesEdit}
            className="min-h-10 rounded-lg bg-brick-oven px-3 text-xs font-medium text-white disabled:opacity-60"
          >
            Save
          </button>
          <button
            type="button"
            onClick={() => {
              setEditingMixes(false)
              setMixesInput(String(day.mixesAssigned))
            }}
            className="text-xs text-espresso/50 hover:text-espresso"
          >
            Cancel
          </button>
        </div>
      ) : (
        <div className="mt-1 flex items-center gap-2 text-sm text-espresso/50">
          <span>{day.mixesAssigned} mixes assigned</span>
          <button
            type="button"
            onClick={() => setEditingMixes(true)}
            className="text-xs font-medium text-brick-oven hover:text-brick-oven/80"
          >
            Edit
          </button>
        </div>
      )}

      <p className="mt-4 text-sm text-espresso">
        Premixes available: {premixCount} {premixSufficient ? '✓' : '⚠'}{' '}
        <span className="text-espresso/40">(bakery total)</span>
      </p>

      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true)
          try {
            await onStartRun(day.id)
          } finally {
            setBusy(false)
          }
        }}
        className="mt-4 min-h-12 rounded-lg bg-brick-oven px-4 text-sm font-medium text-white disabled:opacity-60"
      >
        Start production run →
      </button>
    </div>
  )
}

function PremixHistory({ entries }: { entries: PremixLogEntry[] }) {
  if (entries.length === 0) {
    return <p className="text-sm text-espresso/40">No premix activity yet.</p>
  }
  return (
    <div className="flex flex-col gap-1.5">
      {entries.map((entry) => (
        <div key={entry.id} className="flex items-baseline gap-3 text-sm">
          <span className="w-24 shrink-0 text-xs text-espresso/40">
            {formatLogTimestamp(new Date(entry.createdAt))}
          </span>
          <span className="flex-1 text-espresso/70">{premixLogText(entry)}</span>
          <span className="shrink-0 text-xs text-espresso/40">(total: {entry.newTotal})</span>
        </div>
      ))}
    </div>
  )
}

function ProductionPage() {
  const [weekStart, setWeekStart] = useState<Date>(() => getMostRecentMonday())
  const [week, setWeek] = useState<ProductionWeek | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [hasError, setHasError] = useState(false)

  const [preview, setPreview] = useState<ProductionPlanPreview | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)

  const [products, setProducts] = useState<Product[]>([])
  const [mixIngredients, setMixIngredients] = useState<MixIngredient[]>([])
  const [completionSummaries, setCompletionSummaries] = useState<Record<string, ProductionRunCompletionSummary>>({})

  const [premix, setPremix] = useState<PremixStatus | null>(null)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [premixLog, setPremixLog] = useState<PremixLogEntry[] | null>(null)

  const [addDayOpen, setAddDayOpen] = useState(false)
  const [addDayDate, setAddDayDate] = useState('')
  const [addDayMixes, setAddDayMixes] = useState('')

  const [toastMessage, setToastMessage] = useState<string | null>(null)

  const weekIso = useMemo(() => weekStart.toISOString(), [weekStart])
  const isCurrentWeek = weekStart.getTime() === getMostRecentMonday().getTime()

  const loadWeek = useCallback(async () => {
    setIsLoading(true)
    setHasError(false)
    setPreview(null)
    // Premix loads INDEPENDENTLY of the week plan — it must never be blocked
    // by (or hidden behind) the week/mix/product fetches, so the premix
    // section paints as soon as its own request returns.
    apiClient
      .get<PremixStatus>('/api/production/premix')
      .then(setPremix)
      .catch(() => {
        /* non-fatal — the section still renders as 0 */
      })
    try {
      const wk = await apiClient.get<ProductionWeek | null>(`/api/production/week?weekOf=${weekIso}`)
      setWeek(wk)
      if (wk) {
        const [mix, prods] = await Promise.all([
          apiClient.get<MixIngredient[]>('/api/production/mix-ingredients'),
          apiClient.get<Product[]>('/api/products'),
        ])
        setMixIngredients(mix)
        setProducts(prods)
      }
    } catch {
      setHasError(true)
    } finally {
      setIsLoading(false)
    }
  }, [weekIso])

  useEffect(() => {
    loadWeek()
  }, [loadWeek])

  const { hasStandard, hasMini } = useMemo(() => {
    const bagByName = new Map(products.map((p) => [p.name, p.bagType]))
    let std = false
    let mini = false
    for (const p of preview?.productBreakdown ?? []) {
      const bag = bagByName.get(p.productName)
      if (bag === 'mini') mini = true
      else if (bag === 'regular') std = true
    }
    if (!preview) return { hasStandard: true, hasMini: true }
    return { hasStandard: std, hasMini: mini }
  }, [preview, products])

  async function handleCalculate() {
    setPreviewLoading(true)
    try {
      const p = await apiClient.get<ProductionPlanPreview>(`/api/production/calculate?weekOf=${weekIso}`)
      setPreview(p)
    } catch {
      setToastMessage('Could not calculate the plan. Try again.')
    } finally {
      setPreviewLoading(false)
    }
  }

  async function handleCreatePlan() {
    try {
      await apiClient.post<ProductionWeek>('/api/production/week', { weekOf: weekIso })
      setPreview(null)
      await loadWeek()
      setToastMessage('Production plan created')
    } catch {
      setToastMessage('Could not create the plan. Try again.')
    }
  }

  async function handleAddPremix(count: number, notes: string) {
    try {
      const status = await apiClient.post<PremixStatus>('/api/production/premix', {
        action: 'add',
        count,
        notes: notes || undefined,
      })
      setPremix(status)
      if (historyOpen) await refreshHistory()
      setToastMessage('Premixes added')
    } catch {
      setToastMessage('Could not update premixes. Try again.')
    }
  }

  async function handleSetPremix(count: number, notes: string) {
    try {
      const status = await apiClient.post<PremixStatus>('/api/production/premix', {
        action: 'set',
        count,
        notes: notes || undefined,
      })
      setPremix(status)
      if (historyOpen) await refreshHistory()
      setToastMessage('Premix count set')
    } catch {
      setToastMessage('Could not update premixes. Try again.')
    }
  }

  async function refreshHistory() {
    const log = await apiClient.get<PremixLogEntry[]>('/api/production/premix/log')
    setPremixLog(log)
  }

  async function toggleHistory() {
    const next = !historyOpen
    setHistoryOpen(next)
    if (next && premixLog === null) {
      try {
        await refreshHistory()
      } catch {
        setPremixLog([])
      }
    }
  }

  async function handleStartRun(dayId: string) {
    try {
      await apiClient.post<ProductionRun>('/api/production/runs', { productionDayId: dayId })
      await loadWeek()
      setToastMessage('Production run started')
    } catch {
      setToastMessage('Could not start the run. Try again.')
    }
  }

  async function handleEditDayMixes(dayId: string, mixesAssigned: number) {
    try {
      await apiClient.patch(`/api/production/days/${dayId}/mixes`, { mixesAssigned })
      await loadWeek()
      setToastMessage('Mixes updated')
    } catch {
      setToastMessage('Could not update mixes. Try again.')
    }
  }

  async function handleAddDay() {
    if (!week) return
    const mixes = Number(addDayMixes)
    if (addDayDate.trim().length === 0) {
      setToastMessage('Pick a date for the production day')
      return
    }
    if (!Number.isInteger(mixes) || mixes < 1 || mixes > 12) {
      setToastMessage('Mixes must be between 1 and 12')
      return
    }
    try {
      // Date input is local yyyy-mm-dd; send midday to avoid TZ day-shift.
      await apiClient.post(`/api/production/weeks/${week.id}/days`, {
        date: new Date(`${addDayDate}T12:00:00`).toISOString(),
        mixesAssigned: mixes,
      })
      setAddDayOpen(false)
      await loadWeek()
      setToastMessage('Production day added')
    } catch (err) {
      setToastMessage(err instanceof Error ? err.message : 'Could not add the day. Try again.')
    }
  }

  async function handleUpdateMixes(runId: string, mixesCompleted: number) {
    try {
      await apiClient.patch<ProductionRun>(`/api/production/runs/${runId}/mixes`, { mixesCompleted })
      setWeek((prev) =>
        prev
          ? {
              ...prev,
              days: prev.days.map((d) => ({
                ...d,
                runs: d.runs.map((r) => (r.id === runId ? { ...r, mixesCompleted } : r)),
              })),
            }
          : prev,
      )
    } catch {
      setToastMessage('Could not update mixes. Try again.')
      await loadWeek()
    }
  }

  async function handleCompleteRun(runId: string) {
    try {
      const summary = await apiClient.post<ProductionRunCompletionSummary>(
        `/api/production/runs/${runId}/complete`,
        {},
      )
      const dayId = week?.days.find((d) => d.runs.some((r) => r.id === runId))?.id
      if (dayId) {
        setCompletionSummaries((prev) => ({ ...prev, [dayId]: summary }))
      }
      setPremixLog(null) // premix was auto-deducted — force a history refetch
      await loadWeek()
      setToastMessage('Production run completed — inventory deducted')
    } catch {
      setToastMessage('Could not complete the run. Try again.')
    }
  }

  const daysComplete = week?.days.filter((d) => d.status === 'COMPLETED').length ?? 0
  const totalDays = week?.days.length ?? 0
  const progressPercent = totalDays > 0 ? (daysComplete / totalDays) * 100 : 0
  const weekComplete = week?.status === 'COMPLETED'
  const totalMixesCompleted =
    week?.days.reduce(
      (sum, d) => sum + d.runs.filter((r) => r.status === 'COMPLETED').reduce((s, r) => s + r.mixesCompleted, 0),
      0,
    ) ?? 0

  return (
    <AppLayout>
      <div className="max-w-3xl p-6 md:p-8">
        {hasError && (
          <div className="mb-6 rounded-lg border border-brick-oven/20 bg-brick-oven/10 p-3 text-sm text-espresso">
            Couldn't load production. Pull down to refresh.
          </div>
        )}

        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-medium text-espresso">Production</h1>
            <div className="mt-1 flex items-center gap-2 text-sm text-espresso/50">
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
              {!isCurrentWeek && (
                <button
                  type="button"
                  onClick={() => setWeekStart(getMostRecentMonday())}
                  className="text-xs text-brick-oven hover:text-brick-oven/80"
                >
                  Current week
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Bakery-level premix status — ALWAYS the second thing on the page,
            regardless of week-plan or loading state. Renders as 0 while premix
            data loads (never conditionally hidden). mixesNeeded falls back to
            0 before a plan exists. */}
        <div className="mt-2">
          <PremixSection
            premix={premix}
            mixesNeeded={week?.totalMixesNeeded ?? 0}
            onAdd={handleAddPremix}
            onSet={handleSetPremix}
          />
        </div>

        {isLoading ? (
          <SkeletonCards />
        ) : !week ? (
          preview ? (
            <div className="mt-6 rounded-2xl bg-warm-dough p-6">
              <h2 className="font-display text-lg text-espresso">
                Production plan — {formatWeekRange(weekStart).replace('Week of ', 'week of ')}
              </h2>
              <div className="mt-4 flex flex-col gap-1 text-sm text-espresso">
                <div>Total loaves confirmed: {preview.totalLoaves}</div>
                <div>Total mixes needed: {preview.totalMixesNeeded}</div>
                <div>Production days needed: {preview.productionDaysNeeded}</div>
              </div>

              <div className="mt-4 flex flex-col gap-1 text-sm text-espresso">
                {preview.productionDates.map((date, i) => (
                  <div key={i}>
                    {formatDayLabel(new Date(date))} — {preview.mixesPerDay[i]} mixes
                  </div>
                ))}
              </div>

              <div className="mt-4">
                <div className="text-xs font-medium uppercase tracking-wider text-espresso/50">Breakdown</div>
                <div className="mt-2 flex flex-col gap-1">
                  {preview.productBreakdown.map((p) => (
                    <div key={p.productName} className="flex items-center justify-between text-sm text-espresso">
                      <span className="w-40 shrink-0">{p.productName}</span>
                      <span className="flex-1 text-espresso/60">{p.totalLoaves} loaves</span>
                      <span className="text-right">{p.mixesNeeded} mixes</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="mt-6 flex items-center gap-3">
                <button
                  type="button"
                  onClick={handleCreatePlan}
                  className="min-h-12 rounded-lg bg-brick-oven px-4 text-sm font-medium text-white"
                >
                  Confirm and create plan
                </button>
                <button
                  type="button"
                  onClick={() => setPreview(null)}
                  className="text-sm text-espresso/50 hover:text-espresso"
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-6 flex flex-col items-center gap-3 py-16 text-center">
              <Wheat className="h-8 w-8 text-espresso/20" />
              <p className="text-sm text-espresso/50">No production plan yet for this week</p>
              <p className="text-xs text-espresso/40">{formatWeekRange(weekStart)}</p>
              <button
                type="button"
                disabled={previewLoading}
                onClick={handleCalculate}
                className="mt-2 min-h-12 rounded-lg bg-brick-oven px-4 text-sm font-medium text-white disabled:opacity-60"
              >
                {previewLoading ? 'Calculating...' : 'Calculate production plan →'}
              </button>
            </div>
          )
        ) : (
          <div className="mt-6">
            {weekComplete && (
              <div className="mb-6 rounded-2xl bg-warm-dough p-6">
                <div className="flex items-center gap-2">
                  <h2 className="font-display text-lg text-espresso">
                    Production complete — {formatWeekRange(weekStart).replace('Week of ', 'week of ')}
                  </h2>
                  <Check className="h-5 w-5 text-green-600" />
                </div>
                <div className="mt-3 flex flex-col gap-1 text-sm text-espresso">
                  <div>Total mixes: {totalMixesCompleted}</div>
                  <div>Total loaves produced: ~{totalMixesCompleted * 24}</div>
                </div>
                <button
                  type="button"
                  onClick={() => setWeekStart((w) => addWeeks(w, 1))}
                  className="mt-4 text-sm font-medium text-brick-oven hover:text-brick-oven/80"
                >
                  View next week →
                </button>
              </div>
            )}

            {/* Week summary bar */}
            <div className="rounded-xl bg-warm-dough p-4">
              <div className="text-sm text-espresso">
                {formatWeekRange(weekStart).replace('Week of ', 'Week of ')} · {week.totalMixesNeeded} mixes ·{' '}
                {week.productionDays} production {week.productionDays === 1 ? 'day' : 'days'}
              </div>
              <div className="mt-2 flex items-center gap-3">
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-white">
                  <div className="h-full rounded-full bg-brick-oven" style={{ width: `${progressPercent}%` }} />
                </div>
                <span className="shrink-0 text-xs text-espresso/50">
                  {daysComplete} of {totalDays} days complete
                </span>
              </div>
            </div>

            <div className="mt-4 flex flex-col gap-4">
              {week.days.map((day) => (
                <DayCard
                  key={day.id}
                  day={day}
                  premixCount={premix?.currentCount ?? 0}
                  mixIngredients={mixIngredients}
                  hasStandard={hasStandard}
                  hasMini={hasMini}
                  completionSummary={completionSummaries[day.id]}
                  onStartRun={handleStartRun}
                  onUpdateMixes={handleUpdateMixes}
                  onEditDayMixes={handleEditDayMixes}
                  onCompleteRun={handleCompleteRun}
                />
              ))}
            </div>

            {/* Add production day — only before the week is complete */}
            {!weekComplete && (
              <div className="mt-4">
                {addDayOpen ? (
                  <div className="rounded-2xl border border-espresso/10 bg-white p-4">
                    <div className="flex flex-wrap items-end gap-3">
                      <div>
                        <label className="block text-xs text-espresso/50">Date</label>
                        <input
                          type="date"
                          value={addDayDate}
                          onChange={(e) => setAddDayDate(e.target.value)}
                          className="mt-1 min-h-10 rounded-lg border border-espresso/15 bg-flour-white px-3 text-sm text-espresso outline-none focus:border-brick-oven/50"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-espresso/50">Mixes assigned (max 12)</label>
                        <input
                          type="number"
                          min={1}
                          max={12}
                          value={addDayMixes}
                          onChange={(e) => setAddDayMixes(e.target.value)}
                          className="mt-1 min-h-10 w-24 rounded-lg border border-espresso/15 bg-flour-white px-3 text-sm text-espresso outline-none focus:border-brick-oven/50"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={handleAddDay}
                        className="min-h-10 rounded-lg bg-brick-oven px-4 text-sm font-medium text-white"
                      >
                        Add day
                      </button>
                      <button
                        type="button"
                        onClick={() => setAddDayOpen(false)}
                        className="text-sm text-espresso/50 hover:text-espresso"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setAddDayDate('')
                      setAddDayMixes('')
                      setAddDayOpen(true)
                    }}
                    className="text-sm font-medium text-brick-oven hover:text-brick-oven/80"
                  >
                    + Add production day
                  </button>
                )}
              </div>
            )}

            {/* Premix history */}
            <div className="mt-6 border-t border-espresso/10 pt-4">
              <button
                type="button"
                onClick={toggleHistory}
                className="text-sm font-medium text-espresso/60 hover:text-espresso"
              >
                Premix history {historyOpen ? '▴' : '▾'}
              </button>
              {historyOpen && (
                <div className="mt-3">
                  {premixLog === null ? (
                    <p className="text-sm text-espresso/40">Loading...</p>
                  ) : (
                    <PremixHistory entries={premixLog} />
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      <Toast message={toastMessage} onDismiss={() => setToastMessage(null)} />
    </AppLayout>
  )
}

export default ProductionPage

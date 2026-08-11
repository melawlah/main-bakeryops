import { useCallback, useEffect, useMemo, useState } from 'react'
import { BarChart3, ChevronDown, ChevronLeft, ChevronRight, Mail, RotateCw } from 'lucide-react'
import { Bar, BarChart, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type {
  InventoryThresholdSuggestion,
  InventoryThresholdSuggestionsResult,
  OperatingCostLineItem,
  WeekReport,
  WeekReportData,
} from '@bakeryops/shared'
import AppLayout from '../../components/layout/AppLayout'
import PnLSection, { sumOperatingCosts } from '../../components/reporting/PnLSection'
import Toast from '../../components/ui/Toast'
import { apiClient } from '../../lib/api'
import { formatCurrency } from '../../utils/currency'
import { addWeeks, formatWeekRange, getMostRecentMonday } from '../../utils/week'

const BRICK_OVEN = '#C8522A'
const WARM_DOUGH = '#E7D9C6'

function Trend({ value }: { value: number }) {
  if (value > 2) return <span className="text-espresso">↑ +{value.toFixed(1)}%</span>
  if (value < -2) return <span className="text-brick-oven">↓ {value.toFixed(1)}%</span>
  return <span className="text-espresso/40">→ {value.toFixed(1)}%</span>
}

function MetricCard({
  value,
  label,
  valueClassName = 'text-espresso',
  children,
}: {
  value: string
  label: string
  valueClassName?: string
  children: React.ReactNode
}) {
  return (
    <div className="rounded-xl bg-warm-dough p-4">
      <div className={`text-2xl font-medium ${valueClassName}`}>{value}</div>
      <div className="mt-1 text-xs text-espresso/50">{label}</div>
      <div className="mt-1 text-xs">{children}</div>
    </div>
  )
}

type SectionKey = 'pnl' | 'trend' | 'clients' | 'products' | 'ai' | 'suggestions'

const DEFAULT_SECTIONS: Record<SectionKey, boolean> = {
  pnl: false,
  trend: false,
  clients: false,
  products: false,
  ai: false,
  suggestions: false,
}

// A page-level collapsible section. All start collapsed; the key metrics row
// above them stays always-visible.
function CollapsibleSection({
  title,
  expanded,
  onToggle,
  children,
}: {
  title: string
  expanded: boolean
  onToggle: () => void
  children: React.ReactNode
}) {
  return (
    <div>
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-center justify-between border-b border-espresso/10 py-4"
      >
        <span className="text-base font-medium text-espresso">{title}</span>
        <ChevronDown
          className={`h-4 w-4 text-espresso/40 transition-transform duration-200 ${expanded ? 'rotate-180' : ''}`}
        />
      </button>
      {expanded && <div className="py-4">{children}</div>}
    </div>
  )
}

function GeneratingSkeleton() {
  return (
    <div className="mt-6 flex flex-col gap-4">
      <p className="text-sm text-espresso/50">Generating your report... This takes a few seconds</p>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <div className="h-24 animate-pulse rounded-xl bg-warm-dough" />
        <div className="h-24 animate-pulse rounded-xl bg-warm-dough" />
        <div className="h-24 animate-pulse rounded-xl bg-warm-dough" />
        <div className="h-24 animate-pulse rounded-xl bg-warm-dough" />
      </div>
      <div className="h-60 animate-pulse rounded-xl bg-warm-dough" />
      <div className="h-40 animate-pulse rounded-xl bg-warm-dough" />
    </div>
  )
}

function ReportingPage() {
  const [weekStart, setWeekStart] = useState<Date>(() => getMostRecentMonday())
  const [report, setReport] = useState<WeekReport | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [isGenerating, setIsGenerating] = useState(false)
  const [suggestions, setSuggestions] = useState<InventoryThresholdSuggestion[]>([])
  const [dismissed, setDismissed] = useState<Set<string>>(new Set())
  const [toastMessage, setToastMessage] = useState<string | null>(null)
  // Operating costs are edited inline in the P&L section; kept in local
  // state (seeded from the report) so net profit updates without a full
  // AI regeneration. Revenue and cost of goods stay read-only from the report.
  const [operatingCosts, setOperatingCosts] = useState<OperatingCostLineItem[]>([])

  const weekIso = useMemo(() => weekStart.toISOString(), [weekStart])
  const data: WeekReportData | null = report ? (report.reportData as WeekReportData) : null

  // Section collapse state persists per week (localStorage), so each week
  // remembers what the user had open. All sections start collapsed.
  const sectionsStorageKey = `report_sections_${weekIso.slice(0, 10)}`
  const [expandedSections, setExpandedSections] = useState<Record<SectionKey, boolean>>(DEFAULT_SECTIONS)

  useEffect(() => {
    try {
      const saved = localStorage.getItem(sectionsStorageKey)
      setExpandedSections(saved ? { ...DEFAULT_SECTIONS, ...JSON.parse(saved) } : DEFAULT_SECTIONS)
    } catch {
      setExpandedSections(DEFAULT_SECTIONS)
    }
  }, [sectionsStorageKey])

  function toggleSection(key: SectionKey) {
    setExpandedSections((prev) => {
      const next = { ...prev, [key]: !prev[key] }
      try {
        localStorage.setItem(sectionsStorageKey, JSON.stringify(next))
      } catch {
        /* ignore quota/availability errors */
      }
      return next
    })
  }

  useEffect(() => {
    setOperatingCosts(data?.pnl?.operatingCosts ?? [])
  }, [data])

  // Live P&L derived from the read-only figures + the editable operating costs.
  const revenue = data?.pnl?.revenue ?? 0
  const costOfGoods = data?.pnl?.costOfGoods ?? 0
  const totalOperating = sumOperatingCosts(operatingCosts)
  const netProfit = revenue - costOfGoods - totalOperating
  const netMargin = revenue > 0 ? (netProfit / revenue) * 100 : 0
  const grossMargin = revenue > 0 ? ((revenue - costOfGoods) / revenue) * 100 : 0

  const load = useCallback(async () => {
    setIsLoading(true)
    try {
      // Land on the page → if a report already exists, show it; otherwise
      // auto-generate immediately (no click needed). The Refresh button
      // handles regenerating an existing report.
      const existing = await apiClient.get<WeekReport | null>(`/api/reporting/week?weekOf=${weekIso}`)
      if (existing) {
        setReport(existing)
      } else {
        setIsGenerating(true)
        const generated = await apiClient.post<WeekReport>(`/api/reporting/week/generate?weekOf=${weekIso}`, {})
        setReport(generated)
      }
    } catch {
      setToastMessage('Could not load the report. Try again.')
    } finally {
      setIsLoading(false)
      setIsGenerating(false)
    }
  }, [weekIso])

  useEffect(() => {
    load()
  }, [load])

  const loadSuggestions = useCallback(async () => {
    try {
      const res = await apiClient.get<InventoryThresholdSuggestionsResult>('/api/reporting/inventory-suggestions')
      setSuggestions(res.suggestions)
      setDismissed(new Set())
    } catch {
      /* non-fatal — suggestions are optional */
    }
  }, [])

  useEffect(() => {
    loadSuggestions()
  }, [loadSuggestions])

  async function generate() {
    setIsGenerating(true)
    try {
      const r = await apiClient.post<WeekReport>(`/api/reporting/week/generate?weekOf=${weekIso}`, {})
      setReport(r)
      setToastMessage('Report generated')
    } catch {
      setToastMessage('Could not generate the report. Try again.')
    } finally {
      setIsGenerating(false)
    }
  }

  async function emailReport() {
    try {
      await apiClient.post(`/api/reporting/email?weekOf=${weekIso}`, {})
      setToastMessage('Report emailed to owners')
    } catch (err) {
      setToastMessage(err instanceof Error ? err.message : 'Could not email the report.')
    }
  }

  async function applySuggestion(s: InventoryThresholdSuggestion) {
    try {
      // Threshold endpoint takes packs — convert the kg suggestion.
      await apiClient.patch(`/api/inventory/${s.ingredientId}/threshold`, {
        packsCount: s.suggestedThreshold / s.packSize,
      })
      setDismissed((prev) => new Set(prev).add(s.ingredientId))
      setToastMessage(`${s.ingredientName} threshold updated`)
    } catch {
      setToastMessage('Could not apply the suggestion.')
    }
  }

  const visibleSuggestions = suggestions.filter((s) => !dismissed.has(s.ingredientId))

  const chartData = useMemo(
    () =>
      (data?.weekTrends ?? []).map((w, i, arr) => ({
        label: new Date(w.weekOf).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
        revenue: Math.round(w.revenue),
        isCurrent: i === arr.length - 1,
      })),
    [data],
  )

  return (
    <AppLayout>
      <div className="max-w-4xl p-6 md:p-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-medium text-espresso">Weekly report</h1>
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
            </div>
          </div>

          {report && (
            <div className="flex items-center gap-3">
              {/* Auto-generation means refreshing is rarely needed — keep it
                  quiet and small at the top right. */}
              <button
                type="button"
                onClick={generate}
                disabled={isGenerating}
                className="flex items-center gap-1 text-xs text-espresso/50 hover:text-espresso disabled:opacity-60"
              >
                <RotateCw className="h-3.5 w-3.5" />
                Refresh report
              </button>
              <button
                type="button"
                onClick={emailReport}
                className="flex items-center gap-1.5 rounded-lg border border-espresso/20 px-3 py-1.5 text-sm text-espresso hover:bg-espresso/5"
              >
                <Mail className="h-4 w-4" />
                Email to owners
              </button>
            </div>
          )}
        </div>

        {isGenerating ? (
          <GeneratingSkeleton />
        ) : isLoading ? (
          <div className="mt-6 h-60 animate-pulse rounded-xl bg-warm-dough" />
        ) : !report || !data ? (
          <div className="mt-6 flex flex-col items-center gap-3 py-16 text-center">
            <BarChart3 className="h-8 w-8 text-espresso/20" />
            <p className="text-sm text-espresso/50">
              No report yet for {formatWeekRange(weekStart).replace('Week of ', 'week of ')}
            </p>
            <p className="text-xs text-espresso/40">
              Reports generate from fulfilled orders. Fulfil orders first, then generate your report.
            </p>
            <button
              type="button"
              onClick={generate}
              className="mt-2 min-h-12 rounded-lg bg-brick-oven px-4 text-sm font-medium text-white"
            >
              Generate report →
            </button>
          </div>
        ) : (
          <div className="mt-6 flex flex-col gap-6">
            {/* Key metrics — ALWAYS VISIBLE, never collapsible. */}
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <MetricCard value={formatCurrency(revenue, 'CAD')} label="Revenue">
                <Trend value={data.revenueVsLastWeek} />
              </MetricCard>
              <MetricCard value={formatCurrency(costOfGoods, 'CAD')} label="Cost of goods">
                <span className="text-espresso/40">
                  {data.pnl?.cogsIsActual === false ? 'projected' : `${grossMargin.toFixed(1)}% gross margin`}
                </span>
              </MetricCard>
              <MetricCard
                value={formatCurrency(netProfit, 'CAD')}
                label="Net profit"
                valueClassName={netProfit < 0 ? 'text-brick-oven' : 'text-espresso'}
              >
                <span className="text-espresso/40">{netMargin.toFixed(1)}% net margin</span>
              </MetricCard>
              <MetricCard value={String(data.loavesBaked)} label="Loaves baked">
                <Trend value={data.loavesVsLastWeek} />
              </MetricCard>
            </div>

            {/* Collapsible sections — all collapsed by default, saved per week. */}
            <div className="flex flex-col">
              <CollapsibleSection title="Profit & loss" expanded={expandedSections.pnl} onToggle={() => toggleSection('pnl')}>
                <PnLSection
                  revenue={revenue}
                  costOfGoods={costOfGoods}
                  cogsIsActual={data.pnl?.cogsIsActual ?? true}
                  cogsSource={data.pnl?.cogsSource}
                  costOfGoodsLineItems={data.costOfGoodsLineItems ?? []}
                  operatingCosts={operatingCosts}
                  setOperatingCosts={setOperatingCosts}
                  weekIso={weekIso}
                  currency={data.pnl?.currency ?? 'CAD'}
                  onToast={setToastMessage}
                />
              </CollapsibleSection>

              <CollapsibleSection title="5-week trend" expanded={expandedSections.trend} onToggle={() => toggleSection('trend')}>
                <div className="h-60 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartData} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                      <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fontSize: 12, fill: '#2C1810' }} />
                      <YAxis
                        tickFormatter={(v) => `$${v}`}
                        tickLine={false}
                        axisLine={false}
                        width={56}
                        tick={{ fontSize: 12, fill: '#2C181099' }}
                      />
                      <Tooltip
                        formatter={(v) => [formatCurrency(Number(v), 'CAD'), 'Revenue']}
                        cursor={{ fill: '#2C181008' }}
                      />
                      <Bar dataKey="revenue" radius={[4, 4, 0, 0]}>
                        {chartData.map((d, i) => (
                          <Cell key={i} fill={d.isCurrent ? BRICK_OVEN : WARM_DOUGH} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </CollapsibleSection>

              <CollapsibleSection
                title="Client performance"
                expanded={expandedSections.clients}
                onToggle={() => toggleSection('clients')}
              >
                {/* Desktop table */}
                <table className="hidden w-full text-sm md:table">
                  <thead>
                    <tr className="border-b border-espresso/10 text-left text-xs text-espresso/40">
                      <th className="pb-2 font-medium">Client</th>
                      <th className="pb-2 text-right font-medium">Revenue</th>
                      <th className="pb-2 text-right font-medium">Loaves</th>
                      <th className="pb-2 text-right font-medium">Trend</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.clientPerformance.map((c) => (
                      <tr key={c.clientId} className={`border-b border-espresso/5 ${c.revenue === 0 ? 'text-espresso/40' : 'text-espresso'}`}>
                        <td className="py-2">{c.clientName}</td>
                        <td className="py-2 text-right">{formatCurrency(c.revenue, 'CAD')}</td>
                        <td className="py-2 text-right">{c.loaves}</td>
                        <td className="py-2 text-right">{c.revenue === 0 ? '—' : <Trend value={c.trend} />}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {/* Mobile stacked */}
                <div className="flex flex-col gap-2 md:hidden">
                  {data.clientPerformance.map((c) => (
                    <div
                      key={c.clientId}
                      className={`rounded-xl border border-espresso/10 p-3 ${c.revenue === 0 ? 'text-espresso/40' : ''}`}
                    >
                      <div className="flex items-center justify-between">
                        <span className={`text-sm ${c.revenue === 0 ? '' : 'font-medium text-espresso'}`}>{c.clientName}</span>
                        {c.revenue === 0 ? <span className="text-xs">—</span> : <Trend value={c.trend} />}
                      </div>
                      <div className="mt-0.5 text-xs text-espresso/50">
                        {formatCurrency(c.revenue, 'CAD')} · {c.loaves} loaves
                      </div>
                    </div>
                  ))}
                </div>
              </CollapsibleSection>

              {data.productsToWatch.length > 0 && (
                <CollapsibleSection
                  title="Products to watch"
                  expanded={expandedSections.products}
                  onToggle={() => toggleSection('products')}
                >
                  <div className="flex flex-col gap-2">
                    {data.productsToWatch.map((p) => (
                      <div key={p.productName} className="rounded-xl border border-espresso/10 bg-white p-4">
                        <div className="text-sm font-medium text-espresso">{p.productName}</div>
                        <div className="mt-0.5 text-xs text-espresso/50">
                          {p.loaves} loaves · Slow · {p.weeks} weeks
                        </div>
                        <div className="mt-1 text-xs text-espresso/40">{p.note}</div>
                      </div>
                    ))}
                  </div>
                </CollapsibleSection>
              )}

              <CollapsibleSection title="AI analysis" expanded={expandedSections.ai} onToggle={() => toggleSection('ai')}>
                <div className="flex items-center justify-between">
                  <p className="text-xs text-espresso/40">
                    Generated by Claude ·{' '}
                    {new Date(report.regeneratedAt ?? report.generatedAt).toLocaleDateString('en-US', {
                      weekday: 'short',
                      day: 'numeric',
                      month: 'short',
                    })}
                    ,{' '}
                    {new Date(report.regeneratedAt ?? report.generatedAt).toLocaleTimeString('en-US', {
                      hour: 'numeric',
                      minute: '2-digit',
                    })}
                  </p>
                  <button
                    type="button"
                    onClick={generate}
                    disabled={isGenerating}
                    className="text-xs text-espresso/50 hover:text-espresso disabled:opacity-60"
                  >
                    ↻ Regenerate
                  </button>
                </div>
                <div className="mt-3 whitespace-pre-line text-sm leading-relaxed text-espresso">{report.aiAnalysis}</div>
              </CollapsibleSection>

              {visibleSuggestions.length > 0 && (
                <CollapsibleSection
                  title="Inventory suggestions"
                  expanded={expandedSections.suggestions}
                  onToggle={() => toggleSection('suggestions')}
                >
                  <p className="text-xs text-espresso/40">Suggested by Claude based on 8 weeks of consumption data</p>
                  <div className="mt-3 flex flex-col gap-3">
                    {visibleSuggestions.map((s) => (
                      <div key={s.ingredientId} className="rounded-xl border border-espresso/10 bg-white p-4">
                        <div className="text-sm font-medium text-espresso">{s.ingredientName}</div>
                        <div className="mt-1 text-xs text-espresso/50">
                          Current threshold: {s.currentThreshold}
                          {s.unit === 'count' ? '' : s.unit}
                        </div>
                        <div className="text-xs text-espresso/50">
                          Suggested: {s.suggestedThreshold}
                          {s.unit === 'count' ? '' : s.unit} ({s.packDisplay})
                        </div>
                        <div className="mt-1 text-xs italic text-espresso/40">"{s.reason}"</div>
                        <div className="mt-2 flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => applySuggestion(s)}
                            className="rounded-lg bg-brick-oven px-3 py-1.5 text-xs font-medium text-white"
                          >
                            Apply suggestion
                          </button>
                          <button
                            type="button"
                            onClick={() => setDismissed((prev) => new Set(prev).add(s.ingredientId))}
                            className="text-xs text-espresso/50 hover:text-espresso"
                          >
                            Dismiss
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={loadSuggestions}
                    className="mt-3 text-xs text-espresso/50 hover:text-espresso"
                  >
                    Refresh suggestions
                  </button>
                </CollapsibleSection>
              )}
            </div>
          </div>
        )}
      </div>

      <Toast message={toastMessage} onDismiss={() => setToastMessage(null)} />
    </AppLayout>
  )
}

export default ReportingPage

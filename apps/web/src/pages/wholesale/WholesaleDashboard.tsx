import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type {
  DashboardAlert,
  DashboardProductionSummary,
  DashboardWeekSummary,
  ProductionDay,
  ProductionDayStatus,
  ProductionWeek,
} from '@bakeryops/shared'
import AppLayout from '../../components/layout/AppLayout'
import { useAuth } from '../../context/AuthContext'
import { apiClient } from '../../lib/api'
import { formatCurrency } from '../../utils/currency'
import { getMostRecentMonday } from '../../utils/week'

const PRODUCTION_DAY_STATUS_LABEL: Record<ProductionDayStatus, string> = {
  PENDING: 'Pending',
  PREMIX_RECORDED: 'Premix recorded ✓',
  IN_PROGRESS: 'In progress',
  COMPLETED: 'Complete ✓',
}

function productionDaySummary(day: ProductionDay): string {
  const weekday = new Date(day.date).toLocaleDateString('en-US', { weekday: 'short' })
  return `${weekday}: ${PRODUCTION_DAY_STATUS_LABEL[day.status]}`
}

function getGreeting(): string {
  const hour = new Date().getHours()
  if (hour < 12) return 'Good morning'
  if (hour < 17) return 'Good afternoon'
  return 'Good evening'
}

function getDayContext(): string {
  const day = new Date().getDay()
  if (day === 3 || day === 4) return '· production day'
  if (day === 1) return '· orders coming in'
  if (day === 5) return '· delivery day'
  return ''
}

function alertAccent(severity: DashboardAlert['severity']): string {
  return severity === 'urgent'
    ? 'bg-brick-oven/10 border-brick-oven/20 text-brick-oven'
    : 'bg-golden-crust/10 border-golden-crust/20 text-golden-crust'
}

function alertHref(type: DashboardAlert['type']): string {
  return type === 'review_required' ? '/wholesale/orders?tab=review' : '/wholesale/inventory'
}

function StatSkeleton() {
  return <div className="h-24 animate-pulse rounded-xl bg-warm-dough" />
}

interface StatCardProps {
  value: string | number
  label: string
  sub: string
  concerning?: boolean
  // Explicit colour override for the value (e.g. the premix card's
  // three-way sufficient/low/empty colouring); wins over `concerning`.
  valueColorClass?: string
  className?: string
  onClick?: () => void
}

function StatCard({ value, label, sub, concerning, valueColorClass, className, onClick }: StatCardProps) {
  const valueColor = valueColorClass ?? (concerning ? 'text-brick-oven' : 'text-espresso')
  const content = (
    <>
      <div className={`text-2xl font-medium ${valueColor}`}>{value}</div>
      <div className="mt-1 text-xs text-espresso/50">{label}</div>
      <div className="mt-1 text-xs text-espresso/40">{sub}</div>
    </>
  )

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={`rounded-xl bg-warm-dough p-4 text-left cursor-pointer transition-colors hover:bg-warm-dough/70 ${className ?? ''}`}
      >
        {content}
      </button>
    )
  }

  return <div className={`rounded-xl bg-warm-dough p-4 ${className ?? ''}`}>{content}</div>
}

const PREMIX_VALUE_COLOR: Record<DashboardWeekSummary['premixStatus'], string> = {
  sufficient: 'text-espresso',
  low: 'text-golden-crust',
  empty: 'text-brick-oven',
}

function premixSub(mixesNeeded: number, surplus: number): string {
  return surplus >= 0
    ? `needs ${mixesNeeded} this week · ${surplus} surplus`
    : `needs ${mixesNeeded} this week · ${Math.abs(surplus)} short`
}

function clientsNotYetOrderedSub(count: number, names: string[]): string {
  if (count === 0) return 'everyone has ordered'
  if (count <= 2) return names.join(', ')
  const remaining = count - 2
  return `${names.slice(0, 2).join(', ')} and ${remaining} other${remaining === 1 ? '' : 's'}`
}

function WholesaleDashboard() {
  const { user } = useAuth()
  const navigate = useNavigate()

  const [summary, setSummary] = useState<DashboardWeekSummary | null>(null)
  const [production, setProduction] = useState<DashboardProductionSummary | null>(null)
  const [alerts, setAlerts] = useState<DashboardAlert[] | null>(null)
  const [productionWeek, setProductionWeek] = useState<ProductionWeek | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [hasError, setHasError] = useState(false)

  useEffect(() => {
    async function load() {
      setIsLoading(true)
      setHasError(false)
      try {
        const weekIso = getMostRecentMonday().toISOString()
        const [summaryRes, productionRes, alertsRes, productionWeekRes] = await Promise.all([
          apiClient.get<DashboardWeekSummary>('/api/dashboard/summary'),
          apiClient.get<DashboardProductionSummary>('/api/dashboard/production'),
          apiClient.get<{ alerts: DashboardAlert[] }>('/api/dashboard/alerts'),
          apiClient.get<ProductionWeek | null>(`/api/production/week?weekOf=${weekIso}`),
        ])
        setSummary(summaryRes)
        setProduction(productionRes)
        setAlerts(alertsRes.alerts)
        setProductionWeek(productionWeekRes)
      } catch {
        // Never show the raw error — the banner below is the only surface.
        setHasError(true)
      } finally {
        setIsLoading(false)
      }
    }
    load()
  }, [])

  const displayName = user ? (user.preferredName ?? user.name.split(' ')[0]) : ''
  const weekdayName = new Date().toLocaleDateString('en-US', { weekday: 'long' })
  const dayContext = getDayContext()

  return (
    <AppLayout>
      <div className="max-w-5xl p-6 md:p-8">
        {hasError && (
          <div className="mb-6 rounded-lg border border-brick-oven/20 bg-brick-oven/10 p-3 text-sm text-espresso">
            Couldn't load dashboard data. Pull down to refresh.
          </div>
        )}

        <h1 className="font-display text-2xl text-espresso md:text-3xl">
          {getGreeting()}, {displayName}
        </h1>
        <p className="mt-1 text-sm text-espresso/50">
          {weekdayName}
          {dayContext ? ` ${dayContext}` : ''}
          {summary
            ? ` · week of ${new Date(summary.weekOf).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`
            : ''}
        </p>

        {alerts && alerts.length > 0 && (
          <div className="mt-6 flex flex-col gap-2">
            {alerts.map((alert, index) => (
              <button
                key={index}
                type="button"
                onClick={() => navigate(alertHref(alert.type))}
                className={`rounded-lg border p-3 text-left text-sm ${alertAccent(alert.severity)}`}
              >
                {alert.message}
              </button>
            ))}
          </div>
        )}

        <div className="mt-6 grid grid-cols-2 gap-3 md:grid-cols-5">
          {isLoading || !summary ? (
            <>
              <StatSkeleton />
              <StatSkeleton />
              <StatSkeleton />
              <StatSkeleton />
              <StatSkeleton />
            </>
          ) : (
            <>
              <StatCard
                value={summary.totalOrders}
                label="Orders this week"
                sub={`${summary.confirmedOrders} confirmed · ${summary.pendingOrders} pending`}
                concerning={summary.ordersNeedingReview > 0}
              />
              <StatCard
                value={formatCurrency(summary.confirmedRevenue, summary.currency)}
                label="Confirmed revenue"
                sub="pending excluded"
              />
              <StatCard value={summary.totalLoavesToProduce} label="Loaves to produce" sub="confirmed only" />
              <StatCard
                value={summary.clientsNotYetOrdered}
                label="Clients not yet ordered"
                sub={clientsNotYetOrderedSub(summary.clientsNotYetOrdered, summary.clientsNotYetOrderedNames)}
                concerning={summary.clientsNotYetOrdered > 0}
                onClick={() => navigate('/wholesale/clients')}
              />
              {/* Premix card — spans both columns on mobile (clean 2×2 + full
                  width) and sits inline on desktop's 5-col row. */}
              <StatCard
                value={summary.premixCount}
                label="Premixes on hand"
                sub={premixSub(summary.mixesNeededThisWeek, summary.premixSurplus)}
                valueColorClass={PREMIX_VALUE_COLOR[summary.premixStatus]}
                className="col-span-2 md:col-span-1"
                onClick={() => navigate('/wholesale/production')}
              />
            </>
          )}
        </div>

        {/* Production status — only shown when a plan exists for this week.
            Tappable; navigates to the production page. */}
        {productionWeek && productionWeek.days.length > 0 && (
          <button
            type="button"
            onClick={() => navigate('/wholesale/production')}
            className="mt-6 block w-full rounded-xl bg-warm-dough p-4 text-left transition-colors hover:bg-warm-dough/70"
          >
            <div className="text-sm font-medium text-espresso">Production this week</div>
            <div className="mt-1 text-sm text-espresso/60">
              {productionWeek.days.map((day) => productionDaySummary(day)).join('  |  ')}
            </div>
          </button>
        )}

        <div className="mt-8">
          <h2 className="text-sm font-medium text-espresso">
            Production this week <span className="font-normal text-espresso/50">— confirmed orders only</span>
          </h2>

          <div className="mt-4 flex flex-col gap-3">
            {isLoading || !production ? (
              <>
                <div className="h-6 animate-pulse rounded bg-warm-dough" />
                <div className="h-6 animate-pulse rounded bg-warm-dough" />
                <div className="h-6 animate-pulse rounded bg-warm-dough" />
              </>
            ) : production.items.length === 0 ? (
              <p className="text-sm text-espresso/50">
                No confirmed orders yet this week. Orders will appear here once confirmed.
              </p>
            ) : (
              production.items.map((item) => (
                <div key={item.productId} className="flex items-center gap-3">
                  <div className="w-32 flex-shrink-0 text-sm text-espresso">{item.productName}</div>
                  <div className="h-1.5 flex-1 rounded-full bg-warm-dough">
                    <div
                      className="h-1.5 rounded-full bg-brick-oven"
                      style={{ width: `${item.percentageOfTotal}%` }}
                    />
                  </div>
                  <div className="w-20 flex-shrink-0 text-right text-sm text-espresso/60">
                    {item.totalQuantity} loaves
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </AppLayout>
  )
}

export default WholesaleDashboard

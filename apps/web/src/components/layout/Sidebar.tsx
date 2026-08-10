import { useEffect, useState, type ComponentType } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { LayoutDashboard, ClipboardList, ChefHat, BarChart3, Users, Package, Calendar, Settings, PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import type { DashboardAlert } from '@bakeryops/shared'
import { useAuth } from '../../context/AuthContext'
import { apiClient } from '../../lib/api'
import { initialsOf } from '../../utils/initials'

const SIDEBAR_COLLAPSED_KEY = 'sidebar_collapsed'

interface NavItem {
  label: string
  to: string
  icon: ComponentType<{ className?: string }>
  exact?: boolean
  // Nav key used to attach a live badge count (combined items needing review).
  badgeKey?: 'review'
}

// Owner/admin navigation.
const MANAGER_PRIMARY_NAV: NavItem[] = [
  { label: 'Dashboard', to: '/wholesale', icon: LayoutDashboard, exact: true },
  { label: 'Orders', to: '/wholesale/orders', icon: ClipboardList, badgeKey: 'review' },
  { label: 'Production', to: '/wholesale/production', icon: ChefHat },
  { label: 'Reports', to: '/wholesale/reporting', icon: BarChart3 },
]

const MANAGER_MANAGE_NAV: NavItem[] = [
  { label: 'Clients', to: '/wholesale/clients', icon: Users },
  { label: 'Inventory', to: '/wholesale/inventory', icon: Package },
  { label: 'Staff', to: '/wholesale/staff', icon: Calendar },
]

// Staff navigation — only the pages they can access. Orders is available to
// all authenticated users (the API sanitizes financial/contact data for staff).
// A driver's whole job is today's delivery run — one page, read-only.
const DRIVER_NAV: NavItem[] = [{ label: 'Orders', to: '/wholesale/orders', icon: ClipboardList }]

const STAFF_NAV: NavItem[] = [
  { label: 'Orders', to: '/wholesale/orders', icon: ClipboardList },
  { label: 'Production', to: '/wholesale/production', icon: ChefHat },
  { label: 'Staff', to: '/wholesale/staff', icon: Calendar },
]

const SETTINGS_NAV: NavItem = { label: 'Settings', to: '/wholesale/settings', icon: Settings }

function NavRow({ item, collapsed, active, badge }: { item: NavItem; collapsed: boolean; active: boolean; badge?: number }) {
  const Icon = item.icon
  const showBadge = badge !== undefined && badge > 0
  return (
    <Link
      to={item.to}
      title={collapsed ? item.label : undefined}
      aria-current={active ? 'page' : undefined}
      className={`relative flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm transition-colors ${
        collapsed ? 'justify-center' : ''
      } ${active ? 'bg-brick-oven text-white' : 'text-flour-white/50 hover:bg-flour-white/5'}`}
    >
      <span className="relative shrink-0">
        <Icon className={`h-5 w-5 ${active ? 'text-white' : 'text-flour-white/40'}`} />
        {showBadge && collapsed && (
          <span className="absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-brick-oven px-1 text-[10px] font-medium text-white">
            {badge}
          </span>
        )}
      </span>
      {!collapsed && <span className="flex-1">{item.label}</span>}
      {!collapsed && showBadge && (
        <span className={`flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] font-medium ${active ? 'bg-white/25 text-white' : 'bg-brick-oven text-white'}`}>
          {badge}
        </span>
      )}
    </Link>
  )
}

function titleCase(value: string): string {
  return value.charAt(0) + value.slice(1).toLowerCase()
}

function Sidebar() {
  const { user, isOwner, isAdmin: isOwnerOrAdmin, isDriver } = useAuth()
  const location = useLocation()
  const [collapsed, setCollapsed] = useState<boolean>(
    () => localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === 'true',
  )
  const [reviewBadge, setReviewBadge] = useState(0)

  useEffect(() => {
    localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(collapsed))
  }, [collapsed])

  // Live "needs review" badge on Orders — combined pending orders +
  // unreviewed WhatsApp messages. Reuses the dashboard alert's combined
  // count (single source of truth) and refetches on every route change so
  // it clears as soon as the user works through the queue.
  useEffect(() => {
    // The dashboard alerts endpoint is owner/admin-only — don't fetch it for
    // staff (it would 403 on every navigation).
    if (!isOwnerOrAdmin) {
      setReviewBadge(0)
      return
    }
    let cancelled = false
    apiClient
      .get<{ alerts: DashboardAlert[] }>('/api/dashboard/alerts')
      .then((r) => {
        if (cancelled) return
        const review = r.alerts.find((a) => a.type === 'review_required')
        setReviewBadge(review?.count ?? 0)
      })
      .catch(() => {
        /* non-fatal — badge just won't show */
      })
    return () => {
      cancelled = true
    }
  }, [location.pathname, isOwnerOrAdmin])

  function isActive(item: NavItem): boolean {
    return item.exact ? location.pathname === item.to : location.pathname.startsWith(item.to)
  }

  const displayName = user ? (user.preferredName ?? user.name.split(' ')[0]) : ''

  return (
    <aside
      className={`hidden md:flex md:h-full md:flex-col ${collapsed ? 'w-16' : 'w-52'} bg-espresso transition-all duration-200`}
    >
      <div className="px-3 pt-5 pb-3">
        {collapsed ? (
          <div className="text-center font-display text-sm text-flour-white/90">wb</div>
        ) : (
          <div>
            <div className="font-display text-sm text-flour-white/90">wazobia bakery</div>
            <div className="mt-0.5 text-[9px] tracking-widest text-flour-white/30">WHOLESALE</div>
          </div>
        )}
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="mt-3 rounded p-1 text-flour-white/30 transition-colors hover:text-flour-white/60"
        >
          {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
        </button>
      </div>

      <nav className="flex flex-col gap-1 px-2">
        {(isOwnerOrAdmin ? MANAGER_PRIMARY_NAV : isDriver ? DRIVER_NAV : STAFF_NAV).map((item) => (
          <NavRow
            key={item.to}
            item={item}
            collapsed={collapsed}
            active={isActive(item)}
            badge={item.badgeKey === 'review' ? reviewBadge : undefined}
          />
        ))}
      </nav>

      {/* "Manage" section — owners and admins only. */}
      {isOwnerOrAdmin && (
        <div className="mt-6 px-2">
          {collapsed ? (
            <div className="mx-1 border-t border-flour-white/10" />
          ) : (
            <div className="px-3 text-[10px] tracking-widest text-flour-white/30">MANAGE</div>
          )}
          <nav className="mt-2 flex flex-col gap-1">
            {MANAGER_MANAGE_NAV.map((item) => (
              <NavRow key={item.to} item={item} collapsed={collapsed} active={isActive(item)} />
            ))}
          </nav>
        </div>
      )}

      <div className="mt-auto px-2 pb-4">
        {/* Settings is owner-only — the whole surface (bakery profile,
            products, recipe, team management) is owner-scoped. */}
        {isOwner && <NavRow item={SETTINGS_NAV} collapsed={collapsed} active={isActive(SETTINGS_NAV)} />}

        {user && (
          <div className={`mt-3 flex items-center gap-2 px-3 py-2 ${collapsed ? 'justify-center' : ''}`}>
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brick-oven text-xs font-medium text-white">
              {initialsOf(user.preferredName ?? user.name)}
            </div>
            {!collapsed && (
              <div className="min-w-0">
                <div className="truncate text-sm text-flour-white/90">{displayName}</div>
                <div className="truncate text-xs text-flour-white/40">{titleCase(user.role)}</div>
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  )
}

export default Sidebar

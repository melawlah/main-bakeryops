import { useEffect, useState, type ComponentType } from 'react'
import { Link, useLocation } from 'react-router-dom'
import {
  LayoutDashboard,
  ClipboardList,
  ChefHat,
  BarChart3,
  MoreHorizontal,
  Users,
  Package,
  Calendar,
  Settings,
  ChevronRight,
} from 'lucide-react'
import type { DashboardAlert } from '@bakeryops/shared'
import { useAuth } from '../../context/AuthContext'
import { apiClient } from '../../lib/api'

interface TabItem {
  label: string
  to: string
  icon: ComponentType<{ className?: string }>
  exact?: boolean
  badgeKey?: 'review'
}

// Owner/admin bottom tabs.
const MANAGER_TABS: TabItem[] = [
  { label: 'Dashboard', to: '/wholesale', icon: LayoutDashboard, exact: true },
  { label: 'Orders', to: '/wholesale/orders', icon: ClipboardList, badgeKey: 'review' },
  { label: 'Production', to: '/wholesale/production', icon: ChefHat },
]

// Staff bottom tabs. Orders is available to all authenticated users (the API
// sanitizes financial/contact data for staff). Staff have no extra pages
// beyond these tabs, so their "More" drawer is empty and the button is hidden.
// SOPs + Clock in/out are tabs inside the Staff page.
// Drivers get the single Orders tab (their delivery manifest).
const DRIVER_TABS: TabItem[] = [{ label: 'Orders', to: '/wholesale/orders', icon: ClipboardList }]

const STAFF_TABS: TabItem[] = [
  { label: 'Orders', to: '/wholesale/orders', icon: ClipboardList },
  { label: 'Production', to: '/wholesale/production', icon: ChefHat },
  { label: 'Staff', to: '/wholesale/staff', icon: Calendar },
]

// Owner/admin "More" drawer items (Settings appended for owners only).
const DRAWER_ITEMS: TabItem[] = [
  { label: 'Reports', to: '/wholesale/reporting', icon: BarChart3 },
  { label: 'Clients', to: '/wholesale/clients', icon: Users },
  { label: 'Inventory', to: '/wholesale/inventory', icon: Package },
  { label: 'Staff', to: '/wholesale/staff', icon: Calendar },
]

// Settings is owner-only (mirrors the desktop Sidebar) — appended to the
// drawer items only when the current user is an owner.
const SETTINGS_ITEM: TabItem = { label: 'Settings', to: '/wholesale/settings', icon: Settings }

function BottomTabBar() {
  const { isOwner, isAdmin: isOwnerOrAdmin, isDriver } = useAuth()
  const location = useLocation()
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [reviewBadge, setReviewBadge] = useState(0)

  // Combined "needs review" count (pending orders + unreviewed WhatsApp
  // messages) — reuses the dashboard alert as the single source of truth.
  // Owner/admin-only endpoint, so only fetch it for them.
  useEffect(() => {
    if (!isOwnerOrAdmin) {
      setReviewBadge(0)
      return
    }
    let cancelled = false
    apiClient
      .get<{ alerts: DashboardAlert[] }>('/api/dashboard/alerts')
      .then((r) => {
        if (cancelled) return
        setReviewBadge(r.alerts.find((a) => a.type === 'review_required')?.count ?? 0)
      })
      .catch(() => {
        /* non-fatal */
      })
    return () => {
      cancelled = true
    }
  }, [location.pathname, isOwnerOrAdmin])

  const tabs = isOwnerOrAdmin ? MANAGER_TABS : isDriver ? DRIVER_TABS : STAFF_TABS
  // Staff have no extra pages beyond their tabs, so their "More" drawer is
  // empty and the More button is hidden.
  const drawerItems = isOwnerOrAdmin ? (isOwner ? [...DRAWER_ITEMS, SETTINGS_ITEM] : DRAWER_ITEMS) : []

  function isActive(item: TabItem): boolean {
    return item.exact ? location.pathname === item.to : location.pathname.startsWith(item.to)
  }

  // "More" itself isn't a route, but it's the only way to reach the
  // drawer items from mobile nav — showing it active while on one of
  // those pages keeps the tab bar from looking like nothing is selected.
  const moreIsActive = drawerItems.some((item) => isActive(item))

  return (
    <>
      <nav className="fixed inset-x-0 bottom-0 z-40 flex h-16 border-t border-espresso/10 bg-white pb-[env(safe-area-inset-bottom)] md:hidden">
        {tabs.map((tab) => {
          const Icon = tab.icon
          const active = isActive(tab)
          const showBadge = tab.badgeKey === 'review' && reviewBadge > 0
          return (
            <Link
              key={tab.to}
              to={tab.to}
              className="flex flex-1 flex-col items-center justify-center gap-1"
              aria-current={active ? 'page' : undefined}
            >
              <span className="relative">
                <Icon className={`h-5 w-5 ${active ? 'text-brick-oven' : 'text-espresso/25'}`} />
                {showBadge && (
                  <span className="absolute -right-2 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-brick-oven px-1 text-[9px] font-medium text-white">
                    {reviewBadge}
                  </span>
                )}
              </span>
              <span className={`text-[10px] ${active ? 'font-medium text-brick-oven' : 'text-espresso/25'}`}>
                {tab.label}
              </span>
              <span className={`h-[3px] w-[3px] rounded-full ${active ? 'bg-brick-oven' : 'bg-transparent'}`} />
            </Link>
          )
        })}
        {drawerItems.length > 0 && (
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="relative flex flex-1 flex-col items-center justify-center gap-1"
            aria-haspopup="true"
            aria-expanded={drawerOpen}
          >
            <MoreHorizontal className={`h-5 w-5 ${moreIsActive ? 'text-brick-oven' : 'text-espresso/25'}`} />
            <span className={`text-[10px] ${moreIsActive ? 'font-medium text-brick-oven' : 'text-espresso/25'}`}>
              More
            </span>
            <span className={`h-[3px] w-[3px] rounded-full ${moreIsActive ? 'bg-brick-oven' : 'bg-transparent'}`} />
          </button>
        )}
      </nav>

      {drawerOpen && (
        <div className="fixed inset-0 z-50 md:hidden">
          <button
            type="button"
            aria-label="Close menu"
            onClick={() => setDrawerOpen(false)}
            className="absolute inset-0 bg-espresso/20"
          />
          <div className="absolute inset-x-0 bottom-0 rounded-t-2xl bg-white pb-[env(safe-area-inset-bottom)]">
            {drawerItems.map((item) => {
              const Icon = item.icon
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  onClick={() => setDrawerOpen(false)}
                  className="flex min-h-14 items-center gap-3 border-b border-espresso/5 px-5 text-espresso last:border-b-0"
                >
                  <Icon className="h-5 w-5 text-espresso/60" />
                  <span className="flex-1 text-sm">{item.label}</span>
                  <ChevronRight className="h-4 w-4 text-espresso/30" />
                </Link>
              )
            })}
          </div>
        </div>
      )}
    </>
  )
}

export default BottomTabBar

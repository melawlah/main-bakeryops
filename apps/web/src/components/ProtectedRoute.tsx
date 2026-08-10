import type { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import type { UserRole } from '@bakeryops/shared'
import { useAuth } from '../context/AuthContext'

// A driver's access is a single page — the delivery manifest. Enforced here
// rather than per-route so a new route can't accidentally become driver-visible
// (most routes carry no `roles` prop, being open to any authenticated user).
const DRIVER_ALLOWED_PATHS = ['/wholesale/orders']

interface ProtectedRouteProps {
  children: ReactNode
  // When provided, the user's role must be in this list to view the route.
  // Anyone authenticated but lacking the role is sent to Production — the one
  // page every authenticated user can access.
  roles?: UserRole[]
}

function ProtectedRoute({ children, roles }: ProtectedRouteProps) {
  const { user, isAuthenticated, isLoading } = useAuth()
  const location = useLocation()

  if (isLoading) {
    // Prevents a flash of the login page while GET /api/auth/me resolves.
    return null
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" replace />
  }

  const isDriver = user?.role === 'DRIVER'
  if (isDriver && !DRIVER_ALLOWED_PATHS.includes(location.pathname)) {
    return <Navigate to="/wholesale/orders" replace />
  }

  if (roles && user && !roles.includes(user.role as UserRole)) {
    // Drivers are already pinned to Orders above; everyone else falls back to
    // Production, the one page any other authenticated role can open.
    return <Navigate to={isDriver ? '/wholesale/orders' : '/wholesale/production'} replace />
  }

  return children
}

export default ProtectedRoute

import type { ReactNode } from 'react'
import { Navigate } from 'react-router-dom'
import type { UserRole } from '@bakeryops/shared'
import { useAuth } from '../context/AuthContext'

interface ProtectedRouteProps {
  children: ReactNode
  // When provided, the user's role must be in this list to view the route.
  // Anyone authenticated but lacking the role is sent to Production — the one
  // page every authenticated user can access.
  roles?: UserRole[]
}

function ProtectedRoute({ children, roles }: ProtectedRouteProps) {
  const { user, isAuthenticated, isLoading } = useAuth()

  if (isLoading) {
    // Prevents a flash of the login page while GET /api/auth/me resolves.
    return null
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" replace />
  }

  if (roles && user && !roles.includes(user.role as UserRole)) {
    return <Navigate to="/wholesale/production" replace />
  }

  return children
}

export default ProtectedRoute

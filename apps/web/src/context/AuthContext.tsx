import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import type { AuthUser, LoginDTO } from '@bakeryops/shared'
import { ApiError, apiClient, AUTH_TOKEN_STORAGE_KEY } from '../lib/api'

interface AuthContextValue {
  user: AuthUser | null
  isAuthenticated: boolean
  isOwner: boolean
  isAdmin: boolean
  isDriver: boolean
  login: (dto: LoginDTO) => Promise<void>
  logout: () => void
  isLoading: boolean
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const navigate = useNavigate()

  useEffect(() => {
    async function restoreSession() {
      const token = localStorage.getItem(AUTH_TOKEN_STORAGE_KEY)
      if (!token) {
        setIsLoading(false)
        return
      }

      try {
        const me = await apiClient.get<AuthUser>('/api/auth/me')
        setUser(me)
      } catch (err) {
        // Only discard the token when the server actually rejected it. This
        // used to clear on *any* failure, so a single offline moment or a 5xx
        // permanently destroyed a valid 7-day "stay signed in" session — the
        // user had to log in again even though their token was fine. On a
        // transport error (status 0) or a server error the token is kept, so
        // the next load restores the session.
        const status = err instanceof ApiError ? err.status : undefined
        const tokenRejected = status === 401 || status === 403
        if (tokenRejected) {
          localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY)
        } else {
          console.warn(
            `[auth] session restore failed without rejecting the token (status ${status ?? 'unknown'}) — ` +
              'keeping it so a later load can retry',
            err,
          )
        }
        setUser(null)
      } finally {
        setIsLoading(false)
      }
    }

    restoreSession()
  }, [])

  async function login(dto: LoginDTO): Promise<void> {
    const result = await apiClient.post<{ user: AuthUser; token: string }>('/api/auth/login', dto)
    localStorage.setItem(AUTH_TOKEN_STORAGE_KEY, result.token)
    setUser(result.user)
    // Redirect by role: staff and drivers land on Orders (a driver's only
    // page); owners/admins land on the Dashboard.
    const role = result.user.role
    navigate(role === 'STAFF' || role === 'DRIVER' ? '/wholesale/orders' : '/wholesale')
  }

  function logout(): void {
    localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY)
    setUser(null)
    navigate('/')
  }

  const value: AuthContextValue = {
    user,
    isAuthenticated: user !== null,
    isOwner: user?.role === 'OWNER',
    isAdmin: user?.role === 'OWNER' || user?.role === 'ADMIN',
    isDriver: user?.role === 'DRIVER',
    login,
    logout,
    isLoading,
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext)
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider')
  }
  return context
}

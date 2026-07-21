import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import type { AuthUser, LoginDTO } from '@bakeryops/shared'
import { apiClient, AUTH_TOKEN_STORAGE_KEY } from '../lib/api'

interface AuthContextValue {
  user: AuthUser | null
  isAuthenticated: boolean
  isOwner: boolean
  isAdmin: boolean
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
      } catch {
        // Invalid/expired token — clear it silently and treat this as a
        // logged-out session rather than surfacing an error on load.
        localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY)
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
    // Redirect based on role: staff land on Production (the one page they can
    // access); owners/admins land on the Dashboard.
    navigate(result.user.role === 'STAFF' ? '/wholesale/production' : '/wholesale')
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

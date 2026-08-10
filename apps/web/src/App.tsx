import { Route, Routes } from 'react-router-dom'
import HomePage from './pages/HomePage'
import LoginPage from './pages/LoginPage'
import ForgotPasswordPage from './pages/ForgotPasswordPage'
import ResetPasswordPage from './pages/ResetPasswordPage'
import WholesaleDashboard from './pages/wholesale/WholesaleDashboard'
import OrdersPage from './pages/wholesale/OrdersPage'
import DriverManifest from './pages/wholesale/DriverManifest'
import ClientsPage from './pages/wholesale/ClientsPage'
import InventoryPage from './pages/wholesale/InventoryPage'
import ProductionPage from './pages/wholesale/ProductionPage'
import ReportingPage from './pages/wholesale/ReportingPage'
import SettingsPage from './pages/wholesale/SettingsPage'
import StaffPage from './pages/wholesale/StaffPage'
import NotFoundPage from './pages/NotFoundPage'
import ProtectedRoute from './components/ProtectedRoute'
import { useAuth } from './context/AuthContext'
import InstallPrompt from './components/ui/InstallPrompt'
import IOSInstallBanner from './components/ui/IOSInstallBanner'

// Drivers get the delivery manifest at /wholesale/orders instead of the full
// orders page. Split at the route rather than inside OrdersPage so a driver
// never runs that page's hooks (its week bucketing and its WhatsApp
// review-queue fetch are irrelevant, and the latter isn't a driver's business).
function OrdersRoute() {
  const { isDriver } = useAuth()
  return isDriver ? <DriverManifest /> : <OrdersPage />
}

function App() {
  return (
    <>
      <Routes>
      {/* Public */}
      <Route path="/" element={<HomePage />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />

      {/* Wholesale portal */}

      {/* Owner + Admin only */}
      <Route
        path="/wholesale"
        element={
          <ProtectedRoute roles={['OWNER', 'ADMIN']}>
            <WholesaleDashboard />
          </ProtectedRoute>
        }
      />
      <Route
        path="/wholesale/reporting"
        element={
          <ProtectedRoute roles={['OWNER', 'ADMIN']}>
            <ReportingPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/wholesale/clients"
        element={
          <ProtectedRoute roles={['OWNER', 'ADMIN']}>
            <ClientsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/wholesale/inventory"
        element={
          <ProtectedRoute roles={['OWNER', 'ADMIN']}>
            <InventoryPage />
          </ProtectedRoute>
        }
      />

      {/* Owner only */}
      <Route
        path="/wholesale/settings"
        element={
          <ProtectedRoute roles={['OWNER']}>
            <SettingsPage />
          </ProtectedRoute>
        }
      />

      {/* All authenticated users (incl. staff) */}
      <Route
        path="/wholesale/orders"
        element={
          <ProtectedRoute>
            <OrdersRoute />
          </ProtectedRoute>
        }
      />
      <Route
        path="/wholesale/production"
        element={
          <ProtectedRoute>
            <ProductionPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/wholesale/staff"
        element={
          <ProtectedRoute>
            <StaffPage />
          </ProtectedRoute>
        }
      />

      <Route path="*" element={<NotFoundPage />} />
      </Routes>
      {/* App-wide install prompts — outside <Routes> so they show on any page. */}
      <InstallPrompt />
      <IOSInstallBanner />
    </>
  )
}

export default App

import { Route, Routes } from 'react-router-dom'
import HomePage from './pages/HomePage'
import LoginPage from './pages/LoginPage'
import ForgotPasswordPage from './pages/ForgotPasswordPage'
import ResetPasswordPage from './pages/ResetPasswordPage'
import WholesaleDashboard from './pages/wholesale/WholesaleDashboard'
import OrdersPage from './pages/wholesale/OrdersPage'
import ClientsPage from './pages/wholesale/ClientsPage'
import InventoryPage from './pages/wholesale/InventoryPage'
import ProductionPage from './pages/wholesale/ProductionPage'
import ReportingPage from './pages/wholesale/ReportingPage'
import SettingsPage from './pages/wholesale/SettingsPage'
import StaffPage from './pages/wholesale/StaffPage'
import NotFoundPage from './pages/NotFoundPage'
import ProtectedRoute from './components/ProtectedRoute'
import InstallPrompt from './components/ui/InstallPrompt'
import IOSInstallBanner from './components/ui/IOSInstallBanner'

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
      <Route
        path="/wholesale"
        element={
          <ProtectedRoute>
            <WholesaleDashboard />
          </ProtectedRoute>
        }
      />
      <Route
        path="/wholesale/orders"
        element={
          <ProtectedRoute>
            <OrdersPage />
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
        path="/wholesale/reporting"
        element={
          <ProtectedRoute>
            <ReportingPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/wholesale/clients"
        element={
          <ProtectedRoute>
            <ClientsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/wholesale/inventory"
        element={
          <ProtectedRoute>
            <InventoryPage />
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
      <Route
        path="/wholesale/settings"
        element={
          <ProtectedRoute>
            <SettingsPage />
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

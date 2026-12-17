import { useEffect, useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { RouterProvider, useRouter } from './context/RouterContext';
import { ToastProvider } from './context/ToastContext';
import { Navbar } from './components/Navbar';
import { Footer } from './components/Footer';
import { HomePage, type PendingBookingDraft } from './pages/HomePage';
import { BookingCheckoutPage } from './pages/BookingCheckoutPage';
import {
  CustomerLoginPage,
  CustomerRegisterPage,
  ForgotPasswordPage,
  ResetPasswordPage,
  VerifyEmailPage,
} from './pages/CustomerAuthPages';
import { CustomerDashboardPage } from './pages/CustomerDashboardPage';
import { StaffLoginPage } from './pages/StaffLoginPage';
import { StaffDashboardPage } from './pages/StaffDashboardPage';
import { AdminLoginPage } from './pages/AdminLoginPage';
import { AdminDashboardPage } from './pages/AdminDashboardPage';
import { SignInSelectPage } from './pages/SignInSelectPage';

function AppShell() {
  const { pathname, navigate } = useRouter();
  const { user, loading } = useAuth();
  const [bookingDraft, setBookingDraft] = useState<PendingBookingDraft | null>(null);

  const isAdminDashboard = pathname === '/admin/dashboard' || pathname.startsWith('/admin/dashboard/');
  const isStaffDashboard = pathname === '/staff/dashboard' || pathname.startsWith('/staff/dashboard/');
  const isDedicatedPortal = isAdminDashboard || isStaffDashboard;

  useEffect(() => {
    if (loading) return;

    if (isAdminDashboard) {
      if (!user || user.role !== 'ADMIN') {
        navigate('/admin/login');
      }
      return;
    }

    if (isStaffDashboard) {
      if (!user || user.role !== 'STAFF') {
        navigate('/staff/login');
      }
      return;
    }

    if (pathname === '/customer/dashboard' || pathname === '/dashboard') {
      if (!user) {
        navigate('/login');
      } else if (user.role === 'ADMIN') {
        navigate('/admin/dashboard');
      } else if (user.role === 'STAFF') {
        navigate('/staff/dashboard');
      }
      return;
    }

    if (pathname === '/book' && user && user.role !== 'CUSTOMER') {
      navigate(user.role === 'ADMIN' ? '/admin/dashboard' : '/staff/dashboard');
    }
  }, [loading, user, pathname, isAdminDashboard, isStaffDashboard, navigate]);

  const renderPage = () => {
    switch (pathname) {
      case '/':
        return <HomePage onSelectBookingDraft={setBookingDraft} />;
      case '/book':
        return <BookingCheckoutPage draft={bookingDraft} />;
      case '/signin':
        return <SignInSelectPage />;
      case '/login':
        return <CustomerLoginPage />;
      case '/register':
        return <CustomerRegisterPage />;
      case '/verify-email':
        return <VerifyEmailPage />;
      case '/forgot-password':
        return <ForgotPasswordPage />;
      case '/reset-password':
        return <ResetPasswordPage />;
      case '/dashboard':
      case '/customer/dashboard':
        return <CustomerDashboardPage />;
      case '/staff/login':
        return <StaffLoginPage />;
      case '/staff/dashboard':
        return <StaffDashboardPage />;
      case '/admin/login':
        return <AdminLoginPage />;
      case '/admin/dashboard':
        return <AdminDashboardPage />;
      default:
        return (
          <div className="max-w-xl mx-auto px-4 py-20 text-center">
            <p className="text-xs tracking-[0.16em] text-[#7D5B30] font-semibold mb-2">404</p>
            <h1 className="font-display text-4xl text-[#141210] mb-3">Page Not Found</h1>
            <p className="text-sm text-[#5C554C] mb-6">
              The requested sanctuary page could not be located.
            </p>
            <button
              type="button"
              onClick={() => navigate('/')}
              className="px-6 py-3 bg-[#141210] text-[#FAF8F5] text-sm font-semibold cursor-pointer"
            >
              Return Home
            </button>
          </div>
        );
    }
  };

  if (isDedicatedPortal) {
    return (
      <div className="min-h-screen bg-[#FAF8F5] text-[#141210]">
        <main className="min-h-screen">{renderPage()}</main>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF8F5] text-[#141210]">
      <Navbar />
      <main className="flex-1">{renderPage()}</main>
      <Footer />
    </div>
  );
}

export default function App() {
  return (
    <RouterProvider>
      <ToastProvider>
        <AuthProvider>
          <AppShell />
        </AuthProvider>
      </ToastProvider>
    </RouterProvider>
  );
}

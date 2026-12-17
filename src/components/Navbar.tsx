import { useState } from 'react';
import { Menu, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useRouter } from '../context/RouterContext';
import { NotificationBell } from './NotificationBell';

export function Navbar() {
  const { user, logout } = useAuth();
  const { pathname, navigate } = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);

  const handleLink = (target: string, hash?: string) => {
    setMobileOpen(false);
    if (pathname !== '/') {
      navigate(target);
      if (hash) {
        setTimeout(() => {
          document.getElementById(hash)?.scrollIntoView({ behavior: 'smooth' });
        }, 120);
      }
      return;
    }
    if (hash) {
      document.getElementById(hash)?.scrollIntoView({ behavior: 'smooth' });
    } else {
      navigate(target);
    }
  };

  const handleLogout = async () => {
    setMobileOpen(false);
    await logout();
    navigate('/');
  };

  const isCustomer = user?.role === 'CUSTOMER';
  const staffOrAdminPath =
    user?.role === 'ADMIN' ? '/admin/dashboard' : user?.role === 'STAFF' ? '/staff/dashboard' : null;
  const staffOrAdminLabel =
    user?.role === 'ADMIN' ? 'Admin Dashboard' : user?.role === 'STAFF' ? 'Staff Dashboard' : '';

  return (
    <header className="sticky top-0 z-40 bg-[#FAF8F5]/95 backdrop-blur-sm border-b border-[#E6E0D6]">
      <div className="max-w-7xl mx-auto px-4 sm:px-8 h-16 flex items-center justify-between gap-6">
        <button
          type="button"
          onClick={() => navigate('/')}
          className="font-display text-xl sm:text-2xl tracking-[0.12em] font-semibold text-[#141210] whitespace-nowrap shrink-0 cursor-pointer"
        >
          BLISSFUL ABODES
        </button>

        <nav className="hidden lg:flex items-center gap-6 text-sm font-medium text-[#4A433B]">
          <button
            type="button"
            onClick={() => {
              setMobileOpen(false);
              navigate('/');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className="hover:text-[#141210] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Home
          </button>
          <button
            type="button"
            onClick={() => handleLink('/', 'suites-section')}
            className="hover:text-[#141210] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Suites
          </button>
          <button
            type="button"
            onClick={() => handleLink('/', 'availability-section')}
            className="hover:text-[#141210] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Availability
          </button>
          <button
            type="button"
            onClick={() => handleLink('/', 'sanctuary-section')}
            className="hover:text-[#141210] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Amenities
          </button>
          <button
            type="button"
            onClick={() => handleLink('/', 'reviews-section')}
            className="hover:text-[#141210] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Reviews
          </button>
          {isCustomer && (
            <>
              <button
                type="button"
                onClick={() => navigate('/customer/dashboard?tab=favourites')}
                className="hover:text-[#141210] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer text-[#7D5B30]"
              >
                Favourites
              </button>
              <button
                type="button"
                onClick={() => navigate('/customer/dashboard')}
                className="hover:text-[#141210] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer text-[#7D5B30]"
              >
                My Bookings
              </button>
              <button
                type="button"
                onClick={() => navigate('/customer/dashboard?tab=profile')}
                className="hover:text-[#141210] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer text-[#7D5B30]"
              >
                My Profile
              </button>
            </>
          )}
        </nav>

        <div className="hidden lg:flex items-center gap-3 shrink-0">
          {isCustomer && (
            <NotificationBell
              portal="customer"
              onSelectTab={(linkTab) => navigate(`/customer/dashboard?tab=${linkTab}`)}
            />
          )}
          {staffOrAdminPath && (
            <button
              type="button"
              onClick={() => navigate(staffOrAdminPath)}
              className="px-3.5 py-2 text-xs font-semibold border border-[#D8D0C4] text-[#141210] hover:border-[#141210] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {staffOrAdminLabel}
            </button>
          )}
          {user ? (
            <button
              type="button"
              onClick={handleLogout}
              className="px-4 py-2 text-xs font-semibold tracking-wide bg-[#141210] text-[#FAF8F5] hover:bg-[#2B2622] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Sign Out
            </button>
          ) : (
            <button
              type="button"
              onClick={() => navigate('/signin')}
              className="px-4 py-2 text-xs font-semibold tracking-wide bg-[#141210] text-[#FAF8F5] hover:bg-[#2B2622] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Sign In
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => setMobileOpen((v) => !v)}
          aria-label="Toggle navigation menu"
          className="lg:hidden p-2 text-[#141210]"
        >
          {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
        </button>
      </div>

      {mobileOpen && (
        <div className="lg:hidden border-t border-[#E6E0D6] bg-[#FAF8F5] px-4 py-4 flex flex-col gap-2.5 text-sm">
          <button
            type="button"
            onClick={() => {
              setMobileOpen(false);
              navigate('/');
            }}
            className="text-left py-2 text-[#141210] font-medium"
          >
            Home
          </button>
          <button
            type="button"
            onClick={() => handleLink('/', 'suites-section')}
            className="text-left py-2 text-[#141210] font-medium"
          >
            Suites
          </button>
          <button
            type="button"
            onClick={() => handleLink('/', 'availability-section')}
            className="text-left py-2 text-[#141210] font-medium"
          >
            Availability
          </button>
          <button
            type="button"
            onClick={() => handleLink('/', 'sanctuary-section')}
            className="text-left py-2 text-[#141210] font-medium"
          >
            Amenities
          </button>
          <button
            type="button"
            onClick={() => handleLink('/', 'reviews-section')}
            className="text-left py-2 text-[#141210] font-medium"
          >
            Reviews
          </button>
          {isCustomer && (
            <>
              <button
                type="button"
                onClick={() => {
                  setMobileOpen(false);
                  navigate('/customer/dashboard');
                }}
                className="text-left py-2 text-[#7D5B30] font-semibold"
              >
                My Bookings
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileOpen(false);
                  navigate('/customer/dashboard?tab=profile');
                }}
                className="text-left py-2 text-[#7D5B30] font-semibold"
              >
                My Profile
              </button>
            </>
          )}
          {staffOrAdminPath && (
            <button
              type="button"
              onClick={() => {
                setMobileOpen(false);
                navigate(staffOrAdminPath);
              }}
              className="text-left py-2 text-[#7D5B30] font-semibold"
            >
              {staffOrAdminLabel}
            </button>
          )}
          {user ? (
            <button
              type="button"
              onClick={handleLogout}
              className="py-2.5 px-4 bg-[#141210] text-[#FAF8F5] font-semibold text-center mt-1"
            >
              Sign Out
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setMobileOpen(false);
                navigate('/signin');
              }}
              className="py-2.5 px-4 bg-[#141210] text-[#FAF8F5] font-semibold text-center mt-1"
            >
              Sign In
            </button>
          )}
        </div>
      )}
    </header>
  );
}

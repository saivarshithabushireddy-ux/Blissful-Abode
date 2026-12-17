import { KeyRound, Shield, UserRound, ArrowRight } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useRouter } from '../context/RouterContext';

export function SignInSelectPage() {
  const { user, logout } = useAuth();
  const { navigate } = useRouter();

  const activePortalPath =
    user?.role === 'ADMIN'
      ? '/admin/dashboard'
      : user?.role === 'STAFF'
        ? '/staff/dashboard'
        : '/customer/dashboard';

  const activePortalName =
    user?.role === 'ADMIN'
      ? 'Owner Admin Console'
      : user?.role === 'STAFF'
        ? 'Staff Operations Desk'
        : 'Customer Dashboard';

  const portals = [
    {
      id: 'customer',
      eyebrow: 'GUEST PORTAL',
      title: 'Continue as Customer',
      description:
        'Sign in or register as a hotel guest to check real-time suite availability, reserve accommodations, download invoices, and share verified stay reviews.',
      cta: 'Continue as Customer',
      path: '/login',
      icon: UserRound,
      note: 'Includes New Guest Registration & Password Reset',
    },
    {
      id: 'admin',
      eyebrow: 'SINGLE OWNER PORTAL',
      title: 'Admin Login',
      description:
        'Exclusive property owner access for executive revenue analytics, room category pricing, physical room inventory, security logs, and Staff Management.',
      cta: 'Admin Login',
      path: '/admin/login',
      icon: Shield,
      note: 'Restricted to Authorized Property Owner Account',
    },
    {
      id: 'staff',
      eyebrow: 'OPERATIONS PORTAL',
      title: 'Staff Login',
      description:
        'Front desk operations console for managing guest reservations, room allocations, check-in and check-out workflows, and live room availability statuses.',
      cta: 'Staff Login',
      path: '/staff/login',
      icon: KeyRound,
      note: 'Requires Active Credentials Issued by Admin',
    },
  ];

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-8 py-14 sm:py-20">
      <div className="max-w-2xl mb-10">
        <p className="text-xs tracking-[0.2em] text-[#7D5B30] font-semibold mb-2">
          BLISSFUL ABODES &middot; ACCESS PORTALS
        </p>
        <h1 className="font-display text-4xl sm:text-5xl font-medium text-[#141210] tracking-tight mb-3">
          Select Your Sign-In Portal
        </h1>
        <p className="text-sm sm:text-base text-[#5C554C] leading-relaxed">
          Choose the portal tailored to your role at Blissful Abodes. Guest reservations, front desk operations, and owner administration operate under dedicated role-based security.
        </p>
      </div>

      {user && (
        <div className="mb-8 bg-[#F1EDE6] border border-[#E6E0D6] p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="text-sm text-[#141210]">
            Currently signed in as <strong>{user.fullName}</strong> ({user.email} &middot; {user.role}).
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => navigate(activePortalPath)}
              className="px-4 py-2 text-xs font-semibold bg-[#141210] text-[#FAF8F5] cursor-pointer"
            >
              Open {activePortalName}
            </button>
            <button
              type="button"
              onClick={async () => {
                await logout();
              }}
              className="px-4 py-2 text-xs font-semibold border border-[#D8D0C4] bg-[#FFFFFF] text-[#141210] hover:border-[#141210] cursor-pointer"
            >
              Sign Out to Switch
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {portals.map((portal) => {
          const Icon = portal.icon;
          return (
            <div
              key={portal.id}
              className="bg-[#FFFFFF] border border-[#E6E0D6] hover:border-[#9A7240] transition-colors p-7 flex flex-col justify-between"
            >
              <div>
                <div className="flex items-center justify-between gap-2 mb-5">
                  <span className="text-[11px] tracking-[0.16em] text-[#7D5B30] font-semibold">
                    {portal.eyebrow}
                  </span>
                  <Icon className="w-5 h-5 text-[#7D5B30]" />
                </div>

                <h2 className="font-display text-3xl font-medium text-[#141210] mb-3">
                  {portal.title}
                </h2>
                <p className="text-sm text-[#5C554C] leading-relaxed mb-6">
                  {portal.description}
                </p>
              </div>

              <div className="space-y-4 pt-4 border-t border-[#EFEAE1]">
                <p className="text-xs text-[#6B6257]">{portal.note}</p>
                <button
                  type="button"
                  onClick={() => navigate(portal.path)}
                  className={`w-full py-3 px-4 text-sm font-semibold inline-flex items-center justify-between cursor-pointer transition-colors ${
                    portal.id === 'customer'
                      ? 'bg-[#141210] hover:bg-[#2B2622] text-[#FAF8F5]'
                      : 'border border-[#141210] text-[#141210] hover:bg-[#141210] hover:text-[#FAF8F5]'
                  }`}
                >
                  <span>{portal.cta}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

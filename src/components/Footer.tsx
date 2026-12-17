import { useAuth } from '../context/AuthContext';
import { useRouter } from '../context/RouterContext';

export function Footer() {
  const { integrationStatus } = useAuth();
  const { navigate } = useRouter();

  return (
    <footer className="bg-[#141210] text-[#D6C7B2] border-t border-[#2E2924]">
      <div className="max-w-7xl mx-auto px-4 sm:px-8 py-14 grid grid-cols-1 md:grid-cols-4 gap-10">
        <div className="md:col-span-2">
          <div className="font-display text-2xl tracking-[0.12em] text-[#FAF8F5] font-medium mb-3">
            BLISSFUL ABODES
          </div>
          <p className="text-sm text-[#A69B8D] max-w-md leading-relaxed mb-4">
            An urban sanctuary of travertine, dark walnut, and unhurried hospitality. Designed for discerning travelers seeking quiet repose and attentive personal service.
          </p>
          <p className="text-xs text-[#8C8174]">
            {integrationStatus?.hotelAddress || '14 Sanctuary Boulevard, Bengaluru 560001'}
          </p>
        </div>

        <div>
          <h4 className="text-xs font-semibold tracking-wider text-[#FAF8F5] mb-3">Guest Services</h4>
          <ul className="space-y-2 text-sm text-[#A69B8D]">
            <li>
              <button type="button" onClick={() => navigate('/')} className="hover:text-[#FAF8F5] cursor-pointer">
                Explore Suites
              </button>
            </li>
            <li>
              <button type="button" onClick={() => navigate('/login')} className="hover:text-[#FAF8F5] cursor-pointer">
                Customer Sign In
              </button>
            </li>
            <li>
              <button type="button" onClick={() => navigate('/register')} className="hover:text-[#FAF8F5] cursor-pointer">
                Create Guest Account
              </button>
            </li>
            <li>
              <button type="button" onClick={() => navigate('/dashboard')} className="hover:text-[#FAF8F5] cursor-pointer">
                Manage My Stays
              </button>
            </li>
          </ul>
        </div>

        <div>
          <h4 className="text-xs font-semibold tracking-wider text-[#FAF8F5] mb-3">Property Portals</h4>
          <ul className="space-y-2 text-sm text-[#A69B8D]">
            <li>
              <button type="button" onClick={() => navigate('/staff/login')} className="hover:text-[#FAF8F5] cursor-pointer">
                Staff Operations Login
              </button>
            </li>
            <li>
              <button type="button" onClick={() => navigate('/admin/login')} className="hover:text-[#FAF8F5] cursor-pointer">
                Owner Admin Console
              </button>
            </li>
            <li className="pt-2 text-xs text-[#8C8174]">
              Concierge: {integrationStatus?.hotelContactPhone || '+91 80 4112 8900'}
            </li>
            <li className="text-xs text-[#8C8174]">
              {integrationStatus?.hotelContactEmail || 'concierge@blissfulabodes.com'}
            </li>
          </ul>
        </div>
      </div>

      <div className="border-t border-[#26221D]">
        <div className="max-w-7xl mx-auto px-4 sm:px-8 py-5 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-[#8C8174]">
          <span>&copy; {new Date().getFullYear()} Blissful Abodes Hospitality. All rights reserved.</span>
          <span>Check-In 2:00 PM &middot; Check-Out 11:00 AM</span>
        </div>
      </div>
    </footer>
  );
}

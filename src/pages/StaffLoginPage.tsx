import { useEffect, useState } from 'react';
import { ArrowRight, Eye, EyeOff, KeyRound } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useRouter } from '../context/RouterContext';
import { useToast } from '../context/ToastContext';

export function StaffLoginPage() {
  const { user, loading: authLoading, apiFetch, setAuthSession } = useAuth();
  const { navigate } = useRouter();
  const { showToast } = useToast();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [portalHint, setPortalHint] = useState<{ path: string; label: string } | null>(null);

  useEffect(() => {
    if (!authLoading && user?.role === 'STAFF') {
      navigate('/staff/dashboard');
    }
  }, [authLoading, user, navigate]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setPortalHint(null);
    setLoading(true);
    try {
      const res = await apiFetch('/api/auth/staff/login', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim().toLowerCase(), password }),
      });
      setAuthSession(res.user, res.token);
      showToast(`Signed in to Staff Operations Desk (${res.user.fullName}).`);
      navigate('/staff/dashboard');
    } catch (err: any) {
      setError(err instanceof Error ? err.message : 'Staff sign-in failed.');
      if (err?.data?.portalRedirect) {
        setPortalHint({
          path: err.data.portalRedirect,
          label: err.data.portalLabel || 'Open Correct Portal',
        });
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-md mx-auto px-4 py-16">
      <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-8">
        <div className="flex items-center gap-2 text-[#7D5B30] text-xs font-semibold tracking-wider mb-2">
          <KeyRound className="w-4 h-4" />
          <span>HOTEL OPERATIONS</span>
        </div>
        <h1 className="font-display text-3xl font-medium text-[#141210] mb-2">
          Staff Portal Sign In
        </h1>
        <p className="text-xs text-[#5C554C] leading-relaxed mb-6">
          Access is restricted to staff accounts provisioned and activated by the Property Owner. Public staff registration is disabled.
        </p>

        {error && (
          <div className="mb-4 p-3 bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#991B1B] space-y-2">
            <p>{error}</p>
            {portalHint && (
              <button
                type="button"
                onClick={() => navigate(portalHint.path)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#141210] text-[#FAF8F5] text-[11px] font-semibold cursor-pointer"
              >
                <span>{portalHint.label}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-[#4A433B] mb-1.5">
              Staff Email Address
            </label>
            <input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full h-11 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm focus:outline-none focus:border-[#9A7240]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#4A433B] mb-1.5">
              Password
            </label>
            <div className="relative">
              <input
                type={showPassword ? 'text' : 'password'}
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full h-11 pl-3 pr-10 border border-[#D8D0C4] bg-[#FAF8F5] text-sm focus:outline-none focus:border-[#9A7240]"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#6B6257] hover:text-[#141210] cursor-pointer"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-3 bg-[#141210] hover:bg-[#2B2622] text-[#FAF8F5] text-sm font-semibold cursor-pointer disabled:opacity-60"
          >
            {loading ? 'Verifying Staff Access...' : 'Sign In to Staff Desk'}
          </button>
        </form>

        <div className="mt-6 pt-5 border-t border-[#EFEAE1] text-center text-xs text-[#5C554C]">
          <button
            type="button"
            onClick={() => navigate('/signin')}
            className="font-semibold text-[#141210] underline underline-offset-4 cursor-pointer"
          >
            &larr; All Sign-In Portals
          </button>
        </div>
      </div>
    </div>
  );
}

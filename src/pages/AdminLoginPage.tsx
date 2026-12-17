import { useEffect, useState } from 'react';
import { Eye, EyeOff, Shield } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useRouter } from '../context/RouterContext';
import { useToast } from '../context/ToastContext';

export function AdminLoginPage() {
  const { user, loading: authLoading, apiFetch, setAuthSession } = useAuth();
  const { navigate } = useRouter();
  const { showToast } = useToast();

  const [statusLoading, setStatusLoading] = useState(true);
  const [adminStatus, setAdminStatus] = useState<{
    envConfigured: boolean;
    claimed: boolean;
    adminEmailHint: string;
  } | null>(null);

  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('Property Owner');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!authLoading && user?.role === 'ADMIN') {
      navigate('/admin/dashboard');
    }
  }, [authLoading, user, navigate]);

  useEffect(() => {
    fetch('/api/auth/admin/status')
      .then((r) => r.json())
      .then((d) => setAdminStatus(d))
      .catch(() => {})
      .finally(() => setStatusLoading(false));
  }, []);

  const isFirstRunClaim = adminStatus && !adminStatus.envConfigured && !adminStatus.claimed;

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await apiFetch('/api/auth/admin/login', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim().toLowerCase(), password }),
      });
      setAuthSession(res.user, res.token);
      showToast('Authenticated as Property Owner.');
      navigate('/admin/dashboard');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Admin authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await apiFetch('/api/auth/admin/claim', {
        method: 'POST',
        body: JSON.stringify({
          email: email.trim().toLowerCase(),
          fullName: fullName.trim(),
          password,
          confirmPassword,
        }),
      });
      setAuthSession(res.user, res.token);
      showToast('Single Owner Admin account claimed and activated.');
      navigate('/admin/dashboard');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to claim owner account.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-md mx-auto px-4 py-16">
      <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-8">
        <div className="flex items-center gap-2 text-[#7D5B30] text-xs font-semibold tracking-wider mb-2">
          <Shield className="w-4 h-4" />
          <span>PROPERTY OWNER ACCESS</span>
        </div>

        {statusLoading ? (
          <div className="py-10 text-center text-sm text-[#5C554C]">Checking owner configuration...</div>
        ) : isFirstRunClaim ? (
          <>
            <h1 className="font-display text-3xl font-medium text-[#141210] mb-2">
              Initial Owner Setup
            </h1>
            <p className="text-xs text-[#5C554C] leading-relaxed mb-5">
              <code>ADMIN_PASSWORD</code> is not set in server secrets yet. Claim the single Property Owner account below for <strong>{adminStatus.adminEmailHint}</strong>. Once claimed, this setup locks permanently.
            </p>
            {error && (
              <div className="mb-4 p-3 bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#991B1B]">
                {error}
              </div>
            )}
            <form onSubmit={handleClaim} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#4A433B] mb-1.5">
                  Configured Owner Email ({adminStatus.adminEmailHint})
                </label>
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="saivarshithabushireddy@gmail.com"
                  className="w-full h-11 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#4A433B] mb-1.5">
                  Owner Display Name
                </label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full h-11 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#4A433B] mb-1.5">
                  Choose Owner Password (min 10 chars)
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={10}
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full h-11 pl-3 pr-10 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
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
              <div>
                <label className="block text-xs font-semibold text-[#4A433B] mb-1.5">
                  Confirm Owner Password
                </label>
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={10}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full h-11 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="w-full py-3 bg-[#141210] hover:bg-[#2B2622] text-[#FAF8F5] text-sm font-semibold cursor-pointer disabled:opacity-60"
              >
                {submitting ? 'Claiming Owner Account...' : 'Claim Owner Account'}
              </button>
            </form>
          </>
        ) : (
          <>
            <h1 className="font-display text-3xl font-medium text-[#141210] mb-2">
              Owner Admin Sign In
            </h1>
            <p className="text-xs text-[#5C554C] leading-relaxed mb-6">
              Restricted to the single authorized property owner account ({adminStatus?.adminEmailHint}).
            </p>
            {error && (
              <div className="mb-4 p-3 bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#991B1B]">
                {error}
              </div>
            )}
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#4A433B] mb-1.5">
                  Owner Email Address
                </label>
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full h-11 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#4A433B] mb-1.5">
                  Owner Password
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full h-11 pl-3 pr-10 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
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
                disabled={submitting}
                className="w-full py-3 bg-[#141210] hover:bg-[#2B2622] text-[#FAF8F5] text-sm font-semibold cursor-pointer disabled:opacity-60"
              >
                {submitting ? 'Authenticating...' : 'Sign In to Owner Console'}
              </button>
            </form>
          </>
        )}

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

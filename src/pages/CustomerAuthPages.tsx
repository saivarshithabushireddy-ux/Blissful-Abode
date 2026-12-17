import { useEffect, useRef, useState } from 'react';
import { ArrowRight, CheckCircle2, Eye, EyeOff, Mail } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useRouter } from '../context/RouterContext';
import { useToast } from '../context/ToastContext';

export function CustomerLoginPage() {
  const { user, loading: authLoading, apiFetch, setAuthSession } = useAuth();
  const { navigate, search } = useRouter();
  const { showToast } = useToast();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [portalHint, setPortalHint] = useState<{ path: string; label: string } | null>(null);

  const params = new URLSearchParams(search);
  const redirectTarget = params.get('redirect') || '/customer/dashboard';
  const safeRedirect = redirectTarget.startsWith('/') ? redirectTarget : '/customer/dashboard';

  useEffect(() => {
    if (!authLoading && user?.role === 'CUSTOMER') {
      navigate(safeRedirect);
    }
  }, [authLoading, user, navigate, safeRedirect]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setErrorCode(null);
    setPortalHint(null);
    setLoading(true);
    try {
      const normalizedEmail = email.trim().toLowerCase();
      const res = await apiFetch('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: normalizedEmail, password }),
      });
      setAuthSession(res.user, res.token);
      showToast(`Welcome back, ${res.user.fullName}.`);
      navigate(safeRedirect);
    } catch (err: any) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
      setErrorCode(err?.code || null);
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
        <p className="text-xs tracking-[0.16em] text-[#7D5B30] font-semibold mb-2">GUEST ACCESS</p>
        <h1 className="font-display text-3xl font-medium text-[#141210] mb-6">
          Customer Sign In
        </h1>

        {error && (
          <div className="mb-4 p-3.5 bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#991B1B] space-y-2.5">
            <p className="leading-relaxed">{error}</p>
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
            {errorCode === 'INVALID_CREDENTIALS' && (
              <div className="pt-1 border-t border-[#FECACA] text-[11px] text-[#7F1D1D] flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>First time visiting or new session?</span>
                <button
                  type="button"
                  onClick={() => navigate('/register')}
                  className="font-semibold underline underline-offset-2 cursor-pointer"
                >
                  Create Guest Account
                </button>
              </div>
            )}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-[#4A433B] mb-1.5">
              Email Address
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
            <label className="block text-xs font-semibold text-[#4A433B] mb-1.5">Password</label>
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

          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => navigate('/forgot-password')}
              className="text-xs text-[#7D5B30] hover:underline cursor-pointer"
            >
              Forgot Password?
            </button>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-3 bg-[#141210] hover:bg-[#2B2622] text-[#FAF8F5] text-sm font-semibold cursor-pointer disabled:opacity-60"
          >
            {loading ? 'Signing In...' : 'Sign In'}
          </button>
        </form>

        <div className="mt-6 pt-5 border-t border-[#EFEAE1] text-center text-xs text-[#5C554C] space-y-2">
          <div>
            New to Blissful Abodes?{' '}
            <button
              type="button"
              onClick={() => navigate('/register')}
              className="font-semibold text-[#141210] underline underline-offset-4 cursor-pointer"
            >
              Create Guest Account
            </button>
          </div>
          <div>
            <button
              type="button"
              onClick={() => navigate('/signin')}
              className="text-[#6B6257] hover:text-[#141210] underline underline-offset-4 cursor-pointer"
            >
              &larr; All Sign-In Portals
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function CustomerRegisterPage() {
  const { apiFetch, setAuthSession } = useAuth();
  const { navigate } = useRouter();
  const { showToast } = useToast();

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [localVerifyToken, setLocalVerifyToken] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      const res = await apiFetch('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          fullName: fullName.trim(),
          email: email.trim().toLowerCase(),
          phone: phone.trim(),
          password,
          confirmPassword,
        }),
      });
      setAuthSession(res.user, res.token);
      if (res.localVerificationToken) {
        setLocalVerifyToken(res.localVerificationToken);
      } else {
        showToast('Account created. Please check your email for verification.');
        navigate('/');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed.');
    } finally {
      setLoading(false);
    }
  };

  if (localVerifyToken) {
    return (
      <div className="max-w-md mx-auto px-4 py-16">
        <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-8 space-y-4">
          <Mail className="w-7 h-7 text-[#9A7240]" />
          <h1 className="font-display text-3xl font-medium text-[#141210]">
            Verify Your Email
          </h1>
          <p className="text-sm text-[#5C554C] leading-relaxed">
            Your account has been created. In local preview mode (before AWS SES is connected), your verification email was recorded in the outbox. Click below to verify immediately or proceed to the hotel homepage.
          </p>
          <div className="flex flex-col gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => navigate(`/verify-email?token=${localVerifyToken}`)}
              className="w-full py-3 bg-[#9A7240] text-[#FAF8F5] text-sm font-semibold cursor-pointer"
            >
              Verify Email Now
            </button>
            <button
              type="button"
              onClick={() => navigate('/')}
              className="w-full py-3 border border-[#D8D0C4] text-[#141210] text-sm font-semibold cursor-pointer"
            >
              Continue to Hotel Homepage
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-md mx-auto px-4 py-14">
      <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-8">
        <p className="text-xs tracking-[0.16em] text-[#7D5B30] font-semibold mb-2">
          GUEST REGISTRATION
        </p>
        <h1 className="font-display text-3xl font-medium text-[#141210] mb-6">
          Create Your Account
        </h1>

        {error && (
          <div className="mb-4 p-3 bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#991B1B]">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-[#4A433B] mb-1.5">Full Name</label>
            <input
              type="text"
              required
              autoComplete="name"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full h-11 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm focus:outline-none focus:border-[#9A7240]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#4A433B] mb-1.5">
              Email Address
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
              Phone Number
            </label>
            <input
              type="tel"
              required
              autoComplete="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+91 98..."
              className="w-full h-11 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm focus:outline-none focus:border-[#9A7240]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#4A433B] mb-1.5">
              Password (min 8 characters)
            </label>
            <div className="relative">
              <input
                type={showPassword ? 'text' : 'password'}
                required
                minLength={8}
                autoComplete="new-password"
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
          <div>
            <label className="block text-xs font-semibold text-[#4A433B] mb-1.5">
              Confirm Password
            </label>
            <input
              type={showPassword ? 'text' : 'password'}
              required
              minLength={8}
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="w-full h-11 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm focus:outline-none focus:border-[#9A7240]"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-3 bg-[#141210] hover:bg-[#2B2622] text-[#FAF8F5] text-sm font-semibold cursor-pointer disabled:opacity-60"
          >
            {loading ? 'Creating Account...' : 'Create Account'}
          </button>
        </form>

        <div className="mt-6 pt-5 border-t border-[#EFEAE1] text-center text-xs text-[#5C554C]">
          Already registered?{' '}
          <button
            type="button"
            onClick={() => navigate('/login')}
            className="font-semibold text-[#141210] underline underline-offset-4 cursor-pointer"
          >
            Sign In
          </button>
        </div>
      </div>
    </div>
  );
}

export function VerifyEmailPage() {
  const { apiFetch, refreshUser } = useAuth();
  const { search, navigate } = useRouter();
  const [status, setStatus] = useState<'verifying' | 'success' | 'error'>('verifying');
  const [message, setMessage] = useState('Verifying your email address...');
  const attemptedTokenRef = useRef<string | null>(null);

  useEffect(() => {
    const token = new URLSearchParams(search).get('token') || '';
    if (!token) {
      setStatus('error');
      setMessage('Verification token is missing.');
      return;
    }
    if (attemptedTokenRef.current === token) {
      return;
    }
    attemptedTokenRef.current = token;
    apiFetch('/api/auth/verify-email', {
      method: 'POST',
      body: JSON.stringify({ token }),
    })
      .then(async (res) => {
        await refreshUser();
        setStatus('success');
        setMessage(res.message || 'Your email address has been verified.');
      })
      .catch((err) => {
        setStatus('error');
        setMessage(err instanceof Error ? err.message : 'Verification failed.');
      });
  }, [search, apiFetch, refreshUser]);

  return (
    <div className="max-w-md mx-auto px-4 py-16">
      <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-8 text-center space-y-4">
        {status === 'success' && <CheckCircle2 className="w-8 h-8 text-[#15803D] mx-auto" />}
        <h1 className="font-display text-3xl text-[#141210]">Email Verification</h1>
        <p className="text-sm text-[#5C554C]">{message}</p>
        <button
          type="button"
          onClick={() => navigate('/')}
          className="px-6 py-3 bg-[#141210] text-[#FAF8F5] text-sm font-semibold cursor-pointer"
        >
          Go to Hotel Homepage
        </button>
      </div>
    </div>
  );
}

export function ForgotPasswordPage() {
  const { apiFetch } = useAuth();
  const { navigate } = useRouter();
  const [email, setEmail] = useState('');
  const [submittedMsg, setSubmittedMsg] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch('/api/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim().toLowerCase() }),
      });
      setSubmittedMsg(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send password reset link.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-md mx-auto px-4 py-16">
      <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-8 space-y-4">
        <h1 className="font-display text-3xl text-[#141210]">Reset Password</h1>
        {error && (
          <div className="p-3 bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#991B1B]">
            {error}
          </div>
        )}
        {submittedMsg ? (
          <div className="space-y-4">
            <p className="text-sm text-[#4A433B] leading-relaxed">{submittedMsg}</p>
            <button
              type="button"
              onClick={() => navigate('/login')}
              className="w-full py-3 bg-[#141210] text-[#FAF8F5] text-sm font-semibold cursor-pointer"
            >
              Return to Sign In
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <p className="text-sm text-[#5C554C]">
              Enter your registered email address to receive a password reset link.
            </p>
            <input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="w-full h-11 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
            />
            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 bg-[#141210] text-[#FAF8F5] text-sm font-semibold cursor-pointer disabled:opacity-60"
            >
              {loading ? 'Sending...' : 'Send Reset Link'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

export function ResetPasswordPage() {
  const { apiFetch } = useAuth();
  const { search, navigate } = useRouter();
  const { showToast } = useToast();
  const token = new URLSearchParams(search).get('token') || '';

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ token, newPassword, confirmPassword }),
      });
      showToast(res.message);
      navigate('/login');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reset password.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-md mx-auto px-4 py-16">
      <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-8 space-y-4">
        <h1 className="font-display text-3xl text-[#141210]">Choose New Password</h1>
        {!token && (
          <div className="p-3 bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#991B1B]">
            Password reset link is missing or incomplete. Please request a new reset link.
          </div>
        )}
        {error && (
          <div className="p-3 bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#991B1B]">
            {error}
          </div>
        )}
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="relative">
            <input
              type={showPassword ? 'text' : 'password'}
              required
              minLength={8}
              autoComplete="new-password"
              placeholder="New Password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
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
          <input
            type={showPassword ? 'text' : 'password'}
            required
            minLength={8}
            autoComplete="new-password"
            placeholder="Confirm New Password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            className="w-full h-11 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
          />
          <button
            type="submit"
            disabled={loading || !token}
            className="w-full py-3 bg-[#141210] text-[#FAF8F5] text-sm font-semibold cursor-pointer disabled:opacity-60"
          >
            {loading ? 'Updating...' : 'Update Password'}
          </button>
        </form>
      </div>
    </div>
  );
}

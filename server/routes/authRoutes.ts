import express from 'express';
import { db, newId } from '../db/sqlite.ts';
import { env, isAwsSesConfigured, isSmtpConfigured } from '../config/env.ts';
import {
  constantTimeStringCompare,
  generateOpaqueToken,
  hashOpaqueToken,
  hashPassword,
  signSessionToken,
  verifyPassword,
} from '../utils/crypto.ts';
import {
  clearSessionCookie,
  mapDbUserToAuthUser,
  requireAuth,
  setSessionCookie,
  type AuthenticatedRequest,
} from '../middleware/auth.ts';
import { recordAuditLog } from '../services/auditService.ts';
import { sendPasswordResetEmail, sendVerificationEmail } from '../services/emailService.ts';

export const authRouter = express.Router();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!local || !domain) return '***';
  return `${local[0]}***@${domain}`;
}

authRouter.get('/me', (req: AuthenticatedRequest, res) => {
  res.json({
    user: req.user || null,
  });
});

authRouter.post('/register', async (req, res) => {
  try {
    const fullName = String(req.body?.fullName || '').trim();
    const email = String(req.body?.email || '').trim().toLowerCase();
    const phone = String(req.body?.phone || '').trim();
    const password = String(req.body?.password || '');
    const confirmPassword = String(req.body?.confirmPassword || '');

    if (fullName.length < 2) {
      res.status(400).json({ error: 'Please enter your full name.' });
      return;
    }
    if (!EMAIL_RE.test(email)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (phone.length < 7 || phone.length > 20) {
      res.status(400).json({ error: 'Please enter a valid phone number.' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters long.' });
      return;
    }
    if (password !== confirmPassword) {
      res.status(400).json({ error: 'Password and confirm password do not match.' });
      return;
    }
    if (email === env.adminEmail) {
      res.status(409).json({ error: 'This email address is reserved and cannot register as a customer.' });
      return;
    }

    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existing) {
      res.status(409).json({ error: 'An account with this email address already exists.' });
      return;
    }

    const userId = newId('usr');
    const now = new Date().toISOString();
    const passwordHash = hashPassword(password);

    const rawVerifyToken = generateOpaqueToken(24);
    const verifyHash = hashOpaqueToken(rawVerifyToken);
    const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24).toISOString();

    db.transaction(() => {
      db.prepare(`
        INSERT INTO users (
          id, email, full_name, phone, role, password_hash,
          email_verified, is_active, must_change_password, token_version, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'CUSTOMER', ?, 0, 1, 0, 1, ?, ?)
      `).run(userId, email, fullName, phone, passwordHash, now, now);

      db.prepare(`
        INSERT INTO email_verifications (id, user_id, token_hash, expires_at, created_at)
        VALUES (?, ?, ?, ?, ?)
      `).run(newId('evf'), userId, verifyHash, expiresAt, now);
    })();

    const verifyUrl = `${env.appUrl}/verify-email?token=${rawVerifyToken}`;
    const emailRes = await sendVerificationEmail({
      userId,
      email,
      fullName,
      verifyUrl,
    });

    recordAuditLog({
      actorId: userId,
      actorEmail: email,
      actorRole: 'CUSTOMER',
      action: 'CUSTOMER_REGISTERED',
      resourceType: 'USER',
      resourceId: userId,
      outcome: 'SUCCESS',
      req,
    });

    const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as any;
    const authUser = mapDbUserToAuthUser(userRow);
    const token = signSessionToken({
      id: authUser.id,
      email: authUser.email,
      role: 'CUSTOMER',
      tokenVersion: 1,
    });
    setSessionCookie(res, token);

    const isLocalPreviewEmail = !isAwsSesConfigured() && !isSmtpConfigured() && env.nodeEnv !== 'production';

    res.status(201).json({
      user: authUser,
      token,
      emailDeliveryProvider: emailRes.provider,
      localVerificationToken: isLocalPreviewEmail ? rawVerifyToken : undefined,
      message: 'Account created. Please verify your email address.',
    });
  } catch (err) {
    console.error('Register error:', err);
    res.status(500).json({ error: 'Unable to complete registration.' });
  }
});

authRouter.post('/verify-email', (req, res) => {
  const token = String(req.body?.token || '').trim();
  if (!token) {
    res.status(400).json({ error: 'Verification token is required.' });
    return;
  }

  const tokenHash = hashOpaqueToken(token);
  const record = db
    .prepare('SELECT * FROM email_verifications WHERE token_hash = ?')
    .get(tokenHash) as
    | { id: string; user_id: string; expires_at: string; used_at: string | null }
    | undefined;

  if (!record || record.used_at) {
    res.status(400).json({ error: 'Invalid or already used verification link.' });
    return;
  }
  if (new Date(record.expires_at).getTime() < Date.now()) {
    res.status(400).json({ error: 'Verification link has expired. Please request a new one.' });
    return;
  }

  const now = new Date().toISOString();
  db.transaction(() => {
    db.prepare('UPDATE email_verifications SET used_at = ? WHERE id = ?').run(now, record.id);
    db.prepare('UPDATE users SET email_verified = 1, updated_at = ? WHERE id = ?').run(now, record.user_id);
  })();

  const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(record.user_id) as any;
  recordAuditLog({
    actorId: record.user_id,
    actorEmail: userRow?.email,
    actorRole: userRow?.role,
    action: 'EMAIL_VERIFIED',
    resourceType: 'USER',
    resourceId: record.user_id,
    outcome: 'SUCCESS',
    req,
  });

  res.json({
    verified: true,
    user: userRow ? mapDbUserToAuthUser(userRow) : null,
    message: 'Email verified successfully.',
  });
});

authRouter.post('/resend-verification', requireAuth(['CUSTOMER']), async (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  if (user.emailVerified) {
    res.json({ message: 'Your email address is already verified.' });
    return;
  }

  const rawToken = generateOpaqueToken(24);
  const tokenHash = hashOpaqueToken(rawToken);
  const now = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24).toISOString();

  db.prepare(`
    INSERT INTO email_verifications (id, user_id, token_hash, expires_at, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(newId('evf'), user.id, tokenHash, expiresAt, now);

  const verifyUrl = `${env.appUrl}/verify-email?token=${rawToken}`;
  const emailRes = await sendVerificationEmail({
    userId: user.id,
    email: user.email,
    fullName: user.fullName,
    verifyUrl,
  });

  const isLocalPreviewEmail = !isAwsSesConfigured() && !isSmtpConfigured() && env.nodeEnv !== 'production';
  res.json({
    message: 'Verification link sent to your email address.',
    emailDeliveryProvider: emailRes.provider,
    localVerificationToken: isLocalPreviewEmail ? rawToken : undefined,
  });
});

authRouter.post('/login', (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');

  if (!EMAIL_RE.test(email) || !password) {
    res.status(400).json({ error: 'Email and password are required.' });
    return;
  }

  if (email === env.adminEmail) {
    recordAuditLog({
      actorEmail: email,
      actorRole: 'CUSTOMER',
      action: 'CUSTOMER_LOGIN_ROLE_MISMATCH',
      resourceType: 'AUTH',
      outcome: 'DENIED',
      req,
      details: { reason: 'Owner email entered on customer login portal' },
    });
    res.status(403).json({
      error: 'This email belongs to the Property Owner account. Please sign in through the Admin Login portal.',
      code: 'WRONG_PORTAL',
      portalRedirect: '/admin/login',
      portalLabel: 'Go to Admin Login',
    });
    return;
  }

  const row = db.prepare('SELECT * FROM users WHERE email = ?').get(email) as any;
  if (row && row.role === 'STAFF' && verifyPassword(password, row.password_hash)) {
    recordAuditLog({
      actorId: row.id,
      actorEmail: row.email,
      actorRole: 'STAFF',
      action: 'CUSTOMER_LOGIN_ROLE_MISMATCH',
      resourceType: 'AUTH',
      outcome: 'DENIED',
      req,
      details: { reason: 'Staff credentials entered on customer login portal' },
    });
    res.status(403).json({
      error: 'This account is registered as Hotel Staff. Please sign in through the Staff Portal.',
      code: 'WRONG_PORTAL',
      portalRedirect: '/staff/login',
      portalLabel: 'Go to Staff Portal',
    });
    return;
  }

  if (!row || row.role !== 'CUSTOMER' || !verifyPassword(password, row.password_hash)) {
    recordAuditLog({
      actorEmail: email,
      actorRole: 'CUSTOMER',
      action: 'CUSTOMER_LOGIN_FAILED',
      resourceType: 'AUTH',
      outcome: 'FAILURE',
      req,
      details: {
        reason: !row
          ? 'No customer account registered with this email'
          : row.role !== 'CUSTOMER'
            ? 'Role mismatch on customer login'
            : 'Invalid password',
      },
    });
    res.status(401).json({
      error: 'Invalid email address or password.',
      code: 'INVALID_CREDENTIALS',
    });
    return;
  }

  if (row.is_active !== 1) {
    recordAuditLog({
      actorId: row.id,
      actorEmail: row.email,
      actorRole: 'CUSTOMER',
      action: 'CUSTOMER_LOGIN_BLOCKED',
      resourceType: 'AUTH',
      outcome: 'DENIED',
      req,
    });
    res.status(403).json({ error: 'This account has been deactivated. Please contact concierge.' });
    return;
  }

  const now = new Date().toISOString();
  db.prepare('UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?').run(now, now, row.id);

  const authUser = mapDbUserToAuthUser({ ...row, last_login_at: now });
  const token = signSessionToken({
    id: authUser.id,
    email: authUser.email,
    role: 'CUSTOMER',
    tokenVersion: row.token_version,
  });
  setSessionCookie(res, token);

  recordAuditLog({
    actorId: authUser.id,
    actorEmail: authUser.email,
    actorRole: 'CUSTOMER',
    action: 'CUSTOMER_LOGIN_SUCCESS',
    resourceType: 'AUTH',
    outcome: 'SUCCESS',
    req,
  });

  res.json({ user: authUser, token });
});

authRouter.post('/staff/login', (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');

  if (!EMAIL_RE.test(email) || !password) {
    res.status(400).json({ error: 'Staff email and password are required.' });
    return;
  }

  if (email === env.adminEmail) {
    recordAuditLog({
      actorEmail: email,
      actorRole: 'STAFF',
      action: 'STAFF_LOGIN_ROLE_MISMATCH',
      resourceType: 'AUTH',
      outcome: 'DENIED',
      req,
    });
    res.status(403).json({
      error: 'This email belongs to the Property Owner account. Please sign in through the Admin Login portal.',
      code: 'WRONG_PORTAL',
      portalRedirect: '/admin/login',
      portalLabel: 'Go to Admin Login',
    });
    return;
  }

  const row = db.prepare('SELECT * FROM users WHERE email = ?').get(email) as any;
  if (row && row.role === 'CUSTOMER' && verifyPassword(password, row.password_hash)) {
    recordAuditLog({
      actorId: row.id,
      actorEmail: row.email,
      actorRole: 'CUSTOMER',
      action: 'STAFF_LOGIN_ROLE_MISMATCH',
      resourceType: 'AUTH',
      outcome: 'DENIED',
      req,
    });
    res.status(403).json({
      error: 'This is a Customer account. Please sign in through the Customer Login portal.',
      code: 'WRONG_PORTAL',
      portalRedirect: '/login',
      portalLabel: 'Go to Customer Login',
    });
    return;
  }

  if (!row || row.role !== 'STAFF' || !verifyPassword(password, row.password_hash)) {
    recordAuditLog({
      actorEmail: email,
      actorRole: 'STAFF',
      action: 'STAFF_LOGIN_FAILED',
      resourceType: 'AUTH',
      outcome: 'FAILURE',
      req,
    });
    res.status(401).json({ error: 'Invalid staff credentials.' });
    return;
  }

  if (row.is_active !== 1) {
    recordAuditLog({
      actorId: row.id,
      actorEmail: row.email,
      actorRole: 'STAFF',
      action: 'STAFF_LOGIN_DEACTIVATED',
      resourceType: 'AUTH',
      outcome: 'DENIED',
      req,
    });
    res.status(403).json({ error: 'Your staff account is inactive or revoked. Contact the property owner.' });
    return;
  }

  const now = new Date().toISOString();
  db.prepare('UPDATE users SET last_login_at = ?, must_change_password = 0, updated_at = ? WHERE id = ?').run(
    now,
    now,
    row.id
  );

  const authUser = mapDbUserToAuthUser({ ...row, must_change_password: 0, last_login_at: now });
  const token = signSessionToken({
    id: authUser.id,
    email: authUser.email,
    role: 'STAFF',
    tokenVersion: row.token_version,
  });
  setSessionCookie(res, token);

  recordAuditLog({
    actorId: authUser.id,
    actorEmail: authUser.email,
    actorRole: 'STAFF',
    action: 'STAFF_LOGIN_SUCCESS',
    resourceType: 'AUTH',
    outcome: 'SUCCESS',
    req,
  });

  res.json({ user: authUser, token });
});

authRouter.get('/admin/status', (_req, res) => {
  if (env.adminEmail !== 'owner@blissfulabodes.com') {
    db.prepare("DELETE FROM users WHERE role = 'ADMIN' AND email = 'owner@blissfulabodes.com'").run();
  }
  const adminRow = db.prepare("SELECT id, email FROM users WHERE role = 'ADMIN' LIMIT 1").get() as
    | { id: string; email: string }
    | undefined;
  const envConfigured = Boolean(env.adminPassword);

  res.json({
    envConfigured,
    claimed: Boolean(adminRow),
    adminEmailHint: maskEmail(env.adminEmail),
  });
});

authRouter.post('/admin/claim', (req, res) => {
  if (env.adminPassword) {
    res.status(409).json({
      error: 'Owner credentials are already configured via server environment variables.',
    });
    return;
  }

  const email = String(req.body?.email || '').trim().toLowerCase();
  const fullName = String(req.body?.fullName || 'Property Owner').trim();
  const password = String(req.body?.password || '');
  const confirmPassword = String(req.body?.confirmPassword || '');

  if (!EMAIL_RE.test(email) || email !== env.adminEmail) {
    res.status(403).json({
      error: `Owner claim requires the configured ADMIN_EMAIL (${maskEmail(env.adminEmail)}).`,
    });
    return;
  }
  if (password.length < 10) {
    res.status(400).json({ error: 'Owner password must be at least 10 characters long.' });
    return;
  }
  if (password !== confirmPassword) {
    res.status(400).json({ error: 'Password and confirm password do not match.' });
    return;
  }

  try {
    const claimedUser = db.transaction(() => {
      const existingAdmin = db.prepare("SELECT id FROM users WHERE role = 'ADMIN' LIMIT 1").get();
      if (existingAdmin) {
        throw new Error('ALREADY_CLAIMED');
      }
      const existingEmail = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
      if (existingEmail) {
        throw new Error('EMAIL_EXISTS');
      }

      const id = newId('adm');
      const now = new Date().toISOString();
      const hash = hashPassword(password);
      db.prepare(`
        INSERT INTO users (
          id, email, full_name, phone, role, password_hash,
          email_verified, is_active, must_change_password, designation, token_version, created_at, updated_at, last_login_at
        ) VALUES (?, ?, ?, ?, 'ADMIN', ?, 1, 1, 0, 'Property Owner', 1, ?, ?, ?)
      `).run(id, email, fullName, env.hotelContactPhone, hash, now, now, now);

      return db.prepare('SELECT * FROM users WHERE id = ?').get(id) as any;
    }).immediate();

    const authUser = mapDbUserToAuthUser(claimedUser);
    const token = signSessionToken({
      id: authUser.id,
      email: authUser.email,
      role: 'ADMIN',
      tokenVersion: 1,
    });
    setSessionCookie(res, token);

    recordAuditLog({
      actorId: authUser.id,
      actorEmail: authUser.email,
      actorRole: 'ADMIN',
      action: 'ADMIN_OWNER_CLAIMED',
      resourceType: 'AUTH',
      resourceId: authUser.id,
      outcome: 'SUCCESS',
      req,
    });

    res.status(201).json({ user: authUser, token });
  } catch (err) {
    if (err instanceof Error && err.message === 'ALREADY_CLAIMED') {
      res.status(409).json({ error: 'Owner account has already been claimed.' });
      return;
    }
    if (err instanceof Error && err.message === 'EMAIL_EXISTS') {
      res.status(409).json({ error: 'Configured owner email conflicts with an existing record.' });
      return;
    }
    res.status(500).json({ error: 'Unable to claim owner account.' });
  }
});

authRouter.post('/admin/login', (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');

  if (!EMAIL_RE.test(email) || !password) {
    res.status(400).json({ error: 'Owner email and password are required.' });
    return;
  }

  if (email !== env.adminEmail) {
    recordAuditLog({
      actorEmail: email,
      actorRole: 'ADMIN',
      action: 'ADMIN_LOGIN_FAILED',
      resourceType: 'AUTH',
      outcome: 'FAILURE',
      req,
      details: { reason: 'Email does not match configured ADMIN_EMAIL' },
    });
    res.status(401).json({ error: 'Invalid owner credentials.' });
    return;
  }

  let adminRow = db.prepare("SELECT * FROM users WHERE role = 'ADMIN' LIMIT 1").get() as any;

  if (env.adminPassword) {
    if (!constantTimeStringCompare(password, env.adminPassword)) {
      recordAuditLog({
        actorEmail: email,
        actorRole: 'ADMIN',
        action: 'ADMIN_LOGIN_FAILED',
        resourceType: 'AUTH',
        outcome: 'FAILURE',
        req,
        details: { reason: 'Invalid environment admin password' },
      });
      res.status(401).json({ error: 'Invalid owner credentials.' });
      return;
    }

    const now = new Date().toISOString();
    if (!adminRow) {
      const id = newId('adm');
      const envHash = hashPassword(env.adminPassword);
      db.prepare(`
        INSERT INTO users (
          id, email, full_name, phone, role, password_hash,
          email_verified, is_active, must_change_password, designation, token_version, created_at, updated_at, last_login_at
        ) VALUES (?, ?, 'Property Owner', ?, 'ADMIN', ?, 1, 1, 0, 'Property Owner', 1, ?, ?, ?)
      `).run(id, env.adminEmail, env.hotelContactPhone, envHash, now, now, now);
      adminRow = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    } else {
      db.prepare('UPDATE users SET email = ?, last_login_at = ?, updated_at = ? WHERE id = ?').run(
        env.adminEmail,
        now,
        now,
        adminRow.id
      );
      adminRow = db.prepare('SELECT * FROM users WHERE id = ?').get(adminRow.id);
    }
  } else {
    if (!adminRow || !verifyPassword(password, adminRow.password_hash)) {
      recordAuditLog({
        actorEmail: email,
        actorRole: 'ADMIN',
        action: 'ADMIN_LOGIN_FAILED',
        resourceType: 'AUTH',
        outcome: 'FAILURE',
        req,
      });
      res.status(401).json({ error: 'Invalid owner credentials.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare('UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?').run(now, now, adminRow.id);
    adminRow = db.prepare('SELECT * FROM users WHERE id = ?').get(adminRow.id);
  }

  const authUser = mapDbUserToAuthUser(adminRow);
  const token = signSessionToken({
    id: authUser.id,
    email: authUser.email,
    role: 'ADMIN',
    tokenVersion: adminRow.token_version,
  });
  setSessionCookie(res, token);

  recordAuditLog({
    actorId: authUser.id,
    actorEmail: authUser.email,
    actorRole: 'ADMIN',
    action: 'ADMIN_LOGIN_SUCCESS',
    resourceType: 'AUTH',
    outcome: 'SUCCESS',
    req,
  });

  res.json({ user: authUser, token });
});

authRouter.post('/logout', (req: AuthenticatedRequest, res) => {
  if (req.user) {
    recordAuditLog({
      actorId: req.user.id,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: 'USER_LOGOUT',
      resourceType: 'AUTH',
      outcome: 'SUCCESS',
      req,
    });
  }
  clearSessionCookie(res);
  res.json({ ok: true });
});

authRouter.post('/forgot-password', async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(email)) {
    res.status(400).json({ error: 'Please enter a valid email address.' });
    return;
  }

  const user = db
    .prepare("SELECT id, email, full_name, role, is_active FROM users WHERE email = ? AND role = 'CUSTOMER'")
    .get(email) as { id: string; email: string; full_name: string; role: string; is_active: number } | undefined;

  if (user && user.is_active === 1) {
    const rawToken = generateOpaqueToken(24);
    const tokenHash = hashOpaqueToken(rawToken);
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 1000 * 60 * 30).toISOString();

    db.prepare(`
      INSERT INTO password_resets (id, user_id, token_hash, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(newId('pwr'), user.id, tokenHash, expiresAt, now);

    const resetUrl = `${env.appUrl}/reset-password?token=${rawToken}`;
    await sendPasswordResetEmail({
      userId: user.id,
      email: user.email,
      fullName: user.full_name,
      resetUrl,
    });

    recordAuditLog({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: 'CUSTOMER',
      action: 'PASSWORD_RESET_REQUESTED',
      resourceType: 'AUTH',
      outcome: 'SUCCESS',
      req,
    });
  }

  // Always return generic confirmation so account existence cannot be enumerated
  res.json({
    message: 'If a customer account exists for that email address, a password reset link has been sent.',
  });
});

authRouter.post('/reset-password', (req, res) => {
  const token = String(req.body?.token || '').trim();
  const newPassword = String(req.body?.newPassword || '');
  const confirmPassword = String(req.body?.confirmPassword || '');

  if (!token) {
    res.status(400).json({ error: 'Reset token is required.' });
    return;
  }
  if (newPassword.length < 8) {
    res.status(400).json({ error: 'New password must be at least 8 characters long.' });
    return;
  }
  if (newPassword !== confirmPassword) {
    res.status(400).json({ error: 'Passwords do not match.' });
    return;
  }

  const tokenHash = hashOpaqueToken(token);
  const record = db
    .prepare('SELECT * FROM password_resets WHERE token_hash = ?')
    .get(tokenHash) as
    | { id: string; user_id: string; expires_at: string; used_at: string | null }
    | undefined;

  if (!record || record.used_at || new Date(record.expires_at).getTime() < Date.now()) {
    res.status(400).json({ error: 'Reset link is invalid or has expired.' });
    return;
  }

  const now = new Date().toISOString();
  const newHash = hashPassword(newPassword);

  db.transaction(() => {
    db.prepare('UPDATE password_resets SET used_at = ? WHERE id = ?').run(now, record.id);
    db.prepare(
      'UPDATE users SET password_hash = ?, must_change_password = 0, token_version = token_version + 1, updated_at = ? WHERE id = ?'
    ).run(newHash, now, record.user_id);
  })();

  recordAuditLog({
    actorId: record.user_id,
    action: 'PASSWORD_RESET_COMPLETED',
    resourceType: 'AUTH',
    resourceId: record.user_id,
    outcome: 'SUCCESS',
    req,
  });

  res.json({ message: 'Password updated successfully. You may now sign in.' });
});

authRouter.post(
  '/change-password',
  requireAuth(undefined, { allowTempPassword: true }),
  (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const currentPassword = String(req.body?.currentPassword || '');
    const newPassword = String(req.body?.newPassword || '');
    const confirmPassword = String(req.body?.confirmPassword || '');

    if (newPassword.length < 8) {
      res.status(400).json({ error: 'New password must be at least 8 characters long.' });
      return;
    }
    if (newPassword !== confirmPassword) {
      res.status(400).json({ error: 'New password and confirmation do not match.' });
      return;
    }

    const row = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id) as any;
    if (!row || !verifyPassword(currentPassword, row.password_hash)) {
      res.status(401).json({ error: 'Current password is incorrect.' });
      return;
    }

    const now = new Date().toISOString();
    const newHash = hashPassword(newPassword);
    db.prepare(
      'UPDATE users SET password_hash = ?, must_change_password = 0, token_version = token_version + 1, updated_at = ? WHERE id = ?'
    ).run(newHash, now, user.id);

    const updatedRow = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id) as any;
    const authUser = mapDbUserToAuthUser(updatedRow);
    const token = signSessionToken({
      id: authUser.id,
      email: authUser.email,
      role: authUser.role,
      tokenVersion: updatedRow.token_version,
    });
    setSessionCookie(res, token);

    recordAuditLog({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'PASSWORD_CHANGED',
      resourceType: 'USER',
      resourceId: user.id,
      outcome: 'SUCCESS',
      req,
    });

    res.json({ user: authUser, token, message: 'Password updated successfully.' });
  }
);

authRouter.patch('/profile', requireAuth(), (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const fullName = String(req.body?.fullName || '').trim();
  const phone = String(req.body?.phone || '').trim();

  if (fullName.length < 2) {
    res.status(400).json({ error: 'Full name must be at least 2 characters.' });
    return;
  }
  if (phone && (phone.length < 7 || phone.length > 20)) {
    res.status(400).json({ error: 'Please enter a valid phone number.' });
    return;
  }

  const now = new Date().toISOString();
  db.prepare('UPDATE users SET full_name = ?, phone = ?, updated_at = ? WHERE id = ?').run(
    fullName,
    phone,
    now,
    user.id
  );

  const updatedRow = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id) as any;
  res.json({ user: mapDbUserToAuthUser(updatedRow), message: 'Profile updated.' });
});

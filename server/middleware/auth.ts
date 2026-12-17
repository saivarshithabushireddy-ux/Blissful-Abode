import type { NextFunction, Request, Response } from 'express';
import { db } from '../db/sqlite.ts';
import { env } from '../config/env.ts';
import { verifySessionToken } from '../utils/crypto.ts';
import { recordAuditLog } from '../services/auditService.ts';
import type { AuthUser, UserRole } from '../../src/types/hotel.ts';

export const SESSION_COOKIE_NAME = 'ba_session';

export interface AuthenticatedRequest extends Request {
  user?: AuthUser;
  authSource?: 'bearer' | 'cookie';
}

interface DbUserRow {
  id: string;
  email: string;
  full_name: string;
  phone: string;
  role: UserRole;
  email_verified: number;
  is_active: number;
  must_change_password: number;
  designation: string | null;
  token_version: number;
  created_at: string;
  last_login_at: string | null;
}

export function mapDbUserToAuthUser(row: DbUserRow): AuthUser {
  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    phone: row.phone,
    role: row.role,
    emailVerified: row.email_verified === 1,
    isActive: row.is_active === 1,
    mustChangePassword: row.must_change_password === 1,
    designation: row.designation,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
  };
}

export function setSessionCookie(res: Response, token: string): void {
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    path: '/',
    maxAge: 1000 * 60 * 60 * 12,
  });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    path: '/',
  });
}

function isSameOriginOrTrustedRequest(req: Request): boolean {
  const xRequestedWith = req.headers['x-requested-with'];
  if (xRequestedWith === 'BlissfulAbodesClient') return true;
  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] || req.headers.host || '').toString().split(',')[0].trim();
  if (origin && host) {
    try {
      const parsed = new URL(origin);
      if (parsed.host === host) return true;
    } catch {
      return false;
    }
  }
  return false;
}

export function attachAuthUser(req: AuthenticatedRequest, _res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  let token = '';
  let source: 'bearer' | 'cookie' | undefined;

  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.slice(7).trim();
    source = 'bearer';
  } else if (req.cookies && typeof req.cookies[SESSION_COOKIE_NAME] === 'string') {
    token = req.cookies[SESSION_COOKIE_NAME];
    source = 'cookie';
  }

  if (!token) {
    return next();
  }

  const payload = verifySessionToken(token);
  if (!payload) {
    return next();
  }

  const row = db
    .prepare(
      `SELECT id, email, full_name, phone, role, email_verified, is_active,
              must_change_password, designation, token_version, created_at, last_login_at
       FROM users WHERE id = ?`
    )
    .get(payload.sub) as DbUserRow | undefined;

  if (!row || row.is_active !== 1 || row.token_version !== payload.tv) {
    return next();
  }

  // If admin email in env is set, ensure only that email can hold ADMIN session
  if (row.role === 'ADMIN' && row.email.toLowerCase() !== env.adminEmail) {
    return next();
  }

  req.user = mapDbUserToAuthUser(row);
  req.authSource = source;
  next();
}

export function requireAuth(allowedRoles?: UserRole[], options?: { allowTempPassword?: boolean }) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      recordAuditLog({
        action: 'UNAUTHORIZED_ACCESS_ATTEMPT',
        resourceType: 'API_ENDPOINT',
        resourceId: req.originalUrl,
        outcome: 'DENIED',
        req,
        details: { reason: 'Missing or invalid session' },
      });
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    if (
      req.authSource === 'cookie' &&
      ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase()) &&
      !isSameOriginOrTrustedRequest(req)
    ) {
      recordAuditLog({
        actorId: req.user.id,
        actorEmail: req.user.email,
        actorRole: req.user.role,
        action: 'CSRF_ORIGIN_CHECK_FAILED',
        resourceType: 'API_ENDPOINT',
        resourceId: req.originalUrl,
        outcome: 'DENIED',
        req,
      });
      res.status(403).json({ error: 'Request origin verification failed.' });
      return;
    }

    if (allowedRoles && !allowedRoles.includes(req.user.role)) {
      recordAuditLog({
        actorId: req.user.id,
        actorEmail: req.user.email,
        actorRole: req.user.role,
        action: 'FORBIDDEN_ROLE_ACCESS',
        resourceType: 'API_ENDPOINT',
        resourceId: req.originalUrl,
        outcome: 'DENIED',
        req,
        details: { requiredRoles: allowedRoles },
      });
      res.status(403).json({ error: 'You do not have permission to access this resource.' });
      return;
    }

    if (req.user.mustChangePassword && !options?.allowTempPassword) {
      res.status(403).json({
        error: 'Password update required before accessing workspace.',
        code: 'PASSWORD_CHANGE_REQUIRED',
      });
      return;
    }

    next();
  };
}

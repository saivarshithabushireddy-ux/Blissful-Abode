import express from 'express';
import cookieParser from 'cookie-parser';
import { initializeDatabase, uploadsDir } from './db/sqlite.ts';
import { attachAuthUser } from './middleware/auth.ts';
import { authRouter } from './routes/authRoutes.ts';
import { roomRouter } from './routes/roomRoutes.ts';
import { bookingRouter } from './routes/bookingAndPaymentRoutes.ts';
import { customerRouter } from './routes/customerRoutes.ts';
import { staffRouter } from './routes/staffRoutes.ts';
import { adminRouter } from './routes/adminRoutes.ts';

const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function rateLimitMiddleware(maxRequests: number, windowMs: number): express.RequestHandler {
  return (req, res, next) => {
    const key = `${req.ip || 'local'}:${req.baseUrl}`;
    const now = Date.now();
    const existing = rateBuckets.get(key);
    if (!existing || existing.resetAt <= now) {
      rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }
    existing.count += 1;
    if (existing.count > maxRequests) {
      res.status(429).json({ error: 'Too many requests. Please wait a moment and try again.' });
      return;
    }
    next();
  };
}

export function createExpressApp() {
  initializeDatabase();

  const app = express();
  app.set('trust proxy', 1);

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(
    express.json({
      limit: '2mb',
      verify: (req, _res, buf) => {
        (req as any).rawBody = buf;
      },
    })
  );
  app.use(cookieParser());
  app.use(attachAuthUser);

  app.use('/uploads', express.static(uploadsDir));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'blissful-abodes-api' });
  });

  app.use('/api/auth', rateLimitMiddleware(80, 60_000), authRouter);
  app.use('/api/rooms', roomRouter);
  app.use('/api/customer', customerRouter);
  app.use('/api', bookingRouter);
  app.use('/api/staff', staffRouter);
  app.use('/api/admin', adminRouter);

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  return app;
}

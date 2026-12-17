import express from 'express';
import multer from 'multer';
import { db, newId } from '../db/sqlite.ts';
import { env, getPublicIntegrationStatus } from '../config/env.ts';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.ts';
import { hashPassword } from '../utils/crypto.ts';
import { recordAuditLog } from '../services/auditService.ts';
import {
  getTodayIsoDate,
  isValidIsoDate,
  listRoomCategoriesWithStats,
  mapBookingForStaff,
  type RawBookingRow,
} from '../services/bookingService.ts';
import { mapCouponRow, type RawCouponRow } from '../services/couponService.ts';
import { storeRoomImage } from '../services/storageService.ts';
import { getDynamoDbDeploymentBlueprint } from '../adapters/aws/dynamodbAdapter.ts';
import { getCognitoConfiguration } from '../adapters/aws/cognitoAdapter.ts';
import {
  getEffectiveTodayRate,
  listPriceHistory,
  listPricingRules,
  recordPriceHistory,
  validateRuleOverlap,
} from '../services/pricingService.ts';
import {
  generateOrGetInvoiceForBooking,
  getHotelBusinessConfig,
  getInvoiceDtoByBookingId,
  renderInvoicePdfBuffer,
} from '../services/invoiceService.ts';
import { processBookingCancellationAndRefund } from '../services/refundService.ts';
import {
  createNotification,
  listNotificationsForUser,
  markAllNotificationsRead,
  markNotificationRead,
} from '../services/notificationService.ts';
import {
  buildReportDataset,
  renderReportExcelBuffer,
  renderReportPdfBuffer,
  type AdminReportType,
} from '../services/reportService.ts';
import type { PricingRuleType } from '../../src/types/hotel.ts';

export const adminRouter = express.Router();

adminRouter.use(requireAuth(['ADMIN']));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});

function computePeriodOccupancyRate(startDate: string, endDate: string, sellableRooms: number): number {
  if (sellableRooms <= 0) return 0;
  const startMs = new Date(`${startDate}T00:00:00Z`).getTime();
  const endMs = new Date(`${endDate}T00:00:00Z`).getTime();
  const totalDays = Math.max(1, Math.round((endMs - startMs) / 86400000) + 1);

  const overlapping = db
    .prepare(
      `SELECT check_in_date, check_out_date, rooms_count
       FROM bookings
       WHERE booking_status IN ('Confirmed', 'Checked In', 'Completed')
         AND check_in_date <= ?
         AND check_out_date > ?`
    )
    .all(endDate, startDate) as Array<{ check_in_date: string; check_out_date: string; rooms_count: number }>;

  let occupiedRoomNights = 0;
  for (const b of overlapping) {
    const bStart = Math.max(startMs, new Date(`${b.check_in_date}T00:00:00Z`).getTime());
    const bEnd = Math.min(endMs + 86400000, new Date(`${b.check_out_date}T00:00:00Z`).getTime());
    const nightsInWindow = Math.max(0, Math.round((bEnd - bStart) / 86400000));
    occupiedRoomNights += nightsInWindow * Math.max(1, b.rooms_count);
  }

  const maxRoomNights = sellableRooms * totalDays;
  return Math.min(100, Math.round((occupiedRoomNights / maxRoomNights) * 100));
}

adminRouter.get('/analytics', (req, res) => {
  const today = getTodayIsoDate();
  const filterStart = typeof req.query.startDate === 'string' && isValidIsoDate(req.query.startDate)
    ? req.query.startDate
    : '';
  const filterEnd = typeof req.query.endDate === 'string' && isValidIsoDate(req.query.endDate)
    ? req.query.endDate
    : '';

  const dateWhere = filterStart && filterEnd ? 'AND substr(created_at, 1, 10) >= ? AND substr(created_at, 1, 10) <= ?' : '';
  const dateParams = filterStart && filterEnd ? [filterStart, filterEnd] : [];

  const totalBookings = (
    db.prepare(`SELECT COUNT(*) as c FROM bookings WHERE 1=1 ${dateWhere}`).get(...dateParams) as { c: number }
  ).c;
  const totalRevenue = (
    db
      .prepare(
        `SELECT COALESCE(SUM(
          CASE
            WHEN payment_status = 'Paid' THEN total_amount
            WHEN payment_status = 'Partially Refunded' THEN MAX(0, total_amount - COALESCE(refund_amount, 0))
            ELSE 0
          END
        ), 0) as rev FROM bookings WHERE 1=1 ${dateWhere}`
      )
      .get(...dateParams) as { rev: number }
  ).rev;

  const todaysBookings = (
    db.prepare('SELECT COUNT(*) as c FROM bookings WHERE substr(created_at, 1, 10) = ?').get(today) as {
      c: number;
    }
  ).c;
  const upcomingBookings = (
    db
      .prepare("SELECT COUNT(*) as c FROM bookings WHERE booking_status = 'Confirmed' AND check_in_date >= ?")
      .get(today) as { c: number }
  ).c;
  const completedBookings = (
    db.prepare("SELECT COUNT(*) as c FROM bookings WHERE booking_status = 'Completed'").get() as {
      c: number;
    }
  ).c;
  const cancelledBookings = (
    db.prepare("SELECT COUNT(*) as c FROM bookings WHERE booking_status = 'Cancelled'").get() as {
      c: number;
    }
  ).c;
  const totalCustomers = (
    db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'CUSTOMER'").get() as { c: number }
  ).c;

  const thisMonthPrefix = today.slice(0, 7);
  const newCustomersThisMonth = (
    db
      .prepare("SELECT COUNT(*) as c FROM users WHERE role = 'CUSTOMER' AND substr(created_at, 1, 7) = ?")
      .get(thisMonthPrefix) as { c: number }
  ).c;

  const totalRooms = (db.prepare('SELECT COUNT(*) as c FROM rooms').get() as { c: number }).c;
  const availableRooms = (
    db.prepare("SELECT COUNT(*) as c FROM rooms WHERE status = 'Available'").get() as { c: number }
  ).c;
  const occupiedRooms = (
    db.prepare("SELECT COUNT(*) as c FROM rooms WHERE status = 'Occupied'").get() as { c: number }
  ).c;
  const bookedRooms = (
    db.prepare("SELECT COUNT(*) as c FROM rooms WHERE status = 'Booked'").get() as { c: number }
  ).c;
  const maintenanceRooms = (
    db
      .prepare("SELECT COUNT(*) as c FROM rooms WHERE status IN ('Under Maintenance', 'Out of Service')")
      .get() as { c: number }
  ).c;

  // Exclude Maintenance / Out of Service rooms from sellable inventory denominator
  const sellableInventory = Math.max(0, totalRooms - maintenanceRooms);

  const weekStart = new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10);
  const monthStart = `${today.slice(0, 7)}-01`;
  const yearStart = `${today.slice(0, 4)}-01-01`;

  const todayOccupancyRate = computePeriodOccupancyRate(today, today, sellableInventory);
  const weeklyOccupancyRate = computePeriodOccupancyRate(weekStart, today, sellableInventory);
  const monthlyOccupancyRate = computePeriodOccupancyRate(monthStart, today, sellableInventory);
  const yearlyOccupancyRate = computePeriodOccupancyRate(yearStart, today, sellableInventory);

  const dailyRevenue = (
    db
      .prepare(
        "SELECT COALESCE(SUM(total_amount), 0) as r FROM bookings WHERE payment_status = 'Paid' AND substr(created_at, 1, 10) = ?"
      )
      .get(today) as { r: number }
  ).r;
  const weeklyRevenue = (
    db
      .prepare(
        "SELECT COALESCE(SUM(total_amount), 0) as r FROM bookings WHERE payment_status = 'Paid' AND substr(created_at, 1, 10) >= ?"
      )
      .get(weekStart) as { r: number }
  ).r;
  const monthlyRevenueTotal = (
    db
      .prepare(
        "SELECT COALESCE(SUM(total_amount), 0) as r FROM bookings WHERE payment_status = 'Paid' AND substr(created_at, 1, 10) >= ?"
      )
      .get(monthStart) as { r: number }
  ).r;
  const yearlyRevenue = (
    db
      .prepare(
        "SELECT COALESCE(SUM(total_amount), 0) as r FROM bookings WHERE payment_status = 'Paid' AND substr(created_at, 1, 10) >= ?"
      )
      .get(yearStart) as { r: number }
  ).r;

  const paymentSummaryRow = db
    .prepare(
      `SELECT SUM(CASE WHEN status = 'Paid' THEN 1 ELSE 0 END) as paid_count,
              SUM(CASE WHEN status = 'Pending' THEN 1 ELSE 0 END) as pending_count,
              COALESCE(SUM(CASE WHEN status = 'Pending' THEN amount ELSE 0 END), 0) as pending_amount
       FROM payments`
    )
    .get() as { paid_count: number; pending_count: number; pending_amount: number };

  const refundsAndDiscountsRow = db
    .prepare(
      `SELECT COALESCE(SUM(COALESCE(refund_amount, 0)), 0) as total_refunds,
              COALESCE(SUM(CASE WHEN payment_status IN ('Paid', 'Partially Refunded') THEN COALESCE(discount_amount, 0) ELSE 0 END), 0) as total_discounts
       FROM bookings`
    )
    .get() as { total_refunds: number; total_discounts: number };

  const avgRatingRow = db
    .prepare("SELECT AVG(rating) as avg, COUNT(*) as cnt FROM reviews WHERE COALESCE(moderation_status, 'Approved') = 'Approved'")
    .get() as {
    avg: number | null;
    cnt: number;
  };

  const monthlyRevenue = db
    .prepare(
      `SELECT substr(created_at, 1, 7) as month,
              COUNT(*) as bookings_count,
              COALESCE(SUM(CASE WHEN payment_status = 'Paid' THEN total_amount ELSE 0 END), 0) as revenue
       FROM bookings
       GROUP BY substr(created_at, 1, 7)
       ORDER BY month ASC
       LIMIT 12`
    )
    .all() as Array<{ month: string; bookings_count: number; revenue: number }>;

  const weeklyBookings = db
    .prepare(
      `SELECT substr(created_at, 1, 10) as day,
              COUNT(*) as bookings_count,
              COALESCE(SUM(CASE WHEN payment_status = 'Paid' THEN total_amount ELSE 0 END), 0) as revenue
       FROM bookings
       WHERE substr(created_at, 1, 10) >= date('now', '-6 days')
       GROUP BY substr(created_at, 1, 10)
       ORDER BY day ASC`
    )
    .all() as Array<{ day: string; bookings_count: number; revenue: number }>;

  const categoryPopularity = db
    .prepare(
      `SELECT rc.id, rc.name,
              COUNT(b.id) as bookings_count,
              COALESCE(SUM(CASE WHEN b.payment_status = 'Paid' THEN b.total_amount ELSE 0 END), 0) as revenue
       FROM room_categories rc
       LEFT JOIN bookings b ON b.category_id = rc.id AND b.booking_status != 'Cancelled'
         ${filterStart && filterEnd ? 'AND substr(b.created_at, 1, 10) >= ? AND substr(b.created_at, 1, 10) <= ?' : ''}
       GROUP BY rc.id, rc.name
       ORDER BY bookings_count DESC, rc.sort_order ASC`
    )
    .all(...dateParams) as Array<{ id: string; name: string; bookings_count: number; revenue: number }>;

  const categoryOccupancy = db
    .prepare(
      `SELECT rc.id, rc.name,
              COUNT(r.id) as total_rooms,
              SUM(CASE WHEN r.status IN ('Under Maintenance', 'Out of Service') THEN 1 ELSE 0 END) as maintenance_rooms,
              SUM(CASE WHEN r.status NOT IN ('Under Maintenance', 'Out of Service') THEN 1 ELSE 0 END) as sellable_rooms,
              SUM(CASE WHEN r.status IN ('Occupied', 'Booked') THEN 1 ELSE 0 END) as active_rooms,
              SUM(CASE WHEN r.status = 'Available' THEN 1 ELSE 0 END) as available_rooms
       FROM room_categories rc
       LEFT JOIN rooms r ON r.category_id = rc.id
       GROUP BY rc.id, rc.name
       ORDER BY rc.sort_order ASC`
    )
    .all() as Array<{
      id: string;
      name: string;
      total_rooms: number;
      maintenance_rooms: number;
      sellable_rooms: number;
      active_rooms: number;
      available_rooms: number;
    }>;

  const paymentStats = db
    .prepare(
      `SELECT method, status, COUNT(*) as count, COALESCE(SUM(amount), 0) as amount
       FROM payments
       GROUP BY method, status`
    )
    .all() as Array<{ method: string; status: string; count: number; amount: number }>;

  const repeatCustomers = (
    db
      .prepare(
        `SELECT COUNT(*) as c FROM (
          SELECT customer_id FROM bookings WHERE booking_status != 'Cancelled' GROUP BY customer_id HAVING COUNT(*) > 1
        )`
      )
      .get() as { c: number }
  ).c;

  res.json({
    overview: {
      totalBookings,
      totalRevenue,
      dailyRevenue,
      weeklyRevenue,
      monthlyRevenueTotal,
      yearlyRevenue,
      successfulPaymentsCount: paymentSummaryRow.paid_count || 0,
      pendingPaymentsCount: paymentSummaryRow.pending_count || 0,
      pendingPaymentsAmount: paymentSummaryRow.pending_amount || 0,
      totalRefunds: refundsAndDiscountsRow.total_refunds || 0,
      totalCouponDiscounts: refundsAndDiscountsRow.total_discounts || 0,
      todaysBookings,
      upcomingBookings,
      completedBookings,
      cancelledBookings,
      totalCustomers,
      newCustomersThisMonth,
      repeatCustomers,
      totalRooms,
      sellableInventory,
      availableRooms,
      occupiedRooms,
      bookedRooms,
      maintenanceRooms,
      todayOccupancyRate,
      weeklyOccupancyRate,
      monthlyOccupancyRate,
      yearlyOccupancyRate,
      averageRating: avgRatingRow.avg !== null ? Number(avgRatingRow.avg.toFixed(2)) : null,
      reviewCount: avgRatingRow.cnt,
    },
    charts: {
      monthlyRevenue,
      weeklyBookings,
      categoryPopularity,
      categoryOccupancy: categoryOccupancy.map((c) => ({
        ...c,
        occupancyRate: c.sellable_rooms > 0 ? Math.round((c.active_rooms / c.sellable_rooms) * 100) : 0,
      })),
      paymentStats,
    },
    integrations: {
      status: getPublicIntegrationStatus(),
      dynamodb: getDynamoDbDeploymentBlueprint(),
      cognito: getCognitoConfiguration(),
    },
  });
});

adminRouter.get('/categories', (_req, res) => {
  res.json({ categories: listRoomCategoriesWithStats({ includeInactive: true }) });
});

adminRouter.post('/categories', (req: AuthenticatedRequest, res) => {
  const admin = req.user!;
  const name = String(req.body?.name || '').trim();
  const tagline = String(req.body?.tagline || '').trim();
  const description = String(req.body?.description || '').trim();
  const pricePerNight = Number(req.body?.pricePerNight || 0);
  const maxAdults = Math.max(1, Number(req.body?.maxAdults || 2));
  const maxChildren = Math.max(0, Number(req.body?.maxChildren || 1));
  const maxOccupancy = Math.max(1, Number(req.body?.maxOccupancy || maxAdults + maxChildren));
  const sizeSqft = Math.max(150, Number(req.body?.sizeSqft || 450));
  const bedType = String(req.body?.bedType || 'King Bed').trim();
  const amenities = Array.isArray(req.body?.amenities)
    ? req.body.amenities.map((a: unknown) => String(a).trim()).filter(Boolean)
    : [];
  const imageUrl = String(req.body?.imageUrl || '/src/assets/images/room_deluxe_1797315938698.jpg').trim();

  if (name.length < 3 || description.length < 10 || pricePerNight <= 0) {
    res.status(400).json({ error: 'Name, description, and positive nightly rate are required.' });
    return;
  }

  const slug = `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString().slice(-4)}`;
  const id = newId('cat');
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO room_categories (
      id, slug, name, tagline, description, price_per_night,
      max_adults, max_children, max_occupancy, size_sqft, bed_type,
      amenities_json, image_url, gallery_json, is_active, sort_order, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 99, ?, ?)
  `).run(
    id,
    slug,
    name,
    tagline || 'Curated luxury accommodation',
    description,
    pricePerNight,
    maxAdults,
    maxChildren,
    maxOccupancy,
    sizeSqft,
    bedType,
    JSON.stringify(amenities),
    imageUrl,
    JSON.stringify([imageUrl]),
    now,
    now
  );

  recordAuditLog({
    actorId: admin.id,
    actorEmail: admin.email,
    actorRole: 'ADMIN',
    action: 'ADMIN_CATEGORY_CREATED',
    resourceType: 'ROOM_CATEGORY',
    resourceId: id,
    outcome: 'SUCCESS',
    req,
    details: { name, pricePerNight },
  });

  res.status(201).json({ id, message: 'Room category created.' });
});

adminRouter.put('/categories/:id', (req: AuthenticatedRequest, res) => {
  const admin = req.user!;
  const id = req.params.id;
  const existing = db.prepare('SELECT * FROM room_categories WHERE id = ?').get(id) as any;
  if (!existing) {
    res.status(404).json({ error: 'Room category not found.' });
    return;
  }

  const name = String(req.body?.name ?? existing.name).trim();
  const tagline = String(req.body?.tagline ?? existing.tagline).trim();
  const description = String(req.body?.description ?? existing.description).trim();
  const pricePerNight = Number(req.body?.pricePerNight ?? existing.price_per_night);
  const maxAdults = Math.max(1, Number(req.body?.maxAdults ?? existing.max_adults));
  const maxChildren = Math.max(0, Number(req.body?.maxChildren ?? existing.max_children));
  const maxOccupancy = Math.max(1, Number(req.body?.maxOccupancy ?? existing.max_occupancy));
  const sizeSqft = Math.max(100, Number(req.body?.sizeSqft ?? existing.size_sqft));
  const bedType = String(req.body?.bedType ?? existing.bed_type).trim();
  const amenities = Array.isArray(req.body?.amenities)
    ? req.body.amenities.map((a: unknown) => String(a).trim()).filter(Boolean)
    : JSON.parse(existing.amenities_json);
  const imageUrl = String(req.body?.imageUrl ?? existing.image_url).trim();
  const isActive = req.body?.isActive === undefined ? existing.is_active : req.body.isActive ? 1 : 0;

  const now = new Date().toISOString();
  db.prepare(`
    UPDATE room_categories
    SET name = ?, tagline = ?, description = ?, price_per_night = ?,
        max_adults = ?, max_children = ?, max_occupancy = ?, size_sqft = ?,
        bed_type = ?, amenities_json = ?, image_url = ?, gallery_json = ?,
        is_active = ?, updated_at = ?
    WHERE id = ?
  `).run(
    name,
    tagline,
    description,
    pricePerNight,
    maxAdults,
    maxChildren,
    maxOccupancy,
    sizeSqft,
    bedType,
    JSON.stringify(amenities),
    imageUrl,
    JSON.stringify([imageUrl]),
    isActive,
    now,
    id
  );

  recordAuditLog({
    actorId: admin.id,
    actorEmail: admin.email,
    actorRole: 'ADMIN',
    action: 'ADMIN_CATEGORY_UPDATED',
    resourceType: 'ROOM_CATEGORY',
    resourceId: id,
    outcome: 'SUCCESS',
    req,
    details: { name, pricePerNight, isActive },
  });

  res.json({ message: 'Room category updated.' });
});

adminRouter.post('/upload-room-image', upload.single('image'), async (req: AuthenticatedRequest, res) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'Please select an image file (JPEG, PNG, or WebP).' });
      return;
    }
    const stored = await storeRoomImage(req.file);
    recordAuditLog({
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      actorRole: 'ADMIN',
      action: 'ADMIN_IMAGE_UPLOADED',
      resourceType: 'MEDIA',
      outcome: 'SUCCESS',
      req,
      details: { provider: stored.provider, url: stored.url },
    });
    res.status(201).json(stored);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Image upload failed.' });
  }
});

adminRouter.get('/rooms', (_req, res) => {
  const rows = db
    .prepare(
      `SELECT r.*, rc.name as category_name
       FROM rooms r
       JOIN room_categories rc ON rc.id = r.category_id
       ORDER BY r.room_number ASC`
    )
    .all() as any[];

  res.json({
    rooms: rows.map((r) => ({
      id: r.id,
      roomNumber: r.room_number,
      categoryId: r.category_id,
      categoryName: r.category_name,
      floor: r.floor,
      status: r.status,
      housekeepingStatus: r.housekeeping_status || 'Ready',
      housekeepingUpdatedAt: r.housekeeping_updated_at || null,
      notes: r.notes,
      updatedAt: r.updated_at,
    })),
  });
});

adminRouter.post('/rooms', (req: AuthenticatedRequest, res) => {
  const admin = req.user!;
  const roomNumber = String(req.body?.roomNumber || '').trim();
  const categoryId = String(req.body?.categoryId || '').trim();
  const floor = Math.max(1, Number(req.body?.floor || 1));

  if (!roomNumber || !categoryId) {
    res.status(400).json({ error: 'Room number and category are required.' });
    return;
  }

  const existing = db.prepare('SELECT id FROM rooms WHERE room_number = ?').get(roomNumber);
  if (existing) {
    res.status(409).json({ error: `Room ${roomNumber} already exists.` });
    return;
  }

  const id = newId('rm');
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO rooms (id, room_number, category_id, floor, status, notes, updated_at)
    VALUES (?, ?, ?, ?, 'Available', '', ?)
  `).run(id, roomNumber, categoryId, floor, now);

  recordAuditLog({
    actorId: admin.id,
    actorEmail: admin.email,
    actorRole: 'ADMIN',
    action: 'ADMIN_PHYSICAL_ROOM_ADDED',
    resourceType: 'ROOM',
    resourceId: id,
    outcome: 'SUCCESS',
    req,
    details: { roomNumber, categoryId, floor },
  });

  res.status(201).json({ id, roomNumber, message: 'Physical room added to inventory.' });
});

adminRouter.get('/rooms/:id/history', (req, res) => {
  const roomId = req.params.id;
  const bookings = db
    .prepare(
      `SELECT b.id, b.booking_code, b.guest_name, b.check_in_date, b.check_out_date,
              b.booking_status, b.payment_status, bra.allocated_at
       FROM booking_room_allocations bra
       JOIN bookings b ON b.id = bra.booking_id
       WHERE bra.room_id = ?
       ORDER BY b.check_in_date DESC`
    )
    .all(roomId);

  const maintenance = db
    .prepare('SELECT * FROM maintenance_records WHERE room_id = ? ORDER BY created_at DESC')
    .all(roomId);

  res.json({ bookings, maintenance });
});

adminRouter.get('/staff', (_req, res) => {
  const staff = db
    .prepare(
      `SELECT id, email, full_name, phone, role, email_verified, is_active,
              must_change_password, designation, created_at, updated_at, last_login_at
       FROM users
       WHERE role = 'STAFF'
       ORDER BY created_at DESC`
    )
    .all() as any[];

  res.json({
    staff: staff.map((s) => ({
      id: s.id,
      email: s.email,
      fullName: s.full_name,
      phone: s.phone,
      role: s.role,
      isActive: s.is_active === 1,
      mustChangePassword: s.must_change_password === 1,
      designation: s.designation || 'Hotel Staff',
      createdAt: s.created_at,
      lastLoginAt: s.last_login_at,
    })),
  });
});

adminRouter.post('/staff', (req: AuthenticatedRequest, res) => {
  const admin = req.user!;
  const fullName = String(req.body?.fullName || '').trim();
  const email = String(req.body?.email || '').trim().toLowerCase();
  const phone = String(req.body?.phone || '').trim();
  const designation = String(req.body?.designation || 'Hotel Staff').trim() || 'Hotel Staff';
  const password = String(req.body?.password ?? req.body?.temporaryPassword ?? '').trim();

  if (fullName.length < 2 || !email.includes('@') || (phone && phone.length < 7)) {
    res.status(400).json({ error: 'Staff full name and a valid email address are required.' });
    return;
  }
  if (email === env.adminEmail) {
    res.status(409).json({ error: 'Cannot assign the property owner email to a staff account.' });
    return;
  }
  if (password.length < 8) {
    res.status(400).json({ error: 'Staff password must be at least 8 characters.' });
    return;
  }

  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (existing) {
    res.status(409).json({ error: 'An account with this email address already exists.' });
    return;
  }

  const id = newId('stf');
  const now = new Date().toISOString();
  const hash = hashPassword(password);

  db.prepare(`
    INSERT INTO users (
      id, email, full_name, phone, role, password_hash,
      email_verified, is_active, must_change_password, designation,
      token_version, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, 'STAFF', ?, 1, 1, 0, ?, 1, ?, ?, ?)
  `).run(id, email, fullName, phone, hash, designation, admin.id, now, now);

  recordAuditLog({
    actorId: admin.id,
    actorEmail: admin.email,
    actorRole: 'ADMIN',
    action: 'ADMIN_STAFF_CREATED',
    resourceType: 'STAFF_ACCOUNT',
    resourceId: id,
    outcome: 'SUCCESS',
    req,
    details: { staffEmail: email, designation },
  });

  res.status(201).json({
    staff: {
      id,
      email,
      fullName,
      phone,
      designation,
      role: 'STAFF',
      isActive: true,
      mustChangePassword: false,
      createdAt: now,
    },
    message: 'Staff account created and activated. The staff member can log in immediately using this email and password.',
  });
});

adminRouter.patch('/staff/:id', (req: AuthenticatedRequest, res) => {
  const admin = req.user!;
  const staffId = req.params.id;
  const staff = db.prepare("SELECT * FROM users WHERE id = ? AND role = 'STAFF'").get(staffId) as any;
  if (!staff) {
    res.status(404).json({ error: 'Staff account not found.' });
    return;
  }

  const fullName = String(req.body?.fullName ?? staff.full_name).trim();
  const email = String(req.body?.email ?? staff.email).trim().toLowerCase();
  const phone = String(req.body?.phone ?? staff.phone ?? '').trim();
  const designation = String(req.body?.designation ?? staff.designation ?? 'Hotel Staff').trim() || 'Hotel Staff';

  if (fullName.length < 2 || !email.includes('@') || (phone && phone.length < 7)) {
    res.status(400).json({ error: 'Valid full name and email address are required.' });
    return;
  }
  if (email === env.adminEmail) {
    res.status(409).json({ error: 'Cannot assign the property owner email to a staff account.' });
    return;
  }

  const conflict = db.prepare('SELECT id FROM users WHERE email = ? AND id != ?').get(email, staffId);
  if (conflict) {
    res.status(409).json({ error: 'Another account already uses that email address.' });
    return;
  }

  const now = new Date().toISOString();
  const emailChanged = email !== staff.email;
  db.prepare(
    `UPDATE users
     SET full_name = ?, email = ?, phone = ?, designation = ?,
         must_change_password = 0, token_version = token_version + ?, updated_at = ?
     WHERE id = ? AND role = 'STAFF'`
  ).run(fullName, email, phone, designation, emailChanged ? 1 : 0, now, staffId);

  recordAuditLog({
    actorId: admin.id,
    actorEmail: admin.email,
    actorRole: 'ADMIN',
    action: 'ADMIN_STAFF_UPDATED',
    resourceType: 'STAFF_ACCOUNT',
    resourceId: staffId,
    outcome: 'SUCCESS',
    req,
    details: { staffEmail: email, designation, fullName },
  });

  res.json({
    staff: {
      id: staffId,
      email,
      fullName,
      phone,
      designation,
      role: 'STAFF',
      isActive: staff.is_active === 1,
      mustChangePassword: false,
      createdAt: staff.created_at,
      lastLoginAt: staff.last_login_at,
    },
    message: 'Staff details updated.',
  });
});

adminRouter.patch('/staff/:id/status', (req: AuthenticatedRequest, res) => {
  const admin = req.user!;
  const staffId = req.params.id;
  const isActive = Boolean(req.body?.isActive);

  const staff = db.prepare("SELECT * FROM users WHERE id = ? AND role = 'STAFF'").get(staffId) as any;
  if (!staff) {
    res.status(404).json({ error: 'Staff account not found.' });
    return;
  }

  const now = new Date().toISOString();
  db.prepare(
    'UPDATE users SET is_active = ?, token_version = token_version + 1, updated_at = ? WHERE id = ?'
  ).run(isActive ? 1 : 0, now, staffId);

  recordAuditLog({
    actorId: admin.id,
    actorEmail: admin.email,
    actorRole: 'ADMIN',
    action: isActive ? 'ADMIN_STAFF_ACTIVATED' : 'ADMIN_STAFF_REVOKED',
    resourceType: 'STAFF_ACCOUNT',
    resourceId: staffId,
    outcome: 'SUCCESS',
    req,
    details: { staffEmail: staff.email },
  });

  res.json({ ok: true, isActive, message: isActive ? 'Staff account activated.' : 'Staff account deactivated.' });
});

function handleAdminStaffPasswordUpdate(req: AuthenticatedRequest, res: express.Response) {
  const admin = req.user!;
  const staffId = req.params.id;
  const newPassword = String(
    req.body?.password ?? req.body?.newPassword ?? req.body?.temporaryPassword ?? ''
  ).trim();

  if (newPassword.length < 8) {
    res.status(400).json({ error: 'Password must be at least 8 characters.' });
    return;
  }

  const staff = db.prepare("SELECT * FROM users WHERE id = ? AND role = 'STAFF'").get(staffId) as any;
  if (!staff) {
    res.status(404).json({ error: 'Staff account not found.' });
    return;
  }

  const now = new Date().toISOString();
  const hash = hashPassword(newPassword);
  db.prepare(
    'UPDATE users SET password_hash = ?, must_change_password = 0, token_version = token_version + 1, updated_at = ? WHERE id = ?'
  ).run(hash, now, staffId);

  recordAuditLog({
    actorId: admin.id,
    actorEmail: admin.email,
    actorRole: 'ADMIN',
    action: 'ADMIN_STAFF_PASSWORD_CHANGED',
    resourceType: 'STAFF_ACCOUNT',
    resourceId: staffId,
    outcome: 'SUCCESS',
    req,
    details: { staffEmail: staff.email },
  });

  res.json({
    ok: true,
    message: 'Staff password updated successfully. The new password is active immediately.',
  });
}

adminRouter.patch('/staff/:id/password', handleAdminStaffPasswordUpdate);
adminRouter.post('/staff/:id/reset-password', handleAdminStaffPasswordUpdate);

adminRouter.delete('/staff/:id', (req: AuthenticatedRequest, res) => {
  const admin = req.user!;
  const staffId = req.params.id;
  const staff = db.prepare("SELECT * FROM users WHERE id = ? AND role = 'STAFF'").get(staffId) as any;
  if (!staff) {
    res.status(404).json({ error: 'Staff account not found.' });
    return;
  }

  db.prepare("DELETE FROM users WHERE id = ? AND role = 'STAFF'").run(staffId);

  recordAuditLog({
    actorId: admin.id,
    actorEmail: admin.email,
    actorRole: 'ADMIN',
    action: 'ADMIN_STAFF_DELETED',
    resourceType: 'STAFF_ACCOUNT',
    resourceId: staffId,
    outcome: 'SUCCESS',
    req,
    details: { staffEmail: staff.email, fullName: staff.full_name },
  });

  res.json({ ok: true, message: `Staff account for ${staff.full_name} permanently deleted.` });
});

adminRouter.get('/security-logs', (req, res) => {
  const outcomeFilter = String(req.query.outcome || '').trim();
  const where = outcomeFilter ? 'WHERE outcome = ?' : '';
  const params = outcomeFilter ? [outcomeFilter] : [];

  const logs = db
    .prepare(`SELECT * FROM audit_logs ${where} ORDER BY created_at DESC LIMIT 150`)
    .all(...params) as any[];

  const failedLogins = (
    db
      .prepare("SELECT COUNT(*) as c FROM audit_logs WHERE action LIKE '%LOGIN_FAILED%'")
      .get() as { c: number }
  ).c;
  const unauthorizedAttempts = (
    db
      .prepare("SELECT COUNT(*) as c FROM audit_logs WHERE outcome = 'DENIED'")
      .get() as { c: number }
  ).c;
  const activeStaffCount = (
    db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'STAFF' AND is_active = 1").get() as {
      c: number;
    }
  ).c;

  res.json({
    summary: {
      failedLogins,
      unauthorizedAttempts,
      activeStaffCount,
    },
    logs: logs.map((l) => ({
      id: l.id,
      actorId: l.actor_id,
      actorEmail: l.actor_email,
      actorRole: l.actor_role,
      action: l.action,
      resourceType: l.resource_type,
      resourceId: l.resource_id,
      outcome: l.outcome,
      ipAddress: l.ip_address,
      details: JSON.parse(l.details_json || '{}'),
      createdAt: l.created_at,
    })),
  });
});

adminRouter.get('/emails', (_req, res) => {
  const emails = db
    .prepare(
      `SELECT id, recipient_email, booking_id, subject, email_type, delivery_provider, delivery_status, error_message, created_at
       FROM email_outbox
       ORDER BY created_at DESC
       LIMIT 60`
    )
    .all() as any[];

  res.json({
    emails: emails.map((e) => ({
      id: e.id,
      recipientEmail: e.recipient_email,
      bookingId: e.booking_id,
      subject: e.subject,
      emailType: e.email_type,
      deliveryProvider: e.delivery_provider,
      deliveryStatus: e.delivery_status,
      errorMessage: e.error_message,
      createdAt: e.created_at,
    })),
  });
});

// ==================== ADMIN BOOKINGS, CUSTOMERS, PAYMENTS, REVIEWS, SETTINGS ====================

adminRouter.get('/bookings', (req, res) => {
  const status = String(req.query.status || '').trim();
  const search = String(req.query.q || '').trim().toLowerCase();

  let sql = `
    SELECT b.*,
           rc.name as category_name,
           rc.image_url as category_image_url,
           (SELECT COUNT(*) FROM reviews rv WHERE rv.booking_id = b.id) as has_review
    FROM bookings b
    JOIN room_categories rc ON rc.id = b.category_id
  `;
  const conditions: string[] = [];
  const params: any[] = [];

  if (status && status !== 'ALL') {
    conditions.push('b.booking_status = ?');
    params.push(status);
  }
  if (search) {
    conditions.push('(LOWER(b.booking_code) LIKE ? OR LOWER(b.guest_name) LIKE ? OR LOWER(b.guest_email) LIKE ? OR LOWER(COALESCE(b.coupon_code, \'\')) LIKE ?)');
    params.push(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`);
  }
  if (conditions.length > 0) {
    sql += ` WHERE ${conditions.join(' AND ')}`;
  }
  sql += ' ORDER BY b.created_at DESC LIMIT 300';

  const rows = db.prepare(sql).all(...params) as RawBookingRow[];
  res.json({ bookings: rows.map(mapBookingForStaff) });
});

adminRouter.get('/customers', (_req, res) => {
  const rows = db
    .prepare(
      `SELECT u.id, u.email, u.full_name, u.phone, u.email_verified, u.is_active, u.created_at, u.last_login_at,
              COUNT(b.id) as total_bookings,
              SUM(CASE WHEN b.booking_status IN ('Confirmed', 'Checked In', 'Completed') THEN 1 ELSE 0 END) as active_or_completed_bookings,
              COALESCE(SUM(CASE
                WHEN b.payment_status = 'Paid' THEN b.total_amount
                WHEN b.payment_status = 'Partially Refunded' THEN MAX(0, b.total_amount - COALESCE(b.refund_amount, 0))
                ELSE 0
              END), 0) as total_spent,
              COALESCE(SUM(CASE WHEN b.payment_status = 'Paid' THEN COALESCE(b.discount_amount, 0) ELSE 0 END), 0) as total_coupon_savings,
              MAX(b.created_at) as last_booking_at
       FROM users u
       LEFT JOIN bookings b ON b.customer_id = u.id
       WHERE u.role = 'CUSTOMER'
       GROUP BY u.id
       ORDER BY total_spent DESC, u.created_at DESC`
    )
    .all() as any[];

  res.json({
    customers: rows.map((c) => ({
      id: c.id,
      email: c.email,
      fullName: c.full_name,
      phone: c.phone,
      emailVerified: c.email_verified === 1,
      isActive: c.is_active === 1,
      createdAt: c.created_at,
      lastLoginAt: c.last_login_at,
      totalBookings: c.total_bookings || 0,
      completedOrConfirmedBookings: c.active_or_completed_bookings || 0,
      totalSpent: c.total_spent || 0,
      totalCouponSavings: c.total_coupon_savings || 0,
      lastBookingAt: c.last_booking_at,
    })),
  });
});

adminRouter.get('/payments', (_req, res) => {
  const rows = db
    .prepare(
      `SELECT p.*,
              b.booking_code, b.guest_name, b.guest_email, b.coupon_code,
              b.original_amount, b.discount_amount, b.refund_amount, b.booking_status,
              rc.name as category_name
       FROM payments p
       JOIN bookings b ON b.id = p.booking_id
       JOIN room_categories rc ON rc.id = b.category_id
       ORDER BY p.created_at DESC
       LIMIT 300`
    )
    .all() as any[];

  const summaryRow = db
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN payment_status = 'Paid' THEN total_amount ELSE 0 END), 0) as gross_collected,
              COALESCE(SUM(COALESCE(refund_amount, 0)), 0) as total_refunded,
              COALESCE(SUM(CASE WHEN payment_status = 'Paid' THEN COALESCE(discount_amount, 0) ELSE 0 END), 0) as total_discounts_given
       FROM bookings`
    )
    .get() as { gross_collected: number; total_refunded: number; total_discounts_given: number };

  res.json({
    summary: {
      grossCollected: summaryRow.gross_collected || 0,
      totalRefunded: summaryRow.total_refunded || 0,
      netRevenue: Math.max(0, (summaryRow.gross_collected || 0) - (summaryRow.total_refunded || 0)),
      totalDiscountsGiven: summaryRow.total_discounts_given || 0,
    },
    payments: rows.map((p) => ({
      id: p.id,
      bookingId: p.booking_id,
      bookingCode: p.booking_code,
      categoryName: p.category_name,
      guestName: p.guest_name,
      guestEmail: p.guest_email,
      couponCode: p.coupon_code || null,
      originalAmount: p.original_amount,
      discountAmount: p.discount_amount || 0,
      refundAmount: p.refund_amount || 0,
      bookingStatus: p.booking_status,
      gateway: p.gateway,
      gatewayOrderId: p.gateway_order_id,
      gatewayPaymentId: p.gateway_payment_id,
      method: p.method,
      amount: p.amount,
      currency: p.currency,
      status: p.status,
      failureReason: p.failure_reason,
      verifiedVia: p.verified_via,
      createdAt: p.created_at,
      updatedAt: p.updated_at,
    })),
  });
});

adminRouter.get('/reviews', (_req, res) => {
  const rows = db
    .prepare(
      `SELECT r.*, rc.name as category_name, u.full_name as customer_name, u.email as customer_email, b.booking_code
       FROM reviews r
       JOIN room_categories rc ON rc.id = r.category_id
       JOIN users u ON u.id = r.customer_id
       JOIN bookings b ON b.id = r.booking_id
       ORDER BY r.created_at DESC`
    )
    .all() as any[];

  res.json({
    reviews: rows.map((r) => ({
      id: r.id,
      bookingId: r.booking_id,
      bookingCode: r.booking_code,
      categoryId: r.category_id,
      categoryName: r.category_name,
      customerName: r.customer_name,
      customerEmail: r.customer_email,
      rating: r.rating,
      title: r.title,
      comment: r.comment,
      photoUrls: (() => {
        try {
          return JSON.parse(r.photo_urls_json || '[]');
        } catch {
          return [];
        }
      })(),
      moderationStatus: r.moderation_status || 'Approved',
      adminResponse: r.admin_response || null,
      respondedAt: r.responded_at || null,
      createdAt: r.created_at,
    })),
  });
});

adminRouter.patch('/reviews/:id', (req: AuthenticatedRequest, res) => {
  const admin = req.user!;
  const reviewId = req.params.id;
  const existing = db.prepare('SELECT * FROM reviews WHERE id = ?').get(reviewId) as any;
  if (!existing) {
    res.status(404).json({ error: 'Review not found.' });
    return;
  }

  const moderationStatus = req.body?.moderationStatus
    ? req.body.moderationStatus === 'Hidden'
      ? 'Hidden'
      : 'Approved'
    : existing.moderation_status || 'Approved';
  const adminResponse =
    req.body?.adminResponse !== undefined ? String(req.body.adminResponse).trim().slice(0, 800) : existing.admin_response;

  const now = new Date().toISOString();
  const hasNewResponse = req.body?.adminResponse !== undefined && Boolean(adminResponse);

  db.prepare(
    `UPDATE reviews
     SET moderation_status = ?, admin_response = ?,
         responded_by = CASE WHEN ? THEN ? ELSE responded_by END,
         responded_at = CASE WHEN ? THEN ? ELSE responded_at END,
         updated_at = ?
     WHERE id = ?`
  ).run(
    moderationStatus,
    adminResponse || null,
    hasNewResponse ? 1 : 0,
    admin.id,
    hasNewResponse ? 1 : 0,
    now,
    now,
    reviewId
  );

  if (hasNewResponse) {
    createNotification({
      recipientUserId: existing.customer_id,
      recipientRole: 'CUSTOMER',
      title: 'Hotel Responded to Your Review',
      message: `Blissful Abodes responded to your review "${existing.title}".`,
      category: 'REVIEW',
      linkTab: 'bookings',
      relatedId: existing.booking_id,
    });
  }

  recordAuditLog({
    actorId: admin.id,
    actorEmail: admin.email,
    actorRole: 'ADMIN',
    action: 'ADMIN_REVIEW_MODERATED',
    resourceType: 'REVIEW',
    resourceId: reviewId,
    outcome: 'SUCCESS',
    req,
    details: { moderationStatus, hasResponse: Boolean(adminResponse) },
  });

  res.json({ ok: true, message: 'Review moderation & response updated.' });
});

adminRouter.delete('/reviews/:id', (req: AuthenticatedRequest, res) => {
  const admin = req.user!;
  const reviewId = req.params.id;
  const existing = db.prepare('SELECT id, booking_id FROM reviews WHERE id = ?').get(reviewId) as any;
  if (!existing) {
    res.status(404).json({ error: 'Review not found.' });
    return;
  }

  db.prepare('DELETE FROM reviews WHERE id = ?').run(reviewId);
  recordAuditLog({
    actorId: admin.id,
    actorEmail: admin.email,
    actorRole: 'ADMIN',
    action: 'ADMIN_REVIEW_REMOVED',
    resourceType: 'REVIEW',
    resourceId: reviewId,
    outcome: 'SUCCESS',
    req,
    details: { bookingId: existing.booking_id },
  });
  res.json({ ok: true, message: 'Review removed.' });
});

function readHotelSettings() {
  const row = db.prepare("SELECT value FROM system_config WHERE key = 'hotel_settings'").get() as
    | { value: string }
    | undefined;
  let saved: Record<string, string> = {};
  if (row) {
    try {
      saved = JSON.parse(row.value);
    } catch {
      saved = {};
    }
  }
  const biz = getHotelBusinessConfig();
  return {
    hotelName: saved.hotelName || 'Blissful Abodes',
    businessName: biz.businessName,
    businessGstin: biz.businessGstin,
    tagline: saved.tagline || 'A Sanctuary of Quiet Opulence',
    contactEmail: saved.contactEmail || env.hotelContactEmail,
    contactPhone: saved.contactPhone || env.hotelContactPhone,
    address: saved.address || env.hotelAddress,
    checkInTime: saved.checkInTime || '14:00',
    checkOutTime: saved.checkOutTime || '11:00',
    cancellationFullRefundHours: biz.cancellationFullRefundHours,
    cancellationPartialRefundHours: biz.cancellationPartialRefundHours,
    cancellationPartialRefundPercent: biz.cancellationPartialRefundPercent,
    cancellationPolicy:
      saved.cancellationPolicy ||
      `${biz.cancellationFullRefundHours}+ hours before check-in: 100% refund; ${biz.cancellationPartialRefundHours}–${biz.cancellationFullRefundHours} hours: ${biz.cancellationPartialRefundPercent}% refund; under ${biz.cancellationPartialRefundHours} hours: non-refundable.`,
  };
}

adminRouter.get('/settings', (_req, res) => {
  res.json({
    settings: readHotelSettings(),
    integrations: {
      status: getPublicIntegrationStatus(),
      dynamodb: getDynamoDbDeploymentBlueprint(),
      cognito: getCognitoConfiguration(),
    },
  });
});

adminRouter.patch('/settings', (req: AuthenticatedRequest, res) => {
  const admin = req.user!;
  const current = readHotelSettings();
  const next = {
    hotelName: String(req.body?.hotelName ?? current.hotelName).trim() || current.hotelName,
    tagline: String(req.body?.tagline ?? current.tagline).trim() || current.tagline,
    contactEmail: String(req.body?.contactEmail ?? current.contactEmail).trim() || current.contactEmail,
    contactPhone: String(req.body?.contactPhone ?? current.contactPhone).trim() || current.contactPhone,
    address: String(req.body?.address ?? current.address).trim() || current.address,
    checkInTime: String(req.body?.checkInTime ?? current.checkInTime).trim() || current.checkInTime,
    checkOutTime: String(req.body?.checkOutTime ?? current.checkOutTime).trim() || current.checkOutTime,
    cancellationPolicy:
      String(req.body?.cancellationPolicy ?? current.cancellationPolicy).trim() || current.cancellationPolicy,
  };

  const businessName = String(req.body?.businessName ?? current.businessName).trim() || current.businessName;
  const businessGstin = String(req.body?.businessGstin ?? current.businessGstin).trim().toUpperCase();
  const fullHours = Math.max(0, Number(req.body?.cancellationFullRefundHours ?? current.cancellationFullRefundHours));
  const partialHours = Math.max(
    0,
    Math.min(fullHours, Number(req.body?.cancellationPartialRefundHours ?? current.cancellationPartialRefundHours))
  );
  const partialPercent = Math.min(
    100,
    Math.max(0, Number(req.body?.cancellationPartialRefundPercent ?? current.cancellationPartialRefundPercent))
  );

  const now = new Date().toISOString();
  const upsertConfig = db.prepare(
    `INSERT INTO system_config (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  );

  db.transaction(() => {
    upsertConfig.run('hotel_settings', JSON.stringify(next), now);
    upsertConfig.run('business_name', businessName, now);
    upsertConfig.run('business_gstin', businessGstin, now);
    upsertConfig.run('cancellation_full_refund_hours', String(fullHours), now);
    upsertConfig.run('cancellation_partial_refund_hours', String(partialHours), now);
    upsertConfig.run('cancellation_partial_refund_percent', String(partialPercent), now);
  }).immediate();

  recordAuditLog({
    actorId: admin.id,
    actorEmail: admin.email,
    actorRole: 'ADMIN',
    action: 'ADMIN_SETTINGS_UPDATED',
    resourceType: 'SYSTEM_CONFIG',
    resourceId: 'hotel_settings',
    outcome: 'SUCCESS',
    req,
    details: { businessName, hasGstin: Boolean(businessGstin), fullHours, partialHours, partialPercent },
  });

  res.json({
    settings: readHotelSettings(),
    message: 'Hotel business, GSTIN, and cancellation policy settings saved.',
  });
});

// ==================== COUPONS & DISCOUNTS MANAGEMENT ====================

function parseCouponPayload(body: any):
  | {
      ok: true;
      data: {
        couponCode: string;
        description: string;
        discountType: 'PERCENTAGE' | 'FIXED';
        discountValue: number;
        maxDiscount: number | null;
        minimumBookingAmount: number;
        startDate: string;
        expiryDate: string;
        usageLimit: number | null;
        usagePerCustomer: number;
        applicableRoomCategories: string[];
        status: 'ACTIVE' | 'INACTIVE' | 'ARCHIVED';
      };
    }
  | { ok: false; error: string } {
  const couponCode = String(body?.couponCode || '')
    .trim()
    .toUpperCase();
  const description = String(body?.description || '').trim();
  const discountType = body?.discountType === 'FIXED' ? 'FIXED' : 'PERCENTAGE';
  const discountValue = Number(body?.discountValue || 0);
  const rawMax = body?.maxDiscount;
  const maxDiscount =
    discountType === 'PERCENTAGE' && rawMax !== null && rawMax !== undefined && rawMax !== ''
      ? Number(rawMax)
      : null;
  const minimumBookingAmount = Math.max(0, Number(body?.minimumBookingAmount || 0));
  const startDate = String(body?.startDate || '').trim();
  const expiryDate = String(body?.expiryDate || '').trim();
  const rawUsageLimit = body?.usageLimit;
  const usageLimit =
    rawUsageLimit !== null && rawUsageLimit !== undefined && rawUsageLimit !== ''
      ? Math.max(1, Math.floor(Number(rawUsageLimit)))
      : null;
  const usagePerCustomer = Math.max(1, Math.floor(Number(body?.usagePerCustomer || 1)));
  const applicableRoomCategories = Array.isArray(body?.applicableRoomCategories)
    ? body.applicableRoomCategories.map((c: unknown) => String(c).trim()).filter(Boolean)
    : [];
  const statusRaw = String(body?.status || 'ACTIVE').toUpperCase();
  const status = statusRaw === 'INACTIVE' ? 'INACTIVE' : statusRaw === 'ARCHIVED' ? 'ARCHIVED' : 'ACTIVE';

  if (!/^[A-Z0-9_-]{3,32}$/.test(couponCode)) {
    return {
      ok: false,
      error: 'Coupon code must be 3–32 uppercase letters, numbers, hyphens, or underscores.',
    };
  }
  if (description.length < 4) {
    return { ok: false, error: 'Please enter a brief description for this coupon.' };
  }
  if (!Number.isFinite(discountValue) || discountValue <= 0) {
    return { ok: false, error: 'Discount value must be greater than zero.' };
  }
  if (discountType === 'PERCENTAGE' && discountValue > 100) {
    return { ok: false, error: 'Percentage discount cannot exceed 100%.' };
  }
  if (maxDiscount !== null && (!Number.isFinite(maxDiscount) || maxDiscount <= 0)) {
    return { ok: false, error: 'Maximum discount cap must be a positive amount.' };
  }
  if (!isValidIsoDate(startDate) || !isValidIsoDate(expiryDate)) {
    return { ok: false, error: 'Valid start and expiry dates (YYYY-MM-DD) are required.' };
  }
  if (expiryDate < startDate) {
    return { ok: false, error: 'Expiry date must be on or after the start date.' };
  }

  return {
    ok: true,
    data: {
      couponCode,
      description,
      discountType,
      discountValue,
      maxDiscount,
      minimumBookingAmount,
      startDate,
      expiryDate,
      usageLimit,
      usagePerCustomer,
      applicableRoomCategories,
      status,
    },
  };
}

adminRouter.get('/coupons', (_req, res) => {
  const rows = db.prepare('SELECT * FROM coupons ORDER BY created_at DESC').all() as RawCouponRow[];
  const redemptions = db
    .prepare(
      `SELECT cr.*, u.full_name as customer_name, u.email as customer_email, b.booking_code
       FROM coupon_redemptions cr
       JOIN users u ON u.id = cr.customer_id
       JOIN bookings b ON b.id = cr.booking_id
       ORDER BY cr.redeemed_at DESC`
    )
    .all() as any[];

  const redByCoupon = new Map<string, any[]>();
  for (const r of redemptions) {
    const list = redByCoupon.get(r.coupon_id) || [];
    list.push({
      id: r.id,
      couponId: r.coupon_id,
      couponCode: r.coupon_code,
      customerId: r.customer_id,
      customerName: r.customer_name,
      customerEmail: r.customer_email,
      bookingId: r.booking_id,
      bookingCode: r.booking_code,
      discountAmount: r.discount_amount,
      redemptionStatus: r.redemption_status,
      redeemedAt: r.redeemed_at,
    });
    redByCoupon.set(r.coupon_id, list);
  }

  let totalRedemptions = 0;
  let totalDiscountGiven = 0;
  let activeCoupons = 0;

  const coupons = rows.map((row) => {
    const dto = mapCouponRow(row);
    const list = redByCoupon.get(dto.id) || [];
    const redeemedItems = list.filter((x) => x.redemptionStatus === 'REDEEMED');
    const couponDiscount = redeemedItems.reduce((acc, x) => acc + Number(x.discountAmount || 0), 0);
    if (dto.status === 'ACTIVE') activeCoupons += 1;
    totalRedemptions += redeemedItems.length;
    totalDiscountGiven += couponDiscount;

    return {
      ...dto,
      totalDiscountGiven: couponDiscount,
      redeemedCount: redeemedItems.length,
      redemptions: list,
    };
  });

  res.json({
    summary: {
      totalCoupons: coupons.length,
      activeCoupons,
      totalRedemptions,
      totalDiscountGiven,
    },
    coupons,
  });
});

adminRouter.post('/coupons', (req: AuthenticatedRequest, res) => {
  const admin = req.user!;
  const parsed = parseCouponPayload(req.body);
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }

  const d = parsed.data;
  const existing = db.prepare('SELECT id FROM coupons WHERE coupon_code = ?').get(d.couponCode);
  if (existing) {
    res.status(409).json({ error: `Coupon code "${d.couponCode}" already exists.` });
    return;
  }

  const id = newId('cpn');
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO coupons (
      id, coupon_code, description, discount_type, discount_value, max_discount,
      minimum_booking_amount, start_date, expiry_date, usage_limit, usage_per_customer,
      applicable_room_categories_json, current_usage, status, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
  `).run(
    id,
    d.couponCode,
    d.description,
    d.discountType,
    d.discountValue,
    d.maxDiscount,
    d.minimumBookingAmount,
    d.startDate,
    d.expiryDate,
    d.usageLimit,
    d.usagePerCustomer,
    JSON.stringify(d.applicableRoomCategories),
    d.status,
    admin.id,
    now,
    now
  );

  recordAuditLog({
    actorId: admin.id,
    actorEmail: admin.email,
    actorRole: 'ADMIN',
    action: 'ADMIN_COUPON_CREATED',
    resourceType: 'COUPON',
    resourceId: id,
    outcome: 'SUCCESS',
    req,
    details: { couponCode: d.couponCode, discountType: d.discountType, discountValue: d.discountValue },
  });

  const created = db.prepare('SELECT * FROM coupons WHERE id = ?').get(id) as RawCouponRow;
  res.status(201).json({
    coupon: mapCouponRow(created),
    message: `Coupon "${d.couponCode}" created.`,
  });
});

adminRouter.put('/coupons/:id', (req: AuthenticatedRequest, res) => {
  const admin = req.user!;
  const couponId = req.params.id;
  const existing = db.prepare('SELECT * FROM coupons WHERE id = ?').get(couponId) as RawCouponRow | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Coupon not found.' });
    return;
  }

  const parsed = parseCouponPayload({
    ...mapCouponRow(existing),
    ...req.body,
  });
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }

  const d = parsed.data;
  const conflict = db
    .prepare('SELECT id FROM coupons WHERE coupon_code = ? AND id != ?')
    .get(d.couponCode, couponId);
  if (conflict) {
    res.status(409).json({ error: `Another coupon already uses code "${d.couponCode}".` });
    return;
  }

  const now = new Date().toISOString();
  db.prepare(`
    UPDATE coupons
    SET coupon_code = ?, description = ?, discount_type = ?, discount_value = ?, max_discount = ?,
        minimum_booking_amount = ?, start_date = ?, expiry_date = ?, usage_limit = ?, usage_per_customer = ?,
        applicable_room_categories_json = ?, status = ?, updated_at = ?
    WHERE id = ?
  `).run(
    d.couponCode,
    d.description,
    d.discountType,
    d.discountValue,
    d.maxDiscount,
    d.minimumBookingAmount,
    d.startDate,
    d.expiryDate,
    d.usageLimit,
    d.usagePerCustomer,
    JSON.stringify(d.applicableRoomCategories),
    d.status,
    now,
    couponId
  );

  recordAuditLog({
    actorId: admin.id,
    actorEmail: admin.email,
    actorRole: 'ADMIN',
    action: 'ADMIN_COUPON_UPDATED',
    resourceType: 'COUPON',
    resourceId: couponId,
    outcome: 'SUCCESS',
    req,
    details: { couponCode: d.couponCode, status: d.status },
  });

  const updated = db.prepare('SELECT * FROM coupons WHERE id = ?').get(couponId) as RawCouponRow;
  res.json({ coupon: mapCouponRow(updated), message: `Coupon "${d.couponCode}" updated.` });
});

adminRouter.patch('/coupons/:id/status', (req: AuthenticatedRequest, res) => {
  const admin = req.user!;
  const couponId = req.params.id;
  const statusRaw = String(req.body?.status || '').toUpperCase();
  if (!['ACTIVE', 'INACTIVE', 'ARCHIVED'].includes(statusRaw)) {
    res.status(400).json({ error: 'Invalid coupon status.' });
    return;
  }

  const existing = db.prepare('SELECT * FROM coupons WHERE id = ?').get(couponId) as RawCouponRow | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Coupon not found.' });
    return;
  }

  const now = new Date().toISOString();
  db.prepare('UPDATE coupons SET status = ?, updated_at = ? WHERE id = ?').run(statusRaw, now, couponId);

  recordAuditLog({
    actorId: admin.id,
    actorEmail: admin.email,
    actorRole: 'ADMIN',
    action: 'ADMIN_COUPON_STATUS_CHANGED',
    resourceType: 'COUPON',
    resourceId: couponId,
    outcome: 'SUCCESS',
    req,
    details: { couponCode: existing.coupon_code, status: statusRaw },
  });

  res.json({ ok: true, status: statusRaw, message: `Coupon ${existing.coupon_code} set to ${statusRaw}.` });
});

adminRouter.delete('/coupons/:id', (req: AuthenticatedRequest, res) => {
  const admin = req.user!;
  const couponId = req.params.id;
  const archiveFallback = req.query.archive === 'true';
  const existing = db.prepare('SELECT * FROM coupons WHERE id = ?').get(couponId) as RawCouponRow | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Coupon not found.' });
    return;
  }

  const redemptionCount = (
    db.prepare('SELECT COUNT(*) as cnt FROM coupon_redemptions WHERE coupon_id = ?').get(couponId) as {
      cnt: number;
    }
  ).cnt;

  if (redemptionCount > 0) {
    if (archiveFallback) {
      db.prepare("UPDATE coupons SET status = 'ARCHIVED', updated_at = ? WHERE id = ?").run(
        new Date().toISOString(),
        couponId
      );
      recordAuditLog({
        actorId: admin.id,
        actorEmail: admin.email,
        actorRole: 'ADMIN',
        action: 'ADMIN_COUPON_ARCHIVED',
        resourceType: 'COUPON',
        resourceId: couponId,
        outcome: 'SUCCESS',
        req,
        details: { couponCode: existing.coupon_code, redemptionCount },
      });
      res.json({ ok: true, archived: true, message: `Coupon "${existing.coupon_code}" archived to preserve redemption history.` });
      return;
    }
    res.status(409).json({
      error: `Coupon "${existing.coupon_code}" has ${redemptionCount} redemption record(s) and cannot be deleted. Deactivate or archive it instead.`,
    });
    return;
  }

  db.prepare('DELETE FROM coupons WHERE id = ?').run(couponId);
  recordAuditLog({
    actorId: admin.id,
    actorEmail: admin.email,
    actorRole: 'ADMIN',
    action: 'ADMIN_COUPON_DELETED',
    resourceType: 'COUPON',
    resourceId: couponId,
    outcome: 'SUCCESS',
    req,
    details: { couponCode: existing.coupon_code },
  });

  res.json({ ok: true, archived: false, message: `Coupon "${existing.coupon_code}" deleted.` });
});

// ==================== ROOM PRICING MANAGEMENT & HISTORY ====================

adminRouter.get('/pricing', (_req, res) => {
  const categories = listRoomCategoriesWithStats({ includeInactive: true }).map((c) => {
    const today = getEffectiveTodayRate(c.id);
    return {
      ...c,
      effectivePriceToday: today.effectivePrice,
      basePricePerNight: today.basePrice,
      activePriceLabel: today.activeLabel || 'Standard Base Tariff',
    };
  });

  res.json({
    categories,
    rules: listPricingRules(),
    history: listPriceHistory(120),
  });
});

adminRouter.post('/pricing/manual', (req: AuthenticatedRequest, res) => {
  const admin = req.user!;
  const categoryId = String(req.body?.categoryId || '').trim();
  const mode = String(req.body?.mode || 'IMMEDIATE').toUpperCase(); // IMMEDIATE | FUTURE_DATE | DATE_RANGE
  const newPriceRaw = req.body?.newPrice !== undefined ? Number(req.body.newPrice) : null;
  const deltaAmount = req.body?.deltaAmount !== undefined ? Number(req.body.deltaAmount) : null;
  const effectiveFrom = String(req.body?.effectiveFrom || getTodayIsoDate()).trim();
  const effectiveUntil = req.body?.effectiveUntil ? String(req.body.effectiveUntil).trim() : null;
  const notes = String(req.body?.notes || '').trim().slice(0, 300);

  const cat = db.prepare('SELECT * FROM room_categories WHERE id = ?').get(categoryId) as any;
  if (!cat) {
    res.status(404).json({ error: 'Room category not found.' });
    return;
  }

  const prevPrice = Number(cat.price_per_night);
  const targetPrice =
    newPriceRaw !== null && Number.isFinite(newPriceRaw)
      ? Math.round(newPriceRaw)
      : deltaAmount !== null && Number.isFinite(deltaAmount)
        ? Math.round(prevPrice + deltaAmount)
        : 0;

  if (targetPrice < 500) {
    res.status(400).json({ error: 'Price per night must be at least INR 500.' });
    return;
  }
  if (!isValidIsoDate(effectiveFrom)) {
    res.status(400).json({ error: 'Valid effectiveFrom date (YYYY-MM-DD) is required.' });
    return;
  }
  if (effectiveUntil && (!isValidIsoDate(effectiveUntil) || effectiveUntil < effectiveFrom)) {
    res.status(400).json({ error: 'effectiveUntil must be on or after effectiveFrom.' });
    return;
  }

  const now = new Date().toISOString();

  if (mode === 'IMMEDIATE' && !effectiveUntil && effectiveFrom <= getTodayIsoDate()) {
    db.transaction(() => {
      db.prepare('UPDATE room_categories SET price_per_night = ?, updated_at = ? WHERE id = ?').run(
        targetPrice,
        now,
        categoryId
      );
      recordPriceHistory({
        categoryId,
        changeType: 'MANUAL_IMMEDIATE',
        previousPrice: prevPrice,
        newPrice: targetPrice,
        effectiveFrom: getTodayIsoDate(),
        effectiveUntil: null,
        changedBy: admin.id,
        changedByEmail: admin.email,
        notes: notes || `Updated base tariff from INR ${prevPrice} to INR ${targetPrice}`,
      });
    }).immediate();

    recordAuditLog({
      actorId: admin.id,
      actorEmail: admin.email,
      actorRole: 'ADMIN',
      action: 'ADMIN_ROOM_PRICE_UPDATED',
      resourceType: 'PRICING',
      resourceId: categoryId,
      outcome: 'SUCCESS',
      req,
      details: { categoryName: cat.name, previousPrice: prevPrice, newPrice: targetPrice, mode: 'IMMEDIATE' },
    });

    res.json({ ok: true, message: `${cat.name} base rate updated to INR ${targetPrice.toLocaleString('en-IN')}.` });
    return;
  }

  const ruleId = newId('prc');
  const overlapCheck = validateRuleOverlap({
    categoryId,
    ruleType: 'MANUAL',
    startDate: effectiveFrom,
    endDate: effectiveUntil,
    daysOfWeek: [],
    priority: 50,
  });
  if (!overlapCheck.ok) {
    res.status(409).json({ error: overlapCheck.error });
    return;
  }

  db.transaction(() => {
    db.prepare(
      `INSERT INTO room_pricing_rules (
         id, category_id, rule_name, rule_type, price_per_night, start_date, end_date,
         days_of_week_json, priority, is_active, created_by, created_at, updated_at
       ) VALUES (?, ?, ?, 'MANUAL', ?, ?, ?, '[]', 50, 1, ?, ?, ?)`
    ).run(
      ruleId,
      categoryId,
      notes || `Scheduled Manual Rate (${effectiveFrom})`,
      targetPrice,
      effectiveFrom,
      effectiveUntil,
      admin.id,
      now,
      now
    );

    recordPriceHistory({
      categoryId,
      pricingRuleId: ruleId,
      changeType: mode === 'DATE_RANGE' ? 'MANUAL_RANGE' : 'MANUAL_SCHEDULED',
      previousPrice: prevPrice,
      newPrice: targetPrice,
      effectiveFrom,
      effectiveUntil,
      changedBy: admin.id,
      changedByEmail: admin.email,
      notes: notes || `Scheduled rate INR ${targetPrice} from ${effectiveFrom}`,
    });
  }).immediate();

  recordAuditLog({
    actorId: admin.id,
    actorEmail: admin.email,
    actorRole: 'ADMIN',
    action: 'ADMIN_ROOM_PRICE_SCHEDULED',
    resourceType: 'PRICING',
    resourceId: ruleId,
    outcome: 'SUCCESS',
    req,
    details: { categoryName: cat.name, targetPrice, effectiveFrom, effectiveUntil },
  });

  res.status(201).json({
    ok: true,
    ruleId,
    message: `Scheduled rate INR ${targetPrice.toLocaleString('en-IN')} saved for ${cat.name}.`,
  });
});

adminRouter.post('/pricing/rules', (req: AuthenticatedRequest, res) => {
  const admin = req.user!;
  const categoryId = req.body?.categoryId ? String(req.body.categoryId).trim() : null;
  const ruleName = String(req.body?.ruleName || '').trim();
  const ruleType = String(req.body?.ruleType || 'PEAK_SEASON').toUpperCase() as PricingRuleType;
  const pricePerNight = Math.round(Number(req.body?.pricePerNight || 0));
  const startDate = String(req.body?.startDate || '').trim();
  const endDate = req.body?.endDate ? String(req.body.endDate).trim() : null;
  const priority = Math.max(1, Math.min(100, Math.round(Number(req.body?.priority || 20))));
  const daysOfWeek = Array.isArray(req.body?.daysOfWeek)
    ? req.body.daysOfWeek.map((d: unknown) => Number(d)).filter((d: number) => Number.isInteger(d) && d >= 0 && d <= 6)
    : [];

  const validTypes: PricingRuleType[] = ['MANUAL', 'WEEKEND', 'HOLIDAY', 'PEAK_SEASON', 'FESTIVAL', 'PROMOTIONAL'];
  if (!validTypes.includes(ruleType) || ruleName.length < 3 || pricePerNight < 500) {
    res.status(400).json({ error: 'Valid rule name, pricing type, and rate (>= INR 500) are required.' });
    return;
  }
  if (!isValidIsoDate(startDate) || (endDate && (!isValidIsoDate(endDate) || endDate < startDate))) {
    res.status(400).json({ error: 'Valid start date and optional end date (>= start date) are required.' });
    return;
  }

  let baseCategoryPrice = pricePerNight;
  if (categoryId) {
    const cat = db.prepare('SELECT id, price_per_night FROM room_categories WHERE id = ?').get(categoryId) as any;
    if (!cat) {
      res.status(404).json({ error: 'Target room category not found.' });
      return;
    }
    baseCategoryPrice = Number(cat.price_per_night);
  }

  const overlap = validateRuleOverlap({
    categoryId,
    ruleType,
    startDate,
    endDate,
    daysOfWeek,
    priority,
  });
  if (!overlap.ok) {
    res.status(409).json({ error: overlap.error });
    return;
  }

  const id = newId('prc');
  const now = new Date().toISOString();
  db.transaction(() => {
    db.prepare(
      `INSERT INTO room_pricing_rules (
         id, category_id, rule_name, rule_type, price_per_night, start_date, end_date,
         days_of_week_json, priority, is_active, created_by, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
    ).run(
      id,
      categoryId,
      ruleName,
      ruleType,
      pricePerNight,
      startDate,
      endDate,
      JSON.stringify(daysOfWeek),
      priority,
      admin.id,
      now,
      now
    );

    if (categoryId) {
      recordPriceHistory({
        categoryId,
        pricingRuleId: id,
        changeType: ruleType,
        previousPrice: baseCategoryPrice,
        newPrice: pricePerNight,
        effectiveFrom: startDate,
        effectiveUntil: endDate,
        changedBy: admin.id,
        changedByEmail: admin.email,
        notes: `${ruleName} (${ruleType})`,
      });
    } else {
      const cats = db.prepare('SELECT id, price_per_night FROM room_categories').all() as Array<{
        id: string;
        price_per_night: number;
      }>;
      for (const c of cats) {
        recordPriceHistory({
          categoryId: c.id,
          pricingRuleId: id,
          changeType: ruleType,
          previousPrice: c.price_per_night,
          newPrice: pricePerNight,
          effectiveFrom: startDate,
          effectiveUntil: endDate,
          changedBy: admin.id,
          changedByEmail: admin.email,
          notes: `${ruleName} (All Categories)`,
        });
      }
    }
  }).immediate();

  recordAuditLog({
    actorId: admin.id,
    actorEmail: admin.email,
    actorRole: 'ADMIN',
    action: 'ADMIN_SEASONAL_RULE_CREATED',
    resourceType: 'PRICING',
    resourceId: id,
    outcome: 'SUCCESS',
    req,
    details: { ruleName, ruleType, pricePerNight, startDate, endDate, priority },
  });

  res.status(201).json({ id, message: `Seasonal pricing rule "${ruleName}" activated.` });
});

adminRouter.patch('/pricing/rules/:id/toggle', (req: AuthenticatedRequest, res) => {
  const admin = req.user!;
  const rule = db.prepare('SELECT * FROM room_pricing_rules WHERE id = ?').get(req.params.id) as any;
  if (!rule) {
    res.status(404).json({ error: 'Pricing rule not found.' });
    return;
  }

  const nextActive = rule.is_active === 1 ? 0 : 1;
  if (nextActive === 1) {
    const overlap = validateRuleOverlap({
      excludeRuleId: rule.id,
      categoryId: rule.category_id,
      ruleType: rule.rule_type,
      startDate: rule.start_date,
      endDate: rule.end_date,
      daysOfWeek: JSON.parse(rule.days_of_week_json || '[]'),
      priority: rule.priority,
    });
    if (!overlap.ok) {
      res.status(409).json({ error: overlap.error });
      return;
    }
  }

  db.prepare('UPDATE room_pricing_rules SET is_active = ?, updated_at = ? WHERE id = ?').run(
    nextActive,
    new Date().toISOString(),
    rule.id
  );

  recordAuditLog({
    actorId: admin.id,
    actorEmail: admin.email,
    actorRole: 'ADMIN',
    action: 'ADMIN_PRICING_RULE_TOGGLED',
    resourceType: 'PRICING',
    resourceId: rule.id,
    outcome: 'SUCCESS',
    req,
    details: { ruleName: rule.rule_name, isActive: nextActive === 1 },
  });

  res.json({ ok: true, isActive: nextActive === 1 });
});

adminRouter.delete('/pricing/rules/:id', (req: AuthenticatedRequest, res) => {
  const admin = req.user!;
  const rule = db.prepare('SELECT * FROM room_pricing_rules WHERE id = ?').get(req.params.id) as any;
  if (!rule) {
    res.status(404).json({ error: 'Pricing rule not found.' });
    return;
  }
  db.prepare('DELETE FROM room_pricing_rules WHERE id = ?').run(rule.id);
  recordAuditLog({
    actorId: admin.id,
    actorEmail: admin.email,
    actorRole: 'ADMIN',
    action: 'ADMIN_PRICING_RULE_DELETED',
    resourceType: 'PRICING',
    resourceId: rule.id,
    outcome: 'SUCCESS',
    req,
    details: { ruleName: rule.rule_name },
  });
  res.json({ ok: true, message: `Rule "${rule.rule_name}" deleted.` });
});

// ==================== ADMIN REFUNDS, INVOICES, MAINTENANCE & SUPPORT ====================

adminRouter.get('/refunds', (_req, res) => {
  const rows = db
    .prepare(
      `SELECT b.*, rc.name as category_name, rc.image_url as category_image_url,
              (SELECT COUNT(*) FROM reviews r WHERE r.booking_id = b.id) as has_review
       FROM bookings b
       JOIN room_categories rc ON rc.id = b.category_id
       WHERE b.booking_status = 'Cancelled' OR b.refund_amount IS NOT NULL OR b.refund_status IS NOT NULL
       ORDER BY COALESCE(b.cancelled_at, b.updated_at) DESC`
    )
    .all() as RawBookingRow[];

  res.json({ refunds: rows.map(mapBookingForStaff) });
});

adminRouter.post('/bookings/:id/refund', async (req: AuthenticatedRequest, res) => {
  const admin = req.user!;
  const reason = String(req.body?.reason || 'Admin initiated cancellation & refund').trim();
  try {
    const result = await processBookingCancellationAndRefund({
      bookingId: req.params.id,
      actorId: admin.id,
      actorEmail: admin.email,
      actorRole: 'ADMIN',
      reason,
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    });
    res.json({ refund: result });
  } catch (err) {
    res.status(404).json({ error: err instanceof Error ? err.message : 'Refund processing failed.' });
  }
});

adminRouter.get('/bookings/:id/invoice/pdf', async (req, res) => {
  const invoice =
    generateOrGetInvoiceForBooking(req.params.id) || getInvoiceDtoByBookingId(req.params.id);
  if (!invoice) {
    res.status(404).json({ error: 'Invoice not available for this booking.' });
    return;
  }
  const pdfBuffer = await renderInvoicePdfBuffer(invoice);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${invoice.invoiceNumber}.pdf"`);
  res.send(pdfBuffer);
});

adminRouter.get('/maintenance-requests', (_req, res) => {
  const rows = db
    .prepare(
      `SELECT mr.*, r.room_number, rc.name as category_name
       FROM maintenance_requests mr
       JOIN rooms r ON r.id = mr.room_id
       JOIN room_categories rc ON rc.id = r.category_id
       ORDER BY CASE mr.status WHEN 'Completed' THEN 2 ELSE 1 END, mr.created_at DESC`
    )
    .all() as any[];

  res.json({
    requests: rows.map((r) => ({
      id: r.id,
      roomId: r.room_id,
      roomNumber: r.room_number,
      categoryName: r.category_name,
      issueCategory: r.issue_category,
      priority: r.priority,
      description: r.description,
      status: r.status,
      reportedByName: r.reported_by_name,
      assignedTo: r.assigned_to,
      resolutionNotes: r.resolution_notes,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    })),
  });
});

adminRouter.patch('/maintenance-requests/:id', (req: AuthenticatedRequest, res) => {
  const admin = req.user!;
  const status = String(req.body?.status || '');
  const assignedTo = req.body?.assignedTo !== undefined ? String(req.body.assignedTo).trim() : undefined;
  const resolutionNotes = req.body?.resolutionNotes !== undefined ? String(req.body.resolutionNotes).trim() : undefined;

  if (!['Reported', 'Assigned', 'In Progress', 'Completed'].includes(status)) {
    res.status(400).json({ error: 'Invalid maintenance status.' });
    return;
  }
  const existing = db.prepare('SELECT * FROM maintenance_requests WHERE id = ?').get(req.params.id) as any;
  if (!existing) {
    res.status(404).json({ error: 'Maintenance request not found.' });
    return;
  }

  const now = new Date().toISOString();
  db.transaction(() => {
    db.prepare(
      `UPDATE maintenance_requests
       SET status = ?, assigned_to = COALESCE(?, assigned_to),
           resolution_notes = COALESCE(?, resolution_notes), updated_at = ?
       WHERE id = ?`
    ).run(status, assignedTo ?? null, resolutionNotes ?? null, now, existing.id);

    if (status === 'Completed') {
      const remaining = db
        .prepare("SELECT id FROM maintenance_requests WHERE room_id = ? AND status != 'Completed' AND id != ?")
        .get(existing.room_id, existing.id);
      if (!remaining) {
        const room = db.prepare('SELECT status, housekeeping_status FROM rooms WHERE id = ?').get(existing.room_id) as any;
        if (room && room.status === 'Under Maintenance') {
          const restoredStatus = (room.housekeeping_status || 'Ready') === 'Ready' ? 'Available' : 'Cleaning Required';
          db.prepare('UPDATE rooms SET status = ?, updated_at = ? WHERE id = ?').run(
            restoredStatus,
            now,
            existing.room_id
          );
        }
      }
    }
  }).immediate();

  recordAuditLog({
    actorId: admin.id,
    actorEmail: admin.email,
    actorRole: 'ADMIN',
    action: 'ADMIN_MAINTENANCE_UPDATED',
    resourceType: 'MAINTENANCE',
    resourceId: existing.id,
    outcome: 'SUCCESS',
    req,
    details: { status, assignedTo },
  });

  res.json({ ok: true });
});

adminRouter.get('/support-tickets', (_req, res) => {
  const tickets = db
    .prepare(
      `SELECT st.*, u.full_name as customer_name, u.email as customer_email, b.booking_code
       FROM support_tickets st
       JOIN users u ON u.id = st.customer_id
       LEFT JOIN bookings b ON b.id = st.booking_id
       ORDER BY CASE st.status WHEN 'Closed' THEN 3 WHEN 'Resolved' THEN 2 ELSE 1 END, st.updated_at DESC`
    )
    .all() as any[];

  const ticketIds = tickets.map((t) => t.id);
  const messagesByTicket = new Map<string, any[]>();
  if (ticketIds.length > 0) {
    const placeholders = ticketIds.map(() => '?').join(',');
    const msgs = db
      .prepare(`SELECT * FROM support_messages WHERE ticket_id IN (${placeholders}) ORDER BY created_at ASC`)
      .all(...ticketIds) as any[];
    for (const m of msgs) {
      const list = messagesByTicket.get(m.ticket_id) || [];
      list.push({
        id: m.id,
        ticketId: m.ticket_id,
        senderId: m.sender_id,
        senderRole: m.sender_role,
        senderName: m.sender_name,
        message: m.message,
        createdAt: m.created_at,
      });
      messagesByTicket.set(m.ticket_id, list);
    }
  }

  res.json({
    tickets: tickets.map((t) => ({
      id: t.id,
      ticketCode: t.ticket_code,
      customerId: t.customer_id,
      customerName: t.customer_name,
      customerEmail: t.customer_email,
      bookingId: t.booking_id,
      bookingCode: t.booking_code || null,
      category: t.category,
      subject: t.subject,
      priority: t.priority,
      status: t.status,
      createdAt: t.created_at,
      updatedAt: t.updated_at,
      messages: messagesByTicket.get(t.id) || [],
    })),
  });
});

adminRouter.post('/support-tickets/:id/reply', (req: AuthenticatedRequest, res) => {
  const admin = req.user!;
  const message = String(req.body?.message || '').trim();
  const nextStatus = req.body?.status ? String(req.body.status) : 'Waiting for Customer';

  if (message.length < 2) {
    res.status(400).json({ error: 'Reply cannot be empty.' });
    return;
  }

  const ticket = db.prepare('SELECT * FROM support_tickets WHERE id = ?').get(req.params.id) as any;
  if (!ticket) {
    res.status(404).json({ error: 'Ticket not found.' });
    return;
  }

  const validStatuses = ['Open', 'In Progress', 'Waiting for Customer', 'Resolved', 'Closed'];
  const statusToSet = validStatuses.includes(nextStatus) ? nextStatus : 'Waiting for Customer';
  const now = new Date().toISOString();

  db.transaction(() => {
    db.prepare(
      `INSERT INTO support_messages (id, ticket_id, sender_id, sender_role, sender_name, message, created_at)
       VALUES (?, ?, ?, 'ADMIN', ?, ?, ?)`
    ).run(newId('msg'), ticket.id, admin.id, 'Hotel Management', message, now);

    db.prepare('UPDATE support_tickets SET status = ?, updated_at = ? WHERE id = ?').run(
      statusToSet,
      now,
      ticket.id
    );
  }).immediate();

  createNotification({
    recipientUserId: ticket.customer_id,
    recipientRole: 'CUSTOMER',
    title: `Support Response (${ticket.ticket_code})`,
    message: `Management replied to "${ticket.subject}".`,
    category: 'SUPPORT',
    linkTab: 'support',
    relatedId: ticket.id,
  });

  res.json({ ok: true, message: 'Admin reply sent.' });
});

adminRouter.patch('/support-tickets/:id/status', (req: AuthenticatedRequest, res) => {
  const status = String(req.body?.status || '');
  if (!['Open', 'In Progress', 'Waiting for Customer', 'Resolved', 'Closed'].includes(status)) {
    res.status(400).json({ error: 'Invalid ticket status.' });
    return;
  }
  const resUpdate = db
    .prepare('UPDATE support_tickets SET status = ?, updated_at = ? WHERE id = ?')
    .run(status, new Date().toISOString(), req.params.id);
  if (resUpdate.changes === 0) {
    res.status(404).json({ error: 'Ticket not found.' });
    return;
  }
  res.json({ ok: true, status });
});

// ==================== ADMIN REPORTS DOWNLOADS (PDF & EXCEL) ====================

const VALID_REPORT_TYPES: AdminReportType[] = [
  'bookings',
  'customers',
  'revenue',
  'occupancy',
  'payments',
  'coupons',
  'staff-activity',
  'maintenance',
];

adminRouter.get('/reports/:reportType/download', async (req: AuthenticatedRequest, res) => {
  const admin = req.user!;
  const reportType = String(req.params.reportType || '') as AdminReportType;
  const format = String(req.query.format || 'pdf').toLowerCase();
  const startDate =
    typeof req.query.startDate === 'string' && isValidIsoDate(req.query.startDate)
      ? req.query.startDate
      : undefined;
  const endDate =
    typeof req.query.endDate === 'string' && isValidIsoDate(req.query.endDate)
      ? req.query.endDate
      : undefined;

  if (!VALID_REPORT_TYPES.includes(reportType)) {
    res.status(400).json({ error: 'Unsupported report type.' });
    return;
  }

  const dataset = buildReportDataset(reportType, startDate, endDate);
  recordAuditLog({
    actorId: admin.id,
    actorEmail: admin.email,
    actorRole: 'ADMIN',
    action: 'ADMIN_REPORT_DOWNLOADED',
    resourceType: 'REPORT',
    resourceId: reportType,
    outcome: 'SUCCESS',
    req,
    details: { reportType, format, startDate, endDate },
  });

  if (format === 'excel' || format === 'xlsx') {
    const buffer = await renderReportExcelBuffer(dataset);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="blissful-abodes-${reportType}-report.xlsx"`
    );
    res.send(buffer);
    return;
  }

  const pdf = await renderReportPdfBuffer(dataset);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="blissful-abodes-${reportType}-report.pdf"`
  );
  res.send(pdf);
});

// ==================== ADMIN NOTIFICATIONS ====================

adminRouter.get('/notifications', (req: AuthenticatedRequest, res) => {
  const admin = req.user!;
  res.json({ notifications: listNotificationsForUser({ id: admin.id, role: 'ADMIN' }) });
});

adminRouter.patch('/notifications/:id/read', (req: AuthenticatedRequest, res) => {
  const admin = req.user!;
  markNotificationRead(req.params.id, { id: admin.id, role: 'ADMIN' });
  res.json({ ok: true });
});

adminRouter.post('/notifications/read-all', (req: AuthenticatedRequest, res) => {
  const admin = req.user!;
  markAllNotificationsRead({ id: admin.id, role: 'ADMIN' });
  res.json({ ok: true });
});


import express from 'express';
import { db, newId } from '../db/sqlite.ts';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.ts';
import { getTodayIsoDate, mapBookingForStaff, type RawBookingRow } from '../services/bookingService.ts';
import { verifyScannedBookingQr } from '../services/qrService.ts';
import {
  createNotification,
  listNotificationsForUser,
  markAllNotificationsRead,
  markNotificationRead,
} from '../services/notificationService.ts';
import { recordAuditLog } from '../services/auditService.ts';
import { sendBookingStatusUpdateEmail } from '../services/emailService.ts';
import type {
  HousekeepingStatus,
  MaintenanceCategory,
  MaintenanceRequestStatus,
  RoomStatus,
} from '../../src/types/hotel.ts';

export const staffRouter = express.Router();

staffRouter.use(requireAuth(['STAFF']));

const VALID_ROOM_STATUSES: RoomStatus[] = [
  'Available',
  'Booked',
  'Occupied',
  'Under Maintenance',
  'Out of Service',
  'Cleaning Required',
];

const VALID_HOUSEKEEPING_STATUSES: HousekeepingStatus[] = [
  'Cleaning Required',
  'Cleaning In Progress',
  'Cleaned',
  'Inspected',
  'Ready',
];

const VALID_MAINT_CATEGORIES: MaintenanceCategory[] = [
  'AC',
  'Plumbing',
  'Electrical',
  'TV / Appliances',
  'Other',
];

const VALID_MAINT_STATUSES: MaintenanceRequestStatus[] = [
  'Reported',
  'Assigned',
  'In Progress',
  'Completed',
];

const STAFF_BOOKING_SQL = `
  SELECT b.*,
         rc.name as category_name,
         rc.image_url as category_image_url,
         (SELECT COUNT(*) FROM reviews rv WHERE rv.booking_id = b.id) as has_review
  FROM bookings b
  JOIN room_categories rc ON rc.id = b.category_id
`;

// ==================== BOOKINGS & QR VERIFICATION ====================

staffRouter.get('/bookings', (req, res) => {
  const search = String(req.query.search || '').trim().toLowerCase();
  const status = String(req.query.status || '').trim();
  const date = String(req.query.date || '').trim();
  const roomNumber = String(req.query.roomNumber || '').trim();

  const rows = db.prepare(`${STAFF_BOOKING_SQL} ORDER BY b.created_at DESC`).all() as RawBookingRow[];
  let mapped = rows.map(mapBookingForStaff);

  if (status) {
    mapped = mapped.filter((b) => b.bookingStatus === status);
  }
  if (date) {
    mapped = mapped.filter(
      (b) => (b.checkInDate <= date && b.checkOutDate > date) || b.checkInDate === date || b.checkOutDate === date
    );
  }
  if (roomNumber) {
    mapped = mapped.filter((b) => b.assignedRooms.some((r) => r.roomNumber.includes(roomNumber)));
  }
  if (search) {
    mapped = mapped.filter(
      (b) =>
        b.bookingCode.toLowerCase().includes(search) ||
        b.guestName.toLowerCase().includes(search) ||
        b.guestEmail.toLowerCase().includes(search) ||
        b.guestPhone.toLowerCase().includes(search) ||
        b.assignedRooms.some((r) => r.roomNumber.toLowerCase().includes(search))
    );
  }

  const today = getTodayIsoDate();
  const todaysArrivals = mapped.filter((b) => b.checkInDate === today && b.bookingStatus === 'Confirmed');
  const todaysDepartures = mapped.filter((b) => b.checkOutDate === today && b.bookingStatus === 'Checked In');

  res.json({
    bookings: mapped,
    todaysArrivalsCount: todaysArrivals.length,
    todaysDeparturesCount: todaysDepartures.length,
  });
});

staffRouter.post('/qr/verify', (req: AuthenticatedRequest, res) => {
  const staff = req.user!;
  const qrInput = String(req.body?.qrInput || req.body?.qrData || req.body?.token || '').trim();
  const result = verifyScannedBookingQr(qrInput);

  recordAuditLog({
    actorId: staff.id,
    actorEmail: staff.email,
    actorRole: 'STAFF',
    action: 'STAFF_QR_VERIFIED',
    resourceType: 'BOOKING',
    resourceId: result.booking?.id || null,
    outcome: result.validForCheckIn ? 'SUCCESS' : 'DENIED',
    req,
    details: {
      outcome: result.outcome,
      bookingCode: result.booking?.bookingCode || null,
    },
  });

  res.json(result);
});

staffRouter.get('/rooms', (_req, res) => {
  const rooms = db
    .prepare(
      `SELECT r.*, rc.name as category_name
       FROM rooms r
       JOIN room_categories rc ON rc.id = r.category_id
       ORDER BY r.room_number ASC`
    )
    .all() as any[];

  const maintenance = db
    .prepare(
      `SELECT * FROM maintenance_records
       WHERE status IN ('Scheduled', 'In Progress')
       ORDER BY start_date ASC`
    )
    .all() as any[];

  const openRequests = db
    .prepare(
      `SELECT id, room_id, issue_category, priority, status, description
       FROM maintenance_requests
       WHERE status != 'Completed'
       ORDER BY created_at DESC`
    )
    .all() as any[];

  res.json({
    rooms: rooms.map((r) => ({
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
      activeMaintenance: maintenance
        .filter((m) => m.room_id === r.id)
        .map((m) => ({
          id: m.id,
          startDate: m.start_date,
          endDate: m.end_date,
          reason: m.reason,
          status: m.status,
        })),
      openMaintenanceRequests: openRequests.filter((mr) => mr.room_id === r.id),
    })),
  });
});

staffRouter.get('/customers', (_req, res) => {
  const rows = db
    .prepare(
      `SELECT u.id, u.full_name, u.email, u.phone,
              COUNT(b.id) as bookings_count,
              MAX(b.check_in_date) as latest_check_in,
              MAX(b.check_out_date) as latest_check_out
       FROM users u
       JOIN bookings b ON b.customer_id = u.id
       WHERE u.role = 'CUSTOMER'
       GROUP BY u.id, u.full_name, u.email, u.phone
       ORDER BY MAX(b.created_at) DESC
       LIMIT 100`
    )
    .all() as any[];

  res.json({
    customers: rows.map((r) => ({
      id: r.id,
      fullName: r.full_name,
      email: r.email,
      phone: r.phone,
      bookingsCount: r.bookings_count,
      latestCheckIn: r.latest_check_in,
      latestCheckOut: r.latest_check_out,
    })),
  });
});

staffRouter.get('/calendar', (req, res) => {
  const startDate = String(req.query.startDate || getTodayIsoDate());
  const endDate = String(
    req.query.endDate || new Date(Date.now() + 1000 * 60 * 60 * 24 * 14).toISOString().slice(0, 10)
  );

  const rooms = db
    .prepare(
      `SELECT r.id, r.room_number, r.floor, r.status, r.housekeeping_status, r.category_id, rc.name as category_name
       FROM rooms r
       JOIN room_categories rc ON rc.id = r.category_id
       ORDER BY r.room_number ASC`
    )
    .all() as any[];

  const allocations = db
    .prepare(
      `SELECT bra.room_id, b.id as booking_id, b.booking_code, b.guest_name,
              b.check_in_date, b.check_out_date, b.booking_status
       FROM booking_room_allocations bra
       JOIN bookings b ON b.id = bra.booking_id
       WHERE b.booking_status IN ('Confirmed', 'Checked In', 'Completed')
         AND b.check_in_date < ?
         AND b.check_out_date > ?`
    )
    .all(endDate, startDate) as any[];

  const maintenance = db
    .prepare(
      `SELECT id, room_id, start_date, end_date, reason, status
       FROM maintenance_records
       WHERE status IN ('Scheduled', 'In Progress')
         AND start_date < ?
         AND end_date > ?`
    )
    .all(endDate, startDate) as any[];

  res.json({
    startDate,
    endDate,
    rooms: rooms.map((r) => ({
      id: r.id,
      roomNumber: r.room_number,
      floor: r.floor,
      status: r.status,
      housekeepingStatus: r.housekeeping_status || 'Ready',
      categoryId: r.category_id,
      categoryName: r.category_name,
      bookings: allocations
        .filter((a) => a.room_id === r.id)
        .map((a) => ({
          bookingId: a.booking_id,
          bookingCode: a.booking_code,
          guestName: a.guest_name,
          checkInDate: a.check_in_date,
          checkOutDate: a.check_out_date,
          bookingStatus: a.booking_status,
        })),
      maintenance: maintenance
        .filter((m) => m.room_id === r.id)
        .map((m) => ({
          id: m.id,
          startDate: m.start_date,
          endDate: m.end_date,
          reason: m.reason,
          status: m.status,
        })),
    })),
  });
});

staffRouter.post('/bookings/:id/allocate', (req: AuthenticatedRequest, res) => {
  const staff = req.user!;
  const bookingId = req.params.id;
  const roomIds = Array.isArray(req.body?.roomIds) ? (req.body.roomIds as string[]) : [];

  if (roomIds.length === 0) {
    res.status(400).json({ error: 'Please select at least one physical room to allocate.' });
    return;
  }

  try {
    const updatedBooking = db
      .transaction(() => {
        const booking = db.prepare(`${STAFF_BOOKING_SQL} WHERE b.id = ?`).get(bookingId) as
          | RawBookingRow
          | undefined;
        if (!booking) throw new Error('BOOKING_NOT_FOUND');
        if (!['Confirmed', 'Checked In'].includes(booking.booking_status)) {
          throw new Error('INVALID_BOOKING_STATUS');
        }
        if (roomIds.length !== booking.rooms_count) {
          throw new Error(`ROOM_COUNT_MISMATCH:${booking.rooms_count}`);
        }

        const now = new Date().toISOString();

        const prevAllocs = db
          .prepare('SELECT room_id FROM booking_room_allocations WHERE booking_id = ?')
          .all(bookingId) as Array<{ room_id: string }>;
        for (const p of prevAllocs) {
          db.prepare("UPDATE rooms SET status = 'Available', updated_at = ? WHERE id = ? AND status = 'Booked'").run(
            now,
            p.room_id
          );
        }
        db.prepare('DELETE FROM booking_room_allocations WHERE booking_id = ?').run(bookingId);

        for (const roomId of roomIds) {
          const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId) as any;
          if (!room) throw new Error('ROOM_NOT_FOUND');
          if (room.category_id !== booking.category_id) throw new Error('CATEGORY_MISMATCH');
          if (['Under Maintenance', 'Out of Service', 'Cleaning Required'].includes(room.status)) {
            throw new Error(`ROOM_UNAVAILABLE:${room.room_number}`);
          }
          const hk = room.housekeeping_status || 'Ready';
          if (!['Ready', 'Inspected'].includes(hk)) {
            throw new Error(`ROOM_HOUSEKEEPING:${room.room_number}:${hk}`);
          }

          const openMaintReq = db
            .prepare(
              "SELECT id FROM maintenance_requests WHERE room_id = ? AND status IN ('Reported', 'Assigned', 'In Progress')"
            )
            .get(roomId);
          if (openMaintReq) {
            throw new Error(`ROOM_MAINTENANCE:${room.room_number}`);
          }

          const maint = db
            .prepare(
              `SELECT id FROM maintenance_records
               WHERE room_id = ? AND status IN ('Scheduled', 'In Progress')
                 AND start_date < ? AND end_date > ?`
            )
            .get(roomId, booking.check_out_date, booking.check_in_date);
          if (maint) {
            throw new Error(`ROOM_MAINTENANCE:${room.room_number}`);
          }

          const overlap = db
            .prepare(
              `SELECT b.booking_code
               FROM booking_room_allocations bra
               JOIN bookings b ON b.id = bra.booking_id
               WHERE bra.room_id = ?
                 AND b.id != ?
                 AND b.booking_status IN ('Confirmed', 'Checked In')
                 AND b.check_in_date < ?
                 AND b.check_out_date > ?`
            )
            .get(roomId, booking.id, booking.check_out_date, booking.check_in_date) as
            | { booking_code: string }
            | undefined;

          if (overlap) {
            throw new Error(`ROOM_OVERLAP:${room.room_number}:${overlap.booking_code}`);
          }

          db.prepare(`
            INSERT INTO booking_room_allocations (id, booking_id, room_id, allocated_by, allocated_at)
            VALUES (?, ?, ?, ?, ?)
          `).run(newId('bra'), booking.id, roomId, staff.id, now);

          const nextRoomStatus = booking.booking_status === 'Checked In' ? 'Occupied' : 'Booked';
          db.prepare('UPDATE rooms SET status = ?, updated_at = ? WHERE id = ?').run(
            nextRoomStatus,
            now,
            roomId
          );
        }

        return db.prepare(`${STAFF_BOOKING_SQL} WHERE b.id = ?`).get(bookingId) as RawBookingRow;
      })
      .immediate();

    recordAuditLog({
      actorId: staff.id,
      actorEmail: staff.email,
      actorRole: staff.role,
      action: 'STAFF_ROOM_ALLOCATED',
      resourceType: 'BOOKING',
      resourceId: bookingId,
      outcome: 'SUCCESS',
      req,
      details: { roomIds },
    });

    createNotification({
      recipientRole: 'ADMIN',
      title: `Suite Assigned (${updatedBooking.booking_code})`,
      message: `${staff.fullName} allocated suite(s) for ${updatedBooking.guest_name}.`,
      category: 'ROOM',
      linkTab: 'bookings',
      relatedId: bookingId,
    });

    res.json({ booking: mapBookingForStaff(updatedBooking) });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'BOOKING_NOT_FOUND') {
      res.status(404).json({ error: 'Booking not found.' });
      return;
    }
    if (msg === 'INVALID_BOOKING_STATUS') {
      res.status(400).json({ error: 'Only Confirmed or Checked-In bookings can be allocated rooms.' });
      return;
    }
    if (msg.startsWith('ROOM_COUNT_MISMATCH:')) {
      res.status(400).json({ error: `Please select exactly ${msg.split(':')[1]} room(s) for this booking.` });
      return;
    }
    if (msg === 'CATEGORY_MISMATCH') {
      res.status(400).json({ error: 'Assigned rooms must belong to the booked room category.' });
      return;
    }
    if (msg.startsWith('ROOM_HOUSEKEEPING:')) {
      const [, rNo, hk] = msg.split(':');
      res.status(409).json({ error: `Room ${rNo} housekeeping status is "${hk}". Room must be Inspected or Ready.` });
      return;
    }
    if (msg.startsWith('ROOM_UNAVAILABLE:') || msg.startsWith('ROOM_MAINTENANCE:')) {
      res.status(409).json({ error: `Room ${msg.split(':')[1]} is under maintenance, cleaning, or out of service.` });
      return;
    }
    if (msg.startsWith('ROOM_OVERLAP:')) {
      const [, rNo, code] = msg.split(':');
      res.status(409).json({ error: `Room ${rNo} is already assigned to overlapping booking ${code}.` });
      return;
    }
    res.status(500).json({ error: 'Unable to allocate room.' });
  }
});

staffRouter.post('/bookings/:id/check-in', async (req: AuthenticatedRequest, res) => {
  const staff = req.user!;
  const bookingId = req.params.id;
  const now = new Date().toISOString();

  try {
    const updated = db
      .transaction(() => {
        const booking = db.prepare(`${STAFF_BOOKING_SQL} WHERE b.id = ?`).get(bookingId) as
          | RawBookingRow
          | undefined;
        if (!booking) throw new Error('BOOKING_NOT_FOUND');
        if (booking.booking_status !== 'Confirmed' || booking.payment_status !== 'Paid') {
          throw new Error('NOT_READY_FOR_CHECKIN');
        }

        const allocs = db
          .prepare('SELECT room_id FROM booking_room_allocations WHERE booking_id = ?')
          .all(bookingId) as Array<{ room_id: string }>;
        if (allocs.length < booking.rooms_count) {
          throw new Error('ROOMS_NOT_ALLOCATED');
        }

        db.prepare(
          `UPDATE bookings SET booking_status = 'Checked In', qr_status = 'USED', checked_in_at = ?, updated_at = ? WHERE id = ?`
        ).run(now, now, bookingId);

        for (const a of allocs) {
          db.prepare("UPDATE rooms SET status = 'Occupied', updated_at = ? WHERE id = ?").run(now, a.room_id);
        }

        return db.prepare(`${STAFF_BOOKING_SQL} WHERE b.id = ?`).get(bookingId) as RawBookingRow;
      })
      .immediate();

    createNotification({
      recipientUserId: updated.customer_id,
      recipientRole: 'CUSTOMER',
      title: `Checked In — Welcome to Blissful Abodes`,
      message: `Your check-in for ${updated.booking_code} is complete. Enjoy your stay!`,
      category: 'BOOKING',
      linkTab: 'bookings',
      relatedId: updated.id,
    });

    await sendBookingStatusUpdateEmail({
      bookingId: updated.id,
      bookingCode: updated.booking_code,
      customerId: updated.customer_id,
      customerName: updated.guest_name,
      customerEmail: updated.guest_email,
      categoryName: updated.category_name,
      checkInDate: updated.check_in_date,
      checkOutDate: updated.check_out_date,
      nights: updated.nights,
      adults: updated.adults,
      children: updated.children,
      roomsCount: updated.rooms_count,
      totalAmount: updated.total_amount,
      paymentStatus: updated.payment_status,
      bookingStatus: updated.booking_status,
    });

    recordAuditLog({
      actorId: staff.id,
      actorEmail: staff.email,
      actorRole: staff.role,
      action: 'STAFF_CHECK_IN',
      resourceType: 'BOOKING',
      resourceId: bookingId,
      outcome: 'SUCCESS',
      req,
      details: { bookingCode: updated.booking_code },
    });

    res.json({ booking: mapBookingForStaff(updated) });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'BOOKING_NOT_FOUND') {
      res.status(404).json({ error: 'Booking not found.' });
      return;
    }
    if (msg === 'NOT_READY_FOR_CHECKIN') {
      res.status(400).json({ error: 'Only Paid and Confirmed bookings can be checked in.' });
      return;
    }
    if (msg === 'ROOMS_NOT_ALLOCATED') {
      res.status(400).json({ error: 'Please allocate physical room number(s) before check-in.' });
      return;
    }
    res.status(500).json({ error: 'Check-in failed.' });
  }
});

staffRouter.post('/bookings/:id/check-out', async (req: AuthenticatedRequest, res) => {
  const staff = req.user!;
  const bookingId = req.params.id;
  const now = new Date().toISOString();

  try {
    const updated = db
      .transaction(() => {
        const booking = db.prepare(`${STAFF_BOOKING_SQL} WHERE b.id = ?`).get(bookingId) as
          | RawBookingRow
          | undefined;
        if (!booking) throw new Error('BOOKING_NOT_FOUND');
        if (booking.booking_status !== 'Checked In') {
          throw new Error('NOT_CHECKED_IN');
        }

        const allocs = db
          .prepare('SELECT room_id FROM booking_room_allocations WHERE booking_id = ?')
          .all(bookingId) as Array<{ room_id: string }>;

        db.prepare(
          `UPDATE bookings SET booking_status = 'Completed', checked_out_at = ?, updated_at = ? WHERE id = ?`
        ).run(now, now, bookingId);

        for (const a of allocs) {
          db.prepare(
            `UPDATE rooms
             SET status = 'Cleaning Required', housekeeping_status = 'Cleaning Required',
                 housekeeping_updated_at = ?, housekeeping_updated_by = ?, updated_at = ?
             WHERE id = ?`
          ).run(now, staff.id, now, a.room_id);
        }

        return db.prepare(`${STAFF_BOOKING_SQL} WHERE b.id = ?`).get(bookingId) as RawBookingRow;
      })
      .immediate();

    createNotification({
      recipientUserId: updated.customer_id,
      recipientRole: 'CUSTOMER',
      title: `Stay Completed (${updated.booking_code})`,
      message: `Thank you for staying at Blissful Abodes. You may now share a verified review of your stay.`,
      category: 'BOOKING',
      linkTab: 'bookings',
      relatedId: updated.id,
    });
    createNotification({
      recipientRole: 'STAFF',
      title: `Housekeeping Needed (${updated.booking_code})`,
      message: `Checkout completed for ${updated.guest_name}. Assigned room(s) marked Cleaning Required.`,
      category: 'HOUSEKEEPING',
      linkTab: 'housekeeping',
      relatedId: updated.id,
    });

    await sendBookingStatusUpdateEmail({
      bookingId: updated.id,
      bookingCode: updated.booking_code,
      customerId: updated.customer_id,
      customerName: updated.guest_name,
      customerEmail: updated.guest_email,
      categoryName: updated.category_name,
      checkInDate: updated.check_in_date,
      checkOutDate: updated.check_out_date,
      nights: updated.nights,
      adults: updated.adults,
      children: updated.children,
      roomsCount: updated.rooms_count,
      totalAmount: updated.total_amount,
      paymentStatus: updated.payment_status,
      bookingStatus: updated.booking_status,
    });

    recordAuditLog({
      actorId: staff.id,
      actorEmail: staff.email,
      actorRole: staff.role,
      action: 'STAFF_CHECK_OUT',
      resourceType: 'BOOKING',
      resourceId: bookingId,
      outcome: 'SUCCESS',
      req,
      details: { bookingCode: updated.booking_code },
    });

    res.json({ booking: mapBookingForStaff(updated) });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'BOOKING_NOT_FOUND') {
      res.status(404).json({ error: 'Booking not found.' });
      return;
    }
    if (msg === 'NOT_CHECKED_IN') {
      res.status(400).json({ error: 'Only Checked-In stays can be checked out.' });
      return;
    }
    res.status(500).json({ error: 'Check-out failed.' });
  }
});

// ==================== ROOM STATUS & HOUSEKEEPING WORKFLOW ====================

staffRouter.patch('/rooms/:id/status', (req: AuthenticatedRequest, res) => {
  const staff = req.user!;
  const roomId = req.params.id;
  const status = String(req.body?.status || '') as RoomStatus;
  const notes = String(req.body?.notes ?? '').trim().slice(0, 300);
  const maintenanceStart = String(req.body?.maintenanceStartDate || '').trim();
  const maintenanceEnd = String(req.body?.maintenanceEndDate || '').trim();
  const maintenanceReason = String(req.body?.maintenanceReason || '').trim();

  if (!VALID_ROOM_STATUSES.includes(status)) {
    res.status(400).json({ error: 'Invalid room status.' });
    return;
  }

  const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId) as any;
  if (!room) {
    res.status(404).json({ error: 'Physical room not found.' });
    return;
  }

  const now = new Date().toISOString();
  db.transaction(() => {
    const nextHousekeeping =
      status === 'Cleaning Required'
        ? 'Cleaning Required'
        : status === 'Available'
          ? 'Ready'
          : room.housekeeping_status || 'Ready';

    db.prepare(
      'UPDATE rooms SET status = ?, housekeeping_status = ?, notes = ?, updated_at = ? WHERE id = ?'
    ).run(status, nextHousekeeping, notes, now, roomId);

    if (
      (status === 'Under Maintenance' || status === 'Out of Service') &&
      maintenanceStart &&
      maintenanceEnd &&
      maintenanceEnd > maintenanceStart
    ) {
      db.prepare(`
        INSERT INTO maintenance_records (id, room_id, start_date, end_date, reason, status, created_by, created_at)
        VALUES (?, ?, ?, ?, ?, 'In Progress', ?, ?)
      `).run(
        newId('mnt'),
        roomId,
        maintenanceStart,
        maintenanceEnd,
        maintenanceReason || notes || status,
        staff.id,
        now
      );
    } else if (status === 'Available') {
      db.prepare(
        `UPDATE maintenance_records SET status = 'Completed' WHERE room_id = ? AND status IN ('Scheduled', 'In Progress')`
      ).run(roomId);
    }
  }).immediate();

  recordAuditLog({
    actorId: staff.id,
    actorEmail: staff.email,
    actorRole: staff.role,
    action: 'STAFF_ROOM_STATUS_UPDATED',
    resourceType: 'ROOM',
    resourceId: roomId,
    outcome: 'SUCCESS',
    req,
    details: { roomNumber: room.room_number, from: room.status, to: status },
  });

  const updated = db
    .prepare(
      `SELECT r.*, rc.name as category_name FROM rooms r JOIN room_categories rc ON rc.id = r.category_id WHERE r.id = ?`
    )
    .get(roomId) as any;

  res.json({
    room: {
      id: updated.id,
      roomNumber: updated.room_number,
      categoryId: updated.category_id,
      categoryName: updated.category_name,
      floor: updated.floor,
      status: updated.status,
      housekeepingStatus: updated.housekeeping_status || 'Ready',
      notes: updated.notes,
      updatedAt: updated.updated_at,
    },
  });
});

staffRouter.patch('/rooms/:id/housekeeping', (req: AuthenticatedRequest, res) => {
  const staff = req.user!;
  const roomId = req.params.id;
  const housekeepingStatus = String(req.body?.housekeepingStatus || '') as HousekeepingStatus;
  const notes = req.body?.notes !== undefined ? String(req.body.notes).trim().slice(0, 300) : undefined;

  if (!VALID_HOUSEKEEPING_STATUSES.includes(housekeepingStatus)) {
    res.status(400).json({ error: 'Invalid housekeeping status.' });
    return;
  }

  const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId) as any;
  if (!room) {
    res.status(404).json({ error: 'Room not found.' });
    return;
  }

  const openMaint = db
    .prepare("SELECT id FROM maintenance_requests WHERE room_id = ? AND status != 'Completed'")
    .get(roomId);

  const now = new Date().toISOString();
  let nextRoomStatus: RoomStatus = room.status;

  if (!['Occupied', 'Booked', 'Under Maintenance', 'Out of Service'].includes(room.status)) {
    if (housekeepingStatus === 'Ready' && !openMaint) {
      nextRoomStatus = 'Available';
    } else if (housekeepingStatus !== 'Ready' && housekeepingStatus !== 'Inspected') {
      nextRoomStatus = 'Cleaning Required';
    }
  }

  db.prepare(
    `UPDATE rooms
     SET housekeeping_status = ?, status = ?, notes = COALESCE(?, notes),
         housekeeping_updated_at = ?, housekeeping_updated_by = ?, updated_at = ?
     WHERE id = ?`
  ).run(housekeepingStatus, nextRoomStatus, notes ?? null, now, staff.id, now, roomId);

  recordAuditLog({
    actorId: staff.id,
    actorEmail: staff.email,
    actorRole: 'STAFF',
    action: 'STAFF_HOUSEKEEPING_UPDATED',
    resourceType: 'ROOM',
    resourceId: roomId,
    outcome: 'SUCCESS',
    req,
    details: { roomNumber: room.room_number, housekeepingStatus, nextRoomStatus },
  });

  res.json({
    ok: true,
    housekeepingStatus,
    roomStatus: nextRoomStatus,
    message: `Room ${room.room_number} housekeeping set to ${housekeepingStatus}.`,
  });
});

// ==================== MAINTENANCE REQUESTS ====================

staffRouter.get('/maintenance-requests', (_req, res) => {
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

staffRouter.post('/maintenance-requests', (req: AuthenticatedRequest, res) => {
  const staff = req.user!;
  const roomId = String(req.body?.roomId || '').trim();
  const issueCategory = String(req.body?.issueCategory || 'Other') as MaintenanceCategory;
  const priority = ['Low', 'Medium', 'High', 'Urgent'].includes(String(req.body?.priority))
    ? String(req.body.priority)
    : 'Medium';
  const description = String(req.body?.description || '').trim();

  if (!roomId || !VALID_MAINT_CATEGORIES.includes(issueCategory) || description.length < 5) {
    res.status(400).json({ error: 'Room, valid issue category, and issue description are required.' });
    return;
  }

  const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId) as any;
  if (!room) {
    res.status(404).json({ error: 'Room not found.' });
    return;
  }

  const id = newId('mreq');
  const now = new Date().toISOString();

  db.transaction(() => {
    db.prepare(
      `INSERT INTO maintenance_requests (
         id, room_id, issue_category, priority, description, status,
         reported_by, reported_by_name, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, 'Reported', ?, ?, ?, ?)`
    ).run(id, roomId, issueCategory, priority, description, staff.id, staff.fullName, now, now);

    // Block room from booking/allocation while maintenance is unresolved
    if (!['Occupied', 'Booked'].includes(room.status)) {
      db.prepare("UPDATE rooms SET status = 'Under Maintenance', updated_at = ? WHERE id = ?").run(now, roomId);
    }
  }).immediate();

  createNotification({
    recipientRole: 'ADMIN',
    title: `Maintenance Reported: Room ${room.room_number}`,
    message: `${issueCategory} (${priority}) — ${description}`,
    category: 'MAINTENANCE',
    linkTab: 'maintenance',
    relatedId: id,
  });

  recordAuditLog({
    actorId: staff.id,
    actorEmail: staff.email,
    actorRole: 'STAFF',
    action: 'STAFF_MAINTENANCE_REPORTED',
    resourceType: 'MAINTENANCE',
    resourceId: id,
    outcome: 'SUCCESS',
    req,
    details: { roomNumber: room.room_number, issueCategory, priority },
  });

  res.status(201).json({ id, message: `Maintenance request logged for Room ${room.room_number}.` });
});

staffRouter.patch('/maintenance-requests/:id', (req: AuthenticatedRequest, res) => {
  const staff = req.user!;
  const reqId = req.params.id;
  const status = String(req.body?.status || '') as MaintenanceRequestStatus;
  const assignedTo = req.body?.assignedTo !== undefined ? String(req.body.assignedTo).trim() : undefined;
  const resolutionNotes =
    req.body?.resolutionNotes !== undefined ? String(req.body.resolutionNotes).trim() : undefined;

  if (!VALID_MAINT_STATUSES.includes(status)) {
    res.status(400).json({ error: 'Invalid maintenance status.' });
    return;
  }

  const existing = db.prepare('SELECT * FROM maintenance_requests WHERE id = ?').get(reqId) as any;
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
    ).run(status, assignedTo ?? null, resolutionNotes ?? null, now, reqId);

    if (status === 'Completed') {
      const remaining = db
        .prepare("SELECT id FROM maintenance_requests WHERE room_id = ? AND status != 'Completed' AND id != ?")
        .get(existing.room_id, reqId);
      if (!remaining) {
        const room = db.prepare('SELECT status, housekeeping_status FROM rooms WHERE id = ?').get(existing.room_id) as any;
        if (room && room.status === 'Under Maintenance') {
          const restoredStatus =
            (room.housekeeping_status || 'Ready') === 'Ready' ? 'Available' : 'Cleaning Required';
          db.prepare('UPDATE rooms SET status = ?, updated_at = ? WHERE id = ?').run(
            restoredStatus,
            now,
            existing.room_id
          );
        }
      }
    } else {
      db.prepare(
        "UPDATE rooms SET status = 'Under Maintenance', updated_at = ? WHERE id = ? AND status IN ('Available', 'Cleaning Required')"
      ).run(now, existing.room_id);
    }
  }).immediate();

  recordAuditLog({
    actorId: staff.id,
    actorEmail: staff.email,
    actorRole: 'STAFF',
    action: 'STAFF_MAINTENANCE_UPDATED',
    resourceType: 'MAINTENANCE',
    resourceId: reqId,
    outcome: 'SUCCESS',
    req,
    details: { status, assignedTo },
  });

  res.json({ ok: true, message: `Maintenance status updated to ${status}.` });
});

// ==================== PRE-CHECK-IN & MODIFICATION REQUESTS ====================

staffRouter.get('/pre-check-ins', (_req, res) => {
  const rows = db
    .prepare(
      `SELECT pci.*, b.booking_code, b.check_in_date, b.check_out_date, b.booking_status, rc.name as category_name
       FROM pre_check_ins pci
       JOIN bookings b ON b.id = pci.booking_id
       JOIN room_categories rc ON rc.id = b.category_id
       ORDER BY CASE pci.status WHEN 'Pending Verification' THEN 1 WHEN 'Submitted' THEN 2 ELSE 3 END, pci.updated_at DESC`
    )
    .all() as any[];

  res.json({
    preCheckIns: rows.map((r) => ({
      id: r.id,
      bookingId: r.booking_id,
      bookingCode: r.booking_code,
      categoryName: r.category_name,
      checkInDate: r.check_in_date,
      checkOutDate: r.check_out_date,
      bookingStatus: r.booking_status,
      guestFullName: r.guest_full_name,
      contactNumber: r.contact_number,
      email: r.email,
      adults: r.adults,
      children: r.children,
      expectedArrivalTime: r.expected_arrival_time,
      idType: r.id_type,
      idMasked: r.id_masked,
      specialRequests: r.special_requests,
      status: r.status,
      staffNotes: r.staff_notes,
      verifiedAt: r.verified_at,
      submittedAt: r.submitted_at,
      updatedAt: r.updated_at,
    })),
  });
});

staffRouter.patch('/pre-check-ins/:id', (req: AuthenticatedRequest, res) => {
  const staff = req.user!;
  const pciId = req.params.id;
  const status = String(req.body?.status || 'Verified');
  const staffNotes = String(req.body?.staffNotes || '').trim().slice(0, 400);

  if (!['Pending Verification', 'Submitted', 'Verified'].includes(status)) {
    res.status(400).json({ error: 'Invalid pre-check-in verification status.' });
    return;
  }

  const existing = db
    .prepare(
      `SELECT pci.*, b.booking_code, b.customer_id
       FROM pre_check_ins pci
       JOIN bookings b ON b.id = pci.booking_id
       WHERE pci.id = ?`
    )
    .get(pciId) as any;

  if (!existing) {
    res.status(404).json({ error: 'Pre-check-in submission not found.' });
    return;
  }

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE pre_check_ins
     SET status = ?, staff_notes = ?, verified_by = ?, verified_at = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    status,
    staffNotes || null,
    status === 'Verified' ? staff.id : null,
    status === 'Verified' ? now : null,
    now,
    pciId
  );

  createNotification({
    recipientUserId: existing.customer_id,
    recipientRole: 'CUSTOMER',
    title: `Pre-Check-In ${status} (${existing.booking_code})`,
    message:
      status === 'Verified'
        ? `Reception verified your Online Pre-Check-In details for ${existing.booking_code}.`
        : `Reception updated your Pre-Check-In status to ${status}.`,
    category: 'PRE_CHECK_IN',
    linkTab: 'pre-check-in',
    relatedId: existing.booking_id,
  });

  recordAuditLog({
    actorId: staff.id,
    actorEmail: staff.email,
    actorRole: 'STAFF',
    action: 'STAFF_PRE_CHECK_IN_REVIEWED',
    resourceType: 'PRE_CHECK_IN',
    resourceId: pciId,
    outcome: 'SUCCESS',
    req,
    details: { bookingCode: existing.booking_code, status },
  });

  res.json({ ok: true, message: `Pre-Check-In marked as ${status}.` });
});

staffRouter.get('/modification-requests', (_req, res) => {
  const rows = db
    .prepare(
      `SELECT m.*, b.booking_code, u.full_name as customer_name
       FROM booking_modification_requests m
       JOIN bookings b ON b.id = m.booking_id
       JOIN users u ON u.id = m.customer_id
       ORDER BY CASE m.status WHEN 'Pending' THEN 1 ELSE 2 END, m.created_at DESC`
    )
    .all() as any[];

  res.json({
    requests: rows.map((r) => ({
      id: r.id,
      bookingId: r.booking_id,
      bookingCode: r.booking_code,
      customerId: r.customer_id,
      customerName: r.customer_name,
      requestType: r.request_type,
      requestedCheckIn: r.requested_check_in,
      requestedCheckOut: r.requested_check_out,
      requestedAdults: r.requested_adults,
      requestedChildren: r.requested_children,
      notes: r.notes,
      status: r.status,
      reviewNote: r.review_note,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    })),
  });
});

staffRouter.patch('/modification-requests/:id', (req: AuthenticatedRequest, res) => {
  const staff = req.user!;
  const status = String(req.body?.status || '') as 'Approved' | 'Rejected';
  const reviewNote = String(req.body?.reviewNote || '').trim();
  if (!['Approved', 'Rejected'].includes(status)) {
    res.status(400).json({ error: 'Status must be Approved or Rejected.' });
    return;
  }

  const row = db
    .prepare(
      `SELECT m.*, b.booking_code FROM booking_modification_requests m JOIN bookings b ON b.id = m.booking_id WHERE m.id = ?`
    )
    .get(req.params.id) as any;
  if (!row) {
    res.status(404).json({ error: 'Modification request not found.' });
    return;
  }

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE booking_modification_requests
     SET status = ?, reviewed_by = ?, review_note = ?, updated_at = ?
     WHERE id = ?`
  ).run(status, staff.id, reviewNote || null, now, row.id);

  createNotification({
    recipientUserId: row.customer_id,
    recipientRole: 'CUSTOMER',
    title: `Booking Modification ${status} (${row.booking_code})`,
    message: reviewNote || `Your modification request for ${row.booking_code} was ${status.toLowerCase()}.`,
    category: 'BOOKING',
    linkTab: 'bookings',
    relatedId: row.booking_id,
  });

  res.json({ ok: true, message: `Modification request ${status.toLowerCase()}.` });
});

// ==================== STAFF SUPPORT TICKETS & NOTIFICATIONS ====================

staffRouter.get('/support-tickets', (_req, res) => {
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

staffRouter.post('/support-tickets/:id/reply', (req: AuthenticatedRequest, res) => {
  const staff = req.user!;
  const message = String(req.body?.message || '').trim();
  const nextStatus = req.body?.status ? String(req.body.status) : 'Waiting for Customer';

  if (message.length < 2) {
    res.status(400).json({ error: 'Reply cannot be empty.' });
    return;
  }

  const ticket = db.prepare('SELECT * FROM support_tickets WHERE id = ?').get(req.params.id) as any;
  if (!ticket) {
    res.status(404).json({ error: 'Support ticket not found.' });
    return;
  }

  const validStatuses = ['Open', 'In Progress', 'Waiting for Customer', 'Resolved', 'Closed'];
  const statusToSet = validStatuses.includes(nextStatus) ? nextStatus : 'Waiting for Customer';
  const now = new Date().toISOString();

  db.transaction(() => {
    db.prepare(
      `INSERT INTO support_messages (id, ticket_id, sender_id, sender_role, sender_name, message, created_at)
       VALUES (?, ?, ?, 'STAFF', ?, ?, ?)`
    ).run(newId('msg'), ticket.id, staff.id, staff.fullName, message, now);

    db.prepare('UPDATE support_tickets SET status = ?, updated_at = ? WHERE id = ?').run(
      statusToSet,
      now,
      ticket.id
    );
  }).immediate();

  createNotification({
    recipientUserId: ticket.customer_id,
    recipientRole: 'CUSTOMER',
    title: `Support Reply (${ticket.ticket_code})`,
    message: `${staff.fullName} responded to "${ticket.subject}".`,
    category: 'SUPPORT',
    linkTab: 'support',
    relatedId: ticket.id,
  });

  res.json({ ok: true, message: 'Response sent to customer.' });
});

staffRouter.patch('/support-tickets/:id/status', (req: AuthenticatedRequest, res) => {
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

staffRouter.get('/notifications', (req: AuthenticatedRequest, res) => {
  const staff = req.user!;
  res.json({ notifications: listNotificationsForUser({ id: staff.id, role: 'STAFF' }) });
});

staffRouter.patch('/notifications/:id/read', (req: AuthenticatedRequest, res) => {
  const staff = req.user!;
  markNotificationRead(req.params.id, { id: staff.id, role: 'STAFF' });
  res.json({ ok: true });
});

staffRouter.post('/notifications/read-all', (req: AuthenticatedRequest, res) => {
  const staff = req.user!;
  markAllNotificationsRead({ id: staff.id, role: 'STAFF' });
  res.json({ ok: true });
});

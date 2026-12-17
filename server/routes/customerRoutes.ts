import express from 'express';
import multer from 'multer';
import { db, newId } from '../db/sqlite.ts';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.ts';
import { encryptSensitiveField, maskIdentificationNumber } from '../utils/crypto.ts';
import { listRoomCategoriesWithStats } from '../services/bookingService.ts';
import { generateQrDataUrl, generateQrPngBuffer, ensureBookingQrToken } from '../services/qrService.ts';
import {
  generateOrGetInvoiceForBooking,
  getInvoiceDtoByBookingId,
  renderInvoicePdfBuffer,
} from '../services/invoiceService.ts';
import {
  listNotificationsForUser,
  markAllNotificationsRead,
  markNotificationRead,
  createNotification,
} from '../services/notificationService.ts';
import { storeRoomImage } from '../services/storageService.ts';
import { recordAuditLog } from '../services/auditService.ts';

export const customerRouter = express.Router();

customerRouter.use(requireAuth(['CUSTOMER']));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});

// ==================== FAVOURITE ROOMS / WISHLIST ====================

customerRouter.get('/favourites', (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const favRows = db
    .prepare('SELECT category_id, created_at FROM favourites WHERE customer_id = ? ORDER BY created_at DESC')
    .all(user.id) as Array<{ category_id: string; created_at: string }>;

  const favIds = favRows.map((f) => f.category_id);
  const categories = listRoomCategoriesWithStats({ includeInactive: false }).filter((c) =>
    favIds.includes(c.id)
  );

  res.json({ favouriteIds: favIds, categories });
});

customerRouter.post('/favourites/:categoryId', (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const categoryId = req.params.categoryId;

  const cat = db.prepare('SELECT id FROM room_categories WHERE id = ? AND is_active = 1').get(categoryId);
  if (!cat) {
    res.status(404).json({ error: 'Room category not found.' });
    return;
  }

  db.prepare(
    `INSERT OR IGNORE INTO favourites (id, customer_id, category_id, created_at)
     VALUES (?, ?, ?, ?)`
  ).run(newId('fav'), user.id, categoryId, new Date().toISOString());

  const favRows = db
    .prepare('SELECT category_id FROM favourites WHERE customer_id = ?')
    .all(user.id) as Array<{ category_id: string }>;

  res.status(201).json({ favouriteIds: favRows.map((f) => f.category_id) });
});

customerRouter.delete('/favourites/:categoryId', (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const categoryId = req.params.categoryId;
  db.prepare('DELETE FROM favourites WHERE customer_id = ? AND category_id = ?').run(user.id, categoryId);

  const favRows = db
    .prepare('SELECT category_id FROM favourites WHERE customer_id = ?')
    .all(user.id) as Array<{ category_id: string }>;

  res.json({ favouriteIds: favRows.map((f) => f.category_id) });
});

// ==================== ONLINE PRE-CHECK-IN ====================

customerRouter.get('/pre-check-ins', (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const rows = db
    .prepare(
      `SELECT pci.*, b.booking_code
       FROM pre_check_ins pci
       JOIN bookings b ON b.id = pci.booking_id
       WHERE pci.customer_id = ?
       ORDER BY pci.updated_at DESC`
    )
    .all(user.id) as any[];

  res.json({
    preCheckIns: rows.map((r) => ({
      id: r.id,
      bookingId: r.booking_id,
      bookingCode: r.booking_code,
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

customerRouter.post('/pre-check-in', (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const bookingId = String(req.body?.bookingId || '').trim();
  const guestFullName = String(req.body?.guestFullName || '').trim();
  const contactNumber = String(req.body?.contactNumber || '').trim();
  const email = String(req.body?.email || '').trim().toLowerCase();
  const adults = Math.max(1, Number(req.body?.adults || 1));
  const children = Math.max(0, Number(req.body?.children || 0));
  const expectedArrivalTime = String(req.body?.expectedArrivalTime || '14:00').trim();
  const idType = String(req.body?.idType || '').trim();
  const idNumberRaw = String(req.body?.idNumber || '').trim();
  const specialRequests = String(req.body?.specialRequests || '').trim().slice(0, 500);

  if (!bookingId || guestFullName.length < 2 || contactNumber.length < 7 || !email.includes('@')) {
    res.status(400).json({ error: 'Valid booking, guest name, phone number, and email are required.' });
    return;
  }
  if (!idType || idNumberRaw.length < 4) {
    res.status(400).json({ error: 'Government ID type and identification number are required for verification.' });
    return;
  }

  const booking = db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId) as any;
  if (!booking || booking.customer_id !== user.id) {
    res.status(404).json({ error: 'Booking not found.' });
    return;
  }
  if (booking.booking_status !== 'Confirmed' || booking.payment_status !== 'Paid') {
    res.status(400).json({
      error: 'Online pre-check-in is available only for confirmed and paid reservations prior to arrival.',
    });
    return;
  }

  const existing = db.prepare('SELECT * FROM pre_check_ins WHERE booking_id = ?').get(bookingId) as any;
  if (existing && existing.status === 'Verified') {
    res.status(409).json({ error: 'Your pre-check-in has already been verified by reception.' });
    return;
  }

  const encrypted = encryptSensitiveField(idNumberRaw);
  const masked = maskIdentificationNumber(idNumberRaw);
  const now = new Date().toISOString();

  if (existing) {
    db.prepare(
      `UPDATE pre_check_ins
       SET guest_full_name = ?, contact_number = ?, email = ?, adults = ?, children = ?,
           expected_arrival_time = ?, id_type = ?, id_number_encrypted = ?, id_masked = ?,
           special_requests = ?, status = 'Pending Verification', updated_at = ?
       WHERE id = ?`
    ).run(
      guestFullName,
      contactNumber,
      email,
      adults,
      children,
      expectedArrivalTime,
      idType,
      encrypted,
      masked,
      specialRequests,
      now,
      existing.id
    );
  } else {
    db.prepare(
      `INSERT INTO pre_check_ins (
         id, booking_id, customer_id, guest_full_name, contact_number, email,
         adults, children, expected_arrival_time, id_type, id_number_encrypted, id_masked,
         special_requests, status, submitted_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending Verification', ?, ?)`
    ).run(
      newId('pci'),
      bookingId,
      user.id,
      guestFullName,
      contactNumber,
      email,
      adults,
      children,
      expectedArrivalTime,
      idType,
      encrypted,
      masked,
      specialRequests,
      now,
      now
    );
  }

  createNotification({
    recipientRole: 'STAFF',
    title: 'New Online Pre-Check-In Submitted',
    message: `${guestFullName} submitted pre-check-in for ${booking.booking_code} (ETA: ${expectedArrivalTime}).`,
    category: 'PRE_CHECK_IN',
    linkTab: 'pre-check-in',
    relatedId: bookingId,
  });

  recordAuditLog({
    actorId: user.id,
    actorEmail: user.email,
    actorRole: 'CUSTOMER',
    action: 'CUSTOMER_PRE_CHECK_IN_SUBMITTED',
    resourceType: 'PRE_CHECK_IN',
    resourceId: bookingId,
    outcome: 'SUCCESS',
    req,
    details: { bookingCode: booking.booking_code, idType, idMasked: masked },
  });

  const saved = db
    .prepare(
      `SELECT pci.*, b.booking_code FROM pre_check_ins pci JOIN bookings b ON b.id = pci.booking_id WHERE pci.booking_id = ?`
    )
    .get(bookingId) as any;

  res.status(201).json({
    preCheckIn: {
      id: saved.id,
      bookingId: saved.booking_id,
      bookingCode: saved.booking_code,
      guestFullName: saved.guest_full_name,
      contactNumber: saved.contact_number,
      email: saved.email,
      adults: saved.adults,
      children: saved.children,
      expectedArrivalTime: saved.expected_arrival_time,
      idType: saved.id_type,
      idMasked: saved.id_masked,
      specialRequests: saved.special_requests,
      status: saved.status,
      submittedAt: saved.submitted_at,
      updatedAt: saved.updated_at,
    },
    message: 'Online Pre-Check-In submitted for staff verification. Physical check-in will still be completed at arrival.',
  });
});

// ==================== QR CODE & PDF INVOICE DOWNLOADS ====================

customerRouter.get('/bookings/:id/qr', async (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const booking = db.prepare('SELECT * FROM bookings WHERE id = ?').get(req.params.id) as any;
  if (!booking || booking.customer_id !== user.id) {
    res.status(404).json({ error: 'Booking not found.' });
    return;
  }
  if (booking.payment_status !== 'Paid' && booking.booking_status !== 'Confirmed' && booking.booking_status !== 'Checked In' && booking.booking_status !== 'Completed') {
    res.status(400).json({ error: 'Booking QR pass is generated once payment is confirmed.' });
    return;
  }

  const qrToken = ensureBookingQrToken(booking.id, booking.booking_code);
  const format = String(req.query.format || 'json');
  if (format === 'png') {
    const png = await generateQrPngBuffer(qrToken);
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Content-Disposition', `attachment; filename="${booking.booking_code}-Reception-QR.png"`);
    res.send(png);
    return;
  }

  const dataUrl = await generateQrDataUrl(qrToken);
  res.json({
    bookingCode: booking.booking_code,
    qrToken,
    qrStatus: booking.qr_status || 'ACTIVE',
    dataUrl,
  });
});

customerRouter.get('/invoices', (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  // Ensure every paid booking has an invoice row
  const paidBookings = db
    .prepare("SELECT id FROM bookings WHERE customer_id = ? AND payment_status IN ('Paid', 'Refunded', 'Partially Refunded')")
    .all(user.id) as Array<{ id: string }>;

  const invoices = paidBookings
    .map((b) => generateOrGetInvoiceForBooking(b.id))
    .filter((inv): inv is NonNullable<typeof inv> => inv !== null)
    .sort((a, b) => b.issuedAt.localeCompare(a.issuedAt));

  res.json({ invoices });
});

customerRouter.get('/bookings/:id/invoice', (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const booking = db.prepare('SELECT * FROM bookings WHERE id = ?').get(req.params.id) as any;
  if (!booking || booking.customer_id !== user.id) {
    res.status(404).json({ error: 'Booking not found.' });
    return;
  }

  const invoice = generateOrGetInvoiceForBooking(booking.id) || getInvoiceDtoByBookingId(booking.id);
  if (!invoice) {
    res.status(404).json({ error: 'Invoice is generated after verified payment.' });
    return;
  }
  res.json({ invoice });
});

customerRouter.get('/bookings/:id/invoice/pdf', async (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const booking = db.prepare('SELECT * FROM bookings WHERE id = ?').get(req.params.id) as any;
  if (!booking || booking.customer_id !== user.id) {
    res.status(404).json({ error: 'Booking not found.' });
    return;
  }

  const invoice = generateOrGetInvoiceForBooking(booking.id) || getInvoiceDtoByBookingId(booking.id);
  if (!invoice) {
    res.status(404).json({ error: 'Invoice PDF is available after verified payment.' });
    return;
  }

  const pdfBuffer = await renderInvoicePdfBuffer(invoice);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${invoice.invoiceNumber}.pdf"`);
  res.send(pdfBuffer);
});

// ==================== CUSTOMER SUPPORT TICKETS ====================

customerRouter.get('/support-tickets', (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const tickets = db
    .prepare(
      `SELECT st.*, b.booking_code
       FROM support_tickets st
       LEFT JOIN bookings b ON b.id = st.booking_id
       WHERE st.customer_id = ?
       ORDER BY st.updated_at DESC`
    )
    .all(user.id) as any[];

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
      customerName: user.fullName,
      customerEmail: user.email,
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

customerRouter.post('/support-tickets', (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const category = String(req.body?.category || 'General Inquiry').trim();
  const subject = String(req.body?.subject || '').trim();
  const message = String(req.body?.message || '').trim();
  const priority = ['Normal', 'High', 'Urgent'].includes(String(req.body?.priority))
    ? String(req.body.priority)
    : 'Normal';
  const bookingId = req.body?.bookingId ? String(req.body.bookingId).trim() : null;

  if (subject.length < 4 || message.length < 6) {
    res.status(400).json({ error: 'Subject and detailed support message are required.' });
    return;
  }

  if (bookingId) {
    const b = db.prepare('SELECT id, customer_id FROM bookings WHERE id = ?').get(bookingId) as any;
    if (!b || b.customer_id !== user.id) {
      res.status(404).json({ error: 'Linked booking not found.' });
      return;
    }
  }

  const id = newId('tkt');
  const ticketCode = `TKT-${Math.floor(100000 + Math.random() * 900000)}`;
  const now = new Date().toISOString();

  db.transaction(() => {
    db.prepare(
      `INSERT INTO support_tickets (id, ticket_code, customer_id, booking_id, category, subject, priority, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'Open', ?, ?)`
    ).run(id, ticketCode, user.id, bookingId, category, subject, priority, now, now);

    db.prepare(
      `INSERT INTO support_messages (id, ticket_id, sender_id, sender_role, sender_name, message, created_at)
       VALUES (?, ?, ?, 'CUSTOMER', ?, ?, ?)`
    ).run(newId('msg'), id, user.id, user.fullName, message, now);
  }).immediate();

  createNotification({
    recipientRole: 'STAFF',
    title: `New Support Ticket ${ticketCode}`,
    message: `${user.fullName}: ${subject}`,
    category: 'SUPPORT',
    linkTab: 'support',
    relatedId: id,
  });
  createNotification({
    recipientRole: 'ADMIN',
    title: `New Support Ticket ${ticketCode}`,
    message: `${user.fullName}: ${subject} (${priority})`,
    category: 'SUPPORT',
    linkTab: 'support',
    relatedId: id,
  });

  res.status(201).json({ id, ticketCode, message: `Support ticket ${ticketCode} submitted.` });
});

customerRouter.post('/support-tickets/:id/reply', (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const ticketId = req.params.id;
  const message = String(req.body?.message || '').trim();
  if (message.length < 2) {
    res.status(400).json({ error: 'Reply message cannot be empty.' });
    return;
  }

  const ticket = db.prepare('SELECT * FROM support_tickets WHERE id = ?').get(ticketId) as any;
  if (!ticket || ticket.customer_id !== user.id) {
    res.status(404).json({ error: 'Support ticket not found.' });
    return;
  }

  const now = new Date().toISOString();
  db.transaction(() => {
    db.prepare(
      `INSERT INTO support_messages (id, ticket_id, sender_id, sender_role, sender_name, message, created_at)
       VALUES (?, ?, ?, 'CUSTOMER', ?, ?, ?)`
    ).run(newId('msg'), ticketId, user.id, user.fullName, message, now);

    db.prepare(
      `UPDATE support_tickets
       SET status = CASE WHEN status = 'Waiting for Customer' THEN 'Open' ELSE status END, updated_at = ?
       WHERE id = ?`
    ).run(now, ticketId);
  }).immediate();

  createNotification({
    recipientRole: 'STAFF',
    title: `Customer Replied (${ticket.ticket_code})`,
    message: `${user.fullName} replied on ticket "${ticket.subject}".`,
    category: 'SUPPORT',
    linkTab: 'support',
    relatedId: ticketId,
  });

  res.json({ ok: true, message: 'Reply added to ticket.' });
});

// ==================== MODIFICATION REQUESTS & REVIEW EDITING ====================

customerRouter.get('/modification-requests', (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const rows = db
    .prepare(
      `SELECT m.*, b.booking_code
       FROM booking_modification_requests m
       JOIN bookings b ON b.id = m.booking_id
       WHERE m.customer_id = ?
       ORDER BY m.created_at DESC`
    )
    .all(user.id) as any[];

  res.json({
    requests: rows.map((r) => ({
      id: r.id,
      bookingId: r.booking_id,
      bookingCode: r.booking_code,
      customerId: r.customer_id,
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

customerRouter.post('/reviews/upload-photo', upload.single('image'), async (req: AuthenticatedRequest, res) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'Please select a review image (JPEG, PNG, or WebP).' });
      return;
    }
    const stored = await storeRoomImage(req.file);
    res.status(201).json(stored);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Photo upload failed.' });
  }
});

customerRouter.get('/reviews/mine', (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const rows = db
    .prepare(
      `SELECT rv.*, rc.name as category_name
       FROM reviews rv
       JOIN room_categories rc ON rc.id = rv.category_id
       WHERE rv.customer_id = ?
       ORDER BY rv.created_at DESC`
    )
    .all(user.id) as any[];

  res.json({
    reviews: rows.map((r) => ({
      id: r.id,
      bookingId: r.booking_id,
      categoryId: r.category_id,
      categoryName: r.category_name,
      customerName: user.fullName,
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
      adminResponse: r.admin_response,
      respondedAt: r.responded_at,
      createdAt: r.created_at,
    })),
  });
});

customerRouter.put('/bookings/:bookingId/review', (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const bookingId = req.params.bookingId;
  const rating = Number(req.body?.rating || 0);
  const title = String(req.body?.title || '').trim().slice(0, 120);
  const comment = String(req.body?.comment || '').trim().slice(0, 1000);
  const photoUrls = Array.isArray(req.body?.photoUrls)
    ? req.body.photoUrls.map((u: unknown) => String(u).trim()).filter(Boolean).slice(0, 4)
    : [];

  if (!Number.isInteger(rating) || rating < 1 || rating > 5 || title.length < 3 || comment.length < 10) {
    res.status(400).json({ error: 'Valid rating (1-5), headline, and comment are required.' });
    return;
  }

  const existing = db.prepare('SELECT * FROM reviews WHERE booking_id = ? AND customer_id = ?').get(bookingId, user.id) as any;
  if (!existing) {
    res.status(404).json({ error: 'Existing review not found for this booking.' });
    return;
  }

  db.prepare(
    `UPDATE reviews
     SET rating = ?, title = ?, comment = ?, photo_urls_json = ?, updated_at = ?
     WHERE id = ?`
  ).run(rating, title, comment, JSON.stringify(photoUrls), new Date().toISOString(), existing.id);

  res.json({ message: 'Your review has been updated.' });
});

// ==================== CUSTOMER NOTIFICATIONS ====================

customerRouter.get('/notifications', (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  res.json({ notifications: listNotificationsForUser({ id: user.id, role: 'CUSTOMER' }) });
});

customerRouter.patch('/notifications/:id/read', (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  markNotificationRead(req.params.id, { id: user.id, role: 'CUSTOMER' });
  res.json({ ok: true });
});

customerRouter.post('/notifications/read-all', (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  markAllNotificationsRead({ id: user.id, role: 'CUSTOMER' });
  res.json({ ok: true });
});

import crypto from 'node:crypto';
import express from 'express';
import { db, newId } from '../db/sqlite.ts';
import { env, getSupportedPaymentMethods, isRazorpayConfigured } from '../config/env.ts';
import {
  computeRazorpayPaymentSignature,
  generateBookingCode,
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
} from '../utils/crypto.ts';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.ts';
import {
  calculateNights,
  getCategoryAvailability,
  getTodayIsoDate,
  isValidIsoDate,
  sanitizeBookingForCustomer,
  type RawBookingRow,
} from '../services/bookingService.ts';
import {
  calculateMultiPeriodPricingWithCoupon,
  listEligibleCouponsForCustomer,
  redeemCouponForBooking,
  releaseCouponReservationForBooking,
  reserveCouponForBookingTx,
  validateCouponForBooking,
} from '../services/couponService.ts';
import { calculateMultiPeriodPricing } from '../services/pricingService.ts';
import {
  ensureBookingQrToken,
  generateQrDataUrl,
  generateQrPngBuffer,
} from '../services/qrService.ts';
import {
  generateOrGetInvoiceForBooking,
  getHotelBusinessConfig,
  renderInvoicePdfBuffer,
} from '../services/invoiceService.ts';
import { processBookingCancellationAndRefund } from '../services/refundService.ts';
import { createNotification } from '../services/notificationService.ts';
import { recordAuditLog } from '../services/auditService.ts';
import {
  sendBookingConfirmationEmail,
  type CustomerBookingEmailPayload,
} from '../services/emailService.ts';

export const bookingRouter = express.Router();

const SANDBOX_SIGNING_SECRET = crypto
  .createHmac('sha256', env.sessionSecret)
  .update('blissful_abodes_razorpay_sandbox')
  .digest('hex');

const BOOKING_SELECT_SQL = `
  SELECT b.*,
         rc.name as category_name,
         rc.image_url as category_image_url,
         (SELECT COUNT(*) FROM reviews rv WHERE rv.booking_id = b.id) as has_review
  FROM bookings b
  JOIN room_categories rc ON rc.id = b.category_id
`;

function sanitizePaymentMethod(raw: unknown): string {
  const val = String(raw || 'UPI').trim();
  const supported = getSupportedPaymentMethods();
  const matched = supported.find((m) => m.toLowerCase() === val.toLowerCase());
  return matched || 'UPI';
}

async function createGatewayOrder(args: {
  amountInr: number;
  bookingCode: string;
  bookingId: string;
}): Promise<{
  gateway: string;
  orderId: string;
  amountPaise: number;
  currency: string;
  keyId: string | null;
  gatewayMode: 'razorpay_live' | 'sandbox_verification';
}> {
  const amountPaise = Math.round(args.amountInr * 100);

  if (isRazorpayConfigured()) {
    const auth = Buffer.from(`${env.razorpayKeyId}:${env.razorpayKeySecret}`).toString('base64');
    const resp = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: amountPaise,
        currency: 'INR',
        receipt: args.bookingCode,
        notes: {
          booking_id: args.bookingId,
          booking_code: args.bookingCode,
        },
      }),
    });
    const data = (await resp.json().catch(() => ({}))) as { id?: string; error?: { description?: string } };
    if (!resp.ok || !data.id) {
      throw new Error(data.error?.description || 'Failed to initialize Razorpay order.');
    }
    return {
      gateway: 'razorpay',
      orderId: data.id,
      amountPaise,
      currency: 'INR',
      keyId: env.razorpayKeyId,
      gatewayMode: 'razorpay_live',
    };
  }

  if (env.nodeEnv === 'production') {
    throw new Error('Payment gateway credentials (RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET) are not configured.');
  }

  return {
    gateway: 'razorpay_sandbox',
    orderId: `order_sbx_${crypto.randomBytes(8).toString('hex')}`,
    amountPaise,
    currency: 'INR',
    keyId: null,
    gatewayMode: 'sandbox_verification',
  };
}

function buildEmailPayload(row: RawBookingRow): CustomerBookingEmailPayload {
  return {
    bookingId: row.id,
    bookingCode: row.booking_code,
    customerId: row.customer_id,
    customerName: row.guest_name,
    customerEmail: row.guest_email,
    categoryName: row.category_name,
    checkInDate: row.check_in_date,
    checkOutDate: row.check_out_date,
    nights: row.nights,
    adults: row.adults,
    children: row.children,
    roomsCount: row.rooms_count,
    originalAmount: row.original_amount ?? row.subtotal_amount + (row.additional_charges || 0) + row.tax_amount,
    discountAmount: row.discount_amount ?? 0,
    couponCode: row.coupon_code || null,
    totalAmount: row.total_amount,
    paymentStatus: row.payment_status,
    bookingStatus: row.booking_status,
    refundAmount: row.refund_amount,
    cancellationReason: row.cancellation_reason,
    qrToken: row.qr_token || null,
  };
}

async function dispatchConfirmationBundle(row: RawBookingRow): Promise<{
  id?: string;
  provider: string;
  status: string;
  errorMessage?: string | null;
}> {
  try {
    const qrToken = ensureBookingQrToken(row.id, row.booking_code);
    const [qrDataUrl, qrPngBuffer] = await Promise.all([
      generateQrDataUrl(qrToken),
      generateQrPngBuffer(qrToken),
    ]);
    const invoice = generateOrGetInvoiceForBooking(row.id);
    const invoicePdfBuffer = invoice ? await renderInvoicePdfBuffer(invoice) : null;

    return await sendBookingConfirmationEmail({
      ...buildEmailPayload(row),
      qrToken,
      qrDataUrl,
      qrPngBuffer,
      invoiceNumber: invoice?.invoiceNumber || null,
      invoicePdfBuffer,
    });
  } catch (err) {
    return {
      provider: 'email_dispatch',
      status: 'FAILED',
      errorMessage: err instanceof Error ? err.message : 'Unable to send confirmation email',
    };
  }
}

function finalizeVerifiedPaymentTx(args: {
  bookingId: string;
  orderId: string;
  paymentId: string;
  signature: string;
  method?: string;
  verifiedVia: string;
}): { bookingRow: RawBookingRow; newlyConfirmed: boolean } {
  const now = new Date().toISOString();

  const result = db
    .transaction(() => {
      const booking = db.prepare(`${BOOKING_SELECT_SQL} WHERE b.id = ?`).get(args.bookingId) as
        | RawBookingRow
        | undefined;
      if (!booking) {
        throw new Error('BOOKING_NOT_FOUND');
      }

      const payment = db
        .prepare('SELECT * FROM payments WHERE booking_id = ? AND gateway_order_id = ?')
        .get(args.bookingId, args.orderId) as any;

      if (!payment) {
        throw new Error('PAYMENT_ORDER_NOT_FOUND');
      }

      if (booking.payment_status === 'Paid' && booking.booking_status === 'Confirmed') {
        return { bookingRow: booking, newlyConfirmed: false };
      }

      if (booking.booking_status === 'Cancelled') {
        throw new Error('BOOKING_CANCELLED');
      }

      if (booking.booking_status === 'Payment Failed') {
        const avail = getCategoryAvailability(
          booking.category_id,
          booking.check_in_date,
          booking.check_out_date
        );
        if (avail.availableRoomsCount < booking.rooms_count) {
          throw new Error('INSUFFICIENT_INVENTORY');
        }
      }

      db.prepare(
        `UPDATE payments
         SET gateway_payment_id = ?, gateway_signature = ?, method = COALESCE(?, method),
             status = 'Paid', failure_reason = NULL, verified_via = ?, updated_at = ?
         WHERE id = ?`
      ).run(args.paymentId, args.signature, args.method || null, args.verifiedVia, now, payment.id);

      db.prepare(
        `UPDATE bookings
         SET booking_status = 'Confirmed', payment_status = 'Paid', qr_status = 'ACTIVE', expires_at = NULL, updated_at = ?
         WHERE id = ?`
      ).run(now, booking.id);

      redeemCouponForBooking(booking.id, now);

      const updated = db.prepare(`${BOOKING_SELECT_SQL} WHERE b.id = ?`).get(booking.id) as RawBookingRow;
      return { bookingRow: updated, newlyConfirmed: true };
    })
    .immediate();

  if (result.newlyConfirmed) {
    ensureBookingQrToken(result.bookingRow.id, result.bookingRow.booking_code);
    generateOrGetInvoiceForBooking(result.bookingRow.id);

    createNotification({
      recipientUserId: result.bookingRow.customer_id,
      recipientRole: 'CUSTOMER',
      title: `Booking Confirmed (${result.bookingRow.booking_code})`,
      message: `Your payment of INR ${result.bookingRow.total_amount.toLocaleString('en-IN')} is verified. Your QR reception pass & PDF invoice are ready.`,
      category: 'BOOKING',
      linkTab: 'bookings',
      relatedId: result.bookingRow.id,
    });
    createNotification({
      recipientRole: 'STAFF',
      title: `New Confirmed Arrival (${result.bookingRow.booking_code})`,
      message: `${result.bookingRow.guest_name} booked ${result.bookingRow.category_name} (${result.bookingRow.check_in_date} to ${result.bookingRow.check_out_date}).`,
      category: 'BOOKING',
      linkTab: 'arrivals',
      relatedId: result.bookingRow.id,
    });
    createNotification({
      recipientRole: 'ADMIN',
      title: `New Paid Booking (${result.bookingRow.booking_code})`,
      message: `${result.bookingRow.guest_name} paid INR ${result.bookingRow.total_amount.toLocaleString('en-IN')} via ${args.method || 'Gateway'}.`,
      category: 'PAYMENT',
      linkTab: 'bookings',
      relatedId: result.bookingRow.id,
    });

    const refreshed = db.prepare(`${BOOKING_SELECT_SQL} WHERE b.id = ?`).get(result.bookingRow.id) as RawBookingRow;
    return { bookingRow: refreshed, newlyConfirmed: true };
  }

  return result;
}

bookingRouter.get('/coupons/eligible', requireAuth(['CUSTOMER']), (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const categoryId = String(req.query.categoryId || '').trim();
  const checkInDate = String(req.query.checkInDate || '').trim();
  const checkOutDate = String(req.query.checkOutDate || '').trim();
  const roomsCount = Math.max(1, Number(req.query.roomsCount || 1));

  const cat = db.prepare('SELECT * FROM room_categories WHERE id = ? AND is_active = 1').get(categoryId) as any;
  if (!cat) {
    res.status(404).json({ error: 'Room category not found.' });
    return;
  }

  let subtotalAmount = Math.round(cat.price_per_night * roomsCount);
  if (isValidIsoDate(checkInDate) && isValidIsoDate(checkOutDate) && checkOutDate > checkInDate) {
    subtotalAmount = calculateMultiPeriodPricing(categoryId, checkInDate, checkOutDate, roomsCount, 0).subtotalAmount;
  }

  const coupons = listEligibleCouponsForCustomer({
    customerId: user.id,
    categoryId,
    subtotalAmount,
    todayIso: getTodayIsoDate(),
  });

  res.json({ coupons, subtotalAmount });
});

bookingRouter.post('/coupons/validate', requireAuth(['CUSTOMER']), (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const couponCode = String(req.body?.couponCode || '').trim().toUpperCase();
  const categoryId = String(req.body?.categoryId || '').trim();
  const checkInDate = String(req.body?.checkInDate || '').trim();
  const checkOutDate = String(req.body?.checkOutDate || '').trim();
  const roomsCount = Math.max(1, Number(req.body?.roomsCount || 1));
  const bookingId = req.body?.bookingId ? String(req.body.bookingId).trim() : undefined;

  const cat = db.prepare('SELECT * FROM room_categories WHERE id = ? AND is_active = 1').get(categoryId) as any;
  if (!cat) {
    res.status(404).json({ valid: false, error: 'Selected room category not found.' });
    return;
  }

  const validDates = isValidIsoDate(checkInDate) && isValidIsoDate(checkOutDate) && checkOutDate > checkInDate;
  const multi = validDates
    ? calculateMultiPeriodPricing(categoryId, checkInDate, checkOutDate, roomsCount, 0)
    : {
        subtotalAmount: Math.round(cat.price_per_night * roomsCount),
        effectivePricePerNight: cat.price_per_night,
      };

  const validation = validateCouponForBooking({
    couponCode,
    customerId: user.id,
    categoryId,
    subtotalAmount: multi.subtotalAmount,
    todayIso: getTodayIsoDate(),
    excludeBookingId: bookingId,
  });

  if (!validation.valid) {
    res.status(400).json({ valid: false, error: validation.error });
    return;
  }

  const pricing = calculateMultiPeriodPricingWithCoupon({
    subtotalAmount: multi.subtotalAmount,
    effectiveNightlyRate: multi.effectivePricePerNight,
    coupon: validation.coupon,
  });

  res.json({
    valid: true,
    coupon: validation.coupon,
    pricing,
  });
});

bookingRouter.post('/bookings/initiate', requireAuth(['CUSTOMER']), async (req: AuthenticatedRequest, res) => {
  try {
    const user = req.user!;
    const categoryId = String(req.body?.categoryId || '').trim();
    const checkInDate = String(req.body?.checkInDate || '').trim();
    const checkOutDate = String(req.body?.checkOutDate || '').trim();
    const adults = Math.max(1, Number(req.body?.adults || 1));
    const children = Math.max(0, Number(req.body?.children || 0));
    const roomsCount = Math.max(1, Number(req.body?.roomsCount || 1));
    const guestName = String(req.body?.guestName || user.fullName).trim();
    const guestEmail = String(req.body?.guestEmail || user.email).trim().toLowerCase();
    const guestPhone = String(req.body?.guestPhone || user.phone).trim();
    const specialRequests = String(req.body?.specialRequests || '').trim().slice(0, 500);
    const paymentMethod = sanitizePaymentMethod(req.body?.paymentMethod);
    const couponCode = String(req.body?.couponCode || '').trim().toUpperCase();

    if (!categoryId || !isValidIsoDate(checkInDate) || !isValidIsoDate(checkOutDate)) {
      res.status(400).json({ error: 'Valid room category and stay dates are required.' });
      return;
    }
    if (checkInDate < getTodayIsoDate() || checkOutDate <= checkInDate) {
      res.status(400).json({ error: 'Please select valid future check-in and check-out dates.' });
      return;
    }
    if (guestName.length < 2 || !guestEmail.includes('@') || guestPhone.length < 7) {
      res.status(400).json({ error: 'Complete guest contact details are required.' });
      return;
    }

    const nights = calculateNights(checkInDate, checkOutDate);
    if (nights < 1 || nights > 60) {
      res.status(400).json({ error: 'Stay length must be between 1 and 60 nights.' });
      return;
    }

    const bookingId = newId('bkg');
    const bookingCode = generateBookingCode();
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 1000 * 60 * 15).toISOString();
    const biz = getHotelBusinessConfig();
    const cancellationDeadline = new Date(
      new Date(`${checkInDate}T14:00:00Z`).getTime() - biz.cancellationFullRefundHours * 60 * 60 * 1000
    ).toISOString();

    const reservation = db
      .transaction(() => {
        const cat = db
          .prepare('SELECT * FROM room_categories WHERE id = ? AND is_active = 1')
          .get(categoryId) as any;
        if (!cat) {
          throw new Error('CATEGORY_NOT_FOUND');
        }

        const totalGuests = adults + children;
        if (
          totalGuests > cat.max_occupancy * roomsCount ||
          adults > cat.max_adults * roomsCount ||
          children > cat.max_children * roomsCount
        ) {
          throw new Error('OCCUPANCY_EXCEEDED');
        }

        const avail = getCategoryAvailability(categoryId, checkInDate, checkOutDate);
        if (avail.availableRoomsCount < roomsCount) {
          throw new Error('INSUFFICIENT_INVENTORY');
        }

        const multi = calculateMultiPeriodPricing(categoryId, checkInDate, checkOutDate, roomsCount, 0);

        let appliedCoupon = null;
        if (couponCode) {
          const check = validateCouponForBooking({
            couponCode,
            customerId: user.id,
            categoryId,
            subtotalAmount: multi.subtotalAmount,
            todayIso: getTodayIsoDate(),
          });
          if (!check.valid) {
            throw new Error(`COUPON_INVALID:${check.error}`);
          }
          appliedCoupon = check.coupon;
        }

        const pricing = calculateMultiPeriodPricingWithCoupon({
          subtotalAmount: multi.subtotalAmount,
          effectiveNightlyRate: multi.effectivePricePerNight,
          additionalCharges: multi.additionalCharges,
          coupon: appliedCoupon,
        });

        db.prepare(`
          INSERT INTO bookings (
            id, booking_code, customer_id, category_id, guest_name, guest_email, guest_phone,
            check_in_date, check_out_date, nights, adults, children, rooms_count,
            price_per_night, subtotal_amount, additional_charges, tax_amount, original_amount, discount_amount,
            coupon_id, coupon_code, total_amount, nightly_breakdown_json, special_requests,
            booking_status, payment_status, cancellation_deadline, expires_at, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending Payment', 'Pending', ?, ?, ?, ?)
        `).run(
          bookingId,
          bookingCode,
          user.id,
          categoryId,
          guestName,
          guestEmail,
          guestPhone,
          checkInDate,
          checkOutDate,
          nights,
          adults,
          children,
          roomsCount,
          multi.effectivePricePerNight,
          pricing.subtotalAmount,
          pricing.additionalCharges,
          pricing.taxAmount,
          pricing.originalAmount,
          pricing.discountAmount,
          appliedCoupon ? appliedCoupon.id : null,
          appliedCoupon ? appliedCoupon.couponCode : null,
          pricing.totalAmount,
          JSON.stringify(multi.nightlyBreakdown),
          specialRequests,
          cancellationDeadline,
          expiresAt,
          now,
          now
        );

        if (appliedCoupon) {
          reserveCouponForBookingTx({
            coupon: appliedCoupon,
            customerId: user.id,
            bookingId,
            discountAmount: pricing.discountAmount,
            nowIso: now,
          });
        }

        return { totalAmount: pricing.totalAmount, couponCode: appliedCoupon?.couponCode || null };
      })
      .immediate();

    let orderInfo;
    try {
      orderInfo = await createGatewayOrder({
        amountInr: reservation.totalAmount,
        bookingCode,
        bookingId,
      });
    } catch (gatewayErr) {
      const failNow = new Date().toISOString();
      db.prepare("UPDATE bookings SET booking_status = 'Payment Failed', updated_at = ? WHERE id = ?").run(
        failNow,
        bookingId
      );
      releaseCouponReservationForBooking(bookingId, failNow);
      throw gatewayErr;
    }

    db.prepare(`
      INSERT INTO payments (
        id, booking_id, customer_id, gateway, gateway_order_id, method,
        amount, currency, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Pending', ?, ?)
    `).run(
      newId('pay'),
      bookingId,
      user.id,
      orderInfo.gateway,
      orderInfo.orderId,
      paymentMethod,
      reservation.totalAmount,
      orderInfo.currency,
      now,
      now
    );

    const row = db.prepare(`${BOOKING_SELECT_SQL} WHERE b.id = ?`).get(bookingId) as RawBookingRow;
    recordAuditLog({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'BOOKING_INITIATED',
      resourceType: 'BOOKING',
      resourceId: bookingId,
      outcome: 'SUCCESS',
      req,
      details: {
        bookingCode,
        categoryId,
        roomsCount,
        paymentMethod,
        couponCode: reservation.couponCode,
        totalAmount: reservation.totalAmount,
      },
    });

    res.status(201).json({
      booking: sanitizeBookingForCustomer(row),
      paymentOrder: {
        orderId: orderInfo.orderId,
        amountPaise: orderInfo.amountPaise,
        currency: orderInfo.currency,
        keyId: orderInfo.keyId,
        gatewayMode: orderInfo.gatewayMode,
      },
    });
  } catch (err) {
    const code = err instanceof Error ? err.message : '';
    if (code === 'CATEGORY_NOT_FOUND') {
      res.status(404).json({ error: 'Selected room category is unavailable.' });
      return;
    }
    if (code === 'OCCUPANCY_EXCEEDED') {
      res.status(400).json({ error: 'Guest count exceeds maximum occupancy for selected rooms.' });
      return;
    }
    if (code === 'INSUFFICIENT_INVENTORY') {
      res.status(409).json({
        error: 'Selected rooms are no longer available for those dates. Please choose another category or date.',
      });
      return;
    }
    if (code.startsWith('COUPON_INVALID:')) {
      res.status(400).json({ error: code.slice('COUPON_INVALID:'.length) });
      return;
    }
    console.error('Booking initiate error:', err);
    res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to initiate booking.' });
  }
});

bookingRouter.post(
  '/bookings/:id/apply-coupon',
  requireAuth(['CUSTOMER']),
  async (req: AuthenticatedRequest, res) => {
    try {
      const user = req.user!;
      const bookingId = req.params.id;
      const couponCode = String(req.body?.couponCode || '').trim().toUpperCase();
      const paymentMethod = sanitizePaymentMethod(req.body?.paymentMethod);

      const booking = db.prepare(`${BOOKING_SELECT_SQL} WHERE b.id = ?`).get(bookingId) as
        | RawBookingRow
        | undefined;
      if (!booking || booking.customer_id !== user.id) {
        res.status(404).json({ error: 'Booking not found.' });
        return;
      }
      if (booking.payment_status === 'Paid' || !['Pending Payment', 'Payment Failed'].includes(booking.booking_status)) {
        res.status(409).json({ error: 'Coupons can only be updated before payment is completed.' });
        return;
      }

      const now = new Date().toISOString();
      const newExpiry = new Date(Date.now() + 1000 * 60 * 15).toISOString();

      const updatedPricing = db
        .transaction(() => {
          const avail = getCategoryAvailability(
            booking.category_id,
            booking.check_in_date,
            booking.check_out_date
          );
          if (avail.availableRoomsCount < booking.rooms_count) {
            throw new Error('INSUFFICIENT_INVENTORY');
          }

          let appliedCoupon = null;
          if (couponCode) {
            const check = validateCouponForBooking({
              couponCode,
              customerId: user.id,
              categoryId: booking.category_id,
              subtotalAmount: booking.subtotal_amount,
              todayIso: getTodayIsoDate(),
              excludeBookingId: booking.id,
            });
            if (!check.valid) {
              throw new Error(`COUPON_INVALID:${check.error}`);
            }
            appliedCoupon = check.coupon;
          } else {
            releaseCouponReservationForBooking(booking.id, now);
          }

          const pricing = calculateMultiPeriodPricingWithCoupon({
            subtotalAmount: booking.subtotal_amount,
            effectiveNightlyRate: booking.price_per_night,
            additionalCharges: booking.additional_charges || 0,
            coupon: appliedCoupon,
          });

          db.prepare(
            `UPDATE bookings
             SET original_amount = ?, discount_amount = ?, coupon_id = ?, coupon_code = ?, total_amount = ?,
                 booking_status = 'Pending Payment', payment_status = 'Pending', expires_at = ?, updated_at = ?
             WHERE id = ?`
          ).run(
            pricing.originalAmount,
            pricing.discountAmount,
            appliedCoupon ? appliedCoupon.id : null,
            appliedCoupon ? appliedCoupon.couponCode : null,
            pricing.totalAmount,
            newExpiry,
            now,
            booking.id
          );

          if (appliedCoupon) {
            reserveCouponForBookingTx({
              coupon: appliedCoupon,
              customerId: user.id,
              bookingId: booking.id,
              discountAmount: pricing.discountAmount,
              nowIso: now,
            });
          }

          return pricing;
        })
        .immediate();

      const orderInfo = await createGatewayOrder({
        amountInr: updatedPricing.totalAmount,
        bookingCode: booking.booking_code,
        bookingId: booking.id,
      });

      db.prepare(`
        INSERT INTO payments (
          id, booking_id, customer_id, gateway, gateway_order_id, method,
          amount, currency, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Pending', ?, ?)
      `).run(
        newId('pay'),
        booking.id,
        user.id,
        orderInfo.gateway,
        orderInfo.orderId,
        paymentMethod,
        updatedPricing.totalAmount,
        orderInfo.currency,
        now,
        now
      );

      const updated = db.prepare(`${BOOKING_SELECT_SQL} WHERE b.id = ?`).get(booking.id) as RawBookingRow;
      res.json({
        booking: sanitizeBookingForCustomer(updated),
        paymentOrder: {
          orderId: orderInfo.orderId,
          amountPaise: orderInfo.amountPaise,
          currency: orderInfo.currency,
          keyId: orderInfo.keyId,
          gatewayMode: orderInfo.gatewayMode,
        },
        message: couponCode
          ? `Coupon ${couponCode} applied. Final payable amount updated.`
          : 'Coupon removed. Original booking total restored.',
      });
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'INSUFFICIENT_INVENTORY') {
        res.status(409).json({ error: 'Rooms are no longer available for these dates.' });
        return;
      }
      if (code.startsWith('COUPON_INVALID:')) {
        res.status(400).json({ error: code.slice('COUPON_INVALID:'.length) });
        return;
      }
      res.status(500).json({ error: 'Unable to update coupon for booking.' });
    }
  }
);

bookingRouter.post('/payments/retry', requireAuth(['CUSTOMER']), async (req: AuthenticatedRequest, res) => {
  try {
    const user = req.user!;
    const bookingId = String(req.body?.bookingId || '').trim();
    const paymentMethod = sanitizePaymentMethod(req.body?.paymentMethod);

    const booking = db.prepare(`${BOOKING_SELECT_SQL} WHERE b.id = ?`).get(bookingId) as
      | RawBookingRow
      | undefined;

    if (!booking || booking.customer_id !== user.id) {
      res.status(404).json({ error: 'Booking not found.' });
      return;
    }
    if (booking.payment_status === 'Paid' || booking.booking_status === 'Confirmed') {
      res.status(409).json({ error: 'This booking is already paid and confirmed.' });
      return;
    }
    if (booking.booking_status === 'Cancelled') {
      res.status(400).json({ error: 'Cancelled bookings cannot be retried.' });
      return;
    }

    db.transaction(() => {
      const avail = getCategoryAvailability(
        booking.category_id,
        booking.check_in_date,
        booking.check_out_date
      );
      if (avail.availableRoomsCount < booking.rooms_count) {
        throw new Error('INSUFFICIENT_INVENTORY');
      }
      const now = new Date().toISOString();
      if (booking.coupon_code) {
        const check = validateCouponForBooking({
          couponCode: booking.coupon_code,
          customerId: user.id,
          categoryId: booking.category_id,
          subtotalAmount: booking.subtotal_amount,
          todayIso: getTodayIsoDate(),
          excludeBookingId: booking.id,
        });
        if (!check.valid) {
          throw new Error(`COUPON_INVALID:${check.error}`);
        }
        reserveCouponForBookingTx({
          coupon: check.coupon,
          customerId: user.id,
          bookingId: booking.id,
          discountAmount: check.discountAmount,
          nowIso: now,
        });
      }
      const newExpiry = new Date(Date.now() + 1000 * 60 * 15).toISOString();
      db.prepare(
        `UPDATE bookings SET booking_status = 'Pending Payment', payment_status = 'Pending', expires_at = ?, updated_at = ? WHERE id = ?`
      ).run(newExpiry, now, booking.id);
    }).immediate();

    const orderInfo = await createGatewayOrder({
      amountInr: booking.total_amount,
      bookingCode: booking.booking_code,
      bookingId: booking.id,
    });

    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO payments (
        id, booking_id, customer_id, gateway, gateway_order_id, method,
        amount, currency, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Pending', ?, ?)
    `).run(
      newId('pay'),
      booking.id,
      user.id,
      orderInfo.gateway,
      orderInfo.orderId,
      paymentMethod,
      booking.total_amount,
      orderInfo.currency,
      now,
      now
    );

    const updated = db.prepare(`${BOOKING_SELECT_SQL} WHERE b.id = ?`).get(booking.id) as RawBookingRow;
    res.json({
      booking: sanitizeBookingForCustomer(updated),
      paymentOrder: {
        orderId: orderInfo.orderId,
        amountPaise: orderInfo.amountPaise,
        currency: orderInfo.currency,
        keyId: orderInfo.keyId,
        gatewayMode: orderInfo.gatewayMode,
      },
    });
  } catch (err) {
    const code = err instanceof Error ? err.message : '';
    if (code === 'INSUFFICIENT_INVENTORY') {
      res.status(409).json({ error: 'Rooms are no longer available for these dates.' });
      return;
    }
    if (code.startsWith('COUPON_INVALID:')) {
      res.status(409).json({ error: `${code.slice('COUPON_INVALID:'.length)} Please remove the coupon to retry.` });
      return;
    }
    res.status(500).json({ error: 'Unable to retry payment.' });
  }
});

bookingRouter.post(
  '/payments/sandbox-gateway-callback',
  requireAuth(['CUSTOMER']),
  async (req: AuthenticatedRequest, res) => {
    if (isRazorpayConfigured() || env.nodeEnv === 'production') {
      res.status(403).json({ error: 'Sandbox simulation is disabled when live Razorpay gateway is active.' });
      return;
    }

    const user = req.user!;
    const bookingId = String(req.body?.bookingId || '').trim();
    const orderId = String(req.body?.orderId || '').trim();
    const method = sanitizePaymentMethod(req.body?.method);
    const simulateOutcome = req.body?.simulateOutcome === 'failure' ? 'failure' : 'success';

    const booking = db.prepare(`${BOOKING_SELECT_SQL} WHERE b.id = ?`).get(bookingId) as
      | RawBookingRow
      | undefined;
    if (!booking || booking.customer_id !== user.id) {
      res.status(404).json({ error: 'Booking not found.' });
      return;
    }

    const payment = db
      .prepare('SELECT * FROM payments WHERE booking_id = ? AND gateway_order_id = ?')
      .get(bookingId, orderId) as any;
    if (!payment || payment.gateway !== 'razorpay_sandbox') {
      res.status(400).json({ error: 'Invalid sandbox payment order.' });
      return;
    }

    if (simulateOutcome === 'failure') {
      const now = new Date().toISOString();
      db.transaction(() => {
        db.prepare(
          `UPDATE payments SET status = 'Failed', method = ?, failure_reason = ?, verified_via = 'sandbox_gateway', updated_at = ? WHERE id = ?`
        ).run(method, 'Bank authorization declined (simulated failure)', now, payment.id);
        db.prepare(
          `UPDATE bookings SET booking_status = 'Payment Failed', payment_status = 'Failed', expires_at = NULL, updated_at = ? WHERE id = ?`
        ).run(now, booking.id);
        releaseCouponReservationForBooking(booking.id, now);
      }).immediate();

      recordAuditLog({
        actorId: user.id,
        actorEmail: user.email,
        actorRole: 'CUSTOMER',
        action: 'PAYMENT_FAILED',
        resourceType: 'PAYMENT',
        resourceId: payment.id,
        outcome: 'FAILURE',
        req,
        details: { bookingCode: booking.booking_code, orderId, method },
      });

      const failedBooking = db.prepare(`${BOOKING_SELECT_SQL} WHERE b.id = ?`).get(booking.id) as RawBookingRow;
      res.status(402).json({
        verified: false,
        error: 'Payment authorization declined by issuing bank. You may retry without creating a duplicate booking.',
        booking: sanitizeBookingForCustomer(failedBooking),
      });
      return;
    }

    const paymentId = `pay_sbx_${crypto.randomBytes(8).toString('hex')}`;
    const signature = computeRazorpayPaymentSignature(orderId, paymentId, SANDBOX_SIGNING_SECRET);

    const isValidSig = verifyRazorpayPaymentSignature(orderId, paymentId, signature, SANDBOX_SIGNING_SECRET);
    if (!isValidSig) {
      res.status(400).json({ error: 'Payment signature verification failed.' });
      return;
    }

    const { bookingRow, newlyConfirmed } = finalizeVerifiedPaymentTx({
      bookingId,
      orderId,
      paymentId,
      signature,
      method,
      verifiedVia: 'sandbox_hmac_sha256',
    });

    let emailResult: { provider: string; status: string; errorMessage?: string | null } | null = null;
    if (newlyConfirmed) {
      emailResult = await dispatchConfirmationBundle(bookingRow);
      recordAuditLog({
        actorId: user.id,
        actorEmail: user.email,
        actorRole: 'CUSTOMER',
        action: 'BOOKING_PAYMENT_VERIFIED',
        resourceType: 'BOOKING',
        resourceId: bookingRow.id,
        outcome: 'SUCCESS',
        req,
        details: { bookingCode: bookingRow.booking_code, paymentId, method, verifiedVia: 'sandbox_hmac_sha256' },
      });
    }

    res.json({
      verified: true,
      booking: sanitizeBookingForCustomer(bookingRow),
      emailDelivery: emailResult,
    });
  }
);

bookingRouter.post('/payments/verify', requireAuth(['CUSTOMER']), async (req: AuthenticatedRequest, res) => {
  try {
    const user = req.user!;
    const bookingId = String(req.body?.bookingId || '').trim();
    const orderId = String(req.body?.razorpay_order_id || '').trim();
    const paymentId = String(req.body?.razorpay_payment_id || '').trim();
    const signature = String(req.body?.razorpay_signature || '').trim();
    const method = sanitizePaymentMethod(req.body?.method);

    if (!bookingId || !orderId || !paymentId || !signature) {
      res.status(400).json({ error: 'Incomplete payment verification payload.' });
      return;
    }

    const booking = db.prepare(`${BOOKING_SELECT_SQL} WHERE b.id = ?`).get(bookingId) as
      | RawBookingRow
      | undefined;
    if (!booking || booking.customer_id !== user.id) {
      res.status(404).json({ error: 'Booking not found.' });
      return;
    }

    const secret = isRazorpayConfigured() ? env.razorpayKeySecret : SANDBOX_SIGNING_SECRET;
    if (!verifyRazorpayPaymentSignature(orderId, paymentId, signature, secret)) {
      recordAuditLog({
        actorId: user.id,
        actorEmail: user.email,
        actorRole: 'CUSTOMER',
        action: 'PAYMENT_SIGNATURE_INVALID',
        resourceType: 'BOOKING',
        resourceId: bookingId,
        outcome: 'DENIED',
        req,
        details: { orderId, paymentId },
      });
      res.status(400).json({ error: 'Payment signature verification failed. Booking not confirmed.' });
      return;
    }

    if (isRazorpayConfigured()) {
      const auth = Buffer.from(`${env.razorpayKeyId}:${env.razorpayKeySecret}`).toString('base64');
      const rzpResp = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}`, {
        headers: { Authorization: `Basic ${auth}` },
      });
      const rzpData = (await rzpResp.json().catch(() => ({}))) as {
        status?: string;
        order_id?: string;
        method?: string;
      };
      if (!rzpResp.ok || rzpData.order_id !== orderId || !['captured', 'authorized'].includes(rzpData.status || '')) {
        res.status(400).json({ error: 'Payment has not been captured by Razorpay.' });
        return;
      }
    }

    const { bookingRow, newlyConfirmed } = finalizeVerifiedPaymentTx({
      bookingId,
      orderId,
      paymentId,
      signature,
      method,
      verifiedVia: 'checkout_hmac_sha256',
    });

    let emailResult = null;
    if (newlyConfirmed) {
      emailResult = await dispatchConfirmationBundle(bookingRow);
      recordAuditLog({
        actorId: user.id,
        actorEmail: user.email,
        actorRole: 'CUSTOMER',
        action: 'BOOKING_PAYMENT_VERIFIED',
        resourceType: 'BOOKING',
        resourceId: bookingRow.id,
        outcome: 'SUCCESS',
        req,
        details: { bookingCode: bookingRow.booking_code, paymentId, method },
      });
    }

    res.json({
      verified: true,
      booking: sanitizeBookingForCustomer(bookingRow),
      emailDelivery: emailResult,
    });
  } catch (err) {
    const code = err instanceof Error ? err.message : '';
    if (code === 'INSUFFICIENT_INVENTORY') {
      res.status(409).json({ error: 'Room inventory expired before verification completed.' });
      return;
    }
    res.status(500).json({ error: 'Unable to verify payment.' });
  }
});

bookingRouter.post('/webhooks/razorpay', async (req, res) => {
  try {
    if (!env.razorpayWebhookSecret) {
      res.status(503).json({ error: 'Razorpay webhook secret is not configured.' });
      return;
    }

    const signature = String(req.headers['x-razorpay-signature'] || '');
    const rawBody = (req as any).rawBody as Buffer | undefined;
    if (!signature || !rawBody) {
      res.status(400).json({ error: 'Missing webhook signature or payload.' });
      return;
    }

    if (!verifyRazorpayWebhookSignature(rawBody, signature, env.razorpayWebhookSecret)) {
      recordAuditLog({
        action: 'WEBHOOK_SIGNATURE_INVALID',
        resourceType: 'WEBHOOK',
        outcome: 'DENIED',
        req,
      });
      res.status(401).json({ error: 'Invalid webhook signature.' });
      return;
    }

    const event = req.body as {
      event?: string;
      payload?: {
        payment?: {
          entity?: {
            id?: string;
            order_id?: string;
            method?: string;
            error_description?: string;
          };
        };
      };
    };

    const paymentEntity = event?.payload?.payment?.entity;
    const orderId = paymentEntity?.order_id;
    const paymentId = paymentEntity?.id;

    if (!orderId) {
      res.json({ received: true });
      return;
    }

    const paymentRow = db.prepare('SELECT * FROM payments WHERE gateway_order_id = ?').get(orderId) as any;
    if (!paymentRow) {
      res.json({ received: true });
      return;
    }

    if (event.event === 'payment.captured' && paymentId) {
      const { bookingRow, newlyConfirmed } = finalizeVerifiedPaymentTx({
        bookingId: paymentRow.booking_id,
        orderId,
        paymentId,
        signature,
        method: paymentEntity?.method || paymentRow.method,
        verifiedVia: 'razorpay_webhook',
      });
      if (newlyConfirmed) {
        await dispatchConfirmationBundle(bookingRow);
      }
    } else if (event.event === 'payment.failed') {
      const now = new Date().toISOString();
      db.transaction(() => {
        db.prepare(
          `UPDATE payments SET status = 'Failed', failure_reason = ?, raw_event_type = ?, updated_at = ? WHERE id = ? AND status != 'Paid'`
        ).run(
          paymentEntity?.error_description || 'Payment failed via webhook',
          'payment.failed',
          now,
          paymentRow.id
        );
        db.prepare(
          `UPDATE bookings SET booking_status = 'Payment Failed', payment_status = 'Failed', expires_at = NULL, updated_at = ?
           WHERE id = ? AND payment_status != 'Paid'`
        ).run(now, paymentRow.booking_id);
        releaseCouponReservationForBooking(paymentRow.booking_id, now);
      }).immediate();
    }

    res.json({ received: true });
  } catch (err) {
    console.error('Webhook error:', err);
    res.status(500).json({ error: 'Webhook processing error.' });
  }
});

bookingRouter.post(
  '/bookings/:id/resend-confirmation',
  requireAuth(['CUSTOMER', 'ADMIN']),
  async (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const row = db.prepare(`${BOOKING_SELECT_SQL} WHERE b.id = ?`).get(req.params.id) as
      | RawBookingRow
      | undefined;

    if (!row || (user.role === 'CUSTOMER' && row.customer_id !== user.id)) {
      res.status(404).json({ error: 'Booking not found.' });
      return;
    }
    if (row.payment_status !== 'Paid' || !['Confirmed', 'Checked In', 'Completed'].includes(row.booking_status)) {
      res.status(400).json({ error: 'Confirmation email can only be sent after verified payment confirmation.' });
      return;
    }

    const emailDelivery = await dispatchConfirmationBundle(row);
    res.json({ emailDelivery, message: 'Confirmation email dispatch completed.' });
  }
);

bookingRouter.get('/bookings/my', requireAuth(['CUSTOMER']), (req: AuthenticatedRequest, res) => {
  const user = req.user!;

  const bookings = db
    .prepare(`${BOOKING_SELECT_SQL} WHERE b.customer_id = ? ORDER BY b.created_at DESC`)
    .all(user.id) as RawBookingRow[];

  const payments = db
    .prepare(
      `SELECT p.id, p.booking_id, b.booking_code, rc.name as category_name,
              p.gateway, p.gateway_order_id, p.gateway_payment_id, p.method,
              p.amount, p.currency, p.status, p.failure_reason, p.verified_via,
              p.created_at, p.updated_at
       FROM payments p
       JOIN bookings b ON b.id = p.booking_id
       JOIN room_categories rc ON rc.id = b.category_id
       WHERE p.customer_id = ?
       ORDER BY p.created_at DESC`
    )
    .all(user.id) as any[];

  const emails = db
    .prepare(
      `SELECT id, recipient_email, booking_id, subject, email_type, html_body, text_body,
              delivery_provider, delivery_status, error_message, created_at
       FROM email_outbox
       WHERE recipient_user_id = ?
       ORDER BY created_at DESC
       LIMIT 30`
    )
    .all(user.id) as any[];

  res.json({
    bookings: bookings.map(sanitizeBookingForCustomer),
    payments: payments.map((p) => ({
      id: p.id,
      bookingId: p.booking_id,
      bookingCode: p.booking_code,
      categoryName: p.category_name,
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
    emails: emails.map((e) => ({
      id: e.id,
      recipientEmail: e.recipient_email,
      bookingId: e.booking_id,
      subject: e.subject,
      emailType: e.email_type,
      htmlBody: e.html_body,
      textBody: e.text_body,
      deliveryProvider: e.delivery_provider,
      deliveryStatus: e.delivery_status,
      errorMessage: e.error_message,
      createdAt: e.created_at,
    })),
  });
});

bookingRouter.post('/bookings/:id/cancel', requireAuth(['CUSTOMER']), async (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const bookingId = req.params.id;
  const reason = String(req.body?.reason || 'Cancelled by guest').trim().slice(0, 300);

  const existing = db.prepare(`${BOOKING_SELECT_SQL} WHERE b.id = ?`).get(bookingId) as
    | RawBookingRow
    | undefined;

  if (!existing || existing.customer_id !== user.id) {
    res.status(404).json({ error: 'Booking not found.' });
    return;
  }

  if (!['Pending Payment', 'Confirmed', 'Payment Failed'].includes(existing.booking_status)) {
    res.status(400).json({
      error: `Bookings with status "${existing.booking_status}" cannot be cancelled online. Please contact concierge.`,
    });
    return;
  }

  const refundResult = await processBookingCancellationAndRefund({
    bookingId,
    actorId: user.id,
    actorEmail: user.email,
    actorRole: 'CUSTOMER',
    reason,
    ipAddress: req.ip,
    userAgent: req.get('user-agent'),
  });

  const updated = db.prepare(`${BOOKING_SELECT_SQL} WHERE b.id = ?`).get(bookingId) as RawBookingRow;
  res.json({
    booking: sanitizeBookingForCustomer(updated),
    policy: {
      refundAmount: refundResult.refundAmount,
      refundStatus: refundResult.refundStatus,
      refundReference: refundResult.refundReference,
      newPaymentStatus: refundResult.newPaymentStatus,
      policyText: refundResult.policyText,
    },
  });
});

bookingRouter.post(
  '/bookings/:id/modification-request',
  requireAuth(['CUSTOMER']),
  (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const bookingId = req.params.id;
    const existing = db.prepare(`${BOOKING_SELECT_SQL} WHERE b.id = ?`).get(bookingId) as
      | RawBookingRow
      | undefined;

    if (!existing || existing.customer_id !== user.id) {
      res.status(404).json({ error: 'Booking not found.' });
      return;
    }
    if (!['Confirmed', 'Pending Payment'].includes(existing.booking_status)) {
      res.status(400).json({ error: 'Only active upcoming reservations can be modified.' });
      return;
    }

    const requestType = String(req.body?.requestType || 'Date / Guest Change').trim();
    const requestedCheckIn = req.body?.requestedCheckIn ? String(req.body.requestedCheckIn).trim() : null;
    const requestedCheckOut = req.body?.requestedCheckOut ? String(req.body.requestedCheckOut).trim() : null;
    const requestedAdults = req.body?.requestedAdults ? Math.max(1, Number(req.body.requestedAdults)) : null;
    const requestedChildren =
      req.body?.requestedChildren !== undefined && req.body?.requestedChildren !== null
        ? Math.max(0, Number(req.body.requestedChildren))
        : null;
    const notes = String(req.body?.notes || '').trim().slice(0, 500);

    if (requestedCheckIn && !isValidIsoDate(requestedCheckIn)) {
      res.status(400).json({ error: 'Invalid requested check-in date.' });
      return;
    }
    if (requestedCheckOut && !isValidIsoDate(requestedCheckOut)) {
      res.status(400).json({ error: 'Invalid requested check-out date.' });
      return;
    }
    if (notes.length < 4 && !requestedCheckIn && !requestedAdults) {
      res.status(400).json({ error: 'Please specify the requested modification details.' });
      return;
    }

    const id = newId('mod');
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO booking_modification_requests (
         id, booking_id, customer_id, request_type, requested_check_in, requested_check_out,
         requested_adults, requested_children, notes, status, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending', ?, ?)`
    ).run(
      id,
      bookingId,
      user.id,
      requestType,
      requestedCheckIn,
      requestedCheckOut,
      requestedAdults,
      requestedChildren,
      notes,
      now,
      now
    );

    createNotification({
      recipientRole: 'STAFF',
      title: `Modification Request (${existing.booking_code})`,
      message: `${user.fullName} requested ${requestType}.`,
      category: 'BOOKING',
      linkTab: 'arrivals',
      relatedId: bookingId,
    });
    createNotification({
      recipientRole: 'ADMIN',
      title: `Modification Request (${existing.booking_code})`,
      message: `${user.fullName} requested ${requestType}.`,
      category: 'BOOKING',
      linkTab: 'bookings',
      relatedId: bookingId,
    });

    res.status(201).json({ id, message: 'Modification request submitted to reception team.' });
  }
);

bookingRouter.post('/bookings/:id/review', requireAuth(['CUSTOMER']), (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const bookingId = req.params.id;
  const rating = Number(req.body?.rating || 0);
  const title = String(req.body?.title || '').trim().slice(0, 120);
  const comment = String(req.body?.comment || '').trim().slice(0, 1000);
  const photoUrls = Array.isArray(req.body?.photoUrls)
    ? req.body.photoUrls.map((u: unknown) => String(u).trim()).filter(Boolean).slice(0, 4)
    : [];

  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    res.status(400).json({ error: 'Rating must be between 1 and 5 stars.' });
    return;
  }
  if (title.length < 3 || comment.length < 10) {
    res.status(400).json({ error: 'Please include a short review headline and comment.' });
    return;
  }

  const booking = db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId) as any;
  if (!booking || booking.customer_id !== user.id) {
    res.status(404).json({ error: 'Booking not found.' });
    return;
  }
  if (booking.booking_status !== 'Completed') {
    res.status(403).json({ error: 'Reviews can only be submitted after completing your stay.' });
    return;
  }

  const existingReview = db.prepare('SELECT id FROM reviews WHERE booking_id = ?').get(bookingId);
  if (existingReview) {
    res.status(409).json({ error: 'You have already submitted a review for this stay.' });
    return;
  }

  const reviewId = newId('rev');
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO reviews (id, booking_id, customer_id, category_id, rating, title, comment, photo_urls_json, moderation_status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Approved', ?)
  `).run(reviewId, bookingId, user.id, booking.category_id, rating, title, comment, JSON.stringify(photoUrls), now);

  createNotification({
    recipientRole: 'ADMIN',
    title: `New Guest Review (${rating}★)`,
    message: `${user.fullName}: "${title}"`,
    category: 'REVIEW',
    linkTab: 'reviews',
    relatedId: reviewId,
  });

  res.status(201).json({ message: 'Thank you for reviewing your stay at Blissful Abodes.' });
});

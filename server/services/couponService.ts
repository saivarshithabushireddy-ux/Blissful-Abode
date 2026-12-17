import { db, newId } from '../db/sqlite.ts';
import type { CouponDTO, CouponDiscountType, CouponStatus } from '../../src/types/hotel.ts';

export interface RawCouponRow {
  id: string;
  coupon_code: string;
  description: string;
  discount_type: CouponDiscountType;
  discount_value: number;
  max_discount: number | null;
  minimum_booking_amount: number;
  start_date: string;
  expiry_date: string;
  usage_limit: number | null;
  usage_per_customer: number;
  applicable_room_categories_json: string;
  current_usage: number;
  status: CouponStatus;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export function mapCouponRow(row: RawCouponRow): CouponDTO {
  let categories: string[] = [];
  try {
    const parsed = JSON.parse(row.applicable_room_categories_json || '[]');
    if (Array.isArray(parsed)) categories = parsed.map((c) => String(c));
  } catch {
    categories = [];
  }
  return {
    id: row.id,
    couponCode: row.coupon_code,
    description: row.description,
    discountType: row.discount_type,
    discountValue: row.discount_value,
    maxDiscount: row.max_discount,
    minimumBookingAmount: row.minimum_booking_amount,
    startDate: row.start_date,
    expiryDate: row.expiry_date,
    usageLimit: row.usage_limit,
    usagePerCustomer: row.usage_per_customer,
    applicableRoomCategories: categories,
    currentUsage: row.current_usage,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * Releases expired Pending Payment holds and any RESERVED coupon redemptions tied to them.
 * Safe to call inside or outside an active SQLite transaction.
 */
export function releaseExpiredBookingHoldsInline(): void {
  const nowIso = new Date().toISOString();
  const expiredBookings = db
    .prepare(
      `SELECT id FROM bookings
       WHERE booking_status = 'Pending Payment'
         AND expires_at IS NOT NULL
         AND expires_at <= ?`
    )
    .all(nowIso) as Array<{ id: string }>;

  if (expiredBookings.length === 0) return;

  for (const b of expiredBookings) {
    db.prepare(
      `UPDATE bookings
       SET booking_status = 'Payment Failed', payment_status = 'Failed', expires_at = NULL, updated_at = ?
       WHERE id = ? AND booking_status = 'Pending Payment'`
    ).run(nowIso, b.id);
    releaseCouponReservationForBooking(b.id, nowIso);
  }
}

export function syncCouponUsageCount(couponId: string): number {
  const row = db
    .prepare(
      `SELECT COUNT(*) as cnt
       FROM coupon_redemptions
       WHERE coupon_id = ? AND redemption_status IN ('RESERVED', 'REDEEMED')`
    )
    .get(couponId) as { cnt: number };
  const count = row?.cnt || 0;
  db.prepare('UPDATE coupons SET current_usage = ?, updated_at = ? WHERE id = ?').run(
    count,
    new Date().toISOString(),
    couponId
  );
  return count;
}

export function releaseCouponReservationForBooking(bookingId: string, nowIso = new Date().toISOString()): void {
  const red = db
    .prepare(
      `SELECT id, coupon_id, redemption_status
       FROM coupon_redemptions
       WHERE booking_id = ? AND redemption_status = 'RESERVED'`
    )
    .get(bookingId) as { id: string; coupon_id: string; redemption_status: string } | undefined;

  if (!red) return;

  db.prepare(
    `UPDATE coupon_redemptions
     SET redemption_status = 'RELEASED', released_at = ?
     WHERE id = ?`
  ).run(nowIso, red.id);

  syncCouponUsageCount(red.coupon_id);
}

export function redeemCouponForBooking(bookingId: string, nowIso = new Date().toISOString()): void {
  const red = db
    .prepare(
      `SELECT id, coupon_id, redemption_status
       FROM coupon_redemptions
       WHERE booking_id = ?`
    )
    .get(bookingId) as { id: string; coupon_id: string; redemption_status: string } | undefined;

  if (!red) return;

  if (red.redemption_status !== 'REDEEMED') {
    db.prepare(
      `UPDATE coupon_redemptions
       SET redemption_status = 'REDEEMED', redeemed_at = ?, released_at = NULL
       WHERE id = ?`
    ).run(nowIso, red.id);
    syncCouponUsageCount(red.coupon_id);
  }
}

export function computeCouponDiscount(coupon: CouponDTO, eligibleSubtotalAmount: number): number {
  const eligible = Math.max(0, Math.round(eligibleSubtotalAmount));
  if (eligible <= 0) return 0;

  if (coupon.discountType === 'PERCENTAGE') {
    let disc = Math.round((eligible * coupon.discountValue) / 100);
    if (coupon.maxDiscount != null && coupon.maxDiscount > 0) {
      disc = Math.min(disc, Math.round(coupon.maxDiscount));
    }
    return Math.min(disc, eligible);
  }

  return Math.min(Math.round(coupon.discountValue), eligible);
}

export function calculatePricingWithCoupon(args: {
  pricePerNight: number;
  nights: number;
  roomsCount: number;
  coupon?: CouponDTO | null;
}) {
  const subtotalAmount = Math.round(args.pricePerNight * args.nights * args.roomsCount);
  const taxRate = args.pricePerNight > 7500 ? 0.18 : 0.12;
  const taxAmount = Math.round(subtotalAmount * taxRate);
  const originalAmount = subtotalAmount + taxAmount;
  const discountAmount = args.coupon ? computeCouponDiscount(args.coupon, subtotalAmount) : 0;
  const totalAmount = Math.max(0, originalAmount - discountAmount);

  return {
    taxRate,
    subtotalAmount,
    taxAmount,
    originalAmount,
    discountAmount,
    totalAmount,
  };
}

export function calculateMultiPeriodPricingWithCoupon(args: {
  subtotalAmount: number;
  effectiveNightlyRate: number;
  additionalCharges?: number;
  coupon?: CouponDTO | null;
}) {
  const subtotalAmount = Math.round(args.subtotalAmount);
  const additionalCharges = Math.round(args.additionalCharges || 0);
  const taxRate = args.effectiveNightlyRate > 7500 ? 0.18 : 0.12;
  const taxAmount = Math.round((subtotalAmount + additionalCharges) * taxRate);
  const originalAmount = subtotalAmount + additionalCharges + taxAmount;
  const discountAmount = args.coupon ? computeCouponDiscount(args.coupon, subtotalAmount) : 0;
  const totalAmount = Math.max(0, originalAmount - discountAmount);

  return {
    taxRate,
    subtotalAmount,
    additionalCharges,
    taxAmount,
    originalAmount,
    discountAmount,
    totalAmount,
  };
}

export function validateCouponForBooking(args: {
  couponCode: string;
  customerId: string;
  categoryId: string;
  subtotalAmount: number;
  todayIso: string;
  excludeBookingId?: string;
}):
  | { valid: true; coupon: CouponDTO; discountAmount: number }
  | { valid: false; error: string } {
  const code = args.couponCode.trim().toUpperCase();
  if (!code) {
    return { valid: false, error: 'Please enter a coupon code.' };
  }

  releaseExpiredBookingHoldsInline();

  const row = db.prepare('SELECT * FROM coupons WHERE coupon_code = ?').get(code) as RawCouponRow | undefined;
  if (!row) {
    return { valid: false, error: `Coupon code "${code}" does not exist.` };
  }

  const coupon = mapCouponRow(row);
  if (coupon.status !== 'ACTIVE') {
    return { valid: false, error: `Coupon "${code}" is currently inactive.` };
  }

  if (args.todayIso < coupon.startDate) {
    return {
      valid: false,
      error: `Coupon "${code}" is valid starting ${coupon.startDate}.`,
    };
  }
  if (args.todayIso > coupon.expiryDate) {
    return {
      valid: false,
      error: `Coupon "${code}" expired on ${coupon.expiryDate}.`,
    };
  }

  if (args.subtotalAmount < coupon.minimumBookingAmount) {
    return {
      valid: false,
      error: `Coupon "${code}" requires a minimum room subtotal of ₹${coupon.minimumBookingAmount.toLocaleString('en-IN')}.`,
    };
  }

  if (
    coupon.applicableRoomCategories.length > 0 &&
    !coupon.applicableRoomCategories.includes(args.categoryId)
  ) {
    return {
      valid: false,
      error: `Coupon "${code}" is not applicable to the selected room category.`,
    };
  }

  const excludeClause = args.excludeBookingId ? 'AND booking_id != ?' : '';
  const totalParams: any[] = args.excludeBookingId ? [coupon.id, args.excludeBookingId] : [coupon.id];
  const activeUsage = (
    db
      .prepare(
        `SELECT COUNT(*) as cnt
         FROM coupon_redemptions
         WHERE coupon_id = ?
           AND redemption_status IN ('RESERVED', 'REDEEMED')
           ${excludeClause}`
      )
      .get(...totalParams) as { cnt: number }
  ).cnt;

  if (coupon.usageLimit != null && coupon.usageLimit > 0 && activeUsage >= coupon.usageLimit) {
    return {
      valid: false,
      error: `Coupon "${code}" has reached its maximum usage limit.`,
    };
  }

  const custParams: any[] = args.excludeBookingId
    ? [coupon.id, args.customerId, args.excludeBookingId]
    : [coupon.id, args.customerId];
  const customerUsage = (
    db
      .prepare(
        `SELECT COUNT(*) as cnt
         FROM coupon_redemptions
         WHERE coupon_id = ?
           AND customer_id = ?
           AND redemption_status IN ('RESERVED', 'REDEEMED')
           ${excludeClause}`
      )
      .get(...custParams) as { cnt: number }
  ).cnt;

  if (coupon.usagePerCustomer > 0 && customerUsage >= coupon.usagePerCustomer) {
    return {
      valid: false,
      error: `You have already used coupon "${code}" the maximum allowed number of times.`,
    };
  }

  const discountAmount = computeCouponDiscount(coupon, args.subtotalAmount);
  if (discountAmount <= 0) {
    return {
      valid: false,
      error: `Coupon "${code}" does not yield a discount for this booking.`,
    };
  }

  return { valid: true, coupon, discountAmount };
}

export function listEligibleCouponsForCustomer(args: {
  customerId: string;
  categoryId: string;
  subtotalAmount: number;
  todayIso: string;
}): Array<CouponDTO & { estimatedDiscount: number }> {
  releaseExpiredBookingHoldsInline();

  const rows = db
    .prepare(
      `SELECT * FROM coupons
       WHERE status = 'ACTIVE'
         AND start_date <= ?
         AND expiry_date >= ?
       ORDER BY discount_value DESC, created_at DESC`
    )
    .all(args.todayIso, args.todayIso) as RawCouponRow[];

  const eligible: Array<CouponDTO & { estimatedDiscount: number }> = [];

  for (const r of rows) {
    const c = mapCouponRow(r);
    if (args.subtotalAmount < c.minimumBookingAmount) continue;
    if (c.applicableRoomCategories.length > 0 && !c.applicableRoomCategories.includes(args.categoryId)) {
      continue;
    }

    const totalUsed = (
      db
        .prepare(
          `SELECT COUNT(*) as cnt FROM coupon_redemptions WHERE coupon_id = ? AND redemption_status IN ('RESERVED', 'REDEEMED')`
        )
        .get(c.id) as { cnt: number }
    ).cnt;
    if (c.usageLimit != null && c.usageLimit > 0 && totalUsed >= c.usageLimit) continue;

    const custUsed = (
      db
        .prepare(
          `SELECT COUNT(*) as cnt FROM coupon_redemptions WHERE coupon_id = ? AND customer_id = ? AND redemption_status IN ('RESERVED', 'REDEEMED')`
        )
        .get(c.id, args.customerId) as { cnt: number }
    ).cnt;
    if (c.usagePerCustomer > 0 && custUsed >= c.usagePerCustomer) continue;

    const estimatedDiscount = computeCouponDiscount(c, args.subtotalAmount);
    if (estimatedDiscount > 0) {
      eligible.push({ ...c, estimatedDiscount });
    }
  }

  return eligible;
}

export function reserveCouponForBookingTx(args: {
  coupon: CouponDTO;
  customerId: string;
  bookingId: string;
  discountAmount: number;
  nowIso: string;
}): void {
  // Ensure any prior redemption row on this booking is released or replaced cleanly
  const existingForBooking = db
    .prepare('SELECT id, coupon_id, redemption_status FROM coupon_redemptions WHERE booking_id = ?')
    .get(args.bookingId) as { id: string; coupon_id: string; redemption_status: string } | undefined;

  if (existingForBooking) {
    if (existingForBooking.redemption_status === 'REDEEMED') {
      throw new Error('COUPON_ALREADY_REDEEMED');
    }
    db.prepare(
      `UPDATE coupon_redemptions
       SET coupon_id = ?, coupon_code = ?, discount_amount = ?, redemption_status = 'RESERVED',
           redeemed_at = ?, released_at = NULL
       WHERE id = ?`
    ).run(args.coupon.id, args.coupon.couponCode, args.discountAmount, args.nowIso, existingForBooking.id);
    if (existingForBooking.coupon_id !== args.coupon.id) {
      syncCouponUsageCount(existingForBooking.coupon_id);
    }
  } else {
    db.prepare(
      `INSERT INTO coupon_redemptions (
        id, coupon_id, coupon_code, customer_id, booking_id, discount_amount, redemption_status, redeemed_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'RESERVED', ?)`
    ).run(
      newId('red'),
      args.coupon.id,
      args.coupon.couponCode,
      args.customerId,
      args.bookingId,
      args.discountAmount,
      args.nowIso
    );
  }

  syncCouponUsageCount(args.coupon.id);
}

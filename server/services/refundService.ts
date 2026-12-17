import { env, isRazorpayConfigured } from '../config/env.ts';
import { db, newId } from '../db/sqlite.ts';
import { computeCancellationRefund } from './bookingService.ts';
import { createNotification } from './notificationService.ts';
import { recordAuditLog } from './auditService.ts';
import { sendBookingCancellationEmail } from './emailService.ts';
import type { PaymentStatus } from '../../src/types/hotel.ts';

export interface RefundExecutionResult {
  refundAmount: number;
  refundStatus: 'Completed' | 'Pending Gateway' | 'Failed' | 'Not Eligible';
  refundReference: string | null;
  newPaymentStatus: PaymentStatus;
  policyText: string;
}

export async function processBookingCancellationAndRefund(args: {
  bookingId: string;
  actorId: string;
  actorEmail: string;
  actorRole: 'CUSTOMER' | 'STAFF' | 'ADMIN';
  reason: string;
  ipAddress?: string;
  userAgent?: string;
}): Promise<RefundExecutionResult> {
  const booking = db
    .prepare(
      `SELECT b.*, rc.name as category_name
       FROM bookings b
       JOIN room_categories rc ON rc.id = b.category_id
       WHERE b.id = ?`
    )
    .get(args.bookingId) as {
      id: string;
      booking_code: string;
      customer_id: string;
      category_id: string;
      category_name: string;
      guest_name: string;
      guest_email: string;
      check_in_date: string;
      check_out_date: string;
      nights: number;
      adults: number;
      children: number;
      rooms_count: number;
      total_amount: number;
      payment_status: PaymentStatus;
      booking_status: string;
    } | undefined;

  if (!booking) {
    throw new Error('Booking not found');
  }

  const refundCalc = computeCancellationRefund({
    check_in_date: booking.check_in_date,
    total_amount: booking.total_amount,
    payment_status: booking.payment_status,
  });

  const paidPayment = db
    .prepare(
      `SELECT id, gateway, gateway_payment_id, amount
       FROM payments
       WHERE booking_id = ? AND status = 'Paid'
       ORDER BY updated_at DESC LIMIT 1`
    )
    .get(booking.id) as {
      id: string;
      gateway: string;
      gateway_payment_id: string | null;
      amount: number;
    } | undefined;

  let refundStatus: RefundExecutionResult['refundStatus'] =
    refundCalc.refundAmount > 0 ? 'Pending Gateway' : 'Not Eligible';
  let refundReference: string | null = null;
  let newPaymentStatus: PaymentStatus = refundCalc.newPaymentStatus;

  if (refundCalc.refundAmount > 0 && paidPayment) {
    if (isRazorpayConfigured() && paidPayment.gateway === 'razorpay_live' && paidPayment.gateway_payment_id) {
      try {
        const auth = Buffer.from(`${env.razorpayKeyId}:${env.razorpayKeySecret}`).toString('base64');
        const resp = await fetch(
          `https://api.razorpay.com/v1/payments/${encodeURIComponent(paidPayment.gateway_payment_id)}/refund`,
          {
            method: 'POST',
            headers: {
              Authorization: `Basic ${auth}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              amount: Math.round(refundCalc.refundAmount * 100),
              notes: { bookingCode: booking.booking_code, reason: args.reason },
            }),
          }
        );
        const data = (await resp.json().catch(() => ({}))) as { id?: string; error?: { description?: string } };
        if (resp.ok && data.id) {
          refundStatus = 'Completed';
          refundReference = data.id;
        } else {
          refundStatus = 'Failed';
          newPaymentStatus = 'Paid';
        }
      } catch {
        refundStatus = 'Failed';
        newPaymentStatus = 'Paid';
      }
    } else {
      // Sandbox / simulated checkout order
      refundStatus = 'Completed';
      refundReference = `rfnd_sandbox_${newId().slice(0, 12)}`;
    }
  }

  const now = new Date().toISOString();

  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE bookings
       SET booking_status = 'Cancelled',
           payment_status = ?,
           qr_status = 'CANCELLED',
           cancellation_reason = ?,
           refund_amount = ?,
           refund_status = ?,
           refund_reference = ?,
           refund_requested_at = ?,
           cancelled_at = ?,
           updated_at = ?
       WHERE id = ?`
    ).run(
      newPaymentStatus,
      args.reason,
      refundCalc.refundAmount,
      refundStatus,
      refundReference,
      now,
      now,
      now,
      booking.id
    );

    if (paidPayment && refundStatus === 'Completed') {
      db.prepare('UPDATE payments SET status = ?, updated_at = ? WHERE id = ?').run(
        newPaymentStatus,
        now,
        paidPayment.id
      );
    }

    db.prepare(
      `UPDATE coupon_redemptions
       SET redemption_status = 'RELEASED', released_at = ?
       WHERE booking_id = ? AND redemption_status IN ('RESERVED', 'REDEEMED')`
    ).run(now, booking.id);

    const allocs = db
      .prepare('SELECT room_id FROM booking_room_allocations WHERE booking_id = ?')
      .all(booking.id) as Array<{ room_id: string }>;

    for (const a of allocs) {
      db.prepare("UPDATE rooms SET status = 'Available', updated_at = ? WHERE id = ? AND status = 'Booked'").run(
        now,
        a.room_id
      );
    }
    db.prepare('DELETE FROM booking_room_allocations WHERE booking_id = ?').run(booking.id);
  });
  tx();

  createNotification({
    recipientUserId: booking.customer_id,
    recipientRole: 'CUSTOMER',
    title: 'Booking Cancelled & Refund Updated',
    message: `Booking ${booking.booking_code} cancelled. Refund status: ${refundStatus}${refundCalc.refundAmount > 0 ? ` (INR ${refundCalc.refundAmount.toLocaleString('en-IN')})` : ''}.`,
    category: 'BOOKING',
    linkTab: 'bookings',
    relatedId: booking.id,
  });

  createNotification({
    recipientRole: 'ADMIN',
    title: 'Cancellation & Refund Alert',
    message: `${booking.booking_code} cancelled by ${args.actorRole.toLowerCase()}. Refund: INR ${refundCalc.refundAmount.toLocaleString('en-IN')} (${refundStatus}).`,
    category: 'REFUND',
    linkTab: 'refunds',
    relatedId: booking.id,
  });

  await sendBookingCancellationEmail({
    bookingId: booking.id,
    bookingCode: booking.booking_code,
    customerId: booking.customer_id,
    customerName: booking.guest_name,
    customerEmail: booking.guest_email,
    categoryName: booking.category_name,
    checkInDate: booking.check_in_date,
    checkOutDate: booking.check_out_date,
    nights: booking.nights,
    adults: booking.adults,
    children: booking.children,
    roomsCount: booking.rooms_count,
    totalAmount: booking.total_amount,
    paymentStatus: newPaymentStatus,
    bookingStatus: 'Cancelled',
    refundAmount: refundCalc.refundAmount,
    cancellationReason: args.reason,
  });

  recordAuditLog({
    actorId: args.actorId,
    actorEmail: args.actorEmail,
    actorRole: args.actorRole,
    action: 'BOOKING_CANCEL_AND_REFUND',
    resourceType: 'BOOKING',
    resourceId: booking.id,
    outcome: refundStatus === 'Failed' ? 'FAILURE' : 'SUCCESS',
    details: {
      bookingCode: booking.booking_code,
      refundAmount: refundCalc.refundAmount,
      refundStatus,
      refundReference,
      ipAddress: args.ipAddress,
      userAgent: args.userAgent,
    },
  });

  return {
    refundAmount: refundCalc.refundAmount,
    refundStatus,
    refundReference,
    newPaymentStatus,
    policyText: refundCalc.policyText,
  };
}

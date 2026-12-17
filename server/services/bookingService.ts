import { db } from '../db/sqlite.ts';
import { releaseExpiredBookingHoldsInline } from './couponService.ts';
import { getEffectiveTodayRate, getNightlyRatesForCategory } from './pricingService.ts';
import { getHotelBusinessConfig } from './invoiceService.ts';
import type {
  BookingStatus,
  CustomerBookingDTO,
  HousekeepingStatus,
  NightlyRateItem,
  PaymentStatus,
  PreCheckInDTO,
  PreCheckInStatus,
  RoomCategory,
  RoomStatus,
  StaffBookingDTO,
} from '../../src/types/hotel.ts';

export function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function calculateNights(checkIn: string, checkOut: string): number {
  const start = new Date(`${checkIn}T00:00:00Z`).getTime();
  const end = new Date(`${checkOut}T00:00:00Z`).getTime();
  return Math.round((end - start) / (1000 * 60 * 60 * 24));
}

export function getTodayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export function calculatePricing(pricePerNight: number, nights: number, roomsCount: number) {
  const subtotal = Math.round(pricePerNight * nights * roomsCount);
  const taxRate = pricePerNight > 7500 ? 0.18 : 0.12;
  const taxAmount = Math.round(subtotal * taxRate);
  const totalAmount = subtotal + taxAmount;
  return {
    taxRate,
    subtotalAmount: subtotal,
    taxAmount,
    totalAmount,
  };
}

export function getCategoryAvailability(
  categoryId: string,
  checkInDate: string,
  checkOutDate: string
): {
  totalPhysicalRooms: number;
  operationalRooms: number;
  bookedRoomsCount: number;
  availableRoomsCount: number;
} {
  releaseExpiredBookingHoldsInline();
  const nowIso = new Date().toISOString();

  const totalPhysicalRooms = (
    db.prepare('SELECT COUNT(*) as cnt FROM rooms WHERE category_id = ?').get(categoryId) as {
      cnt: number;
    }
  ).cnt;

  // Exclude rooms Under Maintenance / Out of Service / Cleaning Required or unready housekeeping
  // AND rooms with active scheduled/reported maintenance
  const operationalRooms = (
    db
      .prepare(
        `SELECT COUNT(*) as cnt FROM rooms r
         WHERE r.category_id = ?
           AND r.status NOT IN ('Under Maintenance', 'Out of Service', 'Cleaning Required')
           AND COALESCE(r.housekeeping_status, 'Ready') IN ('Ready', 'Inspected')
           AND NOT EXISTS (
             SELECT 1 FROM maintenance_records m
             WHERE m.room_id = r.id
               AND m.status IN ('Scheduled', 'In Progress')
               AND m.start_date < ?
               AND m.end_date > ?
           )
           AND NOT EXISTS (
             SELECT 1 FROM maintenance_requests mr
             WHERE mr.room_id = r.id
               AND mr.status IN ('Reported', 'Assigned', 'In Progress')
           )`
      )
      .get(categoryId, checkOutDate, checkInDate) as { cnt: number }
  ).cnt;

  const bookedRow = db
    .prepare(
      `SELECT COALESCE(SUM(rooms_count), 0) as booked
       FROM bookings
       WHERE category_id = ?
         AND (
           booking_status IN ('Confirmed', 'Checked In')
           OR (booking_status = 'Pending Payment' AND (expires_at IS NULL OR expires_at > ?))
         )
         AND check_in_date < ?
         AND check_out_date > ?`
    )
    .get(categoryId, nowIso, checkOutDate, checkInDate) as { booked: number };

  const bookedRoomsCount = bookedRow.booked || 0;
  const availableRoomsCount = Math.max(0, operationalRooms - bookedRoomsCount);

  return {
    totalPhysicalRooms,
    operationalRooms,
    bookedRoomsCount,
    availableRoomsCount,
  };
}

interface RawCategoryRow {
  id: string;
  slug: string;
  name: string;
  tagline: string;
  description: string;
  price_per_night: number;
  max_adults: number;
  max_children: number;
  max_occupancy: number;
  size_sqft: number;
  bed_type: string;
  amenities_json: string;
  image_url: string;
  gallery_json: string;
  is_active: number;
  sort_order: number;
}

export function listRoomCategoriesWithStats(options?: {
  includeInactive?: boolean;
  checkInDate?: string;
  checkOutDate?: string;
}): RoomCategory[] {
  const whereClause = options?.includeInactive ? '' : 'WHERE rc.is_active = 1';
  const rows = db
    .prepare(
      `SELECT rc.*,
              (SELECT AVG(r.rating) FROM reviews r WHERE r.category_id = rc.id AND COALESCE(r.moderation_status, 'Approved') = 'Approved') as avg_rating,
              (SELECT COUNT(*) FROM reviews r WHERE r.category_id = rc.id AND COALESCE(r.moderation_status, 'Approved') = 'Approved') as review_count
       FROM room_categories rc
       ${whereClause}
       ORDER BY rc.sort_order ASC, rc.price_per_night ASC`
    )
    .all() as Array<RawCategoryRow & { avg_rating: number | null; review_count: number }>;

  const checkIn = options?.checkInDate;
  const checkOut = options?.checkOutDate;
  const hasRange = checkIn && checkOut && isValidIsoDate(checkIn) && isValidIsoDate(checkOut) && checkOut > checkIn;

  return rows.map((row) => {
    const today = getTodayIsoDate();
    const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    const avail = hasRange
      ? getCategoryAvailability(row.id, checkIn, checkOut)
      : getCategoryAvailability(row.id, today, tomorrow);

    let effectivePrice = row.price_per_night;
    let activeLabel: string | undefined;
    if (hasRange) {
      const ranged = getNightlyRatesForCategory(row.id, checkIn, checkOut);
      effectivePrice = ranged.averageNightlyRate;
      activeLabel = ranged.activeRuleNames.length > 0 ? ranged.activeRuleNames[0] : undefined;
    } else {
      const todayPricing = getEffectiveTodayRate(row.id);
      effectivePrice = todayPricing.effectivePrice;
      activeLabel = todayPricing.activeLabel;
    }

    return {
      id: row.id,
      slug: row.slug,
      name: row.name,
      tagline: row.tagline,
      description: row.description,
      pricePerNight: effectivePrice,
      basePricePerNight: row.price_per_night,
      activePriceLabel: activeLabel,
      maxAdults: row.max_adults,
      maxChildren: row.max_children,
      maxOccupancy: row.max_occupancy,
      sizeSqft: row.size_sqft,
      bedType: row.bed_type,
      amenities: JSON.parse(row.amenities_json) as string[],
      imageUrl: row.image_url,
      galleryUrls: JSON.parse(row.gallery_json) as string[],
      isActive: row.is_active === 1,
      sortOrder: row.sort_order,
      avgRating: row.avg_rating !== null ? Number(row.avg_rating.toFixed(2)) : null,
      reviewCount: row.review_count || 0,
      totalRoomsCount: avail.totalPhysicalRooms,
      availableRoomsCount: avail.availableRoomsCount,
    };
  });
}

export interface RawBookingRow {
  id: string;
  booking_code: string;
  customer_id: string;
  category_id: string;
  category_name: string;
  category_image_url: string;
  guest_name: string;
  guest_email: string;
  guest_phone: string;
  check_in_date: string;
  check_out_date: string;
  nights: number;
  adults: number;
  children: number;
  rooms_count: number;
  price_per_night: number;
  subtotal_amount: number;
  additional_charges?: number | null;
  tax_amount: number;
  original_amount?: number | null;
  discount_amount?: number | null;
  coupon_id?: string | null;
  coupon_code?: string | null;
  total_amount: number;
  nightly_breakdown_json?: string | null;
  special_requests: string;
  booking_status: BookingStatus;
  payment_status: PaymentStatus;
  qr_token?: string | null;
  qr_status?: 'ACTIVE' | 'USED' | 'CANCELLED' | null;
  cancellation_deadline?: string | null;
  cancellation_reason: string | null;
  refund_amount: number | null;
  refund_status?: string | null;
  refund_reference?: string | null;
  cancelled_at: string | null;
  checked_in_at: string | null;
  checked_out_at: string | null;
  created_at: string;
  has_review: number;
}

function getCancellationDeadlineIso(checkInDate: string, fullRefundHours: number): string {
  const checkInMs = new Date(`${checkInDate}T14:00:00Z`).getTime();
  return new Date(checkInMs - fullRefundHours * 60 * 60 * 1000).toISOString();
}

/**
 * Strictly strips internal room numbers and room IDs before returning data to customers.
 */
export function sanitizeBookingForCustomer(row: RawBookingRow): CustomerBookingDTO {
  const originalAmount =
    row.original_amount != null ? row.original_amount : row.subtotal_amount + (row.additional_charges || 0) + row.tax_amount;
  const discountAmount = row.discount_amount != null ? row.discount_amount : 0;

  let nightlyBreakdown: NightlyRateItem[] | undefined;
  if (row.nightly_breakdown_json) {
    try {
      nightlyBreakdown = JSON.parse(row.nightly_breakdown_json) as NightlyRateItem[];
    } catch {
      nightlyBreakdown = undefined;
    }
  }

  const invRow = db
    .prepare('SELECT invoice_number FROM invoices WHERE booking_id = ?')
    .get(row.id) as { invoice_number: string } | undefined;

  const preRow = db
    .prepare('SELECT status FROM pre_check_ins WHERE booking_id = ?')
    .get(row.id) as { status: PreCheckInStatus } | undefined;

  const biz = getHotelBusinessConfig();
  const deadline =
    row.cancellation_deadline ||
    getCancellationDeadlineIso(row.check_in_date, biz.cancellationFullRefundHours);

  return {
    id: row.id,
    bookingCode: row.booking_code,
    categoryId: row.category_id,
    categoryName: row.category_name,
    categoryImageUrl: row.category_image_url,
    guestName: row.guest_name,
    guestEmail: row.guest_email,
    guestPhone: row.guest_phone,
    checkInDate: row.check_in_date,
    checkOutDate: row.check_out_date,
    nights: row.nights,
    adults: row.adults,
    children: row.children,
    roomsCount: row.rooms_count,
    pricePerNight: row.price_per_night,
    subtotalAmount: row.subtotal_amount,
    additionalCharges: row.additional_charges || 0,
    taxAmount: row.tax_amount,
    originalAmount,
    discountAmount,
    couponCode: row.coupon_code || null,
    totalAmount: row.total_amount,
    nightlyBreakdown,
    specialRequests: row.special_requests,
    bookingStatus: row.booking_status,
    paymentStatus: row.payment_status,
    qrToken: row.booking_status !== 'Pending Payment' && row.booking_status !== 'Payment Failed' ? row.qr_token || null : null,
    qrStatus: row.qr_status || 'ACTIVE',
    invoiceNumber: invRow?.invoice_number || null,
    preCheckInStatus: preRow?.status || 'Not Started',
    cancellationDeadline: deadline,
    cancellationReason: row.cancellation_reason,
    refundAmount: row.refund_amount,
    refundStatus: row.refund_status || null,
    refundReference: row.refund_reference || null,
    cancelledAt: row.cancelled_at,
    checkedInAt: row.checked_in_at,
    checkedOutAt: row.checked_out_at,
    createdAt: row.created_at,
    hasReview: row.has_review > 0,
  };
}

export function mapBookingForStaff(row: RawBookingRow): StaffBookingDTO {
  const assignedRooms = db
    .prepare(
      `SELECT r.id, r.room_number, r.floor, r.status, COALESCE(r.housekeeping_status, 'Ready') as housekeeping_status
       FROM booking_room_allocations bra
       JOIN rooms r ON r.id = bra.room_id
       WHERE bra.booking_id = ?
       ORDER BY r.room_number ASC`
    )
    .all(row.id) as Array<{
      id: string;
      room_number: string;
      floor: number;
      status: RoomStatus;
      housekeeping_status: HousekeepingStatus;
    }>;

  const preRow = db
    .prepare(
      `SELECT id, booking_id, guest_full_name, contact_number, email, adults, children,
              expected_arrival_time, id_type, id_masked, special_requests, status,
              staff_notes, verified_at, submitted_at, updated_at
       FROM pre_check_ins
       WHERE booking_id = ?`
    )
    .get(row.id) as {
      id: string;
      booking_id: string;
      guest_full_name: string;
      contact_number: string;
      email: string;
      adults: number;
      children: number;
      expected_arrival_time: string;
      id_type: string;
      id_masked: string;
      special_requests: string;
      status: PreCheckInStatus;
      staff_notes: string | null;
      verified_at: string | null;
      submitted_at: string;
      updated_at: string;
    } | undefined;

  const preCheckIn: PreCheckInDTO | null = preRow
    ? {
        id: preRow.id,
        bookingId: preRow.booking_id,
        bookingCode: row.booking_code,
        guestFullName: preRow.guest_full_name,
        contactNumber: preRow.contact_number,
        email: preRow.email,
        adults: preRow.adults,
        children: preRow.children,
        expectedArrivalTime: preRow.expected_arrival_time,
        idType: preRow.id_type,
        idMasked: preRow.id_masked,
        specialRequests: preRow.special_requests,
        status: preRow.status,
        staffNotes: preRow.staff_notes,
        verifiedAt: preRow.verified_at,
        submittedAt: preRow.submitted_at,
        updatedAt: preRow.updated_at,
      }
    : null;

  return {
    ...sanitizeBookingForCustomer(row),
    customerId: row.customer_id,
    preCheckIn,
    assignedRooms: assignedRooms.map((r) => ({
      id: r.id,
      roomNumber: r.room_number,
      floor: r.floor,
      status: r.status,
      housekeepingStatus: r.housekeeping_status,
    })),
  };
}

export function computeCancellationRefund(booking: {
  check_in_date: string;
  total_amount: number;
  payment_status: PaymentStatus;
}): { refundAmount: number; refundPercent: number; newPaymentStatus: PaymentStatus; policyText: string } {
  if (booking.payment_status !== 'Paid') {
    return {
      refundAmount: 0,
      refundPercent: 0,
      newPaymentStatus: booking.payment_status,
      policyText: 'No payment captured; reservation released without charge.',
    };
  }

  const biz = getHotelBusinessConfig();
  const checkInDateTime = new Date(`${booking.check_in_date}T14:00:00Z`).getTime();
  const hoursUntilCheckIn = (checkInDateTime - Date.now()) / (1000 * 60 * 60);

  if (hoursUntilCheckIn >= biz.cancellationFullRefundHours) {
    return {
      refundAmount: booking.total_amount,
      refundPercent: 100,
      newPaymentStatus: 'Refunded',
      policyText: `100% full refund (cancelled ${biz.cancellationFullRefundHours}+ hours prior to check-in).`,
    };
  }
  if (hoursUntilCheckIn >= biz.cancellationPartialRefundHours && biz.cancellationPartialRefundPercent > 0) {
    const pct = biz.cancellationPartialRefundPercent;
    return {
      refundAmount: Math.round(booking.total_amount * (pct / 100)),
      refundPercent: pct,
      newPaymentStatus: pct === 100 ? 'Refunded' : 'Partially Refunded',
      policyText: `${pct}% refund (cancelled between ${biz.cancellationPartialRefundHours} and ${biz.cancellationFullRefundHours} hours prior to check-in).`,
    };
  }
  return {
    refundAmount: 0,
    refundPercent: 0,
    newPaymentStatus: 'Paid',
    policyText: `Non-refundable (cancelled within ${biz.cancellationPartialRefundHours} hours of check-in).`,
  };
}

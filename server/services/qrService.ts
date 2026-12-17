import QRCode from 'qrcode';
import { db } from '../db/sqlite.ts';
import { signBookingQrToken, verifyBookingQrTokenSignature } from '../utils/crypto.ts';
import { mapBookingForStaff, type RawBookingRow } from './bookingService.ts';
import type { StaffBookingDTO } from '../../src/types/hotel.ts';

export function ensureBookingQrToken(bookingId: string, bookingCode: string): string {
  const existing = db
    .prepare('SELECT qr_token FROM bookings WHERE id = ?')
    .get(bookingId) as { qr_token: string | null } | undefined;

  if (existing?.qr_token && verifyBookingQrTokenSignature(existing.qr_token, bookingId, bookingCode)) {
    return existing.qr_token;
  }

  const token = signBookingQrToken(bookingId, bookingCode);
  db.prepare("UPDATE bookings SET qr_token = ?, qr_status = COALESCE(qr_status, 'ACTIVE') WHERE id = ?").run(
    token,
    bookingId
  );
  return token;
}

export async function generateQrPngBuffer(qrToken: string): Promise<Buffer> {
  return QRCode.toBuffer(qrToken, {
    type: 'png',
    width: 320,
    margin: 2,
    color: {
      dark: '#141210',
      light: '#FFFFFF',
    },
  });
}

export async function generateQrDataUrl(qrToken: string): Promise<string> {
  return QRCode.toDataURL(qrToken, {
    width: 320,
    margin: 2,
    color: {
      dark: '#141210',
      light: '#FFFFFF',
    },
  });
}

export type QrVerificationOutcome =
  | 'Booking Verified'
  | 'Payment Pending'
  | 'Booking Cancelled'
  | 'Invalid QR Code'
  | 'Already Checked In'
  | 'Booking Not Found';

export interface QrVerificationResult {
  outcome: QrVerificationOutcome;
  validForCheckIn: boolean;
  message: string;
  booking: StaffBookingDTO | null;
}

export function verifyScannedBookingQr(rawInput: string): QrVerificationResult {
  const input = rawInput.trim();
  if (!input) {
    return {
      outcome: 'Invalid QR Code',
      validForCheckIn: false,
      message: 'QR token or Booking ID is empty.',
      booking: null,
    };
  }

  const isQrTokenFormat = input.startsWith('BAQR1.');
  let row: RawBookingRow | undefined;

  if (isQrTokenFormat) {
    const parts = input.split('.');
    if (parts.length !== 4 || !parts[1] || !parts[2] || !parts[3]) {
      return {
        outcome: 'Invalid QR Code',
        validForCheckIn: false,
        message: 'QR code structure is malformed or unreadable.',
        booking: null,
      };
    }
    const bookingCode = parts[1];
    row = db
      .prepare(
        `SELECT b.*, rc.name as category_name, rc.image_url as category_image_url,
                (SELECT COUNT(*) FROM reviews r WHERE r.booking_id = b.id) as has_review
         FROM bookings b
         JOIN room_categories rc ON rc.id = b.category_id
         WHERE UPPER(b.booking_code) = UPPER(?)`
      )
      .get(bookingCode) as RawBookingRow | undefined;

    if (!row) {
      return {
        outcome: 'Booking Not Found',
        validForCheckIn: false,
        message: `No reservation found matching reference ${bookingCode}.`,
        booking: null,
      };
    }

    const storedToken = row.qr_token || '';
    const sigValid =
      storedToken === input && verifyBookingQrTokenSignature(input, row.id, row.booking_code);
    if (!sigValid) {
      return {
        outcome: 'Invalid QR Code',
        validForCheckIn: false,
        message: 'QR cryptographic signature failed verification or token has been rotated.',
        booking: null,
      };
    }
  } else {
    row = db
      .prepare(
        `SELECT b.*, rc.name as category_name, rc.image_url as category_image_url,
                (SELECT COUNT(*) FROM reviews r WHERE r.booking_id = b.id) as has_review
         FROM bookings b
         JOIN room_categories rc ON rc.id = b.category_id
         WHERE UPPER(b.booking_code) = UPPER(?) OR b.id = ?`
      )
      .get(input, input) as RawBookingRow | undefined;

    if (!row) {
      return {
        outcome: 'Booking Not Found',
        validForCheckIn: false,
        message: `No booking record matches "${input}".`,
        booking: null,
      };
    }
  }

  const booking = mapBookingForStaff(row);

  if (row.booking_status === 'Cancelled' || row.qr_status === 'CANCELLED') {
    return {
      outcome: 'Booking Cancelled',
      validForCheckIn: false,
      message: 'This reservation was cancelled and its QR entry pass has been invalidated.',
      booking,
    };
  }

  if (row.booking_status === 'Checked In' || row.booking_status === 'Completed' || row.qr_status === 'USED') {
    return {
      outcome: 'Already Checked In',
      validForCheckIn: false,
      message: `Guest already checked in${row.checked_in_at ? ` on ${new Date(row.checked_in_at).toLocaleString()}` : ''}.`,
      booking,
    };
  }

  if (row.payment_status !== 'Paid' || row.booking_status === 'Pending Payment' || row.booking_status === 'Payment Failed') {
    return {
      outcome: 'Payment Pending',
      validForCheckIn: false,
      message: `Payment is not settled yet (Current status: ${row.payment_status}). Complete payment before check-in.`,
      booking,
    };
  }

  return {
    outcome: 'Booking Verified',
    validForCheckIn: true,
    message: 'Reservation verified and paid. Ready for room allocation and check-in.',
    booking,
  };
}

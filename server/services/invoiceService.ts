import PDFDocument from 'pdfkit';
import { env } from '../config/env.ts';
import { db, newId } from '../db/sqlite.ts';
import { ensureBookingQrToken, generateQrPngBuffer } from './qrService.ts';
import type { InvoiceDTO } from '../../src/types/hotel.ts';

export function getHotelBusinessConfig(): {
  businessName: string;
  businessAddress: string;
  businessGstin: string;
  cancellationFullRefundHours: number;
  cancellationPartialRefundHours: number;
  cancellationPartialRefundPercent: number;
} {
  const rows = db
    .prepare(
      `SELECT key, value FROM system_config
       WHERE key IN (
         'business_name',
         'business_gstin',
         'cancellation_full_refund_hours',
         'cancellation_partial_refund_hours',
         'cancellation_partial_refund_percent'
       )`
    )
    .all() as Array<{ key: string; value: string }>;

  const map = new Map(rows.map((r) => [r.key, r.value]));
  return {
    businessName: map.get('business_name') || 'Blissful Abodes Hospitality Pvt. Ltd.',
    businessAddress: env.hotelAddress,
    businessGstin: (map.get('business_gstin') || '').trim(),
    cancellationFullRefundHours: Math.max(0, Number(map.get('cancellation_full_refund_hours') || 48)),
    cancellationPartialRefundHours: Math.max(0, Number(map.get('cancellation_partial_refund_hours') || 24)),
    cancellationPartialRefundPercent: Math.min(
      100,
      Math.max(0, Number(map.get('cancellation_partial_refund_percent') || 50))
    ),
  };
}

function generateInvoiceNumber(): string {
  const year = new Date().getFullYear();
  const suffix = Math.floor(100000 + Math.random() * 900000);
  return `INV-${year}-${suffix}`;
}

export function generateOrGetInvoiceForBooking(bookingId: string): InvoiceDTO | null {
  const existing = getInvoiceDtoByBookingId(bookingId);
  if (existing) return existing;

  const booking = db
    .prepare(
      `SELECT b.*, rc.name as category_name
       FROM bookings b
       JOIN room_categories rc ON rc.id = b.category_id
       WHERE b.id = ?`
    )
    .get(bookingId) as {
      id: string;
      booking_code: string;
      customer_id: string;
      guest_name: string;
      guest_email: string;
      guest_phone: string;
      category_name: string;
      check_in_date: string;
      check_out_date: string;
      nights: number;
      rooms_count: number;
      subtotal_amount: number;
      additional_charges: number;
      discount_amount: number;
      coupon_code: string | null;
      tax_amount: number;
      total_amount: number;
      payment_status: string;
    } | undefined;

  if (!booking) return null;

  const paidPayment = db
    .prepare(
      `SELECT method, gateway_payment_id, gateway_order_id, status
       FROM payments
       WHERE booking_id = ? AND status IN ('Paid', 'Refunded', 'Partially Refunded')
       ORDER BY updated_at DESC LIMIT 1`
    )
    .get(bookingId) as {
      method: string;
      gateway_payment_id: string | null;
      gateway_order_id: string;
      status: string;
    } | undefined;

  if (!paidPayment && booking.payment_status === 'Pending') {
    return null;
  }

  const biz = getHotelBusinessConfig();
  const now = new Date().toISOString();
  const invoiceNumber = generateInvoiceNumber();

  db.prepare(
    `INSERT INTO invoices (
       id, invoice_number, booking_id, customer_id, issued_at,
       subtotal_amount, additional_charges, discount_amount, coupon_code,
       tax_amount, total_amount, amount_paid, payment_method, payment_reference,
       payment_status, business_name, business_address, business_gstin
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    newId('inv'),
    invoiceNumber,
    booking.id,
    booking.customer_id,
    now,
    booking.subtotal_amount,
    booking.additional_charges || 0,
    booking.discount_amount || 0,
    booking.coupon_code || null,
    booking.tax_amount,
    booking.total_amount,
    booking.total_amount,
    paidPayment?.method || 'Online Payment',
    paidPayment?.gateway_payment_id || paidPayment?.gateway_order_id || booking.booking_code,
    booking.payment_status,
    biz.businessName,
    biz.businessAddress,
    biz.businessGstin || null
  );

  return getInvoiceDtoByBookingId(bookingId);
}

export function getInvoiceDtoByBookingId(bookingId: string): InvoiceDTO | null {
  const row = db
    .prepare(
      `SELECT inv.*, b.booking_code, b.guest_name, b.guest_email, b.guest_phone,
              rc.name as category_name, b.check_in_date, b.check_out_date, b.nights, b.rooms_count
       FROM invoices inv
       JOIN bookings b ON b.id = inv.booking_id
       JOIN room_categories rc ON rc.id = b.category_id
       WHERE inv.booking_id = ?`
    )
    .get(bookingId) as {
      id: string;
      invoice_number: string;
      booking_id: string;
      booking_code: string;
      issued_at: string;
      guest_name: string;
      guest_email: string;
      guest_phone: string;
      category_name: string;
      check_in_date: string;
      check_out_date: string;
      nights: number;
      rooms_count: number;
      subtotal_amount: number;
      additional_charges: number;
      discount_amount: number;
      coupon_code: string | null;
      tax_amount: number;
      total_amount: number;
      amount_paid: number;
      payment_method: string;
      payment_reference: string;
      payment_status: string;
      business_name: string;
      business_address: string;
      business_gstin: string | null;
    } | undefined;

  if (!row) return null;

  return {
    id: row.id,
    invoiceNumber: row.invoice_number,
    bookingId: row.booking_id,
    bookingCode: row.booking_code,
    issuedAt: row.issued_at,
    customerName: row.guest_name,
    customerEmail: row.guest_email,
    customerPhone: row.guest_phone,
    categoryName: row.category_name,
    checkInDate: row.check_in_date,
    checkOutDate: row.check_out_date,
    nights: row.nights,
    roomsCount: row.rooms_count,
    subtotalAmount: row.subtotal_amount,
    additionalCharges: row.additional_charges,
    discountAmount: row.discount_amount,
    couponCode: row.coupon_code,
    taxAmount: row.tax_amount,
    totalAmount: row.total_amount,
    amountPaid: row.amount_paid,
    paymentMethod: row.payment_method,
    paymentReference: row.payment_reference,
    paymentStatus: row.payment_status,
    businessName: row.business_name,
    businessAddress: row.business_address,
    businessGstin: row.business_gstin,
  };
}

export async function renderInvoicePdfBuffer(invoice: InvoiceDTO): Promise<Buffer> {
  const qrToken = ensureBookingQrToken(invoice.bookingId, invoice.bookingCode);
  const qrBuffer = await generateQrPngBuffer(qrToken);

  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48 });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    // Header band
    doc.rect(0, 0, doc.page.width, 110).fill('#141210');
    doc.fillColor('#FAF8F5').fontSize(22).font('Helvetica-Bold').text('BLISSFUL ABODES', 48, 32);
    doc.fillColor('#D6C7B2').fontSize(10).font('Helvetica').text(invoice.businessName, 48, 60);
    doc.text(invoice.businessAddress, 48, 74);
    if (invoice.businessGstin) {
      doc.text(`Tax / GSTIN: ${invoice.businessGstin}`, 48, 88);
    }

    doc.fillColor('#FAF8F5').fontSize(16).font('Helvetica-Bold').text('TAX INVOICE', 400, 34, { align: 'right', width: 147 });
    doc.fillColor('#D6C7B2').fontSize(10).font('Helvetica').text(`Invoice #: ${invoice.invoiceNumber}`, 400, 58, { align: 'right', width: 147 });
    doc.text(`Issued: ${invoice.issuedAt.slice(0, 10)}`, 400, 74, { align: 'right', width: 147 });

    doc.fillColor('#141210');
    let y = 135;

    // Guest & Reservation block
    doc.fontSize(10).font('Helvetica-Bold').fillColor('#9A7240').text('BILLED TO GUEST', 48, y);
    doc.text('RESERVATION SUMMARY', 320, y);
    y += 18;
    doc.font('Helvetica').fillColor('#141210').fontSize(10);
    doc.text(invoice.customerName, 48, y);
    doc.text(`Booking ID: ${invoice.bookingCode}`, 320, y);
    y += 15;
    doc.text(invoice.customerEmail, 48, y);
    doc.text(`Room Category: ${invoice.categoryName}`, 320, y);
    y += 15;
    doc.text(invoice.customerPhone, 48, y);
    doc.text(`Stay: ${invoice.checkInDate} to ${invoice.checkOutDate} (${invoice.nights} nights)`, 320, y);
    y += 15;
    doc.text(`Rooms Reserved: ${invoice.roomsCount}`, 320, y);

    y += 32;
    doc.moveTo(48, y).lineTo(547, y).strokeColor('#E6E0D6').stroke();
    y += 16;

    // Charges table header
    doc.rect(48, y, 499, 26).fill('#F4F0EA');
    doc.fillColor('#141210').font('Helvetica-Bold').fontSize(10);
    doc.text('Description', 60, y + 8);
    doc.text('Amount (INR)', 430, y + 8, { width: 105, align: 'right' });
    y += 34;

    const addLine = (label: string, value: string, bold = false, color = '#141210') => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(10).fillColor(color);
      doc.text(label, 60, y);
      doc.text(value, 430, y, { width: 105, align: 'right' });
      y += 20;
    };

    addLine(
      `${invoice.categoryName} (${invoice.roomsCount} x ${invoice.nights} nights)`,
      `INR ${invoice.subtotalAmount.toLocaleString('en-IN')}`
    );
    if (invoice.additionalCharges > 0) {
      addLine('Additional Charges', `INR ${invoice.additionalCharges.toLocaleString('en-IN')}`);
    }
    if (invoice.discountAmount > 0) {
      addLine(
        `Coupon Discount${invoice.couponCode ? ` (${invoice.couponCode})` : ''}`,
        `- INR ${invoice.discountAmount.toLocaleString('en-IN')}`,
        false,
        '#15803D'
      );
    }
    addLine('Hotel Taxes & GST', `INR ${invoice.taxAmount.toLocaleString('en-IN')}`);

    doc.moveTo(48, y + 4).lineTo(547, y + 4).strokeColor('#E6E0D6').stroke();
    y += 14;
    addLine('TOTAL PAYABLE / AMOUNT PAID', `INR ${invoice.totalAmount.toLocaleString('en-IN')}`, true);

    y += 16;
    doc.rect(48, y, 320, 94).strokeColor('#E6E0D6').stroke();
    doc.font('Helvetica-Bold').fontSize(10).fillColor('#9A7240').text('PAYMENT DETAILS', 60, y + 12);
    doc.font('Helvetica').fontSize(10).fillColor('#141210');
    doc.text(`Method: ${invoice.paymentMethod}`, 60, y + 32);
    doc.text(`Transaction Reference: ${invoice.paymentReference}`, 60, y + 48);
    doc.text(`Payment Status: ${invoice.paymentStatus}`, 60, y + 64);

    // Embedded Reception QR pass
    doc.image(qrBuffer, 420, y - 4, { width: 92, height: 92 });
    doc.fontSize(8).fillColor('#5C554C').text('Scan at Reception', 420, y + 92, { width: 92, align: 'center' });

    y += 128;
    doc.fontSize(9).fillColor('#5C554C').text(
      `For assistance, contact ${env.hotelContactEmail} or ${env.hotelContactPhone}. Present your booking QR code or Booking ID (${invoice.bookingCode}) at reception upon arrival.`,
      48,
      y,
      { width: 499 }
    );

    doc.end();
  });
}

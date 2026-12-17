import nodemailer from 'nodemailer';
import { env, isAwsSesConfigured, isSmtpConfigured } from '../config/env.ts';
import { db, newId } from '../db/sqlite.ts';
import { signAwsRequest } from '../adapters/aws/awsSigV4.ts';
import { logCloudWatchEvent } from '../adapters/aws/cloudwatchLogger.ts';

function escapeHtml(value: string | number | null | undefined): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

interface EmailAttachment {
  filename: string;
  content: Buffer;
  contentType: string;
  cid?: string;
}

interface DispatchEmailArgs {
  to: string;
  recipientUserId?: string | null;
  bookingId?: string | null;
  subject: string;
  emailType: string;
  htmlBody: string;
  textBody: string;
  attachments?: EmailAttachment[];
}

async function sendViaAwsSes(args: DispatchEmailArgs): Promise<{ messageId: string }> {
  const host = `email.${env.awsRegion}.amazonaws.com`;
  const reqPath = '/v2/email/outbound-emails';
  const payload = JSON.stringify({
    FromEmailAddress: env.sesFromEmail,
    Destination: {
      ToAddresses: [args.to],
    },
    Content: {
      Simple: {
        Subject: { Data: args.subject, Charset: 'UTF-8' },
        Body: {
          Html: { Data: args.htmlBody, Charset: 'UTF-8' },
          Text: { Data: args.textBody, Charset: 'UTF-8' },
        },
      },
    },
  });

  const headers = signAwsRequest({
    method: 'POST',
    host,
    path: reqPath,
    region: env.awsRegion,
    service: 'ses',
    accessKeyId: env.awsAccessKeyId,
    secretAccessKey: env.awsSecretAccessKey,
    headers: {
      'content-type': 'application/json',
    },
    body: payload,
  });

  const resp = await fetch(`https://${host}${reqPath}`, {
    method: 'POST',
    headers,
    body: payload,
  });
  const data = (await resp.json().catch(() => ({}))) as { MessageId?: string; message?: string };
  if (!resp.ok) {
    throw new Error(data.message || `AWS SES rejected email (${resp.status})`);
  }
  return { messageId: data.MessageId || newId('ses') };
}

async function sendViaSmtp(args: DispatchEmailArgs): Promise<{ messageId: string }> {
  const transporter = nodemailer.createTransport({
    host: env.smtpHost,
    port: env.smtpPort,
    secure: env.smtpPort === 465,
    auth: {
      user: env.smtpUser,
      pass: env.smtpPass,
    },
  });
  const info = await transporter.sendMail({
    from: env.smtpFrom || env.hotelContactEmail,
    to: args.to,
    subject: args.subject,
    text: args.textBody,
    html: args.htmlBody,
    attachments: (args.attachments || []).map((a) => ({
      filename: a.filename,
      content: a.content,
      contentType: a.contentType,
      cid: a.cid,
    })),
  });
  return { messageId: info.messageId };
}

export async function dispatchEmail(args: DispatchEmailArgs): Promise<{
  id: string;
  provider: string;
  status: string;
  errorMessage?: string | null;
}> {
  const id = newId('eml');
  const now = new Date().toISOString();
  let provider = 'local_outbox_pending_ses';
  let status = 'STORED_IN_OUTBOX';
  let messageId: string | null = null;
  let errorMessage: string | null = null;

  try {
    if (isAwsSesConfigured()) {
      provider = 'aws_ses';
      const res = await sendViaAwsSes(args);
      messageId = res.messageId;
      status = 'SENT';
    } else if (isSmtpConfigured()) {
      provider = 'smtp';
      const res = await sendViaSmtp(args);
      messageId = res.messageId;
      status = 'SENT';
    }
  } catch (err) {
    status = 'FAILED';
    errorMessage = err instanceof Error ? err.message : 'Email delivery error';
    logCloudWatchEvent('ERROR', 'EMAIL_DISPATCH_FAILED', {
      emailType: args.emailType,
      provider,
      error: errorMessage,
    });
  }

  db.prepare(`
    INSERT INTO email_outbox (
      id, recipient_email, recipient_user_id, booking_id, subject, email_type,
      html_body, text_body, delivery_provider, delivery_status, provider_message_id, error_message, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    args.to,
    args.recipientUserId ?? null,
    args.bookingId ?? null,
    args.subject,
    args.emailType,
    args.htmlBody,
    args.textBody,
    provider,
    status,
    messageId,
    errorMessage,
    now
  );

  logCloudWatchEvent('INFO', 'EMAIL_DISPATCHED', {
    emailId: id,
    emailType: args.emailType,
    provider,
    status,
  });

  return { id, provider, status, errorMessage };
}

function wrapLuxuryEmailShell(title: string, innerHtml: string): string {
  return `<!doctype html>
<html>
<body style="margin:0;padding:0;background:#FAF8F5;font-family:'Plus Jakarta Sans',Arial,sans-serif;color:#141210;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#FAF8F5;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="600" cellspacing="0" cellpadding="0" style="background:#FFFFFF;border:1px solid #E6E0D6;">
          <tr>
            <td style="background:#141210;padding:28px 32px;text-align:center;">
              <div style="font-family:Georgia,serif;font-size:24px;letter-spacing:3px;color:#FAF8F5;font-weight:500;">BLISSFUL ABODES</div>
              <div style="font-size:12px;color:#D6C7B2;margin-top:6px;letter-spacing:1px;">Luxury Hotel &amp; Sanctuary</div>
            </td>
          </tr>
          <tr>
            <td style="padding:32px;">
              <h1 style="font-family:Georgia,serif;font-size:24px;font-weight:500;margin:0 0 16px;color:#141210;">${escapeHtml(title)}</h1>
              ${innerHtml}
            </td>
          </tr>
          <tr>
            <td style="background:#F4F0EA;padding:20px 32px;border-top:1px solid #E6E0D6;font-size:12px;color:#5C554C;line-height:1.6;">
              <strong>Blissful Abodes Concierge</strong><br/>
              ${escapeHtml(env.hotelAddress)}<br/>
              Email: ${escapeHtml(env.hotelContactEmail)} &middot; Phone: ${escapeHtml(env.hotelContactPhone)}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export interface CustomerBookingEmailPayload {
  bookingId: string;
  bookingCode: string;
  customerId: string;
  customerName: string;
  customerEmail: string;
  categoryName: string;
  checkInDate: string;
  checkOutDate: string;
  nights: number;
  adults: number;
  children: number;
  roomsCount: number;
  originalAmount?: number;
  discountAmount?: number;
  couponCode?: string | null;
  totalAmount: number;
  paymentStatus: string;
  bookingStatus: string;
  refundAmount?: number | null;
  cancellationReason?: string | null;
  qrToken?: string | null;
  qrDataUrl?: string | null;
  qrPngBuffer?: Buffer | null;
  invoiceNumber?: string | null;
  invoicePdfBuffer?: Buffer | null;
}

// Note: CustomerBookingEmailPayload intentionally omits internal room numbers.
export async function sendBookingConfirmationEmail(payload: CustomerBookingEmailPayload) {
  const formattedTotal = `INR ${payload.totalAmount.toLocaleString('en-IN')}`;
  const invoiceLink = `${env.appUrl}/customer/dashboard?tab=invoices&booking=${encodeURIComponent(payload.bookingCode)}`;
  const qrHtml = payload.qrDataUrl
    ? `<div style="margin:24px 0;padding:20px;border:1px solid #E6E0D6;background:#FAF8F5;text-align:center;">
         <div style="font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#9A7240;font-weight:600;margin-bottom:10px;">Digital Reception Check-In Pass</div>
         <img src="${payload.qrDataUrl}" alt="Booking QR Code" width="180" height="180" style="display:inline-block;border:1px solid #E6E0D6;background:#FFFFFF;padding:8px;" />
         <div style="margin-top:8px;font-family:monospace;font-size:12px;color:#141210;font-weight:600;">${escapeHtml(payload.bookingCode)}</div>
       </div>`
    : '';

  const htmlBody = wrapLuxuryEmailShell(
    'Booking Confirmation',
    `
    <p style="font-size:15px;line-height:1.6;margin:0 0 16px;">Dear ${escapeHtml(payload.customerName)},</p>
    <p style="font-size:15px;line-height:1.6;margin:0 0 24px;color:#141210;">
      Your booking at Blissful Abodes has been successfully confirmed. Please present your booking confirmation QR code or Booking ID at the hotel reception during arrival.
    </p>
    <table width="100%" cellspacing="0" cellpadding="8" style="border:1px solid #E6E0D6;border-collapse:collapse;font-size:14px;margin-bottom:20px;">
      <tr style="background:#FAF8F5;"><td style="border-bottom:1px solid #E6E0D6;color:#5C554C;">Booking ID</td><td style="border-bottom:1px solid #E6E0D6;font-family:monospace;font-weight:600;">${escapeHtml(payload.bookingCode)}</td></tr>
      <tr><td style="border-bottom:1px solid #E6E0D6;color:#5C554C;">Room Category</td><td style="border-bottom:1px solid #E6E0D6;font-weight:600;">${escapeHtml(payload.categoryName)} (${payload.roomsCount} ${payload.roomsCount === 1 ? 'Suite/Room' : 'Suites/Rooms'})</td></tr>
      <tr style="background:#FAF8F5;"><td style="border-bottom:1px solid #E6E0D6;color:#5C554C;">Check-In Date</td><td style="border-bottom:1px solid #E6E0D6;">${escapeHtml(payload.checkInDate)} (from 2:00 PM)</td></tr>
      <tr><td style="border-bottom:1px solid #E6E0D6;color:#5C554C;">Check-Out Date</td><td style="border-bottom:1px solid #E6E0D6;">${escapeHtml(payload.checkOutDate)} (until 11:00 AM)</td></tr>
      <tr style="background:#FAF8F5;"><td style="border-bottom:1px solid #E6E0D6;color:#5C554C;">Duration</td><td style="border-bottom:1px solid #E6E0D6;">${payload.nights} ${payload.nights === 1 ? 'Night' : 'Nights'}</td></tr>
      <tr><td style="border-bottom:1px solid #E6E0D6;color:#5C554C;">Guests</td><td style="border-bottom:1px solid #E6E0D6;">${payload.adults} Adults, ${payload.children} Children</td></tr>
      ${
        payload.couponCode && (payload.discountAmount || 0) > 0
          ? `<tr style="background:#FAF8F5;"><td style="border-bottom:1px solid #E6E0D6;color:#5C554C;">Coupon Applied (${escapeHtml(payload.couponCode)})</td><td style="border-bottom:1px solid #E6E0D6;color:#15803D;font-weight:600;">- INR ${(payload.discountAmount || 0).toLocaleString('en-IN')}</td></tr>`
          : ''
      }
      <tr><td style="border-bottom:1px solid #E6E0D6;color:#5C554C;">Amount Paid</td><td style="border-bottom:1px solid #E6E0D6;font-weight:600;">${escapeHtml(formattedTotal)}</td></tr>
      <tr style="background:#FAF8F5;"><td style="border-bottom:1px solid #E6E0D6;color:#5C554C;">Payment Status</td><td style="border-bottom:1px solid #E6E0D6;">${escapeHtml(payload.paymentStatus)}</td></tr>
      <tr><td style="color:#5C554C;">Booking Status</td><td style="font-weight:600;">${escapeHtml(payload.bookingStatus)}</td></tr>
      ${
        payload.invoiceNumber
          ? `<tr style="background:#FAF8F5;"><td style="border-top:1px solid #E6E0D6;color:#5C554C;">Invoice Number</td><td style="border-top:1px solid #E6E0D6;font-family:monospace;">${escapeHtml(payload.invoiceNumber)}</td></tr>`
          : ''
      }
    </table>
    ${qrHtml}
    <p style="margin:0 0 20px;text-align:center;">
      <a href="${escapeHtml(invoiceLink)}" style="display:inline-block;background:#141210;color:#FAF8F5;text-decoration:none;padding:12px 24px;font-size:13px;font-weight:600;">
        View Digital Invoice &amp; Pre-Check-In
      </a>
    </p>
    <p style="font-size:13px;color:#5C554C;line-height:1.6;">
      Your suite assignment will be completed by our reception team upon check-in verification. Complete your Online Pre-Check-In in your Customer Dashboard for expedited arrival.
    </p>
    `
  );

  const textBody = [
    `BLISSFUL ABODES — Booking Confirmation`,
    `Dear ${payload.customerName},`,
    `Your booking at Blissful Abodes has been successfully confirmed. Please present your booking confirmation QR code or Booking ID at the hotel reception during arrival.`,
    `Booking ID: ${payload.bookingCode}`,
    `Room Category: ${payload.categoryName} (${payload.roomsCount})`,
    `Check-In: ${payload.checkInDate} (from 2:00 PM)`,
    `Check-Out: ${payload.checkOutDate} (until 11:00 AM)`,
    `Nights: ${payload.nights}`,
    `Guests: ${payload.adults} Adults, ${payload.children} Children`,
    ...(payload.couponCode && (payload.discountAmount || 0) > 0
      ? [`Coupon (${payload.couponCode}): - INR ${(payload.discountAmount || 0).toLocaleString('en-IN')}`]
      : []),
    `Amount Paid: ${formattedTotal}`,
    `Payment Status: ${payload.paymentStatus}`,
    `Booking Status: ${payload.bookingStatus}`,
    ...(payload.invoiceNumber ? [`Invoice Number: ${payload.invoiceNumber}`] : []),
    ...(payload.qrToken ? [`Reception QR Token: ${payload.qrToken}`] : []),
    `Invoice & Portal Link: ${invoiceLink}`,
    `Contact: ${env.hotelContactEmail} | ${env.hotelContactPhone}`,
  ].join('\n');

  const attachments: EmailAttachment[] = [];
  if (payload.invoicePdfBuffer) {
    attachments.push({
      filename: `${payload.invoiceNumber || payload.bookingCode}-Invoice.pdf`,
      content: payload.invoicePdfBuffer,
      contentType: 'application/pdf',
    });
  }
  if (payload.qrPngBuffer) {
    attachments.push({
      filename: `${payload.bookingCode}-Reception-QR.png`,
      content: payload.qrPngBuffer,
      contentType: 'image/png',
    });
  }

  return dispatchEmail({
    to: payload.customerEmail,
    recipientUserId: payload.customerId,
    bookingId: payload.bookingId,
    subject: `Booking Confirmed — ${payload.bookingCode} | Blissful Abodes`,
    emailType: 'BOOKING_CONFIRMATION',
    htmlBody,
    textBody,
    attachments,
  });
}

export async function sendBookingCancellationEmail(payload: CustomerBookingEmailPayload) {
  const refundText =
    payload.refundAmount != null
      ? `INR ${payload.refundAmount.toLocaleString('en-IN')}`
      : 'Per Cancellation Policy';
  const htmlBody = wrapLuxuryEmailShell(
    'Reservation Cancelled',
    `
    <p style="font-size:15px;line-height:1.6;margin:0 0 20px;">Dear ${escapeHtml(payload.customerName)},</p>
    <p style="font-size:15px;line-height:1.6;margin:0 0 24px;">
      This confirms the cancellation of your reservation at Blissful Abodes.
    </p>
    <table width="100%" cellspacing="0" cellpadding="8" style="border:1px solid #E6E0D6;border-collapse:collapse;font-size:14px;margin-bottom:24px;">
      <tr style="background:#FAF8F5;"><td style="border-bottom:1px solid #E6E0D6;color:#5C554C;">Booking ID</td><td style="border-bottom:1px solid #E6E0D6;font-family:monospace;font-weight:600;">${escapeHtml(payload.bookingCode)}</td></tr>
      <tr><td style="border-bottom:1px solid #E6E0D6;color:#5C554C;">Room Category</td><td style="border-bottom:1px solid #E6E0D6;">${escapeHtml(payload.categoryName)}</td></tr>
      <tr style="background:#FAF8F5;"><td style="border-bottom:1px solid #E6E0D6;color:#5C554C;">Original Dates</td><td style="border-bottom:1px solid #E6E0D6;">${escapeHtml(payload.checkInDate)} to ${escapeHtml(payload.checkOutDate)}</td></tr>
      <tr><td style="border-bottom:1px solid #E6E0D6;color:#5C554C;">Refund Amount</td><td style="border-bottom:1px solid #E6E0D6;font-weight:600;">${escapeHtml(refundText)}</td></tr>
      <tr style="background:#FAF8F5;"><td style="border-bottom:1px solid #E6E0D6;color:#5C554C;">Payment Status</td><td style="border-bottom:1px solid #E6E0D6;">${escapeHtml(payload.paymentStatus)}</td></tr>
      <tr><td style="color:#5C554C;">Booking Status</td><td style="font-weight:600;">${escapeHtml(payload.bookingStatus)}</td></tr>
    </table>
    `
  );

  const textBody = `Booking ${payload.bookingCode} has been cancelled. Payment status: ${payload.paymentStatus}. Refund: ${refundText}.`;

  return dispatchEmail({
    to: payload.customerEmail,
    recipientUserId: payload.customerId,
    bookingId: payload.bookingId,
    subject: `Reservation Cancelled — ${payload.bookingCode} | Blissful Abodes`,
    emailType: 'BOOKING_CANCELLATION',
    htmlBody,
    textBody,
  });
}

export async function sendBookingStatusUpdateEmail(payload: CustomerBookingEmailPayload) {
  const htmlBody = wrapLuxuryEmailShell(
    `Reservation Update: ${payload.bookingStatus}`,
    `
    <p style="font-size:15px;line-height:1.6;margin:0 0 20px;">Dear ${escapeHtml(payload.customerName)},</p>
    <p style="font-size:15px;line-height:1.6;margin:0 0 24px;">
      Your reservation <strong>${escapeHtml(payload.bookingCode)}</strong> (${escapeHtml(payload.categoryName)}) status has been updated to <strong>${escapeHtml(payload.bookingStatus)}</strong>.
    </p>
    <p style="font-size:14px;color:#5C554C;line-height:1.6;">
      Dates: ${escapeHtml(payload.checkInDate)} to ${escapeHtml(payload.checkOutDate)} &middot; Guests: ${payload.adults} Adults, ${payload.children} Children.
    </p>
    `
  );
  const textBody = `Your Blissful Abodes booking ${payload.bookingCode} (${payload.categoryName}) status is now: ${payload.bookingStatus}.`;

  return dispatchEmail({
    to: payload.customerEmail,
    recipientUserId: payload.customerId,
    bookingId: payload.bookingId,
    subject: `Stay Update (${payload.bookingStatus}) — ${payload.bookingCode} | Blissful Abodes`,
    emailType: 'BOOKING_STATUS_UPDATE',
    htmlBody,
    textBody,
  });
}

export async function sendVerificationEmail(args: {
  userId: string;
  email: string;
  fullName: string;
  verifyUrl: string;
}) {
  const htmlBody = wrapLuxuryEmailShell(
    'Verify Your Email Address',
    `
    <p style="font-size:15px;line-height:1.6;margin:0 0 16px;">Dear ${escapeHtml(args.fullName)},</p>
    <p style="font-size:15px;line-height:1.6;margin:0 0 24px;">
      Welcome to Blissful Abodes. Please verify your email address to activate full booking and reservation management access.
    </p>
    <p style="margin:0 0 24px;">
      <a href="${escapeHtml(args.verifyUrl)}" style="display:inline-block;background:#141210;color:#FFFFFF;text-decoration:none;padding:12px 24px;font-size:14px;font-weight:600;">
        Verify Email Address
      </a>
    </p>
    <p style="font-size:12px;color:#5C554C;word-break:break-all;">Or copy this link: ${escapeHtml(args.verifyUrl)}</p>
    `
  );
  const textBody = `Welcome to Blissful Abodes, ${args.fullName}. Verify your email here: ${args.verifyUrl}`;
  return dispatchEmail({
    to: args.email,
    recipientUserId: args.userId,
    subject: 'Verify Your Email | Blissful Abodes',
    emailType: 'EMAIL_VERIFICATION',
    htmlBody,
    textBody,
  });
}

export async function sendPasswordResetEmail(args: {
  userId: string;
  email: string;
  fullName: string;
  resetUrl: string;
}) {
  const htmlBody = wrapLuxuryEmailShell(
    'Password Reset Request',
    `
    <p style="font-size:15px;line-height:1.6;margin:0 0 16px;">Dear ${escapeHtml(args.fullName)},</p>
    <p style="font-size:15px;line-height:1.6;margin:0 0 24px;">
      We received a request to reset your Blissful Abodes account password. This link expires in 30 minutes.
    </p>
    <p style="margin:0 0 24px;">
      <a href="${escapeHtml(args.resetUrl)}" style="display:inline-block;background:#141210;color:#FFFFFF;text-decoration:none;padding:12px 24px;font-size:14px;font-weight:600;">
        Reset Password
      </a>
    </p>
    <p style="font-size:12px;color:#5C554C;">If you did not request this change, you may ignore this message safely.</p>
    `
  );
  const textBody = `Reset your Blissful Abodes password using this link (expires in 30 minutes): ${args.resetUrl}`;
  return dispatchEmail({
    to: args.email,
    recipientUserId: args.userId,
    subject: 'Password Reset | Blissful Abodes',
    emailType: 'PASSWORD_RESET',
    htmlBody,
    textBody,
  });
}

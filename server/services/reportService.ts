import PDFDocument from 'pdfkit';
import ExcelJS from 'exceljs';
import { db } from '../db/sqlite.ts';

export type AdminReportType =
  | 'bookings'
  | 'customers'
  | 'revenue'
  | 'occupancy'
  | 'payments'
  | 'coupons'
  | 'staff-activity'
  | 'maintenance';

interface ReportDataset {
  title: string;
  subtitle: string;
  columns: Array<{ header: string; key: string; width: number }>;
  rows: Array<Record<string, string | number>>;
}

export function buildReportDataset(
  reportType: AdminReportType,
  startDate?: string,
  endDate?: string
): ReportDataset {
  const hasRange = Boolean(startDate && endDate);
  const subtitle = hasRange
    ? `Reporting Period: ${startDate} to ${endDate}`
    : `Generated On: ${new Date().toISOString().slice(0, 10)}`;

  switch (reportType) {
    case 'bookings': {
      const rows = db
        .prepare(
          `SELECT b.booking_code, b.guest_name, b.guest_email, rc.name as category_name,
                  b.check_in_date, b.check_out_date, b.nights, b.rooms_count,
                  b.total_amount, b.booking_status, b.payment_status
           FROM bookings b
           JOIN room_categories rc ON rc.id = b.category_id
           ${hasRange ? 'WHERE b.check_in_date >= ? AND b.check_in_date <= ?' : ''}
           ORDER BY b.created_at DESC`
        )
        .all(...(hasRange ? [startDate, endDate] : [])) as Array<Record<string, string | number>>;

      return {
        title: 'Blissful Abodes — Bookings Report',
        subtitle,
        columns: [
          { header: 'Booking ID', key: 'booking_code', width: 18 },
          { header: 'Guest Name', key: 'guest_name', width: 22 },
          { header: 'Category', key: 'category_name', width: 18 },
          { header: 'Check-In', key: 'check_in_date', width: 13 },
          { header: 'Check-Out', key: 'check_out_date', width: 13 },
          { header: 'Nights', key: 'nights', width: 8 },
          { header: 'Total (INR)', key: 'total_amount', width: 14 },
          { header: 'Booking Status', key: 'booking_status', width: 16 },
          { header: 'Payment Status', key: 'payment_status', width: 16 },
        ],
        rows,
      };
    }

    case 'customers': {
      const rows = db
        .prepare(
          `SELECT u.full_name, u.email, u.phone,
                  CASE WHEN u.email_verified = 1 THEN 'Verified' ELSE 'Unverified' END as verified_status,
                  COUNT(b.id) as total_bookings,
                  COALESCE(SUM(CASE WHEN b.payment_status = 'Paid' THEN b.total_amount ELSE 0 END), 0) as total_spent,
                  substr(u.created_at, 1, 10) as joined_date
           FROM users u
           LEFT JOIN bookings b ON b.customer_id = u.id
           WHERE u.role = 'CUSTOMER'
           GROUP BY u.id
           ORDER BY total_spent DESC, u.created_at DESC`
        )
        .all() as Array<Record<string, string | number>>;

      return {
        title: 'Blissful Abodes — Customer Directory Report',
        subtitle,
        columns: [
          { header: 'Full Name', key: 'full_name', width: 24 },
          { header: 'Email', key: 'email', width: 28 },
          { header: 'Phone', key: 'phone', width: 16 },
          { header: 'Verification', key: 'verified_status', width: 14 },
          { header: 'Bookings', key: 'total_bookings', width: 10 },
          { header: 'Spent (INR)', key: 'total_spent', width: 14 },
          { header: 'Joined Date', key: 'joined_date', width: 13 },
        ],
        rows,
      };
    }

    case 'revenue': {
      const rows = db
        .prepare(
          `SELECT rc.name as category_name,
                  COUNT(b.id) as bookings_count,
                  COALESCE(SUM(b.subtotal_amount), 0) as subtotal_revenue,
                  COALESCE(SUM(b.discount_amount), 0) as coupon_discounts,
                  COALESCE(SUM(b.tax_amount), 0) as tax_collected,
                  COALESCE(SUM(b.total_amount), 0) as net_revenue,
                  COALESCE(SUM(COALESCE(b.refund_amount, 0)), 0) as total_refunds
           FROM room_categories rc
           LEFT JOIN bookings b ON b.category_id = rc.id AND b.payment_status IN ('Paid', 'Partially Refunded', 'Refunded')
             ${hasRange ? 'AND substr(b.created_at, 1, 10) >= ? AND substr(b.created_at, 1, 10) <= ?' : ''}
           GROUP BY rc.id
           ORDER BY net_revenue DESC`
        )
        .all(...(hasRange ? [startDate, endDate] : [])) as Array<Record<string, string | number>>;

      return {
        title: 'Blissful Abodes — Category Revenue Report',
        subtitle,
        columns: [
          { header: 'Room Category', key: 'category_name', width: 22 },
          { header: 'Bookings', key: 'bookings_count', width: 12 },
          { header: 'Subtotal (INR)', key: 'subtotal_revenue', width: 15 },
          { header: 'Discounts (INR)', key: 'coupon_discounts', width: 15 },
          { header: 'Taxes (INR)', key: 'tax_collected', width: 14 },
          { header: 'Net Total (INR)', key: 'net_revenue', width: 15 },
          { header: 'Refunds (INR)', key: 'total_refunds', width: 14 },
        ],
        rows,
      };
    }

    case 'occupancy': {
      const rows = db
        .prepare(
          `SELECT rc.name as category_name,
                  COUNT(r.id) as total_rooms,
                  SUM(CASE WHEN r.status IN ('Under Maintenance', 'Out of Service') THEN 1 ELSE 0 END) as maintenance_rooms,
                  SUM(CASE WHEN r.status NOT IN ('Under Maintenance', 'Out of Service') THEN 1 ELSE 0 END) as sellable_rooms,
                  SUM(CASE WHEN r.status IN ('Occupied', 'Booked') THEN 1 ELSE 0 END) as active_rooms,
                  SUM(CASE WHEN r.status = 'Available' AND r.housekeeping_status = 'Ready' THEN 1 ELSE 0 END) as ready_available_rooms
           FROM room_categories rc
           LEFT JOIN rooms r ON r.category_id = rc.id
           GROUP BY rc.id
           ORDER BY rc.sort_order ASC`
        )
        .all() as Array<Record<string, string | number>>;

      const enriched = rows.map((r) => {
        const sellable = Number(r.sellable_rooms || 0);
        const active = Number(r.active_rooms || 0);
        const rate = sellable > 0 ? `${Math.round((active / sellable) * 100)}%` : '0%';
        return { ...r, occupancy_rate: rate };
      });

      return {
        title: 'Blissful Abodes — Inventory & Occupancy Report',
        subtitle,
        columns: [
          { header: 'Room Category', key: 'category_name', width: 22 },
          { header: 'Total Rooms', key: 'total_rooms', width: 13 },
          { header: 'Sellable Inventory', key: 'sellable_rooms', width: 18 },
          { header: 'Occupied/Booked', key: 'active_rooms', width: 16 },
          { header: 'Maintenance', key: 'maintenance_rooms', width: 14 },
          { header: 'Ready Available', key: 'ready_available_rooms', width: 16 },
          { header: 'Occupancy %', key: 'occupancy_rate', width: 13 },
        ],
        rows: enriched,
      };
    }

    case 'payments': {
      const rows = db
        .prepare(
          `SELECT p.gateway_order_id, COALESCE(p.gateway_payment_id, '-') as gateway_payment_id,
                  b.booking_code, p.method, p.amount, p.currency, p.status,
                  substr(p.created_at, 1, 10) as created_date
           FROM payments p
           JOIN bookings b ON b.id = p.booking_id
           ${hasRange ? 'WHERE substr(p.created_at, 1, 10) >= ? AND substr(p.created_at, 1, 10) <= ?' : ''}
           ORDER BY p.created_at DESC`
        )
        .all(...(hasRange ? [startDate, endDate] : [])) as Array<Record<string, string | number>>;

      return {
        title: 'Blissful Abodes — Payments & Transactions Report',
        subtitle,
        columns: [
          { header: 'Order ID', key: 'gateway_order_id', width: 24 },
          { header: 'Payment ID', key: 'gateway_payment_id', width: 24 },
          { header: 'Booking ID', key: 'booking_code', width: 16 },
          { header: 'Method', key: 'method', width: 14 },
          { header: 'Amount', key: 'amount', width: 12 },
          { header: 'Status', key: 'status', width: 15 },
          { header: 'Date', key: 'created_date', width: 13 },
        ],
        rows,
      };
    }

    case 'coupons': {
      const rows = db
        .prepare(
          `SELECT c.coupon_code, c.discount_type, c.discount_value, c.status,
                  c.current_usage, COALESCE(c.usage_limit, 0) as usage_limit,
                  COUNT(cr.id) as redemptions_count,
                  COALESCE(SUM(CASE WHEN cr.redemption_status = 'REDEEMED' THEN cr.discount_amount ELSE 0 END), 0) as total_discount_given
           FROM coupons c
           LEFT JOIN coupon_redemptions cr ON cr.coupon_id = c.id
           GROUP BY c.id
           ORDER BY total_discount_given DESC`
        )
        .all() as Array<Record<string, string | number>>;

      return {
        title: 'Blissful Abodes — Coupons & Discounts Report',
        subtitle,
        columns: [
          { header: 'Coupon Code', key: 'coupon_code', width: 18 },
          { header: 'Type', key: 'discount_type', width: 14 },
          { header: 'Value', key: 'discount_value', width: 11 },
          { header: 'Status', key: 'status', width: 12 },
          { header: 'Used', key: 'current_usage', width: 10 },
          { header: 'Redemptions', key: 'redemptions_count', width: 13 },
          { header: 'Discount Given (INR)', key: 'total_discount_given', width: 18 },
        ],
        rows,
      };
    }

    case 'staff-activity': {
      const rows = db
        .prepare(
          `SELECT COALESCE(actor_email, 'System') as actor_email,
                  COALESCE(actor_role, 'SYSTEM') as actor_role,
                  action, resource_type, outcome, substr(created_at, 1, 19) as timestamp
           FROM audit_logs
           WHERE actor_role IN ('STAFF', 'ADMIN')
             ${hasRange ? 'AND substr(created_at, 1, 10) >= ? AND substr(created_at, 1, 10) <= ?' : ''}
           ORDER BY created_at DESC
           LIMIT 300`
        )
        .all(...(hasRange ? [startDate, endDate] : [])) as Array<Record<string, string | number>>;

      return {
        title: 'Blissful Abodes — Staff & Admin Activity Report',
        subtitle,
        columns: [
          { header: 'Actor Email', key: 'actor_email', width: 28 },
          { header: 'Role', key: 'actor_role', width: 10 },
          { header: 'Action', key: 'action', width: 28 },
          { header: 'Resource', key: 'resource_type', width: 16 },
          { header: 'Outcome', key: 'outcome', width: 12 },
          { header: 'Timestamp', key: 'timestamp', width: 20 },
        ],
        rows,
      };
    }

    case 'maintenance': {
      const rows = db
        .prepare(
          `SELECT r.room_number, rc.name as category_name, mr.issue_category, mr.priority,
                  mr.status, mr.reported_by_name, COALESCE(mr.assigned_to, 'Unassigned') as assigned_to,
                  substr(mr.created_at, 1, 10) as reported_date
           FROM maintenance_requests mr
           JOIN rooms r ON r.id = mr.room_id
           JOIN room_categories rc ON rc.id = r.category_id
           ORDER BY mr.created_at DESC`
        )
        .all() as Array<Record<string, string | number>>;

      return {
        title: 'Blissful Abodes — Room Maintenance Report',
        subtitle,
        columns: [
          { header: 'Room #', key: 'room_number', width: 10 },
          { header: 'Category', key: 'category_name', width: 18 },
          { header: 'Issue Type', key: 'issue_category', width: 18 },
          { header: 'Priority', key: 'priority', width: 11 },
          { header: 'Status', key: 'status', width: 14 },
          { header: 'Reported By', key: 'reported_by_name', width: 20 },
          { header: 'Assigned To', key: 'assigned_to', width: 18 },
          { header: 'Date', key: 'reported_date', width: 13 },
        ],
        rows,
      };
    }
  }
}

export async function renderReportExcelBuffer(dataset: ReportDataset): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Blissful Abodes';
  const sheet = workbook.addWorksheet('Report');

  sheet.addRow([dataset.title]);
  sheet.addRow([dataset.subtitle]);
  sheet.addRow([]);

  sheet.getRow(1).font = { bold: true, size: 14 };
  sheet.getRow(2).font = { italic: true, size: 10 };

  sheet.columns = dataset.columns.map((c) => ({ key: c.key, width: c.width }));
  const headerRow = sheet.addRow(dataset.columns.map((c) => c.header));
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF141210' } };
  });

  for (const row of dataset.rows) {
    sheet.addRow(dataset.columns.map((c) => row[c.key] ?? ''));
  }

  const buf = await workbook.xlsx.writeBuffer();
  return Buffer.from(buf);
}

export async function renderReportPdfBuffer(dataset: ReportDataset): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 36 });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.rect(0, 0, doc.page.width, 72).fill('#141210');
    doc.fillColor('#FAF8F5').font('Helvetica-Bold').fontSize(16).text(dataset.title, 36, 22);
    doc.fillColor('#D6C7B2').font('Helvetica').fontSize(9).text(dataset.subtitle, 36, 44);

    let y = 92;
    const totalCols = dataset.columns.length;
    const tableWidth = doc.page.width - 72;
    const colWidth = tableWidth / Math.max(1, totalCols);

    const drawHeader = () => {
      doc.rect(36, y, tableWidth, 22).fill('#F4F0EA');
      doc.fillColor('#141210').font('Helvetica-Bold').fontSize(8);
      dataset.columns.forEach((col, i) => {
        doc.text(col.header, 40 + i * colWidth, y + 6, { width: colWidth - 8, ellipsis: true });
      });
      y += 26;
    };

    drawHeader();
    doc.font('Helvetica').fontSize(8).fillColor('#141210');

    if (dataset.rows.length === 0) {
      doc.text('No records found for the selected criteria.', 40, y + 8);
    } else {
      for (const r of dataset.rows.slice(0, 250)) {
        if (y > doc.page.height - 54) {
          doc.addPage({ size: 'A4', layout: 'landscape', margin: 36 });
          y = 40;
          drawHeader();
          doc.font('Helvetica').fontSize(8).fillColor('#141210');
        }
        dataset.columns.forEach((col, i) => {
          doc.text(String(r[col.key] ?? ''), 40 + i * colWidth, y, {
            width: colWidth - 8,
            ellipsis: true,
          });
        });
        y += 18;
      }
    }

    doc.end();
  });
}

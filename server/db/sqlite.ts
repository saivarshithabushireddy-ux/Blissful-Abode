import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const dataDir = path.resolve(process.cwd(), 'data');
export const uploadsDir = path.resolve(process.cwd(), 'uploads');

if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

const dbPath = path.join(dataDir, 'blissful_abodes.db');
export const db = new Database(dbPath);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

export function initializeDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS system_config (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      phone TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('CUSTOMER', 'STAFF', 'ADMIN')),
      password_hash TEXT NOT NULL,
      email_verified INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      must_change_password INTEGER NOT NULL DEFAULT 0,
      designation TEXT,
      token_version INTEGER NOT NULL DEFAULT 1,
      created_by TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      last_login_at TEXT
    );

    CREATE TABLE IF NOT EXISTS email_verifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS password_resets (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS room_categories (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      tagline TEXT NOT NULL,
      description TEXT NOT NULL,
      price_per_night REAL NOT NULL,
      max_adults INTEGER NOT NULL,
      max_children INTEGER NOT NULL,
      max_occupancy INTEGER NOT NULL,
      size_sqft INTEGER NOT NULL,
      bed_type TEXT NOT NULL,
      amenities_json TEXT NOT NULL,
      image_url TEXT NOT NULL,
      gallery_json TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS rooms (
      id TEXT PRIMARY KEY,
      room_number TEXT NOT NULL UNIQUE,
      category_id TEXT NOT NULL,
      floor INTEGER NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('Available', 'Booked', 'Occupied', 'Under Maintenance', 'Out of Service', 'Cleaning Required')),
      notes TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      FOREIGN KEY (category_id) REFERENCES room_categories(id) ON DELETE RESTRICT
    );

    CREATE TABLE IF NOT EXISTS maintenance_records (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('Scheduled', 'In Progress', 'Completed', 'Cancelled')),
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS bookings (
      id TEXT PRIMARY KEY,
      booking_code TEXT NOT NULL UNIQUE,
      customer_id TEXT NOT NULL,
      category_id TEXT NOT NULL,
      guest_name TEXT NOT NULL,
      guest_email TEXT NOT NULL,
      guest_phone TEXT NOT NULL,
      check_in_date TEXT NOT NULL,
      check_out_date TEXT NOT NULL,
      nights INTEGER NOT NULL,
      adults INTEGER NOT NULL,
      children INTEGER NOT NULL,
      rooms_count INTEGER NOT NULL,
      price_per_night REAL NOT NULL,
      subtotal_amount REAL NOT NULL,
      tax_amount REAL NOT NULL,
      total_amount REAL NOT NULL,
      special_requests TEXT NOT NULL DEFAULT '',
      booking_status TEXT NOT NULL CHECK(booking_status IN ('Pending Payment', 'Confirmed', 'Checked In', 'Completed', 'Cancelled', 'Payment Failed')),
      payment_status TEXT NOT NULL CHECK(payment_status IN ('Pending', 'Paid', 'Failed', 'Refunded', 'Partially Refunded')),
      cancellation_reason TEXT,
      refund_amount REAL,
      cancelled_at TEXT,
      checked_in_at TEXT,
      checked_out_at TEXT,
      expires_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (customer_id) REFERENCES users(id) ON DELETE RESTRICT,
      FOREIGN KEY (category_id) REFERENCES room_categories(id) ON DELETE RESTRICT
    );

    CREATE TABLE IF NOT EXISTS booking_room_allocations (
      id TEXT PRIMARY KEY,
      booking_id TEXT NOT NULL,
      room_id TEXT NOT NULL,
      allocated_by TEXT NOT NULL,
      allocated_at TEXT NOT NULL,
      UNIQUE(booking_id, room_id),
      FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE,
      FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE RESTRICT
    );

    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      booking_id TEXT NOT NULL,
      customer_id TEXT NOT NULL,
      gateway TEXT NOT NULL,
      gateway_order_id TEXT NOT NULL UNIQUE,
      gateway_payment_id TEXT,
      gateway_signature TEXT,
      method TEXT NOT NULL,
      amount REAL NOT NULL,
      currency TEXT NOT NULL DEFAULT 'INR',
      status TEXT NOT NULL CHECK(status IN ('Pending', 'Paid', 'Failed', 'Refunded', 'Partially Refunded')),
      failure_reason TEXT,
      verified_via TEXT,
      raw_event_type TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE,
      FOREIGN KEY (customer_id) REFERENCES users(id) ON DELETE RESTRICT
    );

    CREATE TABLE IF NOT EXISTS reviews (
      id TEXT PRIMARY KEY,
      booking_id TEXT NOT NULL UNIQUE,
      customer_id TEXT NOT NULL,
      category_id TEXT NOT NULL,
      rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
      title TEXT NOT NULL,
      comment TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE,
      FOREIGN KEY (customer_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (category_id) REFERENCES room_categories(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      actor_id TEXT,
      actor_email TEXT,
      actor_role TEXT,
      action TEXT NOT NULL,
      resource_type TEXT NOT NULL,
      resource_id TEXT,
      outcome TEXT NOT NULL CHECK(outcome IN ('SUCCESS', 'DENIED', 'FAILURE')),
      ip_address TEXT NOT NULL,
      user_agent TEXT NOT NULL,
      details_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS email_outbox (
      id TEXT PRIMARY KEY,
      recipient_email TEXT NOT NULL,
      recipient_user_id TEXT,
      booking_id TEXT,
      subject TEXT NOT NULL,
      email_type TEXT NOT NULL,
      html_body TEXT NOT NULL,
      text_body TEXT NOT NULL,
      delivery_provider TEXT NOT NULL,
      delivery_status TEXT NOT NULL,
      provider_message_id TEXT,
      error_message TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS coupons (
      id TEXT PRIMARY KEY,
      coupon_code TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL,
      discount_type TEXT NOT NULL CHECK(discount_type IN ('PERCENTAGE', 'FIXED')),
      discount_value REAL NOT NULL,
      max_discount REAL,
      minimum_booking_amount REAL NOT NULL DEFAULT 0,
      start_date TEXT NOT NULL,
      expiry_date TEXT NOT NULL,
      usage_limit INTEGER,
      usage_per_customer INTEGER NOT NULL DEFAULT 1,
      applicable_room_categories_json TEXT NOT NULL DEFAULT '[]',
      current_usage INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL CHECK(status IN ('ACTIVE', 'INACTIVE', 'ARCHIVED')) DEFAULT 'ACTIVE',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS coupon_redemptions (
      id TEXT PRIMARY KEY,
      coupon_id TEXT NOT NULL,
      coupon_code TEXT NOT NULL,
      customer_id TEXT NOT NULL,
      booking_id TEXT NOT NULL UNIQUE,
      discount_amount REAL NOT NULL,
      redemption_status TEXT NOT NULL CHECK(redemption_status IN ('RESERVED', 'REDEEMED', 'RELEASED')),
      redeemed_at TEXT NOT NULL,
      released_at TEXT,
      FOREIGN KEY (coupon_id) REFERENCES coupons(id) ON DELETE RESTRICT,
      FOREIGN KEY (customer_id) REFERENCES users(id) ON DELETE RESTRICT,
      FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS favourites (
      id TEXT PRIMARY KEY,
      customer_id TEXT NOT NULL,
      category_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(customer_id, category_id),
      FOREIGN KEY (customer_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (category_id) REFERENCES room_categories(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS pre_check_ins (
      id TEXT PRIMARY KEY,
      booking_id TEXT NOT NULL UNIQUE,
      customer_id TEXT NOT NULL,
      guest_full_name TEXT NOT NULL,
      contact_number TEXT NOT NULL,
      email TEXT NOT NULL,
      adults INTEGER NOT NULL,
      children INTEGER NOT NULL,
      expected_arrival_time TEXT NOT NULL,
      id_type TEXT NOT NULL,
      id_number_encrypted TEXT NOT NULL,
      id_masked TEXT NOT NULL,
      special_requests TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL CHECK(status IN ('Not Started', 'Pending Verification', 'Submitted', 'Verified')) DEFAULT 'Submitted',
      staff_notes TEXT,
      verified_by TEXT,
      verified_at TEXT,
      submitted_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE,
      FOREIGN KEY (customer_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS support_tickets (
      id TEXT PRIMARY KEY,
      ticket_code TEXT NOT NULL UNIQUE,
      customer_id TEXT NOT NULL,
      booking_id TEXT,
      category TEXT NOT NULL,
      subject TEXT NOT NULL,
      priority TEXT NOT NULL CHECK(priority IN ('Normal', 'High', 'Urgent')) DEFAULT 'Normal',
      status TEXT NOT NULL CHECK(status IN ('Open', 'In Progress', 'Waiting for Customer', 'Resolved', 'Closed')) DEFAULT 'Open',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (customer_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS support_messages (
      id TEXT PRIMARY KEY,
      ticket_id TEXT NOT NULL,
      sender_id TEXT NOT NULL,
      sender_role TEXT NOT NULL CHECK(sender_role IN ('CUSTOMER', 'STAFF', 'ADMIN')),
      sender_name TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (ticket_id) REFERENCES support_tickets(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS booking_modification_requests (
      id TEXT PRIMARY KEY,
      booking_id TEXT NOT NULL,
      customer_id TEXT NOT NULL,
      request_type TEXT NOT NULL,
      requested_check_in TEXT,
      requested_check_out TEXT,
      requested_adults INTEGER,
      requested_children INTEGER,
      notes TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL CHECK(status IN ('Pending', 'Approved', 'Rejected')) DEFAULT 'Pending',
      reviewed_by TEXT,
      review_note TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE,
      FOREIGN KEY (customer_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS room_pricing_rules (
      id TEXT PRIMARY KEY,
      category_id TEXT,
      rule_name TEXT NOT NULL,
      rule_type TEXT NOT NULL CHECK(rule_type IN ('MANUAL', 'WEEKEND', 'HOLIDAY', 'PEAK_SEASON', 'FESTIVAL', 'PROMOTIONAL')),
      price_per_night REAL NOT NULL,
      start_date TEXT NOT NULL,
      end_date TEXT,
      days_of_week_json TEXT NOT NULL DEFAULT '[]',
      priority INTEGER NOT NULL DEFAULT 10,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (category_id) REFERENCES room_categories(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS price_history (
      id TEXT PRIMARY KEY,
      category_id TEXT NOT NULL,
      pricing_rule_id TEXT,
      change_type TEXT NOT NULL,
      previous_price REAL NOT NULL,
      new_price REAL NOT NULL,
      effective_from TEXT NOT NULL,
      effective_until TEXT,
      changed_by TEXT NOT NULL,
      changed_by_email TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      FOREIGN KEY (category_id) REFERENCES room_categories(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS invoices (
      id TEXT PRIMARY KEY,
      invoice_number TEXT NOT NULL UNIQUE,
      booking_id TEXT NOT NULL UNIQUE,
      customer_id TEXT NOT NULL,
      issued_at TEXT NOT NULL,
      subtotal_amount REAL NOT NULL,
      additional_charges REAL NOT NULL DEFAULT 0,
      discount_amount REAL NOT NULL DEFAULT 0,
      coupon_code TEXT,
      tax_amount REAL NOT NULL,
      total_amount REAL NOT NULL,
      amount_paid REAL NOT NULL,
      payment_method TEXT NOT NULL,
      payment_reference TEXT NOT NULL,
      payment_status TEXT NOT NULL,
      business_name TEXT NOT NULL,
      business_address TEXT NOT NULL,
      business_gstin TEXT,
      FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE,
      FOREIGN KEY (customer_id) REFERENCES users(id) ON DELETE RESTRICT
    );

    CREATE TABLE IF NOT EXISTS maintenance_requests (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      issue_category TEXT NOT NULL CHECK(issue_category IN ('AC', 'Plumbing', 'Electrical', 'TV / Appliances', 'Other')),
      priority TEXT NOT NULL CHECK(priority IN ('Low', 'Medium', 'High', 'Urgent')) DEFAULT 'Medium',
      description TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('Reported', 'Assigned', 'In Progress', 'Completed')) DEFAULT 'Reported',
      reported_by TEXT NOT NULL,
      reported_by_name TEXT NOT NULL,
      assigned_to TEXT,
      resolution_notes TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      recipient_user_id TEXT,
      recipient_role TEXT NOT NULL CHECK(recipient_role IN ('CUSTOMER', 'STAFF', 'ADMIN')),
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      category TEXT NOT NULL,
      link_tab TEXT,
      related_id TEXT,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_bookings_dates ON bookings(category_id, check_in_date, check_out_date, booking_status);
    CREATE INDEX IF NOT EXISTS idx_bookings_customer ON bookings(customer_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_allocations_room ON booking_room_allocations(room_id);
    CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_rooms_category ON rooms(category_id, status);
    CREATE INDEX IF NOT EXISTS idx_coupons_code ON coupons(coupon_code, status);
    CREATE INDEX IF NOT EXISTS idx_redemptions_coupon_customer ON coupon_redemptions(coupon_id, customer_id, redemption_status);
    CREATE INDEX IF NOT EXISTS idx_favourites_customer ON favourites(customer_id);
    CREATE INDEX IF NOT EXISTS idx_pricing_rules_lookup ON room_pricing_rules(category_id, is_active, start_date, end_date);
    CREATE INDEX IF NOT EXISTS idx_price_history_cat ON price_history(category_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_tickets_customer ON support_tickets(customer_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_notifications_recipient ON notifications(recipient_role, recipient_user_id, is_read, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_maint_req_room ON maintenance_requests(room_id, status);
  `);

  ensureUpgradedColumns();
  db.prepare("UPDATE users SET must_change_password = 0 WHERE role = 'STAFF' AND must_change_password = 1").run();
  seedRoomInventoryIfEmpty();
  seedDefaultBusinessConfig();
}

function ensureUpgradedColumns(): void {
  const bookingCols = new Set(
    (db.prepare('PRAGMA table_info(bookings)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  const addBookingCol = (col: string, def: string) => {
    if (!bookingCols.has(col)) db.exec(`ALTER TABLE bookings ADD COLUMN ${col} ${def}`);
  };
  addBookingCol('coupon_id', 'TEXT');
  addBookingCol('coupon_code', 'TEXT');
  addBookingCol('original_amount', 'REAL');
  addBookingCol('discount_amount', 'REAL NOT NULL DEFAULT 0');
  addBookingCol('additional_charges', 'REAL NOT NULL DEFAULT 0');
  addBookingCol('nightly_breakdown_json', 'TEXT');
  addBookingCol('qr_token', 'TEXT');
  addBookingCol('qr_status', "TEXT DEFAULT 'ACTIVE'");
  addBookingCol('cancellation_deadline', 'TEXT');
  addBookingCol('refund_status', 'TEXT');
  addBookingCol('refund_reference', 'TEXT');
  addBookingCol('refund_requested_at', 'TEXT');

  const roomCols = new Set(
    (db.prepare('PRAGMA table_info(rooms)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  if (!roomCols.has('housekeeping_status')) {
    db.exec("ALTER TABLE rooms ADD COLUMN housekeeping_status TEXT NOT NULL DEFAULT 'Ready'");
    db.exec("UPDATE rooms SET housekeeping_status = 'Cleaning Required' WHERE status = 'Cleaning Required'");
  }
  if (!roomCols.has('housekeeping_updated_at')) {
    db.exec('ALTER TABLE rooms ADD COLUMN housekeeping_updated_at TEXT');
  }
  if (!roomCols.has('housekeeping_updated_by')) {
    db.exec('ALTER TABLE rooms ADD COLUMN housekeeping_updated_by TEXT');
  }

  const reviewCols = new Set(
    (db.prepare('PRAGMA table_info(reviews)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  if (!reviewCols.has('photo_urls_json')) {
    db.exec("ALTER TABLE reviews ADD COLUMN photo_urls_json TEXT NOT NULL DEFAULT '[]'");
  }
  if (!reviewCols.has('moderation_status')) {
    db.exec("ALTER TABLE reviews ADD COLUMN moderation_status TEXT NOT NULL DEFAULT 'Approved'");
  }
  if (!reviewCols.has('admin_response')) {
    db.exec('ALTER TABLE reviews ADD COLUMN admin_response TEXT');
  }
  if (!reviewCols.has('responded_by')) {
    db.exec('ALTER TABLE reviews ADD COLUMN responded_by TEXT');
  }
  if (!reviewCols.has('responded_at')) {
    db.exec('ALTER TABLE reviews ADD COLUMN responded_at TEXT');
  }
  if (!reviewCols.has('updated_at')) {
    db.exec('ALTER TABLE reviews ADD COLUMN updated_at TEXT');
  }
}

function seedDefaultBusinessConfig(): void {
  const now = new Date().toISOString();
  const defaults: Array<[string, string]> = [
    ['business_name', 'Blissful Abodes Hospitality Pvt. Ltd.'],
    ['business_gstin', ''],
    ['cancellation_full_refund_hours', '48'],
    ['cancellation_partial_refund_hours', '24'],
    ['cancellation_partial_refund_percent', '50'],
  ];
  const stmt = db.prepare('INSERT OR IGNORE INTO system_config (key, value, updated_at) VALUES (?, ?, ?)');
  for (const [k, v] of defaults) {
    stmt.run(k, v, now);
  }
}

function seedRoomInventoryIfEmpty(): void {
  const existingCount = (db.prepare('SELECT COUNT(*) as cnt FROM room_categories').get() as { cnt: number }).cnt;
  if (existingCount > 0) return;

  const now = new Date().toISOString();
  const categories = [
    {
      id: 'cat-deluxe',
      slug: 'deluxe-room',
      name: 'Deluxe Room',
      tagline: 'Quiet sanctuary in walnut and limestone',
      description:
        'Designed for serene solo and couple stays, the Deluxe Room blends walnut millwork, Egyptian cotton linens, a travertine rain shower, and floor-to-ceiling daylight overlooking the courtyard.',
      price_per_night: 8500,
      max_adults: 2,
      max_children: 1,
      max_occupancy: 3,
      size_sqft: 440,
      bed_type: 'King Bed',
      amenities: [
        'High-Speed Wi-Fi',
        'Artisan Breakfast Included',
        'Travertine Rain Shower',
        'Nespresso & Loose-Leaf Tea Bar',
        '24-Hour In-Room Dining',
        'Smart Climate Control',
      ],
      image_url: '/src/assets/images/room_deluxe_1797315938698.jpg',
      gallery: ['/src/assets/images/room_deluxe_1797315938698.jpg'],
      sort_order: 1,
      rooms: ['101', '102', '103', '104', '105'],
      floor: 1,
    },
    {
      id: 'cat-premium',
      slug: 'premium-room',
      name: 'Premium Room',
      tagline: 'Botanical garden views with reading alcove',
      description:
        'Corner accommodations featuring herringbone oak parquet floors, a tailored lounge alcove beside panoramic garden windows, and bespoke bronze lighting fixtures.',
      price_per_night: 12000,
      max_adults: 2,
      max_children: 2,
      max_occupancy: 3,
      size_sqft: 560,
      bed_type: 'King or Twin Plush',
      amenities: [
        'Botanical Garden View',
        'Breakfast & Evening Aperitif',
        'Deep Soaking Bathtub',
        'Complimentary Airport Transfer (One-Way)',
        'High-Speed Wi-Fi',
        'Dyson Air Care & Turndown Service',
      ],
      image_url: '/src/assets/images/room_premium_1797315937629.jpg',
      gallery: ['/src/assets/images/room_premium_1797315937629.jpg'],
      sort_order: 2,
      rooms: ['201', '202', '203', '204', '205'],
      floor: 2,
    },
    {
      id: 'cat-executive',
      slug: 'executive-suite',
      name: 'Executive Suite',
      tagline: 'Private living salon and bespoke study',
      description:
        'Separating work and rest with effortless grace, the Executive Suite includes a dedicated oak writing study, bouclé salon seating, skyline views, and executive lounge privileges.',
      price_per_night: 18500,
      max_adults: 3,
      max_children: 2,
      max_occupancy: 4,
      size_sqft: 780,
      bed_type: 'King Suite + Salon',
      amenities: [
        'Separate Living Salon & Study',
        'Executive Club Lounge Access',
        'Round-Trip Chauffeur Transfer',
        'Pressing of 2 Garments Daily',
        'Marble Spa Bathroom',
        '24-Hour Dedicated Concierge',
      ],
      image_url: '/src/assets/images/room_executive_suite_1797315938815.jpg',
      gallery: ['/src/assets/images/room_executive_suite_1797315938815.jpg'],
      sort_order: 3,
      rooms: ['301', '302', '303', '304'],
      floor: 3,
    },
    {
      id: 'cat-family',
      slug: 'family-suite',
      name: 'Family Suite',
      tagline: 'Interconnected quarters with private sunlit terrace',
      description:
        'Thoughtfully proportioned for families traveling together, featuring a primary king suite connected to twin quarters, limestone walls, and a landscaped private terrace.',
      price_per_night: 22500,
      max_adults: 4,
      max_children: 3,
      max_occupancy: 6,
      size_sqft: 1050,
      bed_type: '1 King + 2 Twin Beds',
      amenities: [
        'Two Interconnected Bedrooms',
        'Private Landscaped Terrace',
        'Family Breakfast Included',
        'Dual En-Suite Bathrooms',
        'Curated Children Welcome Amenities',
        'Late Check-Out Until 2:00 PM',
      ],
      image_url: '/src/assets/images/room_family_suite_1797315939578.jpg',
      gallery: ['/src/assets/images/room_family_suite_1797315939578.jpg'],
      sort_order: 4,
      rooms: ['401', '402', '403'],
      floor: 4,
    },
    {
      id: 'cat-luxury',
      slug: 'luxury-suite',
      name: 'Luxury Suite',
      tagline: 'Penthouse panorama with sculptural stone bath',
      description:
        'Our crowning penthouse residence offering unobstructed sunset skyline views, a private furnished sky deck, sculptural Calacatta marble soaking bath, and dedicated butler service.',
      price_per_night: 36000,
      max_adults: 4,
      max_children: 2,
      max_occupancy: 5,
      size_sqft: 1480,
      bed_type: 'Grand King Penthouse',
      amenities: [
        'Private Panoramic Sky Terrace',
        '24-Hour Personal Butler Service',
        'Sculptural Marble Soaking Bath',
        'Private Dining & Sommelier Pairing',
        'Complimentary Spa Ritual for Two',
        'Chauffeur Luxury Sedan Transfer',
      ],
      image_url: '/src/assets/images/room_luxury_suite_1797315940447.jpg',
      gallery: ['/src/assets/images/room_luxury_suite_1797315940447.jpg'],
      sort_order: 5,
      rooms: ['501', '502', '503'],
      floor: 5,
    },
  ];

  const insertCat = db.prepare(`
    INSERT INTO room_categories (
      id, slug, name, tagline, description, price_per_night,
      max_adults, max_children, max_occupancy, size_sqft, bed_type,
      amenities_json, image_url, gallery_json, is_active, sort_order, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
  `);

  const insertRoom = db.prepare(`
    INSERT INTO rooms (id, room_number, category_id, floor, status, notes, updated_at)
    VALUES (?, ?, ?, ?, 'Available', '', ?)
  `);

  const seedTx = db.transaction(() => {
    for (const c of categories) {
      insertCat.run(
        c.id,
        c.slug,
        c.name,
        c.tagline,
        c.description,
        c.price_per_night,
        c.max_adults,
        c.max_children,
        c.max_occupancy,
        c.size_sqft,
        c.bed_type,
        JSON.stringify(c.amenities),
        c.image_url,
        JSON.stringify(c.gallery),
        c.sort_order,
        now,
        now
      );
      for (const roomNo of c.rooms) {
        insertRoom.run(`room-${roomNo}`, roomNo, c.id, c.floor, now);
      }
    }
  });

  seedTx();
}

export function newId(prefix = ''): string {
  const id = crypto.randomUUID();
  return prefix ? `${prefix}_${id}` : id;
}

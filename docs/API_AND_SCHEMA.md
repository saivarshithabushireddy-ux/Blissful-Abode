# Blissful Abodes — Database Schema & API Documentation

## 1. Database Schema

- `users`: Customer, Staff (`role = 'STAFF'`), and single Owner (`role = 'ADMIN'`) records with `scrypt` salted password hashes, `email_verified`, `is_active`, `must_change_password`, `designation`, and `token_version`.
- `email_verifications` & `password_resets`: SHA-256 hashed single-use expiring tokens.
- `room_categories`: Category definitions (`Deluxe Room`, `Premium Room`, `Executive Suite`, `Family Suite`, `Luxury Suite`), nightly rates, occupancy limits, amenities, and photographs.
- `rooms`: Physical hotel rooms (`room_number`, `category_id`, `floor`, `status`: `Available | Booked | Occupied | Under Maintenance | Out of Service | Cleaning Required`). **Never exposed to customer APIs or customer emails.**
- `maintenance_records`: Scheduled/active room maintenance windows that exclude affected physical rooms from inventory.
- `bookings`: Reservation records (`booking_code`, `customer_id`, `category_id`, dates, guests, itemized pricing, `booking_status`, `payment_status`, cancellation/refund fields).
- `booking_room_allocations`: Many-to-one mapping between bookings and allocated physical room IDs, guarded by overlap validation inside `BEGIN IMMEDIATE` transactions.
- `payments`: Razorpay order IDs, payment IDs, HMAC verification flags, method (`UPI | Debit Card | Credit Card | Netbanking`), status, and failure reasons. No card numbers or CVVs are ever stored.
- `reviews`: Verified stay ratings (`1-5`) and reviews restricted strictly to `Completed` stays (`UNIQUE(booking_id)`).
- `audit_logs`: Security audit trail for logins, failed attempts, unauthorized role requests (`401/403`), staff lifecycle events, room updates, and payment verifications.
- `email_outbox`: Outbound email ledger recording SES/SMTP deliveries or local preview outbox entries.

## 2. REST API Endpoints

### Authentication (`/api/auth`)
- `GET /api/auth/me` — Current authenticated session user
- `POST /api/auth/register` — Customer registration + email verification dispatch
- `POST /api/auth/verify-email` — Verify email token
- `POST /api/auth/resend-verification` — Resend verification email (Customer)
- `POST /api/auth/login` — Customer sign-in
- `POST /api/auth/staff/login` — Staff sign-in (admin-created accounts only)
- `GET /api/auth/admin/status` — Check whether owner credentials are configured or claimed
- `POST /api/auth/admin/claim` — One-time initial owner setup (locked if env passcode set or already claimed)
- `POST /api/auth/admin/login` — Owner sign-in
- `POST /api/auth/logout` — Clear session cookie
- `POST /api/auth/forgot-password` & `POST /api/auth/reset-password` — Customer password reset
- `POST /api/auth/change-password` — Update password (supports `mustChangePassword` flow)
- `PATCH /api/auth/profile` — Update user profile

### Public Room Search & Reviews (`/api/rooms`)
- `GET /api/rooms/status` — Public cloud/gateway integration status flags (no secrets)
- `GET /api/rooms/categories` — Room categories, computed ratings, and availability (no room numbers)
- `GET /api/rooms/search` — Real-time inventory & tax calculation for dates, guests, and room count
- `GET /api/rooms/reviews` — Verified guest reviews

### Bookings & Payments (`/api`)
- `POST /api/bookings/initiate` — Atomic inventory lock + Razorpay order creation (`CUSTOMER`)
- `POST /api/payments/retry` — Retry failed/pending payment without creating duplicate bookings (`CUSTOMER`)
- `POST /api/payments/verify` — Server-side HMAC-SHA256 signature verification + confirmation email (`CUSTOMER`)
- `POST /api/payments/sandbox-gateway-callback` — Non-production sandbox gateway verification callback when Razorpay keys are unset
- `POST /api/webhooks/razorpay` — Signed Razorpay webhook receiver (`payment.captured`, `payment.failed`)
- `GET /api/bookings/my` — Customer bookings (sanitized without room numbers), payment history, email receipts (`CUSTOMER`)
- `POST /api/bookings/:id/cancel` — Policy-based cancellation, refund calculation, inventory release, email (`CUSTOMER`)
- `POST /api/bookings/:id/review` — Submit verified stay rating & review (`CUSTOMER`, `Completed` stays only)

### Staff Operations (`/api/staff` — `STAFF` or `ADMIN`)
- `GET /api/staff/bookings` — Filterable reservations with customer details and allocated room numbers
- `GET /api/staff/rooms` — Physical rooms and maintenance schedules
- `GET /api/staff/calendar` — Room-by-date occupancy & maintenance calendar
- `POST /api/staff/bookings/:id/allocate` — Overlap-checked physical room assignment
- `POST /api/staff/bookings/:id/check-in` — Verify payment/room & transition to `Checked In` / `Occupied`
- `POST /api/staff/bookings/:id/check-out` — Transition to `Completed` / `Cleaning Required`
- `PATCH /api/staff/rooms/:id/status` — Update physical room status & maintenance dates

### Admin Console (`/api/admin` — `ADMIN` only)
- `GET /api/admin/analytics` — Real-time SQL performance metrics, revenue/booking charts, integration status
- `GET/POST/PUT /api/admin/categories` — Create & edit room categories, rates, amenities
- `POST /api/admin/upload-room-image` — Multipart image upload to S3 or confined local storage
- `GET/POST /api/admin/rooms` & `GET /api/admin/rooms/:id/history` — Physical room inventory & audit history
- `GET/POST /api/admin/staff`, `PATCH /api/admin/staff/:id/status`, `POST /api/admin/staff/:id/reset-password` — Staff access lifecycle
- `GET /api/admin/security-logs` — Login activity, failed attempts, unauthorized `401/403` events
- `GET /api/admin/emails` — Outbound email delivery ledger

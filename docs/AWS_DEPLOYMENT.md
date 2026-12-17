# Blissful Abodes — AWS Deployment & Local Development Guide

## 1. Local Development (Google AI Studio / Node.js)

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env` (or configure secrets in AI Studio Settings → Secrets):
   - Set `ADMIN_EMAIL` (default: `owner@blissfulabodes.com`) and `ADMIN_PASSWORD` (if unset, `/admin/login` presents a one-time First-Run Owner Setup form to claim the single owner account).
   - Set `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` for live/test Razorpay Checkout.
3. Start development server on port `3000`:
   ```bash
   npm run dev
   ```
4. Build for production:
   ```bash
   npm run build
   npm start
   ```

## 2. Folder Structure

- `server.ts` — Main Express + Vite entrypoint (port 3000)
- `server/app.ts` — Express application factory (API routes, middleware, security headers)
- `server/config/env.ts` — Typed server environment & integration status flags
- `server/db/sqlite.ts` — ACID SQLite database with `BEGIN IMMEDIATE` transactions
- `server/middleware/auth.ts` — HMAC session verification, CSRF origin protection, RBAC guard
- `server/services/` — Booking availability engine, Razorpay verification, AWS SES/SMTP email service, S3/local media upload service, security audit logger
- `server/adapters/aws/` — Modular AWS adapters for DynamoDB, Cognito, SES v2, S3, CloudWatch
- `server/lambda/handler.ts` — AWS Lambda / API Gateway entrypoint
- `src/` — React + TypeScript + Tailwind CSS v4 frontend with role-separated portals

## 3. AWS Production Deployment Architecture

### A. Amazon DynamoDB
1. Create tables matching the schema in `server/adapters/aws/dynamodbAdapter.ts` (`users`, `room_categories`, `rooms`, `bookings`, `payments`, `reviews`, `maintenance_records`, `audit_logs`) with the listed GSIs (`email-index`, `booking_code-index`, `customer_id-index`, `category_dates-index`, `gateway_order_id-index`).
2. Use DynamoDB `TransactWriteItems` with conditional inventory lock records per `(categoryId, date)` to preserve race-condition-free booking guarantees across Lambda invocations.

### B. AWS Cognito (Authentication & RBAC)
1. Create a Cognito User Pool with email sign-in and three User Pool Groups: `CUSTOMER`, `STAFF`, `ADMIN`.
2. Disable self-registration for `STAFF` and `ADMIN`; create `STAFF` accounts via Cognito `AdminCreateUser` from the Admin Dashboard backend.
3. Set `COGNITO_USER_POOL_ID` and `COGNITO_CLIENT_ID` in Lambda/ECS environment variables.

### C. Amazon S3 (Room Photographs)
1. Create an S3 bucket (e.g., `blissful-abodes-media-prod`) with public read access strictly on `rooms/*` (or serve via CloudFront OAC).
2. Grant the backend IAM role `s3:PutObject` on `arn:aws:s3:::blissful-abodes-media-prod/rooms/*`.
3. Set `S3_BUCKET_NAME` and `AWS_REGION`. `server/services/storageService.ts` automatically signs and uploads images via AWS SigV4.

### D. Amazon SES (Transactional Emails)
1. Verify your sender domain (`blissfulabodes.com`) and `SES_FROM_EMAIL` in Amazon SES (`ap-south-1` or target region), and request Production Access out of SES Sandbox.
2. Grant the backend IAM role `ses:SendEmail`.
3. Set `SES_FROM_EMAIL`, `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` (or IAM role credentials). `server/services/emailService.ts` automatically routes Booking Confirmations, Cancellations, Status Updates, Verification, and Password Reset emails through SES v2.

### E. AWS Lambda & Amazon API Gateway (or ECS Fargate)
1. Bundle `server/lambda/handler.ts` using `esbuild` and wrap `createExpressApp()` with `serverless-http` or deploy with the AWS Lambda Web Adapter container image.
2. Attach Amazon API Gateway (HTTP API) routing `/api/*` to the Lambda integration, and host the Vite `dist/` static build on Amazon S3 + CloudFront.
3. Configure CloudWatch Logs retention on `/aws/lambda/blissful-abodes-api` — `server/adapters/aws/cloudwatchLogger.ts` already emits structured JSON logs.

### F. Razorpay Production Webhooks
1. In the Razorpay Dashboard → Settings → Webhooks, register `https://<your-domain>/api/webhooks/razorpay` for `payment.captured` and `payment.failed`.
2. Store `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` in AWS Secrets Manager / SSM Parameter Store.

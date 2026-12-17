export type UserRole = 'CUSTOMER' | 'STAFF' | 'ADMIN';

export type RoomStatus =
  | 'Available'
  | 'Booked'
  | 'Occupied'
  | 'Under Maintenance'
  | 'Out of Service'
  | 'Cleaning Required';

export type HousekeepingStatus =
  | 'Cleaning Required'
  | 'Cleaning In Progress'
  | 'Cleaned'
  | 'Inspected'
  | 'Ready';

export type MaintenanceCategory = 'AC' | 'Plumbing' | 'Electrical' | 'TV / Appliances' | 'Other';
export type MaintenanceRequestStatus = 'Reported' | 'Assigned' | 'In Progress' | 'Completed';

export type BookingStatus =
  | 'Pending Payment'
  | 'Confirmed'
  | 'Checked In'
  | 'Completed'
  | 'Cancelled'
  | 'Payment Failed';

export type PaymentStatus =
  | 'Pending'
  | 'Paid'
  | 'Failed'
  | 'Refunded'
  | 'Partially Refunded';

export type PaymentMethod =
  | 'UPI'
  | 'Debit Card'
  | 'Credit Card'
  | 'Netbanking'
  | 'Wallet';

export type PreCheckInStatus = 'Not Started' | 'Pending Verification' | 'Submitted' | 'Verified';

export type SupportTicketStatus =
  | 'Open'
  | 'In Progress'
  | 'Waiting for Customer'
  | 'Resolved'
  | 'Closed';

export type PricingRuleType =
  | 'MANUAL'
  | 'WEEKEND'
  | 'HOLIDAY'
  | 'PEAK_SEASON'
  | 'FESTIVAL'
  | 'PROMOTIONAL';

export interface NightlyRateItem {
  date: string;
  rate: number;
  ruleName: string;
  ruleType: PricingRuleType | 'BASE';
}

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  phone: string;
  role: UserRole;
  emailVerified: boolean;
  isActive: boolean;
  mustChangePassword: boolean;
  designation?: string | null;
  createdAt: string;
  lastLoginAt?: string | null;
}

export interface RoomCategory {
  id: string;
  slug: string;
  name: string;
  tagline: string;
  description: string;
  pricePerNight: number;
  basePricePerNight?: number;
  activePriceLabel?: string;
  maxAdults: number;
  maxChildren: number;
  maxOccupancy: number;
  sizeSqft: number;
  bedType: string;
  amenities: string[];
  imageUrl: string;
  galleryUrls: string[];
  isActive: boolean;
  sortOrder: number;
  avgRating: number | null;
  reviewCount: number;
  totalRoomsCount?: number;
  availableRoomsCount?: number;
}

export interface PhysicalRoom {
  id: string;
  roomNumber: string;
  categoryId: string;
  categoryName?: string;
  floor: number;
  status: RoomStatus;
  housekeepingStatus?: HousekeepingStatus;
  housekeepingUpdatedAt?: string | null;
  notes: string;
  updatedAt: string;
}

export type CouponDiscountType = 'PERCENTAGE' | 'FIXED';
export type CouponStatus = 'ACTIVE' | 'INACTIVE' | 'ARCHIVED';

export interface CouponDTO {
  id: string;
  couponCode: string;
  description: string;
  discountType: CouponDiscountType;
  discountValue: number;
  maxDiscount: number | null;
  minimumBookingAmount: number;
  startDate: string;
  expiryDate: string;
  usageLimit: number | null;
  usagePerCustomer: number;
  applicableRoomCategories: string[];
  currentUsage: number;
  status: CouponStatus;
  createdAt: string;
  updatedAt: string;
}

export interface CouponRedemptionDTO {
  id: string;
  couponId: string;
  couponCode: string;
  customerId: string;
  customerName: string;
  customerEmail: string;
  bookingId: string;
  bookingCode: string;
  discountAmount: number;
  redemptionStatus: 'RESERVED' | 'REDEEMED' | 'RELEASED';
  redeemedAt: string;
}

export interface AdminCouponDTO extends CouponDTO {
  totalDiscountGiven: number;
  redeemedCount: number;
  redemptions: CouponRedemptionDTO[];
}

export interface PreCheckInDTO {
  id: string;
  bookingId: string;
  bookingCode?: string;
  guestFullName: string;
  contactNumber: string;
  email: string;
  adults: number;
  children: number;
  expectedArrivalTime: string;
  idType: string;
  idMasked: string;
  specialRequests: string;
  status: PreCheckInStatus;
  staffNotes?: string | null;
  verifiedAt?: string | null;
  submittedAt?: string | null;
  updatedAt: string;
}

export interface CustomerBookingDTO {
  id: string;
  bookingCode: string;
  categoryId: string;
  categoryName: string;
  categoryImageUrl: string;
  guestName: string;
  guestEmail: string;
  guestPhone: string;
  checkInDate: string;
  checkOutDate: string;
  nights: number;
  adults: number;
  children: number;
  roomsCount: number;
  pricePerNight: number;
  subtotalAmount: number;
  additionalCharges: number;
  taxAmount: number;
  originalAmount: number;
  discountAmount: number;
  couponCode?: string | null;
  totalAmount: number;
  nightlyBreakdown?: NightlyRateItem[];
  specialRequests: string;
  bookingStatus: BookingStatus;
  paymentStatus: PaymentStatus;
  qrToken?: string | null;
  qrStatus?: 'ACTIVE' | 'USED' | 'CANCELLED' | null;
  invoiceNumber?: string | null;
  preCheckInStatus?: PreCheckInStatus;
  cancellationDeadline?: string | null;
  cancellationReason?: string | null;
  refundAmount?: number | null;
  refundStatus?: string | null;
  refundReference?: string | null;
  cancelledAt?: string | null;
  checkedInAt?: string | null;
  checkedOutAt?: string | null;
  createdAt: string;
  hasReview: boolean;
}

export interface StaffBookingDTO extends CustomerBookingDTO {
  customerId: string;
  preCheckIn?: PreCheckInDTO | null;
  assignedRooms: Array<{
    id: string;
    roomNumber: string;
    floor: number;
    status: RoomStatus;
    housekeepingStatus?: HousekeepingStatus;
  }>;
}

export interface InvoiceDTO {
  id: string;
  invoiceNumber: string;
  bookingId: string;
  bookingCode: string;
  issuedAt: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  categoryName: string;
  checkInDate: string;
  checkOutDate: string;
  nights: number;
  roomsCount: number;
  subtotalAmount: number;
  additionalCharges: number;
  discountAmount: number;
  couponCode?: string | null;
  taxAmount: number;
  totalAmount: number;
  amountPaid: number;
  paymentMethod: string;
  paymentReference: string;
  paymentStatus: string;
  businessName: string;
  businessAddress: string;
  businessGstin?: string | null;
}

export interface PaymentRecord {
  id: string;
  bookingId: string;
  bookingCode?: string;
  categoryName?: string;
  gateway: string;
  gatewayOrderId: string;
  gatewayPaymentId?: string | null;
  method: string;
  amount: number;
  currency: string;
  status: PaymentStatus;
  failureReason?: string | null;
  verifiedVia?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ReviewItem {
  id: string;
  bookingId: string;
  categoryId: string;
  categoryName: string;
  customerName: string;
  rating: number;
  title: string;
  comment: string;
  photoUrls?: string[];
  moderationStatus?: 'Approved' | 'Hidden';
  adminResponse?: string | null;
  respondedAt?: string | null;
  createdAt: string;
}

export interface EmailOutboxItem {
  id: string;
  recipientEmail: string;
  bookingId?: string | null;
  subject: string;
  emailType: string;
  htmlBody: string;
  textBody: string;
  deliveryProvider: string;
  deliveryStatus: string;
  errorMessage?: string | null;
  createdAt: string;
}

export interface SupportMessageDTO {
  id: string;
  ticketId: string;
  senderId: string;
  senderRole: UserRole;
  senderName: string;
  message: string;
  createdAt: string;
}

export interface SupportTicketDTO {
  id: string;
  ticketCode: string;
  customerId: string;
  customerName: string;
  customerEmail: string;
  bookingId?: string | null;
  bookingCode?: string | null;
  category: string;
  subject: string;
  priority: 'Normal' | 'High' | 'Urgent';
  status: SupportTicketStatus;
  createdAt: string;
  updatedAt: string;
  messages: SupportMessageDTO[];
}

export interface BookingModificationRequestDTO {
  id: string;
  bookingId: string;
  bookingCode: string;
  customerId: string;
  customerName?: string;
  requestType: string;
  requestedCheckIn?: string | null;
  requestedCheckOut?: string | null;
  requestedAdults?: number | null;
  requestedChildren?: number | null;
  notes: string;
  status: 'Pending' | 'Approved' | 'Rejected';
  reviewNote?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MaintenanceRequestDTO {
  id: string;
  roomId: string;
  roomNumber: string;
  categoryName: string;
  issueCategory: MaintenanceCategory;
  priority: 'Low' | 'Medium' | 'High' | 'Urgent';
  description: string;
  status: MaintenanceRequestStatus;
  reportedByName: string;
  assignedTo?: string | null;
  resolutionNotes?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RoomPricingRuleDTO {
  id: string;
  categoryId: string | null;
  categoryName?: string;
  ruleName: string;
  ruleType: PricingRuleType;
  pricePerNight: number;
  startDate: string;
  endDate: string | null;
  daysOfWeek: number[];
  priority: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PriceHistoryDTO {
  id: string;
  categoryId: string;
  categoryName: string;
  pricingRuleId?: string | null;
  changeType: string;
  previousPrice: number;
  newPrice: number;
  effectiveFrom: string;
  effectiveUntil?: string | null;
  changedByEmail: string;
  notes: string;
  createdAt: string;
}

export interface NotificationDTO {
  id: string;
  recipientUserId?: string | null;
  recipientRole: UserRole;
  title: string;
  message: string;
  category: string;
  linkTab?: string | null;
  relatedId?: string | null;
  isRead: boolean;
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  actorId?: string | null;
  actorEmail?: string | null;
  actorRole?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  outcome: 'SUCCESS' | 'DENIED' | 'FAILURE';
  ipAddress: string;
  details: Record<string, unknown>;
  createdAt: string;
}

export interface IntegrationStatus {
  cloudProvider: 'local' | 'aws';
  razorpayConfigured: boolean;
  razorpayWebhookConfigured: boolean;
  sesConfigured: boolean;
  smtpConfigured: boolean;
  s3Configured: boolean;
  cognitoConfigured: boolean;
  dynamodbConfigured: boolean;
  hotelContactEmail: string;
  hotelContactPhone: string;
  hotelAddress: string;
  supportedPaymentMethods?: PaymentMethod[];
}


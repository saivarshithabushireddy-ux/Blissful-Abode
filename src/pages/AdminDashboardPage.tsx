import { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  BedDouble,
  CalendarCheck2,
  CreditCard,
  Download,
  FileSpreadsheet,
  FileText,
  IndianRupee,
  KeyRound,
  LifeBuoy,
  LogOut,
  Menu,
  MessageSquareQuote,
  Plus,
  RotateCcw,
  Settings,
  ShieldAlert,
  Tag,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useRouter } from '../context/RouterContext';
import { useToast } from '../context/ToastContext';
import { NotificationBell } from '../components/NotificationBell';
import type {
  AdminCouponDTO,
  AuditLogEntry,
  CouponDiscountType,
  IntegrationStatus,
  MaintenanceRequestDTO,
  MaintenanceRequestStatus,
  PhysicalRoom,
  PriceHistoryDTO,
  PricingRuleType,
  RoomCategory,
  RoomPricingRuleDTO,
  StaffBookingDTO,
  SupportTicketDTO,
  SupportTicketStatus,
} from '../types/hotel';

type AdminTab =
  | 'overview'
  | 'bookings'
  | 'rooms'
  | 'pricing'
  | 'staff'
  | 'customers'
  | 'coupons'
  | 'payments'
  | 'refunds'
  | 'maintenance'
  | 'support'
  | 'reviews'
  | 'reports'
  | 'security'
  | 'settings';

interface AnalyticsPayload {
  overview: {
    totalBookings: number;
    totalRevenue: number;
    dailyRevenue: number;
    weeklyRevenue: number;
    monthlyRevenueTotal: number;
    yearlyRevenue: number;
    successfulPaymentsCount: number;
    pendingPaymentsCount: number;
    pendingPaymentsAmount: number;
    totalRefunds: number;
    totalCouponDiscounts: number;
    todaysBookings: number;
    upcomingBookings: number;
    completedBookings: number;
    cancelledBookings: number;
    totalCustomers: number;
    newCustomersThisMonth: number;
    repeatCustomers: number;
    totalRooms: number;
    sellableInventory: number;
    availableRooms: number;
    occupiedRooms: number;
    bookedRooms: number;
    maintenanceRooms: number;
    todayOccupancyRate: number;
    weeklyOccupancyRate: number;
    monthlyOccupancyRate: number;
    yearlyOccupancyRate: number;
    averageRating: number | null;
    reviewCount: number;
  };
  charts: {
    monthlyRevenue: Array<{ month: string; bookings_count: number; revenue: number }>;
    weeklyBookings: Array<{ day: string; bookings_count: number; revenue: number }>;
    categoryPopularity: Array<{ id: string; name: string; bookings_count: number; revenue: number }>;
    categoryOccupancy: Array<{
      id: string;
      name: string;
      total_rooms: number;
      maintenance_rooms: number;
      sellable_rooms: number;
      active_rooms: number;
      available_rooms: number;
      occupancyRate: number;
    }>;
    paymentStats: Array<{ method: string; status: string; count: number; amount: number }>;
  };
  integrations: {
    status: IntegrationStatus;
  };
}

interface StaffRecord {
  id: string;
  email: string;
  fullName: string;
  phone: string;
  designation: string;
  isActive: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

interface AdminCustomerRecord {
  id: string;
  email: string;
  fullName: string;
  phone: string;
  emailVerified: boolean;
  isActive: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  totalBookings: number;
  completedOrConfirmedBookings: number;
  totalSpent: number;
  totalCouponSavings: number;
  lastBookingAt: string | null;
}

interface AdminPaymentRecord {
  id: string;
  bookingId: string;
  bookingCode: string;
  categoryName: string;
  guestName: string;
  guestEmail: string;
  couponCode: string | null;
  originalAmount: number | null;
  discountAmount: number;
  refundAmount: number;
  bookingStatus: string;
  gateway: string;
  gatewayOrderId: string;
  gatewayPaymentId: string | null;
  method: string;
  amount: number;
  currency: string;
  status: string;
  failureReason: string | null;
  verifiedVia: string | null;
  createdAt: string;
}

interface AdminReviewRecord {
  id: string;
  bookingId: string;
  bookingCode: string;
  categoryId: string;
  categoryName: string;
  customerName: string;
  customerEmail: string;
  rating: number;
  title: string;
  comment: string;
  photoUrls?: string[];
  moderationStatus?: 'Approved' | 'Hidden';
  adminResponse?: string | null;
  respondedAt?: string | null;
  createdAt: string;
}

interface HotelSettings {
  hotelName: string;
  businessName: string;
  businessGstin: string;
  tagline: string;
  contactEmail: string;
  contactPhone: string;
  address: string;
  checkInTime: string;
  checkOutTime: string;
  cancellationFullRefundHours: number;
  cancellationPartialRefundHours: number;
  cancellationPartialRefundPercent: number;
  cancellationPolicy: string;
}

interface PricingCategorySummary extends RoomCategory {
  effectivePriceToday: number;
  basePricePerNight: number;
  activePriceLabel: string;
}

export function AdminDashboardPage() {
  const { user, loading, apiFetch, downloadFile, logout } = useAuth();
  const { navigate } = useRouter();
  const { showToast } = useToast();

  const [tab, setTab] = useState<AdminTab>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [analytics, setAnalytics] = useState<AnalyticsPayload | null>(null);
  const [categories, setCategories] = useState<RoomCategory[]>([]);
  const [rooms, setRooms] = useState<PhysicalRoom[]>([]);
  const [staffList, setStaffList] = useState<StaffRecord[]>([]);
  const [bookings, setBookings] = useState<StaffBookingDTO[]>([]);
  const [bookingFilterStatus, setBookingFilterStatus] = useState('ALL');
  const [bookingSearch, setBookingSearch] = useState('');
  const [customers, setCustomers] = useState<AdminCustomerRecord[]>([]);
  const [coupons, setCoupons] = useState<AdminCouponDTO[]>([]);
  const [couponSummary, setCouponSummary] = useState({
    totalCoupons: 0,
    activeCoupons: 0,
    totalRedemptions: 0,
    totalDiscountGiven: 0,
  });
  const [payments, setPayments] = useState<AdminPaymentRecord[]>([]);
  const [paymentSummary, setPaymentSummary] = useState({
    grossCollected: 0,
    totalRefunded: 0,
    netRevenue: 0,
    totalDiscountsGiven: 0,
  });
  const [reviews, setReviews] = useState<AdminReviewRecord[]>([]);
  const [securityLogs, setSecurityLogs] = useState<AuditLogEntry[]>([]);
  const [securitySummary, setSecuritySummary] = useState({
    failedLogins: 0,
    unauthorizedAttempts: 0,
    activeStaffCount: 0,
  });
  const [logOutcomeFilter, setLogOutcomeFilter] = useState('');
  const [emailLogs, setEmailLogs] = useState<any[]>([]);
  const [settings, setSettings] = useState<HotelSettings | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);

  // Staff creation modal (direct manual password — no temp password reset flow)
  const [showStaffModal, setShowStaffModal] = useState(false);
  const [staffName, setStaffName] = useState('');
  const [staffEmail, setStaffEmail] = useState('');
  const [staffPhone, setStaffPhone] = useState('');
  const [staffDesignation, setStaffDesignation] = useState('Front Desk Manager');
  const [staffPassword, setStaffPassword] = useState('');

  // Staff edit details modal
  const [editingStaff, setEditingStaff] = useState<StaffRecord | null>(null);
  const [editStaffName, setEditStaffName] = useState('');
  const [editStaffEmail, setEditStaffEmail] = useState('');
  const [editStaffPhone, setEditStaffPhone] = useState('');
  const [editStaffDesignation, setEditStaffDesignation] = useState('');

  // Staff change password modal
  const [passwordStaff, setPasswordStaff] = useState<StaffRecord | null>(null);
  const [newStaffPassword, setNewStaffPassword] = useState('');

  // Delete confirmation modals
  const [confirmDeleteStaff, setConfirmDeleteStaff] = useState<StaffRecord | null>(null);
  const [confirmDeleteCoupon, setConfirmDeleteCoupon] = useState<AdminCouponDTO | null>(null);
  const [confirmDeleteReview, setConfirmDeleteReview] = useState<AdminReviewRecord | null>(null);

  // Category edit/create modal
  const [showCatModal, setShowCatModal] = useState(false);
  const [editingCat, setEditingCat] = useState<RoomCategory | null>(null);
  const [catName, setCatName] = useState('');
  const [catTagline, setCatTagline] = useState('');
  const [catDesc, setCatDesc] = useState('');
  const [catPrice, setCatPrice] = useState(9500);
  const [catMaxAdults, setCatMaxAdults] = useState(2);
  const [catMaxChildren, setCatMaxChildren] = useState(1);
  const [catSize, setCatSize] = useState(450);
  const [catBed, setCatBed] = useState('King Bed');
  const [catAmenities, setCatAmenities] = useState('High-Speed Wi-Fi, Breakfast Included, Rain Shower');
  const [catImageUrl, setCatImageUrl] = useState('/src/assets/images/room_deluxe_1797315938698.jpg');
  const [uploadingImg, setUploadingImg] = useState(false);

  // Add physical room form
  const [newRoomNumber, setNewRoomNumber] = useState('');
  const [newRoomCatId, setNewRoomCatId] = useState('');
  const [newRoomFloor, setNewRoomFloor] = useState(1);

  // Room History modal
  const [roomHistoryModal, setRoomHistoryModal] = useState<{
    room: PhysicalRoom;
    bookings: any[];
    maintenance: any[];
  } | null>(null);

  // Coupon create/edit modal
  const todayIso = new Date().toISOString().slice(0, 10);
  const plus30Iso = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
  const [showCouponModal, setShowCouponModal] = useState(false);
  const [editingCoupon, setEditingCoupon] = useState<AdminCouponDTO | null>(null);
  const [cpnCode, setCpnCode] = useState('');
  const [cpnDescription, setCpnDescription] = useState('');
  const [cpnType, setCpnType] = useState<CouponDiscountType>('PERCENTAGE');
  const [cpnValue, setCpnValue] = useState('10');
  const [cpnMaxDiscount, setCpnMaxDiscount] = useState('');
  const [cpnMinAmount, setCpnMinAmount] = useState('0');
  const [cpnStartDate, setCpnStartDate] = useState(todayIso);
  const [cpnExpiryDate, setCpnExpiryDate] = useState(plus30Iso);
  const [cpnUsageLimit, setCpnUsageLimit] = useState('');
  const [cpnUsagePerCustomer, setCpnUsagePerCustomer] = useState('1');
  const [cpnCategories, setCpnCategories] = useState<string[]>([]);
  const [cpnStatus, setCpnStatus] = useState<'ACTIVE' | 'INACTIVE'>('ACTIVE');

  // Coupon redemption inspector modal
  const [redemptionModalCoupon, setRedemptionModalCoupon] = useState<AdminCouponDTO | null>(null);

  // Analytics date filter
  const [analyticsStartDate, setAnalyticsStartDate] = useState('');
  const [analyticsEndDate, setAnalyticsEndDate] = useState('');

  // Room Pricing & History state
  const [pricingCategories, setPricingCategories] = useState<PricingCategorySummary[]>([]);
  const [pricingRules, setPricingRules] = useState<RoomPricingRuleDTO[]>([]);
  const [priceHistory, setPriceHistory] = useState<PriceHistoryDTO[]>([]);
  const [manualCatId, setManualCatId] = useState('');
  const [manualMode, setManualMode] = useState<'IMMEDIATE' | 'FUTURE_DATE' | 'DATE_RANGE'>('IMMEDIATE');
  const [manualNewPrice, setManualNewPrice] = useState('');
  const [manualEffectiveFrom, setManualEffectiveFrom] = useState(todayIso);
  const [manualEffectiveUntil, setManualEffectiveUntil] = useState('');
  const [manualNotes, setManualNotes] = useState('');
  const [ruleCatId, setRuleCatId] = useState('');
  const [ruleName, setRuleName] = useState('');
  const [ruleType, setRuleType] = useState<PricingRuleType>('PEAK_SEASON');
  const [rulePrice, setRulePrice] = useState('');
  const [ruleStartDate, setRuleStartDate] = useState(todayIso);
  const [ruleEndDate, setRuleEndDate] = useState(plus30Iso);
  const [ruleDaysOfWeek, setRuleDaysOfWeek] = useState<number[]>([]);
  const [rulePriority, setRulePriority] = useState(20);

  // Refunds, Maintenance, Support, Review Responses, Reports
  const [refundsList, setRefundsList] = useState<StaffBookingDTO[]>([]);
  const [confirmRefundBooking, setConfirmRefundBooking] = useState<StaffBookingDTO | null>(null);
  const [refundReasonInput, setRefundReasonInput] = useState('Cancelled by property management');
  const [maintenanceList, setMaintenanceList] = useState<MaintenanceRequestDTO[]>([]);
  const [maintDrafts, setMaintDrafts] = useState<
    Record<string, { status: MaintenanceRequestStatus; assignedTo: string; resolutionNotes: string }>
  >({});
  const [supportTickets, setSupportTickets] = useState<SupportTicketDTO[]>([]);
  const [ticketReplies, setTicketReplies] = useState<
    Record<string, { message: string; status: SupportTicketStatus }>
  >({});
  const [reviewResponses, setReviewResponses] = useState<Record<string, string>>({});
  const [reportStartDate, setReportStartDate] = useState('');
  const [reportEndDate, setReportEndDate] = useState('');
  const [downloadingReport, setDownloadingReport] = useState<string | null>(null);

  const loadAdminData = useCallback(async () => {
    try {
      const bookingParams = new URLSearchParams();
      if (bookingFilterStatus !== 'ALL') bookingParams.set('status', bookingFilterStatus);
      if (bookingSearch.trim()) bookingParams.set('q', bookingSearch.trim());

      const analyticsParams = new URLSearchParams();
      if (analyticsStartDate && analyticsEndDate) {
        analyticsParams.set('startDate', analyticsStartDate);
        analyticsParams.set('endDate', analyticsEndDate);
      }

      const [
        anRes,
        catRes,
        rmRes,
        stRes,
        secRes,
        emRes,
        bkgRes,
        custRes,
        cpnRes,
        payRes,
        revRes,
        setRes,
        prcRes,
        refRes,
        mntRes,
        supRes,
      ] = await Promise.all([
        apiFetch<AnalyticsPayload>(
          `/api/admin/analytics${analyticsParams.toString() ? `?${analyticsParams.toString()}` : ''}`
        ),
        apiFetch<{ categories: RoomCategory[] }>('/api/admin/categories'),
        apiFetch<{ rooms: PhysicalRoom[] }>('/api/admin/rooms'),
        apiFetch<{ staff: StaffRecord[] }>('/api/admin/staff'),
        apiFetch<{ summary: any; logs: AuditLogEntry[] }>(
          `/api/admin/security-logs${logOutcomeFilter ? `?outcome=${logOutcomeFilter}` : ''}`
        ),
        apiFetch<{ emails: any[] }>('/api/admin/emails'),
        apiFetch<{ bookings: StaffBookingDTO[] }>(
          `/api/admin/bookings${bookingParams.toString() ? `?${bookingParams.toString()}` : ''}`
        ),
        apiFetch<{ customers: AdminCustomerRecord[] }>('/api/admin/customers'),
        apiFetch<{ summary: any; coupons: AdminCouponDTO[] }>('/api/admin/coupons'),
        apiFetch<{ summary: any; payments: AdminPaymentRecord[] }>('/api/admin/payments'),
        apiFetch<{ reviews: AdminReviewRecord[] }>('/api/admin/reviews'),
        apiFetch<{ settings: HotelSettings }>('/api/admin/settings'),
        apiFetch<{
          categories: PricingCategorySummary[];
          rules: RoomPricingRuleDTO[];
          history: PriceHistoryDTO[];
        }>('/api/admin/pricing'),
        apiFetch<{ refunds: StaffBookingDTO[] }>('/api/admin/refunds'),
        apiFetch<{ requests: MaintenanceRequestDTO[] }>('/api/admin/maintenance-requests'),
        apiFetch<{ tickets: SupportTicketDTO[] }>('/api/admin/support-tickets'),
      ]);

      setAnalytics(anRes);
      setCategories(catRes.categories || []);
      if (!newRoomCatId && catRes.categories?.length) {
        setNewRoomCatId(catRes.categories[0].id);
      }
      if (!manualCatId && catRes.categories?.length) {
        setManualCatId(catRes.categories[0].id);
        setManualNewPrice(String(catRes.categories[0].pricePerNight));
      }
      setRooms(rmRes.rooms || []);
      setStaffList(stRes.staff || []);
      setSecurityLogs(secRes.logs || []);
      setSecuritySummary(secRes.summary || { failedLogins: 0, unauthorizedAttempts: 0, activeStaffCount: 0 });
      setEmailLogs(emRes.emails || []);
      setBookings(bkgRes.bookings || []);
      setCustomers(custRes.customers || []);
      setCoupons(cpnRes.coupons || []);
      setCouponSummary(
        cpnRes.summary || { totalCoupons: 0, activeCoupons: 0, totalRedemptions: 0, totalDiscountGiven: 0 }
      );
      setPayments(payRes.payments || []);
      setPaymentSummary(
        payRes.summary || { grossCollected: 0, totalRefunded: 0, netRevenue: 0, totalDiscountsGiven: 0 }
      );
      setReviews(revRes.reviews || []);
      setReviewResponses((prev) => {
        const next = { ...prev };
        for (const r of revRes.reviews || []) {
          if (next[r.id] === undefined) {
            next[r.id] = r.adminResponse || '';
          }
        }
        return next;
      });
      setSettings(setRes.settings || null);
      setPricingCategories(prcRes.categories || []);
      setPricingRules(prcRes.rules || []);
      setPriceHistory(prcRes.history || []);
      setRefundsList(refRes.refunds || []);
      setMaintenanceList(mntRes.requests || []);
      setMaintDrafts((prev) => {
        const next = { ...prev };
        for (const m of mntRes.requests || []) {
          if (!next[m.id]) {
            next[m.id] = {
              status: m.status,
              assignedTo: m.assignedTo || '',
              resolutionNotes: m.resolutionNotes || '',
            };
          }
        }
        return next;
      });
      setSupportTickets(supRes.tickets || []);
      setTicketReplies((prev) => {
        const next = { ...prev };
        for (const t of supRes.tickets || []) {
          if (!next[t.id]) {
            next[t.id] = { message: '', status: t.status };
          }
        }
        return next;
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to load admin console.', 'error');
    }
  }, [
    analyticsEndDate,
    analyticsStartDate,
    apiFetch,
    bookingFilterStatus,
    bookingSearch,
    logOutcomeFilter,
    manualCatId,
    newRoomCatId,
    showToast,
  ]);

  useEffect(() => {
    if (user?.role === 'ADMIN') {
      void loadAdminData();
    }
  }, [user, loadAdminData]);

  if (loading || !user || user.role !== 'ADMIN') {
    return (
      <div className="min-h-screen bg-[#FAF8F5] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-[#FFFFFF] border border-[#E6E0D6] p-8 text-center">
          <p className="text-xs tracking-[0.16em] text-[#7D5B30] font-semibold mb-2">OWNER CONSOLE</p>
          <h1 className="font-display text-3xl text-[#141210] mb-3">Verifying Owner Access</h1>
          <p className="text-sm text-[#5C554C] mb-6">
            Only the authorized hotel owner may access the Admin Dashboard.
          </p>
          <button
            type="button"
            onClick={() => navigate('/admin/login')}
            className="px-6 py-3 bg-[#141210] text-[#FAF8F5] text-sm font-semibold cursor-pointer"
          >
            Go to Admin Login
          </button>
        </div>
      </div>
    );
  }

  // ==================== STAFF HANDLERS ====================
  const handleCreateStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ message: string }>('/api/admin/staff', {
        method: 'POST',
        body: JSON.stringify({
          fullName: staffName,
          email: staffEmail,
          phone: staffPhone,
          designation: staffDesignation,
          password: staffPassword,
        }),
      });
      setShowStaffModal(false);
      setStaffName('');
      setStaffEmail('');
      setStaffPhone('');
      setStaffDesignation('Front Desk Manager');
      setStaffPassword('');
      showToast(res.message || 'Staff account created. Staff can log in immediately.');
      await loadAdminData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to create staff account.', 'error');
    }
  };

  const handleToggleStaffStatus = async (s: StaffRecord) => {
    try {
      const res = await apiFetch<{ message: string }>(`/api/admin/staff/${s.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !s.isActive }),
      });
      showToast(res.message || `Staff account ${s.isActive ? 'deactivated' : 'activated'}.`);
      await loadAdminData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to update staff status.', 'error');
    }
  };

  const openEditStaffModal = (s: StaffRecord) => {
    setEditingStaff(s);
    setEditStaffName(s.fullName);
    setEditStaffEmail(s.email);
    setEditStaffPhone(s.phone || '');
    setEditStaffDesignation(s.designation || 'Hotel Staff');
  };

  const handleUpdateStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStaff) return;
    try {
      await apiFetch(`/api/admin/staff/${editingStaff.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          fullName: editStaffName,
          email: editStaffEmail,
          phone: editStaffPhone,
          designation: editStaffDesignation,
        }),
      });
      setEditingStaff(null);
      showToast('Staff account details updated.');
      await loadAdminData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to update staff details.', 'error');
    }
  };

  const handleChangeStaffPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordStaff) return;
    try {
      const res = await apiFetch<{ message: string }>(`/api/admin/staff/${passwordStaff.id}/password`, {
        method: 'PATCH',
        body: JSON.stringify({ password: newStaffPassword }),
      });
      setPasswordStaff(null);
      setNewStaffPassword('');
      showToast(res.message || 'Staff password updated.');
      await loadAdminData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to update staff password.', 'error');
    }
  };

  const handleDeleteStaff = async () => {
    if (!confirmDeleteStaff) return;
    try {
      const res = await apiFetch<{ message: string }>(`/api/admin/staff/${confirmDeleteStaff.id}`, {
        method: 'DELETE',
      });
      setConfirmDeleteStaff(null);
      showToast(res.message || 'Staff account deleted.');
      await loadAdminData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to delete staff account.', 'error');
    }
  };

  // ==================== ROOM & CATEGORY HANDLERS ====================
  const openCategoryModal = (cat: RoomCategory | null) => {
    setEditingCat(cat);
    if (cat) {
      setCatName(cat.name);
      setCatTagline(cat.tagline);
      setCatDesc(cat.description);
      setCatPrice(cat.pricePerNight);
      setCatMaxAdults(cat.maxAdults);
      setCatMaxChildren(cat.maxChildren);
      setCatSize(cat.sizeSqft);
      setCatBed(cat.bedType);
      setCatAmenities(cat.amenities.join(', '));
      setCatImageUrl(cat.imageUrl);
    } else {
      setCatName('');
      setCatTagline('');
      setCatDesc('');
      setCatPrice(11000);
      setCatMaxAdults(2);
      setCatMaxChildren(1);
      setCatSize(500);
      setCatBed('King Bed');
      setCatAmenities('High-Speed Wi-Fi, Artisan Breakfast, Rain Shower');
      setCatImageUrl('/src/assets/images/room_deluxe_1797315938698.jpg');
    }
    setShowCatModal(true);
  };

  const handleUploadImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingImg(true);
    try {
      const form = new FormData();
      form.append('image', file);
      const res = await apiFetch<{ url: string; provider: string }>('/api/admin/upload-room-image', {
        method: 'POST',
        body: form,
      });
      setCatImageUrl(res.url);
      showToast(`Image uploaded (${res.provider}).`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Upload failed.', 'error');
    } finally {
      setUploadingImg(false);
    }
  };

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload = {
      name: catName,
      tagline: catTagline,
      description: catDesc,
      pricePerNight: Number(catPrice),
      maxAdults: Number(catMaxAdults),
      maxChildren: Number(catMaxChildren),
      maxOccupancy: Number(catMaxAdults) + Number(catMaxChildren),
      sizeSqft: Number(catSize),
      bedType: catBed,
      amenities: catAmenities
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      imageUrl: catImageUrl,
    };

    try {
      if (editingCat) {
        await apiFetch(`/api/admin/categories/${editingCat.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        showToast('Room category updated.');
      } else {
        await apiFetch('/api/admin/categories', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        showToast('New room category added.');
      }
      setShowCatModal(false);
      await loadAdminData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to save category.', 'error');
    }
  };

  const handleAddPhysicalRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/rooms', {
        method: 'POST',
        body: JSON.stringify({
          roomNumber: newRoomNumber,
          categoryId: newRoomCatId,
          floor: newRoomFloor,
        }),
      });
      setNewRoomNumber('');
      showToast('Physical room added to inventory.');
      await loadAdminData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to add room.', 'error');
    }
  };

  const handleOpenRoomHistory = async (room: PhysicalRoom) => {
    try {
      const res = await apiFetch<{ bookings: any[]; maintenance: any[] }>(
        `/api/admin/rooms/${room.id}/history`
      );
      setRoomHistoryModal({ room, bookings: res.bookings, maintenance: res.maintenance });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to load room history.', 'error');
    }
  };

  // ==================== COUPON HANDLERS ====================
  const openCouponModal = (coupon: AdminCouponDTO | null) => {
    setEditingCoupon(coupon);
    if (coupon) {
      setCpnCode(coupon.couponCode);
      setCpnDescription(coupon.description);
      setCpnType(coupon.discountType);
      setCpnValue(String(coupon.discountValue));
      setCpnMaxDiscount(coupon.maxDiscount != null ? String(coupon.maxDiscount) : '');
      setCpnMinAmount(String(coupon.minimumBookingAmount || 0));
      setCpnStartDate(coupon.startDate);
      setCpnExpiryDate(coupon.expiryDate);
      setCpnUsageLimit(coupon.usageLimit != null ? String(coupon.usageLimit) : '');
      setCpnUsagePerCustomer(String(coupon.usagePerCustomer || 1));
      setCpnCategories(coupon.applicableRoomCategories || []);
      setCpnStatus(coupon.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE');
    } else {
      setCpnCode('');
      setCpnDescription('');
      setCpnType('PERCENTAGE');
      setCpnValue('10');
      setCpnMaxDiscount('');
      setCpnMinAmount('0');
      setCpnStartDate(todayIso);
      setCpnExpiryDate(plus30Iso);
      setCpnUsageLimit('');
      setCpnUsagePerCustomer('1');
      setCpnCategories([]);
      setCpnStatus('ACTIVE');
    }
    setShowCouponModal(true);
  };

  const handleSaveCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload = {
      couponCode: cpnCode.trim().toUpperCase(),
      description: cpnDescription.trim(),
      discountType: cpnType,
      discountValue: Number(cpnValue),
      maxDiscount: cpnType === 'PERCENTAGE' && cpnMaxDiscount.trim() ? Number(cpnMaxDiscount) : null,
      minimumBookingAmount: Number(cpnMinAmount || 0),
      startDate: cpnStartDate,
      expiryDate: cpnExpiryDate,
      usageLimit: cpnUsageLimit.trim() ? Number(cpnUsageLimit) : null,
      usagePerCustomer: Number(cpnUsagePerCustomer || 1),
      applicableRoomCategories: cpnCategories,
      status: cpnStatus,
    };

    try {
      if (editingCoupon) {
        const res = await apiFetch<{ message: string }>(`/api/admin/coupons/${editingCoupon.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        showToast(res.message || 'Coupon updated.');
      } else {
        const res = await apiFetch<{ message: string }>('/api/admin/coupons', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        showToast(res.message || 'Coupon created.');
      }
      setShowCouponModal(false);
      await loadAdminData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to save coupon.', 'error');
    }
  };

  const handleToggleCouponStatus = async (c: AdminCouponDTO) => {
    const nextStatus = c.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    try {
      const res = await apiFetch<{ message: string }>(`/api/admin/coupons/${c.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      showToast(res.message);
      await loadAdminData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to update coupon status.', 'error');
    }
  };

  const handleDeleteOrArchiveCoupon = async (archive: boolean) => {
    if (!confirmDeleteCoupon) return;
    try {
      const res = await apiFetch<{ message: string }>(
        `/api/admin/coupons/${confirmDeleteCoupon.id}${archive ? '?archive=true' : ''}`,
        { method: 'DELETE' }
      );
      setConfirmDeleteCoupon(null);
      showToast(res.message);
      await loadAdminData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to delete coupon.', 'error');
    }
  };

  // ==================== REVIEWS & SETTINGS HANDLERS ====================
  const handleDeleteReview = async () => {
    if (!confirmDeleteReview) return;
    try {
      await apiFetch(`/api/admin/reviews/${confirmDeleteReview.id}`, { method: 'DELETE' });
      setConfirmDeleteReview(null);
      showToast('Review removed.');
      await loadAdminData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to delete review.', 'error');
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setSavingSettings(true);
    try {
      const res = await apiFetch<{ settings: HotelSettings; message: string }>('/api/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify(settings),
      });
      setSettings(res.settings);
      showToast(res.message || 'Settings saved.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to save settings.', 'error');
    } finally {
      setSavingSettings(false);
    }
  };

  // ==================== PRICING, REFUNDS, MAINTENANCE, SUPPORT, MODERATION, REPORTS ====================
  const handleManualPriceSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ message: string }>('/api/admin/pricing/manual', {
        method: 'POST',
        body: JSON.stringify({
          categoryId: manualCatId,
          mode: manualMode,
          newPrice: Number(manualNewPrice),
          effectiveFrom: manualEffectiveFrom,
          effectiveUntil: manualMode === 'DATE_RANGE' ? manualEffectiveUntil || null : null,
          notes: manualNotes,
        }),
      });
      showToast(res.message || 'Room tariff updated.');
      setManualNotes('');
      await loadAdminData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update price.', 'error');
    }
  };

  const handleCreatePricingRule = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ message: string }>('/api/admin/pricing/rules', {
        method: 'POST',
        body: JSON.stringify({
          categoryId: ruleCatId || null,
          ruleName,
          ruleType,
          pricePerNight: Number(rulePrice),
          startDate: ruleStartDate,
          endDate: ruleEndDate || null,
          daysOfWeek: ruleDaysOfWeek,
          priority: Number(rulePriority || 20),
        }),
      });
      showToast(res.message || 'Pricing rule activated.');
      setRuleName('');
      setRulePrice('');
      setRuleDaysOfWeek([]);
      await loadAdminData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to create pricing rule.', 'error');
    }
  };

  const handleTogglePricingRule = async (rule: RoomPricingRuleDTO) => {
    try {
      await apiFetch(`/api/admin/pricing/rules/${rule.id}/toggle`, { method: 'PATCH' });
      showToast(`Rule "${rule.ruleName}" ${rule.isActive ? 'paused' : 'activated'}.`);
      await loadAdminData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to toggle pricing rule.', 'error');
    }
  };

  const handleDeletePricingRule = async (rule: RoomPricingRuleDTO) => {
    try {
      await apiFetch(`/api/admin/pricing/rules/${rule.id}`, { method: 'DELETE' });
      showToast(`Rule "${rule.ruleName}" deleted.`);
      await loadAdminData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to delete pricing rule.', 'error');
    }
  };

  const handleProcessAdminRefund = async () => {
    if (!confirmRefundBooking) return;
    try {
      await apiFetch(`/api/admin/bookings/${confirmRefundBooking.id}/refund`, {
        method: 'POST',
        body: JSON.stringify({ reason: refundReasonInput.trim() || 'Admin initiated cancellation & refund' }),
      });
      showToast(`Refund processed for ${confirmRefundBooking.bookingCode}.`);
      setConfirmRefundBooking(null);
      await loadAdminData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Refund processing failed.', 'error');
    }
  };

  const handleUpdateMaintenance = async (reqItem: MaintenanceRequestDTO) => {
    const draft = maintDrafts[reqItem.id] || {
      status: reqItem.status,
      assignedTo: reqItem.assignedTo || '',
      resolutionNotes: reqItem.resolutionNotes || '',
    };
    try {
      await apiFetch(`/api/admin/maintenance-requests/${reqItem.id}`, {
        method: 'PATCH',
        body: JSON.stringify(draft),
      });
      showToast(`Maintenance ticket for Room ${reqItem.roomNumber} updated.`);
      await loadAdminData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update maintenance ticket.', 'error');
    }
  };

  const handleReplySupportTicket = async (ticket: SupportTicketDTO) => {
    const draft = ticketReplies[ticket.id];
    if (!draft?.message?.trim()) {
      showToast('Please enter a response before sending.', 'error');
      return;
    }
    try {
      await apiFetch(`/api/admin/support-tickets/${ticket.id}/reply`, {
        method: 'POST',
        body: JSON.stringify({ message: draft.message.trim(), status: draft.status }),
      });
      showToast(`Reply sent on ${ticket.ticketCode}.`);
      setTicketReplies((prev) => ({
        ...prev,
        [ticket.id]: { ...prev[ticket.id], message: '' },
      }));
      await loadAdminData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to send reply.', 'error');
    }
  };

  const handleUpdateSupportStatus = async (ticket: SupportTicketDTO, status: SupportTicketStatus) => {
    try {
      await apiFetch(`/api/admin/support-tickets/${ticket.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      showToast(`Ticket ${ticket.ticketCode} marked ${status}.`);
      await loadAdminData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to update ticket status.', 'error');
    }
  };

  const handleToggleReviewModeration = async (review: AdminReviewRecord) => {
    const nextStatus = review.moderationStatus === 'Hidden' ? 'Approved' : 'Hidden';
    try {
      await apiFetch(`/api/admin/reviews/${review.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ moderationStatus: nextStatus }),
      });
      showToast(`Review ${nextStatus === 'Hidden' ? 'hidden from public site' : 'approved for display'}.`);
      await loadAdminData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to update review visibility.', 'error');
    }
  };

  const handleSaveReviewResponse = async (review: AdminReviewRecord) => {
    const responseText = (reviewResponses[review.id] ?? '').trim();
    if (!responseText) {
      showToast('Please write a management response before saving.', 'error');
      return;
    }
    try {
      await apiFetch(`/api/admin/reviews/${review.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ adminResponse: responseText }),
      });
      showToast('Management response published to guest review.');
      await loadAdminData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to save management response.', 'error');
    }
  };

  const handleDownloadReport = async (reportType: string, format: 'pdf' | 'excel') => {
    const key = `${reportType}:${format}`;
    setDownloadingReport(key);
    try {
      const params = new URLSearchParams({ format });
      if (reportStartDate && reportEndDate) {
        params.set('startDate', reportStartDate);
        params.set('endDate', reportEndDate);
      }
      const ext = format === 'excel' ? 'xlsx' : 'pdf';
      await downloadFile(
        `/api/admin/reports/${reportType}/download?${params.toString()}`,
        `blissful-abodes-${reportType}-report.${ext}`
      );
      showToast(`Downloaded ${reportType} report (${ext.toUpperCase()}).`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Report download failed.', 'error');
    } finally {
      setDownloadingReport(null);
    }
  };

  const navItems: Array<{ id: AdminTab; label: string; icon: any }> = [
    { id: 'overview', label: 'Overview / Analytics', icon: BarChart3 },
    { id: 'bookings', label: 'Bookings Management', icon: CalendarCheck2 },
    { id: 'rooms', label: 'Rooms & Inventory', icon: BedDouble },
    { id: 'pricing', label: 'Room Pricing Rules', icon: IndianRupee },
    { id: 'staff', label: 'Staff Management', icon: Users },
    { id: 'customers', label: 'Customers', icon: UserCheck },
    { id: 'coupons', label: 'Coupons & Discounts', icon: Tag },
    { id: 'payments', label: 'Revenue & Payments', icon: CreditCard },
    { id: 'refunds', label: 'Refunds & Cancellations', icon: RotateCcw },
    { id: 'maintenance', label: 'Maintenance & Housekeeping', icon: Wrench },
    { id: 'support', label: 'Customer Support', icon: LifeBuoy },
    { id: 'reviews', label: 'Reviews Management', icon: MessageSquareQuote },
    { id: 'reports', label: 'Reports & Downloads', icon: FileSpreadsheet },
    { id: 'security', label: 'Security & Audit Logs', icon: ShieldAlert },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  const ov = analytics?.overview;
  const maxMonthRev = Math.max(1, ...(analytics?.charts.monthlyRevenue.map((m) => m.revenue) || [1]));
  const maxWeekCount = Math.max(
    1,
    ...(analytics?.charts.weeklyBookings.map((w) => w.bookings_count) || [1])
  );

  const handleLogout = async () => {
    await logout();
    navigate('/admin/login');
  };

  const categoryNameMap = new Map(categories.map((c) => [c.id, c.name]));

  return (
    <div className="min-h-screen bg-[#FAF8F5] text-[#141210] flex">
      {/* Dedicated Admin Sidebar (Desktop) */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 bg-[#141210] text-[#FAF8F5] border-r border-[#2B2622]">
        <div className="px-6 py-6 border-b border-[#2B2622]">
          <p className="text-[10px] tracking-[0.22em] text-[#C9A472] font-semibold mb-1">
            BLISSFUL ABODES
          </p>
          <h2 className="font-display text-2xl font-medium tracking-wide">Owner Console</h2>
          <p className="text-[11px] text-[#A69B8D] mt-1 truncate">{user.email}</p>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-xs font-medium text-left transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#9A7240] text-[#FAF8F5] font-semibold'
                    : 'text-[#D6CFC4] hover:bg-[#231F1B] hover:text-[#FAF8F5]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-[#2B2622]">
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center gap-3 px-3.5 py-2.5 text-xs font-semibold text-[#F8D0C8] hover:bg-[#231F1B] cursor-pointer"
          >
            <LogOut className="w-4 h-4 shrink-0" />
            <span>Logout</span>
          </button>
        </div>
      </aside>

      {/* Mobile Sidebar Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-72 bg-[#141210] text-[#FAF8F5] flex flex-col h-full">
            <div className="px-5 py-5 border-b border-[#2B2622] flex items-center justify-between">
              <div>
                <p className="text-[10px] tracking-[0.2em] text-[#C9A472] font-semibold">BLISSFUL ABODES</p>
                <h2 className="font-display text-xl">Owner Console</h2>
              </div>
              <button type="button" onClick={() => setMobileMenuOpen(false)} className="p-1">
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-xs font-medium text-left ${
                      active ? 'bg-[#9A7240] text-[#FAF8F5] font-semibold' : 'text-[#D6CFC4]'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-3 border-t border-[#2B2622]">
              <button
                type="button"
                onClick={handleLogout}
                className="w-full flex items-center gap-3 px-3.5 py-2.5 text-xs font-semibold text-[#F8D0C8]"
              >
                <LogOut className="w-4 h-4" />
                <span>Logout</span>
              </button>
            </div>
          </div>
          <div className="flex-1 bg-[#141210]/50" onClick={() => setMobileMenuOpen(false)} />
        </div>
      )}

      {/* Main Workspace */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 bg-[#FFFFFF] border-b border-[#E6E0D6] px-4 sm:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 border border-[#E6E0D6] text-[#141210]"
              aria-label="Open admin menu"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <p className="text-[10px] tracking-[0.16em] text-[#7D5B30] font-semibold uppercase">
                ADMINISTRATION &middot; SINGLE OWNER PORTAL
              </p>
              <h1 className="font-display text-2xl font-medium text-[#141210] truncate">
                {navItems.find((n) => n.id === tab)?.label}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <NotificationBell
              portal="admin"
              onSelectTab={(nextTab) => {
                if (navItems.some((item) => item.id === nextTab)) {
                  setTab(nextTab as AdminTab);
                }
              }}
            />
            {tab === 'staff' && (
              <button
                type="button"
                onClick={() => setShowStaffModal(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#9A7240] hover:bg-[#825E32] text-[#FAF8F5] cursor-pointer whitespace-nowrap"
              >
                <UserPlus className="w-3.5 h-3.5" />
                CREATE STAFF ACCESS
              </button>
            )}
            {tab === 'coupons' && (
              <button
                type="button"
                onClick={() => openCouponModal(null)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#9A7240] hover:bg-[#825E32] text-[#FAF8F5] cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                CREATE COUPON
              </button>
            )}
            <button
              type="button"
              onClick={handleLogout}
              className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border border-[#D8D0C4] hover:border-[#141210] text-[#141210] cursor-pointer whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              Logout
            </button>
          </div>
        </header>

        <div className="p-4 sm:p-8 max-w-7xl w-full mx-auto space-y-6">
          {/* 1. OVERVIEW / ANALYTICS */}
          {tab === 'overview' && ov && (
            <div className="space-y-8">
              {/* Date Range Filter Bar */}
              <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-4 flex flex-wrap items-end justify-between gap-4">
                <div>
                  <p className="text-[11px] tracking-[0.16em] text-[#7D5B30] font-semibold">
                    PERFORMANCE FILTER
                  </p>
                  <p className="text-xs text-[#6B6257]">
                    Filter total revenue, booking volume, and category popularity across a custom date window
                  </p>
                </div>
                <div className="flex flex-wrap items-end gap-2">
                  <div>
                    <label className="block text-[10px] font-semibold text-[#5C554C] mb-1">From</label>
                    <input
                      type="date"
                      value={analyticsStartDate}
                      onChange={(e) => setAnalyticsStartDate(e.target.value)}
                      className="h-9 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-xs tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-[#5C554C] mb-1">To</label>
                    <input
                      type="date"
                      value={analyticsEndDate}
                      onChange={(e) => setAnalyticsEndDate(e.target.value)}
                      className="h-9 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-xs tabular-nums"
                    />
                  </div>
                  {(analyticsStartDate || analyticsEndDate) && (
                    <button
                      type="button"
                      onClick={() => {
                        setAnalyticsStartDate('');
                        setAnalyticsEndDate('');
                      }}
                      className="h-9 px-3 border border-[#D8D0C4] hover:border-[#141210] text-xs font-semibold cursor-pointer"
                    >
                      Reset Filter
                    </button>
                  )}
                </div>
              </div>

              {/* Expanded Executive KPIs */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
                {[
                  { label: 'Total Revenue', val: `₹${ov.totalRevenue.toLocaleString('en-IN')}` },
                  { label: 'Daily Revenue', val: `₹${(ov.dailyRevenue || 0).toLocaleString('en-IN')}` },
                  { label: 'Weekly Revenue', val: `₹${(ov.weeklyRevenue || 0).toLocaleString('en-IN')}` },
                  { label: 'Monthly Revenue', val: `₹${(ov.monthlyRevenueTotal || 0).toLocaleString('en-IN')}` },
                  { label: 'Yearly Revenue', val: `₹${(ov.yearlyRevenue || 0).toLocaleString('en-IN')}` },
                  { label: 'Total Bookings', val: ov.totalBookings },
                  { label: "Today's Occupancy", val: `${ov.todayOccupancyRate ?? 0}%` },
                  { label: 'Weekly Occupancy', val: `${ov.weeklyOccupancyRate ?? 0}%` },
                  { label: 'Monthly Occupancy', val: `${ov.monthlyOccupancyRate ?? 0}%` },
                  { label: 'Yearly Occupancy', val: `${ov.yearlyOccupancyRate ?? 0}%` },
                  { label: 'Sellable / Total Units', val: `${ov.sellableInventory} / ${ov.totalRooms}` },
                  { label: 'Maintenance Units', val: ov.maintenanceRooms },
                  { label: 'Successful Payments', val: ov.successfulPaymentsCount ?? 0 },
                  {
                    label: 'Pending Payments',
                    val: `${ov.pendingPaymentsCount ?? 0} (₹${(ov.pendingPaymentsAmount || 0).toLocaleString('en-IN')})`,
                  },
                  { label: 'Total Refunds', val: `₹${(ov.totalRefunds || 0).toLocaleString('en-IN')}` },
                  { label: 'Coupon Discounts', val: `₹${(ov.totalCouponDiscounts || couponSummary.totalDiscountGiven).toLocaleString('en-IN')}` },
                  {
                    label: 'New Customers (Mo)',
                    val: `${ov.newCustomersThisMonth ?? 0} / ${ov.totalCustomers}`,
                  },
                  {
                    label: 'Average Rating',
                    val: ov.averageRating !== null ? `${ov.averageRating} / 5 (${ov.reviewCount})` : 'No reviews',
                  },
                ].map((kpi) => (
                  <div key={kpi.label} className="bg-[#FFFFFF] border border-[#E6E0D6] p-4">
                    <span className="text-[11px] text-[#6B6257] block">{kpi.label}</span>
                    <span className="text-lg font-semibold tabular-nums text-[#141210] mt-1 block">
                      {kpi.val}
                    </span>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-6">
                  <h2 className="font-display text-2xl font-medium mb-1">Monthly Revenue</h2>
                  <p className="text-xs text-[#6B6257] mb-6">
                    Calculated directly from verified paid bookings
                  </p>
                  {analytics.charts.monthlyRevenue.length === 0 ? (
                    <div className="py-10 text-center text-xs text-[#6B6257]">
                      No booking revenue recorded yet.
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {analytics.charts.monthlyRevenue.map((m) => (
                        <div key={m.month} className="space-y-1 text-xs">
                          <div className="flex justify-between tabular-nums">
                            <span className="font-mono font-semibold">{m.month}</span>
                            <span>
                              {m.bookings_count} bookings &middot; &#8377;{m.revenue.toLocaleString('en-IN')}
                            </span>
                          </div>
                          <div className="h-3 bg-[#EFEAE1] w-full">
                            <div
                              className="h-full bg-[#9A7240]"
                              style={{ width: `${Math.max(4, (m.revenue / maxMonthRev) * 100)}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-6">
                  <h2 className="font-display text-2xl font-medium mb-1">Weekly Booking Trend</h2>
                  <p className="text-xs text-[#6B6257] mb-6">Last 7 days booking activity</p>
                  {analytics.charts.weeklyBookings.length === 0 ? (
                    <div className="py-10 text-center text-xs text-[#6B6257]">
                      No bookings recorded in the past 7 days.
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {analytics.charts.weeklyBookings.map((w) => (
                        <div key={w.day} className="space-y-1 text-xs">
                          <div className="flex justify-between tabular-nums">
                            <span className="font-mono">{w.day}</span>
                            <span>
                              {w.bookings_count} booking(s) &middot; &#8377;{w.revenue.toLocaleString('en-IN')}
                            </span>
                          </div>
                          <div className="h-3 bg-[#EFEAE1] w-full">
                            <div
                              className="h-full bg-[#141210]"
                              style={{
                                width: `${Math.max(6, (w.bookings_count / maxWeekCount) * 100)}%`,
                              }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Category Occupancy Progress Bars */}
              <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-6 space-y-4">
                <div>
                  <h2 className="font-display text-2xl font-medium">Category Occupancy &amp; Sellable Inventory</h2>
                  <p className="text-xs text-[#6B6257]">
                    Rooms marked Under Maintenance or Out of Service are automatically excluded from sellable capacity
                  </p>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {(analytics.charts.categoryOccupancy || []).map((co) => (
                    <div key={co.id} className="border border-[#EFEAE1] bg-[#FAF8F5] p-4 space-y-2 text-xs">
                      <div className="flex justify-between items-center">
                        <span className="font-semibold text-[#141210]">{co.name}</span>
                        <span className="font-mono font-semibold tabular-nums text-[#7D5B30]">
                          {co.occupancyRate}% occupied
                        </span>
                      </div>
                      <div className="h-2.5 bg-[#E6E0D6] w-full">
                        <div
                          className="h-full bg-[#9A7240]"
                          style={{ width: `${Math.min(100, Math.max(2, co.occupancyRate))}%` }}
                        />
                      </div>
                      <div className="flex flex-wrap gap-4 text-[11px] text-[#5C554C] tabular-nums">
                        <span>Sellable: {co.sellable_rooms}/{co.total_rooms}</span>
                        <span>Active: {co.active_rooms}</span>
                        <span>Available: {co.available_rooms}</span>
                        <span>Maintenance: {co.maintenance_rooms}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-6">
                  <h2 className="font-display text-2xl font-medium mb-4">Room Category Popularity</h2>
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#EFEAE1] text-[#6B6257]">
                      <tr>
                        <th className="py-2">Category</th>
                        <th className="py-2 text-right">Bookings</th>
                        <th className="py-2 text-right">Revenue</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFEAE1]">
                      {analytics.charts.categoryPopularity.map((c) => (
                        <tr key={c.id}>
                          <td className="py-2.5 font-medium">{c.name}</td>
                          <td className="py-2.5 text-right tabular-nums">{c.bookings_count}</td>
                          <td className="py-2.5 text-right tabular-nums font-semibold">
                            &#8377;{c.revenue.toLocaleString('en-IN')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-6 space-y-4">
                  <h2 className="font-display text-2xl font-medium">Payment Method Breakdown</h2>
                  <div className="grid grid-cols-2 gap-4 pb-4 border-b border-[#EFEAE1] text-xs">
                    <div>
                      <span className="text-[#6B6257] block">Registered Customers</span>
                      <span className="text-lg font-semibold tabular-nums">{ov.totalCustomers}</span>
                    </div>
                    <div>
                      <span className="text-[#6B6257] block">Repeat Guests</span>
                      <span className="text-lg font-semibold tabular-nums">{ov.repeatCustomers}</span>
                    </div>
                  </div>
                  {analytics.charts.paymentStats.length === 0 ? (
                    <p className="text-xs text-[#6B6257]">No payment records yet.</p>
                  ) : (
                    <table className="w-full text-left text-xs">
                      <thead className="text-[#6B6257]">
                        <tr>
                          <th className="py-1.5">Method</th>
                          <th className="py-1.5">Status</th>
                          <th className="py-1.5 text-right">Count</th>
                          <th className="py-1.5 text-right">Amount</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EFEAE1]">
                        {analytics.charts.paymentStats.map((ps, idx) => (
                          <tr key={idx}>
                            <td className="py-2">{ps.method}</td>
                            <td className="py-2">{ps.status}</td>
                            <td className="py-2 text-right tabular-nums">{ps.count}</td>
                            <td className="py-2 text-right tabular-nums font-semibold">
                              &#8377;{ps.amount.toLocaleString('en-IN')}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* 2. BOOKINGS MANAGEMENT */}
          {tab === 'bookings' && (
            <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="font-display text-2xl font-medium">All Guest Reservations</h2>
                  <p className="text-xs text-[#6B6257]">
                    Full reservation oversight including coupons, discounts, room allocations, and payment statuses
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    placeholder="Search code, guest, email, coupon..."
                    value={bookingSearch}
                    onChange={(e) => setBookingSearch(e.target.value)}
                    className="h-9 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-xs w-56"
                  />
                  <select
                    value={bookingFilterStatus}
                    onChange={(e) => setBookingFilterStatus(e.target.value)}
                    className="h-9 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-xs"
                  >
                    <option value="ALL">All Statuses</option>
                    <option value="Confirmed">Confirmed</option>
                    <option value="Checked In">Checked In</option>
                    <option value="Completed">Completed</option>
                    <option value="Pending Payment">Pending Payment</option>
                    <option value="Payment Failed">Payment Failed</option>
                    <option value="Cancelled">Cancelled</option>
                  </select>
                </div>
              </div>

              {bookings.length === 0 ? (
                <p className="text-xs text-[#6B6257] py-8 text-center">No matching bookings found.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#FAF8F5] border-b border-[#E6E0D6] text-[#5C554C]">
                      <tr>
                        <th className="py-3 px-3">Booking Code</th>
                        <th className="py-3 px-3">Guest</th>
                        <th className="py-3 px-3">Suite &amp; Stay</th>
                        <th className="py-3 px-3">Rooms</th>
                        <th className="py-3 px-3">Coupon &amp; Discount</th>
                        <th className="py-3 px-3 text-right">Final Paid</th>
                        <th className="py-3 px-3">Status</th>
                        <th className="py-3 px-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFEAE1]">
                      {bookings.map((b) => (
                        <tr key={b.id}>
                          <td className="py-3 px-3 font-mono font-semibold">{b.bookingCode}</td>
                          <td className="py-3 px-3">
                            <div className="font-medium">{b.guestName}</div>
                            <div className="text-[#6B6257]">{b.guestEmail}</div>
                          </td>
                          <td className="py-3 px-3">
                            <div>
                              {b.categoryName} ({b.roomsCount} rm)
                            </div>
                            <div className="text-[#6B6257] tabular-nums">
                              {b.checkInDate} &rarr; {b.checkOutDate} ({b.nights}N)
                            </div>
                          </td>
                          <td className="py-3 px-3 font-mono">
                            {b.assignedRooms.length > 0
                              ? b.assignedRooms.map((r) => `#${r.roomNumber}`).join(', ')
                              : 'Unassigned'}
                          </td>
                          <td className="py-3 px-3 tabular-nums">
                            {b.couponCode ? (
                              <div>
                                <span className="font-mono font-semibold text-[#15803D]">
                                  {b.couponCode}
                                </span>
                                <span className="block text-[#15803D]">
                                  -&#8377;{b.discountAmount.toLocaleString('en-IN')}
                                </span>
                              </div>
                            ) : (
                              <span className="text-[#6B6257]">—</span>
                            )}
                          </td>
                          <td className="py-3 px-3 text-right tabular-nums font-semibold">
                            &#8377;{b.totalAmount.toLocaleString('en-IN')}
                          </td>
                          <td className="py-3 px-3">
                            <span className="font-semibold block">{b.bookingStatus}</span>
                            <span className="text-[#6B6257]">{b.paymentStatus}</span>
                          </td>
                          <td className="py-3 px-3 text-right space-x-1.5 whitespace-nowrap">
                            {['Paid', 'Partially Refunded', 'Refunded'].includes(b.paymentStatus) && (
                              <button
                                type="button"
                                onClick={() =>
                                  void downloadFile(
                                    `/api/admin/bookings/${b.id}/invoice/pdf`,
                                    `${b.invoiceNumber || b.bookingCode}-invoice.pdf`
                                  )
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1 border border-[#D8D0C4] hover:border-[#141210] font-semibold cursor-pointer"
                              >
                                <Download className="w-3 h-3" />
                                Invoice
                              </button>
                            )}
                            {b.bookingStatus === 'Confirmed' && b.paymentStatus === 'Paid' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setConfirmRefundBooking(b);
                                  setRefundReasonInput('Cancelled by property management');
                                }}
                                className="px-2.5 py-1 border border-[#FECACA] text-[#991B1B] hover:bg-[#FEF2F2] font-semibold cursor-pointer"
                              >
                                Refund
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* 3. ROOMS & INVENTORY */}
          {tab === 'rooms' && (
            <div className="space-y-8">
              <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-6">
                <div className="flex flex-wrap items-center justify-between gap-4 mb-5">
                  <div>
                    <h2 className="font-display text-2xl font-medium">Room Categories</h2>
                    <p className="text-xs text-[#6B6257]">
                      Manage nightly pricing, occupancy limits, facilities, and suite photography
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => openCategoryModal(null)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#141210] text-[#FAF8F5] cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Room Category
                  </button>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#FAF8F5] border-b border-[#E6E0D6] text-[#5C554C]">
                      <tr>
                        <th className="py-3 px-3">Category</th>
                        <th className="py-3 px-3">Rate / Night</th>
                        <th className="py-3 px-3">Max Occupancy</th>
                        <th className="py-3 px-3">Physical Units</th>
                        <th className="py-3 px-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFEAE1]">
                      {categories.map((c) => (
                        <tr key={c.id}>
                          <td className="py-3 px-3 font-semibold">{c.name}</td>
                          <td className="py-3 px-3 tabular-nums">
                            &#8377;{c.pricePerNight.toLocaleString('en-IN')}
                          </td>
                          <td className="py-3 px-3 tabular-nums">
                            {c.maxAdults}A / {c.maxChildren}C (Max {c.maxOccupancy})
                          </td>
                          <td className="py-3 px-3 tabular-nums">{c.totalRoomsCount || 0}</td>
                          <td className="py-3 px-3 text-right">
                            <button
                              type="button"
                              onClick={() => openCategoryModal(c)}
                              className="px-3 py-1 border border-[#D8D0C4] hover:border-[#141210] font-semibold cursor-pointer"
                            >
                              Edit
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-6 space-y-5">
                <div className="flex flex-wrap items-end justify-between gap-4">
                  <div>
                    <h2 className="font-display text-2xl font-medium">Physical Room Inventory</h2>
                    <p className="text-xs text-[#6B6257]">
                      Individual room numbers (confidential to operations) and per-room history
                    </p>
                  </div>
                  <form onSubmit={handleAddPhysicalRoom} className="flex flex-wrap items-end gap-2">
                    <input
                      type="text"
                      required
                      placeholder="Room # (e.g. 504)"
                      value={newRoomNumber}
                      onChange={(e) => setNewRoomNumber(e.target.value)}
                      className="h-9 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-xs w-32"
                    />
                    <select
                      value={newRoomCatId}
                      onChange={(e) => setNewRoomCatId(e.target.value)}
                      className="h-9 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-xs"
                    >
                      {categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      value={newRoomFloor}
                      onChange={(e) => setNewRoomFloor(Number(e.target.value))}
                      className="h-9 px-2.5 border border-[#D8D0C4] bg-[#FAF8F5] text-xs w-20"
                    />
                    <button
                      type="submit"
                      className="h-9 px-4 bg-[#141210] text-[#FAF8F5] text-xs font-semibold cursor-pointer"
                    >
                      Add Room
                    </button>
                  </form>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#FAF8F5] border-b border-[#E6E0D6] text-[#5C554C]">
                      <tr>
                        <th className="py-2.5 px-3">Room Number</th>
                        <th className="py-2.5 px-3">Category</th>
                        <th className="py-2.5 px-3">Floor</th>
                        <th className="py-2.5 px-3">Occupancy Status</th>
                        <th className="py-2.5 px-3">Housekeeping</th>
                        <th className="py-2.5 px-3 text-right">History</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFEAE1]">
                      {rooms.map((r) => (
                        <tr key={r.id}>
                          <td className="py-2.5 px-3 font-mono font-semibold">Room {r.roomNumber}</td>
                          <td className="py-2.5 px-3">{r.categoryName}</td>
                          <td className="py-2.5 px-3 tabular-nums">Floor {r.floor}</td>
                          <td className="py-2.5 px-3 font-medium">{r.status}</td>
                          <td className="py-2.5 px-3 text-[#5C554C]">
                            {r.housekeepingStatus || 'Ready'}
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <button
                              type="button"
                              onClick={() => handleOpenRoomHistory(r)}
                              className="px-3 py-1 border border-[#D8D0C4] hover:border-[#141210] font-semibold cursor-pointer"
                            >
                              View History
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* 3B. ROOM PRICING RULES & HISTORY */}
          {tab === 'pricing' && (
            <div className="space-y-8">
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                {pricingCategories.map((c) => (
                  <div key={c.id} className="bg-[#FFFFFF] border border-[#E6E0D6] p-4 space-y-1.5">
                    <p className="text-[11px] font-semibold text-[#7D5B30] truncate">{c.name}</p>
                    <p className="text-2xl font-semibold tabular-nums text-[#141210]">
                      &#8377;{c.effectivePriceToday.toLocaleString('en-IN')}
                    </p>
                    <p className="text-[11px] text-[#6B6257] tabular-nums">
                      Base Tariff: &#8377;{c.basePricePerNight.toLocaleString('en-IN')}
                    </p>
                    <p className="text-[11px] text-[#5C554C]">{c.activePriceLabel}</p>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Manual Rate Update */}
                <form
                  onSubmit={handleManualPriceSubmit}
                  className="bg-[#FFFFFF] border border-[#E6E0D6] p-6 space-y-4"
                >
                  <div>
                    <h2 className="font-display text-2xl font-medium">Manual Tariff Update</h2>
                    <p className="text-xs text-[#6B6257]">
                      Adjust a suite&rsquo;s base tariff immediately or schedule a temporary rate override
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold mb-1">Room Category</label>
                      <select
                        value={manualCatId}
                        onChange={(e) => {
                          setManualCatId(e.target.value);
                          const found = categories.find((c) => c.id === e.target.value);
                          if (found) setManualNewPrice(String(found.pricePerNight));
                        }}
                        className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-xs"
                      >
                        {categories.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">Effective Mode</label>
                      <select
                        value={manualMode}
                        onChange={(e) =>
                          setManualMode(e.target.value as 'IMMEDIATE' | 'FUTURE_DATE' | 'DATE_RANGE')
                        }
                        className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-xs"
                      >
                        <option value="IMMEDIATE">Immediate Base Tariff</option>
                        <option value="FUTURE_DATE">Future Effective Date</option>
                        <option value="DATE_RANGE">Specific Date Range</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-semibold mb-1">New Rate (INR)</label>
                      <input
                        type="number"
                        required
                        min={500}
                        value={manualNewPrice}
                        onChange={(e) => setManualNewPrice(e.target.value)}
                        className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-xs tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">Effective From</label>
                      <input
                        type="date"
                        required
                        value={manualEffectiveFrom}
                        onChange={(e) => setManualEffectiveFrom(e.target.value)}
                        className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-xs tabular-nums"
                      />
                    </div>
                    {manualMode === 'DATE_RANGE' && (
                      <div>
                        <label className="block text-xs font-semibold mb-1">Effective Until</label>
                        <input
                          type="date"
                          required
                          value={manualEffectiveUntil}
                          onChange={(e) => setManualEffectiveUntil(e.target.value)}
                          className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-xs tabular-nums"
                        />
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-semibold mb-1">Change Reason / Notes</label>
                    <input
                      type="text"
                      value={manualNotes}
                      onChange={(e) => setManualNotes(e.target.value)}
                      placeholder="e.g. Winter season base adjustment"
                      className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-xs"
                    />
                  </div>

                  <button
                    type="submit"
                    className="px-5 py-2.5 bg-[#141210] text-[#FAF8F5] text-xs font-semibold cursor-pointer"
                  >
                    Apply Rate Update
                  </button>
                </form>

                {/* Seasonal & Dynamic Rule Builder */}
                <form
                  onSubmit={handleCreatePricingRule}
                  className="bg-[#FFFFFF] border border-[#E6E0D6] p-6 space-y-4"
                >
                  <div>
                    <h2 className="font-display text-2xl font-medium">Dynamic &amp; Seasonal Rules</h2>
                    <p className="text-xs text-[#6B6257]">
                      Configure weekend, holiday, peak season, or promotional rate schedules
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold mb-1">Rule Name</label>
                      <input
                        type="text"
                        required
                        value={ruleName}
                        onChange={(e) => setRuleName(e.target.value)}
                        placeholder="e.g. Festive Long Weekend"
                        className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">Rule Type</label>
                      <select
                        value={ruleType}
                        onChange={(e) => setRuleType(e.target.value as PricingRuleType)}
                        className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-xs"
                      >
                        <option value="WEEKEND">Weekend Pricing</option>
                        <option value="HOLIDAY">Holiday Pricing</option>
                        <option value="PEAK_SEASON">Peak Season</option>
                        <option value="FESTIVAL">Festival Pricing</option>
                        <option value="PROMOTIONAL">Promotional Offer</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-semibold mb-1">Target Category</label>
                      <select
                        value={ruleCatId}
                        onChange={(e) => setRuleCatId(e.target.value)}
                        className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-xs"
                      >
                        <option value="">All Categories</option>
                        {categories.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">Nightly Rate (INR)</label>
                      <input
                        type="number"
                        required
                        min={500}
                        value={rulePrice}
                        onChange={(e) => setRulePrice(e.target.value)}
                        placeholder="14500"
                        className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-xs tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">Priority (1-100)</label>
                      <input
                        type="number"
                        min={1}
                        max={100}
                        value={rulePriority}
                        onChange={(e) => setRulePriority(Number(e.target.value))}
                        className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-xs tabular-nums"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold mb-1">Start Date</label>
                      <input
                        type="date"
                        required
                        value={ruleStartDate}
                        onChange={(e) => setRuleStartDate(e.target.value)}
                        className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-xs tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">End Date (optional)</label>
                      <input
                        type="date"
                        value={ruleEndDate}
                        onChange={(e) => setRuleEndDate(e.target.value)}
                        className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-xs tabular-nums"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold mb-1.5">
                      Days of Week{' '}
                      <span className="font-normal text-[#6B6257]">(leave unchecked for every day)</span>
                    </label>
                    <div className="flex flex-wrap gap-2 text-xs">
                      {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((label, idx) => {
                        const checked = ruleDaysOfWeek.includes(idx);
                        return (
                          <label
                            key={label}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 border cursor-pointer ${
                              checked
                                ? 'bg-[#141210] text-[#FAF8F5] border-[#141210]'
                                : 'bg-[#FAF8F5] border-[#D8D0C4]'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setRuleDaysOfWeek((prev) => [...prev, idx]);
                                } else {
                                  setRuleDaysOfWeek((prev) => prev.filter((d) => d !== idx));
                                }
                              }}
                              className="sr-only"
                            />
                            <span>{label}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  <button
                    type="submit"
                    className="px-5 py-2.5 bg-[#9A7240] hover:bg-[#825E32] text-[#FAF8F5] text-xs font-semibold cursor-pointer"
                  >
                    Create Pricing Rule
                  </button>
                </form>
              </div>

              {/* Active Pricing Rules Table */}
              <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-6 space-y-4">
                <h2 className="font-display text-2xl font-medium">Configured Pricing Rules</h2>
                {pricingRules.length === 0 ? (
                  <p className="text-xs text-[#6B6257]">No dynamic pricing rules configured yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#FAF8F5] border-b border-[#E6E0D6] text-[#5C554C]">
                        <tr>
                          <th className="py-2.5 px-3">Rule</th>
                          <th className="py-2.5 px-3">Scope</th>
                          <th className="py-2.5 px-3">Window &amp; Days</th>
                          <th className="py-2.5 px-3 text-right">Rate</th>
                          <th className="py-2.5 px-3">Status</th>
                          <th className="py-2.5 px-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EFEAE1]">
                        {pricingRules.map((rule) => (
                          <tr key={rule.id}>
                            <td className="py-2.5 px-3">
                              <div className="font-semibold">{rule.ruleName}</div>
                              <div className="text-[11px] font-mono text-[#6B6257]">
                                {rule.ruleType} &middot; Priority {rule.priority}
                              </div>
                            </td>
                            <td className="py-2.5 px-3">
                              {rule.categoryName || 'All Room Categories'}
                            </td>
                            <td className="py-2.5 px-3 tabular-nums">
                              <div>
                                {rule.startDate} &rarr; {rule.endDate || 'Ongoing'}
                              </div>
                              <div className="text-[11px] text-[#6B6257]">
                                {rule.daysOfWeek.length === 0
                                  ? 'All days'
                                  : rule.daysOfWeek
                                      .map((d) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d])
                                      .join(', ')}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-right font-semibold tabular-nums">
                              &#8377;{rule.pricePerNight.toLocaleString('en-IN')}
                            </td>
                            <td className="py-2.5 px-3 font-semibold">
                              <span className={rule.isActive ? 'text-[#15803D]' : 'text-[#6B6257]'}>
                                {rule.isActive ? 'Active' : 'Paused'}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-right space-x-1.5 whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => void handleTogglePricingRule(rule)}
                                className="px-2.5 py-1 border border-[#D8D0C4] hover:border-[#141210] font-semibold cursor-pointer"
                              >
                                {rule.isActive ? 'Pause' : 'Activate'}
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeletePricingRule(rule)}
                                className="px-2 py-1 border border-[#FECACA] text-[#991B1B] cursor-pointer"
                              >
                                Delete
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Price History Audit Ledger */}
              <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-6 space-y-4">
                <div>
                  <h2 className="font-display text-2xl font-medium">Price Change Audit History</h2>
                  <p className="text-xs text-[#6B6257]">
                    Existing confirmed bookings retain their original nightly price snapshot regardless of subsequent rate updates
                  </p>
                </div>
                {priceHistory.length === 0 ? (
                  <p className="text-xs text-[#6B6257]">No price changes recorded yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#FAF8F5] border-b border-[#E6E0D6] text-[#5C554C]">
                        <tr>
                          <th className="py-2.5 px-3">Date</th>
                          <th className="py-2.5 px-3">Category</th>
                          <th className="py-2.5 px-3">Change Type</th>
                          <th className="py-2.5 px-3 text-right">Previous</th>
                          <th className="py-2.5 px-3 text-right">New Rate</th>
                          <th className="py-2.5 px-3">Window</th>
                          <th className="py-2.5 px-3">Changed By &amp; Notes</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EFEAE1]">
                        {priceHistory.map((h) => (
                          <tr key={h.id}>
                            <td className="py-2.5 px-3 tabular-nums text-[#6B6257]">
                              {h.createdAt.slice(0, 16).replace('T', ' ')}
                            </td>
                            <td className="py-2.5 px-3 font-medium">{h.categoryName}</td>
                            <td className="py-2.5 px-3 font-mono">{h.changeType}</td>
                            <td className="py-2.5 px-3 text-right tabular-nums text-[#6B6257]">
                              &#8377;{h.previousPrice.toLocaleString('en-IN')}
                            </td>
                            <td className="py-2.5 px-3 text-right tabular-nums font-semibold">
                              &#8377;{h.newPrice.toLocaleString('en-IN')}
                            </td>
                            <td className="py-2.5 px-3 tabular-nums">
                              {h.effectiveFrom} {h.effectiveUntil ? `→ ${h.effectiveUntil}` : ''}
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="text-[#141210]">{h.changedByEmail}</div>
                              <div className="text-[#6B6257]">{h.notes}</div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 4. STAFF MANAGEMENT */}
          {tab === 'staff' && (
            <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <p className="text-[11px] tracking-[0.16em] text-[#7D5B30] font-semibold mb-1">
                    STAFF MANAGEMENT
                  </p>
                  <h2 className="font-display text-2xl font-medium">Staff Access Directory</h2>
                  <p className="text-xs text-[#6B6257]">
                    Create staff accounts with direct credentials (no temporary password reset required), edit profiles, update passwords, activate/deactivate, or delete staff.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowStaffModal(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#9A7240] text-[#FAF8F5] cursor-pointer"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  CREATE STAFF ACCESS
                </button>
              </div>

              {staffList.length === 0 ? (
                <div className="py-10 text-center text-sm text-[#5C554C]">
                  No staff accounts created yet. Click <strong>CREATE STAFF ACCESS</strong> to add hotel staff.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#FAF8F5] border-b border-[#E6E0D6] text-[#5C554C]">
                      <tr>
                        <th className="py-3 px-3">Staff Name</th>
                        <th className="py-3 px-3">Email &amp; Phone</th>
                        <th className="py-3 px-3">Designation</th>
                        <th className="py-3 px-3">Account Status</th>
                        <th className="py-3 px-3">Last Login</th>
                        <th className="py-3 px-3 text-right">Owner Controls</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFEAE1]">
                      {staffList.map((s) => (
                        <tr key={s.id}>
                          <td className="py-3 px-3 font-semibold">{s.fullName}</td>
                          <td className="py-3 px-3">
                            <div>{s.email}</div>
                            <div className="text-[#6B6257]">{s.phone || '—'}</div>
                          </td>
                          <td className="py-3 px-3">{s.designation}</td>
                          <td className="py-3 px-3">
                            <span
                              className={
                                s.isActive ? 'text-[#15803D] font-semibold' : 'text-[#B91C1C] font-semibold'
                              }
                            >
                              {s.isActive ? 'Active' : 'Deactivated'}
                            </span>
                          </td>
                          <td className="py-3 px-3 tabular-nums text-[#6B6257]">
                            {s.lastLoginAt ? s.lastLoginAt.slice(0, 16).replace('T', ' ') : 'Never'}
                          </td>
                          <td className="py-3 px-3 text-right space-x-1.5 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => openEditStaffModal(s)}
                              className="px-2.5 py-1 border border-[#D8D0C4] hover:border-[#141210] font-semibold cursor-pointer"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setPasswordStaff(s);
                                setNewStaffPassword('');
                              }}
                              className="px-2.5 py-1 border border-[#D8D0C4] hover:border-[#141210] font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <KeyRound className="w-3 h-3" />
                              Password
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleStaffStatus(s)}
                              className={`px-2.5 py-1 font-semibold cursor-pointer ${
                                s.isActive
                                  ? 'border border-[#FECACA] text-[#991B1B]'
                                  : 'bg-[#15803D] text-white'
                              }`}
                            >
                              {s.isActive ? 'Deactivate' : 'Activate'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteStaff(s)}
                              className="px-2 py-1 border border-[#FECACA] text-[#991B1B] hover:bg-[#FEF2F2] cursor-pointer"
                              aria-label={`Delete ${s.fullName}`}
                            >
                              <Trash2 className="w-3.5 h-3.5 inline" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* 5. CUSTOMERS */}
          {tab === 'customers' && (
            <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-6 space-y-5">
              <div>
                <h2 className="font-display text-2xl font-medium">Registered Customers</h2>
                <p className="text-xs text-[#6B6257]">
                  Guest accounts, reservation counts, lifetime spend, and coupon savings
                </p>
              </div>
              {customers.length === 0 ? (
                <p className="text-xs text-[#6B6257] py-8 text-center">No customer accounts registered yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#FAF8F5] border-b border-[#E6E0D6] text-[#5C554C]">
                      <tr>
                        <th className="py-3 px-3">Customer</th>
                        <th className="py-3 px-3">Contact</th>
                        <th className="py-3 px-3">Verified</th>
                        <th className="py-3 px-3 text-right">Bookings</th>
                        <th className="py-3 px-3 text-right">Coupon Savings</th>
                        <th className="py-3 px-3 text-right">Total Spent</th>
                        <th className="py-3 px-3">Last Booking</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFEAE1]">
                      {customers.map((c) => (
                        <tr key={c.id}>
                          <td className="py-3 px-3 font-semibold">{c.fullName}</td>
                          <td className="py-3 px-3">
                            <div>{c.email}</div>
                            <div className="text-[#6B6257]">{c.phone}</div>
                          </td>
                          <td className="py-3 px-3">
                            <span className={c.emailVerified ? 'text-[#15803D] font-semibold' : 'text-[#B45309]'}>
                              {c.emailVerified ? 'Verified' : 'Pending'}
                            </span>
                          </td>
                          <td className="py-3 px-3 text-right tabular-nums">
                            {c.completedOrConfirmedBookings} / {c.totalBookings}
                          </td>
                          <td className="py-3 px-3 text-right tabular-nums text-[#15803D]">
                            &#8377;{c.totalCouponSavings.toLocaleString('en-IN')}
                          </td>
                          <td className="py-3 px-3 text-right tabular-nums font-semibold">
                            &#8377;{c.totalSpent.toLocaleString('en-IN')}
                          </td>
                          <td className="py-3 px-3 tabular-nums text-[#6B6257]">
                            {c.lastBookingAt ? c.lastBookingAt.slice(0, 10) : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* 6. COUPONS & DISCOUNTS */}
          {tab === 'coupons' && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                {[
                  { label: 'Total Coupons', val: couponSummary.totalCoupons },
                  { label: 'Active Coupons', val: couponSummary.activeCoupons },
                  { label: 'Verified Redemptions', val: couponSummary.totalRedemptions },
                  {
                    label: 'Total Discount Given',
                    val: `₹${couponSummary.totalDiscountGiven.toLocaleString('en-IN')}`,
                  },
                ].map((k) => (
                  <div key={k.label} className="bg-[#FFFFFF] border border-[#E6E0D6] p-4">
                    <span className="text-xs text-[#6B6257] block">{k.label}</span>
                    <span className="text-2xl font-semibold tabular-nums text-[#141210] mt-1 block">
                      {k.val}
                    </span>
                  </div>
                ))}
              </div>

              <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <p className="text-[11px] tracking-[0.16em] text-[#7D5B30] font-semibold mb-1">
                      PROMOTIONS ENGINE
                    </p>
                    <h2 className="font-display text-2xl font-medium">Coupons &amp; Discount Offers</h2>
                    <p className="text-xs text-[#6B6257]">
                      Manage promotional codes, validity periods, category rules, and redemption analytics
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => openCouponModal(null)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#9A7240] hover:bg-[#825E32] text-[#FAF8F5] cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    CREATE COUPON
                  </button>
                </div>

                {coupons.length === 0 ? (
                  <div className="py-10 text-center text-sm text-[#5C554C]">
                    No promotional coupons created yet. Click <strong>CREATE COUPON</strong> to launch your first offer.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#FAF8F5] border-b border-[#E6E0D6] text-[#5C554C]">
                        <tr>
                          <th className="py-3 px-3">Code &amp; Offer</th>
                          <th className="py-3 px-3">Discount Rule</th>
                          <th className="py-3 px-3">Validity Window</th>
                          <th className="py-3 px-3">Categories</th>
                          <th className="py-3 px-3 text-right">Usage &amp; Given</th>
                          <th className="py-3 px-3">Status</th>
                          <th className="py-3 px-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EFEAE1]">
                        {coupons.map((c) => (
                          <tr key={c.id}>
                            <td className="py-3 px-3">
                              <div className="font-mono font-bold text-[#141210]">{c.couponCode}</div>
                              <div className="text-[#5C554C] max-w-[220px]">{c.description}</div>
                            </td>
                            <td className="py-3 px-3 tabular-nums">
                              <div className="font-semibold">
                                {c.discountType === 'PERCENTAGE'
                                  ? `${c.discountValue}% OFF`
                                  : `₹${c.discountValue.toLocaleString('en-IN')} OFF`}
                                {c.discountType === 'PERCENTAGE' && c.maxDiscount != null && (
                                  <span className="font-normal text-[#6B6257]">
                                    {' '}
                                    (Max &#8377;{c.maxDiscount.toLocaleString('en-IN')})
                                  </span>
                                )}
                              </div>
                              <div className="text-[#6B6257]">
                                Min: &#8377;{c.minimumBookingAmount.toLocaleString('en-IN')} &middot; {c.usagePerCustomer}/guest
                              </div>
                            </td>
                            <td className="py-3 px-3 tabular-nums">
                              <div>{c.startDate}</div>
                              <div className="text-[#6B6257]">to {c.expiryDate}</div>
                            </td>
                            <td className="py-3 px-3">
                              {c.applicableRoomCategories.length === 0 ? (
                                <span>All Suites</span>
                              ) : (
                                <span>
                                  {c.applicableRoomCategories
                                    .map((id) => categoryNameMap.get(id) || id)
                                    .join(', ')}
                                </span>
                              )}
                            </td>
                            <td className="py-3 px-3 text-right tabular-nums">
                              <div className="font-semibold">
                                {c.currentUsage} / {c.usageLimit ?? '∞'}
                              </div>
                              <div className="text-[#15803D]">
                                &#8377;{c.totalDiscountGiven.toLocaleString('en-IN')} saved
                              </div>
                            </td>
                            <td className="py-3 px-3">
                              <span
                                className={`font-semibold ${
                                  c.status === 'ACTIVE'
                                    ? 'text-[#15803D]'
                                    : c.status === 'ARCHIVED'
                                      ? 'text-[#6B6257]'
                                      : 'text-[#B45309]'
                                }`}
                              >
                                {c.status}
                              </span>
                            </td>
                            <td className="py-3 px-3 text-right space-x-1.5 whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => setRedemptionModalCoupon(c)}
                                className="px-2.5 py-1 border border-[#D8D0C4] hover:border-[#141210] font-semibold cursor-pointer"
                              >
                                Report ({c.redemptions.length})
                              </button>
                              <button
                                type="button"
                                onClick={() => openCouponModal(c)}
                                className="px-2.5 py-1 border border-[#D8D0C4] hover:border-[#141210] font-semibold cursor-pointer"
                              >
                                Edit
                              </button>
                              {c.status !== 'ARCHIVED' && (
                                <button
                                  type="button"
                                  onClick={() => handleToggleCouponStatus(c)}
                                  className={`px-2.5 py-1 font-semibold cursor-pointer ${
                                    c.status === 'ACTIVE'
                                      ? 'border border-[#FECACA] text-[#991B1B]'
                                      : 'bg-[#15803D] text-white'
                                  }`}
                                >
                                  {c.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteCoupon(c)}
                                className="px-2 py-1 border border-[#FECACA] text-[#991B1B] hover:bg-[#FEF2F2] cursor-pointer"
                                aria-label={`Delete ${c.couponCode}`}
                              >
                                <Trash2 className="w-3.5 h-3.5 inline" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 7. REVENUE & PAYMENTS */}
          {tab === 'payments' && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                {[
                  {
                    label: 'Gross Collected',
                    val: `₹${paymentSummary.grossCollected.toLocaleString('en-IN')}`,
                  },
                  {
                    label: 'Total Refunded',
                    val: `₹${paymentSummary.totalRefunded.toLocaleString('en-IN')}`,
                  },
                  { label: 'Net Revenue', val: `₹${paymentSummary.netRevenue.toLocaleString('en-IN')}` },
                  {
                    label: 'Coupon Discounts Given',
                    val: `₹${paymentSummary.totalDiscountsGiven.toLocaleString('en-IN')}`,
                  },
                ].map((k) => (
                  <div key={k.label} className="bg-[#FFFFFF] border border-[#E6E0D6] p-4">
                    <span className="text-xs text-[#6B6257] block">{k.label}</span>
                    <span className="text-2xl font-semibold tabular-nums text-[#141210] mt-1 block">
                      {k.val}
                    </span>
                  </div>
                ))}
              </div>

              <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-6">
                <h2 className="font-display text-2xl font-medium mb-4">Payment Transactions Ledger</h2>
                {payments.length === 0 ? (
                  <p className="text-xs text-[#6B6257] py-6 text-center">No payment transactions recorded yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#FAF8F5] border-b border-[#E6E0D6] text-[#5C554C]">
                        <tr>
                          <th className="py-3 px-3">Date</th>
                          <th className="py-3 px-3">Booking</th>
                          <th className="py-3 px-3">Guest</th>
                          <th className="py-3 px-3">Method &amp; Gateway</th>
                          <th className="py-3 px-3">Coupon</th>
                          <th className="py-3 px-3 text-right">Amount</th>
                          <th className="py-3 px-3">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EFEAE1]">
                        {payments.map((p) => (
                          <tr key={p.id}>
                            <td className="py-3 px-3 tabular-nums text-[#6B6257]">
                              {p.createdAt.slice(0, 16).replace('T', ' ')}
                            </td>
                            <td className="py-3 px-3">
                              <div className="font-mono font-semibold">{p.bookingCode}</div>
                              <div className="text-[#6B6257]">{p.categoryName}</div>
                            </td>
                            <td className="py-3 px-3">
                              <div>{p.guestName}</div>
                              <div className="text-[#6B6257]">{p.guestEmail}</div>
                            </td>
                            <td className="py-3 px-3">
                              <div className="font-medium">{p.method}</div>
                              <div className="font-mono text-[11px] text-[#6B6257]">
                                {p.gatewayPaymentId || p.gatewayOrderId}
                              </div>
                            </td>
                            <td className="py-3 px-3 tabular-nums">
                              {p.couponCode ? (
                                <span className="text-[#15803D] font-mono">
                                  {p.couponCode} (-&#8377;{p.discountAmount.toLocaleString('en-IN')})
                                </span>
                              ) : (
                                '—'
                              )}
                            </td>
                            <td className="py-3 px-3 text-right tabular-nums font-semibold">
                              &#8377;{p.amount.toLocaleString('en-IN')}
                            </td>
                            <td className="py-3 px-3">
                              <span
                                className={`font-semibold ${
                                  p.status === 'Paid'
                                    ? 'text-[#15803D]'
                                    : p.status === 'Failed'
                                      ? 'text-[#B91C1C]'
                                      : 'text-[#B45309]'
                                }`}
                              >
                                {p.status}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 7B. REFUNDS & CANCELLATIONS */}
          {tab === 'refunds' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-4">
                  <span className="text-xs text-[#6B6257]">Cancelled / Refunded Records</span>
                  <div className="text-2xl font-semibold tabular-nums mt-1">{refundsList.length}</div>
                </div>
                <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-4">
                  <span className="text-xs text-[#6B6257]">Total Refunded Amount</span>
                  <div className="text-2xl font-semibold tabular-nums mt-1 text-[#991B1B]">
                    &#8377;
                    {refundsList
                      .reduce((acc, r) => acc + Number(r.refundAmount || 0), 0)
                      .toLocaleString('en-IN')}
                  </div>
                </div>
                <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-4">
                  <span className="text-xs text-[#6B6257]">Completed Refunds</span>
                  <div className="text-2xl font-semibold tabular-nums mt-1 text-[#15803D]">
                    {refundsList.filter((r) => r.refundStatus === 'Completed' || r.refundStatus === 'Processed').length}
                  </div>
                </div>
              </div>

              <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-6 space-y-4">
                <h2 className="font-display text-2xl font-medium">Cancellations &amp; Refund Tracking</h2>
                {refundsList.length === 0 ? (
                  <p className="text-xs text-[#6B6257] py-6 text-center">
                    No booking cancellations or refunds recorded yet.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#FAF8F5] border-b border-[#E6E0D6] text-[#5C554C]">
                        <tr>
                          <th className="py-3 px-3">Booking</th>
                          <th className="py-3 px-3">Guest &amp; Suite</th>
                          <th className="py-3 px-3">Reason</th>
                          <th className="py-3 px-3 text-right">Paid / Refund</th>
                          <th className="py-3 px-3">Refund Status &amp; Ref</th>
                          <th className="py-3 px-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EFEAE1]">
                        {refundsList.map((r) => (
                          <tr key={r.id}>
                            <td className="py-3 px-3">
                              <div className="font-mono font-semibold">{r.bookingCode}</div>
                              <div className="text-[11px] text-[#6B6257]">{r.cancelledAt?.slice(0, 10) || r.createdAt.slice(0, 10)}</div>
                            </td>
                            <td className="py-3 px-3">
                              <div className="font-medium">{r.guestName}</div>
                              <div className="text-[#6B6257]">
                                {r.categoryName} ({r.checkInDate})
                              </div>
                            </td>
                            <td className="py-3 px-3 max-w-[200px] text-[#5C554C]">
                              {r.cancellationReason || '—'}
                            </td>
                            <td className="py-3 px-3 text-right tabular-nums">
                              <div>Paid: &#8377;{r.totalAmount.toLocaleString('en-IN')}</div>
                              <div className="font-semibold text-[#15803D]">
                                Refund: &#8377;{Number(r.refundAmount || 0).toLocaleString('en-IN')}
                              </div>
                            </td>
                            <td className="py-3 px-3">
                              <div className="font-semibold">{r.refundStatus || 'Pending'}</div>
                              <div className="font-mono text-[11px] text-[#6B6257]">
                                {r.refundReference || '—'}
                              </div>
                            </td>
                            <td className="py-3 px-3 text-right space-x-1.5 whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() =>
                                  void downloadFile(
                                    `/api/admin/bookings/${r.id}/invoice/pdf`,
                                    `${r.invoiceNumber || r.bookingCode}-invoice.pdf`
                                  )
                                }
                                className="px-2.5 py-1 border border-[#D8D0C4] hover:border-[#141210] font-semibold cursor-pointer"
                              >
                                Invoice PDF
                              </button>
                              {r.bookingStatus !== 'Cancelled' && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setConfirmRefundBooking(r);
                                    setRefundReasonInput(r.cancellationReason || 'Admin initiated refund');
                                  }}
                                  className="px-2.5 py-1 border border-[#FECACA] text-[#991B1B] font-semibold cursor-pointer"
                                >
                                  Process Refund
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 7C. MAINTENANCE & HOUSEKEEPING */}
          {tab === 'maintenance' && (
            <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-6 space-y-5">
              <div>
                <h2 className="font-display text-2xl font-medium">Maintenance Tickets &amp; Room Readiness</h2>
                <p className="text-xs text-[#6B6257]">
                  Assign technicians, record resolution notes, and automatically restore rooms once open tickets close
                </p>
              </div>
              {maintenanceList.length === 0 ? (
                <p className="text-xs text-[#6B6257] py-8 text-center">No maintenance tickets logged.</p>
              ) : (
                <div className="space-y-4">
                  {maintenanceList.map((m) => {
                    const draft = maintDrafts[m.id] || {
                      status: m.status,
                      assignedTo: m.assignedTo || '',
                      resolutionNotes: m.resolutionNotes || '',
                    };
                    return (
                      <div key={m.id} className="border border-[#E6E0D6] bg-[#FAF8F5] p-4 space-y-3 text-xs">
                        <div className="flex flex-wrap justify-between items-start gap-3">
                          <div>
                            <div className="flex items-center gap-2 font-semibold text-sm text-[#141210]">
                              <span className="font-mono">Room {m.roomNumber}</span>
                              <span>&middot; {m.categoryName}</span>
                              <span className="text-xs font-normal text-[#7D5B30]">({m.issueCategory})</span>
                            </div>
                            <p className="text-[#4A433B] mt-1">{m.description}</p>
                            <p className="text-[11px] text-[#6B6257] mt-1">
                              Reported by {m.reportedByName} &middot; Priority: <strong>{m.priority}</strong> &middot;{' '}
                              {m.createdAt.slice(0, 16).replace('T', ' ')}
                            </p>
                          </div>
                          <span
                            className={`px-2.5 py-1 border font-semibold ${
                              m.status === 'Completed'
                                ? 'border-[#BBF7D0] bg-[#F0FDF4] text-[#15803D]'
                                : 'border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]'
                            }`}
                          >
                            {m.status}
                          </span>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-2 border-t border-[#E6E0D6]">
                          <select
                            value={draft.status}
                            onChange={(e) =>
                              setMaintDrafts((prev) => ({
                                ...prev,
                                [m.id]: { ...draft, status: e.target.value as MaintenanceRequestStatus },
                              }))
                            }
                            className="h-9 px-2.5 border border-[#D8D0C4] bg-[#FFFFFF] text-xs"
                          >
                            <option value="Reported">Reported</option>
                            <option value="Assigned">Assigned</option>
                            <option value="In Progress">In Progress</option>
                            <option value="Completed">Completed</option>
                          </select>
                          <input
                            type="text"
                            placeholder="Assign technician..."
                            value={draft.assignedTo}
                            onChange={(e) =>
                              setMaintDrafts((prev) => ({
                                ...prev,
                                [m.id]: { ...draft, assignedTo: e.target.value },
                              }))
                            }
                            className="h-9 px-2.5 border border-[#D8D0C4] bg-[#FFFFFF] text-xs"
                          />
                          <input
                            type="text"
                            placeholder="Resolution notes..."
                            value={draft.resolutionNotes}
                            onChange={(e) =>
                              setMaintDrafts((prev) => ({
                                ...prev,
                                [m.id]: { ...draft, resolutionNotes: e.target.value },
                              }))
                            }
                            className="h-9 px-2.5 border border-[#D8D0C4] bg-[#FFFFFF] text-xs"
                          />
                          <button
                            type="button"
                            onClick={() => void handleUpdateMaintenance(m)}
                            className="h-9 px-4 bg-[#141210] text-[#FAF8F5] font-semibold cursor-pointer"
                          >
                            Update Ticket
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* 7D. CUSTOMER SUPPORT */}
          {tab === 'support' && (
            <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-6 space-y-5">
              <div>
                <h2 className="font-display text-2xl font-medium">Escalated &amp; General Support Tickets</h2>
                <p className="text-xs text-[#6B6257]">
                  Respond directly to guest inquiries as Hotel Management and update resolution status
                </p>
              </div>
              {supportTickets.length === 0 ? (
                <p className="text-xs text-[#6B6257] py-8 text-center">No customer support tickets yet.</p>
              ) : (
                <div className="space-y-5">
                  {supportTickets.map((t) => {
                    const replyDraft = ticketReplies[t.id] || { message: '', status: t.status };
                    return (
                      <div key={t.id} className="border border-[#E6E0D6] bg-[#FAF8F5] p-5 space-y-4 text-xs">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono font-bold text-[#141210]">{t.ticketCode}</span>
                              {t.bookingCode && (
                                <span className="font-mono text-[#7D5B30]">&middot; {t.bookingCode}</span>
                              )}
                              <span className="text-[#6B6257]">&middot; {t.category}</span>
                              <span className="font-semibold text-[#B45309]">&middot; {t.priority}</span>
                            </div>
                            <h3 className="font-semibold text-sm text-[#141210] mt-1">{t.subject}</h3>
                            <p className="text-[#6B6257]">
                              {t.customerName} ({t.customerEmail})
                            </p>
                          </div>
                          <select
                            value={t.status}
                            onChange={(e) =>
                              void handleUpdateSupportStatus(t, e.target.value as SupportTicketStatus)
                            }
                            className="h-9 px-3 border border-[#D8D0C4] bg-[#FFFFFF] text-xs font-semibold"
                          >
                            <option value="Open">Open</option>
                            <option value="In Progress">In Progress</option>
                            <option value="Waiting for Customer">Waiting for Customer</option>
                            <option value="Resolved">Resolved</option>
                            <option value="Closed">Closed</option>
                          </select>
                        </div>

                        <div className="space-y-2 max-h-56 overflow-y-auto bg-[#FFFFFF] border border-[#EFEAE1] p-3">
                          {t.messages.map((msg) => (
                            <div key={msg.id} className="border-b border-[#EFEAE1] last:border-b-0 pb-2 last:pb-0">
                              <div className="flex justify-between text-[11px] text-[#6B6257]">
                                <span className="font-semibold text-[#141210]">
                                  {msg.senderName} ({msg.senderRole})
                                </span>
                                <span className="tabular-nums">
                                  {msg.createdAt.slice(0, 16).replace('T', ' ')}
                                </span>
                              </div>
                              <p className="text-xs text-[#3D3730] mt-1 whitespace-pre-wrap">{msg.message}</p>
                            </div>
                          ))}
                        </div>

                        <div className="flex flex-col sm:flex-row gap-2">
                          <input
                            type="text"
                            placeholder="Write official Hotel Management response..."
                            value={replyDraft.message}
                            onChange={(e) =>
                              setTicketReplies((prev) => ({
                                ...prev,
                                [t.id]: { ...replyDraft, message: e.target.value },
                              }))
                            }
                            className="flex-1 h-10 px-3 border border-[#D8D0C4] bg-[#FFFFFF] text-xs"
                          />
                          <button
                            type="button"
                            onClick={() => void handleReplySupportTicket(t)}
                            className="h-10 px-5 bg-[#9A7240] hover:bg-[#825E32] text-[#FAF8F5] font-semibold cursor-pointer"
                          >
                            Send Reply
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* 8. REVIEWS MANAGEMENT */}
          {tab === 'reviews' && (
            <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-6 space-y-5">
              <div>
                <h2 className="font-display text-2xl font-medium">Verified Guest Reviews &amp; Moderation</h2>
                <p className="text-xs text-[#6B6257]">
                  Approve or hide reviews, inspect guest stay photography, and publish official management responses
                </p>
              </div>
              {reviews.length === 0 ? (
                <p className="text-xs text-[#6B6257] py-8 text-center">No guest reviews submitted yet.</p>
              ) : (
                <div className="divide-y divide-[#EFEAE1]">
                  {reviews.map((r) => (
                    <div key={r.id} className="py-5 space-y-3">
                      <div className="flex flex-wrap items-start justify-between gap-4">
                        <div className="space-y-1.5 max-w-2xl">
                          <div className="flex flex-wrap items-center gap-3 text-xs text-[#6B6257]">
                            <span className="font-mono font-semibold text-[#141210]">{r.bookingCode}</span>
                            <span>&middot; {r.categoryName}</span>
                            <span>&middot; {r.rating} / 5 Stars</span>
                            <span>&middot; {r.createdAt.slice(0, 10)}</span>
                            <span
                              className={`font-semibold ${
                                r.moderationStatus === 'Hidden' ? 'text-[#B45309]' : 'text-[#15803D]'
                              }`}
                            >
                              &middot; {r.moderationStatus || 'Approved'}
                            </span>
                          </div>
                          <h3 className="font-semibold text-sm text-[#141210]">{r.title}</h3>
                          <p className="text-sm text-[#4A433B]">{r.comment}</p>
                          {r.photoUrls && r.photoUrls.length > 0 && (
                            <div className="flex flex-wrap gap-2 pt-1">
                              {r.photoUrls.map((url, idx) => (
                                <img
                                  key={idx}
                                  src={url}
                                  alt={`Guest photo ${idx + 1}`}
                                  className="w-16 h-16 object-cover border border-[#E6E0D6]"
                                />
                              ))}
                            </div>
                          )}
                          <p className="text-xs text-[#6B6257]">
                            By {r.customerName} ({r.customerEmail})
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void handleToggleReviewModeration(r)}
                            className="px-3 py-1.5 text-xs font-semibold border border-[#D8D0C4] hover:border-[#141210] cursor-pointer"
                          >
                            {r.moderationStatus === 'Hidden' ? 'Approve Display' : 'Hide Review'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteReview(r)}
                            className="px-3 py-1.5 text-xs font-semibold border border-[#FECACA] text-[#991B1B] hover:bg-[#FEF2F2] cursor-pointer"
                          >
                            Remove Review
                          </button>
                        </div>
                      </div>

                      <div className="bg-[#FAF8F5] border border-[#E6E0D6] p-3 flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          placeholder="Write or update official Management Response..."
                          value={reviewResponses[r.id] ?? ''}
                          onChange={(e) =>
                            setReviewResponses((prev) => ({ ...prev, [r.id]: e.target.value }))
                          }
                          className="flex-1 h-9 px-3 border border-[#D8D0C4] bg-[#FFFFFF] text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => void handleSaveReviewResponse(r)}
                          className="h-9 px-4 bg-[#141210] text-[#FAF8F5] text-xs font-semibold cursor-pointer whitespace-nowrap"
                        >
                          {r.adminResponse ? 'Update Response' : 'Publish Response'}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 8B. REPORTS & DOWNLOADS */}
          {tab === 'reports' && (
            <div className="space-y-6">
              <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-5 flex flex-wrap items-end justify-between gap-4">
                <div>
                  <h2 className="font-display text-2xl font-medium">Executive Reports &amp; Exports</h2>
                  <p className="text-xs text-[#6B6257]">
                    Generate live PDF and multi-column Excel (.xlsx) reports directly from transactional database records
                  </p>
                </div>
                <div className="flex flex-wrap items-end gap-2">
                  <div>
                    <label className="block text-[10px] font-semibold text-[#5C554C] mb-1">
                      Start Date (opt.)
                    </label>
                    <input
                      type="date"
                      value={reportStartDate}
                      onChange={(e) => setReportStartDate(e.target.value)}
                      className="h-9 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-xs tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-[#5C554C] mb-1">
                      End Date (opt.)
                    </label>
                    <input
                      type="date"
                      value={reportEndDate}
                      onChange={(e) => setReportEndDate(e.target.value)}
                      className="h-9 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-xs tabular-nums"
                    />
                  </div>
                  {(reportStartDate || reportEndDate) && (
                    <button
                      type="button"
                      onClick={() => {
                        setReportStartDate('');
                        setReportEndDate('');
                      }}
                      className="h-9 px-3 border border-[#D8D0C4] text-xs font-semibold cursor-pointer"
                    >
                      Clear Dates
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                {[
                  {
                    type: 'bookings',
                    title: 'Bookings Report',
                    desc: 'Guest stays, check-in/out windows, room counts, statuses, and final totals.',
                  },
                  {
                    type: 'customers',
                    title: 'Customers Report',
                    desc: 'Registered guest directory, verified status, stay count, and lifetime spend.',
                  },
                  {
                    type: 'revenue',
                    title: 'Revenue Report',
                    desc: 'Net revenue, taxes collected, coupon discounts, and refunds across bookings.',
                  },
                  {
                    type: 'occupancy',
                    title: 'Room Occupancy Report',
                    desc: 'Physical units, category allocations, current occupancy, and maintenance status.',
                  },
                  {
                    type: 'payments',
                    title: 'Payment Transactions Report',
                    desc: 'Gateway references, payment methods, verification statuses, and settlements.',
                  },
                  {
                    type: 'coupons',
                    title: 'Coupon Usage Report',
                    desc: 'Promo redemptions, caps, active status, and verified discount savings.',
                  },
                  {
                    type: 'staff-activity',
                    title: 'Staff Activity Report',
                    desc: 'Operational audit actions by staff accounts including check-ins and QR checks.',
                  },
                  {
                    type: 'maintenance',
                    title: 'Maintenance Report',
                    desc: 'Logged room issues, priorities, technician assignments, and completion states.',
                  },
                ].map((rep) => (
                  <div
                    key={rep.type}
                    className="bg-[#FFFFFF] border border-[#E6E0D6] p-5 flex flex-col justify-between gap-4"
                  >
                    <div>
                      <h3 className="font-display text-xl font-medium text-[#141210]">{rep.title}</h3>
                      <p className="text-xs text-[#5C554C] mt-1 leading-relaxed">{rep.desc}</p>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={downloadingReport === `${rep.type}:pdf`}
                        onClick={() => void handleDownloadReport(rep.type, 'pdf')}
                        className="inline-flex items-center justify-center gap-1.5 h-9 border border-[#141210] text-xs font-semibold hover:bg-[#141210] hover:text-[#FAF8F5] transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        PDF
                      </button>
                      <button
                        type="button"
                        disabled={downloadingReport === `${rep.type}:excel`}
                        onClick={() => void handleDownloadReport(rep.type, 'excel')}
                        className="inline-flex items-center justify-center gap-1.5 h-9 bg-[#9A7240] hover:bg-[#825E32] text-[#FAF8F5] text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5" />
                        Excel
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 9. SECURITY & AUDIT LOGS */}
          {tab === 'security' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-4">
                  <span className="text-xs text-[#6B6257]">Failed Login Attempts</span>
                  <div className="text-2xl font-semibold tabular-nums mt-1 text-[#B91C1C]">
                    {securitySummary.failedLogins}
                  </div>
                </div>
                <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-4">
                  <span className="text-xs text-[#6B6257]">Unauthorized Access Blocked (401/403)</span>
                  <div className="text-2xl font-semibold tabular-nums mt-1 text-[#B45309]">
                    {securitySummary.unauthorizedAttempts}
                  </div>
                </div>
                <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-4">
                  <span className="text-xs text-[#6B6257]">Active Staff Accounts</span>
                  <div className="text-2xl font-semibold tabular-nums mt-1">
                    {securitySummary.activeStaffCount}
                  </div>
                </div>
              </div>

              <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="font-display text-2xl font-medium">Security &amp; Activity Audit Trail</h2>
                  <select
                    value={logOutcomeFilter}
                    onChange={(e) => setLogOutcomeFilter(e.target.value)}
                    className="h-9 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-xs"
                  >
                    <option value="">All Outcomes</option>
                    <option value="DENIED">Denied / Unauthorized</option>
                    <option value="FAILURE">Failed Logins / Payments</option>
                    <option value="SUCCESS">Successful Events</option>
                  </select>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#FAF8F5] border-b border-[#E6E0D6] text-[#5C554C]">
                      <tr>
                        <th className="py-2.5 px-3">Timestamp</th>
                        <th className="py-2.5 px-3">Actor &amp; Role</th>
                        <th className="py-2.5 px-3">Action</th>
                        <th className="py-2.5 px-3">Resource</th>
                        <th className="py-2.5 px-3">Outcome</th>
                        <th className="py-2.5 px-3">IP Address</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFEAE1]">
                      {securityLogs.map((log) => (
                        <tr key={log.id}>
                          <td className="py-2.5 px-3 tabular-nums text-[#6B6257]">
                            {log.createdAt.slice(0, 19).replace('T', ' ')}
                          </td>
                          <td className="py-2.5 px-3">
                            <span className="font-medium">{log.actorEmail || 'Anonymous'}</span>
                            {log.actorRole && (
                              <span className="text-[#6B6257]"> &middot; {log.actorRole}</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 font-mono">{log.action}</td>
                          <td className="py-2.5 px-3">
                            {log.resourceType} {log.resourceId ? `(${log.resourceId})` : ''}
                          </td>
                          <td className="py-2.5 px-3 font-semibold">
                            <span
                              className={
                                log.outcome === 'DENIED'
                                  ? 'text-[#B91C1C]'
                                  : log.outcome === 'FAILURE'
                                    ? 'text-[#B45309]'
                                    : 'text-[#15803D]'
                              }
                            >
                              {log.outcome}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 font-mono text-[#6B6257]">{log.ipAddress}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* 10. SETTINGS */}
          {tab === 'settings' && (
            <div className="space-y-6">
              {settings && (
                <form
                  onSubmit={handleSaveSettings}
                  className="bg-[#FFFFFF] border border-[#E6E0D6] p-6 space-y-5"
                >
                  <div>
                    <h2 className="font-display text-2xl font-medium">Property &amp; Policy Settings</h2>
                    <p className="text-xs text-[#6B6257]">
                      Configure property metadata, check-in/out timings, and guest concierge details
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold mb-1">Hotel Name</label>
                      <input
                        type="text"
                        required
                        value={settings.hotelName}
                        onChange={(e) => setSettings({ ...settings, hotelName: e.target.value })}
                        className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">Brand Tagline</label>
                      <input
                        type="text"
                        value={settings.tagline}
                        onChange={(e) => setSettings({ ...settings, tagline: e.target.value })}
                        className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">Contact Email</label>
                      <input
                        type="email"
                        required
                        value={settings.contactEmail}
                        onChange={(e) => setSettings({ ...settings, contactEmail: e.target.value })}
                        className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">Contact Phone</label>
                      <input
                        type="text"
                        required
                        value={settings.contactPhone}
                        onChange={(e) => setSettings({ ...settings, contactPhone: e.target.value })}
                        className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">Check-In Time</label>
                      <input
                        type="time"
                        value={settings.checkInTime}
                        onChange={(e) => setSettings({ ...settings, checkInTime: e.target.value })}
                        className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">Check-Out Time</label>
                      <input
                        type="time"
                        value={settings.checkOutTime}
                        onChange={(e) => setSettings({ ...settings, checkOutTime: e.target.value })}
                        className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">Legal Business Name (Invoices)</label>
                      <input
                        type="text"
                        required
                        value={settings.businessName}
                        onChange={(e) => setSettings({ ...settings, businessName: e.target.value })}
                        className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">
                        Registered GSTIN <span className="font-normal text-[#6B6257]">(optional)</span>
                      </label>
                      <input
                        type="text"
                        value={settings.businessGstin}
                        onChange={(e) =>
                          setSettings({ ...settings, businessGstin: e.target.value.toUpperCase() })
                        }
                        placeholder="Optional — Enter registered GSTIN"
                        className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm font-mono uppercase"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 border-t border-[#EFEAE1] pt-4">
                    <div>
                      <label className="block text-xs font-semibold mb-1">Full Refund Window (Hours)</label>
                      <input
                        type="number"
                        min={0}
                        value={settings.cancellationFullRefundHours}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            cancellationFullRefundHours: Number(e.target.value),
                          })
                        }
                        className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">Partial Refund Window (Hours)</label>
                      <input
                        type="number"
                        min={0}
                        value={settings.cancellationPartialRefundHours}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            cancellationPartialRefundHours: Number(e.target.value),
                          })
                        }
                        className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">Partial Refund (%)</label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={settings.cancellationPartialRefundPercent}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            cancellationPartialRefundPercent: Number(e.target.value),
                          })
                        }
                        className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm tabular-nums"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold mb-1">Property Address</label>
                    <input
                      type="text"
                      value={settings.address}
                      onChange={(e) => setSettings({ ...settings, address: e.target.value })}
                      className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold mb-1">Cancellation Policy Summary</label>
                    <textarea
                      rows={2}
                      value={settings.cancellationPolicy}
                      onChange={(e) => setSettings({ ...settings, cancellationPolicy: e.target.value })}
                      className="w-full p-2.5 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
                    />
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={savingSettings}
                      className="px-5 py-2.5 text-xs font-semibold bg-[#141210] text-[#FAF8F5] cursor-pointer disabled:opacity-60"
                    >
                      {savingSettings ? 'Saving...' : 'Save Settings'}
                    </button>
                  </div>
                </form>
              )}

              {analytics && (
                <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-6">
                  <h2 className="font-display text-2xl font-medium mb-4">
                    Gateway &amp; AWS Deployment Architecture
                  </h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
                    {[
                      {
                        name: 'Razorpay Gateway',
                        ready: analytics.integrations.status.razorpayConfigured,
                        desc: analytics.integrations.status.razorpayConfigured
                          ? 'Live / Test Razorpay API & Checkout active'
                          : 'Running server-signed Sandbox Verification Mode (set RAZORPAY_KEY_ID & RAZORPAY_KEY_SECRET)',
                      },
                      {
                        name: 'Amazon SES Email',
                        ready: analytics.integrations.status.sesConfigured,
                        desc: analytics.integrations.status.sesConfigured
                          ? 'Sending transactional emails via Amazon SES v2'
                          : 'Recording rendered emails in local outbox (set AWS credentials & SES_FROM_EMAIL)',
                      },
                      {
                        name: 'Amazon S3 Media',
                        ready: analytics.integrations.status.s3Configured,
                        desc: analytics.integrations.status.s3Configured
                          ? 'Uploading suite images to Amazon S3'
                          : 'Storing uploads locally under /uploads (set S3_BUCKET_NAME)',
                      },
                      {
                        name: 'Amazon DynamoDB',
                        ready: analytics.integrations.status.dynamodbConfigured,
                        desc: analytics.integrations.status.dynamodbConfigured
                          ? 'DynamoDB mode active'
                          : 'Local ACID SQLite active; DynamoDB adapter ready in server/adapters/aws/',
                      },
                      {
                        name: 'AWS Cognito RBAC',
                        ready: analytics.integrations.status.cognitoConfigured,
                        desc: analytics.integrations.status.cognitoConfigured
                          ? 'Cognito User Pool configured'
                          : 'Local scrypt + HMAC auth active; Cognito adapter ready for AWS deploy',
                      },
                    ].map((svc) => (
                      <div key={svc.name} className="border border-[#E6E0D6] p-4 bg-[#FAF8F5]">
                        <div className="flex justify-between items-center mb-1.5">
                          <strong className="text-sm text-[#141210]">{svc.name}</strong>
                          <span
                            className={
                              svc.ready ? 'text-[#15803D] font-semibold' : 'text-[#B45309] font-semibold'
                            }
                          >
                            {svc.ready ? 'Connected' : 'Local Mode'}
                          </span>
                        </div>
                        <p className="text-[#5C554C] leading-relaxed">{svc.desc}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-6">
                <h2 className="font-display text-2xl font-medium mb-4">Outbound Email Ledger</h2>
                {emailLogs.length === 0 ? (
                  <p className="text-xs text-[#6B6257]">No outbound emails dispatched yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#FAF8F5] border-b border-[#E6E0D6] text-[#5C554C]">
                        <tr>
                          <th className="py-2.5 px-3">Timestamp</th>
                          <th className="py-2.5 px-3">Recipient</th>
                          <th className="py-2.5 px-3">Type</th>
                          <th className="py-2.5 px-3">Subject</th>
                          <th className="py-2.5 px-3">Provider / Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EFEAE1]">
                        {emailLogs.map((e) => (
                          <tr key={e.id}>
                            <td className="py-2.5 px-3 tabular-nums text-[#6B6257]">
                              {e.createdAt.slice(0, 16).replace('T', ' ')}
                            </td>
                            <td className="py-2.5 px-3">{e.recipientEmail}</td>
                            <td className="py-2.5 px-3 font-mono">{e.emailType}</td>
                            <td className="py-2.5 px-3">{e.subject}</td>
                            <td className="py-2.5 px-3">
                              {e.deliveryProvider} &middot; <strong>{e.deliveryStatus}</strong>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ==================== MODALS ==================== */}

      {/* CREATE STAFF ACCESS Modal */}
      {showStaffModal && (
        <div className="fixed inset-0 z-50 bg-[#141210]/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateStaff}
            className="bg-[#FFFFFF] border border-[#E6E0D6] max-w-md w-full p-6 space-y-4"
          >
            <div className="flex justify-between items-center border-b border-[#EFEAE1] pb-3">
              <h3 className="font-display text-2xl">CREATE STAFF ACCESS</h3>
              <button type="button" onClick={() => setShowStaffModal(false)} className="cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-[#5C554C]">
              Set the staff member&rsquo;s email and password directly. They can sign in immediately at the Staff Login portal without any forced password reset.
            </p>
            <div>
              <label className="block text-xs font-semibold mb-1">Staff Full Name</label>
              <input
                type="text"
                required
                value={staffName}
                onChange={(e) => setStaffName(e.target.value)}
                className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Staff Email Address</label>
              <input
                type="email"
                required
                value={staffEmail}
                onChange={(e) => setStaffEmail(e.target.value)}
                className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">
                Staff Password (min 8 characters)
              </label>
              <input
                type="password"
                required
                minLength={8}
                value={staffPassword}
                onChange={(e) => setStaffPassword(e.target.value)}
                placeholder="Enter staff login password"
                className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Designation</label>
                <input
                  type="text"
                  required
                  value={staffDesignation}
                  onChange={(e) => setStaffDesignation(e.target.value)}
                  className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">
                  Phone <span className="font-normal text-[#6B6257]">(optional)</span>
                </label>
                <input
                  type="tel"
                  value={staffPhone}
                  onChange={(e) => setStaffPhone(e.target.value)}
                  placeholder="+91 98..."
                  className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
                />
              </div>
            </div>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowStaffModal(false)}
                className="px-4 py-2 text-xs font-semibold border border-[#D8D0C4] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-5 py-2 text-xs font-semibold bg-[#9A7240] text-[#FAF8F5] cursor-pointer"
              >
                Create Staff Account
              </button>
            </div>
          </form>
        </div>
      )}

      {/* EDIT STAFF DETAILS Modal */}
      {editingStaff && (
        <div className="fixed inset-0 z-50 bg-[#141210]/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleUpdateStaff}
            className="bg-[#FFFFFF] border border-[#E6E0D6] max-w-md w-full p-6 space-y-4"
          >
            <div className="flex justify-between items-center border-b border-[#EFEAE1] pb-3">
              <h3 className="font-display text-2xl">Edit Staff Details</h3>
              <button type="button" onClick={() => setEditingStaff(null)} className="cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Staff Full Name</label>
              <input
                type="text"
                required
                value={editStaffName}
                onChange={(e) => setEditStaffName(e.target.value)}
                className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Staff Email Address</label>
              <input
                type="email"
                required
                value={editStaffEmail}
                onChange={(e) => setEditStaffEmail(e.target.value)}
                className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Staff Designation</label>
              <input
                type="text"
                required
                value={editStaffDesignation}
                onChange={(e) => setEditStaffDesignation(e.target.value)}
                className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">
                Contact Number <span className="font-normal text-[#6B6257]">(optional)</span>
              </label>
              <input
                type="tel"
                value={editStaffPhone}
                onChange={(e) => setEditStaffPhone(e.target.value)}
                className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
              />
            </div>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setEditingStaff(null)}
                className="px-4 py-2 text-xs font-semibold border border-[#D8D0C4] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-5 py-2 text-xs font-semibold bg-[#141210] text-[#FAF8F5] cursor-pointer"
              >
                Save Changes
              </button>
            </div>
          </form>
        </div>
      )}

      {/* CHANGE STAFF PASSWORD Modal */}
      {passwordStaff && (
        <div className="fixed inset-0 z-50 bg-[#141210]/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleChangeStaffPassword}
            className="bg-[#FFFFFF] border border-[#E6E0D6] max-w-md w-full p-6 space-y-4"
          >
            <div className="flex justify-between items-center border-b border-[#EFEAE1] pb-3">
              <h3 className="font-display text-2xl">Change Staff Password</h3>
              <button type="button" onClick={() => setPasswordStaff(null)} className="cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-[#5C554C]">
              Updating password for <strong>{passwordStaff.fullName}</strong> ({passwordStaff.email}). The new password takes effect immediately.
            </p>
            <div>
              <label className="block text-xs font-semibold mb-1">
                New Password (min 8 characters)
              </label>
              <input
                type="password"
                required
                minLength={8}
                value={newStaffPassword}
                onChange={(e) => setNewStaffPassword(e.target.value)}
                className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
              />
            </div>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setPasswordStaff(null)}
                className="px-4 py-2 text-xs font-semibold border border-[#D8D0C4] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-5 py-2 text-xs font-semibold bg-[#141210] text-[#FAF8F5] cursor-pointer"
              >
                Update Password
              </button>
            </div>
          </form>
        </div>
      )}

      {/* CONFIRM DELETE STAFF Modal */}
      {confirmDeleteStaff && (
        <div className="fixed inset-0 z-50 bg-[#141210]/60 flex items-center justify-center p-4">
          <div className="bg-[#FFFFFF] border border-[#E6E0D6] max-w-md w-full p-6 space-y-4">
            <h3 className="font-display text-2xl">Delete Staff Account</h3>
            <p className="text-sm text-[#5C554C]">
              Are you sure you want to permanently delete <strong>{confirmDeleteStaff.fullName}</strong> ({confirmDeleteStaff.email})? This revokes their access immediately.
            </p>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteStaff(null)}
                className="px-4 py-2 text-xs font-semibold border border-[#D8D0C4] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDeleteStaff}
                className="px-5 py-2 text-xs font-semibold bg-[#991B1B] text-[#FFFFFF] cursor-pointer"
              >
                Delete Permanently
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CREATE / EDIT COUPON Modal */}
      {showCouponModal && (
        <div className="fixed inset-0 z-50 bg-[#141210]/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveCoupon}
            className="bg-[#FFFFFF] border border-[#E6E0D6] max-w-lg w-full max-h-[92vh] overflow-y-auto p-6 space-y-4"
          >
            <div className="flex justify-between items-center border-b border-[#EFEAE1] pb-3">
              <h3 className="font-display text-2xl">
                {editingCoupon ? `Edit Coupon: ${editingCoupon.couponCode}` : 'CREATE COUPON'}
              </h3>
              <button type="button" onClick={() => setShowCouponModal(false)} className="cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Coupon Code</label>
                <input
                  type="text"
                  required
                  placeholder="BLISS10"
                  value={cpnCode}
                  onChange={(e) => setCpnCode(e.target.value.toUpperCase())}
                  className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm font-mono uppercase"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Status</label>
                <select
                  value={cpnStatus}
                  onChange={(e) => setCpnStatus(e.target.value === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE')}
                  className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
                >
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="INACTIVE">INACTIVE</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Description</label>
              <input
                type="text"
                required
                placeholder="10% off festive sanctuary stays"
                value={cpnDescription}
                onChange={(e) => setCpnDescription(e.target.value)}
                className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Discount Type</label>
                <select
                  value={cpnType}
                  onChange={(e) =>
                    setCpnType(e.target.value === 'FIXED' ? 'FIXED' : 'PERCENTAGE')
                  }
                  className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
                >
                  <option value="PERCENTAGE">Percentage (%)</option>
                  <option value="FIXED">Fixed Amount (&#8377;)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">
                  {cpnType === 'PERCENTAGE' ? 'Discount (%)' : 'Discount (INR)'}
                </label>
                <input
                  type="number"
                  required
                  min={1}
                  max={cpnType === 'PERCENTAGE' ? 100 : undefined}
                  value={cpnValue}
                  onChange={(e) => setCpnValue(e.target.value)}
                  className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">
                  {cpnType === 'PERCENTAGE' ? 'Max Cap (INR, opt.)' : 'Max Cap (N/A)'}
                </label>
                <input
                  type="number"
                  min={1}
                  disabled={cpnType === 'FIXED'}
                  placeholder={cpnType === 'PERCENTAGE' ? 'No cap' : '—'}
                  value={cpnType === 'FIXED' ? '' : cpnMaxDiscount}
                  onChange={(e) => setCpnMaxDiscount(e.target.value)}
                  className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm tabular-nums disabled:opacity-50"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Min Booking Subtotal</label>
                <input
                  type="number"
                  min={0}
                  value={cpnMinAmount}
                  onChange={(e) => setCpnMinAmount(e.target.value)}
                  className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Total Usage Limit</label>
                <input
                  type="number"
                  min={1}
                  placeholder="Unlimited"
                  value={cpnUsageLimit}
                  onChange={(e) => setCpnUsageLimit(e.target.value)}
                  className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Uses / Customer</label>
                <input
                  type="number"
                  min={1}
                  required
                  value={cpnUsagePerCustomer}
                  onChange={(e) => setCpnUsagePerCustomer(e.target.value)}
                  className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm tabular-nums"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Start Date</label>
                <input
                  type="date"
                  required
                  value={cpnStartDate}
                  onChange={(e) => setCpnStartDate(e.target.value)}
                  className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Expiry Date</label>
                <input
                  type="date"
                  required
                  value={cpnExpiryDate}
                  onChange={(e) => setCpnExpiryDate(e.target.value)}
                  className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm tabular-nums"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1.5">
                Applicable Room Categories{' '}
                <span className="font-normal text-[#6B6257]">(leave unchecked for all categories)</span>
              </label>
              <div className="grid grid-cols-2 gap-2 border border-[#E6E0D6] bg-[#FAF8F5] p-3 text-xs">
                {categories.map((cat) => {
                  const checked = cpnCategories.includes(cat.id);
                  return (
                    <label key={cat.id} className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setCpnCategories((prev) => [...prev, cat.id]);
                          } else {
                            setCpnCategories((prev) => prev.filter((id) => id !== cat.id));
                          }
                        }}
                      />
                      <span>{cat.name}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowCouponModal(false)}
                className="px-4 py-2 text-xs font-semibold border border-[#D8D0C4] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-5 py-2 text-xs font-semibold bg-[#9A7240] text-[#FAF8F5] cursor-pointer"
              >
                {editingCoupon ? 'Save Coupon Changes' : 'Create Coupon'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* COUPON REDEMPTION REPORT Modal */}
      {redemptionModalCoupon && (
        <div className="fixed inset-0 z-50 bg-[#141210]/60 flex items-center justify-center p-4">
          <div className="bg-[#FFFFFF] border border-[#E6E0D6] max-w-2xl w-full max-h-[85vh] overflow-y-auto p-6 space-y-4">
            <div className="flex justify-between items-center border-b border-[#EFEAE1] pb-3">
              <div>
                <h3 className="font-display text-2xl">
                  Redemptions for {redemptionModalCoupon.couponCode}
                </h3>
                <p className="text-xs text-[#6B6257]">
                  Total Verified Discount Given: &#8377;
                  {redemptionModalCoupon.totalDiscountGiven.toLocaleString('en-IN')} across{' '}
                  {redemptionModalCoupon.redeemedCount} booking(s)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRedemptionModalCoupon(null)}
                className="cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {redemptionModalCoupon.redemptions.length === 0 ? (
              <p className="text-xs text-[#6B6257] py-6 text-center">
                No customers have redeemed this coupon yet.
              </p>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="bg-[#FAF8F5] border-b border-[#E6E0D6] text-[#5C554C]">
                  <tr>
                    <th className="py-2.5 px-3">Customer</th>
                    <th className="py-2.5 px-3">Booking</th>
                    <th className="py-2.5 px-3 text-right">Discount</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3">Timestamp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFEAE1]">
                  {redemptionModalCoupon.redemptions.map((r) => (
                    <tr key={r.id}>
                      <td className="py-2.5 px-3">
                        <div className="font-medium">{r.customerName}</div>
                        <div className="text-[#6B6257]">{r.customerEmail}</div>
                      </td>
                      <td className="py-2.5 px-3 font-mono font-semibold">{r.bookingCode}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-[#15803D] font-semibold">
                        &#8377;{r.discountAmount.toLocaleString('en-IN')}
                      </td>
                      <td className="py-2.5 px-3 font-semibold">{r.redemptionStatus}</td>
                      <td className="py-2.5 px-3 tabular-nums text-[#6B6257]">
                        {r.redeemedAt.slice(0, 16).replace('T', ' ')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* CONFIRM DELETE / ARCHIVE COUPON Modal */}
      {confirmDeleteCoupon && (
        <div className="fixed inset-0 z-50 bg-[#141210]/60 flex items-center justify-center p-4">
          <div className="bg-[#FFFFFF] border border-[#E6E0D6] max-w-md w-full p-6 space-y-4">
            <h3 className="font-display text-2xl">
              {confirmDeleteCoupon.redemptions.length > 0 ? 'Archive Used Coupon' : 'Delete Coupon'}
            </h3>
            <p className="text-sm text-[#5C554C]">
              {confirmDeleteCoupon.redemptions.length > 0
                ? `Coupon ${confirmDeleteCoupon.couponCode} has ${confirmDeleteCoupon.redemptions.length} redemption record(s) tied to bookings. Archive it to disable future use while preserving financial history?`
                : `Permanently delete unused coupon ${confirmDeleteCoupon.couponCode}?`}
            </p>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteCoupon(null)}
                className="px-4 py-2 text-xs font-semibold border border-[#D8D0C4] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() =>
                  handleDeleteOrArchiveCoupon(confirmDeleteCoupon.redemptions.length > 0)
                }
                className="px-5 py-2 text-xs font-semibold bg-[#991B1B] text-[#FFFFFF] cursor-pointer"
              >
                {confirmDeleteCoupon.redemptions.length > 0 ? 'Archive Coupon' : 'Delete Coupon'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CONFIRM DELETE REVIEW Modal */}
      {confirmDeleteReview && (
        <div className="fixed inset-0 z-50 bg-[#141210]/60 flex items-center justify-center p-4">
          <div className="bg-[#FFFFFF] border border-[#E6E0D6] max-w-md w-full p-6 space-y-4">
            <h3 className="font-display text-2xl">Remove Guest Review</h3>
            <p className="text-sm text-[#5C554C]">
              Remove review &ldquo;{confirmDeleteReview.title}&rdquo; by {confirmDeleteReview.customerName}?
            </p>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteReview(null)}
                className="px-4 py-2 text-xs font-semibold border border-[#D8D0C4] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDeleteReview}
                className="px-5 py-2 text-xs font-semibold bg-[#991B1B] text-[#FFFFFF] cursor-pointer"
              >
                Remove Review
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Create/Edit Room Category Modal */}
      {showCatModal && (
        <div className="fixed inset-0 z-50 bg-[#141210]/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveCategory}
            className="bg-[#FFFFFF] border border-[#E6E0D6] max-w-lg w-full max-h-[90vh] overflow-y-auto p-6 space-y-4"
          >
            <div className="flex justify-between items-center border-b border-[#EFEAE1] pb-3">
              <h3 className="font-display text-2xl">
                {editingCat ? `Edit ${editingCat.name}` : 'New Room Category'}
              </h3>
              <button type="button" onClick={() => setShowCatModal(false)} className="cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Category Name</label>
                <input
                  type="text"
                  required
                  value={catName}
                  onChange={(e) => setCatName(e.target.value)}
                  className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Price Per Night (INR)</label>
                <input
                  type="number"
                  required
                  min={1000}
                  value={catPrice}
                  onChange={(e) => setCatPrice(Number(e.target.value))}
                  className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm tabular-nums"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Tagline</label>
              <input
                type="text"
                value={catTagline}
                onChange={(e) => setCatTagline(e.target.value)}
                className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Description</label>
              <textarea
                rows={3}
                required
                value={catDesc}
                onChange={(e) => setCatDesc(e.target.value)}
                className="w-full p-2.5 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
              />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Max Adults</label>
                <input
                  type="number"
                  min={1}
                  value={catMaxAdults}
                  onChange={(e) => setCatMaxAdults(Number(e.target.value))}
                  className="w-full h-10 px-2.5 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Max Children</label>
                <input
                  type="number"
                  min={0}
                  value={catMaxChildren}
                  onChange={(e) => setCatMaxChildren(Number(e.target.value))}
                  className="w-full h-10 px-2.5 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Size (sq ft)</label>
                <input
                  type="number"
                  min={150}
                  value={catSize}
                  onChange={(e) => setCatSize(Number(e.target.value))}
                  className="w-full h-10 px-2.5 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Bed Type</label>
                <input
                  type="text"
                  value={catBed}
                  onChange={(e) => setCatBed(e.target.value)}
                  className="w-full h-10 px-2.5 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">
                Facilities &amp; Amenities (comma-separated)
              </label>
              <input
                type="text"
                value={catAmenities}
                onChange={(e) => setCatAmenities(e.target.value)}
                className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Suite Photograph</label>
              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex items-center gap-1.5 px-3 py-2 border border-[#D8D0C4] bg-[#FAF8F5] text-xs font-semibold cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  {uploadingImg ? 'Uploading...' : 'Upload Photo (S3 / Local)'}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={handleUploadImage}
                    className="hidden"
                  />
                </label>
                <span className="text-[11px] text-[#6B6257] truncate max-w-[240px]">
                  {catImageUrl}
                </span>
              </div>
            </div>

            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowCatModal(false)}
                className="px-4 py-2 text-xs font-semibold border border-[#D8D0C4] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-5 py-2 text-xs font-semibold bg-[#141210] text-[#FAF8F5] cursor-pointer"
              >
                Save Room Category
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Room History Modal */}
      {roomHistoryModal && (
        <div className="fixed inset-0 z-50 bg-[#141210]/60 flex items-center justify-center p-4">
          <div className="bg-[#FFFFFF] border border-[#E6E0D6] max-w-lg w-full p-6 space-y-4">
            <div className="flex justify-between items-center border-b border-[#EFEAE1] pb-3">
              <h3 className="font-display text-2xl">
                Room {roomHistoryModal.room.roomNumber} History
              </h3>
              <button
                type="button"
                onClick={() => setRoomHistoryModal(null)}
                className="cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <h4 className="font-semibold text-[#5C554C]">ASSIGNED BOOKINGS</h4>
              {roomHistoryModal.bookings.length === 0 ? (
                <p className="text-[#6B6257]">No historical bookings allocated to this room yet.</p>
              ) : (
                <ul className="space-y-1.5">
                  {roomHistoryModal.bookings.map((b: any) => (
                    <li key={b.id} className="flex justify-between border-b border-[#EFEAE1] pb-1">
                      <span className="font-mono font-semibold">{b.booking_code}</span>
                      <span>{b.guest_name}</span>
                      <span className="tabular-nums">
                        {b.check_in_date} &rarr; {b.check_out_date}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <h4 className="font-semibold text-[#5C554C] pt-2">MAINTENANCE RECORDS</h4>
              {roomHistoryModal.maintenance.length === 0 ? (
                <p className="text-[#6B6257]">No maintenance records logged.</p>
              ) : (
                <ul className="space-y-1.5">
                  {roomHistoryModal.maintenance.map((m: any) => (
                    <li key={m.id} className="border-b border-[#EFEAE1] pb-1">
                      <span className="font-semibold">{m.status}</span>: {m.reason} ({m.start_date} to{' '}
                      {m.end_date})
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
      {/* Confirm Booking Refund Modal */}
      {confirmRefundBooking && (
        <div className="fixed inset-0 z-50 bg-[#141210]/60 flex items-center justify-center p-4">
          <div className="bg-[#FFFFFF] border border-[#E6E0D6] max-w-md w-full p-6 space-y-4">
            <h3 className="font-display text-2xl">Process Cancellation &amp; Refund</h3>
            <p className="text-sm text-[#5C554C]">
              Cancel reservation <strong className="font-mono">{confirmRefundBooking.bookingCode}</strong> for{' '}
              <strong>{confirmRefundBooking.guestName}</strong> and process refund calculation per active policy?
            </p>
            <div>
              <label className="block text-xs font-semibold mb-1">Cancellation Reason</label>
              <input
                type="text"
                value={refundReasonInput}
                onChange={(e) => setRefundReasonInput(e.target.value)}
                className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
              />
            </div>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setConfirmRefundBooking(null)}
                className="px-4 py-2 text-xs font-semibold border border-[#D8D0C4] cursor-pointer"
              >
                Keep Booking
              </button>
              <button
                type="button"
                onClick={() => void handleProcessAdminRefund()}
                className="px-5 py-2 text-xs font-semibold bg-[#991B1B] text-[#FFFFFF] cursor-pointer"
              >
                Confirm &amp; Refund
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

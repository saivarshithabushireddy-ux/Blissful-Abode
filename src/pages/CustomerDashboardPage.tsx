import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  Download,
  FileText,
  Heart,
  ImagePlus,
  LogOut,
  Mail,
  MessageSquare,
  Printer,
  QrCode,
  Send,
  ShieldCheck,
  Star,
  UserCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useRouter } from '../context/RouterContext';
import { useToast } from '../context/ToastContext';
import { NotificationBell } from '../components/NotificationBell';
import { QrCodeGraphic } from '../components/QrCodeGraphic';
import type {
  BookingModificationRequestDTO,
  CustomerBookingDTO,
  EmailOutboxItem,
  InvoiceDTO,
  PaymentRecord,
  PreCheckInDTO,
  ReviewItem,
  RoomCategory,
  SupportTicketDTO,
} from '../types/hotel';

type CustomerTab =
  | 'bookings'
  | 'favourites'
  | 'pre-check-in'
  | 'invoices'
  | 'support'
  | 'payments'
  | 'emails'
  | 'profile';

const VALID_CUSTOMER_TABS: CustomerTab[] = [
  'bookings',
  'favourites',
  'pre-check-in',
  'invoices',
  'support',
  'payments',
  'emails',
  'profile',
];

export function CustomerDashboardPage() {
  const { user, loading, apiFetch, downloadFile, refreshUser, logout } = useAuth();
  const { navigate, search } = useRouter();
  const { showToast } = useToast();

  const initialTab = useMemo<CustomerTab>(() => {
    const t = new URLSearchParams(search).get('tab') as CustomerTab | null;
    return t && VALID_CUSTOMER_TABS.includes(t) ? t : 'bookings';
  }, [search]);

  const [tab, setTab] = useState<CustomerTab>(initialTab);
  const [bookingFilter, setBookingFilter] = useState<'all' | 'upcoming' | 'completed' | 'cancelled'>('all');

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const [bookings, setBookings] = useState<CustomerBookingDTO[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [emails, setEmails] = useState<EmailOutboxItem[]>([]);
  const [favourites, setFavourites] = useState<RoomCategory[]>([]);
  const [preCheckIns, setPreCheckIns] = useState<PreCheckInDTO[]>([]);
  const [invoices, setInvoices] = useState<InvoiceDTO[]>([]);
  const [supportTickets, setSupportTickets] = useState<SupportTicketDTO[]>([]);
  const [modRequests, setModRequests] = useState<BookingModificationRequestDTO[]>([]);
  const [myReviews, setMyReviews] = useState<ReviewItem[]>([]);
  const [fetching, setFetching] = useState(true);

  const [selectedBooking, setSelectedBooking] = useState<CustomerBookingDTO | null>(null);
  const [qrModalBooking, setQrModalBooking] = useState<CustomerBookingDTO | null>(null);
  const [cancelConfirmBooking, setCancelConfirmBooking] = useState<CustomerBookingDTO | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [resendingBookingId, setResendingBookingId] = useState<string | null>(null);

  // Modification Request Modal
  const [modTarget, setModTarget] = useState<CustomerBookingDTO | null>(null);
  const [modType, setModType] = useState('Date Change Request');
  const [modCheckIn, setModCheckIn] = useState('');
  const [modCheckOut, setModCheckOut] = useState('');
  const [modAdults, setModAdults] = useState(2);
  const [modChildren, setModChildren] = useState(0);
  const [modNotes, setModNotes] = useState('');
  const [submittingMod, setSubmittingMod] = useState(false);

  // Review / Edit Review Modal
  const [reviewTarget, setReviewTarget] = useState<CustomerBookingDTO | null>(null);
  const [editingExistingReview, setEditingExistingReview] = useState(false);
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewTitle, setReviewTitle] = useState('');
  const [reviewComment, setReviewComment] = useState('');
  const [reviewPhotos, setReviewPhotos] = useState<string[]>([]);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  // Online Pre-Check-In Form
  const [pciBookingId, setPciBookingId] = useState('');
  const [pciName, setPciName] = useState('');
  const [pciPhone, setPciPhone] = useState('');
  const [pciEmail, setPciEmail] = useState('');
  const [pciAdults, setPciAdults] = useState(2);
  const [pciChildren, setPciChildren] = useState(0);
  const [pciArrivalTime, setPciArrivalTime] = useState('14:00');
  const [pciIdType, setPciIdType] = useState('Aadhaar Card');
  const [pciIdNumber, setPciIdNumber] = useState('');
  const [pciRequests, setPciRequests] = useState('');
  const [submittingPci, setSubmittingPci] = useState(false);

  // Customer Support Ticket Form + Replies
  const [tktCategory, setTktCategory] = useState('Booking Assistance');
  const [tktPriority, setTktPriority] = useState<'Normal' | 'High' | 'Urgent'>('Normal');
  const [tktBookingId, setTktBookingId] = useState('');
  const [tktSubject, setTktSubject] = useState('');
  const [tktMessage, setTktMessage] = useState('');
  const [submittingTicket, setSubmittingTicket] = useState(false);
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [sendingReplyId, setSendingReplyId] = useState<string | null>(null);

  // Profile state
  const [profileName, setProfileName] = useState('');
  const [profilePhone, setProfilePhone] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const loadData = useCallback(async () => {
    setFetching(true);
    try {
      const [
        bookingData,
        favData,
        pciData,
        invData,
        ticketData,
        modData,
        reviewData,
      ] = await Promise.all([
        apiFetch<{
          bookings: CustomerBookingDTO[];
          payments: PaymentRecord[];
          emails: EmailOutboxItem[];
        }>('/api/bookings/my'),
        apiFetch<{ categories: RoomCategory[] }>('/api/customer/favourites'),
        apiFetch<{ preCheckIns: PreCheckInDTO[] }>('/api/customer/pre-check-ins'),
        apiFetch<{ invoices: InvoiceDTO[] }>('/api/customer/invoices'),
        apiFetch<{ tickets: SupportTicketDTO[] }>('/api/customer/support-tickets'),
        apiFetch<{ requests: BookingModificationRequestDTO[] }>('/api/customer/modification-requests'),
        apiFetch<{ reviews: ReviewItem[] }>('/api/customer/reviews/mine'),
      ]);

      const nextBookings = bookingData.bookings || [];
      setBookings(nextBookings);
      setPayments(bookingData.payments || []);
      setEmails(bookingData.emails || []);
      setFavourites(favData.categories || []);
      setPreCheckIns(pciData.preCheckIns || []);
      setInvoices(invData.invoices || []);
      setSupportTickets(ticketData.tickets || []);
      setModRequests(modData.requests || []);
      setMyReviews(reviewData.reviews || []);

      const eligiblePci = nextBookings.filter(
        (b) => b.bookingStatus === 'Confirmed' && b.paymentStatus === 'Paid'
      );
      if (eligiblePci.length > 0) {
        setPciBookingId((prev) => (prev && eligiblePci.some((b) => b.id === prev) ? prev : eligiblePci[0].id));
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to load customer dashboard.', 'error');
    } finally {
      setFetching(false);
    }
  }, [apiFetch, showToast]);

  useEffect(() => {
    if (user && user.role === 'CUSTOMER') {
      setProfileName(user.fullName);
      setProfilePhone(user.phone);
      setPciName((v) => v || user.fullName);
      setPciPhone((v) => v || user.phone);
      setPciEmail((v) => v || user.email);
      void loadData();
    } else if (!loading) {
      setFetching(false);
    }
  }, [user, loading, loadData]);

  const eligiblePreCheckInBookings = useMemo(
    () => bookings.filter((b) => b.bookingStatus === 'Confirmed' && b.paymentStatus === 'Paid'),
    [bookings]
  );

  // Sync pre-check-in form fields when selected booking changes
  useEffect(() => {
    if (!pciBookingId) return;
    const existing = preCheckIns.find((p) => p.bookingId === pciBookingId);
    const bk = bookings.find((b) => b.id === pciBookingId);
    if (existing) {
      setPciName(existing.guestFullName);
      setPciPhone(existing.contactNumber);
      setPciEmail(existing.email);
      setPciAdults(existing.adults);
      setPciChildren(existing.children);
      setPciArrivalTime(existing.expectedArrivalTime || '14:00');
      setPciIdType(existing.idType || 'Aadhaar Card');
      setPciRequests(existing.specialRequests || '');
      setPciIdNumber('');
    } else if (bk) {
      setPciName(bk.guestName);
      setPciPhone(bk.guestPhone);
      setPciEmail(bk.guestEmail);
      setPciAdults(bk.adults);
      setPciChildren(bk.children);
      setPciArrivalTime('14:00');
      setPciRequests(bk.specialRequests || '');
      setPciIdNumber('');
    }
  }, [pciBookingId, preCheckIns, bookings]);

  const filteredBookings = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    if (bookingFilter === 'upcoming') {
      return bookings.filter(
        (b) =>
          ['Confirmed', 'Checked In', 'Pending Payment', 'Payment Failed'].includes(b.bookingStatus) &&
          b.checkOutDate >= today
      );
    }
    if (bookingFilter === 'completed') {
      return bookings.filter((b) => b.bookingStatus === 'Completed');
    }
    if (bookingFilter === 'cancelled') {
      return bookings.filter((b) => b.bookingStatus === 'Cancelled');
    }
    return bookings;
  }, [bookings, bookingFilter]);

  const reviewByBookingId = useMemo(() => {
    const map = new Map<string, ReviewItem>();
    for (const r of myReviews) {
      map.set(r.bookingId, r);
    }
    return map;
  }, [myReviews]);

  const preCheckInByBookingId = useMemo(() => {
    const map = new Map<string, PreCheckInDTO>();
    for (const p of preCheckIns) {
      map.set(p.bookingId, p);
    }
    return map;
  }, [preCheckIns]);

  if (!loading && (!user || user.role !== 'CUSTOMER')) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center">
        <h1 className="font-display text-3xl text-[#141210] mb-3">Customer Access Only</h1>
        <p className="text-sm text-[#5C554C] mb-6">
          Please sign in with your Blissful Abodes customer account to view your reservations, pre-check-in, and invoices.
        </p>
        <button
          type="button"
          onClick={() => navigate('/login?redirect=/customer/dashboard')}
          className="px-6 py-3 bg-[#141210] text-[#FAF8F5] text-sm font-semibold cursor-pointer"
        >
          Customer Sign In
        </button>
      </div>
    );
  }

  const switchTab = (next: CustomerTab) => {
    setTab(next);
    navigate(next === 'bookings' ? '/customer/dashboard' : `/customer/dashboard?tab=${next}`);
  };

  const handleCancelBooking = async () => {
    if (!cancelConfirmBooking) return;
    setCancelling(true);
    try {
      const res = await apiFetch<{ booking: CustomerBookingDTO; policy: { policyText: string } }>(
        `/api/bookings/${cancelConfirmBooking.id}/cancel`,
        {
          method: 'POST',
          body: JSON.stringify({ reason: 'Cancelled via Customer Dashboard' }),
        }
      );
      showToast(`Booking ${cancelConfirmBooking.bookingCode} cancelled. ${res.policy.policyText}`);
      setCancelConfirmBooking(null);
      setSelectedBooking(null);
      await loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to cancel booking.', 'error');
    } finally {
      setCancelling(false);
    }
  };

  const handleResendConfirmation = async (booking: CustomerBookingDTO) => {
    setResendingBookingId(booking.id);
    try {
      const res = await apiFetch<{
        emailDelivery: { provider: string; status: string; errorMessage?: string | null };
      }>(`/api/bookings/${booking.id}/resend-confirmation`, { method: 'POST' });
      if (res.emailDelivery.status === 'FAILED') {
        showToast(res.emailDelivery.errorMessage || 'Confirmation email failed.', 'error');
      } else {
        showToast('Confirmation email with QR code and PDF invoice dispatched.');
      }
      await loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to resend confirmation email.', 'error');
    } finally {
      setResendingBookingId(null);
    }
  };

  const openModModal = (booking: CustomerBookingDTO) => {
    setModTarget(booking);
    setModType('Date Change Request');
    setModCheckIn(booking.checkInDate);
    setModCheckOut(booking.checkOutDate);
    setModAdults(booking.adults);
    setModChildren(booking.children);
    setModNotes('');
  };

  const handleSubmitModification = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modTarget) return;
    setSubmittingMod(true);
    try {
      const res = await apiFetch<{ message: string }>(
        `/api/bookings/${modTarget.id}/modification-request`,
        {
          method: 'POST',
          body: JSON.stringify({
            requestType: modType,
            requestedCheckIn: modCheckIn || null,
            requestedCheckOut: modCheckOut || null,
            requestedAdults: modAdults,
            requestedChildren: modChildren,
            notes: modNotes,
          }),
        }
      );
      showToast(res.message);
      setModTarget(null);
      await loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to submit modification request.', 'error');
    } finally {
      setSubmittingMod(false);
    }
  };

  const openReviewModal = (booking: CustomerBookingDTO) => {
    const existing = reviewByBookingId.get(booking.id);
    setReviewTarget(booking);
    if (existing) {
      setEditingExistingReview(true);
      setReviewRating(existing.rating);
      setReviewTitle(existing.title);
      setReviewComment(existing.comment);
      setReviewPhotos(existing.photoUrls || []);
    } else {
      setEditingExistingReview(false);
      setReviewRating(5);
      setReviewTitle('');
      setReviewComment('');
      setReviewPhotos([]);
    }
  };

  const handleUploadReviewPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (reviewPhotos.length >= 4) {
      showToast('Up to 4 stay photos can be attached per review.', 'error');
      return;
    }
    setUploadingPhoto(true);
    try {
      const fd = new FormData();
      fd.append('image', file);
      const res = await apiFetch<{ url: string }>('/api/customer/reviews/upload-photo', {
        method: 'POST',
        body: fd,
      });
      setReviewPhotos((prev) => [...prev, res.url]);
      showToast('Stay photograph uploaded.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to upload photograph.', 'error');
    } finally {
      setUploadingPhoto(false);
      e.target.value = '';
    }
  };

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewTarget) return;
    try {
      const url = editingExistingReview
        ? `/api/customer/bookings/${reviewTarget.id}/review`
        : `/api/bookings/${reviewTarget.id}/review`;
      await apiFetch(url, {
        method: editingExistingReview ? 'PUT' : 'POST',
        body: JSON.stringify({
          rating: reviewRating,
          title: reviewTitle,
          comment: reviewComment,
          photoUrls: reviewPhotos,
        }),
      });
      showToast(
        editingExistingReview
          ? 'Your guest review has been updated.'
          : 'Thank you. Your verified review is now published.'
      );
      setReviewTarget(null);
      await loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to submit review.', 'error');
    }
  };

  const handleRemoveFavourite = async (categoryId: string) => {
    try {
      await apiFetch(`/api/customer/favourites/${categoryId}`, { method: 'DELETE' });
      setFavourites((prev) => prev.filter((c) => c.id !== categoryId));
      showToast('Removed from Favourite Rooms.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to update wishlist.', 'error');
    }
  };

  const handleSubmitPreCheckIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pciBookingId) return;
    setSubmittingPci(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/customer/pre-check-in', {
        method: 'POST',
        body: JSON.stringify({
          bookingId: pciBookingId,
          guestFullName: pciName,
          contactNumber: pciPhone,
          email: pciEmail,
          adults: pciAdults,
          children: pciChildren,
          expectedArrivalTime: pciArrivalTime,
          idType: pciIdType,
          idNumber: pciIdNumber,
          specialRequests: pciRequests,
        }),
      });
      showToast(res.message);
      setPciIdNumber('');
      await loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to submit pre-check-in.', 'error');
    } finally {
      setSubmittingPci(false);
    }
  };

  const handleCreateSupportTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittingTicket(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/customer/support-tickets', {
        method: 'POST',
        body: JSON.stringify({
          category: tktCategory,
          priority: tktPriority,
          bookingId: tktBookingId || null,
          subject: tktSubject,
          message: tktMessage,
        }),
      });
      showToast(res.message);
      setTktSubject('');
      setTktMessage('');
      setTktBookingId('');
      await loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to submit support request.', 'error');
    } finally {
      setSubmittingTicket(false);
    }
  };

  const handleReplySupportTicket = async (ticketId: string) => {
    const text = (replyDrafts[ticketId] || '').trim();
    if (text.length < 2) return;
    setSendingReplyId(ticketId);
    try {
      await apiFetch(`/api/customer/support-tickets/${ticketId}/reply`, {
        method: 'POST',
        body: JSON.stringify({ message: text }),
      });
      setReplyDrafts((prev) => ({ ...prev, [ticketId]: '' }));
      showToast('Reply added to support conversation.');
      await loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to send reply.', 'error');
    } finally {
      setSendingReplyId(null);
    }
  };

  const handleUpdateProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/auth/profile', {
        method: 'PATCH',
        body: JSON.stringify({ fullName: profileName, phone: profilePhone }),
      });
      await refreshUser();
      showToast('Profile details updated.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Update failed.', 'error');
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword, confirmPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      showToast('Password updated securely.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to update password.', 'error');
    }
  };

  const handleResendVerification = async () => {
    try {
      const res = await apiFetch<{ message: string; localVerificationToken?: string }>(
        '/api/auth/resend-verification',
        { method: 'POST' }
      );
      if (res.localVerificationToken) {
        navigate(`/verify-email?token=${res.localVerificationToken}`);
      } else {
        showToast(res.message);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to send verification link.', 'error');
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-8 py-10">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-6 border-b border-[#E6E0D6] mb-8">
        <div>
          <p className="text-xs tracking-[0.16em] text-[#7D5B30] font-semibold mb-1">
            CUSTOMER PORTAL
          </p>
          <h1 className="font-display text-3xl sm:text-4xl font-medium text-[#141210]">
            {user?.fullName}
          </h1>
          <div className="text-xs text-[#5C554C] mt-1 flex flex-wrap items-center gap-2">
            <span>{user?.email}</span>
            <span>&middot;</span>
            <span>
              {user?.emailVerified ? (
                <span className="text-[#15803D] font-medium">Email Verified</span>
              ) : (
                <button
                  type="button"
                  onClick={handleResendVerification}
                  className="text-[#B45309] underline cursor-pointer"
                >
                  Unverified — Verify Now
                </button>
              )}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <NotificationBell
            portal="customer"
            onSelectTab={(t) => {
              if (VALID_CUSTOMER_TABS.includes(t as CustomerTab)) {
                switchTab(t as CustomerTab);
              }
            }}
          />
          <button
            type="button"
            onClick={() => navigate('/')}
            className="px-4 py-2 text-xs font-semibold border border-[#D8D0C4] hover:border-[#141210] cursor-pointer whitespace-nowrap"
          >
            Book Another Stay
          </button>
          <button
            type="button"
            onClick={async () => {
              await logout();
              navigate('/');
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#141210] text-[#FAF8F5] cursor-pointer whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            Logout
          </button>
        </div>
      </div>

      {/* Main Segmented Tabs */}
      <div className="flex flex-wrap gap-1 p-1 bg-[#EFEAE1] w-fit mb-8">
        {[
          { id: 'bookings', label: 'My Bookings' },
          { id: 'favourites', label: `Favourite Rooms (${favourites.length})` },
          { id: 'pre-check-in', label: 'Online Pre-Check-In' },
          { id: 'invoices', label: 'Invoices & Bills' },
          { id: 'support', label: `Support (${supportTickets.filter((t) => !['Resolved', 'Closed'].includes(t.status)).length})` },
          { id: 'payments', label: 'Payment History' },
          { id: 'emails', label: 'Email Receipts' },
          { id: 'profile', label: 'My Profile' },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => switchTab(item.id as CustomerTab)}
            className={`px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              tab === item.id ? 'bg-[#FFFFFF] text-[#141210] shadow-sm' : 'text-[#5C554C] hover:text-[#141210]'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* 1. MY BOOKINGS */}
      {tab === 'bookings' && (
        <div className="space-y-6">
          <div className="flex flex-wrap gap-2">
            {[
              { id: 'all', label: 'All Bookings' },
              { id: 'upcoming', label: 'Upcoming Bookings' },
              { id: 'completed', label: 'Completed Stays' },
              { id: 'cancelled', label: 'Cancelled Bookings' },
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setBookingFilter(f.id as any)}
                className={`px-3.5 py-1.5 text-xs font-semibold border cursor-pointer whitespace-nowrap ${
                  bookingFilter === f.id
                    ? 'bg-[#141210] text-[#FAF8F5] border-[#141210]'
                    : 'bg-[#FFFFFF] text-[#4A433B] border-[#E6E0D6]'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {fetching ? (
            <div className="h-40 bg-[#FFFFFF] border border-[#E6E0D6] animate-pulse" />
          ) : filteredBookings.length === 0 ? (
            <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-10 text-center">
              <p className="font-display text-2xl text-[#141210] mb-2">No reservations in this view</p>
              <p className="text-sm text-[#5C554C] mb-5">
                Explore our luxury rooms and suites to plan your upcoming stay.
              </p>
              <button
                type="button"
                onClick={() => navigate('/')}
                className="px-5 py-2.5 bg-[#9A7240] text-[#FAF8F5] text-xs font-semibold cursor-pointer"
              >
                Browse Suites
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {filteredBookings.map((b) => {
                const pci = preCheckInByBookingId.get(b.id);
                const existingRev = reviewByBookingId.get(b.id);
                const latestMod = modRequests.find((m) => m.bookingId === b.id);
                const isPaid = ['Paid', 'Refunded', 'Partially Refunded'].includes(b.paymentStatus);

                return (
                  <div
                    key={b.id}
                    className="bg-[#FFFFFF] border border-[#E6E0D6] p-5 sm:p-6 space-y-4"
                  >
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-[#6B6257]">
                          <span className="font-mono font-semibold text-[#141210]">{b.bookingCode}</span>
                          <span>&middot;</span>
                          <span className="font-medium text-[#141210]">{b.bookingStatus}</span>
                          <span>&middot;</span>
                          <span>Payment: {b.paymentStatus}</span>
                          {b.bookingStatus === 'Confirmed' && b.paymentStatus === 'Paid' && (
                            <>
                              <span>&middot;</span>
                              <span
                                className={
                                  pci?.status === 'Verified'
                                    ? 'text-[#15803D] font-semibold'
                                    : 'text-[#7D5B30] font-semibold'
                                }
                              >
                                Pre-Check-In: {pci?.status || b.preCheckInStatus || 'Not Started'}
                              </span>
                            </>
                          )}
                        </div>
                        <h3 className="font-display text-2xl font-medium text-[#141210]">
                          {b.categoryName} ({b.roomsCount} {b.roomsCount === 1 ? 'Suite/Room' : 'Suites/Rooms'})
                        </h3>
                        <p className="text-sm text-[#5C554C] tabular-nums">
                          {b.checkInDate} to {b.checkOutDate} ({b.nights} nights) &middot; {b.adults} Adult(s), {b.children} Child(ren)
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5">
                        <div className="text-right mr-2">
                          <div className="flex items-baseline justify-end gap-2">
                            {b.discountAmount > 0 && (
                              <span className="text-xs text-[#8C8174] line-through tabular-nums">
                                &#8377;{b.originalAmount.toLocaleString('en-IN')}
                              </span>
                            )}
                            <span className="text-lg font-semibold tabular-nums text-[#141210]">
                              &#8377;{b.totalAmount.toLocaleString('en-IN')}
                            </span>
                          </div>
                          {b.discountAmount > 0 && b.couponCode ? (
                            <div className="text-xs font-medium text-[#15803D]">
                              Saved &#8377;{b.discountAmount.toLocaleString('en-IN')} ({b.couponCode})
                            </div>
                          ) : (
                            <div className="text-xs text-[#6B6257]">Incl. Taxes</div>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={() => setSelectedBooking(b)}
                          className="px-3.5 py-2 text-xs font-semibold border border-[#D8D0C4] hover:border-[#141210] cursor-pointer whitespace-nowrap"
                        >
                          Booking Details
                        </button>

                        {b.qrToken && ['Confirmed', 'Checked In', 'Completed'].includes(b.bookingStatus) && (
                          <button
                            type="button"
                            onClick={() => setQrModalBooking(b)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border border-[#9A7240] text-[#7D5B30] hover:bg-[#FAF8F5] cursor-pointer whitespace-nowrap"
                          >
                            <QrCode className="w-3.5 h-3.5" />
                            QR Pass
                          </button>
                        )}

                        {isPaid && (
                          <button
                            type="button"
                            onClick={() =>
                              void downloadFile(
                                `/api/customer/bookings/${b.id}/invoice/pdf`,
                                `${b.invoiceNumber || b.bookingCode}-Invoice.pdf`
                              )
                            }
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border border-[#D8D0C4] hover:border-[#141210] cursor-pointer whitespace-nowrap"
                          >
                            <Download className="w-3.5 h-3.5" />
                            Invoice PDF
                          </button>
                        )}

                        {b.bookingStatus === 'Confirmed' && b.paymentStatus === 'Paid' && (
                          <button
                            type="button"
                            onClick={() => {
                              setPciBookingId(b.id);
                              switchTab('pre-check-in');
                            }}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#FAF8F5] border border-[#D8D0C4] hover:border-[#9A7240] cursor-pointer whitespace-nowrap"
                          >
                            <UserCheck className="w-3.5 h-3.5 text-[#9A7240]" />
                            Pre-Check-In
                          </button>
                        )}

                        {['Confirmed', 'Pending Payment'].includes(b.bookingStatus) && (
                          <button
                            type="button"
                            onClick={() => openModModal(b)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border border-[#D8D0C4] hover:border-[#141210] cursor-pointer whitespace-nowrap"
                          >
                            <CalendarClock className="w-3.5 h-3.5" />
                            Modify Stay
                          </button>
                        )}

                        {b.bookingStatus === 'Completed' && (
                          <button
                            type="button"
                            onClick={() => openReviewModal(b)}
                            className="px-3.5 py-2 text-xs font-semibold bg-[#9A7240] text-[#FAF8F5] cursor-pointer whitespace-nowrap"
                          >
                            {existingRev ? 'Edit Review' : 'Rate Stay'}
                          </button>
                        )}

                        {['Confirmed', 'Pending Payment', 'Payment Failed'].includes(b.bookingStatus) && (
                          <button
                            type="button"
                            onClick={() => setCancelConfirmBooking(b)}
                            className="px-3.5 py-2 text-xs font-semibold border border-[#FECACA] text-[#991B1B] hover:bg-[#FEF2F2] cursor-pointer whitespace-nowrap"
                          >
                            Cancel Booking
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Modification Status / Cancellation Refund Tracker / Review Reply */}
                    {latestMod && (
                      <div className="bg-[#FAF8F5] border border-[#E6E0D6] px-4 py-2.5 text-xs flex flex-wrap justify-between gap-2">
                        <span>
                          <strong>Modification Request ({latestMod.requestType}):</strong>{' '}
                          <span className="font-semibold text-[#7D5B30]">{latestMod.status}</span>
                          {latestMod.reviewNote ? ` — ${latestMod.reviewNote}` : ''}
                        </span>
                        <span className="text-[#8C8174] tabular-nums">
                          {latestMod.createdAt.slice(0, 10)}
                        </span>
                      </div>
                    )}

                    {b.bookingStatus === 'Cancelled' && (
                      <div className="bg-[#FAF8F5] border border-[#E6E0D6] px-4 py-3 text-xs flex flex-wrap items-center justify-between gap-3">
                        <div className="space-y-0.5">
                          <div className="font-semibold text-[#141210]">
                            Refund Status: {b.refundStatus || (b.refundAmount ? 'Processed' : 'No Refund Applicable')}
                          </div>
                          {b.cancellationDeadline && (
                            <div className="text-[#6B6257]">
                              Policy Deadline: {b.cancellationDeadline.slice(0, 16).replace('T', ' ')} UTC
                              {b.refundReference ? ` · Ref: ${b.refundReference}` : ''}
                            </div>
                          )}
                        </div>
                        <div className="text-right font-semibold tabular-nums text-[#15803D]">
                          Refunded: &#8377;{(b.refundAmount ?? 0).toLocaleString('en-IN')}
                        </div>
                      </div>
                    )}

                    {existingRev?.adminResponse && (
                      <div className="bg-[#FAF8F5] border-l-2 border-[#9A7240] px-4 py-2.5 text-xs">
                        <strong className="text-[#7D5B30]">Hotel Management Response:</strong>{' '}
                        <span className="text-[#4A433B]">{existingRev.adminResponse}</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* 2. FAVOURITE ROOMS */}
      {tab === 'favourites' && (
        <div className="space-y-6">
          <div>
            <h2 className="font-display text-2xl font-medium text-[#141210]">My Favourite Suites &amp; Rooms</h2>
            <p className="text-xs text-[#6B6257]">
              Saved luxury categories with live rates and category availability. Physical room numbers remain private until arrival.
            </p>
          </div>

          {favourites.length === 0 ? (
            <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-10 text-center space-y-4">
              <Heart className="w-8 h-8 text-[#D8D0C4] mx-auto" />
              <p className="font-display text-2xl text-[#141210]">No Favourite Suites Saved Yet</p>
              <p className="text-sm text-[#5C554C]">
                Tap the heart icon on any suite on the homepage to save it here for quick comparison and booking.
              </p>
              <button
                type="button"
                onClick={() => navigate('/')}
                className="px-5 py-2.5 bg-[#9A7240] text-[#FAF8F5] text-xs font-semibold cursor-pointer"
              >
                Explore Suites
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {favourites.map((cat) => (
                <div
                  key={cat.id}
                  className="bg-[#FFFFFF] border border-[#E6E0D6] flex flex-col justify-between overflow-hidden"
                >
                  <div>
                    <div className="relative aspect-[16/10] bg-[#EFEAE1]">
                      <img src={cat.imageUrl} alt={cat.name} className="w-full h-full object-cover" />
                      <button
                        type="button"
                        onClick={() => void handleRemoveFavourite(cat.id)}
                        aria-label={`Remove ${cat.name} from favourites`}
                        className="absolute top-3 right-3 w-9 h-9 flex items-center justify-center bg-[#FFFFFF]/95 border border-[#E6E0D6] text-[#991B1B] cursor-pointer"
                      >
                        <Heart className="w-4 h-4 fill-[#991B1B]" />
                      </button>
                    </div>
                    <div className="p-5 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h3 className="font-display text-2xl font-medium text-[#141210]">{cat.name}</h3>
                          <p className="text-xs text-[#6B6257]">{cat.tagline}</p>
                        </div>
                        <div className="text-right shrink-0">
                          {cat.basePricePerNight && cat.basePricePerNight > cat.pricePerNight && (
                            <span className="text-[11px] text-[#8C8174] line-through tabular-nums block">
                              &#8377;{cat.basePricePerNight.toLocaleString('en-IN')}
                            </span>
                          )}
                          <span className="text-lg font-semibold tabular-nums text-[#141210]">
                            &#8377;{cat.pricePerNight.toLocaleString('en-IN')}
                          </span>
                          <span className="text-[11px] text-[#6B6257] block">/ night</span>
                        </div>
                      </div>
                      {cat.activePriceLabel && (
                        <p className="text-[11px] font-semibold text-[#7D5B30]">{cat.activePriceLabel}</p>
                      )}
                      <div className="flex items-center justify-between text-xs text-[#5C554C] pt-1">
                        <span>
                          {(cat.availableRoomsCount ?? 0) > 0
                            ? `${cat.availableRoomsCount} Suite(s) Currently Available`
                            : 'Check Specific Dates'}
                        </span>
                        {cat.avgRating && (
                          <span className="inline-flex items-center gap-1 font-medium text-[#141210]">
                            <Star className="w-3.5 h-3.5 fill-[#9A7240] text-[#9A7240]" />
                            {cat.avgRating}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="px-5 pb-5">
                    <button
                      type="button"
                      onClick={() => navigate(`/book?categoryId=${cat.id}`)}
                      className="w-full py-2.5 bg-[#141210] hover:bg-[#2B2622] text-[#FAF8F5] text-xs font-semibold cursor-pointer"
                    >
                      Book This Suite
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 3. ONLINE PRE-CHECK-IN */}
      {tab === 'pre-check-in' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <form
            onSubmit={handleSubmitPreCheckIn}
            className="lg:col-span-7 bg-[#FFFFFF] border border-[#E6E0D6] p-6 space-y-4"
          >
            <div>
              <h2 className="font-display text-2xl font-medium">Submit Online Pre-Check-In</h2>
              <p className="text-xs text-[#6B6257] mt-1">
                Complete arrival verification in advance for faster reception check-in. Identification numbers are encrypted at rest with AES-256-GCM.
              </p>
            </div>

            {eligiblePreCheckInBookings.length === 0 ? (
              <div className="p-6 bg-[#FAF8F5] border border-[#E6E0D6] text-xs text-[#5C554C]">
                You do not currently have any confirmed and paid upcoming bookings eligible for online pre-check-in.
              </div>
            ) : (
              <>
                <div>
                  <label className="block text-xs font-semibold mb-1.5">Confirmed Reservation</label>
                  <select
                    value={pciBookingId}
                    onChange={(e) => setPciBookingId(e.target.value)}
                    className="w-full h-11 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
                  >
                    {eligiblePreCheckInBookings.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.bookingCode} — {b.categoryName} ({b.checkInDate} to {b.checkOutDate})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold mb-1.5">Primary Guest Full Name</label>
                    <input
                      type="text"
                      required
                      value={pciName}
                      onChange={(e) => setPciName(e.target.value)}
                      className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1.5">Contact Number</label>
                    <input
                      type="tel"
                      required
                      value={pciPhone}
                      onChange={(e) => setPciPhone(e.target.value)}
                      className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="sm:col-span-1">
                    <label className="block text-xs font-semibold mb-1.5">Email Address</label>
                    <input
                      type="email"
                      required
                      value={pciEmail}
                      onChange={(e) => setPciEmail(e.target.value)}
                      className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1.5">Adults</label>
                    <input
                      type="number"
                      min={1}
                      max={12}
                      value={pciAdults}
                      onChange={(e) => setPciAdults(Math.max(1, Number(e.target.value)))}
                      className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1.5">Children</label>
                    <input
                      type="number"
                      min={0}
                      max={10}
                      value={pciChildren}
                      onChange={(e) => setPciChildren(Math.max(0, Number(e.target.value)))}
                      className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm tabular-nums"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-semibold mb-1.5">Expected Arrival Time</label>
                    <input
                      type="time"
                      required
                      value={pciArrivalTime}
                      onChange={(e) => setPciArrivalTime(e.target.value)}
                      className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1.5">Government ID Type</label>
                    <select
                      value={pciIdType}
                      onChange={(e) => setPciIdType(e.target.value)}
                      className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
                    >
                      <option value="Aadhaar Card">Aadhaar Card</option>
                      <option value="Passport">Passport</option>
                      <option value="Driving Licence">Driving Licence</option>
                      <option value="Voter ID">Voter ID</option>
                      <option value="PAN Card">PAN Card</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1.5">ID Number</label>
                    <input
                      type="text"
                      required
                      minLength={4}
                      placeholder="Encrypted on submit"
                      value={pciIdNumber}
                      onChange={(e) => setPciIdNumber(e.target.value)}
                      className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm font-mono"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold mb-1.5">Special Requests &amp; Arrival Notes</label>
                  <textarea
                    rows={3}
                    value={pciRequests}
                    onChange={(e) => setPciRequests(e.target.value)}
                    placeholder="Late arrival, airport transfer, feather-free pillows..."
                    className="w-full p-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
                  />
                </div>

                <div className="flex items-start gap-2.5 bg-[#FAF8F5] border border-[#E6E0D6] p-3 text-xs text-[#5C554C]">
                  <ShieldCheck className="w-4 h-4 text-[#9A7240] shrink-0 mt-0.5" />
                  <span>
                    Submitting pre-check-in prepares your registration prior to arrival; physical check-in and room key allocation will be completed by reception staff when you arrive.
                  </span>
                </div>

                <button
                  type="submit"
                  disabled={submittingPci}
                  className="px-6 py-3 bg-[#141210] hover:bg-[#2B2622] text-[#FAF8F5] text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  {submittingPci ? 'Encrypting & Submitting...' : 'Submit Online Pre-Check-In'}
                </button>
              </>
            )}
          </form>

          <div className="lg:col-span-5 bg-[#FFFFFF] border border-[#E6E0D6] p-6 space-y-4">
            <h3 className="font-display text-2xl font-medium">Submission Status</h3>
            {preCheckIns.length === 0 ? (
              <p className="text-xs text-[#6B6257]">No online pre-check-ins submitted yet.</p>
            ) : (
              <div className="space-y-3">
                {preCheckIns.map((p) => (
                  <div key={p.id} className="border border-[#E6E0D6] bg-[#FAF8F5] p-4 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-semibold text-[#141210]">{p.bookingCode}</span>
                      <span
                        className={`font-semibold ${
                          p.status === 'Verified' ? 'text-[#15803D]' : 'text-[#7D5B30]'
                        }`}
                      >
                        {p.status}
                      </span>
                    </div>
                    <div className="font-medium text-[#141210]">{p.guestFullName}</div>
                    <div className="text-[#5C554C]">
                      Arrival ETA: <span className="tabular-nums font-medium">{p.expectedArrivalTime}</span> &middot;{' '}
                      {p.adults}A, {p.children}C
                    </div>
                    <div className="text-[#5C554C] font-mono">
                      {p.idType}: {p.idMasked}
                    </div>
                    {p.staffNotes && (
                      <div className="pt-1.5 border-t border-[#E6E0D6] text-[#4A433B]">
                        <strong>Reception Note:</strong> {p.staffNotes}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 4. INVOICES & BILLS */}
      {tab === 'invoices' && (
        <div className="bg-[#FFFFFF] border border-[#E6E0D6] overflow-x-auto">
          {invoices.length === 0 ? (
            <div className="p-10 text-center text-sm text-[#5C554C]">
              Tax invoices are generated automatically once a booking payment is verified.
            </div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="bg-[#FAF8F5] border-b border-[#E6E0D6] text-[#5C554C]">
                <tr>
                  <th className="py-3 px-4 font-semibold">Invoice #</th>
                  <th className="py-3 px-4 font-semibold">Booking ID</th>
                  <th className="py-3 px-4 font-semibold">Suite &amp; Stay</th>
                  <th className="py-3 px-4 font-semibold">Issued</th>
                  <th className="py-3 px-4 font-semibold text-right">Amount Paid</th>
                  <th className="py-3 px-4 font-semibold text-right">PDF</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFEAE1]">
                {invoices.map((inv) => (
                  <tr key={inv.id} className="hover:bg-[#FAF8F5]">
                    <td className="py-3.5 px-4 font-mono font-semibold text-[#141210]">
                      {inv.invoiceNumber}
                    </td>
                    <td className="py-3.5 px-4 font-mono">{inv.bookingCode}</td>
                    <td className="py-3.5 px-4">
                      <div className="font-medium text-[#141210]">{inv.categoryName}</div>
                      <div className="text-[#6B6257] tabular-nums">
                        {inv.checkInDate} &rarr; {inv.checkOutDate} ({inv.nights} nights)
                      </div>
                    </td>
                    <td className="py-3.5 px-4 tabular-nums text-[#5C554C]">
                      {inv.issuedAt.slice(0, 10)}
                    </td>
                    <td className="py-3.5 px-4 text-right tabular-nums font-semibold">
                      &#8377;{inv.totalAmount.toLocaleString('en-IN')}
                      <span className="block text-[10px] font-normal text-[#6B6257]">
                        {inv.paymentMethod} &middot; {inv.paymentStatus}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <button
                        type="button"
                        onClick={() =>
                          void downloadFile(
                            `/api/customer/bookings/${inv.bookingId}/invoice/pdf`,
                            `${inv.invoiceNumber}.pdf`
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#141210] text-[#FAF8F5] font-semibold cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Download PDF
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* 5. CUSTOMER SUPPORT */}
      {tab === 'support' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <form
            onSubmit={handleCreateSupportTicket}
            className="lg:col-span-5 bg-[#FFFFFF] border border-[#E6E0D6] p-6 space-y-4"
          >
            <div className="flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-[#9A7240]" />
              <h2 className="font-display text-2xl font-medium">Open Support Request</h2>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Topic</label>
                <select
                  value={tktCategory}
                  onChange={(e) => setTktCategory(e.target.value)}
                  className="w-full h-10 px-2.5 border border-[#D8D0C4] bg-[#FAF8F5] text-xs"
                >
                  <option value="Booking Assistance">Booking Assistance</option>
                  <option value="Pre-Check-In / Arrival">Pre-Check-In / Arrival</option>
                  <option value="Billing & Refund">Billing &amp; Refund</option>
                  <option value="Room & Concierge">Room &amp; Concierge</option>
                  <option value="General Inquiry">General Inquiry</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Priority</label>
                <select
                  value={tktPriority}
                  onChange={(e) => setTktPriority(e.target.value as 'Normal' | 'High' | 'Urgent')}
                  className="w-full h-10 px-2.5 border border-[#D8D0C4] bg-[#FAF8F5] text-xs"
                >
                  <option value="Normal">Normal</option>
                  <option value="High">High</option>
                  <option value="Urgent">Urgent</option>
                </select>
              </div>
            </div>

            {bookings.length > 0 && (
              <div>
                <label className="block text-xs font-semibold mb-1">Linked Booking (Optional)</label>
                <select
                  value={tktBookingId}
                  onChange={(e) => setTktBookingId(e.target.value)}
                  className="w-full h-10 px-2.5 border border-[#D8D0C4] bg-[#FAF8F5] text-xs"
                >
                  <option value="">None / General Stay Question</option>
                  {bookings.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.bookingCode} — {b.categoryName} ({b.checkInDate})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold mb-1">Subject</label>
              <input
                type="text"
                required
                minLength={4}
                placeholder="Request early check-in or billing clarification"
                value={tktSubject}
                onChange={(e) => setTktSubject(e.target.value)}
                className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Message</label>
              <textarea
                rows={4}
                required
                minLength={6}
                placeholder="Describe how our concierge and guest relations team can assist..."
                value={tktMessage}
                onChange={(e) => setTktMessage(e.target.value)}
                className="w-full p-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
              />
            </div>

            <button
              type="submit"
              disabled={submittingTicket}
              className="w-full py-3 bg-[#141210] text-[#FAF8F5] text-xs font-semibold cursor-pointer disabled:opacity-60"
            >
              {submittingTicket ? 'Submitting...' : 'Submit Support Ticket'}
            </button>
          </form>

          <div className="lg:col-span-7 space-y-4">
            {supportTickets.length === 0 ? (
              <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-10 text-center text-sm text-[#5C554C]">
                No support conversations yet. Our hospitality desk responds promptly to every inquiry.
              </div>
            ) : (
              supportTickets.map((t) => (
                <div key={t.id} className="bg-[#FFFFFF] border border-[#E6E0D6] p-5 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#EFEAE1] pb-3">
                    <div>
                      <div className="flex items-center gap-2 text-xs text-[#6B6257]">
                        <span className="font-mono font-semibold text-[#141210]">{t.ticketCode}</span>
                        <span>&middot;</span>
                        <span>{t.category}</span>
                        {t.bookingCode && (
                          <>
                            <span>&middot;</span>
                            <span className="font-mono">{t.bookingCode}</span>
                          </>
                        )}
                      </div>
                      <h3 className="font-display text-xl font-medium text-[#141210] mt-0.5">
                        {t.subject}
                      </h3>
                    </div>
                    <span className="text-xs font-semibold text-[#7D5B30]">{t.status}</span>
                  </div>

                  <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
                    {t.messages.map((m) => (
                      <div
                        key={m.id}
                        className={`p-3 border text-xs ${
                          m.senderRole === 'CUSTOMER'
                            ? 'bg-[#FAF8F5] border-[#E6E0D6]'
                            : 'bg-[#FDFBF7] border-[#D8C5A5]'
                        }`}
                      >
                        <div className="flex justify-between text-[11px] text-[#6B6257] mb-1">
                          <span className="font-semibold text-[#141210]">
                            {m.senderName} ({m.senderRole === 'CUSTOMER' ? 'You' : 'Blissful Abodes Desk'})
                          </span>
                          <span className="tabular-nums">{m.createdAt.slice(0, 16).replace('T', ' ')}</span>
                        </div>
                        <p className="text-[#3E3831] whitespace-pre-wrap">{m.message}</p>
                      </div>
                    ))}
                  </div>

                  {!['Closed'].includes(t.status) && (
                    <div className="flex gap-2 pt-2 border-t border-[#EFEAE1]">
                      <input
                        type="text"
                        value={replyDrafts[t.id] || ''}
                        onChange={(e) =>
                          setReplyDrafts((prev) => ({ ...prev, [t.id]: e.target.value }))
                        }
                        placeholder="Write a follow-up message..."
                        className="flex-1 h-9 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-xs"
                      />
                      <button
                        type="button"
                        disabled={sendingReplyId === t.id || !(replyDrafts[t.id] || '').trim()}
                        onClick={() => void handleReplySupportTicket(t.id)}
                        className="px-4 h-9 bg-[#9A7240] text-[#FAF8F5] text-xs font-semibold cursor-pointer disabled:opacity-50"
                      >
                        Reply
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* 6. PAYMENT HISTORY */}
      {tab === 'payments' && (
        <div className="bg-[#FFFFFF] border border-[#E6E0D6] overflow-x-auto">
          {payments.length === 0 ? (
            <div className="p-10 text-center text-sm text-[#5C554C]">No payment transactions yet.</div>
          ) : (
            <table className="w-full text-left text-sm">
              <thead className="bg-[#FAF8F5] border-b border-[#E6E0D6] text-xs text-[#5C554C]">
                <tr>
                  <th className="py-3 px-4 font-semibold">Date</th>
                  <th className="py-3 px-4 font-semibold">Booking ID</th>
                  <th className="py-3 px-4 font-semibold">Gateway Order</th>
                  <th className="py-3 px-4 font-semibold">Method</th>
                  <th className="py-3 px-4 font-semibold">Status</th>
                  <th className="py-3 px-4 font-semibold text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFEAE1]">
                {payments.map((p) => (
                  <tr key={p.id} className="hover:bg-[#FAF8F5]">
                    <td className="py-3 px-4 tabular-nums text-xs text-[#5C554C]">
                      {p.createdAt.slice(0, 10)}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs font-semibold">{p.bookingCode}</td>
                    <td className="py-3 px-4 font-mono text-xs text-[#5C554C]">{p.gatewayOrderId}</td>
                    <td className="py-3 px-4">{p.method}</td>
                    <td className="py-3 px-4 font-medium">{p.status}</td>
                    <td className="py-3 px-4 text-right tabular-nums font-semibold">
                      &#8377;{p.amount.toLocaleString('en-IN')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* 7. EMAIL RECEIPTS */}
      {tab === 'emails' && (
        <div className="space-y-4">
          {emails.length === 0 ? (
            <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-10 text-center text-sm text-[#5C554C]">
              No notification emails recorded yet.
            </div>
          ) : (
            emails.map((em) => (
              <div key={em.id} className="bg-[#FFFFFF] border border-[#E6E0D6] p-5">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 mb-3 border-b border-[#EFEAE1]">
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#141210]">
                    <Mail className="w-4 h-4 text-[#9A7240]" />
                    <span>{em.subject}</span>
                  </div>
                  <span className="text-xs text-[#6B6257] tabular-nums">
                    {em.createdAt.slice(0, 16).replace('T', ' ')} &middot; {em.deliveryProvider} ({em.deliveryStatus})
                  </span>
                </div>
                <pre className="text-xs font-sans whitespace-pre-wrap text-[#4A433B] leading-relaxed">
                  {em.textBody}
                </pre>
              </div>
            ))
          )}
        </div>
      )}

      {/* 8. MY PROFILE */}
      {tab === 'profile' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          <form onSubmit={handleUpdateProfile} className="bg-[#FFFFFF] border border-[#E6E0D6] p-6 space-y-4">
            <h2 className="font-display text-2xl font-medium">Personal Information</h2>
            <div>
              <label className="block text-xs font-semibold text-[#4A433B] mb-1.5">Full Name</label>
              <input
                type="text"
                required
                value={profileName}
                onChange={(e) => setProfileName(e.target.value)}
                className="w-full h-11 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#4A433B] mb-1.5">Phone Number</label>
              <input
                type="tel"
                required
                value={profilePhone}
                onChange={(e) => setProfilePhone(e.target.value)}
                className="w-full h-11 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
              />
            </div>
            <button
              type="submit"
              className="px-5 py-2.5 bg-[#141210] text-[#FAF8F5] text-xs font-semibold cursor-pointer"
            >
              Save Profile
            </button>
          </form>

          <form onSubmit={handleChangePassword} className="bg-[#FFFFFF] border border-[#E6E0D6] p-6 space-y-4">
            <h2 className="font-display text-2xl font-medium">Update Password</h2>
            <input
              type="password"
              required
              placeholder="Current Password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full h-11 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
            />
            <input
              type="password"
              required
              minLength={8}
              placeholder="New Password (min 8 chars)"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full h-11 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
            />
            <input
              type="password"
              required
              minLength={8}
              placeholder="Confirm New Password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="w-full h-11 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
            />
            <button
              type="submit"
              className="px-5 py-2.5 bg-[#9A7240] text-[#FAF8F5] text-xs font-semibold cursor-pointer"
            >
              Change Password
            </button>
          </form>
        </div>
      )}

      {/* Booking Details Modal (Never displays internal room number) */}
      {selectedBooking && (
        <div className="fixed inset-0 z-50 bg-[#141210]/60 flex items-center justify-center p-4">
          <div className="bg-[#FFFFFF] border border-[#E6E0D6] max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 sm:p-8 space-y-5">
            <div className="flex items-start justify-between border-b border-[#EFEAE1] pb-4">
              <div>
                <p className="text-xs font-mono text-[#7D5B30]">{selectedBooking.bookingCode}</p>
                <h3 className="font-display text-2xl font-medium text-[#141210]">
                  Booking Confirmation &amp; Summary
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedBooking(null)}
                aria-label="Close booking details"
                className="p-1 text-[#5C554C] hover:text-[#141210] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
              <div className="md:col-span-7 space-y-2.5 text-sm">
                <div className="flex justify-between">
                  <span className="text-[#5C554C]">Guest</span>
                  <span className="font-medium">{selectedBooking.guestName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#5C554C]">Room Category</span>
                  <span className="font-semibold">
                    {selectedBooking.categoryName} ({selectedBooking.roomsCount})
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#5C554C]">Check-In / Check-Out</span>
                  <span className="tabular-nums">
                    {selectedBooking.checkInDate} &rarr; {selectedBooking.checkOutDate}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#5C554C]">Guests</span>
                  <span className="tabular-nums">
                    {selectedBooking.adults} Adult(s), {selectedBooking.children} Child(ren)
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#5C554C]">Room Subtotal</span>
                  <span className="tabular-nums">
                    &#8377;{selectedBooking.subtotalAmount.toLocaleString('en-IN')}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#5C554C]">Hospitality GST</span>
                  <span className="tabular-nums">
                    &#8377;{selectedBooking.taxAmount.toLocaleString('en-IN')}
                  </span>
                </div>
                {selectedBooking.discountAmount > 0 && selectedBooking.couponCode && (
                  <>
                    <div className="flex justify-between text-[#5C554C]">
                      <span>Original Total</span>
                      <span className="tabular-nums line-through text-[#8C8174]">
                        &#8377;{selectedBooking.originalAmount.toLocaleString('en-IN')}
                      </span>
                    </div>
                    <div className="flex justify-between text-[#15803D] font-medium">
                      <span>Coupon Applied ({selectedBooking.couponCode})</span>
                      <span className="tabular-nums">
                        -&#8377;{selectedBooking.discountAmount.toLocaleString('en-IN')}
                      </span>
                    </div>
                  </>
                )}
                <div className="flex justify-between pt-2 border-t border-[#EFEAE1] font-semibold">
                  <span>
                    {selectedBooking.paymentStatus === 'Paid' ? 'Final Paid Amount' : 'Total Amount'}
                  </span>
                  <span className="tabular-nums">
                    &#8377;{selectedBooking.totalAmount.toLocaleString('en-IN')}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#5C554C]">Payment Status</span>
                  <span>{selectedBooking.paymentStatus}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#5C554C]">Booking Status</span>
                  <span className="font-semibold">{selectedBooking.bookingStatus}</span>
                </div>
                {selectedBooking.specialRequests && (
                  <div className="pt-2 border-t border-[#EFEAE1] text-xs text-[#5C554C]">
                    <strong>Special Requests:</strong> {selectedBooking.specialRequests}
                  </div>
                )}
                {selectedBooking.bookingStatus === 'Cancelled' && (
                  <div className="pt-2 border-t border-[#EFEAE1] text-xs text-[#15803D] space-y-1">
                    <div>
                      <strong>Refund Status:</strong> {selectedBooking.refundStatus || 'Processed'} (&#8377;
                      {(selectedBooking.refundAmount ?? 0).toLocaleString('en-IN')})
                    </div>
                    {selectedBooking.refundReference && (
                      <div className="font-mono text-[11px] text-[#5C554C]">
                        Ref: {selectedBooking.refundReference}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="md:col-span-5 flex flex-col items-center bg-[#FAF8F5] border border-[#E6E0D6] p-4 space-y-2.5 text-center">
                {selectedBooking.qrToken ? (
                  <>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[#7D5B30]">
                      Reception QR Pass
                    </p>
                    <QrCodeGraphic
                      qrToken={selectedBooking.qrToken}
                      bookingCode={selectedBooking.bookingCode}
                      size={148}
                    />
                  </>
                ) : (
                  <p className="text-xs text-[#6B6257] py-6">
                    QR Pass generates upon verified payment confirmation.
                  </p>
                )}
              </div>
            </div>

            <div className="flex flex-wrap justify-end gap-2.5 pt-4 border-t border-[#EFEAE1]">
              {['Paid', 'Refunded', 'Partially Refunded'].includes(selectedBooking.paymentStatus) && (
                <>
                  <button
                    type="button"
                    disabled={resendingBookingId === selectedBooking.id}
                    onClick={() => void handleResendConfirmation(selectedBooking)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border border-[#D8D0C4] hover:border-[#141210] cursor-pointer disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {resendingBookingId === selectedBooking.id ? 'Sending...' : 'Retry Confirmation Email'}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void downloadFile(
                        `/api/customer/bookings/${selectedBooking.id}/invoice/pdf`,
                        `${selectedBooking.invoiceNumber || selectedBooking.bookingCode}-Invoice.pdf`
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#9A7240] text-[#FAF8F5] cursor-pointer"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    Download PDF Invoice
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border border-[#D8D0C4] cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                Print
              </button>
              <button
                type="button"
                onClick={() => setSelectedBooking(null)}
                className="px-4 py-2 text-xs font-semibold bg-[#141210] text-[#FAF8F5] cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* QR Pass Quick Modal */}
      {qrModalBooking && qrModalBooking.qrToken && (
        <div className="fixed inset-0 z-50 bg-[#141210]/60 flex items-center justify-center p-4">
          <div className="bg-[#FFFFFF] border border-[#E6E0D6] max-w-sm w-full p-6 text-center space-y-4">
            <div className="flex items-center justify-between border-b border-[#EFEAE1] pb-3">
              <div className="text-left">
                <p className="text-[11px] font-mono text-[#7D5B30]">{qrModalBooking.bookingCode}</p>
                <h3 className="font-display text-2xl">Reception Check-In QR</h3>
              </div>
              <button type="button" onClick={() => setQrModalBooking(null)} className="cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <QrCodeGraphic
              qrToken={qrModalBooking.qrToken}
              bookingCode={qrModalBooking.bookingCode}
              size={210}
            />
            <p className="text-xs text-[#5C554C] leading-relaxed">
              Present this QR code or Booking ID at the Blissful Abodes reception desk during arrival.
            </p>
          </div>
        </div>
      )}

      {/* Cancel Booking Confirmation Modal */}
      {cancelConfirmBooking && (
        <div className="fixed inset-0 z-50 bg-[#141210]/60 flex items-center justify-center p-4">
          <div className="bg-[#FFFFFF] border border-[#E6E0D6] max-w-md w-full p-6 space-y-4">
            <h3 className="font-display text-2xl text-[#141210]">Cancel Reservation?</h3>
            <p className="text-sm text-[#5C554C] leading-relaxed">
              Confirm cancellation of booking <strong className="font-mono">{cancelConfirmBooking.bookingCode}</strong> ({cancelConfirmBooking.categoryName}). Eligible refunds are automatically processed per our cancellation policy.
            </p>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setCancelConfirmBooking(null)}
                className="px-4 py-2 text-xs font-semibold border border-[#D8D0C4] cursor-pointer"
              >
                Keep Reservation
              </button>
              <button
                type="button"
                disabled={cancelling}
                onClick={handleCancelBooking}
                className="px-5 py-2 text-xs font-semibold bg-[#991B1B] text-[#FFFFFF] cursor-pointer disabled:opacity-60"
              >
                {cancelling ? 'Processing...' : 'Confirm Cancellation'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modification Request Modal */}
      {modTarget && (
        <div className="fixed inset-0 z-50 bg-[#141210]/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleSubmitModification}
            className="bg-[#FFFFFF] border border-[#E6E0D6] max-w-md w-full p-6 space-y-4"
          >
            <div className="flex justify-between items-center border-b border-[#EFEAE1] pb-3">
              <div>
                <p className="text-xs font-mono text-[#7D5B30]">{modTarget.bookingCode}</p>
                <h3 className="font-display text-2xl">Request Stay Modification</h3>
              </div>
              <button type="button" onClick={() => setModTarget(null)} className="cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Modification Type</label>
              <select
                value={modType}
                onChange={(e) => setModType(e.target.value)}
                className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
              >
                <option value="Date Change Request">Date Change Request</option>
                <option value="Guest Count Update">Guest Count Update</option>
                <option value="Early Check-In / Late Check-Out">Early Check-In / Late Check-Out</option>
                <option value="Special Room Preference">Special Room Preference</option>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Requested Check-In</label>
                <input
                  type="date"
                  value={modCheckIn}
                  onChange={(e) => setModCheckIn(e.target.value)}
                  className="w-full h-10 px-2.5 border border-[#D8D0C4] bg-[#FAF8F5] text-xs tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Requested Check-Out</label>
                <input
                  type="date"
                  value={modCheckOut}
                  onChange={(e) => setModCheckOut(e.target.value)}
                  className="w-full h-10 px-2.5 border border-[#D8D0C4] bg-[#FAF8F5] text-xs tabular-nums"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Adults</label>
                <input
                  type="number"
                  min={1}
                  max={12}
                  value={modAdults}
                  onChange={(e) => setModAdults(Math.max(1, Number(e.target.value)))}
                  className="w-full h-10 px-2.5 border border-[#D8D0C4] bg-[#FAF8F5] text-xs tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Children</label>
                <input
                  type="number"
                  min={0}
                  max={10}
                  value={modChildren}
                  onChange={(e) => setModChildren(Math.max(0, Number(e.target.value)))}
                  className="w-full h-10 px-2.5 border border-[#D8D0C4] bg-[#FAF8F5] text-xs tabular-nums"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Modification Notes</label>
              <textarea
                rows={3}
                required
                minLength={4}
                value={modNotes}
                onChange={(e) => setModNotes(e.target.value)}
                placeholder="Share preferred arrival times or stay adjustments..."
                className="w-full p-2.5 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
              />
            </div>

            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setModTarget(null)}
                className="px-4 py-2 text-xs font-semibold border border-[#D8D0C4] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingMod}
                className="px-5 py-2 text-xs font-semibold bg-[#141210] text-[#FAF8F5] cursor-pointer disabled:opacity-60"
              >
                {submittingMod ? 'Submitting...' : 'Submit Request'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Review Submission / Edit Modal with Stay Photo Upload */}
      {reviewTarget && (
        <div className="fixed inset-0 z-50 bg-[#141210]/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleSubmitReview}
            className="bg-[#FFFFFF] border border-[#E6E0D6] max-w-lg w-full max-h-[90vh] overflow-y-auto p-6 space-y-4"
          >
            <div className="flex justify-between items-start">
              <div>
                <h3 className="font-display text-2xl font-medium">
                  {editingExistingReview ? 'Edit Your Review' : `Review ${reviewTarget.categoryName}`}
                </h3>
                <p className="text-xs text-[#5C554C]">
                  Stay Reference: <span className="font-mono">{reviewTarget.bookingCode}</span>
                </p>
              </div>
              <button type="button" onClick={() => setReviewTarget(null)} className="cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1.5">Star Rating</label>
              <div className="flex items-center gap-2">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setReviewRating(n)}
                    className="p-1 cursor-pointer"
                  >
                    <Star
                      className={`w-6 h-6 ${n <= reviewRating ? 'fill-[#9A7240] text-[#9A7240]' : 'text-[#D8D0C4]'}`}
                    />
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1.5">Review Headline</label>
              <input
                type="text"
                required
                minLength={3}
                value={reviewTitle}
                onChange={(e) => setReviewTitle(e.target.value)}
                placeholder="Serene courtyard mornings"
                className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1.5">Your Review</label>
              <textarea
                rows={4}
                required
                minLength={10}
                value={reviewComment}
                onChange={(e) => setReviewComment(e.target.value)}
                placeholder="Share your experience of the suite, service, and sanctuary."
                className="w-full p-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1.5">
                Stay Photographs (Optional, up to 4)
              </label>
              <div className="flex flex-wrap items-center gap-2.5">
                {reviewPhotos.map((url, idx) => (
                  <div key={`${url}-${idx}`} className="relative w-16 h-16 border border-[#D8D0C4]">
                    <img src={url} alt="Stay upload" className="w-full h-full object-cover" />
                    <button
                      type="button"
                      onClick={() =>
                        setReviewPhotos((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="absolute -top-1.5 -right-1.5 w-5 h-5 bg-[#141210] text-white flex items-center justify-center text-[10px] cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
                {reviewPhotos.length < 4 && (
                  <label className="inline-flex items-center gap-1.5 px-3 py-2 border border-[#D8D0C4] bg-[#FAF8F5] text-xs font-semibold cursor-pointer">
                    <ImagePlus className="w-4 h-4 text-[#9A7240]" />
                    <span>{uploadingPhoto ? 'Uploading...' : 'Add Photo'}</span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={handleUploadReviewPhoto}
                      className="hidden"
                    />
                  </label>
                )}
              </div>
            </div>

            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setReviewTarget(null)}
                className="px-4 py-2 text-xs font-semibold border border-[#D8D0C4] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold bg-[#141210] text-[#FAF8F5] cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {editingExistingReview ? 'Update Review' : 'Submit Review'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

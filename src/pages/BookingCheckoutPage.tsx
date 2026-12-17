import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  CreditCard,
  Download,
  FileText,
  Lock,
  AlertTriangle,
  RefreshCw,
  Send,
  ShieldCheck,
  Tag,
  UserCheck,
  X,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useRouter } from '../context/RouterContext';
import { useToast } from '../context/ToastContext';
import { QrCodeGraphic } from '../components/QrCodeGraphic';
import type { PendingBookingDraft } from './HomePage';
import type {
  CouponDTO,
  CustomerBookingDTO,
  NightlyRateItem,
  PaymentMethod,
  RoomCategory,
} from '../types/hotel';

declare global {
  interface Window {
    Razorpay?: any;
  }
}

type EligibleCoupon = CouponDTO & { estimatedDiscount: number };

function loadRazorpayCheckoutScript(): Promise<boolean> {
  return new Promise((resolve) => {
    if (window.Razorpay) {
      resolve(true);
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export function BookingCheckoutPage({ draft }: { draft: PendingBookingDraft | null }) {
  const { user, apiFetch, downloadFile } = useAuth();
  const { navigate } = useRouter();
  const { showToast } = useToast();

  const [categories, setCategories] = useState<RoomCategory[]>([]);
  const [categoryId, setCategoryId] = useState(draft?.categoryId || '');
  const [checkInDate, setCheckInDate] = useState(
    draft?.checkInDate || new Date(Date.now() + 86400000).toISOString().slice(0, 10)
  );
  const [checkOutDate, setCheckOutDate] = useState(
    draft?.checkOutDate || new Date(Date.now() + 86400000 * 3).toISOString().slice(0, 10)
  );
  const [adults, setAdults] = useState(draft?.adults || 2);
  const [children, setChildren] = useState(draft?.children || 0);
  const [roomsCount, setRoomsCount] = useState(draft?.roomsCount || 1);

  const [guestName, setGuestName] = useState(user?.fullName || '');
  const [guestEmail, setGuestEmail] = useState(user?.email || '');
  const [guestPhone, setGuestPhone] = useState(user?.phone || '');
  const [specialRequests, setSpecialRequests] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('UPI');

  const [step, setStep] = useState<'details' | 'payment' | 'confirmed'>('details');
  const [submitting, setSubmitting] = useState(false);

  // Coupon state
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<{
    coupon: CouponDTO;
    discountAmount: number;
    totalAmount: number;
    originalAmount: number;
  } | null>(null);
  const [couponFeedback, setCouponFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [couponBusy, setCouponBusy] = useState(false);
  const [eligibleCoupons, setEligibleCoupons] = useState<EligibleCoupon[]>([]);
  const [offersExpanded, setOffersExpanded] = useState(true);

  const [activeBooking, setActiveBooking] = useState<CustomerBookingDTO | null>(null);
  const [paymentOrder, setPaymentOrder] = useState<{
    orderId: string;
    amountPaise: number;
    currency: string;
    keyId: string | null;
    gatewayMode: 'razorpay_live' | 'sandbox_verification';
  } | null>(null);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [emailNotice, setEmailNotice] = useState<string | null>(null);
  const [resendingEmail, setResendingEmail] = useState(false);
  const [serverPricing, setServerPricing] = useState<{
    taxRate: number;
    subtotalAmount: number;
    taxAmount: number;
    totalAmount: number;
    nightlyBreakdown: NightlyRateItem[];
  } | null>(null);
  const [availabilityWarning, setAvailabilityWarning] = useState<string | null>(null);

  useEffect(() => {
    if (user) {
      setGuestName((v) => v || user.fullName);
      setGuestEmail((v) => v || user.email);
      setGuestPhone((v) => v || user.phone);
    }
  }, [user]);

  useEffect(() => {
    fetch('/api/rooms/categories')
      .then((r) => r.json())
      .then((d) => {
        const list = (d.categories || []) as RoomCategory[];
        setCategories(list);
        if (!categoryId && list.length > 0) {
          setCategoryId(list[0].id);
        }
      })
      .catch(() => {});
  }, [categoryId]);

  const selectedCategory = useMemo(
    () => categories.find((c) => c.id === categoryId) || null,
    [categories, categoryId]
  );

  const nights = useMemo(() => {
    if (!checkInDate || !checkOutDate || checkOutDate <= checkInDate) return 0;
    const ms = new Date(`${checkOutDate}T00:00:00Z`).getTime() - new Date(`${checkInDate}T00:00:00Z`).getTime();
    return Math.round(ms / (1000 * 60 * 60 * 24));
  }, [checkInDate, checkOutDate]);

  useEffect(() => {
    if (step !== 'details' || !categoryId || nights < 1) {
      setServerPricing(null);
      setAvailabilityWarning(null);
      return;
    }
    let active = true;
    const qs = new URLSearchParams({
      checkIn: checkInDate,
      checkOut: checkOutDate,
      adults: String(adults),
      children: String(children),
      roomsCount: String(roomsCount),
      categoryId,
    });
    fetch(`/api/rooms/search?${qs.toString()}`)
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!active) return;
        if (!r.ok) {
          setServerPricing(null);
          setAvailabilityWarning(d.error || null);
          return;
        }
        const match = (d.results || [])[0];
        if (match?.pricing) {
          setServerPricing(match.pricing);
          setAvailabilityWarning(null);
        } else {
          setServerPricing(null);
          setAvailabilityWarning(
            'Selected room count or occupancy may not be available for these exact dates.'
          );
        }
      })
      .catch(() => {
        if (active) setServerPricing(null);
      });
    return () => {
      active = false;
    };
  }, [step, categoryId, checkInDate, checkOutDate, adults, children, roomsCount, nights]);

  const pricing = useMemo(() => {
    if (!selectedCategory || nights < 1) return null;
    const subtotal = serverPricing
      ? serverPricing.subtotalAmount
      : Math.round(selectedCategory.pricePerNight * nights * roomsCount);
    const avgRate = subtotal / Math.max(1, nights * roomsCount);
    const taxRate = serverPricing ? serverPricing.taxRate : avgRate > 7500 ? 0.18 : 0.12;
    const taxAmount = serverPricing ? serverPricing.taxAmount : Math.round(subtotal * taxRate);
    const originalTotal = serverPricing ? serverPricing.totalAmount : subtotal + taxAmount;
    const discountAmount = appliedCoupon ? appliedCoupon.discountAmount : 0;
    return {
      subtotal,
      taxRate,
      taxAmount,
      originalTotal,
      discountAmount,
      total: Math.max(0, originalTotal - discountAmount),
      nightlyBreakdown: serverPricing?.nightlyBreakdown || [],
    };
  }, [selectedCategory, nights, roomsCount, appliedCoupon, serverPricing]);

  const fetchEligibleCoupons = useCallback(async () => {
    if (!user || user.role !== 'CUSTOMER' || !categoryId || nights < 1) {
      setEligibleCoupons([]);
      return;
    }
    try {
      const qs = new URLSearchParams({
        categoryId,
        checkInDate,
        checkOutDate,
        roomsCount: String(roomsCount),
      });
      const res = await apiFetch<{ coupons: EligibleCoupon[] }>(`/api/coupons/eligible?${qs.toString()}`);
      setEligibleCoupons(res.coupons || []);
    } catch {
      setEligibleCoupons([]);
    }
  }, [user, categoryId, checkInDate, checkOutDate, roomsCount, nights, apiFetch]);

  useEffect(() => {
    if (step === 'details') {
      void fetchEligibleCoupons();
    }
  }, [step, fetchEligibleCoupons]);

  // Re-validate currently applied coupon if stay dates, category, or room count change on Step 1
  useEffect(() => {
    if (step !== 'details' || !appliedCoupon || !categoryId || nights < 1 || !user || user.role !== 'CUSTOMER') {
      return;
    }
    let cancelled = false;
    const revalidate = async () => {
      try {
        const res = await apiFetch<{
          valid: boolean;
          coupon: CouponDTO;
          pricing: { originalAmount: number; discountAmount: number; totalAmount: number };
        }>('/api/coupons/validate', {
          method: 'POST',
          body: JSON.stringify({
            couponCode: appliedCoupon.coupon.couponCode,
            categoryId,
            checkInDate,
            checkOutDate,
            roomsCount,
          }),
        });
        if (!cancelled && res.valid) {
          setAppliedCoupon({
            coupon: res.coupon,
            discountAmount: res.pricing.discountAmount,
            totalAmount: res.pricing.totalAmount,
            originalAmount: res.pricing.originalAmount,
          });
          setCouponFeedback({
            type: 'success',
            message: `Coupon ${res.coupon.couponCode} applied — saving ₹${res.pricing.discountAmount.toLocaleString('en-IN')}.`,
          });
        }
      } catch (err) {
        if (!cancelled) {
          setAppliedCoupon(null);
          setCouponFeedback({
            type: 'error',
            message: err instanceof Error ? err.message : 'Coupon is no longer eligible for updated stay details.',
          });
        }
      }
    };
    void revalidate();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categoryId, checkInDate, checkOutDate, roomsCount]);

  if (!user || user.role !== 'CUSTOMER') {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center">
        <h1 className="font-display text-3xl text-[#141210] mb-3">Guest Sign-In Required</h1>
        <p className="text-sm text-[#5C554C] mb-6">
          Please sign in with your customer account to reserve a room and view your bookings.
        </p>
        <button
          type="button"
          onClick={() => navigate('/login?redirect=/book')}
          className="px-6 py-3 bg-[#141210] text-[#FAF8F5] text-sm font-semibold cursor-pointer"
        >
          Sign In as Guest
        </button>
      </div>
    );
  }

  const handleApplyCouponInDetails = async (codeOverride?: string) => {
    const code = (codeOverride ?? couponInput).trim().toUpperCase();
    if (!code) {
      setCouponFeedback({ type: 'error', message: 'Please enter a coupon code.' });
      return;
    }
    if (!categoryId || nights < 1) {
      setCouponFeedback({ type: 'error', message: 'Select valid stay dates before applying a coupon.' });
      return;
    }
    setCouponBusy(true);
    setCouponFeedback(null);
    try {
      const res = await apiFetch<{
        valid: boolean;
        coupon: CouponDTO;
        pricing: { originalAmount: number; discountAmount: number; totalAmount: number };
      }>('/api/coupons/validate', {
        method: 'POST',
        body: JSON.stringify({
          couponCode: code,
          categoryId,
          checkInDate,
          checkOutDate,
          roomsCount,
        }),
      });
      setCouponInput(res.coupon.couponCode);
      setAppliedCoupon({
        coupon: res.coupon,
        discountAmount: res.pricing.discountAmount,
        totalAmount: res.pricing.totalAmount,
        originalAmount: res.pricing.originalAmount,
      });
      setCouponFeedback({
        type: 'success',
        message: `Coupon ${res.coupon.couponCode} applied — saving ₹${res.pricing.discountAmount.toLocaleString('en-IN')}.`,
      });
    } catch (err) {
      setAppliedCoupon(null);
      setCouponFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to apply coupon.',
      });
    } finally {
      setCouponBusy(false);
    }
  };

  const handleRemoveCouponInDetails = () => {
    setAppliedCoupon(null);
    setCouponInput('');
    setCouponFeedback(null);
  };

  const handleApplyOrRemoveCouponInPayment = async (nextCode: string) => {
    if (!activeBooking) return;
    const normalized = nextCode.trim().toUpperCase();
    setCouponBusy(true);
    setCouponFeedback(null);
    setPaymentError(null);
    try {
      const res = await apiFetch<{
        booking: CustomerBookingDTO;
        paymentOrder: {
          orderId: string;
          amountPaise: number;
          currency: string;
          keyId: string | null;
          gatewayMode: 'razorpay_live' | 'sandbox_verification';
        };
        message: string;
      }>(`/api/bookings/${activeBooking.id}/apply-coupon`, {
        method: 'POST',
        body: JSON.stringify({
          couponCode: normalized,
          paymentMethod,
        }),
      });
      setActiveBooking(res.booking);
      setPaymentOrder(res.paymentOrder);
      setCouponInput(res.booking.couponCode || '');
      if (res.booking.couponCode && res.booking.discountAmount > 0) {
        setCouponFeedback({
          type: 'success',
          message: `Coupon ${res.booking.couponCode} applied — saving ₹${res.booking.discountAmount.toLocaleString('en-IN')}.`,
        });
      } else {
        setCouponFeedback(null);
        setAppliedCoupon(null);
      }
      showToast(res.message);
    } catch (err) {
      setCouponFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to update coupon.',
      });
    } finally {
      setCouponBusy(false);
    }
  };

  const handleConfirmDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCategory || nights < 1) {
      showToast('Please verify your dates and room category.', 'error');
      return;
    }
    setSubmitting(true);
    setPaymentError(null);
    try {
      const res = await apiFetch<{
        booking: CustomerBookingDTO;
        paymentOrder: {
          orderId: string;
          amountPaise: number;
          currency: string;
          keyId: string | null;
          gatewayMode: 'razorpay_live' | 'sandbox_verification';
        };
      }>('/api/bookings/initiate', {
        method: 'POST',
        body: JSON.stringify({
          categoryId,
          checkInDate,
          checkOutDate,
          adults,
          children,
          roomsCount,
          guestName,
          guestEmail,
          guestPhone,
          specialRequests,
          paymentMethod,
          couponCode: appliedCoupon?.coupon.couponCode || '',
        }),
      });
      setActiveBooking(res.booking);
      setPaymentOrder(res.paymentOrder);
      setCouponInput(res.booking.couponCode || '');
      if (res.booking.couponCode && res.booking.discountAmount > 0) {
        setCouponFeedback({
          type: 'success',
          message: `Coupon ${res.booking.couponCode} applied — saving ₹${res.booking.discountAmount.toLocaleString('en-IN')}.`,
        });
      } else {
        setCouponFeedback(null);
      }
      setStep('payment');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to reserve selected rooms.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLaunchRazorpayCheckout = async () => {
    if (!activeBooking || !paymentOrder || !paymentOrder.keyId) return;
    setSubmitting(true);
    setPaymentError(null);
    const loaded = await loadRazorpayCheckoutScript();
    if (!loaded || !window.Razorpay) {
      setSubmitting(false);
      setPaymentError('Unable to load Razorpay Checkout SDK. Please check network connectivity.');
      return;
    }

    const rzp = new window.Razorpay({
      key: paymentOrder.keyId,
      amount: paymentOrder.amountPaise,
      currency: paymentOrder.currency,
      name: 'Blissful Abodes',
      description: `${activeBooking.categoryName} (${activeBooking.bookingCode})`,
      order_id: paymentOrder.orderId,
      prefill: {
        name: activeBooking.guestName,
        email: activeBooking.guestEmail,
        contact: activeBooking.guestPhone,
      },
      handler: async (response: {
        razorpay_order_id: string;
        razorpay_payment_id: string;
        razorpay_signature: string;
      }) => {
        try {
          const verified = await apiFetch<{
            verified: boolean;
            booking: CustomerBookingDTO;
            emailDelivery?: { provider: string; status: string };
          }>('/api/payments/verify', {
            method: 'POST',
            body: JSON.stringify({
              bookingId: activeBooking.id,
              razorpay_order_id: response.razorpay_order_id,
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_signature: response.razorpay_signature,
              method: paymentMethod,
            }),
          });
          setActiveBooking(verified.booking);
          setEmailNotice(
            verified.emailDelivery?.provider === 'aws_ses'
              ? 'Confirmation email dispatched via Amazon SES.'
              : 'Confirmation email recorded in your Customer Email Receipts.'
          );
          setStep('confirmed');
          showToast('Payment verified and reservation confirmed.');
        } catch (err) {
          setPaymentError(err instanceof Error ? err.message : 'Payment verification failed.');
        } finally {
          setSubmitting(false);
        }
      },
      modal: {
        ondismiss: () => {
          setSubmitting(false);
          setPaymentError('Checkout was closed before payment completed. You can retry safely below.');
        },
      },
    });
    rzp.on('payment.failed', (resp: any) => {
      setSubmitting(false);
      setPaymentError(resp?.error?.description || 'Payment failed. Please retry.');
    });
    rzp.open();
  };

  const handleSandboxGatewayOutcome = async (outcome: 'success' | 'failure') => {
    if (!activeBooking || !paymentOrder) return;
    setSubmitting(true);
    setPaymentError(null);
    try {
      const res = await apiFetch<{
        verified: boolean;
        booking: CustomerBookingDTO;
        emailDelivery?: { provider: string; status: string };
      }>('/api/payments/sandbox-gateway-callback', {
        method: 'POST',
        body: JSON.stringify({
          bookingId: activeBooking.id,
          orderId: paymentOrder.orderId,
          method: paymentMethod,
          simulateOutcome: outcome,
        }),
      });
      setActiveBooking(res.booking);
      setEmailNotice(
        res.emailDelivery?.provider === 'aws_ses'
          ? 'Confirmation email dispatched via Amazon SES.'
          : 'Confirmation email generated and saved to your Customer Email Receipts.'
      );
      setStep('confirmed');
      showToast('Payment signature verified and booking confirmed.');
    } catch (err: any) {
      if (err?.data?.booking) {
        setActiveBooking(err.data.booking);
      }
      setPaymentError(err instanceof Error ? err.message : 'Payment authorization failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRetryPayment = async () => {
    if (!activeBooking) return;
    setSubmitting(true);
    setPaymentError(null);
    try {
      const res = await apiFetch<{
        booking: CustomerBookingDTO;
        paymentOrder: {
          orderId: string;
          amountPaise: number;
          currency: string;
          keyId: string | null;
          gatewayMode: 'razorpay_live' | 'sandbox_verification';
        };
      }>('/api/payments/retry', {
        method: 'POST',
        body: JSON.stringify({
          bookingId: activeBooking.id,
          paymentMethod,
        }),
      });
      setActiveBooking(res.booking);
      setPaymentOrder(res.paymentOrder);
      showToast('Fresh payment order initialized for your reservation.');
    } catch (err) {
      setPaymentError(err instanceof Error ? err.message : 'Unable to retry payment.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendConfirmation = async () => {
    if (!activeBooking) return;
    setResendingEmail(true);
    try {
      const res = await apiFetch<{
        emailDelivery: { provider: string; status: string; errorMessage?: string | null };
        message: string;
      }>(`/api/bookings/${activeBooking.id}/resend-confirmation`, { method: 'POST' });
      if (res.emailDelivery.status === 'FAILED') {
        setEmailNotice(res.emailDelivery.errorMessage || 'Email delivery encountered an issue.');
        showToast('Email delivery failed. Recorded in Email Receipts.', 'error');
      } else {
        setEmailNotice(
          res.emailDelivery.provider === 'aws_ses'
            ? 'Confirmation email with QR Pass and PDF Invoice dispatched via Amazon SES.'
            : 'Confirmation email with QR Pass and PDF Invoice recorded in your Customer Email Receipts.'
        );
        showToast('Confirmation bundle dispatched.');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to resend confirmation.', 'error');
    } finally {
      setResendingEmail(false);
    }
  };

  const renderCouponPanel = (mode: 'details' | 'payment') => {
    const activeCode = mode === 'details' ? appliedCoupon?.coupon.couponCode : activeBooking?.couponCode;
    const activeDiscount = mode === 'details' ? appliedCoupon?.discountAmount || 0 : activeBooking?.discountAmount || 0;

    return (
      <div className="border border-[#E6E0D6] bg-[#FAF8F5] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold tracking-wider text-[#4A433B]">
            <Tag className="w-3.5 h-3.5 text-[#9A7240]" />
            <span>COUPON / DISCOUNT CODE</span>
          </div>
          {activeCode && (
            <button
              type="button"
              disabled={couponBusy}
              onClick={() =>
                mode === 'details'
                  ? handleRemoveCouponInDetails()
                  : void handleApplyOrRemoveCouponInPayment('')
              }
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#991B1B] hover:underline cursor-pointer disabled:opacity-50"
            >
              <X className="w-3 h-3" />
              REMOVE COUPON
            </button>
          )}
        </div>

        <div className="flex gap-2">
          <input
            type="text"
            value={couponInput}
            onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
            placeholder="Enter promo code (e.g. BLISS15)"
            className="flex-1 h-10 px-3 border border-[#D8D0C4] bg-[#FFFFFF] text-xs font-mono uppercase focus:outline-none focus:border-[#9A7240]"
          />
          <button
            type="button"
            disabled={couponBusy || !couponInput.trim()}
            onClick={() =>
              mode === 'details'
                ? void handleApplyCouponInDetails()
                : void handleApplyOrRemoveCouponInPayment(couponInput)
            }
            className="px-4 h-10 bg-[#141210] hover:bg-[#2B2622] text-[#FAF8F5] text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            {couponBusy ? 'Applying...' : 'APPLY'}
          </button>
        </div>

        {couponFeedback && (
          <div
            className={`px-3 py-2 text-xs border ${
              couponFeedback.type === 'success'
                ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#15803D]'
                : 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
            }`}
          >
            {couponFeedback.message}
          </div>
        )}

        {activeCode && activeDiscount > 0 && !couponFeedback && (
          <div className="px-3 py-2 text-xs border bg-[#F0FDF4] border-[#BBF7D0] text-[#15803D]">
            Coupon {activeCode} applied — saving ₹{activeDiscount.toLocaleString('en-IN')}.
          </div>
        )}

        {eligibleCoupons.length > 0 && (
          <div className="pt-2 border-t border-[#E6E0D6]">
            <button
              type="button"
              onClick={() => setOffersExpanded((v) => !v)}
              className="w-full flex items-center justify-between text-xs font-semibold text-[#7D5B30] cursor-pointer"
            >
              <span>Available Offers ({eligibleCoupons.length})</span>
              {offersExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
            {offersExpanded && (
              <div className="mt-2.5 space-y-2 max-h-48 overflow-y-auto pr-1">
                {eligibleCoupons.map((offer) => {
                  const isApplied = activeCode === offer.couponCode;
                  const discountLabel =
                    offer.discountType === 'PERCENTAGE'
                      ? `${offer.discountValue}% OFF${
                          offer.maxDiscount ? ` (up to ₹${offer.maxDiscount.toLocaleString('en-IN')})` : ''
                        }`
                      : `₹${offer.discountValue.toLocaleString('en-IN')} OFF`;

                  return (
                    <div
                      key={offer.id}
                      className={`p-2.5 bg-[#FFFFFF] border flex items-center justify-between gap-3 ${
                        isApplied ? 'border-[#9A7240]' : 'border-[#E6E0D6]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-bold text-[#141210]">{offer.couponCode}</span>
                          <span className="text-[11px] font-semibold text-[#9A7240]">{discountLabel}</span>
                        </div>
                        <p className="text-[11px] text-[#5C554C] truncate">{offer.description}</p>
                        <p className="text-[10px] text-[#8C8174]">
                          Est. savings ₹{offer.estimatedDiscount.toLocaleString('en-IN')} &middot; Valid till{' '}
                          {offer.expiryDate}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={couponBusy || isApplied}
                        onClick={() => {
                          setCouponInput(offer.couponCode);
                          if (mode === 'details') {
                            void handleApplyCouponInDetails(offer.couponCode);
                          } else {
                            void handleApplyOrRemoveCouponInPayment(offer.couponCode);
                          }
                        }}
                        className={`px-3 py-1.5 text-[11px] font-semibold shrink-0 cursor-pointer ${
                          isApplied
                            ? 'bg-[#EFEAE1] text-[#6B6257] cursor-default'
                            : 'bg-[#9A7240] text-[#FAF8F5] hover:bg-[#825E32]'
                        }`}
                      >
                        {isApplied ? 'Applied' : 'Apply'}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-8 py-10">
      <button
        type="button"
        onClick={() => navigate('/')}
        className="inline-flex items-center gap-2 text-xs font-semibold text-[#5C554C] hover:text-[#141210] mb-6 cursor-pointer"
      >
        <ArrowLeft className="w-4 h-4" />
        Back to Suites
      </button>

      {/* Progress Stepper */}
      <div className="flex items-center gap-4 text-xs font-semibold border-b border-[#E6E0D6] pb-4 mb-8">
        <span className={step === 'details' ? 'text-[#141210]' : 'text-[#9A7240]'}>
          01. Guest Details &amp; Summary
        </span>
        <span className="text-[#D8D0C4]">/</span>
        <span
          className={
            step === 'payment'
              ? 'text-[#141210]'
              : step === 'confirmed'
                ? 'text-[#9A7240]'
                : 'text-[#8C8174]'
          }
        >
          02. Payment Verification
        </span>
        <span className="text-[#D8D0C4]">/</span>
        <span className={step === 'confirmed' ? 'text-[#141210]' : 'text-[#8C8174]'}>
          03. Confirmation
        </span>
      </div>

      {step === 'details' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <form
            onSubmit={handleConfirmDetails}
            className="lg:col-span-7 bg-[#FFFFFF] border border-[#E6E0D6] p-6 sm:p-8 space-y-5"
          >
            <h1 className="font-display text-3xl font-medium text-[#141210]">
              Guest &amp; Reservation Details
            </h1>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-[#4A433B] mb-1.5">
                  Full Name
                </label>
                <input
                  type="text"
                  required
                  value={guestName}
                  onChange={(e) => setGuestName(e.target.value)}
                  className="w-full h-11 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm focus:outline-none focus:border-[#9A7240]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#4A433B] mb-1.5">
                  Mobile Number
                </label>
                <input
                  type="tel"
                  required
                  value={guestPhone}
                  onChange={(e) => setGuestPhone(e.target.value)}
                  className="w-full h-11 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm focus:outline-none focus:border-[#9A7240]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#4A433B] mb-1.5">
                Email Address (for booking confirmation)
              </label>
              <input
                type="email"
                required
                value={guestEmail}
                onChange={(e) => setGuestEmail(e.target.value)}
                className="w-full h-11 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm focus:outline-none focus:border-[#9A7240]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#4A433B] mb-1.5">
                Room Category
              </label>
              <select
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className="w-full h-11 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm focus:outline-none focus:border-[#9A7240]"
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} — &#8377;{c.pricePerNight.toLocaleString('en-IN')}/night (Max {c.maxOccupancy} guests)
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-[#4A433B] mb-1.5">
                  Check-In Date
                </label>
                <input
                  type="date"
                  required
                  value={checkInDate}
                  onChange={(e) => setCheckInDate(e.target.value)}
                  className="w-full h-11 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm tabular-nums focus:outline-none focus:border-[#9A7240]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#4A433B] mb-1.5">
                  Check-Out Date
                </label>
                <input
                  type="date"
                  required
                  value={checkOutDate}
                  onChange={(e) => setCheckOutDate(e.target.value)}
                  className="w-full h-11 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm tabular-nums focus:outline-none focus:border-[#9A7240]"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-semibold text-[#4A433B] mb-1.5">Adults</label>
                <input
                  type="number"
                  min={1}
                  max={12}
                  value={adults}
                  onChange={(e) => setAdults(Math.max(1, Number(e.target.value)))}
                  className="w-full h-11 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#4A433B] mb-1.5">Children</label>
                <input
                  type="number"
                  min={0}
                  max={10}
                  value={children}
                  onChange={(e) => setChildren(Math.max(0, Number(e.target.value)))}
                  className="w-full h-11 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#4A433B] mb-1.5">Rooms</label>
                <input
                  type="number"
                  min={1}
                  max={5}
                  value={roomsCount}
                  onChange={(e) => setRoomsCount(Math.max(1, Number(e.target.value)))}
                  className="w-full h-11 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm tabular-nums"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#4A433B] mb-1.5">
                Special Requests (Optional)
              </label>
              <textarea
                rows={3}
                value={specialRequests}
                onChange={(e) => setSpecialRequests(e.target.value)}
                placeholder="Airport pickup time, dietary preferences, celebration note..."
                className="w-full p-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm focus:outline-none focus:border-[#9A7240]"
              />
            </div>

            <button
              type="submit"
              disabled={submitting || !pricing}
              className="w-full py-3.5 bg-[#141210] hover:bg-[#2B2622] text-[#FAF8F5] text-sm font-semibold transition-colors cursor-pointer disabled:opacity-60"
            >
              {submitting ? 'Verifying Room Inventory...' : 'Confirm Details & Proceed to Payment'}
            </button>
          </form>

          {/* Summary Sidebar */}
          <aside className="lg:col-span-5 bg-[#FFFFFF] border border-[#E6E0D6] p-6 sm:p-8 space-y-5">
            <h2 className="font-display text-2xl font-medium text-[#141210] pb-3 border-b border-[#EFEAE1]">
              Booking Summary
            </h2>
            {selectedCategory && pricing ? (
              <div className="space-y-4 text-sm">
                <div className="space-y-2.5">
                  <div className="flex justify-between">
                    <span className="text-[#5C554C]">Suite Category</span>
                    <span className="font-semibold text-[#141210]">{selectedCategory.name}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#5C554C]">Check-In</span>
                    <span className="tabular-nums">{checkInDate} (2:00 PM)</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#5C554C]">Check-Out</span>
                    <span className="tabular-nums">{checkOutDate} (11:00 AM)</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#5C554C]">Duration &amp; Units</span>
                    <span className="tabular-nums">
                      {nights} Night(s) &times; {roomsCount} Room(s)
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#5C554C]">Guests</span>
                    <span className="tabular-nums">
                      {adults} Adult(s), {children} Child(ren)
                    </span>
                  </div>
                </div>

                {availabilityWarning && (
                  <div className="p-3 bg-[#FFFBEB] border border-[#FDE68A] text-xs text-[#92400E]">
                    {availabilityWarning}
                  </div>
                )}

                {pricing.nightlyBreakdown.length > 0 && (
                  <div className="pt-2 border-t border-[#EFEAE1] space-y-1.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6B6257]">
                      Nightly Rate Schedule ({roomsCount} room{roomsCount > 1 ? 's' : ''})
                    </p>
                    <div className="max-h-36 overflow-y-auto space-y-1 pr-1 text-xs">
                      {pricing.nightlyBreakdown.map((item) => (
                        <div key={item.date} className="flex justify-between text-[#5C554C]">
                          <span className="tabular-nums">
                            {item.date}{' '}
                            <span className="text-[10px] text-[#8C8174]">({item.ruleName})</span>
                          </span>
                          <span className="tabular-nums font-medium">
                            &#8377;{(item.rate * roomsCount).toLocaleString('en-IN')}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {renderCouponPanel('details')}

                <div className="pt-3 border-t border-[#EFEAE1] space-y-2">
                  <div className="flex justify-between text-[#5C554C]">
                    <span>Room Subtotal</span>
                    <span className="tabular-nums">&#8377;{pricing.subtotal.toLocaleString('en-IN')}</span>
                  </div>
                  <div className="flex justify-between text-[#5C554C]">
                    <span>Hospitality GST ({Math.round(pricing.taxRate * 100)}%)</span>
                    <span className="tabular-nums">&#8377;{pricing.taxAmount.toLocaleString('en-IN')}</span>
                  </div>
                  {pricing.discountAmount > 0 && appliedCoupon && (
                    <div className="flex justify-between text-[#15803D] font-medium">
                      <span>Coupon Discount ({appliedCoupon.coupon.couponCode})</span>
                      <span className="tabular-nums">
                        -&#8377;{pricing.discountAmount.toLocaleString('en-IN')}
                      </span>
                    </div>
                  )}
                  <div className="pt-2 border-t border-[#E6E0D6] flex justify-between items-baseline">
                    <span className="font-semibold text-[#141210]">Total Payable</span>
                    <div className="text-right">
                      {pricing.discountAmount > 0 && (
                        <span className="text-xs text-[#8C8174] line-through tabular-nums mr-2">
                          &#8377;{pricing.originalTotal.toLocaleString('en-IN')}
                        </span>
                      )}
                      <span className="text-2xl font-semibold tabular-nums text-[#141210]">
                        &#8377;{pricing.total.toLocaleString('en-IN')}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="pt-3 border-t border-[#EFEAE1] text-xs text-[#6B6257] leading-relaxed">
                  <strong>Cancellation Policy:</strong> Full refund up to 48 hours prior to check-in; 50% refund between 24 and 48 hours. Room numbers are assigned confidentially at check-in.
                </div>
              </div>
            ) : (
              <p className="text-sm text-[#6B6257]">Select valid dates to view itemized pricing.</p>
            )}
          </aside>
        </div>
      )}

      {step === 'payment' && activeBooking && paymentOrder && (
        <div className="max-w-2xl mx-auto bg-[#FFFFFF] border border-[#E6E0D6] p-6 sm:p-8 space-y-6">
          <div className="flex items-start justify-between gap-4 border-b border-[#EFEAE1] pb-5">
            <div>
              <p className="text-xs font-mono text-[#7D5B30]">
                Order Reference: {paymentOrder.orderId}
              </p>
              <h1 className="font-display text-3xl font-medium text-[#141210] mt-1">
                Complete Payment
              </h1>
              <p className="text-sm text-[#5C554C] mt-1">
                Booking ID <span className="font-mono font-semibold">{activeBooking.bookingCode}</span> &middot;{' '}
                {activeBooking.categoryName}
              </p>
            </div>
            <div className="text-right">
              <span className="text-xs text-[#6B6257] block">Amount Due</span>
              {activeBooking.discountAmount > 0 && (
                <span className="text-xs text-[#8C8174] line-through tabular-nums block">
                  &#8377;{activeBooking.originalAmount.toLocaleString('en-IN')}
                </span>
              )}
              <span className="text-2xl font-semibold tabular-nums text-[#141210]">
                &#8377;{activeBooking.totalAmount.toLocaleString('en-IN')}
              </span>
            </div>
          </div>

          <div className="bg-[#FAF8F5] border border-[#E6E0D6] p-4 space-y-1.5 text-xs">
            <div className="flex justify-between text-[#5C554C]">
              <span>Room Subtotal ({activeBooking.nights} nights &times; {activeBooking.roomsCount})</span>
              <span className="tabular-nums">&#8377;{activeBooking.subtotalAmount.toLocaleString('en-IN')}</span>
            </div>
            <div className="flex justify-between text-[#5C554C]">
              <span>Hospitality GST</span>
              <span className="tabular-nums">&#8377;{activeBooking.taxAmount.toLocaleString('en-IN')}</span>
            </div>
            {activeBooking.discountAmount > 0 && activeBooking.couponCode && (
              <div className="flex justify-between text-[#15803D] font-semibold">
                <span>Coupon Discount ({activeBooking.couponCode})</span>
                <span className="tabular-nums">
                  -&#8377;{activeBooking.discountAmount.toLocaleString('en-IN')}
                </span>
              </div>
            )}
            <div className="flex justify-between pt-1.5 border-t border-[#E6E0D6] font-semibold text-[#141210]">
              <span>Net Payable Amount</span>
              <span className="tabular-nums">&#8377;{activeBooking.totalAmount.toLocaleString('en-IN')}</span>
            </div>
          </div>

          {renderCouponPanel('payment')}

          <div>
            <h2 className="text-xs font-semibold tracking-wider text-[#4A433B] mb-3">
              SELECT PAYMENT METHOD
            </h2>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
              {(['UPI', 'Debit Card', 'Credit Card', 'Netbanking', 'Wallet'] as PaymentMethod[]).map((method) => (
                <button
                  key={method}
                  type="button"
                  onClick={() => setPaymentMethod(method)}
                  className={`py-3 px-2.5 text-xs font-semibold border transition-colors cursor-pointer ${
                    paymentMethod === method
                      ? 'bg-[#141210] text-[#FAF8F5] border-[#141210]'
                      : 'bg-[#FAF8F5] text-[#141210] border-[#D8D0C4] hover:border-[#9A7240]'
                  }`}
                >
                  {method}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-[#6B6257] mt-2">
              {paymentMethod === 'UPI' &&
                'Supports Google Pay, PhonePe, Paytm, BHIM, UPI ID (VPA), or Scan & Pay QR directly inside Razorpay Checkout.'}
              {(paymentMethod === 'Debit Card' || paymentMethod === 'Credit Card') &&
                'Authorize securely via PCI-DSS Razorpay Checkout with OTP / 3D Secure.'}
              {paymentMethod === 'Netbanking' &&
                'Connect to all major Indian commercial banks via encrypted bank portal.'}
              {paymentMethod === 'Wallet' &&
                'Authorize using supported Indian digital wallets inside Razorpay Checkout.'}
            </p>
          </div>

          <div className="bg-[#FAF8F5] border border-[#E6E0D6] p-4 flex items-start gap-3 text-xs text-[#4A433B]">
            <Lock className="w-4 h-4 text-[#9A7240] shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              Blissful Abodes never collects or stores card numbers, CVVs, or UPI PINs. Payment authorization is verified cryptographically via server-side HMAC-SHA256 signatures and webhooks before confirmation.
            </p>
          </div>

          {paymentError && (
            <div className="bg-[#FEF2F2] border border-[#FECACA] p-4 text-sm text-[#991B1B] space-y-3">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{paymentError}</span>
              </div>
              <button
                type="button"
                onClick={handleRetryPayment}
                disabled={submitting}
                className="inline-flex items-center gap-2 px-4 py-2 bg-[#991B1B] text-white text-xs font-semibold cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry Payment for {activeBooking.bookingCode}
              </button>
            </div>
          )}

          {paymentOrder.gatewayMode === 'razorpay_live' ? (
            <button
              type="button"
              onClick={handleLaunchRazorpayCheckout}
              disabled={submitting}
              className="w-full py-3.5 bg-[#9A7240] hover:bg-[#825E32] text-[#FAF8F5] text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
            >
              <CreditCard className="w-4 h-4" />
              {submitting ? 'Processing Razorpay Checkout...' : `Pay ₹${activeBooking.totalAmount.toLocaleString('en-IN')} via Razorpay (${paymentMethod})`}
            </button>
          ) : (
            <div className="border border-[#D8D0C4] bg-[#FAF8F5] p-5 space-y-4">
              <div className="flex items-start gap-2.5 text-xs text-[#5C554C]">
                <ShieldCheck className="w-4 h-4 text-[#9A7240] shrink-0 mt-0.5" />
                <div>
                  <strong className="text-[#141210] block mb-0.5">
                    Razorpay Sandbox Verification Mode
                  </strong>
                  Live Razorpay credentials (<code>RAZORPAY_KEY_ID</code>, <code>RAZORPAY_KEY_SECRET</code>) are not configured in server secrets yet. Test the exact server-side HMAC-SHA256 verification and payment-failure retry pipeline below.
                </div>
              </div>

              {activeBooking.bookingStatus !== 'Payment Failed' && (
                <div className="flex flex-col sm:flex-row gap-3">
                  <button
                    type="button"
                    onClick={() => handleSandboxGatewayOutcome('success')}
                    disabled={submitting}
                    className="flex-1 py-3 px-4 bg-[#141210] hover:bg-[#2B2622] text-[#FAF8F5] text-xs font-semibold cursor-pointer disabled:opacity-60"
                  >
                    {submitting
                      ? 'Verifying Signature...'
                      : `Complete Verified ${paymentMethod} Payment (₹${activeBooking.totalAmount.toLocaleString('en-IN')})`}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSandboxGatewayOutcome('failure')}
                    disabled={submitting}
                    className="py-3 px-4 border border-[#D8D0C4] hover:border-[#B91C1C] text-[#991B1B] text-xs font-semibold cursor-pointer disabled:opacity-60"
                  >
                    Simulate Payment Failure
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {step === 'confirmed' && activeBooking && (
        <div className="max-w-3xl mx-auto bg-[#FFFFFF] border border-[#E6E0D6] p-6 sm:p-8 space-y-6">
          <div className="flex items-center gap-3 text-[#15803D]">
            <CheckCircle2 className="w-7 h-7 shrink-0" />
            <div>
              <p className="text-xs font-semibold tracking-wider">RESERVATION CONFIRMED</p>
              <h1 className="font-display text-3xl text-[#141210]">
                Thank you, {activeBooking.guestName}
              </h1>
            </div>
          </div>

          <div className="bg-[#FAF8F5] border border-[#E6E0D6] p-4 text-xs text-[#4A433B] leading-relaxed">
            Your booking at Blissful Abodes has been successfully confirmed. Please present your booking confirmation QR code or Booking ID at the hotel reception during arrival.
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
            <div className="md:col-span-7 border border-[#E6E0D6] divide-y divide-[#EFEAE1] text-sm">
              <div className="p-3.5 flex justify-between bg-[#FAF8F5]">
                <span className="text-[#5C554C]">Booking ID</span>
                <span className="font-mono font-semibold text-[#141210]">{activeBooking.bookingCode}</span>
              </div>
              {activeBooking.invoiceNumber && (
                <div className="p-3.5 flex justify-between">
                  <span className="text-[#5C554C]">Invoice Number</span>
                  <span className="font-mono text-xs font-semibold text-[#141210]">
                    {activeBooking.invoiceNumber}
                  </span>
                </div>
              )}
              <div className="p-3.5 flex justify-between">
                <span className="text-[#5C554C]">Room Category</span>
                <span className="font-semibold">
                  {activeBooking.categoryName} ({activeBooking.roomsCount} room)
                </span>
              </div>
              <div className="p-3.5 flex justify-between">
                <span className="text-[#5C554C]">Stay Dates</span>
                <span className="tabular-nums">
                  {activeBooking.checkInDate} to {activeBooking.checkOutDate} ({activeBooking.nights} nights)
                </span>
              </div>
              <div className="p-3.5 flex justify-between">
                <span className="text-[#5C554C]">Guests</span>
                <span className="tabular-nums">
                  {activeBooking.adults} Adult(s), {activeBooking.children} Child(ren)
                </span>
              </div>
              {activeBooking.discountAmount > 0 && activeBooking.couponCode && (
                <>
                  <div className="p-3.5 flex justify-between">
                    <span className="text-[#5C554C]">Original Amount</span>
                    <span className="tabular-nums line-through text-[#8C8174]">
                      &#8377;{activeBooking.originalAmount.toLocaleString('en-IN')}
                    </span>
                  </div>
                  <div className="p-3.5 flex justify-between text-[#15803D] font-medium">
                    <span>Coupon Discount ({activeBooking.couponCode})</span>
                    <span className="tabular-nums">
                      -&#8377;{activeBooking.discountAmount.toLocaleString('en-IN')}
                    </span>
                  </div>
                </>
              )}
              <div className="p-3.5 flex justify-between">
                <span className="text-[#5C554C]">Amount Paid</span>
                <span className="font-semibold tabular-nums">
                  &#8377;{activeBooking.totalAmount.toLocaleString('en-IN')}
                </span>
              </div>
              <div className="p-3.5 flex justify-between">
                <span className="text-[#5C554C]">Payment &amp; Booking Status</span>
                <span className="font-semibold text-[#15803D]">
                  {activeBooking.paymentStatus} &middot; {activeBooking.bookingStatus}
                </span>
              </div>
            </div>

            <div className="md:col-span-5 flex flex-col items-center text-center bg-[#FAF8F5] border border-[#E6E0D6] p-5 space-y-3">
              <p className="text-[11px] font-semibold tracking-wider text-[#7D5B30] uppercase">
                Reception QR Pass
              </p>
              {activeBooking.qrToken ? (
                <QrCodeGraphic
                  qrToken={activeBooking.qrToken}
                  bookingCode={activeBooking.bookingCode}
                  size={170}
                />
              ) : (
                <p className="text-xs text-[#6B6257]">QR pass available in My Bookings.</p>
              )}
              <p className="text-[11px] text-[#6B6257]">
                Room assignment is finalized privately by Reception upon arrival.
              </p>
            </div>
          </div>

          {emailNotice && (
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-[#5C554C] bg-[#FAF8F5] border border-[#E6E0D6] p-3.5">
              <span>{emailNotice}</span>
              <button
                type="button"
                disabled={resendingEmail}
                onClick={handleResendConfirmation}
                className="inline-flex items-center gap-1.5 font-semibold text-[#7D5B30] hover:underline cursor-pointer disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                {resendingEmail ? 'Resending...' : 'Resend Email Bundle'}
              </button>
            </div>
          )}

          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() =>
                void downloadFile(
                  `/api/customer/bookings/${activeBooking.id}/invoice/pdf`,
                  `${activeBooking.invoiceNumber || activeBooking.bookingCode}-Invoice.pdf`
                )
              }
              className="inline-flex items-center gap-2 px-5 py-3 bg-[#9A7240] hover:bg-[#825E32] text-[#FAF8F5] text-xs font-semibold cursor-pointer"
            >
              <Download className="w-4 h-4" />
              Download PDF Invoice
            </button>
            <button
              type="button"
              onClick={() => navigate('/customer/dashboard?tab=pre-check-in')}
              className="inline-flex items-center gap-2 px-5 py-3 border border-[#9A7240] text-[#7D5B30] hover:bg-[#FAF8F5] text-xs font-semibold cursor-pointer"
            >
              <UserCheck className="w-4 h-4" />
              Online Pre-Check-In
            </button>
            <button
              type="button"
              onClick={() => navigate('/customer/dashboard')}
              className="inline-flex items-center gap-2 px-5 py-3 bg-[#141210] text-[#FAF8F5] text-xs font-semibold cursor-pointer"
            >
              <FileText className="w-4 h-4" />
              View in My Bookings
            </button>
            <button
              type="button"
              onClick={() => navigate('/')}
              className="px-5 py-3 border border-[#D8D0C4] text-[#141210] text-xs font-semibold cursor-pointer"
            >
              Return to Hotel Homepage
            </button>
          </div>
        </div>
      )}
    </div>
  );
}


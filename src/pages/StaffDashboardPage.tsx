import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  AlertTriangle,
  BedDouble,
  Calendar,
  Camera,
  CheckCircle2,
  CheckSquare,
  ClipboardCheck,
  DoorOpen,
  LayoutDashboard,
  LogIn,
  LogOut,
  Menu,
  MessageSquare,
  QrCode,
  Search,
  Sparkles,
  Upload,
  UserCheck,
  UserCircle,
  Wrench,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useRouter } from '../context/RouterContext';
import { useToast } from '../context/ToastContext';
import { NotificationBell } from '../components/NotificationBell';
import type {
  BookingModificationRequestDTO,
  HousekeepingStatus,
  MaintenanceCategory,
  MaintenanceRequestDTO,
  MaintenanceRequestStatus,
  PhysicalRoom,
  PreCheckInDTO,
  RoomStatus,
  StaffBookingDTO,
  SupportTicketDTO,
  SupportTicketStatus,
} from '../types/hotel';

type StaffTab =
  | 'overview'
  | 'qr-verify'
  | 'allocation'
  | 'pre-check-in'
  | 'checkins'
  | 'checkouts'
  | 'housekeeping'
  | 'maintenance'
  | 'support'
  | 'rooms'
  | 'calendar'
  | 'profile';

interface StaffRoomRow extends PhysicalRoom {
  activeMaintenance?: Array<{
    id: string;
    startDate: string;
    endDate: string;
    reason: string;
    status: string;
  }>;
  openMaintenanceRequests?: Array<{
    id: string;
    issue_category: string;
    priority: string;
    status: string;
    description: string;
  }>;
}

interface StaffPreCheckInRow extends PreCheckInDTO {
  categoryName: string;
  checkInDate: string;
  checkOutDate: string;
  bookingStatus: string;
}

interface QrVerifyResponse {
  outcome:
    | 'Booking Verified'
    | 'Payment Pending'
    | 'Booking Cancelled'
    | 'Invalid QR Code'
    | 'Already Checked In'
    | 'Booking Not Found';
  validForCheckIn: boolean;
  message: string;
  booking: StaffBookingDTO | null;
}

interface CalendarRoomRow {
  id: string;
  roomNumber: string;
  floor: number;
  status: RoomStatus;
  housekeepingStatus?: HousekeepingStatus;
  categoryId: string;
  categoryName: string;
  bookings: Array<{
    bookingId: string;
    bookingCode: string;
    guestName: string;
    checkInDate: string;
    checkOutDate: string;
    bookingStatus: string;
  }>;
  maintenance: Array<{
    id: string;
    startDate: string;
    endDate: string;
    reason: string;
  }>;
}

interface StaffCustomerItem {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  bookingsCount: number;
  latestCheckIn: string | null;
  latestCheckOut: string | null;
}

const ROOM_STATUSES: RoomStatus[] = [
  'Available',
  'Booked',
  'Occupied',
  'Under Maintenance',
  'Out of Service',
  'Cleaning Required',
];

const HOUSEKEEPING_FLOW: HousekeepingStatus[] = [
  'Cleaning Required',
  'Cleaning In Progress',
  'Cleaned',
  'Inspected',
  'Ready',
];

const MAINT_CATEGORIES: MaintenanceCategory[] = [
  'AC',
  'Plumbing',
  'Electrical',
  'TV / Appliances',
  'Other',
];

const MAINT_STATUSES: MaintenanceRequestStatus[] = [
  'Reported',
  'Assigned',
  'In Progress',
  'Completed',
];

function buildDateRange(startIso: string, days: number): string[] {
  const out: string[] = [];
  const base = new Date(`${startIso}T00:00:00Z`);
  for (let i = 0; i < days; i++) {
    const d = new Date(base.getTime() + i * 86400000);
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

export function StaffDashboardPage() {
  const { user, loading, apiFetch, refreshUser, logout } = useAuth();
  const { navigate } = useRouter();
  const { showToast } = useToast();

  const [tab, setTab] = useState<StaffTab>('overview');
  const [roomsSubView, setRoomsSubView] = useState<'inventory' | 'all-bookings' | 'guests'>('inventory');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [bookings, setBookings] = useState<StaffBookingDTO[]>([]);
  const [rooms, setRooms] = useState<StaffRoomRow[]>([]);
  const [calendarRooms, setCalendarRooms] = useState<CalendarRoomRow[]>([]);
  const [customers, setCustomers] = useState<StaffCustomerItem[]>([]);
  const [preCheckIns, setPreCheckIns] = useState<StaffPreCheckInRow[]>([]);
  const [modRequests, setModRequests] = useState<BookingModificationRequestDTO[]>([]);
  const [maintRequests, setMaintRequests] = useState<MaintenanceRequestDTO[]>([]);
  const [supportTickets, setSupportTickets] = useState<SupportTicketDTO[]>([]);
  const [calendarStart, setCalendarStart] = useState(() => new Date().toISOString().slice(0, 10));
  const [fetching, setFetching] = useState(true);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [dateFilter, setDateFilter] = useState('');

  // QR Scanner & Verification state
  const [qrInput, setQrInput] = useState('');
  const [qrResult, setQrResult] = useState<QrVerifyResponse | null>(null);
  const [verifyingQr, setVerifyingQr] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);

  // Room Allocation Modal
  const [allocateTarget, setAllocateTarget] = useState<StaffBookingDTO | null>(null);
  const [selectedRoomIds, setSelectedRoomIds] = useState<string[]>([]);

  // Room Operational Status Modal
  const [roomEditTarget, setRoomEditTarget] = useState<StaffRoomRow | null>(null);
  const [roomNextStatus, setRoomNextStatus] = useState<RoomStatus>('Available');
  const [roomNotes, setRoomNotes] = useState('');
  const [maintStart, setMaintStart] = useState('');
  const [maintEnd, setMaintEnd] = useState('');
  const [maintReason, setMaintReason] = useState('');

  // Housekeeping Filter & Notes
  const [hkFilter, setHkFilter] = useState<string>('ALL');

  // Pre-Check-In Staff Notes draft
  const [pciNotesDraft, setPciNotesDraft] = useState<Record<string, string>>({});

  // Modification request notes
  const [modNotesDraft, setModNotesDraft] = useState<Record<string, string>>({});

  // Maintenance Request Form + Edit drafts
  const [newMaintRoomId, setNewMaintRoomId] = useState('');
  const [newMaintCat, setNewMaintCat] = useState<MaintenanceCategory>('AC');
  const [newMaintPriority, setNewMaintPriority] = useState<'Low' | 'Medium' | 'High' | 'Urgent'>('Medium');
  const [newMaintDesc, setNewMaintDesc] = useState('');
  const [creatingMaint, setCreatingMaint] = useState(false);
  const [maintAssignDraft, setMaintAssignDraft] = useState<Record<string, string>>({});
  const [maintResDraft, setMaintResDraft] = useState<Record<string, string>>({});

  // Support Ticket Reply Drafts
  const [ticketReplyDraft, setTicketReplyDraft] = useState<Record<string, string>>({});
  const [ticketReplyStatus, setTicketReplyStatus] = useState<Record<string, SupportTicketStatus>>({});

  // My Profile state
  const [profileName, setProfileName] = useState('');
  const [profilePhone, setProfilePhone] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);

  useEffect(() => {
    if (user) {
      setProfileName(user.fullName || '');
      setProfilePhone(user.phone || '');
    }
  }, [user]);

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  useEffect(() => {
    if (tab !== 'qr-verify' && cameraActive) {
      stopCamera();
    }
  }, [tab, cameraActive, stopCamera]);

  const loadOperationalData = useCallback(async () => {
    setFetching(true);
    try {
      const endCal = buildDateRange(calendarStart, 14)[13];
      const [bRes, rRes, cRes, custRes, pciRes, modRes, mRes, tktRes] = await Promise.all([
        apiFetch<{ bookings: StaffBookingDTO[] }>('/api/staff/bookings'),
        apiFetch<{ rooms: StaffRoomRow[] }>('/api/staff/rooms'),
        apiFetch<{ rooms: CalendarRoomRow[] }>(
          `/api/staff/calendar?startDate=${calendarStart}&endDate=${endCal}`
        ),
        apiFetch<{ customers: StaffCustomerItem[] }>('/api/staff/customers'),
        apiFetch<{ preCheckIns: StaffPreCheckInRow[] }>('/api/staff/pre-check-ins'),
        apiFetch<{ requests: BookingModificationRequestDTO[] }>('/api/staff/modification-requests'),
        apiFetch<{ requests: MaintenanceRequestDTO[] }>('/api/staff/maintenance-requests'),
        apiFetch<{ tickets: SupportTicketDTO[] }>('/api/staff/support-tickets'),
      ]);
      setBookings(bRes.bookings || []);
      const nextRooms = rRes.rooms || [];
      setRooms(nextRooms);
      if (nextRooms.length > 0) {
        setNewMaintRoomId((prev) => prev || nextRooms[0].id);
      }
      setCalendarRooms(cRes.rooms || []);
      setCustomers(custRes.customers || []);
      setPreCheckIns(pciRes.preCheckIns || []);
      setModRequests(modRes.requests || []);
      setMaintRequests(mRes.requests || []);
      setSupportTickets(tktRes.tickets || []);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load staff workspace.', 'error');
    } finally {
      setFetching(false);
    }
  }, [apiFetch, calendarStart, showToast]);

  useEffect(() => {
    if (user?.role === 'STAFF') {
      void loadOperationalData();
    } else if (!loading) {
      setFetching(false);
    }
  }, [user, loading, loadOperationalData]);

  const today = useMemo(() => new Date().toISOString().slice(0, 10), []);

  const todaysCheckIns = useMemo(
    () => bookings.filter((b) => b.checkInDate === today && b.bookingStatus === 'Confirmed'),
    [bookings, today]
  );

  const todaysCheckOuts = useMemo(
    () => bookings.filter((b) => b.checkOutDate === today && b.bookingStatus === 'Checked In'),
    [bookings, today]
  );

  const allocationQueue = useMemo(
    () => bookings.filter((b) => ['Confirmed', 'Checked In'].includes(b.bookingStatus)),
    [bookings]
  );

  const filteredBookings = useMemo(() => {
    return bookings.filter((b) => {
      if (statusFilter && b.bookingStatus !== statusFilter) return false;
      if (dateFilter && !(b.checkInDate <= dateFilter && b.checkOutDate >= dateFilter)) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const matches =
          b.bookingCode.toLowerCase().includes(q) ||
          b.guestName.toLowerCase().includes(q) ||
          b.guestEmail.toLowerCase().includes(q) ||
          b.guestPhone.toLowerCase().includes(q) ||
          (b.couponCode || '').toLowerCase().includes(q) ||
          b.assignedRooms.some((r) => r.roomNumber.toLowerCase().includes(q));
        if (!matches) return false;
      }
      return true;
    });
  }, [bookings, statusFilter, dateFilter, searchQuery]);

  const verifyQrString = useCallback(
    async (value: string) => {
      const cleaned = value.trim();
      if (!cleaned) return;
      setQrInput(cleaned);
      setVerifyingQr(true);
      try {
        const res = await apiFetch<QrVerifyResponse>('/api/staff/qr/verify', {
          method: 'POST',
          body: JSON.stringify({ qrInput: cleaned }),
        });
        setQrResult(res);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Verification request failed.', 'error');
      } finally {
        setVerifyingQr(false);
      }
    },
    [apiFetch, showToast]
  );

  const startCameraScanner = async () => {
    setCameraError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Live camera access is unavailable in this browser. Use QR image upload or manual Booking ID input.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      streamRef.current = stream;
      setCameraActive(true);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play();
        }
        const scanLoop = () => {
          const video = videoRef.current;
          const canvas = canvasRef.current;
          if (!video || !canvas || !streamRef.current) return;
          if (video.readyState === video.HAVE_ENOUGH_DATA) {
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
              const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
              const decoded = jsQR(imgData.data, imgData.width, imgData.height, {
                inversionAttempts: 'dontInvert',
              });
              if (decoded?.data) {
                stopCamera();
                void verifyQrString(decoded.data);
                return;
              }
            }
          }
          rafRef.current = requestAnimationFrame(scanLoop);
        };
        rafRef.current = requestAnimationFrame(scanLoop);
      });
    } catch (err) {
      setCameraError(
        err instanceof Error
          ? `Camera permission denied or unavailable (${err.message}). Upload a QR image or enter the Booking ID below.`
          : 'Unable to access camera. Upload a QR image or enter the Booking ID below.'
      );
      stopCamera();
    }
  };

  const handleDecodeQrImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const bitmap = await createImageBitmap(file);
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(bitmap, 0, 0);
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const decoded = jsQR(imgData.data, imgData.width, imgData.height);
      if (decoded?.data) {
        await verifyQrString(decoded.data);
      } else {
        showToast('No QR code detected in the uploaded image. Try a clearer image or enter Booking ID manually.', 'error');
      }
    } catch {
      showToast('Unable to decode QR image.', 'error');
    } finally {
      e.target.value = '';
    }
  };

  if (loading || !user || user.role !== 'STAFF') {
    return (
      <div className="min-h-screen bg-[#FAF8F5] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-[#FFFFFF] border border-[#E6E0D6] p-8 text-center">
          <p className="text-xs tracking-[0.16em] text-[#7D5B30] font-semibold mb-2">
            STAFF PORTAL
          </p>
          <h1 className="font-display text-3xl text-[#141210] mb-3">Staff Authorization Required</h1>
          <p className="text-sm text-[#5C554C] mb-6">
            This workspace is restricted to active Blissful Abodes hotel staff accounts.
          </p>
          <button
            type="button"
            onClick={() => navigate('/staff/login')}
            className="px-6 py-3 bg-[#141210] text-[#FAF8F5] text-sm font-semibold cursor-pointer"
          >
            Go to Staff Login
          </button>
        </div>
      </div>
    );
  }

  const openAllocateModal = (booking: StaffBookingDTO) => {
    setAllocateTarget(booking);
    setSelectedRoomIds(booking.assignedRooms.map((r) => r.id));
  };

  const handleSaveAllocation = async () => {
    if (!allocateTarget) return;
    try {
      await apiFetch(`/api/staff/bookings/${allocateTarget.id}/allocate`, {
        method: 'POST',
        body: JSON.stringify({ roomIds: selectedRoomIds }),
      });
      showToast(`Room(s) allocated to ${allocateTarget.bookingCode}.`);
      setAllocateTarget(null);
      await loadOperationalData();
      if (qrResult?.booking?.id === allocateTarget.id) {
        await verifyQrString(allocateTarget.qrToken || allocateTarget.bookingCode);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Room allocation failed.', 'error');
    }
  };

  const handleCheckIn = async (booking: StaffBookingDTO) => {
    try {
      await apiFetch(`/api/staff/bookings/${booking.id}/check-in`, { method: 'POST' });
      showToast(`${booking.guestName} (${booking.bookingCode}) checked in.`);
      await loadOperationalData();
      if (qrResult?.booking?.id === booking.id) {
        await verifyQrString(booking.bookingCode);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Check-in failed.', 'error');
    }
  };

  const handleCheckOut = async (booking: StaffBookingDTO) => {
    try {
      await apiFetch(`/api/staff/bookings/${booking.id}/check-out`, { method: 'POST' });
      showToast(`${booking.guestName} (${booking.bookingCode}) checked out. Room marked Cleaning Required.`);
      await loadOperationalData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Check-out failed.', 'error');
    }
  };

  const openRoomStatusModal = (room: StaffRoomRow) => {
    setRoomEditTarget(room);
    setRoomNextStatus(room.status);
    setRoomNotes(room.notes || '');
    setMaintStart(today);
    setMaintEnd(buildDateRange(today, 3)[2]);
    setMaintReason('');
  };

  const handleSaveRoomStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!roomEditTarget) return;
    try {
      await apiFetch(`/api/staff/rooms/${roomEditTarget.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: roomNextStatus,
          notes: roomNotes,
          maintenanceStartDate:
            roomNextStatus === 'Under Maintenance' || roomNextStatus === 'Out of Service'
              ? maintStart
              : undefined,
          maintenanceEndDate:
            roomNextStatus === 'Under Maintenance' || roomNextStatus === 'Out of Service'
              ? maintEnd
              : undefined,
          maintenanceReason: maintReason,
        }),
      });
      showToast(`Room ${roomEditTarget.roomNumber} status updated to ${roomNextStatus}.`);
      setRoomEditTarget(null);
      await loadOperationalData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to update room status.', 'error');
    }
  };

  const handleUpdateHousekeeping = async (roomId: string, housekeepingStatus: HousekeepingStatus) => {
    try {
      const res = await apiFetch<{ message: string }>(`/api/staff/rooms/${roomId}/housekeeping`, {
        method: 'PATCH',
        body: JSON.stringify({ housekeepingStatus }),
      });
      showToast(res.message);
      await loadOperationalData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to update housekeeping status.', 'error');
    }
  };

  const handleVerifyPreCheckIn = async (pciId: string, status: 'Verified' | 'Submitted') => {
    try {
      const res = await apiFetch<{ message: string }>(`/api/staff/pre-check-ins/${pciId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status,
          staffNotes: pciNotesDraft[pciId] || '',
        }),
      });
      showToast(res.message);
      await loadOperationalData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to update pre-check-in.', 'error');
    }
  };

  const handleReviewModification = async (modId: string, status: 'Approved' | 'Rejected') => {
    try {
      const res = await apiFetch<{ message: string }>(`/api/staff/modification-requests/${modId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status,
          reviewNote: modNotesDraft[modId] || '',
        }),
      });
      showToast(res.message);
      await loadOperationalData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to update modification request.', 'error');
    }
  };

  const handleCreateMaintenanceRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingMaint(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/staff/maintenance-requests', {
        method: 'POST',
        body: JSON.stringify({
          roomId: newMaintRoomId,
          issueCategory: newMaintCat,
          priority: newMaintPriority,
          description: newMaintDesc,
        }),
      });
      showToast(res.message);
      setNewMaintDesc('');
      await loadOperationalData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to log maintenance request.', 'error');
    } finally {
      setCreatingMaint(false);
    }
  };

  const handleUpdateMaintenanceRequest = async (
    reqId: string,
    status: MaintenanceRequestStatus
  ) => {
    try {
      const res = await apiFetch<{ message: string }>(`/api/staff/maintenance-requests/${reqId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status,
          assignedTo: maintAssignDraft[reqId],
          resolutionNotes: maintResDraft[reqId],
        }),
      });
      showToast(res.message);
      await loadOperationalData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to update maintenance request.', 'error');
    }
  };

  const handleReplyTicket = async (ticketId: string) => {
    const message = (ticketReplyDraft[ticketId] || '').trim();
    if (message.length < 2) return;
    try {
      await apiFetch(`/api/staff/support-tickets/${ticketId}/reply`, {
        method: 'POST',
        body: JSON.stringify({
          message,
          status: ticketReplyStatus[ticketId] || 'Waiting for Customer',
        }),
      });
      setTicketReplyDraft((prev) => ({ ...prev, [ticketId]: '' }));
      showToast('Reply sent to guest.');
      await loadOperationalData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to send reply.', 'error');
    }
  };

  const handleTicketStatusOnly = async (ticketId: string, status: SupportTicketStatus) => {
    try {
      await apiFetch(`/api/staff/support-tickets/${ticketId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      showToast(`Ticket marked as ${status}.`);
      await loadOperationalData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to update ticket status.', 'error');
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      await apiFetch('/api/auth/profile', {
        method: 'PATCH',
        body: JSON.stringify({ fullName: profileName, phone: profilePhone }),
      });
      await refreshUser();
      showToast('Profile details updated.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to update profile.', 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPassword(true);
    try {
      await apiFetch('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword, confirmPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      await refreshUser();
      showToast('Your password has been updated.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to update password.', 'error');
    } finally {
      setSavingPassword(false);
    }
  };

  const handleLogout = async () => {
    await logout();
    navigate('/staff/login');
  };

  const calendarDays = buildDateRange(calendarStart, 14);
  const occupiedCount = rooms.filter((r) => r.status === 'Occupied').length;
  const availableCount = rooms.filter((r) => r.status === 'Available').length;
  const cleaningPendingCount = rooms.filter(
    (r) => (r.housekeepingStatus || 'Ready') !== 'Ready'
  ).length;
  const openMaintCount = maintRequests.filter((m) => m.status !== 'Completed').length;
  const pendingPciCount = preCheckIns.filter((p) => p.status !== 'Verified').length;
  const openTicketsCount = supportTickets.filter(
    (t) => !['Resolved', 'Closed'].includes(t.status)
  ).length;

  const navItems: Array<{ id: StaffTab; label: string; icon: any; badge?: number }> = [
    { id: 'overview', label: 'Staff Overview', icon: LayoutDashboard },
    { id: 'qr-verify', label: 'Booking & Scan QR', icon: QrCode },
    { id: 'allocation', label: 'Room Assignment', icon: BedDouble },
    { id: 'pre-check-in', label: 'Pre-Check-In Review', icon: UserCheck, badge: pendingPciCount },
    { id: 'checkins', label: "Today's Arrivals", icon: LogIn, badge: todaysCheckIns.length },
    { id: 'checkouts', label: "Today's Departures", icon: LogOut, badge: todaysCheckOuts.length },
    { id: 'housekeeping', label: 'Housekeeping', icon: Sparkles, badge: cleaningPendingCount },
    { id: 'maintenance', label: 'Maintenance', icon: Wrench, badge: openMaintCount },
    { id: 'support', label: 'Customer Support', icon: MessageSquare, badge: openTicketsCount },
    { id: 'rooms', label: 'Room Availability', icon: DoorOpen },
    { id: 'calendar', label: 'Booking Calendar', icon: Calendar },
    { id: 'profile', label: 'My Profile', icon: UserCircle },
  ];

  const renderBookingTable = (rows: StaffBookingDTO[], emptyMessage: string) => {
    if (fetching) {
      return <div className="p-10 text-center text-sm text-[#5C554C]">Loading reservations...</div>;
    }
    if (rows.length === 0) {
      return <div className="p-10 text-center text-sm text-[#5C554C]">{emptyMessage}</div>;
    }
    return (
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-[#FAF8F5] border-b border-[#E6E0D6] text-[#5C554C]">
            <tr>
              <th className="py-3 px-4 font-semibold">Booking ID</th>
              <th className="py-3 px-4 font-semibold">Guest Details</th>
              <th className="py-3 px-4 font-semibold">Dates &amp; Pax</th>
              <th className="py-3 px-4 font-semibold">Category &amp; Pre-Check-In</th>
              <th className="py-3 px-4 font-semibold">Assigned Room(s)</th>
              <th className="py-3 px-4 font-semibold">Payment (Read-Only)</th>
              <th className="py-3 px-4 font-semibold text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#EFEAE1]">
            {rows.map((b) => (
              <tr key={b.id} className="hover:bg-[#FAF8F5]">
                <td className="py-3.5 px-4 font-mono font-semibold text-[#141210]">
                  {b.bookingCode}
                  <div className="font-sans text-[11px] text-[#5C554C] font-normal mt-0.5">
                    {b.bookingStatus}
                  </div>
                </td>
                <td className="py-3.5 px-4">
                  <div className="font-semibold text-[#141210]">{b.guestName}</div>
                  <div className="text-[#5C554C]">{b.guestEmail}</div>
                  <div className="text-[#5C554C] tabular-nums">{b.guestPhone}</div>
                </td>
                <td className="py-3.5 px-4 tabular-nums">
                  <div className="font-medium">
                    {b.checkInDate} &rarr; {b.checkOutDate}
                  </div>
                  <div className="text-[#5C554C]">
                    {b.adults}A, {b.children}C &middot; {b.roomsCount} room(s)
                  </div>
                </td>
                <td className="py-3.5 px-4">
                  <div className="font-medium">{b.categoryName}</div>
                  {b.preCheckIn && (
                    <div
                      className={`text-[11px] font-semibold mt-0.5 ${
                        b.preCheckIn.status === 'Verified' ? 'text-[#15803D]' : 'text-[#7D5B30]'
                      }`}
                    >
                      Pre-Check-In: {b.preCheckIn.status} (ETA {b.preCheckIn.expectedArrivalTime})
                    </div>
                  )}
                </td>
                <td className="py-3.5 px-4">
                  {b.assignedRooms.length > 0 ? (
                    <span className="font-mono font-semibold text-[#141210]">
                      {b.assignedRooms.map((r) => `#${r.roomNumber}`).join(', ')}
                    </span>
                  ) : (
                    <span className="text-[#B45309]">Unassigned</span>
                  )}
                </td>
                <td className="py-3.5 px-4 tabular-nums">
                  <div className="font-semibold text-[#141210]">
                    &#8377;{b.totalAmount.toLocaleString('en-IN')}{' '}
                    <span className="font-normal text-[#5C554C]">({b.paymentStatus})</span>
                  </div>
                  {b.couponCode ? (
                    <div className="text-[#15803D] text-[11px] font-mono">
                      Coupon: {b.couponCode} (-&#8377;{b.discountAmount.toLocaleString('en-IN')})
                    </div>
                  ) : (
                    <div className="text-[11px] text-[#6B6257]">No coupon applied</div>
                  )}
                </td>
                <td className="py-3.5 px-4 text-right space-x-2 whitespace-nowrap">
                  {['Confirmed', 'Checked In'].includes(b.bookingStatus) && (
                    <button
                      type="button"
                      onClick={() => openAllocateModal(b)}
                      className="px-2.5 py-1.5 border border-[#D8D0C4] hover:border-[#141210] font-semibold cursor-pointer"
                    >
                      Allocate Room
                    </button>
                  )}
                  {b.bookingStatus === 'Confirmed' && b.paymentStatus === 'Paid' && (
                    <button
                      type="button"
                      onClick={() => handleCheckIn(b)}
                      className="px-2.5 py-1.5 bg-[#15803D] text-white font-semibold cursor-pointer"
                    >
                      Check In
                    </button>
                  )}
                  {b.bookingStatus === 'Checked In' && (
                    <button
                      type="button"
                      onClick={() => handleCheckOut(b)}
                      className="px-2.5 py-1.5 bg-[#141210] text-[#FAF8F5] font-semibold cursor-pointer"
                    >
                      Check Out
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-[#FAF8F5] text-[#141210] flex">
      {/* Dedicated Staff Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 bg-[#1C1917] text-[#FAF8F5] border-r border-[#2E2924]">
        <div className="px-6 py-6 border-b border-[#2E2924]">
          <p className="text-[10px] tracking-[0.22em] text-[#C9A472] font-semibold mb-1">
            BLISSFUL ABODES
          </p>
          <h2 className="font-display text-2xl font-medium tracking-wide">Staff Desk</h2>
          <p className="text-[11px] text-[#A69B8D] mt-1 truncate">
            {user.fullName} &middot; {user.designation || 'Hotel Staff'}
          </p>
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
                className={`w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-xs font-medium text-left transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#9A7240] text-[#FAF8F5] font-semibold'
                    : 'text-[#D6CFC4] hover:bg-[#2B2622] hover:text-[#FAF8F5]'
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badge !== undefined && item.badge > 0 && (
                  <span
                    className={`text-[10px] font-mono px-1.5 py-0.5 ${
                      active ? 'bg-[#141210] text-[#FAF8F5]' : 'bg-[#2E2924] text-[#C9A472]'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-[#2E2924]">
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center gap-3 px-3.5 py-2.5 text-xs font-semibold text-[#F8D0C8] hover:bg-[#2B2622] cursor-pointer"
          >
            <LogOut className="w-4 h-4 shrink-0" />
            <span>Logout</span>
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-72 bg-[#1C1917] text-[#FAF8F5] flex flex-col h-full">
            <div className="px-5 py-5 border-b border-[#2E2924] flex items-center justify-between">
              <div>
                <p className="text-[10px] tracking-[0.2em] text-[#C9A472] font-semibold">BLISSFUL ABODES</p>
                <h2 className="font-display text-xl">Staff Desk</h2>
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
                    className={`w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-xs font-medium text-left ${
                      active ? 'bg-[#9A7240] text-[#FAF8F5] font-semibold' : 'text-[#D6CFC4]'
                    }`}
                  >
                    <span className="flex items-center gap-3">
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{item.label}</span>
                    </span>
                    {item.badge !== undefined && item.badge > 0 && (
                      <span className="text-[10px] font-mono">{item.badge}</span>
                    )}
                  </button>
                );
              })}
            </nav>
            <div className="p-3 border-t border-[#2E2924]">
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

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 bg-[#FFFFFF] border-b border-[#E6E0D6] px-4 sm:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 border border-[#E6E0D6] text-[#141210]"
              aria-label="Open staff menu"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <p className="text-[10px] tracking-[0.16em] text-[#7D5B30] font-semibold uppercase">
                FRONT OFFICE OPERATIONS &middot; STAFF PORTAL
              </p>
              <h1 className="font-display text-2xl font-medium text-[#141210] truncate">
                {navItems.find((n) => n.id === tab)?.label}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <NotificationBell
              portal="staff"
              onSelectTab={(t) => {
                const mapped = t === 'arrivals' ? 'checkins' : t;
                if (navItems.some((n) => n.id === mapped)) {
                  setTab(mapped as StaffTab);
                }
              }}
            />
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border border-[#D8D0C4] hover:border-[#141210] text-[#141210] cursor-pointer whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              Logout
            </button>
          </div>
        </header>

        <div className="p-4 sm:p-8 max-w-7xl w-full mx-auto space-y-6">
          {/* 1. STAFF OVERVIEW */}
          {tab === 'overview' && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-4">
                  <span className="text-xs text-[#6B6257]">Today&rsquo;s Arrivals</span>
                  <div className="text-2xl font-semibold tabular-nums mt-1">{todaysCheckIns.length}</div>
                </div>
                <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-4">
                  <span className="text-xs text-[#6B6257]">Today&rsquo;s Departures</span>
                  <div className="text-2xl font-semibold tabular-nums mt-1">{todaysCheckOuts.length}</div>
                </div>
                <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-4">
                  <span className="text-xs text-[#6B6257]">Occupied / Available Rooms</span>
                  <div className="text-2xl font-semibold tabular-nums mt-1">
                    {occupiedCount} / {availableCount}
                  </div>
                </div>
                <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-4">
                  <span className="text-xs text-[#6B6257]">Housekeeping / Open Maint.</span>
                  <div className="text-2xl font-semibold tabular-nums mt-1">
                    {cleaningPendingCount} / {openMaintCount}
                  </div>
                </div>
              </div>

              <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-5 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="font-display text-2xl font-medium">Reception Quick Dispatch</h2>
                  <p className="text-xs text-[#6B6257]">
                    Scan guest confirmation QR codes, review online pre-check-ins, or resolve open concierge tickets.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2.5">
                  <button
                    type="button"
                    onClick={() => setTab('qr-verify')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#141210] text-[#FAF8F5] text-xs font-semibold cursor-pointer"
                  >
                    <QrCode className="w-3.5 h-3.5" />
                    Scan / Verify QR Pass
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('pre-check-in')}
                    className="px-4 py-2 border border-[#D8D0C4] text-xs font-semibold cursor-pointer"
                  >
                    Pre-Check-In Queue ({pendingPciCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('support')}
                    className="px-4 py-2 border border-[#D8D0C4] text-xs font-semibold cursor-pointer"
                  >
                    Support Desk ({openTicketsCount})
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-6 space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="font-display text-2xl font-medium">Arrivals Requiring Action</h2>
                    <button
                      type="button"
                      onClick={() => setTab('checkins')}
                      className="text-xs font-semibold text-[#7D5B30] hover:underline cursor-pointer"
                    >
                      View All &rarr;
                    </button>
                  </div>
                  {todaysCheckIns.length === 0 ? (
                    <p className="text-xs text-[#6B6257]">No confirmed check-ins scheduled for today.</p>
                  ) : (
                    <div className="divide-y divide-[#EFEAE1] text-xs">
                      {todaysCheckIns.slice(0, 5).map((b) => (
                        <div key={b.id} className="py-2.5 flex items-center justify-between gap-2">
                          <div>
                            <div className="font-semibold">{b.guestName}</div>
                            <div className="text-[#6B6257] font-mono">
                              {b.bookingCode} &middot; {b.categoryName}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => setTab('checkins')}
                            className="px-2.5 py-1 border border-[#D8D0C4] font-semibold cursor-pointer"
                          >
                            Process
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-6 space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="font-display text-2xl font-medium">Departures Scheduled Today</h2>
                    <button
                      type="button"
                      onClick={() => setTab('checkouts')}
                      className="text-xs font-semibold text-[#7D5B30] hover:underline cursor-pointer"
                    >
                      View All &rarr;
                    </button>
                  </div>
                  {todaysCheckOuts.length === 0 ? (
                    <p className="text-xs text-[#6B6257]">No checked-in guests scheduled to depart today.</p>
                  ) : (
                    <div className="divide-y divide-[#EFEAE1] text-xs">
                      {todaysCheckOuts.slice(0, 5).map((b) => (
                        <div key={b.id} className="py-2.5 flex items-center justify-between gap-2">
                          <div>
                            <div className="font-semibold">{b.guestName}</div>
                            <div className="text-[#6B6257] font-mono">
                              {b.bookingCode} &middot;{' '}
                              {b.assignedRooms.map((r) => `#${r.roomNumber}`).join(', ')}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleCheckOut(b)}
                            className="px-2.5 py-1 bg-[#141210] text-[#FAF8F5] font-semibold cursor-pointer"
                          >
                            Check Out
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* 2. BOOKING VERIFICATION & SCAN QR */}
          {tab === 'qr-verify' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-6 bg-[#FFFFFF] border border-[#E6E0D6] p-6 space-y-5">
                <div>
                  <h2 className="font-display text-2xl font-medium">Verify Booking QR or Booking ID</h2>
                  <p className="text-xs text-[#6B6257] mt-1">
                    Scan the guest&rsquo;s confirmation QR code via camera, decode a QR image file, or enter a Booking ID / QR token manually.
                  </p>
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void verifyQrString(qrInput);
                  }}
                  className="flex gap-2"
                >
                  <input
                    type="text"
                    value={qrInput}
                    onChange={(e) => setQrInput(e.target.value)}
                    placeholder="Enter Booking ID (e.g. BA-2026-...) or BAQR1 token"
                    className="flex-1 h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-xs font-mono"
                  />
                  <button
                    type="submit"
                    disabled={verifyingQr || !qrInput.trim()}
                    className="px-5 h-10 bg-[#141210] text-[#FAF8F5] text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {verifyingQr ? 'Checking...' : 'Verify'}
                  </button>
                </form>

                <div className="flex flex-wrap gap-3 pt-2 border-t border-[#EFEAE1]">
                  {!cameraActive ? (
                    <button
                      type="button"
                      onClick={() => void startCameraScanner()}
                      className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#9A7240] text-[#FAF8F5] text-xs font-semibold cursor-pointer"
                    >
                      <Camera className="w-4 h-4" />
                      Start Live Camera QR Scanner
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={stopCamera}
                      className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#991B1B] text-[#FFFFFF] text-xs font-semibold cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                      Stop Camera Scanner
                    </button>
                  )}

                  <label className="inline-flex items-center gap-2 px-4 py-2.5 border border-[#D8D0C4] bg-[#FAF8F5] text-xs font-semibold cursor-pointer">
                    <Upload className="w-4 h-4 text-[#7D5B30]" />
                    <span>Upload QR Image</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={handleDecodeQrImage}
                      className="hidden"
                    />
                  </label>
                </div>

                {cameraError && (
                  <div className="p-3 bg-[#FFFBEB] border border-[#FDE68A] text-xs text-[#92400E]">
                    {cameraError}
                  </div>
                )}

                {cameraActive && (
                  <div className="border border-[#E6E0D6] bg-[#141210] p-2">
                    <video ref={videoRef} className="w-full max-h-72 object-cover" muted playsInline />
                    <canvas ref={canvasRef} className="hidden" />
                    <p className="text-[11px] text-[#D6CFC4] text-center py-1.5">
                      Position the guest&rsquo;s QR Reception Pass inside the viewfinder...
                    </p>
                  </div>
                )}
              </div>

              <div className="lg:col-span-6 bg-[#FFFFFF] border border-[#E6E0D6] p-6 space-y-4">
                <h3 className="font-display text-2xl font-medium">Verification Result</h3>
                {!qrResult ? (
                  <div className="py-12 text-center text-xs text-[#6B6257]">
                    Scan or enter a booking reference on the left to verify payment status, arrival readiness, and room assignment.
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div
                      className={`p-4 border flex items-start gap-3 ${
                        qrResult.outcome === 'Booking Verified'
                          ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#15803D]'
                          : qrResult.outcome === 'Already Checked In' || qrResult.outcome === 'Payment Pending'
                            ? 'bg-[#FFFBEB] border-[#FDE68A] text-[#92400E]'
                            : 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
                      }`}
                    >
                      {qrResult.outcome === 'Booking Verified' ? (
                        <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
                      ) : (
                        <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
                      )}
                      <div>
                        <p className="text-sm font-bold">{qrResult.outcome}</p>
                        <p className="text-xs mt-0.5 leading-relaxed">{qrResult.message}</p>
                      </div>
                    </div>

                    {qrResult.booking && (
                      <div className="border border-[#E6E0D6] divide-y divide-[#EFEAE1] text-xs">
                        <div className="p-3 flex justify-between bg-[#FAF8F5]">
                          <span className="text-[#5C554C]">Booking ID</span>
                          <span className="font-mono font-bold text-[#141210]">
                            {qrResult.booking.bookingCode}
                          </span>
                        </div>
                        <div className="p-3 flex justify-between">
                          <span className="text-[#5C554C]">Guest Name &amp; Phone</span>
                          <span className="font-medium">
                            {qrResult.booking.guestName} ({qrResult.booking.guestPhone})
                          </span>
                        </div>
                        <div className="p-3 flex justify-between">
                          <span className="text-[#5C554C]">Room Category</span>
                          <span className="font-semibold">
                            {qrResult.booking.categoryName} &times; {qrResult.booking.roomsCount}
                          </span>
                        </div>
                        <div className="p-3 flex justify-between">
                          <span className="text-[#5C554C]">Stay Dates</span>
                          <span className="tabular-nums">
                            {qrResult.booking.checkInDate} &rarr; {qrResult.booking.checkOutDate}
                          </span>
                        </div>
                        <div className="p-3 flex justify-between">
                          <span className="text-[#5C554C]">Payment Status</span>
                          <span className="font-semibold">{qrResult.booking.paymentStatus}</span>
                        </div>
                        <div className="p-3 flex justify-between">
                          <span className="text-[#5C554C]">Pre-Check-In Status</span>
                          <span className="font-semibold">
                            {qrResult.booking.preCheckIn?.status || 'Not Started'}
                            {qrResult.booking.preCheckIn?.idMasked
                              ? ` (${qrResult.booking.preCheckIn.idType}: ${qrResult.booking.preCheckIn.idMasked})`
                              : ''}
                          </span>
                        </div>
                        <div className="p-3 flex justify-between">
                          <span className="text-[#5C554C]">Assigned Room(s)</span>
                          <span className="font-mono font-semibold">
                            {qrResult.booking.assignedRooms.length > 0
                              ? qrResult.booking.assignedRooms.map((r) => `#${r.roomNumber}`).join(', ')
                              : 'Not assigned yet'}
                          </span>
                        </div>
                      </div>
                    )}

                    {qrResult.booking &&
                      qrResult.validForCheckIn &&
                      qrResult.booking.bookingStatus === 'Confirmed' && (
                        <div className="flex flex-wrap gap-3 pt-1">
                          <button
                            type="button"
                            onClick={() => openAllocateModal(qrResult.booking!)}
                            className="px-4 py-2.5 bg-[#9A7240] text-[#FAF8F5] text-xs font-semibold cursor-pointer"
                          >
                            Proceed to Room Assignment
                          </button>
                          {qrResult.booking.assignedRooms.length >= qrResult.booking.roomsCount && (
                            <button
                              type="button"
                              onClick={() => void handleCheckIn(qrResult.booking!)}
                              className="px-4 py-2.5 bg-[#15803D] text-white text-xs font-semibold cursor-pointer"
                            >
                              Complete Guest Check-In
                            </button>
                          )}
                        </div>
                      )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 3. ROOM ASSIGNMENT */}
          {tab === 'allocation' && (
            <div className="bg-[#FFFFFF] border border-[#E6E0D6]">
              <div className="p-5 border-b border-[#EFEAE1] flex items-center justify-between">
                <div>
                  <h2 className="font-display text-2xl font-medium">Room Assignment Desk</h2>
                  <p className="text-xs text-[#6B6257]">
                    Assign inspected and ready physical rooms to confirmed reservations. Uncleaned or maintenance-blocked rooms cannot be assigned.
                  </p>
                </div>
                <CheckSquare className="w-5 h-5 text-[#9A7240]" />
              </div>
              {renderBookingTable(allocationQueue, 'No active reservations awaiting room allocation.')}
            </div>
          )}

          {/* 4. PRE-CHECK-IN VERIFICATION */}
          {tab === 'pre-check-in' && (
            <div className="space-y-4">
              {preCheckIns.length === 0 ? (
                <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-10 text-center text-sm text-[#5C554C]">
                  No online pre-check-in submissions received yet.
                </div>
              ) : (
                preCheckIns.map((p) => (
                  <div key={p.id} className="bg-[#FFFFFF] border border-[#E6E0D6] p-5 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#EFEAE1] pb-3">
                      <div>
                        <div className="flex items-center gap-2 text-xs text-[#6B6257]">
                          <span className="font-mono font-semibold text-[#141210]">{p.bookingCode}</span>
                          <span>&middot;</span>
                          <span>{p.categoryName}</span>
                          <span>&middot;</span>
                          <span className="tabular-nums">
                            {p.checkInDate} &rarr; {p.checkOutDate}
                          </span>
                        </div>
                        <h3 className="font-display text-xl font-medium text-[#141210] mt-0.5">
                          {p.guestFullName} ({p.adults}A, {p.children}C)
                        </h3>
                      </div>
                      <span
                        className={`text-xs font-semibold ${
                          p.status === 'Verified' ? 'text-[#15803D]' : 'text-[#7D5B30]'
                        }`}
                      >
                        {p.status}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                      <div>
                        <span className="text-[#6B6257] block">Contact</span>
                        <span className="font-medium">{p.contactNumber}</span>
                        <span className="block text-[#5C554C]">{p.email}</span>
                      </div>
                      <div>
                        <span className="text-[#6B6257] block">Expected Arrival &amp; ID</span>
                        <span className="font-medium tabular-nums">ETA: {p.expectedArrivalTime}</span>
                        <span className="block font-mono text-[#141210]">
                          {p.idType}: {p.idMasked}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#6B6257] block">Special Requests</span>
                        <span className="text-[#3E3831]">{p.specialRequests || 'None stated'}</span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-[#EFEAE1]">
                      <input
                        type="text"
                        value={pciNotesDraft[p.id] ?? p.staffNotes ?? ''}
                        onChange={(e) =>
                          setPciNotesDraft((prev) => ({ ...prev, [p.id]: e.target.value }))
                        }
                        placeholder="Reception verification notes (ID match, VIP prep...)"
                        className="flex-1 min-w-[240px] h-9 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-xs"
                      />
                      {p.status !== 'Verified' && (
                        <button
                          type="button"
                          onClick={() => void handleVerifyPreCheckIn(p.id, 'Verified')}
                          className="inline-flex items-center gap-1.5 px-4 h-9 bg-[#15803D] text-white text-xs font-semibold cursor-pointer"
                        >
                          <ClipboardCheck className="w-3.5 h-3.5" />
                          Verify Pre-Check-In
                        </button>
                      )}
                      {p.status === 'Verified' && (
                        <button
                          type="button"
                          onClick={() => void handleVerifyPreCheckIn(p.id, 'Submitted')}
                          className="px-3.5 h-9 border border-[#D8D0C4] text-xs font-semibold cursor-pointer"
                        >
                          Re-open Verification
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* 5. TODAY'S ARRIVALS & MODIFICATION REQUESTS */}
          {tab === 'checkins' && (
            <div className="space-y-6">
              <div className="bg-[#FFFFFF] border border-[#E6E0D6]">
                <div className="p-5 border-b border-[#EFEAE1]">
                  <h2 className="font-display text-2xl font-medium">Today&rsquo;s Arrivals ({today})</h2>
                  <p className="text-xs text-[#6B6257]">
                    Allocate ready physical rooms and verify arrivals for check-in
                  </p>
                </div>
                {renderBookingTable(todaysCheckIns, 'No pending check-ins scheduled for today.')}
              </div>

              {modRequests.length > 0 && (
                <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-6 space-y-4">
                  <h3 className="font-display text-2xl font-medium">Guest Modification Requests</h3>
                  <div className="space-y-3">
                    {modRequests.map((m) => (
                      <div key={m.id} className="border border-[#E6E0D6] bg-[#FAF8F5] p-4 space-y-2 text-xs">
                        <div className="flex flex-wrap justify-between gap-2">
                          <div>
                            <span className="font-mono font-semibold text-[#141210]">{m.bookingCode}</span>
                            <span className="mx-2">&middot;</span>
                            <span className="font-semibold">{m.customerName}</span>
                            <span className="mx-2">&middot;</span>
                            <span>{m.requestType}</span>
                          </div>
                          <span className="font-semibold text-[#7D5B30]">{m.status}</span>
                        </div>
                        <p className="text-[#4A433B]">{m.notes}</p>
                        {(m.requestedCheckIn || m.requestedAdults) && (
                          <p className="text-[#6B6257] tabular-nums">
                            Requested: {m.requestedCheckIn || '—'} to {m.requestedCheckOut || '—'} ·{' '}
                            {m.requestedAdults ?? '—'}A, {m.requestedChildren ?? '—'}C
                          </p>
                        )}
                        {m.status === 'Pending' && (
                          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#E6E0D6]">
                            <input
                              type="text"
                              value={modNotesDraft[m.id] || ''}
                              onChange={(e) =>
                                setModNotesDraft((prev) => ({ ...prev, [m.id]: e.target.value }))
                              }
                              placeholder="Staff review note..."
                              className="flex-1 min-w-[200px] h-8 px-2.5 border border-[#D8D0C4] bg-[#FFFFFF] text-xs"
                            />
                            <button
                              type="button"
                              onClick={() => void handleReviewModification(m.id, 'Approved')}
                              className="px-3 py-1.5 bg-[#15803D] text-white font-semibold cursor-pointer"
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleReviewModification(m.id, 'Rejected')}
                              className="px-3 py-1.5 border border-[#FECACA] text-[#991B1B] font-semibold cursor-pointer"
                            >
                              Decline
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 6. TODAY'S DEPARTURES */}
          {tab === 'checkouts' && (
            <div className="bg-[#FFFFFF] border border-[#E6E0D6]">
              <div className="p-5 border-b border-[#EFEAE1]">
                <h2 className="font-display text-2xl font-medium">Today&rsquo;s Departures ({today})</h2>
                <p className="text-xs text-[#6B6257]">
                  Complete departures and automatically transition assigned rooms to Cleaning Required
                </p>
              </div>
              {renderBookingTable(todaysCheckOuts, 'No guest departures scheduled for today.')}
            </div>
          )}

          {/* 7. HOUSEKEEPING MANAGEMENT */}
          {tab === 'housekeeping' && (
            <div className="space-y-5">
              <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-2xl font-medium">Housekeeping Readiness Board</h2>
                  <p className="text-xs text-[#6B6257]">
                    Rooms must reach Inspected or Ready status before Reception can allocate them to arriving guests.
                  </p>
                </div>
                <select
                  value={hkFilter}
                  onChange={(e) => setHkFilter(e.target.value)}
                  className="h-9 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-xs font-semibold"
                >
                  <option value="ALL">All Rooms ({rooms.length})</option>
                  {HOUSEKEEPING_FLOW.map((st) => (
                    <option key={st} value={st}>
                      {st} ({rooms.filter((r) => (r.housekeepingStatus || 'Ready') === st).length})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {rooms
                  .filter((r) => hkFilter === 'ALL' || (r.housekeepingStatus || 'Ready') === hkFilter)
                  .map((r) => {
                    const currentHk: HousekeepingStatus = r.housekeepingStatus || 'Ready';
                    const idx = HOUSEKEEPING_FLOW.indexOf(currentHk);
                    const nextHk = idx >= 0 && idx < HOUSEKEEPING_FLOW.length - 1 ? HOUSEKEEPING_FLOW[idx + 1] : null;
                    return (
                      <div key={r.id} className="bg-[#FFFFFF] border border-[#E6E0D6] p-4 space-y-3">
                        <div className="flex items-start justify-between">
                          <div>
                            <div className="font-mono text-base font-bold text-[#141210]">
                              Room {r.roomNumber}
                            </div>
                            <div className="text-xs text-[#6B6257]">
                              {r.categoryName} &middot; Floor {r.floor}
                            </div>
                          </div>
                          <span
                            className={`text-[11px] font-semibold ${
                              currentHk === 'Ready' || currentHk === 'Inspected'
                                ? 'text-[#15803D]'
                                : currentHk === 'Cleaning Required'
                                  ? 'text-[#991B1B]'
                                  : 'text-[#B45309]'
                            }`}
                          >
                            {currentHk}
                          </span>
                        </div>

                        <div className="text-[11px] text-[#5C554C]">
                          Desk Status: <strong className="text-[#141210]">{r.status}</strong>
                        </div>

                        <div className="flex flex-wrap gap-2 pt-2 border-t border-[#EFEAE1]">
                          {nextHk && (
                            <button
                              type="button"
                              onClick={() => void handleUpdateHousekeeping(r.id, nextHk)}
                              className="flex-1 py-2 px-3 bg-[#141210] text-[#FAF8F5] text-xs font-semibold cursor-pointer"
                            >
                              Advance to {nextHk}
                            </button>
                          )}
                          <select
                            aria-label={`Set housekeeping status for Room ${r.roomNumber}`}
                            value={currentHk}
                            onChange={(e) =>
                              void handleUpdateHousekeeping(r.id, e.target.value as HousekeepingStatus)
                            }
                            className="h-8 px-2 border border-[#D8D0C4] bg-[#FAF8F5] text-xs"
                          >
                            {HOUSEKEEPING_FLOW.map((st) => (
                              <option key={st} value={st}>
                                {st}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    );
                  })}
              </div>
            </div>
          )}

          {/* 8. MAINTENANCE REQUESTS */}
          {tab === 'maintenance' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <form
                onSubmit={handleCreateMaintenanceRequest}
                className="lg:col-span-4 bg-[#FFFFFF] border border-[#E6E0D6] p-6 space-y-4"
              >
                <h2 className="font-display text-2xl font-medium">Log Maintenance Issue</h2>
                <p className="text-xs text-[#6B6257]">
                  Reporting an issue automatically flags unoccupied rooms Under Maintenance until resolved.
                </p>

                <div>
                  <label className="block text-xs font-semibold mb-1">Room</label>
                  <select
                    value={newMaintRoomId}
                    onChange={(e) => setNewMaintRoomId(e.target.value)}
                    className="w-full h-10 px-2.5 border border-[#D8D0C4] bg-[#FAF8F5] text-xs"
                  >
                    {rooms.map((r) => (
                      <option key={r.id} value={r.id}>
                        Room {r.roomNumber} — {r.categoryName} ({r.status})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold mb-1">Category</label>
                    <select
                      value={newMaintCat}
                      onChange={(e) => setNewMaintCat(e.target.value as MaintenanceCategory)}
                      className="w-full h-10 px-2.5 border border-[#D8D0C4] bg-[#FAF8F5] text-xs"
                    >
                      {MAINT_CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Priority</label>
                    <select
                      value={newMaintPriority}
                      onChange={(e) =>
                        setNewMaintPriority(e.target.value as 'Low' | 'Medium' | 'High' | 'Urgent')
                      }
                      className="w-full h-10 px-2.5 border border-[#D8D0C4] bg-[#FAF8F5] text-xs"
                    >
                      <option value="Low">Low</option>
                      <option value="Medium">Medium</option>
                      <option value="High">High</option>
                      <option value="Urgent">Urgent</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold mb-1">Issue Description</label>
                  <textarea
                    rows={3}
                    required
                    minLength={5}
                    value={newMaintDesc}
                    onChange={(e) => setNewMaintDesc(e.target.value)}
                    placeholder="Describe AC cooling fault, plumbing leak, fixture repair..."
                    className="w-full p-2.5 border border-[#D8D0C4] bg-[#FAF8F5] text-xs"
                  />
                </div>

                <button
                  type="submit"
                  disabled={creatingMaint}
                  className="w-full py-2.5 bg-[#141210] text-[#FAF8F5] text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  {creatingMaint ? 'Logging Request...' : 'Submit Maintenance Ticket'}
                </button>
              </form>

              <div className="lg:col-span-8 space-y-3">
                {maintRequests.length === 0 ? (
                  <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-10 text-center text-sm text-[#5C554C]">
                    No maintenance requests logged.
                  </div>
                ) : (
                  maintRequests.map((m) => (
                    <div key={m.id} className="bg-[#FFFFFF] border border-[#E6E0D6] p-5 space-y-3 text-xs">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-sm text-[#141210]">
                              Room {m.roomNumber}
                            </span>
                            <span className="text-[#6B6257]">&middot; {m.categoryName}</span>
                            <span className="font-semibold text-[#7D5B30]">&middot; {m.issueCategory}</span>
                            <span
                              className={`font-semibold ${
                                m.priority === 'Urgent' || m.priority === 'High'
                                  ? 'text-[#991B1B]'
                                  : 'text-[#5C554C]'
                              }`}
                            >
                              ({m.priority})
                            </span>
                          </div>
                          <p className="text-sm text-[#141210] mt-1">{m.description}</p>
                          <p className="text-[11px] text-[#6B6257] mt-0.5">
                            Reported by {m.reportedByName} on {m.createdAt.slice(0, 10)}
                          </p>
                        </div>
                        <span
                          className={`font-semibold ${
                            m.status === 'Completed' ? 'text-[#15803D]' : 'text-[#B45309]'
                          }`}
                        >
                          {m.status}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-[#EFEAE1]">
                        <input
                          type="text"
                          value={maintAssignDraft[m.id] ?? m.assignedTo ?? ''}
                          onChange={(e) =>
                            setMaintAssignDraft((prev) => ({ ...prev, [m.id]: e.target.value }))
                          }
                          placeholder="Assigned Technician"
                          className="h-8 px-2.5 border border-[#D8D0C4] bg-[#FAF8F5] text-xs"
                        />
                        <input
                          type="text"
                          value={maintResDraft[m.id] ?? m.resolutionNotes ?? ''}
                          onChange={(e) =>
                            setMaintResDraft((prev) => ({ ...prev, [m.id]: e.target.value }))
                          }
                          placeholder="Resolution notes"
                          className="h-8 px-2.5 border border-[#D8D0C4] bg-[#FAF8F5] text-xs"
                        />
                        <div className="flex gap-2">
                          <select
                            aria-label={`Maintenance status for Room ${m.roomNumber}`}
                            value={m.status}
                            onChange={(e) =>
                              void handleUpdateMaintenanceRequest(
                                m.id,
                                e.target.value as MaintenanceRequestStatus
                              )
                            }
                            className="flex-1 h-8 px-2 border border-[#D8D0C4] bg-[#FAF8F5] text-xs font-semibold"
                          >
                            {MAINT_STATUSES.map((st) => (
                              <option key={st} value={st}>
                                {st}
                              </option>
                            ))}
                          </select>
                          {m.status !== 'Completed' && (
                            <button
                              type="button"
                              onClick={() => void handleUpdateMaintenanceRequest(m.id, 'Completed')}
                              className="px-3 h-8 bg-[#15803D] text-white font-semibold cursor-pointer"
                            >
                              Complete
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* 9. CUSTOMER SUPPORT */}
          {tab === 'support' && (
            <div className="space-y-4">
              {supportTickets.length === 0 ? (
                <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-10 text-center text-sm text-[#5C554C]">
                  No customer support tickets open.
                </div>
              ) : (
                supportTickets.map((t) => (
                  <div key={t.id} className="bg-[#FFFFFF] border border-[#E6E0D6] p-5 space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#EFEAE1] pb-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-[#6B6257]">
                          <span className="font-mono font-bold text-[#141210]">{t.ticketCode}</span>
                          <span>&middot;</span>
                          <span className="font-semibold text-[#141210]">{t.customerName}</span>
                          <span>({t.customerEmail})</span>
                          {t.bookingCode && (
                            <>
                              <span>&middot;</span>
                              <span className="font-mono">{t.bookingCode}</span>
                            </>
                          )}
                        </div>
                        <h3 className="font-display text-xl font-medium mt-0.5">{t.subject}</h3>
                      </div>

                      <select
                        value={t.status}
                        onChange={(e) =>
                          void handleTicketStatusOnly(t.id, e.target.value as SupportTicketStatus)
                        }
                        className="h-8 px-2.5 border border-[#D8D0C4] bg-[#FAF8F5] text-xs font-semibold"
                      >
                        {['Open', 'In Progress', 'Waiting for Customer', 'Resolved', 'Closed'].map(
                          (st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          )
                        )}
                      </select>
                    </div>

                    <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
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
                              {m.senderName} ({m.senderRole})
                            </span>
                            <span className="tabular-nums">
                              {m.createdAt.slice(0, 16).replace('T', ' ')}
                            </span>
                          </div>
                          <p className="text-[#3E3831] whitespace-pre-wrap">{m.message}</p>
                        </div>
                      ))}
                    </div>

                    <div className="flex flex-wrap gap-2 pt-2 border-t border-[#EFEAE1]">
                      <input
                        type="text"
                        value={ticketReplyDraft[t.id] || ''}
                        onChange={(e) =>
                          setTicketReplyDraft((prev) => ({ ...prev, [t.id]: e.target.value }))
                        }
                        placeholder="Write response to guest..."
                        className="flex-1 min-w-[220px] h-9 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-xs"
                      />
                      <select
                        value={ticketReplyStatus[t.id] || 'Waiting for Customer'}
                        onChange={(e) =>
                          setTicketReplyStatus((prev) => ({
                            ...prev,
                            [t.id]: e.target.value as SupportTicketStatus,
                          }))
                        }
                        className="h-9 px-2.5 border border-[#D8D0C4] bg-[#FAF8F5] text-xs"
                      >
                        <option value="Waiting for Customer">Set: Waiting for Customer</option>
                        <option value="In Progress">Set: In Progress</option>
                        <option value="Resolved">Set: Resolved</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => void handleReplyTicket(t.id)}
                        disabled={!(ticketReplyDraft[t.id] || '').trim()}
                        className="px-4 h-9 bg-[#141210] text-[#FAF8F5] text-xs font-semibold cursor-pointer disabled:opacity-50"
                      >
                        Send Reply
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* 10. ROOM AVAILABILITY (+ All Bookings Search & Guest Directory Sub-views) */}
          {tab === 'rooms' && (
            <div className="space-y-5">
              <div className="flex flex-wrap gap-1 p-1 bg-[#EFEAE1] w-fit">
                {[
                  { id: 'inventory', label: 'Physical Room Status' },
                  { id: 'all-bookings', label: 'All Bookings Search' },
                  { id: 'guests', label: 'Guest Directory' },
                ].map((sub) => (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => setRoomsSubView(sub.id as any)}
                    className={`px-3.5 py-2 text-xs font-semibold cursor-pointer ${
                      roomsSubView === sub.id ? 'bg-[#FFFFFF] text-[#141210]' : 'text-[#5C554C]'
                    }`}
                  >
                    {sub.label}
                  </button>
                ))}
              </div>

              {roomsSubView === 'inventory' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  {rooms.map((r) => (
                    <div
                      key={r.id}
                      className="bg-[#FFFFFF] border border-[#E6E0D6] p-4 flex flex-col justify-between"
                    >
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <span className="font-mono text-lg font-semibold text-[#141210]">
                            Room {r.roomNumber}
                          </span>
                          <span className="text-xs text-[#6B6257] tabular-nums">Floor {r.floor}</span>
                        </div>
                        <div className="text-xs text-[#7D5B30] font-medium mb-2">{r.categoryName}</div>
                        <div
                          className={`text-xs font-semibold mb-1 ${
                            r.status === 'Available'
                              ? 'text-[#15803D]'
                              : r.status === 'Occupied' || r.status === 'Booked'
                                ? 'text-[#1D4ED8]'
                                : r.status === 'Cleaning Required'
                                  ? 'text-[#B45309]'
                                  : 'text-[#B91C1C]'
                          }`}
                        >
                          Status: {r.status}
                        </div>
                        <div className="text-[11px] text-[#5C554C] mb-2">
                          Housekeeping: <strong>{r.housekeepingStatus || 'Ready'}</strong>
                        </div>
                        {r.openMaintenanceRequests && r.openMaintenanceRequests.length > 0 && (
                          <div className="text-[11px] text-[#991B1B] font-semibold mb-2">
                            {r.openMaintenanceRequests.length} open maintenance ticket(s)
                          </div>
                        )}
                        {r.notes && <p className="text-xs text-[#5C554C] mb-3">{r.notes}</p>}
                      </div>

                      <button
                        type="button"
                        onClick={() => openRoomStatusModal(r)}
                        className="mt-3 w-full py-2 px-3 border border-[#D8D0C4] hover:border-[#141210] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Wrench className="w-3.5 h-3.5" />
                        Update Status
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {roomsSubView === 'all-bookings' && (
                <div className="space-y-4">
                  <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-4 flex flex-wrap items-center gap-3">
                    <div className="relative flex-1 min-w-[220px]">
                      <Search className="w-4 h-4 text-[#8C8174] absolute left-3 top-3" />
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Search Booking ID, guest name, room #, or coupon..."
                        className="w-full h-10 pl-9 pr-3 border border-[#D8D0C4] bg-[#FAF8F5] text-xs"
                      />
                    </div>
                    <input
                      type="date"
                      value={dateFilter}
                      onChange={(e) => setDateFilter(e.target.value)}
                      className="h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-xs tabular-nums"
                    />
                    <select
                      value={statusFilter}
                      onChange={(e) => setStatusFilter(e.target.value)}
                      className="h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-xs"
                    >
                      <option value="">All Statuses</option>
                      <option value="Confirmed">Confirmed</option>
                      <option value="Checked In">Checked In</option>
                      <option value="Completed">Completed</option>
                      <option value="Pending Payment">Pending Payment</option>
                      <option value="Cancelled">Cancelled</option>
                    </select>
                  </div>
                  <div className="bg-[#FFFFFF] border border-[#E6E0D6]">
                    {renderBookingTable(filteredBookings, 'No bookings match the current filter.')}
                  </div>
                </div>
              )}

              {roomsSubView === 'guests' && (
                <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-6 space-y-4">
                  <div>
                    <h2 className="font-display text-2xl font-medium">Guest Directory</h2>
                    <p className="text-xs text-[#6B6257]">
                      Operational guest contact list for arrival coordination and front-desk assistance
                    </p>
                  </div>
                  {customers.length === 0 ? (
                    <p className="text-xs text-[#6B6257] py-6 text-center">No guest stay records found.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-[#FAF8F5] border-b border-[#E6E0D6] text-[#5C554C]">
                          <tr>
                            <th className="py-3 px-3">Guest Name</th>
                            <th className="py-3 px-3">Email</th>
                            <th className="py-3 px-3">Phone</th>
                            <th className="py-3 px-3 text-right">Stays</th>
                            <th className="py-3 px-3">Latest Stay Window</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EFEAE1]">
                          {customers.map((c) => (
                            <tr key={c.id}>
                              <td className="py-3 px-3 font-semibold">{c.fullName}</td>
                              <td className="py-3 px-3">{c.email}</td>
                              <td className="py-3 px-3 tabular-nums">{c.phone}</td>
                              <td className="py-3 px-3 text-right tabular-nums">{c.bookingsCount}</td>
                              <td className="py-3 px-3 tabular-nums text-[#5C554C]">
                                {c.latestCheckIn && c.latestCheckOut
                                  ? `${c.latestCheckIn} → ${c.latestCheckOut}`
                                  : '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 11. BOOKING CALENDAR */}
          {tab === 'calendar' && (
            <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <h2 className="font-display text-2xl font-medium">14-Day Room Allocation Timeline</h2>
                <div className="flex items-center gap-2 text-xs">
                  <label className="font-semibold text-[#5C554C]">Start Date:</label>
                  <input
                    type="date"
                    value={calendarStart}
                    onChange={(e) => setCalendarStart(e.target.value)}
                    className="h-9 px-2.5 border border-[#D8D0C4] bg-[#FAF8F5] tabular-nums"
                  />
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#FAF8F5]">
                      <th className="border border-[#E6E0D6] py-2 px-3 text-left min-w-[140px]">Room</th>
                      {calendarDays.map((day) => (
                        <th
                          key={day}
                          className="border border-[#E6E0D6] py-2 px-2 text-center font-mono tabular-nums min-w-[82px]"
                        >
                          {day.slice(5)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {calendarRooms.map((r) => (
                      <tr key={r.id}>
                        <td className="border border-[#E6E0D6] py-2 px-3 font-medium">
                          <span className="font-mono font-semibold">#{r.roomNumber}</span>
                          <span className="block text-[11px] text-[#6B6257]">{r.categoryName}</span>
                        </td>
                        {calendarDays.map((day) => {
                          const booking = r.bookings.find(
                            (bk) => bk.checkInDate <= day && bk.checkOutDate > day
                          );
                          const maint = r.maintenance.find(
                            (m) => m.startDate <= day && m.endDate > day
                          );
                          return (
                            <td
                              key={day}
                              className={`border border-[#E6E0D6] p-1 text-center ${
                                maint
                                  ? 'bg-[#FEF2F2] text-[#991B1B]'
                                  : booking
                                    ? booking.bookingStatus === 'Checked In'
                                      ? 'bg-[#141210] text-[#FAF8F5]'
                                      : 'bg-[#EFEAE1] text-[#141210]'
                                    : 'bg-[#FFFFFF]'
                              }`}
                              title={
                                maint
                                  ? `Maintenance: ${maint.reason}`
                                  : booking
                                    ? `${booking.bookingCode} - ${booking.guestName}`
                                    : 'Available'
                              }
                            >
                              {maint ? (
                                <span className="text-[10px] font-semibold">Maint</span>
                              ) : booking ? (
                                <span className="text-[10px] font-mono block truncate max-w-[74px]">
                                  {booking.guestName.split(' ')[0]}
                                </span>
                              ) : (
                                <span className="text-[#C7BEB2]">&middot;</span>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 12. MY PROFILE */}
          {tab === 'profile' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <form
                onSubmit={handleSaveProfile}
                className="bg-[#FFFFFF] border border-[#E6E0D6] p-6 space-y-4"
              >
                <h2 className="font-display text-2xl font-medium">Staff Profile</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-[#FAF8F5] border border-[#EFEAE1] p-3 text-xs">
                  <div>
                    <span className="text-[#6B6257] block">Assigned Role (Read-Only)</span>
                    <strong className="text-[#141210]">{user.role}</strong>
                  </div>
                  <div>
                    <span className="text-[#6B6257] block">Designation (Owner Managed)</span>
                    <strong className="text-[#141210]">{user.designation || 'Hotel Staff'}</strong>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Email Address</label>
                  <input
                    type="email"
                    disabled
                    value={user.email}
                    className="w-full h-10 px-3 border border-[#E6E0D6] bg-[#EFEAE1] text-sm text-[#5C554C]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Full Name</label>
                  <input
                    type="text"
                    required
                    value={profileName}
                    onChange={(e) => setProfileName(e.target.value)}
                    className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Phone Number</label>
                  <input
                    type="tel"
                    value={profilePhone}
                    onChange={(e) => setProfilePhone(e.target.value)}
                    className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
                  />
                </div>
                <button
                  type="submit"
                  disabled={savingProfile}
                  className="px-5 py-2.5 bg-[#141210] text-[#FAF8F5] text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  {savingProfile ? 'Saving...' : 'Update Contact Details'}
                </button>
              </form>

              <form
                onSubmit={handleChangePassword}
                className="bg-[#FFFFFF] border border-[#E6E0D6] p-6 space-y-4"
              >
                <h2 className="font-display text-2xl font-medium">Update Password (Optional)</h2>
                <p className="text-xs text-[#6B6257]">
                  You may update your login password at any time. Your owner-issued password remains valid unless changed here or by the Property Owner.
                </p>
                <div>
                  <label className="block text-xs font-semibold mb-1">Current Password</label>
                  <input
                    type="password"
                    required
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">New Password (min 8 chars)</label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Confirm New Password</label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
                  />
                </div>
                <button
                  type="submit"
                  disabled={savingPassword}
                  className="px-5 py-2.5 bg-[#9A7240] text-[#FAF8F5] text-xs font-semibold cursor-pointer disabled:opacity-60"
                >
                  {savingPassword ? 'Updating...' : 'Change Password'}
                </button>
              </form>
            </div>
          )}
        </div>
      </div>

      {/* Room Allocation Modal (Enforces Housekeeping Ready/Inspected + Zero Open Maintenance) */}
      {allocateTarget && (
        <div className="fixed inset-0 z-50 bg-[#141210]/60 flex items-center justify-center p-4">
          <div className="bg-[#FFFFFF] border border-[#E6E0D6] max-w-xl w-full p-6 space-y-4">
            <div className="flex justify-between items-start border-b border-[#EFEAE1] pb-3">
              <div>
                <p className="text-xs font-mono text-[#7D5B30]">{allocateTarget.bookingCode}</p>
                <h3 className="font-display text-2xl">
                  Allocate {allocateTarget.roomsCount} Room(s)
                </h3>
                <p className="text-xs text-[#5C554C]">
                  {allocateTarget.categoryName} &middot; {allocateTarget.checkInDate} to{' '}
                  {allocateTarget.checkOutDate}
                </p>
              </div>
              <button type="button" onClick={() => setAllocateTarget(null)} className="cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 max-h-72 overflow-y-auto">
              {rooms
                .filter((r) => r.categoryId === allocateTarget.categoryId)
                .map((r) => {
                  const isSelected = selectedRoomIds.includes(r.id);
                  const hk = r.housekeepingStatus || 'Ready';
                  const hasOpenMaint = (r.openMaintenanceRequests?.length || 0) > 0;
                  const blocked =
                    ['Under Maintenance', 'Out of Service', 'Cleaning Required'].includes(r.status) ||
                    !['Ready', 'Inspected'].includes(hk) ||
                    hasOpenMaint;

                  return (
                    <button
                      key={r.id}
                      type="button"
                      disabled={blocked && !isSelected}
                      onClick={() => {
                        if (isSelected) {
                          setSelectedRoomIds((prev) => prev.filter((id) => id !== r.id));
                        } else if (selectedRoomIds.length < allocateTarget.roomsCount) {
                          setSelectedRoomIds((prev) => [...prev, r.id]);
                        } else if (allocateTarget.roomsCount === 1) {
                          setSelectedRoomIds([r.id]);
                        }
                      }}
                      className={`p-3 border text-left text-xs cursor-pointer disabled:opacity-45 ${
                        isSelected
                          ? 'bg-[#141210] text-[#FAF8F5] border-[#141210]'
                          : 'bg-[#FAF8F5] border-[#D8D0C4]'
                      }`}
                    >
                      <div className="font-mono font-semibold">
                        Room {r.roomNumber} <span className="text-[10px]">(Fl {r.floor})</span>
                      </div>
                      <div className="text-[11px] opacity-85">{r.status}</div>
                      <div className="text-[10px] opacity-80">HK: {hk}</div>
                      {hasOpenMaint && (
                        <div className="text-[10px] text-[#B91C1C] font-semibold">Maint. Open</div>
                      )}
                    </button>
                  );
                })}
            </div>

            <div className="flex justify-end gap-3 pt-3 border-t border-[#EFEAE1]">
              <button
                type="button"
                onClick={() => setAllocateTarget(null)}
                className="px-4 py-2 text-xs font-semibold border border-[#D8D0C4] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveAllocation}
                disabled={selectedRoomIds.length !== allocateTarget.roomsCount}
                className="px-5 py-2 text-xs font-semibold bg-[#9A7240] text-[#FAF8F5] cursor-pointer disabled:opacity-50"
              >
                Confirm Room Assignment
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Update Physical Room Status Modal */}
      {roomEditTarget && (
        <div className="fixed inset-0 z-50 bg-[#141210]/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveRoomStatus}
            className="bg-[#FFFFFF] border border-[#E6E0D6] max-w-md w-full p-6 space-y-4"
          >
            <div className="flex justify-between items-center border-b border-[#EFEAE1] pb-3">
              <h3 className="font-display text-2xl">Room {roomEditTarget.roomNumber} Status</h3>
              <button type="button" onClick={() => setRoomEditTarget(null)} className="cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1.5">Operational Status</label>
              <select
                value={roomNextStatus}
                onChange={(e) => setRoomNextStatus(e.target.value as RoomStatus)}
                className="w-full h-10 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm"
              >
                {ROOM_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>

            {(roomNextStatus === 'Under Maintenance' || roomNextStatus === 'Out of Service') && (
              <div className="grid grid-cols-2 gap-3 p-3 bg-[#FAF8F5] border border-[#E6E0D6]">
                <div>
                  <label className="block text-xs font-semibold mb-1">Start Date</label>
                  <input
                    type="date"
                    value={maintStart}
                    onChange={(e) => setMaintStart(e.target.value)}
                    className="w-full h-9 px-2 border border-[#D8D0C4] text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">End Date</label>
                  <input
                    type="date"
                    value={maintEnd}
                    onChange={(e) => setMaintEnd(e.target.value)}
                    className="w-full h-9 px-2 border border-[#D8D0C4] text-xs"
                  />
                </div>
                <div className="col-span-2">
                  <label className="block text-xs font-semibold mb-1">Maintenance Reason</label>
                  <input
                    type="text"
                    value={maintReason}
                    onChange={(e) => setMaintReason(e.target.value)}
                    placeholder="HVAC servicing, stone polishing..."
                    className="w-full h-9 px-2 border border-[#D8D0C4] text-xs"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold mb-1.5">Housekeeping / Desk Notes</label>
              <textarea
                rows={2}
                value={roomNotes}
                onChange={(e) => setRoomNotes(e.target.value)}
                className="w-full p-2.5 border border-[#D8D0C4] bg-[#FAF8F5] text-xs"
              />
            </div>

            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setRoomEditTarget(null)}
                className="px-4 py-2 text-xs font-semibold border border-[#D8D0C4] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-5 py-2 text-xs font-semibold bg-[#141210] text-[#FAF8F5] cursor-pointer"
              >
                Save Status
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

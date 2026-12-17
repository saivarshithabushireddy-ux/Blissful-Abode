import { useEffect, useMemo, useState } from 'react';
import { Calendar, Check, Search, Star, Users, ShieldCheck, Sparkles, Clock, Heart } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useRouter } from '../context/RouterContext';
import { useToast } from '../context/ToastContext';
import { LuxuryImage } from '../components/LuxuryImage';
import type { NightlyRateItem, ReviewItem, RoomCategory } from '../types/hotel';

function addDaysIso(baseDate: string, days: number): string {
  const d = new Date(`${baseDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

interface SearchResultItem {
  category: RoomCategory;
  nights: number;
  roomsCount: number;
  adults: number;
  children: number;
  isBookable: boolean;
  pricing: {
    taxRate: number;
    subtotalAmount: number;
    taxAmount: number;
    totalAmount: number;
    nightlyBreakdown?: NightlyRateItem[];
  };
}

export interface PendingBookingDraft {
  categoryId: string;
  checkInDate: string;
  checkOutDate: string;
  adults: number;
  children: number;
  roomsCount: number;
}

export function HomePage({
  onSelectBookingDraft,
}: {
  onSelectBookingDraft: (draft: PendingBookingDraft) => void;
}) {
  const { user, apiFetch } = useAuth();
  const { navigate } = useRouter();
  const { showToast } = useToast();

  const today = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const [checkInDate, setCheckInDate] = useState(() => addDaysIso(today, 1));
  const [checkOutDate, setCheckOutDate] = useState(() => addDaysIso(today, 3));
  const [adults, setAdults] = useState(2);
  const [children, setChildren] = useState(0);
  const [roomsCount, setRoomsCount] = useState(1);
  const [preferredCategoryId, setPreferredCategoryId] = useState('');

  const [categories, setCategories] = useState<RoomCategory[]>([]);
  const [reviews, setReviews] = useState<ReviewItem[]>([]);
  const [favouriteIds, setFavouriteIds] = useState<string[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(true);

  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<SearchResultItem[] | null>(null);
  const [searchMeta, setSearchMeta] = useState<{ nights: number } | null>(null);
  const [selectedSuiteDetail, setSelectedSuiteDetail] = useState<RoomCategory | null>(null);

  const calculatedNights = useMemo(() => {
    if (!checkInDate || !checkOutDate || checkOutDate <= checkInDate) return 0;
    const ms = new Date(`${checkOutDate}T00:00:00Z`).getTime() - new Date(`${checkInDate}T00:00:00Z`).getTime();
    return Math.round(ms / (1000 * 60 * 60 * 24));
  }, [checkInDate, checkOutDate]);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const [catRes, revRes] = await Promise.all([
          fetch('/api/rooms/categories'),
          fetch('/api/rooms/reviews'),
        ]);
        if (catRes.ok && active) {
          const d = await catRes.json();
          setCategories(d.categories || []);
        }
        if (revRes.ok && active) {
          const r = await revRes.json();
          setReviews(r.reviews || []);
        }
      } catch {
        // Ignore transient load errors
      } finally {
        if (active) setLoadingCatalog(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    if (user?.role === 'CUSTOMER') {
      apiFetch<{ favouriteIds: string[] }>('/api/customer/favourites')
        .then((res) => {
          if (active) setFavouriteIds(res.favouriteIds || []);
        })
        .catch(() => {});
    } else {
      setFavouriteIds([]);
    }
    return () => {
      active = false;
    };
  }, [user, apiFetch]);

  const handleToggleFavourite = async (categoryId: string, categoryName: string) => {
    if (!user) {
      showToast('Sign in as a guest to save rooms to My Favourite Rooms.', 'error');
      navigate('/login');
      return;
    }
    if (user.role !== 'CUSTOMER') {
      showToast('Only customer accounts can save favourite rooms.', 'error');
      return;
    }
    const isFav = favouriteIds.includes(categoryId);
    try {
      const res = await apiFetch<{ favouriteIds: string[] }>(
        `/api/customer/favourites/${categoryId}`,
        { method: isFav ? 'DELETE' : 'POST' }
      );
      setFavouriteIds(res.favouriteIds || []);
      showToast(
        isFav
          ? `${categoryName} removed from Favourite Rooms.`
          : `${categoryName} saved to My Favourite Rooms.`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to update favourites.', 'error');
    }
  };

  const handleSearch = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (calculatedNights < 1) {
      showToast('Check-out date must be at least one night after check-in.', 'error');
      return;
    }
    setSearching(true);
    try {
      const qs = new URLSearchParams({
        checkIn: checkInDate,
        checkOut: checkOutDate,
        adults: String(adults),
        children: String(children),
        roomsCount: String(roomsCount),
      });
      if (preferredCategoryId) qs.set('categoryId', preferredCategoryId);

      const resp = await fetch(`/api/rooms/search?${qs.toString()}`);
      const data = await resp.json();
      if (!resp.ok) {
        showToast(data.error || 'Unable to check availability.', 'error');
        return;
      }
      setSearchResults(data.results || []);
      setSearchMeta({ nights: data.search.nights });
      document.getElementById('search-results-block')?.scrollIntoView({ behavior: 'smooth' });
    } catch {
      showToast('Unable to check live availability right now.', 'error');
    } finally {
      setSearching(false);
    }
  };

  const handleBookCategory = (categoryId: string) => {
    if (calculatedNights < 1) {
      showToast('Please select valid check-in and check-out dates first.', 'error');
      document.getElementById('availability-section')?.scrollIntoView({ behavior: 'smooth' });
      return;
    }
    const draft: PendingBookingDraft = {
      categoryId,
      checkInDate,
      checkOutDate,
      adults,
      children,
      roomsCount,
    };
    onSelectBookingDraft(draft);
    if (!user) {
      showToast('Please sign in or create a guest account to complete your reservation.', 'success');
      navigate('/login?redirect=/book');
      return;
    }
    if (user.role !== 'CUSTOMER') {
      showToast('Please sign in with a Customer account to make a room reservation.', 'error');
      return;
    }
    navigate('/book');
  };

  return (
    <div className="bg-[#FAF8F5] text-[#141210]">
      {/* Customer Welcome Strip */}
      {user && user.role === 'CUSTOMER' && (
        <div className="bg-[#F1EDE6] border-b border-[#E6E0D6]">
          <div className="max-w-7xl mx-auto px-4 sm:px-8 py-3 flex flex-wrap items-center justify-between gap-3 text-sm">
            <div>
              <span className="font-medium text-[#141210]">Welcome back, {user.fullName}.</span>
              <span className="text-[#5C554C] ml-2">
                {user.emailVerified
                  ? 'Your guest account is verified and ready for reservations.'
                  : 'Please verify your email address in My Stays to receive instant receipts.'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => navigate('/customer/dashboard')}
              className="text-xs font-semibold text-[#7D5B30] hover:text-[#141210] underline underline-offset-4 cursor-pointer whitespace-nowrap"
            >
              Open Customer Dashboard
            </button>
          </div>
        </div>
      )}

      {/* Hero Section */}
      <section className="relative min-h-[540px] lg:min-h-[620px] flex items-end">
        <div className="absolute inset-0 overflow-hidden bg-[#141210]">
          <LuxuryImage
            src="/src/assets/images/hero_blissful_lobby_1797315938663.jpg"
            alt="Blissful Abodes grand travertine lobby and courtyard at twilight"
            className="w-full h-full object-cover opacity-90"
            fallbackTitle="Blissful Abodes Sanctuary"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#141210]/85 via-[#141210]/40 to-[#141210]/25" />
        </div>

        <div className="relative z-10 max-w-7xl mx-auto w-full px-4 sm:px-8 py-14 lg:py-20">
          <div className="max-w-2xl">
            <p className="text-xs tracking-[0.2em] text-[#E8D9C5] font-medium mb-3">
              BENGALURU &middot; LUXURY SANCTUARY HOTEL
            </p>
            <h1 className="font-display text-4xl sm:text-5xl lg:text-6xl font-medium text-[#FAF8F5] leading-[1.08] tracking-tight mb-5">
              Quiet architectural luxury crafted for unhurried stays.
            </h1>
            <p className="text-base sm:text-lg text-[#E6DDD0] leading-relaxed mb-8 max-w-xl">
              Discover travertine suites, private courtyard gardens, and attentive personal hospitality at Blissful Abodes.
            </p>
            <div className="flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={() =>
                  document.getElementById('availability-section')?.scrollIntoView({ behavior: 'smooth' })
                }
                className="px-6 py-3.5 bg-[#9A7240] hover:bg-[#825E32] text-[#FAF8F5] text-sm font-semibold tracking-wide transition-colors cursor-pointer whitespace-nowrap"
              >
                Check Room Availability
              </button>
              <button
                type="button"
                onClick={() =>
                  document.getElementById('suites-section')?.scrollIntoView({ behavior: 'smooth' })
                }
                className="px-6 py-3.5 bg-[#FAF8F5]/10 hover:bg-[#FAF8F5]/20 text-[#FAF8F5] border border-[#FAF8F5]/35 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap"
              >
                Explore Suites
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Search & Availability Engine */}
      <section id="availability-section" className="max-w-7xl mx-auto px-4 sm:px-8 -mt-8 relative z-20">
        <form
          onSubmit={handleSearch}
          className="bg-[#FFFFFF] border border-[#E6E0D6] shadow-sm p-5 sm:p-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 pb-4 mb-5 border-b border-[#EFEAE1]">
            <div>
              <h2 className="font-display text-2xl font-medium text-[#141210]">
                Search Live Availability
              </h2>
              <p className="text-xs text-[#6B6257] mt-0.5">
                Real-time inventory verification &middot; Instant rate and tax calculation
              </p>
            </div>
            <div className="text-xs font-mono tabular-nums text-[#5C554C]">
              {calculatedNights > 0 ? `${calculatedNights} Night${calculatedNights > 1 ? 's' : ''} Selected` : 'Select valid dates'}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-4 items-end">
            <div>
              <label className="block text-xs font-semibold text-[#4A433B] mb-1.5">
                Check-In Date
              </label>
              <div className="relative">
                <input
                  type="date"
                  min={today}
                  value={checkInDate}
                  onChange={(e) => {
                    const next = e.target.value;
                    setCheckInDate(next);
                    if (checkOutDate <= next) {
                      setCheckOutDate(addDaysIso(next, 1));
                    }
                  }}
                  required
                  className="w-full h-11 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm tabular-nums focus:outline-none focus:border-[#9A7240]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#4A433B] mb-1.5">
                Check-Out Date
              </label>
              <input
                type="date"
                min={addDaysIso(checkInDate || today, 1)}
                value={checkOutDate}
                onChange={(e) => setCheckOutDate(e.target.value)}
                required
                className="w-full h-11 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm tabular-nums focus:outline-none focus:border-[#9A7240]"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-semibold text-[#4A433B] mb-1.5">Adults</label>
                <select
                  value={adults}
                  onChange={(e) => setAdults(Number(e.target.value))}
                  className="w-full h-11 px-2.5 border border-[#D8D0C4] bg-[#FAF8F5] text-sm tabular-nums focus:outline-none focus:border-[#9A7240]"
                >
                  {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#4A433B] mb-1.5">Children</label>
                <select
                  value={children}
                  onChange={(e) => setChildren(Number(e.target.value))}
                  className="w-full h-11 px-2.5 border border-[#D8D0C4] bg-[#FAF8F5] text-sm tabular-nums focus:outline-none focus:border-[#9A7240]"
                >
                  {[0, 1, 2, 3, 4, 5, 6].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#4A433B] mb-1.5">Rooms</label>
              <select
                value={roomsCount}
                onChange={(e) => setRoomsCount(Number(e.target.value))}
                className="w-full h-11 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm tabular-nums focus:outline-none focus:border-[#9A7240]"
              >
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>
                    {n} Room{n > 1 ? 's' : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#4A433B] mb-1.5">
                Preferred Category
              </label>
              <select
                value={preferredCategoryId}
                onChange={(e) => setPreferredCategoryId(e.target.value)}
                className="w-full h-11 px-3 border border-[#D8D0C4] bg-[#FAF8F5] text-sm focus:outline-none focus:border-[#9A7240]"
              >
                <option value="">All Room Categories</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="submit"
              disabled={searching}
              className="h-11 px-5 bg-[#141210] hover:bg-[#2B2622] text-[#FAF8F5] text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
            >
              <Search className="w-4 h-4" />
              {searching ? 'Checking...' : 'Check Availability'}
            </button>
          </div>
        </form>
      </section>

      {/* Live Search Results Block */}
      {searchResults !== null && (
        <section id="search-results-block" className="max-w-7xl mx-auto px-4 sm:px-8 pt-12">
          <div className="flex flex-wrap items-baseline justify-between gap-4 mb-6 pb-3 border-b border-[#E6E0D6]">
            <div>
              <h2 className="font-display text-3xl font-medium text-[#141210]">
                Available Accommodations
              </h2>
              <p className="text-sm text-[#5C554C] mt-1 tabular-nums">
                {checkInDate} to {checkOutDate} &middot; {searchMeta?.nights || calculatedNights} Night(s) &middot; {roomsCount} Room(s) &middot; {adults} Adult(s), {children} Child(ren)
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSearchResults(null)}
              className="text-xs font-semibold text-[#7D5B30] hover:underline cursor-pointer"
            >
              Clear Filter
            </button>
          </div>

          {searchResults.length === 0 ? (
            <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-10 text-center">
              <p className="font-display text-2xl text-[#141210] mb-2">
                No matching categories available for these exact parameters
              </p>
              <p className="text-sm text-[#5C554C] max-w-lg mx-auto">
                Try increasing the number of rooms for larger groups, adjusting your stay dates, or clearing the preferred category filter.
              </p>
            </div>
          ) : (
            <div className="space-y-6">
              {searchResults.map((item) => {
                const isFav = favouriteIds.includes(item.category.id);
                const breakdown = item.pricing.nightlyBreakdown || [];
                return (
                  <div
                    key={item.category.id}
                    className="bg-[#FFFFFF] border border-[#E6E0D6] grid grid-cols-1 lg:grid-cols-12 items-stretch"
                  >
                    <div className="lg:col-span-4 aspect-[4/3] lg:aspect-auto overflow-hidden bg-[#EFEAE1] relative">
                      <LuxuryImage
                        src={item.category.imageUrl}
                        alt={item.category.name}
                        className="w-full h-full object-cover"
                        fallbackTitle={item.category.name}
                      />
                      <button
                        type="button"
                        onClick={() => void handleToggleFavourite(item.category.id, item.category.name)}
                        aria-label={isFav ? 'Remove from favourites' : 'Save to favourites'}
                        className="absolute top-3 right-3 w-9 h-9 bg-[#FFFFFF]/95 border border-[#E6E0D6] flex items-center justify-center cursor-pointer hover:border-[#9A7240]"
                      >
                        <Heart
                          className={`w-4 h-4 ${isFav ? 'fill-[#9A7240] text-[#9A7240]' : 'text-[#141210]'}`}
                        />
                      </button>
                    </div>
                    <div className="lg:col-span-5 p-6 flex flex-col justify-between border-b lg:border-b-0 lg:border-r border-[#EFEAE1]">
                      <div>
                        <div className="flex items-center gap-2 text-xs text-[#6B6257] mb-1.5">
                          <span>{item.category.sizeSqft} sq ft</span>
                          <span aria-hidden="true">&middot;</span>
                          <span>{item.category.bedType}</span>
                          <span aria-hidden="true">&middot;</span>
                          <span>Up to {item.category.maxOccupancy} Guests / Room</span>
                        </div>
                        <h3 className="font-display text-2xl font-medium text-[#141210]">
                          {item.category.name}
                        </h3>
                        <p className="text-sm text-[#5C554C] mt-2 leading-relaxed">
                          {item.category.description}
                        </p>
                      </div>
                      <div className="mt-4 pt-4 border-t border-[#F1EDE6] flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-[#4A433B]">
                        {item.category.amenities.slice(0, 4).map((am) => (
                          <span key={am} className="inline-flex items-center gap-1.5">
                            <Check className="w-3.5 h-3.5 text-[#9A7240]" />
                            {am}
                          </span>
                        ))}
                      </div>
                    </div>
                    <div className="lg:col-span-3 p-6 bg-[#FAF8F5] flex flex-col justify-between">
                      <div className="space-y-2 text-sm">
                        <div className="flex justify-between text-[#5C554C]">
                          <span>Avg Rate / night</span>
                          <span className="tabular-nums font-medium text-[#141210]">
                            &#8377;{item.category.pricePerNight.toLocaleString('en-IN')}
                          </span>
                        </div>
                        {breakdown.length > 0 && breakdown.some((n) => n.ruleType !== 'BASE') && (
                          <div className="text-[11px] bg-[#FFFFFF] border border-[#E6E0D6] p-2 space-y-1">
                            <span className="font-semibold text-[#7D5B30] block">Nightly Tariff Breakdown</span>
                            {breakdown.slice(0, 4).map((n) => (
                              <div key={n.date} className="flex justify-between tabular-nums text-[#5C554C]">
                                <span>{n.date.slice(5)} ({n.ruleName})</span>
                                <span>&#8377;{n.rate.toLocaleString('en-IN')}</span>
                              </div>
                            ))}
                            {breakdown.length > 4 && (
                              <span className="text-[10px] text-[#8C8174]">
                                +{breakdown.length - 4} more night(s)
                              </span>
                            )}
                          </div>
                        )}
                        <div className="flex justify-between text-[#5C554C]">
                          <span>
                            {item.nights} night(s) &times; {item.roomsCount} room(s)
                          </span>
                          <span className="tabular-nums">
                            &#8377;{item.pricing.subtotalAmount.toLocaleString('en-IN')}
                          </span>
                        </div>
                        <div className="flex justify-between text-[#5C554C]">
                          <span>Taxes ({Math.round(item.pricing.taxRate * 100)}% GST)</span>
                          <span className="tabular-nums">
                            &#8377;{item.pricing.taxAmount.toLocaleString('en-IN')}
                          </span>
                        </div>
                        <div className="pt-2 border-t border-[#E6E0D6] flex justify-between items-baseline">
                          <span className="font-semibold text-[#141210]">Final Total</span>
                          <span className="text-xl font-semibold tabular-nums text-[#141210]">
                            &#8377;{item.pricing.totalAmount.toLocaleString('en-IN')}
                          </span>
                        </div>
                        <p className="text-xs text-[#15803D] font-medium pt-1 tabular-nums">
                          {item.category.availableRoomsCount} unit(s) available for these dates
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleBookCategory(item.category.id)}
                        className="mt-5 w-full py-3 px-4 bg-[#9A7240] hover:bg-[#825E32] text-[#FAF8F5] text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
                      >
                        Book Selected Room
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Room Categories Showcase */}
      <section id="suites-section" className="max-w-7xl mx-auto px-4 sm:px-8 py-16">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-10 pb-4 border-b border-[#E6E0D6]">
          <div>
            <p className="text-xs tracking-[0.16em] text-[#7D5B30] font-semibold mb-2">
              ACCOMMODATIONS
            </p>
            <h2 className="font-display text-3xl sm:text-4xl font-medium text-[#141210]">
              Curated Rooms &amp; Suites
            </h2>
          </div>
          <p className="text-sm text-[#5C554C] max-w-md">
            Select your preferred accommodation tier. Private suite assignments are curated confidentially upon arrival.
          </p>
        </div>

        {loadingCatalog ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
            {[1, 2, 3].map((n) => (
              <div key={n} className="bg-[#FFFFFF] border border-[#E6E0D6] h-96 animate-pulse" />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
            {categories.map((cat) => {
              const isFav = favouriteIds.includes(cat.id);
              const hasSeasonalDiff =
                cat.basePricePerNight !== undefined && cat.basePricePerNight !== cat.pricePerNight;
              return (
                <article
                  key={cat.id}
                  className="bg-[#FFFFFF] border border-[#E6E0D6] flex flex-col justify-between transition-transform duration-150 hover:-translate-y-0.5"
                >
                  <div>
                    <div className="aspect-[4/3] bg-[#EFEAE1] overflow-hidden relative">
                      <LuxuryImage
                        src={cat.imageUrl}
                        alt={cat.name}
                        className="w-full h-full object-cover"
                        fallbackTitle={cat.name}
                      />
                      <button
                        type="button"
                        onClick={() => void handleToggleFavourite(cat.id, cat.name)}
                        aria-label={isFav ? `Remove ${cat.name} from favourites` : `Add ${cat.name} to favourites`}
                        className="absolute top-3 right-3 w-9 h-9 bg-[#FFFFFF]/95 border border-[#E6E0D6] flex items-center justify-center cursor-pointer hover:border-[#9A7240]"
                      >
                        <Heart
                          className={`w-4 h-4 ${isFav ? 'fill-[#9A7240] text-[#9A7240]' : 'text-[#141210]'}`}
                        />
                      </button>
                    </div>
                    <div className="p-6">
                      <div className="flex items-center justify-between gap-2 text-xs text-[#6B6257] mb-2">
                        <span>
                          {cat.sizeSqft} sq ft &middot; Up to {cat.maxOccupancy} Guests
                        </span>
                        <span className="inline-flex items-center gap-1 tabular-nums text-[#141210] font-medium">
                          <Star className="w-3.5 h-3.5 fill-[#9A7240] text-[#9A7240]" />
                          {cat.avgRating !== null ? `${cat.avgRating} (${cat.reviewCount})` : 'New Suite'}
                        </span>
                      </div>

                      <h3 className="font-display text-2xl font-medium text-[#141210] mb-1">
                        {cat.name}
                      </h3>
                      <p className="text-xs text-[#7D5B30] font-medium mb-3">
                        {cat.activePriceLabel && cat.activePriceLabel !== 'Standard Tariff'
                          ? `${cat.tagline} · ${cat.activePriceLabel}`
                          : cat.tagline}
                      </p>
                      <p className="text-sm text-[#5C554C] leading-relaxed line-clamp-3 mb-4">
                        {cat.description}
                      </p>

                      <div className="pt-3 border-t border-[#F1EDE6] space-y-1.5 text-xs text-[#4A433B]">
                        {cat.amenities.slice(0, 3).map((am) => (
                          <div key={am} className="flex items-center gap-2">
                            <Check className="w-3.5 h-3.5 text-[#9A7240] shrink-0" />
                            <span>{am}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="px-6 py-4 bg-[#FAF8F5] border-t border-[#E6E0D6] flex items-center justify-between gap-4">
                    <div>
                      <div className="text-lg font-semibold tabular-nums text-[#141210]">
                        {hasSeasonalDiff && cat.basePricePerNight && (
                          <span className="text-xs text-[#8C8174] line-through mr-1.5">
                            &#8377;{cat.basePricePerNight.toLocaleString('en-IN')}
                          </span>
                        )}
                        &#8377;{cat.pricePerNight.toLocaleString('en-IN')}
                        <span className="text-xs font-normal text-[#6B6257]"> / night</span>
                      </div>
                      <div className="text-xs text-[#5C554C] tabular-nums">
                        {(cat.availableRoomsCount ?? 0) > 0
                          ? `${cat.availableRoomsCount} available today`
                          : 'Limited dates available'}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedSuiteDetail(cat)}
                        className="px-3 py-2 text-xs font-semibold text-[#141210] border border-[#D8D0C4] hover:border-[#141210] transition-colors cursor-pointer whitespace-nowrap"
                      >
                        Details
                      </button>
                      <button
                        type="button"
                        onClick={() => handleBookCategory(cat.id)}
                        className="px-4 py-2 text-xs font-semibold bg-[#141210] hover:bg-[#2B2622] text-[#FAF8F5] transition-colors cursor-pointer whitespace-nowrap"
                      >
                        Reserve
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Sanctuary & Hospitality Standards */}
      <section id="sanctuary-section" className="bg-[#141210] text-[#FAF8F5] py-16">
        <div className="max-w-7xl mx-auto px-4 sm:px-8">
          <div className="max-w-2xl mb-12">
            <p className="text-xs tracking-[0.16em] text-[#C9A472] font-semibold mb-2">
              THE SANCTUARY EXPERIENCE
            </p>
            <h2 className="font-display text-3xl sm:text-4xl font-medium">
              Designed for effortless arrival and private repose.
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-8 border-t border-[#2E2924] pt-10">
            <div>
              <Calendar className="w-5 h-5 text-[#C9A472] mb-3" />
              <h3 className="font-display text-xl mb-2">Transparent Cancellation</h3>
              <p className="text-sm text-[#A69B8D] leading-relaxed">
                Complimentary 100% refund up to 48 hours before arrival, and 50% refund between 24 and 48 hours.
              </p>
            </div>
            <div>
              <ShieldCheck className="w-5 h-5 text-[#C9A472] mb-3" />
              <h3 className="font-display text-xl mb-2">Verified Payments</h3>
              <p className="text-sm text-[#A69B8D] leading-relaxed">
                Encrypted Razorpay checkout supporting UPI, Credit &amp; Debit Cards, and Netbanking with zero stored card data.
              </p>
            </div>
            <div>
              <Users className="w-5 h-5 text-[#C9A472] mb-3" />
              <h3 className="font-display text-xl mb-2">Private Suite Privacy</h3>
              <p className="text-sm text-[#A69B8D] leading-relaxed">
                Room numbers remain confidential with reception staff until check-in, protecting guest privacy at every step.
              </p>
            </div>
            <div>
              <Clock className="w-5 h-5 text-[#C9A472] mb-3" />
              <h3 className="font-display text-xl mb-2">24-Hour Concierge</h3>
              <p className="text-sm text-[#A69B8D] leading-relaxed">
                Dedicated chauffeur transfers, in-suite dining, and curated city itineraries tailored to your stay.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Verified Guest Reviews */}
      <section id="reviews-section" className="max-w-7xl mx-auto px-4 sm:px-8 py-16">
        <div className="mb-8 pb-4 border-b border-[#E6E0D6] flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs tracking-[0.16em] text-[#7D5B30] font-semibold mb-2">
              VERIFIED GUEST IMPRESSIONS
            </p>
            <h2 className="font-display text-3xl font-medium text-[#141210]">
              Reviews from Completed Stays
            </h2>
          </div>
          <span className="text-xs text-[#6B6257]">
            Only guests who have checked out of a verified reservation may submit reviews.
          </span>
        </div>

        {reviews.length === 0 ? (
          <div className="bg-[#FFFFFF] border border-[#E6E0D6] p-8 text-center">
            <Sparkles className="w-6 h-6 text-[#9A7240] mx-auto mb-2" />
            <p className="font-display text-xl text-[#141210] mb-1">
              Guest reviews appear after completed stays
            </p>
            <p className="text-sm text-[#5C554C]">
              Every review displayed here comes directly from verified guest check-outs in our database.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {reviews.map((rv) => (
              <div key={rv.id} className="bg-[#FFFFFF] border border-[#E6E0D6] p-6 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <div className="flex items-center gap-0.5 text-[#9A7240]">
                      {Array.from({ length: 5 }).map((_, idx) => (
                        <Star
                          key={idx}
                          className={`w-3.5 h-3.5 ${idx < rv.rating ? 'fill-[#9A7240]' : 'text-[#D8D0C4]'}`}
                        />
                      ))}
                    </div>
                    <span className="text-xs text-[#6B6257] tabular-nums">
                      {rv.createdAt.slice(0, 10)}
                    </span>
                  </div>
                  <h3 className="font-semibold text-sm text-[#141210] mb-1.5">{rv.title}</h3>
                  <p className="text-sm text-[#4A433B] leading-relaxed">{rv.comment}</p>
                  {rv.photoUrls && rv.photoUrls.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {rv.photoUrls.map((url, i) => (
                        <img
                          key={i}
                          src={url}
                          alt={`Guest stay upload ${i + 1}`}
                          className="w-16 h-16 object-cover border border-[#E6E0D6]"
                        />
                      ))}
                    </div>
                  )}
                  {rv.adminResponse && (
                    <div className="mt-3 bg-[#FAF8F5] border-l-2 border-[#9A7240] p-2.5 text-xs text-[#4A433B]">
                      <span className="font-semibold text-[#141210] block mb-0.5">
                        Hotel Management Response
                      </span>
                      {rv.adminResponse}
                    </div>
                  )}
                </div>
                <div className="mt-4 pt-3 border-t border-[#F1EDE6] text-xs text-[#6B6257]">
                  <span className="font-semibold text-[#141210]">{rv.customerName}</span>
                  <span aria-hidden="true"> &middot; </span>
                  <span>{rv.categoryName}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Suite Details Modal */}
      {selectedSuiteDetail && (
        <div className="fixed inset-0 z-50 bg-[#141210]/60 flex items-center justify-center p-4">
          <div className="bg-[#FFFFFF] border border-[#E6E0D6] max-w-2xl w-full max-h-[90vh] overflow-y-auto">
            <div className="aspect-[16/9] bg-[#EFEAE1]">
              <LuxuryImage
                src={selectedSuiteDetail.imageUrl}
                alt={selectedSuiteDetail.name}
                className="w-full h-full object-cover"
                fallbackTitle={selectedSuiteDetail.name}
              />
            </div>
            <div className="p-6 sm:p-8">
              <div className="text-xs text-[#6B6257] mb-1">
                {selectedSuiteDetail.sizeSqft} sq ft &middot; {selectedSuiteDetail.bedType} &middot; Max {selectedSuiteDetail.maxAdults} Adults, {selectedSuiteDetail.maxChildren} Children (Up to {selectedSuiteDetail.maxOccupancy} total)
              </div>
              <h3 className="font-display text-3xl font-medium text-[#141210] mb-3">
                {selectedSuiteDetail.name}
              </h3>
              <p className="text-sm text-[#4A433B] leading-relaxed mb-6">
                {selectedSuiteDetail.description}
              </p>
              <h4 className="text-xs font-semibold tracking-wider text-[#6B6257] mb-3">
                SUITE AMENITIES
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-sm text-[#141210] mb-6">
                {selectedSuiteDetail.amenities.map((am) => (
                  <div key={am} className="flex items-center gap-2">
                    <Check className="w-4 h-4 text-[#9A7240] shrink-0" />
                    <span>{am}</span>
                  </div>
                ))}
              </div>
              <div className="flex items-center justify-between pt-5 border-t border-[#E6E0D6]">
                <div className="text-xl font-semibold tabular-nums">
                  &#8377;{selectedSuiteDetail.pricePerNight.toLocaleString('en-IN')}
                  <span className="text-xs font-normal text-[#6B6257]"> / night + taxes</span>
                </div>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setSelectedSuiteDetail(null)}
                    className="px-4 py-2 text-xs font-semibold border border-[#D8D0C4] hover:border-[#141210] cursor-pointer"
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const id = selectedSuiteDetail.id;
                      setSelectedSuiteDetail(null);
                      handleBookCategory(id);
                    }}
                    className="px-5 py-2.5 text-xs font-semibold bg-[#141210] text-[#FAF8F5] hover:bg-[#2B2622] cursor-pointer"
                  >
                    Reserve This Suite
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

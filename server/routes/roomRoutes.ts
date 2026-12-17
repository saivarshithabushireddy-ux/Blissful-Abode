import express from 'express';
import { db } from '../db/sqlite.ts';
import { getPublicIntegrationStatus } from '../config/env.ts';
import {
  calculateNights,
  getCategoryAvailability,
  getTodayIsoDate,
  isValidIsoDate,
  listRoomCategoriesWithStats,
} from '../services/bookingService.ts';
import { calculateMultiPeriodPricing } from '../services/pricingService.ts';

export const roomRouter = express.Router();

roomRouter.get('/status', (_req, res) => {
  res.json(getPublicIntegrationStatus());
});

roomRouter.get('/categories', (req, res) => {
  const checkInDate = typeof req.query.checkIn === 'string' ? req.query.checkIn : undefined;
  const checkOutDate = typeof req.query.checkOut === 'string' ? req.query.checkOut : undefined;
  const categories = listRoomCategoriesWithStats({
    includeInactive: false,
    checkInDate,
    checkOutDate,
  });
  res.json({ categories });
});

roomRouter.get('/search', (req, res) => {
  const checkInDate = String(req.query.checkIn || '').trim();
  const checkOutDate = String(req.query.checkOut || '').trim();
  const adults = Math.max(1, Number(req.query.adults || 2));
  const children = Math.max(0, Number(req.query.children || 0));
  const roomsCount = Math.max(1, Number(req.query.roomsCount || 1));
  const preferredCategoryId = typeof req.query.categoryId === 'string' ? req.query.categoryId.trim() : '';

  if (!isValidIsoDate(checkInDate) || !isValidIsoDate(checkOutDate)) {
    res.status(400).json({ error: 'Valid check-in and check-out dates (YYYY-MM-DD) are required.' });
    return;
  }
  const today = getTodayIsoDate();
  if (checkInDate < today) {
    res.status(400).json({ error: 'Check-in date cannot be in the past.' });
    return;
  }
  if (checkOutDate <= checkInDate) {
    res.status(400).json({ error: 'Check-out date must be after the check-in date.' });
    return;
  }

  const nights = calculateNights(checkInDate, checkOutDate);
  if (nights > 60) {
    res.status(400).json({ error: 'Stays longer than 60 nights require direct concierge inquiry.' });
    return;
  }

  const totalGuests = adults + children;
  const categories = listRoomCategoriesWithStats({
    includeInactive: false,
    checkInDate,
    checkOutDate,
  });

  const results = categories
    .map((cat) => {
      const avail = getCategoryAvailability(cat.id, checkInDate, checkOutDate);
      const fitsOccupancy =
        totalGuests <= cat.maxOccupancy * roomsCount &&
        adults <= cat.maxAdults * roomsCount &&
        children <= cat.maxChildren * roomsCount;
      const hasInventory = avail.availableRoomsCount >= roomsCount;
      const pricing = calculateMultiPeriodPricing(cat.id, checkInDate, checkOutDate, roomsCount, 0);

      return {
        category: {
          ...cat,
          pricePerNight: pricing.effectivePricePerNight,
          availableRoomsCount: avail.availableRoomsCount,
        },
        nights,
        roomsCount,
        adults,
        children,
        fitsOccupancy,
        hasInventory,
        isBookable: fitsOccupancy && hasInventory,
        unavailableReason: !hasInventory
          ? avail.availableRoomsCount === 0
            ? 'Sold out for selected dates'
            : `Only ${avail.availableRoomsCount} room(s) available`
          : !fitsOccupancy
            ? `Exceeds occupancy for ${roomsCount} room(s) (max ${cat.maxOccupancy * roomsCount} guests)`
            : null,
        pricing: {
          taxRate: pricing.taxRate,
          subtotalAmount: pricing.subtotalAmount,
          taxAmount: pricing.taxAmount,
          totalAmount: pricing.totalAmount,
          nightlyBreakdown: pricing.nightlyBreakdown,
        },
      };
    })
    .filter((item) => (!preferredCategoryId ? true : item.category.id === preferredCategoryId))
    .filter((item) => item.isBookable);

  res.json({
    search: {
      checkInDate,
      checkOutDate,
      nights,
      adults,
      children,
      roomsCount,
      preferredCategoryId: preferredCategoryId || null,
    },
    results,
  });
});

roomRouter.get('/reviews', (req, res) => {
  const categoryId = typeof req.query.categoryId === 'string' ? req.query.categoryId.trim() : '';
  const where = categoryId
    ? "WHERE rv.category_id = ? AND COALESCE(rv.moderation_status, 'Approved') = 'Approved'"
    : "WHERE COALESCE(rv.moderation_status, 'Approved') = 'Approved'";
  const params = categoryId ? [categoryId] : [];

  const rows = db
    .prepare(
      `SELECT rv.id, rv.booking_id, rv.category_id, rc.name as category_name,
              u.full_name as customer_name, rv.rating, rv.title, rv.comment,
              rv.photo_urls_json, rv.admin_response, rv.responded_at, rv.created_at
       FROM reviews rv
       JOIN room_categories rc ON rc.id = rv.category_id
       JOIN users u ON u.id = rv.customer_id
       ${where}
       ORDER BY rv.created_at DESC
       LIMIT 60`
    )
    .all(...params) as Array<{
    id: string;
    booking_id: string;
    category_id: string;
    category_name: string;
    customer_name: string;
    rating: number;
    title: string;
    comment: string;
    photo_urls_json: string | null;
    admin_response: string | null;
    responded_at: string | null;
    created_at: string;
  }>;

  res.json({
    reviews: rows.map((r) => {
      let photoUrls: string[] = [];
      try {
        photoUrls = JSON.parse(r.photo_urls_json || '[]') as string[];
      } catch {
        photoUrls = [];
      }
      return {
        id: r.id,
        bookingId: r.booking_id,
        categoryId: r.category_id,
        categoryName: r.category_name,
        customerName: r.customer_name,
        rating: r.rating,
        title: r.title,
        comment: r.comment,
        photoUrls,
        moderationStatus: 'Approved',
        adminResponse: r.admin_response,
        respondedAt: r.responded_at,
        createdAt: r.created_at,
      };
    }),
  });
});

import { db, newId } from '../db/sqlite.ts';
import type {
  NightlyRateItem,
  PriceHistoryDTO,
  PricingRuleType,
  RoomPricingRuleDTO,
} from '../../src/types/hotel.ts';

interface RawPricingRule {
  id: string;
  category_id: string | null;
  category_name?: string | null;
  rule_name: string;
  rule_type: PricingRuleType;
  price_per_night: number;
  start_date: string;
  end_date: string | null;
  days_of_week_json: string;
  priority: number;
  is_active: number;
  created_by: string;
  created_at: string;
  updated_at: string;
}

function mapPricingRule(row: RawPricingRule): RoomPricingRuleDTO {
  let daysOfWeek: number[] = [];
  try {
    daysOfWeek = JSON.parse(row.days_of_week_json || '[]') as number[];
  } catch {
    daysOfWeek = [];
  }
  return {
    id: row.id,
    categoryId: row.category_id,
    categoryName: row.category_name || 'All Room Categories',
    ruleName: row.rule_name,
    ruleType: row.rule_type,
    pricePerNight: row.price_per_night,
    startDate: row.start_date,
    endDate: row.end_date,
    daysOfWeek,
    priority: row.priority,
    isActive: row.is_active === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function enumerateDates(startIso: string, endIso: string): string[] {
  const dates: string[] = [];
  const cur = new Date(`${startIso}T00:00:00Z`);
  const end = new Date(`${endIso}T00:00:00Z`);
  while (cur < end && dates.length < 180) {
    dates.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return dates;
}

export function getNightlyRatesForCategory(
  categoryId: string,
  checkInDate: string,
  checkOutDate: string
): {
  basePricePerNight: number;
  nightlyBreakdown: NightlyRateItem[];
  averageNightlyRate: number;
  activeRuleNames: string[];
} {
  const cat = db
    .prepare('SELECT price_per_night FROM room_categories WHERE id = ?')
    .get(categoryId) as { price_per_night: number } | undefined;

  if (!cat) {
    return {
      basePricePerNight: 0,
      nightlyBreakdown: [],
      averageNightlyRate: 0,
      activeRuleNames: [],
    };
  }

  const rules = db
    .prepare(
      `SELECT * FROM room_pricing_rules
       WHERE is_active = 1
         AND (category_id = ? OR category_id IS NULL)
         AND start_date < ?
         AND (end_date IS NULL OR end_date >= ?)
       ORDER BY priority DESC, CASE WHEN category_id IS NOT NULL THEN 1 ELSE 0 END DESC, created_at DESC`
    )
    .all(categoryId, checkOutDate, checkInDate) as RawPricingRule[];

  const parsedRules = rules.map((r) => {
    let days: number[] = [];
    try {
      days = JSON.parse(r.days_of_week_json || '[]') as number[];
    } catch {
      days = [];
    }
    return { ...r, days };
  });

  const dates = enumerateDates(checkInDate, checkOutDate);
  const activeRuleNames = new Set<string>();
  const nightlyBreakdown: NightlyRateItem[] = dates.map((date) => {
    const dayOfWeek = new Date(`${date}T00:00:00Z`).getUTCDay();
    const matched = parsedRules.find((r) => {
      if (r.start_date > date) return false;
      if (r.end_date && r.end_date < date) return false;
      if (r.days.length > 0 && !r.days.includes(dayOfWeek)) return false;
      return true;
    });

    if (matched) {
      activeRuleNames.add(matched.rule_name);
      return {
        date,
        rate: Math.round(matched.price_per_night),
        ruleName: matched.rule_name,
        ruleType: matched.rule_type,
      };
    }

    return {
      date,
      rate: Math.round(cat.price_per_night),
      ruleName: 'Standard Base Tariff',
      ruleType: 'BASE',
    };
  });

  const sumRates = nightlyBreakdown.reduce((acc, item) => acc + item.rate, 0);
  const averageNightlyRate =
    nightlyBreakdown.length > 0 ? Math.round(sumRates / nightlyBreakdown.length) : Math.round(cat.price_per_night);

  return {
    basePricePerNight: Math.round(cat.price_per_night),
    nightlyBreakdown,
    averageNightlyRate,
    activeRuleNames: Array.from(activeRuleNames),
  };
}

export function getEffectiveTodayRate(categoryId: string): {
  effectivePrice: number;
  basePrice: number;
  activeLabel?: string;
} {
  const today = new Date().toISOString().slice(0, 10);
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const res = getNightlyRatesForCategory(categoryId, today, tomorrow);
  const first = res.nightlyBreakdown[0];
  return {
    effectivePrice: first ? first.rate : res.basePricePerNight,
    basePrice: res.basePricePerNight,
    activeLabel: first && first.ruleType !== 'BASE' ? first.ruleName : undefined,
  };
}

export function calculateMultiPeriodPricing(
  categoryId: string,
  checkInDate: string,
  checkOutDate: string,
  roomsCount: number,
  additionalCharges = 0
) {
  const rates = getNightlyRatesForCategory(categoryId, checkInDate, checkOutDate);
  const perRoomSubtotal = rates.nightlyBreakdown.reduce((sum, item) => sum + item.rate, 0);
  const subtotalAmount = Math.round(perRoomSubtotal * roomsCount);
  const taxBasis = subtotalAmount + Math.round(additionalCharges);
  const taxRate = rates.averageNightlyRate > 7500 ? 0.18 : 0.12;
  const taxAmount = Math.round(taxBasis * taxRate);
  const totalAmount = taxBasis + taxAmount;

  return {
    basePricePerNight: rates.basePricePerNight,
    effectivePricePerNight: rates.averageNightlyRate,
    nightlyBreakdown: rates.nightlyBreakdown,
    activeRuleNames: rates.activeRuleNames,
    taxRate,
    subtotalAmount,
    additionalCharges: Math.round(additionalCharges),
    taxAmount,
    totalAmount,
  };
}

export function validateRuleOverlap(args: {
  excludeRuleId?: string;
  categoryId: string | null;
  ruleType: PricingRuleType;
  startDate: string;
  endDate: string | null;
  daysOfWeek: number[];
  priority: number;
}): { ok: boolean; error?: string } {
  const candidates = db
    .prepare(
      `SELECT * FROM room_pricing_rules
       WHERE is_active = 1
         AND (? IS NULL OR id != ?)
         AND (category_id IS ? OR (category_id IS NULL AND ? IS NULL))
         AND rule_type = ?
         AND priority = ?`
    )
    .all(
      args.excludeRuleId ?? null,
      args.excludeRuleId ?? null,
      args.categoryId,
      args.categoryId,
      args.ruleType,
      args.priority
    ) as RawPricingRule[];

  for (const existing of candidates) {
    const existingEnd = existing.end_date || '9999-12-31';
    const newEnd = args.endDate || '9999-12-31';
    const datesOverlap = existing.start_date <= newEnd && existingEnd >= args.startDate;
    if (!datesOverlap) continue;

    let existingDays: number[] = [];
    try {
      existingDays = JSON.parse(existing.days_of_week_json || '[]') as number[];
    } catch {
      existingDays = [];
    }
    const newDays = args.daysOfWeek || [];
    const daysOverlap =
      existingDays.length === 0 ||
      newDays.length === 0 ||
      existingDays.some((d) => newDays.includes(d));

    if (daysOverlap) {
      return {
        ok: false,
        error: `Overlaps with active rule "${existing.rule_name}" (${existing.start_date} to ${existing.end_date || 'Ongoing'}) at priority ${existing.priority}. Adjust dates or assign a distinct priority.`,
      };
    }
  }
  return { ok: true };
}

export function listPricingRules(): RoomPricingRuleDTO[] {
  const rows = db
    .prepare(
      `SELECT r.*, rc.name as category_name
       FROM room_pricing_rules r
       LEFT JOIN room_categories rc ON rc.id = r.category_id
       ORDER BY r.is_active DESC, r.priority DESC, r.start_date ASC`
    )
    .all() as RawPricingRule[];
  return rows.map(mapPricingRule);
}

export function listPriceHistory(limit = 100): PriceHistoryDTO[] {
  const rows = db
    .prepare(
      `SELECT ph.*, rc.name as category_name
       FROM price_history ph
       JOIN room_categories rc ON rc.id = ph.category_id
       ORDER BY ph.created_at DESC
       LIMIT ?`
    )
    .all(limit) as Array<{
      id: string;
      category_id: string;
      category_name: string;
      pricing_rule_id: string | null;
      change_type: string;
      previous_price: number;
      new_price: number;
      effective_from: string;
      effective_until: string | null;
      changed_by_email: string;
      notes: string;
      created_at: string;
    }>;

  return rows.map((r) => ({
    id: r.id,
    categoryId: r.category_id,
    categoryName: r.category_name,
    pricingRuleId: r.pricing_rule_id,
    changeType: r.change_type,
    previousPrice: r.previous_price,
    newPrice: r.new_price,
    effectiveFrom: r.effective_from,
    effectiveUntil: r.effective_until,
    changedByEmail: r.changed_by_email,
    notes: r.notes,
    createdAt: r.created_at,
  }));
}

export function recordPriceHistory(args: {
  categoryId: string;
  pricingRuleId?: string | null;
  changeType: string;
  previousPrice: number;
  newPrice: number;
  effectiveFrom: string;
  effectiveUntil?: string | null;
  changedBy: string;
  changedByEmail: string;
  notes?: string;
}): string {
  const id = newId('ph');
  db.prepare(
    `INSERT INTO price_history (
       id, category_id, pricing_rule_id, change_type, previous_price, new_price,
       effective_from, effective_until, changed_by, changed_by_email, notes, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    args.categoryId,
    args.pricingRuleId ?? null,
    args.changeType,
    args.previousPrice,
    args.newPrice,
    args.effectiveFrom,
    args.effectiveUntil ?? null,
    args.changedBy,
    args.changedByEmail,
    args.notes || '',
    new Date().toISOString()
  );
  return id;
}

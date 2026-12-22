import prisma from '@/lib/prisma';
import { kstToday } from '@/lib/kst';
import { pickLatestValidPrice, normalizeDateYmd } from '@/lib/gfs/bomMatch';
import { pickLatestValidPurchasePrice, resolveBagPrice, normalizePackUnit, isBagUnitLabel } from '@/lib/gfs/pricing';

export const MENU_CHANGEOVER_SNAPSHOT_KEY = 'menu_changeover_events_v1';

const CHANGEOVER_CACHE_TTL_MS = 60_000;
const globalForChangeoverCache = globalThis as unknown as {
  gfsChangeoverPlanCache?: Map<string, { value: ChangeoverPlanResult; cachedAt: number }>;
  gfsChangeoverPlanInflight?: Map<string, Promise<ChangeoverPlanResult>>;
};

function getChangeoverCache() {
  if (!globalForChangeoverCache.gfsChangeoverPlanCache) {
    globalForChangeoverCache.gfsChangeoverPlanCache = new Map();
  }
  return globalForChangeoverCache.gfsChangeoverPlanCache;
}

function getChangeoverInflight() {
  if (!globalForChangeoverCache.gfsChangeoverPlanInflight) {
    globalForChangeoverCache.gfsChangeoverPlanInflight = new Map();
  }
  return globalForChangeoverCache.gfsChangeoverPlanInflight;
}

export function invalidateChangeoverCache(): void {
  globalForChangeoverCache.gfsChangeoverPlanCache?.clear();
  globalForChangeoverCache.gfsChangeoverPlanInflight?.clear();
}

export type ChangeoverEventType = 'delete' | 'renewal';
export type ChangeoverEventStatus = 'active' | 'finalized';
export type ChangeoverMaterialAction = 'unconfirmed' | 'phase_out' | 'keep';
export type ChangeoverDisposal = 'none' | 'vendor_cancel' | 'reassign' | 'hq_compensation' | 'discard';
export type ChangeoverBucket =
  | 'delete_exclusive'
  | 'renewal_pending'
  | 'renewal_phaseout'
  | 'renewal_keep'
  | 'shared_change';

export interface ChangeoverEventDef {
  id: string;
  bomHeaderId: number;
  menuName: string;
  type: ChangeoverEventType;
  cutoffDate: string; // YYYY-MM-DD (삭제/교체 시행일 — 전날까지 생산)
  status: ChangeoverEventStatus;
  newMenuName?: string;
  note?: string;
  createdAt: string;
  finalizedAt?: string;
}

export interface ChangeoverMaterialDecision {
  action: ChangeoverMaterialAction;
  disposal: ChangeoverDisposal;
  note?: string;
  updatedAt: string;
}

export interface ChangeoverStore {
  events: ChangeoverEventDef[];
  decisions: Record<string, ChangeoverMaterialDecision>; // key: String(productId)
}

export interface RunwayDayPoint {
  date: string;
  label: string; // e.g. 12/22(화)
  startQty: number;
  inQty: number;
  useQty: number;
  endQty: number;
  isAfterCutoff: boolean;
  isStockout: boolean;
  deliveredPos: Array<{ orderNo: string; qty: number; boxes: number; isPastDue?: boolean }>;
}

export interface ChangeoverOpenPo {
  orderNo: string;
  orderDate: string;
  deliveryDate: string;
  remainBoxes: number;
  remainUnits: number;
  unit: string;
  status: string;
  isPastDue: boolean;
  isCancelable: boolean;
  estimatedValue: number;
}

export interface ChangeoverMaterialRow {
  productId: number;
  productCode: string;
  name: string;
  category: string;
  warehouse: string;
  partnerId: string;
  partnerName: string;
  partnerTel: string;
  partnerOrderDay: string;
  orderCycle: string;
  leadDays: number;
  boxQty: number;
  unit: string;
  minOrderQty: number;
  unitPrice: number;
  boxPrice: number;
  dbStatus: string;
  bucket: ChangeoverBucket;
  action: ChangeoverMaterialAction;
  disposal: ChangeoverDisposal;
  decisionNote: string;
  earliestCutoffDate: string;
  remainingDaysToCutoff: number;
  // Quantities (in piece/bag units)
  currentStock: number;
  pendingUnits: number;
  totalDailyUsage: number;
  affectedDailyUsage: number;
  postCutoffDailyUsage: number;
  dropPct: number;
  stockDaysCurrent: number | null;
  // Simulation through cutoff-1
  stockAtCutoff: number;
  excessUnitsAtCutoff: number;
  excessBoxesAtCutoff: number;
  excessValueAtCutoff: number;
  shortageUnitsToCutoff: number;
  neededBoxesToCutoff: number;
  // MOQ rounding waste check
  recommendedFinalBoxes: number;
  moqWasteBoxes: number;
  moqWasteValue: number;
  stockoutDate: string;
  // Current stock value (for full risk visibility)
  stockValue: number;
  // PO cancellation
  openPos: ChangeoverOpenPo[];
  cancelablePos: ChangeoverOpenPo[];
  cancelableValue: number;
  // Source menus
  affectedMenus: Array<{
    eventId: string;
    bomHeaderId: number;
    menuName: string;
    eventType: ChangeoverEventType;
    cutoffDate: string;
    unitsPerDay: number;
  }>;
  otherSurvivingCount: number;
  otherSurvivingSample: string[];
  // Daily runway (asOfDate .. cutoff+2)
  runway: RunwayDayPoint[];
  // Summary message
  actionHint: string;
}

export interface VendorCancelGroup {
  partnerName: string;
  partnerTel: string;
  totalValue: number;
  items: Array<{
    orderNo: string;
    deliveryDate: string;
    productId: number;
    productName: string;
    remainBoxes: number;
    remainUnits: number;
    unit: string;
    estimatedValue: number;
    reason: string;
  }>;
  copyText: string;
}

export interface ChangeoverEventSummary {
  event: ChangeoverEventDef;
  todayOrderQty: number;
  recentAvgQty: number;
  remainingDays: number;
  exclusiveCount: number;
  pendingCount: number;
  phaseOutCount: number;
  sharedCount: number;
  cancelablePoCount: number;
  cancelableValue: number;
  excessValueAtCutoff: number;
}

export interface ChangeoverPlanResult {
  asOfDate: string;
  orderDateUsed: string;
  events: ChangeoverEventSummary[];
  rows: ChangeoverMaterialRow[];
  vendorCancelGroups: VendorCancelGroup[];
  kpis: {
    activeEventCount: number;
    cancelablePoCount: number;
    cancelableValue: number;
    deleteExcessValue: number;
    deleteExclusiveCount: number;
    renewalPendingCount: number;
    renewalPhaseOutCount: number;
    sharedChangeCount: number;
    moqWarningCount: number;
  };
  availableMenus: Array<{
    bomHeaderId: number;
    parentProductId: number;
    menuName: string;
    todayQty: number;
  }>;
}

export interface OrderSheetChangeoverMeta {
  bucket: ChangeoverBucket;
  cutoffDate: string;
  remainingDays: number;
  label: string;
  detail: string;
  dropPct: number;
  adjustedTargetDays: number | null;
  maxBoxesToCutoff: number | null;
  cancelPoCount: number;
  cancelPoNos: string[];
  cancelValue: number;
  excessValue: number;
  moqWasteBoxes: number;
}

const WEEKDAY_CHARS = ['일', '월', '화', '수', '목', '금', '토'];

export const DEFAULT_CHANGEOVER_EVENTS: ChangeoverEventDef[] = [
  {
    id: 'evt-20261229-nov11',
    bomHeaderId: 2,
    menuName: '이달의도시락11월(K세일)',
    type: 'delete',
    cutoffDate: '2026-12-29',
    status: 'active',
    note: '12/29(화) 완전 삭제 — 전용 자재 추가 발주 금지 및 기발주 PO 취소 확인',
    createdAt: '2026-12-22T00:00:00+09:00',
  },
  {
    id: 'evt-20261229-banban',
    bomHeaderId: 32,
    menuName: '혜자)반반제육도시락',
    type: 'renewal',
    cutoffDate: '2026-12-29',
    status: 'active',
    note: '12/29(화) 리뉴얼 — 용기·뚜껑·필름·원재료별 유지/변경 확정 필요',
    createdAt: '2026-12-22T00:00:00+09:00',
  },
];

function emptyStore(): ChangeoverStore {
  return {
    events: [...DEFAULT_CHANGEOVER_EVENTS],
    decisions: {},
  };
}

function normMenu(s: string): string {
  return String(s || '')
    .replace(/^\(주문\)\s*/g, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\([^)]*\)/g, '')
    .replace(/\s*[12]편$/g, '')
    .replace(/[12]$/g, '')
    .replace(/[^가-힣a-zA-Z0-9]/g, '')
    .toLowerCase();
}

export function addDaysYmd(ymd: string, days: number): string {
  const ms = new Date(`${ymd}T00:00:00Z`).getTime();
  return new Date(ms + days * 86400000).toISOString().slice(0, 10);
}

export function diffDaysYmd(fromYmd: string, toYmd: string): number {
  const a = new Date(`${fromYmd}T00:00:00Z`).getTime();
  const b = new Date(`${toYmd}T00:00:00Z`).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / 86400000);
}

function formatDayLabel(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const wd = new Date(Date.UTC(y, (m || 1) - 1, d || 1)).getUTCDay();
  return `${String(m).padStart(2, '0')}/${String(d).padStart(2, '0')}(${WEEKDAY_CHARS[wd]})`;
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function parseLeadDays(orderCycle: string, fallbackLead?: number): number {
  const m = String(orderCycle || '').match(/(\d+)/);
  if (m) return Math.max(1, Number(m[1]) || 1);
  return Math.max(1, Number(fallbackLead) || 1);
}

export async function loadChangeoverStore(): Promise<ChangeoverStore> {
  const row = await prisma.dashboardSnapshot.findUnique({
    where: { key: MENU_CHANGEOVER_SNAPSHOT_KEY },
  });
  if (!row || !row.payload || typeof row.payload !== 'object') {
    const initial = emptyStore();
    await saveChangeoverStore(initial).catch(() => null);
    return initial;
  }
  const p = row.payload as Partial<ChangeoverStore>;
  return {
    events: Array.isArray(p.events) ? p.events : [...DEFAULT_CHANGEOVER_EVENTS],
    decisions: p.decisions && typeof p.decisions === 'object' ? p.decisions : {},
  };
}

export async function saveChangeoverStore(store: ChangeoverStore): Promise<void> {
  await prisma.dashboardSnapshot.upsert({
    where: { key: MENU_CHANGEOVER_SNAPSHOT_KEY },
    create: {
      key: MENU_CHANGEOVER_SNAPSHOT_KEY,
      payload: store as any,
      asOf: kstToday(),
    },
    update: {
      payload: store as any,
      asOf: kstToday(),
    },
  });
  invalidateChangeoverCache();
}

function simulateRunway(params: {
  asOfDate: string;
  cutoffDate: string;
  horizonEndDate: string;
  currentStock: number;
  preUsePerDay: number;
  postUsePerDay: number;
  pos: Array<{ orderNo: string; deliveryDate: string; units: number; boxes: number; isPastDue: boolean }>;
}): {
  runway: RunwayDayPoint[];
  stockAtCutoff: number;
  stockoutDate: string;
} {
  const { asOfDate, cutoffDate, horizonEndDate, currentStock, preUsePerDay, postUsePerDay, pos } = params;
  const deliveriesByDate = new Map<string, Array<{ orderNo: string; qty: number; boxes: number; isPastDue?: boolean }>>();

  for (const po of pos) {
    const targetDate = po.deliveryDate && po.deliveryDate >= asOfDate ? po.deliveryDate : asOfDate;
    const arr = deliveriesByDate.get(targetDate) || [];
    arr.push({ orderNo: po.orderNo, qty: po.units, boxes: po.boxes, isPastDue: po.isPastDue });
    deliveriesByDate.set(targetDate, arr);
  }

  const runway: RunwayDayPoint[] = [];
  let balance = currentStock;
  let stockAtCutoff = currentStock;
  let stockoutDate = '';
  const totalDays = Math.max(1, Math.min(21, diffDaysYmd(asOfDate, horizonEndDate) + 1));

  for (let i = 0; i < totalDays; i++) {
    const d = addDaysYmd(asOfDate, i);
    const isAfterCutoff = d >= cutoffDate;
    const delivered = deliveriesByDate.get(d) || [];
    const inQty = delivered.reduce((s, x) => s + x.qty, 0);
    const useQty = isAfterCutoff ? postUsePerDay : preUsePerDay;
    const startQty = balance;
    const endQty = startQty + inQty - useQty;
    const isStockout = endQty < -0.01;
    if (isStockout && !isAfterCutoff && !stockoutDate) {
      stockoutDate = d;
    }
    if (!isAfterCutoff) {
      stockAtCutoff = endQty;
    }
    runway.push({
      date: d,
      label: formatDayLabel(d),
      startQty: round1(startQty),
      inQty: round1(inQty),
      useQty: round2(useQty),
      endQty: round1(endQty),
      isAfterCutoff,
      isStockout,
      deliveredPos: delivered,
    });
    balance = endQty;
  }

  return {
    runway,
    stockAtCutoff: round1(stockAtCutoff),
    stockoutDate,
  };
}

export async function computeChangeoverPlan(params?: {
  asOfDate?: string;
  includeFinalized?: boolean;
  forceRefresh?: boolean;
}): Promise<ChangeoverPlanResult> {
  const asOfDate =
    params?.asOfDate && /^\d{4}-\d{2}-\d{2}$/.test(params.asOfDate) ? params.asOfDate : kstToday();
  const includeFinalized = Boolean(params?.includeFinalized);
  const cacheKey = `${asOfDate}|${includeFinalized ? 'all' : 'active'}`;
  const cache = getChangeoverCache();
  const inflight = getChangeoverInflight();

  if (!params?.forceRefresh) {
    const hit = cache.get(cacheKey);
    if (hit && Date.now() - hit.cachedAt < CHANGEOVER_CACHE_TTL_MS) {
      return hit.value;
    }
    const existing = inflight.get(cacheKey);
    if (existing) return existing;
  }

  const run = computeChangeoverPlanUncached(asOfDate, includeFinalized)
    .then((result) => {
      cache.set(cacheKey, { value: result, cachedAt: Date.now() });
      return result;
    })
    .finally(() => {
      inflight.delete(cacheKey);
    });

  inflight.set(cacheKey, run);
  return run;
}

async function computeChangeoverPlanUncached(
  asOfDate: string,
  includeFinalized: boolean
): Promise<ChangeoverPlanResult> {
  const store = await loadChangeoverStore();
  const activeEvents = store.events.filter((e) =>
    includeFinalized ? true : e.status === 'active'
  );

  // 1. Latest SalesOrder date <= asOfDate (and last 7 dates for averages)
  const latestOrderDates = await prisma.salesOrder.findMany({
    where: { orderDate: { lte: asOfDate }, status: { not: '취소' } },
    distinct: ['orderDate'],
    orderBy: { orderDate: 'desc' },
    take: 7,
    select: { orderDate: true },
  });
  const recentDates = latestOrderDates.map((x) => x.orderDate);
  const orderDateUsed = recentDates[0] || asOfDate;

  const [orders, reprs, activeHeaders] = await Promise.all([
    recentDates.length > 0
      ? prisma.salesOrder.findMany({
          where: { orderDate: { in: recentDates }, status: { not: '취소' } },
          select: {
            id: true,
            orderDate: true,
            centerCode: true,
            shift: true,
            orderType: true,
            details: {
              where: { totalQty: { gt: 0 } },
              select: {
                productId: true,
                totalQty: true,
                product: { select: { id: true, name: true, productCode: true } },
              },
            },
          },
        })
      : Promise.resolve([]),
    prisma.reprProduct.findMany({ where: { isUsed: true } }),
    prisma.bomHeader.findMany({
      where: { isUsed: true },
      include: {
        parentProduct: { select: { id: true, name: true, productCode: true } },
        details: {
          include: {
            childProduct: {
              select: {
                id: true,
                name: true,
                productCode: true,
                category: true,
                warehouse: true,
                unit: true,
                boxQty: true,
                minOrderQty: true,
                orderCycle: true,
                targetOrderDays: true,
                bomDivisor: true,
                bomMultiplier: true,
                status: true,
                isUsed: true,
                partnerId: true,
                partner: {
                  select: { name: true, tel: true, orderDay: true, leadTime: true },
                },
                prices: {
                  orderBy: [{ effectiveDate: 'desc' }, { id: 'desc' }],
                  take: 5,
                  select: { id: true, effectiveDate: true, purchasePrice: true, deliveryPrice: true },
                },
                inventories: {
                  select: { warehouse: true, currentQty: true, unitPrice: true, dailyUsage: true },
                },
              },
            },
          },
        },
      },
    }),
  ]);

  const reprMap = new Map<number, number>();
  for (const r of reprs) reprMap.set(r.orderProductId, r.reprProductId);

  const headerByParent = new Map<number, (typeof activeHeaders)[number]>();
  const headerByNorm = new Map<string, (typeof activeHeaders)[number]>();
  const headerById = new Map<number, (typeof activeHeaders)[number]>();
  for (const h of activeHeaders) {
    headerById.set(h.id, h);
    headerByParent.set(h.parentProductId, h);
    const nk = normMenu(h.parentProduct?.name || '');
    if (nk && !headerByNorm.has(nk)) headerByNorm.set(nk, h);
  }

  // Dedup orders per date/center/shift/orderType
  const seenOrderKey = new Set<string>();
  const qtyByDateHeader = new Map<string, Map<number, number>>();
  const todayQtyByHeader = new Map<number, number>();
  const menuNameByHeader = new Map<number, string>();

  for (const o of orders.slice().sort((a, b) => b.id - a.id)) {
    const dk = `${o.orderDate}|${o.centerCode}|${o.shift}|${o.orderType}`;
    if (seenOrderKey.has(dk)) continue;
    seenOrderKey.add(dk);
    const dMap = qtyByDateHeader.get(o.orderDate) || new Map<number, number>();
    for (const det of o.details) {
      const rid = reprMap.get(det.productId) || det.productId;
      const pName = det.product?.name || '';
      const h =
        headerByParent.get(rid) ||
        headerByParent.get(det.productId) ||
        headerByNorm.get(normMenu(pName));
      if (!h) continue;
      dMap.set(h.id, (dMap.get(h.id) || 0) + Number(det.totalQty || 0));
      if (o.orderDate === orderDateUsed) {
        todayQtyByHeader.set(h.id, (todayQtyByHeader.get(h.id) || 0) + Number(det.totalQty || 0));
      }
      if (!menuNameByHeader.has(h.id)) {
        menuNameByHeader.set(h.id, h.parentProduct?.name || pName);
      }
    }
    qtyByDateHeader.set(o.orderDate, dMap);
  }

  const avgQtyByHeader = new Map<number, number>();
  for (const h of activeHeaders) {
    let sum = 0;
    let cnt = 0;
    for (const d of recentDates) {
      const q = qtyByDateHeader.get(d)?.get(h.id) || 0;
      if (q > 0) {
        sum += q;
        cnt++;
      }
    }
    if (cnt > 0) avgQtyByHeader.set(h.id, sum / cnt);
  }

  const availableMenus = activeHeaders
    .map((h) => ({
      bomHeaderId: h.id,
      parentProductId: h.parentProductId,
      menuName: h.parentProduct?.name || `BOM#${h.id}`,
      todayQty: todayQtyByHeader.get(h.id) || 0,
    }))
    .filter((m) => m.todayQty > 0)
    .sort((a, b) => b.todayQty - a.todayQty);

  const eventByHeaderId = new Map<number, ChangeoverEventDef>();
  for (const ev of activeEvents) {
    if (ev.status === 'active') eventByHeaderId.set(ev.bomHeaderId, ev);
  }

  if (eventByHeaderId.size === 0) {
    return {
      asOfDate,
      orderDateUsed,
      events: store.events.map((ev) => ({
        event: ev,
        todayOrderQty: todayQtyByHeader.get(ev.bomHeaderId) || 0,
        recentAvgQty: Math.round(avgQtyByHeader.get(ev.bomHeaderId) || 0),
        remainingDays: Math.max(0, diffDaysYmd(asOfDate, ev.cutoffDate)),
        exclusiveCount: 0,
        pendingCount: 0,
        phaseOutCount: 0,
        sharedCount: 0,
        cancelablePoCount: 0,
        cancelableValue: 0,
        excessValueAtCutoff: 0,
      })),
      rows: [],
      vendorCancelGroups: [],
      kpis: {
        activeEventCount: 0,
        cancelablePoCount: 0,
        cancelableValue: 0,
        deleteExcessValue: 0,
        deleteExclusiveCount: 0,
        renewalPendingCount: 0,
        renewalPhaseOutCount: 0,
        sharedChangeCount: 0,
        moqWarningCount: 0,
      },
      availableMenus,
    };
  }

  // Build daily material usage across ALL today's active menus (use recent 7-day avg for stability, fallback to today)
  interface UsageAgg {
    cp: NonNullable<(typeof activeHeaders)[number]['details'][number]['childProduct']>;
    totalDaily: number;
    eventUsages: Array<{
      event: ChangeoverEventDef;
      unitsPerDay: number;
    }>;
    survivingMenus: Array<{ headerId: number; name: string; unitsPerDay: number }>;
  }
  const usageMap = new Map<number, UsageAgg>();

  for (const h of activeHeaders) {
    const qty = avgQtyByHeader.get(h.id) || todayQtyByHeader.get(h.id) || 0;
    if (qty <= 0) continue;
    const ev = eventByHeaderId.get(h.id);
    for (const d of h.details) {
      const cp = d.childProduct;
      if (!cp) continue;
      // Skip non-used / terminal items already excluded from ordering (keep 정상/사용)
      if (!cp.isUsed && cp.status !== '사용') continue;
      if (cp.status && !['정상', '사용', '삭제예정'].includes(cp.status)) continue;

      const rawPerDay = qty * Number(d.unitQty || 0) * Number(d.orderBuffer || 1);
      const divisor = Number(cp.bomDivisor || 1000) || 1000;
      const mult = Number(cp.bomMultiplier || 1) || 1;
      const unitsPerDay = (rawPerDay / divisor) * mult;
      if (unitsPerDay <= 0) continue;

      const agg = usageMap.get(cp.id) || { cp, totalDaily: 0, eventUsages: [], survivingMenus: [] };
      agg.totalDaily += unitsPerDay;
      if (ev) {
        agg.eventUsages.push({ event: ev, unitsPerDay });
      } else {
        agg.survivingMenus.push({
          headerId: h.id,
          name: h.parentProduct?.name || `BOM#${h.id}`,
          unitsPerDay,
        });
      }
      usageMap.set(cp.id, agg);
    }
  }

  // Only items touched by at least 1 active changeover event
  const affectedProductIds = [...usageMap.entries()]
    .filter(([, v]) => v.eventUsages.length > 0)
    .map(([k]) => k);

  // Load open POs for affected products
  const openPoRows =
    affectedProductIds.length > 0
      ? await prisma.purchaseOrderDetail.findMany({
          where: {
            productId: { in: affectedProductIds },
            remainQty: { gt: 0 },
            purchaseOrder: { status: { notIn: ['발주취소', '취소', '입고완료'] } },
          },
          include: {
            purchaseOrder: {
              select: { orderNo: true, orderDate: true, deliveryDate: true, status: true },
            },
          },
          orderBy: [{ purchaseOrder: { deliveryDate: 'asc' } }, { id: 'asc' }],
        })
      : [];

  const posByProductId = new Map<number, typeof openPoRows>();
  for (const pd of openPoRows) {
    const arr = posByProductId.get(pd.productId) || [];
    arr.push(pd);
    posByProductId.set(pd.productId, arr);
  }

  const rows: ChangeoverMaterialRow[] = [];

  for (const pid of affectedProductIds) {
    const agg = usageMap.get(pid)!;
    const cp = agg.cp;
    const pack = normalizePackUnit(cp.boxQty);
    const currentStock = cp.inventories.reduce((s, i) => s + (Number(i.currentQty) || 0), 0);
    const masterBagPrice =
      pickLatestValidPurchasePrice(cp.prices as any) ||
      Number(pickLatestValidPrice(cp.prices as any)?.purchasePrice) ||
      0;
    const invPrice = cp.inventories.find((i) => Number(i.unitPrice || 0) > 0)?.unitPrice || 0;
    const unitPrice = resolveBagPrice({ masterBagPrice, invUnitPrice: Number(invPrice) || 0 });
    const boxPrice = Math.round(unitPrice * pack);
    const leadDays = parseLeadDays(cp.orderCycle, cp.partner?.leadTime);
    const minOrderQty = Math.max(0, Number(cp.minOrderQty) || 0);

    const hasDelete = agg.eventUsages.some((u) => u.event.type === 'delete');
    const hasRenewal = agg.eventUsages.some((u) => u.event.type === 'renewal');
    const hasSurviving = agg.survivingMenus.length > 0;
    const savedDecision = store.decisions[String(pid)];

    // Default action: delete-only -> phase_out; renewal -> unconfirmed
    let action: ChangeoverMaterialAction;
    if (savedDecision?.action) {
      action = savedDecision.action;
    } else if (hasRenewal) {
      action = 'unconfirmed';
    } else {
      action = 'phase_out';
    }

    const disposal: ChangeoverDisposal = savedDecision?.disposal || 'none';
    const decisionNote = savedDecision?.note || '';

    // Determine bucket
    let bucket: ChangeoverBucket;
    if (hasSurviving) {
      bucket = 'shared_change';
    } else if (hasRenewal && !hasDelete) {
      if (action === 'keep') bucket = 'renewal_keep';
      else if (action === 'phase_out') bucket = 'renewal_phaseout';
      else bucket = 'renewal_pending';
    } else if (hasDelete && !hasRenewal) {
      bucket = 'delete_exclusive';
    } else {
      // Used by BOTH delete and renewal (no surviving)
      if (action === 'keep') bucket = 'shared_change';
      else if (action === 'phase_out') bucket = 'renewal_phaseout';
      else bucket = 'renewal_pending';
    }

    // Earliest cutoff among events driving phase-out (or all events for display)
    const phaseOutEventUsages = agg.eventUsages.filter(
      (u) => u.event.type === 'delete' || (u.event.type === 'renewal' && action === 'phase_out')
    );
    const refEventUsages = phaseOutEventUsages.length > 0 ? phaseOutEventUsages : agg.eventUsages;
    const earliestCutoffDate = refEventUsages
      .map((u) => normalizeDateYmd(u.event.cutoffDate) || u.event.cutoffDate)
      .sort()[0];
    const remainingDaysToCutoff = Math.max(0, diffDaysYmd(asOfDate, earliestCutoffDate));

    const deleteUsage = agg.eventUsages
      .filter((u) => u.event.type === 'delete')
      .reduce((s, u) => s + u.unitsPerDay, 0);
    const renewalUsage = agg.eventUsages
      .filter((u) => u.event.type === 'renewal')
      .reduce((s, u) => s + u.unitsPerDay, 0);

    // Affected (dropping) daily usage
    let droppingDaily = deleteUsage;
    if (action === 'phase_out') droppingDaily += renewalUsage;
    else if (bucket === 'shared_change' && hasRenewal && action === 'unconfirmed') {
      // For shared items where renewal is unconfirmed, display worst-case drop note without auto-cutting
      droppingDaily = deleteUsage;
    }

    const totalDailyUsage = agg.totalDaily;
    const postCutoffDailyUsage = Math.max(0, totalDailyUsage - droppingDaily);
    const dropPct = totalDailyUsage > 0 ? Math.round((droppingDaily / totalDailyUsage) * 100) : 0;

    // For unconfirmed renewal-only items, also calculate hypothetical post-cutoff if changed (for warning)
    const simPostDaily =
      bucket === 'renewal_pending'
        ? Math.max(0, totalDailyUsage - deleteUsage - renewalUsage)
        : postCutoffDailyUsage;

    const rawPos = posByProductId.get(pid) || [];
    const mappedPoInputs = rawPos.map((pd) => {
      const qty = Number(pd.remainQty) || 0;
      const isBag = isBagUnitLabel(pd.unit);
      const remainUnits = isBag ? qty : qty * pack;
      const remainBoxes = isBag ? round1(qty / pack) : qty;
      const delivDate = normalizeDateYmd(pd.purchaseOrder.deliveryDate) || asOfDate;
      return {
        orderNo: pd.purchaseOrder.orderNo,
        orderDate: pd.purchaseOrder.orderDate || '',
        deliveryDate: delivDate,
        remainBoxes,
        remainUnits,
        unit: pd.unit || 'box',
        status: pd.purchaseOrder.status || '발주',
        isPastDue: delivDate < asOfDate,
        estimatedValue: Math.round(remainUnits * unitPrice),
      };
    });

    const pendingUnits = mappedPoInputs.reduce((s, p) => s + p.remainUnits, 0);
    const horizonEndDate = addDaysYmd(earliestCutoffDate, 2);

    const sim = simulateRunway({
      asOfDate,
      cutoffDate: earliestCutoffDate,
      horizonEndDate,
      currentStock,
      preUsePerDay: totalDailyUsage,
      postUsePerDay: simPostDaily,
      pos: mappedPoInputs.map((p) => ({
        orderNo: p.orderNo,
        deliveryDate: p.deliveryDate,
        units: p.remainUnits,
        boxes: p.remainBoxes,
        isPastDue: p.isPastDue,
      })),
    });

    // Determine cancelable POs:
    // Only for delete_exclusive, renewal_phaseout, or warning on renewal_pending (when stock alone or fewer POs cover until cutoff)
    const canCheckCancel =
      bucket === 'delete_exclusive' ||
      bucket === 'renewal_phaseout' ||
      bucket === 'renewal_pending';

    const cancelableOrderNos = new Set<string>();
    if (canCheckCancel && remainingDaysToCutoff >= 0) {
      // Simulate keeping past-due/already-arrived POs first, then check future POs from latest delivery date backward
      const futurePos = mappedPoInputs
        .map((p, idx) => ({ ...p, idx }))
        .filter((p) => p.deliveryDate >= asOfDate)
        .sort((a, b) => b.deliveryDate.localeCompare(a.deliveryDate));

      const excludedIdx = new Set<number>();
      for (const candidate of futurePos) {
        excludedIdx.add(candidate.idx);
        const testSim = simulateRunway({
          asOfDate,
          cutoffDate: earliestCutoffDate,
          horizonEndDate: addDaysYmd(earliestCutoffDate, 0),
          currentStock,
          preUsePerDay: totalDailyUsage,
          postUsePerDay: simPostDaily,
          pos: mappedPoInputs
            .filter((_, i) => !excludedIdx.has(i))
            .map((p) => ({
              orderNo: p.orderNo,
              deliveryDate: p.deliveryDate,
              units: p.remainUnits,
              boxes: p.remainBoxes,
              isPastDue: p.isPastDue,
            })),
        });
        if (!testSim.stockoutDate) {
          cancelableOrderNos.add(`${candidate.orderNo}|${candidate.deliveryDate}`);
        } else {
          // Needed to prevent stockout before cutoff — keep it
          excludedIdx.delete(candidate.idx);
        }
      }
    }

    const openPos: ChangeoverOpenPo[] = mappedPoInputs.map((p) => ({
      ...p,
      isCancelable: cancelableOrderNos.has(`${p.orderNo}|${p.deliveryDate}`),
    }));
    const cancelablePos = openPos.filter((p) => p.isCancelable);
    const cancelableValue = cancelablePos.reduce((s, p) => s + p.estimatedValue, 0);

    // Shortage / excess through cutoff-1 (취소 권고 PO는 이미 뺀 '실제 불가피한 잔여량' 기준 — 중복 계상 방지!)
    const neededUnitsUntilCutoff = Math.max(0, totalDailyUsage * remainingDaysToCutoff);
    const availUntilCutoff =
      currentStock +
      openPos
        .filter((p) => p.deliveryDate < earliestCutoffDate && !p.isCancelable)
        .reduce((s, p) => s + p.remainUnits, 0);
    const netAtCutoff = availUntilCutoff - neededUnitsUntilCutoff;
    const excessUnitsAtCutoff = netAtCutoff > 0 ? round1(netAtCutoff) : 0;
    const excessBoxesAtCutoff = pack > 0 ? round1(excessUnitsAtCutoff / pack) : 0;
    const excessValueAtCutoff = Math.round(excessUnitsAtCutoff * unitPrice);

    const shortageUnitsToCutoff = netAtCutoff < 0 ? round1(Math.abs(netAtCutoff)) : 0;
    const neededBoxesToCutoff = pack > 0 && shortageUnitsToCutoff > 0 ? Math.ceil(shortageUnitsToCutoff / pack) : 0;

    // MOQ waste calculation (for phased-out items needing a final order)
    let recommendedFinalBoxes = neededBoxesToCutoff;
    let moqWasteBoxes = 0;
    let moqWasteValue = 0;
    if (
      (bucket === 'delete_exclusive' || bucket === 'renewal_phaseout') &&
      neededBoxesToCutoff > 0
    ) {
      const moqBoxes = minOrderQty > 0 ? (minOrderQty > pack && pack > 1 ? Math.ceil(minOrderQty / pack) : Math.ceil(minOrderQty)) : 1;
      recommendedFinalBoxes = Math.max(neededBoxesToCutoff, moqBoxes);
      const exactBoxes = pack > 0 ? shortageUnitsToCutoff / pack : 0;
      moqWasteBoxes = round1(Math.max(0, recommendedFinalBoxes - exactBoxes));
      moqWasteValue = Math.round(moqWasteBoxes * pack * unitPrice);
    }

    const stockDaysCurrent = totalDailyUsage > 0 ? round1(currentStock / totalDailyUsage) : null;
    const stockValue = Math.round(currentStock * unitPrice);

    // Human-readable action hint
    let actionHint = '';
    if (bucket === 'delete_exclusive') {
      if (cancelablePos.length > 0) actionHint = `PO ${cancelablePos.length}건 즉시 취소 권고 (₩${cancelableValue.toLocaleString()} 절감)`;
      else if (excessUnitsAtCutoff > 0) actionHint = `추가 발주 STOP · 종료 후 ${excessBoxesAtCutoff}박스 남음`;
      else if (neededBoxesToCutoff > 0) actionHint = `종료일까지 ${neededBoxesToCutoff}박스만 마지막 발주${moqWasteBoxes >= 1 ? ` (과잉 주의 +${moqWasteBoxes}박)` : ''}`;
      else actionHint = '딱 맞게 소진 예정';
    } else if (bucket === 'renewal_pending') {
      if (cancelablePos.length > 0) actionHint = `유지/변경 미확인 · 변경 시 PO ${cancelablePos.length}건 취소 대상`;
      else actionHint = '개발/MD에 유지 여부 확인 후 버튼 클릭';
    } else if (bucket === 'renewal_phaseout') {
      if (cancelablePos.length > 0) actionHint = `변경 확정 · PO ${cancelablePos.length}건 취소 권고`;
      else if (excessUnitsAtCutoff > 0) actionHint = `변경 확정 · 추가 발주 STOP (잔여 ${excessBoxesAtCutoff}박)`;
      else if (neededBoxesToCutoff > 0) actionHint = `변경 확정 · ${neededBoxesToCutoff}박스까지만 마지막 발주`;
      else actionHint = '변경 확정 · 종료일까지 소진 충분';
    } else if (bucket === 'renewal_keep') {
      actionHint = '리뉴얼 후 유지 · 정상 발주 유지';
    } else if (bucket === 'shared_change') {
      if (dropPct > 0) actionHint = `${earliestCutoffDate.slice(5)} 이후 일사용량 -${dropPct}% 감소`;
      else actionHint = `리뉴얼 미확인 · 변경 시 최대 -${Math.round(((deleteUsage + renewalUsage) / totalDailyUsage) * 100)}% 변동`;
    }

    rows.push({
      productId: pid,
      productCode: cp.productCode || '',
      name: cp.name,
      category: cp.category || '',
      warehouse: cp.warehouse || cp.inventories[0]?.warehouse || '',
      partnerId: cp.partnerId || '',
      partnerName: cp.partner?.name || '미지정',
      partnerTel: cp.partner?.tel || '',
      partnerOrderDay: cp.partner?.orderDay || '',
      orderCycle: cp.orderCycle || (cp.partner?.leadTime ? `D+${cp.partner.leadTime}` : 'D+1'),
      leadDays,
      boxQty: pack,
      unit: cp.unit || '봉',
      minOrderQty,
      unitPrice,
      boxPrice,
      dbStatus: cp.status || '정상',
      bucket,
      action,
      disposal,
      decisionNote,
      earliestCutoffDate,
      remainingDaysToCutoff,
      currentStock: round1(currentStock),
      pendingUnits: round1(pendingUnits),
      totalDailyUsage: round2(totalDailyUsage),
      affectedDailyUsage: round2(droppingDaily > 0 ? droppingDaily : deleteUsage + renewalUsage),
      postCutoffDailyUsage: round2(postCutoffDailyUsage),
      dropPct,
      stockDaysCurrent,
      stockAtCutoff: sim.stockAtCutoff,
      excessUnitsAtCutoff,
      excessBoxesAtCutoff,
      excessValueAtCutoff,
      shortageUnitsToCutoff,
      neededBoxesToCutoff,
      recommendedFinalBoxes,
      moqWasteBoxes,
      moqWasteValue,
      stockoutDate: sim.stockoutDate,
      stockValue,
      openPos,
      cancelablePos,
      cancelableValue,
      affectedMenus: agg.eventUsages.map((u) => ({
        eventId: u.event.id,
        bomHeaderId: u.event.bomHeaderId,
        menuName: u.event.menuName,
        eventType: u.event.type,
        cutoffDate: u.event.cutoffDate,
        unitsPerDay: round2(u.unitsPerDay),
      })),
      otherSurvivingCount: agg.survivingMenus.length,
      otherSurvivingSample: agg.survivingMenus.slice(0, 4).map((m) => m.name),
      runway: sim.runway,
      actionHint,
    });
  }

  const bucketRank: Record<ChangeoverBucket, number> = {
    delete_exclusive: 1,
    renewal_phaseout: 2,
    renewal_pending: 3,
    shared_change: 4,
    renewal_keep: 5,
  };
  rows.sort(
    (a, b) =>
      bucketRank[a.bucket] - bucketRank[b.bucket] ||
      b.cancelableValue - a.cancelableValue ||
      b.excessValueAtCutoff - a.excessValueAtCutoff ||
      b.dropPct - a.dropPct
  );

  // Build vendor-grouped cancel list (include delete_exclusive, renewal_phaseout, and renewal_pending flagged as review)
  const vendorMap = new Map<string, VendorCancelGroup>();
  for (const r of rows) {
    if (r.cancelablePos.length === 0) continue;
    const isConfirmedCancel = r.bucket === 'delete_exclusive' || r.bucket === 'renewal_phaseout';
    const key = r.partnerName || '미지정';
    const grp = vendorMap.get(key) || {
      partnerName: key,
      partnerTel: r.partnerTel,
      totalValue: 0,
      items: [],
      copyText: '',
    };
    for (const po of r.cancelablePos) {
      grp.totalValue += po.estimatedValue;
      grp.items.push({
        orderNo: po.orderNo,
        deliveryDate: po.deliveryDate,
        productId: r.productId,
        productName: r.name,
        remainBoxes: po.remainBoxes,
        remainUnits: po.remainUnits,
        unit: po.unit,
        estimatedValue: po.estimatedValue,
        reason: isConfirmedCancel
          ? r.bucket === 'delete_exclusive'
            ? `${r.earliestCutoffDate.slice(5)} 메뉴 삭제`
            : `${r.earliestCutoffDate.slice(5)} 리뉴얼 변경`
          : `${r.earliestCutoffDate.slice(5)} 리뉴얼 보류 확인`,
      });
    }
    vendorMap.set(key, grp);
  }

  const vendorCancelGroups = [...vendorMap.values()]
    .map((g) => {
      const lines = g.items.map(
        (it) =>
          `- ${it.productName} / ${it.remainBoxes}박스 (${it.deliveryDate.slice(5)} 입고예정, ${it.orderNo}) [${it.reason}]`
      );
      return {
        ...g,
        copyText: [
          `안녕하세요, GFS 발주담당입니다.`,
          `메뉴 변경으로 아래 발주 건 취소(또는 보류) 요청드립니다. 확인 부탁드립니다.`,
          ...lines,
        ].join('\n'),
      };
    })
    .sort((a, b) => b.totalValue - a.totalValue);

  const eventSummaries: ChangeoverEventSummary[] = store.events.map((ev) => {
    const evRows = rows.filter((r) => r.affectedMenus.some((m) => m.eventId === ev.id));
    return {
      event: ev,
      todayOrderQty: todayQtyByHeader.get(ev.bomHeaderId) || 0,
      recentAvgQty: Math.round(avgQtyByHeader.get(ev.bomHeaderId) || 0),
      remainingDays: Math.max(0, diffDaysYmd(asOfDate, ev.cutoffDate)),
      exclusiveCount: evRows.filter((r) => r.bucket === 'delete_exclusive').length,
      pendingCount: evRows.filter((r) => r.bucket === 'renewal_pending').length,
      phaseOutCount: evRows.filter((r) => r.bucket === 'renewal_phaseout').length,
      sharedCount: evRows.filter((r) => r.bucket === 'shared_change').length,
      cancelablePoCount: evRows.reduce((s, r) => s + r.cancelablePos.length, 0),
      cancelableValue: evRows.reduce((s, r) => s + r.cancelableValue, 0),
      excessValueAtCutoff: evRows
        .filter((r) => r.bucket === 'delete_exclusive' || r.bucket === 'renewal_phaseout')
        .reduce((s, r) => s + r.excessValueAtCutoff, 0),
    };
  });

  const deleteExclusiveRows = rows.filter((r) => r.bucket === 'delete_exclusive');
  const kpis = {
    activeEventCount: activeEvents.length,
    cancelablePoCount: rows.reduce((s, r) => s + r.cancelablePos.length, 0),
    cancelableValue: rows.reduce((s, r) => s + r.cancelableValue, 0),
    deleteExcessValue: deleteExclusiveRows.reduce((s, r) => s + r.excessValueAtCutoff, 0),
    deleteExclusiveCount: deleteExclusiveRows.length,
    renewalPendingCount: rows.filter((r) => r.bucket === 'renewal_pending').length,
    renewalPhaseOutCount: rows.filter((r) => r.bucket === 'renewal_phaseout').length,
    sharedChangeCount: rows.filter((r) => r.bucket === 'shared_change' && r.dropPct >= 15).length,
    moqWarningCount: rows.filter((r) => r.moqWasteBoxes >= 1).length,
  };

  return {
    asOfDate,
    orderDateUsed,
    events: eventSummaries,
    rows,
    vendorCancelGroups,
    kpis,
    availableMenus,
  };
}

/**
 * orderSheetBuilder.ts 용 경량 오버레이 맵
 * - delete_exclusive / renewal_phaseout: 종료일까지만 발주 목표일 축소(소진완료면 0박스 상한)
 * - shared_change (dropPct > 0): 종료일 이후 목표일 구간의 하락분만 정확히 반영
 * - renewal_pending / renewal_keep: 발주량 미변경(미확인 경고/유지 배지만 부착)
 */
export async function getOrderSheetChangeoverMap(
  checkDate: string
): Promise<Map<number, OrderSheetChangeoverMeta>> {
  const out = new Map<number, OrderSheetChangeoverMeta>();
  try {
    const plan = await computeChangeoverPlan({ asOfDate: checkDate });
    for (const r of plan.rows) {
      const mmdd = r.earliestCutoffDate.slice(5);
      let label = '';
      let maxBoxesToCutoff: number | null = null;
      let adjustedTargetDays: number | null = null;

      if (r.bucket === 'delete_exclusive' || r.bucket === 'renewal_phaseout') {
        const tagPrefix = r.bucket === 'delete_exclusive' ? `${mmdd} 단종` : `${mmdd} 변경`;
        maxBoxesToCutoff = r.neededBoxesToCutoff;
        adjustedTargetDays = r.remainingDaysToCutoff;
        if (r.cancelablePos.length > 0) {
          label = `${tagPrefix}·PO취소 ${r.cancelablePos.length}`;
        } else if (r.neededBoxesToCutoff === 0) {
          label = `${tagPrefix}·소진충분`;
        } else {
          label = `${tagPrefix}·잔여${r.neededBoxesToCutoff}박`;
        }
      } else if (r.bucket === 'renewal_pending') {
        label = r.cancelablePos.length > 0 ? `${mmdd} 리뉴얼·보류확인` : `${mmdd} 리뉴얼·미확인`;
      } else if (r.bucket === 'renewal_keep') {
        label = `${mmdd} 리뉴얼·유지`;
      } else if (r.bucket === 'shared_change') {
        if (r.dropPct >= 15) {
          label = `${mmdd} 후 -${r.dropPct}%`;
        } else if (r.dropPct > 0) {
          label = `${mmdd} 후 -${r.dropPct}%`;
        } else {
          label = `${mmdd} 리뉴얼공용`;
        }
      }

      out.set(r.productId, {
        bucket: r.bucket,
        cutoffDate: r.earliestCutoffDate,
        remainingDays: r.remainingDaysToCutoff,
        label,
        detail: r.actionHint,
        dropPct: r.dropPct,
        adjustedTargetDays,
        maxBoxesToCutoff,
        cancelPoCount: r.cancelablePos.length,
        cancelPoNos: r.cancelablePos.map((p) => p.orderNo),
        cancelValue: r.cancelableValue,
        excessValue: r.excessValueAtCutoff,
        moqWasteBoxes: r.moqWasteBoxes,
      });
    }
  } catch {
    // Non-fatal: order sheet still works even if changeover snapshot is unavailable
  }
  return out;
}

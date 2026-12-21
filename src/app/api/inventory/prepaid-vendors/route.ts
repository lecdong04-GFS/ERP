import { NextRequest, NextResponse } from 'next/server';
import type { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';
import { requireSession } from '@/lib/apiAuth';
import { kstToday } from '@/lib/kst';
import { isBagUnitLabel } from '@/lib/gfs/pricing';
import {
  PREPAID_META_SNAPSHOT_KEY,
  PREPAID_VENDOR_ITEMS,
  calcStockDays,
  formatPrepaidQty,
  getRiskLevel,
  isUncoveredUrgent,
  round1,
  round2,
  splitBoxAndPiece,
  type PrepaidMetaStore,
  type PrepaidRiskLevel,
  type PrepaidVendorGroup,
  type PrepaidVendorItemDef,
} from '@/lib/gfs/prepaidVendors';
import { buildPrepaidVendorXlsxBuffer } from '@/lib/gfs/prepaidVendorXlsx';

export const dynamic = 'force-dynamic';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const WEEKDAY_CHARS = ['일', '월', '화', '수', '목', '금', '토'];

function emptyMetaStore(): PrepaidMetaStore {
  return { dailyShift: {}, itemConfig: {}, customItems: [], removedKeys: [] };
}

function addDaysYmd(ymd: string, days: number): string {
  const ms = new Date(`${ymd}T00:00:00Z`).getTime();
  return new Date(ms + days * 86400000).toISOString().slice(0, 10);
}

function diffDaysYmd(fromYmd: string, toYmd: string): number {
  const a = new Date(`${fromYmd}T00:00:00Z`).getTime();
  const b = new Date(`${toYmd}T00:00:00Z`).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / 86400000);
}

function getOrderDayStatus(
  orderDayRaw: string,
  deliveryCycle: string,
  todayYmd: string,
): { isOrderDayToday: boolean; orderDayLabel: string } {
  const src = (orderDayRaw || deliveryCycle || '').replace(/\s+/g, '');
  if (!src) return { isOrderDayToday: false, orderDayLabel: '' };

  const activeWeekdays = new Set<number>();
  if (src.includes('월~토')) {
    [1, 2, 3, 4, 5, 6].forEach((d) => activeWeekdays.add(d));
  } else if (src.includes('월~금')) {
    [1, 2, 3, 4, 5].forEach((d) => activeWeekdays.add(d));
  } else {
    WEEKDAY_CHARS.forEach((ch, idx) => {
      if (src.includes(ch)) activeWeekdays.add(idx);
    });
  }

  if (activeWeekdays.size === 0) {
    return { isOrderDayToday: false, orderDayLabel: deliveryCycle || src };
  }

  const [y, m, d] = todayYmd.split('-').map(Number);
  const todayWd = new Date(Date.UTC(y, (m || 1) - 1, d || 1)).getUTCDay();
  const isToday = activeWeekdays.has(todayWd);
  if (isToday) {
    return { isOrderDayToday: true, orderDayLabel: '오늘 발주일' };
  }
  const tomorrowWd = (todayWd + 1) % 7;
  if (activeWeekdays.has(tomorrowWd)) {
    return { isOrderDayToday: false, orderDayLabel: `내일(${WEEKDAY_CHARS[tomorrowWd]})` };
  }
  for (let offset = 2; offset <= 6; offset++) {
    const wd = (todayWd + offset) % 7;
    if (activeWeekdays.has(wd)) {
      return { isOrderDayToday: false, orderDayLabel: `다음(${WEEKDAY_CHARS[wd]})` };
    }
  }
  return { isOrderDayToday: false, orderDayLabel: deliveryCycle };
}

function parseMetaStore(raw: unknown): PrepaidMetaStore {
  if (!raw || typeof raw !== 'object') return emptyMetaStore();
  const obj = raw as Record<string, unknown>;
  const dailyShift: Record<string, Record<string, string>> = {};
  if (obj.dailyShift && typeof obj.dailyShift === 'object') {
    for (const [dateKey, entries] of Object.entries(obj.dailyShift as Record<string, unknown>)) {
      if (entries && typeof entries === 'object') {
        const clean: Record<string, string> = {};
        for (const [itemKey, val] of Object.entries(entries as Record<string, unknown>)) {
          if (typeof val === 'string') clean[itemKey] = val;
        }
        dailyShift[dateKey] = clean;
      }
    }
  }
  const itemConfig: PrepaidMetaStore['itemConfig'] = {};
  if (obj.itemConfig && typeof obj.itemConfig === 'object') {
    for (const [itemKey, val] of Object.entries(obj.itemConfig as Record<string, unknown>)) {
      if (val && typeof val === 'object') {
        const v = val as Record<string, unknown>;
        itemConfig[itemKey] = {
          shiftStatus: typeof v.shiftStatus === 'string' ? v.shiftStatus : undefined,
          deliveryCycle: typeof v.deliveryCycle === 'string' ? v.deliveryCycle : undefined,
          note: typeof v.note === 'string' ? v.note : undefined,
          updatedAt: typeof v.updatedAt === 'string' ? v.updatedAt : undefined,
          updatedBy: typeof v.updatedBy === 'string' ? v.updatedBy : undefined,
        };
      }
    }
  }
  const customItems: PrepaidVendorItemDef[] = Array.isArray(obj.customItems)
    ? obj.customItems.filter(
        (x): x is PrepaidVendorItemDef =>
          Boolean(x) &&
          typeof x === 'object' &&
          typeof (x as PrepaidVendorItemDef).key === 'string' &&
          typeof (x as PrepaidVendorItemDef).productId === 'number',
      )
    : [];
  const removedKeys: string[] = Array.isArray(obj.removedKeys)
    ? obj.removedKeys.filter((k): k is string => typeof k === 'string')
    : [];
  return { dailyShift, itemConfig, customItems, removedKeys };
}

function getEffectiveItemDefs(store: PrepaidMetaStore): PrepaidVendorItemDef[] {
  const removed = new Set(store.removedKeys);
  const base = PREPAID_VENDOR_ITEMS.filter((i) => !removed.has(i.key));
  const custom = store.customItems.filter((i) => !removed.has(i.key));
  return [...base, ...custom];
}

export interface PrepaidVendorApiPendingPo {
  orderNo: string;
  orderDate: string;
  deliveryDate: string;
  remainBox: number;
  remainPiece: number;
  unit: string;
  status: string;
}

export type ExpiryAlertLevel = 'expired' | 'imminent' | 'soon' | 'ok' | 'none';

export interface PrepaidVendorApiRow {
  key: string;
  isCustom: boolean;
  group: PrepaidVendorGroup;
  vendorNo: number;
  vendorName: string;
  partnerOrderMethod: string;
  partnerOrderDay: string;
  isOrderDayToday: boolean;
  orderDayLabel: string;
  productId: number;
  productCode: string;
  displayName: string;
  dbName: string;
  dbStatus: string;
  warehouse: string;
  boxQty: number;
  unitMode: 'roll' | 'boxBag';
  pieceUnitLabel: string;
  currentQty: number;
  stockBox: number;
  stockPiece: number;
  stockFormatted: string;
  snapshotQty: number | null;
  liveQty: number;
  dailyUsage: number;
  dailyUsageFormatted: string;
  stockDays: number | null;
  projectedStockDays: number | null;
  addedDaysFromPending: number;
  stockoutDate: string;
  isStockoutBeforeDelivery: boolean;
  gapDays: number;
  recommendedOrderBox: number;
  recommendedOrderAmount: number;
  risk: PrepaidRiskLevel;
  uncoveredUrgent: boolean;
  boxPrice: number;
  unitPrice: number;
  stockAmount: number;
  lastInDate: string;
  daysSinceLastIn: number | null;
  expiryDate: string;
  daysToExpiry: number | null;
  expiryAlert: ExpiryAlertLevel;
  pendingBox: number;
  pendingPiece: number;
  nextDeliveryDate: string;
  pendingOrders: PrepaidVendorApiPendingPo[];
  shiftFieldLabel: string;
  shiftStatus: string;
  deliveryCycle: string;
  note: string;
  targetOrderDays: number;
}

async function saveMetaStore(store: PrepaidMetaStore, asOf: string) {
  await prisma.dashboardSnapshot.upsert({
    where: { key: PREPAID_META_SNAPSHOT_KEY },
    create: {
      key: PREPAID_META_SNAPSHOT_KEY,
      payload: store as unknown as Prisma.InputJsonValue,
      asOf,
    },
    update: {
      payload: store as unknown as Prisma.InputJsonValue,
      asOf,
    },
  });
}

/**
 * GET /api/inventory/prepaid-vendors?date=YYYY-MM-DD&source=live|snapshot&group=all|eprinting|raw&format=json|xlsx
 * GET /api/inventory/prepaid-vendors?mode=search-products&q=검색어
 */
export async function GET(req: NextRequest) {
  const auth = await requireSession();
  if (auth.error) return auth.error;

  try {
    const { searchParams } = new URL(req.url);

    if (searchParams.get('mode') === 'search-products') {
      const q = (searchParams.get('q') || '').trim();
      const found = await prisma.product.findMany({
        where: {
          category: { notIn: ['완성품', '반제품'] },
          status: { not: '삭제' },
          ...(q
            ? {
                OR: [
                  { name: { contains: q, mode: 'insensitive' } },
                  { productCode: { contains: q, mode: 'insensitive' } },
                  { partner: { name: { contains: q, mode: 'insensitive' } } },
                ],
              }
            : {}),
        },
        take: 30,
        orderBy: [{ isUsed: 'desc' }, { name: 'asc' }],
        select: {
          id: true,
          productCode: true,
          name: true,
          unit: true,
          warehouse: true,
          boxQty: true,
          status: true,
          orderCycle: true,
          partner: { select: { name: true, orderDay: true } },
        },
      });
      return NextResponse.json({
        success: true,
        data: found.map((p) => ({
          id: p.id,
          productCode: p.productCode,
          name: p.name,
          unit: p.unit,
          warehouse: p.warehouse,
          boxQty: Math.max(1, Number(p.boxQty) || 1),
          status: p.status,
          orderCycle: p.orderCycle,
          partnerName: p.partner?.name || '',
          orderDay: p.partner?.orderDay || '',
        })),
      });
    }

    const today = kstToday();
    const rawDate = searchParams.get('date') || today;
    const asOfDate = DATE_RE.test(rawDate) ? rawDate : today;
    const requestedSource = searchParams.get('source') === 'snapshot' ? 'snapshot' : 'live';
    const groupParam = searchParams.get('group');
    const groupFilter: 'all' | PrepaidVendorGroup =
      groupParam === 'eprinting' || groupParam === 'raw' ? groupParam : 'all';
    const format = searchParams.get('format') === 'xlsx' ? 'xlsx' : 'json';

    const metaRow = await prisma.dashboardSnapshot.findUnique({
      where: { key: PREPAID_META_SNAPSHOT_KEY },
      select: { payload: true },
    });
    const meta = parseMetaStore(metaRow?.payload);
    const defaultKeySet = new Set(PREPAID_VENDOR_ITEMS.map((i) => i.key));
    const itemDefs = getEffectiveItemDefs(meta);
    const productIds = Array.from(new Set(itemDefs.map((item) => item.productId)));

    const [products, snapshots, pendingPoDetails] = await Promise.all([
      prisma.product.findMany({
        where: { id: { in: productIds } },
        select: {
          id: true,
          productCode: true,
          name: true,
          spec: true,
          unit: true,
          warehouse: true,
          boxQty: true,
          orderCycle: true,
          targetOrderDays: true,
          status: true,
          isUsed: true,
          partner: { select: { name: true, leadTime: true, orderDay: true, orderMethod: true } },
          inventories: {
            select: {
              currentQty: true,
              dailyUsage: true,
              unit: true,
              unitPrice: true,
              stockAmount: true,
              lastInDate: true,
              expiryDate: true,
              warehouse: true,
            },
          },
          prices: {
            orderBy: { id: 'desc' },
            take: 1,
            select: { purchasePrice: true },
          },
          receivingDetails: {
            orderBy: { id: 'desc' },
            take: 1,
            select: {
              unitPrice: true,
              unit: true,
              expiryDate: true,
              receiving: { select: { receivingDate: true } },
            },
          },
        },
      }),
      prisma.inventorySnapshot.findMany({
        where: {
          snapshotDate: asOfDate,
          productId: { in: productIds },
        },
        select: {
          productId: true,
          currentQty: true,
          dailyUsage: true,
          packUnit: true,
          warehouse: true,
        },
      }),
      prisma.purchaseOrderDetail.findMany({
        where: {
          productId: { in: productIds },
          remainQty: { gt: 0 },
          purchaseOrder: {
            status: { notIn: ['발주취소', '취소', '입고완료'] },
          },
        },
        select: {
          productId: true,
          remainQty: true,
          unit: true,
          purchaseOrder: {
            select: {
              orderNo: true,
              orderDate: true,
              deliveryDate: true,
              status: true,
            },
          },
        },
        orderBy: { purchaseOrder: { deliveryDate: 'asc' } },
      }),
    ]);

    const productMap = new Map(products.map((p) => [p.id, p]));
    const snapshotMap = new Map<number, { currentQty: number; dailyUsage: number }>();
    for (const snap of snapshots) {
      if (snap.productId == null) continue;
      const prev = snapshotMap.get(snap.productId) || { currentQty: 0, dailyUsage: 0 };
      snapshotMap.set(snap.productId, {
        currentQty: prev.currentQty + (Number(snap.currentQty) || 0),
        dailyUsage: Math.max(prev.dailyUsage, Number(snap.dailyUsage) || 0),
      });
    }

    const pendingMap = new Map<number, PrepaidVendorApiPendingPo[]>();
    for (const po of pendingPoDetails) {
      const p = productMap.get(po.productId);
      const boxQty = Math.max(1, Number(p?.boxQty) || 1);
      const rawRemain = Number(po.remainQty) || 0;
      const isBag = isBagUnitLabel(po.unit || '');
      const remainBox = isBag ? round2(rawRemain / boxQty) : round2(rawRemain);
      const remainPiece = isBag ? round2(rawRemain) : round2(rawRemain * boxQty);
      if (remainPiece <= 0) continue;

      const list = pendingMap.get(po.productId) || [];
      list.push({
        orderNo: po.purchaseOrder.orderNo,
        orderDate: po.purchaseOrder.orderDate,
        deliveryDate: po.purchaseOrder.deliveryDate || '',
        remainBox,
        remainPiece,
        unit: po.unit || 'box',
        status: po.purchaseOrder.status,
      });
      pendingMap.set(po.productId, list);
    }

    const hasSnapshotForDate = snapshotMap.size > 0;
    const effectiveSource: 'live' | 'snapshot' =
      requestedSource === 'snapshot' && hasSnapshotForDate ? 'snapshot' : 'live';
    const dayShiftMap = meta.dailyShift[asOfDate] || {};

    const allRows: PrepaidVendorApiRow[] = itemDefs.map((def) => {
      const p = productMap.get(def.productId);
      const invs = p?.inventories || [];
      const liveQty = round2(invs.reduce((s, i) => s + (Number(i.currentQty) || 0), 0));
      const liveDailyUsage = round2(
        invs.reduce((m, i) => Math.max(m, Number(i.dailyUsage) || 0), 0),
      );
      const boxQty = Math.max(1, Number(p?.boxQty) || 1);

      const piecePrice =
        Number(p?.prices?.[0]?.purchasePrice) ||
        Number(invs.find((i) => (i.unitPrice || 0) > 0)?.unitPrice) ||
        0;
      const lastRcv = p?.receivingDetails?.[0];
      const boxPrice =
        lastRcv && !isBagUnitLabel(lastRcv.unit || '') && (Number(lastRcv.unitPrice) || 0) > 0
          ? Math.round(Number(lastRcv.unitPrice))
          : Math.round(piecePrice * boxQty);

      const lastInDate =
        invs
          .map((i) => i.lastInDate || '')
          .filter(Boolean)
          .sort()
          .pop() ||
        lastRcv?.receiving?.receivingDate ||
        '';
      const daysSinceLastIn =
        lastInDate && DATE_RE.test(lastInDate) ? Math.max(0, diffDaysYmd(lastInDate, asOfDate)) : null;

      const expiryCandidates = [
        ...invs.map((i) => i.expiryDate || ''),
        lastRcv?.expiryDate || '',
      ]
        .filter((d) => DATE_RE.test(d))
        .sort();
      const expiryDate = expiryCandidates[0] || '';
      const daysToExpiry = expiryDate ? diffDaysYmd(asOfDate, expiryDate) : null;
      const expiryAlert: ExpiryAlertLevel =
        daysToExpiry === null
          ? 'none'
          : daysToExpiry < 0
          ? 'expired'
          : daysToExpiry <= 7
          ? 'imminent'
          : daysToExpiry <= 15
          ? 'soon'
          : 'ok';

      const snap = snapshotMap.get(def.productId) || null;
      const snapshotQty = snap ? round2(snap.currentQty) : null;
      const currentQty = effectiveSource === 'snapshot' && snap ? snap.currentQty : liveQty;
      const dailyUsage =
        effectiveSource === 'snapshot' && snap && snap.dailyUsage > 0
          ? snap.dailyUsage
          : liveDailyUsage;

      const { box: stockBox, piece: stockPiece } = splitBoxAndPiece(
        currentQty,
        boxQty,
        def.unitMode,
      );
      const stockFormatted = formatPrepaidQty(
        currentQty,
        boxQty,
        def.unitMode,
        def.pieceUnitLabel,
      );
      const dailyUsageFormatted =
        dailyUsage > 0
          ? formatPrepaidQty(dailyUsage, boxQty, def.unitMode, def.pieceUnitLabel)
          : '-';

      const pendingOrders = pendingMap.get(def.productId) || [];
      const pendingBox = round1(pendingOrders.reduce((s, o) => s + o.remainBox, 0));
      const pendingPiece = round2(pendingOrders.reduce((s, o) => s + o.remainPiece, 0));
      const nextDeliveryDate = pendingOrders[0]?.deliveryDate || '';

      const stockDays = calcStockDays(currentQty, dailyUsage);
      const projectedStockDays =
        dailyUsage > 0 ? calcStockDays(currentQty + pendingPiece, dailyUsage) : null;
      const addedDaysFromPending =
        stockDays !== null && projectedStockDays !== null
          ? round1(Math.max(0, projectedStockDays - stockDays))
          : 0;

      // 품절 예상일 & 입고 공백 경고
      const stockoutDate =
        stockDays !== null ? addDaysYmd(asOfDate, Math.floor(Math.max(0, stockDays))) : '';
      const gapDays =
        stockoutDate && nextDeliveryDate && DATE_RE.test(nextDeliveryDate) && stockoutDate < nextDeliveryDate
          ? diffDaysYmd(stockoutDate, nextDeliveryDate)
          : 0;
      const isStockoutBeforeDelivery = gapDays > 0;

      // 권장 발주량 (목표 재고일수 기준, 현재고 + 대기발주 차감, 발주제외 품목은 0)
      const targetOrderDays = Number(p?.targetOrderDays) || 0;
      let recommendedOrderBox = 0;
      if (p?.status !== '발주제외' && dailyUsage > 0 && targetOrderDays > 0) {
        const targetPiece = dailyUsage * targetOrderDays;
        const deficitPiece = targetPiece - (currentQty + pendingPiece);
        if (deficitPiece > 0.01) {
          recommendedOrderBox =
            def.unitMode === 'roll' || boxQty <= 1
              ? Math.ceil(deficitPiece)
              : Math.ceil(deficitPiece / boxQty);
        }
      }
      const recommendedOrderAmount = recommendedOrderBox * boxPrice;

      const risk = getRiskLevel(stockDays, currentQty);
      const uncoveredUrgent = isUncoveredUrgent(
        stockDays,
        projectedStockDays,
        currentQty,
        pendingBox,
      );

      const stockAmount = Math.round(
        invs.reduce((s, i) => s + (Number(i.stockAmount) || 0), 0) ||
          (def.unitMode === 'roll' || boxQty <= 1
            ? currentQty * piecePrice
            : (currentQty / boxQty) * boxPrice),
      );

      const cfg = meta.itemConfig[def.key] || {};
      const shiftStatus = Object.prototype.hasOwnProperty.call(dayShiftMap, def.key)
        ? dayShiftMap[def.key]
        : def.defaultShiftStatus;
      const deliveryCycle =
        cfg.deliveryCycle !== undefined && cfg.deliveryCycle !== ''
          ? cfg.deliveryCycle
          : def.defaultDeliveryCycle;
      const note = cfg.note || '';

      const partnerOrderDay = p?.partner?.orderDay || '';
      const partnerOrderMethod = p?.partner?.orderMethod || '';
      const { isOrderDayToday, orderDayLabel } = getOrderDayStatus(
        partnerOrderDay,
        deliveryCycle,
        asOfDate,
      );

      return {
        key: def.key,
        isCustom: !defaultKeySet.has(def.key),
        group: def.group,
        vendorNo: def.vendorNo,
        vendorName: def.vendorName,
        partnerOrderMethod,
        partnerOrderDay,
        isOrderDayToday,
        orderDayLabel,
        productId: def.productId,
        productCode: p?.productCode || def.productCode,
        displayName: def.displayName,
        dbName: p?.name || def.displayName,
        dbStatus: p?.status || '정상',
        warehouse: p?.warehouse || (def.group === 'eprinting' ? '부자재' : ''),
        boxQty,
        unitMode: def.unitMode,
        pieceUnitLabel: def.pieceUnitLabel,
        currentQty: round2(currentQty),
        stockBox,
        stockPiece,
        stockFormatted,
        snapshotQty,
        liveQty,
        dailyUsage: round2(dailyUsage),
        dailyUsageFormatted,
        stockDays,
        projectedStockDays,
        addedDaysFromPending,
        stockoutDate,
        isStockoutBeforeDelivery,
        gapDays,
        recommendedOrderBox,
        recommendedOrderAmount,
        risk,
        uncoveredUrgent,
        boxPrice,
        unitPrice: piecePrice,
        stockAmount,
        lastInDate,
        daysSinceLastIn,
        expiryDate,
        daysToExpiry,
        expiryAlert,
        pendingBox,
        pendingPiece,
        nextDeliveryDate,
        pendingOrders,
        shiftFieldLabel: def.shiftFieldLabel,
        shiftStatus,
        deliveryCycle,
        note,
        targetOrderDays,
      };
    });

    const filteredRows =
      groupFilter === 'all' ? allRows : allRows.filter((r) => r.group === groupFilter);

    const summary = {
      totalItems: allRows.length,
      vendorCount: new Set(allRows.map((r) => r.vendorName)).size,
      eprintingCount: allRows.filter((r) => r.group === 'eprinting').length,
      rawCount: allRows.filter((r) => r.group === 'raw').length,
      uncoveredUrgentCount: allRows.filter((r) => r.uncoveredUrgent).length,
      coveredDangerCount: allRows.filter((r) => r.risk === 'danger' && !r.uncoveredUrgent).length,
      dangerCount: allRows.filter((r) => r.risk === 'danger').length,
      warnCount: allRows.filter((r) => r.risk === 'warn').length,
      okCount: allRows.filter((r) => r.risk === 'ok').length,
      pendingPoItems: allRows.filter((r) => r.pendingBox > 0).length,
      pendingPoTotalBox: round1(allRows.reduce((s, r) => s + r.pendingBox, 0)),
      totalStockAmount: allRows.reduce((s, r) => s + r.stockAmount, 0),
      recommendedOrderCount: allRows.filter((r) => r.recommendedOrderBox > 0).length,
      recommendedOrderTotalBox: allRows.reduce((s, r) => s + r.recommendedOrderBox, 0),
      recommendedOrderTotalAmount: allRows.reduce((s, r) => s + r.recommendedOrderAmount, 0),
      expiryImminentCount: allRows.filter(
        (r) => r.expiryAlert === 'expired' || r.expiryAlert === 'imminent' || r.expiryAlert === 'soon',
      ).length,
      gapWarningCount: allRows.filter((r) => r.isStockoutBeforeDelivery).length,
    };

    if (format === 'xlsx') {
      const sourceLabel =
        effectiveSource === 'snapshot' ? `재고조사표 스냅샷 (${asOfDate})` : '실시간 현재고';
      const buf = buildPrepaidVendorXlsxBuffer({
        asOfDate,
        sourceLabel,
        rows: filteredRows.map((r) => ({
          key: r.key,
          group: r.group,
          vendorNo: r.vendorNo,
          vendorName: r.vendorName,
          displayName: r.displayName,
          productCode: r.productCode,
          boxQty: r.boxQty,
          pieceUnitLabel: r.pieceUnitLabel,
          stockBox: r.stockBox,
          stockPiece: r.stockPiece,
          stockFormatted: r.stockFormatted,
          dailyUsageFormatted: r.dailyUsageFormatted,
          stockDays: r.stockDays,
          stockoutDate: r.stockoutDate,
          recommendedOrderBox: r.recommendedOrderBox,
          recommendedOrderAmount: r.recommendedOrderAmount,
          expiryDate: r.expiryDate,
          lastInDate: r.lastInDate,
          risk: r.risk,
          pendingBox: r.pendingBox,
          nextDeliveryDate: r.nextDeliveryDate,
          shiftFieldLabel: r.shiftFieldLabel,
          shiftStatus: r.shiftStatus,
          deliveryCycle: r.deliveryCycle,
          note: r.note,
        })),
      });
      const filename = encodeURIComponent(`선지급업체재고_${asOfDate}.xlsx`);
      return new NextResponse(new Uint8Array(buf), {
        status: 200,
        headers: {
          'Content-Type':
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename="prepaid_vendors_${asOfDate}.xlsx"; filename*=UTF-8''${filename}`,
          'Cache-Control': 'no-store',
        },
      });
    }

    return NextResponse.json({
      success: true,
      data: {
        asOfDate,
        today,
        source: effectiveSource,
        requestedSource,
        hasSnapshotForDate,
        snapshotItemCount: snapshotMap.size,
        summary,
        rows: filteredRows,
      },
    });
  } catch (error) {
    console.error('GET /api/inventory/prepaid-vendors error:', error);
    return NextResponse.json(
      { success: false, error: '선지급업체 재고 조회 중 오류가 발생했습니다.' },
      { status: 500 },
    );
  }
}

export async function PATCH(req: NextRequest) {
  const auth = await requireSession();
  if (auth.error) return auth.error;

  try {
    const body = (await req.json()) as {
      date?: string;
      key?: string;
      shiftStatus?: string;
      deliveryCycle?: string;
      note?: string;
    };

    const today = kstToday();
    const date = body.date && DATE_RE.test(body.date) ? body.date : today;
    const key = String(body.key || '').trim();

    const existing = await prisma.dashboardSnapshot.findUnique({
      where: { key: PREPAID_META_SNAPSHOT_KEY },
      select: { payload: true },
    });
    const store = parseMetaStore(existing?.payload);
    const itemDef = getEffectiveItemDefs(store).find((i) => i.key === key);
    if (!itemDef) {
      return NextResponse.json(
        { success: false, error: '유효하지 않은 선지급 품목 키입니다.' },
        { status: 400 },
      );
    }

    const nowIso = new Date().toISOString();
    const userName = auth.user?.name || auth.user?.loginId || 'system';

    if (typeof body.shiftStatus === 'string') {
      if (!store.dailyShift[date]) store.dailyShift[date] = {};
      store.dailyShift[date][key] = body.shiftStatus.trim().slice(0, 30);
    }

    if (typeof body.deliveryCycle === 'string' || typeof body.note === 'string') {
      const prev = store.itemConfig[key] || {};
      store.itemConfig[key] = {
        ...prev,
        ...(typeof body.deliveryCycle === 'string'
          ? { deliveryCycle: body.deliveryCycle.trim().slice(0, 30) }
          : {}),
        ...(typeof body.note === 'string' ? { note: body.note.trim().slice(0, 200) } : {}),
        updatedAt: nowIso,
        updatedBy: userName,
      };
    }

    await saveMetaStore(store, date);

    await prisma.systemLog
      .create({
        data: {
          logDate: `${date} ${new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(11, 19)}`,
          userId: auth.user?.id ?? null,
          loginId: auth.user?.loginId || '',
          userName,
          action: '데이터변경',
          menuId: 'inv-prepaid-vendor-stock',
          menuName: '선지급업체재고',
          detail: `${itemDef.vendorName} / ${itemDef.displayName} 상태 수정`,
        },
      })
      .catch(() => {});

    return NextResponse.json({
      success: true,
      data: {
        date,
        key,
        shiftStatus: store.dailyShift[date]?.[key] ?? itemDef.defaultShiftStatus,
        deliveryCycle: store.itemConfig[key]?.deliveryCycle || itemDef.defaultDeliveryCycle,
        note: store.itemConfig[key]?.note || '',
      },
    });
  } catch (error) {
    console.error('PATCH /api/inventory/prepaid-vendors error:', error);
    return NextResponse.json(
      { success: false, error: '상태 저장 중 오류가 발생했습니다.' },
      { status: 500 },
    );
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireSession();
  if (auth.error) return auth.error;

  try {
    const body = (await req.json()) as {
      productId?: number;
      vendorName?: string;
      displayName?: string;
      group?: PrepaidVendorGroup;
      unitMode?: 'roll' | 'boxBag';
      pieceUnitLabel?: string;
      deliveryCycle?: string;
    };

    const productId = Number(body.productId);
    if (!Number.isFinite(productId) || productId <= 0) {
      return NextResponse.json(
        { success: false, error: '추가할 제품을 선택해 주세요.' },
        { status: 400 },
      );
    }

    const product = await prisma.product.findUnique({
      where: { id: productId },
      select: {
        id: true,
        productCode: true,
        name: true,
        unit: true,
        orderCycle: true,
        partner: { select: { name: true } },
      },
    });
    if (!product) {
      return NextResponse.json(
        { success: false, error: 'DB에서 해당 제품을 찾을 수 없습니다.' },
        { status: 404 },
      );
    }

    const existing = await prisma.dashboardSnapshot.findUnique({
      where: { key: PREPAID_META_SNAPSHOT_KEY },
      select: { payload: true },
    });
    const store = parseMetaStore(existing?.payload);
    const active = getEffectiveItemDefs(store);
    if (active.some((i) => i.productId === productId)) {
      return NextResponse.json(
        { success: false, error: '이미 선지급업체 재고 목록에 등록된 제품입니다.' },
        { status: 409 },
      );
    }

    const group: PrepaidVendorGroup = body.group === 'eprinting' ? 'eprinting' : 'raw';
    const vendorName =
      String(body.vendorName || product.partner?.name || '기타').trim().slice(0, 30) || '기타';
    const displayName = String(body.displayName || product.name).trim().slice(0, 60);
    const unitMode: 'roll' | 'boxBag' =
      body.unitMode === 'roll' || group === 'eprinting' ? 'roll' : 'boxBag';
    const pieceUnitLabel =
      String(body.pieceUnitLabel || (unitMode === 'roll' ? '롤' : product.unit || '봉'))
        .trim()
        .slice(0, 10) || '봉';
    const deliveryCycle =
      String(body.deliveryCycle || product.orderCycle || 'D-2').trim().slice(0, 20) || 'D-2';

    const newDef: PrepaidVendorItemDef = {
      key: `custom-${Date.now().toString(36)}-${productId}`,
      group,
      vendorNo: 99,
      vendorName,
      productId: product.id,
      productCode: product.productCode,
      displayName,
      unitMode,
      pieceUnitLabel,
      defaultDeliveryCycle: deliveryCycle,
      shiftFieldLabel: group === 'eprinting' ? '금일 2편 완료' : '익일 2편밀어주기',
      defaultShiftStatus: '',
    };

    store.customItems.push(newDef);
    await saveMetaStore(store, kstToday());

    return NextResponse.json({ success: true, data: newDef });
  } catch (error) {
    console.error('POST /api/inventory/prepaid-vendors error:', error);
    return NextResponse.json(
      { success: false, error: '품목 추가 중 오류가 발생했습니다.' },
      { status: 500 },
    );
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await requireSession();
  if (auth.error) return auth.error;

  try {
    const { searchParams } = new URL(req.url);
    const key = (searchParams.get('key') || '').trim();
    if (!key) {
      return NextResponse.json(
        { success: false, error: '제외할 품목 키가 필요합니다.' },
        { status: 400 },
      );
    }

    const existing = await prisma.dashboardSnapshot.findUnique({
      where: { key: PREPAID_META_SNAPSHOT_KEY },
      select: { payload: true },
    });
    const store = parseMetaStore(existing?.payload);

    if (key.startsWith('custom-')) {
      store.customItems = store.customItems.filter((i) => i.key !== key);
    } else if (!store.removedKeys.includes(key)) {
      store.removedKeys.push(key);
    }

    await saveMetaStore(store, kstToday());
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('DELETE /api/inventory/prepaid-vendors error:', error);
    return NextResponse.json(
      { success: false, error: '품목 제외 중 오류가 발생했습니다.' },
      { status: 500 },
    );
  }
}

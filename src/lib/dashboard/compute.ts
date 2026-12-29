import { nextCutoff } from './cutoff';
import prisma from '@/lib/prisma';
import { pickLatestValidPurchasePrice, unitPriceForOrderUnit, calcBoxPrice } from '@/lib/gfs/pricing';
import { buildOrderSheet } from '@/lib/gfs/orderSheetBuilder';
import {
  calcStrategyOrderDays,
  classifyPattern,
  getScheduledExclusion,
  splitWeek,
} from '@/lib/gfs/orderCalc';
import { getProductLifecycleInfo } from '@/lib/gfs/productStatus';
import { resolveOrderMethodInfo, getCutoffSlotKey } from '@/lib/gfs/orderMethodHelper';
import {
  ActionItem,
  ChartPoint,
  ChartSeries,
  DashboardStats,
  DemandTrendItem,
  DemandTrendStats,
  FefoRow,
  OrderCutoffSlotStat,
  StockDayRow,
  WarehouseStockRow,
  emptyYear,
} from '@/components/dashboard/dashboardData';

/** KST 기준 날짜 (offsetDays: 과거 음수) */
function kstDate(offsetDays = 0): string {
  const d = new Date(Date.now() + 9 * 3600 * 1000 + offsetDays * 86400000);
  return d.toISOString().slice(0, 10);
}

/** 유통기한 D-day (YYYY-MM-DD만 판정, 파싱불가 null) */
function expiryInDays(expiry: string, base: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec((expiry || '').trim());
  if (!m) return null;
  const t = new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00`).getTime();
  const b = new Date(`${base}T00:00:00`).getTime();
  if (isNaN(t) || isNaN(b)) return null;
  return Math.floor((t - b) / 86400000);
}

/** 최근 30일 일별 차트 (MM/DD 라벨) */
function buildRolling30(rows: { date: string; amount: number }[], endDate: string): ChartPoint[] {
  const map: Record<string, number> = {};
  rows.forEach((r) => {
    map[r.date] = (map[r.date] || 0) + (r.amount || 0);
  });
  return Array.from({ length: 30 }, (_, i) => {
    const d = kstDate(i - 29);
    return {
      label: `${d.slice(5, 7)}/${d.slice(8, 10)}`,
      value: Math.round((map[d] || 0) / 1000000),
    };
  });
}

function buildYearly(rows: { date: string; amount: number }[], year: string): ChartPoint[] {
  const out = emptyYear();
  rows.forEach((r) => {
    if (!r.date.startsWith(year)) return;
    const m = parseInt(r.date.slice(5, 7), 10) - 1;
    if (m >= 0 && m < 12) out[m].value += Math.round((r.amount || 0) / 1000000);
  });
  return out;
}

/** 최근 7일 일별 합계(백만원) */
function buildSpark(rows: { date: string; amount: number }[], today: string): number[] {
  const map: Record<string, number> = {};
  rows.forEach((r) => {
    map[r.date] = (map[r.date] || 0) + (r.amount || 0);
  });
  return Array.from({ length: 7 }, (_, i) => {
    const d = kstDate(i - 6);
    return Math.round((map[d] || 0) / 1000000);
  });
}

export async function computeDashboardStats(): Promise<DashboardStats> {

    const today = kstDate(0);
    const yesterday = kstDate(-1);
    const weekAgo = kstDate(-6);
    const monthAgo = kstDate(-29);
    const thisYear = today.slice(0, 4);
    const todayDowMon0 = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
    const weekSunday = kstDate(6 - todayDowMon0);

    // ── 1. 병렬 조회 (연도 1회 조회 후 30일/7일 파생) ───────
    const [
      yearSalesRows,
      yearPurchaseRows,
      yearWorkRows,
      undeliveredOrders,
      todayDeliveries,
      pendingChanges,
      shortageCount,
      safetyShortageCount,
      expiryCandidates,
      warehouseRows,
      stockDaysRows,
      gyeRows,
      todayPurchaseOrders,
      todayReceivingRows,
      latestPreTodaySnap,
      orderSheetData,
    ] = await Promise.all([
      prisma.salesOrder.findMany({
        where: { orderDate: { startsWith: thisYear }, status: { not: '취소' } },
        select: { orderDate: true, totalAmount: true, totalQty: true },
      }),
      // 실제 매입액은 발주서(ERP PO + 외부 pc/wh 이중합산 방지)가 아닌 확정 입고(Receiving, 취소 제외) 기준으로 집계
      prisma.receiving.findMany({
        where: { receivingDate: { startsWith: thisYear }, status: { not: '취소' } },
        select: { receivingDate: true, totalAmount: true },
      }),
      prisma.workOrder.findMany({
        where: { workDate: { startsWith: thisYear } },
        select: { workDate: true, gyeId: true, prodQty: true, orderQty: true, defectQty: true, status: true },
      }),
      prisma.salesOrder.findMany({
        where: { status: '미출' },
        select: { orderDate: true, totalAmount: true },
      }),
      prisma.delivery.findMany({
        where: { deliveryDate: today, status: { not: '취소' } },
        select: { status: true },
      }),
      prisma.changeRequest.count({ where: { status: { in: ['접수', '접수대기'] } } }),
      prisma.materialRequirement.count({
        where: { status: '미확정', shortageQty: { gt: 0 } },
      }),
      prisma.safetyStock.count({
        where: {
          shortageQty: { gt: 0 },
          product: { isUsed: true },
        },
      }),
      prisma.inventory.findMany({
        where: {
          currentQty: { gt: 0 },
          expiryDate: { not: '' },
          product: { isUsed: true },
          AND: [{ expiryDate: { gte: kstDate(-30) } }, { expiryDate: { lte: kstDate(7) } }],
        },
        select: {
          productCode: true,
          productName: true,
          warehouse: true,
          currentQty: true,
          unit: true,
          expiryDate: true,
        },
        orderBy: { expiryDate: 'asc' },
        take: 300,
      }),
      prisma.inventory.findMany({
        where: {
          product: { isUsed: true },
        },
        select: { warehouse: true, currentQty: true, unitPrice: true, stockAmount: true },
      }),
      prisma.gfsSnapshot.findMany({
        where: { stockDays: { gt: 0 } },
        select: { productCode: true, productName: true, warehouse: true, stockDays: true },
        orderBy: { stockDays: 'asc' },
        take: 5,
      }),
      prisma.gyeMaster.findMany({
        where: { isUsed: true },
        select: { id: true, name: true },
        orderBy: { sortOrder: 'asc' },
      }),
      prisma.purchaseOrder.findMany({
        where: { orderDate: { gte: today, lte: weekSunday }, status: { notIn: ['취소', '발주취소'] } },
        include: {
          details: {
            include: {
              product: {
                include: {
                  prices: { take: 10, orderBy: [{ effectiveDate: 'desc' }, { id: 'desc' }] },
                },
              },
            },
          },
        },
      }),
      prisma.receiving.findMany({
        where: { receivingDate: today, status: { not: '취소' } },
        select: { id: true, totalAmount: true, status: true, partnerName: true },
      }),
      prisma.inventorySnapshot.findFirst({
        where: { snapshotDate: { lt: today } },
        orderBy: { snapshotDate: 'desc' },
        select: { snapshotDate: true },
      }),
      buildOrderSheet({ targetDate: today, dormantDays: 14 }).catch(() => null),
    ]);

    const inMonth = (date: string) => date >= monthAgo && date <= today;
    const todayOrders = yearSalesRows.filter((o) => o.orderDate === today);
    const yesterdayOrders = yearSalesRows.filter((o) => o.orderDate === yesterday);
    const weekSales = yearSalesRows.filter((o) => o.orderDate >= weekAgo && o.orderDate <= today);
    const weekPurchase = yearPurchaseRows.filter((o) => o.receivingDate >= weekAgo && o.receivingDate <= today);
    const weekWork = yearWorkRows.filter((w) => w.workDate >= weekAgo && w.workDate <= today);
    const todayWorkOrders = yearWorkRows.filter((w) => w.workDate === today);

    const salesRows = yearSalesRows
      .filter((o) => inMonth(o.orderDate))
      .map((o) => ({ date: o.orderDate, amount: o.totalAmount }));
    const purchaseRows = yearPurchaseRows
      .filter((o) => inMonth(o.receivingDate))
      .map((o) => ({ date: o.receivingDate, amount: o.totalAmount }));
    const prodAmount = (w: { prodQty: number; orderQty: number }) =>
      (w.prodQty || w.orderQty || 0) * 2000;
    const prodRows = yearWorkRows
      .filter((w) => inMonth(w.workDate))
      .map((w) => ({ date: w.workDate, amount: prodAmount(w) }));

    // ── 2. 차트 시리즈 ──────────────────────────────────────
    const sales: ChartSeries = {
      monthly: buildRolling30(salesRows, today),
      yearly: buildYearly(
        yearSalesRows.map((o) => ({ date: o.orderDate, amount: o.totalAmount })),
        thisYear
      ),
    };
    const purchase: ChartSeries = {
      monthly: buildRolling30(purchaseRows, today),
      yearly: buildYearly(
        yearPurchaseRows.map((o) => ({ date: o.receivingDate, amount: o.totalAmount })),
        thisYear
      ),
    };
    const production: ChartSeries = {
      monthly: buildRolling30(prodRows, today),
      yearly: buildYearly(
        yearWorkRows.map((w) => ({ date: w.workDate, amount: prodAmount(w) })),
        thisYear
      ),
    };
    const undelivered: ChartSeries = {
      monthly: buildRolling30(
        undeliveredOrders.map((o) => ({ date: o.orderDate, amount: o.totalAmount })),
        today
      ),
      yearly: buildYearly(
        undeliveredOrders.map((o) => ({ date: o.orderDate, amount: o.totalAmount })),
        thisYear
      ),
    };

    const spark = {
      sales: buildSpark(
        weekSales.map((o) => ({ date: o.orderDate, amount: o.totalAmount })),
        today
      ),
      purchase: buildSpark(
        weekPurchase.map((o) => ({ date: o.receivingDate, amount: o.totalAmount })),
        today
      ),
      production: buildSpark(
        weekWork.map((w) => ({ date: w.workDate, amount: prodAmount(w) })),
        today
      ),
    };

    // ── 3. FEFO 임박 (품목+창고 기준 1행으로 합산 → 같은 이름 중복 표시 방지) ──
    const fefoGroups = new Map<string, FefoRow>();
    for (const r of expiryCandidates) {
      const daysLeft = expiryInDays(r.expiryDate, today);
      if (daysLeft === null) continue;
      const code = (r.productCode || '').trim();
      const warehouse = (r.warehouse || '').trim();
      const key = `${code}｜${warehouse}`;
      const qty = Number(r.currentQty) || 0;
      const cur = fefoGroups.get(key);
      if (!cur) {
        fefoGroups.set(key, {
          code,
          name: r.productName,
          warehouse,
          qty,
          unit: r.unit,
          daysLeft,
        });
      } else {
        cur.qty += qty;
        // 가장 임박한 LOT 기준으로 표시
        if (daysLeft < cur.daysLeft) {
          cur.daysLeft = daysLeft;
          if (r.productName) cur.name = r.productName;
        }
      }
    }
    const fefoTop: FefoRow[] = [...fefoGroups.values()]
      .sort((a, b) => a.daysLeft - b.daysLeft)
      .slice(0, 5);

    const expiryUrgentCount = expiryCandidates.filter((r) => {
      const d = expiryInDays(r.expiryDate, today);
      return d !== null && d <= 3;
    }).length;

    // ── 4. 재고 유지일 TOP5 ────────────────────────────────
    const stockDaysTop: StockDayRow[] = stockDaysRows.map((r) => ({
      code: r.productCode,
      name: r.productName,
      warehouse: r.warehouse,
      stockDays: Number(r.stockDays) || 0,
    }));

    // ── 5. 생산 파이프라인 ─────────────────────────────────
    const prodTarget = todayWorkOrders.reduce((s, w) => s + (w.orderQty || 0), 0);
    const prodDone = todayWorkOrders.reduce((s, w) => s + (w.prodQty || 0), 0);
    const prodPct = prodTarget > 0 ? Math.min(100, Math.round((prodDone / prodTarget) * 100)) : 0;

    const gyeNameMap = new Map(gyeRows.map((g) => [g.id, g.name]));
    const lineMap = new Map<
      string,
      { orderQty: number; prodQty: number; defectQty: number; statuses: Set<string> }
    >();
    todayWorkOrders.forEach((w) => {
      const cur = lineMap.get(w.gyeId) || {
        orderQty: 0,
        prodQty: 0,
        defectQty: 0,
        statuses: new Set<string>(),
      };
      cur.orderQty += w.orderQty || 0;
      cur.prodQty += w.prodQty || 0;
      cur.defectQty += w.defectQty || 0;
      cur.statuses.add(w.status || '대기');
      lineMap.set(w.gyeId, cur);
    });
    const productionLines = [...lineMap.entries()]
      .map(([gyeId, v]) => {
        const pct = v.orderQty > 0 ? Math.min(100, Math.round((v.prodQty / v.orderQty) * 100)) : 100;
        const status: '완료' | '진행중' | '대기' =
          v.statuses.size === 1
            ? (([...v.statuses][0] as '완료' | '진행중' | '대기') || '대기')
            : v.prodQty >= v.orderQty
              ? '완료'
              : v.prodQty > 0
                ? '진행중'
                : '대기';
        return {
          gyeId,
          name: gyeNameMap.get(gyeId) || gyeId,
          orderQty: v.orderQty,
          prodQty: v.prodQty,
          pct,
          status,
        };
      })
      .sort((a, b) => b.orderQty - a.orderQty);

    const doneLines = productionLines.filter((l) => l.status === '완료').length;
    const activeLines = productionLines.filter((l) => l.status === '진행중').length;
    const waitingLines = productionLines.filter((l) => l.status === '대기').length;
    const totalDefect = todayWorkOrders.reduce((s2, w) => s2 + (w.defectQty || 0), 0);
    const defectRate = prodDone > 0 ? Math.round((totalDefect / prodDone) * 1000) / 10 : 0;

    const todayOrderQty = todayOrders.reduce((s, o) => s + (o.totalQty || 0), 0);
    const todaySalesAmount = todayOrders.reduce((s, o) => s + (o.totalAmount || 0), 0);
    const yesterdaySalesAmount = yesterdayOrders.reduce((s, o) => s + (o.totalAmount || 0), 0);

    const todayOnlyOrders = todayPurchaseOrders.filter((p) => p.orderDate === today);
    const todayPurchasePartnerCount = new Set(todayOnlyOrders.map((p) => p.partnerName)).size;
    let todayPurchaseItemCount = 0;
    let todayPurchaseAmount = 0;
    const confirmedDatesByPid = new Map<number, Set<string>>();
    const confirmedDatesByName = new Map<string, Set<string>>();
    for (const po of todayPurchaseOrders) {
      const poOrderDate = String(po.orderDate || '').slice(0, 10);
      const isTodayPo = poOrderDate === today;
      if (isTodayPo) todayPurchaseItemCount += po.details.length;
      for (const d of po.details) {
        if (d.productId) {
          if (!confirmedDatesByPid.has(d.productId)) confirmedDatesByPid.set(d.productId, new Set());
          confirmedDatesByPid.get(d.productId)!.add(poOrderDate);
        }
        const nm = String(d.productName || d.product?.name || '')
          .trim()
          .toLowerCase();
        if (nm) {
          if (!confirmedDatesByName.has(nm)) confirmedDatesByName.set(nm, new Set());
          confirmedDatesByName.get(nm)!.add(poOrderDate);
        }
        if (isTodayPo) {
          const masterBag = pickLatestValidPurchasePrice(d.product?.prices);
          const p =
            Number(d.unitPrice) > 0
              ? Number(d.unitPrice)
              : unitPriceForOrderUnit(masterBag, d.unit, d.product?.boxQty);
          todayPurchaseAmount += (d.orderQty || 1) * p;
        }
      }
    }

    // 전일(17시 실사) 마감재고 + 금일 수주×BOM 기준 금일 예상(미확정) 발주량 산출
    let expectedPurchaseItemCount = 0;
    let expectedPurchaseAmount = 0;
    const expectedPartnersSet = new Set<string>();
    const expectedPurchaseStockDate =
      latestPreTodaySnap?.snapshotDate || orderSheetData?.dormantLatestSnapDate || '';

    const cutoffBucketMap = new Map<string, OrderCutoffSlotStat>([
      ['until11', { slot: 'until11', label: '11시 마감 (CJ전산 등)', cutoffMinutes: 11 * 60, pendingCount: 0, pendingAmount: 0, doneCount: 0 }],
      ['12', { slot: '12', label: '12시 마감 (이메일 등)', cutoffMinutes: 12 * 60, pendingCount: 0, pendingAmount: 0, doneCount: 0 }],
      ['13', { slot: '13', label: '13시 마감 (네트웍스·GS·카톡)', cutoffMinutes: 13 * 60, pendingCount: 0, pendingAmount: 0, doneCount: 0 }],
      ['14', { slot: '14', label: '14시 마감 (발주고(GS)·전산)', cutoffMinutes: 14 * 60, pendingCount: 0, pendingAmount: 0, doneCount: 0 }],
      ['after15', { slot: 'after15', label: '15시~16시 (삼립·후마감)', cutoffMinutes: 16 * 60, pendingCount: 0, pendingAmount: 0, doneCount: 0 }],
      ['none', { slot: 'none', label: '마감시간 미지정 (수시)', cutoffMinutes: null, pendingCount: 0, pendingAmount: 0, doneCount: 0 }],
    ]);

    if (orderSheetData && Array.isArray(orderSheetData.rows)) {
      const weekDateList = Array.from({ length: 7 }, (_, i) => kstDate(i - todayDowMon0));

      for (const r of orderSheetData.rows) {
        if (r.isDormant || r.isReplaced) continue;
        const pid = Number(r.productId ?? r.id) || 0;
        const nmKey = String(r.name || '')
          .trim()
          .toLowerCase();
        const pidDates = pid > 0 ? confirmedDatesByPid.get(pid) : undefined;
        const nameDates = nmKey ? confirmedDatesByName.get(nmKey) : undefined;
        const isConfirmedToday = Boolean(pidDates?.has(today) || nameDates?.has(today));
        const methodInfo = resolveOrderMethodInfo({
          orderMethod: r.orderMethod,
          supplier: r.supplier,
          warehouse: r.warehouse,
          productName: r.name,
        });
        const slotKey = getCutoffSlotKey(methodInfo.cutoffMinutes);
        const bucket = cutoffBucketMap.get(slotKey);
        if (isConfirmedToday) {
          if (bucket) bucket.doneCount += 1;
          continue;
        }
        const scheduledExcl = getScheduledExclusion(r.name || '');
        const schedDate = r.discontinuedDate || scheduledExcl?.effectiveDate || '';
        const lifecycle = getProductLifecycleInfo(
          { status: r.status, discontinuedDate: schedDate, name: r.name },
          today
        );
        if ((schedDate && today >= schedDate) || lifecycle?.isBlocked) continue;

        const dailyUsage = Number(r.dailyUsage) || 0;
        if (dailyUsage <= 0) continue;

        const totalStock = Math.max(
          0,
          (Number(r.incoming) || 0) + (Number(r.currentStock) || 0) - (Number((r as any).consumedSinceSnap) || 0)
        );
        const stockDays = totalStock / dailyUsage;
        if (stockDays >= 60) continue;

        const pattern = classifyPattern(r.supplier || '', r.orderDay);
        const strategy = calcStrategyOrderDays({
          masterOrderDays: Number(r.targetOrderDays ?? r.days) || 0,
          pattern,
          orderCycle: r.orderCycle,
          strategyMode: 'standard',
          orderDowMon0: todayDowMon0,
          supplier: r.supplier || '',
          orderDay: r.orderDay,
          leadDays: r.leadDays,
          warehouse: r.warehouse,
        });
        if (strategy.effectiveDays <= 0) continue;

        const targetStock = Math.round(dailyUsage * strategy.effectiveDays * strategy.lossRate);
        const shortageBags = Math.max(0, targetStock - totalStock);
        const pack = Number(r.packUnit) > 0 ? Number(r.packUnit) : 1;
        const suggestedBoxes = shortageBags > 0 ? Math.ceil(shortageBags / pack) : 0;
        if (suggestedBoxes <= 0) continue;

        const itemDayMask = weekDateList.map((dStr, i) => {
          if (i < todayDowMon0) return false;
          return !(pidDates?.has(dStr) || nameDates?.has(dStr));
        });
        const minTodayBoxes =
          strategy.calendarCoverageDays > 0
            ? Math.ceil(
                Math.max(
                  0,
                  Math.round(dailyUsage * strategy.calendarCoverageDays * strategy.lossRate) - totalStock
                ) / pack
              )
            : 0;
        const week = splitWeek(r, suggestedBoxes, itemDayMask, {
          singleOrderCoverage: strategy.isSingleOrderCoverage,
          minDayCoverage:
            minTodayBoxes > 0 ? { dow: todayDowMon0, boxes: minTodayBoxes } : undefined,
        });
        const todayBoxes = week[todayDowMon0] || 0;
        if (todayBoxes > 0) {
          const boxPrice = Number(r.boxPrice) || calcBoxPrice(Number(r.bagPrice) || 0, pack);
          const estAmt = todayBoxes * boxPrice;
          expectedPurchaseItemCount += 1;
          expectedPurchaseAmount += estAmt;
          if (r.supplier) expectedPartnersSet.add(r.supplier);
          if (bucket) {
            bucket.pendingCount += 1;
            bucket.pendingAmount += Math.round(estAmt);
          }
        }
      }
    }
    const expectedPurchasePartnerCount = expectedPartnersSet.size;

    const deliveryTotalCount = todayDeliveries.length;
    const deliveryDoneCount = todayDeliveries.filter((d) => d.status === '완료').length;
    const deliveryRate =
      deliveryTotalCount > 0 ? Math.round((deliveryDoneCount / deliveryTotalCount) * 1000) / 10 : 0;

    // ── 5.5. 금일 입고 현황 ────────────────────────────────
    const todayReceivingTotal = todayReceivingRows.length;
    const todayReceivingDone = todayReceivingRows.filter(
      (r) => r.status === '검수완료' || r.status === '입고' || r.status === '입고완료'
    ).length;
    const todayReceivingAmount = todayReceivingRows.reduce((s, r) => s + (r.totalAmount || 0), 0);
    const todayReceivingPending = todayReceivingRows.filter(
      (r) => r.status === '대기' || r.status === '검수대기'
    ).length;

    // ── 6. 창고별 재고금액 ─────────────────────────────────
    const whMap = new Map<string, { items: number; amount: number }>();
    for (const r of warehouseRows) {
      const key = (r.warehouse || '').trim() || '창고미지정';
      const amount =
        Number(r.stockAmount) || (Number(r.currentQty) || 0) * (Number(r.unitPrice) || 0);
      const cur = whMap.get(key) || { items: 0, amount: 0 };
      cur.items += 1;
      cur.amount += amount;
      whMap.set(key, cur);
    }
    const warehouseStock: WarehouseStockRow[] = [...whMap.entries()]
      .map(([warehouse, v]) => ({ warehouse, items: v.items, amount: Math.round(v.amount) }))
      .sort((a, b) => b.amount - a.amount);
    const warehouseStockTotal = warehouseStock.reduce((s, w) => s + w.amount, 0);

    // ── 7. 액션 큐 ─────────────────────────────────────────
    const actionQueue: ActionItem[] = [];
    if (expiryUrgentCount > 0) {
      actionQueue.push({
        id: 'expiry',
        kind: 'act',
        label: '유통기한 임박 (D-3 이내)',
        count: expiryUrgentCount,
        unit: 'LOT',
        menuId: 'inv-expiry-discard-mgmt',
      });
    }
    if (safetyShortageCount > 0) {
      actionQueue.push({
        id: 'safety',
        kind: 'warn',
        label: '안전재고 미달',
        count: safetyShortageCount,
        unit: '품목',
        menuId: 'inv-safety-stock-mgmt',
      });
    }
    if (shortageCount > 0) {
      actionQueue.push({
        id: 'shortage',
        kind: 'warn',
        label: '자재 소요 부족',
        count: shortageCount,
        unit: '건',
        menuId: 'pur-mat-order-day',
      });
    }
    if (undeliveredOrders.length > 0) {
      actionQueue.push({
        id: 'undelivered',
        kind: 'info',
        label: '미출 처리 대기',
        count: undeliveredOrders.length,
        unit: '건',
        menuId: 'sales-undelivered-status',
      });
    }
    if (pendingChanges > 0) {
      actionQueue.push({
        id: 'change',
        kind: 'info',
        label: '미처리 변경요청',
        count: pendingChanges,
        unit: '건',
        menuId: 'admin-request-edit',
      });
    }

    // ── 7.5. 수주 트렌드 & 품목 모멘텀 인텔리전스 (실데이터 기반) ──
    const recentBonOrders = await prisma.salesOrder.findMany({
      where: {
        status: { not: '취소' },
        uploadMethod: { contains: '본발주' },
      },
      include: {
        details: {
          select: {
            totalQty: true,
            orderQty1: true,
            orderQty2: true,
            amount: true,
            product: { select: { productCode: true, name: true, category: true, kind: true } },
          },
        },
      },
      orderBy: { orderDate: 'desc' },
      take: 35,
    });

    const dateMap = new Map<string, typeof recentBonOrders>();
    for (const o of recentBonOrders) {
      if (!dateMap.has(o.orderDate)) dateMap.set(o.orderDate, []);
      dateMap.get(o.orderDate)!.push(o);
    }

    const allDates = Array.from(dateMap.keys()).sort();
    const baseDate = allDates[allDates.length - 1] || today;
    const last14Dates = allDates.slice(-14);
    const last7Dates = allDates.slice(-7);
    const prev7Dates = allDates.slice(-14, -7);

    const prodMap = new Map<
      string,
      { code: string; name: string; category: string; daily: Record<string, number>; s1: number; s2: number }
    >();
    let totShift1 = 0;
    let totShift2 = 0;

    for (const d of last14Dates) {
      const ords = dateMap.get(d) || [];
      for (const o of ords) {
        for (const dt of o.details) {
          const code = dt.product?.productCode || 'UNKNOWN';
          const name = dt.product?.name || '알 수 없음';
          const cat = dt.product?.kind || dt.product?.category || '완성품';
          if (!prodMap.has(code)) {
            prodMap.set(code, { code, name, category: cat, daily: {}, s1: 0, s2: 0 });
          }
          const p = prodMap.get(code)!;
          p.daily[d] = (p.daily[d] || 0) + (dt.totalQty || 0);
          if (last7Dates.includes(d)) {
            p.s1 += dt.orderQty1 || 0;
            p.s2 += dt.orderQty2 || 0;
            totShift1 += dt.orderQty1 || 0;
            totShift2 += dt.orderQty2 || 0;
          }
        }
      }
    }

    const trendItems: DemandTrendItem[] = [];
    for (const p of prodMap.values()) {
      const sumLast7 = last7Dates.reduce((s, d) => s + (p.daily[d] || 0), 0);
      const sumPrev7 = prev7Dates.reduce((s, d) => s + (p.daily[d] || 0), 0);
      const diff = sumLast7 - sumPrev7;
      const pct = sumPrev7 > 0 ? (diff / sumPrev7) * 100 : (sumLast7 > 0 ? 100 : 0);
      const spark14 = last14Dates.map((d) => p.daily[d] || 0);

      trendItems.push({
        code: p.code,
        name: p.name,
        category: p.category,
        avgDailyQty: Math.round(sumLast7 / Math.max(1, last7Dates.length)),
        sumLast7,
        sumPrev7,
        pct: Math.round(pct * 10) / 10,
        spark14,
        recommendation: '모니터링',
      });
    }

    const surge: DemandTrendItem[] = trendItems
      .filter((it) => it.sumPrev7 >= 50 || it.sumLast7 >= 100)
      .sort((a, b) => b.pct - a.pct)
      .slice(0, 5)
      .map((it) => ({ ...it, recommendation: '자재 안전확보' }));

    const drop: DemandTrendItem[] = trendItems
      .filter((it) => it.sumPrev7 >= 50)
      .sort((a, b) => a.pct - b.pct)
      .slice(0, 5)
      .map((it) => ({ ...it, recommendation: '포장재 발주동결' }));

    const volume: DemandTrendItem[] = [...trendItems]
      .sort((a, b) => b.sumLast7 - a.sumLast7)
      .slice(0, 5)
      .map((it) => ({ ...it, recommendation: '안정 연속생산' }));

    const totShift = totShift1 + totShift2;
    const shiftRatio = {
      shift1Pct: totShift > 0 ? Math.round((totShift1 / totShift) * 1000) / 10 : 50,
      shift2Pct: totShift > 0 ? Math.round((totShift2 / totShift) * 1000) / 10 : 50,
    };

    const demandTrend: DemandTrendStats = {
      surge,
      drop,
      volume,
      shiftRatio,
      baseDate,
      dates14: last14Dates,
    };

    // ── 8. 알림 문구 (실데이터) ────────────────────────────
    const notifications: string[] = [];
    if (expiryUrgentCount > 0) notifications.push(`유통기한 D-3 이내 ${expiryUrgentCount}건 — FEFO 선출고 필요`);
    if (safetyShortageCount > 0) notifications.push(`안전재고 미달 ${safetyShortageCount}품목 — 발주 검토`);
    if (shortageCount > 0) notifications.push(`자재 소요 부족 ${shortageCount}건 — 발주 검토`);
    if (undeliveredOrders.length > 0) notifications.push(`미출 ${undeliveredOrders.length}건 — 출하 처리 필요`);
    if (notifications.length === 0) notifications.push('조치가 필요한 항목이 없습니다.');

    const data: DashboardStats = {
      sales,
      purchase,
      production,
      undelivered,
      notifications,
      hasData: {
        sales: salesRows.length > 0,
        purchase: purchaseRows.length > 0,
        production: prodRows.length > 0,
        undelivered: undeliveredOrders.length > 0,
      },
      kpiSummary: {
        totalProducts: 0,
        totalPartners: 0,
        totalInventoryItems: warehouseRows.length,
        salesTotalMonth: Math.round(
          salesRows.reduce((s, o) => s + (o.amount || 0), 0) / 10000
        ),
        shortageCount,
        todaySalesAmount,
        yesterdaySalesAmount,
        todayOrderQty,
        deliveryRate,
        deliveryDoneCount,
        deliveryTotalCount,
        productionRate: prodPct,
        expiryUrgentCount,
        safetyShortageCount,
        todayPurchaseItemCount,
        todayPurchaseAmount: Math.round(todayPurchaseAmount),
        todayPurchasePartnerCount,
        expectedPurchaseItemCount,
        expectedPurchaseAmount: Math.round(expectedPurchaseAmount),
        expectedPurchasePartnerCount,
        expectedPurchaseStockDate,
        todayReceivingTotal,
        todayReceivingDone,
        todayReceivingAmount: Math.round(todayReceivingAmount),
        todayReceivingPending,
      },
      pipeline: {
        orderQty: todayOrderQty,
        prodDone,
        prodTarget,
        prodPct,
        undeliveredCount: undeliveredOrders.length,
        cutoffAt: nextCutoff(),
      },
      productionWork: {
        doneLines,
        activeLines,
        waitingLines,
        defectRate,
        lines: productionLines.slice(0, 8),
      },
      actionQueue,
      fefoTop,
      stockDaysTop,
      warehouseStock,
      warehouseStockTotal,
      orderCutoffSlots: Array.from(cutoffBucketMap.values()).filter(
        (b) => b.pendingCount > 0 || b.doneCount > 0
      ),
      spark,
      demandTrend,
      fetchedAt: new Date().toISOString(),
    };

    return data;
}

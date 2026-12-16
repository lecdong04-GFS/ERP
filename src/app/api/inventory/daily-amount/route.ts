import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { requireSession } from '@/lib/apiAuth';
import { normName } from '@/lib/gfs/norm';
import { isTerminalProductStatus } from '@/lib/gfs/productStatus';
import { dedupSalesOrders, pickLatestValidPrice } from '@/lib/gfs/bomMatch';
import { parseMonthStr } from '@/lib/gfs/monthlyClosingService';

export const dynamic = 'force-dynamic';

export interface DailyStockDeltaItem {
  productName: string;
  warehouse: string;
  prevAmount: number;
  currAmount: number;
  delta: number;
}

export interface DailyStockDayRow {
  date: string;
  isLive?: boolean;
  itemCount: number;
  totalAmount: number;
  dailyChange: number | null;
  rawAmount: number;
  subAmount: number;
  normalAmount: number;
  unusedAmount: number;
  purchaseAmount: number;
  salesAmount: number;
  stockToSalesRatio: number | null;
  warehouses: Record<string, number>;
  topIncreases: DailyStockDeltaItem[];
  topDecreases: DailyStockDeltaItem[];
}

export interface DailyStockAmountResponse {
  month: string;
  year: number;
  monthNum: number;
  prevMonthDate: string | null;
  prevMonthClosingAmount: number;
  kpi: {
    latestDate: string | null;
    latestTotal: number;
    latestNormal: number;
    latestUnused: number;
    avgStockAmount: number;
    avgDailySales: number;
    turnoverDays: number | null;
    monthNetChange: number | null;
    peakDay: { date: string; amount: number } | null;
    lowDay: { date: string; amount: number } | null;
    totalMonthPurchase: number;
    totalMonthSales: number;
  };
  days: DailyStockDayRow[];
}

function isUnusedItem(status?: string | null, remark?: string | null, expiryDate?: string | null): boolean {
  const s = String(status || '').trim();
  if (s === '불용' || s === '발주제외' || isTerminalProductStatus(s)) return true;
  const combined = `${remark || ''} ${expiryDate || ''}`;
  return /불용|단산|삭제|폐기예정/.test(combined);
}

// GET /api/inventory/daily-amount?month=YYYY-MM
export async function GET(req: NextRequest) {
  const auth = await requireSession();
  if (auth.error) return auth.error;

  try {
    const { searchParams } = new URL(req.url);
    const m = parseMonthStr(searchParams.get('month'));

    const [
      prevSnapDateRow,
      monthSnapRows,
      monthSalesOrders,
      monthReceivings,
      allProducts,
    ] = await Promise.all([
      prisma.inventorySnapshot.findFirst({
        where: { snapshotDate: { lt: m.startDate } },
        orderBy: { snapshotDate: 'desc' },
        select: { snapshotDate: true },
      }),
      prisma.inventorySnapshot.findMany({
        where: { snapshotDate: { gte: m.startDate, lte: m.endDate } },
        select: {
          snapshotDate: true,
          productId: true,
          productCode: true,
          productName: true,
          warehouse: true,
          currentQty: true,
          unitPrice: true,
          stockAmount: true,
          expiryDate: true,
          remark: true,
        },
      }),
      prisma.salesOrder.findMany({
        where: { orderDate: { gte: m.startDate, lte: m.endDate } },
        select: {
          id: true,
          orderDate: true,
          remark: true,
          totalQty: true,
          totalAmount: true,
          details: { select: { amount: true } },
        },
      }),
      prisma.receiving.findMany({
        where: {
          receivingDate: { gte: m.startDate, lte: m.endDate },
          status: { not: '취소' },
        },
        select: { receivingDate: true, totalAmount: true },
      }),
      prisma.product.findMany({
        select: {
          id: true,
          productCode: true,
          name: true,
          warehouse: true,
          status: true,
          remark: true,
          prices: { select: { id: true, effectiveDate: true, purchasePrice: true, deliveryPrice: true } },
        },
      }),
    ]);

    const prevMonthDate = prevSnapDateRow?.snapshotDate || null;
    const prevSnapRows = prevMonthDate
      ? await prisma.inventorySnapshot.findMany({
          where: { snapshotDate: prevMonthDate },
          select: {
            productId: true,
            productCode: true,
            productName: true,
            warehouse: true,
            currentQty: true,
            unitPrice: true,
            stockAmount: true,
          },
        })
      : [];

    // Product index
    const prodById = new Map<number, (typeof allProducts)[number] & { resolvedPrice: number }>();
    const prodByCode = new Map<string, (typeof allProducts)[number] & { resolvedPrice: number }>();
    const prodByNorm = new Map<string, (typeof allProducts)[number] & { resolvedPrice: number }>();
    for (const p of allProducts) {
      const latestP = pickLatestValidPrice(p.prices);
      const resolvedPrice = Math.max(
        Number(latestP?.purchasePrice ?? 0),
        Number(latestP?.deliveryPrice ?? 0),
      );
      const ep = { ...p, resolvedPrice };
      prodById.set(p.id, ep);
      if (p.productCode) prodByCode.set(p.productCode.trim(), ep);
      const nk = normName(p.name);
      if (nk && !prodByNorm.has(nk)) prodByNorm.set(nk, ep);
    }

    // Daily sales map (deduped)
    const ordersByDate = new Map<string, typeof monthSalesOrders>();
    for (const o of monthSalesOrders) {
      const list = ordersByDate.get(o.orderDate) || [];
      list.push(o);
      ordersByDate.set(o.orderDate, list);
    }
    const salesByDate = new Map<string, number>();
    let totalMonthSales = 0;
    for (const [dt, list] of ordersByDate.entries()) {
      const deduped = dedupSalesOrders(list);
      let amt = 0;
      for (const o of deduped) {
        amt += Number(o.totalAmount) || o.details.reduce((s, d) => s + (Number(d.amount) || 0), 0);
      }
      const rounded = Math.round(amt);
      salesByDate.set(dt, rounded);
      totalMonthSales += rounded;
    }

    // Daily receiving (purchase) map
    const purchaseByDate = new Map<string, number>();
    let totalMonthPurchase = 0;
    for (const r of monthReceivings) {
      const amt = Math.round(Number(r.totalAmount) || 0);
      purchaseByDate.set(r.receivingDate, (purchaseByDate.get(r.receivingDate) || 0) + amt);
      totalMonthPurchase += amt;
    }

    // Previous month closing item map (for day-1 delta)
    let prevMonthClosingAmount = 0;
    let prevItemAmounts = new Map<string, { productName: string; warehouse: string; amount: number }>();
    for (const r of prevSnapRows) {
      const p =
        (r.productId ? prodById.get(r.productId) : undefined) ||
        (r.productCode ? prodByCode.get(r.productCode.trim()) : undefined) ||
        prodByNorm.get(normName(r.productName));
      const unitPrice = Number(r.unitPrice) > 0 ? Number(r.unitPrice) : p?.resolvedPrice || 0;
      const amt = Math.round(
        Number(r.stockAmount) > 0 ? Number(r.stockAmount) : (Number(r.currentQty) || 0) * unitPrice,
      );
      if (amt <= 0) continue;
      prevMonthClosingAmount += amt;
      const wh = r.warehouse || p?.warehouse || '기타';
      const name = r.productName || p?.name || '';
      const key = `${wh}|${normName(name)}`;
      const ex = prevItemAmounts.get(key);
      if (ex) ex.amount += amt;
      else prevItemAmounts.set(key, { productName: name, warehouse: wh, amount: amt });
    }

    // Group month snapshots by date
    const snapsByDate = new Map<string, typeof monthSnapRows>();
    for (const r of monthSnapRows) {
      const list = snapsByDate.get(r.snapshotDate) || [];
      list.push(r);
      snapsByDate.set(r.snapshotDate, list);
    }

    const sortedDates = Array.from(snapsByDate.keys()).sort((a, b) => a.localeCompare(b));
    const days: DailyStockDayRow[] = [];
    let runningPrevTotal: number | null = prevMonthDate ? prevMonthClosingAmount : null;

    const buildDayRow = (
      date: string,
      entries: Array<{
        productName: string;
        warehouse: string;
        amount: number;
        unused: boolean;
      }>,
      isLive = false,
    ): DailyStockDayRow => {
      let totalAmount = 0;
      let rawAmount = 0;
      let subAmount = 0;
      let normalAmount = 0;
      let unusedAmount = 0;
      const warehouses: Record<string, number> = {
        부자재: 0,
        냉장1: 0,
        냉장2: 0,
        냉동: 0,
        상온: 0,
      };
      const currItemAmounts = new Map<string, { productName: string; warehouse: string; amount: number }>();

      for (const e of entries) {
        if (e.amount <= 0) continue;
        totalAmount += e.amount;
        const isSub = e.warehouse === '부자재';
        if (isSub) subAmount += e.amount;
        else rawAmount += e.amount;
        if (e.unused) unusedAmount += e.amount;
        else normalAmount += e.amount;

        warehouses[e.warehouse] = (warehouses[e.warehouse] || 0) + e.amount;

        const key = `${e.warehouse}|${normName(e.productName)}`;
        const ex = currItemAmounts.get(key);
        if (ex) ex.amount += e.amount;
        else currItemAmounts.set(key, { productName: e.productName, warehouse: e.warehouse, amount: e.amount });
      }

      // Compute TOP 5 increases & decreases vs previous snapshot
      const deltas: DailyStockDeltaItem[] = [];
      if (prevItemAmounts.size > 0) {
        const allKeys = new Set([...prevItemAmounts.keys(), ...currItemAmounts.keys()]);
        for (const k of allKeys) {
          const prev = prevItemAmounts.get(k);
          const curr = currItemAmounts.get(k);
          const prevAmt = prev?.amount || 0;
          const currAmt = curr?.amount || 0;
          const delta = currAmt - prevAmt;
          if (Math.abs(delta) >= 1000) {
            deltas.push({
              productName: curr?.productName || prev?.productName || '',
              warehouse: curr?.warehouse || prev?.warehouse || '',
              prevAmount: prevAmt,
              currAmount: currAmt,
              delta,
            });
          }
        }
      }

      const topIncreases = deltas
        .filter((d) => d.delta > 0)
        .sort((a, b) => b.delta - a.delta)
        .slice(0, 5);
      const topDecreases = deltas
        .filter((d) => d.delta < 0)
        .sort((a, b) => a.delta - b.delta)
        .slice(0, 5);

      const dailyChange = runningPrevTotal !== null ? totalAmount - runningPrevTotal : null;
      const salesAmount = salesByDate.get(date) || 0;
      const purchaseAmount = purchaseByDate.get(date) || 0;
      const stockToSalesRatio = salesAmount > 0 ? totalAmount / salesAmount : null;

      runningPrevTotal = totalAmount;
      prevItemAmounts = currItemAmounts;

      return {
        date,
        isLive,
        itemCount: currItemAmounts.size,
        totalAmount,
        dailyChange,
        rawAmount,
        subAmount,
        normalAmount,
        unusedAmount,
        purchaseAmount,
        salesAmount,
        stockToSalesRatio,
        warehouses,
        topIncreases,
        topDecreases,
      };
    };

    for (const dt of sortedDates) {
      const list = snapsByDate.get(dt) || [];
      const entries = list.map((r) => {
        const p =
          (r.productId ? prodById.get(r.productId) : undefined) ||
          (r.productCode ? prodByCode.get(r.productCode.trim()) : undefined) ||
          prodByNorm.get(normName(r.productName));
        const unitPrice = Number(r.unitPrice) > 0 ? Number(r.unitPrice) : p?.resolvedPrice || 0;
        const amount = Math.round(
          Number(r.stockAmount) > 0 ? Number(r.stockAmount) : (Number(r.currentQty) || 0) * unitPrice,
        );
        return {
          productName: r.productName || p?.name || '',
          warehouse: r.warehouse || p?.warehouse || '기타',
          amount,
          unused: isUnusedItem(p?.status, r.remark || p?.remark, r.expiryDate),
        };
      });
      days.push(buildDayRow(dt, entries, false));
    }

    // If current month, also append live Inventory row if today has no snapshot yet
    const nowKst = new Date(Date.now() + 9 * 60 * 60 * 1000);
    const todayStr = nowKst.toISOString().slice(0, 10);
    const todayMonth = todayStr.slice(0, 7);
    if (m.month === todayMonth && !snapsByDate.has(todayStr)) {
      const liveRows = await prisma.inventory.findMany({
        where: { currentQty: { gt: 0 } },
        select: { productId: true, warehouse: true, currentQty: true, expiryDate: true, remark: true },
      });
      if (liveRows.length > 0) {
        const entries = liveRows
          .map((inv) => {
            const p = inv.productId ? prodById.get(inv.productId) : undefined;
            if (!p) return null;
            const amount = Math.round((Number(inv.currentQty) || 0) * (p.resolvedPrice || 0));
            return {
              productName: p.name,
              warehouse: inv.warehouse || p.warehouse || '기타',
              amount,
              unused: isUnusedItem(p.status, inv.remark || p.remark, inv.expiryDate),
            };
          })
          .filter((x): x is NonNullable<typeof x> => !!x && x.amount > 0);
        if (entries.length > 0) {
          days.push(buildDayRow(todayStr, entries, true));
        }
      }
    }

    // KPI aggregation
    const latest = days.length > 0 ? days[days.length - 1] : null;
    const avgStockAmount =
      days.length > 0 ? Math.round(days.reduce((s, d) => s + d.totalAmount, 0) / days.length) : 0;
    const activeSalesDays = Array.from(salesByDate.values()).filter((v) => v > 0);
    const avgDailySales =
      activeSalesDays.length > 0
        ? Math.round(activeSalesDays.reduce((s, v) => s + v, 0) / activeSalesDays.length)
        : 0;
    const turnoverDays =
      avgDailySales > 0 ? Math.round((avgStockAmount / avgDailySales) * 10) / 10 : null;
    const monthNetChange =
      latest && prevMonthDate
        ? latest.totalAmount - prevMonthClosingAmount
        : days.length >= 2
          ? days[days.length - 1].totalAmount - days[0].totalAmount
          : null;

    let peakDay: { date: string; amount: number } | null = null;
    let lowDay: { date: string; amount: number } | null = null;
    for (const d of days) {
      if (!peakDay || d.totalAmount > peakDay.amount) peakDay = { date: d.date, amount: d.totalAmount };
      if (!lowDay || d.totalAmount < lowDay.amount) lowDay = { date: d.date, amount: d.totalAmount };
    }

    const payload: DailyStockAmountResponse = {
      month: m.month,
      year: m.year,
      monthNum: m.monthNum,
      prevMonthDate,
      prevMonthClosingAmount,
      kpi: {
        latestDate: latest?.date || null,
        latestTotal: latest?.totalAmount || 0,
        latestNormal: latest?.normalAmount || 0,
        latestUnused: latest?.unusedAmount || 0,
        avgStockAmount,
        avgDailySales,
        turnoverDays,
        monthNetChange,
        peakDay,
        lowDay,
        totalMonthPurchase,
        totalMonthSales,
      },
      days,
    };

    return NextResponse.json({ success: true, data: payload });
  } catch (err: any) {
    console.error('[GET /api/inventory/daily-amount] error:', err);
    return NextResponse.json(
      { success: false, error: err?.message || '일별 재고금액 조회 중 오류가 발생했습니다.' },
      { status: 500 },
    );
  }
}

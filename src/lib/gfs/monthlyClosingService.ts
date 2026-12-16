import prisma from '@/lib/prisma';
import { normName } from '@/lib/gfs/norm';
import { isTerminalProductStatus } from '@/lib/gfs/productStatus';
import {
  dedupSalesOrders,
  matchBomHeader,
  isDummyBomDetail,
  calcDailyUsageFromParams,
  pickLatestValidPrice,
} from '@/lib/gfs/bomMatch';

export interface MonthlyClosingOverrides {
  reportDate?: string;
  salesAmount?: number | null;
  purchaseAmount?: number | null;
  prevClosingTotal?: number | null;
  normalRawMaterial?: number | null;
  unusedRawMaterial?: number | null;
  normalSubMaterial?: number | null;
  unusedSubMaterial?: number | null;
  discardAmount?: number | null;
  nextMonthShift2Amount?: number | null;
  memo?: string;
  updatedBy?: string;
  updatedAt?: string;
}

export interface MonthlyClosingNumbers {
  salesAmount: number;
  purchaseAmount: number;
  prevClosingTotal: number;
  normalRawMaterial: number;
  unusedRawMaterial: number;
  normalSubMaterial: number;
  unusedSubMaterial: number;
  discardAmount: number;
  nextMonthShift2Amount: number;
}

export interface MonthlyClosingWarehouseSummary {
  warehouse: string;
  group: '부자재' | '원재료';
  normalCount: number;
  normalAmount: number;
  unusedCount: number;
  unusedAmount: number;
  totalAmount: number;
}

export interface MonthlyClosingInventoryItem {
  warehouse: string;
  group: '부자재' | '원재료';
  status: '정상' | '불용';
  supplier: string;
  productName: string;
  qty: number;
  unitPrice: number;
  amount: number;
  expiryDate: string;
}

export interface MonthlyClosingShift2Item {
  warehouse: string;
  supplier: string;
  productName: string;
  bags: number;
  unitPrice: number;
  amount: number;
  parents: string[];
}

export interface MonthlyClosingReportData {
  month: string; // YYYY-MM
  year: number;
  monthNum: number;
  prevMonth: string; // YYYY-MM
  nextMonthFirstDay: string; // YYYY-MM-01
  reportDate: string; // YYYY. M. D
  prevSnapshotDate: string | null;
  closingSnapshotDate: string | null;
  closingSource: 'snapshot' | 'live';
  shift2OrderDate: string | null;
  shift2OrderQty: number;
  auto: MonthlyClosingNumbers;
  overrides: MonthlyClosingOverrides;
  effective: MonthlyClosingNumbers;
  derived: {
    normalTotal: number;
    unusedTotal: number;
    closingTotal: number;
    rawMaterialTotal: number;
    subMaterialTotal: number;
    purchaseRate: number; // 매입/매출
    closingToSalesRate: number; // 기말재고/매출
    closingToPurchaseRate: number; // 기말재고/매입
    normalRatio: number; // 정상/기말총액
    unusedRatio: number; // 불용/기말총액
    rawUnusedRatio: number; // 불용원자재/원재료소계
    subUnusedRatio: number; // 불용부자재/부자재소계
    discardToPurchaseRate: number;
    discardToSalesRate: number;
    usageAmount: number; // 전월기말 + 당월매입 - 당월기말 + 익월1일 2편
    usageRate: number; // 사용액 / 당월매출
  };
  warehouseBreakdown: MonthlyClosingWarehouseSummary[];
  inventoryItems: MonthlyClosingInventoryItem[];
  shift2Items: MonthlyClosingShift2Item[];
}

const MONTH_RE = /^\d{4}-\d{2}$/;

export function parseMonthStr(raw?: string | null): {
  month: string;
  year: number;
  monthNum: number;
  startDate: string;
  endDate: string;
  prevMonth: string;
  prevStartDate: string;
  prevEndDate: string;
  nextMonthFirstDay: string;
} {
  const nowKst = new Date(Date.now() + 9 * 60 * 60 * 1000);
  const fallbackMonth = `${nowKst.getUTCFullYear()}-${String(nowKst.getUTCMonth() + 1).padStart(2, '0')}`;
  const month = raw && MONTH_RE.test(raw.trim()) ? raw.trim() : fallbackMonth;
  const [yStr, mStr] = month.split('-');
  const year = Number(yStr);
  const monthNum = Number(mStr);

  const lastDay = new Date(Date.UTC(year, monthNum, 0)).getUTCDate();
  const startDate = `${year}-${String(monthNum).padStart(2, '0')}-01`;
  const endDate = `${year}-${String(monthNum).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;

  const prevDateObj = new Date(Date.UTC(year, monthNum - 2, 1));
  const prevY = prevDateObj.getUTCFullYear();
  const prevM = prevDateObj.getUTCMonth() + 1;
  const prevLastDay = new Date(Date.UTC(prevY, prevM, 0)).getUTCDate();
  const prevMonth = `${prevY}-${String(prevM).padStart(2, '0')}`;
  const prevStartDate = `${prevMonth}-01`;
  const prevEndDate = `${prevMonth}-${String(prevLastDay).padStart(2, '0')}`;

  const nextDateObj = new Date(Date.UTC(year, monthNum, 1));
  const nextMonthFirstDay = `${nextDateObj.getUTCFullYear()}-${String(nextDateObj.getUTCMonth() + 1).padStart(2, '0')}-01`;

  return {
    month,
    year,
    monthNum,
    startDate,
    endDate,
    prevMonth,
    prevStartDate,
    prevEndDate,
    nextMonthFirstDay,
  };
}

function isUnusedItem(status?: string | null, remark?: string | null, expiryDate?: string | null): boolean {
  const s = String(status || '').trim();
  if (s === '불용' || s === '발주제외' || isTerminalProductStatus(s)) return true;
  const combined = `${remark || ''} ${expiryDate || ''}`;
  return /불용|단산|삭제|폐기예정/.test(combined);
}

function cleanMenuDisplay(name: string): string {
  return String(name || '')
    .replace(/^\(주문\)\s*/g, '')
    .replace(/\s*[12]편$/g, '')
    .replace(/[12]$/g, '')
    .trim();
}

function parseBagWeightGrams(name: string, spec: string): number {
  const src = `${name || ''} ${spec || ''}`;
  const mKg = src.match(/(\d+(?:\.\d+)?)\s*(?:kg|l)\b/i);
  if (mKg) {
    const v = Number(mKg[1]);
    if (v > 0 && v <= 50) return v * 1000;
  }
  const mG = src.match(/(\d+(?:\.\d+)?)\s*(?:g|ml)\b/i);
  if (mG) {
    const v = Number(mG[1]);
    if (v > 0) return v;
  }
  return 0;
}

export function computeDerived(n: MonthlyClosingNumbers): MonthlyClosingReportData['derived'] {
  const normalTotal = Math.round(n.normalRawMaterial + n.normalSubMaterial);
  const unusedTotal = Math.round(n.unusedRawMaterial + n.unusedSubMaterial);
  const closingTotal = Math.round(normalTotal + unusedTotal);
  const rawMaterialTotal = Math.round(n.normalRawMaterial + n.unusedRawMaterial);
  const subMaterialTotal = Math.round(n.normalSubMaterial + n.unusedSubMaterial);
  const purchaseRate = n.salesAmount > 0 ? n.purchaseAmount / n.salesAmount : 0;
  const closingToSalesRate = n.salesAmount > 0 ? closingTotal / n.salesAmount : 0;
  const closingToPurchaseRate = n.purchaseAmount > 0 ? closingTotal / n.purchaseAmount : 0;
  const normalRatio = closingTotal > 0 ? normalTotal / closingTotal : 0;
  const unusedRatio = closingTotal > 0 ? unusedTotal / closingTotal : 0;
  const rawUnusedRatio = rawMaterialTotal > 0 ? n.unusedRawMaterial / rawMaterialTotal : 0;
  const subUnusedRatio = subMaterialTotal > 0 ? n.unusedSubMaterial / subMaterialTotal : 0;
  const discardToPurchaseRate = n.purchaseAmount > 0 ? n.discardAmount / n.purchaseAmount : 0;
  const discardToSalesRate = n.salesAmount > 0 ? n.discardAmount / n.salesAmount : 0;
  // 회사 공식: (전월 기말재고 + 당월 총매입 - 당월 기말재고 + 익월 1일 2편 사용 원부재료 가액) / 당월 총 매출금액
  const usageAmount = Math.round(
    n.prevClosingTotal + n.purchaseAmount - closingTotal + n.nextMonthShift2Amount,
  );
  const usageRate = n.salesAmount > 0 ? usageAmount / n.salesAmount : 0;

  return {
    normalTotal,
    unusedTotal,
    closingTotal,
    rawMaterialTotal,
    subMaterialTotal,
    purchaseRate,
    closingToSalesRate,
    closingToPurchaseRate,
    normalRatio,
    unusedRatio,
    rawUnusedRatio,
    subUnusedRatio,
    discardToPurchaseRate,
    discardToSalesRate,
    usageAmount,
    usageRate,
  };
}

export async function getMonthlyClosingReport(rawMonth?: string | null): Promise<MonthlyClosingReportData> {
  const m = parseMonthStr(rawMonth);
  const snapshotKey = `monthly_closing:${m.month}`;

  // 1. 병렬 기초 데이터 조회
  const [
    monthSalesOrders,
    monthReceivings,
    monthDiscards,
    prevSnapDateRow,
    currSnapDateRow,
    allProducts,
    reprRows,
    bomHeaders,
    savedOverrideRow,
  ] = await Promise.all([
    prisma.salesOrder.findMany({
      where: { orderDate: { gte: m.startDate, lte: m.endDate } },
      select: {
        id: true,
        orderDate: true,
        remark: true,
        totalQty: true,
        totalAmount: true,
        details: {
          select: {
            productId: true,
            orderQty1: true,
            orderQty2: true,
            totalQty: true,
            amount: true,
            product: { select: { name: true } },
          },
        },
      },
      orderBy: { orderDate: 'asc' },
    }),
    prisma.receiving.findMany({
      where: {
        receivingDate: { gte: m.startDate, lte: m.endDate },
        status: { not: '취소' },
      },
      select: { id: true, totalAmount: true },
    }),
    prisma.discardRecord.findMany({
      where: { discardDate: { gte: m.startDate, lte: m.endDate } },
      select: { productCode: true, productName: true, discardQty: true },
    }),
    prisma.inventorySnapshot.findFirst({
      where: { snapshotDate: { gte: m.prevStartDate, lte: m.prevEndDate } },
      orderBy: { snapshotDate: 'desc' },
      select: { snapshotDate: true },
    }),
    prisma.inventorySnapshot.findFirst({
      where: { snapshotDate: { gte: m.startDate, lte: m.endDate } },
      orderBy: { snapshotDate: 'desc' },
      select: { snapshotDate: true },
    }),
    prisma.product.findMany({
      select: {
        id: true,
        productCode: true,
        name: true,
        spec: true,
        warehouse: true,
        status: true,
        remark: true,
        bomDivisor: true,
        bomMultiplier: true,
        bomRoundDigits: true,
        partner: { select: { name: true } },
        prices: {
          select: { id: true, effectiveDate: true, purchasePrice: true, deliveryPrice: true },
        },
      },
    }),
    prisma.reprProduct.findMany({ select: { orderProductId: true, reprProductId: true } }),
    prisma.bomHeader.findMany({
      where: { isUsed: true },
      select: {
        id: true,
        parentProductId: true,
        parentProduct: { select: { id: true, name: true } },
        details: {
          where: { unitQty: { gt: 0 } },
          select: {
            childProductId: true,
            unitQty: true,
            unit: true,
            yieldRate: true,
            orderBuffer: true,
            childProduct: {
              select: {
                id: true,
                name: true,
                spec: true,
                warehouse: true,
                bomDivisor: true,
                bomMultiplier: true,
                bomRoundDigits: true,
                partner: { select: { name: true } },
              },
            },
          },
        },
      },
    }),
    prisma.dashboardSnapshot.findUnique({
      where: { key: snapshotKey },
    }),
  ]);

  // 품목 마스터 인덱스
  const productById = new Map<number, (typeof allProducts)[number] & { resolvedPrice: number }>();
  const productByCode = new Map<string, (typeof allProducts)[number] & { resolvedPrice: number }>();
  const productByNorm = new Map<string, (typeof allProducts)[number] & { resolvedPrice: number }>();
  for (const p of allProducts) {
    const latestP = pickLatestValidPrice(p.prices);
    const resolvedPrice = Math.max(
      Number(latestP?.purchasePrice ?? 0),
      Number(latestP?.deliveryPrice ?? 0),
    );
    const ep = { ...p, resolvedPrice };
    productById.set(p.id, ep);
    if (p.productCode) productByCode.set(p.productCode.trim(), ep);
    const nk = normName(p.name);
    if (nk && !productByNorm.has(nk)) productByNorm.set(nk, ep);
  }

  // 2. 당월 매출 합계 (일자별 중복 전표 제거)
  const ordersByDate = new Map<string, typeof monthSalesOrders>();
  for (const o of monthSalesOrders) {
    const list = ordersByDate.get(o.orderDate) || [];
    list.push(o);
    ordersByDate.set(o.orderDate, list);
  }
  let salesAmount = 0;
  let lastOrderDateInMonth: string | null = null;
  let lastDayOrders: typeof monthSalesOrders = [];
  for (const [dt, list] of Array.from(ordersByDate.entries()).sort((a, b) => a[0].localeCompare(b[0]))) {
    const deduped = dedupSalesOrders(list);
    for (const o of deduped) {
      const amt = Number(o.totalAmount) || o.details.reduce((s, d) => s + (Number(d.amount) || 0), 0);
      salesAmount += amt;
    }
    lastOrderDateInMonth = dt;
    lastDayOrders = deduped;
  }
  salesAmount = Math.round(salesAmount);

  // 3. 당월 매입 총액
  const purchaseAmount = Math.round(
    monthReceivings.reduce((s, r) => s + (Number(r.totalAmount) || 0), 0),
  );

  // 4. 당월 폐기물 총액
  let discardAmount = 0;
  for (const d of monthDiscards) {
    const p =
      (d.productCode ? productByCode.get(d.productCode.trim()) : undefined) ||
      productByNorm.get(normName(d.productName));
    const unitPrice = p?.resolvedPrice || 0;
    discardAmount += (Number(d.discardQty) || 0) * unitPrice;
  }
  discardAmount = Math.round(discardAmount);

  // 5. 전월 기말재고 & 당월 기말재고 조회
  const prevSnapshotDate = prevSnapDateRow?.snapshotDate || null;
  const closingSnapshotDate = currSnapDateRow?.snapshotDate || null;

  const [prevSnapRows, currSnapRows, liveInvRows] = await Promise.all([
    prevSnapshotDate
      ? prisma.inventorySnapshot.findMany({
          where: { snapshotDate: prevSnapshotDate },
          select: { currentQty: true, unitPrice: true, stockAmount: true, productId: true, productName: true },
        })
      : Promise.resolve([]),
    closingSnapshotDate
      ? prisma.inventorySnapshot.findMany({
          where: { snapshotDate: closingSnapshotDate },
          select: {
            productId: true,
            productCode: true,
            productName: true,
            warehouse: true,
            vendor: true,
            currentQty: true,
            unitPrice: true,
            stockAmount: true,
            expiryDate: true,
            remark: true,
          },
        })
      : Promise.resolve([]),
    !closingSnapshotDate
      ? prisma.inventory.findMany({
          where: { currentQty: { gt: 0 } },
          select: {
            productId: true,
            warehouse: true,
            currentQty: true,
            expiryDate: true,
            remark: true,
          },
        })
      : Promise.resolve([]),
  ]);

  let prevClosingTotal = 0;
  for (const r of prevSnapRows) {
    const amt =
      Number(r.stockAmount) > 0
        ? Number(r.stockAmount)
        : (Number(r.currentQty) || 0) * (Number(r.unitPrice) || 0);
    prevClosingTotal += amt;
  }
  prevClosingTotal = Math.round(prevClosingTotal);

  const whMap = new Map<string, MonthlyClosingWarehouseSummary>();
  const ensureWh = (whName: string): MonthlyClosingWarehouseSummary => {
    const normalizedWh = whName || '기타';
    const ex = whMap.get(normalizedWh);
    if (ex) return ex;
    const created: MonthlyClosingWarehouseSummary = {
      warehouse: normalizedWh,
      group: normalizedWh === '부자재' ? '부자재' : '원재료',
      normalCount: 0,
      normalAmount: 0,
      unusedCount: 0,
      unusedAmount: 0,
      totalAmount: 0,
    };
    whMap.set(normalizedWh, created);
    return created;
  };

  const inventoryItems: MonthlyClosingInventoryItem[] = [];
  let normalRawMaterial = 0;
  let unusedRawMaterial = 0;
  let normalSubMaterial = 0;
  let unusedSubMaterial = 0;

  if (closingSnapshotDate && currSnapRows.length > 0) {
    for (const r of currSnapRows) {
      const qty = Number(r.currentQty) || 0;
      const p =
        (r.productId ? productById.get(r.productId) : undefined) ||
        (r.productCode ? productByCode.get(r.productCode.trim()) : undefined) ||
        productByNorm.get(normName(r.productName));
      const unitPrice = Number(r.unitPrice) > 0 ? Number(r.unitPrice) : p?.resolvedPrice || 0;
      const amount = Math.round(
        Number(r.stockAmount) > 0 ? Number(r.stockAmount) : qty * unitPrice,
      );
      if (qty <= 0 && amount <= 0) continue;
      const wh = r.warehouse || p?.warehouse || '기타';
      const isSub = wh === '부자재';
      const unused = isUnusedItem(p?.status, r.remark || p?.remark, r.expiryDate);
      const summary = ensureWh(wh);
      if (unused) {
        summary.unusedCount += 1;
        summary.unusedAmount += amount;
        if (isSub) unusedSubMaterial += amount;
        else unusedRawMaterial += amount;
      } else {
        summary.normalCount += 1;
        summary.normalAmount += amount;
        if (isSub) normalSubMaterial += amount;
        else normalRawMaterial += amount;
      }
      summary.totalAmount += amount;
      inventoryItems.push({
        warehouse: wh,
        group: isSub ? '부자재' : '원재료',
        status: unused ? '불용' : '정상',
        supplier: r.vendor || p?.partner?.name || '',
        productName: r.productName || p?.name || '',
        qty: Math.round(qty * 10) / 10,
        unitPrice: Math.round(unitPrice),
        amount,
        expiryDate: r.expiryDate || '',
      });
    }
  } else {
    for (const inv of liveInvRows) {
      const qty = Number(inv.currentQty) || 0;
      if (qty <= 0) continue;
      const p = inv.productId ? productById.get(inv.productId) : undefined;
      if (!p) continue;
      const unitPrice = p.resolvedPrice || 0;
      const amount = Math.round(qty * unitPrice);
      const wh = inv.warehouse || p.warehouse || '기타';
      const isSub = wh === '부자재';
      const unused = isUnusedItem(p.status, inv.remark || p.remark, inv.expiryDate);
      const summary = ensureWh(wh);
      if (unused) {
        summary.unusedCount += 1;
        summary.unusedAmount += amount;
        if (isSub) unusedSubMaterial += amount;
        else unusedRawMaterial += amount;
      } else {
        summary.normalCount += 1;
        summary.normalAmount += amount;
        if (isSub) normalSubMaterial += amount;
        else normalRawMaterial += amount;
      }
      summary.totalAmount += amount;
      inventoryItems.push({
        warehouse: wh,
        group: isSub ? '부자재' : '원재료',
        status: unused ? '불용' : '정상',
        supplier: p.partner?.name || '',
        productName: p.name,
        qty: Math.round(qty * 10) / 10,
        unitPrice: Math.round(unitPrice),
        amount,
        expiryDate: inv.expiryDate || '',
      });
    }
  }

  // 6. 익월 1일 2편 사용 원부재료 가액 자동 산출 (당월 말일 수주 2편 orderQty2 × BOM × 봉단가)
  const reprMap = new Map<number, number>();
  for (const r of reprRows) reprMap.set(r.orderProductId, r.reprProductId);

  const shift2MenuDemand = new Map<string, { productId: number; name: string; qty: number }>();
  let shift2OrderQty = 0;
  for (const o of lastDayOrders) {
    for (const d of o.details) {
      const q2 = Number(d.orderQty2) || 0;
      if (q2 <= 0) continue;
      shift2OrderQty += q2;
      const disp = cleanMenuDisplay(d.product?.name || '');
      if (!disp) continue;
      const key = disp.replace(/\s+/g, '');
      const ex = shift2MenuDemand.get(key);
      if (ex) ex.qty += q2;
      else shift2MenuDemand.set(key, { productId: d.productId, name: disp, qty: q2 });
    }
  }

  const shift2MatMap = new Map<
    number,
    { warehouse: string; supplier: string; productName: string; bags: number; unitPrice: number; parents: Set<string> }
  >();
  for (const demand of shift2MenuDemand.values()) {
    const effPid = reprMap.get(demand.productId) || demand.productId;
    const header = matchBomHeader(demand.name, effPid, bomHeaders);
    if (!header) continue;
    for (const det of header.details) {
      if (isDummyBomDetail(det.unit, det.unitQty)) continue;
      const cp = det.childProduct;
      if (!cp) continue;
      const yieldFactor = det.yieldRate > 0 ? 100 / det.yieldRate : 1;
      const buf = det.orderBuffer > 0 ? det.orderBuffer : 1;
      let divisor = cp.bomDivisor > 0 ? cp.bomDivisor : 0;
      const uLower = (det.unit || '').trim().toLowerCase();
      if (divisor <= 0) {
        if (uLower === 'g' || uLower === 'ml' || uLower === '') {
          divisor = parseBagWeightGrams(cp.name, cp.spec || '') || 1000;
        } else if (uLower === 'kg' || uLower === 'l') {
          const bw = parseBagWeightGrams(cp.name, cp.spec || '');
          divisor = bw ? bw / 1000 : 1;
        } else {
          const mEa = cp.name.match(/(\d[\d,]*)\s*(?:ea|매|개|장)/i);
          divisor = mEa ? Number(mEa[1].replace(/,/g, '')) || 1 : 1;
        }
      }
      const dailyGrams = demand.qty * det.unitQty * yieldFactor;
      const bags = calcDailyUsageFromParams(
        dailyGrams,
        divisor,
        cp.bomMultiplier || 1,
        buf,
        cp.bomRoundDigits ?? 1,
      );
      if (bags <= 0) continue;

      const prod = productById.get(cp.id);
      const unitPrice = prod?.resolvedPrice || 0;
      const ex = shift2MatMap.get(cp.id);
      if (ex) {
        ex.bags = Math.round((ex.bags + bags) * 10) / 10;
        ex.parents.add(demand.name);
      } else {
        shift2MatMap.set(cp.id, {
          warehouse: cp.warehouse || '기타',
          supplier: cp.partner?.name || '',
          productName: cp.name,
          bags: Math.round(bags * 10) / 10,
          unitPrice: Math.round(unitPrice),
          parents: new Set([demand.name]),
        });
      }
    }
  }

  const shift2Items: MonthlyClosingShift2Item[] = Array.from(shift2MatMap.values())
    .map((x) => ({
      warehouse: x.warehouse,
      supplier: x.supplier,
      productName: x.productName,
      bags: x.bags,
      unitPrice: x.unitPrice,
      amount: Math.round(x.bags * x.unitPrice),
      parents: Array.from(x.parents),
    }))
    .sort((a, b) => b.amount - a.amount);

  const nextMonthShift2Amount = Math.round(
    shift2Items.reduce((s, x) => s + x.amount, 0),
  );

  const auto: MonthlyClosingNumbers = {
    salesAmount,
    purchaseAmount,
    prevClosingTotal,
    normalRawMaterial: Math.round(normalRawMaterial),
    unusedRawMaterial: Math.round(unusedRawMaterial),
    normalSubMaterial: Math.round(normalSubMaterial),
    unusedSubMaterial: Math.round(unusedSubMaterial),
    discardAmount,
    nextMonthShift2Amount,
  };

  const overrides: MonthlyClosingOverrides =
    savedOverrideRow && typeof savedOverrideRow.payload === 'object' && savedOverrideRow.payload !== null
      ? (savedOverrideRow.payload as MonthlyClosingOverrides)
      : {};

  const pickNum = (ov: number | null | undefined, autoVal: number): number =>
    typeof ov === 'number' && Number.isFinite(ov) ? Math.round(ov) : autoVal;

  const effective: MonthlyClosingNumbers = {
    salesAmount: pickNum(overrides.salesAmount, auto.salesAmount),
    purchaseAmount: pickNum(overrides.purchaseAmount, auto.purchaseAmount),
    prevClosingTotal: pickNum(overrides.prevClosingTotal, auto.prevClosingTotal),
    normalRawMaterial: pickNum(overrides.normalRawMaterial, auto.normalRawMaterial),
    unusedRawMaterial: pickNum(overrides.unusedRawMaterial, auto.unusedRawMaterial),
    normalSubMaterial: pickNum(overrides.normalSubMaterial, auto.normalSubMaterial),
    unusedSubMaterial: pickNum(overrides.unusedSubMaterial, auto.unusedSubMaterial),
    discardAmount: pickNum(overrides.discardAmount, auto.discardAmount),
    nextMonthShift2Amount: pickNum(overrides.nextMonthShift2Amount, auto.nextMonthShift2Amount),
  };

  const WH_ORDER = ['부자재', '냉장1', '냉장2', '냉동', '상온'];
  const warehouseBreakdown = Array.from(whMap.values()).sort((a, b) => {
    const ia = WH_ORDER.indexOf(a.warehouse);
    const ib = WH_ORDER.indexOf(b.warehouse);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });

  inventoryItems.sort((a, b) => {
    const ia = WH_ORDER.indexOf(a.warehouse);
    const ib = WH_ORDER.indexOf(b.warehouse);
    if (ia !== ib) return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    if (a.status !== b.status) return a.status === '정상' ? -1 : 1;
    return b.amount - a.amount;
  });

  const nowKst = new Date(Date.now() + 9 * 60 * 60 * 1000);
  const defaultReportDate = `${nowKst.getUTCFullYear()}. ${nowKst.getUTCMonth() + 1}. ${nowKst.getUTCDate()}.`;

  return {
    month: m.month,
    year: m.year,
    monthNum: m.monthNum,
    prevMonth: m.prevMonth,
    nextMonthFirstDay: m.nextMonthFirstDay,
    reportDate: overrides.reportDate || defaultReportDate,
    prevSnapshotDate,
    closingSnapshotDate,
    closingSource: closingSnapshotDate ? 'snapshot' : 'live',
    shift2OrderDate: lastOrderDateInMonth,
    shift2OrderQty: Math.round(shift2OrderQty),
    auto,
    overrides,
    effective,
    derived: computeDerived(effective),
    warehouseBreakdown,
    inventoryItems,
    shift2Items,
  };
}

export async function saveMonthlyClosingOverrides(
  rawMonth: string,
  overrides: MonthlyClosingOverrides,
  updatedBy: string,
): Promise<MonthlyClosingReportData> {
  const m = parseMonthStr(rawMonth);
  const key = `monthly_closing:${m.month}`;
  const payload: MonthlyClosingOverrides = {
    ...overrides,
    updatedBy,
    updatedAt: new Date().toISOString(),
  };
  await prisma.dashboardSnapshot.upsert({
    where: { key },
    create: {
      key,
      payload: payload as any,
      asOf: m.endDate,
    },
    update: {
      payload: payload as any,
      asOf: m.endDate,
    },
  });
  return getMonthlyClosingReport(m.month);
}

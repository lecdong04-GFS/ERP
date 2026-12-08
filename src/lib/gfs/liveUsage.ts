import prisma from '@/lib/prisma';
import { kstToday } from '@/lib/kst';
import { CANONICAL_DAILY_REPORTS } from '@/components/production/data/dailyProductionReportData';
import { normName } from '@/lib/gfs/canonical';
import { addDaysYmd, isExcludedFromOrder } from '@/lib/gfs/orderCalc';
import { isTerminalProductStatus } from '@/lib/gfs/productStatus';
import {
  normalizeForBom,
  menuKey,
  matchBomHeader,
  dedupSalesOrders,
  isDummyBomDetail,
  calcDailyUsageFromParams,
} from '@/lib/gfs/bomMatch';

export { normalizeForBom };

export interface LiveBomUsageMap {
  asOfDate: string;
  basisNote?: string;
  weekdayFactors?: number[];
  weekdaySampleNote?: string;
  byProductId: Map<number, number>;
  byProductCode: Map<string, number>;
  byNormName: Map<string, number>;
  rowCount: number;
  orderCount: number;
  menuCount: number;
}

/**
 * 당일 완제품 수주량 x BOM 레시피 전개 실시간 일사용량 산출 엔진
 * GFS 정본 엑셀 공식: ROUNDUP(SUMPRODUCT(완제품수주수량, 단위소요량 * orderBuffer) / bomDivisor, bomRoundDigits) * bomMultiplier
 * - 각 수주 메뉴(품목)는 ReprProduct → menuKey → matchBomHeader 우선순위로 **정확히 1개의 대표 BOM 헤더**에만 매칭 (중복 곱셈 차단)
 */
export async function getLiveBomUsageMap(targetDate?: string): Promise<LiveBomUsageMap> {
  const exclusionDate = targetDate || kstToday();

  const resolveLatestOrderDate = async (lteDate?: string) => {
    if (lteDate) {
      const prior = await prisma.salesOrder.findFirst({
        where: { orderDate: { lte: lteDate }, status: { not: '취소' } },
        orderBy: { orderDate: 'desc' },
        select: { orderDate: true },
      });
      if (prior?.orderDate) return prior.orderDate;
    }
    const latest = await prisma.salesOrder.findFirst({
      where: { status: { not: '취소' } },
      orderBy: { orderDate: 'desc' },
      select: { orderDate: true },
    });
    return latest?.orderDate || '';
  };

  interface MenuDemand {
    productId: number | null;
    name: string;
    code: string;
    qty: number;
  }

  const loadDemandForDate = async (d: string) => {
    const orders = await prisma.salesOrder.findMany({
      where: { orderDate: d, status: { not: '취소' } },
      include: {
        details: {
          include: { product: true },
        },
      },
    });

    const uniqueOrders = dedupSalesOrders(orders);
    const demandByKey = new Map<string, MenuDemand>();

    for (const o of uniqueOrders) {
      for (const det of o.details as any[]) {
        const pid = Number(det.productId) || null;
        const qty = Number(det.totalQty) || 0;
        if (qty <= 0) continue;
        const pName = det.product?.name || det.productName || '';
        const code = String(det.productCode || det.product?.productCode || '');
        const key = pid ? `PID:${pid}` : `NAME:${normalizeForBom(pName)}`;
        const cur = demandByKey.get(key) || { productId: pid, name: pName, code, qty: 0 };
        cur.qty += qty;
        demandByKey.set(key, cur);
      }
    }

    // 수주 전표 부재 시 생산일보 / 생산실적 폴백
    if (demandByKey.size === 0 && CANONICAL_DAILY_REPORTS[d]) {
      const canonical = CANONICAL_DAILY_REPORTS[d];
      for (const item of canonical.items) {
        if (item.totalQty > 0) {
          const key = `NAME:${normalizeForBom(item.productName)}`;
          const cur = demandByKey.get(key) || { productId: null, name: item.productName, code: '', qty: 0 };
          cur.qty += item.totalQty;
          demandByKey.set(key, cur);
        }
      }
    }

    if (demandByKey.size === 0) {
      const prodResults = await prisma.productionResult.findMany({
        where: { resultDate: d },
      });
      for (const pr of prodResults) {
        const qty = Number(pr.prodQty) || 0;
        if (qty > 0) {
          const key = pr.productId ? `PID:${pr.productId}` : `NAME:${normalizeForBom(pr.productName)}`;
          const cur = demandByKey.get(key) || {
            productId: pr.productId || null,
            name: pr.productName,
            code: pr.productCode || '',
            qty: 0,
          };
          cur.qty += qty;
          demandByKey.set(key, cur);
        }
      }
    }

    return { uniqueOrders, demandByKey };
  };

  // GFS 현장 발주 규칙:
  // - 금요일 발주 시: 금/토/일/월 평균을 맞추기 위해 이번 주 월요일(-4일) 생산량(수주) 기준으로 일사용량 산출
  // - 목요일 발주 시: 1주일 평균(100%)인 이번 주 수요일(-1일) 생산량(수주) 기준으로 일사용량 산출
  const refYmd = /^\d{4}-\d{2}-\d{2}$/.test(targetDate || '') ? targetDate! : exclusionDate;
  const refDowMon0 = /^\d{4}-\d{2}-\d{2}$/.test(refYmd)
    ? (new Date(`${refYmd}T00:00:00+09:00`).getDay() + 6) % 7
    : -1;

  let date = targetDate || (await resolveLatestOrderDate()) || exclusionDate;
  let basisNote = '';
  let uniqueOrders: any[] = [];
  let demandByKey = new Map<string, MenuDemand>();

  if (refDowMon0 === 4) {
    const monDate = addDaysYmd(refYmd, -4);
    if (monDate) {
      const monRes = await loadDemandForDate(monDate);
      if (monRes.demandByKey.size > 0) {
        date = monDate;
        uniqueOrders = monRes.uniqueOrders;
        demandByKey = monRes.demandByKey;
        basisNote = `금요일 발주 → ${monDate.slice(5)}(월) 생산량 기준 적용`;
      }
    }
  } else if (refDowMon0 === 3) {
    const wedDate = addDaysYmd(refYmd, -1);
    if (wedDate) {
      const wedRes = await loadDemandForDate(wedDate);
      if (wedRes.demandByKey.size > 0) {
        date = wedDate;
        uniqueOrders = wedRes.uniqueOrders;
        demandByKey = wedRes.demandByKey;
        basisNote = `목요일 발주 → ${wedDate.slice(5)}(수) 평균 생산량 기준 적용`;
      }
    }
  }

  if (demandByKey.size === 0) {
    ({ uniqueOrders, demandByKey } = await loadDemandForDate(date));
  }

  // 당일/미래일 수주가 아직 미등록된 경우 기준일 이하 최근 수주(예: 전일 확정 수주)로 자동 폴백
  if (demandByKey.size === 0) {
    const fallbackDate = await resolveLatestOrderDate(targetDate || undefined);
    if (fallbackDate && fallbackDate !== date) {
      date = fallbackDate;
      ({ uniqueOrders, demandByKey } = await loadDemandForDate(date));
    }
  }

  const byProductId = new Map<number, number>();
  const byProductCode = new Map<string, number>();
  const byNormName = new Map<string, number>();

  if (demandByKey.size === 0) {
    return {
      asOfDate: date,
      byProductId,
      byProductCode,
      byNormName,
      rowCount: 0,
      orderCount: 0,
      menuCount: 0,
    };
  }

  // 2) ReprProduct 매핑 + 활성 BOM 헤더 + 최근 14일 요일별 수주 이력 병렬 조회
  const sinceDate14 = /^\d{4}-\d{2}-\d{2}$/.test(date) ? addDaysYmd(date, -14) : '';
  const [reprMappings, headers, histOrders] = await Promise.all([
    prisma.reprProduct.findMany({
      where: { isUsed: true },
      select: { orderProductId: true, reprProductId: true },
    }),
    prisma.bomHeader.findMany({
      where: { isUsed: true },
      include: {
        parentProduct: true,
        details: {
          include: { childProduct: true },
        },
      },
      orderBy: { id: 'asc' },
    }),
    sinceDate14
      ? prisma.salesOrder
          .findMany({
            where: {
              orderDate: { gte: sinceDate14, lte: date },
              status: { not: '취소' },
            },
            select: {
              id: true,
              orderNo: true,
              orderDate: true,
              details: { select: { totalQty: true } },
            },
          })
          .catch(() => [])
      : Promise.resolve([]),
  ]);

  const reprByOrderId = new Map<number, number>();
  for (const r of reprMappings) {
    reprByOrderId.set(r.orderProductId, r.reprProductId);
  }

  // parentProductId별 1개 헤더 + 정본 단위(g/매/장) 헤더 우선 정렬
  const seenParent = new Set<number>();
  const uniqueHeaders = headers.filter((h) => {
    if (seenParent.has(h.parentProductId)) return false;
    // 빈 BOM 제외
    if (!h.details || h.details.length === 0) return false;
    seenParent.add(h.parentProductId);
    return true;
  });

  // g/매/장 정본 BOM 헤더를 .xls 다단계 미평탄화 헤더보다 우선 배치
  uniqueHeaders.sort((a, b) => {
    const aHasRawBag = a.details.some((d) => isDummyBomDetail(d.unit, d.unitQty));
    const bHasRawBag = b.details.some((d) => isDummyBomDetail(d.unit, d.unitQty));
    if (aHasRawBag !== bHasRawBag) return aHasRawBag ? 1 : -1;
    const aCat = a.parentProduct?.category === '완성품' ? 0 : 1;
    const bCat = b.parentProduct?.category === '완성품' ? 0 : 1;
    if (aCat !== bCat) return aCat - bCat;
    return a.id - b.id;
  });

  const headerByParentId = new Map<number, (typeof uniqueHeaders)[number]>();
  for (const h of uniqueHeaders) {
    headerByParentId.set(h.parentProductId, h);
  }

  // 2-1) 각 수주 품목을 정확히 1개의 대표 BOM 헤더에 매칭하여 헤더별 총 생산수량 집계
  const headerQtyMap = new Map<number, { header: (typeof uniqueHeaders)[number]; qty: number }>();
  const distinctMenus = new Set<string>();

  for (const dem of demandByKey.values()) {
    const mk = menuKey(dem.name);
    if (mk) distinctMenus.add(mk);

    let matchedHeader: (typeof uniqueHeaders)[number] | null = null;

    // (a) ReprProduct 매핑 우선
    if (dem.productId && reprByOrderId.has(dem.productId)) {
      const reprId = reprByOrderId.get(dem.productId)!;
      matchedHeader = headerByParentId.get(reprId) || null;
    }
    // (b) 직접 parentProductId 매칭 (단, 정본 g/매/장 헤더가 별도로 있으면 menuKey 정본 우선)
    if (!matchedHeader && dem.productId && headerByParentId.has(dem.productId)) {
      const direct = headerByParentId.get(dem.productId)!;
      const directHasDummy = direct.details.some((d) => isDummyBomDetail(d.unit, d.unitQty));
      if (!directHasDummy) {
        matchedHeader = direct;
      }
    }
    // (c) menuKey / normalizeForBom / CUSTOM_BOM_ALIAS 매칭 (uniqueHeaders가 정본 우선 정렬되어 있음)
    if (!matchedHeader) {
      matchedHeader = matchBomHeader(dem.name, dem.productId, uniqueHeaders);
    }

    if (!matchedHeader) continue;

    const cur = headerQtyMap.get(matchedHeader.id) || { header: matchedHeader, qty: 0 };
    cur.qty += dem.qty;
    headerQtyMap.set(matchedHeader.id, cur);
  }

  const BARCODE_SPLIT_MAP: Record<
  string,
  Array<{ targetCode: string; ratio: number; divisor: number }>
> = {
  '30003108': [
    { targetCode: 'PM-00001', ratio: 0.45, divisor: 3500 }, // 54*45 적색(삼각)
    { targetCode: 'PM-00002', ratio: 0.55, divisor: 3500 }, // 54*45 청색(삼각)
  ],
  '30003107': [
    { targetCode: 'PM-00003', ratio: 0.45, divisor: 3500 }, // 56*45 적색(김밥)
    { targetCode: 'PM-00004', ratio: 0.55, divisor: 3500 }, // 56*45 청색(김밥)
  ],
  '30003109': [
    { targetCode: 'PM-00005', ratio: 0.45, divisor: 4000 }, // 60*35 적색(도시락)
    { targetCode: 'PM-00006', ratio: 0.55, divisor: 4000 }, // 60*35 청색(도시락)
    { targetCode: 'PM-00007', ratio: 1.03, divisor: 5000 }, // 에코피드수축필름 (도시락*1.03)
  ],
};

// 3) 자재별 일사용량 집계 = ROUNDUP(SUM(메뉴수량 x 단위소요량 x 발주여유계수) / bomDivisor, bomRoundDigits) x bomMultiplier
  const acc = new Map<
    number,
    { sum: number; productCode: string; productName: string; divisor: number; multiplier: number; digits: number }
  >();

  for (const { header: h, qty: totalMenuQty } of headerQtyMap.values()) {
    if (!(totalMenuQty > 0)) continue;

    for (const d of h.details) {
      let unitQty = Number(d.unitQty) || 0;
      if (!(unitQty > 0)) continue;
      // 다단계 배치 개봉용 더미 행(1통, 1box, 1캔, 1봉(팩) 등) 필터링
      if (isDummyBomDetail(d.unit, unitQty)) continue;
      if (d.childProductId === h.parentProductId) continue;

      const cp = d.childProduct as any;
      if (!cp) continue;
      const isBarcodeSource = Boolean(cp.productCode && BARCODE_SPLIT_MAP[cp.productCode]);
      if (!isBarcodeSource) {
        if (!cp.isUsed) continue;
        if (cp.category === '완성품' || cp.category === '반제품') continue;
        if (isTerminalProductStatus(cp.status)) continue;
        if (isExcludedFromOrder(cp.name, exclusionDate)) continue;
        // 동적 기준일: 조회 대상일(targetDate) 기준으로만 단종 판정
        if (cp.discontinuedDate && exclusionDate >= cp.discontinuedDate) continue;
      }

      // 단위 정규화: 만약 단위가 'Kg' / 'kg' 이고 bomDivisor >= 100 이면 g으로 환산
      const u = (d.unit || '').trim().toLowerCase();
      const div = Number(cp.bomDivisor) > 0 ? Number(cp.bomDivisor) : 1000;
      if (u === 'kg' && div >= 100) {
        unitQty = unitQty * 1000;
      }

      const childId = d.childProductId;
      const code = cp.productCode || '';
      const name = cp.name || '';
      const e = acc.get(childId) || {
        sum: 0,
        productCode: code,
        productName: name,
        divisor: div,
        multiplier: Number(cp.bomMultiplier) > 0 ? Number(cp.bomMultiplier) : 1,
        digits: Number.isFinite(Number(cp.bomRoundDigits)) ? Number(cp.bomRoundDigits) : 1,
      };
      const buffer = Number((d as any).orderBuffer) > 0 ? Number((d as any).orderBuffer) : 1;
      e.sum += totalMenuQty * unitQty * buffer;
      acc.set(childId, e);
    }
  }

  const barcodeTargetCodes = Object.values(BARCODE_SPLIT_MAP)
    .flat()
    .map((x) => x.targetCode);
  const barcodeTargets = await prisma.product.findMany({
    where: { productCode: { in: barcodeTargetCodes }, isUsed: true },
    select: { id: true, productCode: true, name: true },
  });
  const barcodeTargetMap = new Map(barcodeTargets.map((t) => [t.productCode, t]));

  acc.forEach((v, pid) => {
    const splitRules = v.productCode ? BARCODE_SPLIT_MAP[v.productCode] : undefined;
    if (splitRules) {
      // 엑셀 발주시트 수식 동일: ROUNDUP(ROUNDUP(총필요장수, 0) * 비율 / 롤당장수, 1)
      const totalSheets = Math.ceil(v.sum);
      for (const rule of splitRules) {
        const target = barcodeTargetMap.get(rule.targetCode);
        if (!target) continue;
        const daily = calcDailyUsageFromParams(totalSheets * rule.ratio, rule.divisor, 1, 1, 1);
        if (daily > 0) {
          byProductId.set(target.id, (byProductId.get(target.id) || 0) + daily);
          byProductCode.set(target.productCode, (byProductCode.get(target.productCode) || 0) + daily);
          const n = normName(target.name);
          if (n) byNormName.set(n, (byNormName.get(n) || 0) + daily);
        }
      }
      return;
    }

    // 엑셀 H열 공식과 동일: ROUNDUP(SUMPRODUCT/분모, 자릿수) x 계수
    const daily = calcDailyUsageFromParams(v.sum, v.divisor, v.multiplier, 1, v.digits);
    if (daily > 0) {
      byProductId.set(pid, daily);
      if (v.productCode) byProductCode.set(v.productCode, daily);
      if (v.productName) {
        const n = normName(v.productName);
        if (n) byNormName.set(n, daily);
      }
    }
  });

  // 최근 14일 수주 이력 기반 요일별(월~일) 소진 비중 산출 (시뮬레이션용)
  let weekdayFactors: number[] | undefined;
  let weekdaySampleNote: string | undefined;
  try {
    const refTotalQty = Array.from(demandByKey.values()).reduce((s, d) => s + (Number(d.qty) || 0), 0);
    if (refTotalQty > 0 && histOrders.length > 0) {
      const byDateMap = new Map<string, typeof histOrders>();
      for (const ho of histOrders) {
        const list = byDateMap.get(ho.orderDate) || [];
        list.push(ho);
        byDateMap.set(ho.orderDate, list);
      }
      const dowBuckets: number[][] = [[], [], [], [], [], [], []];
      for (const [od, list] of byDateMap.entries()) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(od)) continue;
        const deduped = dedupSalesOrders(list as any);
        const dayTotal = deduped.reduce(
          (s, o: any) => s + (o.details || []).reduce((ds: number, d: any) => ds + (Number(d.totalQty) || 0), 0),
          0
        );
        if (dayTotal < refTotalQty * 0.25) continue;
        const mon0 = (new Date(`${od}T00:00:00Z`).getUTCDay() + 6) % 7;
        dowBuckets[mon0].push(dayTotal);
      }
      const hasAnyHist = dowBuckets.some((b) => b.length > 0);
      if (hasAnyHist) {
        const overallAvg =
          dowBuckets.flat().reduce((s, v) => s + v, 0) / Math.max(1, dowBuckets.flat().length);
        weekdayFactors = dowBuckets.map((b) => {
          const avg = b.length > 0 ? b.reduce((s, v) => s + v, 0) / b.length : overallAvg;
          const ratio = avg / refTotalQty;
          return Math.round(Math.max(0.5, Math.min(1.5, ratio)) * 100) / 100;
        });
        const labels = ['월', '화', '수', '목', '금', '토', '일'];
        weekdaySampleNote = `최근 14일 요일별 비중(${labels
          .map((lb, idx) => `${lb}${Math.round(weekdayFactors![idx] * 100)}%`)
          .join('·')})`;
      }
    }
  } catch {
    // 요일별 가중치 조회 실패 시 기본 1.0 폴백
  }

  return {
    asOfDate: date,
    basisNote: basisNote || undefined,
    weekdayFactors,
    weekdaySampleNote,
    byProductId,
    byProductCode,
    byNormName,
    rowCount: byProductId.size,
    orderCount: uniqueOrders.length,
    menuCount: distinctMenus.size || demandByKey.size,
  };
}

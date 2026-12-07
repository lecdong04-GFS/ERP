import {
  addDaysYmd,
  getOrderAllowedDays,
  getWeekdayCharYmd,
  normalizeDateYmd,
  parseDeliveryDays,
  parseLeadTimeDays,
  PendingPoDetail,
  SheetRowInput,
} from '@/lib/gfs/orderCalc';

export type SimulationArrivalMode = 'afternoon' | 'morning';

export interface ItemSimulationDay {
  date: string;
  weekday: string;
  isSunday: boolean;
  isDeliveryAllowed: boolean;
  openingBags: number;
  poIncomingBoxes: number;
  plannedIncomingBoxes: number;
  totalIncomingBoxes: number;
  totalIncomingBags: number;
  expectedUsageBags: number;
  /** 오후 입고 기준: 차가 오기 전 당일 기초재고만으로 소진을 버틴 후 잔량 */
  beforeDeliveryBags: number;
  closingBags: number;
  closingBoxes: number;
  remainingDays: number;
  status: 'ok' | 'warning' | 'shortage';
  shortageReason: '' | 'before_delivery' | 'closing_negative';
}

export interface ItemSimulationFix {
  canFixWithNewOrder: boolean;
  targetOrderDate: string;
  targetOrderDowIdx: number;
  targetArrivalDate: string;
  addBoxes: number;
  message: string;
}

export interface ItemSimulationResult {
  days: ItemSimulationDay[];
  shortageCount: number;
  warningCount: number;
  firstShortageDate: string | null;
  minClosingBags: number;
  minBeforeDeliveryBags: number;
  recommendedFix: ItemSimulationFix | null;
  earliestPossibleArrivalDate: string | null;
}

function getMon0Dow(ymd: string): number {
  const norm = normalizeDateYmd(ymd);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(norm)) return 0;
  const d = new Date(`${norm}T00:00:00Z`).getUTCDay();
  return (d + 6) % 7;
}

/**
 * 발주일 + 리드타임 + 납품요일 마스크 -> 실제 입고예정일(YYYY-MM-DD)
 */
export function resolveOrderArrivalDate(
  orderDate: string,
  leadDays: number,
  arrivalMask: boolean[]
): string {
  const base = normalizeDateYmd(orderDate);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(base)) return '';
  const safeLead = Math.max(1, Math.round(leadDays || 1));
  const rawArrival = addDaysYmd(base, safeLead);
  const hasAny = arrivalMask.some(Boolean);
  if (!hasAny) return rawArrival;
  for (let off = 0; off < 7; off++) {
    const cand = addDaysYmd(rawArrival, off);
    if (arrivalMask[getMon0Dow(cand)]) return cand;
  }
  return rawArrival;
}

function toPoBoxes(po: PendingPoDetail, packUnit: number): number {
  const remain = Math.max(0, Number(po.remainQty) || 0);
  if (remain <= 0) return 0;
  const u = String(po.unit || '').trim().toLowerCase();
  if (u === 'box' || u === '박스' || u === 'bx' || u === 'ctn' || u === '') {
    return remain;
  }
  const pack = packUnit > 0 ? packUnit : 1;
  return remain / pack;
}

export interface SimulateItemParams {
  row: SheetRowInput;
  startDate: string;
  weekDates: string[];
  /** 월(0)~일(6) 미확정 계획 발주 박스 수 (기확정·과거일은 0으로 전달) */
  unconfirmedWeekBoxes: number[];
  /** 월(0)~일(6) 기확정 여부 */
  confirmedDayFlags?: boolean[];
  arrivalMode?: SimulationArrivalMode;
  usageMultiplier?: number;
  excludedPoIds?: number[];
  horizonDays?: number;
}

function runCoreSimulation(params: {
  openingStartBags: number;
  dailyUsage: number;
  packUnit: number;
  startDate: string;
  horizonDays: number;
  arrivalMask: boolean[];
  poMap: Map<string, number>;
  plannedMap: Map<string, number>;
  arrivalMode: SimulationArrivalMode;
  usageMultiplier: number;
}): {
  days: ItemSimulationDay[];
  shortageCount: number;
  warningCount: number;
  firstShortageDate: string | null;
  minClosingBags: number;
  minBeforeDeliveryBags: number;
} {
  const {
    openingStartBags,
    dailyUsage,
    packUnit,
    startDate,
    horizonDays,
    arrivalMask,
    poMap,
    plannedMap,
    arrivalMode,
    usageMultiplier,
  } = params;

  const days: ItemSimulationDay[] = [];
  let curBags = openingStartBags;
  let shortageCount = 0;
  let warningCount = 0;
  let firstShortageDate: string | null = null;
  let minClosingBags = Number.POSITIVE_INFINITY;
  let minBeforeDeliveryBags = Number.POSITIVE_INFINITY;

  const expectedUsageBags = Math.max(0, Math.round(dailyUsage * usageMultiplier));

  for (let i = 0; i < horizonDays; i++) {
    const date = addDaysYmd(startDate, i);
    const weekday = getWeekdayCharYmd(date);
    const mon0 = getMon0Dow(date);
    const isSunday = mon0 === 6;
    const isDeliveryAllowed = Boolean(arrivalMask[mon0]);

    const poIncomingBoxes = Math.round((poMap.get(date) || 0) * 10) / 10;
    const plannedIncomingBoxes = Math.round((plannedMap.get(date) || 0) * 10) / 10;
    const totalIncomingBoxes = Math.round((poIncomingBoxes + plannedIncomingBoxes) * 10) / 10;
    const totalIncomingBags = Math.round(totalIncomingBoxes * packUnit);

    const openingBags = Math.round(curBags);
    const beforeDeliveryBags = openingBags - expectedUsageBags;
    const closingBags = openingBags + totalIncomingBags - expectedUsageBags;
    const closingBoxes = packUnit > 0 ? Math.round((closingBags / packUnit) * 10) / 10 : 0;
    const remainingDays =
      expectedUsageBags > 0
        ? Math.round((closingBags / expectedUsageBags) * 10) / 10
        : closingBags > 0
        ? 99
        : 0;

    let status: ItemSimulationDay['status'] = 'ok';
    let shortageReason: ItemSimulationDay['shortageReason'] = '';

    if (expectedUsageBags > 0) {
      if (arrivalMode === 'afternoon' && beforeDeliveryBags < 0) {
        status = 'shortage';
        shortageReason = 'before_delivery';
      } else if (closingBags < 0) {
        status = 'shortage';
        shortageReason = 'closing_negative';
      } else if (closingBags < expectedUsageBags) {
        status = 'warning';
      }
    }

    if (status === 'shortage') {
      shortageCount++;
      if (!firstShortageDate) firstShortageDate = date;
    } else if (status === 'warning') {
      warningCount++;
    }

    if (closingBags < minClosingBags) minClosingBags = closingBags;
    if (beforeDeliveryBags < minBeforeDeliveryBags) minBeforeDeliveryBags = beforeDeliveryBags;

    days.push({
      date,
      weekday,
      isSunday,
      isDeliveryAllowed,
      openingBags,
      poIncomingBoxes,
      plannedIncomingBoxes,
      totalIncomingBoxes,
      totalIncomingBags,
      expectedUsageBags,
      beforeDeliveryBags,
      closingBags,
      closingBoxes,
      remainingDays,
      status,
      shortageReason,
    });

    curBags = closingBags;
  }

  return {
    days,
    shortageCount,
    warningCount,
    firstShortageDate,
    minClosingBags: Number.isFinite(minClosingBags) ? minClosingBags : 0,
    minBeforeDeliveryBags: Number.isFinite(minBeforeDeliveryBags) ? minBeforeDeliveryBags : 0,
  };
}

/**
 * 품목별 10일(기본) 재고·입고 시뮬레이션 실행 및 쇼트 시 자동 보정안 산출
 */
export function simulateItemInventory(params: SimulateItemParams): ItemSimulationResult {
  const {
    row,
    startDate,
    weekDates,
    unconfirmedWeekBoxes,
    confirmedDayFlags = [],
    arrivalMode = 'afternoon',
    usageMultiplier = 1.0,
    excludedPoIds = [],
    horizonDays = 10,
  } = params;

  const packUnit = Math.max(1, Number(row.packUnit) || 1);
  const dailyUsage = Math.max(0, Number(row.dailyUsage) || 0);
  const leadDays =
    row.leadDays && row.leadDays > 0 ? row.leadDays : parseLeadTimeDays(row.orderCycle);
  const arrivalMask = parseDeliveryDays(row.supplier || '', row.orderDay);
  const allowedOrderDays = getOrderAllowedDays(
    row.supplier || '',
    row.orderDay,
    row.orderCycle,
    leadDays
  );

  // 기초재고 = 전산 현재고 - 스냅샷 이후 선차감 소진분
  const openingStartBags = Math.max(
    0,
    (Number(row.currentStock) || 0) - (Number(row.consumedSinceSnap) || 0)
  );

  const excludedSet = new Set(excludedPoIds);
  const poMap = new Map<string, number>();
  for (const po of row.pendingDetails || []) {
    if (excludedSet.has(po.purchaseOrderId)) continue;
    const boxes = toPoBoxes(po, packUnit);
    if (boxes <= 0) continue;
    const rawDeliv = normalizeDateYmd(po.deliveryDate);
    // 오늘 이전 예정이었으나 아직 미입고인 잔량은 오늘(startDate) 입고 후보로 매핑
    const effDate = rawDeliv && rawDeliv >= startDate ? rawDeliv : startDate;
    poMap.set(effDate, (poMap.get(effDate) || 0) + boxes);
  }

  const plannedMap = new Map<string, number>();
  let earliestPossibleArrivalDate: string | null = null;
  let earliestOrderIdx = -1;

  for (let i = 0; i < weekDates.length; i++) {
    const orderDate = weekDates[i];
    if (!orderDate || orderDate < startDate) continue;
    const dowMon0 = getMon0Dow(orderDate);
    const isAllowed = Boolean(allowedOrderDays[dowMon0]);
    const isConfirmed = Boolean(confirmedDayFlags[i]);
    if (isAllowed && !isConfirmed && earliestOrderIdx < 0) {
      earliestOrderIdx = i;
      earliestPossibleArrivalDate = resolveOrderArrivalDate(orderDate, leadDays, arrivalMask);
    }
    const boxes = Math.max(0, Number(unconfirmedWeekBoxes[i]) || 0);
    if (boxes > 0) {
      const arr = resolveOrderArrivalDate(orderDate, leadDays, arrivalMask);
      if (arr) {
        plannedMap.set(arr, (plannedMap.get(arr) || 0) + boxes);
      }
    }
  }

  const base = runCoreSimulation({
    openingStartBags,
    dailyUsage,
    packUnit,
    startDate,
    horizonDays,
    arrivalMask,
    poMap,
    plannedMap,
    arrivalMode,
    usageMultiplier,
  });

  let recommendedFix: ItemSimulationFix | null = null;
  if (base.shortageCount > 0 && base.firstShortageDate && dailyUsage > 0) {
    // 첫 쇼트일 전에 도착 가능한 가장 빠른 미확정 발주일 탐색
    const needArrivalBefore = base.firstShortageDate;
    let fixOrderIdx = -1;
    let fixArrivalDate = '';

    for (let i = 0; i < weekDates.length; i++) {
      const od = weekDates[i];
      if (!od || od < startDate) continue;
      if (!allowedOrderDays[getMon0Dow(od)] || confirmedDayFlags[i]) continue;
      const arr = resolveOrderArrivalDate(od, leadDays, arrivalMask);
      const canCover =
        arrivalMode === 'afternoon' ? arr < needArrivalBefore : arr <= needArrivalBefore;
      if (canCover) {
        fixOrderIdx = i;
        fixArrivalDate = arr;
      }
    }

    if (fixOrderIdx < 0 && earliestOrderIdx >= 0) {
      // 첫 쇼트가 리드타임보다 빨라서 금번 발주로는 못 막는 경우 -> 가장 빠른 발주일로 이후 구간이라도 보정 계산
      recommendedFix = {
        canFixWithNewOrder: false,
        targetOrderDate: weekDates[earliestOrderIdx],
        targetOrderDowIdx: earliestOrderIdx,
        targetArrivalDate: earliestPossibleArrivalDate || '',
        addBoxes: 0,
        message: `${base.firstShortageDate.slice(5)}(${getWeekdayCharYmd(
          base.firstShortageDate
        )}) 재고 부족은 가장 빠른 발주 입고(${earliestPossibleArrivalDate?.slice(
          5
        )})보다 빨라, 기존 PO 조기입고 또는 당일 긴급 조달이 필요합니다.`,
      };
    } else if (fixOrderIdx >= 0) {
      const maxDeficitBags = Math.max(
        0,
        arrivalMode === 'afternoon' ? -base.minBeforeDeliveryBags : -base.minClosingBags
      );
      const approxAdd = Math.max(1, Math.ceil(maxDeficitBags / packUnit));
      let solvedAdd = approxAdd;

      for (let add = approxAdd; add <= approxAdd + 200; add++) {
        const testPlanned = new Map(plannedMap);
        testPlanned.set(fixArrivalDate, (testPlanned.get(fixArrivalDate) || 0) + add);
        const testRes = runCoreSimulation({
          openingStartBags,
          dailyUsage,
          packUnit,
          startDate,
          horizonDays,
          arrivalMask,
          poMap,
          plannedMap: testPlanned,
          arrivalMode,
          usageMultiplier,
        });
        if (testRes.shortageCount === 0) {
          solvedAdd = add;
          break;
        }
      }

      const od = weekDates[fixOrderIdx];
      recommendedFix = {
        canFixWithNewOrder: true,
        targetOrderDate: od,
        targetOrderDowIdx: fixOrderIdx,
        targetArrivalDate: fixArrivalDate,
        addBoxes: solvedAdd,
        message: `${od.slice(5)}(${getWeekdayCharYmd(od)}) 발주에 +${solvedAdd}박스 추가 시 (${fixArrivalDate.slice(
          5
        )} 입고) 10일 전 구간 쇼트 해소`,
      };
    }
  }

  return {
    ...base,
    recommendedFix,
    earliestPossibleArrivalDate,
  };
}

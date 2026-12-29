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

export interface PlannedSplitLeg {
  orderDate: string;
  deliveryDate: string;
  boxes: number;
}

export interface SimulateItemParams {
  row: SheetRowInput;
  startDate: string;
  weekDates: string[];
  /** 월(0)~일(6) 미확정 계획 발주 박스 수 (기확정·과거일은 0으로 전달) */
  unconfirmedWeekBoxes: number[];
  /** 월(0)~일(6) 기확정 여부 */
  confirmedDayFlags?: boolean[];
  /** 미확정 분할발주 레그(일자·납기별 수량) — 있으면 기본 리드타임 대신 각 납기일로 입고 배치 */
  plannedSplitLegs?: PlannedSplitLeg[];
  arrivalMode?: SimulationArrivalMode;
  usageMultiplier?: number;
  weekdayFactors?: number[];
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
  weekdayFactors?: number[];
  simWeekdayUsages?: number[];
  simTargetDateActualUsage?: number;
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
    weekdayFactors,
    simWeekdayUsages,
    simTargetDateActualUsage,
  } = params;

  const days: ItemSimulationDay[] = [];
  let curBags = openingStartBags;
  let shortageCount = 0;
  let warningCount = 0;
  let firstShortageDate: string | null = null;
  let minClosingBags = Number.POSITIVE_INFINITY;
  let minBeforeDeliveryBags = Number.POSITIVE_INFINITY;

  for (let i = 0; i < horizonDays; i++) {
    const date = addDaysYmd(startDate, i);
    const weekday = getWeekdayCharYmd(date);
    const mon0 = getMon0Dow(date);
    const usePattern = Array.isArray(weekdayFactors) && weekdayFactors.length === 7;
    const weekdayBaseUsage =
      usePattern &&
      Array.isArray(simWeekdayUsages) &&
      simWeekdayUsages.length === 7 &&
      Number(simWeekdayUsages[mon0]) > 0
        ? Number(simWeekdayUsages[mon0])
        : null;
    const rawDayUsage =
      i === 0 &&
      usePattern &&
      typeof simTargetDateActualUsage === 'number' &&
      simTargetDateActualUsage > 0
        ? simTargetDateActualUsage
        : weekdayBaseUsage !== null
        ? weekdayBaseUsage
        : dailyUsage * (usePattern ? Number(weekdayFactors[mon0]) || 1.0 : 1.0);
    const expectedUsageBags = Math.max(0, Math.round(rawDayUsage * usageMultiplier));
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

export function resolveSimOpeningBags(row: SheetRowInput, startDate: string): number {
  const current = Number(row.currentStock) || 0;
  const consumed = Math.max(0, Number(row.consumedSinceSnap) || 0);
  const daily = Math.max(0, Number(row.dailyUsage) || 0);
  const snapDate = normalizeDateYmd(row.snapAsOfDate || '');
  const start = normalizeDateYmd(startDate);

  // 전일 저녁 스냅샷(snapAsOfDate >= startDate - 1일)은 당일 아침 기초재고 그대로 사용
  // (당일 소진분은 시뮬레이션 Day 0에서 1회 차감되므로 이중 차감 방지)
  let priorConsumed = consumed;
  if (snapDate && start) {
    const yesterday = addDaysYmd(start, -1);
    if (snapDate >= yesterday) {
      priorConsumed = 0;
    } else if (daily > 0 && consumed > 0) {
      priorConsumed = Math.max(0, consumed - daily);
    }
  }
  return Math.max(0, current - priorConsumed);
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
    plannedSplitLegs = [],
    arrivalMode = 'afternoon',
    usageMultiplier = 1.0,
    weekdayFactors,
    excludedPoIds = [],
    horizonDays = 10,
  } = params;

  const packUnit = Math.max(1, Number(row.packUnit) || 1);
  const dailyUsage = Math.max(0, Number(row.dailyUsage) || 0);
  const simWeekdayUsages = row.simWeekdayUsages;
  const simTargetDateActualUsage = row.simTargetDateActualUsage;
  const leadDays =
    row.leadDays && row.leadDays > 0 ? row.leadDays : parseLeadTimeDays(row.orderCycle);
  const arrivalMask = parseDeliveryDays(row.supplier || '', row.orderDay);
  const allowedOrderDays = getOrderAllowedDays(
    row.supplier || '',
    row.orderDay,
    row.orderCycle,
    leadDays
  );

  // 시뮬레이션 시작일 기초재고 (당일 소진분 이중 차감 방지)
  const openingStartBags = resolveSimOpeningBags(row, startDate);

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

  const splitLegsByOrderDate = new Map<string, PlannedSplitLeg[]>();
  for (const leg of plannedSplitLegs) {
    const od = normalizeDateYmd(leg.orderDate);
    const dd = normalizeDateYmd(leg.deliveryDate);
    const bx = Math.max(0, Number(leg.boxes) || 0);
    if (!od || !dd || bx <= 0) continue;
    if (!splitLegsByOrderDate.has(od)) splitLegsByOrderDate.set(od, []);
    splitLegsByOrderDate.get(od)!.push({ orderDate: od, deliveryDate: dd, boxes: bx });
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
    const dayLegs = !isConfirmed ? splitLegsByOrderDate.get(orderDate) : undefined;
    if (dayLegs && dayLegs.length > 0) {
      for (const leg of dayLegs) {
        plannedMap.set(leg.deliveryDate, (plannedMap.get(leg.deliveryDate) || 0) + leg.boxes);
      }
      continue;
    }
    const boxes = Math.max(0, Number(unconfirmedWeekBoxes[i]) || 0);
    if (boxes > 0) {
      const arr = resolveOrderArrivalDate(orderDate, leadDays, arrivalMask);
      if (arr) {
        plannedMap.set(arr, (plannedMap.get(arr) || 0) + boxes);
      }
    }
  }

  // 금주(weekDates) 내 미확정 발주 가능일이 없으면 다음 주 이후 호라이즌 내 가장 빠른 발주일 탐색
  let earliestFutureOrderDate: string | null = null;
  let earliestFutureArrivalDate: string | null = null;
  if (earliestOrderIdx < 0) {
    const lastWeekDate = weekDates.length > 0 ? weekDates[weekDates.length - 1] : '';
    const futureScanStart =
      lastWeekDate && lastWeekDate >= startDate ? addDaysYmd(lastWeekDate, 1) : startDate;
    const horizonEnd = addDaysYmd(startDate, Math.max(0, horizonDays - 1));
    for (let d = 0; d < horizonDays + 7; d++) {
      const od = addDaysYmd(futureScanStart, d);
      if (od > horizonEnd) break;
      if (!allowedOrderDays[getMon0Dow(od)]) continue;
      const arr = resolveOrderArrivalDate(od, leadDays, arrivalMask);
      if (arr) {
        earliestFutureOrderDate = od;
        earliestFutureArrivalDate = arr;
        earliestPossibleArrivalDate = arr;
        break;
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
    weekdayFactors,
    simWeekdayUsages,
    simTargetDateActualUsage,
  });

  const hasUsage =
    dailyUsage > 0 || (typeof simTargetDateActualUsage === 'number' && simTargetDateActualUsage > 0);
  let recommendedFix: ItemSimulationFix | null = null;
  if (base.shortageCount > 0 && base.firstShortageDate && hasUsage) {
    // 첫 쇼트일 전에 도착 가능한 가장 빠른 미확정 발주일 탐색
    const needArrivalBefore = base.firstShortageDate;
    let fixOrderIdx = -1;
    let fixArrivalDate = '';

    const canCoverDate = (arr: string) =>
      arrivalMode === 'afternoon' ? arr < needArrivalBefore : arr <= needArrivalBefore;

    for (let i = 0; i < weekDates.length; i++) {
      const od = weekDates[i];
      if (!od || od < startDate) continue;
      if (!allowedOrderDays[getMon0Dow(od)] || confirmedDayFlags[i]) continue;
      const arr = resolveOrderArrivalDate(od, leadDays, arrivalMask);
      if (arr && canCoverDate(arr)) {
        fixOrderIdx = i;
        fixArrivalDate = arr;
      }
    }

    const solveAddBoxesForArrival = (arrivalDate: string): number => {
      const maxDeficitBags = Math.max(
        0,
        arrivalMode === 'afternoon' ? -base.minBeforeDeliveryBags : -base.minClosingBags
      );
      const approxAdd = Math.max(1, Math.ceil(maxDeficitBags / packUnit));
      for (let add = approxAdd; add <= approxAdd + 200; add++) {
        const testPlanned = new Map(plannedMap);
        testPlanned.set(arrivalDate, (testPlanned.get(arrivalDate) || 0) + add);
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
          weekdayFactors,
          simWeekdayUsages,
          simTargetDateActualUsage,
        });
        if (testRes.shortageCount === 0) {
          return add;
        }
      }
      return approxAdd;
    };

    if (fixOrderIdx >= 0) {
      const solvedAdd = solveAddBoxesForArrival(fixArrivalDate);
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
    } else if (earliestOrderIdx >= 0) {
      // 첫 쇼트가 리드타임보다 빨라서 금번 발주로는 못 막는 경우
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
    } else if (earliestFutureOrderDate && earliestFutureArrivalDate) {
      if (canCoverDate(earliestFutureArrivalDate)) {
        const solvedAdd = solveAddBoxesForArrival(earliestFutureArrivalDate);
        recommendedFix = {
          canFixWithNewOrder: false,
          targetOrderDate: earliestFutureOrderDate,
          targetOrderDowIdx: -1,
          targetArrivalDate: earliestFutureArrivalDate,
          addBoxes: solvedAdd,
          message: `금주 발주 마감 · 다음 발주일(${earliestFutureOrderDate.slice(5)}(${getWeekdayCharYmd(
            earliestFutureOrderDate
          )}))에 +${solvedAdd}박스 발주 시 (${earliestFutureArrivalDate.slice(5)} 입고) 10일 쇼트 해소`,
        };
      } else {
        recommendedFix = {
          canFixWithNewOrder: false,
          targetOrderDate: earliestFutureOrderDate,
          targetOrderDowIdx: -1,
          targetArrivalDate: earliestFutureArrivalDate,
          addBoxes: 0,
          message: `${base.firstShortageDate.slice(5)}(${getWeekdayCharYmd(
            base.firstShortageDate
          )}) 재고 부족은 다음 발주 입고(${earliestFutureArrivalDate.slice(
            5
          )})보다 빨라, 기존 PO 조기입고 또는 당일 긴급 조달이 필요합니다.`,
        };
      }
    }
  }

  return {
    ...base,
    recommendedFix,
    earliestPossibleArrivalDate,
  };
}

export interface VirtualOrderEvent {
  orderDate: string;
  orderWeekday: string;
  arrivalDate: string;
  arrivalWeekday: string;
  boxes: number;
  bags: number;
  estAmount: number;
  coveredUntilDate: string;
}

export interface VirtualOrderPlanResult {
  days: ItemSimulationDay[];
  orders: VirtualOrderEvent[];
  totalOrderBoxes: number;
  totalOrderAmount: number;
  shortageCount: number;
  warningCount: number;
  firstShortageDate: string | null;
  minBeforeDeliveryBags: number;
  minClosingBags: number;
  avgRemainingDays: number;
  maxRemainingDays: number;
  endRemainingDays: number;
}

export interface SimulateVirtualOrderPlanParams {
  row: SheetRowInput;
  startDate: string;
  horizonDays?: number;
  arrivalMode?: SimulationArrivalMode;
  usageMultiplier?: number;
  weekdayFactors?: number[];
  safetyBufferDays?: number;
  excludedPoIds?: number[];
}

/**
 * 10일간 현재 발주 룰(발주요일·납품요일·리드타임·오후입고·365일 소진) 안에서
 * 쇼트 없이 안전하면서도 과잉 발주하지 않는 가상 최적 발주 시뮬레이션
 */
export function simulateVirtualOrderPlan(
  params: SimulateVirtualOrderPlanParams
): VirtualOrderPlanResult {
  const {
    row,
    startDate,
    horizonDays = 10,
    arrivalMode = 'afternoon',
    usageMultiplier = 1.0,
    weekdayFactors,
    safetyBufferDays = 0.5,
    excludedPoIds = [],
  } = params;

  const packUnit = Math.max(1, Number(row.packUnit) || 1);
  const dailyUsage = Math.max(0, Number(row.dailyUsage) || 0);
  const simWeekdayUsages = row.simWeekdayUsages;
  const simTargetDateActualUsage = row.simTargetDateActualUsage;
  const baseForBuffer =
    dailyUsage > 0
      ? dailyUsage
      : typeof simTargetDateActualUsage === 'number'
      ? simTargetDateActualUsage
      : 0;
  const expectedUsageBags = Math.max(0, Math.round(baseForBuffer * usageMultiplier));
  const bagPrice = Math.max(0, Number(row.bagPrice) || 0);
  const leadDays =
    row.leadDays && row.leadDays > 0 ? row.leadDays : parseLeadTimeDays(row.orderCycle);
  const arrivalMask = parseDeliveryDays(row.supplier || '', row.orderDay);
  const allowedOrderDays = getOrderAllowedDays(
    row.supplier || '',
    row.orderDay,
    row.orderCycle,
    leadDays
  );

  const openingStartBags = resolveSimOpeningBags(row, startDate);

  const excludedSet = new Set(excludedPoIds);
  const poMap = new Map<string, number>();
  for (const po of row.pendingDetails || []) {
    if (excludedSet.has(po.purchaseOrderId)) continue;
    const boxes = toPoBoxes(po, packUnit);
    if (boxes <= 0) continue;
    const rawDeliv = normalizeDateYmd(po.deliveryDate);
    const effDate = rawDeliv && rawDeliv >= startDate ? rawDeliv : startDate;
    poMap.set(effDate, (poMap.get(effDate) || 0) + boxes);
  }

  const virtualPlannedMap = new Map<string, number>();
  const orders: VirtualOrderEvent[] = [];

  if (expectedUsageBags > 0) {
    const safetyFloorBags = Math.round(expectedUsageBags * Math.max(0, safetyBufferDays));
    const hasAllowedOrderDay = allowedOrderDays.some(Boolean);
    const orderSlots: Array<{ orderDate: string; arrivalDate: string; dayOffset: number }> = [];

    for (let d = 0; d < horizonDays + 14; d++) {
      const od = addDaysYmd(startDate, d);
      const dow = getMon0Dow(od);
      const isAllowed = hasAllowedOrderDay ? Boolean(allowedOrderDays[dow]) : dow < 5;
      if (!isAllowed) continue;
      const arr = resolveOrderArrivalDate(od, leadDays, arrivalMask);
      if (arr) {
        orderSlots.push({ orderDate: od, arrivalDate: arr, dayOffset: d });
      }
    }

    for (let idx = 0; idx < orderSlots.length; idx++) {
      const slot = orderSlots[idx];
      if (slot.dayOffset >= horizonDays) break;

      // 다음 '서로 다른 입고일'을 갖는 발주 슬롯 탐색
      let nextArrivalDate = addDaysYmd(slot.arrivalDate, 2);
      for (let j = idx + 1; j < orderSlots.length; j++) {
        if (orderSlots[j].arrivalDate > slot.arrivalDate) {
          nextArrivalDate = orderSlots[j].arrivalDate;
          break;
        }
      }

      // startDate부터 nextArrivalDate까지 시뮬레이션하여 이 구간 최소 여유량 확인
      const simSpanDays = Math.max(
        horizonDays,
        Math.round(
          (new Date(`${nextArrivalDate}T00:00:00Z`).getTime() -
            new Date(`${startDate}T00:00:00Z`).getTime()) /
            86400000
        ) + 1
      );

      const probe = runCoreSimulation({
        openingStartBags,
        dailyUsage,
        packUnit,
        startDate,
        horizonDays: simSpanDays,
        arrivalMask,
        poMap,
        plannedMap: virtualPlannedMap,
        arrivalMode,
        usageMultiplier,
        weekdayFactors,
        simWeekdayUsages,
        simTargetDateActualUsage,
      });

      let minMargin = Number.POSITIVE_INFINITY;
      for (const day of probe.days) {
        if (arrivalMode === 'afternoon') {
          if (day.date > slot.arrivalDate && day.date <= nextArrivalDate) {
            const margin = day.beforeDeliveryBags - safetyFloorBags;
            if (margin < minMargin) minMargin = margin;
          }
        } else {
          if (day.date >= slot.arrivalDate && day.date < nextArrivalDate) {
            const margin = day.closingBags - safetyFloorBags;
            if (margin < minMargin) minMargin = margin;
          }
        }
      }

      if (Number.isFinite(minMargin) && minMargin < 0) {
        const deficitBags = -minMargin;
        const boxes = Math.ceil(deficitBags / packUnit);
        if (boxes > 0) {
          virtualPlannedMap.set(
            slot.arrivalDate,
            (virtualPlannedMap.get(slot.arrivalDate) || 0) + boxes
          );
          const bags = Math.round(boxes * packUnit);
          orders.push({
            orderDate: slot.orderDate,
            orderWeekday: getWeekdayCharYmd(slot.orderDate),
            arrivalDate: slot.arrivalDate,
            arrivalWeekday: getWeekdayCharYmd(slot.arrivalDate),
            boxes,
            bags,
            estAmount: Math.round(bags * bagPrice),
            coveredUntilDate: nextArrivalDate,
          });
        }
      }
    }
  }

  const finalSim = runCoreSimulation({
    openingStartBags,
    dailyUsage,
    packUnit,
    startDate,
    horizonDays,
    arrivalMask,
    poMap,
    plannedMap: virtualPlannedMap,
    arrivalMode,
    usageMultiplier,
    weekdayFactors,
    simWeekdayUsages,
    simTargetDateActualUsage,
  });

  const totalOrderBoxes = orders.reduce((s, o) => s + o.boxes, 0);
  const totalOrderAmount = orders.reduce((s, o) => s + o.estAmount, 0);
  const remDaysList = finalSim.days.map((d) => d.remainingDays);
  const avgRemainingDays =
    remDaysList.length > 0
      ? Math.round((remDaysList.reduce((s, v) => s + v, 0) / remDaysList.length) * 10) / 10
      : 0;
  const maxRemainingDays = remDaysList.length > 0 ? Math.max(...remDaysList) : 0;
  const endRemainingDays = remDaysList.length > 0 ? remDaysList[remDaysList.length - 1] : 0;

  return {
    ...finalSim,
    orders,
    totalOrderBoxes,
    totalOrderAmount,
    avgRemainingDays,
    maxRemainingDays,
    endRemainingDays,
  };
}

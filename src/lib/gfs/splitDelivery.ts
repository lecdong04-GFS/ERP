import {
  addDaysYmd,
  classifyPattern,
  getWeekdayCharYmd,
  normalizeDateYmd,
  parseDeliveryDays,
} from '@/lib/gfs/orderCalc';

export type StorageZone = 'cold' | 'frozen' | 'ambient';

export interface WarehouseCapsConfig {
  cold: number; // 냉장 1일 최대 입고 박스
  frozen: number; // 냉동 1일 최대 입고 박스
  ambient: number; // 상온/부자재 1일 최대 입고 박스
}

export interface SplitDeliveryConfig {
  enabled: boolean;
  warehouseCaps: WarehouseCapsConfig;
  itemCaps: Record<number, number>; // productId -> 1회 최대 입고 박스 (수동 지정)
}

export const DEFAULT_WAREHOUSE_CAPS: WarehouseCapsConfig = {
  cold: 350,
  frozen: 250,
  ambient: 350,
};

export const DEFAULT_SPLIT_DELIVERY_CONFIG: SplitDeliveryConfig = {
  enabled: true,
  warehouseCaps: { ...DEFAULT_WAREHOUSE_CAPS },
  itemCaps: {},
};

export interface SplitDeliveryInputItem {
  rowId: number;
  productId?: number;
  name: string;
  supplier: string;
  warehouse?: string;
  orderDay?: string;
  orderCycle?: string;
  leadDays?: number;
  packUnit: number;
  dailyUsage: number; // 봉/일
  totalStock: number; // 현재고 + 기존 미입고 - 경과소모 (봉)
  consumedSinceSnap?: number; // totalStock에 이미 선차감된 경과 생산 소모량 (봉)
  stockDays: number;
  totalOrderBoxes: number; // 총 추천(또는 입력) 발주 박스
  orderDate: string; // 발주일 YYYY-MM-DD
  baseDeliveryDate: string; // 1차 입고예정일 YYYY-MM-DD
  historicalP80Boxes?: number; // 최근 30일 1회 입고 P80 박스
  historicalMaxBoxes?: number;
  historicalRcvCount?: number;
  minOrderQty?: number; // MOQ (박스)
}

export interface SplitDeliveryLeg {
  deliveryDate: string;
  weekday: string;
  qty: number;
  isFirst: boolean;
  isFloorProtected?: boolean;
}

export interface ItemSplitPlan {
  rowId: number;
  productId?: number;
  zone: StorageZone;
  totalBoxes: number;
  isSplit: boolean;
  eligibleSlotCount: number;
  minFirstBoxes: number;
  effectiveCap: number | null;
  capSource: 'manual' | 'history_p80' | 'daily_auto' | 'zone_cap' | 'none';
  reason: string;
  legs: SplitDeliveryLeg[];
}

export interface DailyWarehouseLoad {
  deliveryDate: string;
  weekday: string;
  cold: number;
  frozen: number;
  ambient: number;
  total: number;
  coldOver: boolean;
  frozenOver: boolean;
  ambientOver: boolean;
  itemCount: number;
}

export interface SplitDeliveryPlanResult {
  itemPlans: Record<number, ItemSplitPlan>;
  dailyLoad: DailyWarehouseLoad[];
  splitItemCount: number;
  shiftedBoxesTotal: number;
  overCapDateCount: number;
}

/** 품명/창고 문자열에서 보관 온도대(냉장/냉동/상온) 판별 */
export function resolveStorageZone(name?: string, warehouse?: string): StorageZone {
  const s = `${name || ''} ${warehouse || ''}`;
  if (/\[냉동\]|냉동/.test(s)) return 'frozen';
  if (/\[냉장\d?\]|냉장/.test(s)) return 'cold';
  return 'ambient';
}

export function getStorageZoneLabel(zone: StorageZone): string {
  if (zone === 'cold') return '냉장';
  if (zone === 'frozen') return '냉동';
  return '상온';
}

function diffCalendarDays(fromYmd: string, toYmd: string): number {
  const a = normalizeDateYmd(fromYmd);
  const b = normalizeDateYmd(toYmd);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a) || !/^\d{4}-\d{2}-\d{2}$/.test(b)) return 1;
  const ms = new Date(`${b}T00:00:00Z`).getTime() - new Date(`${a}T00:00:00Z`).getTime();
  return Math.max(0, Math.round(ms / 86400000));
}

function getMon0Dow(ymd: string): number {
  const norm = normalizeDateYmd(ymd);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(norm)) return 0;
  const d = new Date(`${norm}T00:00:00Z`).getUTCDay(); // 0=일..6=토
  return (d + 6) % 7; // 0=월..6=일
}

/**
 * 거래처 납품요일(orderDay) 기반 분할 입고 가능 날짜 목록 산출
 * - 매일(주5~6회): 최대 4회 분할 슬롯 (6일 이내)
 * - 격일(월수금/화목토, 주3회): 최대 2회 분할 슬롯 (단, 결품방지 하한선 초과 여유분만 2차로 분산)
 * - 주2회 이하(수금/주1회): 분할 불가 (1개 슬롯만 반환)
 */
export function getUpcomingDeliveryDates(params: {
  baseDeliveryDate: string;
  supplier: string;
  orderDay?: string;
}): { dates: string[]; isDailyVendor: boolean; weeklyFreq: number } {
  const base = normalizeDateYmd(params.baseDeliveryDate);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(base)) {
    return { dates: [], isDailyVendor: false, weeklyFreq: 0 };
  }
  const arrivalMask = parseDeliveryDays(params.supplier || '', params.orderDay);
  const weeklyFreq = arrivalMask.filter(Boolean).length;
  const pattern = classifyPattern(params.supplier || '', params.orderDay);
  const isDailyVendor = pattern === '매일' || pattern === '주5일' || weeklyFreq >= 5;

  // 주 2회 이하(수금 등)는 분할 입고 대상 제외
  if (!isDailyVendor && weeklyFreq < 3) {
    return { dates: [base], isDailyVendor: false, weeklyFreq };
  }

  const maxSlots = isDailyVendor ? 4 : 2;
  const maxHorizonDays = isDailyVendor ? 6 : 5;
  const dates: string[] = [base];

  for (let off = 1; off <= maxHorizonDays && dates.length < maxSlots; off++) {
    const cand = addDaysYmd(base, off);
    const mon0 = getMon0Dow(cand);
    if (arrivalMask[mon0]) {
      dates.push(cand);
    }
  }
  return { dates, isDailyVendor, weeklyFreq };
}

/**
 * 5대 객관적 근거 기반 분할·평준화 입고 계획 수립
 * 1) 결품방지 하한선(Floor) 우선 확보 ("당일 입고 = 익일 사용 원칙"):
 *    차가 오후 늦게(15~17시) 도착해도 당일 생산이 멈추지 않도록, 다음 입고일 당일 생산 전량(+1.0일) + 안전마진(+0.25일) = +1.25일 여유를 전 차수 누적 하한선으로 고정
 * 2) 거래처 납품 빈도(orderDay): 매일(주5~6회) 최우선, 격일(주3회) 수동상한 지정 시 분할, 주2회 이하 미분할
 * 3) 품목별 1회 입고 상한: 수동 설정 > 과거 30일 입고 P80 > 매일입고 대용량 자동 평준화(1.6일치)
 * 4) 보관 온도대별(냉장/냉동/상온) 일일 총 수용 한도 초과 시 여유 버퍼 품목부터 차기 입고일로 자동 평준화
 * 5) MOQ(최소발주량) 미만 쪼개기 방지 및 총합 100% 불변 보장
 */
export function planSplitDeliveries(
  items: SplitDeliveryInputItem[],
  config: SplitDeliveryConfig = DEFAULT_SPLIT_DELIVERY_CONFIG
): SplitDeliveryPlanResult {
  const itemPlans: Record<number, ItemSplitPlan> = {};
  const caps = config.warehouseCaps || DEFAULT_WAREHOUSE_CAPS;

  // 내부 작업용 상태 (Pass 2 온도대 총량 평준화용)
  type WorkingItem = {
    input: SplitDeliveryInputItem;
    zone: StorageZone;
    dates: string[];
    isDailyVendor: boolean;
    minFirstBoxes: number;
    minCumulativeBoxes: number[]; // 각 차수 s(0..n-2)까지 누적 확보해야 할 최소 박스 (오후 늦은 입고 대응)
    effectiveCap: number | null;
    capSource: ItemSplitPlan['capSource'];
    minSplitChunk: number;
    slotQtys: number[]; // dates와 동일 길이
  };

  const working: WorkingItem[] = [];

  // ── Pass 1: 품목별 결품 하한선 + 개별 1회 상한 기반 분할 ──
  for (const it of items) {
    const qty = Math.max(0, Math.round(Number(it.totalOrderBoxes) || 0));
    const zone = resolveStorageZone(it.name, it.warehouse);
    const baseDate = normalizeDateYmd(it.baseDeliveryDate) || normalizeDateYmd(it.orderDate);

    if (qty <= 0 || !baseDate) {
      itemPlans[it.rowId] = {
        rowId: it.rowId,
        productId: it.productId,
        zone,
        totalBoxes: qty,
        isSplit: false,
        eligibleSlotCount: baseDate ? 1 : 0,
        minFirstBoxes: qty,
        effectiveCap: null,
        capSource: 'none',
        reason: '',
        legs: baseDate && qty > 0
          ? [{ deliveryDate: baseDate, weekday: getWeekdayCharYmd(baseDate), qty, isFirst: true }]
          : [],
      };
      continue;
    }

    if (!config.enabled) {
      itemPlans[it.rowId] = {
        rowId: it.rowId,
        productId: it.productId,
        zone,
        totalBoxes: qty,
        isSplit: false,
        eligibleSlotCount: 1,
        minFirstBoxes: qty,
        effectiveCap: null,
        capSource: 'none',
        reason: '분할입고 꺼짐',
        legs: [{ deliveryDate: baseDate, weekday: getWeekdayCharYmd(baseDate), qty, isFirst: true }],
      };
      continue;
    }

    const { dates, isDailyVendor } = getUpcomingDeliveryDates({
      baseDeliveryDate: baseDate,
      supplier: it.supplier,
      orderDay: it.orderDay,
    });

    const moq = Math.max(1, Math.round(Number(it.minOrderQty) || 0));
    const manualCap =
      it.productId && config.itemCaps && Number(config.itemCaps[it.productId]) > 0
        ? Math.round(Number(config.itemCaps[it.productId]))
        : 0;
    const histP80 =
      (Number(it.historicalRcvCount) || 0) >= 2 && Number(it.historicalP80Boxes) > 0
        ? Math.round(Number(it.historicalP80Boxes))
        : 0;

    // 현장 안전 원칙: 격일(월수금/화목토) 거래처는 금요일에 차주 수요일 선행 PO 혼선을 막기 위해
    // 담당자가 수동 1회 상한을 명시적으로 지정한 경우에만 분할 허용 (매일 입고 주5~6회 거래처는 자동 분할 허용)
    const allowSplitForVendor = isDailyVendor || manualCap > 0;
    const effectiveDates = allowSplitForVendor ? dates : [baseDate];

    // 전 차수 결품방지 누적 하한선(Floor) 계산 — "당일 입고 = 익일 사용 원칙"
    // 차가 오후 늦게(15~17시) 도착해도 당일 생산에 차질이 없도록
    // 다음 입고일 당일 생산 전량(+1.0일) + 현장 안전마진(+0.25일) = +1.25일을 확보
    // totalStock에 이미 consumedSinceSnap(예: 금일 생산분)이 선차감되어 있으므로 이중 차감 방지
    const AFTERNOON_DELIVERY_BUFFER_DAYS = 1.25;
    let minFirstBoxes = qty;
    const minCumulativeBoxes: number[] = [];
    if (effectiveDates.length >= 2 && it.dailyUsage > 0 && it.packUnit > 0) {
      const alreadySubtractedDays =
        Number(it.consumedSinceSnap) > 0 && it.dailyUsage > 0
          ? Math.min(2, Number(it.consumedSinceSnap) / it.dailyUsage)
          : 0;
      for (let s = 0; s < effectiveDates.length - 1; s++) {
        const daysUntilNext = diffCalendarDays(it.orderDate, effectiveDates[s + 1]);
        const remainingDaysUntilNext = Math.max(
          AFTERNOON_DELIVERY_BUFFER_DAYS,
          daysUntilNext - alreadySubtractedDays + AFTERNOON_DELIVERY_BUFFER_DAYS
        );
        const requiredBagsUntilNext = Math.round(it.dailyUsage * remainingDaysUntilNext);
        const shortageUntilNext = Math.max(0, requiredBagsUntilNext - (Number(it.totalStock) || 0));
        minCumulativeBoxes.push(Math.min(qty, Math.ceil(shortageUntilNext / it.packUnit)));
      }
      minFirstBoxes = minCumulativeBoxes[0] ?? qty;
    } else if (effectiveDates.length >= 2 && it.dailyUsage <= 0) {
      minFirstBoxes = Math.min(qty, moq);
      for (let s = 0; s < effectiveDates.length - 1; s++) {
        minCumulativeBoxes.push(minFirstBoxes);
      }
    }

    // 유효 1회 상한 결정 (수동 > 과거 P80 > 매일입고 대용량 자동 평준화)
    // 실무 효율 원칙: 수동 상한 미지정 시 총 발주량 15박스 미만 소량 품목은 2b/1b 쪼개기 방지 (창고 절감 효과 없음)
    const AUTO_SPLIT_MIN_BOXES = 15;
    let effectiveCap: number | null = null;
    let capSource: ItemSplitPlan['capSource'] = 'none';
    if (effectiveDates.length >= 2) {
      if (manualCap > 0) {
        effectiveCap = Math.max(moq, manualCap);
        capSource = 'manual';
      } else if (qty >= AUTO_SPLIT_MIN_BOXES && histP80 > 0 && qty > histP80) {
        effectiveCap = Math.max(moq, histP80);
        capSource = 'history_p80';
      } else if (isDailyVendor && qty >= 30 && it.dailyUsage > 0 && it.packUnit > 0) {
        const autoDailyCap = Math.max(moq, Math.ceil((it.dailyUsage * 1.6) / it.packUnit));
        if (qty > autoDailyCap * 1.25) {
          effectiveCap = autoDailyCap;
          capSource = 'daily_auto';
        }
      }
    }

    const minSplitChunk = Math.max(moq, effectiveCap ? Math.min(5, Math.max(1, Math.floor(effectiveCap * 0.15))) : 2);
    const slotQtys = effectiveDates.map(() => 0);

    if (effectiveDates.length < 2 || !effectiveCap || qty <= effectiveCap || qty <= minFirstBoxes) {
      slotQtys[0] = qty;
    } else {
      const firstCap = Math.max(minFirstBoxes, effectiveCap);
      let rem = qty;
      slotQtys[0] = Math.min(rem, firstCap);
      rem -= slotQtys[0];
      let cumAssigned = slotQtys[0];

      for (let s = 1; s < effectiveDates.length && rem > 0; s++) {
        if (s === effectiveDates.length - 1) {
          slotQtys[s] = rem;
          cumAssigned += rem;
          rem = 0;
        } else {
          // 차기 입고일 오후 도착에도 결품 없도록 누적 하한선(minCumulativeBoxes[s]) 우선 보장
          const neededForFloor = Math.max(0, (minCumulativeBoxes[s] || 0) - cumAssigned);
          const take = Math.min(rem, Math.max(effectiveCap, neededForFloor));
          // 남는 잔량이 너무 작으면(minSplitChunk 미만) 현재 슬롯에 합침
          if (rem - take > 0 && rem - take < minSplitChunk) {
            slotQtys[s] = rem;
            cumAssigned += rem;
            rem = 0;
          } else {
            slotQtys[s] = take;
            cumAssigned += take;
            rem -= take;
          }
        }
      }
      // 만약 2차 이후로 넘어간 총합이 minSplitChunk 미만이면 불필요한 쪼개기 방지
      const laterSum = slotQtys.slice(1).reduce((a, b) => a + b, 0);
      if (laterSum > 0 && laterSum < minSplitChunk) {
        slotQtys[0] += laterSum;
        for (let s = 1; s < slotQtys.length; s++) slotQtys[s] = 0;
      }
    }

    working.push({
      input: it,
      zone,
      dates: effectiveDates,
      isDailyVendor,
      minFirstBoxes,
      minCumulativeBoxes,
      effectiveCap,
      capSource,
      minSplitChunk,
      slotQtys,
    });
  }

  // ── Pass 2: 보관 온도대별(냉장/냉동/상온) 일일 총 수용 한도 초과 시 추가 평준화 ──
  if (config.enabled) {
    const getZoneCap = (z: StorageZone) =>
      z === 'cold' ? caps.cold : z === 'frozen' ? caps.frozen : caps.ambient;

    // 최대 3라운드 평준화 (1차 -> 2차 -> 3차 순차 이월)
    for (let round = 0; round < 3; round++) {
      const loadMap = new Map<string, number>();
      for (const w of working) {
        for (let s = 0; s < w.dates.length; s++) {
          if (w.slotQtys[s] <= 0) continue;
          const k = `${w.dates[s]}::${w.zone}`;
          loadMap.set(k, (loadMap.get(k) || 0) + w.slotQtys[s]);
        }
      }

      let movedAny = false;
      const sortedKeys = Array.from(loadMap.keys()).sort();
      for (const k of sortedKeys) {
        const [dt, zoneStr] = k.split('::');
        const zone = zoneStr as StorageZone;
        const zoneCap = getZoneCap(zone);
        if (!(zoneCap > 0)) continue;
        let excess = (loadMap.get(k) || 0) - zoneCap;
        if (excess <= 0) continue;

        // 이 날짜/온도대에서 다음 슬롯으로 안전하게 밀 수 있는 품목 선별 (15박스 이상 대용량 또는 수동상한 품목만)
        const candidates = working
          .map((w) => {
            if (w.input.totalOrderBoxes < 15 && w.capSource !== 'manual') return null;
            const sIdx = w.dates.indexOf(dt);
            if (sIdx < 0 || sIdx >= w.dates.length - 1) return null;
            const curQty = w.slotQtys[sIdx];
            if (curQty <= 0) return null;
            // 전 차수 누적 하한선(오후 입고 안전선) 아래로는 절대 이월 금지
            let cumUpToSlot = 0;
            for (let j = 0; j <= sIdx; j++) cumUpToSlot += w.slotQtys[j];
            const floorCum = w.minCumulativeBoxes[sIdx] ?? (sIdx === 0 ? w.minFirstBoxes : 0);
            const movable = Math.min(curQty, Math.max(0, cumUpToSlot - floorCum));
            if (movable < w.minSplitChunk) return null;
            return { w, sIdx, movable };
          })
          .filter((x): x is { w: WorkingItem; sIdx: number; movable: number } => Boolean(x))
          .sort((a, b) => {
            // 1순위: 매일 입고 거래처
            if (a.w.isDailyVendor !== b.w.isDailyVendor) return a.w.isDailyVendor ? -1 : 1;
            // 2순위: 재고 버팀일수가 가장 넉넉한 품목
            if (b.w.input.stockDays !== a.w.input.stockDays) {
              return b.w.input.stockDays - a.w.input.stockDays;
            }
            // 3순위: 물량이 큰 품목
            return b.movable - a.movable;
          });

        for (const cand of candidates) {
          if (excess <= 0) break;
          const nextDate = cand.w.dates[cand.sIdx + 1];
          const nextKey = `${nextDate}::${zone}`;
          const nextRoom = Math.max(0, zoneCap - (loadMap.get(nextKey) || 0));
          // 다음 날도 이미 꽉 찼으면 무리하게 넘기지 않음 (단, 다음 날 부하가 오늘보다 확실히 적으면 분산)
          const todayLoad = loadMap.get(k) || 0;
          const nextLoad = loadMap.get(nextKey) || 0;
          const maxHelpfulShift =
            nextRoom > 0 ? nextRoom : nextLoad + cand.w.minSplitChunk < todayLoad ? Math.floor((todayLoad - nextLoad) / 2) : 0;
          if (maxHelpfulShift < cand.w.minSplitChunk) continue;

          // 이동 대상 슬롯(sIdx + 1)에서도 품목 자체의 1회 상한(effectiveCap)을 초과하지 않도록 보호
          const itemRoomNext = cand.w.effectiveCap
            ? Math.max(0, cand.w.effectiveCap - cand.w.slotQtys[cand.sIdx + 1])
            : Infinity;
          const shift = Math.min(excess, cand.movable, maxHelpfulShift, itemRoomNext);
          if (shift < cand.w.minSplitChunk) continue;

          cand.w.slotQtys[cand.sIdx] -= shift;
          cand.w.slotQtys[cand.sIdx + 1] += shift;
          if (cand.w.capSource === 'none') cand.w.capSource = 'zone_cap';
          loadMap.set(k, todayLoad - shift);
          loadMap.set(nextKey, nextLoad + shift);
          excess -= shift;
          movedAny = true;
        }
      }
      if (!movedAny) break;
    }
  }

  // ── 최종 결과 조립 + 입고일별 창고 부하 집계 ──
  const dailyMap = new Map<
    string,
    { cold: number; frozen: number; ambient: number; itemCount: number }
  >();
  let splitItemCount = 0;
  let shiftedBoxesTotal = 0;

  for (const w of working) {
    const legs: SplitDeliveryLeg[] = [];
    for (let s = 0; s < w.dates.length; s++) {
      const q = w.slotQtys[s];
      if (q <= 0) continue;
      const dt = w.dates[s];
      legs.push({
        deliveryDate: dt,
        weekday: getWeekdayCharYmd(dt),
        qty: q,
        isFirst: s === 0,
        isFloorProtected: s === 0 && w.minFirstBoxes > 0 && q <= w.minFirstBoxes,
      });

      const agg = dailyMap.get(dt) || { cold: 0, frozen: 0, ambient: 0, itemCount: 0 };
      agg[w.zone] += q;
      agg.itemCount += 1;
      dailyMap.set(dt, agg);
    }

    const isSplit = legs.length >= 2;
    if (isSplit) {
      splitItemCount += 1;
      shiftedBoxesTotal += legs.slice(1).reduce((s, l) => s + l.qty, 0);
    }

    let reason = '';
    if (isSplit) {
      if (w.capSource === 'manual') {
        reason = `수동 1회 상한(${w.effectiveCap}b) 기준 ${legs.length}회 분할`;
      } else if (w.capSource === 'history_p80') {
        reason = `최근 입고실적 P80(${w.effectiveCap}b) 기준 ${legs.length}회 분할`;
      } else if (w.capSource === 'daily_auto') {
        reason = `매일입고 대용량 자동 평준화(${w.effectiveCap}b/일) ${legs.length}회 분할`;
      } else if (w.capSource === 'zone_cap') {
        reason = `${getStorageZoneLabel(w.zone)} 일일 한도 초과 방지 평준화`;
      }
      if (w.minFirstBoxes > 0 && legs[0] && legs[0].qty <= w.minFirstBoxes) {
        reason += ` · 1차 결품방지(${w.minFirstBoxes}b) 확보`;
      }
    }

    itemPlans[w.input.rowId] = {
      rowId: w.input.rowId,
      productId: w.input.productId,
      zone: w.zone,
      totalBoxes: w.input.totalOrderBoxes,
      isSplit,
      eligibleSlotCount: w.dates.length,
      minFirstBoxes: w.minFirstBoxes,
      effectiveCap: w.effectiveCap,
      capSource: w.capSource,
      reason,
      legs,
    };
  }

  // 비활성/미분할(config.enabled=false) 항목도 dailyMap에 합산
  if (!config.enabled) {
    for (const plan of Object.values(itemPlans)) {
      for (const leg of plan.legs) {
        if (leg.qty <= 0) continue;
        const agg = dailyMap.get(leg.deliveryDate) || { cold: 0, frozen: 0, ambient: 0, itemCount: 0 };
        agg[plan.zone] += leg.qty;
        agg.itemCount += 1;
        dailyMap.set(leg.deliveryDate, agg);
      }
    }
  }

  const dailyLoad: DailyWarehouseLoad[] = Array.from(dailyMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([deliveryDate, agg]) => ({
      deliveryDate,
      weekday: getWeekdayCharYmd(deliveryDate),
      cold: agg.cold,
      frozen: agg.frozen,
      ambient: agg.ambient,
      total: agg.cold + agg.frozen + agg.ambient,
      coldOver: caps.cold > 0 && agg.cold > caps.cold,
      frozenOver: caps.frozen > 0 && agg.frozen > caps.frozen,
      ambientOver: caps.ambient > 0 && agg.ambient > caps.ambient,
      itemCount: agg.itemCount,
    }));

  const overCapDateCount = dailyLoad.filter(
    (d) => d.coldOver || d.frozenOver || d.ambientOver
  ).length;

  return {
    itemPlans,
    dailyLoad,
    splitItemCount,
    shiftedBoxesTotal,
    overCapDateCount,
  };
}

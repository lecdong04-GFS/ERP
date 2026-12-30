'use client';

import React, { useMemo, useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Film,
  Minus,
  Plus,
  RefreshCw,
  ShieldAlert,
  TrendingUp,
  X,
} from 'lucide-react';
import { SimReplayPlayer } from './SimReplayPlayer';
import {
  addDaysYmd,
  getDisplayUnit,
  getOrderAllowedDays,
  getWeekdayCharYmd,
  parseDeliveryDays,
  parseLeadTimeDays,
  SheetRowInput,
} from '@/lib/gfs/orderCalc';
import {
  buildRollingWeekPlan,
  PlannedSplitLeg,
  resolveOrderArrivalDate,
  resolveSimOpeningBags,
  SimulationArrivalMode,
  simulateItemInventory,
  simulateVirtualOrderPlan,
  VirtualOrderEvent,
} from '@/lib/gfs/itemSimulation';
import { getKrHolidayName, isKrHoliday } from '@/lib/gfs/krHolidays';

const DAY_LABELS = ['월', '화', '수', '목', '금', '토', '일'] as const;

function getMon0Dow(ymd: string): number {
  const dt = new Date(`${ymd}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return 0;
  return (dt.getUTCDay() + 6) % 7;
}

export interface ItemSimulationFormulaInfo {
  targetDayDate: string;
  targetDayIdx: number;
  targetDays: number;
  masterOrderDays: number;
  lossRate: number;
  targetStock: number;
  totalStock: number;
  shortageBags: number;
  suggestedBoxes: number;
  autoDayQty: number;
}

interface ItemSimulationDrawerProps {
  open: boolean;
  onClose: () => void;
  row: SheetRowInput | null;
  startDate: string;
  weekDates: string[];
  /** 현재 발주표의 월(0)~일(6) 수량 (미확정/계획) */
  unconfirmedWeekBoxes: number[];
  /** 월(0)~일(6) 기확정 여부 */
  confirmedDayFlags: boolean[];
  /** 미확정 분할발주 레그 (납기일별 개별 반영) */
  plannedSplitLegs?: PlannedSplitLeg[];
  /** 월(0)~일(6) 미확정 분할 내역 (카드 하단 표시용) */
  unconfirmedWeekSplitLegs?: Array<Array<{ deliveryDate: string; boxes: number }>>;
  /** 월(0)~일(6) 기확정 PO 발주 수량 합계 */
  confirmedWeekBoxes?: number[];
  /** 월(0)~일(6) 기확정 PO 납기별 내역 */
  confirmedWeekLegs?: Array<Array<{ deliveryDate: string; boxes: number }>>;
  weekdayFactors?: number[];
  weekdayNote?: string;
  /** 메인 발주표에서 계산된 추천 수량 근거 정보 */
  formulaInfo?: ItemSimulationFormulaInfo | null;
  /** 발주표 특정 날짜의 수량을 직접 반영하는 콜백 */
  onApplyDayBoxes: (dateStr: string, productId: number, newBoxes: number) => void;
  /** 이번 주 요일별 미확정 발주 수량을 실제 발주서(PurchaseOrder)로 일괄 생성·병합 */
  onCommitWeekOrders?: (
    entries: Array<{ orderDate: string; boxes: number; deliveryDate?: string }>
  ) => Promise<{ ok: boolean; message: string }>;
  /** 드로어 오픈 시 애니메이션 시뮬레이션 자동 재생 여부 */
  autoPlayReplay?: boolean;
  /** 메인 화면 발주 전략 모드('tight' | 'standard' | 'safety') 연동 */
  strategyMode?: 'tight' | 'standard' | 'safety';
}

export function ItemSimulationDrawer({
  open,
  onClose,
  row,
  startDate,
  weekDates,
  unconfirmedWeekBoxes,
  confirmedDayFlags,
  plannedSplitLegs = [],
  unconfirmedWeekSplitLegs = [],
  confirmedWeekBoxes = [],
  confirmedWeekLegs = [],
  weekdayFactors,
  weekdayNote,
  formulaInfo,
  onApplyDayBoxes,
  onCommitWeekOrders,
  autoPlayReplay = false,
  strategyMode = 'standard',
}: ItemSimulationDrawerProps) {
  const defaultSafetyDays = strategyMode === 'tight' ? 1.0 : strategyMode === 'safety' ? 2.0 : 1.25;
  const useWhBuffer = strategyMode !== 'tight';
  const [arrivalMode, setArrivalMode] = useState<SimulationArrivalMode>('afternoon');
  const [usageMultiplier, setUsageMultiplier] = useState<number>(1.0);
  const [useWeekdayPattern, setUseWeekdayPattern] = useState<boolean>(true);
  const [excludedPoIds, setExcludedPoIds] = useState<number[]>([]);
  const [isCommittingWeek, setIsCommittingWeek] = useState<boolean>(false);
  const [commitBanner, setCommitBanner] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [rollingSafetyDays, setRollingSafetyDays] = useState<number>(defaultSafetyDays);
  const [showReplay, setShowReplay] = useState<boolean>(true);

  React.useEffect(() => {
    setCommitBanner(null);
    if (open) {
      setRollingSafetyDays(strategyMode === 'tight' ? 1.0 : strategyMode === 'safety' ? 2.0 : 1.25);
    }
    if (open && autoPlayReplay) {
      setShowReplay(true);
    }
  }, [row?.id, open, autoPlayReplay, strategyMode]);

  const confirmedOrderDates = useMemo(
    () => weekDates.filter((_, idx) => Boolean(confirmedDayFlags[idx])),
    [weekDates, confirmedDayFlags]
  );

  const rollingPlan = useMemo(() => {
    if (!row) return null;
    return buildRollingWeekPlan({
      row,
      startDate,
      minSafetyDays: rollingSafetyDays,
      arrivalMode,
      usageMultiplier,
      weekdayFactors: useWeekdayPattern ? weekdayFactors : undefined,
      confirmedOrderDates,
      excludedPoIds,
      useWarehouseBuffer: useWhBuffer,
    });
  }, [
    row,
    startDate,
    rollingSafetyDays,
    arrivalMode,
    usageMultiplier,
    useWeekdayPattern,
    weekdayFactors,
    confirmedOrderDates,
    excludedPoIds,
    useWhBuffer,
  ]);

  const sim = useMemo(() => {
    if (!row) return null;
    return simulateItemInventory({
      row,
      startDate,
      weekDates,
      unconfirmedWeekBoxes,
      confirmedDayFlags,
      plannedSplitLegs,
      arrivalMode,
      usageMultiplier,
      weekdayFactors: useWeekdayPattern ? weekdayFactors : undefined,
      excludedPoIds,
      horizonDays: 10,
    });
  }, [
    row,
    startDate,
    weekDates,
    unconfirmedWeekBoxes,
    confirmedDayFlags,
    plannedSplitLegs,
    arrivalMode,
    usageMultiplier,
    useWeekdayPattern,
    weekdayFactors,
    excludedPoIds,
  ]);

  const baselineSim = useMemo(() => {
    if (!row) return null;
    return simulateItemInventory({
      row,
      startDate,
      weekDates,
      unconfirmedWeekBoxes: weekDates.map(() => 0),
      confirmedDayFlags,
      plannedSplitLegs: [],
      arrivalMode,
      usageMultiplier,
      weekdayFactors: useWeekdayPattern ? weekdayFactors : undefined,
      excludedPoIds,
      horizonDays: 10,
    });
  }, [
    row,
    startDate,
    weekDates,
    confirmedDayFlags,
    arrivalMode,
    usageMultiplier,
    useWeekdayPattern,
    weekdayFactors,
    excludedPoIds,
  ]);

  const autoZeroShortPlan = useMemo(() => {
    if (!row) return null;
    const daily = Math.max(0, Number(row.dailyUsage) || 0);
    if (daily <= 0 || row.isReplaced || row.isDormant) return null;
    return simulateVirtualOrderPlan({
      row,
      startDate,
      horizonDays: 10,
      arrivalMode,
      usageMultiplier,
      weekdayFactors: useWeekdayPattern ? weekdayFactors : undefined,
      safetyBufferDays: rollingSafetyDays,
      excludedPoIds,
      confirmedOrderDates,
      useWarehouseBuffer: useWhBuffer,
    });
  }, [
    row,
    startDate,
    arrivalMode,
    usageMultiplier,
    useWeekdayPattern,
    weekdayFactors,
    rollingSafetyDays,
    excludedPoIds,
    confirmedOrderDates,
    useWhBuffer,
  ]);

  const unitLabel = getDisplayUnit(row?.unit);

  // 다음 재발주 마지노선 자동 역산
  const nextReorderGuide = useMemo(() => {
    if (!row || !sim) return null;
    const lead =
      row.leadDays && row.leadDays > 0 ? row.leadDays : parseLeadTimeDays(row.orderCycle);
    const arrivalMask = parseDeliveryDays(row.supplier || '', row.orderDay);
    const allowedOrder = getOrderAllowedDays(
      row.supplier || '',
      row.orderDay,
      row.orderCycle,
      lead
    );

    if (sim.shortageCount === 0 || !sim.firstShortageDate) {
      return {
        type: 'safe' as const,
        isToday: false,
        headline: '향후 10일 전 구간 안전합니다',
        detail: `최소 기말재고 ${sim.minClosingBags.toLocaleString()}${unitLabel} (${(
          sim.minClosingBags / Math.max(1, Number(row.packUnit) || 1)
        ).toFixed(1)}박스) 유지`,
      };
    }

    const firstShort = sim.firstShortageDate;
    const shortDow = getWeekdayCharYmd(firstShort);
    const canCover = (arr: string) =>
      arrivalMode === 'afternoon' ? arr < firstShort : arr <= firstShort;

    let latestValidOrderDate: string | null = null;
    let latestValidArrivalDate: string | null = null;
    let firstTooLateOrderDate: string | null = null;
    let firstTooLateArrivalDate: string | null = null;

    for (let d = 0; d <= 12; d++) {
      const od = addDaysYmd(startDate, d);
      if (od > firstShort) break;
      if (!allowedOrder[getMon0Dow(od)] || isKrHoliday(od)) continue;
      const arr = resolveOrderArrivalDate(od, lead, arrivalMask);
      if (!arr) continue;
      if (canCover(arr)) {
        latestValidOrderDate = od;
        latestValidArrivalDate = arr;
      } else if (!firstTooLateOrderDate) {
        firstTooLateOrderDate = od;
        firstTooLateArrivalDate = arr;
      }
    }

    if (latestValidOrderDate && latestValidArrivalDate) {
      const odStr = `${latestValidOrderDate.slice(5)}(${getWeekdayCharYmd(latestValidOrderDate)})`;
      const arrStr = `${latestValidArrivalDate.slice(5)}(${getWeekdayCharYmd(latestValidArrivalDate)})`;
      const lateHint =
        firstTooLateOrderDate && firstTooLateArrivalDate
          ? `${firstTooLateOrderDate.slice(5)}(${getWeekdayCharYmd(firstTooLateOrderDate)})에 넣으면 ${firstTooLateArrivalDate.slice(5)}(${getWeekdayCharYmd(firstTooLateArrivalDate)}) 도착으로 ${firstShort.slice(5)}(${shortDow}) 쇼트 발생`
          : `${firstShort.slice(5)}(${shortDow}) 쇼트 방지를 위해 ${arrStr}까지 입고 필요`;

      return {
        type: 'deadline' as const,
        isToday: latestValidOrderDate === startDate,
        headline: `다음 재발주 마지노선: ${odStr} 필수 (${arrStr} 입고)`,
        detail: lateHint,
      };
    }

    return {
      type: 'urgent' as const,
      isToday: true,
      headline: `신규 발주로는 ${firstShort.slice(5)}(${shortDow}) 쇼트 방어 불가`,
      detail: `리드타임(D-${lead}) 내 입고 불가 — 긴급 직납 또는 현장 실재고 재확인 필요`,
    };
  }, [row, sim, startDate, arrivalMode]);

  if (!open || !row || !sim) return null;

  const pack = Math.max(1, Number(row.packUnit) || 1);
  const leadDays =
    row.leadDays && row.leadDays > 0 ? row.leadDays : parseLeadTimeDays(row.orderCycle);
  const allowedOrderDays = getOrderAllowedDays(
    row.supplier || '',
    row.orderDay,
    row.orderCycle,
    leadDays
  );
  const openingBags = resolveSimOpeningBags(row, startDate);
  const pendingList = (row.pendingDetails || []).filter((p) => Number(p.remainQty) > 0);

  const activeDayIdx =
    formulaInfo?.targetDayIdx !== undefined
      ? formulaInfo.targetDayIdx
      : Math.max(0, weekDates.indexOf(startDate));
  const activeDayDate = formulaInfo?.targetDayDate || weekDates[activeDayIdx] || startDate;
  const activeDayConfirmed = Boolean(confirmedDayFlags[activeDayIdx]);
  const activeDayAllowed = Boolean(allowedOrderDays[activeDayIdx]);
  const activeDayBoxes = Number(unconfirmedWeekBoxes[activeDayIdx]) || 0;
  const activeDaySplitLegs = unconfirmedWeekSplitLegs[activeDayIdx] || [];
  const activeDayIsSplit = !activeDayConfirmed && activeDaySplitLegs.length >= 2;
  const canEditActiveDay =
    !activeDayConfirmed && !activeDayIsSplit && activeDayAllowed && activeDayDate >= startDate;

  const dailyUsage = Math.round((Number(row.dailyUsage) || 0) * 10) / 10;
  const effectiveTargetDays =
    formulaInfo?.targetDays ?? (Number((row as any).targetOrderDays || row.days) || leadDays + 2);
  const masterOrderDays =
    formulaInfo?.masterOrderDays ?? (Number((row as any).targetOrderDays || row.days) || effectiveTargetDays);
  const lossRate = formulaInfo?.lossRate ?? 1.0;
  const targetStock =
    formulaInfo?.targetStock ?? Math.round(dailyUsage * effectiveTargetDays * lossRate);
  const currentStockBags = Math.round(Number(row.currentStock) || 0);
  const incomingBags = Math.round(Number(row.incoming) || 0);
  const totalStock = formulaInfo?.totalStock ?? currentStockBags + incomingBags;
  const shortageBags = formulaInfo?.shortageBags ?? Math.max(0, targetStock - totalStock);
  const suggestedBoxes =
    formulaInfo?.suggestedBoxes ?? (shortageBags > 0 ? Math.ceil(shortageBags / pack) : 0);
  const recommendedTodayBoxes = formulaInfo?.autoDayQty ?? suggestedBoxes;
  const isWeekendBoosted = effectiveTargetDays > masterOrderDays + 0.05;

  const togglePo = (poId: number) => {
    setExcludedPoIds((prev) =>
      prev.includes(poId) ? prev.filter((id) => id !== poId) : [...prev, poId]
    );
  };

  const handleApplyFix = () => {
    const fix = sim.recommendedFix;
    if (!fix || !fix.canFixWithNewOrder || fix.addBoxes <= 0) return;
    const curBoxes = Number(unconfirmedWeekBoxes[fix.targetOrderDowIdx]) || 0;
    onApplyDayBoxes(fix.targetOrderDate, row.id, curBoxes + fix.addBoxes);
  };

  const updateActiveDayBoxes = (next: number) => {
    if (!canEditActiveDay) return;
    onApplyDayBoxes(activeDayDate, row.id, Math.max(0, Math.round(next)));
  };

  const handleApplyAutoPlan = (orders: VirtualOrderEvent[]) => {
    const byDate = new Map<string, number>();
    for (const ev of orders) {
      byDate.set(ev.orderDate, (byDate.get(ev.orderDate) || 0) + ev.boxes);
    }
    let appliedDays = 0;
    let appliedBoxes = 0;
    weekDates.forEach((dStr, idx) => {
      if (!dStr || dStr < startDate || confirmedDayFlags[idx] || !allowedOrderDays[idx] || isKrHoliday(dStr)) return;
      const qty = byDate.get(dStr) || 0;
      onApplyDayBoxes(dStr, row.id, qty);
      if (qty > 0) {
        appliedDays++;
        appliedBoxes += qty;
      }
    });
    setCommitBanner({
      kind: 'ok',
      text:
        appliedDays > 0
          ? `무쇼트 자동안 반영 완료 (${appliedDays}일 · ${appliedBoxes}b). 실제 발주서에 저장하려면 아래 [요일별 발주 반영]을 눌러주세요.`
          : '이번 주에 새로 추가할 발주 수량이 없습니다 (차주 예정분 포함).',
    });
  };

  const maxGaugeBags = Math.max(
    1,
    dailyUsage * 4,
    ...sim.days.map((d) => Math.max(0, d.closingBags))
  );

  return (
    <div
      className="fixed inset-0 z-[220] flex justify-end bg-slate-900/35 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        className="flex h-full w-full max-w-[840px] flex-col bg-white shadow-2xl overflow-x-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header — 차분한 화이트 모노톤 + 선명한 타이포 */}
        <div className="shrink-0 flex items-start justify-between border-b border-slate-200 bg-white px-6 py-4">
          <div className="min-w-0 pr-4">
            <div className="flex flex-wrap items-center gap-2 text-[12.5px] font-semibold text-slate-500">
              <span className="text-slate-900 font-bold">10일 재고 시뮬레이션</span>
              <span>·</span>
              <span>
                {row.supplier || '거래처 미지정'} · D-{leadDays} ({row.orderDay || '요일미정'})
              </span>
            </div>
            <h2 className="mt-1 text-[20px] font-bold leading-snug text-slate-900 tracking-tight break-keep">
              {row.name}
            </h2>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13.5px] text-slate-600">
              <span>
                기초재고{' '}
                <strong className="font-bold text-slate-900 tabular-nums">
                  {openingBags.toLocaleString()}{unitLabel}
                </strong>{' '}
                <span className="text-slate-500">({(openingBags / pack).toFixed(1)}박스)</span>
              </span>
              <span>
                일소진{' '}
                <strong className="font-bold text-slate-900 tabular-nums">
                  {dailyUsage.toLocaleString()}{unitLabel}/일
                </strong>
              </span>
              <span>
                입수{' '}
                <strong className="font-bold text-slate-900 tabular-nums">
                  {pack}{unitLabel}/박스
                </strong>
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded-lg border border-slate-200 bg-white p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
            aria-label="닫기"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body — 차분한 여백 + 좌우 스크롤 ZERO */}
        <div className="flex-1 overflow-y-auto overflow-x-hidden bg-slate-50/60 p-5 space-y-4">
          {/* ⓪ 애니메이션 시뮬레이션 리플레이 (추천 vs 미발주 한눈에 재생) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => setShowReplay((v) => !v)}
                className="inline-flex items-center gap-1.5 text-[13px] font-bold text-slate-800 hover:text-indigo-700 cursor-pointer"
              >
                <Film className="h-4 w-4 text-indigo-600" />
                <span>시뮬레이션 영상 리플레이</span>
                <span className="text-[11px] font-medium text-slate-400">
                  (추천안 vs 미발주 비교)
                </span>
                {showReplay ? (
                  <ChevronUp className="h-3.5 w-3.5 text-slate-400" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
                )}
              </button>
              <span className="text-[11px] font-medium text-slate-400">
                실시간 로컬 엔진 · API 지연 없음
              </span>
            </div>
            {showReplay && (
              <SimReplayPlayer
                itemName={row.name}
                unitLabel={unitLabel}
                packUnit={pack}
                dailyUsage={dailyUsage}
                safetyFloorBags={rollingPlan?.safetyFloorBags || 0}
                minSafetyDays={rollingSafetyDays}
                plannedDays={sim.days}
                autoPlan={autoZeroShortPlan}
                baselineDays={baselineSim?.days}
                autoPlay={autoPlayReplay}
                onApplyAutoPlan={handleApplyAutoPlan}
                aiContext={{
                  leadDays,
                  orderDay: row.orderDay || undefined,
                  warehouse: row.warehouse || undefined,
                  supplier: row.supplier || undefined,
                  currentStockBags: currentStockBags,
                  incomingBags: incomingBags,
                  consumedSinceSnap: Math.max(0, Number(row.consumedSinceSnap) || 0),
                  targetOrderDays: Number(effectiveTargetDays.toFixed(1)),
                  lossRate: rollingPlan?.lossRate ?? lossRate,
                  pendingPoCount: pendingList.length,
                  rollingTotalBoxes: rollingPlan?.totalBoxes,
                  rollingDays: rollingPlan?.days.map((d) => ({
                    orderDate: d.orderDate,
                    weekday: d.weekday,
                    recommendedBoxes: d.recommendedBoxes,
                    arrivalDate: d.arrivalDate || undefined,
                  })),
                }}
              />
            )}
          </div>

          {/* ① 추천 수량 계산 근거 + 즉석 박스 조절 */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[14.5px] font-bold text-slate-900">추천 수량 계산식</span>
              <span className="text-[12.5px] font-semibold text-slate-600">
                {isWeekendBoosted
                  ? `주말·공백 방어 ${Number(effectiveTargetDays.toFixed(1))}일 적용 (기본 ${Number(masterOrderDays.toFixed(1))}일)`
                  : `목표 발주일수 ${Number(effectiveTargetDays.toFixed(1))}일 기준`}
                {lossRate > 1.001 ? ` · 여유 ×${lossRate.toFixed(2)}` : ''}
              </span>
            </div>

            {/* 3단계 가로 수식 블록 (깔끔한 모노톤) */}
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr_auto_1.05fr] items-stretch gap-2">
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 flex flex-col justify-between">
                <div className="text-[12px] font-semibold text-slate-500">① 목표 필요량</div>
                <div className="mt-1 text-[13px] text-slate-700 tabular-nums">
                  {dailyUsage.toLocaleString()}{unitLabel} × {Number(effectiveTargetDays.toFixed(1))}일
                </div>
                <div className="mt-0.5 text-[18px] font-bold text-slate-900 tabular-nums">
                  {targetStock.toLocaleString()}
                  <span className="ml-0.5 text-[13px] font-medium text-slate-500">{unitLabel}</span>
                </div>
              </div>

              <div className="hidden sm:flex items-center justify-center text-[18px] font-semibold text-slate-400 px-0.5">
                −
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 flex flex-col justify-between">
                <div className="text-[12px] font-semibold text-slate-500">② 현재 확보재고</div>
                <div className="mt-1 text-[13px] text-slate-700 tabular-nums">
                  현재 {currentStockBags.toLocaleString()} + 기발주 {incomingBags.toLocaleString()}
                </div>
                <div className="mt-0.5 text-[18px] font-bold text-slate-900 tabular-nums">
                  {totalStock.toLocaleString()}
                  <span className="ml-0.5 text-[13px] font-medium text-slate-500">{unitLabel}</span>
                </div>
              </div>

              <div className="hidden sm:flex items-center justify-center text-[18px] font-semibold text-slate-400 px-0.5">
                =
              </div>

              <div className="rounded-lg border border-slate-900/15 bg-slate-900/[0.03] px-3.5 py-2.5 flex flex-col justify-between">
                <div className="text-[12px] font-semibold text-slate-600">③ 부족 → 추천 발주</div>
                <div className="mt-1 text-[13px] text-slate-700 tabular-nums">
                  {shortageBags > 0
                    ? `${shortageBags.toLocaleString()}${unitLabel} ÷ ${pack}${unitLabel}/박`
                    : `부족 0${unitLabel} (재고 충분)`}
                </div>
                <div className="mt-0.5 text-[18px] font-bold text-slate-900 tabular-nums">
                  {recommendedTodayBoxes.toLocaleString()}
                  <span className="ml-0.5 text-[13.5px] font-semibold text-slate-700">박스</span>
                  {suggestedBoxes !== recommendedTodayBoxes && suggestedBoxes > 0 && (
                    <span className="ml-1.5 text-[12px] font-medium text-slate-500">
                      (주간 {suggestedBoxes}b)
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* 금일 발주 수량 스텝퍼 (시력 배려 대형 버튼 · 차분한 차콜 톤) */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
              <div>
                <div className="text-[14px] font-bold text-slate-900">
                  {activeDayDate.slice(5)}({getWeekdayCharYmd(activeDayDate)}) 발주량 조절
                </div>
                <div className="text-[12.5px] text-slate-500">
                  {activeDayConfirmed
                    ? '이미 확정된 요일입니다'
                    : activeDayIsSplit
                    ? '분할발주 적용 중 — 수정은 메인 표의 [분할] 버튼에서 진행하세요'
                    : !activeDayAllowed
                    ? '오늘 발주 가능 요일이 아닙니다'
                    : '조절하면 아래 10일 표가 바로 바뀝니다'}
                </div>
              </div>

              <div className="flex items-center gap-2">
                {canEditActiveDay ? (
                  <>
                    <button
                      type="button"
                      onClick={() => updateActiveDayBoxes(activeDayBoxes - 1)}
                      disabled={activeDayBoxes <= 0}
                      className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-800 hover:bg-slate-100 disabled:opacity-35 cursor-pointer"
                      aria-label="1박스 감소"
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min={0}
                        value={activeDayBoxes}
                        onChange={(e) => updateActiveDayBoxes(Number(e.target.value) || 0)}
                        className="h-10 w-16 rounded-lg border border-slate-400 bg-white text-center text-[18px] font-bold text-slate-900 tabular-nums focus:border-slate-900 focus:outline-none"
                      />
                      <span className="text-[14px] font-bold text-slate-800">박스</span>
                      <span className="text-[12.5px] text-slate-500 tabular-nums">
                        ({(activeDayBoxes * pack).toLocaleString()}{unitLabel})
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => updateActiveDayBoxes(activeDayBoxes + 1)}
                      className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-900 text-white hover:bg-slate-800 cursor-pointer"
                      aria-label="1박스 증가"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                    {activeDayBoxes !== recommendedTodayBoxes && (
                      <button
                        type="button"
                        onClick={() => updateActiveDayBoxes(recommendedTodayBoxes)}
                        className="ml-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-[12.5px] font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer whitespace-nowrap"
                      >
                        추천({recommendedTodayBoxes}b)
                      </button>
                    )}
                  </>
                ) : activeDayIsSplit ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded-lg bg-indigo-600 px-2.5 py-1 text-[13px] font-bold text-white tabular-nums">
                      분할 합계 {activeDayBoxes}b
                    </span>
                    {activeDaySplitLegs.map((leg, idx) => (
                      <span
                        key={`${leg.deliveryDate}-${idx}`}
                        className="rounded-md border border-indigo-200 bg-indigo-50 px-2 py-1 text-[12px] font-bold text-indigo-800 tabular-nums"
                      >
                        {leg.deliveryDate.slice(5)} · {leg.boxes}b
                      </span>
                    ))}
                  </div>
                ) : (
                  <span className="rounded-lg bg-slate-100 px-3 py-1.5 text-[13px] font-semibold text-slate-600">
                    {activeDayConfirmed ? '기확정 완료' : '비발주 요일'}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* ② 다음 재발주 마지노선 가이드 (절제된 좌측 포인트 라인) */}
          {nextReorderGuide && (
            <div
              className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3.5 border-l-4 ${
                nextReorderGuide.type === 'safe'
                  ? 'border-l-sky-500'
                  : nextReorderGuide.type === 'deadline' && !nextReorderGuide.isToday
                  ? 'border-l-amber-500'
                  : 'border-l-rose-600'
              }`}
            >
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                {nextReorderGuide.type === 'safe' ? (
                  <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-sky-500" />
                ) : nextReorderGuide.type === 'deadline' && !nextReorderGuide.isToday ? (
                  <CalendarClock className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
                ) : (
                  <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
                )}
                <div className="min-w-0">
                  <div className="text-[15px] font-bold leading-snug text-slate-900">
                    {nextReorderGuide.headline}
                  </div>
                  <div className="mt-0.5 text-[13.5px] leading-snug text-slate-600">
                    {nextReorderGuide.detail}
                  </div>
                </div>
              </div>

              {sim.shortageCount > 0 &&
                sim.recommendedFix?.canFixWithNewOrder &&
                sim.recommendedFix.addBoxes > 0 && (
                  <button
                    type="button"
                    onClick={handleApplyFix}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-[13px] font-bold text-white hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    +{sim.recommendedFix.addBoxes}박스 보정
                  </button>
                )}
            </div>
          )}

          {/* 시나리오 옵션 바 (절제된 세그먼트 스타일) */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <Clock className="h-4 w-4 text-slate-400" />
              <span className="text-[13px] font-semibold text-slate-600 mr-1">입고:</span>
              <div className="inline-flex rounded-lg bg-slate-100 p-0.5">
                <button
                  type="button"
                  onClick={() => setArrivalMode('afternoon')}
                  className={`rounded-md px-2.5 py-1 text-[13px] font-semibold transition cursor-pointer ${
                    arrivalMode === 'afternoon'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  오후 (안전)
                </button>
                <button
                  type="button"
                  onClick={() => setArrivalMode('morning')}
                  className={`rounded-md px-2.5 py-1 text-[13px] font-semibold transition cursor-pointer ${
                    arrivalMode === 'morning'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  오전
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <TrendingUp className="h-4 w-4 text-slate-400" />
              {weekdayFactors && weekdayFactors.length === 7 && (
                <button
                  type="button"
                  onClick={() => setUseWeekdayPattern((prev) => !prev)}
                  title={weekdayNote || '최근 14일 요일별 수주 비중 자동 반영'}
                  className={`rounded-lg border px-2.5 py-1 text-[13px] font-semibold transition cursor-pointer ${
                    useWeekdayPattern
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {useWeekdayPattern ? '요일패턴 ON' : '고정 100%'}
                </button>
              )}
              <div className="inline-flex rounded-lg bg-slate-100 p-0.5">
                {[
                  { label: '기본', val: 1.0 },
                  { label: '+10%', val: 1.1 },
                  { label: '+20%', val: 1.2 },
                ].map((opt) => (
                  <button
                    key={opt.val}
                    type="button"
                    onClick={() => setUsageMultiplier(opt.val)}
                    className={`rounded-md px-2.5 py-1 text-[13px] font-semibold transition cursor-pointer ${
                      usageMultiplier === opt.val
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* ③ 10일 시뮬레이션 테이블 — 차분한 화이트·슬레이트 + 큰 글씨 + 좌우 스크롤 ZERO */}
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            <table className="w-full table-fixed border-collapse">
              <colgroup>
                <col className="w-[15%]" />
                <col className="w-[11%]" />
                <col className="w-[16%]" />
                <col className="w-[10%]" />
                <col className="w-[12%]" />
                <col className="w-[23%]" />
                <col className="w-[13%]" />
              </colgroup>
              <thead>
                <tr className="border-b border-slate-200 bg-slate-100/80 text-slate-600 text-[13px]">
                  <th className="px-3 py-2.5 text-left font-bold">날짜</th>
                  <th className="px-2 py-2.5 text-right font-bold">기초</th>
                  <th className="px-2 py-2.5 text-right font-bold">입고(박스)</th>
                  <th className="px-2 py-2.5 text-right font-bold">소진</th>
                  <th className="px-2 py-2.5 text-right font-bold">입고전</th>
                  <th className="px-2.5 py-2.5 text-right font-bold">기말({unitLabel} · 버팀)</th>
                  <th className="px-2 py-2.5 text-center font-bold">상태</th>
                </tr>
              </thead>
              <tbody className="text-[13.5px] divide-y divide-slate-100">
                {sim.days.map((d) => {
                  const rowBg =
                    d.status === 'shortage'
                      ? 'bg-rose-50/45'
                      : d.status === 'warning'
                      ? 'bg-amber-50/35'
                      : d.isSunday
                      ? 'bg-slate-50/70'
                      : 'bg-white';
                  const leftAccent =
                    d.status === 'shortage'
                      ? 'border-l-[3px] border-l-rose-500'
                      : d.status === 'warning'
                      ? 'border-l-[3px] border-l-amber-400'
                      : 'border-l-[3px] border-l-transparent';
                  const gaugePct =
                    d.closingBags <= 0
                      ? 0
                      : Math.min(100, Math.round((d.closingBags / maxGaugeBags) * 100));
                  const barColor =
                    d.status === 'shortage'
                      ? 'bg-rose-500'
                      : d.status === 'warning'
                      ? 'bg-amber-400'
                      : 'bg-sky-400';

                  return (
                    <tr key={d.date} className={rowBg}>
                      <td className={`${leftAccent} px-3 py-2.5 font-semibold text-slate-900`}>
                        <div>
                          {d.date.slice(5)} ({d.weekday})
                        </div>
                        {(() => {
                          const hName = getKrHolidayName(d.date);
                          if (hName) {
                            return (
                              <span
                                className="inline-block rounded bg-rose-50 border border-rose-200 px-1 py-[1px] text-[10px] font-bold text-rose-700"
                                title={`${hName} — 발주 휴무 (입고는 정상 수령)`}
                              >
                                {hName}
                              </span>
                            );
                          }
                          if (d.isSunday) {
                            return <span className="text-[11.5px] font-medium text-slate-400">휴무</span>;
                          }
                          return null;
                        })()}
                      </td>
                      <td className="px-2 py-2.5 text-right tabular-nums text-slate-700">
                        {d.openingBags.toLocaleString()}
                      </td>
                      <td className="px-2 py-2.5 text-right tabular-nums">
                        {d.totalIncomingBoxes > 0 ? (
                          <div>
                            <div className="font-bold text-slate-900 text-[14px]">
                              +{d.totalIncomingBoxes}박스
                            </div>
                            <div className="text-[11.5px] text-slate-500">
                              {d.poIncomingBoxes > 0 ? `기발주 ${d.poIncomingBoxes}` : ''}
                              {d.poIncomingBoxes > 0 && d.plannedIncomingBoxes > 0 ? '+' : ''}
                              {d.plannedIncomingBoxes > 0 ? `신규 ${d.plannedIncomingBoxes}` : ''}
                            </div>
                          </div>
                        ) : (
                          <span className="text-slate-300">-</span>
                        )}
                      </td>
                      <td className="px-2 py-2.5 text-right tabular-nums text-slate-700">
                        -{d.expectedUsageBags.toLocaleString()}
                      </td>
                      <td
                        className={`px-2 py-2.5 text-right tabular-nums font-bold ${
                          d.beforeDeliveryBags < 0 ? 'text-rose-700' : 'text-slate-700'
                        }`}
                      >
                        {d.beforeDeliveryBags.toLocaleString()}
                      </td>
                      <td className="px-2.5 py-2.5 text-right tabular-nums">
                        <div
                          className={`font-bold text-[14px] ${
                            d.closingBags < 0 ? 'text-rose-700' : 'text-slate-900'
                          }`}
                        >
                          {d.closingBags.toLocaleString()}{unitLabel}{' '}
                          <span className="text-[12px] font-medium text-slate-500">
                            ({d.remainingDays}일)
                          </span>
                        </div>
                        <div className="mt-1 h-1 w-full rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-200 ${barColor}`}
                            style={{ width: `${gaugePct}%` }}
                          />
                        </div>
                      </td>
                      <td className="px-2 py-2.5 text-center">
                        {d.status === 'shortage' ? (
                          <span className="inline-block rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 text-[12px] font-bold text-rose-700 whitespace-nowrap">
                            {d.shortageReason === 'before_delivery' ? '입고전쇼트' : '쇼트'}
                          </span>
                        ) : d.status === 'warning' ? (
                          <span className="inline-block rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[12px] font-bold text-amber-800 whitespace-nowrap">
                            주의
                          </span>
                        ) : (
                          <span className="inline-block rounded-md border border-sky-200 bg-sky-50 px-2 py-0.5 text-[12px] font-bold text-sky-600 whitespace-nowrap">
                            안전
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* 이번 주 전체 요일별 수량 조정 + 실제 발주서 일괄 반영 */}
          {(() => {
            const committableEntries: Array<{
              orderDate: string;
              boxes: number;
              deliveryDate?: string;
            }> = [];
            const committableDateSet = new Set<string>();
            weekDates.forEach((dStr, i) => {
              if (!dStr || dStr < startDate || confirmedDayFlags[i] || !allowedOrderDays[i]) {
                return;
              }
              const legs = unconfirmedWeekSplitLegs[i] || [];
              if (legs.length > 0) {
                for (const leg of legs) {
                  if (leg.boxes > 0) {
                    committableEntries.push({
                      orderDate: dStr,
                      boxes: leg.boxes,
                      deliveryDate: leg.deliveryDate || undefined,
                    });
                    committableDateSet.add(dStr);
                  }
                }
              } else {
                const bx = Number(unconfirmedWeekBoxes[i]) || 0;
                if (bx > 0) {
                  committableEntries.push({ orderDate: dStr, boxes: bx });
                  committableDateSet.add(dStr);
                }
              }
            });
            const committableTotalBoxes = committableEntries.reduce((s, e) => s + e.boxes, 0);
            const committableDaysCount = committableDateSet.size;

            const handleCommitClick = async () => {
              if (!onCommitWeekOrders || committableEntries.length === 0 || isCommittingWeek) return;
              const summaryLines = committableEntries.map((e) => {
                const dow = getWeekdayCharYmd(e.orderDate);
                const delivText = e.deliveryDate
                  ? ` → 입고 ${e.deliveryDate.slice(5)}(${getWeekdayCharYmd(e.deliveryDate)})`
                  : '';
                return `• ${e.orderDate.slice(5)}(${dow}) 발주: ${e.boxes}박스${delivText}`;
              });
              const ok = window.confirm(
                `[${row.name}]\n\n아래 날짜별 발주 수량을 실제 발주서(PO)에 반영할까요?\n(같은 날짜 기존 발주서가 있으면 자동 병합됩니다.)\n\n${summaryLines.join('\n')}`
              );
              if (!ok) return;
              setIsCommittingWeek(true);
              setCommitBanner(null);
              try {
                const res = await onCommitWeekOrders(committableEntries);
                setCommitBanner({ kind: res.ok ? 'ok' : 'err', text: res.message });
              } catch (err: any) {
                setCommitBanner({
                  kind: 'err',
                  text: err?.message || '요일별 발주 반영 중 오류가 발생했습니다.',
                });
              } finally {
                setIsCommittingWeek(false);
              }
            };

            return (
          <>
          {/* ④-1 롤링 7일 자동 발주 추천 (최소 1.25일 방어 · D-1/D-2/D-3 + 입고일 반영) */}
          {rollingPlan && (
            <div className="mb-3 rounded-xl border border-indigo-200/80 bg-gradient-to-b from-indigo-50/45 to-white p-3.5">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[13px] font-bold text-slate-900">
                    롤링 7일 자동 발주 추천
                  </span>
                  <span className="rounded-md bg-white border border-indigo-200 px-1.5 py-0.5 text-[10.5px] font-bold text-indigo-700 tabular-nums">
                    D-{rollingPlan.leadDays} · 방어선 {rollingPlan.safetyFloorBags.toLocaleString()}
                    {getDisplayUnit(row.unit)}
                    {rollingPlan.lossRate > 1.001
                      ? ` (+${Math.round((rollingPlan.lossRate - 1) * 100)}%)`
                      : ''}
                  </span>
                  <span className="text-[11px] font-bold text-slate-600 tabular-nums">
                    합계 {rollingPlan.totalBoxes}b
                    {rollingPlan.totalAmount > 0 ? ` · ₩${rollingPlan.totalAmount.toLocaleString()}` : ''}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
                    {[1.0, 1.25, 1.5, 2.0].map((dVal) => (
                      <button
                        key={dVal}
                        type="button"
                        onClick={() => setRollingSafetyDays(dVal)}
                        className={`rounded-md px-2 py-0.5 text-[11px] font-bold transition cursor-pointer tabular-nums ${
                          rollingSafetyDays === dVal
                            ? 'bg-indigo-600 text-white'
                            : 'text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        {Number.isInteger(dVal) ? dVal.toFixed(1) : String(dVal)}일
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    disabled={rollingPlan.totalBoxes <= 0}
                    onClick={() => {
                      for (const day of rollingPlan.days) {
                        if (!day.isAllowedOrderDay || day.isConfirmed) continue;
                        onApplyDayBoxes(day.orderDate, row.id, day.recommendedBoxes);
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-[11.5px] font-black text-white shadow-2xs transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-400 cursor-pointer whitespace-nowrap"
                    title="롤링 7일 자동 추천 수량을 아래 입력칸 및 10일 시뮬레이션에 즉시 반영합니다"
                  >
                    추천안 적용
                  </button>
                </div>
              </div>
              {rollingPlan.hasUnreachableGap && rollingPlan.firstGapDate && (
                <div className="mb-2 flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11.5px] font-semibold text-amber-900">
                  <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                  <span>
                    {rollingPlan.firstGapDate.slice(5)}({getWeekdayCharYmd(rollingPlan.firstGapDate)})까지 리드타임 내 방어선({rollingSafetyDays.toFixed(1)}일) 미달 구간이 있습니다 — 기발주 조기입고 또는 긴급 조달을 확인하세요.
                  </span>
                </div>
              )}
              <div className="grid grid-cols-7 gap-1.5">
                {rollingPlan.days.map((d, idx) => {
                  const hasRec = d.recommendedBoxes > 0;
                  return (
                    <div
                      key={`roll-${d.orderDate}`}
                      className={`rounded-lg border px-1 py-1.5 text-center transition ${
                        d.isConfirmed
                          ? 'border-slate-200 bg-slate-100 text-slate-400'
                          : d.holidayName
                          ? 'border-rose-200 bg-rose-50/70 text-rose-600'
                          : hasRec
                          ? 'border-indigo-300 bg-white shadow-2xs ring-1 ring-inset ring-indigo-100'
                          : d.isAllowedOrderDay
                          ? 'border-slate-200 bg-white/80 text-slate-600'
                          : 'border-slate-100 bg-slate-50/70 text-slate-300'
                      }`}
                      title={
                        d.isConfirmed
                          ? `${d.orderDate}(${d.weekday}) 기확정`
                          : d.holidayName
                          ? `${d.orderDate}(${d.weekday}) ${d.holidayName} — 발주 휴무 (입고는 정상 수령)`
                          : d.isAllowedOrderDay
                          ? `${d.orderDate}(${d.weekday}) 발주 → ${d.arrivalDate}(${d.arrivalWeekday}) 입고 · 추천 ${d.recommendedBoxes}b${d.estAmount > 0 ? ` (₩${d.estAmount.toLocaleString()})` : ''}`
                          : `${d.orderDate}(${d.weekday}) 발주 불가 요일`
                      }
                    >
                      <div className={`text-[11px] font-bold ${d.holidayName ? 'text-rose-600' : idx === 0 ? 'text-indigo-700' : ''}`}>
                        {d.weekday}({d.orderDate.slice(8)})
                      </div>
                      <div className="mt-0.5 text-[13px] font-black font-mono tabular-nums">
                        {d.isConfirmed ? (
                          <span className="text-[10.5px] font-semibold">확정</span>
                        ) : d.holidayName ? (
                          <span className="text-[10px] font-bold text-rose-600">휴일</span>
                        ) : !d.isAllowedOrderDay ? (
                          <span className="text-[10.5px] font-medium">-</span>
                        ) : hasRec ? (
                          <span className="text-indigo-700">{d.recommendedBoxes}b</span>
                        ) : (
                          <span className="text-slate-400 font-semibold">0b</span>
                        )}
                      </div>
                      <div className="mt-0.5 text-[9.5px] font-medium text-slate-500 whitespace-nowrap">
                        {d.holidayName
                          ? d.holidayName.slice(0, 4)
                          : d.isAllowedOrderDay && d.arrivalDate
                          ? `→${d.arrivalWeekday}(${d.arrivalDate.slice(8)})`
                          : '\u00A0'}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="rounded-xl border border-slate-200 bg-white p-3.5">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="text-[13.5px] font-bold text-slate-900">
                  이번 주 요일별 발주 수량 (박스)
                </span>
                <span className="ml-2 text-[11.5px] text-slate-500">
                  기입 후 버튼 클릭 시 날짜별 발주서에 반영됩니다
                </span>
              </div>
              {onCommitWeekOrders && (
                <button
                  type="button"
                  disabled={isCommittingWeek || committableEntries.length === 0}
                  onClick={() => void handleCommitClick()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-[12px] font-black text-white shadow-2xs transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-400 cursor-pointer whitespace-nowrap"
                  title="기입한 요일별 미확정 발주 수량을 각 발주일의 발주서(PO)로 생성·병합합니다"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {isCommittingWeek
                    ? '발주 반영 중...'
                    : committableEntries.length > 0
                    ? `요일별 발주 반영 (${committableDaysCount}일 · ${committableTotalBoxes}b)`
                    : '반영할 발주 없음'}
                </button>
              )}
            </div>
            {commitBanner && (
              <div
                className={`mb-2.5 flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-[12px] font-bold ${
                  commitBanner.kind === 'ok'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                    : 'border-rose-200 bg-rose-50 text-rose-800'
                }`}
              >
                <span>{commitBanner.text}</span>
                <button
                  type="button"
                  onClick={() => setCommitBanner(null)}
                  className="shrink-0 opacity-70 hover:opacity-100 cursor-pointer"
                  aria-label="알림 닫기"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
            <div className="grid grid-cols-7 gap-1.5">
              {weekDates.map((dStr, i) => {
                const isPast = dStr < startDate;
                const isConfirmed = Boolean(confirmedDayFlags[i]);
                const holidayName = getKrHolidayName(dStr);
                const isAllowed = Boolean(allowedOrderDays[i]) && !holidayName;
                const val = Number(unconfirmedWeekBoxes[i]) || 0;
                const splitLegs = unconfirmedWeekSplitLegs[i] || [];
                const isSplitUnconfirmed = !isConfirmed && splitLegs.length >= 2;
                const hasCustomSingleLeg = !isConfirmed && splitLegs.length === 1;
                const confirmedTotal = Number(confirmedWeekBoxes[i]) || 0;
                const confirmedLegs = confirmedWeekLegs[i] || [];
                const disabled = isPast || isConfirmed || !isAllowed;

                return (
                  <div
                    key={dStr}
                    className={`rounded-lg border p-1.5 text-center ${
                      isConfirmed
                        ? 'border-slate-200 bg-slate-100'
                        : holidayName
                        ? 'border-rose-200 bg-rose-50/60'
                        : isSplitUnconfirmed
                        ? 'border-indigo-300 bg-indigo-50/40'
                        : i === activeDayIdx
                        ? 'border-slate-900 bg-white'
                        : disabled
                        ? 'border-slate-100 bg-slate-50 opacity-50'
                        : 'border-slate-200 bg-white'
                    }`}
                  >
                    <div className={`text-[12px] font-semibold ${holidayName ? 'text-rose-700' : 'text-slate-700'}`}>
                      {DAY_LABELS[i]}({dStr.slice(8)})
                    </div>
                    {holidayName && !isConfirmed && (
                      <div className="mt-1 text-[10px] font-bold text-rose-600 leading-tight">
                        {holidayName}
                        <div className="font-medium text-rose-400">발주휴무</div>
                      </div>
                    )}
                    {isConfirmed ? (
                      <div className="mt-1">
                        <div className="py-0.5 text-[12px] font-bold text-slate-700 tabular-nums">
                          확정{confirmedTotal > 0 ? ` ${confirmedTotal}b` : ''}
                        </div>
                        {confirmedLegs.length > 0 && (
                          <div className="mt-0.5 space-y-0.5">
                            {confirmedLegs.map((leg, idx) => (
                              <div
                                key={`${leg.deliveryDate || 'na'}-${idx}`}
                                className="rounded bg-white/90 border border-slate-200 px-1 py-0.5 text-[10px] font-semibold text-slate-600 tabular-nums leading-tight"
                                title={`입고예정일 ${leg.deliveryDate || '미정'}`}
                              >
                                {leg.deliveryDate ? leg.deliveryDate.slice(5) : '미정'} · {leg.boxes}b
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ) : isSplitUnconfirmed ? (
                      <div
                        className="mt-1"
                        title="분할발주 합계입니다. 날짜별 수량은 메인 표의 [분할] 버튼에서 수정하세요."
                      >
                        <div className="inline-flex items-center gap-0.5 rounded-md bg-indigo-600 px-1.5 py-0.5 text-[11px] font-bold text-white tabular-nums">
                          분할 {val}b
                        </div>
                        <div className="mt-1 space-y-0.5">
                          {splitLegs.map((leg, idx) => (
                            <div
                              key={`${leg.deliveryDate}-${idx}`}
                              className="rounded bg-white border border-indigo-200 px-1 py-0.5 text-[10px] font-bold text-indigo-800 tabular-nums leading-tight"
                              title={`입고예정일 ${leg.deliveryDate}`}
                            >
                              {leg.deliveryDate.slice(5)} · {leg.boxes}b
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : holidayName ? null : (
                      <>
                        <input
                          type="number"
                          min={0}
                          disabled={disabled}
                          value={val}
                          onChange={(e) => {
                            const n = Math.max(0, Math.round(Number(e.target.value) || 0));
                            onApplyDayBoxes(dStr, row.id, n);
                          }}
                          className="mt-1 w-full rounded-md border border-slate-300 px-1 py-1 text-center text-[14px] font-bold text-slate-900 tabular-nums focus:border-slate-900 focus:outline-none disabled:bg-slate-100"
                        />
                        {hasCustomSingleLeg && splitLegs[0].deliveryDate && (
                          <div
                            className="mt-1 rounded bg-slate-50 border border-slate-200 px-1 py-0.5 text-[10px] font-semibold text-slate-600 tabular-nums leading-tight"
                            title={`지정 입고일 ${splitLegs[0].deliveryDate}`}
                          >
                            입고 {splitLegs[0].deliveryDate.slice(5)}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
          </>
            );
          })()}

          {/* 미입고 기발주 PO 체크리스트 */}
          <div className="rounded-xl border border-slate-200 bg-white p-3.5">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[13.5px] font-bold text-slate-900">
                미입고 기발주(PO) 포함 테스트
              </span>
              {excludedPoIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setExcludedPoIds([])}
                  className="text-[12.5px] font-semibold text-slate-700 underline cursor-pointer"
                >
                  전체 다시 포함
                </button>
              )}
            </div>
            {pendingList.length === 0 ? (
              <p className="text-[13px] text-slate-500">현재 미입고 기발주 PO가 없습니다.</p>
            ) : (
              <div className="space-y-1.5">
                {pendingList.map((po) => {
                  const checked = !excludedPoIds.includes(po.purchaseOrderId);
                  return (
                    <label
                      key={po.detailId}
                      className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/50 px-3 py-2 text-[13.5px] hover:bg-slate-50"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => togglePo(po.purchaseOrderId)}
                          className="h-4 w-4 shrink-0 rounded border-slate-300 text-slate-900"
                        />
                        <span className="font-semibold text-slate-900 truncate">{po.orderNo}</span>
                        <span className="text-[12.5px] text-slate-500 whitespace-nowrap">
                          (입고 {po.deliveryDate || '미정'})
                        </span>
                      </span>
                      <span className="font-bold text-slate-900 whitespace-nowrap tabular-nums">
                        {po.remainQty} {po.unit || '박스'}
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

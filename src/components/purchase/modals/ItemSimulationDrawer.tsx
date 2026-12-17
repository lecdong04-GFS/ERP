'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  RefreshCw,
  ShieldAlert,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  getOrderAllowedDays,
  getWeekdayCharYmd,
  parseLeadTimeDays,
  SheetRowInput,
} from '@/lib/gfs/orderCalc';
import {
  resolveSimOpeningBags,
  SimulationArrivalMode,
  simulateItemInventory,
} from '@/lib/gfs/itemSimulation';

const DAY_LABELS = ['월', '화', '수', '목', '금', '토', '일'] as const;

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
  weekdayFactors?: number[];
  weekdayNote?: string;
  /** 발주표 특정 날짜의 수량을 직접 반영하는 콜백 */
  onApplyDayBoxes: (dateStr: string, productId: number, newBoxes: number) => void;
}

export function ItemSimulationDrawer({
  open,
  onClose,
  row,
  startDate,
  weekDates,
  unconfirmedWeekBoxes,
  confirmedDayFlags,
  weekdayFactors,
  weekdayNote,
  onApplyDayBoxes,
}: ItemSimulationDrawerProps) {
  const [arrivalMode, setArrivalMode] = useState<SimulationArrivalMode>('afternoon');
  const [usageMultiplier, setUsageMultiplier] = useState<number>(1.0);
  const [useWeekdayPattern, setUseWeekdayPattern] = useState<boolean>(true);
  const [excludedPoIds, setExcludedPoIds] = useState<number[]>([]);

  const sim = useMemo(() => {
    if (!row) return null;
    return simulateItemInventory({
      row,
      startDate,
      weekDates,
      unconfirmedWeekBoxes,
      confirmedDayFlags,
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
    arrivalMode,
    usageMultiplier,
    useWeekdayPattern,
    weekdayFactors,
    excludedPoIds,
  ]);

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

  return (
    <div
      className="fixed inset-0 z-[220] flex justify-end bg-slate-900/40 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        className="flex h-full w-full max-w-3xl flex-col bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-200 bg-slate-900 px-5 py-4 text-white">
          <div className="min-w-0 pr-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded bg-blue-600 px-2 py-0.5 text-[11px] font-bold">
                10일 재고 시뮬레이션
              </span>
              <span className="rounded bg-slate-700 px-2 py-0.5 text-[11px] font-semibold text-slate-200">
                {row.supplier || '거래처 미지정'} · D-{leadDays} ({row.orderDay || '요일미정'})
              </span>
            </div>
            <h2 className="mt-1.5 truncate text-lg font-bold text-white">{row.name}</h2>
            <p className="mt-0.5 text-xs text-slate-300">
              기초재고 <strong className="text-white">{openingBags.toLocaleString()}봉</strong> (
              {(openingBags / pack).toFixed(1)}박스) · 일소진{' '}
              <strong className="text-white">
                {Math.round(row.dailyUsage || 0).toLocaleString()}봉/일
              </strong>{' '}
              · 입수 <strong className="text-white">{pack}봉/박스</strong>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white"
            aria-label="닫기"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Scenario Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
            <div className="flex items-center gap-1.5">
              <Clock className="h-4 w-4 text-slate-500" />
              <span className="text-xs font-bold text-slate-700 mr-1">입고 기준:</span>
              <button
                type="button"
                onClick={() => setArrivalMode('afternoon')}
                className={`rounded-lg px-2.5 py-1 text-xs font-bold transition ${
                  arrivalMode === 'afternoon'
                    ? 'bg-slate-900 text-white shadow-sm'
                    : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                }`}
              >
                오후 입고 (안전·기본)
              </button>
              <button
                type="button"
                onClick={() => setArrivalMode('morning')}
                className={`rounded-lg px-2.5 py-1 text-xs font-bold transition ${
                  arrivalMode === 'morning'
                    ? 'bg-slate-900 text-white shadow-sm'
                    : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                }`}
              >
                오전 입고
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <TrendingUp className="h-4 w-4 text-slate-500" />
              <span className="text-xs font-bold text-slate-700 mr-1">물량 가정:</span>
              {weekdayFactors && weekdayFactors.length === 7 && (
                <button
                  type="button"
                  onClick={() => setUseWeekdayPattern((prev) => !prev)}
                  title={weekdayNote || '최근 14일 요일별 수주 비중 자동 반영'}
                  className={`rounded-lg px-2.5 py-1 text-xs font-bold transition cursor-pointer ${
                    useWeekdayPattern
                      ? 'bg-emerald-600 text-white shadow-sm'
                      : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {useWeekdayPattern ? '요일별 패턴 ON' : '오늘 100% 고정'}
                </button>
              )}
              {[
                { label: '기본 100%', val: 1.0 },
                { label: '+10% 급증', val: 1.1 },
                { label: '+20% 급증', val: 1.2 },
              ].map((opt) => (
                <button
                  key={opt.val}
                  type="button"
                  onClick={() => setUsageMultiplier(opt.val)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-bold transition ${
                    usageMultiplier === opt.val
                      ? 'bg-blue-600 text-white shadow-sm'
                      : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Status Banner */}
          {sim.shortageCount > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3">
              <div className="flex items-start gap-2.5">
                <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
                <div>
                  <div className="text-sm font-bold text-rose-800">
                    10일 내 쇼트 위험 {sim.shortageCount}일 감지 (최초:{' '}
                    {sim.firstShortageDate?.slice(5)}({getWeekdayCharYmd(sim.firstShortageDate)}))
                  </div>
                  {sim.recommendedFix && (
                    <div className="mt-0.5 text-xs font-medium text-rose-700">
                      {sim.recommendedFix.message}
                    </div>
                  )}
                </div>
              </div>
              {sim.recommendedFix?.canFixWithNewOrder && sim.recommendedFix.addBoxes > 0 && (
                <button
                  type="button"
                  onClick={handleApplyFix}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-bold text-white shadow-sm hover:bg-rose-700"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  발주표에 +{sim.recommendedFix.addBoxes}박스 자동 보정
                </button>
              )}
            </div>
          ) : sim.warningCount > 0 ? (
            <div className="flex items-center gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs font-semibold text-amber-800">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
              쇼트는 없으나 기말재고 1일치 미만 주의 구간이 {sim.warningCount}일 있습니다. (최소 기말{' '}
              {sim.minClosingBags.toLocaleString()}봉)
            </div>
          ) : (
            <div className="flex items-center gap-2.5 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-800">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
              향후 10일간 {arrivalMode === 'afternoon' ? '오후 입고 기준' : '오전 입고 기준'} 전 구간
              안전합니다. (최소 기말 {sim.minClosingBags.toLocaleString()}봉)
            </div>
          )}

          {/* Inline Planned Order Editor for This Week */}
          <div className="rounded-xl border border-slate-200 bg-white p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-bold text-slate-800">
                이번 주 발주 수량 즉석 조정 (박스) — 수정 시 아래 표가 즉시 반영됩니다
              </span>
              <span className="text-[11px] text-slate-500">기확정 요일은 PO에 이미 포함</span>
            </div>
            <div className="grid grid-cols-7 gap-1.5">
              {weekDates.map((dStr, i) => {
                const isPast = dStr < startDate;
                const isConfirmed = Boolean(confirmedDayFlags[i]);
                const isAllowed = Boolean(allowedOrderDays[i]);
                const val = Number(unconfirmedWeekBoxes[i]) || 0;
                const disabled = isPast || isConfirmed || !isAllowed;

                return (
                  <div
                    key={dStr}
                    className={`rounded-lg border p-1.5 text-center ${
                      isConfirmed
                        ? 'border-emerald-200 bg-emerald-50'
                        : disabled
                        ? 'border-slate-100 bg-slate-50 opacity-60'
                        : 'border-slate-200 bg-white'
                    }`}
                  >
                    <div className="text-[11px] font-bold text-slate-700">
                      {DAY_LABELS[i]} ({dStr.slice(5)})
                    </div>
                    {isConfirmed ? (
                      <div className="mt-1 rounded bg-emerald-100 py-1 text-[11px] font-bold text-emerald-700">
                        기확정
                      </div>
                    ) : (
                      <input
                        type="number"
                        min={0}
                        disabled={disabled}
                        value={val}
                        onChange={(e) => {
                          const n = Math.max(0, Math.round(Number(e.target.value) || 0));
                          onApplyDayBoxes(dStr, row.id, n);
                        }}
                        className="mt-1 w-full rounded border border-slate-300 px-1 py-0.5 text-center text-xs font-bold text-slate-900 focus:border-blue-500 focus:outline-none disabled:bg-slate-100"
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* 10-Day Simulation Table */}
          <div className="overflow-hidden rounded-xl border border-slate-200">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-slate-100 text-slate-700">
                  <th className="border-b border-slate-200 px-2.5 py-2 text-left font-bold">날짜</th>
                  <th className="border-b border-slate-200 px-2 py-2 text-right font-bold">기초(봉)</th>
                  <th className="border-b border-slate-200 px-2 py-2 text-right font-bold">
                    입고(PO+금번)
                  </th>
                  <th className="border-b border-slate-200 px-2 py-2 text-right font-bold">예상소진</th>
                  <th className="border-b border-slate-200 px-2 py-2 text-right font-bold">
                    오후입고전
                  </th>
                  <th className="border-b border-slate-200 px-2 py-2 text-right font-bold">
                    기말(봉/박스)
                  </th>
                  <th className="border-b border-slate-200 px-2.5 py-2 text-center font-bold">상태</th>
                </tr>
              </thead>
              <tbody>
                {sim.days.map((d) => {
                  const rowBg =
                    d.status === 'shortage'
                      ? 'bg-rose-50/90'
                      : d.status === 'warning'
                      ? 'bg-amber-50/70'
                      : d.isSunday
                      ? 'bg-slate-50'
                      : 'bg-white';
                  return (
                    <tr key={d.date} className={`${rowBg} border-b border-slate-100`}>
                      <td className="px-2.5 py-2 font-semibold text-slate-800">
                        {d.date.slice(5)} ({d.weekday})
                        {d.isSunday && (
                          <span className="ml-1 rounded bg-slate-200 px-1 py-0.5 text-[10px] text-slate-600">
                            휴무
                          </span>
                        )}
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums text-slate-700">
                        {d.openingBags.toLocaleString()}
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums">
                        {d.totalIncomingBoxes > 0 ? (
                          <span className="font-bold text-blue-700">
                            +{d.totalIncomingBoxes}b
                            <span className="ml-0.5 text-[10px] font-normal text-slate-500">
                              ({d.poIncomingBoxes > 0 ? `PO ${d.poIncomingBoxes}` : ''}
                              {d.poIncomingBoxes > 0 && d.plannedIncomingBoxes > 0 ? '+' : ''}
                              {d.plannedIncomingBoxes > 0 ? `신규 ${d.plannedIncomingBoxes}` : ''})
                            </span>
                          </span>
                        ) : (
                          <span className="text-slate-400">0</span>
                        )}
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums text-slate-700">
                        -{d.expectedUsageBags.toLocaleString()}
                      </td>
                      <td
                        className={`px-2 py-2 text-right tabular-nums font-semibold ${
                          d.beforeDeliveryBags < 0 ? 'text-rose-600' : 'text-slate-600'
                        }`}
                      >
                        {d.beforeDeliveryBags.toLocaleString()}
                      </td>
                      <td
                        className={`px-2 py-2 text-right tabular-nums font-bold ${
                          d.closingBags < 0 ? 'text-rose-700' : 'text-slate-900'
                        }`}
                      >
                        {d.closingBags.toLocaleString()}봉{' '}
                        <span className="text-[11px] font-normal text-slate-500">
                          ({d.closingBoxes}b · {d.remainingDays}일)
                        </span>
                      </td>
                      <td className="px-2.5 py-2 text-center">
                        {d.status === 'shortage' ? (
                          <span className="inline-block rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-bold text-rose-700">
                            {d.shortageReason === 'before_delivery' ? '오후전 쇼트' : '쇼트'}
                          </span>
                        ) : d.status === 'warning' ? (
                          <span className="inline-block rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-700">
                            주의
                          </span>
                        ) : (
                          <span className="inline-block rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-700">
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

          {/* Pending PO Checklist */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-xs font-bold text-slate-800">
                미입고 기발주(PO) 포함 여부 테스트
              </span>
              {excludedPoIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setExcludedPoIds([])}
                  className="text-[11px] font-semibold text-blue-600 hover:underline"
                >
                  전체 다시 포함
                </button>
              )}
            </div>
            {pendingList.length === 0 ? (
              <p className="text-xs text-slate-500">현재 미입고 기발주 PO가 없습니다.</p>
            ) : (
              <div className="space-y-1">
                {pendingList.map((po) => {
                  const checked = !excludedPoIds.includes(po.purchaseOrderId);
                  return (
                    <label
                      key={po.detailId}
                      className="flex cursor-pointer items-center justify-between rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs hover:bg-slate-50"
                    >
                      <span className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => togglePo(po.purchaseOrderId)}
                          className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                        />
                        <span className="font-bold text-slate-800">{po.orderNo}</span>
                        <span className="text-slate-500">
                          (입고예정 {po.deliveryDate || '미정'} · {po.status})
                        </span>
                      </span>
                      <span className="font-bold text-blue-700">
                        잔량 {po.remainQty} {po.unit || 'box'}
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

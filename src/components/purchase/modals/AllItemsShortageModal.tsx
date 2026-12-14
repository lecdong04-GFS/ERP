'use client';

import React, { useMemo, useState } from 'react';
import { CalendarRange, Check, CheckCircle2, Copy, Minus, Plus, RefreshCw, ShieldAlert, X } from 'lucide-react';
import { getWeekdayCharYmd, SheetRowInput } from '@/lib/gfs/orderCalc';
import { ItemSimulationResult, VirtualOrderPlanResult } from '@/lib/gfs/itemSimulation';

export interface ShortageScanEntry {
  row: SheetRowInput;
  sim: ItemSimulationResult;
  unconfirmedWeekBoxes: number[];
}

export interface VirtualPlanEntry {
  row: SheetRowInput;
  plan: VirtualOrderPlanResult;
}

type ShortageFilterMode = 'all' | 'urgent3' | 'fixable' | 'unfixable';

interface AllItemsShortageModalProps {
  open: boolean;
  onClose: () => void;
  entries: ShortageScanEntry[];
  virtualPlans?: VirtualPlanEntry[];
  totalScanned: number;
  startDate?: string;
  weekDates?: string[];
  useWeekdayPattern?: boolean;
  onToggleWeekdayPattern?: (val: boolean) => void;
  weekdayNote?: string;
  onOpenItemSim: (rowId: number) => void;
  onApplySingleFix: (entry: ShortageScanEntry) => void;
  onAdjustOrderBoxes?: (orderDate: string, rowId: number, newBoxes: number) => void;
  onApplyAllFixable: () => void;
}

export function AllItemsShortageModal({
  open,
  onClose,
  entries,
  virtualPlans = [],
  totalScanned,
  startDate,
  weekDates = [],
  useWeekdayPattern = true,
  onToggleWeekdayPattern,
  weekdayNote,
  onOpenItemSim,
  onApplySingleFix,
  onAdjustOrderBoxes,
  onApplyAllFixable,
}: AllItemsShortageModalProps) {
  const [activeTab, setActiveTab] = useState<'shortage' | 'virtual'>('shortage');
  const [shortageFilter, setShortageFilter] = useState<ShortageFilterMode>('all');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const isUrgent3Days = (entry: ShortageScanEntry): boolean => {
    const idx = entry.sim.days.findIndex((d) => d.status === 'shortage');
    return idx >= 0 && idx <= 2;
  };

  const isFixableEntry = (entry: ShortageScanEntry): boolean => {
    const fix = entry.sim.recommendedFix;
    return Boolean(fix?.canFixWithNewOrder && fix.addBoxes > 0);
  };

  const isUnfixableEntry = (entry: ShortageScanEntry): boolean => {
    const fix = entry.sim.recommendedFix;
    return !fix || !fix.canFixWithNewOrder;
  };

  const shortageCounts = useMemo(() => {
    let urgent3 = 0;
    let fixable = 0;
    let unfixable = 0;
    for (const e of entries) {
      if (isUrgent3Days(e)) urgent3 += 1;
      if (isFixableEntry(e)) fixable += 1;
      if (isUnfixableEntry(e)) unfixable += 1;
    }
    return { all: entries.length, urgent3, fixable, unfixable };
  }, [entries]);

  const filteredShortageEntries = useMemo(() => {
    if (shortageFilter === 'urgent3') return entries.filter(isUrgent3Days);
    if (shortageFilter === 'fixable') return entries.filter(isFixableEntry);
    if (shortageFilter === 'unfixable') return entries.filter(isUnfixableEntry);
    return entries;
  }, [entries, shortageFilter]);

  const copyTextWithFeedback = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 2000);
  };

  const buildUrgentKakaoMessage = (targetEntries: ShortageScanEntry[]): string => {
    const refDate = (startDate || targetEntries[0]?.sim.days[0]?.date || '').slice(5).replace('-', '/');
    const bySupplier = new Map<string, ShortageScanEntry[]>();
    for (const e of targetEntries) {
      const sup = e.row.supplier || '미지정 거래처';
      const arr = bySupplier.get(sup) || [];
      arr.push(e);
      bySupplier.set(sup, arr);
    }
    const lines: string[] = [
      `[긴급 조기입고 요청${refDate ? ` - ${refDate} 기준` : ''}]`,
      '일반 발주 리드타임 내 재고 부족 예상 품목입니다. 조기 입고 가능 여부 확인 부탁드립니다.',
      '',
    ];
    for (const [sup, list] of bySupplier.entries()) {
      lines.push(`■ ${sup}`);
      for (const e of list) {
        const shortDate = e.sim.firstShortageDate
          ? `${e.sim.firstShortageDate.slice(5).replace('-', '/')}(${getWeekdayCharYmd(e.sim.firstShortageDate)})`
          : '';
        const lackBags = Math.abs(Math.min(0, e.sim.minBeforeDeliveryBags));
        const pack = Math.max(1, Number(e.row.packUnit) || 1);
        const lackBoxes = Math.max(1, Math.ceil(lackBags / pack));
        lines.push(`- ${e.row.name} : ${shortDate} 쇼트 예상 (부족 약 ${lackBoxes}박스 / ${lackBags}봉)`);
      }
      lines.push('');
    }
    return lines.join('\n').trim();
  };

  const virtualSummary = useMemo(() => {
    const withOrders = virtualPlans.filter((v) => v.plan.totalOrderBoxes > 0);
    const totalBoxes = virtualPlans.reduce((s, v) => s + v.plan.totalOrderBoxes, 0);
    const totalAmount = virtualPlans.reduce((s, v) => s + v.plan.totalOrderAmount, 0);
    const unavoidableShortItems = virtualPlans.filter((v) => v.plan.shortageCount > 0);
    const avgDays =
      virtualPlans.length > 0
        ? Math.round(
            (virtualPlans.reduce((s, v) => s + v.plan.avgRemainingDays, 0) / virtualPlans.length) *
              10
          ) / 10
        : 0;
    const endDays =
      virtualPlans.length > 0
        ? Math.round(
            (virtualPlans.reduce((s, v) => s + v.plan.endRemainingDays, 0) / virtualPlans.length) *
              10
          ) / 10
        : 0;

    const byDateMap = new Map<
      string,
      { date: string; weekday: string; itemCount: number; boxes: number; amount: number }
    >();
    for (const v of virtualPlans) {
      for (const o of v.plan.orders) {
        const cur = byDateMap.get(o.orderDate) || {
          date: o.orderDate,
          weekday: o.orderWeekday,
          itemCount: 0,
          boxes: 0,
          amount: 0,
        };
        cur.itemCount += 1;
        cur.boxes += o.boxes;
        cur.amount += o.estAmount;
        byDateMap.set(o.orderDate, cur);
      }
    }
    const dailySchedule = Array.from(byDateMap.values()).sort((a, b) =>
      a.date.localeCompare(b.date)
    );

    const sortedItems = [...withOrders].sort(
      (a, b) => b.plan.totalOrderAmount - a.plan.totalOrderAmount
    );

    return {
      activeCount: virtualPlans.length,
      orderItemCount: withOrders.length,
      totalBoxes,
      totalAmount,
      unavoidableShortCount: unavoidableShortItems.length,
      avgDays,
      endDays,
      dailySchedule,
      sortedItems,
    };
  }, [virtualPlans]);

  if (!open) return null;

  const fixableCount = entries.filter(
    (e) => e.sim.recommendedFix?.canFixWithNewOrder && e.sim.recommendedFix.addBoxes > 0
  ).length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[1px]">
      <div className="flex max-h-[88vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-900 px-5 py-4 text-white">
          <div className="flex items-center gap-2.5">
            {activeTab === 'shortage' ? (
              <ShieldAlert className="h-5 w-5 text-rose-400" />
            ) : (
              <CalendarRange className="h-5 w-5 text-emerald-400" />
            )}
            <div>
              <h2 className="text-base font-bold">
                {activeTab === 'shortage'
                  ? '10일 쇼트 일괄 점검 (오후 입고 기준)'
                  : '10일 가상 발주 시뮬레이션 (안전 · 적정 기준)'}
              </h2>
              <p className="text-xs text-slate-300">
                {activeTab === 'shortage' ? (
                  <>
                    활성 품목 {totalScanned}개 중 향후 10일 내 오후입고 전 재고 부족 위험 품목{' '}
                    <strong className="text-rose-300">{entries.length}건</strong>
                  </>
                ) : (
                  <>
                    현재 룰(발주·납품요일, 리드타임, 오후입고 + 0.5일 안전여유)로 10일간 과잉 없이
                    안전 분산 발주 시뮬레이션
                  </>
                )}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {onToggleWeekdayPattern && (
              <button
                type="button"
                onClick={() => onToggleWeekdayPattern(!useWeekdayPattern)}
                title={weekdayNote || '최근 14일 요일별 수주 비중 반영 여부'}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-bold transition cursor-pointer ${
                  useWeekdayPattern
                    ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                    : 'bg-slate-700 text-slate-200 hover:bg-slate-600'
                }`}
              >
                {useWeekdayPattern ? '요일별 패턴 ON' : '오늘 100% 고정'}
              </button>
            )}
            <div className="inline-flex rounded-lg bg-slate-800 p-0.5 text-xs font-bold">
              <button
                type="button"
                onClick={() => setActiveTab('shortage')}
                className={`rounded-md px-3 py-1.5 transition cursor-pointer ${
                  activeTab === 'shortage'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                쇼트 점검 ({entries.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('virtual')}
                className={`rounded-md px-3 py-1.5 transition cursor-pointer ${
                  activeTab === 'virtual'
                    ? 'bg-emerald-500 text-white shadow-xs'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                10일 가상 발주
              </button>
            </div>
            {activeTab === 'shortage' && fixableCount > 0 && (
              <button
                type="button"
                onClick={onApplyAllFixable}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-bold text-white shadow hover:bg-rose-700 cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                자동 보정 {fixableCount}건 반영
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4">
          {activeTab === 'virtual' ? (
            <div className="space-y-4">
              {/* KPI 요약 */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <div className="text-[11px] font-semibold text-slate-500">10일 총 가상 발주량</div>
                  <div className="mt-1 text-lg font-extrabold text-slate-900 tabular-nums">
                    {virtualSummary.totalBoxes.toLocaleString()}박스
                  </div>
                  <div className="text-[11px] text-slate-500">
                    발주 대상 {virtualSummary.orderItemCount}개 / 활성 {virtualSummary.activeCount}개
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <div className="text-[11px] font-semibold text-slate-500">10일 예상 발주 금액</div>
                  <div className="mt-1 text-lg font-extrabold text-blue-700 tabular-nums">
                    {virtualSummary.totalAmount.toLocaleString()}원
                  </div>
                  <div className="text-[11px] text-slate-500">박스당 단가(부가세 별도) 기준</div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <div className="text-[11px] font-semibold text-slate-500">재고 건전성 (과잉 방지)</div>
                  <div className="mt-1 text-lg font-extrabold text-emerald-700 tabular-nums">
                    평균 {virtualSummary.avgDays}일 · 10일차 {virtualSummary.endDays}일
                  </div>
                  <div className="text-[11px] text-slate-500">다음 입고일+0.5일 최소 안전분만 발주</div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <div className="text-[11px] font-semibold text-slate-500">리드타임 이내 불가피 쇼트</div>
                  <div
                    className={`mt-1 text-lg font-extrabold tabular-nums ${
                      virtualSummary.unavoidableShortCount > 0 ? 'text-rose-600' : 'text-emerald-700'
                    }`}
                  >
                    {virtualSummary.unavoidableShortCount}건
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {virtualSummary.unavoidableShortCount > 0
                      ? '금일 발주 입고 전 이미 부족 — 긴급 조달 필요'
                      : '전 품목 10일 무쇼트 달성'}
                  </div>
                </div>
              </div>

              {/* 일자별 발주 스케줄 */}
              {virtualSummary.dailySchedule.length > 0 && (
                <div className="rounded-xl border border-slate-200 bg-white p-3">
                  <div className="mb-2 text-xs font-bold text-slate-700">일자별 가상 발주 분산 현황</div>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                    {virtualSummary.dailySchedule.map((d) => (
                      <div
                        key={d.date}
                        className="rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-2 text-xs"
                      >
                        <div className="flex items-center justify-between font-bold text-slate-800">
                          <span>
                            {d.date.slice(5)}({d.weekday})
                          </span>
                          <span className="text-[11px] text-slate-500">{d.itemCount}품목</span>
                        </div>
                        <div className="mt-1 font-extrabold text-blue-700 tabular-nums">
                          {d.boxes.toLocaleString()}박스
                        </div>
                        <div className="text-[11px] text-slate-500 tabular-nums">
                          {Math.round(d.amount / 10000).toLocaleString()}만원
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* 품목별 상세 */}
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-100 text-slate-700">
                    <th className="border-b border-slate-200 px-3 py-2 text-left font-bold">거래처</th>
                    <th className="border-b border-slate-200 px-3 py-2 text-left font-bold">품목명</th>
                    <th className="border-b border-slate-200 px-2.5 py-2 text-right font-bold">
                      10일 발주
                    </th>
                    <th className="border-b border-slate-200 px-2.5 py-2 text-right font-bold">
                      예상 금액
                    </th>
                    <th className="border-b border-slate-200 px-3 py-2 text-left font-bold">
                      일자별 분산 발주 계획
                    </th>
                    <th className="border-b border-slate-200 px-2.5 py-2 text-center font-bold">
                      평균/기말
                    </th>
                    <th className="border-b border-slate-200 px-2.5 py-2 text-center font-bold">
                      확인
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {virtualSummary.sortedItems.map(({ row, plan }) => (
                    <tr key={row.id} className="border-b border-slate-100 hover:bg-slate-50">
                      <td className="px-3 py-2 font-medium text-slate-700">
                        {row.supplier || '-'}
                      </td>
                      <td className="px-3 py-2 font-bold text-slate-900">
                        {row.name}
                        {plan.shortageCount > 0 && (
                          <span className="ml-1.5 rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-700">
                            초기쇼트 {plan.shortageCount}일
                          </span>
                        )}
                      </td>
                      <td className="px-2.5 py-2 text-right font-extrabold text-blue-700 tabular-nums">
                        {plan.totalOrderBoxes}b
                      </td>
                      <td className="px-2.5 py-2 text-right font-semibold text-slate-700 tabular-nums">
                        {plan.totalOrderAmount.toLocaleString()}원
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap gap-1">
                          {plan.orders.map((o) => (
                            <span
                              key={o.orderDate}
                              className="inline-flex items-center rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] font-semibold text-slate-700 tabular-nums"
                              title={`${o.orderDate}(${o.orderWeekday}) 발주 → ${o.arrivalDate.slice(5)}(${o.arrivalWeekday}) 입고`}
                            >
                              {o.orderDate.slice(5)}({o.orderWeekday}) {o.boxes}b
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="px-2.5 py-2 text-center tabular-nums text-slate-600">
                        {plan.avgRemainingDays}일 / {plan.endRemainingDays}일
                      </td>
                      <td className="px-2.5 py-2 text-center">
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenItemSim(row.id);
                          }}
                          className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-100 cursor-pointer"
                        >
                          상세
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : entries.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-14 text-center">
              <CheckCircle2 className="h-12 w-12 text-emerald-500" />
              <p className="mt-3 text-base font-bold text-slate-800">
                10일 내 쇼트 위험 품목이 없습니다!
              </p>
              <p className="mt-1 text-xs text-slate-500">
                오후 입고 기준(당일 입고 = 익일 사용)으로 전 품목이 안전하게 커버됩니다.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {/* 심플 필터 바 */}
              <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
                <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1 text-xs">
                  {(
                    [
                      { key: 'all', label: '전체', count: shortageCounts.all },
                      { key: 'urgent3', label: '3일 내 긴급', count: shortageCounts.urgent3 },
                      { key: 'fixable', label: '보정 가능', count: shortageCounts.fixable },
                      { key: 'unfixable', label: '긴급 조달', count: shortageCounts.unfixable },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setShortageFilter(tab.key)}
                      className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-semibold transition cursor-pointer ${
                        shortageFilter === tab.key
                          ? 'bg-white text-slate-900 shadow-2xs'
                          : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      <span>{tab.label}</span>
                      <span
                        className={`font-mono text-[11px] ${
                          tab.key === 'urgent3' && tab.count > 0
                            ? 'text-rose-600 font-bold'
                            : 'text-slate-400'
                        }`}
                      >
                        {tab.count}
                      </span>
                    </button>
                  ))}
                </div>

                {shortageCounts.unfixable > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      void copyTextWithFeedback(
                        buildUrgentKakaoMessage(entries.filter(isUnfixableEntry)),
                        'all-urgent'
                      )
                    }
                    className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition cursor-pointer border ${
                      copiedKey === 'all-urgent'
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {copiedKey === 'all-urgent' ? (
                      <>
                        <Check className="h-3.5 w-3.5" />
                        <span>카톡 문구 복사됨</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5 text-slate-400" />
                        <span>긴급 조달 카톡 복사 ({shortageCounts.unfixable})</span>
                      </>
                    )}
                  </button>
                )}
              </div>

              {filteredShortageEntries.length === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-white py-10 text-center text-xs font-medium text-slate-400">
                  해당하는 쇼트 품목이 없습니다.
                </div>
              ) : (
                <div className="divide-y divide-slate-200/80 rounded-xl border border-slate-200 bg-white overflow-hidden">
                  {filteredShortageEntries.map((entry) => {
                    const { row, sim } = entry;
                    const fix = sim.recommendedFix;
                    const firstShortIdx = sim.days.findIndex((d) => d.status === 'shortage');
                    const firstShortDay = firstShortIdx >= 0 ? sim.days[firstShortIdx] : null;
                    const isUrgent3 = firstShortIdx >= 0 && firstShortIdx <= 2;
                    const maxScaleBags = Math.max(
                      1,
                      ...sim.days.map((d) => Math.max(d.openingBags, d.closingBags, 0))
                    );

                    const targetOrderDate =
                      fix?.canFixWithNewOrder && fix.targetOrderDate
                        ? fix.targetOrderDate
                        : startDate || weekDates[0] || sim.days[0]?.date || '';
                    const targetDowIdx =
                      fix?.canFixWithNewOrder && fix.targetOrderDowIdx >= 0
                        ? fix.targetOrderDowIdx
                        : Math.max(0, weekDates.indexOf(targetOrderDate));
                    const currentPlannedBoxes = Number(entry.unconfirmedWeekBoxes[targetDowIdx]) || 0;
                    const canInlineAdjust = Boolean(onAdjustOrderBoxes && targetOrderDate);

                    return (
                      <div key={row.id} className="px-4 py-3 hover:bg-slate-50/50 transition-colors">
                        {/* 상단 행: 품목명·거래처(좌) / 수량 조절 + 핵심 액션 1개(우) */}
                        <div className="flex items-center justify-between gap-3">
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onOpenItemSim(row.id);
                            }}
                            className="flex items-baseline gap-2 min-w-0 text-left group cursor-pointer"
                            title="클릭하면 10일 상세 시뮬레이션 창을 엽니다."
                          >
                            <span
                              className={`w-2 h-2 rounded-full shrink-0 self-center ${
                                isUrgent3 ? 'bg-rose-500' : 'bg-amber-400'
                              }`}
                            />
                            <span className="font-bold text-slate-900 text-[13px] truncate group-hover:underline">
                              {row.name}
                            </span>
                            <span className="text-[11.5px] text-slate-400 shrink-0">
                              {row.supplier || '-'}
                            </span>
                          </button>

                          <div className="flex items-center gap-2 shrink-0">
                            {canInlineAdjust && (
                              <div
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-1.5 py-0.5"
                                title={`${targetOrderDate.slice(5)}(${getWeekdayCharYmd(targetOrderDate)}) 발주 박스 수 조절`}
                              >
                                <span className="text-[11px] text-slate-400 pr-0.5">
                                  {targetOrderDate.slice(5)}({getWeekdayCharYmd(targetOrderDate)})
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    onAdjustOrderBoxes!(
                                      targetOrderDate,
                                      row.id,
                                      Math.max(0, currentPlannedBoxes - 1)
                                    )
                                  }
                                  disabled={currentPlannedBoxes <= 0}
                                  className="w-5 h-5 rounded hover:bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer disabled:opacity-30"
                                >
                                  <Minus className="w-3 h-3" />
                                </button>
                                <input
                                  type="number"
                                  min={0}
                                  value={currentPlannedBoxes}
                                  onFocus={(e) => e.currentTarget.select()}
                                  onChange={(e) => {
                                    const v = Math.max(0, Math.floor(Number(e.target.value) || 0));
                                    onAdjustOrderBoxes!(targetOrderDate, row.id, v);
                                  }}
                                  className="w-10 text-center py-0.5 font-mono text-xs font-bold text-slate-900 focus:outline-none"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    onAdjustOrderBoxes!(
                                      targetOrderDate,
                                      row.id,
                                      currentPlannedBoxes + 1
                                    )
                                  }
                                  className="w-5 h-5 rounded hover:bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer"
                                >
                                  <Plus className="w-3 h-3" />
                                </button>
                              </div>
                            )}

                            {fix?.canFixWithNewOrder && fix.addBoxes > 0 ? (
                              <button
                                type="button"
                                onClick={() => onApplySingleFix(entry)}
                                className="rounded-lg bg-rose-600 px-2.5 py-1 text-[11.5px] font-bold text-white hover:bg-rose-700 cursor-pointer"
                                title={fix.message}
                              >
                                +{fix.addBoxes}b 보정
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() =>
                                  void copyTextWithFeedback(
                                    buildUrgentKakaoMessage([entry]),
                                    `item-${row.id}`
                                  )
                                }
                                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11.5px] font-semibold border transition cursor-pointer ${
                                  copiedKey === `item-${row.id}`
                                    ? 'bg-emerald-600 text-white border-emerald-600'
                                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                                }`}
                                title="리드타임 초과 — 긴급 조기입고 요청 문구 복사"
                              >
                                {copiedKey === `item-${row.id}` ? (
                                  <>
                                    <Check className="h-3 w-3" />
                                    <span>복사됨</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="h-3 w-3 text-slate-400" />
                                    <span>카톡 복사</span>
                                  </>
                                )}
                              </button>
                            )}
                          </div>
                        </div>

                        {/* 하단 행: 10일 시뮬레이션 그래프 */}
                        <div
                          onClick={() => {
                            onClose();
                            onOpenItemSim(row.id);
                          }}
                          className="mt-2 grid grid-cols-10 divide-x divide-slate-200/70 rounded-lg border border-slate-200/80 bg-slate-50/50 overflow-hidden h-8 cursor-pointer hover:border-slate-300 transition-colors"
                          title="클릭하면 10일 상세 시뮬레이션 창을 엽니다."
                        >
                          {sim.days.map((d, dIdx) => {
                            const dayShort = d.status === 'shortage';
                            const dayWarn = d.status === 'warning';
                            const hasIncoming = d.totalIncomingBoxes > 0;
                            const isFirstShort = firstShortDay?.date === d.date;
                            const dayNum = Number(d.date.slice(8, 10));
                            const shortVal =
                              d.beforeDeliveryBags < 0 ? d.beforeDeliveryBags : d.closingBags;
                            const fillPct =
                              d.closingBags <= 0
                                ? 0
                                : Math.min(
                                    100,
                                    Math.max(14, Math.round((d.closingBags / maxScaleBags) * 100))
                                  );
                            return (
                              <div
                                key={d.date}
                                className={`relative h-full px-1.5 flex items-center justify-between gap-0.5 select-none ${
                                  dIdx === 0 ? 'bg-indigo-50/45' : ''
                                }`}
                                title={`${d.date}(${d.weekday}) | 기초 ${d.openingBags}봉 · 입고 +${d.totalIncomingBoxes}b(${d.totalIncomingBags}봉) · 소진 -${d.expectedUsageBags}봉 · 기말 ${d.closingBags}봉 (${d.remainingDays}일치)`}
                              >
                                {dayShort ? (
                                  <div
                                    className={`absolute inset-0 pointer-events-none ${
                                      isFirstShort
                                        ? 'bg-rose-500/[0.22] border-b-2 border-rose-600'
                                        : 'bg-rose-400/[0.10] border-b-2 border-rose-300'
                                    }`}
                                  />
                                ) : (
                                  <div
                                    style={{ height: `${fillPct}%` }}
                                    className={`absolute inset-x-0 bottom-0 pointer-events-none transition-all ${
                                      hasIncoming
                                        ? 'bg-sky-500/[0.20] border-t-2 border-sky-500/85'
                                        : dayWarn
                                        ? 'bg-amber-400/[0.28] border-t-2 border-amber-500'
                                        : 'bg-emerald-500/[0.16] border-t-2 border-emerald-500/65'
                                    }`}
                                  />
                                )}

                                <span
                                  className={`relative z-[1] text-[10.5px] whitespace-nowrap ${
                                    dIdx === 0
                                      ? 'text-indigo-700 font-extrabold'
                                      : d.weekday === '일'
                                      ? 'text-rose-400/90 font-medium'
                                      : d.weekday === '토'
                                      ? 'text-sky-600/80 font-medium'
                                      : 'text-slate-600'
                                  }`}
                                >
                                  {dayNum}({d.weekday})
                                </span>

                                <span className="relative z-[1] font-mono tabular-nums whitespace-nowrap">
                                  {hasIncoming ? (
                                    <span className="px-1 py-[1px] rounded bg-sky-600 text-white text-[10px] font-bold shadow-2xs">
                                      +{d.totalIncomingBoxes}b
                                    </span>
                                  ) : dayShort ? (
                                    <span
                                      className={`text-[11px] ${
                                        isFirstShort
                                          ? 'font-extrabold text-rose-800'
                                          : 'font-semibold text-rose-600'
                                      }`}
                                    >
                                      {shortVal}
                                    </span>
                                  ) : dayWarn ? (
                                    <span className="text-[11px] font-bold text-amber-900">
                                      {d.closingBags}
                                    </span>
                                  ) : (
                                    <span className="text-[11px] font-medium text-emerald-800/85">
                                      {d.closingBags}
                                    </span>
                                  )}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

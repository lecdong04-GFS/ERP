'use client';

import React, { useMemo, useState } from 'react';
import { CalendarRange, CheckCircle2, RefreshCw, ShieldAlert, X } from 'lucide-react';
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

interface AllItemsShortageModalProps {
  open: boolean;
  onClose: () => void;
  entries: ShortageScanEntry[];
  virtualPlans?: VirtualPlanEntry[];
  totalScanned: number;
  useWeekdayPattern?: boolean;
  onToggleWeekdayPattern?: (val: boolean) => void;
  weekdayNote?: string;
  onOpenItemSim: (rowId: number) => void;
  onApplySingleFix: (entry: ShortageScanEntry) => void;
  onApplyAllFixable: () => void;
}

export function AllItemsShortageModal({
  open,
  onClose,
  entries,
  virtualPlans = [],
  totalScanned,
  useWeekdayPattern = true,
  onToggleWeekdayPattern,
  weekdayNote,
  onOpenItemSim,
  onApplySingleFix,
  onApplyAllFixable,
}: AllItemsShortageModalProps) {
  const [activeTab, setActiveTab] = useState<'shortage' | 'virtual'>('shortage');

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
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-slate-100 text-slate-700">
                  <th className="border-b border-slate-200 px-3 py-2 text-left font-bold">거래처</th>
                  <th className="border-b border-slate-200 px-3 py-2 text-left font-bold">품목명</th>
                  <th className="border-b border-slate-200 px-2.5 py-2 text-center font-bold">
                    최초 쇼트일
                  </th>
                  <th className="border-b border-slate-200 px-2.5 py-2 text-right font-bold">
                    최소 잔량
                  </th>
                  <th className="border-b border-slate-200 px-3 py-2 text-left font-bold">
                    권장 조치
                  </th>
                  <th className="border-b border-slate-200 px-3 py-2 text-center font-bold">
                    실행
                  </th>
                </tr>
              </thead>
              <tbody>
                {entries.map((entry) => {
                  const { row, sim } = entry;
                  const fix = sim.recommendedFix;
                  return (
                    <tr key={row.id} className="border-b border-slate-100 hover:bg-rose-50/40">
                      <td className="px-3 py-2.5 font-medium text-slate-700">
                        {row.supplier || '-'}
                      </td>
                      <td className="px-3 py-2.5 font-bold text-slate-900">{row.name}</td>
                      <td className="px-2.5 py-2.5 text-center font-bold text-rose-600">
                        {sim.firstShortageDate?.slice(5)}(
                        {getWeekdayCharYmd(sim.firstShortageDate)})
                        <span className="ml-1 text-[10px] font-normal text-slate-500">
                          ({sim.shortageCount}일)
                        </span>
                      </td>
                      <td className="px-2.5 py-2.5 text-right tabular-nums font-semibold text-rose-700">
                        {sim.minBeforeDeliveryBags.toLocaleString()}봉
                      </td>
                      <td className="px-3 py-2.5 text-slate-700">
                        {fix ? (
                          fix.canFixWithNewOrder ? (
                            <span className="font-semibold text-blue-700">
                              {fix.targetOrderDate.slice(5)}(
                              {getWeekdayCharYmd(fix.targetOrderDate)}) +{fix.addBoxes}박스
                            </span>
                          ) : (
                            <span className="font-semibold text-rose-700">
                              긴급 조기입고 필요 (리드타임 초과)
                            </span>
                          )
                        ) : (
                          '-'
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-center">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onOpenItemSim(row.id);
                            }}
                            className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-100"
                          >
                            시뮬
                          </button>
                          {fix?.canFixWithNewOrder && fix.addBoxes > 0 && (
                            <button
                              type="button"
                              onClick={() => onApplySingleFix(entry)}
                              className="rounded bg-rose-600 px-2 py-1 text-[11px] font-bold text-white hover:bg-rose-700"
                            >
                              +{fix.addBoxes}b 보정
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}

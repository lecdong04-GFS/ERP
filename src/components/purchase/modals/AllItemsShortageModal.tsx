'use client';

import React from 'react';
import { CheckCircle2, RefreshCw, ShieldAlert, X } from 'lucide-react';
import { getWeekdayCharYmd, SheetRowInput } from '@/lib/gfs/orderCalc';
import { ItemSimulationResult } from '@/lib/gfs/itemSimulation';

export interface ShortageScanEntry {
  row: SheetRowInput;
  sim: ItemSimulationResult;
  unconfirmedWeekBoxes: number[];
}

interface AllItemsShortageModalProps {
  open: boolean;
  onClose: () => void;
  entries: ShortageScanEntry[];
  totalScanned: number;
  onOpenItemSim: (rowId: number) => void;
  onApplySingleFix: (entry: ShortageScanEntry) => void;
  onApplyAllFixable: () => void;
}

export function AllItemsShortageModal({
  open,
  onClose,
  entries,
  totalScanned,
  onOpenItemSim,
  onApplySingleFix,
  onApplyAllFixable,
}: AllItemsShortageModalProps) {
  if (!open) return null;

  const fixableCount = entries.filter(
    (e) => e.sim.recommendedFix?.canFixWithNewOrder && e.sim.recommendedFix.addBoxes > 0
  ).length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[1px]">
      <div className="flex max-h-[85vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-900 px-5 py-4 text-white">
          <div className="flex items-center gap-2.5">
            <ShieldAlert className="h-5 w-5 text-rose-400" />
            <div>
              <h2 className="text-base font-bold">10일 쇼트 일괄 점검 (오후 입고 기준)</h2>
              <p className="text-xs text-slate-300">
                활성 품목 {totalScanned}개 중 향후 10일 내 오후입고 전 재고 부족 위험 품목{' '}
                <strong className="text-rose-300">{entries.length}건</strong>
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {fixableCount > 0 && (
              <button
                type="button"
                onClick={onApplyAllFixable}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-bold text-white shadow hover:bg-rose-700"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                자동 보정 가능 {fixableCount}건 일괄 반영
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4">
          {entries.length === 0 ? (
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

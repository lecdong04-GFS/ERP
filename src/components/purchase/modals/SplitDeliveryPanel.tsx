'use client';

import React, { useState } from 'react';
import {
  Layers,
  SlidersHorizontal,
  AlertTriangle,
  Check,
  Save,
  ChevronDown,
  ChevronUp,
  ShoppingCart,
  Snowflake,
  Thermometer,
  Package,
  RotateCcw,
} from 'lucide-react';
import {
  DEFAULT_WAREHOUSE_CAPS,
  getStorageZoneLabel,
  type SplitDeliveryConfig,
  type SplitDeliveryPlanResult,
  type ItemSplitPlan,
} from '@/lib/gfs/splitDelivery';

export interface SplitPanelRowRef {
  rowId: number;
  productId?: number;
  name: string;
  supplier: string;
  dayQty: number;
  historicalP80Boxes?: number;
  historicalRcvCount?: number;
}

interface SplitDeliveryPanelProps {
  config: SplitDeliveryConfig;
  planResult: SplitDeliveryPlanResult;
  rowRefs: SplitPanelRowRef[];
  isSavingConfig: boolean;
  onChangeConfig: (next: SplitDeliveryConfig) => void;
  onSaveConfig: (next: SplitDeliveryConfig) => Promise<void>;
  onStageAllSplits: () => void;
  onStageSingleSplit: (rowId: number) => void;
}

function fmtShortDate(ymd: string, weekday: string): string {
  const parts = ymd.split('-');
  if (parts.length !== 3) return ymd;
  return `${Number(parts[1])}/${Number(parts[2])}(${weekday})`;
}

export function SplitDeliveryPanel({
  config,
  planResult,
  rowRefs,
  isSavingConfig,
  onChangeConfig,
  onSaveConfig,
  onStageAllSplits,
  onStageSingleSplit,
}: SplitDeliveryPanelProps) {
  const [expanded, setExpanded] = useState(false);
  const [searchItem, setSearchItem] = useState('');

  const { dailyLoad, splitItemCount, shiftedBoxesTotal, overCapDateCount, itemPlans } = planResult;
  const caps = config.warehouseCaps || DEFAULT_WAREHOUSE_CAPS;

  // 분할 대상이거나 물량 20박스 이상인 대용량 품목 목록 (상한 설정용)
  const highVolItems = rowRefs
    .filter((r) => {
      const p: ItemSplitPlan | undefined = itemPlans[r.rowId];
      const hasManual = Boolean(r.productId && config.itemCaps[r.productId]);
      if (searchItem.trim()) {
        const q = searchItem.trim().toLowerCase();
        return r.name.toLowerCase().includes(q) || r.supplier.toLowerCase().includes(q);
      }
      return Boolean(p?.isSplit || hasManual || r.dayQty >= 20);
    })
    .sort((a, b) => {
      const pa = itemPlans[a.rowId];
      const pb = itemPlans[b.rowId];
      if (Boolean(pa?.isSplit) !== Boolean(pb?.isSplit)) return pa?.isSplit ? -1 : 1;
      return b.dayQty - a.dayQty;
    })
    .slice(0, 30);

  const handleToggleEnabled = () => {
    const next: SplitDeliveryConfig = { ...config, enabled: !config.enabled };
    onChangeConfig(next);
    void onSaveConfig(next);
  };

  const handleZoneCapChange = (zone: 'cold' | 'frozen' | 'ambient', raw: string) => {
    const val = Math.max(0, Math.round(Number(raw) || 0));
    onChangeConfig({
      ...config,
      warehouseCaps: { ...caps, [zone]: val },
    });
  };

  const handleItemCapChange = (productId: number, raw: string) => {
    const val = Math.max(0, Math.round(Number(raw) || 0));
    const nextCaps = { ...(config.itemCaps || {}) };
    if (val <= 0) {
      delete nextCaps[productId];
    } else {
      nextCaps[productId] = val;
    }
    onChangeConfig({ ...config, itemCaps: nextCaps });
  };

  return (
    <div className="mb-2.5 rounded-xl border border-slate-200 bg-white shadow-2xs overflow-hidden">
      {/* 상단 요약 바 */}
      <div className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 bg-gradient-to-r from-slate-50 via-white to-indigo-50/40">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleToggleEnabled}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-black border transition cursor-pointer ${
              config.enabled
                ? 'bg-indigo-600 text-white border-indigo-700 shadow-2xs'
                : 'bg-slate-100 text-slate-600 border-slate-300 hover:bg-slate-200'
            }`}
            title="결품방지 하한선 우선 확보 + 매일입고 평준화 + 과거 P80 실적 + 냉장/냉동/상온 일일 한도 기반 자동 분할입고"
          >
            <Layers className="w-3.5 h-3.5" />
            <span>분할입고 평준화 {config.enabled ? 'ON' : 'OFF'}</span>
          </button>

          {config.enabled && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-800 border border-indigo-200 font-bold">
                분할 대상 <strong className="font-mono">{splitItemCount}</strong>품목
              </span>
              {shiftedBoxesTotal > 0 && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold">
                  차기 분산 <strong className="font-mono">{shiftedBoxesTotal.toLocaleString()}</strong>박스
                </span>
              )}
              {overCapDateCount > 0 && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-50 text-rose-700 border border-rose-200 font-bold">
                  <AlertTriangle className="w-3 h-3" />
                  한도 초과 {overCapDateCount}일
                </span>
              )}
            </div>
          )}
        </div>

        {/* 우측 액션 버튼 */}
        <div className="flex items-center gap-1.5">
          {config.enabled && splitItemCount > 0 && (
            <button
              type="button"
              onClick={onStageAllSplits}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black shadow-2xs transition cursor-pointer"
              title="분할 제안된 모든 품목을 납기일별(1차·2차·3차)로 나눠 발주 바구니에 한꺼번에 담습니다."
            >
              <ShoppingCart className="w-3.5 h-3.5" />
              <span>분할 {splitItemCount}품목 일괄 담기</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 text-xs font-bold transition cursor-pointer"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>창고·품목 상한 설정</span>
            {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* 입고예정일별 · 온도대별 창고 부하 카드 바 */}
      {dailyLoad.length > 0 && (
        <div className="px-3 py-1.5 border-t border-slate-100 bg-slate-50/60 flex items-center gap-2 overflow-x-auto">
          <span className="text-[11px] font-black text-slate-500 whitespace-nowrap shrink-0">
            입고일별 창고 부하
          </span>
          <div className="flex items-center gap-2">
            {dailyLoad.slice(0, 6).map((d) => {
              const anyOver = d.coldOver || d.frozenOver || d.ambientOver;
              return (
                <div
                  key={d.deliveryDate}
                  className={`flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[11px] whitespace-nowrap shrink-0 ${
                    anyOver
                      ? 'bg-rose-50/90 border-rose-300 text-rose-900'
                      : 'bg-white border-slate-200 text-slate-700'
                  }`}
                  title={`${d.deliveryDate}(${d.weekday}) 입고예정 총 ${d.total}박스 (${d.itemCount}품목)\n냉장 ${d.cold}/${caps.cold}b · 냉동 ${d.frozen}/${caps.frozen}b · 상온 ${d.ambient}/${caps.ambient}b`}
                >
                  <span className="font-black text-slate-900">
                    {fmtShortDate(d.deliveryDate, d.weekday)}
                  </span>
                  <span
                    className={`inline-flex items-center gap-0.5 px-1 py-0.2 rounded font-mono font-bold ${
                      d.coldOver ? 'bg-rose-600 text-white' : 'bg-sky-50 text-sky-800'
                    }`}
                  >
                    <Thermometer className="w-2.5 h-2.5" />
                    냉장 {d.cold}
                  </span>
                  <span
                    className={`inline-flex items-center gap-0.5 px-1 py-0.2 rounded font-mono font-bold ${
                      d.frozenOver ? 'bg-rose-600 text-white' : 'bg-blue-50 text-blue-800'
                    }`}
                  >
                    <Snowflake className="w-2.5 h-2.5" />
                    냉동 {d.frozen}
                  </span>
                  <span
                    className={`inline-flex items-center gap-0.5 px-1 py-0.2 rounded font-mono font-bold ${
                      d.ambientOver ? 'bg-rose-600 text-white' : 'bg-amber-50 text-amber-800'
                    }`}
                  >
                    <Package className="w-2.5 h-2.5" />
                    상온 {d.ambient}
                  </span>
                  <span className="text-[10.5px] font-mono text-slate-500">
                    합 {d.total}b
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 확장 설정 드로어: 온도대별 일일 한도 + 품목별 1회 상한 */}
      {expanded && (
        <div className="px-3 py-3 border-t border-slate-200 bg-white space-y-3">
          {/* 1) 보관 온도대별 1일 최대 수용 한도 */}
          <div className="flex flex-wrap items-center justify-between gap-3 pb-2.5 border-b border-slate-100">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-xs font-black text-slate-800">
                1일 창고 수용 한도 (박스/일)
              </span>
              <label className="inline-flex items-center gap-1.5 text-xs font-bold text-sky-800">
                <span>냉장</span>
                <input
                  type="number"
                  min={0}
                  step={10}
                  value={caps.cold}
                  onChange={(e) => handleZoneCapChange('cold', e.target.value)}
                  className="w-20 px-2 py-1 rounded-lg border border-slate-300 text-right font-mono text-xs font-bold text-slate-900"
                />
                <span className="text-slate-400">b</span>
              </label>
              <label className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-800">
                <span>냉동</span>
                <input
                  type="number"
                  min={0}
                  step={10}
                  value={caps.frozen}
                  onChange={(e) => handleZoneCapChange('frozen', e.target.value)}
                  className="w-20 px-2 py-1 rounded-lg border border-slate-300 text-right font-mono text-xs font-bold text-slate-900"
                />
                <span className="text-slate-400">b</span>
              </label>
              <label className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-800">
                <span>상온/부자재</span>
                <input
                  type="number"
                  min={0}
                  step={10}
                  value={caps.ambient}
                  onChange={(e) => handleZoneCapChange('ambient', e.target.value)}
                  className="w-20 px-2 py-1 rounded-lg border border-slate-300 text-right font-mono text-xs font-bold text-slate-900"
                />
                <span className="text-slate-400">b</span>
              </label>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  onChangeConfig({
                    ...config,
                    warehouseCaps: { ...DEFAULT_WAREHOUSE_CAPS },
                  })
                }
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 text-[11px] font-bold cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                기본값
              </button>
              <button
                type="button"
                disabled={isSavingConfig}
                onClick={() => void onSaveConfig(config)}
                className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-black cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                {isSavingConfig ? '저장 중...' : 'DB 저장'}
              </button>
            </div>
          </div>

          {/* 2) 품목별 1회 최대 입고 상한 (수동 지정 + 과거 P80 근거) */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <div className="text-xs font-black text-slate-800">
                품목별 1회 입고 상한 & 분할 스케줄 미리보기
                <span className="ml-2 text-[11px] font-medium text-slate-500">
                  (수동 상한 미입력 시 최근 35일 입고실적 P80 자동 적용 · 결품방지 하한선 우선)
                </span>
              </div>
              <input
                type="text"
                value={searchItem}
                onChange={(e) => setSearchItem(e.target.value)}
                placeholder="품목명/거래처 검색..."
                className="w-52 px-2.5 py-1 rounded-lg border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
              />
            </div>

            <div className="max-h-60 overflow-y-auto border border-slate-200 rounded-lg">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 sticky top-0">
                  <tr className="border-b border-slate-200">
                    <th className="py-1.5 px-2 text-left">품목 / 거래처</th>
                    <th className="py-1.5 px-2 text-center w-14">온도</th>
                    <th className="py-1.5 px-2 text-right w-16">총발주</th>
                    <th className="py-1.5 px-2 text-right w-20">실적P80</th>
                    <th className="py-1.5 px-2 text-center w-24">수동 1회상한</th>
                    <th className="py-1.5 px-2 text-left">분할 입고 스케줄</th>
                    <th className="py-1.5 px-2 text-center w-16">담기</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {highVolItems.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-4 text-center text-slate-400">
                        표시할 대용량/분할 품목이 없습니다.
                      </td>
                    </tr>
                  ) : (
                    highVolItems.map((r) => {
                      const plan = itemPlans[r.rowId];
                      const manualVal = r.productId ? config.itemCaps[r.productId] || '' : '';
                      return (
                        <tr key={r.rowId} className={plan?.isSplit ? 'bg-indigo-50/25' : ''}>
                          <td className="py-1.5 px-2">
                            <div className="font-bold text-slate-800 truncate max-w-[240px]" title={r.name}>
                              {r.name}
                            </div>
                            <div className="text-[10.5px] text-slate-500">{r.supplier}</div>
                          </td>
                          <td className="py-1.5 px-2 text-center">
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-bold text-[10.5px]">
                              {plan ? getStorageZoneLabel(plan.zone) : '-'}
                            </span>
                          </td>
                          <td className="py-1.5 px-2 text-right font-mono font-black text-slate-900">
                            {r.dayQty}b
                          </td>
                          <td className="py-1.5 px-2 text-right font-mono text-slate-600">
                            {r.historicalP80Boxes && r.historicalP80Boxes > 0
                              ? `${r.historicalP80Boxes}b (${r.historicalRcvCount}회)`
                              : '-'}
                          </td>
                          <td className="py-1.5 px-2 text-center">
                            {r.productId ? (
                              <input
                                type="number"
                                min={0}
                                placeholder="자동"
                                value={manualVal}
                                onChange={(e) => handleItemCapChange(r.productId!, e.target.value)}
                                className="w-16 px-1.5 py-0.5 rounded border border-slate-300 text-right font-mono text-xs font-bold focus:outline-none focus:ring-1 focus:ring-indigo-500"
                              />
                            ) : (
                              '-'
                            )}
                          </td>
                          <td className="py-1.5 px-2">
                            {plan && plan.legs.length > 0 ? (
                              <div className="flex flex-wrap items-center gap-1">
                                {plan.legs.map((leg) => (
                                  <span
                                    key={leg.deliveryDate}
                                    className={`px-1.5 py-0.5 rounded font-mono text-[10.5px] font-bold border ${
                                      leg.isFirst
                                        ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                                        : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                    }`}
                                  >
                                    {fmtShortDate(leg.deliveryDate, leg.weekday)} {leg.qty}b
                                  </span>
                                ))}
                                {plan.reason && (
                                  <span className="text-[10px] text-slate-400">{plan.reason}</span>
                                )}
                              </div>
                            ) : (
                              <span className="text-slate-400">-</span>
                            )}
                          </td>
                          <td className="py-1.5 px-2 text-center">
                            {plan?.isSplit ? (
                              <button
                                type="button"
                                onClick={() => onStageSingleSplit(r.rowId)}
                                className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[10.5px] font-bold cursor-pointer"
                              >
                                <Check className="w-3 h-3" />
                                분할담기
                              </button>
                            ) : (
                              <span className="text-[10.5px] text-slate-400">단일</span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

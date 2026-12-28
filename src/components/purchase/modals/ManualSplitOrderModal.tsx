'use client';

import React, { useState, useEffect } from 'react';
import { X, Plus, Trash2, Layers, ShoppingCart } from 'lucide-react';
import { addDaysYmd, getWeekdayCharYmd } from '@/lib/gfs/orderCalc';

export interface ManualSplitTarget {
  rowId: number;
  productId?: number;
  name: string;
  supplier: string;
  packUnit: number;
  boxPrice: number;
  baseDeliveryDate: string;
  currentQty: number;
  existingLegs?: Array<{ deliveryDate: string; qty: number }>;
}

interface ManualSplitOrderModalProps {
  target: ManualSplitTarget | null;
  onClose: () => void;
  onApply: (rowId: number, legs: Array<{ deliveryDate: string; qty: number }>) => void;
}

function nextNonSundayYmd(ymd: string): string {
  const next = addDaysYmd(ymd, 1);
  return getWeekdayCharYmd(next) === '일' ? addDaysYmd(next, 1) : next;
}

export function ManualSplitOrderModal({
  target,
  onClose,
  onApply,
}: ManualSplitOrderModalProps) {
  const [legs, setLegs] = useState<Array<{ deliveryDate: string; qty: number }>>([]);

  useEffect(() => {
    if (!target) return;
    if (target.existingLegs && target.existingLegs.length >= 2) {
      setLegs(target.existingLegs.map((l) => ({ deliveryDate: l.deliveryDate, qty: l.qty })));
      return;
    }
    const d1 = target.baseDeliveryDate;
    const d2 = nextNonSundayYmd(d1);
    const total = Math.max(2, Math.round(Number(target.currentQty) || 0));
    const first = Math.ceil(total / 2);
    const second = Math.max(1, total - first);
    setLegs([
      { deliveryDate: d1, qty: first },
      { deliveryDate: d2, qty: second },
    ]);
  }, [target]);

  if (!target) return null;

  const totalBoxes = legs.reduce((s, l) => s + (Math.max(0, Math.round(Number(l.qty) || 0))), 0);
  const totalAmount = totalBoxes * (target.boxPrice || 0);

  const handleAddLeg = () => {
    const lastDate = legs.length > 0 ? legs[legs.length - 1].deliveryDate : target.baseDeliveryDate;
    const nextDate = nextNonSundayYmd(lastDate);
    const defaultQty = legs.length > 0 ? Math.max(1, legs[legs.length - 1].qty) : 1;
    setLegs((prev) => [...prev, { deliveryDate: nextDate, qty: defaultQty }]);
  };

  const handleRemoveLeg = (idx: number) => {
    setLegs((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleChangeDate = (idx: number, val: string) => {
    setLegs((prev) => prev.map((l, i) => (i === idx ? { ...l, deliveryDate: val } : l)));
  };

  const handleChangeQty = (idx: number, val: string) => {
    const num = Math.max(0, Math.round(Number(val) || 0));
    setLegs((prev) => prev.map((l, i) => (i === idx ? { ...l, qty: num } : l)));
  };

  const handleSubmit = () => {
    const valid = legs.filter((l) => /^\d{4}-\d{2}-\d{2}$/.test(l.deliveryDate) && l.qty > 0);
    if (valid.length === 0) {
      alert('입고일과 수량(1박스 이상)을 1건 이상 입력해 주세요.');
      return;
    }
    // 동일 날짜가 중복 입력된 경우 자동 합산
    const mergedMap = new Map<string, number>();
    for (const l of valid) {
      mergedMap.set(l.deliveryDate, (mergedMap.get(l.deliveryDate) || 0) + l.qty);
    }
    const merged = Array.from(mergedMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([deliveryDate, qty]) => ({ deliveryDate, qty }));

    onApply(target.rowId, merged);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[260] bg-slate-900/45 backdrop-blur-[1px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 헤더 */}
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-1.5 text-sm font-black text-slate-900">
              <Layers className="w-4 h-4 text-indigo-600" />
              <span>입고일별 분할 발주 입력</span>
            </div>
            <div className="mt-1 text-xs font-bold text-slate-700 leading-snug">
              {target.name}
            </div>
            <div className="text-[11px] text-slate-500">
              {target.supplier} · 입수 {target.packUnit} · 박스단가 ₩{Math.round(target.boxPrice).toLocaleString()}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 입고일별 분할 행 목록 */}
        <div className="p-4 space-y-2.5 max-h-[55vh] overflow-y-auto">
          <div className="text-[11.5px] text-slate-500">
            원하는 입고일과 박스 수량을 각각 입력하세요. 확정 저장 시 <strong>입고일별 개별 발주서(PO)</strong>로 자동 생성됩니다.
          </div>

          <div className="space-y-2">
            {legs.map((leg, idx) => {
              const dow = getWeekdayCharYmd(leg.deliveryDate);
              return (
                <div
                  key={idx}
                  className="flex items-center gap-2 p-2 rounded-xl bg-slate-50 border border-slate-200"
                >
                  <span className="w-9 text-center text-[11px] font-black text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg py-1 shrink-0">
                    {idx + 1}차
                  </span>
                  <div className="flex items-center gap-1.5 flex-1">
                    <input
                      type="date"
                      value={leg.deliveryDate}
                      onChange={(e) => handleChangeDate(idx, e.target.value)}
                      className="flex-1 px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-mono font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                    />
                    <span className="w-6 text-center text-xs font-black text-slate-600">
                      {dow ? `(${dow})` : ''}
                    </span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <input
                      type="number"
                      min={1}
                      step={1}
                      value={leg.qty || ''}
                      onChange={(e) => handleChangeQty(idx, e.target.value)}
                      className="w-16 px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-right font-mono text-xs font-black text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                    />
                    <span className="text-xs font-bold text-slate-500">b</span>
                  </div>
                  <button
                    type="button"
                    disabled={legs.length <= 1}
                    onClick={() => handleRemoveLeg(idx)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 disabled:opacity-30 cursor-pointer"
                    title="이 차수 삭제"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>

          <button
            type="button"
            onClick={handleAddLeg}
            className="w-full py-2 rounded-xl border border-dashed border-slate-300 hover:border-indigo-400 hover:bg-indigo-50/40 text-slate-600 hover:text-indigo-700 text-xs font-bold flex items-center justify-center gap-1 transition cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>입고일 차수 추가</span>
          </button>
        </div>

        {/* 하단 합계 & 적용 버튼 */}
        <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2">
          <div className="text-xs">
            <span className="text-slate-500 font-semibold">합계 </span>
            <strong className="font-mono text-sm font-black text-slate-900">
              {totalBoxes.toLocaleString()}box
            </strong>
            <span className="ml-1.5 text-[11px] font-mono text-slate-500">
              (₩{Math.round(totalAmount).toLocaleString()})
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-xs font-bold text-slate-700 cursor-pointer"
            >
              취소
            </button>
            <button
              type="button"
              onClick={handleSubmit}
              disabled={totalBoxes <= 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white text-xs font-black shadow-2xs cursor-pointer"
            >
              <ShoppingCart className="w-3.5 h-3.5" />
              <span>바구니에 분할 담기</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

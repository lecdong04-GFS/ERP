'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { X, Plus, Trash2, Save, Truck, Info } from 'lucide-react';
import type { SupplierMoqConfig, SupplierMoqRule } from '@/lib/gfs/supplierMoq';

interface Props {
  open: boolean;
  config: SupplierMoqConfig;
  suppliers: string[];
  isSaving: boolean;
  onClose: () => void;
  onSave: (nextConfig: SupplierMoqConfig) => Promise<void>;
}

interface DraftRow {
  supplier: string;
  minBoxes: string;
  maxBoxes: string;
  minAmount: string;
  note: string;
}

export const SupplierMoqModal: React.FC<Props> = ({
  open,
  config,
  suppliers,
  isSaving,
  onClose,
  onSave,
}) => {
  const [rows, setRows] = useState<DraftRow[]>([]);
  const [newSupplier, setNewSupplier] = useState<string>('');

  useEffect(() => {
    if (!open) return;
    const init = Object.entries(config.rules || {})
      .sort(([a], [b]) => a.localeCompare(b, 'ko'))
      .map(([supplier, r]) => ({
        supplier,
        minBoxes: r.minBoxes ? String(r.minBoxes) : '',
        maxBoxes: r.maxBoxes ? String(r.maxBoxes) : '',
        minAmount: r.minAmount ? String(r.minAmount) : '',
        note: r.note || '',
      }));
    setRows(init);
    setNewSupplier('');
  }, [open, config]);

  const availableSuppliers = useMemo(() => {
    const used = new Set(rows.map((r) => r.supplier));
    return Array.from(new Set(suppliers.map((s) => s.trim()).filter(Boolean)))
      .filter((s) => !used.has(s))
      .sort((a, b) => a.localeCompare(b, 'ko'));
  }, [suppliers, rows]);

  if (!open) return null;

  const handleAdd = () => {
    const name = newSupplier.trim();
    if (!name) return;
    if (rows.some((r) => r.supplier === name)) return;
    setRows((prev) => [
      ...prev,
      { supplier: name, minBoxes: '', maxBoxes: '', minAmount: '', note: '' },
    ]);
    setNewSupplier('');
  };

  const handleUpdate = (idx: number, patch: Partial<DraftRow>) => {
    setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  };

  const handleRemove = (idx: number) => {
    setRows((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSubmit = async () => {
    const rules: Record<string, SupplierMoqRule> = {};
    for (const r of rows) {
      const name = r.supplier.trim();
      if (!name) continue;
      const minBoxes = Math.max(0, Math.round(Number(r.minBoxes) || 0));
      const maxBoxes = Math.max(0, Math.round(Number(r.maxBoxes) || 0));
      const minAmount = Math.max(0, Math.round(Number(r.minAmount) || 0));
      const note = r.note.trim();
      if (minBoxes > 0 || maxBoxes > 0 || minAmount > 0) {
        rules[name] = {
          ...(minBoxes > 0 ? { minBoxes } : {}),
          ...(maxBoxes > 0 ? { maxBoxes } : {}),
          ...(minAmount > 0 ? { minAmount } : {}),
          ...(note ? { note } : {}),
        };
      }
    }
    await onSave({ rules });
  };

  return (
    <div
      className="fixed inset-0 z-[240] bg-slate-900/45 backdrop-blur-[1px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[85vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 헤더 */}
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Truck className="w-5 h-5 text-slate-700" />
            <div>
              <h3 className="text-[15px] font-black text-slate-900">
                거래처별 권장 물량 · 차량 한도 설정
              </h3>
              <p className="text-[11.5px] text-slate-500">
                설정한 거래처에만 발주 화면에 조용한 참고 배지가 표시됩니다.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 cursor-pointer"
            aria-label="닫기"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 비차단 안내 */}
        <div className="px-5 py-2.5 bg-blue-50/70 border-b border-blue-100 flex items-start gap-2 text-[12px] text-blue-900">
          <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
          <span>
            <strong>발주 차단 없음:</strong> 최소 박스/금액에 미달해도 발주 확정은 언제든 그대로 진행됩니다.
            마감 임박(1시간 이내) 또는 결품 위험이 있으면 항상 발주가 최우선으로 표시됩니다.
          </span>
        </div>

        {/* 본문 */}
        <div className="p-5 overflow-y-auto flex-1 space-y-4">
          {/* 거래처 추가 */}
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={newSupplier}
              onChange={(e) => setNewSupplier(e.target.value)}
              className="flex-1 min-w-[200px] h-9 px-3 rounded-xl border border-slate-300 bg-white text-[13px] font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            >
              <option value="">거래처 선택...</option>
              {availableSuppliers.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={handleAdd}
              disabled={!newSupplier}
              className="inline-flex items-center gap-1 h-9 px-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-400 text-white text-[12.5px] font-bold cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              추가
            </button>
          </div>

          {/* 규칙 목록 */}
          {rows.length === 0 ? (
            <div className="py-10 text-center text-[13px] text-slate-500 border border-dashed border-slate-300 rounded-xl">
              등록된 거래처 기준이 없습니다. 위에서 거래처를 선택해 추가해 주세요.
            </div>
          ) : (
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <table className="w-full table-fixed text-left border-collapse text-[12.5px]">
                <colgroup>
                  <col className="w-[24%]" />
                  <col className="w-[14%]" />
                  <col className="w-[14%]" />
                  <col className="w-[19%]" />
                  <col className="w-[23%]" />
                  <col className="w-[6%]" />
                </colgroup>
                <thead className="bg-slate-100 text-slate-700 font-black border-b border-slate-200">
                  <tr>
                    <th className="py-2 px-2.5">거래처</th>
                    <th className="py-2 px-1.5 text-right">최소(박스)</th>
                    <th className="py-2 px-1.5 text-right">한도(박스)</th>
                    <th className="py-2 px-1.5 text-right">최소금액(원)</th>
                    <th className="py-2 px-2">메모</th>
                    <th className="py-2 px-1 text-center">삭제</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((r, idx) => (
                    <tr key={r.supplier} className="hover:bg-slate-50/70">
                      <td className="py-2 px-2.5 font-bold text-slate-900 truncate" title={r.supplier}>
                        {r.supplier}
                      </td>
                      <td className="py-1.5 px-1.5">
                        <input
                          type="number"
                          min={0}
                          placeholder="미설정"
                          value={r.minBoxes}
                          onChange={(e) => handleUpdate(idx, { minBoxes: e.target.value })}
                          className="w-full px-1.5 py-1 rounded-lg border border-slate-300 text-right font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                        />
                      </td>
                      <td className="py-1.5 px-1.5">
                        <input
                          type="number"
                          min={0}
                          placeholder="미설정"
                          value={r.maxBoxes}
                          onChange={(e) => handleUpdate(idx, { maxBoxes: e.target.value })}
                          className="w-full px-1.5 py-1 rounded-lg border border-slate-300 text-right font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                        />
                      </td>
                      <td className="py-1.5 px-1.5">
                        <input
                          type="number"
                          min={0}
                          step={10000}
                          placeholder="미설정"
                          value={r.minAmount}
                          onChange={(e) => handleUpdate(idx, { minAmount: e.target.value })}
                          className="w-full px-1.5 py-1 rounded-lg border border-slate-300 text-right font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                        />
                      </td>
                      <td className="py-1.5 px-2">
                        <input
                          type="text"
                          placeholder="예: 차량 70b±"
                          value={r.note}
                          onChange={(e) => handleUpdate(idx, { note: e.target.value })}
                          className="w-full px-2 py-1 rounded-lg border border-slate-200 text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                        />
                      </td>
                      <td className="py-1.5 px-1 text-center">
                        <button
                          type="button"
                          onClick={() => handleRemove(idx)}
                          className="p-1 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                          title="기준 삭제"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* 푸터 */}
        <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl text-[13px] font-bold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 cursor-pointer"
          >
            취소
          </button>
          <button
            type="button"
            disabled={isSaving}
            onClick={() => void handleSubmit()}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl text-[13px] font-black text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
          >
            <Save className="w-4 h-4" />
            {isSaving ? '저장 중...' : '저장'}
          </button>
        </div>
      </div>
    </div>
  );
};

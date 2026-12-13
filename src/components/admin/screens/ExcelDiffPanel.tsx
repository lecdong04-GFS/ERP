'use client';

import React, { useState, useRef } from 'react';
import {
  FileSpreadsheet,
  Upload,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  ArrowRight,
  CheckSquare,
  Square,
  ShieldAlert,
} from 'lucide-react';
import { erpToast } from '@/context/ToastContext';
import { erpConfirm } from '@/context/ConfirmContext';
import type { ExcelDiffRow } from '@/app/api/admin/ai-inspector/excel-diff/route';

interface DiffResponse {
  success: boolean;
  fileName: string;
  fileType: 'order_sheet' | 'stock_survey';
  fileTypeLabel: string;
  totalRows: number;
  matchedRows: number;
  exactMatchCount: number;
  diffCount: number;
  unmatchedCount: number;
  matchRate: number;
  diffs: ExcelDiffRow[];
  unmatched: Array<{ sheet: string; row: number; name: string; excelStock: number }>;
  error?: string;
}

export const ExcelDiffPanel: React.FC<{ onSynced?: () => void }> = ({ onSynced }) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [result, setResult] = useState<DiffResponse | null>(null);
  const [lastFile, setLastFile] = useState<File | null>(null);
  const [reasonFilter, setReasonFilter] = useState<string>('전체');
  const [selectedIds, setSelectedIds] = useState<Record<number, boolean>>({});
  const [syncFields, setSyncFields] = useState<{
    targetOrderDays: boolean;
    boxQty: boolean;
    currentStock: boolean;
  }>({
    targetOrderDays: true,
    boxQty: true,
    currentStock: false,
  });

  const analyzeFile = async (file: File) => {
    setAnalyzing(true);
    setLastFile(file);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch('/api/admin/ai-inspector/excel-diff', {
        method: 'POST',
        body: fd,
      });
      const json: DiffResponse = await res.json();
      if (!json.success) {
        erpToast.error(json.error || '엑셀 분석에 실패했습니다.');
        return;
      }
      setResult(json);
      setReasonFilter('전체');
      // Default sync fields: for stock survey enable currentStock; for order sheet default to orderDays + boxQty
      setSyncFields({
        targetOrderDays: json.fileType === 'order_sheet',
        boxQty: true,
        currentStock: json.fileType === 'stock_survey',
      });
      // Pre-select all syncable diffs
      const initSel: Record<number, boolean> = {};
      for (const d of json.diffs) {
        if (
          d.syncable.boxQty !== undefined ||
          d.syncable.targetOrderDays !== undefined ||
          d.syncable.currentStock !== undefined
        ) {
          initSel[d.productId] = true;
        }
      }
      setSelectedIds(initSel);
      erpToast.success(
        `${json.fileTypeLabel} 대조 완료 — 일치율 ${json.matchRate}% (차이 ${json.diffCount}건)`
      );
    } catch {
      erpToast.error('엑셀 대조 요청 중 오류가 발생했습니다.');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) analyzeFile(f);
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const f = e.dataTransfer.files?.[0];
    if (f) analyzeFile(f);
  };

  const filteredDiffs = (result?.diffs || []).filter(
    (d) => reasonFilter === '전체' || d.reasons.includes(reasonFilter)
  );

  const selectedRows = filteredDiffs.filter((d) => selectedIds[d.productId]);
  const allFilteredSelected =
    filteredDiffs.length > 0 && filteredDiffs.every((d) => selectedIds[d.productId]);

  const toggleAllFiltered = () => {
    const next = { ...selectedIds };
    for (const d of filteredDiffs) {
      next[d.productId] = !allFilteredSelected;
    }
    setSelectedIds(next);
  };

  const handleSyncSelected = async () => {
    const activeFields = Object.entries(syncFields)
      .filter(([, v]) => v)
      .map(([k]) => k);
    if (activeFields.length === 0) {
      erpToast.warning('반영할 항목(확보일수 / 입수량 / 현재고)을 1개 이상 선택해 주세요.');
      return;
    }

    const updates = selectedRows
      .map((d) => {
        const payload: Record<string, number> = { productId: d.productId };
        let hasChange = false;
        if (syncFields.targetOrderDays && d.syncable.targetOrderDays !== undefined) {
          payload.targetOrderDays = d.syncable.targetOrderDays;
          hasChange = true;
        }
        if (syncFields.boxQty && d.syncable.boxQty !== undefined) {
          payload.boxQty = d.syncable.boxQty;
          hasChange = true;
        }
        if (syncFields.currentStock && d.syncable.currentStock !== undefined) {
          payload.currentStock = d.syncable.currentStock;
          hasChange = true;
        }
        return hasChange ? payload : null;
      })
      .filter(Boolean);

    if (updates.length === 0) {
      erpToast.warning('선택한 반영 항목에 해당하는 변경 대상이 없습니다.');
      return;
    }

    const fieldLabels = activeFields
      .map((f) => (f === 'targetOrderDays' ? '확보일수' : f === 'boxQty' ? '입수량' : '현재고'))
      .join(', ');

    const ok = await erpConfirm(
      `선택한 ${updates.length}개 품목의 [${fieldLabels}] 값을 엑셀 기준으로 ERP DB에 동기화하시겠습니까?`,
      '엑셀 기준 원클릭 동기화',
      'warning'
    );
    if (!ok) return;

    setSyncing(true);
    try {
      const res = await fetch('/api/admin/ai-inspector/excel-diff', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updates, fields: activeFields }),
      });
      const json = await res.json();
      if (!json.success) {
        erpToast.error(json.error || '동기화 실패');
        return;
      }
      erpToast.success(
        `동기화 완료! (품목마스터 ${json.updatedProducts}건 · 현재고 ${json.updatedInventories}건 반영)`
      );
      if (lastFile) {
        await analyzeFile(lastFile);
      }
      onSynced?.();
    } catch {
      erpToast.error('동기화 처리 중 오류가 발생했습니다.');
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Dropzone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        onClick={() => fileInputRef.current?.click()}
        className={`rounded-2xl border-2 border-dashed p-6 text-center transition cursor-pointer ${
          isDragging
            ? 'border-blue-500 bg-blue-50/70'
            : 'border-slate-300 bg-white hover:border-slate-400 hover:bg-slate-50/60'
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept=".xlsx,.xls"
          onChange={handleFileChange}
          className="hidden"
        />
        <div className="flex flex-col items-center gap-2">
          <div className="w-11 h-11 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-center">
            {analyzing ? (
              <RefreshCw className="w-5 h-5 text-emerald-600 animate-spin" />
            ) : (
              <FileSpreadsheet className="w-5 h-5 text-emerald-600" />
            )}
          </div>
          <div className="text-[14.5px] font-black text-slate-800">
            {analyzing
              ? '엑셀과 ERP 실 DB를 1:1 전수 대조 중입니다...'
              : '통합발주서 또는 일일 재고조사표 엑셀을 끌어다 놓거나 클릭하세요'}
          </div>
          <p className="text-[12px] text-slate-500">
            파일 종류 자동 인식 · <strong className="text-slate-700">100% 읽기 전용 미리보기</strong> (반영 버튼을 누르기 전까지 DB 변경 없음)
          </p>
          {!analyzing && (
            <span className="mt-1 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-[12px] font-bold">
              <Upload className="w-3.5 h-3.5" />
              엑셀 파일 선택 (.xlsx)
            </span>
          )}
        </div>
      </div>

      {/* Results */}
      {result && (
        <div className="space-y-4">
          {/* Summary KPIs */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div className="bg-white rounded-xl border border-slate-200 px-3.5 py-2.5">
              <div className="text-[11px] font-bold text-slate-500">감지된 양식</div>
              <div className="text-[13.5px] font-black text-slate-900 truncate mt-0.5">
                {result.fileTypeLabel}
              </div>
              <div className="text-[11px] text-slate-400 truncate">{result.fileName}</div>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 px-3.5 py-2.5">
              <div className="text-[11px] font-bold text-slate-500">전체 일치율</div>
              <div
                className={`text-[21px] font-black tabular-nums ${
                  result.matchRate >= 95
                    ? 'text-emerald-600'
                    : result.matchRate >= 80
                    ? 'text-amber-600'
                    : 'text-rose-600'
                }`}
              >
                {result.matchRate}%
              </div>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 px-3.5 py-2.5">
              <div className="text-[11px] font-bold text-slate-500">완전 일치</div>
              <div className="text-[21px] font-black text-emerald-600 tabular-nums">
                {result.exactMatchCount}
                <span className="text-[12px] text-slate-400 font-bold ml-1">
                  / {result.matchedRows}
                </span>
              </div>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 px-3.5 py-2.5">
              <div className="text-[11px] font-bold text-slate-500">차이 발견</div>
              <div className="text-[21px] font-black text-amber-600 tabular-nums">
                {result.diffCount}건
              </div>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 px-3.5 py-2.5">
              <div className="text-[11px] font-bold text-slate-500">미매칭(재고/소요&gt;0)</div>
              <div className="text-[21px] font-black text-slate-700 tabular-nums">
                {result.unmatchedCount}건
              </div>
            </div>
          </div>

          {result.diffCount === 0 ? (
            <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-6 text-center space-y-1">
              <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto" />
              <div className="text-[15px] font-black text-emerald-800">
                엑셀과 ERP가 100% 완벽하게 일치합니다!
              </div>
              <p className="text-[12.5px] text-emerald-700">
                대조된 {result.matchedRows}개 활성 품목 모두 차이가 없습니다.
              </p>
            </div>
          ) : (
            <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
              {/* Filter + Sync Toolbar */}
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  {['전체', '발주일수 차이', '입수량 차이', '현재고 차이', '일사용량/BOM 차이'].map(
                    (rf) => {
                      const cnt =
                        rf === '전체'
                          ? result.diffs.length
                          : result.diffs.filter((d) => d.reasons.includes(rf)).length;
                      if (rf !== '전체' && cnt === 0) return null;
                      return (
                        <button
                          key={rf}
                          type="button"
                          onClick={() => setReasonFilter(rf)}
                          className={`px-2.5 py-1 rounded-lg text-[12px] font-bold cursor-pointer border transition ${
                            reasonFilter === rf
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {rf} ({cnt})
                        </button>
                      );
                    }
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex items-center gap-2.5 text-[12px] font-bold text-slate-700">
                    <span className="text-slate-400">반영 항목:</span>
                    {result.fileType === 'order_sheet' && (
                      <label className="inline-flex items-center gap-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={syncFields.targetOrderDays}
                          onChange={(e) =>
                            setSyncFields((p) => ({ ...p, targetOrderDays: e.target.checked }))
                          }
                          className="rounded border-slate-300"
                        />
                        확보일수
                      </label>
                    )}
                    <label className="inline-flex items-center gap-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={syncFields.boxQty}
                        onChange={(e) =>
                          setSyncFields((p) => ({ ...p, boxQty: e.target.checked }))
                        }
                        className="rounded border-slate-300"
                      />
                      입수량
                    </label>
                    <label className="inline-flex items-center gap-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={syncFields.currentStock}
                        onChange={(e) =>
                          setSyncFields((p) => ({ ...p, currentStock: e.target.checked }))
                        }
                        className="rounded border-slate-300"
                      />
                      현재고
                    </label>
                  </div>

                  <button
                    type="button"
                    onClick={handleSyncSelected}
                    disabled={syncing || selectedRows.length === 0}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-[12.5px] font-black shadow-xs transition cursor-pointer"
                  >
                    {syncing ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <ArrowRight className="w-3.5 h-3.5" />
                    )}
                    선택 {selectedRows.length}건 ERP 반영
                  </button>
                </div>
              </div>

              {/* Diff Table */}
              <div className="overflow-x-auto max-h-[520px] overflow-y-auto">
                <table className="w-full text-[12.5px]">
                  <thead className="bg-slate-50 text-slate-600 font-bold sticky top-0 z-10 border-b border-slate-200">
                    <tr>
                      <th className="px-3 py-2.5 text-center w-10">
                        <button
                          type="button"
                          onClick={toggleAllFiltered}
                          className="text-slate-600 hover:text-slate-900 cursor-pointer"
                          title="전체 선택/해제"
                        >
                          {allFilteredSelected ? (
                            <CheckSquare className="w-4 h-4 text-blue-600" />
                          ) : (
                            <Square className="w-4 h-4" />
                          )}
                        </button>
                      </th>
                      <th className="px-3 py-2.5 text-left">품목명 / 거래처</th>
                      <th className="px-3 py-2.5 text-left">차이 원인</th>
                      {result.fileType === 'order_sheet' && (
                        <th className="px-3 py-2.5 text-center">확보일수 (엑셀 발주일수→ERP)</th>
                      )}
                      <th className="px-3 py-2.5 text-center">입수량 (엑셀→ERP)</th>
                      <th className="px-3 py-2.5 text-center">현재고 (엑셀→ERP)</th>
                      {result.fileType === 'order_sheet' && (
                        <th className="px-3 py-2.5 text-center">일사용량 (엑셀/ERP)</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredDiffs.map((d) => {
                      const checked = !!selectedIds[d.productId];
                      return (
                        <tr
                          key={d.productId}
                          className={checked ? 'bg-blue-50/30 hover:bg-blue-50/50' : 'hover:bg-slate-50'}
                        >
                          <td className="px-3 py-2 text-center">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) =>
                                setSelectedIds((prev) => ({
                                  ...prev,
                                  [d.productId]: e.target.checked,
                                }))
                              }
                              className="rounded border-slate-300 cursor-pointer"
                            />
                          </td>
                          <td className="px-3 py-2">
                            <div className="font-bold text-slate-900">{d.name}</div>
                            <div className="text-[11px] text-slate-500">
                              {d.partner} · {d.warehouse}
                            </div>
                          </td>
                          <td className="px-3 py-2">
                            <div className="flex flex-wrap gap-1">
                              {d.reasons.map((r) => (
                                <span
                                  key={r}
                                  className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                                    r === '발주일수 차이'
                                      ? 'bg-rose-100 text-rose-700'
                                      : r === '입수량 차이'
                                      ? 'bg-purple-100 text-purple-700'
                                      : r === '현재고 차이'
                                      ? 'bg-amber-100 text-amber-800'
                                      : 'bg-slate-100 text-slate-700'
                                  }`}
                                >
                                  {r}
                                </span>
                              ))}
                            </div>
                          </td>
                          {result.fileType === 'order_sheet' && (
                            <td className="px-3 py-2 text-center font-mono whitespace-nowrap">
                              {d.reasons.includes('발주일수 차이') ? (
                                <span className="font-bold text-rose-600">
                                  {d.excel.targetOrderDays}일 ← {d.erp.targetOrderDays}일
                                </span>
                              ) : (
                                <span className="text-slate-400">{d.erp.targetOrderDays}일</span>
                              )}
                            </td>
                          )}
                          <td className="px-3 py-2 text-center font-mono whitespace-nowrap">
                            {d.reasons.includes('입수량 차이') ? (
                              <span className="font-bold text-purple-700">
                                {d.excel.boxQty} ← {d.erp.boxQty}
                              </span>
                            ) : (
                              <span className="text-slate-400">{d.erp.boxQty}</span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-center font-mono whitespace-nowrap">
                            {d.reasons.includes('현재고 차이') ? (
                              <span className="font-bold text-amber-700">
                                {d.excel.currentStock} ← {d.erp.currentStock}
                              </span>
                            ) : (
                              <span className="text-slate-400">{d.erp.currentStock}</span>
                            )}
                          </td>
                          {result.fileType === 'order_sheet' && (
                            <td className="px-3 py-2 text-center font-mono whitespace-nowrap">
                              {d.reasons.includes('일사용량/BOM 차이') ? (
                                <span className="font-bold text-slate-800">
                                  {d.excel.dailyUsage} / {d.erp.dailyUsage}
                                </span>
                              ) : (
                                <span className="text-slate-400">
                                  {d.excel.dailyUsage ?? '-'} / {d.erp.dailyUsage}
                                </span>
                              )}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Unmatched list */}
          {result.unmatched.length > 0 && (
            <div className="bg-amber-50/60 border border-amber-200 rounded-2xl p-4 space-y-2">
              <div className="flex items-center gap-1.5 text-[13px] font-black text-amber-900">
                <ShieldAlert className="w-4 h-4 text-amber-600" />
                ERP 마스터에 없는 엑셀 품목 ({result.unmatchedCount}건)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[12px]">
                {result.unmatched.map((u, i) => (
                  <div
                    key={i}
                    className="bg-white rounded-lg border border-amber-200/70 px-3 py-1.5 flex items-center justify-between gap-2"
                  >
                    <span className="font-bold text-slate-800 truncate">{u.name}</span>
                    <span className="text-slate-500 font-mono shrink-0">
                      {u.sheet} R{u.row} (재고 {u.excelStock})
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  FileSpreadsheet,
  Printer,
  RefreshCw,
  Save,
  RotateCcw,
  Edit3,
  CheckCircle2,
  Calculator,
  Package,
  Layers,
} from 'lucide-react';
import type {
  MonthlyClosingReportData,
  MonthlyClosingOverrides,
  MonthlyClosingNumbers,
} from '@/lib/gfs/monthlyClosingService';

function fmtWon(n: number): string {
  return Math.round(n || 0).toLocaleString('ko-KR');
}

function fmtPct(r: number, digits = 1): string {
  return `${((r || 0) * 100).toFixed(digits)}%`;
}

function getDefaultMonth(): string {
  const nowKst = new Date(Date.now() + 9 * 60 * 60 * 1000);
  const y = nowKst.getUTCFullYear();
  const m = nowKst.getUTCMonth() + 1;
  return `${y}-${String(m).padStart(2, '0')}`;
}

export const MonthlyClosingReportView: React.FC = () => {
  const [month, setMonth] = useState<string>(getDefaultMonth);
  const [data, setData] = useState<MonthlyClosingReportData | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [exporting, setExporting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [editMode, setEditMode] = useState<boolean>(false);
  const [draft, setDraft] = useState<MonthlyClosingNumbers | null>(null);
  const [reportDateDraft, setReportDateDraft] = useState<string>('');
  const [detailTab, setDetailTab] = useState<'warehouse' | 'shift2'>('warehouse');
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3000);
  };

  const fetchReport = useCallback(async (targetMonth: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/inventory/monthly-closing?month=${encodeURIComponent(targetMonth)}`, {
        cache: 'no-store',
      });
      const json = await res.json();
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || `서버 응답 오류 (HTTP ${res.status})`);
      }
      const d = json.data as MonthlyClosingReportData;
      setData(d);
      setDraft({ ...d.effective });
      setReportDateDraft(d.reportDate);
    } catch (e: any) {
      setError(e?.message || '보고서를 불러오지 못했습니다.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchReport(month);
  }, [month, fetchReport]);

  const effectiveNums: MonthlyClosingNumbers | null = useMemo(() => {
    if (!data) return null;
    return editMode && draft ? draft : data.effective;
  }, [data, editMode, draft]);

  const derived = useMemo(() => {
    if (!effectiveNums) return null;
    const n = effectiveNums;
    const normalTotal = Math.round(n.normalRawMaterial + n.normalSubMaterial);
    const unusedTotal = Math.round(n.unusedRawMaterial + n.unusedSubMaterial);
    const closingTotal = Math.round(normalTotal + unusedTotal);
    const rawMaterialTotal = Math.round(n.normalRawMaterial + n.unusedRawMaterial);
    const subMaterialTotal = Math.round(n.normalSubMaterial + n.unusedSubMaterial);
    const purchaseRate = n.salesAmount > 0 ? n.purchaseAmount / n.salesAmount : 0;
    const closingToSalesRate = n.salesAmount > 0 ? closingTotal / n.salesAmount : 0;
    const closingToPurchaseRate = n.purchaseAmount > 0 ? closingTotal / n.purchaseAmount : 0;
    const normalRatio = closingTotal > 0 ? normalTotal / closingTotal : 0;
    const unusedRatio = closingTotal > 0 ? unusedTotal / closingTotal : 0;
    const rawUnusedRatio = rawMaterialTotal > 0 ? n.unusedRawMaterial / rawMaterialTotal : 0;
    const subUnusedRatio = subMaterialTotal > 0 ? n.unusedSubMaterial / subMaterialTotal : 0;
    const discardToPurchaseRate = n.purchaseAmount > 0 ? n.discardAmount / n.purchaseAmount : 0;
    const discardToSalesRate = n.salesAmount > 0 ? n.discardAmount / n.salesAmount : 0;
    const usageAmount = Math.round(
      n.prevClosingTotal + n.purchaseAmount - closingTotal + n.nextMonthShift2Amount,
    );
    const usageRate = n.salesAmount > 0 ? usageAmount / n.salesAmount : 0;
    return {
      normalTotal,
      unusedTotal,
      closingTotal,
      rawMaterialTotal,
      subMaterialTotal,
      purchaseRate,
      closingToSalesRate,
      closingToPurchaseRate,
      normalRatio,
      unusedRatio,
      rawUnusedRatio,
      subUnusedRatio,
      discardToPurchaseRate,
      discardToSalesRate,
      usageAmount,
      usageRate,
    };
  }, [effectiveNums]);

  const handleSaveOverrides = async () => {
    if (!data || !draft) return;
    setSaving(true);
    try {
      const overrides: MonthlyClosingOverrides = {
        reportDate: reportDateDraft || data.reportDate,
        salesAmount: draft.salesAmount,
        purchaseAmount: draft.purchaseAmount,
        prevClosingTotal: draft.prevClosingTotal,
        normalRawMaterial: draft.normalRawMaterial,
        unusedRawMaterial: draft.unusedRawMaterial,
        normalSubMaterial: draft.normalSubMaterial,
        unusedSubMaterial: draft.unusedSubMaterial,
        discardAmount: draft.discardAmount,
        nextMonthShift2Amount: draft.nextMonthShift2Amount,
      };
      const res = await fetch('/api/inventory/monthly-closing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ month: data.month, overrides }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || '저장에 실패했습니다.');
      }
      setData(json.data);
      setDraft({ ...json.data.effective });
      setReportDateDraft(json.data.reportDate);
      setEditMode(false);
      showToast(`${data.year}년 ${data.monthNum}월 확정 보고서 값이 저장되었습니다.`);
    } catch (e: any) {
      alert(e?.message || '저장 중 오류가 발생했습니다.');
    } finally {
      setSaving(false);
    }
  };

  const handleResetToAuto = async () => {
    if (!data) return;
    if (!window.confirm('수기 보정값을 모두 지우고 ERP 자동집계 값으로 되돌리시겠습니까?')) return;
    setSaving(true);
    try {
      const res = await fetch('/api/inventory/monthly-closing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ month: data.month, reset: true }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success) throw new Error(json?.error || '초기화 실패');
      setData(json.data);
      setDraft({ ...json.data.effective });
      setReportDateDraft(json.data.reportDate);
      setEditMode(false);
      showToast('ERP 자동집계 값으로 초기화되었습니다.');
    } catch (e: any) {
      alert(e?.message || '초기화 중 오류가 발생했습니다.');
    } finally {
      setSaving(false);
    }
  };

  const handleExportExcel = async () => {
    if (!data || exporting) return;
    setExporting(true);
    try {
      const res = await fetch(`/api/inventory/monthly-closing/export?month=${encodeURIComponent(data.month)}`, {
        cache: 'no-store',
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => null);
        throw new Error(errJson?.error || `HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${data.year}년_${data.monthNum}월_기말재고_사용률_보고서.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e: any) {
      alert(`엑셀 다운로드 실패: ${e?.message || '알 수 없는 오류'}`);
    } finally {
      setExporting(false);
    }
  };

  const renderEditableAmount = (field: keyof MonthlyClosingNumbers, value: number, emphasis?: string) => {
    if (!editMode || !draft) {
      return <span className={`font-mono ${emphasis || ''}`}>{fmtWon(value)}</span>;
    }
    return (
      <input
        type="number"
        value={draft[field]}
        onChange={(e) =>
          setDraft((prev) => (prev ? { ...prev, [field]: Number(e.target.value) || 0 } : prev))
        }
        className="w-36 text-right font-mono px-2 py-0.5 border border-indigo-400 rounded bg-indigo-50/40 text-slate-900 font-bold focus:outline-none focus:ring-2 focus:ring-indigo-500"
      />
    );
  };

  const prevMNum = data ? Number(data.prevMonth.split('-')[1]) : 0;
  const nextMNum = data ? Number(data.nextMonthFirstDay.split('-')[1]) : 0;
  const hasOverrides = !!(data?.overrides && Object.keys(data.overrides).some((k) => !['updatedBy', 'updatedAt'].includes(k)));

  return (
    <div className="h-full overflow-y-auto bg-slate-50 p-4 md:p-6">
      {/* Top Action Bar */}
      <div className="print:hidden max-w-6xl mx-auto mb-4 flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl px-4 py-3 shadow-sm">
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <Calculator className="w-5 h-5 text-indigo-600" />
            <h1 className="text-base font-black text-slate-900">월말 기말재고조사 · 원부재료 사용률 보고서</h1>
          </div>
          <div className="flex items-center gap-1.5 bg-slate-100 px-2.5 py-1 rounded-lg border border-slate-200">
            <span className="text-xs font-bold text-slate-600">대상 월</span>
            <input
              type="month"
              value={month}
              onChange={(e) => {
                setEditMode(false);
                setMonth(e.target.value);
              }}
              className="text-sm font-bold text-slate-900 bg-transparent focus:outline-none cursor-pointer"
            />
          </div>
          {hasOverrides && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-indigo-100 text-indigo-700">
              <CheckCircle2 className="w-3.5 h-3.5" />
              확정 보정값 적용중
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => void fetchReport(month)}
            disabled={loading}
            className="px-3 py-1.5 text-xs font-bold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            새로고침
          </button>

          {!editMode ? (
            <button
              type="button"
              onClick={() => setEditMode(true)}
              disabled={!data}
              className="px-3 py-1.5 text-xs font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg flex items-center gap-1.5 cursor-pointer"
            >
              <Edit3 className="w-3.5 h-3.5" />
              금액 보정 / 확정
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={handleSaveOverrides}
                disabled={saving}
                className="px-3 py-1.5 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                {saving ? '저장 중...' : '확정값 저장'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditMode(false);
                  if (data) {
                    setDraft({ ...data.effective });
                    setReportDateDraft(data.reportDate);
                  }
                }}
                className="px-3 py-1.5 text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
              >
                취소
              </button>
            </>
          )}

          {hasOverrides && (
            <button
              type="button"
              onClick={handleResetToAuto}
              disabled={saving}
              className="px-2.5 py-1.5 text-xs font-bold text-slate-600 hover:text-rose-700 bg-white hover:bg-rose-50 border border-slate-200 rounded-lg flex items-center gap-1 cursor-pointer"
              title="수기 보정값을 지우고 ERP 자동집계 값으로 되돌립니다."
            >
              <RotateCcw className="w-3.5 h-3.5" />
              자동집계 복원
            </button>
          )}

          <button
            type="button"
            onClick={handleExportExcel}
            disabled={!data || exporting}
            className="px-3.5 py-1.5 text-xs font-black text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg flex items-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-50"
          >
            <FileSpreadsheet className="w-4 h-4" />
            {exporting ? '엑셀 생성 중...' : '결재용 엑셀 다운로드'}
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            disabled={!data}
            className="px-3 py-1.5 text-xs font-bold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg flex items-center gap-1.5 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            A4 인쇄
          </button>
        </div>
      </div>

      {toast && (
        <div className="print:hidden max-w-6xl mx-auto mb-3 px-4 py-2.5 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold rounded-lg">
          ✅ {toast}
        </div>
      )}

      {error && (
        <div className="max-w-6xl mx-auto mb-4 px-4 py-3 bg-rose-50 border border-rose-200 text-rose-700 text-sm font-semibold rounded-xl">
          {error}
        </div>
      )}

      {loading && !data ? (
        <div className="max-w-6xl mx-auto bg-white rounded-xl border border-slate-200 p-12 text-center text-slate-500 text-sm">
          월말 기말재고 및 원부재료 사용률을 집계하고 있습니다...
        </div>
      ) : null}

      {data && effectiveNums && derived && (
        <div className="max-w-6xl mx-auto space-y-5">
          {/* Printable Executive Approval Report Sheet */}
          <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-6 md:p-8 print:shadow-none print:border-0 print:p-0">
            {/* Header & Approval Box */}
            <div className="flex flex-col md:flex-row md:items-start justify-between gap-4 pb-5 border-b-2 border-slate-800">
              <div>
                <div className="text-xs font-bold text-indigo-700 tracking-wide mb-1">
                  (주)GFS 월말 마감 결재 보고서
                </div>
                <h2 className="text-2xl font-black text-slate-900 tracking-tight">
                  {data.year}년 {data.monthNum}월 기말재고조사 및 원부재료 사용률 보고서
                </h2>
                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                  <span>■ 작성기준: 가용(정상)재고 및 불용재고 별도 합산 기준 (단위: 원, VAT 별도)</span>
                  <span className="font-semibold text-slate-700">
                    보고일자:{' '}
                    {editMode ? (
                      <input
                        type="text"
                        value={reportDateDraft}
                        onChange={(e) => setReportDateDraft(e.target.value)}
                        className="border border-indigo-300 rounded px-1.5 py-0.5 text-xs font-bold text-slate-900 w-28"
                      />
                    ) : (
                      data.reportDate
                    )}
                  </span>
                </div>
              </div>

              {/* 3-Column Approval Box */}
              <table className="border-collapse border border-slate-400 text-xs shrink-0 self-end">
                <tbody>
                  <tr>
                    <td
                      rowSpan={2}
                      className="border border-slate-400 bg-slate-100 px-2.5 py-1 text-center font-black text-slate-700 leading-tight"
                    >
                      결<br />재
                    </td>
                    <td className="border border-slate-400 bg-slate-100 px-5 py-1 text-center font-bold text-slate-700">
                      담 당
                    </td>
                    <td className="border border-slate-400 bg-slate-100 px-5 py-1 text-center font-bold text-slate-700">
                      팀 장
                    </td>
                    <td className="border border-slate-400 bg-slate-100 px-5 py-1 text-center font-bold text-slate-700">
                      대표이사
                    </td>
                  </tr>
                  <tr>
                    <td className="border border-slate-400 h-12" />
                    <td className="border border-slate-400 h-12" />
                    <td className="border border-slate-400 h-12" />
                  </tr>
                </tbody>
              </table>
            </div>

            {/* Top 5 KPI Cards */}
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 my-5">
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                <div className="text-[11px] font-bold text-slate-500">당월 총 매출금액</div>
                <div className="mt-1 text-lg font-black font-mono text-slate-900">
                  {fmtWon(effectiveNums.salesAmount)}
                  <span className="text-xs font-semibold text-slate-500 ml-0.5">원</span>
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500">산출 기준 (100%)</div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                <div className="text-[11px] font-bold text-slate-500">당월 매입 총액</div>
                <div className="mt-1 text-lg font-black font-mono text-slate-900">
                  {fmtWon(effectiveNums.purchaseAmount)}
                  <span className="text-xs font-semibold text-slate-500 ml-0.5">원</span>
                </div>
                <div className="mt-0.5 text-[11px] font-semibold text-blue-700">
                  매출 대비 {fmtPct(derived.purchaseRate)}
                </div>
              </div>

              <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3.5">
                <div className="text-[11px] font-bold text-emerald-800">정상 원·부자재 합계</div>
                <div className="mt-1 text-lg font-black font-mono text-emerald-950">
                  {fmtWon(derived.normalTotal)}
                  <span className="text-xs font-semibold text-emerald-700 ml-0.5">원</span>
                </div>
                <div className="mt-0.5 text-[11px] text-emerald-700">
                  기말재고 중 {fmtPct(derived.normalRatio)}
                </div>
              </div>

              <div className="rounded-xl border border-rose-200 bg-rose-50/60 p-3.5">
                <div className="text-[11px] font-bold text-rose-800">불용 원·부자재 합계</div>
                <div className="mt-1 text-lg font-black font-mono text-rose-700">
                  {fmtWon(derived.unusedTotal)}
                  <span className="text-xs font-semibold text-rose-600 ml-0.5">원</span>
                </div>
                <div className="mt-0.5 text-[11px] text-rose-700">
                  기말재고 중 {fmtPct(derived.unusedRatio)}
                </div>
              </div>

              <div className="rounded-xl border-2 border-indigo-400 bg-indigo-50/80 p-3.5 col-span-2 lg:col-span-1">
                <div className="text-[11px] font-black text-indigo-800">당월 원부재료 사용률</div>
                <div className="mt-1 text-2xl font-black font-mono text-indigo-700">
                  {fmtPct(derived.usageRate)}
                </div>
                <div className="mt-0.5 text-[11px] font-semibold text-indigo-700">
                  사용액 {fmtWon(derived.usageAmount)}원
                </div>
              </div>
            </div>

            {/* Table 1: 매출·매입 및 기말재고 총괄표 */}
            <div className="mb-6">
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-sm font-black text-slate-800">
                  ■ 1. {data.year}년 {data.monthNum}월 매출·매입 및 기말재고 총괄표
                </h3>
                <span className="text-[11px] text-slate-500">
                  기말재고 기준:{' '}
                  {data.closingSnapshotDate
                    ? `${data.closingSnapshotDate} 재고조사표 스냅샷`
                    : 'ERP 실시간 현재고'}
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full border-collapse border border-slate-300 text-xs">
                  <thead>
                    <tr className="bg-[#1E3A5F] text-white">
                      <th className="border border-slate-400 px-2.5 py-2 text-center w-24">구 분</th>
                      <th className="border border-slate-400 px-3 py-2 text-left w-48">항 목</th>
                      <th className="border border-slate-400 px-3 py-2 text-left w-52">상세 분류</th>
                      <th className="border border-slate-400 px-3 py-2 text-right w-40">금 액 (원)</th>
                      <th className="border border-slate-400 px-2.5 py-2 text-right w-24">재고 비중</th>
                      <th className="border border-slate-400 px-2.5 py-2 text-right w-24">매입대비율</th>
                      <th className="border border-slate-400 px-3 py-2 text-left">비 고</th>
                    </tr>
                  </thead>
                  <tbody>
                    {/* 당월 실적 */}
                    <tr>
                      <td rowSpan={2} className="border border-slate-300 bg-slate-100 text-center font-bold text-slate-800">
                        당월 실적
                      </td>
                      <td className="border border-slate-300 px-3 py-2 font-semibold">당월 총 매출금액</td>
                      <td className="border border-slate-300 px-3 py-2 text-slate-600">{data.monthNum}월 당월 총 매출액</td>
                      <td className="border border-slate-300 px-3 py-2 text-right font-bold">
                        {renderEditableAmount('salesAmount', effectiveNums.salesAmount)}
                      </td>
                      <td className="border border-slate-300 px-2.5 py-2 text-center text-slate-400">-</td>
                      <td className="border border-slate-300 px-2.5 py-2 text-center text-slate-400">-</td>
                      <td className="border border-slate-300 px-3 py-2 text-slate-600">매입률·사용률 산출 기준 (100%)</td>
                    </tr>
                    <tr>
                      <td className="border border-slate-300 px-3 py-2 font-semibold">당월 매입 총액</td>
                      <td className="border border-slate-300 px-3 py-2 text-slate-600">
                        매출 금액 대비 ({fmtPct(derived.purchaseRate)})
                      </td>
                      <td className="border border-slate-300 px-3 py-2 text-right font-bold">
                        {renderEditableAmount('purchaseAmount', effectiveNums.purchaseAmount)}
                      </td>
                      <td className="border border-slate-300 px-2.5 py-2 text-center text-slate-400">-</td>
                      <td className="border border-slate-300 px-2.5 py-2 text-right font-mono">100.0%</td>
                      <td className="border border-slate-300 px-3 py-2 text-slate-600">
                        매출 금액 대비 {fmtPct(derived.purchaseRate)}
                      </td>
                    </tr>

                    {/* 핵심 재고 */}
                    <tr className="bg-slate-50/70">
                      <td rowSpan={2} className="border border-slate-300 bg-slate-100 text-center font-bold text-slate-800">
                        핵심 재고
                      </td>
                      <td className="border border-slate-300 px-3 py-2 font-bold">정상 원재료 + 정상 부자재</td>
                      <td className="border border-slate-300 px-3 py-2 font-medium text-slate-700">정상(가용) 원·부자재 합계</td>
                      <td className="border border-slate-300 px-3 py-2 text-right font-mono font-bold text-slate-900">
                        {fmtWon(derived.normalTotal)}
                      </td>
                      <td className="border border-slate-300 px-2.5 py-2 text-right font-mono font-semibold">
                        {fmtPct(derived.normalRatio)}
                      </td>
                      <td className="border border-slate-300 px-2.5 py-2 text-right font-mono">
                        {fmtPct(effectiveNums.purchaseAmount > 0 ? derived.normalTotal / effectiveNums.purchaseAmount : 0)}
                      </td>
                      <td className="border border-slate-300 px-3 py-2 text-slate-600">
                        정상 가용 재고 ({fmtPct(derived.normalRatio)})
                      </td>
                    </tr>
                    <tr className="bg-rose-50/50 text-rose-800">
                      <td className="border border-slate-300 px-3 py-2 font-bold">불용 원자재 + 불용 부자재</td>
                      <td className="border border-slate-300 px-3 py-2 font-medium">불용 원·부자재 합계</td>
                      <td className="border border-slate-300 px-3 py-2 text-right font-mono font-bold">
                        {fmtWon(derived.unusedTotal)}
                      </td>
                      <td className="border border-slate-300 px-2.5 py-2 text-right font-mono font-bold">
                        {fmtPct(derived.unusedRatio)}
                      </td>
                      <td className="border border-slate-300 px-2.5 py-2 text-right font-mono">
                        {fmtPct(effectiveNums.purchaseAmount > 0 ? derived.unusedTotal / effectiveNums.purchaseAmount : 0)}
                      </td>
                      <td className="border border-slate-300 px-3 py-2 font-semibold">
                        불용 재고 합계 ({fmtPct(derived.unusedRatio)})
                      </td>
                    </tr>

                    {/* 재고 합계 */}
                    <tr className="bg-blue-50 font-black text-blue-950">
                      <td className="border border-slate-300 text-center py-2.5">재고 합계</td>
                      <td className="border border-slate-300 px-3 py-2.5">기말재고 총액</td>
                      <td className="border border-slate-300 px-3 py-2.5">정상 재고 + 불용 재고 총계</td>
                      <td className="border border-slate-300 px-3 py-2.5 text-right font-mono text-sm">
                        {fmtWon(derived.closingTotal)}
                      </td>
                      <td className="border border-slate-300 px-2.5 py-2.5 text-right font-mono">100.0%</td>
                      <td className="border border-slate-300 px-2.5 py-2.5 text-right font-mono">
                        {fmtPct(derived.closingToPurchaseRate)}
                      </td>
                      <td className="border border-slate-300 px-3 py-2.5">
                        매출 대비 재고율 {fmtPct(derived.closingToSalesRate)}
                      </td>
                    </tr>

                    {/* 손실 관리 */}
                    <tr>
                      <td className="border border-slate-300 bg-slate-100 text-center font-bold text-slate-800">
                        손실 관리
                      </td>
                      <td className="border border-slate-300 px-3 py-2 font-semibold">폐기물 총액</td>
                      <td className="border border-slate-300 px-3 py-2 text-slate-600">당월 확정 폐기 처리액</td>
                      <td className="border border-slate-300 px-3 py-2 text-right">
                        {renderEditableAmount('discardAmount', effectiveNums.discardAmount)}
                      </td>
                      <td className="border border-slate-300 px-2.5 py-2 text-center text-slate-400">-</td>
                      <td className="border border-slate-300 px-2.5 py-2 text-right font-mono">
                        {fmtPct(derived.discardToPurchaseRate, 2)}
                      </td>
                      <td className="border border-slate-300 px-3 py-2 text-slate-600">
                        매입 대비 {fmtPct(derived.discardToPurchaseRate, 2)} / 매출 대비{' '}
                        {fmtPct(derived.discardToSalesRate, 2)}
                      </td>
                    </tr>

                    {/* 세부 내역: 원재료 */}
                    <tr>
                      <td rowSpan={6} className="border border-slate-300 bg-slate-100 text-center font-bold text-slate-800">
                        세부 내역
                      </td>
                      <td rowSpan={2} className="border border-slate-300 px-3 py-2 font-bold text-center bg-slate-50/50">
                        원재료
                      </td>
                      <td className="border border-slate-300 px-3 py-2">정상(가용) 원재료</td>
                      <td className="border border-slate-300 px-3 py-2 text-right">
                        {renderEditableAmount('normalRawMaterial', effectiveNums.normalRawMaterial)}
                      </td>
                      <td className="border border-slate-300 px-2.5 py-2 text-right font-mono">
                        {fmtPct(derived.closingTotal > 0 ? effectiveNums.normalRawMaterial / derived.closingTotal : 0)}
                      </td>
                      <td className="border border-slate-300 px-2.5 py-2 text-right font-mono">
                        {fmtPct(effectiveNums.purchaseAmount > 0 ? effectiveNums.normalRawMaterial / effectiveNums.purchaseAmount : 0)}
                      </td>
                      <td className="border border-slate-300 px-3 py-2 text-slate-600">냉장1·냉장2·냉동·상온 정상분</td>
                    </tr>
                    <tr className="bg-rose-50/30 text-rose-800">
                      <td className="border border-slate-300 px-3 py-2 font-semibold">불용 원자재</td>
                      <td className="border border-slate-300 px-3 py-2 text-right">
                        {renderEditableAmount('unusedRawMaterial', effectiveNums.unusedRawMaterial, 'font-bold')}
                      </td>
                      <td className="border border-slate-300 px-2.5 py-2 text-right font-mono">
                        {fmtPct(derived.closingTotal > 0 ? effectiveNums.unusedRawMaterial / derived.closingTotal : 0)}
                      </td>
                      <td className="border border-slate-300 px-2.5 py-2 text-right font-mono">
                        {fmtPct(effectiveNums.purchaseAmount > 0 ? effectiveNums.unusedRawMaterial / effectiveNums.purchaseAmount : 0)}
                      </td>
                      <td className="border border-slate-300 px-3 py-2 font-semibold">
                        원재료 내 불용비중 {fmtPct(derived.rawUnusedRatio)}
                      </td>
                    </tr>
                    <tr className="bg-slate-50 font-bold">
                      <td className="border border-slate-300 px-3 py-2">원재료 소계</td>
                      <td className="border border-slate-300 px-3 py-2 text-slate-600">정상 원재료 + 불용 원자재</td>
                      <td className="border border-slate-300 px-3 py-2 text-right font-mono">
                        {fmtWon(derived.rawMaterialTotal)}
                      </td>
                      <td className="border border-slate-300 px-2.5 py-2 text-right font-mono">
                        {fmtPct(derived.closingTotal > 0 ? derived.rawMaterialTotal / derived.closingTotal : 0)}
                      </td>
                      <td className="border border-slate-300 px-2.5 py-2 text-right font-mono">
                        {fmtPct(effectiveNums.purchaseAmount > 0 ? derived.rawMaterialTotal / effectiveNums.purchaseAmount : 0)}
                      </td>
                      <td className="border border-slate-300 px-3 py-2" />
                    </tr>

                    {/* 세부 내역: 부자재 */}
                    <tr>
                      <td rowSpan={2} className="border border-slate-300 px-3 py-2 font-bold text-center bg-slate-50/50">
                        부자재
                      </td>
                      <td className="border border-slate-300 px-3 py-2">정상(가용) 부자재</td>
                      <td className="border border-slate-300 px-3 py-2 text-right">
                        {renderEditableAmount('normalSubMaterial', effectiveNums.normalSubMaterial)}
                      </td>
                      <td className="border border-slate-300 px-2.5 py-2 text-right font-mono">
                        {fmtPct(derived.closingTotal > 0 ? effectiveNums.normalSubMaterial / derived.closingTotal : 0)}
                      </td>
                      <td className="border border-slate-300 px-2.5 py-2 text-right font-mono">
                        {fmtPct(effectiveNums.purchaseAmount > 0 ? effectiveNums.normalSubMaterial / effectiveNums.purchaseAmount : 0)}
                      </td>
                      <td className="border border-slate-300 px-3 py-2 text-slate-600">부자재 창고 정상분</td>
                    </tr>
                    <tr className="bg-rose-50/30 text-rose-800">
                      <td className="border border-slate-300 px-3 py-2 font-semibold">불용 부자재</td>
                      <td className="border border-slate-300 px-3 py-2 text-right">
                        {renderEditableAmount('unusedSubMaterial', effectiveNums.unusedSubMaterial, 'font-bold')}
                      </td>
                      <td className="border border-slate-300 px-2.5 py-2 text-right font-mono">
                        {fmtPct(derived.closingTotal > 0 ? effectiveNums.unusedSubMaterial / derived.closingTotal : 0)}
                      </td>
                      <td className="border border-slate-300 px-2.5 py-2 text-right font-mono">
                        {fmtPct(effectiveNums.purchaseAmount > 0 ? effectiveNums.unusedSubMaterial / effectiveNums.purchaseAmount : 0)}
                      </td>
                      <td className="border border-slate-300 px-3 py-2 font-semibold">
                        부자재 내 불용비중 {fmtPct(derived.subUnusedRatio)}
                      </td>
                    </tr>
                    <tr className="bg-slate-50 font-bold">
                      <td className="border border-slate-300 px-3 py-2">부자재 소계</td>
                      <td className="border border-slate-300 px-3 py-2 text-slate-600">정상 부자재 + 불용 부자재</td>
                      <td className="border border-slate-300 px-3 py-2 text-right font-mono">
                        {fmtWon(derived.subMaterialTotal)}
                      </td>
                      <td className="border border-slate-300 px-2.5 py-2 text-right font-mono">
                        {fmtPct(derived.closingTotal > 0 ? derived.subMaterialTotal / derived.closingTotal : 0)}
                      </td>
                      <td className="border border-slate-300 px-2.5 py-2 text-right font-mono">
                        {fmtPct(effectiveNums.purchaseAmount > 0 ? derived.subMaterialTotal / effectiveNums.purchaseAmount : 0)}
                      </td>
                      <td className="border border-slate-300 px-3 py-2" />
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            {/* Table 2: 원부재료 사용액 및 사용률 산출표 */}
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <h3 className="text-sm font-black text-slate-800">
                  ■ 2. {data.year}년 {data.monthNum}월 원부재료 사용액 및 사용률 산출표
                </h3>
                <span className="text-[11px] font-semibold text-indigo-700 bg-indigo-50 px-2.5 py-0.5 rounded-full border border-indigo-200">
                  공식: ({prevMNum}월 기말 + {data.monthNum}월 매입 − {data.monthNum}월 기말 + {nextMNum}/1 2편 사용액) ÷{' '}
                  {data.monthNum}월 매출
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full border-collapse border border-slate-300 text-xs">
                  <thead>
                    <tr className="bg-[#1E3A5F] text-white">
                      <th className="border border-slate-400 px-2.5 py-2 text-center w-16">부 호</th>
                      <th className="border border-slate-400 px-3 py-2 text-left w-56">산출 항목</th>
                      <th className="border border-slate-400 px-3 py-2 text-left w-64">기준 / 근거</th>
                      <th className="border border-slate-400 px-3 py-2 text-right w-40">금 액 (원)</th>
                      <th className="border border-slate-400 px-2.5 py-2 text-right w-24">매출대비율</th>
                      <th className="border border-slate-400 px-3 py-2 text-left">비 고</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td className="border border-slate-300 text-center font-black text-emerald-700">(+)</td>
                      <td className="border border-slate-300 px-3 py-2 font-semibold">
                        {prevMNum}월 기말재고 (기초재고)
                      </td>
                      <td className="border border-slate-300 px-3 py-2 text-slate-600">
                        {data.prevSnapshotDate ? `${data.prevSnapshotDate} 기말 실사 기준` : `${data.prevMonth} 기말재고`}
                      </td>
                      <td className="border border-slate-300 px-3 py-2 text-right">
                        {renderEditableAmount('prevClosingTotal', effectiveNums.prevClosingTotal)}
                      </td>
                      <td className="border border-slate-300 px-2.5 py-2 text-right font-mono">
                        {fmtPct(effectiveNums.salesAmount > 0 ? effectiveNums.prevClosingTotal / effectiveNums.salesAmount : 0)}
                      </td>
                      <td className="border border-slate-300 px-3 py-2 text-slate-500">전월 말일 마감 재고 총액</td>
                    </tr>
                    <tr>
                      <td className="border border-slate-300 text-center font-black text-emerald-700">(+)</td>
                      <td className="border border-slate-300 px-3 py-2 font-semibold">{data.monthNum}월 총 매입금액</td>
                      <td className="border border-slate-300 px-3 py-2 text-slate-600">{data.monthNum}월 입고 확정 총액</td>
                      <td className="border border-slate-300 px-3 py-2 text-right font-mono">
                        {fmtWon(effectiveNums.purchaseAmount)}
                      </td>
                      <td className="border border-slate-300 px-2.5 py-2 text-right font-mono">
                        {fmtPct(derived.purchaseRate)}
                      </td>
                      <td className="border border-slate-300 px-3 py-2 text-slate-500">총괄표 당월 매입 총액 연동</td>
                    </tr>
                    <tr>
                      <td className="border border-slate-300 text-center font-black text-rose-700">(-)</td>
                      <td className="border border-slate-300 px-3 py-2 font-semibold">
                        {data.monthNum}월 말 기말재고 총액
                      </td>
                      <td className="border border-slate-300 px-3 py-2 text-slate-600">
                        {data.closingSnapshotDate
                          ? `${data.closingSnapshotDate} 실사 스냅샷 기준`
                          : 'ERP 실시간 현재고 기준'}
                      </td>
                      <td className="border border-slate-300 px-3 py-2 text-right font-mono text-rose-700 font-semibold">
                        -{fmtWon(derived.closingTotal)}
                      </td>
                      <td className="border border-slate-300 px-2.5 py-2 text-right font-mono">
                        {fmtPct(derived.closingToSalesRate)}
                      </td>
                      <td className="border border-slate-300 px-3 py-2 text-slate-500">정상 + 불용 기말재고 총계 차감</td>
                    </tr>
                    <tr>
                      <td className="border border-slate-300 text-center font-black text-emerald-700">(+)</td>
                      <td className="border border-slate-300 px-3 py-2 font-semibold">
                        {nextMNum}월 1일 2편 사용 원부재료 가액
                      </td>
                      <td className="border border-slate-300 px-3 py-2 text-slate-600">
                        {data.shift2OrderDate
                          ? `${data.shift2OrderDate} 2편(${data.shift2OrderQty.toLocaleString()}개) × BOM`
                          : `${data.nextMonthFirstDay} 2편 투입 원부재료`}
                      </td>
                      <td className="border border-slate-300 px-3 py-2 text-right">
                        {renderEditableAmount('nextMonthShift2Amount', effectiveNums.nextMonthShift2Amount)}
                      </td>
                      <td className="border border-slate-300 px-2.5 py-2 text-right font-mono">
                        {fmtPct(
                          effectiveNums.salesAmount > 0
                            ? effectiveNums.nextMonthShift2Amount / effectiveNums.salesAmount
                            : 0,
                        )}
                      </td>
                      <td className="border border-slate-300 px-3 py-2 text-slate-500">
                        당월 매출 귀속 2편 기간귀속 보정
                      </td>
                    </tr>
                    <tr className="bg-blue-50 font-black text-blue-950">
                      <td className="border border-slate-300 text-center py-2.5">(=)</td>
                      <td className="border border-slate-300 px-3 py-2.5">{data.monthNum}월 원부재료 총 사용액</td>
                      <td className="border border-slate-300 px-3 py-2.5">
                        전월기말 + 당월매입 − 당월기말 + 익월1일 2편
                      </td>
                      <td className="border border-slate-300 px-3 py-2.5 text-right font-mono text-sm">
                        {fmtWon(derived.usageAmount)}
                      </td>
                      <td className="border border-slate-300 px-2.5 py-2.5 text-right font-mono">
                        {fmtPct(derived.usageRate)}
                      </td>
                      <td className="border border-slate-300 px-3 py-2.5">당월 실제 투입 원부재료 원가</td>
                    </tr>
                    <tr className="bg-indigo-100/80 font-black text-indigo-950">
                      <td className="border border-indigo-300 text-center py-3">결과</td>
                      <td className="border border-indigo-300 px-3 py-3 text-sm">
                        {data.year}년 {data.monthNum}월 원부재료 사용률
                      </td>
                      <td className="border border-indigo-300 px-3 py-3">
                        {data.monthNum}월 총 사용액 ÷ {data.monthNum}월 총 매출금액
                      </td>
                      <td
                        colSpan={2}
                        className="border border-indigo-300 px-3 py-3 text-right font-mono text-lg text-indigo-800"
                      >
                        {fmtPct(derived.usageRate)}
                      </td>
                      <td className="border border-indigo-300 px-3 py-3 text-indigo-900">
                        매입률({fmtPct(derived.purchaseRate)}) 대비{' '}
                        {((derived.usageRate - derived.purchaseRate) * 100 >= 0 ? '+' : '')}
                        {((derived.usageRate - derived.purchaseRate) * 100).toFixed(1)}%p
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Detail Tabs (Screen Only) */}
          <div className="print:hidden bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
            <div className="flex items-center border-b border-slate-200 px-4 pt-3 gap-4">
              <button
                type="button"
                onClick={() => setDetailTab('warehouse')}
                className={`pb-2.5 text-xs font-black flex items-center gap-1.5 border-b-2 transition-colors cursor-pointer ${
                  detailTab === 'warehouse'
                    ? 'border-indigo-600 text-indigo-700'
                    : 'border-transparent text-slate-500 hover:text-slate-700'
                }`}
              >
                <Package className="w-4 h-4" />
                창고별 기말재고 요약 ({data.warehouseBreakdown.length}개 창고)
              </button>
              <button
                type="button"
                onClick={() => setDetailTab('shift2')}
                className={`pb-2.5 text-xs font-black flex items-center gap-1.5 border-b-2 transition-colors cursor-pointer ${
                  detailTab === 'shift2'
                    ? 'border-indigo-600 text-indigo-700'
                    : 'border-transparent text-slate-500 hover:text-slate-700'
                }`}
              >
                <Layers className="w-4 h-4" />
                {nextMNum}월 1일 2편 투입 원부재료 산출 근거 ({data.shift2Items.length}개 자재 ·{' '}
                {fmtWon(data.auto.nextMonthShift2Amount)}원)
              </button>
            </div>

            {detailTab === 'warehouse' ? (
              <div className="p-4 overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-100 text-slate-700 border-b border-slate-200">
                      <th className="py-2 px-3 text-left">창고</th>
                      <th className="py-2 px-3 text-center">분류</th>
                      <th className="py-2 px-3 text-right">정상 품목수</th>
                      <th className="py-2 px-3 text-right">정상 재고금액(원)</th>
                      <th className="py-2 px-3 text-right">불용 품목수</th>
                      <th className="py-2 px-3 text-right">불용 재고금액(원)</th>
                      <th className="py-2 px-3 text-right">합계 금액(원)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.warehouseBreakdown.map((w) => (
                      <tr key={w.warehouse} className="border-b border-slate-100 hover:bg-slate-50">
                        <td className="py-2 px-3 font-bold text-slate-800">{w.warehouse}</td>
                        <td className="py-2 px-3 text-center">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                              w.group === '부자재'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-sky-100 text-sky-800'
                            }`}
                          >
                            {w.group}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-right font-mono">{w.normalCount.toLocaleString()}</td>
                        <td className="py-2 px-3 text-right font-mono font-semibold">{fmtWon(w.normalAmount)}</td>
                        <td className="py-2 px-3 text-right font-mono text-rose-600">{w.unusedCount.toLocaleString()}</td>
                        <td className="py-2 px-3 text-right font-mono text-rose-700 font-semibold">
                          {fmtWon(w.unusedAmount)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono font-black text-slate-900">
                          {fmtWon(w.totalAmount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="p-4 overflow-x-auto max-h-96 overflow-y-auto">
                {data.shift2Items.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-500">
                    해당 월 말일 기준 2편 수주 데이터가 없습니다. (금액 보정 버튼으로 직접 입력하실 수 있습니다.)
                  </div>
                ) : (
                  <table className="w-full text-xs border-collapse">
                    <thead className="sticky top-0 bg-slate-100 text-slate-700">
                      <tr className="border-b border-slate-200">
                        <th className="py-2 px-3 text-left">창고</th>
                        <th className="py-2 px-3 text-left">거래처</th>
                        <th className="py-2 px-3 text-left">원부재료 품명</th>
                        <th className="py-2 px-3 text-right">2편 소요(봉)</th>
                        <th className="py-2 px-3 text-right">봉단가(원)</th>
                        <th className="py-2 px-3 text-right">사용 가액(원)</th>
                        <th className="py-2 px-3 text-left">투입 완제품</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.shift2Items.map((it, idx) => (
                        <tr key={`${it.productName}-${idx}`} className="border-b border-slate-100 hover:bg-slate-50">
                          <td className="py-1.5 px-3 font-semibold text-slate-600">{it.warehouse}</td>
                          <td className="py-1.5 px-3 text-slate-600">{it.supplier}</td>
                          <td className="py-1.5 px-3 font-semibold text-slate-900">{it.productName}</td>
                          <td className="py-1.5 px-3 text-right font-mono">{it.bags.toLocaleString()}</td>
                          <td className="py-1.5 px-3 text-right font-mono">{fmtWon(it.unitPrice)}</td>
                          <td className="py-1.5 px-3 text-right font-mono font-bold text-indigo-700">
                            {fmtWon(it.amount)}
                          </td>
                          <td className="py-1.5 px-3 text-slate-500 truncate max-w-xs" title={it.parents.join(', ')}>
                            {it.parents.join(', ')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

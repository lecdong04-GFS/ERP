'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Plus,
  Trash2,
  Save,
  Printer,
  CalendarPlus,
  RefreshCw,
  FileDown,
  X,
} from 'lucide-react';
import {
  buildPrepaidPaymentRequestPrintHtml,
  calcLineAmounts,
  type PrepaidPaymentItem,
  type PrepaidPaymentSheetData,
  type PrepaidTaxType,
} from '@/lib/gfs/prepaidPaymentRequestPrint';

export interface PrepaidCatalogRow {
  key: string;
  vendorName: string;
  displayName: string;
  boxPrice: number;
  unitPrice: number;
  group: string;
}

interface Props {
  catalogRows: PrepaidCatalogRow[];
  onToast: (msg: string) => void;
}

function kstToday(): string {
  return new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function fmtDateShort(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  return m ? `${Number(m[2])}/${Number(m[3])}` : ymd;
}

export const PrepaidPaymentRequestTab: React.FC<Props> = ({ catalogRows, onToast }) => {
  const [month, setMonth] = useState<string>(() => kstToday().slice(0, 7));
  const [dates, setDates] = useState<string[]>([]);
  const [newDateInput, setNewDateInput] = useState<string>(() => kstToday());
  const [approvalLabels, setApprovalLabels] = useState<[string, string]>(['담당', '대표이사']);
  const [items, setItems] = useState<PrepaidPaymentItem[]>([]);
  const [updatedAt, setUpdatedAt] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [dirty, setDirty] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [printFocusDate, setPrintFocusDate] = useState<string>('ALL');
  const [showOnlyFilled, setShowOnlyFilled] = useState<boolean>(false);

  const loadMonth = useCallback(async (targetMonth: string) => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch(`/api/gfs/prepaid-payment-requests?month=${encodeURIComponent(targetMonth)}`, {
        cache: 'no-store',
      });
      const json = await res.json();
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || `불러오기 실패 (${res.status})`);
      }
      const d = json.data as PrepaidPaymentSheetData;
      const loadedDates = d.dates.length > 0 ? d.dates : [kstToday().startsWith(targetMonth) ? kstToday() : `${targetMonth}-01`];
      setDates(loadedDates);
      setApprovalLabels(d.approvalLabels || ['담당', '대표이사']);
      setItems(d.items || []);
      setUpdatedAt(d.updatedAt || '');
      setDirty(false);
      setPrintFocusDate('ALL');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '불러오기 오류');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMonth(month);
  }, [month, loadMonth]);

  const handleAddDateColumn = () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(newDateInput)) return;
    if (dates.includes(newDateInput)) {
      onToast(`${newDateInput} 날짜 열이 이미 있습니다.`);
      return;
    }
    setDates((prev) => [...prev, newDateInput].sort());
    setDirty(true);
  };

  const handleRemoveDateColumn = (d: string) => {
    if (!window.confirm(`${d} 날짜 열을 삭제할까요?\n(해당 날짜의 입력 수량도 함께 제외됩니다)`)) return;
    setDates((prev) => prev.filter((x) => x !== d));
    setItems((prev) =>
      prev.map((it) => {
        const nextQty = { ...it.dailyQty };
        delete nextQty[d];
        return { ...it, dailyQty: nextQty };
      })
    );
    if (printFocusDate === d) setPrintFocusDate('ALL');
    setDirty(true);
  };

  const handleAddBlankRow = () => {
    setShowOnlyFilled(false);
    setItems((prev) => [
      ...prev,
      {
        id: `row-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        vendorName: '',
        productName: '',
        unitPrice: 0,
        taxType: 'tax',
        dailyQty: {},
      },
    ]);
    setDirty(true);
  };

  const handleImportCatalog = () => {
    if (catalogRows.length === 0) {
      onToast('불러올 선지급 품목이 없습니다.');
      return;
    }
    const existingKeys = new Set(items.map((it) => `${it.vendorName}::${it.productName}`));
    const additions: PrepaidPaymentItem[] = [];
    for (const r of catalogRows) {
      if (r.group !== 'raw') continue; // 원재료 선지급 품목 우선 불러오기
      const k = `${r.vendorName}::${r.displayName}`;
      if (existingKeys.has(k)) continue;
      existingKeys.add(k);
      additions.push({
        id: `cat-${r.key}-${Date.now()}`,
        vendorName: r.vendorName,
        productName: r.displayName,
        unitPrice: Math.round(Number(r.boxPrice) || Number(r.unitPrice) || 0),
        taxType: 'tax',
        dailyQty: {},
      });
    }
    if (additions.length === 0) {
      onToast('새로 추가할 선지급 원재료 품목이 없습니다.');
      return;
    }
    setShowOnlyFilled(false);
    setItems((prev) => [...prev, ...additions]);
    setDirty(true);
    onToast(`선지급 원재료 ${additions.length}품목을 불러왔습니다.`);
  };

  const updateItem = (id: string, patch: Partial<PrepaidPaymentItem>) => {
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)));
    setDirty(true);
  };

  const updateCellQty = (id: string, date: string, raw: string) => {
    const num = Number(raw);
    setItems((prev) =>
      prev.map((it) => {
        if (it.id !== id) return it;
        const nextQty = { ...it.dailyQty };
        if (!raw || !Number.isFinite(num) || num <= 0) {
          delete nextQty[date];
        } else {
          nextQty[date] = num;
        }
        return { ...it, dailyQty: nextQty };
      })
    );
    setDirty(true);
  };

  const removeItem = (id: string) => {
    setItems((prev) => prev.filter((it) => it.id !== id));
    setDirty(true);
  };

  const handleSave = async () => {
    setSaving(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/gfs/prepaid-payment-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ month, dates, approvalLabels, items }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success) throw new Error(json?.error || `저장 실패 (${res.status})`);
      setUpdatedAt(json.data?.updatedAt || new Date().toISOString());
      setDirty(false);
      onToast(`${month} 선지급 요청서 저장 완료`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '저장 오류');
    } finally {
      setSaving(false);
    }
  };

  const totals = useMemo(() => {
    let monthQty = 0;
    let monthSupply = 0;
    let monthVat = 0;
    let monthTotal = 0;
    const byDate: Record<string, { qty: number; supply: number; vat: number; total: number }> = {};
    for (const d of dates) byDate[d] = { qty: 0, supply: 0, vat: 0, total: 0 };

    for (const it of items) {
      for (const d of dates) {
        const c = calcLineAmounts(it.dailyQty[d] || 0, it.unitPrice, it.taxType);
        monthQty += c.qty;
        monthSupply += c.supply;
        monthVat += c.vat;
        monthTotal += c.total;
        byDate[d].qty += c.qty;
        byDate[d].supply += c.supply;
        byDate[d].vat += c.vat;
        byDate[d].total += c.total;
      }
    }
    return { monthQty, monthSupply, monthVat, monthTotal, byDate };
  }, [items, dates]);

  const visibleItems = useMemo(() => {
    if (!showOnlyFilled) return items;
    const targetDates =
      printFocusDate !== 'ALL' && dates.includes(printFocusDate) ? [printFocusDate] : dates;
    return items.filter((it) => targetDates.some((d) => (Number(it.dailyQty[d]) || 0) > 0));
  }, [items, dates, showOnlyFilled, printFocusDate]);

  const handlePrint = () => {
    const html = buildPrepaidPaymentRequestPrintHtml(
      { month, dates, approvalLabels, items },
      printFocusDate === 'ALL' ? undefined : printFocusDate
    );
    const win = window.open('', '_blank', 'width=1200,height=820');
    if (!win) {
      onToast('팝업 차단을 해제한 뒤 다시 시도해 주세요.');
      return;
    }
    win.document.open();
    win.document.write(html);
    win.document.close();
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3 overflow-hidden">
      {/* 상단 컨트롤 바 */}
      <div className="bg-white rounded-2xl border border-slate-200 px-4 py-3 flex flex-wrap items-center justify-between gap-2.5 shrink-0 shadow-2xs">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-300 rounded-xl px-2.5 py-1.5 text-[13px]">
            <span className="font-bold text-slate-600">대상월</span>
            <input
              type="month"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              className="bg-transparent font-mono font-bold text-slate-900 outline-none cursor-pointer"
            />
          </div>

          <div className="flex items-center gap-1 bg-amber-50 border border-amber-200 rounded-xl px-2 py-1 text-[12px]">
            <span className="font-bold text-amber-900">일자 추가</span>
            <input
              type="date"
              value={newDateInput}
              onChange={(e) => setNewDateInput(e.target.value)}
              className="bg-transparent font-mono font-bold text-slate-800 outline-none w-[112px] cursor-pointer"
            />
            <button
              type="button"
              onClick={handleAddDateColumn}
              className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold cursor-pointer"
            >
              <CalendarPlus className="w-3.5 h-3.5" />
              <span>추가</span>
            </button>
          </div>

          <div className="flex items-center gap-1 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1 text-[12px]">
            <span className="font-bold text-slate-500">결재란</span>
            <input
              type="text"
              value={approvalLabels[0]}
              onChange={(e) => {
                setApprovalLabels([e.target.value, approvalLabels[1]]);
                setDirty(true);
              }}
              className="w-14 bg-white border border-slate-300 rounded px-1.5 py-0.5 text-center font-bold text-slate-800"
            />
            <span className="text-slate-400">/</span>
            <input
              type="text"
              value={approvalLabels[1]}
              onChange={(e) => {
                setApprovalLabels([approvalLabels[0], e.target.value]);
                setDirty(true);
              }}
              className="w-16 bg-white border border-slate-300 rounded px-1.5 py-0.5 text-center font-bold text-slate-800"
            />
          </div>

          {dirty && (
            <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
              저장 필요
            </span>
          )}
          {!dirty && updatedAt && (
            <span className="text-[11px] text-slate-400 font-mono">
              저장됨 {updatedAt.slice(5, 16).replace('T', ' ')}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={handleImportCatalog}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-900 text-[12px] font-bold cursor-pointer"
            title="선지급업체재고 원재료 품목과 단가를 불러옵니다"
          >
            <FileDown className="w-3.5 h-3.5" />
            <span>선지급 품목 불러오기</span>
          </button>

          <button
            type="button"
            onClick={handleAddBlankRow}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-300 text-slate-800 text-[12px] font-bold cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>행 추가</span>
          </button>

          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saving}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[12px] font-black shadow-2xs cursor-pointer disabled:opacity-60"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{saving ? '저장 중...' : 'DB 저장'}</span>
          </button>

          <label
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 text-[12px] font-bold cursor-pointer select-none whitespace-nowrap"
            title="수량이 입력된 해당 항목만 화면에 표시합니다 (A4 출력 시에는 항상 해당 항목만 출력)"
          >
            <input
              type="checkbox"
              checked={showOnlyFilled}
              onChange={(e) => setShowOnlyFilled(e.target.checked)}
              className="accent-amber-600 cursor-pointer"
            />
            <span>해당 항목만</span>
          </label>

          <select
            value={printFocusDate}
            onChange={(e) => setPrintFocusDate(e.target.value)}
            className="px-2 py-1.5 rounded-xl bg-slate-50 border border-slate-300 text-[12px] font-bold text-slate-800 cursor-pointer"
            title="출력 범위 선택"
          >
            <option value="ALL">전체 일자 출력</option>
            {dates.map((d) => (
              <option key={d} value={d}>
                {fmtDateShort(d)} 결재지
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={handlePrint}
            className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-[12px] font-black cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>결재용 A4 출력</span>
          </button>

          <button
            type="button"
            onClick={() => void loadMonth(month)}
            disabled={loading}
            className="p-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-700 cursor-pointer"
            title="새로고침"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* KPI 요약 바 */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 shrink-0">
        <div className="bg-white rounded-xl border border-slate-200 px-3.5 py-2">
          <div className="text-[11px] font-bold text-slate-500">월 누적 수량</div>
          <div className="text-[19px] font-black font-mono text-slate-900 tabular-nums">
            {totals.monthQty.toLocaleString()}
          </div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 px-3.5 py-2">
          <div className="text-[11px] font-bold text-slate-500">공급가액</div>
          <div className="text-[19px] font-black font-mono text-slate-900 tabular-nums">
            ₩{totals.monthSupply.toLocaleString()}
          </div>
        </div>
        <div className="bg-white rounded-xl border border-blue-200 bg-blue-50/40 px-3.5 py-2">
          <div className="text-[11px] font-bold text-blue-700">부가세 (자동 10% · 면세 0%)</div>
          <div className="text-[19px] font-black font-mono text-blue-900 tabular-nums">
            ₩{totals.monthVat.toLocaleString()}
          </div>
        </div>
        <div className="bg-slate-900 rounded-xl border border-slate-900 px-3.5 py-2 text-white">
          <div className="text-[11px] font-bold text-slate-300">결제 요청 총액 (VAT 포함)</div>
          <div className="text-[19px] font-black font-mono tabular-nums">
            ₩{totals.monthTotal.toLocaleString()}
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="bg-rose-50 border border-rose-200 text-rose-800 px-4 py-2 rounded-xl text-[12.5px] font-bold shrink-0">
          {errorMsg}
        </div>
      )}

      {/* 본문 스프레드시트 */}
      <div className="flex-1 min-h-0 bg-white rounded-2xl border border-slate-200 overflow-auto shadow-2xs">
        <table className="w-full border-collapse text-[12px] tabular-nums">
          <thead className="sticky top-0 z-10">
            <tr>
              <th rowSpan={2} className="bg-slate-200 border border-slate-300 px-2 py-2 w-10 text-center font-black">No</th>
              <th rowSpan={2} className="bg-slate-200 border border-slate-300 px-2 py-2 min-w-[130px] font-black">거래처명</th>
              <th rowSpan={2} className="bg-slate-200 border border-slate-300 px-2 py-2 min-w-[180px] font-black">제품명</th>
              <th rowSpan={2} className="bg-slate-200 border border-slate-300 px-2 py-2 w-[92px] font-black">단가</th>
              <th rowSpan={2} className="bg-slate-200 border border-slate-300 px-2 py-2 w-[62px] font-black">과/면세</th>
              <th colSpan={4} className="bg-blue-100 border border-slate-300 px-2 py-1.5 font-black text-blue-950">
                {Number(month.split('-')[1])}월 누적 (자동 계산)
              </th>
              {dates.map((d) => (
                <th key={d} colSpan={2} className="bg-amber-100 border border-slate-300 px-2 py-1.5 font-black text-amber-950 whitespace-nowrap">
                  <div className="inline-flex items-center gap-1">
                    <span className="font-mono">{d.replaceAll('-', '. ')}.</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveDateColumn(d)}
                      className="text-amber-700 hover:text-rose-700 cursor-pointer"
                      title={`${d} 열 삭제`}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                </th>
              ))}
              <th rowSpan={2} className="bg-slate-200 border border-slate-300 px-2 py-2 w-10 font-black">삭제</th>
            </tr>
            <tr>
              <th className="bg-blue-50 border border-slate-300 px-2 py-1 w-14 text-[11px] font-bold">수량</th>
              <th className="bg-blue-50 border border-slate-300 px-2 py-1 w-[86px] text-[11px] font-bold">공급가액</th>
              <th className="bg-blue-50 border border-slate-300 px-2 py-1 w-[74px] text-[11px] font-bold">부가세</th>
              <th className="bg-blue-50 border border-slate-300 px-2 py-1 w-[92px] text-[11px] font-bold">합계금액</th>
              {dates.map((d) => (
                <React.Fragment key={d}>
                  <th className="bg-amber-50 border border-slate-300 px-2 py-1 w-16 text-[11px] font-bold">수량</th>
                  <th className="bg-amber-50 border border-slate-300 px-2 py-1 w-[92px] text-[11px] font-bold">합계(VAT)</th>
                </React.Fragment>
              ))}
            </tr>
          </thead>
          <tbody>
            {visibleItems.length === 0 ? (
              <tr>
                <td colSpan={10 + dates.length * 2} className="py-12 text-center text-slate-400 text-[13.5px]">
                  {showOnlyFilled && items.length > 0 ? (
                    <>수량이 입력된 해당 항목이 없습니다. 상단 <strong>[해당 항목만]</strong> 체크를 해제해 수량을 입력해 주세요.</>
                  ) : (
                    <>상단 <strong>[선지급 품목 불러오기]</strong> 또는 <strong>[행 추가]</strong>를 눌러 선지급 요청서를 작성하세요.</>
                  )}
                </td>
              </tr>
            ) : (
              visibleItems.map((it, idx) => {
                let mQty = 0;
                let mSupply = 0;
                let mVat = 0;
                let mTotal = 0;
                for (const d of dates) {
                  const c = calcLineAmounts(it.dailyQty[d] || 0, it.unitPrice, it.taxType);
                  mQty += c.qty;
                  mSupply += c.supply;
                  mVat += c.vat;
                  mTotal += c.total;
                }
                return (
                  <tr key={it.id} className="hover:bg-slate-50">
                    <td className="border border-slate-200 text-center font-mono text-slate-500">{idx + 1}</td>
                    <td className="border border-slate-200 p-1">
                      <input
                        type="text"
                        value={it.vendorName}
                        onChange={(e) => updateItem(it.id, { vendorName: e.target.value })}
                        placeholder="거래처명"
                        className="w-full px-1.5 py-1 rounded border border-transparent hover:border-slate-300 focus:border-blue-500 focus:outline-none font-semibold"
                      />
                    </td>
                    <td className="border border-slate-200 p-1">
                      <input
                        type="text"
                        value={it.productName}
                        onChange={(e) => updateItem(it.id, { productName: e.target.value })}
                        placeholder="제품명"
                        className="w-full px-1.5 py-1 rounded border border-transparent hover:border-slate-300 focus:border-blue-500 focus:outline-none"
                      />
                    </td>
                    <td className="border border-slate-200 p-1">
                      <input
                        type="number"
                        value={it.unitPrice || ''}
                        onChange={(e) => updateItem(it.id, { unitPrice: Math.max(0, Number(e.target.value) || 0) })}
                        placeholder="0"
                        className="w-full px-1.5 py-1 text-right font-mono rounded border border-transparent hover:border-slate-300 focus:border-blue-500 focus:outline-none"
                      />
                    </td>
                    <td className="border border-slate-200 text-center p-1">
                      <button
                        type="button"
                        onClick={() => {
                          const next: PrepaidTaxType = it.taxType === 'tax' ? 'free' : 'tax';
                          updateItem(it.id, { taxType: next });
                        }}
                        className={`px-2 py-0.5 rounded-full text-[11px] font-bold border cursor-pointer ${
                          it.taxType === 'tax'
                            ? 'bg-blue-50 text-blue-700 border-blue-200'
                            : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        }`}
                        title="클릭하여 과세(10%)/면세(0%) 전환"
                      >
                        {it.taxType === 'tax' ? '과세' : '면세'}
                      </button>
                    </td>
                    <td className="border border-slate-200 bg-blue-50/30 px-2 py-1 text-right font-mono font-bold">
                      {mQty > 0 ? mQty.toLocaleString() : ''}
                    </td>
                    <td className="border border-slate-200 bg-blue-50/30 px-2 py-1 text-right font-mono">
                      {mSupply > 0 ? mSupply.toLocaleString() : ''}
                    </td>
                    <td className="border border-slate-200 bg-blue-50/30 px-2 py-1 text-right font-mono text-blue-700">
                      {mVat > 0 ? mVat.toLocaleString() : ''}
                    </td>
                    <td className="border border-slate-200 bg-blue-50/50 px-2 py-1 text-right font-mono font-black text-slate-900">
                      {mTotal > 0 ? mTotal.toLocaleString() : ''}
                    </td>
                    {dates.map((d) => {
                      const c = calcLineAmounts(it.dailyQty[d] || 0, it.unitPrice, it.taxType);
                      return (
                        <React.Fragment key={d}>
                          <td className="border border-slate-200 p-1 bg-amber-50/20">
                            <input
                              type="number"
                              min={0}
                              value={it.dailyQty[d] ?? ''}
                              onChange={(e) => updateCellQty(it.id, d, e.target.value)}
                              placeholder="0"
                              className="w-full px-1.5 py-1 text-right font-mono font-bold rounded border border-slate-200 focus:border-amber-500 focus:outline-none bg-white"
                            />
                          </td>
                          <td className="border border-slate-200 px-2 py-1 text-right font-mono text-slate-800">
                            {c.total > 0 ? c.total.toLocaleString() : ''}
                          </td>
                        </React.Fragment>
                      );
                    })}
                    <td className="border border-slate-200 text-center p-1">
                      <button
                        type="button"
                        onClick={() => removeItem(it.id)}
                        className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                        title="행 삭제"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
          <tfoot className="sticky bottom-0 z-10">
            <tr className="bg-slate-100 font-bold">
              <td colSpan={5} className="border border-slate-300 px-2 py-1.5 text-center">공급가액 / 부가세</td>
              <td className="border border-slate-300 px-2 py-1.5 text-right font-mono">{totals.monthQty.toLocaleString()}</td>
              <td className="border border-slate-300 px-2 py-1.5 text-right font-mono">{totals.monthSupply.toLocaleString()}</td>
              <td className="border border-slate-300 px-2 py-1.5 text-right font-mono text-blue-700">{totals.monthVat.toLocaleString()}</td>
              <td className="border border-slate-300 px-2 py-1.5 text-right font-mono font-black">₩{totals.monthTotal.toLocaleString()}</td>
              {dates.map((d) => (
                <React.Fragment key={d}>
                  <td className="border border-slate-300 px-2 py-1.5 text-right font-mono">{totals.byDate[d].qty.toLocaleString()}</td>
                  <td className="border border-slate-300 px-2 py-1.5 text-right font-mono font-black">
                    ₩{totals.byDate[d].total.toLocaleString()}
                  </td>
                </React.Fragment>
              ))}
              <td className="border border-slate-300" />
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
};

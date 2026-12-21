'use client';

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Search,
  RefreshCw,
  Download,
  Calendar,
  X,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';

interface DayCell {
  inBox: number;
  stockBag: number | null;
  stockBox: number | null;
  orderBox: number;
}

interface MatrixRow {
  id: number;
  productCode: string;
  name: string;
  spec: string;
  unit: string;
  warehouse: string;
  supplier: string;
  boxQty: number;
  totalIn: number;
  totalOrder: number;
  latestStockBag: number | null;
  latestStockBox: number | null;
  hasMovement: boolean;
  days: Record<string, DayCell>;
}

const WAREHOUSES = ['전체', '냉장1', '냉장2', '냉동', '상온', '부자재'] as const;
const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

const WH_BADGE_CLS: Record<string, string> = {
  냉장1: 'bg-sky-50 text-sky-800 border-sky-200',
  냉장2: 'bg-teal-50 text-teal-800 border-teal-200',
  냉동: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  상온: 'bg-amber-50 text-amber-800 border-amber-200',
  부자재: 'bg-slate-100 text-slate-700 border-slate-300',
};

const WH_TAB_ACTIVE_CLS: Record<string, string> = {
  전체: 'bg-slate-900 text-white border-slate-900',
  냉장1: 'bg-sky-700 text-white border-sky-700',
  냉장2: 'bg-teal-700 text-white border-teal-700',
  냉동: 'bg-indigo-700 text-white border-indigo-700',
  상온: 'bg-amber-700 text-white border-amber-700',
  부자재: 'bg-slate-700 text-white border-slate-700',
};

function kstToday(): string {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

function addDaysYmd(ymd: string, delta: number): string {
  const ms = new Date(`${ymd}T00:00:00Z`).getTime();
  return new Date(ms + delta * 86400000).toISOString().slice(0, 10);
}

function getWeekdayIdx(ymd: string): number {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1)).getUTCDay();
}

function fmtVal(v: number | null | undefined): string {
  if (v === null || v === undefined || v === 0) return '';
  return Number.isInteger(v)
    ? v.toLocaleString('ko-KR')
    : v.toLocaleString('ko-KR', { maximumFractionDigits: 1 });
}

interface DailyMatLedgerMatrixViewProps {
  onSwitchToVertical?: () => void;
}

export const DailyMatLedgerMatrixView: React.FC<DailyMatLedgerMatrixViewProps> = ({
  onSwitchToVertical,
}) => {
  const today = kstToday();
  // 기본 보기: 최근 7일 (큰 글씨 · 한눈에 보기)
  const [startDate, setStartDate] = useState<string>(() => addDaysYmd(today, -6));
  const [endDate, setEndDate] = useState<string>(() => today);
  const [preset, setPreset] = useState<'7d' | '14d' | 'month' | 'custom'>('7d');
  const [warehouse, setWarehouse] = useState<string>('전체');
  const [keyword, setKeyword] = useState<string>('');
  const [stockUnit, setStockUnit] = useState<'box' | 'bag'>('box');
  const [onlyActive, setOnlyActive] = useState<boolean>(true);
  const [selectedRowId, setSelectedRowId] = useState<number | null>(null);

  const [dates, setDates] = useState<string[]>([]);
  const [rows, setRows] = useState<MatrixRow[]>([]);
  const [summary, setSummary] = useState({
    itemCount: 0,
    activeItemCount: 0,
    totalInBoxes: 0,
    totalOrderBoxes: 0,
    snapshotDateCount: 0,
  });
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string>('');

  const loadMatrix = useCallback(async () => {
    setIsLoading(true);
    setErrorMsg('');
    try {
      const qs = new URLSearchParams({ startDate, endDate, warehouse });
      const res = await fetch(`/api/inventory/daily-matrix?${qs.toString()}`, {
        cache: 'no-store',
      });
      if (!res.ok) {
        setErrorMsg(`수불부 조회 실패 (HTTP ${res.status})`);
        return;
      }
      const json = await res.json();
      if (!json.success || !json.data) {
        setErrorMsg(json.error || '수불부 조회 실패');
        return;
      }
      setDates(json.data.dates || []);
      setRows(json.data.rows || []);
      setSummary(
        json.data.summary || {
          itemCount: 0,
          activeItemCount: 0,
          totalInBoxes: 0,
          totalOrderBoxes: 0,
          snapshotDateCount: 0,
        },
      );
    } catch (err: any) {
      setErrorMsg(err?.message || '네트워크 오류가 발생했습니다.');
    } finally {
      setIsLoading(false);
    }
  }, [startDate, endDate, warehouse]);

  useEffect(() => {
    void loadMatrix();
  }, [loadMatrix]);

  const applyPreset = (p: '7d' | '14d' | 'month') => {
    const t = kstToday();
    setPreset(p);
    setEndDate(t);
    if (p === 'month') {
      setStartDate(`${t.slice(0, 7)}-01`);
    } else if (p === '14d') {
      setStartDate(addDaysYmd(t, -13));
    } else {
      setStartDate(addDaysYmd(t, -6));
    }
  };

  const shiftWindow = (dir: -1 | 1) => {
    const span = Math.max(1, dates.length || 7);
    const nextStart = addDaysYmd(startDate, dir * span);
    const nextEnd = addDaysYmd(endDate, dir * span);
    const t = kstToday();
    setPreset('custom');
    if (dir === 1 && nextEnd > t) {
      setEndDate(t);
      setStartDate(addDaysYmd(t, -(span - 1)));
    } else {
      setStartDate(nextStart);
      setEndDate(nextEnd);
    }
  };

  const visibleRows = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return rows.filter((r) => {
      if (onlyActive && !r.hasMovement) return false;
      if (kw && !r.name.toLowerCase().includes(kw) && !r.supplier.toLowerCase().includes(kw)) {
        return false;
      }
      return true;
    });
  }, [rows, onlyActive, keyword]);

  const selectedRow = useMemo(
    () => rows.find((r) => r.id === selectedRowId) || null,
    [rows, selectedRowId],
  );

  // 엑셀 다운로드 (서버 생성: A~H열 + 1~2행 헤더 틀 고정 / freeze pane at I3)
  const handleExportExcel = async () => {
    if (visibleRows.length === 0 || dates.length === 0) return;
    try {
      const qs = new URLSearchParams({
        startDate,
        endDate,
        warehouse,
        format: 'xlsx',
        stockUnit,
        onlyActive: onlyActive ? '1' : '0',
      });
      if (keyword.trim()) qs.set('keyword', keyword.trim());
      const res = await fetch(`/api/inventory/daily-matrix?${qs.toString()}`, {
        cache: 'no-store',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `원부자재_수불관리대장_${startDate}_${endDate}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      setErrorMsg(`엑셀 다운로드 실패: ${err?.message || '오류'}`);
    }
  };

  return (
    <div className="flex flex-col h-full w-full bg-slate-100 text-slate-900 overflow-hidden">
      {/* 1. 상단 타이틀 & 기간 이동 바 */}
      <div className="shrink-0 bg-white border-b border-slate-300 px-4 py-3 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <h2 className="text-[17px] font-black text-slate-900 tracking-tight">
            원·부자재 수불 관리대장
          </h2>
          {/* 범례 배지 */}
          <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200 text-[12px] font-bold">
            <span className="inline-flex items-center gap-1 text-emerald-700">
              <span className="w-2 h-2 rounded-full bg-emerald-500" />
              입고
            </span>
            <span className="text-slate-300">|</span>
            <span className="inline-flex items-center gap-1 text-slate-800">
              <span className="w-2 h-2 rounded-full bg-slate-700" />
              재고
            </span>
            <span className="text-slate-300">|</span>
            <span className="inline-flex items-center gap-1 text-blue-700">
              <span className="w-2 h-2 rounded-full bg-blue-500" />
              발주
            </span>
          </div>
          {onSwitchToVertical && (
            <button
              type="button"
              onClick={onSwitchToVertical}
              className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 text-[12.5px] font-bold text-slate-700 cursor-pointer"
            >
              세로 거래 원장
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* 기간 프리셋 */}
          <div className="inline-flex items-center bg-slate-100 border border-slate-300 rounded-lg p-0.5 text-[12.5px]">
            {(
              [
                ['7d', '최근 7일'],
                ['14d', '14일'],
                ['month', '이번 달'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => applyPreset(k)}
                className={`px-2.5 py-1 rounded-md font-bold cursor-pointer ${
                  preset === k ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* 책장 넘기듯 이전/다음 기간 이동 */}
          <div className="inline-flex items-center bg-slate-50 border border-slate-300 rounded-lg">
            <button
              type="button"
              onClick={() => shiftWindow(-1)}
              className="px-1.5 py-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-200/70 rounded-l-lg cursor-pointer"
              title="이전 기간 보기"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <div className="inline-flex items-center gap-1 px-1 text-[12.5px]">
              <Calendar className="w-3.5 h-3.5 text-slate-500" />
              <input
                type="date"
                value={startDate}
                onChange={(e) => {
                  if (e.target.value) {
                    setPreset('custom');
                    setStartDate(e.target.value);
                  }
                }}
                className="bg-transparent font-mono font-bold text-slate-900 focus:outline-none cursor-pointer"
              />
              <span className="text-slate-400">~</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => {
                  if (e.target.value) {
                    setPreset('custom');
                    setEndDate(e.target.value);
                  }
                }}
                className="bg-transparent font-mono font-bold text-slate-900 focus:outline-none cursor-pointer"
              />
            </div>
            <button
              type="button"
              onClick={() => shiftWindow(1)}
              disabled={endDate >= today}
              className="px-1.5 py-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-200/70 rounded-r-lg cursor-pointer disabled:opacity-30"
              title="다음 기간 보기"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => void loadMatrix()}
            disabled={isLoading}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-[12.5px] font-bold text-slate-700 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>조회</span>
          </button>

          <button
            type="button"
            onClick={handleExportExcel}
            disabled={visibleRows.length === 0}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[12.5px] font-bold cursor-pointer disabled:opacity-40"
          >
            <Download className="w-3.5 h-3.5" />
            <span>엑셀</span>
          </button>
        </div>
      </div>

      {/* 2. 슬림 KPI 요약 스트립 */}
      <div className="shrink-0 grid grid-cols-2 lg:grid-cols-4 gap-2.5 px-4 py-2.5 bg-slate-100 border-b border-slate-200">
        <div className="bg-white rounded-xl border border-slate-200 border-l-4 border-l-slate-700 px-3.5 py-2 flex items-center justify-between shadow-2xs">
          <div>
            <div className="text-[11.5px] font-bold text-slate-500">표시 품목</div>
            <div className="text-[20px] font-black font-mono text-slate-900 leading-tight mt-0.5">
              {visibleRows.length}
              <span className="text-[12px] font-semibold text-slate-400 ml-1">/ {summary.itemCount}</span>
            </div>
          </div>
          <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[11px] font-bold">
            {warehouse}
          </span>
        </div>

        <div className="bg-white rounded-xl border border-emerald-200/80 border-l-4 border-l-emerald-600 px-3.5 py-2 flex items-center justify-between shadow-2xs">
          <div>
            <div className="text-[11.5px] font-bold text-emerald-700">기간 총 입고</div>
            <div className="text-[20px] font-black font-mono text-emerald-900 leading-tight mt-0.5">
              {summary.totalInBoxes.toLocaleString()}
              <span className="text-[12px] font-semibold text-emerald-600 ml-1">box</span>
            </div>
          </div>
          <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 text-[11px] font-bold border border-emerald-200">
            입고
          </span>
        </div>

        <div className="bg-white rounded-xl border border-blue-200/80 border-l-4 border-l-blue-600 px-3.5 py-2 flex items-center justify-between shadow-2xs">
          <div>
            <div className="text-[11.5px] font-bold text-blue-700">기간 총 발주</div>
            <div className="text-[20px] font-black font-mono text-blue-900 leading-tight mt-0.5">
              {summary.totalOrderBoxes.toLocaleString()}
              <span className="text-[12px] font-semibold text-blue-600 ml-1">box</span>
            </div>
          </div>
          <span className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 text-[11px] font-bold border border-blue-200">
            발주
          </span>
        </div>

        <div className="bg-white rounded-xl border border-indigo-200/80 border-l-4 border-l-indigo-600 px-3.5 py-2 flex items-center justify-between shadow-2xs">
          <div>
            <div className="text-[11.5px] font-bold text-indigo-700">재고조사 스냅샷</div>
            <div className="text-[20px] font-black font-mono text-indigo-950 leading-tight mt-0.5">
              {summary.snapshotDateCount}
              <span className="text-[12px] font-semibold text-indigo-500 ml-1">/ {dates.length}일</span>
            </div>
          </div>
          <span className="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 text-[11px] font-bold border border-indigo-200">
            {stockUnit === 'box' ? '박스' : '봉'}
          </span>
        </div>
      </div>

      {/* 3. 창고 필터 + 검색 */}
      <div className="shrink-0 bg-white border-b border-slate-200 px-4 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {WAREHOUSES.map((wh) => (
            <button
              key={wh}
              type="button"
              onClick={() => setWarehouse(wh)}
              className={`px-3 py-1 rounded-lg text-[13px] font-bold border transition cursor-pointer ${
                warehouse === wh
                  ? WH_TAB_ACTIVE_CLS[wh] || 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              {wh}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-52">
            <Search className="w-4 h-4 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="품명 / 거래처 검색"
              className="w-full pl-8 pr-7 py-1.5 bg-white border border-slate-300 rounded-lg text-[13px] text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            />
            {keyword && (
              <button
                type="button"
                onClick={() => setKeyword('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="inline-flex items-center bg-white border border-slate-300 rounded-lg p-0.5 text-[12.5px]">
            <button
              type="button"
              onClick={() => setStockUnit('box')}
              className={`px-2 py-1 rounded font-bold cursor-pointer ${
                stockUnit === 'box' ? 'bg-slate-800 text-white' : 'text-slate-600'
              }`}
            >
              재고:박스
            </button>
            <button
              type="button"
              onClick={() => setStockUnit('bag')}
              className={`px-2 py-1 rounded font-bold cursor-pointer ${
                stockUnit === 'bag' ? 'bg-slate-800 text-white' : 'text-slate-600'
              }`}
            >
              재고:봉
            </button>
          </div>

          <label className="inline-flex items-center gap-1.5 text-[12.5px] font-bold text-slate-700 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={onlyActive}
              onChange={(e) => setOnlyActive(e.target.checked)}
              className="w-4 h-4 accent-slate-900"
            />
            <span>변동 품목만</span>
          </label>
        </div>
      </div>

      {errorMsg && (
        <div className="shrink-0 bg-rose-50 border-b border-rose-200 px-4 py-2 text-[13px] font-bold text-rose-800">
          {errorMsg}
        </div>
      )}

      {/* 4. 본문: 테이블 + 우측 상세 패널 */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <div className="flex-1 min-w-0 overflow-auto bg-white">
          {isLoading ? (
            <div className="h-full flex flex-col items-center justify-center gap-2 text-slate-500">
              <RefreshCw className="w-8 h-8 animate-spin text-blue-600" />
              <div className="text-[15px] font-bold">원·부자재 수불 관리대장을 불러오는 중입니다...</div>
            </div>
          ) : (
            /* ───── 컬러 계층을 살린 가로 3열 수불 관리대장 (입고 | 재고 | 발주) ───── */
            <table className="border-collapse text-left min-w-max">
              <thead className="sticky top-0 z-20 select-none">
                <tr>
                  <th
                    rowSpan={2}
                    className="sticky left-0 z-30 bg-slate-900 text-white w-[275px] min-w-[275px] max-w-[275px] border-r-2 border-slate-700 py-3 px-3.5 text-[14px] font-extrabold"
                  >
                    품목명 · 거래처
                    <span className="block text-[11.5px] font-medium text-slate-300 mt-0.5">
                      행 클릭 → 오른쪽 날짜별 상세
                    </span>
                  </th>
                  <th
                    colSpan={3}
                    className="bg-slate-800 text-amber-200 border-r-2 border-slate-600 border-b border-slate-700 py-2 px-2 text-center text-[13px] font-extrabold whitespace-nowrap"
                  >
                    기간 요약 ({stockUnit === 'box' ? 'box' : '재고:봉'})
                  </th>
                  {dates.map((dt) => {
                    const wd = getWeekdayIdx(dt);
                    const isToday = dt === today;
                    const colorCls = isToday
                      ? 'bg-blue-700 text-white'
                      : wd === 0
                        ? 'bg-rose-900 text-rose-100'
                        : wd === 6
                          ? 'bg-sky-900 text-sky-100'
                          : 'bg-slate-800 text-slate-100';
                    return (
                      <th
                        key={dt}
                        colSpan={3}
                        className={`border-r-2 border-slate-600 border-b border-white/15 py-2 px-2 text-center font-mono text-[13.5px] font-extrabold whitespace-nowrap ${colorCls}`}
                      >
                        {dt.slice(5)}({WEEKDAYS[wd]}){isToday ? ' · 오늘' : ''}
                      </th>
                    );
                  })}
                </tr>
                <tr className="border-b-2 border-slate-300 text-[12.5px] font-extrabold">
                  <th className="w-[64px] min-w-[64px] py-1.5 px-1.5 text-center text-emerald-800 bg-emerald-100/80 border-r border-emerald-200">
                    입고
                  </th>
                  <th className="w-[68px] min-w-[68px] py-1.5 px-1.5 text-center text-slate-800 bg-slate-200/80 border-r border-slate-300">
                    재고
                  </th>
                  <th className="w-[64px] min-w-[64px] py-1.5 px-1.5 text-center text-blue-800 bg-blue-100/80 border-r-2 border-slate-400">
                    발주
                  </th>
                  {dates.map((dt) => {
                    const isToday = dt === today;
                    return (
                      <React.Fragment key={dt}>
                        <th
                          className={`w-[60px] min-w-[60px] py-1.5 px-1 text-center text-emerald-800 border-r border-slate-200 ${
                            isToday ? 'bg-emerald-100/90' : 'bg-emerald-50/80'
                          }`}
                        >
                          입고
                        </th>
                        <th
                          className={`w-[64px] min-w-[64px] py-1.5 px-1 text-center text-slate-800 border-r border-slate-200 ${
                            isToday ? 'bg-blue-50' : 'bg-slate-50'
                          }`}
                        >
                          재고
                        </th>
                        <th
                          className={`w-[60px] min-w-[60px] py-1.5 px-1 text-center text-blue-800 border-r-2 border-slate-300 ${
                            isToday ? 'bg-blue-100/90' : 'bg-blue-50/80'
                          }`}
                        >
                          발주
                        </th>
                      </React.Fragment>
                    );
                  })}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/90">
                {visibleRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={4 + dates.length * 3}
                      className="py-16 text-center text-[15px] text-slate-500 font-bold"
                    >
                      조건에 맞는 수불 데이터가 없습니다.
                    </td>
                  </tr>
                ) : (
                  visibleRows.map((r, idx) => {
                    const isSelected = selectedRowId === r.id;
                    const rowBg = isSelected
                      ? 'bg-blue-50'
                      : idx % 2 === 1
                        ? 'bg-slate-50/70'
                        : 'bg-white';
                    const latestStock = stockUnit === 'box' ? r.latestStockBox : r.latestStockBag;
                    const whCls = WH_BADGE_CLS[r.warehouse] || 'bg-slate-100 text-slate-700 border-slate-300';

                    return (
                      <tr
                        key={r.id}
                        onClick={() => setSelectedRowId(isSelected ? null : r.id)}
                        className={`${rowBg} hover:bg-blue-50/50 transition-colors cursor-pointer`}
                      >
                        <td
                          className={`sticky left-0 z-10 ${rowBg} w-[275px] min-w-[275px] max-w-[275px] border-r-2 border-slate-300 py-2.5 px-3.5 ${
                            isSelected ? 'shadow-[inset_4px_0_0_#1d4ed8]' : ''
                          }`}
                          title={`${r.name} (${r.supplier} · 입수 ${r.boxQty})`}
                        >
                          <div className="text-[14.5px] font-black text-slate-900 leading-snug truncate">
                            {r.name}
                          </div>
                          <div className="flex items-center gap-1.5 mt-1 text-[12px] text-slate-500 font-medium">
                            <span className={`px-1.5 py-0.2 rounded border font-bold text-[11px] shrink-0 ${whCls}`}>
                              {r.warehouse}
                            </span>
                            <span className="truncate">{r.supplier || '-'}</span>
                            <span className="shrink-0 text-slate-400">· 입수 {r.boxQty}</span>
                          </div>
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[14px] font-extrabold text-emerald-800 bg-emerald-50/55 border-r border-emerald-100">
                          {r.totalIn > 0 ? (
                            <span className="inline-block px-1.5 py-0.5 rounded-md bg-emerald-100/90 text-emerald-900">
                              {fmtVal(r.totalIn)}
                            </span>
                          ) : ''}
                        </td>
                        <td
                          className={`py-2.5 px-2 text-right font-mono tabular-nums text-[14.5px] font-black bg-slate-100/75 border-r border-slate-200 ${
                            latestStock === 0 ? 'text-rose-600' : 'text-slate-900'
                          }`}
                        >
                          {latestStock !== null ? fmtVal(latestStock) : ''}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[14px] font-extrabold text-blue-800 bg-blue-50/55 border-r-2 border-slate-400">
                          {r.totalOrder > 0 ? (
                            <span className="inline-block px-1.5 py-0.5 rounded-md bg-blue-100/90 text-blue-900">
                              {fmtVal(r.totalOrder)}
                            </span>
                          ) : ''}
                        </td>
                        {dates.map((dt) => {
                          const cell = r.days[dt];
                          const stVal = stockUnit === 'box' ? cell?.stockBox : cell?.stockBag;
                          const isToday = dt === today;
                          return (
                            <React.Fragment key={dt}>
                              <td
                                className={`py-2.5 px-1.5 text-right font-mono tabular-nums text-[14px] border-r border-slate-100 ${
                                  isToday ? 'bg-blue-50/25' : ''
                                }`}
                              >
                                {cell?.inBox ? (
                                  <span className="inline-block min-w-[34px] px-1.5 py-0.5 rounded-md bg-emerald-100/90 text-emerald-900 font-extrabold text-right">
                                    {fmtVal(cell.inBox)}
                                  </span>
                                ) : null}
                              </td>
                              <td
                                className={`py-2.5 px-2 text-right font-mono tabular-nums text-[14.5px] border-r border-slate-100 ${
                                  stVal === 0
                                    ? 'font-extrabold text-rose-600'
                                    : stVal !== null && stVal !== undefined
                                      ? 'font-extrabold text-slate-900'
                                      : ''
                                } ${isToday ? 'bg-blue-50/35' : ''}`}
                                title={
                                  cell?.stockBag !== null && cell?.stockBag !== undefined
                                    ? `${cell.stockBag}봉 (${cell.stockBox}박스)`
                                    : undefined
                                }
                              >
                                {stVal !== null && stVal !== undefined ? fmtVal(stVal) : ''}
                              </td>
                              <td
                                className={`py-2.5 px-1.5 text-right font-mono tabular-nums text-[14px] border-r-2 border-slate-300 ${
                                  isToday ? 'bg-blue-50/25' : ''
                                }`}
                              >
                                {cell?.orderBox ? (
                                  <span className="inline-block min-w-[34px] px-1.5 py-0.5 rounded-md bg-blue-100/90 text-blue-900 font-extrabold text-right">
                                    {fmtVal(cell.orderBox)}
                                  </span>
                                ) : null}
                              </td>
                            </React.Fragment>
                          );
                        })}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          )}
        </div>

        {/* 우측 상세 슬라이드 패널 (클릭한 1품목의 날짜별 흐름을 크게 표시) */}
        {selectedRow && (
          <aside className="w-[348px] shrink-0 bg-slate-100 border-l-2 border-slate-300 flex flex-col overflow-hidden shadow-xl">
            <div className="bg-slate-900 text-white px-4 py-3.5 flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[11.5px] font-bold text-slate-300">
                  <span className="px-1.5 py-0.5 rounded bg-white/15 text-amber-200 border border-white/20">
                    {selectedRow.warehouse}
                  </span>
                  <span className="truncate">{selectedRow.supplier || '-'}</span>
                  <span className="shrink-0 opacity-70">· 입수 {selectedRow.boxQty}</span>
                </div>
                <h3 className="text-[16px] font-black text-white leading-snug mt-1.5 break-words">
                  {selectedRow.name}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedRowId(null)}
                className="p-1 rounded-lg hover:bg-white/15 text-slate-300 hover:text-white cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* 3카드 요약 */}
            <div className="grid grid-cols-3 gap-2 p-3 border-b border-slate-200 bg-white">
              <div className="rounded-xl bg-emerald-50/80 border border-emerald-200 border-t-4 border-t-emerald-600 p-2.5 text-center">
                <div className="text-[11px] font-bold text-emerald-800">총 입고</div>
                <div className="text-[20px] font-black font-mono text-emerald-900 mt-0.5">
                  {fmtVal(selectedRow.totalIn) || '0'}
                </div>
                <div className="text-[10.5px] font-semibold text-emerald-700">box</div>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-300 border-t-4 border-t-slate-800 p-2.5 text-center">
                <div className="text-[11px] font-bold text-slate-700">최신 재고</div>
                <div
                  className={`text-[20px] font-black font-mono mt-0.5 ${
                    selectedRow.latestStockBag === 0 ? 'text-rose-600' : 'text-slate-900'
                  }`}
                >
                  {selectedRow.latestStockBag !== null
                    ? fmtVal(stockUnit === 'box' ? selectedRow.latestStockBox : selectedRow.latestStockBag)
                    : '-'}
                </div>
                <div className="text-[10.5px] font-semibold text-slate-500">{stockUnit === 'box' ? 'box' : '봉'}</div>
              </div>
              <div className="rounded-xl bg-blue-50/80 border border-blue-200 border-t-4 border-t-blue-600 p-2.5 text-center">
                <div className="text-[11px] font-bold text-blue-800">총 발주</div>
                <div className="text-[20px] font-black font-mono text-blue-900 mt-0.5">
                  {fmtVal(selectedRow.totalOrder) || '0'}
                </div>
                <div className="text-[10.5px] font-semibold text-blue-700">box</div>
              </div>
            </div>

            {/* 날짜별 가로 표 (최신일 위 · 입고 | 재고 | 발주) */}
            <div className="flex-1 overflow-y-auto p-3">
              <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-2xs">
                <table className="w-full border-collapse text-[13.5px]">
                  <thead className="bg-slate-800 text-white text-[12px] font-bold">
                    <tr>
                      <th className="py-2.5 px-3 text-left">날짜</th>
                      <th className="py-2.5 px-2 text-right text-emerald-200">입고</th>
                      <th className="py-2.5 px-2 text-right text-slate-100">재고</th>
                      <th className="py-2.5 px-3 text-right text-blue-200">발주</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                    {[...dates].reverse().map((dt) => {
                      const cell = selectedRow.days[dt];
                      const wd = WEEKDAYS[getWeekdayIdx(dt)];
                      const stVal = stockUnit === 'box' ? cell?.stockBox : cell?.stockBag;
                      const hasAny =
                        cell &&
                        (cell.inBox > 0 ||
                          cell.orderBox > 0 ||
                          (stVal !== null && stVal !== undefined));
                      if (!hasAny) return null;
                      return (
                        <tr key={dt} className="hover:bg-slate-50">
                          <td className="py-2 px-3 font-extrabold text-slate-800 whitespace-nowrap">
                            {dt.slice(5)}
                            <span className="text-[11.5px] font-bold text-slate-400 ml-1">({wd})</span>
                          </td>
                          <td className="py-2 px-2 text-right font-extrabold text-emerald-700">
                            {cell.inBox > 0 ? fmtVal(cell.inBox) : <span className="text-slate-200">-</span>}
                          </td>
                          <td className="py-2 px-2 text-right font-black text-slate-900">
                            {stVal !== null && stVal !== undefined ? fmtVal(stVal) : <span className="text-slate-200">-</span>}
                          </td>
                          <td className="py-2 px-3 text-right font-extrabold text-blue-700">
                            {cell.orderBox > 0 ? fmtVal(cell.orderBox) : <span className="text-slate-200">-</span>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </aside>
        )}
      </div>

      {/* 4. 하단 요약 바 */}
      <div className="shrink-0 bg-slate-50 border-t border-slate-300 px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-[12.5px] text-slate-600">
        <div className="flex flex-wrap items-center gap-4">
          <span>
            표시 품목: <strong className="font-mono text-slate-900">{visibleRows.length}</strong> /{' '}
            {summary.itemCount}건
          </span>
          <span>
            기간 총 입고:{' '}
            <strong className="font-mono text-emerald-800">{summary.totalInBoxes.toLocaleString()}</strong> box
          </span>
          <span>
            기간 총 발주:{' '}
            <strong className="font-mono text-blue-800">{summary.totalOrderBoxes.toLocaleString()}</strong> box
          </span>
          <span>
            스냅샷: <strong className="font-mono text-slate-900">{summary.snapshotDateCount}</strong> / {dates.length}일
          </span>
        </div>
        <div className="text-[12px] text-slate-500">
          ‹ › 버튼으로 7일씩 이동 · 품목 클릭 시 오른쪽에 큰 글씨 상세 패널
        </div>
      </div>
    </div>
  );
};

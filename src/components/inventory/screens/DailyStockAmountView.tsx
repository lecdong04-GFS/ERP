'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import * as XLSX from 'xlsx';
import { RefreshCw, Download, FileText, X } from 'lucide-react';
import type {
  DailyStockAmountResponse,
  DailyStockDayRow,
} from '@/app/api/inventory/daily-amount/route';
import { MonthlyClosingReportView } from './MonthlyClosingReportView';

function fmtWon(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '-';
  return Math.round(n).toLocaleString('ko-KR');
}

function fmtSignedWon(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '-';
  const r = Math.round(n);
  if (r > 0) return `+${r.toLocaleString('ko-KR')}`;
  return r.toLocaleString('ko-KR');
}

function fmtAxisTick(n: number): string {
  if (n >= 100_000_000) return `${(n / 100_000_000).toFixed(1)}억`;
  if (n >= 10_000) return `${Math.round(n / 10_000).toLocaleString('ko-KR')}만`;
  return n.toLocaleString('ko-KR');
}

function getDefaultMonth(): string {
  const nowKst = new Date(Date.now() + 9 * 60 * 60 * 1000);
  return `${nowKst.getUTCFullYear()}-${String(nowKst.getUTCMonth() + 1).padStart(2, '0')}`;
}

export const DailyStockAmountView: React.FC = () => {
  const [month, setMonth] = useState<string>(getDefaultMonth);
  const [data, setData] = useState<DailyStockAmountResponse | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [isMonthlyReportOpen, setIsMonthlyReportOpen] = useState<boolean>(false);

  const loadData = useCallback(async (targetMonth: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/inventory/daily-amount?month=${encodeURIComponent(targetMonth)}`, {
        cache: 'no-store',
      });
      const json = await res.json();
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || `서버 응답 오류 (HTTP ${res.status})`);
      }
      const payload = json.data as DailyStockAmountResponse;
      setData(payload);
      if (payload.days.length > 0) {
        setSelectedDate(payload.days[payload.days.length - 1].date);
      } else {
        setSelectedDate(null);
      }
    } catch (e: any) {
      setError(e?.message || '일별 재고금액 데이터를 불러오지 못했습니다.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData(month);
  }, [month, loadData]);

  const selectedDay: DailyStockDayRow | null = useMemo(() => {
    if (!data || data.days.length === 0) return null;
    return data.days.find((d) => d.date === selectedDate) || data.days[data.days.length - 1];
  }, [data, selectedDate]);

  // Line chart geometry (wide viewBox 1200 x 216)
  const chartGeom = useMemo(() => {
    if (!data || data.days.length === 0) return null;
    const W = 1200;
    const H = 216;
    const padL = 64;
    const padR = 24;
    const padT = 20;
    const padB = 32;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const totals = data.days.map((d) => d.totalAmount);
    const raws = data.days.map((d) => d.rawAmount);
    const minVal = Math.min(...raws, ...totals);
    const maxVal = Math.max(...totals);
    const span = Math.max(maxVal - minVal, maxVal * 0.15, 1);
    const yMin = Math.max(0, Math.floor((minVal - span * 0.18) / 10_000_000) * 10_000_000);
    const yMax = Math.ceil((maxVal + span * 0.12) / 10_000_000) * 10_000_000 || 10_000_000;
    const yRange = Math.max(yMax - yMin, 1);

    const n = data.days.length;
    const xAt = (i: number) => (n === 1 ? padL + plotW / 2 : padL + (i / (n - 1)) * plotW);
    const yAt = (v: number) => padT + plotH - ((v - yMin) / yRange) * plotH;

    const points = data.days.map((d, i) => ({
      date: d.date,
      isLive: !!d.isLive,
      x: xAt(i),
      yTotal: yAt(d.totalAmount),
      yRaw: yAt(d.rawAmount),
      totalAmount: d.totalAmount,
      rawAmount: d.rawAmount,
    }));

    const totalPath = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.yTotal.toFixed(1)}`).join(' ');
    const rawPath = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.yRaw.toFixed(1)}`).join(' ');
    const areaPath =
      points.length >= 2
        ? `${totalPath} L${points[points.length - 1].x.toFixed(1)},${(padT + plotH).toFixed(1)} L${points[0].x.toFixed(1)},${(padT + plotH).toFixed(1)} Z`
        : '';

    const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => {
      const v = yMin + t * yRange;
      return { v, y: yAt(v), label: fmtAxisTick(v) };
    });

    return { W, H, padL, padR, padT, padB, plotH, points, totalPath, rawPath, areaPath, ticks };
  }, [data]);

  const handleExportExcel = () => {
    if (!data || data.days.length === 0) return;
    const rows = data.days.map((d) => ({
      일자: d.isLive ? `${d.date} (실시간)` : d.date,
      '총 재고금액(원)': d.totalAmount,
      '전일 증감(원)': d.dailyChange ?? 0,
      '원재료(원)': d.rawAmount,
      '부자재(원)': d.subAmount,
      '정상재고(원)': d.normalAmount,
      '불용재고(원)': d.unusedAmount,
      '당일 매입(원)': d.purchaseAmount,
      '당일 매출(원)': d.salesAmount,
      '매출대비 재고율(%)': d.stockToSalesRatio !== null ? Math.round(d.stockToSalesRatio * 1000) / 10 : '',
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    ws['!cols'] = [
      { wch: 16 },
      { wch: 16 },
      { wch: 15 },
      { wch: 15 },
      { wch: 15 },
      { wch: 15 },
      { wch: 14 },
      { wch: 15 },
      { wch: 15 },
      { wch: 16 },
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, `${data.month}_일별재고금액`);
    XLSX.writeFile(wb, `일별_재고금액_추이_${data.month}.xlsx`);
  };

  const selectedPoint = chartGeom?.points.find((p) => p.date === selectedDay?.date) || null;
  const sortedWarehouses = useMemo(() => {
    if (!selectedDay) return [];
    return Object.entries(selectedDay.warehouses)
      .filter(([, amt]) => amt > 0)
      .sort((a, b) => b[1] - a[1]);
  }, [selectedDay]);

  return (
    <div className="h-full w-full overflow-y-auto bg-white text-zinc-900 [word-break:keep-all]">
      <div className="w-full min-h-full bg-white">
        {/* 1. Quiet Ledger Header */}
        <header className="px-6 py-4 border-b border-zinc-200 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <h1 className="text-[20px] font-bold text-zinc-900 tracking-[-0.01em]">
              {data ? `${data.year}년 ${data.monthNum}월 일별 재고자산` : '일별 재고자산'}
            </h1>
            <input
              type="month"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              aria-label="조회 월 선택"
              className="h-10 px-3 text-[14px] font-medium text-zinc-800 bg-[#FAFAF9] border border-zinc-300 rounded-md focus:outline-none focus:ring-2 focus:ring-zinc-900/15 focus:border-zinc-500 cursor-pointer tabular-nums"
            />
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadData(month)}
              disabled={loading}
              className="h-10 px-3.5 text-[14px] font-medium text-zinc-700 bg-white hover:bg-zinc-50 border border-zinc-300 rounded-md inline-flex items-center gap-2 transition-colors duration-150 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 text-zinc-500 ${loading ? 'animate-spin' : ''}`} strokeWidth={1.5} />
              새로고침
            </button>

            <button
              type="button"
              onClick={handleExportExcel}
              disabled={!data || data.days.length === 0}
              className="h-10 px-3.5 text-[14px] font-medium text-zinc-700 bg-white hover:bg-zinc-50 border border-zinc-300 rounded-md inline-flex items-center gap-2 transition-colors duration-150 cursor-pointer disabled:opacity-50"
            >
              <Download className="w-4 h-4 text-zinc-500" strokeWidth={1.5} />
              엑셀
            </button>

            <button
              type="button"
              onClick={() => setIsMonthlyReportOpen(true)}
              className="h-10 px-4 text-[14px] font-medium text-white bg-zinc-900 hover:bg-zinc-800 rounded-md inline-flex items-center gap-2 transition-colors duration-150 cursor-pointer"
            >
              <FileText className="w-4 h-4 text-zinc-300" strokeWidth={1.5} />
              월말 보고서
            </button>
          </div>
        </header>

        {error && (
          <div className="px-6 py-3 bg-red-50 border-b border-red-200 text-[14px] font-medium text-red-700">
            {error}
          </div>
        )}

        {/* 2. Unified 4-Column Ledger Summary Strip */}
        {data && (
          <section className="grid grid-cols-2 lg:grid-cols-4 border-b border-zinc-200 divide-y lg:divide-y-0 lg:divide-x divide-zinc-200">
            <div className="px-6 py-5">
              <div className="text-[13px] font-medium text-zinc-500">
                최신 재고총액{data.kpi.latestDate ? ` · ${data.kpi.latestDate}` : ''}
              </div>
              <div className="mt-1.5 text-[26px] font-bold text-zinc-900 tabular-nums tracking-[-0.02em]">
                {fmtWon(data.kpi.latestTotal)}
                <span className="ml-1 text-[14px] font-normal text-zinc-500">원</span>
              </div>
              <div className="mt-1.5 text-[13px] text-zinc-600 tabular-nums">
                정상 {fmtWon(data.kpi.latestNormal)}원 · 불용{' '}
                <span className="text-red-700 font-medium">{fmtWon(data.kpi.latestUnused)}원</span>
              </div>
            </div>

            <div className="px-6 py-5">
              <div className="text-[13px] font-medium text-zinc-500">당월 평균 재고자산</div>
              <div className="mt-1.5 text-[26px] font-bold text-zinc-900 tabular-nums tracking-[-0.02em]">
                {fmtWon(data.kpi.avgStockAmount)}
                <span className="ml-1 text-[14px] font-normal text-zinc-500">원</span>
              </div>
              <div className="mt-1.5 text-[13px] text-zinc-600 tabular-nums">
                {data.kpi.turnoverDays !== null
                  ? `재고회전일수 ${data.kpi.turnoverDays}일 (일평균 매출 ${fmtWon(data.kpi.avgDailySales)}원)`
                  : `${data.days.length}일 스냅샷 평균`}
              </div>
            </div>

            <div className="px-6 py-5">
              <div className="text-[13px] font-medium text-zinc-500">
                {data.prevMonthDate ? `전월말(${data.prevMonthDate}) 대비` : '월초 대비 순증감'}
              </div>
              <div
                className={`mt-1.5 text-[26px] font-bold tabular-nums tracking-[-0.02em] ${
                  data.kpi.monthNetChange === null
                    ? 'text-zinc-400'
                    : data.kpi.monthNetChange > 0
                      ? 'text-red-700'
                      : 'text-emerald-700'
                }`}
              >
                {data.kpi.monthNetChange === null ? '-' : fmtSignedWon(data.kpi.monthNetChange)}
                {data.kpi.monthNetChange !== null && (
                  <span className="ml-1 text-[14px] font-normal text-zinc-500">원</span>
                )}
              </div>
              <div className="mt-1.5 text-[13px] text-zinc-600 tabular-nums">
                누계 매입 {fmtWon(data.kpi.totalMonthPurchase)}원
              </div>
            </div>

            <div className="px-6 py-5">
              <div className="text-[13px] font-medium text-zinc-500">당월 최고 · 최저 재고일</div>
              <div className="mt-2 space-y-1.5 text-[14px] tabular-nums">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-zinc-500">
                    최고 {data.kpi.peakDay ? data.kpi.peakDay.date.slice(5) : '-'}
                  </span>
                  <span className="font-bold text-zinc-900">
                    {data.kpi.peakDay ? `${fmtWon(data.kpi.peakDay.amount)}원` : '-'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-zinc-500">
                    최저 {data.kpi.lowDay ? data.kpi.lowDay.date.slice(5) : '-'}
                  </span>
                  <span className="font-medium text-zinc-700">
                    {data.kpi.lowDay ? `${fmtWon(data.kpi.lowDay.amount)}원` : '-'}
                  </span>
                </div>
              </div>
            </div>
          </section>
        )}

        {/* 3. Main Visual Moment: Clean Single-Accent SVG Trend Chart */}
        {data && chartGeom && (
          <section className="px-6 py-5 border-b border-zinc-200">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
              <div className="flex items-center gap-3">
                <h2 className="text-[15px] font-bold text-zinc-900">일자별 재고자산 추이</h2>
                {selectedDay && (
                  <span className="text-[13px] text-zinc-600 tabular-nums">
                    선택일 {selectedDay.date} · 총 {fmtWon(selectedDay.totalAmount)}원
                  </span>
                )}
              </div>
              <div className="flex items-center gap-5 text-[13px] text-zinc-600">
                <span className="inline-flex items-center gap-2">
                  <span className="w-4 h-[2px] bg-[#1D4ED8] inline-block" />
                  총 재고금액
                </span>
                <span className="inline-flex items-center gap-2">
                  <span className="w-4 border-t border-dashed border-zinc-400 inline-block" />
                  원재료
                </span>
              </div>
            </div>

            <div className="w-full">
              <svg
                viewBox={`0 0 ${chartGeom.W} ${chartGeom.H}`}
                className="w-full h-[228px]"
                role="img"
                aria-label="일자별 재고자산 추이 차트"
              >
                <defs>
                  <linearGradient id="stockAreaFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#1D4ED8" stopOpacity="0.08" />
                    <stop offset="100%" stopColor="#1D4ED8" stopOpacity="0" />
                  </linearGradient>
                </defs>

                {/* Muted horizontal gridlines & Y ticks */}
                {chartGeom.ticks.map((t, i) => (
                  <g key={i}>
                    <line
                      x1={chartGeom.padL}
                      x2={chartGeom.W - chartGeom.padR}
                      y1={t.y}
                      y2={t.y}
                      stroke="#F4F4F5"
                      strokeWidth="1"
                    />
                    <text
                      x={chartGeom.padL - 10}
                      y={t.y + 4}
                      textAnchor="end"
                      fill="#71717A"
                      fontSize="12"
                      fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                    >
                      {t.label}
                    </text>
                  </g>
                ))}

                {/* Subtle area under total line */}
                {chartGeom.areaPath && <path d={chartGeom.areaPath} fill="url(#stockAreaFill)" />}

                {/* Secondary dashed line: Raw materials */}
                {chartGeom.points.length >= 2 && (
                  <path
                    d={chartGeom.rawPath}
                    fill="none"
                    stroke="#A1A1AA"
                    strokeWidth="1.5"
                    strokeDasharray="4 4"
                  />
                )}

                {/* Primary accent line: Total stock amount */}
                {chartGeom.points.length >= 2 && (
                  <path
                    d={chartGeom.totalPath}
                    fill="none"
                    stroke="#1D4ED8"
                    strokeWidth="2"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                )}

                {/* Signature detail: 1px vertical ink hairline on selected date */}
                {selectedPoint && (
                  <line
                    x1={selectedPoint.x}
                    x2={selectedPoint.x}
                    y1={chartGeom.padT}
                    y2={chartGeom.padT + chartGeom.plotH}
                    stroke="#18181B"
                    strokeWidth="1"
                    strokeDasharray="2 2"
                  />
                )}

                {/* Interactive data points & X labels */}
                {chartGeom.points.map((p, idx) => {
                  const isSel = selectedDay?.date === p.date;
                  const showLabel =
                    chartGeom.points.length <= 16 ||
                    idx === 0 ||
                    idx === chartGeom.points.length - 1 ||
                    idx % Math.ceil(chartGeom.points.length / 12) === 0 ||
                    isSel;
                  return (
                    <g
                      key={p.date}
                      onClick={() => setSelectedDate(p.date)}
                      className="cursor-pointer"
                    >
                      <rect
                        x={p.x - 14}
                        y={chartGeom.padT}
                        width={28}
                        height={chartGeom.plotH + 24}
                        fill="transparent"
                      />
                      <circle
                        cx={p.x}
                        cy={p.yTotal}
                        r={isSel ? 5 : 3.5}
                        fill={isSel ? '#1D4ED8' : '#FFFFFF'}
                        stroke="#1D4ED8"
                        strokeWidth={isSel ? 2 : 1.5}
                      />
                      {showLabel && (
                        <text
                          x={p.x}
                          y={chartGeom.H - 6}
                          textAnchor="middle"
                          fill={isSel ? '#18181B' : '#71717A'}
                          fontWeight={isSel ? '700' : '400'}
                          fontSize="12"
                          fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                        >
                          {p.date.slice(5)}
                        </text>
                      )}
                    </g>
                  );
                })}
              </svg>
            </div>
          </section>
        )}

        {/* 4. Hairline-Divided Split: Left 9-Column Ledger Table (9/12) + Right Detail (3/12) */}
        <section className="grid grid-cols-1 xl:grid-cols-12 divide-y xl:divide-y-0 xl:divide-x divide-zinc-200">
          {/* Left: 9-Column Daily Ledger Table — fits cleanly without horizontal scroll */}
          <div className="xl:col-span-9">
            <div className="px-5 py-3 border-b border-zinc-200 flex items-center justify-between bg-[#FAFAF9]">
              <h2 className="text-[14px] font-bold text-zinc-900">
                일별 재고금액 · 매입 · 매출 대조표
              </h2>
              <span className="text-[13px] text-zinc-500 tabular-nums">
                {data?.days.length || 0}일 · 단위 원
              </span>
            </div>

            {loading && !data ? (
              <div className="px-6 py-12 text-center text-[14px] text-zinc-500">
                데이터를 불러오는 중입니다.
              </div>
            ) : !data || data.days.length === 0 ? (
              <div className="px-6 py-12 text-center text-[14px] text-zinc-500">
                {month}에 등록된 재고조사표 스냅샷이 없습니다.
              </div>
            ) : (
              <div className="w-full">
                <table className="w-full text-[14px] border-collapse tabular-nums">
                  <thead>
                    <tr className="border-b border-zinc-200 text-[13px] font-medium text-zinc-500 bg-white">
                      <th className="py-3 pl-5 pr-2 text-left whitespace-nowrap">일자</th>
                      <th className="py-3 px-2 text-right whitespace-nowrap">총 재고금액</th>
                      <th className="py-3 px-2 text-right whitespace-nowrap">전일 증감</th>
                      <th className="py-3 px-2 text-right whitespace-nowrap">원재료</th>
                      <th className="py-3 px-2 text-right whitespace-nowrap">부자재</th>
                      <th className="py-3 px-2 text-right whitespace-nowrap">불용재고</th>
                      <th className="py-3 px-2 text-right whitespace-nowrap">당일 매입</th>
                      <th className="py-3 px-2 text-right whitespace-nowrap">당일 매출</th>
                      <th className="py-3 pl-2 pr-5 text-right whitespace-nowrap">매출대비</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {[...data.days].reverse().map((d) => {
                      const isSel = selectedDay?.date === d.date;
                      return (
                        <tr
                          key={d.date}
                          onClick={() => setSelectedDate(d.date)}
                          className={`cursor-pointer transition-colors duration-150 ${
                            isSel
                              ? 'bg-zinc-50 border-l-2 border-l-[#1D4ED8]'
                              : 'hover:bg-zinc-50/60 border-l-2 border-l-transparent'
                          }`}
                        >
                          <td className="py-3 pl-5 pr-2 text-left whitespace-nowrap">
                            <span className={isSel ? 'font-bold text-zinc-900' : 'font-medium text-zinc-700'}>
                              {d.date.slice(5)}
                            </span>
                            {d.isLive && (
                              <span className="ml-1 text-[11px] text-zinc-400">실시간</span>
                            )}
                          </td>
                          <td className="py-3 px-2 text-right font-bold text-zinc-900 whitespace-nowrap">
                            {fmtWon(d.totalAmount)}
                          </td>
                          <td
                            className={`py-3 px-2 text-right font-medium whitespace-nowrap ${
                              d.dailyChange === null
                                ? 'text-zinc-400'
                                : d.dailyChange > 0
                                  ? 'text-red-700'
                                  : d.dailyChange < 0
                                    ? 'text-emerald-700'
                                    : 'text-zinc-500'
                            }`}
                          >
                            {fmtSignedWon(d.dailyChange)}
                          </td>
                          <td className="py-3 px-2 text-right text-zinc-700 whitespace-nowrap">
                            {fmtWon(d.rawAmount)}
                          </td>
                          <td className="py-3 px-2 text-right text-zinc-700 whitespace-nowrap">
                            {fmtWon(d.subAmount)}
                          </td>
                          <td className="py-3 px-2 text-right text-red-700 whitespace-nowrap">
                            {d.unusedAmount > 0 ? fmtWon(d.unusedAmount) : '-'}
                          </td>
                          <td className="py-3 px-2 text-right text-zinc-600 whitespace-nowrap">
                            {d.purchaseAmount > 0 ? fmtWon(d.purchaseAmount) : '-'}
                          </td>
                          <td className="py-3 px-2 text-right text-zinc-600 whitespace-nowrap">
                            {d.salesAmount > 0 ? fmtWon(d.salesAmount) : '-'}
                          </td>
                          <td className="py-3 pl-2 pr-5 text-right text-zinc-600 whitespace-nowrap">
                            {d.stockToSalesRatio !== null
                              ? `${(d.stockToSalesRatio * 100).toFixed(0)}%`
                              : '-'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Right: Selected Date Ledger Breakdown (3/12) */}
          <aside className="xl:col-span-3 flex flex-col divide-y divide-zinc-200 bg-white">
            {selectedDay ? (
              <>
                {/* Warehouse Share */}
                <div className="p-5">
                  <div className="flex items-baseline justify-between gap-2 mb-4">
                    <h3 className="text-[14px] font-bold text-zinc-900">
                      {selectedDay.date.slice(5)} 창고별 구성
                    </h3>
                    <span className="text-[13px] font-medium text-zinc-500 tabular-nums">
                      {fmtWon(selectedDay.totalAmount)}원
                    </span>
                  </div>

                  <div className="space-y-3.5">
                    {sortedWarehouses.map(([wh, amt], idx) => {
                      const pct = selectedDay.totalAmount > 0 ? (amt / selectedDay.totalAmount) * 100 : 0;
                      return (
                        <div key={wh}>
                          <div className="flex items-baseline justify-between text-[13.5px] mb-1.5 tabular-nums">
                            <span className="font-medium text-zinc-800">{wh}</span>
                            <span className="text-zinc-900 font-medium">
                              {fmtWon(amt)}원
                              <span className="ml-1.5 text-[12px] text-zinc-400">{pct.toFixed(1)}%</span>
                            </span>
                          </div>
                          <div className="w-full h-[3px] bg-zinc-100 overflow-hidden">
                            <div
                              className={`h-full ${idx === 0 ? 'bg-zinc-900' : 'bg-zinc-400'}`}
                              style={{ width: `${Math.max(2, pct)}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Top 5 Increases */}
                <div className="p-5">
                  <h3 className="text-[14px] font-bold text-zinc-900 mb-3">전일 대비 증가 TOP 5</h3>
                  {selectedDay.topIncreases.length === 0 ? (
                    <div className="text-[13px] text-zinc-400">전일 비교 데이터가 없습니다.</div>
                  ) : (
                    <div className="divide-y divide-zinc-100">
                      {selectedDay.topIncreases.map((item, idx) => (
                        <div
                          key={`inc-${idx}`}
                          className="py-2 flex items-baseline justify-between gap-2 text-[13.5px] tabular-nums"
                        >
                          <div className="min-w-0 flex items-baseline gap-1.5">
                            <span className="text-[12px] text-zinc-400 shrink-0 w-9">{item.warehouse}</span>
                            <span className="text-zinc-800 truncate" title={item.productName}>
                              {item.productName}
                            </span>
                          </div>
                          <span className="font-semibold text-red-700 shrink-0">
                            {fmtSignedWon(item.delta)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Top 5 Decreases */}
                <div className="p-5">
                  <h3 className="text-[14px] font-bold text-zinc-900 mb-3">전일 대비 감소 TOP 5</h3>
                  {selectedDay.topDecreases.length === 0 ? (
                    <div className="text-[13px] text-zinc-400">전일 비교 데이터가 없습니다.</div>
                  ) : (
                    <div className="divide-y divide-zinc-100">
                      {selectedDay.topDecreases.map((item, idx) => (
                        <div
                          key={`dec-${idx}`}
                          className="py-2 flex items-baseline justify-between gap-2 text-[13.5px] tabular-nums"
                        >
                          <div className="min-w-0 flex items-baseline gap-1.5">
                            <span className="text-[12px] text-zinc-400 shrink-0 w-9">{item.warehouse}</span>
                            <span className="text-zinc-800 truncate" title={item.productName}>
                              {item.productName}
                            </span>
                          </div>
                          <span className="font-semibold text-emerald-700 shrink-0">
                            {fmtSignedWon(item.delta)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="p-5 text-[14px] text-zinc-400">
                날짜를 선택하면 창고별 구성과 증감 내역이 표시됩니다.
              </div>
            )}
          </aside>
        </section>
      </div>

      {/* 월말 기말재고·원부재료 사용률 보고서 모달 */}
      {isMonthlyReportOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/45 p-4 md:p-6 print:p-0 print:bg-white"
          onClick={() => setIsMonthlyReportOpen(false)}
        >
          <div
            className="relative w-[96vw] max-w-6xl h-[92vh] bg-[#FAFAF9] rounded-lg border border-zinc-300 shadow-lg overflow-hidden flex flex-col print:w-full print:h-auto print:max-w-none print:rounded-none print:shadow-none print:border-0"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="print:hidden flex items-center justify-between px-6 py-3 bg-white border-b border-zinc-200 shrink-0">
              <span className="text-[14px] font-bold text-zinc-900">
                월말 기말재고조사 · 원부재료 사용률 보고서
              </span>
              <button
                type="button"
                onClick={() => setIsMonthlyReportOpen(false)}
                className="p-1.5 rounded-md text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 transition-colors duration-150 cursor-pointer"
                aria-label="닫기"
              >
                <X className="w-4 h-4" strokeWidth={1.5} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto">
              <MonthlyClosingReportView />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

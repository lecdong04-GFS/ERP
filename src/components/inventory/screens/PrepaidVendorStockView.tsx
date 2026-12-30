'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Calendar,
  Download,
  Printer,
  RefreshCw,
  Search,
  AlertTriangle,
  Clock,
  Truck,
  Package,
  X,
  Check,
  Save,
  Copy,
  Plus,
  Trash2,
  ArrowUpDown,
  ExternalLink,
} from 'lucide-react';
import { useTabs } from '@/context/TabContext';
import { getMenuItemById } from '@/config/menuConfig';
import type { PrepaidVendorGroup, PrepaidRiskLevel } from '@/lib/gfs/prepaidVendors';
import { PrepaidPaymentRequestTab } from '@/components/inventory/components/PrepaidPaymentRequestTab';

interface PendingPoItem {
  orderNo: string;
  orderDate: string;
  deliveryDate: string;
  remainBox: number;
  remainPiece: number;
  unit: string;
  status: string;
}

interface PrepaidRow {
  key: string;
  isCustom: boolean;
  group: PrepaidVendorGroup;
  vendorNo: number;
  vendorName: string;
  partnerOrderMethod: string;
  partnerOrderDay: string;
  isOrderDayToday: boolean;
  orderDayLabel: string;
  productId: number;
  productCode: string;
  displayName: string;
  dbName: string;
  dbStatus: string;
  warehouse: string;
  boxQty: number;
  unitMode: 'roll' | 'boxBag';
  pieceUnitLabel: string;
  currentQty: number;
  stockBox: number;
  stockPiece: number;
  stockFormatted: string;
  snapshotQty: number | null;
  liveQty: number;
  dailyUsage: number;
  dailyUsageFormatted: string;
  stockDays: number | null;
  projectedStockDays: number | null;
  addedDaysFromPending: number;
  stockoutDate: string;
  isStockoutBeforeDelivery: boolean;
  gapDays: number;
  recommendedOrderBox: number;
  recommendedOrderAmount: number;
  risk: PrepaidRiskLevel;
  uncoveredUrgent: boolean;
  boxPrice: number;
  unitPrice: number;
  stockAmount: number;
  lastInDate: string;
  daysSinceLastIn: number | null;
  expiryDate: string;
  daysToExpiry: number | null;
  expiryAlert: 'expired' | 'imminent' | 'soon' | 'ok' | 'none';
  pendingBox: number;
  pendingPiece: number;
  nextDeliveryDate: string;
  pendingOrders: PendingPoItem[];
  shiftFieldLabel: string;
  shiftStatus: string;
  deliveryCycle: string;
  note: string;
  targetOrderDays: number;
}

interface SummaryData {
  totalItems: number;
  vendorCount: number;
  eprintingCount: number;
  rawCount: number;
  uncoveredUrgentCount: number;
  coveredDangerCount: number;
  dangerCount: number;
  warnCount: number;
  okCount: number;
  pendingPoItems: number;
  pendingPoTotalBox: number;
  totalStockAmount: number;
  recommendedOrderCount: number;
  recommendedOrderTotalBox: number;
  recommendedOrderTotalAmount: number;
  expiryImminentCount: number;
  gapWarningCount: number;
}

interface ApiPayload {
  asOfDate: string;
  today: string;
  source: 'live' | 'snapshot';
  requestedSource: 'live' | 'snapshot';
  hasSnapshotForDate: boolean;
  snapshotItemCount: number;
  summary: SummaryData;
  rows: PrepaidRow[];
}

interface ProductSearchHit {
  id: number;
  productCode: string;
  name: string;
  unit: string;
  warehouse: string;
  boxQty: number;
  status: string;
  orderCycle: string;
  partnerName: string;
  orderDay: string;
}

type TriageFilter = 'all' | 'urgent' | 'covered' | 'recommended' | 'warn' | 'ok';
type SortMode = 'vendor' | 'risk';

const RUNWAY_MAX_DAYS = 10;
const SHIFT_CYCLE_ORDER = ['O', 'X', 'O(계량실)', ''];

const VENDOR_BADGE_STYLE: Record<string, string> = {
  이프린팅: 'bg-slate-100 text-slate-800 border-slate-300',
  진주햄: 'bg-sky-50 text-sky-800 border-sky-300',
  CJ제일제당: 'bg-amber-50 text-amber-800 border-amber-300',
  다미푸드텍: 'bg-emerald-50 text-emerald-800 border-emerald-300',
  정원식품: 'bg-teal-50 text-teal-800 border-teal-300',
  'SPC(삼립)': 'bg-orange-50 text-orange-800 border-orange-300',
  사조대림: 'bg-indigo-50 text-indigo-800 border-indigo-300',
  으뜸농산: 'bg-lime-50 text-lime-800 border-lime-300',
  NS유통: 'bg-violet-50 text-violet-800 border-violet-300',
};

const HATCH_BLUE_BG: React.CSSProperties = {
  backgroundImage:
    'repeating-linear-gradient(-45deg, #60a5fa, #60a5fa 3px, #dbeafe 3px, #dbeafe 6px)',
  borderRight: '2px solid #1d4ed8',
};

function kstToday(): string {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

function formatDateDot(ymd: string): string {
  if (!ymd || ymd.length < 10) return ymd;
  return `${ymd.slice(0, 4)}.${ymd.slice(5, 7)}.${ymd.slice(8, 10)}`;
}

function formatShortDate(ymd: string): string {
  if (!ymd || ymd.length < 10) return '';
  return `${Number(ymd.slice(5, 7))}/${Number(ymd.slice(8, 10))}`;
}

function getWeekdayKor(ymd: string): string {
  if (!ymd || ymd.length < 10) return '';
  const [y, m, d] = ymd.split('-').map(Number);
  const w = ['일', '월', '화', '수', '목', '금', '토'];
  return w[new Date(Date.UTC(y, (m || 1) - 1, d || 1)).getUTCDay()] || '';
}

function getNextShiftStatus(curr: string): string {
  const idx = SHIFT_CYCLE_ORDER.indexOf(curr);
  if (idx === -1) return 'O';
  return SHIFT_CYCLE_ORDER[(idx + 1) % SHIFT_CYCLE_ORDER.length];
}

function groupRowsByVendor(rows: PrepaidRow[]): Array<{ vendorName: string; rows: PrepaidRow[] }> {
  const groups: Array<{ vendorName: string; rows: PrepaidRow[] }> = [];
  for (const row of rows) {
    const last = groups[groups.length - 1];
    if (last && last.vendorName === row.vendorName) {
      last.rows.push(row);
    } else {
      groups.push({ vendorName: row.vendorName, rows: [row] });
    }
  }
  return groups;
}

function formatNumClean(v: number): string {
  const r = Math.round(v * 10) / 10;
  return Math.abs(r - Math.round(r)) < 1e-6 ? String(Math.round(r)) : r.toFixed(1);
}

function buildKakaoBriefingText(asOfDate: string, rows: PrepaidRow[]): string {
  const wd = getWeekdayKor(asOfDate);
  const urgent = rows.filter((r) => r.uncoveredUrgent);
  const covered = rows.filter((r) => r.risk === 'danger' && !r.uncoveredUrgent);
  const warn = rows.filter((r) => r.risk === 'warn' && r.stockDays !== null);

  const lines: string[] = [`[선지급 재고 브리핑] ${formatDateDot(asOfDate)}(${wd}) 기준`];
  lines.push(
    `전체 ${rows.length}종 · 미발주 긴급 ${urgent.length} / 입고대기 ${covered.length} / 주의 ${warn.length}`,
  );

  if (urgent.length > 0) {
    lines.push('');
    lines.push('■ 미발주 긴급 (3일 미만, 입고예정 부족)');
    for (const r of urgent) {
      const daysText = r.stockDays === null ? '0재고' : `${r.stockDays.toFixed(1)}일`;
      const recText = r.recommendedOrderBox > 0 ? ` / 권장 +${r.recommendedOrderBox}박` : '';
      const method = r.partnerOrderMethod ? ` [${r.partnerOrderMethod}]` : '';
      lines.push(
        `- ${r.vendorName} | ${r.displayName}: ${r.stockFormatted} (${daysText})${recText}${method}`,
      );
    }
  }
  if (covered.length > 0) {
    lines.push('');
    lines.push('■ 입고 대기 (현재 3일 미만 · 발주 완료)');
    for (const r of covered) {
      lines.push(
        `- ${r.vendorName} | ${r.displayName}: ${r.stockFormatted} (${r.stockDays?.toFixed(1)}일) → +${r.pendingBox}박(${formatShortDate(r.nextDeliveryDate)})`,
      );
    }
  }
  if (urgent.length === 0 && covered.length === 0) {
    lines.push('');
    lines.push('현재 3일 미만 부족 품목 없습니다.');
  }
  return lines.join('\n');
}

function renderQtyCell(row: PrepaidRow) {
  if (row.currentQty <= 0) {
  return (
      <span className="font-mono text-[15px] font-black text-rose-600 tabular-nums">
        0
        <span className="ml-0.5 text-[12px] font-sans font-bold text-rose-400">
          {row.unitMode === 'roll' ? '롤' : row.pieceUnitLabel}
        </span>
      </span>
    );
  }
  if (row.unitMode === 'roll' || row.boxQty <= 1) {
    const unit = row.unitMode === 'roll' ? '롤' : row.pieceUnitLabel;
  return (
      <span className="font-mono text-[15.5px] font-black text-slate-900 tabular-nums">
        {formatNumClean(row.currentQty)}
        <span className="ml-0.5 text-[12px] font-sans font-bold text-slate-500">{unit}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-baseline gap-1.5 font-mono text-[15.5px] font-black text-slate-900 tabular-nums">
      {row.stockBox > 0 && (
        <span>
          {row.stockBox.toLocaleString()}
          <span className="ml-0.5 text-[12px] font-sans font-bold text-slate-500">박스</span>
        </span>
      )}
      {row.stockPiece > 0 && (
        <span>
          {formatNumClean(row.stockPiece)}
          <span className="ml-0.5 text-[12px] font-sans font-bold text-slate-500">
            {row.pieceUnitLabel}
          </span>
        </span>
      )}
    </span>
  );
}

function escHtml(s: string): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildPrintHtml(
  asOfDate: string,
  sourceLabel: string,
  eprintingRows: PrepaidRow[],
  rawGroups: Array<{ vendorName: string; rows: PrepaidRow[] }>,
): string {
  const wd = getWeekdayKor(asOfDate);
  const dateLabel = `${formatDateDot(asOfDate)} (${wd})`;

  const epBody = eprintingRows
    .map((row, idx) => {
      const daysCls =
        row.uncoveredUrgent
          ? 'danger'
          : row.risk === 'warn'
          ? 'warn'
          : '';
      const stockout =
        row.stockDays === null
          ? '-'
          : row.stockDays === 0
          ? '금일'
          : formatShortDate(row.stockoutDate);
      const pending =
        row.pendingBox > 0
          ? `+${row.pendingBox}(${formatShortDate(row.nextDeliveryDate)})`
          : '-';
      const rec =
        row.recommendedOrderBox > 0 ? `+${row.recommendedOrderBox}` : '-';

      return `<tr>
        ${
          idx === 0
            ? `<td rowspan="${eprintingRows.length}" class="c b vendor-cell">1</td>
               <td rowspan="${eprintingRows.length}" class="c b vendor-cell">이프린팅</td>`
            : ''
        }
        <td class="l nm">${escHtml(row.displayName)}</td>
        <td class="c mono b">${row.currentQty > 0 ? formatNumClean(row.currentQty) : 0}</td>
        <td class="c b">${escHtml(row.shiftStatus || 'X')}</td>
        <td class="c mono">${row.dailyUsage > 0 ? formatNumClean(row.dailyUsage) : '-'}</td>
        <td class="c mono b ${daysCls}">${row.stockDays === null ? '-' : `${row.stockDays.toFixed(1)}`}</td>
        <td class="c mono">${escHtml(stockout)}</td>
        <td class="c mono">${escHtml(pending)}</td>
        <td class="c mono ${row.recommendedOrderBox > 0 ? 'rec' : ''}">${escHtml(rec)}</td>
        ${
          idx === 0
            ? `<td rowspan="${eprintingRows.length}" class="c b vendor-cell">D-2</td>`
            : ''
        }
      </tr>`;
    })
    .join('');

  const rawBody = rawGroups
    .map((g, gIdx) =>
      g.rows
        .map((row, rIdx) => {
          const daysCls =
            row.uncoveredUrgent
              ? 'danger'
              : row.risk === 'warn'
              ? 'warn'
              : '';
          const boxStr =
            row.boxQty > 1
              ? row.stockBox > 0
                ? String(row.stockBox)
                : ''
              : formatNumClean(row.currentQty);
          const pieceStr =
            row.boxQty > 1
              ? row.stockPiece > 0
                ? formatNumClean(row.stockPiece)
                : ''
              : '';
          const stockout =
            row.stockDays === null
              ? '-'
              : row.stockDays === 0
              ? '금일'
              : formatShortDate(row.stockoutDate);
          const pending =
            row.pendingBox > 0
              ? `+${row.pendingBox}(${formatShortDate(row.nextDeliveryDate)})`
              : '-';
          const rec =
            row.recommendedOrderBox > 0 ? `+${row.recommendedOrderBox}` : '-';
          const expTag =
            row.expiryAlert === 'expired'
              ? ' [만료]'
              : row.expiryAlert === 'imminent' || row.expiryAlert === 'soon'
              ? ` [D-${row.daysToExpiry}]`
              : '';

          return `<tr>
            ${
              rIdx === 0
                ? `<td rowspan="${g.rows.length}" class="c b vendor-cell">${gIdx + 1}</td>
                   <td rowspan="${g.rows.length}" class="c b vendor-cell">${escHtml(g.vendorName)}</td>`
                : ''
            }
            <td class="l nm">${escHtml(row.displayName)}${
            expTag ? `<span class="exp">${escHtml(expTag)}</span>` : ''
          }</td>
            <td class="c mono b">${escHtml(boxStr)}</td>
            <td class="c mono b">${escHtml(pieceStr)}</td>
            <td class="c mono">${escHtml(row.dailyUsageFormatted)}</td>
            <td class="c mono b ${daysCls}">${row.stockDays === null ? '-' : `${row.stockDays.toFixed(1)}`}</td>
            <td class="c mono">${escHtml(stockout)}</td>
            <td class="c mono">${escHtml(pending)}</td>
            <td class="c mono ${row.recommendedOrderBox > 0 ? 'rec' : ''}">${escHtml(rec)}</td>
            <td class="c b">${escHtml(row.shiftStatus || '')}</td>
            ${
              rIdx === 0
                ? `<td rowspan="${g.rows.length}" class="c b vendor-cell">${escHtml(row.deliveryCycle)}</td>`
                : ''
            }
          </tr>`;
        })
        .join(''),
    )
    .join('');

  const printedAt = new Date(Date.now() + 9 * 3600 * 1000)
    .toISOString()
    .slice(0, 16)
    .replace('T', ' ');

  return `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<title>선지급업체 재고 및 일 사용량 (${escHtml(asOfDate)})</title>
<style>
  @page { size: A4 landscape; margin: 8mm 8mm; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #fff; color: #111827; font-family: "Pretendard", "Malgun Gothic", "Apple SD Gothic Neo", sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .toolbar { display: flex; align-items: center; justify-content: space-between; padding: 10px 16px; background: #0f172a; color: #fff; margin-bottom: 12px; }
  .toolbar button { padding: 6px 14px; border-radius: 6px; border: none; font-weight: 700; font-size: 13px; cursor: pointer; margin-left: 6px; }
  .btn-print { background: #3b82f6; color: #fff; }
  .btn-close { background: #334155; color: #fff; }
  .page { width: 100%; }
  .page-break { page-break-before: always; break-before: page; }
  .title-box { border: 2px solid #0f172a; background: #f8fafc; padding: 6px 12px; text-align: center; margin-bottom: 0; }
  .title-box h1 { margin: 0; font-size: 17px; font-weight: 800; letter-spacing: -0.02em; color: #0f172a; }
  .title-sub { margin-top: 2px; font-size: 10px; color: #475569; }
  table { width: 100%; border-collapse: collapse; border: 2px solid #0f172a; border-top: none; table-layout: fixed; font-size: 10.5px; }
  th, td { border: 1px solid #475569; padding: 3.5px 5px; word-break: keep-all; overflow-wrap: break-word; vertical-align: middle; line-height: 1.25; }
  .raw-table th, .raw-table td { padding: 6.5px 6px; font-size: 11px; }
  thead th { background: #e2e8f0; color: #0f172a; font-weight: 800; text-align: center; font-size: 10.5px; line-height: 1.2; }
  .vendor-cell { background: #f8fafc; font-size: 10.5px; }
  .c { text-align: center; }
  .l { text-align: left; }
  .b { font-weight: 700; }
  .nm { font-weight: 600; padding-left: 8px; font-size: 10.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-variant-numeric: tabular-nums; }
  .danger { background: #ffe4e6 !important; color: #9f1239; font-weight: 800; }
  .warn { background: #fef3c7 !important; color: #92400e; font-weight: 800; }
  .rec { background: #fffbeb !important; color: #b45309; font-weight: 800; }
  .exp { color: #be123c; font-size: 9.5px; font-weight: 800; }
  .foot { margin-top: 5px; display: flex; justify-content: space-between; font-size: 9.5px; color: #475569; }
  @media screen {
    body { background: #e2e8f0; padding-bottom: 24px; }
    .page { width: 297mm; min-height: 196mm; background: #fff; margin: 0 auto 16px; padding: 8mm 8mm; box-shadow: 0 4px 16px rgba(15,23,42,0.18); }
  }
  @media print {
    .no-print { display: none !important; }
    body { background: #fff; }
    .page { margin: 0; padding: 0; width: 100%; box-shadow: none; }
  }
</style>
</head>
<body>
  <div class="toolbar no-print">
    <div><strong>선지급업체 재고 및 일 사용량</strong> · A4 가로 2장 (${escHtml(dateLabel)})</div>
    <div>
      <button class="btn-print" onclick="window.print()">인쇄하기 (A4 가로)</button>
      <button class="btn-close" onclick="window.close()">닫기</button>
    </div>
  </div>

  <!-- 1페이지: 이프린팅 -->
  <div class="page">
    <div class="title-box">
      <h1>선지급 업체 재고 및 일 사용량 (${escHtml(dateLabel)} 기준)</h1>
      <div class="title-sub">1페이지: 이프린팅 (롤) · 데이터 기준: ${escHtml(sourceLabel)} · 출력: ${escHtml(printedAt)}</div>
    </div>
    <table>
      <thead>
        <tr>
          <th style="width:36px">No</th>
          <th style="width:82px">업체명</th>
          <th>제품명</th>
          <th style="width:68px">현재고(롤)</th>
          <th style="width:76px">금일 2편 완료</th>
          <th style="width:68px">일 사용(롤)</th>
          <th style="width:64px">유지일(일)</th>
          <th style="width:64px">품절 예상</th>
          <th style="width:94px">입고예정(박스)</th>
          <th style="width:68px">권장 발주</th>
          <th style="width:58px">입고주기</th>
        </tr>
      </thead>
      <tbody>${epBody}</tbody>
    </table>
    <div class="foot">
      <span>※ 분홍색: 미발주 3일 미만 긴급 / 노란색: 권장 발주 필요(목표일수 기준)</span>
      <span>GFS ERP · 1 / 2 페이지 (A4 가로)</span>
    </div>
  </div>

  <!-- 2페이지: 선지급 원재료 8개사 -->
  <div class="page page-break">
    <div class="title-box">
      <h1>선지급 업체 재고 및 일 사용량 (${escHtml(dateLabel)} 기준)</h1>
      <div class="title-sub">2페이지: 선지급 원재료 8개사 · 데이터 기준: ${escHtml(sourceLabel)} · 출력: ${escHtml(printedAt)}</div>
    </div>
    <table class="raw-table">
      <thead>
        <tr>
          <th rowspan="2" style="width:34px">No</th>
          <th rowspan="2" style="width:92px">업체명</th>
          <th rowspan="2">제품명</th>
          <th colspan="2" style="width:104px">현재고</th>
          <th rowspan="2" style="width:94px">일 사용량</th>
          <th rowspan="2" style="width:62px">유지일(일)</th>
          <th rowspan="2" style="width:62px">품절 예상</th>
          <th rowspan="2" style="width:94px">입고예정(박스)</th>
          <th rowspan="2" style="width:66px">권장 발주</th>
          <th rowspan="2" style="width:82px">익일 2편밀어주기</th>
          <th rowspan="2" style="width:66px">입고주기</th>
        </tr>
        <tr>
          <th style="width:52px">박스</th>
          <th style="width:52px">봉/통</th>
        </tr>
      </thead>
      <tbody>${rawBody}</tbody>
    </table>
    <div class="foot">
      <span>※ 분홍색: 미발주 3일 미만 긴급 / 노란색: 권장 발주 필요(목표일수 기준) / [D-N]: 유통기한 임박</span>
      <span>GFS ERP · 2 / 2 페이지 (A4 가로)</span>
    </div>
  </div>

  <script>
    window.addEventListener('load', function () {
      setTimeout(function () { window.print(); }, 300);
    });
  </script>
</body>
</html>`;
}

export const PrepaidVendorStockView: React.FC = () => {
  const { openTab } = useTabs();
  const [viewTab, setViewTab] = useState<'stock' | 'request'>('stock');
  const [asOfDate, setAsOfDate] = useState<string>(() => kstToday());
  const [source, setSource] = useState<'live' | 'snapshot'>('live');
  const [groupFilter, setGroupFilter] = useState<'all' | PrepaidVendorGroup>('all');
  const [triage, setTriage] = useState<TriageFilter>('all');
  const [sortMode, setSortMode] = useState<SortMode>('vendor');
  const [keyword, setKeyword] = useState<string>('');

  const [data, setData] = useState<ApiPayload | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string>('');

  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [editShift, setEditShift] = useState<string>('');
  const [editCycle, setEditCycle] = useState<string>('');
  const [editNote, setEditNote] = useState<string>('');
  const [savingDetail, setSavingDetail] = useState<boolean>(false);

  // Add item modal state
  const [addOpen, setAddOpen] = useState<boolean>(false);
  const [searchQ, setSearchQ] = useState<string>('');
  const [searchHits, setSearchHits] = useState<ProductSearchHit[]>([]);
  const [searching, setSearching] = useState<boolean>(false);
  const [pickedProduct, setPickedProduct] = useState<ProductSearchHit | null>(null);
  const [addVendor, setAddVendor] = useState<string>('');
  const [addDisplayName, setAddDisplayName] = useState<string>('');
  const [addGroup, setAddGroup] = useState<PrepaidVendorGroup>('raw');
  const [addCycle, setAddCycle] = useState<string>('D-2');
  const [adding, setAdding] = useState<boolean>(false);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? '' : prev));
    }, 2400);
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const qs = new URLSearchParams({ date: asOfDate, source, group: 'all' });
      const res = await fetch(`/api/inventory/prepaid-vendors?${qs.toString()}`, {
        cache: 'no-store',
      });
      const text = await res.text();
      if (!res.ok || !text) throw new Error(`데이터 조회 실패 (${res.status})`);
      const json = JSON.parse(text);
      if (!json.success || !json.data) throw new Error(json.error || '응답 형식 오류');
      setData(json.data as ApiPayload);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '조회에 실패했습니다.');
    } finally {
      setLoading(false);
    }
  }, [asOfDate, source]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (!addOpen) return;
    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch(
          `/api/inventory/prepaid-vendors?mode=search-products&q=${encodeURIComponent(searchQ)}`,
          { cache: 'no-store' },
        );
        const json = await res.json();
        if (json.success && Array.isArray(json.data)) setSearchHits(json.data);
      } catch {
        setSearchHits([]);
      } finally {
        setSearching(false);
      }
    }, 200);
  return () => window.clearTimeout(timer);
  }, [addOpen, searchQ]);

  const allRows = data?.rows || [];
  const summary = data?.summary;

  const visibleRows = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    const list = allRows.filter((r) => {
      if (groupFilter !== 'all' && r.group !== groupFilter) return false;
      if (triage === 'urgent' && !r.uncoveredUrgent) return false;
      if (triage === 'covered' && !(r.risk === 'danger' && !r.uncoveredUrgent)) return false;
      if (triage === 'recommended' && r.recommendedOrderBox <= 0) return false;
      if (triage === 'warn' && r.risk !== 'warn') return false;
      if (triage === 'ok' && r.risk !== 'ok') return false;
      if (kw) {
        const hit =
          r.vendorName.toLowerCase().includes(kw) ||
          r.displayName.toLowerCase().includes(kw) ||
          r.dbName.toLowerCase().includes(kw) ||
          r.productCode.toLowerCase().includes(kw);
        if (!hit) return false;
      }
      return true;
    });

    if (sortMode === 'risk') {
      return [...list].sort((a, b) => {
        if (a.uncoveredUrgent !== b.uncoveredUrgent) return a.uncoveredUrgent ? -1 : 1;
        const da = a.stockDays ?? 999;
        const db = b.stockDays ?? 999;
        if (da !== db) return da - db;
        return a.vendorNo - b.vendorNo;
      });
    }
    return list;
  }, [allRows, groupFilter, triage, keyword, sortMode]);

  const selectedRow = useMemo(
    () => allRows.find((r) => r.key === selectedKey) || null,
    [allRows, selectedKey],
  );

  useEffect(() => {
    if (!selectedRow) return;
    setEditShift(selectedRow.shiftStatus);
    setEditCycle(selectedRow.deliveryCycle);
    setEditNote(selectedRow.note);
  }, [selectedRow]);

  const patchItem = useCallback(
    async (
      key: string,
      payload: { shiftStatus?: string; deliveryCycle?: string; note?: string },
      toastText?: string,
    ) => {
      const res = await fetch('/api/inventory/prepaid-vendors', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date: asOfDate, key, ...payload }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || '저장 실패');
      setData((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          rows: prev.rows.map((r) =>
            r.key === key
              ? {
                  ...r,
                  shiftStatus: json.data.shiftStatus,
                  deliveryCycle: json.data.deliveryCycle,
                  note: json.data.note,
                }
              : r,
          ),
        };
      });
      if (toastText) showToast(toastText);
    },
    [asOfDate, showToast],
  );

  const handleCycleShift = async (e: React.MouseEvent, row: PrepaidRow) => {
    e.stopPropagation();
    const nextStatus = getNextShiftStatus(row.shiftStatus);
    setSavingKey(row.key);
    try {
      await patchItem(
        row.key,
        { shiftStatus: nextStatus },
        `${row.displayName} → ${nextStatus || '미지정'} 저장됨`,
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : '상태 저장 실패');
    } finally {
      setSavingKey(null);
    }
  };

  const handleSaveDetail = async () => {
    if (!selectedRow) return;
    setSavingDetail(true);
    try {
      await patchItem(
        selectedRow.key,
        { shiftStatus: editShift, deliveryCycle: editCycle, note: editNote },
        `${selectedRow.displayName} 설정을 저장했습니다.`,
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : '저장 실패');
    } finally {
      setSavingDetail(false);
    }
  };

  const handleRemoveItem = async (row: PrepaidRow) => {
    if (
      !window.confirm(
        `"${row.displayName}" 품목을 선지급 관리 목록에서 제외할까요?\n(DB 제품 자체는 삭제되지 않습니다.)`,
      )
    ) {
      return;
    }
    try {
      const res = await fetch(
        `/api/inventory/prepaid-vendors?key=${encodeURIComponent(row.key)}`,
        { method: 'DELETE' },
      );
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || '제외 실패');
      setSelectedKey(null);
      showToast(`${row.displayName} 목록에서 제외됨`);
      await loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : '제외 실패');
    }
  };

  const handleAddSubmit = async () => {
    if (!pickedProduct) return;
    setAdding(true);
    try {
      const res = await fetch('/api/inventory/prepaid-vendors', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId: pickedProduct.id,
          vendorName: addVendor || pickedProduct.partnerName || '기타',
          displayName: addDisplayName || pickedProduct.name,
          group: addGroup,
          unitMode: addGroup === 'eprinting' ? 'roll' : 'boxBag',
          pieceUnitLabel: addGroup === 'eprinting' ? '롤' : pickedProduct.unit || '봉',
          deliveryCycle: addCycle || pickedProduct.orderCycle || 'D-2',
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || '추가 실패');
      setAddOpen(false);
      setPickedProduct(null);
      setSearchQ('');
      showToast('품목이 추가되었습니다.');
      await loadData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : '추가 실패');
    } finally {
      setAdding(false);
    }
  };

  const handleCopyKakao = async () => {
    const text = buildKakaoBriefingText(asOfDate, allRows);
    try {
      await navigator.clipboard.writeText(text);
      showToast('카톡 보고 문구를 복사했습니다.');
    } catch {
      showToast('복사에 실패했습니다.');
    }
  };

  const handleExportExcel = () => {
    const qs = new URLSearchParams({
      date: asOfDate,
      source: data?.source || source,
      group: groupFilter,
      format: 'xlsx',
    });
    window.location.href = `/api/inventory/prepaid-vendors?${qs.toString()}`;
  };

  const eprintingPrintRows = useMemo(
    () => allRows.filter((r) => r.group === 'eprinting'),
    [allRows],
  );
  const rawPrintGroups = useMemo(
    () => groupRowsByVendor(allRows.filter((r) => r.group === 'raw')),
    [allRows],
  );

  const handlePrintA4 = () => {
    const win = window.open('', '_blank', 'width=1180,height=840,scrollbars=yes');
    if (!win) {
      showToast('팝업이 차단되었습니다. 브라우저 팝업 허용 후 다시 눌러주세요.');
      return;
    }
    const sourceLabel =
      data?.source === 'snapshot' ? `재고조사표 스냅샷 (${asOfDate})` : '실시간 현재고';
    const html = buildPrintHtml(asOfDate, sourceLabel, eprintingPrintRows, rawPrintGroups);
    win.document.open();
    win.document.write(html);
    win.document.close();
  };

  return (
    <>
      {/* ══════════════════ SCREEN VIEW ══════════════════ */}
      <div
        className="print:hidden flex flex-col h-full w-full bg-slate-100 text-slate-900 p-3.5 sm:p-4 overflow-hidden gap-3 font-sans"
        style={{ wordBreak: 'keep-all' }}
      >
        {/* Toast */}
        {toastMsg && (
          <div className="fixed bottom-5 right-5 z-50 flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 text-white text-[13.5px] font-bold shadow-lg border border-slate-700">
            <Check className="w-4 h-4 text-emerald-400" />
            <span>{toastMsg}</span>
          </div>
        )}

        {/* 1. 상단 헤더 + 컬러 KPI 카드 */}
        <div className="bg-white rounded-2xl border border-slate-200 px-4 py-3.5 shadow-2xs shrink-0 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="px-2.5 py-0.5 rounded-md bg-slate-900 text-white text-[11.5px] font-bold">
                통합 현황
              </span>
              <h1 className="text-[21px] font-black text-slate-900 tracking-tight">
                선지급업체 재고 및 일 사용량
              </h1>
              <div className="flex items-center bg-slate-100 p-0.5 rounded-xl border border-slate-200 text-[12.5px] font-bold">
                <button
                  type="button"
                  onClick={() => setViewTab('stock')}
                  className={`px-3 py-1 rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                    viewTab === 'stock'
                      ? 'bg-slate-900 text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  재고 · 일 사용량
                </button>
                <button
                  type="button"
                  onClick={() => setViewTab('request')}
                  className={`px-3 py-1 rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                    viewTab === 'request'
                      ? 'bg-indigo-600 text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  선지급 요청서 (결재)
                </button>
              </div>
              {viewTab === 'stock' && (
                <>
                  <span className="px-2.5 py-0.5 rounded-full text-[12.5px] font-bold bg-indigo-50 text-indigo-800 border border-indigo-200 font-mono">
                    {formatDateDot(asOfDate)} ({getWeekdayKor(asOfDate)})
                  </span>
                  {data && (
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[12px] font-bold border ${
                        data.source === 'snapshot'
                          ? 'bg-amber-50 text-amber-800 border-amber-300'
                          : 'bg-emerald-50 text-emerald-800 border-emerald-300'
                      }`}
                    >
                      {data.source === 'snapshot'
                        ? `조사표 기준 (${data.snapshotItemCount}종)`
                        : '실시간 현재고'}
                    </span>
                  )}
                </>
              )}
            </div>

            {viewTab === 'stock' && (
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-300 rounded-xl px-2.5 py-1.5 text-[13px]">
                <Calendar className="w-4 h-4 text-indigo-600" />
                <input
                  type="date"
                  value={asOfDate}
                  onChange={(e) => setAsOfDate(e.target.value)}
                  className="bg-transparent font-mono font-bold text-slate-800 outline-none w-[116px] cursor-pointer"
                />
              </div>

              <div className="flex items-center bg-slate-100 p-0.5 rounded-xl border border-slate-200 text-[12.5px] font-bold">
                <button
                  type="button"
                  onClick={() => setSource('live')}
                  className={`px-3 py-1 rounded-lg transition-colors cursor-pointer ${
                    source === 'live'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  실시간
                </button>
                <button
                  type="button"
                  onClick={() => setSource('snapshot')}
                  className={`px-3 py-1 rounded-lg transition-colors cursor-pointer ${
                    source === 'snapshot'
                      ? 'bg-amber-600 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  조사표
                </button>
              </div>

              <button
                type="button"
                onClick={() => void handleCopyKakao()}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 text-[12.5px] font-bold transition-colors cursor-pointer"
                title="긴급/입고대기 요약을 카카오톡 보고 문구로 복사"
              >
                <Copy className="w-4 h-4 text-amber-700" />
                <span>보고 복사</span>
              </button>

              <button
                type="button"
                onClick={() => setAddOpen(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 border border-indigo-300 text-indigo-900 text-[12.5px] font-bold transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4 text-indigo-700" />
                <span>품목 추가</span>
              </button>

              <button
                type="button"
                onClick={handleExportExcel}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 text-emerald-900 text-[12.5px] font-bold transition-colors cursor-pointer"
              >
                <Download className="w-4 h-4 text-emerald-700" />
                <span>엑셀</span>
              </button>

              <button
                type="button"
                onClick={handlePrintA4}
                className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-[12.5px] font-bold transition-colors cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                <span>A4 인쇄</span>
              </button>

              <button
                type="button"
                onClick={() => void loadData()}
                disabled={loading}
                className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-700 transition-colors cursor-pointer disabled:opacity-50"
                title="새로고침"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>
            )}
          </div>

          {/* Vivid 4 KPI Cards (Clickable Triage Filters) */}
          {viewTab === 'stock' && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 pt-2.5 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setTriage('all')}
              className={`text-left rounded-xl px-4 py-2.5 border transition-colors cursor-pointer flex items-center justify-between ${
                triage === 'all'
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-slate-50 text-slate-900 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <div>
                <div
                  className={`text-[12px] font-bold ${
                    triage === 'all' ? 'text-slate-300' : 'text-slate-500'
                  }`}
                >
                  관리 품목 (통합)
                </div>
                <div className="text-[21px] font-black font-mono leading-tight mt-0.5 tabular-nums">
                  {summary?.totalItems ?? 0}
                  <span
                    className={`text-[12.5px] font-sans font-bold ml-1.5 ${
                      triage === 'all' ? 'text-slate-300' : 'text-slate-500'
                    }`}
                  >
                    종 · {summary?.vendorCount ?? 0}개 업체
                  </span>
                </div>
              </div>
              <div
                className={`w-9 h-9 rounded-lg flex items-center justify-center ${
                  triage === 'all' ? 'bg-slate-800 text-white' : 'bg-slate-200 text-slate-700'
                }`}
              >
                <Package className="w-5 h-5" />
              </div>
            </button>

            <button
              type="button"
              onClick={() => setTriage((p) => (p === 'urgent' ? 'all' : 'urgent'))}
              className={`text-left rounded-xl px-4 py-2.5 border transition-colors cursor-pointer flex items-center justify-between ${
                triage === 'urgent'
                  ? 'bg-rose-600 text-white border-rose-600'
                  : 'bg-rose-50 text-rose-900 border-rose-200 hover:bg-rose-100/80'
              }`}
            >
              <div>
                <div
                  className={`text-[12px] font-bold ${
                    triage === 'urgent' ? 'text-rose-100' : 'text-rose-700'
                  }`}
                >
                  미발주 긴급 (입고후도 &lt;3일)
                </div>
                <div className="text-[21px] font-black font-mono leading-tight mt-0.5 tabular-nums">
                  {summary?.uncoveredUrgentCount ?? 0}
                  <span
                    className={`text-[12.5px] font-sans font-bold ml-1.5 ${
                      triage === 'urgent' ? 'text-rose-100' : 'text-rose-600'
                    }`}
                  >
                    품목
                  </span>
                </div>
              </div>
              <div
                className={`w-9 h-9 rounded-lg flex items-center justify-center ${
                  triage === 'urgent' ? 'bg-rose-500 text-white' : 'bg-rose-100 text-rose-700'
                }`}
              >
                <AlertTriangle className="w-5 h-5" />
              </div>
            </button>

            <button
              type="button"
              onClick={() => setTriage((p) => (p === 'covered' ? 'all' : 'covered'))}
              className={`text-left rounded-xl px-4 py-2.5 border transition-colors cursor-pointer flex items-center justify-between ${
                triage === 'covered'
                  ? 'bg-blue-700 text-white border-blue-700'
                  : 'bg-blue-50 text-blue-950 border-blue-200 hover:bg-blue-100/80'
              }`}
            >
              <div>
                <div
                  className={`text-[12px] font-bold ${
                    triage === 'covered' ? 'text-blue-100' : 'text-blue-700'
                  }`}
                >
                  입고 대기 (발주 완료)
                </div>
                <div className="text-[21px] font-black font-mono leading-tight mt-0.5 tabular-nums">
                  {summary?.coveredDangerCount ?? 0}
                  <span
                    className={`text-[12.5px] font-sans font-bold ml-1.5 ${
                      triage === 'covered' ? 'text-blue-100' : 'text-blue-700'
                    }`}
                  >
                    품목 · 전체 대기 {summary?.pendingPoTotalBox ?? 0}박
                  </span>
                </div>
              </div>
              <div
                className={`w-9 h-9 rounded-lg flex items-center justify-center ${
                  triage === 'covered' ? 'bg-blue-600 text-white' : 'bg-blue-100 text-blue-700'
                }`}
              >
                <Truck className="w-5 h-5" />
              </div>
            </button>

            <button
              type="button"
              onClick={() => setTriage((p) => (p === 'recommended' ? 'all' : 'recommended'))}
              className={`text-left rounded-xl px-4 py-2.5 border transition-colors cursor-pointer flex items-center justify-between ${
                triage === 'recommended'
                  ? 'bg-amber-600 text-white border-amber-600'
                  : 'bg-amber-50 text-amber-950 border-amber-200 hover:bg-amber-100/80'
              }`}
            >
              <div>
                <div
                  className={`text-[12px] font-bold ${
                    triage === 'recommended' ? 'text-amber-100' : 'text-amber-800'
                  }`}
                >
                  권장 발주 (목표일수 기준)
                </div>
                <div className="text-[20px] font-black font-mono leading-tight mt-0.5 tabular-nums">
                  {summary?.recommendedOrderCount ?? 0}
                  <span
                    className={`text-[12px] font-sans font-bold ml-1 ${
                      triage === 'recommended' ? 'text-amber-100' : 'text-amber-800'
                    }`}
                  >
                    종 · {(summary?.recommendedOrderTotalBox ?? 0).toLocaleString()}박
                    {(summary?.recommendedOrderTotalAmount ?? 0) > 0 &&
                      ` (약 ₩${Math.round((summary?.recommendedOrderTotalAmount ?? 0) / 10000).toLocaleString()}만)`}
                  </span>
                </div>
              </div>
              <div
                className={`w-9 h-9 rounded-lg flex items-center justify-center ${
                  triage === 'recommended'
                    ? 'bg-amber-500 text-white'
                    : 'bg-amber-100 text-amber-800'
                }`}
              >
                <Clock className="w-5 h-5" />
              </div>
            </button>
          </div>
          )}
        </div>

        {viewTab === 'request' ? (
          <PrepaidPaymentRequestTab
            catalogRows={allRows}
            onToast={showToast}
          />
        ) : (
        <>
        {/* 2. 필터 툴바 */}
        <div className="bg-white rounded-xl border border-slate-200 px-3.5 py-2.5 shadow-2xs shrink-0 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200 text-[13px] font-bold">
              {(
                [
                  ['all', `전체 (${summary?.totalItems ?? 0})`],
                  ['eprinting', `이프린팅 · 롤 (${summary?.eprintingCount ?? 0})`],
                  ['raw', `원재료 · 8개사 (${summary?.rawCount ?? 0})`],
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setGroupFilter(val)}
                  className={`px-3 py-1 rounded-lg transition-colors cursor-pointer ${
                    groupFilter === val
                      ? 'bg-slate-900 text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setSortMode((m) => (m === 'vendor' ? 'risk' : 'vendor'))}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-[13px] font-bold transition-colors cursor-pointer ${
                sortMode === 'risk'
                  ? 'bg-rose-600 text-white border-rose-600'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              <ArrowUpDown className="w-4 h-4" />
              <span>{sortMode === 'risk' ? '긴급순 정렬' : '업체순 정렬'}</span>
            </button>

            {triage !== 'all' && (
              <button
                type="button"
                onClick={() => setTriage('all')}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-200 text-slate-800 text-[12px] font-bold hover:bg-slate-300 cursor-pointer"
              >
                <span>필터 해제</span>
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-3">
            <div className="hidden xl:flex items-center gap-2 text-[12px] font-bold text-slate-600">
              <span className="inline-flex items-center gap-1">
                <span className="w-3 h-2 rounded-xs bg-rose-500" />긴급(&lt;3일)
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-3 h-2 rounded-xs bg-emerald-500" />여유(≥5일)
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-3 h-2 rounded-xs" style={HATCH_BLUE_BG} />입고예정
              </span>
            </div>
            <div className="relative flex items-center">
              <Search className="w-4 h-4 text-slate-400 absolute left-2.5 pointer-events-none" />
              <input
                type="text"
                placeholder="업체명 / 제품명 / 품번 검색"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                className="pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-300 rounded-xl text-[13px] font-medium text-slate-800 placeholder-slate-400 outline-none focus:ring-2 focus:ring-slate-400 w-56 sm:w-64"
              />
            </div>
          </div>
        </div>

        {/* 3. 메인 통합 테이블 + 우측 네이비 헤더 상세 패널 */}
        <div className="flex-1 min-h-0 flex gap-3 overflow-hidden">
          <div className="flex-1 min-w-0 bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden flex flex-col">
            {errorMsg ? (
              <div className="flex-1 flex flex-col items-center justify-center p-12 gap-3 text-rose-700">
                <AlertTriangle className="w-10 h-10" />
                <div className="text-[15px] font-bold">{errorMsg}</div>
                <button
                  type="button"
                  onClick={() => void loadData()}
                  className="px-4 py-2 rounded-xl bg-slate-900 text-white text-[13px] font-bold cursor-pointer"
                >
                  다시 시도
                </button>
              </div>
            ) : loading && !data ? (
              <div className="flex-1 flex flex-col items-center justify-center p-16 gap-3 text-slate-400">
                <RefreshCw className="w-8 h-8 animate-spin text-slate-600" />
                <div className="text-[14px] font-bold text-slate-600">
                  선지급업체 재고 데이터를 불러오는 중입니다...
                </div>
              </div>
            ) : (
              <div className="flex-1 overflow-auto">
                <table className="w-full text-left border-collapse table-fixed min-w-[1060px]">
                  <thead className="sticky top-0 z-10 bg-slate-900 text-white text-[12.5px] font-bold select-none">
                    <tr>
                      <th className="py-3 px-2 text-center w-[40px]">No</th>
                      <th className="py-3 px-2 text-center w-[124px]">업체 · 발주일</th>
                      <th className="py-3 px-3 text-left w-[22%]">제품명</th>
                      <th className="py-3 px-2.5 text-right w-[118px]">현재고</th>
                      <th className="py-3 px-2.5 text-right w-[98px]">일 사용량</th>
                      <th className="py-3 px-3 text-left w-[262px]">
                        <div className="flex flex-col gap-0.5">
                          <span>유지일 · 품절 예상 (0 → 10일)</span>
                          <div className="relative h-3 font-mono text-[10px] text-slate-300 pr-[78px]">
                            <span className="absolute left-0">0</span>
                            <span className="absolute left-[30%] -translate-x-1/2 text-rose-300 font-black">
                              3일
                            </span>
                            <span className="absolute left-[50%] -translate-x-1/2">5</span>
                            <span className="absolute left-[70%] -translate-x-1/2">7</span>
                            <span className="absolute right-0">10+</span>
                          </div>
                        </div>
                      </th>
                      <th className="py-3 px-2 text-center w-[98px] text-sky-200">입고 예정</th>
                      <th className="py-3 px-2 text-center w-[92px] text-amber-200">권장 발주</th>
                      <th className="py-3 px-2 text-center w-[88px]">2편 상태</th>
                    </tr>
                  </thead>
                  <tbody className="text-[14px]">
                    {visibleRows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={9}
                          className="py-16 text-center text-slate-400 text-[14.5px] font-bold"
                        >
                          조건에 맞는 선지급 품목이 없습니다.
                        </td>
                      </tr>
                    ) : (
                      visibleRows.map((row, idx) => {
                        const prev = visibleRows[idx - 1];
                        const isNewVendor =
                          sortMode === 'vendor' && (!prev || prev.vendorName !== row.vendorName);
                        const isSelected = row.key === selectedKey;

                        const basePct =
                          row.stockDays === null
                            ? 0
                            : Math.min(
                                100,
                                Math.max(row.stockDays > 0 ? 3 : 0, (row.stockDays / RUNWAY_MAX_DAYS) * 100),
                              );
                        const totalPct =
                          row.projectedStockDays === null
                            ? basePct
                            : Math.min(100, (row.projectedStockDays / RUNWAY_MAX_DAYS) * 100);
                        const addPct = Math.max(0, totalPct - basePct);

                        const baseBarColor = row.uncoveredUrgent
                          ? '#e11d48'
                          : row.risk === 'danger'
                          ? '#f59e0b'
                          : row.risk === 'warn'
                          ? '#d97706'
                          : '#10b981';

                        const daysPillClass = row.uncoveredUrgent
                          ? 'bg-rose-100 text-rose-800 border-rose-300'
                          : row.risk === 'danger'
                          ? 'bg-blue-100 text-blue-800 border-blue-300'
                          : row.risk === 'warn'
                          ? 'bg-amber-100 text-amber-800 border-amber-300'
                          : 'bg-emerald-100 text-emerald-800 border-emerald-300';

                        const vendorStyle =
                          VENDOR_BADGE_STYLE[row.vendorName] ||
                          'bg-slate-100 text-slate-800 border-slate-300';

  return (
                          <tr
                            key={row.key}
                            onClick={() =>
                              setSelectedKey((prevKey) => (prevKey === row.key ? null : row.key))
                            }
                            className={`transition-colors cursor-pointer ${
                              isNewVendor && idx > 0
                                ? 'border-t-2 border-slate-300'
                                : 'border-t border-slate-100'
                            } ${
                              isSelected
                                ? 'bg-indigo-50/70'
                                : row.uncoveredUrgent
                                ? 'bg-rose-50/45 hover:bg-rose-50/80'
                                : idx % 2 === 1
                                ? 'bg-slate-50/45 hover:bg-slate-100/70'
                                : 'bg-white hover:bg-slate-50'
                            }`}
                          >
                            {/* No */}
                            <td className="py-2.5 px-2 text-center font-mono text-[12px] font-bold text-slate-400">
                              {idx + 1}
                            </td>

                            {/* Vendor Badge + 오늘 발주일 */}
                            <td className="py-2.5 px-2 text-center">
                              <div className="flex flex-col items-center gap-1">
                                <span
                                  className={`inline-block px-2 py-0.5 rounded-md border text-[12px] font-bold whitespace-nowrap ${vendorStyle}`}
                                >
                                  {row.vendorName}
                                </span>
                                {row.orderDayLabel && (
                                  <span
                                    className={`text-[10.5px] font-bold whitespace-nowrap leading-none ${
                                      row.isOrderDayToday ? 'text-indigo-700' : 'text-slate-400'
                                    }`}
                                    title={row.partnerOrderMethod || row.partnerOrderDay}
                                  >
                                    {row.isOrderDayToday
                                      ? `● 오늘 마감`
                                      : row.orderDayLabel}
                                  </span>
                                )}
                              </div>
                            </td>

                            {/* Product + anomaly badges only when needed */}
                            <td className="py-2.5 px-3 min-w-0">
                              <div className="flex items-center gap-1.5 min-w-0">
                                {row.uncoveredUrgent && (
                                  <span
                                    className="w-2 h-2 rounded-full bg-rose-600 shrink-0"
                                    title="미발주 긴급"
                                  />
                                )}
                                <span
                                  className="font-bold text-[14px] text-slate-900 truncate"
                                  title={`${row.displayName}\n(DB: ${row.dbName})`}
                                >
                                  {row.displayName}
                                </span>
                                {row.expiryAlert === 'expired' && (
                                  <span className="shrink-0 px-1.5 rounded bg-rose-600 text-white text-[10px] font-black leading-4">
                                    만료
                                  </span>
                                )}
                                {row.expiryAlert === 'imminent' && (
                                  <span className="shrink-0 px-1.5 rounded bg-rose-100 text-rose-800 border border-rose-300 text-[10px] font-black leading-4 font-mono">
                                    D-{row.daysToExpiry}
                                  </span>
                                )}
                                {row.expiryAlert === 'soon' && (
                                  <span className="shrink-0 px-1.5 rounded bg-amber-100 text-amber-800 border border-amber-300 text-[10px] font-bold leading-4 font-mono">
                                    D-{row.daysToExpiry}
                                  </span>
                                )}
                                {row.dbStatus !== '정상' && (
                                  <span className="shrink-0 px-1.5 rounded bg-slate-200 text-slate-600 text-[10px] font-bold leading-4">
                                    {row.dbStatus}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-2 text-[11px] text-slate-400 mt-0.5 truncate">
                                <span className="font-mono">{row.productCode}</span>
                                {row.dailyUsage <= 0 && (
                                  <span className="text-amber-700 font-bold">· 사용량 미등록</span>
                                )}
                                {row.note && (
                                  <span className="truncate text-slate-600 font-medium">
                                    · {row.note}
                                  </span>
                                )}
                              </div>
                            </td>

                            {/* Stock */}
                            <td className="py-2.5 px-2.5 text-right whitespace-nowrap">
                              {renderQtyCell(row)}
                            </td>

                            {/* Daily usage */}
                            <td className="py-2.5 px-2.5 text-right font-mono font-bold text-[13px] text-slate-600 tabular-nums whitespace-nowrap">
                              {row.dailyUsageFormatted === '-' ? '—' : row.dailyUsageFormatted}
                            </td>

                            {/* Stock Runway Bar + 품절 예상일 & 입고 공백 경고 */}
                            <td className="py-2.5 px-3">
                              {row.stockDays === null ? (
                                <div className="text-[12px] font-bold text-slate-400">
                                  소진 기준 없음
                                </div>
                              ) : (
                                <div className="flex flex-col gap-1">
                                  <div className="flex items-center gap-2">
                                    <div className="relative flex-1 h-4 flex items-center">
                                      <div className="w-full h-3 rounded-sm bg-slate-100 border border-slate-200 overflow-hidden relative">
                                        <div
                                          className="absolute inset-y-0 left-0"
                                          style={{
                                            width: `${basePct}%`,
                                            backgroundColor: baseBarColor,
                                          }}
                                        />
                                        {addPct > 0.2 && (
                                          <div
                                            className="absolute inset-y-0"
                                            style={{
                                              left: `${basePct}%`,
                                              width: `${addPct}%`,
                                              ...HATCH_BLUE_BG,
                                            }}
                                          />
                                        )}
                                      </div>
                                      <span
                                        className="absolute top-0 bottom-0 left-[30%] w-[1.5px] bg-rose-500/80 pointer-events-none"
                                        aria-hidden="true"
                                      />
                                    </div>
                                    <span
                                      className={`w-[54px] text-center shrink-0 px-1.5 py-0.5 rounded border font-mono text-[12px] font-black tabular-nums leading-none ${daysPillClass}`}
                                    >
                                      {row.stockDays.toFixed(1)}일
                                    </span>
                                  </div>
                                  <div className="flex items-center justify-between text-[10.5px] font-mono leading-none">
                                    <span
                                      className={
                                        row.stockDays < 3
                                          ? 'text-rose-700 font-bold'
                                          : 'text-slate-500 font-medium'
                                      }
                                    >
                                      {row.stockDays === 0
                                        ? '금일 품절'
                                        : `${formatShortDate(row.stockoutDate)} 품절 예상`}
                                    </span>
                                    {row.isStockoutBeforeDelivery ? (
                                      <span className="px-1 rounded bg-rose-600 text-white font-black">
                                        {row.gapDays}일 공백!
                                      </span>
                                    ) : row.addedDaysFromPending > 0 &&
                                      row.projectedStockDays !== null ? (
                                      <span className="text-blue-700 font-bold">
                                        입고후 {row.projectedStockDays.toFixed(1)}일
                                      </span>
                                    ) : null}
                                  </div>
                                </div>
                              )}
                            </td>

                            {/* Pending PO */}
                            <td className="py-2.5 px-2 text-center whitespace-nowrap">
                              {row.pendingBox > 0 ? (
                                <div className="inline-flex flex-col items-center leading-tight px-2 py-1 rounded-lg bg-sky-50 border border-sky-300 text-sky-900">
                                  <span className="font-mono text-[12.5px] font-black tabular-nums">
                                    +{row.pendingBox}박
                                  </span>
                                  {row.nextDeliveryDate && (
                                    <span className="font-mono text-[10.5px] text-sky-700 font-bold">
                                      {formatShortDate(row.nextDeliveryDate)} 예정
                                    </span>
                                  )}
                                </div>
                              ) : (
                                <span className="text-slate-300 text-[13px] font-mono">—</span>
                              )}
                            </td>

                            {/* 권장 발주 */}
                            <td className="py-2.5 px-2 text-center whitespace-nowrap">
                              {row.recommendedOrderBox > 0 ? (
                                <div
                                  className="inline-flex flex-col items-center leading-tight px-2 py-1 rounded-lg bg-amber-50 border border-amber-300 text-amber-950"
                                  title={`목표 ${row.targetOrderDays}일 기준 권장 발주${row.recommendedOrderAmount > 0 ? ` (약 ₩${row.recommendedOrderAmount.toLocaleString()})` : ''}`}
                                >
                                  <span className="font-mono text-[12.5px] font-black text-amber-800 tabular-nums">
                                    +{row.recommendedOrderBox}
                                    {row.unitMode === 'roll' ? '롤' : '박'}
                                  </span>
                                  <span className="font-mono text-[10px] text-amber-700 font-bold">
                                    목표 {row.targetOrderDays}일
                                  </span>
                                </div>
                              ) : (
                                <span className="text-slate-300 text-[13px] font-mono">—</span>
                              )}
                            </td>

                            {/* 2편 상태 */}
                            <td className="py-2.5 px-2 text-center">
                              <button
                                type="button"
                                onClick={(e) => void handleCycleShift(e, row)}
                                disabled={savingKey === row.key}
                                title={`${row.shiftFieldLabel} — 클릭하여 변경`}
                                className={`inline-flex items-center justify-center min-w-[60px] px-2 py-1 rounded-lg border text-[12px] font-black transition-colors cursor-pointer disabled:opacity-50 ${
                                  row.shiftStatus === 'O'
                                    ? 'bg-emerald-50 text-emerald-800 border-emerald-300 hover:bg-emerald-100'
                                    : row.shiftStatus.startsWith('O')
                                    ? 'bg-sky-50 text-sky-800 border-sky-300 hover:bg-sky-100'
                                    : row.shiftStatus === 'X'
                                    ? 'bg-slate-100 text-slate-600 border-slate-300 hover:bg-slate-200'
                                    : 'bg-white text-slate-400 border-dashed border-slate-300 hover:bg-slate-50'
                                }`}
                              >
                                {row.shiftStatus || '미지정'}
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            )}

            {/* Bottom Summary Bar */}
            <div className="bg-slate-50 border-t border-slate-200 px-4 py-2.5 shrink-0 flex flex-wrap items-center justify-between gap-2 text-[12.5px] text-slate-600 font-medium">
              <div className="flex flex-wrap items-center gap-3">
                <span>
                  표시: <strong className="text-slate-900 font-mono">{visibleRows.length}</strong> /{' '}
                  {allRows.length}종
                </span>
                <span className="text-slate-300">|</span>
                <span>빨간 세로선 = 3일 기준선 · 2편 상태 버튼 클릭 시 바로 저장</span>
              </div>
              <div className="font-mono text-slate-700 font-bold">
                선지급 재고금액(참고):{' '}
                <span className="text-slate-900">
                  ₩{(summary?.totalStockAmount ?? 0).toLocaleString()}
                </span>
              </div>
            </div>
          </div>

          {/* Right Navy-Header Detail Drawer */}
          {selectedRow && (
            <aside className="w-[332px] shrink-0 bg-white rounded-2xl border border-slate-200 shadow-sm flex flex-col overflow-hidden">
              <div className="bg-slate-900 text-white px-4 py-3.5 flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <span className="inline-block px-2 py-0.5 rounded bg-indigo-500/30 border border-indigo-400/40 text-indigo-100 text-[11px] font-bold mb-1">
                    {selectedRow.vendorName}
                    {selectedRow.partnerOrderMethod && ` · ${selectedRow.partnerOrderMethod}`}
                  </span>
                  <h2 className="text-[15.5px] font-black leading-snug break-words">
                    {selectedRow.displayName}
                  </h2>
                  <p className="text-[11.5px] text-slate-300 font-mono mt-0.5">
                    {selectedRow.productCode}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedKey(null)}
                  className="p-1 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 overflow-auto p-4 flex flex-col gap-4 text-[13px]">
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-2.5">
                    <div className="text-[11px] font-bold text-slate-500">현재고</div>
                    <div className="text-[16px] font-black font-mono text-slate-900 mt-0.5 tabular-nums">
                      {selectedRow.stockFormatted}
                    </div>
                  </div>
                  <div
                    className={`rounded-xl border p-2.5 ${
                      selectedRow.uncoveredUrgent
                        ? 'bg-rose-50 border-rose-200'
                        : selectedRow.risk === 'danger'
                        ? 'bg-blue-50 border-blue-200'
                        : selectedRow.risk === 'warn'
                        ? 'bg-amber-50 border-amber-200'
                        : 'bg-emerald-50 border-emerald-200'
                    }`}
                  >
                    <div className="text-[11px] font-bold text-slate-600">
                      유지일 {selectedRow.addedDaysFromPending > 0 ? '(입고후)' : ''}
                    </div>
                    <div
                      className={`text-[16px] font-black font-mono mt-0.5 tabular-nums ${
                        selectedRow.uncoveredUrgent
                          ? 'text-rose-700'
                          : selectedRow.risk === 'danger'
                          ? 'text-blue-800'
                          : selectedRow.risk === 'warn'
                          ? 'text-amber-800'
                          : 'text-emerald-800'
                      }`}
                    >
                      {selectedRow.stockDays === null
                        ? '—'
                        : selectedRow.addedDaysFromPending > 0 &&
                          selectedRow.projectedStockDays !== null
                        ? `${selectedRow.stockDays.toFixed(1)}→${selectedRow.projectedStockDays.toFixed(1)}일`
                        : `${selectedRow.stockDays.toFixed(1)}일`}
                    </div>
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 divide-y divide-slate-100 text-[12.5px]">
                  <div className="px-3 py-2 flex justify-between gap-2">
                    <span className="text-slate-500">DB 품목명</span>
                    <span className="font-bold text-slate-800 text-right">{selectedRow.dbName}</span>
                  </div>
                  <div className="px-3 py-2 flex justify-between gap-2">
                    <span className="text-slate-500">창고 / 입수</span>
                    <span className="font-mono font-bold text-slate-800">
                      {selectedRow.warehouse || '—'} · {selectedRow.boxQty}
                      {selectedRow.pieceUnitLabel}/박
                    </span>
                  </div>
                  <div className="px-3 py-2 flex justify-between gap-2">
                    <span className="text-slate-500">발주 요일</span>
                    <span className="font-bold text-slate-800">
                      {selectedRow.partnerOrderDay || '—'}
                    </span>
                  </div>
                  <div className="px-3 py-2 flex justify-between gap-2">
                    <span className="text-slate-500">최근 입고일</span>
                    <span className="font-mono font-bold text-slate-800">
                      {selectedRow.lastInDate || '—'}
                      {selectedRow.daysSinceLastIn !== null && (
                        <span className="ml-1.5 text-[11px] font-sans font-bold text-slate-500">
                          ({selectedRow.daysSinceLastIn === 0
                            ? '오늘'
                            : `${selectedRow.daysSinceLastIn}일 전`})
                        </span>
                      )}
                    </span>
                  </div>
                  <div className="px-3 py-2 flex justify-between gap-2">
                    <span className="text-slate-500">유통기한</span>
                    <span
                      className={`font-mono font-bold ${
                        selectedRow.expiryAlert === 'expired' ||
                        selectedRow.expiryAlert === 'imminent'
                          ? 'text-rose-700'
                          : selectedRow.expiryAlert === 'soon'
                          ? 'text-amber-700'
                          : 'text-slate-800'
                      }`}
                    >
                      {selectedRow.expiryDate || '—'}
                      {selectedRow.daysToExpiry !== null && (
                        <span className="ml-1.5 text-[11px]">
                          ({selectedRow.daysToExpiry < 0
                            ? `${Math.abs(selectedRow.daysToExpiry)}일 경과`
                            : `D-${selectedRow.daysToExpiry}`})
                        </span>
                      )}
                    </span>
                  </div>
                  {selectedRow.recommendedOrderBox > 0 && (
                    <div className="px-3 py-2 flex justify-between gap-2 bg-amber-50/70">
                      <span className="text-amber-900 font-bold">권장 발주 (목표 {selectedRow.targetOrderDays}일)</span>
                      <span className="font-mono font-black text-amber-800">
                        +{selectedRow.recommendedOrderBox}
                        {selectedRow.unitMode === 'roll' ? '롤' : '박'}
                        {selectedRow.recommendedOrderAmount > 0 &&
                          ` (₩${selectedRow.recommendedOrderAmount.toLocaleString()})`}
                      </span>
                    </div>
                  )}
                  {selectedRow.snapshotQty !== null && (
                    <div className="px-3 py-2 flex justify-between gap-2 bg-amber-50/60">
                      <span className="text-amber-800 font-bold">당일 조사표 / 실시간</span>
                      <span className="font-mono font-bold text-amber-900">
                        {selectedRow.snapshotQty} / {selectedRow.liveQty}
                      </span>
                    </div>
                  )}
                </div>

                <div className="flex flex-col gap-1.5">
                  <div className="text-[12px] font-black text-slate-700 flex items-center gap-1.5">
                    <Truck className="w-3.5 h-3.5 text-sky-600" />
                    <span>미입고 발주 예정 ({selectedRow.pendingOrders.length}건)</span>
                  </div>
                  {selectedRow.pendingOrders.length === 0 ? (
                    <div className="rounded-xl bg-slate-50 border border-dashed border-slate-200 px-3 py-3 text-center text-[12px] text-slate-400">
                      현재 대기 중인 발주가 없습니다.
                    </div>
                  ) : (
                    <div className="rounded-xl border border-sky-200 bg-sky-50/50 divide-y divide-sky-100">
                      {selectedRow.pendingOrders.map((po, i) => (
                        <div
                          key={`${po.orderNo}-${i}`}
                          className="px-3 py-2 flex items-center justify-between text-[12px]"
                        >
                          <div>
                            <div className="font-mono font-bold text-slate-800">{po.orderNo}</div>
                            <div className="text-slate-500 font-mono text-[11px]">
                              예정 {po.deliveryDate || '—'} · {po.status}
                            </div>
                          </div>
                          <span className="font-mono font-black text-sky-800 tabular-nums">
                            +{po.remainBox}박
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="border-t border-slate-200 pt-3 flex flex-col gap-2.5">
                  <div className="text-[12px] font-black text-slate-700">보고서 표시 설정</div>

                  <div className="flex flex-col gap-1">
                    <span className="text-[11.5px] font-bold text-slate-500">
                      {selectedRow.shiftFieldLabel} ({asOfDate})
                    </span>
                    <div className="grid grid-cols-4 gap-1">
                      {['O', 'X', 'O(계량실)', ''].map((opt) => (
                        <button
                          key={opt || 'empty'}
                          type="button"
                          onClick={() => setEditShift(opt)}
                          className={`py-1.5 rounded-lg border text-[11.5px] font-bold cursor-pointer transition-colors ${
                            editShift === opt
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                          }`}
                        >
                          {opt || '비움'}
                        </button>
                      ))}
                    </div>
                  </div>

                  <label className="flex flex-col gap-1">
                    <span className="text-[11.5px] font-bold text-slate-500">입고주기</span>
                    <input
                      type="text"
                      value={editCycle}
                      onChange={(e) => setEditCycle(e.target.value)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-[12.5px] font-mono font-bold outline-none focus:ring-2 focus:ring-slate-400"
                    />
                  </label>

                  <label className="flex flex-col gap-1">
                    <span className="text-[11.5px] font-bold text-slate-500">비고 / 메모</span>
                    <textarea
                      rows={2}
                      value={editNote}
                      onChange={(e) => setEditNote(e.target.value)}
                      placeholder="현장 전달 메모를 입력하세요"
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-[12.5px] outline-none focus:ring-2 focus:ring-slate-400 resize-none"
                    />
                  </label>

                  <button
                    type="button"
                    onClick={() => void handleSaveDetail()}
                    disabled={savingDetail}
                    className="w-full flex items-center justify-center gap-1.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-[13px] font-bold cursor-pointer disabled:opacity-50"
                  >
                    <Save className="w-4 h-4" />
                    <span>{savingDetail ? '저장 중...' : '설정 저장'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const menuItem = getMenuItemById('pur-mat-order-day');
                      if (menuItem) openTab(menuItem);
                    }}
                    className="w-full flex items-center justify-center gap-1.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-[13px] font-bold cursor-pointer transition-colors"
                  >
                    <ExternalLink className="w-4 h-4" />
                    <span>자재발주(요일별) 바로가기</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleRemoveItem(selectedRow)}
                    className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-xl border border-rose-200 bg-rose-50/50 hover:bg-rose-100 text-rose-700 text-[12px] font-bold cursor-pointer transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>선지급 목록에서 제외</span>
                  </button>
                </div>
              </div>
            </aside>
          )}
        </div>
        </>
        )}

        {/* Add Product Modal */}
        {addOpen && (
          <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
            <div className="w-full max-w-lg bg-white rounded-2xl border border-slate-200 shadow-2xl flex flex-col max-h-[82vh] overflow-hidden">
              <div className="bg-slate-900 text-white px-5 py-3.5 flex items-center justify-between">
                <h2 className="text-[15px] font-black">선지급 관리 품목 추가</h2>
                <button
                  type="button"
                  onClick={() => {
                    setAddOpen(false);
                    setPickedProduct(null);
                  }}
                  className="p-1 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 flex flex-col gap-3 overflow-auto">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    value={searchQ}
                    onChange={(e) => setSearchQ(e.target.value)}
                    placeholder="DB 제품명, 품번, 거래처로 검색"
                    className="w-full h-9 pl-9 pr-3 rounded-xl border border-slate-300 text-[13px] font-medium outline-none focus:ring-2 focus:ring-indigo-400"
                    autoFocus
                  />
                </div>

                {!pickedProduct ? (
                  <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-60 overflow-auto">
                    {searching ? (
                      <div className="py-6 text-center text-[12.5px] text-slate-400 font-bold">
                        검색 중...
                      </div>
                    ) : searchHits.length === 0 ? (
                      <div className="py-6 text-center text-[12.5px] text-slate-400">
                        검색 결과가 없습니다.
                      </div>
                    ) : (
                      searchHits.map((hit) => (
                        <button
                          key={hit.id}
                          type="button"
                          onClick={() => {
                            setPickedProduct(hit);
                            setAddVendor(hit.partnerName || '기타');
                            setAddDisplayName(hit.name);
                            setAddCycle(hit.orderCycle || 'D-2');
                            setAddGroup(hit.unit === '롤' ? 'eprinting' : 'raw');
                          }}
                          className="w-full text-left px-3 py-2.5 hover:bg-indigo-50/70 flex items-center justify-between gap-2 cursor-pointer"
                        >
                          <div className="min-w-0">
                            <div className="text-[13.5px] font-bold text-slate-900 truncate">
                              {hit.name}
                            </div>
                            <div className="font-mono text-[11.5px] text-slate-400">
                              {hit.productCode} · {hit.partnerName || '거래처 미지정'}
                            </div>
                          </div>
                          <span className="text-[12px] font-bold text-indigo-700 shrink-0">
                            선택
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                ) : (
                  <div className="flex flex-col gap-3 border border-indigo-200 rounded-xl p-3.5 bg-indigo-50/40">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-[14px] font-black text-slate-900">
                          {pickedProduct.name}
                        </div>
                        <div className="font-mono text-[11.5px] text-slate-500">
                          {pickedProduct.productCode}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setPickedProduct(null)}
                        className="text-[12px] font-bold text-indigo-700 hover:underline cursor-pointer"
                      >
                        다시 선택
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5 text-[12.5px]">
                      <label className="flex flex-col gap-1">
                        <span className="font-bold text-slate-600">구분</span>
                        <select
                          value={addGroup}
                          onChange={(e) => setAddGroup(e.target.value as PrepaidVendorGroup)}
                          className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white font-bold"
                        >
                          <option value="raw">원재료 (박스·봉)</option>
                          <option value="eprinting">이프린팅 (롤)</option>
                        </select>
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="font-bold text-slate-600">업체명</span>
                        <input
                          type="text"
                          value={addVendor}
                          onChange={(e) => setAddVendor(e.target.value)}
                          className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white font-bold"
                        />
                      </label>
                    </div>

                    <label className="flex flex-col gap-1 text-[12.5px]">
                      <span className="font-bold text-slate-600">표시 이름</span>
                      <input
                        type="text"
                        value={addDisplayName}
                        onChange={(e) => setAddDisplayName(e.target.value)}
                        className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white font-bold"
                      />
                    </label>

                    <label className="flex flex-col gap-1 text-[12.5px]">
                      <span className="font-bold text-slate-600">입고주기</span>
                      <input
                        type="text"
                        value={addCycle}
                        onChange={(e) => setAddCycle(e.target.value)}
                        placeholder="예: D-2, 월~토, 화/목/토"
                        className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white font-mono font-bold"
                      />
                    </label>
                  </div>
                )}
              </div>

              <div className="px-5 py-3 border-t border-slate-200 flex justify-end gap-2 bg-slate-50">
                <button
                  type="button"
                  onClick={() => {
                    setAddOpen(false);
                    setPickedProduct(null);
                  }}
                  className="h-9 px-3.5 rounded-xl border border-slate-300 bg-white text-[13px] font-bold text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  취소
                </button>
                <button
                  type="button"
                  disabled={!pickedProduct || adding}
                  onClick={() => void handleAddSubmit()}
                  className="h-9 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-[13px] font-bold disabled:opacity-40 cursor-pointer"
                >
                  {adding ? '추가 중...' : '목록에 추가'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </>
  );
};

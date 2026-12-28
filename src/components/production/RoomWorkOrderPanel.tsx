'use client';

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  Printer,
  Search,
  RefreshCw,
  ChevronDown,
  ChevronRight,
  Package,
  Factory,
  Warehouse,
  CheckCircle2,
  AlertTriangle,
  Upload,
  Calendar,
  ArrowUp,
  ArrowDown,
  GripVertical,
  RotateCcw,
  Eye,
  X,
} from 'lucide-react';
import { escapeHtml } from '@/lib/sanitize';
import { kstToday } from '@/lib/kst';
import { GFS_SALES_ORDER_CHANGED_EVENT } from '@/lib/gfs/orderSyncEvent';
import type {
  RoomGroupKey,
  RoomWorkOrderResult,
  RoomTaskRow,
  WarehouseIssueRow,
} from '@/lib/production/recipeWorkOrderEngine';
import {
  buildCompactWorkOrderHtml,
  extractOpLabel,
  filterTasksForCompactShift,
  fmtCompactQty,
  fmtCompactUnit,
  formatKoreanDateWithDay,
  getShiftBatchCount,
  getShiftPalette,
  getSortedShiftIngredients,
  getTaskShiftQty,
  getUniqueRoomBadges,
  shiftDisplayLabel,
  shortProdList,
  type CompactSheetShift,
  type CompactShiftChoice,
} from '@/lib/production/compactWorkOrderPrint';

interface Props {
  workDate: string;
  onWorkDateChange?: (nextDate: string) => void;
}

const ROOM_GROUPS: Array<{ key: RoomGroupKey; label: string }> = [
  { key: '성형장', label: '성형장' },
  { key: '취반실', label: '취반실' },
  { key: '조리실', label: '조리실' },
  { key: '튀김실', label: '튀김실' },
  { key: '샐러드실', label: '샐러드실' },
  { key: '커팅실', label: '커팅실' },
  { key: '채소작업실', label: '채소작업실' },
  { key: '계량·선별실', label: '계량·선별실' },
  { key: '부자재전실', label: '부자재전실' },
  { key: '보관고', label: '보관고 불출' },
];

const GROUP_BADGE_CLASS: Record<RoomGroupKey, string> = {
  성형장: 'bg-blue-100 text-blue-800 border-blue-300',
  취반실: 'bg-amber-100 text-amber-800 border-amber-300',
  조리실: 'bg-rose-100 text-rose-800 border-rose-300',
  튀김실: 'bg-orange-100 text-orange-800 border-orange-300',
  샐러드실: 'bg-teal-100 text-teal-800 border-teal-300',
  커팅실: 'bg-emerald-100 text-emerald-800 border-emerald-300',
  채소작업실: 'bg-lime-100 text-lime-800 border-lime-300',
  '계량·선별실': 'bg-indigo-100 text-indigo-800 border-indigo-300',
  부자재전실: 'bg-purple-100 text-purple-800 border-purple-300',
  보관고: 'bg-slate-200 text-slate-800 border-slate-300',
};

const RICE_COLOR_BADGE_CLASS: Record<string, string> = {
  흰밥: 'bg-slate-100 text-slate-700 border-slate-300',
  흑미밥: 'bg-purple-100 text-purple-800 border-purple-300',
  복합: 'bg-amber-100 text-amber-800 border-amber-300',
  빨간밥: 'bg-rose-100 text-rose-800 border-rose-300',
};

const ORDER_STORAGE_PREFIX = 'gfs-room-wo-order-v1::';
const TIME_STORAGE_PREFIX = 'gfs-room-wo-time-v1::';

function fmtNum(n: number): string {
  if (!Number.isFinite(n) || n === 0) return '-';
  return Number.isInteger(n) ? n.toLocaleString() : n.toLocaleString(undefined, { maximumFractionDigits: 3 });
}

function getCondensedStyle(text: string): React.CSSProperties {
  const len = (text || '').length;
  if (len <= 13) return { whiteSpace: 'nowrap' };
  if (len <= 16) return { whiteSpace: 'nowrap', letterSpacing: '-0.05em', transform: 'scaleX(0.92)', transformOrigin: 'left center', display: 'inline-block' };
  if (len <= 20) return { whiteSpace: 'nowrap', letterSpacing: '-0.06em', transform: 'scaleX(0.84)', transformOrigin: 'left center', display: 'inline-block' };
  return { whiteSpace: 'nowrap', letterSpacing: '-0.07em', transform: 'scaleX(0.75)', transformOrigin: 'left center', display: 'inline-block' };
}

export function RoomWorkOrderPanel({ workDate, onWorkDateChange }: Props) {
  const [data, setData] = useState<RoomWorkOrderResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [uploading, setUploading] = useState(false);
  const [uploadNotice, setUploadNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const tableScrollRef = useRef<HTMLDivElement>(null);

  const [shiftFilter, setShiftFilter] = useState<'전체' | '2편' | '1편'>('전체');
  const [selectedGroup, setSelectedGroup] = useState<RoomGroupKey>('성형장');
  const [selectedGyeKey, setSelectedGyeKey] = useState<string>('ALL');
  const [selectedWhKey, setSelectedWhKey] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (tableScrollRef.current) {
      tableScrollRef.current.scrollTop = 0;
    }
  }, [selectedGroup, selectedGyeKey, selectedWhKey, shiftFilter, workDate]);

  // 작업자 수동 순서 & 수기 시간 메모 (일자별 localStorage 영구 저장)
  const [customOrderIds, setCustomOrderIds] = useState<string[]>([]);
  const [manualTimeMap, setManualTimeMap] = useState<Record<string, string>>({});
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [dragTaskKey, setDragTaskKey] = useState<string | null>(null);
  const [dragOverTaskKey, setDragOverTaskKey] = useState<string | null>(null);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [printLayout, setPrintLayout] = useState<'compact' | 'classic'>('compact');
  const [compactShiftChoice, setCompactShiftChoice] = useState<CompactShiftChoice>('BOTH_SPLIT');

  const openPreview = useCallback(() => {
    setCompactShiftChoice(shiftFilter === '2편' ? '2편' : shiftFilter === '1편' ? '1편' : 'BOTH_SPLIT');
    setIsPreviewOpen(true);
  }, [shiftFilter]);

  useEffect(() => {
    if (!isPreviewOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsPreviewOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isPreviewOpen]);

  const isGimbapSyncScope =
    selectedGroup === '성형장' &&
    (selectedGyeKey.startsWith('5::') || selectedGyeKey.startsWith('6::'));

  const getTaskOrderKey = useCallback(
    (t: RoomTaskRow) => {
      if (isGimbapSyncScope) {
        return (t.usedInProducts[0]?.productName || t.name.replace(/\(성형\)$/, '')).trim();
      }
      return t.id;
    },
    [isGimbapSyncScope]
  );

  const orderScopeKey = isGimbapSyncScope
    ? `${workDate}::GIMBAP_SYNC`
    : `${workDate}::${selectedGroup}::${selectedGyeKey}`;

  useEffect(() => {
    try {
      const savedOrder = localStorage.getItem(ORDER_STORAGE_PREFIX + orderScopeKey);
      setCustomOrderIds(savedOrder ? JSON.parse(savedOrder) : []);
    } catch {
      setCustomOrderIds([]);
    }
  }, [orderScopeKey]);

  useEffect(() => {
    try {
      const savedTimes = localStorage.getItem(TIME_STORAGE_PREFIX + workDate);
      setManualTimeMap(savedTimes ? JSON.parse(savedTimes) : {});
    } catch {
      setManualTimeMap({});
    }
  }, [workDate]);

  const persistCustomOrder = useCallback(
    (ids: string[]) => {
      setCustomOrderIds(ids);
      try {
        if (ids.length === 0) {
          localStorage.removeItem(ORDER_STORAGE_PREFIX + orderScopeKey);
        } else {
          localStorage.setItem(ORDER_STORAGE_PREFIX + orderScopeKey, JSON.stringify(ids));
        }
      } catch {
        // ignore storage quota errors
      }
    },
    [orderScopeKey]
  );

  const updateManualTime = useCallback(
    (taskId: string, value: string) => {
      setManualTimeMap((prev) => {
        const next = { ...prev, [taskId]: value };
        try {
          localStorage.setItem(TIME_STORAGE_PREFIX + workDate, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
    },
    [workDate]
  );

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ date: workDate, shift: shiftFilter });
      const res = await fetch(`/api/production/room-work-order?${qs.toString()}`);
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || '실별 작업지시서를 불러오지 못했습니다.');
      }
      setData(json.data);
    } catch (e: any) {
      setError(e?.message || '데이터 로드 오류');
    } finally {
      setLoading(false);
    }
  }, [workDate, shiftFilter]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  useEffect(() => {
    const onChanged = () => fetchData();
    window.addEventListener(GFS_SALES_ORDER_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(GFS_SALES_ORDER_CHANGED_EVENT, onChanged);
  }, [fetchData]);

  useEffect(() => {
    setSelectedGyeKey('ALL');
    setSelectedWhKey('ALL');
  }, [selectedGroup]);

  const handleRecipeUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setUploading(true);
    setUploadNotice(null);
    try {
      const fd = new FormData();
      for (let i = 0; i < files.length; i++) {
        fd.append('files', files[i]);
      }
      const res = await fetch('/api/production/recipe-master/upload', {
        method: 'POST',
        body: fd,
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || '레시피 업로드 실패');
      }
      const { added, updated, totalRecipeCount, errors } = json.data;
      const errSuffix = errors?.length ? ` (실패 ${errors.length}건)` : '';
      setUploadNotice({
        type: 'ok',
        text: `레시피 반영 완료: 신규 ${added.length}건 · 갱신 ${updated.length}건 (총 ${totalRecipeCount}종)${errSuffix}`,
      });
      await fetchData();
    } catch (err: any) {
      setUploadNotice({
        type: 'err',
        text: err?.message || '레시피 파일 업로드 중 오류가 발생했습니다.',
      });
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const isWarehouseMode = selectedGroup === '보관고';

  const visibleRoomSummaries = useMemo(() => {
    if (!data) return [];
    return data.roomSummaries.filter((r) => r.roomGroup === selectedGroup);
  }, [data, selectedGroup]);

  const warehouseList = useMemo(() => {
    if (!data) return [];
    const map = new Map<string, { code: string; name: string; count: number }>();
    for (const w of data.warehouseIssues) {
      const k = `${w.warehouseCode}::${w.warehouseName}`;
      const cur = map.get(k) || { code: w.warehouseCode, name: w.warehouseName, count: 0 };
      cur.count++;
      map.set(k, cur);
    }
    return Array.from(map.entries())
      .map(([key, v]) => ({ key, ...v }))
      .sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  }, [data]);

  const isGlobalSearch = search.trim().length > 0 && !isWarehouseMode;

  const filteredTasks = useMemo<RoomTaskRow[]>(() => {
    if (!data || isWarehouseMode) return [];
    const q = search.trim().toLowerCase();
    const base = data.roomTasks.filter((t) => {
      if (!q) {
        if (t.roomGroup !== selectedGroup) return false;
        if (selectedGyeKey !== 'ALL' && `${t.gyeCode}::${t.gyeName}` !== selectedGyeKey) return false;
        return true;
      }
      return (
        t.name.toLowerCase().includes(q) ||
        t.gyeName.toLowerCase().includes(q) ||
        t.code.toLowerCase().includes(q) ||
        t.usedInProducts.some((u) => u.productName.toLowerCase().includes(q)) ||
        t.ingredients.some((i) => i.name.toLowerCase().includes(q))
      );
    });

    if (customOrderIds.length === 0) return base;
    const rankMap = new Map<string, number>();
    customOrderIds.forEach((id, idx) => rankMap.set(id, idx));
    return [...base].sort((a, b) => {
      const ka = getTaskOrderKey(a);
      const kb = getTaskOrderKey(b);
      const ra = rankMap.has(ka) ? rankMap.get(ka)! : 999999;
      const rb = rankMap.has(kb) ? rankMap.get(kb)! : 999999;
      if (ra !== rb) return ra - rb;
      return 0;
    });
  }, [data, isWarehouseMode, selectedGroup, selectedGyeKey, search, customOrderIds, getTaskOrderKey]);

  const filteredWarehouseIssues = useMemo<WarehouseIssueRow[]>(() => {
    if (!data || !isWarehouseMode) return [];
    const q = search.trim().toLowerCase();
    return data.warehouseIssues.filter((w) => {
      if (selectedWhKey !== 'ALL' && `${w.warehouseCode}::${w.warehouseName}` !== selectedWhKey) return false;
      if (!q) return true;
      return (
        w.name.toLowerCase().includes(q) ||
        w.warehouseName.toLowerCase().includes(q) ||
        w.targetGyeName.toLowerCase().includes(q) ||
        w.usedInTasks.some((u) => u.toLowerCase().includes(q))
      );
    });
  }, [data, isWarehouseMode, selectedWhKey, search]);

  const moveTask = (fromIdx: number, toIdx: number) => {
    if (toIdx < 0 || toIdx >= filteredTasks.length || fromIdx === toIdx) return;
    const ids = filteredTasks.map((t) => getTaskOrderKey(t));
    const [moved] = ids.splice(fromIdx, 1);
    ids.splice(toIdx, 0, moved);
    persistCustomOrder(ids);
  };

  const moveTaskByKey = (fromKey: string, toKey: string) => {
    if (!fromKey || !toKey || fromKey === toKey) return;
    const ids = filteredTasks.map((t) => getTaskOrderKey(t));
    const fromIdx = ids.indexOf(fromKey);
    const toIdx = ids.indexOf(toKey);
    if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return;
    const [moved] = ids.splice(fromIdx, 1);
    ids.splice(toIdx, 0, moved);
    persistCustomOrder(ids);
  };

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleExpandAll = () => {
    if (expandedIds.size > 0) {
      setExpandedIds(new Set());
    } else {
      setExpandedIds(new Set(filteredTasks.map((t) => t.id)));
    }
  };

  const handlePrint = (overrideSheets?: CompactSheetShift[]) => {
    if (!data) return;
    const isSingleRoom = !isWarehouseMode && !isGlobalSearch && selectedGyeKey !== 'ALL';
    const isSingleWh = isWarehouseMode && selectedWhKey !== 'ALL';

    if (!isWarehouseMode && (printLayout === 'compact' || overrideSheets)) {
      const roomTitle = isGlobalSearch
        ? `전체검색 "${search.trim()}"`
        : isSingleRoom
          ? selectedGyeKey.split('::')[1]
          : selectedGroup;
      const sheets: CompactSheetShift[] =
        overrideSheets ??
        (compactShiftChoice === 'BOTH_SPLIT'
          ? ['2편', '1편']
          : compactShiftChoice === 'ALL'
            ? ['전체']
            : [compactShiftChoice]);
      const startHint = isSingleRoom && selectedGyeKey.startsWith('5::')
        ? '김밥포장 개시 09:50 (+20분)'
        : selectedGroup === '성형장'
          ? '성형장 개시 09:30'
          : undefined;
      const html = buildCompactWorkOrderHtml({
        roomTitle,
        workDate: data.workDate,
        orderSourceDate: data.orderSourceDate,
        shift2Ea: data.summary.shift2Ea,
        shift1Ea: data.summary.shift1Ea,
        totalOrderEa: data.summary.totalOrderEa,
        tasks: filteredTasks,
        sheets,
        manualTimeMap,
        isSingleRoom,
        startHint,
      });
      const win = window.open('', '_blank', 'width=900,height=1100');
      if (win) {
        win.document.open();
        win.document.write(html);
        win.document.close();
      }
      return;
    }

    const titleSuffix = isWarehouseMode
      ? isSingleWh
        ? `${selectedWhKey.split('::')[1]} 불출지시서`
        : '보관고별 원재료 불출지시서'
      : isGlobalSearch
        ? `전체 실 검색 결과 ("${search.trim()}")`
        : isSingleRoom
          ? `${selectedGyeKey.split('::')[1]} 작업지시서`
          : `${selectedGroup} 작업지시서`;

    const hasAnyIngredients = filteredTasks.some((t) => t.ingredients.length > 0);

    const bodyHtml = isWarehouseMode
      ? `<table>
          <thead>
            <tr>
              <th class="col-seq">순번</th>
              <th class="col-room">${isSingleWh ? '불출 대상 실' : '보관고 → 대상 실'}</th>
              <th class="col-item">원재료명 / 불출시각</th>
              <th class="col-qty">불출수량</th>
              <th class="col-done">완료 / 비고</th>
            </tr>
          </thead>
          <tbody>
            ${filteredWarehouseIssues
              .map(
                (w, i) => `<tr>
                  <td class="seq">${i + 1}</td>
                  <td class="room-cell">
                    ${isSingleWh ? '' : `<div class="from-wh">${escapeHtml(w.warehouseName)}</div>`}
                    <div>${escapeHtml(w.targetGyeName)}</div>
                  </td>
                  <td class="item-cell">
                    <div class="item-name">${escapeHtml(w.name)}</div>
                    <div class="time-grid">
                      <div class="time-row"><span class="time-lbl">불출</span><span class="time-val">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;:&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</span></div>
                    </div>
                  </td>
                  <td class="qty-total">
                    <div>${fmtNum(w.totalQty)} <span class="unit">${escapeHtml(w.unit)}</span></div>
                    <div class="shift-sub">2편 ${fmtNum(w.shift2Qty)} / 1편 ${fmtNum(w.shift1Qty)}</div>
                  </td>
                  <td class="done-cell">
                    <div class="check-line">□ 완료</div>
                    <div class="memo-space"></div>
                  </td>
                </tr>`
              )
              .join('')}
          </tbody>
        </table>`
      : `<table>
          <thead>
            <tr>
              <th class="col-seq">순번</th>
              <th class="col-item">작업 품목 / 작업시간</th>
              <th class="col-qty">지시수량</th>
              ${hasAnyIngredients ? '<th class="col-ing">투입재료 (배합)</th>' : ''}
              <th class="col-done">완료 / 비고</th>
            </tr>
          </thead>
          <tbody>
            ${filteredTasks
              .map((t, i) => {
                const manualNote = (manualTimeMap[t.id] || '').trim();
                const isFirstForming = t.roomGroup === '성형장' && i === 0;
                const startTimeStr = t.gyeCode === '5' ? '09:50' : '09:30';
                const timeLineHtml = manualNote
                  ? `<div class="time-box time-filled">시간 : ${escapeHtml(manualNote)}</div>`
                  : `<div class="time-grid">
                      <div class="time-row"><span class="time-lbl">시작</span><span class="time-val">${isFirstForming ? `<b>${startTimeStr}</b>` : '&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;:&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;'}</span></div>
                      <div class="time-row"><span class="time-lbl">종료</span><span class="time-val">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;:&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</span></div>
                    </div>`;
                return `<tr>
                  <td class="seq">${i + 1}</td>
                  <td class="item-cell">
                    ${isSingleRoom ? '' : `<div class="room-tag">${escapeHtml(t.gyeName)}</div>`}
                    <div class="item-name">
                      ${escapeHtml(t.name)}
                      ${t.riceColorBadge ? `<span class="badge">${escapeHtml(t.riceColorBadge)}</span>` : ''}
                    </div>
                    ${t.batchCount ? `<div class="batch-line">★ ${t.baseQty}${escapeHtml(t.unit)} × ${t.batchCount}배치</div>` : ''}
                    ${
                      t.usedInProducts.length > 0 && t.category !== '완성품'
                        ? `<div class="sub-line">${escapeHtml(t.usedInProducts.slice(0, 2).map((u) => u.productName).join(', '))}${t.usedInProducts.length > 2 ? ` 외 ${t.usedInProducts.length - 2}종` : ''}</div>`
                        : ''
                    }
                    ${timeLineHtml}
                  </td>
                  <td class="qty-total">
                    <div>${fmtNum(t.totalQty)} <span class="unit">${escapeHtml(t.unit)}</span></div>
                    <div class="shift-sub">2편 ${fmtNum(t.shift2Qty)}</div>
                    <div class="shift-sub">1편 ${fmtNum(t.shift1Qty)}</div>
                  </td>
                  ${
                    hasAnyIngredients
                      ? `<td class="ing-cell">
                    ${
                      t.ingredients.length > 0
                        ? t.ingredients
                            .map(
                              (ing) =>
                                `<div class="ing-row">
                                  <div class="ing-left">
                                    <div class="ing-name">${escapeHtml(ing.name)}</div>
                                    <div class="from">└ ${escapeHtml(ing.fromGyeName)}</div>
                                  </div>
                                  <div class="ing-qty"><b>${fmtNum(ing.qty)}</b> <span class="ing-unit">${escapeHtml(ing.unit)}</span></div>
                                </div>`
                            )
                            .join('')
                        : '<span class="muted">-</span>'
                    }
                  </td>`
                      : ''
                  }
                  <td class="done-cell">
                    <div class="check-line">□ 완료</div>
                    <div class="memo-space"></div>
                  </td>
                </tr>`;
              })
              .join('')}
          </tbody>
        </table>`;

    const html = `<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(titleSuffix)} (${escapeHtml(data.workDate)})</title>
  <style>
    @page { size: A4 portrait; margin: 9mm 7mm; }
    * { box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif;
      color: #000000;
      font-size: 14.5px;
      margin: 0;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      border-bottom: 3px solid #000000;
      padding-bottom: 8px;
      margin-bottom: 10px;
      gap: 10px;
    }
    h1 { margin: 0 0 4px 0; font-size: 22px; font-weight: 900; letter-spacing: -0.3px; }
    .meta { font-size: 13px; font-weight: 700; color: #111827; line-height: 1.45; }
    .header-right { display: flex; align-items: stretch; gap: 6px; shrink: 0; }
    .start-pill { text-align: center; font-size: 12.5px; font-weight: 900; color: #000000; border: 2px solid #000000; padding: 4px 7px; border-radius: 5px; white-space: nowrap; display: flex; flex-direction: column; justify-content: center; }
    .sign-table { border-collapse: collapse; width: auto; }
    .sign-table th { border: 1.5px solid #000000; background: #e2e8f0; font-size: 12px; font-weight: 900; padding: 2px 10px; width: 64px; }
    .sign-table td { border: 1.5px solid #000000; height: 42px; width: 64px; background: #ffffff; }
    table.main-table { width: 100%; border-collapse: collapse; table-layout: auto; }
    thead { display: table-header-group; }
    .main-table th, .main-table td { border: 1.5px solid #1e293b; padding: 8px 6px; vertical-align: middle; text-align: center; word-break: keep-all; overflow-wrap: break-word; }
    .main-table th { background: #e2e8f0; font-size: 14px; font-weight: 900; color: #000000; white-space: nowrap; }
    .col-seq { width: 32px; max-width: 34px; padding-left: 2px !important; padding-right: 2px !important; white-space: nowrap; }
    .col-qty { width: 1%; min-width: 76px; white-space: nowrap; }
    .col-ing { min-width: 235px; }
    .col-done { width: 1%; min-width: 76px; white-space: nowrap; }
    .main-table tbody tr:nth-child(even) { background: #f8fafc; }
    .main-table tr { page-break-inside: avoid; break-inside: avoid; }
    .seq { font-size: 16px; font-weight: 900; color: #000000; white-space: nowrap; padding-left: 2px !important; padding-right: 2px !important; width: 32px; }
    .room-cell { font-size: 14px; font-weight: 800; color: #000000; line-height: 1.35; }
    .from-wh { font-size: 12px; font-weight: 700; color: #334155; margin-bottom: 2px; }
    .room-tag { display: inline-block; font-size: 12px; font-weight: 800; background: #e2e8f0; color: #000000; padding: 1px 6px; border-radius: 3px; margin-bottom: 3px; }
    .item-cell { text-align: center; }
    .item-name { font-size: 16.5px; font-weight: 900; color: #000000; line-height: 1.35; }
    .badge { display: inline-block; margin-left: 4px; font-size: 12px; font-weight: 800; padding: 1px 5px; border: 1.5px solid #000000; border-radius: 4px; background: #ffffff; }
    .batch-line { margin-top: 3px; font-size: 13px; font-weight: 800; color: #000000; }
    .sub-line { margin-top: 3px; font-size: 12px; font-weight: 600; color: #334155; }
    .time-box {
      margin-top: 7px;
      padding: 5px 10px;
      border: 1.5px solid #000000;
      border-radius: 5px;
      background: #ffffff;
      font-size: 14px;
      font-weight: 900;
      color: #000000;
      display: inline-block;
    }
    .time-grid {
      margin-top: 8px;
      width: 100%;
      border: 1.5px solid #334155;
      border-radius: 5px;
      background: #ffffff;
      overflow: hidden;
    }
    .time-row {
      display: flex;
      align-items: center;
      min-height: 30px;
      border-bottom: 1px dashed #64748b;
    }
    .time-row:last-child { border-bottom: none; }
    .time-lbl {
      width: 44px;
      flex-shrink: 0;
      background: #f1f5f9;
      border-right: 1px solid #94a3b8;
      font-size: 13.5px;
      font-weight: 900;
      color: #000000;
      text-align: center;
      line-height: 30px;
    }
    .time-val {
      flex: 1;
      font-size: 15px;
      font-weight: 800;
      color: #111827;
      text-align: center;
      padding: 2px 6px;
      letter-spacing: 0.04em;
    }
    .qty-total { font-size: 17px; font-weight: 900; font-variant-numeric: tabular-nums; color: #000000; line-height: 1.3; white-space: nowrap; }
    .unit { font-size: 13px; font-weight: 800; color: #111827; }
    .shift-sub { font-size: 12.5px; font-weight: 700; color: #1f2937; margin-top: 2px; white-space: nowrap; }
    .ing-cell { text-align: left; font-size: 13px; line-height: 1.35; color: #000000; padding: 6px 8px; }
    .ing-row { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; padding: 4px 0; border-bottom: 1px dashed #94a3b8; }
    .ing-row:first-child { padding-top: 0; }
    .ing-row:last-child { padding-bottom: 0; border-bottom: none; }
    .ing-left { min-width: 0; flex: 1; overflow: hidden; }
    .ing-name { font-size: 13.5px; font-weight: 800; color: #000000; white-space: nowrap; display: inline-block; transform-origin: left center; letter-spacing: -0.04em; }
    .ing-qty { white-space: nowrap; text-align: right; font-variant-numeric: tabular-nums; }
    .ing-qty b { font-size: 14.5px; font-weight: 900; color: #000000; }
    .ing-unit { font-size: 12px; font-weight: 700; color: #1e293b; }
    .from { font-size: 11.5px; font-weight: 600; color: #334155; margin-top: 1px; }
    .done-cell { vertical-align: top; text-align: center; padding-top: 8px; }
    .check-line { font-size: 14px; font-weight: 900; color: #000000; white-space: nowrap; }
    .memo-space { min-height: 36px; min-width: 66px; }
    .muted { color: #64748b; }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <h1>${escapeHtml(titleSuffix)}</h1>
      <div class="meta">작업일: ${escapeHtml(data.workDate)} | 편: ${escapeHtml(shiftFilter)}<br/>총 수주: ${data.summary.totalOrderEa.toLocaleString()}개 (2편 ${data.summary.shift2Ea.toLocaleString()} / 1편 ${data.summary.shift1Ea.toLocaleString()})</div>
    </div>
    <div class="header-right">
      <div class="start-pill">${selectedGyeKey.startsWith('5::') ? '김밥포장 개시<br/>09:50 (+20분)' : '성형장 개시<br/>09:30'}</div>
      <table class="sign-table">
        <tr><th>담당자</th><th>확인</th></tr>
        <tr><td></td><td></td></tr>
      </table>
    </div>
  </div>
  ${bodyHtml.replace('<table>', '<table class="main-table">')}
  <script>
    window.onload = function(){
      document.querySelectorAll('.ing-name').forEach(function(el){
        var parent = el.parentElement;
        if (!parent) return;
        var avail = parent.clientWidth;
        var sw = el.scrollWidth;
        if (avail > 0 && sw > avail) {
          var ratio = Math.max(0.65, (avail / sw) * 0.98);
          el.style.transform = 'scaleX(' + ratio.toFixed(3) + ')';
        }
      });
      window.print();
    };
  </script>
</body>
</html>`;

    const win = window.open('', '_blank', 'width=900,height=1100');
    if (win) {
      win.document.open();
      win.document.write(html);
      win.document.close();
    }
  };

  return (
    <div className="flex flex-col h-full min-h-0 gap-2.5">
      {/* 상단 요약 & 컨트롤 바 */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 shadow-2xs flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1.5 text-slate-900 font-extrabold text-[15px]">
            <Factory size={17} className="text-teal-600" />
            <span>실별 작업지시서</span>
          </div>

          {onWorkDateChange && (
            <div className="flex items-center gap-1 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1">
              <Calendar size={13} className="text-slate-500" />
              <input
                type="date"
                value={workDate}
                onChange={(e) => onWorkDateChange(e.target.value)}
                className="bg-transparent text-[12.5px] font-bold text-slate-800 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => onWorkDateChange(kstToday())}
                className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                오늘
              </button>
            </div>
          )}

          {data && (
            <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
              <span className="px-2 py-0.5 rounded-full bg-teal-50 text-teal-800 border border-teal-200 font-semibold flex items-center gap-1">
                <CheckCircle2 size={12} />
                매칭 {data.summary.matchedProductCount}/{data.summary.orderedProductCount}종 (정본 {data.summary.recipeMasterCount}종)
              </span>
              <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-semibold">
                총 {data.summary.totalOrderEa.toLocaleString()}개 (2편 {data.summary.shift2Ea.toLocaleString()} · 1편 {data.summary.shift1Ea.toLocaleString()})
              </span>
              <span className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-800 border border-blue-200 font-semibold">
                {data.summary.roomCount}개 작업실 · {data.summary.taskCount}건 작업
              </span>
              <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-900 border border-amber-300 font-bold">
                성형장 개시 09:30
              </span>
              {data.isFallbackDate && (
                <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-semibold">
                  직전 수주({data.orderSourceDate}) 기준
                </span>
              )}
              {data.summary.unmatchedProducts.length > 0 && (
                <span
                  title={data.summary.unmatchedProducts.map((u) => `${u.productName}(${u.eaQty})`).join(', ')}
                  className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 font-semibold flex items-center gap-1"
                >
                  <AlertTriangle size={12} />
                  미매칭 {data.summary.unmatchedProducts.length}건
                </span>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* 편 필터 */}
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[12px]">
            {(['전체', '2편', '1편'] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setShiftFilter(s)}
                className={`px-2.5 py-1 rounded-md font-semibold transition cursor-pointer ${
                  shiftFilter === s ? 'bg-slate-900 text-white shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {s === '전체' ? '전체' : s === '2편' ? '2편(오전)' : '1편(오후)'}
              </button>
            ))}
          </div>

          {/* 검색 */}
          <div className="relative">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="품목·작업실·재료 검색"
              className="pl-7 pr-2.5 py-1.5 text-[12.5px] border border-slate-200 rounded-lg w-44 focus:outline-none focus:border-teal-500"
            />
          </div>

          {/* 신제품 레시피 .xls 추가 업로드 */}
          <input
            ref={fileInputRef}
            type="file"
            accept=".xls,.xlsx"
            multiple
            onChange={handleRecipeUpload}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            className="px-2.5 py-1.5 text-[12px] font-bold rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-800 hover:bg-indigo-100 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            title="신제품 또는 변경된 레시피 마스터(.xls/.xlsx) 파일을 업로드해 즉시 반영합니다"
          >
            <Upload size={13} />
            <span>{uploading ? '업로드 중...' : '레시피 .xls 추가'}</span>
          </button>

          {!isWarehouseMode && customOrderIds.length > 0 && (
            <button
              type="button"
              onClick={() => persistCustomOrder([])}
              className="px-2.5 py-1.5 text-[12px] font-semibold rounded-lg border border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100 flex items-center gap-1 cursor-pointer"
              title="작업자가 변경한 순서를 기본 정렬로 되돌립니다"
            >
              <RotateCcw size={12} />
              <span>순서 초기화</span>
            </button>
          )}

          {!isWarehouseMode && (
            <button
              type="button"
              onClick={toggleExpandAll}
              className="px-2.5 py-1.5 text-[12px] font-semibold rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              {expandedIds.size > 0 ? '배합 전체접기' : '배합 전체펼치기'}
            </button>
          )}

          <button
            type="button"
            onClick={fetchData}
            disabled={loading}
            className="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 cursor-pointer"
            title="새로고침"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          </button>

          <button
            type="button"
            onClick={openPreview}
            disabled={!data}
            className="px-3 py-1.5 rounded-lg bg-teal-600 text-white text-[12.5px] font-bold flex items-center gap-1.5 hover:bg-teal-700 cursor-pointer disabled:opacity-50 shadow-2xs"
          >
            <Eye size={14} />
            <span>A4 미리보기 · 인쇄</span>
          </button>
        </div>
      </div>

      {/* 업로드 결과 알림 배너 */}
      {uploadNotice && (
        <div
          className={`px-3 py-2 rounded-lg text-[12.5px] font-semibold flex items-center justify-between border ${
            uploadNotice.type === 'ok'
              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
              : 'bg-rose-50 text-rose-800 border-rose-200'
          }`}
        >
          <span>{uploadNotice.text}</span>
          <button
            type="button"
            onClick={() => setUploadNotice(null)}
            className="text-xs underline opacity-75 hover:opacity-100 cursor-pointer"
          >
            닫기
          </button>
        </div>
      )}

      {/* 실 그룹 필터 탭 */}
      <div className="flex flex-wrap items-center gap-1.5">
        {ROOM_GROUPS.map((g) => {
          const active = selectedGroup === g.key && !isGlobalSearch;
          const count = !data
            ? 0
            : g.key === '보관고'
              ? data.warehouseIssues.length
              : data.roomTasks.filter((t) => t.roomGroup === g.key).length;
          return (
            <button
              key={g.key}
              type="button"
              onClick={() => {
                if (search) setSearch('');
                setSelectedGroup(g.key);
              }}
              className={`px-3 py-1.5 rounded-lg text-[12.5px] font-bold border transition cursor-pointer flex items-center gap-1.5 ${
                active
                  ? g.key === '보관고'
                    ? 'bg-slate-800 text-white border-slate-800'
                    : 'bg-teal-600 text-white border-teal-600 shadow-2xs'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {g.key === '보관고' ? <Warehouse size={13} /> : <Package size={13} />}
              <span>{g.label}</span>
              <span
                className={`text-[11px] px-1.5 py-0.2 rounded-full ${
                  active ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
                }`}
              >
                {count}
              </span>
            </button>
          );
        })}

        {isGlobalSearch ? (
          <span className="ml-auto text-[11.5px] font-bold text-teal-800 bg-teal-50 border border-teal-200 px-2.5 py-1 rounded-lg">
            전체 실 통합 검색 결과: {filteredTasks.length}건
          </span>
        ) : !isWarehouseMode ? (
          <span className="ml-auto text-[11.5px] font-semibold text-slate-600 bg-slate-100 border border-slate-200 px-2.5 py-1 rounded-lg">
            드래그 또는 ↑↓ 버튼으로 작업순서 자유 변경 가능
          </span>
        ) : null}
      </div>

      {/* 세부 계명칭(실 / 보관고) 선택 칩 */}
      {data && (
        <div className="flex flex-wrap items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg p-2.5 max-h-28 overflow-y-auto">
          {!isWarehouseMode ? (
            <>
              <button
                type="button"
                onClick={() => setSelectedGyeKey('ALL')}
                className={`px-3 py-1.5 rounded-md text-[13.5px] font-bold cursor-pointer ${
                  selectedGyeKey === 'ALL'
                    ? 'bg-slate-900 text-white'
                    : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
                }`}
              >
                전체 ({filteredTasks.length})
              </button>
              {visibleRoomSummaries.map((r) => {
                const k = `${r.gyeCode}::${r.gyeName}`;
                const active = selectedGyeKey === k;
                return (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setSelectedGyeKey(k)}
                    className={`px-3 py-1.5 rounded-md text-[13.5px] font-bold cursor-pointer border transition ${
                      active
                        ? 'bg-teal-700 text-white border-teal-700'
                        : 'bg-white text-slate-700 border-slate-200 hover:border-teal-400'
                    }`}
                  >
                    <span className="opacity-70 mr-1">{r.gyeCode}</span>
                    {r.gyeName}
                    <span className={`ml-1 text-[12px] ${active ? 'text-teal-100' : 'text-slate-400'}`}>
                      ({r.taskCount})
                    </span>
                  </button>
                );
              })}
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setSelectedWhKey('ALL')}
                className={`px-3 py-1.5 rounded-md text-[13.5px] font-bold cursor-pointer ${
                  selectedWhKey === 'ALL'
                    ? 'bg-slate-900 text-white'
                    : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
                }`}
              >
                전체 보관고 ({data.warehouseIssues.length})
              </button>
              {warehouseList.map((w) => {
                const active = selectedWhKey === w.key;
                return (
                  <button
                    key={w.key}
                    type="button"
                    onClick={() => setSelectedWhKey(w.key)}
                    className={`px-3 py-1.5 rounded-md text-[13.5px] font-bold cursor-pointer border transition ${
                      active
                        ? 'bg-slate-800 text-white border-slate-800'
                        : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
                    }`}
                  >
                    <span className="opacity-70 mr-1">{w.code}</span>
                    {w.name}
                    <span className={`ml-1 text-[12px] ${active ? 'text-slate-300' : 'text-slate-400'}`}>
                      ({w.count})
                    </span>
                  </button>
                );
              })}
            </>
          )}
        </div>
      )}

      {/* 메인 테이블 */}
      <div ref={tableScrollRef} className="flex-1 min-h-0 bg-white border border-slate-200 rounded-xl overflow-auto shadow-2xs">
        {loading && !data ? (
          <div className="p-10 text-center text-slate-500 text-[15px]">실별 작업지시서를 계산하는 중입니다...</div>
        ) : error ? (
          <div className="p-10 text-center text-rose-600 text-[15px] font-semibold">{error}</div>
        ) : !isWarehouseMode ? (
          <table className="w-full text-[14.5px] border-collapse">
            <thead className="sticky top-0 bg-slate-100 border-b border-slate-300 z-10 text-slate-800 text-[14px]">
              <tr>
                <th className="py-3 px-2 text-center w-24">작업순서</th>
                <th className="py-3 px-1 text-center w-8"></th>
                <th className="py-3 px-3 text-left w-44">작업실</th>
                <th className="py-3 px-3 text-left">작업 품목 (반제품 / 완성품)</th>
                <th className="py-3 px-3 text-right w-24">2편</th>
                <th className="py-3 px-3 text-right w-24">1편</th>
                <th className="py-3 px-3 text-right w-32">지시수량</th>
                <th className="py-3 px-3 text-center w-44">작업시간 (수기)</th>
                <th className="py-3 px-3 text-left w-56">사용 완제품</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredTasks.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-12 text-center text-slate-400 text-[15px]">
                    표시할 작업지시 항목이 없습니다.
                  </td>
                </tr>
              ) : (
                filteredTasks.map((t, idx) => {
                  const isOpen = expandedIds.has(t.id);
                  const isDragOver = dragOverIndex === idx && dragIndex !== null && dragIndex !== idx;
                  return (
                    <React.Fragment key={t.id}>
                      <tr
                        draggable
                        onDragStart={() => setDragIndex(idx)}
                        onDragOver={(e) => {
                          e.preventDefault();
                          if (dragOverIndex !== idx) setDragOverIndex(idx);
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          if (dragIndex !== null && dragIndex !== idx) {
                            moveTask(dragIndex, idx);
                          }
                          setDragIndex(null);
                          setDragOverIndex(null);
                        }}
                        onDragEnd={() => {
                          setDragIndex(null);
                          setDragOverIndex(null);
                        }}
                        onClick={() => t.ingredients.length > 0 && toggleExpand(t.id)}
                        className={`hover:bg-teal-50/40 transition ${t.ingredients.length > 0 ? 'cursor-pointer' : ''} ${
                          isOpen ? 'bg-teal-50/50' : ''
                        } ${isDragOver ? 'border-t-2 border-t-teal-600 bg-teal-50/70' : ''}`}
                      >
                        <td
                          className="py-3 px-1.5 text-center"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center gap-1">
                            <span
                              className="text-slate-400 hover:text-slate-600 cursor-grab active:cursor-grabbing"
                              title="드래그하여 순서 변경"
                            >
                              <GripVertical size={15} />
                            </span>
                            <span className="w-7 text-center font-black text-slate-900 tabular-nums text-[15.5px]">
                              {idx + 1}
                            </span>
                            <div className="inline-flex flex-col gap-0.5">
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() => moveTask(idx, idx - 1)}
                                className="p-0.5 rounded hover:bg-slate-200 text-slate-600 hover:text-slate-900 disabled:opacity-25 cursor-pointer"
                                title="위로 이동"
                              >
                                <ArrowUp size={13} />
                              </button>
                              <button
                                type="button"
                                disabled={idx === filteredTasks.length - 1}
                                onClick={() => moveTask(idx, idx + 1)}
                                className="p-0.5 rounded hover:bg-slate-200 text-slate-600 hover:text-slate-900 disabled:opacity-25 cursor-pointer"
                                title="아래로 이동"
                              >
                                <ArrowDown size={13} />
                              </button>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-1 text-center text-slate-400">
                          {t.ingredients.length > 0 ? (
                            isOpen ? <ChevronDown size={17} className="text-teal-600" /> : <ChevronRight size={17} />
                          ) : null}
                        </td>
                        <td className="py-3 px-3">
                          <div className="font-bold text-slate-900 text-[14.5px]">{t.gyeName}</div>
                          <span
                            className={`inline-block mt-1 px-2 py-0.5 text-[12px] font-bold rounded border ${GROUP_BADGE_CLASS[t.roomGroup]}`}
                          >
                            {t.gyeCode ? `${t.gyeCode} · ` : ''}
                            {t.roomGroup}
                          </span>
                        </td>
                        <td className="py-3 px-3">
                          <div className="font-extrabold text-slate-950 text-[16px] flex flex-wrap items-center gap-2 leading-snug">
                            <span>{t.name}</span>
                            {t.riceColorBadge && (
                              <span
                                className={`text-[12px] px-2 py-0.5 rounded border font-bold ${
                                  RICE_COLOR_BADGE_CLASS[t.riceColorBadge] || 'bg-slate-100 text-slate-700'
                                }`}
                              >
                                {t.riceColorBadge}
                              </span>
                            )}
                            {t.batchCount && (
                              <span className="text-[12px] px-2 py-0.5 rounded bg-amber-50 text-amber-900 border border-amber-300 font-bold">
                                {t.batchCount}배치 ({t.baseQty}{t.unit})
                              </span>
                            )}
                            {t.ingredients.length > 0 && (
                              <span className="text-[12px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 font-semibold">
                                재료 {t.ingredients.length}종
                              </span>
                            )}
                          </div>
                          <div className="text-[12.5px] text-slate-500 mt-0.5">{t.code} · {t.category}</div>
                        </td>
                        <td className="py-3 px-3 text-right tabular-nums text-[15px] font-semibold text-slate-800">{fmtNum(t.shift2Qty)}</td>
                        <td className="py-3 px-3 text-right tabular-nums text-[15px] font-semibold text-slate-800">{fmtNum(t.shift1Qty)}</td>
                        <td className="py-3 px-3 text-right tabular-nums text-[16.5px] font-black text-teal-800 whitespace-nowrap">
                          {fmtNum(t.totalQty)} <span className="text-[13px] font-bold text-slate-600">{t.unit}</span>
                        </td>
                        <td
                          className="py-3 px-2.5 text-center"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="text"
                            value={manualTimeMap[t.id] || ''}
                            onChange={(e) => updateManualTime(t.id, e.target.value)}
                            placeholder={t.roomGroup === '성형장' && idx === 0 ? (t.gyeCode === '5' ? '09:50 ~ (종료 수기)' : '09:30 ~ (종료 수기)') : '수기 기입 (인쇄시 공란)'}
                            className="w-full px-2.5 py-1.5 text-[13.5px] border border-dashed border-slate-300 rounded-md bg-slate-50/60 focus:bg-white focus:border-teal-500 focus:outline-none text-slate-900 placeholder:text-slate-400"
                          />
                        </td>
                        <td className="py-3 px-3 text-[13px] text-slate-700 leading-snug">
                          {t.usedInProducts.slice(0, 2).map((u) => (
                            <div key={u.productName} className="truncate max-w-[220px]">
                              {u.productName} <span className="text-slate-500">({fmtNum(u.qty)}{t.unit})</span>
                            </div>
                          ))}
                          {t.usedInProducts.length > 2 && (
                            <div className="text-[12.5px] text-teal-700 font-bold mt-0.5">
                              외 {t.usedInProducts.length - 2}개 완제품 합산
                            </div>
                          )}
                        </td>
                      </tr>
                      {isOpen && t.ingredients.length > 0 && (
                        <tr className="bg-slate-50/90">
                          <td colSpan={9} className="px-6 py-3.5 border-b border-slate-200">
                            <div className="text-[13.5px] font-extrabold text-slate-800 mb-2">
                              하위 투입재료 / 선행공정 배합 내역 ({t.name})
                            </div>
                            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
                              {t.ingredients.map((ing) => (
                                <div
                                  key={`${ing.code}-${ing.name}-${ing.fromGyeCode}`}
                                  className="bg-white border border-slate-200 rounded-lg px-3 py-2 flex items-center justify-between gap-2 text-[14px]"
                                >
                                  <div className="min-w-0">
                                    <div className="font-bold text-slate-900 truncate">{ing.name}</div>
                                    <div className="text-[12px] text-slate-600 mt-0.5">
                                      └ {ing.fromGyeName} ({ing.category})
                                    </div>
                                  </div>
                                  <div className="text-right shrink-0">
                                    <div className="font-black text-slate-950 text-[15px] tabular-nums">
                                      {fmtNum(ing.qty)} {ing.unit}
                                    </div>
                                    <div className="text-[12px] text-slate-500 tabular-nums">
                                      2편 {fmtNum(ing.shift2Qty)} / 1편 {fmtNum(ing.shift1Qty)}
                                    </div>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        ) : (
          <table className="w-full text-[14.5px] border-collapse">
            <thead className="sticky top-0 bg-slate-100 border-b border-slate-300 z-10 text-slate-800 text-[14px]">
              <tr>
                <th className="py-3 px-3 text-left w-44">출고 보관고</th>
                <th className="py-3 px-3 text-left w-48">불출 대상 실</th>
                <th className="py-3 px-3 text-left">원재료명</th>
                <th className="py-3 px-3 text-right w-24">2편(오전)</th>
                <th className="py-3 px-3 text-right w-24">1편(오후)</th>
                <th className="py-3 px-3 text-right w-32">불출수량</th>
                <th className="py-3 px-3 text-left w-64">투입 대상 공정</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredWarehouseIssues.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-slate-400 text-[15px]">
                    표시할 보관고 불출 내역이 없습니다.
                  </td>
                </tr>
              ) : (
                filteredWarehouseIssues.map((w) => (
                  <tr key={w.id} className="hover:bg-slate-50">
                    <td className="py-3 px-3 font-bold text-slate-900 text-[14.5px]">
                      <span className="text-slate-400 mr-1">{w.warehouseCode}</span>
                      {w.warehouseName}
                    </td>
                    <td className="py-3 px-3">
                      <span
                        className={`inline-block px-2.5 py-0.5 text-[13px] font-bold rounded border ${GROUP_BADGE_CLASS[w.targetRoomGroup]}`}
                      >
                        {w.targetGyeName}
                      </span>
                    </td>
                    <td className="py-3 px-3">
                      <div className="font-extrabold text-slate-950 text-[15.5px]">{w.name}</div>
                      <div className="text-[12.5px] text-slate-500">{w.code}</div>
                    </td>
                    <td className="py-3 px-3 text-right tabular-nums text-[15px] font-semibold text-slate-800">{fmtNum(w.shift2Qty)}</td>
                    <td className="py-3 px-3 text-right tabular-nums text-[15px] font-semibold text-slate-800">{fmtNum(w.shift1Qty)}</td>
                    <td className="py-3 px-3 text-right tabular-nums text-[16.5px] font-black text-slate-950 whitespace-nowrap">
                      {fmtNum(w.totalQty)} <span className="text-[13px] font-bold text-slate-600">{w.unit}</span>
                    </td>
                    <td className="py-3 px-3 text-[13px] text-slate-700">
                      {w.usedInTasks.slice(0, 2).join(', ')}
                      {w.usedInTasks.length > 2 ? ` 외 ${w.usedInTasks.length - 2}건` : ''}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}
      </div>

      {/* A4 인쇄 미리보기 & 순서 조정 모달 */}
      {isPreviewOpen && data && (() => {
        const isSingleRoom = !isWarehouseMode && !isGlobalSearch && selectedGyeKey !== 'ALL';
        const isSingleWh = isWarehouseMode && selectedWhKey !== 'ALL';
        const hasAnyIngredients = filteredTasks.some((t) => t.ingredients.length > 0);
        const previewTitle = isWarehouseMode
          ? isSingleWh
            ? `${selectedWhKey.split('::')[1]} 불출지시서`
            : '보관고별 원재료 불출지시서'
          : isGlobalSearch
            ? `전체 실 검색 결과 ("${search.trim()}")`
            : isSingleRoom
              ? `${selectedGyeKey.split('::')[1]} 작업지시서`
              : `${selectedGroup} 작업지시서`;

        return (
          <div
            className="fixed inset-0 z-50 bg-slate-900/75 backdrop-blur-[1px] flex flex-col"
            onClick={() => setIsPreviewOpen(false)}
          >
            {/* 미리보기 상단 툴바 */}
            <div
              className="bg-zinc-900 text-zinc-100 px-5 py-3 flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 shrink-0"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex flex-wrap items-center gap-3">
                <div className="font-semibold text-[14px] flex items-center gap-2 text-white">
                  <Printer size={16} strokeWidth={1.5} className="text-zinc-300" />
                  <span>A4 인쇄 미리보기</span>
                </div>
                {!isWarehouseMode && (
                  <div className="inline-flex rounded-md border border-zinc-700 bg-zinc-800 p-0.5 text-[12px]">
                    <button
                      type="button"
                      onClick={() => setPrintLayout('compact')}
                      className={`px-2.5 py-1 rounded-[4px] font-medium cursor-pointer transition-colors ${
                        printLayout === 'compact' ? 'bg-zinc-100 text-zinc-950' : 'text-zinc-300 hover:text-white'
                      }`}
                    >
                      전표 (편당 1장)
                    </button>
                    <button
                      type="button"
                      onClick={() => setPrintLayout('classic')}
                      className={`px-2.5 py-1 rounded-[4px] font-medium cursor-pointer transition-colors ${
                        printLayout === 'classic' ? 'bg-zinc-100 text-zinc-950' : 'text-zinc-300 hover:text-white'
                      }`}
                    >
                      기존 상세
                    </button>
                  </div>
                )}
                {!isWarehouseMode && printLayout === 'compact' && (
                  <div className="inline-flex rounded-md border border-zinc-700 bg-zinc-800 p-0.5 text-[12px]">
                    {(
                      [
                        { key: '2편', label: '2편(오전)', activeBg: '#1e3a5f' },
                        { key: '1편', label: '1편(오후)', activeBg: '#1f4e43' },
                        { key: 'BOTH_SPLIT', label: '2편·1편 각각', activeBg: '#52525b' },
                        { key: 'ALL', label: '합산', activeBg: '#27272a' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => setCompactShiftChoice(opt.key)}
                        style={compactShiftChoice === opt.key ? { backgroundColor: opt.activeBg } : undefined}
                        className={`px-2 py-1 rounded-[4px] font-medium cursor-pointer transition-colors ${
                          compactShiftChoice === opt.key ? 'text-white shadow-sm' : 'text-zinc-300 hover:text-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                )}
                {!isWarehouseMode && (
                  <span className="text-[12px] text-zinc-400">
                    행 드래그 또는 ↑↓로 순서 변경
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                {!isWarehouseMode && customOrderIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => persistCustomOrder([])}
                    className="px-3 py-1.5 rounded-md border border-zinc-700 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[12.5px] font-medium flex items-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <RotateCcw size={13} strokeWidth={1.5} />
                    <span>순서 초기화</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handlePrint()}
                  className="px-4 py-1.5 rounded-md bg-white hover:bg-zinc-100 text-zinc-950 text-[13px] font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <Printer size={15} strokeWidth={1.5} />
                  <span>
                    {!isWarehouseMode && printLayout === 'compact' && compactShiftChoice === 'BOTH_SPLIT'
                      ? '2편·1편 인쇄'
                      : '인쇄'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsPreviewOpen(false)}
                  className="p-1.5 rounded-md hover:bg-zinc-800 text-zinc-400 hover:text-white cursor-pointer transition-colors"
                  title="닫기 (ESC)"
                >
                  <X size={18} strokeWidth={1.5} />
                </button>
              </div>
            </div>

            {/* A4 용지 영역 */}
            <div className="flex-1 overflow-y-auto py-6 px-4 flex flex-col items-center gap-6 bg-zinc-800/40">
              {!isWarehouseMode && printLayout === 'compact' ? (
                (() => {
                  const roomTitle = isGlobalSearch
                    ? `전체검색 "${search.trim()}"`
                    : isSingleRoom
                      ? selectedGyeKey.split('::')[1]
                      : selectedGroup;
                  const sheets: CompactSheetShift[] =
                    compactShiftChoice === 'BOTH_SPLIT'
                      ? ['2편', '1편']
                      : compactShiftChoice === 'ALL'
                        ? ['전체']
                        : [compactShiftChoice];
                  const dateLabel = formatKoreanDateWithDay(data.workDate);
                  const startHint =
                    isSingleRoom && selectedGyeKey.startsWith('5::')
                      ? '김밥포장 개시 09:50 (+20분)'
                      : selectedGroup === '성형장'
                        ? '성형장 개시 09:30'
                        : undefined;

                  return sheets.map((sheet, pageIdx) => {
                    const sheetTasks = filterTasksForCompactShift(filteredTasks, sheet);
                    const pal = getShiftPalette(sheet);
                    const eaCount =
                      sheet === '2편' ? data.summary.shift2Ea : sheet === '1편' ? data.summary.shift1Ea : data.summary.totalOrderEa;
                    const shiftLabel = shiftDisplayLabel(sheet);
                    let prevGye = '';

                    return (
                      <div
                        key={sheet}
                        className="w-[210mm] max-w-full bg-white text-[#18181b] shadow-xl p-[26px] h-fit shrink-0"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {/* 상단 액센트 바 */}
                        <div className="h-[3.5px] mb-2.5" style={{ backgroundColor: pal.accent }} />

                        {/* 표제부 + 결재란 */}
                        <div className="flex justify-between items-end pb-2 gap-3">
                          <div className="pb-0.5">
                            <h2
                              className="text-[22px] font-bold tracking-[0.24em] leading-none m-0"
                              style={{ color: pal.accent }}
                            >
                              작업지시서
                            </h2>
                            <div className="mt-1 text-[10px] font-medium text-zinc-600">
                              {startHint ? `${startHint} · ` : ''}(주)GFS · {shiftLabel}
                            </div>
                          </div>
                          <table className="border-collapse shrink-0">
                            <tbody>
                              <tr>
                                <th
                                  rowSpan={2}
                                  style={{ backgroundColor: pal.tint, color: pal.accent }}
                                  className="border border-zinc-600 text-[9.5px] font-semibold px-1 w-6 text-center leading-tight"
                                >
                                  결
                                  <br />재
                                </th>
                                <th
                                  style={{ backgroundColor: pal.tint }}
                                  className="border border-zinc-600 text-zinc-900 text-[9.5px] font-semibold px-2 py-0.5 w-12"
                                >
                                  담당
                                </th>
                                <th
                                  style={{ backgroundColor: pal.tint }}
                                  className="border border-zinc-600 text-zinc-900 text-[9.5px] font-semibold px-2 py-0.5 w-12"
                                >
                                  검토
                                </th>
                                <th
                                  style={{ backgroundColor: pal.tint }}
                                  className="border border-zinc-600 text-zinc-900 text-[9.5px] font-semibold px-2 py-0.5 w-12"
                                >
                                  승인
                                </th>
                              </tr>
                              <tr>
                                <td className="border border-zinc-600 h-7 w-12 bg-white" />
                                <td className="border border-zinc-600 h-7 w-12 bg-white" />
                                <td className="border border-zinc-600 h-7 w-12 bg-white" />
                              </tr>
                            </tbody>
                          </table>
                        </div>

                        {/* 문서 정보 격자 */}
                        <table
                          className="w-full border-collapse mb-2 table-fixed text-[10.5px]"
                          style={{ border: `1.4px solid ${pal.accent}` }}
                        >
                          <colgroup>
                            <col style={{ width: '9%' }} />
                            <col style={{ width: '23%' }} />
                            <col style={{ width: '9%' }} />
                            <col style={{ width: '16%' }} />
                            <col style={{ width: '9%' }} />
                            <col style={{ width: '16%' }} />
                            <col style={{ width: '8%' }} />
                            <col style={{ width: '10%' }} />
                          </colgroup>
                          <tbody>
                            <tr>
                              <th
                                style={{ backgroundColor: pal.tint, color: pal.accent }}
                                className="border border-slate-300 font-semibold py-1 px-1 text-center"
                              >
                                작업실
                              </th>
                              <td className="border border-slate-300 font-bold text-[11px] text-slate-900 py-1 px-1.5 text-center truncate">
                                {roomTitle}
                              </td>
                              <th
                                style={{ backgroundColor: pal.tint, color: pal.accent }}
                                className="border border-slate-300 font-semibold py-1 px-1 text-center"
                              >
                                편명
                              </th>
                              <td
                                style={{ backgroundColor: pal.accent }}
                                className="border border-slate-300 text-white font-bold text-[11px] tracking-[0.02em] py-1 px-1 text-center"
                              >
                                {shiftLabel}
                              </td>
                              <th
                                style={{ backgroundColor: pal.tint, color: pal.accent }}
                                className="border border-slate-300 font-semibold py-1 px-1 text-center"
                              >
                                작업일
                              </th>
                              <td className="border border-slate-300 font-medium text-zinc-900 py-1 px-1 text-center tabular-nums">
                                {dateLabel}
                              </td>
                              <th
                                style={{ backgroundColor: pal.tint, color: pal.accent }}
                                className="border border-slate-300 font-semibold py-1 px-1 text-center"
                              >
                                건수
                              </th>
                              <td className="border border-slate-300 font-medium text-zinc-900 py-1 px-1 text-center tabular-nums">
                                {sheetTasks.length}건
                              </td>
                            </tr>
                          </tbody>
                        </table>

                        {/* 본문 작업표 (편별 컬러 액센트 + 드래그/↑↓ 순서변경 유지) */}
                        <table
                          className="w-full border-collapse table-fixed"
                          style={{ border: `1.4px solid ${pal.accent}` }}
                        >
                          <colgroup>
                            <col style={{ width: '3.6%' }} />
                            <col style={{ width: '22.8%' }} />
                            <col style={{ width: '21.0%' }} />
                            <col style={{ width: '8.0%' }} />
                            <col style={{ width: '4.8%' }} />
                            <col style={{ width: '14.2%' }} />
                            <col style={{ width: '10.0%' }} />
                            <col style={{ width: '6.3%' }} />
                            <col style={{ width: '6.3%' }} />
                            <col style={{ width: '3.0%' }} />
                          </colgroup>
                          <thead>
                            <tr
                              className="font-bold text-[10.2px]"
                              style={{ backgroundColor: pal.tint, color: pal.accent }}
                            >
                              {['No', '제품명', '투입재료', '보관실', '구분', '작업명', '지시수량', '시작', '종료', '완료'].map((colLabel) => (
                                <th
                                  key={colLabel}
                                  style={{ borderBottom: `1.5px solid ${pal.accent}` }}
                                  className="border border-slate-300 py-1.5 px-0.5 whitespace-nowrap"
                                >
                                  {colLabel}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {sheetTasks.length === 0 ? (
                              <tr>
                                <td colSpan={10} className="border border-slate-300 py-8 text-center text-[11px] font-medium text-zinc-500">
                                  해당 편에 작업 지시가 없습니다.
                                </td>
                              </tr>
                            ) : (
                              sheetTasks.map((t, idx) => {
                                const showGroup = !isSingleRoom && t.gyeName !== prevGye;
                                if (showGroup) prevGye = t.gyeName;
                                const orderKey = getTaskOrderKey(t);
                                const isDragOver = dragOverTaskKey === orderKey && dragTaskKey !== null && dragTaskKey !== orderKey;
                                const qty = getTaskShiftQty(t, sheet);
                                const batch = getShiftBatchCount(t, sheet);
                                const { main, subs } = getSortedShiftIngredients(t.ingredients, sheet);
                                const { shown: badges, moreCount } = getUniqueRoomBadges(t.ingredients, sheet);
                                const op = extractOpLabel(t.gyeName, t.name);
                                const prodText = shortProdList(t.usedInProducts, t.name);
                                const manualNote = (manualTimeMap[t.id] || '').trim();
                                const isFirstForming = t.roomGroup === '성형장' && idx === 0;
                                const defaultStart = isFirstForming ? (t.gyeCode === '5' ? '09:50' : '09:30') : ':';

                                return (
                                  <React.Fragment key={`${sheet}::${t.id}`}>
                                    {showGroup && (
                                      <tr style={{ backgroundColor: pal.groupTint }}>
                                        <td
                                          colSpan={10}
                                          style={{
                                            borderLeft: `3.5px solid ${pal.accent}`,
                                            borderTop: `1.2px solid ${pal.accent}`,
                                            borderBottom: '0.8px solid #94a3b8',
                                            color: pal.accent,
                                          }}
                                          className="border-r border-slate-300 px-2 py-1 text-[10px] font-bold"
                                        >
                                          {t.gyeName}
                                        </td>
                                      </tr>
                                    )}
                                    <tr
                                      draggable
                                      onDragStart={() => setDragTaskKey(orderKey)}
                                      onDragOver={(e) => {
                                        e.preventDefault();
                                        if (dragOverTaskKey !== orderKey) setDragOverTaskKey(orderKey);
                                      }}
                                      onDrop={(e) => {
                                        e.preventDefault();
                                        if (dragTaskKey && dragTaskKey !== orderKey) {
                                          moveTaskByKey(dragTaskKey, orderKey);
                                        }
                                        setDragTaskKey(null);
                                        setDragOverTaskKey(null);
                                      }}
                                      onDragEnd={() => {
                                        setDragTaskKey(null);
                                        setDragOverTaskKey(null);
                                      }}
                                      style={isDragOver ? { outline: `2px solid ${pal.accent}` } : undefined}
                                      className={`${idx % 2 === 1 ? 'bg-[#fbfcfd]' : 'bg-white'} ${
                                        isDragOver ? 'bg-slate-100' : ''
                                      } hover:bg-slate-100/70 transition-colors`}
                                    >
                                      <td className="border border-slate-300 py-0.5 px-0.5 text-center">
                                        <div className="flex flex-col items-center leading-none">
                                          <button
                                            type="button"
                                            disabled={idx === 0}
                                            onClick={() => moveTaskByKey(orderKey, getTaskOrderKey(sheetTasks[idx - 1]))}
                                            className="p-0.2 text-slate-400 hover:text-slate-900 disabled:opacity-20 cursor-pointer"
                                            title="위로 이동"
                                          >
                                            <ArrowUp size={9} strokeWidth={1.75} />
                                          </button>
                                          <span
                                            className="text-[10px] font-semibold text-slate-500 cursor-grab active:cursor-grabbing tabular-nums"
                                            title="드래그하여 순서 변경"
                                          >
                                            {idx + 1}
                                          </span>
                                          <button
                                            type="button"
                                            disabled={idx === sheetTasks.length - 1}
                                            onClick={() => moveTaskByKey(orderKey, getTaskOrderKey(sheetTasks[idx + 1]))}
                                            className="p-0.2 text-slate-400 hover:text-slate-900 disabled:opacity-20 cursor-pointer"
                                            title="아래로 이동"
                                          >
                                            <ArrowDown size={9} strokeWidth={1.75} />
                                          </button>
                                        </div>
                                      </td>
                                      <td
                                        className="border border-slate-300 px-1.5 py-1.5 font-semibold text-[11.4px] whitespace-nowrap overflow-hidden text-ellipsis tracking-[-0.02em] text-slate-900"
                                        title={prodText}
                                      >
                                        {prodText}
                                      </td>
                                      <td className="border border-slate-300 px-1 py-1 align-middle">
                                        {main ? (
                                          <div className="font-medium text-[9.6px] text-slate-900 leading-snug break-all">
                                            {main.name}{' '}
                                            <span className="font-semibold tabular-nums" style={{ color: pal.accent }}>
                                              {main.qtyText}
                                            </span>
                                          </div>
                                        ) : (
                                          <div className="text-zinc-400 text-center text-[10px]">-</div>
                                        )}
                                        {subs.length > 0 && (
                                          <div className="text-[8.4px] font-normal text-zinc-600 leading-snug mt-0.5 line-clamp-2">
                                            {subs.join(', ')}
                                          </div>
                                        )}
                                      </td>
                                      <td className="border border-slate-300 px-0.5 py-0.5 text-center">
                                        {badges.length > 0 ? (
                                          <div className="flex flex-col items-center">
                                            {badges.map((b) => (
                                              <span
                                                key={b.label}
                                                className="inline-flex items-center gap-[3px] text-[8.4px] font-medium text-zinc-800 leading-[1.38] whitespace-nowrap"
                                              >
                                                <i
                                                  className="inline-block w-[4.5px] h-[4.5px] rounded-[1px] shrink-0"
                                                  style={{ backgroundColor: b.dotColor }}
                                                />
                                                {b.label}
                                              </span>
                                            ))}
                                            {moreCount > 0 && (
                                              <span className="text-[7.8px] font-normal text-zinc-500 leading-tight">
                                                외 {moreCount}
                                              </span>
                                            )}
                                          </div>
                                        ) : (
                                          <span className="text-zinc-400 text-[10px]">-</span>
                                        )}
                                      </td>
                                      <td
                                        style={{ color: pal.accent }}
                                        className="border border-slate-300 px-0.5 py-1 text-center font-semibold text-[9.6px] whitespace-nowrap"
                                      >
                                        {op}
                                      </td>
                                      <td className="border border-slate-300 px-1 py-1 text-[9.6px] font-semibold text-slate-900 break-words leading-snug">
                                        <div>
                                          {t.name}
                                          {t.riceColorBadge && (
                                            <span className="ml-1 text-[8.5px] font-medium text-zinc-600">
                                              [{t.riceColorBadge}]
                                            </span>
                                          )}
                                        </div>
                                        {(batch !== null || manualNote) && (
                                          <div className="mt-0.5 text-[8.4px] font-normal text-slate-500 tabular-nums">
                                            {batch !== null ? `${batch.toFixed(1)}배치` : ''}
                                            {batch !== null && manualNote ? ' · ' : ''}
                                            {manualNote ? `시간 ${manualNote}` : ''}
                                          </div>
                                        )}
                                      </td>
                                      <td
                                        style={{
                                          backgroundColor: idx % 2 === 1 ? pal.tint : pal.qtyTint,
                                          color: pal.accent,
                                        }}
                                        className="border border-slate-300 px-1.5 py-1 text-right font-bold text-[15px] whitespace-nowrap tabular-nums tracking-[-0.01em]"
                                      >
                                        {fmtCompactQty(qty, t.unit)}
                                        <span className="text-[9px] font-medium text-slate-500 ml-0.5">{fmtCompactUnit(t.unit)}</span>
                                      </td>
                                      <td className="border border-slate-300 px-0.5 py-1 text-center font-mono text-[10.5px] font-normal text-slate-300">
                                        {defaultStart}
                                      </td>
                                      <td className="border border-slate-300 px-0.5 py-1 text-center font-mono text-[10.5px] font-normal text-slate-300">
                                        :
                                      </td>
                                      <td className="border border-slate-300 px-0.5 py-1 text-center">
                                        <span
                                          style={{ border: `1.3px solid ${pal.accent}` }}
                                          className="inline-block w-[13px] h-[13px] bg-white align-middle"
                                        />
                                      </td>
                                    </tr>
                                  </React.Fragment>
                                );
                              })
                            )}
                          </tbody>
                        </table>

                        <div
                          style={{ borderTop: `1px solid ${pal.accent}` }}
                          className="mt-2 pt-1.5 text-[9px] text-zinc-600 flex justify-between"
                        >
                          <span>※ 시작·종료 시각과 완료 여부를 현장에서 수기 기록해 주세요.</span>
                          <span className="tabular-nums">
                            수주 {eaCount.toLocaleString()}개 기준 · {pageIdx + 1}/{sheets.length}
                          </span>
                        </div>
                      </div>
                    );
                  });
                })()
              ) : (
              <div
                className="w-[210mm] max-w-full bg-white text-black shadow-2xl rounded-sm p-7 h-fit"
                onClick={(e) => e.stopPropagation()}
              >
                {/* A4 헤더 */}
                <div className="flex justify-between items-end border-b-[3px] border-black pb-2 mb-3 gap-2">
                  <div>
                    <h2 className="text-[22px] font-black tracking-tight text-black leading-tight mb-1">
                      {previewTitle}
                    </h2>
                    <div className="text-[13px] font-bold text-slate-900 leading-snug">
                      작업일: {data.workDate} | 편: {shiftFilter}
                      <br />
                      총 수주: {data.summary.totalOrderEa.toLocaleString()}개 (2편 {data.summary.shift2Ea.toLocaleString()} / 1편 {data.summary.shift1Ea.toLocaleString()})
                    </div>
                  </div>
                  <div className="flex items-stretch gap-2 shrink-0">
                    <div className="text-center text-[12.5px] font-black text-black border-2 border-black px-2 py-1 rounded-md whitespace-nowrap flex flex-col justify-center">
                      {selectedGyeKey.startsWith('5::') ? (
                        <>
                          김밥포장 개시
                          <br />
                          09:50 (+20분)
                        </>
                      ) : (
                        <>
                          성형장 개시
                          <br />
                          09:30
                        </>
                      )}
                    </div>
                    <table className="border-collapse">
                      <tbody>
                        <tr>
                          <th className="border-[1.5px] border-black bg-slate-200 text-[12px] font-black px-2.5 py-0.5 w-16">
                            담당자
                          </th>
                          <th className="border-[1.5px] border-black bg-slate-200 text-[12px] font-black px-2.5 py-0.5 w-16">
                            확인
                          </th>
                        </tr>
                        <tr>
                          <td className="border-[1.5px] border-black h-10 w-16 bg-white" />
                          <td className="border-[1.5px] border-black h-10 w-16 bg-white" />
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* A4 본문 표 */}
                {isWarehouseMode ? (
                  <table className="w-full border-collapse text-center">
                    <thead>
                      <tr className="bg-slate-200 text-black font-black text-[14px]">
                        <th className="border-[1.5px] border-slate-800 py-2 px-1.5 whitespace-nowrap w-[1%]">순번</th>
                        <th className="border-[1.5px] border-slate-800 py-2 px-2">{isSingleWh ? '불출 대상 실' : '보관고 → 대상 실'}</th>
                        <th className="border-[1.5px] border-slate-800 py-2 px-2">원재료명 / 불출시각</th>
                        <th className="border-[1.5px] border-slate-800 py-2 px-2 whitespace-nowrap w-[1%]">불출수량</th>
                        <th className="border-[1.5px] border-slate-800 py-2 px-2 whitespace-nowrap w-[1%]">완료 / 비고</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredWarehouseIssues.map((w, i) => (
                        <tr key={w.id} className={i % 2 === 1 ? 'bg-slate-50' : 'bg-white'}>
                          <td className="border-[1.5px] border-slate-800 py-2 px-1.5 text-[17px] font-black">{i + 1}</td>
                          <td className="border-[1.5px] border-slate-800 py-2 px-2 text-[14px] font-extrabold">
                            {!isSingleWh && <div className="text-[12px] font-bold text-slate-600">{w.warehouseName}</div>}
                            <div>{w.targetGyeName}</div>
                          </td>
                          <td className="border-[1.5px] border-slate-800 py-2 px-2">
                            <div className="text-[16px] font-black">{w.name}</div>
                            <div className="mt-2 w-full border-[1.5px] border-slate-700 rounded overflow-hidden bg-white">
                              <div className="flex items-center min-h-[30px]">
                                <span className="w-11 shrink-0 bg-slate-100 border-r border-slate-400 text-[13.5px] font-black text-black leading-[30px]">
                                  불출
                                </span>
                                <span className="flex-1 text-[15px] font-extrabold text-slate-900 px-2">
                                  &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;:&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;
                                </span>
                              </div>
                            </div>
                          </td>
                          <td className="border-[1.5px] border-slate-800 py-2 px-2 whitespace-nowrap">
                            <div className="text-[17px] font-black">
                              {fmtNum(w.totalQty)} <span className="text-[13px] font-extrabold">{w.unit}</span>
                            </div>
                            <div className="text-[12px] font-bold text-slate-700">
                              2편 {fmtNum(w.shift2Qty)} / 1편 {fmtNum(w.shift1Qty)}
                            </div>
                          </td>
                          <td className="border-[1.5px] border-slate-800 py-2 px-2 align-top min-w-[96px]">
                            <div className="text-[15px] font-black text-black whitespace-nowrap">□ 완료</div>
                            <div className="min-h-[34px]" />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <table className="w-full border-collapse text-center">
                    <thead>
                      <tr className="bg-slate-200 text-black font-black text-[13.5px]">
                        <th className="border-[1.5px] border-slate-800 py-2 px-1 whitespace-nowrap w-9">순번</th>
                        <th className="border-[1.5px] border-slate-800 py-2 px-2">작업 품목 / 작업시간</th>
                        <th className="border-[1.5px] border-slate-800 py-2 px-1.5 whitespace-nowrap w-[1%]">지시수량</th>
                        {hasAnyIngredients && (
                          <th className="border-[1.5px] border-slate-800 py-2 px-2 min-w-[235px]">투입재료 (배합)</th>
                        )}
                        <th className="border-[1.5px] border-slate-800 py-2 px-1.5 whitespace-nowrap w-[1%]">완료/비고</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredTasks.map((t, i) => {
                        const manualNote = (manualTimeMap[t.id] || '').trim();
                        const isFirstForming = t.roomGroup === '성형장' && i === 0;
                        const startTimeStr = t.gyeCode === '5' ? '09:50' : '09:30';
                        const isDragOver = dragOverIndex === i && dragIndex !== null && dragIndex !== i;
                        return (
                          <tr
                            key={t.id}
                            draggable
                            onDragStart={() => setDragIndex(i)}
                            onDragOver={(e) => {
                              e.preventDefault();
                              if (dragOverIndex !== i) setDragOverIndex(i);
                            }}
                            onDrop={(e) => {
                              e.preventDefault();
                              if (dragIndex !== null && dragIndex !== i) {
                                moveTask(dragIndex, i);
                              }
                              setDragIndex(null);
                              setDragOverIndex(null);
                            }}
                            onDragEnd={() => {
                              setDragIndex(null);
                              setDragOverIndex(null);
                            }}
                            className={`${i % 2 === 1 ? 'bg-slate-50' : 'bg-white'} ${
                              isDragOver ? 'ring-2 ring-teal-500 bg-teal-50' : ''
                            } hover:bg-teal-50/40 transition`}
                          >
                            <td className="border-[1.5px] border-slate-800 py-1.5 px-1 whitespace-nowrap w-9">
                              <div className="flex flex-col items-center gap-0.5">
                                <button
                                  type="button"
                                  disabled={i === 0}
                                  onClick={() => moveTask(i, i - 1)}
                                  className="p-0.5 rounded bg-slate-100 hover:bg-teal-200 text-slate-700 disabled:opacity-25 cursor-pointer"
                                  title="위로 이동"
                                >
                                  <ArrowUp size={11} />
                                </button>
                                <span
                                  className="text-[16px] font-black text-black leading-none cursor-grab active:cursor-grabbing py-0.5"
                                  title="드래그하여 순서 변경"
                                >
                                  {i + 1}
                                </span>
                                <button
                                  type="button"
                                  disabled={i === filteredTasks.length - 1}
                                  onClick={() => moveTask(i, i + 1)}
                                  className="p-0.5 rounded bg-slate-100 hover:bg-teal-200 text-slate-700 disabled:opacity-25 cursor-pointer"
                                  title="아래로 이동"
                                >
                                  <ArrowDown size={11} />
                                </button>
                              </div>
                            </td>
                            <td className="border-[1.5px] border-slate-800 py-2 px-2">
                              {!isSingleRoom && (
                                <div className="inline-block text-[12px] font-extrabold bg-slate-200 text-black px-1.5 py-0.5 rounded mb-1">
                                  {t.gyeName}
                                </div>
                              )}
                              <div className="text-[16.5px] font-black text-black leading-snug">
                                {t.name}
                                {t.riceColorBadge && (
                                  <span className="ml-1.5 inline-block text-[12px] font-extrabold px-1.5 py-0.5 border-[1.5px] border-black rounded bg-white">
                                    {t.riceColorBadge}
                                  </span>
                                )}
                              </div>
                              {t.batchCount && (
                                <div className="mt-0.5 text-[13px] font-extrabold text-black">
                                  ★ {t.baseQty}{t.unit} × {t.batchCount}배치
                                </div>
                              )}
                              {t.usedInProducts.length > 0 && t.category !== '완성품' && (
                                <div className="mt-0.5 text-[12px] font-semibold text-slate-600">
                                  {t.usedInProducts.slice(0, 2).map((u) => u.productName).join(', ')}
                                  {t.usedInProducts.length > 2 ? ` 외 ${t.usedInProducts.length - 2}종` : ''}
                                </div>
                              )}
                              {manualNote ? (
                                <div className="mt-2 inline-block px-2.5 py-1 border-[1.5px] border-black rounded text-[14px] font-black text-black bg-white">
                                  시간 : {manualNote}
                                </div>
                              ) : (
                                <div className="mt-2 w-full border-[1.5px] border-slate-700 rounded overflow-hidden bg-white">
                                  <div className="flex items-center min-h-[30px] border-b border-dashed border-slate-400">
                                    <span className="w-11 shrink-0 bg-slate-100 border-r border-slate-400 text-[13.5px] font-black text-black leading-[30px]">
                                      시작
                                    </span>
                                    <span className="flex-1 text-[15px] font-extrabold text-slate-900 px-2">
                                      {isFirstForming ? (
                                        <b className="text-black">{startTimeStr}</b>
                                      ) : (
                                        <>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;:&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</>
                                      )}
                                    </span>
                                  </div>
                                  <div className="flex items-center min-h-[30px]">
                                    <span className="w-11 shrink-0 bg-slate-100 border-r border-slate-400 text-[13.5px] font-black text-black leading-[30px]">
                                      종료
                                    </span>
                                    <span className="flex-1 text-[15px] font-extrabold text-slate-900 px-2">
                                      &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;:&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;
                                    </span>
                                  </div>
                                </div>
                              )}
                            </td>
                            <td className="border-[1.5px] border-slate-800 py-2 px-2 whitespace-nowrap">
                              <div className="text-[17px] font-black text-black">
                                {fmtNum(t.totalQty)} <span className="text-[13px] font-extrabold">{t.unit}</span>
                              </div>
                              <div className="text-[12.5px] font-bold text-slate-800">2편 {fmtNum(t.shift2Qty)}</div>
                              <div className="text-[12.5px] font-bold text-slate-800">1편 {fmtNum(t.shift1Qty)}</div>
                            </td>
                            {hasAnyIngredients && (
                              <td className="border-[1.5px] border-slate-800 py-1.5 px-2.5 text-left text-[13px] leading-snug text-black">
                                {t.ingredients.length > 0 ? (
                                  <div className="divide-y divide-dashed divide-slate-400">
                                    {t.ingredients.map((ing) => (
                                      <div
                                        key={`${ing.code}-${ing.name}-${ing.fromGyeCode}`}
                                        className="flex items-baseline justify-between gap-2 py-1 first:pt-0 last:pb-0"
                                      >
                                        <div className="min-w-0 flex-1 overflow-hidden">
                                          <div className="text-[13.5px] font-extrabold text-black" style={getCondensedStyle(ing.name)}>
                                            {ing.name}
                                          </div>
                                          <div className="text-[11.5px] font-semibold text-slate-600 whitespace-nowrap">
                                            └ {ing.fromGyeName}
                                          </div>
                                        </div>
                                        <div className="whitespace-nowrap text-right tabular-nums shrink-0">
                                          <b className="text-[14.5px] font-black text-black">{fmtNum(ing.qty)}</b>{' '}
                                          <span className="text-[12px] font-bold text-slate-700">{ing.unit}</span>
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                ) : (
                                  <div className="text-center text-slate-400">-</div>
                                )}
                              </td>
                            )}
                            <td className="border-[1.5px] border-slate-800 py-2 px-1.5 align-top min-w-[76px]">
                              <div className="text-[14px] font-black text-black whitespace-nowrap">□ 완료</div>
                              <div className="min-h-[34px]" />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
              )}
            </div>
          </div>
        );
      })()}
    </div>
  );
}

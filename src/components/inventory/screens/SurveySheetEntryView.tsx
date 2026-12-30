'use client';

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  Search,
  Save,
  RefreshCw,
  Download,
  CheckCircle2,
  AlertTriangle,
  X,
  RotateCcw,
  Calendar,
  EyeOff,
} from 'lucide-react';
import { SURVEY_WAREHOUSES, type SurveyWarehouse } from '@/lib/gfs/surveyShelfOrder';

interface OrderBomLine {
  parent: string;
  orderQty: number;
  rawDisplay: string;
  bags: number;
}

interface SurveyRowData {
  rowNo: number;
  productId: number | null;
  productCode: string;
  unit: string;
  warehouse: SurveyWarehouse;
  supplier: string;
  name: string;
  boxQty: number;
  price: number;
  prevBags: number;
  liveBags: number | null;
  savedToday: boolean;
  savedBags: number | null;
  savedBoxes: number | null;
  savedPieces: number | null;
  expiryDate: string;
  remark: string;
  replacementNote?: string;
  orderBoms: OrderBomLine[];
  totalOrderBags: number;
  isMatched: boolean;
}

interface RowEdit {
  boxes: string;
  pieces: string;
  expiryDate: string;
  dirty: boolean;
}

const WH_DISPLAY_ORDER: SurveyWarehouse[] = ['냉장1', '냉장2', '냉동', '상온', '부자재'];

function kstToday(): string {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

function rowKey(wh: SurveyWarehouse, rowNo: number): string {
  return `${wh}|${rowNo}`;
}

function splitBagsToBoxPiece(total: number, boxQty: number): { boxes: string; pieces: string } {
  const safePack = boxQty > 0 ? boxQty : 1;
  if (!(total > 0)) return { boxes: '0', pieces: '0' };
  if (safePack <= 1) {
    const rounded = Math.round(total * 100) / 100;
    return { boxes: String(rounded), pieces: '0' };
  }
  const boxes = Math.floor(total / safePack);
  const pieces = Math.round((total - boxes * safePack) * 100) / 100;
  return { boxes: String(boxes), pieces: pieces > 0 ? String(pieces) : '0' };
}

function parseNum(v: string): number {
  const n = Number(String(v || '').trim());
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function fmtNum(v: number, digits = 2): string {
  if (!Number.isFinite(v) || v === 0) return '0';
  const r = Math.round(v * Math.pow(10, digits)) / Math.pow(10, digits);
  return r.toLocaleString('ko-KR', { maximumFractionDigits: digits });
}

interface SurveySheetEntryViewProps {
  onSwitchToLegacy?: () => void;
}

export const SurveySheetEntryView: React.FC<SurveySheetEntryViewProps> = ({
  onSwitchToLegacy,
}) => {
  const [surveyDate, setSurveyDate] = useState<string>(() => kstToday());
  const [activeWh, setActiveWh] = useState<SurveyWarehouse>('냉장1');
  const [keyword, setKeyword] = useState<string>('');
  const [filterMode, setFilterMode] = useState<'all' | 'pending' | 'changed' | 'demand'>('all');
  const [syncLiveInventory, setSyncLiveInventory] = useState<boolean>(true);
  const [blankAsZero, setBlankAsZero] = useState<boolean>(true);

  const [itemsByWh, setItemsByWh] = useState<Record<SurveyWarehouse, SurveyRowData[]>>({
    부자재: [],
    냉장1: [],
    냉장2: [],
    냉동: [],
    상온: [],
  });
  const [edits, setEdits] = useState<Record<string, RowEdit>>({});
  const [meta, setMeta] = useState<{
    prevSnapDate: string | null;
    hasTodaySnapshot: boolean;
    todaySnapshotCount: number;
    orderDateUsed: string;
    orderTotalQty: number;
  }>({
    prevSnapDate: null,
    hasTodaySnapshot: false,
    todaySnapshotCount: 0,
    orderDateUsed: '',
    orderTotalQty: 0,
  });

  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [excludingId, setExcludingId] = useState<number | null>(null);
  const [banner, setBanner] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(
    null,
  );
  const boxInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const pieceInputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  // 창고 탭 전환 또는 로딩 완료 시 첫 번째 입력 가능 박스 칸에 자동 포커스
  useEffect(() => {
    if (isLoading) return;
    const list = itemsByWh[activeWh] || [];
    const first = list.find((r) => r.isMatched);
    if (!first) return;
    const timer = window.setTimeout(() => {
      const el = boxInputRefs.current[rowKey(first.warehouse, first.rowNo)];
      if (el && document.activeElement === document.body) {
        el.focus();
      }
    }, 60);
    return () => window.clearTimeout(timer);
  }, [activeWh, isLoading, itemsByWh]);

  const loadSurvey = useCallback(async () => {
    setIsLoading(true);
    setBanner(null);
    try {
      const res = await fetch(
        `/api/inventory/survey-template?date=${encodeURIComponent(surveyDate)}&format=json`,
        { cache: 'no-store' },
      );
      if (!res.ok) {
        setBanner({ type: 'error', text: `조사표를 불러오지 못했습니다 (HTTP ${res.status}).` });
        return;
      }
      const json = await res.json();
      if (!json.success || !json.data) {
        setBanner({ type: 'error', text: json.error || '조사표 조회 실패' });
        return;
      }
      const d = json.data;
      const byWh = d.itemsByWarehouse as Record<SurveyWarehouse, SurveyRowData[]>;
      setItemsByWh(byWh);
      setMeta({
        prevSnapDate: d.prevSnapDate || null,
        hasTodaySnapshot: Boolean(d.hasTodaySnapshot),
        todaySnapshotCount: Number(d.todaySnapshotCount) || 0,
        orderDateUsed: d.orderDateUsed || '',
        orderTotalQty: Number(d.orderTotalQty) || 0,
      });

      const nextEdits: Record<string, RowEdit> = {};
      for (const wh of SURVEY_WAREHOUSES) {
        for (const r of byWh[wh] || []) {
          const k = rowKey(wh, r.rowNo);
          if (r.savedToday) {
            const split =
              r.savedBoxes !== null && r.savedPieces !== null
                ? { boxes: String(r.savedBoxes), pieces: String(r.savedPieces) }
                : splitBagsToBoxPiece(r.savedBags || 0, r.boxQty);
            nextEdits[k] = {
              boxes: split.boxes,
              pieces: split.pieces,
              expiryDate: r.expiryDate || '',
              dirty: false,
            };
          } else {
            nextEdits[k] = {
              boxes: '',
              pieces: '',
              expiryDate: r.expiryDate || '',
              dirty: false,
            };
          }
        }
      }
      setEdits(nextEdits);
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || '조사표 불러오기 중 오류가 발생했습니다.' });
    } finally {
      setIsLoading(false);
    }
  }, [surveyDate]);

  useEffect(() => {
    void loadSurvey();
  }, [loadSurvey]);

  const getRowCalc = useCallback(
    (r: SurveyRowData) => {
      const k = rowKey(r.warehouse, r.rowNo);
      const ed = edits[k] || { boxes: '', pieces: '', expiryDate: '', dirty: false };
      const hasInput = ed.boxes.trim() !== '' || ed.pieces.trim() !== '';
      const boxesVal = parseNum(ed.boxes);
      const piecesVal = parseNum(ed.pieces);
      const totalBags = hasInput
        ? Math.round((boxesVal * (r.boxQty || 1) + piecesVal) * 100) / 100
        : null;
      const diffFromPrev =
        totalBags !== null ? Math.round((totalBags - (r.prevBags || 0)) * 100) / 100 : null;
      return { ed, hasInput, boxesVal, piecesVal, totalBags, diffFromPrev };
    },
    [edits],
  );

  const whStats = useMemo(() => {
    const out: Record<SurveyWarehouse, { total: number; entered: number; dirty: number }> = {
      부자재: { total: 0, entered: 0, dirty: 0 },
      냉장1: { total: 0, entered: 0, dirty: 0 },
      냉장2: { total: 0, entered: 0, dirty: 0 },
      냉동: { total: 0, entered: 0, dirty: 0 },
      상온: { total: 0, entered: 0, dirty: 0 },
    };
    for (const wh of SURVEY_WAREHOUSES) {
      const list = itemsByWh[wh] || [];
      out[wh].total = list.length;
      for (const r of list) {
        const c = getRowCalc(r);
        if (c.hasInput) out[wh].entered++;
        if (c.ed.dirty) out[wh].dirty++;
      }
    }
    return out;
  }, [itemsByWh, getRowCalc]);

  const totalStats = useMemo(() => {
    return WH_DISPLAY_ORDER.reduce(
      (acc, wh) => {
        acc.total += whStats[wh].total;
        acc.entered += whStats[wh].entered;
        acc.dirty += whStats[wh].dirty;
        return acc;
      },
      { total: 0, entered: 0, dirty: 0 },
    );
  }, [whStats]);

  const visibleRows = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return (itemsByWh[activeWh] || []).filter((r) => {
      if (kw && !r.name.toLowerCase().includes(kw) && !r.supplier.toLowerCase().includes(kw)) {
        return false;
      }
      if (filterMode === 'pending') return !getRowCalc(r).hasInput;
      if (filterMode === 'changed') {
        const c = getRowCalc(r);
        return c.diffFromPrev !== null && c.diffFromPrev !== 0;
      }
      if (filterMode === 'demand') return (r.totalOrderBags || 0) > 0;
      return true;
    });
  }, [itemsByWh, activeWh, keyword, filterMode, getRowCalc]);

  const updateEdit = (r: SurveyRowData, patch: Partial<RowEdit>) => {
    const k = rowKey(r.warehouse, r.rowNo);
    setEdits((prev) => {
      const cur = prev[k] || { boxes: '', pieces: '', expiryDate: '', dirty: false };
      return {
        ...prev,
        [k]: { ...cur, ...patch, dirty: true },
      };
    });
  };

  const handleFillFrom = (source: 'prev' | 'live') => {
    const list = itemsByWh[activeWh] || [];
    const label = source === 'prev' ? '전일 재고' : '현재고';
    if (!window.confirm(`[${activeWh}] 아직 입력하지 않은 빈 칸을 ${label} 값으로 채울까요?`)) {
      return;
    }
    setEdits((prev) => {
      const next = { ...prev };
      for (const r of list) {
        const k = rowKey(r.warehouse, r.rowNo);
        const cur = next[k] || { boxes: '', pieces: '', expiryDate: '', dirty: false };
        if (cur.boxes.trim() !== '' || cur.pieces.trim() !== '') continue;
        const base = source === 'prev' ? r.prevBags : (r.liveBags ?? r.prevBags);
        const split = splitBagsToBoxPiece(base || 0, r.boxQty);
        next[k] = { ...cur, boxes: split.boxes, pieces: split.pieces, dirty: true };
      }
      return next;
    });
    setBanner({ type: 'info', text: `[${activeWh}] 빈 칸을 ${label} 기준으로 채웠습니다. 실사 확인 후 저장하세요.` });
  };

  const handleSave = async (scope: 'warehouse' | 'all') => {
    const targetWhs = scope === 'warehouse' ? [activeWh] : WH_DISPLAY_ORDER;
    const payload: any[] = [];
    let zeroFilledCount = 0;
    let enteredCount = 0;
    for (const wh of targetWhs) {
      const list = itemsByWh[wh] || [];
      const hasAnyInputInWh = list.some((r) => getRowCalc(r).hasInput && r.isMatched && r.productId);
      // 전체 저장 시 한 건도 입력하지 않은 창고(예: 비조사일 부자재)는 실수로 0 덮어쓰지 않도록 보호
      const treatBlankAsZeroHere =
        blankAsZero && (scope === 'warehouse' || hasAnyInputInWh);

      for (const r of list) {
        const c = getRowCalc(r);
        if (!r.isMatched || !r.productId) continue;
        if (!c.hasInput) {
          if (!treatBlankAsZeroHere) continue;
          // 전일/현재고가 이미 0인 항목까지 불필요하게 수백 건 저장하지 않도록,
          // 이전 재고가 있었거나(유령재고 방지) 수요가 있는 항목은 반드시 0 스냅샷 기록
          const hadStock = (Number(r.prevBags) || 0) > 0 || (Number(r.liveBags) || 0) > 0;
          if (!hadStock && (Number(r.totalOrderBags) || 0) <= 0) continue;
          zeroFilledCount++;
          payload.push({
            productId: r.productId,
            productCode: r.productCode,
            warehouse: wh,
            supplier: r.supplier,
            name: r.name,
            unit: r.unit,
            boxQty: r.boxQty,
            price: r.price,
            boxes: 0,
            pieces: 0,
            totalBags: 0,
            orderBags: r.totalOrderBags || 0,
            expiryDate: '',
            remark: `${surveyDate} 화면 재고조사표 빈칸 0 처리`,
          });
          continue;
        }
        enteredCount++;
        payload.push({
          productId: r.productId,
          productCode: r.productCode,
          warehouse: wh,
          supplier: r.supplier,
          name: r.name,
          unit: r.unit,
          boxQty: r.boxQty,
          price: r.price,
          boxes: c.boxesVal,
          pieces: c.piecesVal,
          totalBags: c.totalBags ?? 0,
          orderBags: r.totalOrderBags || 0,
          expiryDate: c.ed.expiryDate || '',
        });
      }
    }
    if (payload.length === 0) {
      setBanner({ type: 'info', text: '저장할 입력 품목이 없습니다. 박스 또는 낱개 수량을 먼저 입력해 주세요.' });
      return;
    }

    const scopeLabel = scope === 'warehouse' ? activeWh : '전체 창고';
    const syncText = syncLiveInventory ? '실재고(Inventory)에도 즉시 반영됩니다.' : '조사표 스냅샷만 저장됩니다.';
    const countDetail =
      zeroFilledCount > 0
        ? `입력 ${enteredCount}건 + 빈칸 0처리 ${zeroFilledCount}건 = 총 ${payload.length}건`
        : `입력된 ${payload.length}건`;
    if (!window.confirm(`${surveyDate} [${scopeLabel}] ${countDetail}을 저장할까요?\n(${syncText})`)) {
      return;
    }

    setIsSaving(true);
    setBanner(null);
    try {
      const res = await fetch('/api/inventory/survey-save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          date: surveyDate,
          warehouse: scopeLabel,
          syncLiveInventory,
          items: payload,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setBanner({ type: 'error', text: json.error || `저장 실패 (HTTP ${res.status})` });
        return;
      }
      setBanner({ type: 'success', text: json.message || `${payload.length}건 저장 완료!` });
      await loadSurvey();
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || '저장 중 네트워크 오류가 발생했습니다.' });
    } finally {
      setIsSaving(false);
    }
  };

  const handleExcludeItem = async (r: SurveyRowData) => {
    if (!r.productId || !r.isMatched || excludingId !== null) return;
    if (
      !window.confirm(
        `[${r.name}] 품목을 '발주제외' 처리할까요?\n\n완전히 삭제되지는 않으며, 발주 화면과 재고조사표(화면·엑셀 양식)에서 숨겨집니다.\n(나중에 품목관리·삭제복구에서 언제든 다시 복구할 수 있습니다.)`,
      )
    ) {
      return;
    }
    setExcludingId(r.productId);
    setBanner(null);
    try {
      const res = await fetch('/api/inventory/survey-exclude', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId: r.productId,
          reason: '재고조사표 미사용 발주제외',
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setBanner({ type: 'error', text: json.error || `발주제외 처리 실패 (HTTP ${res.status})` });
        return;
      }
      // 다른 행의 미저장 입력값을 유지한 채 해당 품목만 화면에서 즉시 제거
      setItemsByWh((prev) => ({
        ...prev,
        [r.warehouse]: (prev[r.warehouse] || []).filter(
          (it) => !(it.productId === r.productId && it.rowNo === r.rowNo),
        ),
      }));
      setBanner({
        type: 'success',
        text: `[${r.name}] 발주제외 처리되었습니다 (발주 화면·재고조사표에서 숨김).`,
      });
    } catch (err: any) {
      setBanner({ type: 'error', text: err?.message || '발주제외 처리 중 오류가 발생했습니다.' });
    } finally {
      setExcludingId(null);
    }
  };

  const handleDownloadXlsx = async () => {
    try {
      const res = await fetch(`/api/inventory/survey-template?date=${surveyDate}&mode=blank`, {
        cache: 'no-store',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `일일_재고조사표_${surveyDate}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      setBanner({ type: 'error', text: `엑셀 다운로드 실패: ${err?.message || '오류'}` });
    }
  };

  const focusNextBox = (fromIdx: number, dir: 1 | -1) => {
    for (let i = fromIdx + dir; i >= 0 && i < visibleRows.length; i += dir) {
      const target = visibleRows[i];
      if (!target?.isMatched) continue;
      const el = boxInputRefs.current[rowKey(target.warehouse, target.rowNo)];
      if (el) {
        el.focus();
        el.select();
        return;
      }
    }
  };

  const focusNextPiece = (fromIdx: number, dir: 1 | -1) => {
    for (let i = fromIdx + dir; i >= 0 && i < visibleRows.length; i += dir) {
      const target = visibleRows[i];
      if (!target?.isMatched) continue;
      const el = pieceInputRefs.current[rowKey(target.warehouse, target.rowNo)];
      if (el) {
        el.focus();
        el.select();
        return;
      }
    }
  };

  const handleBoxKeyDown = (
    e: React.KeyboardEvent<HTMLInputElement>,
    r: SurveyRowData,
    visibleIdx: number,
  ) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      // 입수 1 품목은 봉 칸을 건너뛰고 바로 다음 줄 박스로 이동
      if ((r.boxQty || 1) <= 1) {
        focusNextBox(visibleIdx, 1);
      } else {
        const el = pieceInputRefs.current[rowKey(r.warehouse, r.rowNo)];
        el?.focus();
        el?.select();
      }
    } else if (e.key === 'ArrowRight') {
      const el = e.currentTarget;
      if (el.selectionEnd === el.value.length || el.type === 'number') {
        e.preventDefault();
        const pieceEl = pieceInputRefs.current[rowKey(r.warehouse, r.rowNo)];
        pieceEl?.focus();
        pieceEl?.select();
      }
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      focusNextBox(visibleIdx, 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      focusNextBox(visibleIdx, -1);
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      void handleSave('warehouse');
    }
  };

  const handlePieceKeyDown = (
    e: React.KeyboardEvent<HTMLInputElement>,
    r: SurveyRowData,
    visibleIdx: number,
  ) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      focusNextBox(visibleIdx, 1);
    } else if (e.key === 'ArrowLeft') {
      const el = e.currentTarget;
      if (el.selectionStart === 0 || el.type === 'number') {
        e.preventDefault();
        const boxEl = boxInputRefs.current[rowKey(r.warehouse, r.rowNo)];
        boxEl?.focus();
        boxEl?.select();
      }
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      focusNextPiece(visibleIdx, 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      focusNextPiece(visibleIdx, -1);
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      void handleSave('warehouse');
    }
  };

  const activeStat = whStats[activeWh];

  return (
    <div className="flex flex-col h-full w-full bg-slate-100 text-slate-900 overflow-hidden">
      {/* 1. 상단 헤더 & 액션바 */}
      <div className="shrink-0 bg-white border-b border-slate-300 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-[16px] font-black text-slate-900 tracking-tight">
            일일 재고조사표 직접 입력
          </h2>
          {onSwitchToLegacy && (
            <button
              type="button"
              onClick={onSwitchToLegacy}
              className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 text-[12px] font-bold text-slate-700 cursor-pointer"
            >
              기존 실사(장부비교)로 전환
            </button>
          )}
          <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-300 text-[12.5px] font-bold text-slate-700">
            <Calendar className="w-3.5 h-3.5 text-slate-500" />
            <span>조사일</span>
            <input
              type="date"
              value={surveyDate}
              onChange={(e) => e.target.value && setSurveyDate(e.target.value)}
              className="bg-transparent font-mono font-bold text-slate-900 focus:outline-none cursor-pointer"
            />
          </label>
          <div className="flex items-center gap-2 text-[12px] text-slate-600 font-medium">
            {meta.prevSnapDate && (
              <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200">
                전일 기준: <strong className="font-mono text-slate-800">{meta.prevSnapDate}</strong>
              </span>
            )}
            {meta.orderDateUsed && (
              <span className="px-2 py-0.5 rounded bg-blue-50 border border-blue-200 text-blue-800">
                수주 반영: <strong className="font-mono">{meta.orderDateUsed}</strong>
              </span>
            )}
            {meta.hasTodaySnapshot && (
              <span className="px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold">
                당일 저장본 {meta.todaySnapshotCount}건 있음
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-300 text-[12px] font-bold text-amber-900 cursor-pointer select-none"
            title="체크 시 조사한 창고의 빈 칸(전일 재고 있던 품목·수요 품목)을 자동으로 0으로 저장해 유령 재고가 남지 않게 합니다. 전체 저장 시 1건도 입력하지 않은 창고(예: 비조사일 부자재)는 보호됩니다."
          >
            <input
              type="checkbox"
              checked={blankAsZero}
              onChange={(e) => setBlankAsZero(e.target.checked)}
              className="w-3.5 h-3.5 accent-amber-600"
            />
            <span>빈 칸 0으로 저장</span>
          </label>
          <label
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-300 text-[12px] font-bold text-slate-700 cursor-pointer select-none"
            title="체크 시 현재고(Inventory)에도 즉시 반영됩니다."
          >
            <input
              type="checkbox"
              checked={syncLiveInventory}
              onChange={(e) => setSyncLiveInventory(e.target.checked)}
              className="w-3.5 h-3.5 accent-blue-700"
            />
            <span>실재고 즉시 반영</span>
          </label>
          <button
            type="button"
            onClick={() => void handleDownloadXlsx()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-[12.5px] font-bold text-slate-700 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>엑셀 양식</span>
          </button>
          <button
            type="button"
            onClick={() => void loadSurvey()}
            disabled={isLoading || isSaving}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-[12.5px] font-bold text-slate-700 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>새로고침</span>
          </button>
          <button
            type="button"
            onClick={() => void handleSave('warehouse')}
            disabled={isLoading || isSaving}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-[12.5px] font-bold cursor-pointer disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            <span>
              {activeWh} 저장 ({activeStat.entered})
            </span>
          </button>
          <button
            type="button"
            onClick={() => void handleSave('all')}
            disabled={isLoading || isSaving}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[12.5px] font-bold cursor-pointer disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            <span>
              전체 저장 ({totalStats.entered}/{totalStats.total})
            </span>
          </button>
        </div>
      </div>

      {/* 알림 배너 */}
      {banner && (
        <div
          className={`shrink-0 px-4 py-2 text-[13px] font-bold flex items-center justify-between border-b ${
            banner.type === 'success'
              ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
              : banner.type === 'error'
                ? 'bg-rose-50 text-rose-900 border-rose-200'
                : 'bg-blue-50 text-blue-900 border-blue-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {banner.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            )}
            <span>{banner.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="text-slate-400 hover:text-slate-700 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 2. 창고 탭 + 검색/필터 + 빠른채우기 바 */}
      <div className="shrink-0 bg-slate-50 border-b border-slate-300 px-4 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {WH_DISPLAY_ORDER.map((wh) => {
            const st = whStats[wh];
            const isAct = activeWh === wh;
            return (
              <button
                key={wh}
                type="button"
                onClick={() => setActiveWh(wh)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[13px] font-bold border transition cursor-pointer ${
                  isAct
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                }`}
              >
                <span>{wh}</span>
                <span
                  className={`font-mono text-[11.5px] ${
                    isAct ? 'text-slate-300' : 'text-slate-500'
                  }`}
                >
                  {st.entered}/{st.total}
                </span>
                {st.dirty > 0 && (
                  <span
                    className={`w-2 h-2 rounded-full ${isAct ? 'bg-amber-300' : 'bg-amber-500'}`}
                    title={`미저장 수정 ${st.dirty}건`}
                  />
                )}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="relative w-52">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="품명 / 거래처 검색"
              className="w-full pl-8 pr-7 py-1.5 bg-white border border-slate-300 rounded-lg text-[12.5px] text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            />
            {keyword && (
              <button
                type="button"
                onClick={() => setKeyword('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="inline-flex items-center bg-white border border-slate-300 rounded-lg p-0.5 text-[12px]">
            {(
              [
                ['all', '전체'],
                ['pending', '미입력'],
                ['changed', '전일차이'],
                ['demand', '금일소요'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setFilterMode(k)}
                className={`px-2 py-1 rounded font-bold cursor-pointer ${
                  filterMode === k
                    ? 'bg-slate-800 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => handleFillFrom('prev')}
            className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-[12px] font-bold text-slate-700 cursor-pointer"
            title="아직 비어 있는 칸에만 전일 재고조사 값을 채웁니다"
          >
            전일값 채우기
          </button>
          <button
            type="button"
            onClick={() => handleFillFrom('live')}
            className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-[12px] font-bold text-slate-700 cursor-pointer"
            title="아직 비어 있는 칸에만 현재 시스템 재고를 채웁니다"
          >
            현재고 채우기
          </button>
          {activeStat.dirty > 0 && (
            <button
              type="button"
              onClick={() => void loadSurvey()}
              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-white hover:bg-rose-50 border border-slate-300 text-[12px] font-bold text-slate-600 hover:text-rose-700 cursor-pointer"
              title="저장하지 않은 입력 되돌리기"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* 3. 조사표 메인 테이블 (가로 스크롤 없음 · 큰 글씨 · Enter로 빠른 입력) */}
      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden bg-white">
        {isLoading ? (
          <div className="h-full flex flex-col items-center justify-center gap-2 text-slate-500">
            <RefreshCw className="w-7 h-7 animate-spin text-blue-600" />
            <div className="text-[15px] font-bold">신양식 재고조사표를 불러오는 중입니다...</div>
          </div>
        ) : (
          <table className="w-full table-fixed border-collapse text-left">
            <colgroup>
              <col className="w-[4%]" />
              <col className="w-[28%]" />
              <col className="w-[5%]" />
              <col className="w-[6.5%]" />
              <col className="w-[9%]" />
              <col className="w-[9%]" />
              <col className="w-[8%]" />
              <col className="w-[6%]" />
              <col className="w-[18.5%]" />
              <col className="w-[6%]" />
            </colgroup>
            <thead className="sticky top-0 z-10 bg-slate-100 border-b-2 border-slate-300 text-[13.5px] font-extrabold text-slate-800 select-none">
              <tr>
                <th className="py-3 px-1 text-center">No</th>
                <th className="py-3 px-2.5">원재료명 · 거래처</th>
                <th className="py-3 px-1.5 text-right">입수</th>
                <th className="py-3 px-2 text-right">전일</th>
                <th className="py-3 px-2 text-center bg-blue-50 text-blue-900 border-x border-blue-200">
                  박스
                </th>
                <th className="py-3 px-2 text-center bg-blue-50 text-blue-900 border-r border-blue-200">
                  봉(낱개)
                </th>
                <th className="py-3 px-2.5 text-right bg-slate-200/80 text-slate-900">
                  합계(봉)
                </th>
                <th className="py-3 px-2 text-right">증감</th>
                <th className="py-3 px-2.5">금일소요 · 투입 완제품</th>
                <th className="py-3 px-1 text-center">제외</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {visibleRows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-16 text-center text-[15px] text-slate-500 font-bold">
                    조건에 맞는 품목이 없습니다.
                  </td>
                </tr>
              ) : (
                visibleRows.map((r, idx) => {
                  const k = rowKey(r.warehouse, r.rowNo);
                  const c = getRowCalc(r);
                  const bomSummary = r.orderBoms
                    .slice(0, 2)
                    .map((b) => `${b.parent} (${fmtNum(b.bags, 1)})`)
                    .join(', ');
                  const bomMore = r.orderBoms.length > 2 ? ` 외 ${r.orderBoms.length - 2}` : '';
                  const bomTitle = r.orderBoms
                    .map(
                      (b) =>
                        `${b.parent}: ${b.orderQty.toLocaleString()}개 → ${b.rawDisplay} (${fmtNum(b.bags, 2)}봉)`,
                    )
                    .join('\n');
                  const liveHint =
                    r.liveBags !== null ? splitBagsToBoxPiece(r.liveBags, r.boxQty) : null;

                  return (
                    <tr
                      key={k}
                      className={`${
                        !r.isMatched
                          ? 'bg-amber-50/40'
                          : c.ed.dirty
                            ? 'bg-blue-50/45'
                            : idx % 2 === 1
                              ? 'bg-slate-50/60'
                              : 'bg-white'
                      } hover:bg-slate-100/80 transition-colors`}
                    >
                      <td className="py-2.5 px-1 text-center font-mono text-[13px] font-semibold text-slate-400">
                        {r.rowNo}
                      </td>
                      <td className="py-2.5 px-2.5 min-w-0 overflow-hidden">
                        <div
                          className="text-[15.5px] font-black text-slate-900 leading-snug break-words"
                          title={r.name}
                        >
                          {r.name}
                          {!r.isMatched && (
                            <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[11px] font-bold align-middle">
                              미연결
                            </span>
                          )}
                        </div>
                        <div className="text-[12.5px] font-medium text-slate-500 mt-0.5 truncate" title={r.supplier}>
                          {r.supplier || '-'}
                        </div>
                        {r.replacementNote && (
                          <div
                            className="inline-flex items-center gap-1 mt-1 px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-900 text-[11.5px] font-bold leading-tight"
                            title={r.replacementNote}
                          >
                            <span>↳ {r.replacementNote}</span>
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-1.5 text-right font-mono text-[14.5px] font-bold text-slate-600">
                        {r.boxQty}
                      </td>
                      <td
                        className="py-2.5 px-2 text-right font-mono text-[15px] font-bold text-slate-700"
                        title={
                          r.liveBags !== null
                            ? `전일 스냅샷: ${fmtNum(r.prevBags)} / 현재고: ${fmtNum(r.liveBags)}`
                            : undefined
                        }
                      >
                        {fmtNum(r.prevBags)}
                      </td>
                      <td className="py-2 px-1.5 border-x border-slate-200 bg-blue-50/25 overflow-hidden">
                        <input
                          ref={(el) => {
                            boxInputRefs.current[k] = el;
                          }}
                          type="number"
                          inputMode="decimal"
                          min={0}
                          step="any"
                          disabled={!r.isMatched}
                          value={c.ed.boxes}
                          placeholder={liveHint ? liveHint.boxes : '-'}
                          onChange={(e) => updateEdit(r, { boxes: e.target.value })}
                          onKeyDown={(e) => handleBoxKeyDown(e, r, idx)}
                          onFocus={(e) => e.target.select()}
                          className="w-full box-border px-2 py-1.5 text-right font-mono text-[17px] font-extrabold text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 disabled:bg-slate-100"
                        />
                      </td>
                      <td className="py-2 px-1.5 border-r border-slate-200 bg-blue-50/25 overflow-hidden">
                        <input
                          ref={(el) => {
                            pieceInputRefs.current[k] = el;
                          }}
                          type="number"
                          inputMode="decimal"
                          min={0}
                          step="any"
                          disabled={!r.isMatched}
                          value={c.ed.pieces}
                          placeholder={liveHint ? liveHint.pieces : '-'}
                          onChange={(e) => updateEdit(r, { pieces: e.target.value })}
                          onKeyDown={(e) => handlePieceKeyDown(e, r, idx)}
                          onFocus={(e) => e.target.select()}
                          className="w-full box-border px-2 py-1.5 text-right font-mono text-[17px] font-extrabold text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 disabled:bg-slate-100"
                        />
                      </td>
                      <td className="py-2.5 px-2.5 text-right font-mono text-[17px] font-black text-slate-900 bg-slate-100/80">
                        {c.totalBags !== null ? fmtNum(c.totalBags) : '-'}
                      </td>
                      <td
                        className={`py-2.5 px-2 text-right font-mono text-[14.5px] font-extrabold ${
                          c.diffFromPrev === null || c.diffFromPrev === 0
                            ? 'text-slate-400'
                            : c.diffFromPrev < 0
                              ? 'text-slate-700'
                              : 'text-blue-700'
                        }`}
                      >
                        {c.diffFromPrev === null
                          ? '-'
                          : c.diffFromPrev > 0
                            ? `+${fmtNum(c.diffFromPrev)}`
                            : fmtNum(c.diffFromPrev)}
                      </td>
                      <td className="py-2.5 px-2.5 min-w-0 overflow-hidden" title={bomTitle || undefined}>
                        <div className="text-[14.5px] font-mono font-extrabold text-slate-800 leading-tight">
                          {r.totalOrderBags > 0 ? `${fmtNum(r.totalOrderBags, 2)} 봉` : '-'}
                        </div>
                        {bomSummary && (
                          <div className="text-[12.5px] text-slate-600 leading-snug mt-0.5 line-clamp-2 break-words">
                            {bomSummary}
                            {bomMore}
                          </div>
                        )}
                      </td>
                      <td className="py-2 px-1 text-center">
                        {r.isMatched && r.productId ? (
                          <button
                            type="button"
                            tabIndex={-1}
                            disabled={excludingId === r.productId}
                            onClick={() => void handleExcludeItem(r)}
                            title="완전 삭제하지 않고 발주제외 처리 (발주·조사표에서 숨김)"
                            className="inline-flex items-center justify-center gap-0.5 px-2 py-1.5 rounded-md border border-slate-200 bg-white hover:bg-rose-50 hover:border-rose-300 hover:text-rose-700 text-slate-500 text-[12px] font-bold transition cursor-pointer disabled:opacity-40 whitespace-nowrap"
                          >
                            <EyeOff className="w-3.5 h-3.5" />
                            <span>제외</span>
                          </button>
                        ) : (
                          <span className="text-slate-300 text-[12px]">-</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        )}
      </div>

      {/* 4. 하단 상태 바 */}
      <div className="shrink-0 bg-slate-50 border-t border-slate-300 px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-[12.5px] text-slate-600">
        <div className="flex items-center gap-3">
          <span>
            현재 창고 <strong className="text-slate-900">{activeWh}</strong>: 표시{' '}
            <strong className="font-mono text-slate-900">{visibleRows.length}</strong>건 · 입력{' '}
            <strong className="font-mono text-blue-700">{activeStat.entered}</strong> /{' '}
            <strong className="font-mono text-slate-900">{activeStat.total}</strong>건
          </span>
          {activeStat.dirty > 0 && (
            <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 font-bold text-[11.5px]">
              미저장 수정 {activeStat.dirty}건
            </span>
          )}
        </div>
        <div className="text-[12px] text-slate-500">
          키보드: <strong>Enter</strong> 박스 → 봉 → 다음 줄 박스 <em>(입수 1은 바로 다음 줄)</em> · <strong>↑↓</strong> 위아래 · <strong>←→</strong> 박스↔봉 · <strong>Ctrl/⌘+S</strong> 저장
        </div>
      </div>
    </div>
  );
};

'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Calendar,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Phone,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import { useTabs } from '@/context/TabContext';
import { getMenuItemById } from '@/config/menuConfig';
import type {
  ChangeoverBucket,
  ChangeoverDisposal,
  ChangeoverEventSummary,
  ChangeoverEventType,
  ChangeoverMaterialAction,
  ChangeoverMaterialRow,
  ChangeoverPlanResult,
  VendorCancelGroup,
} from '@/lib/gfs/menuChangeover';

type TabKey = 'all' | 'delete_exclusive' | 'renewal_pending' | 'renewal_phaseout' | 'shared_change' | 'cancel_pos';

const BUCKET_META: Record<
  ChangeoverBucket,
  { label: string; badge: string; dot: string; rowTint: string }
> = {
  delete_exclusive: {
    label: '완전 종료',
    badge: 'bg-rose-100 text-rose-800 border-rose-300',
    dot: 'bg-rose-500',
    rowTint: 'bg-rose-50/25',
  },
  renewal_phaseout: {
    label: '리뉴얼 변경',
    badge: 'bg-orange-100 text-orange-800 border-orange-300',
    dot: 'bg-orange-500',
    rowTint: 'bg-orange-50/20',
  },
  renewal_pending: {
    label: '리뉴얼 미확인',
    badge: 'bg-amber-100 text-amber-900 border-amber-300',
    dot: 'bg-amber-500',
    rowTint: 'bg-amber-50/25',
  },
  shared_change: {
    label: '공용 변동',
    badge: 'bg-sky-100 text-sky-800 border-sky-300',
    dot: 'bg-sky-500',
    rowTint: '',
  },
  renewal_keep: {
    label: '리뉴얼 유지',
    badge: 'bg-emerald-100 text-emerald-800 border-emerald-300',
    dot: 'bg-emerald-500',
    rowTint: 'bg-emerald-50/15',
  },
};

const DISPOSAL_OPTIONS: Array<{ value: ChangeoverDisposal; label: string }> = [
  { value: 'none', label: '미지정' },
  { value: 'vendor_cancel', label: '업체 취소' },
  { value: 'reassign', label: '타메뉴 전용' },
  { value: 'hq_compensation', label: '본사 보상' },
  { value: 'discard', label: '폐기 예정' },
];

function fmtWon(v: number): string {
  if (!Number.isFinite(v) || v <= 0) return '₩0';
  if (v >= 10000) return `₩${Math.round(v / 10000).toLocaleString()}만`;
  return `₩${Math.round(v).toLocaleString()}`;
}

function fmtWonFull(v: number): string {
  return `₩${Math.round(v || 0).toLocaleString()}`;
}

function buildPrintHtml(data: ChangeoverPlanResult): string {
  const esc = (s: unknown) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

  const eventLines = data.events
    .filter((e) => e.event.status === 'active')
    .map(
      (e) =>
        `<span class="ev-chip ${e.event.type === 'delete' ? 'del' : 'ren'}">${
          e.event.type === 'delete' ? '삭제' : '리뉴얼'
        } · ${esc(e.event.menuName)} (${esc(e.event.cutoffDate.slice(5))}, D-${e.remainingDays})</span>`
    )
    .join(' ');

  const rowsHtml = data.rows
    .map((r) => {
      const bm = BUCKET_META[r.bucket];
      const poText =
        r.cancelablePos.length > 0
          ? r.cancelablePos.map((p) => `${p.deliveryDate.slice(5)} ${p.remainBoxes}박`).join(', ')
          : r.openPos.length > 0
          ? `유지 ${r.openPos.length}건`
          : '-';
      return `<tr>
        <td class="c">${esc(bm.label)}</td>
        <td><b>${esc(r.name)}</b><div class="sub">${esc(r.partnerName)} · ${esc(r.orderCycle)}</div></td>
        <td class="r">${r.currentStock} / ${r.totalDailyUsage}</td>
        <td class="r">${r.stockDaysCurrent ?? '-'}일</td>
        <td class="r">${r.bucket === 'shared_change' ? `-${r.dropPct}%` : `${r.excessBoxesAtCutoff}박 남음`}</td>
        <td class="c">${esc(poText)}</td>
        <td class="r">${r.cancelableValue > 0 ? fmtWonFull(r.cancelableValue) : r.excessValueAtCutoff > 0 && r.bucket !== 'shared_change' ? fmtWonFull(r.excessValueAtCutoff) : '-'}</td>
        <td>${esc(r.actionHint)}</td>
      </tr>`;
    })
    .join('');

  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<title>메뉴 전환·단종 발주관리 (${esc(data.asOfDate)})</title>
<style>
  @page { size: A4 landscape; margin: 8mm 8mm; }
  * { box-sizing: border-box; font-family: 'Malgun Gothic','Apple SD Gothic Neo',sans-serif; }
  body { margin: 0; color: #0f172a; font-size: 9.5px; }
  .hd { display: flex; justify-content: space-between; align-items: center; background: #0f172a; color: #fff; padding: 8px 12px; border-radius: 6px; margin-bottom: 6px; }
  .hd h1 { margin: 0; font-size: 14px; }
  .ev-chip { display: inline-block; padding: 2px 6px; border-radius: 99px; font-size: 9px; font-weight: 700; margin-left: 4px; }
  .ev-chip.del { background: #ffe4e6; color: #9f1239; }
  .ev-chip.ren { background: #fef3c7; color: #92400e; }
  .kpis { display: flex; gap: 6px; margin-bottom: 6px; }
  .kpi { flex: 1; border: 1px solid #cbd5e1; border-radius: 5px; padding: 5px 8px; background: #f8fafc; }
  .kpi b { display: block; font-size: 12.5px; color: #0f172a; margin-top: 2px; }
  table { width: 100%; border-collapse: collapse; }
  th { background: #1e293b; color: #fff; padding: 4px 5px; border: 1px solid #334155; font-size: 9px; }
  td { padding: 3.5px 5px; border: 1px solid #cbd5e1; vertical-align: middle; }
  tr:nth-child(even) td { background: #f8fafc; }
  .c { text-align: center; }
  .r { text-align: right; font-variant-numeric: tabular-nums; }
  .sub { font-size: 8px; color: #475569; }
</style>
</head>
<body>
  <div class="hd">
    <h1>메뉴 전환 · 단종 발주관리 대장</h1>
    <div>기준일 ${esc(data.asOfDate)} (수주 ${esc(data.orderDateUsed)}) ${eventLines}</div>
  </div>
  <div class="kpis">
    <div class="kpi">취소 권고 PO<b>${data.kpis.cancelablePoCount}건 (${fmtWonFull(data.kpis.cancelableValue)})</b></div>
    <div class="kpi">종료 전용 잔여 리스크<b>${data.kpis.deleteExclusiveCount}종 (${fmtWonFull(data.kpis.deleteExcessValue)})</b></div>
    <div class="kpi">리뉴얼 미확인<b>${data.kpis.renewalPendingCount}종</b></div>
    <div class="kpi">공용 15%+ 감량 주의<b>${data.kpis.sharedChangeCount}종</b></div>
  </div>
  <table>
    <thead>
      <tr>
        <th style="width:70px;">구분</th>
        <th style="width:205px;">품목 / 업체</th>
        <th style="width:78px;">재고/일사용</th>
        <th style="width:46px;">유지일</th>
        <th style="width:74px;">종료일 잔여/변동</th>
        <th style="width:110px;">취소대상 PO</th>
        <th style="width:82px;">절감/리스크액</th>
        <th>권장 조치</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>
  <script>window.onload = () => setTimeout(() => window.print(), 200);</script>
</body>
</html>`;
}

export const MenuChangeoverView: React.FC = () => {
  const { openTab } = useTabs();
  const [data, setData] = useState<ChangeoverPlanResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<number | string | null>(null);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [activeTab, setActiveTab] = useState<TabKey>('all');
  const [eventFilterId, setEventFilterId] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [selectedRowId, setSelectedRowId] = useState<number | null>(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [newForm, setNewForm] = useState({
    bomHeaderId: '',
    type: 'delete' as ChangeoverEventType,
    cutoffDate: '2026-12-29',
    newMenuName: '',
    note: '',
  });
  const [copiedVendor, setCopiedVendor] = useState('');

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 2600);
  }, []);

  const fetchPlan = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/purchase/menu-changeover', { cache: 'no-store' });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || '조회 실패');
      setData(json.data);
    } catch (err: any) {
      setError(err?.message || '데이터를 불러오지 못했습니다.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchPlan();
  }, [fetchPlan]);

  const handleUpdateDecision = useCallback(
    async (
      productId: number,
      patch: { action?: ChangeoverMaterialAction; disposal?: ChangeoverDisposal; note?: string }
    ) => {
      setSavingId(productId);
      try {
        const res = await fetch('/api/purchase/menu-changeover', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ productId, ...patch, asOfDate: data?.asOfDate }),
        });
        const json = await res.json();
        if (!json.success) throw new Error(json.error || '저장 실패');
        setData(json.data);
        showToast('결정 사항이 저장되어 발주 계산에 반영되었습니다.');
      } catch (err: any) {
        showToast(`오류: ${err?.message || '저장 실패'}`);
      } finally {
        setSavingId(null);
      }
    },
    [data?.asOfDate, showToast]
  );

  const handleAddEvent = useCallback(async () => {
    if (!newForm.bomHeaderId) {
      showToast('대상 메뉴를 선택해주세요.');
      return;
    }
    setSavingId('add');
    try {
      const res = await fetch('/api/purchase/menu-changeover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'create-event',
          bomHeaderId: Number(newForm.bomHeaderId),
          type: newForm.type,
          cutoffDate: newForm.cutoffDate,
          newMenuName: newForm.newMenuName,
          note: newForm.note,
        }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || '등록 실패');
      setData(json.data);
      setShowAddModal(false);
      setNewForm({ bomHeaderId: '', type: 'delete', cutoffDate: '2026-12-29', newMenuName: '', note: '' });
      showToast('메뉴 변경 일정이 등록되었습니다.');
    } catch (err: any) {
      showToast(`오류: ${err?.message || '등록 실패'}`);
    } finally {
      setSavingId(null);
    }
  }, [newForm, showToast]);

  const handleEventLifecycle = useCallback(
    async (ev: ChangeoverEventSummary, mode: 'finalize' | 'restore' | 'delete') => {
      const confirmMsg =
        mode === 'finalize'
          ? `[${ev.event.menuName}] BOM을 비활성화하고 전환을 확정할까요?\n(언제든 복구 가능합니다)`
          : mode === 'restore'
          ? `[${ev.event.menuName}] BOM을 다시 활성화할까요?`
          : `[${ev.event.menuName}] 전환 이벤트를 목록에서 삭제할까요?\n(BOM은 변경되지 않습니다)`;
      if (!window.confirm(confirmMsg)) return;
      setSavingId(ev.event.id);
      try {
        const res =
          mode === 'delete'
            ? await fetch(`/api/purchase/menu-changeover?id=${encodeURIComponent(ev.event.id)}`, {
                method: 'DELETE',
              })
            : await fetch('/api/purchase/menu-changeover', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ mode, eventId: ev.event.id }),
              });
        const json = await res.json();
        if (!json.success) throw new Error(json.error || '처리 실패');
        setData(json.data);
        showToast(
          mode === 'finalize'
            ? '전환 확정 및 BOM 비활성화 완료'
            : mode === 'restore'
            ? 'BOM이 다시 활성화되었습니다'
            : '이벤트가 삭제되었습니다'
        );
      } catch (err: any) {
        showToast(`오류: ${err?.message || '처리 실패'}`);
      } finally {
        setSavingId(null);
      }
    },
    [showToast]
  );

  const handleCopyVendorText = useCallback(
    async (grp: VendorCancelGroup) => {
      try {
        await navigator.clipboard.writeText(grp.copyText);
        setCopiedVendor(grp.partnerName);
        showToast(`[${grp.partnerName}] 취소 요청 문구가 복사되었습니다.`);
        setTimeout(() => setCopiedVendor(''), 2000);
      } catch {
        showToast('복사에 실패했습니다. 브라우저 권한을 확인해주세요.');
      }
    },
    [showToast]
  );

  const handlePrintA4 = useCallback(() => {
    if (!data) return;
    const win = window.open('', '_blank', 'width=1200,height=800');
    if (!win) {
      showToast('팝업 차단을 해제한 뒤 다시 눌러주세요.');
      return;
    }
    win.document.open();
    win.document.write(buildPrintHtml(data));
    win.document.close();
  }, [data, showToast]);

  const navigateTo = useCallback(
    (menuId: string) => {
      const item = getMenuItemById(menuId);
      if (item) openTab(item);
    },
    [openTab]
  );

  const filteredRows = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    return data.rows.filter((r) => {
      if (eventFilterId !== 'all' && !r.affectedMenus.some((m) => m.eventId === eventFilterId)) {
        return false;
      }
      if (activeTab === 'delete_exclusive' && r.bucket !== 'delete_exclusive') return false;
      if (activeTab === 'renewal_pending' && r.bucket !== 'renewal_pending') return false;
      if (activeTab === 'renewal_phaseout' && r.bucket !== 'renewal_phaseout') return false;
      if (activeTab === 'shared_change' && r.bucket !== 'shared_change') return false;
      if (activeTab === 'cancel_pos' && r.cancelablePos.length === 0) return false;
      if (q) {
        const hay = `${r.name} ${r.partnerName} ${r.productCode} ${r.actionHint}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data, activeTab, eventFilterId, search]);

  const selectedRow: ChangeoverMaterialRow | null = useMemo(() => {
    if (!data || !selectedRowId) return null;
    return data.rows.find((r) => r.productId === selectedRowId) || null;
  }, [data, selectedRowId]);

  const renderRunwayStrip = (row: ChangeoverMaterialRow) => {
    const days = row.runway.slice(0, 8);
    if (days.length === 0) return null;
    const maxAbs = Math.max(
      1,
      row.currentStock,
      ...days.map((d) => Math.max(0, d.endQty))
    );
    return (
      <div className="flex items-end gap-0.5 h-7 min-w-[116px]" title={`일별 예상 재고 (${days[0].date.slice(5)} ~ ${days[days.length - 1].date.slice(5)})`}>
        {days.map((d) => {
          const pct = Math.max(10, Math.min(100, Math.round((Math.max(0, d.endQty) / maxAbs) * 100)));
          const barCls = d.isStockout
            ? 'bg-rose-500'
            : d.isAfterCutoff
            ? 'bg-slate-300'
            : d.deliveredPos.length > 0
            ? 'bg-blue-500'
            : row.bucket === 'delete_exclusive'
            ? 'bg-rose-400'
            : row.bucket === 'renewal_phaseout'
            ? 'bg-orange-400'
            : row.bucket === 'renewal_pending'
            ? 'bg-amber-400'
            : 'bg-teal-500';
          return (
            <div key={d.date} className="flex-1 flex flex-col items-center justify-end h-full">
              <div
                className={`w-full rounded-t-[2px] ${barCls} ${d.isAfterCutoff ? 'opacity-65' : ''}`}
                style={{ height: d.isStockout ? '28%' : `${pct}%` }}
                title={`${d.label}: 기초 ${d.startQty} + 입고 ${d.inQty} - 사용 ${d.useQty} = ${d.endQty}`}
              />
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div className="h-full flex flex-col bg-slate-50 text-slate-900 overflow-hidden">
      {/* Header */}
      <div className="shrink-0 bg-gradient-to-r from-slate-900 via-slate-800 to-indigo-950 text-white px-5 py-3.5 shadow-md">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-indigo-500/25 border border-indigo-400/40 flex items-center justify-center">
              <ArrowRightLeft className="w-5 h-5 text-indigo-200" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-[17px] font-black tracking-tight">메뉴 전환 · 단종 발주관리</h1>
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-400/20 text-amber-200 border border-amber-300/40">
                  Phase 1 · 전환 오버레이
                </span>
              </div>
              <p className="text-[12px] text-slate-300 mt-0.5">
                기존 BOM은 종료일까지 보호하면서 발주량 감량 · 공용 자재 차감 · 취소 대상 PO를 한 번에 관리합니다.
                {data && (
                  <span className="ml-2 text-indigo-200 font-semibold">
                    기준 {data.asOfDate} (수주 {data.orderDateUsed})
                  </span>
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => navigateTo('pur-mat-order-day')}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-[12.5px] font-bold border border-white/15 transition-colors cursor-pointer"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              자재발주(요일별)
            </button>
            <button
              type="button"
              onClick={() => setShowAddModal(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-[12.5px] font-bold shadow-sm transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              메뉴 변경 등록
            </button>
            <button
              type="button"
              onClick={handlePrintA4}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-[12.5px] font-bold border border-white/15 transition-colors cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              A4 인쇄
            </button>
            <button
              type="button"
              onClick={fetchPlan}
              disabled={loading}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-[12.5px] font-bold border border-white/15 transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              새로고침
            </button>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto px-5 py-3.5 space-y-3">
        {error && (
          <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-[13px] font-semibold flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            {error}
          </div>
        )}

        {/* Active Event Cards Strip */}
        {data && (
          <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-2.5">
            {data.events.map((ev) => {
              const isSelected = eventFilterId === ev.event.id;
              const isDel = ev.event.type === 'delete';
              const isDone = ev.event.status === 'finalized';
              return (
                <div
                  key={ev.event.id}
                  onClick={() => setEventFilterId(isSelected ? 'all' : ev.event.id)}
                  className={`rounded-xl border px-3.5 py-2.5 cursor-pointer transition-all shadow-sm ${
                    isSelected
                      ? 'bg-indigo-50 border-indigo-400 ring-2 ring-indigo-200'
                      : isDone
                      ? 'bg-slate-100 border-slate-200 opacity-75'
                      : 'bg-white border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span
                          className={`text-[11px] font-black px-2 py-0.5 rounded-full border ${
                            isDone
                              ? 'bg-slate-200 text-slate-700 border-slate-300'
                              : isDel
                              ? 'bg-rose-100 text-rose-800 border-rose-300'
                              : 'bg-amber-100 text-amber-900 border-amber-300'
                          }`}
                        >
                          {isDone ? '전환완료' : isDel ? '완전 삭제' : '리뉴얼'}
                        </span>
                        <span className="text-[11.5px] font-bold text-slate-600 inline-flex items-center gap-1">
                          <Calendar className="w-3 h-3" />
                          {ev.event.cutoffDate.slice(5)}
                          {!isDone && (
                            <span className="font-black text-indigo-700">
                              (D-{ev.remainingDays})
                            </span>
                          )}
                        </span>
                      </div>
                      <h3 className="text-[14.5px] font-black text-slate-900 mt-1 truncate">
                        {ev.event.menuName}
                      </h3>
                      <p className="text-[12px] text-slate-500 mt-0.5">
                        최근 평균 <b className="text-slate-800">{ev.recentAvgQty.toLocaleString()}개/일</b> ·
                        취소PO <b className="text-rose-700">{ev.cancelablePoCount}건</b> ·
                        {ev.pendingCount > 0 ? (
                          <span className="text-amber-700 font-bold"> 미확인 {ev.pendingCount}종</span>
                        ) : (
                          <span> 전용잔여 <b className="text-slate-800">{fmtWon(ev.excessValueAtCutoff)}</b></span>
                        )}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                      {!isDone ? (
                        <button
                          type="button"
                          onClick={() => handleEventLifecycle(ev, 'finalize')}
                          disabled={savingId === ev.event.id}
                          title="종료일 이후 BOM 비활성화 확정"
                          className="px-2 py-1 rounded-md text-[11px] font-bold bg-slate-900 text-white hover:bg-slate-700 cursor-pointer"
                        >
                          확정
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleEventLifecycle(ev, 'restore')}
                          disabled={savingId === ev.event.id}
                          title="BOM 다시 활성화"
                          className="p-1.5 rounded-md bg-emerald-100 text-emerald-800 hover:bg-emerald-200 cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleEventLifecycle(ev, 'delete')}
                        disabled={savingId === ev.event.id}
                        title="목록에서 제거 (BOM 유지)"
                        className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* 4 Clickable KPI Cards */}
        {data && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
            <button
              type="button"
              onClick={() => setActiveTab('cancel_pos')}
              className={`text-left rounded-xl p-3 border transition-all cursor-pointer shadow-sm ${
                activeTab === 'cancel_pos'
                  ? 'bg-rose-600 text-white border-rose-700'
                  : 'bg-white border-rose-200 hover:border-rose-400'
              }`}
            >
              <div className={`text-[12px] font-bold ${activeTab === 'cancel_pos' ? 'text-rose-100' : 'text-rose-700'}`}>
                취소·보류 권고 PO
              </div>
              <div className="flex items-baseline gap-2 mt-1">
                <span className="text-[22px] font-black tabular-nums">{data.kpis.cancelablePoCount}건</span>
                <span className={`text-[13px] font-bold ${activeTab === 'cancel_pos' ? 'text-rose-100' : 'text-slate-600'}`}>
                  {fmtWon(data.kpis.cancelableValue)} 절감
                </span>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('delete_exclusive')}
              className={`text-left rounded-xl p-3 border transition-all cursor-pointer shadow-sm ${
                activeTab === 'delete_exclusive'
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white border-slate-200 hover:border-slate-400'
              }`}
            >
              <div className={`text-[12px] font-bold ${activeTab === 'delete_exclusive' ? 'text-slate-300' : 'text-slate-600'}`}>
                완전 종료 전용 잔여
              </div>
              <div className="flex items-baseline gap-2 mt-1">
                <span className="text-[22px] font-black tabular-nums">{data.kpis.deleteExclusiveCount}종</span>
                <span className={`text-[13px] font-bold ${activeTab === 'delete_exclusive' ? 'text-rose-300' : 'text-rose-700'}`}>
                  {fmtWon(data.kpis.deleteExcessValue)} 리스크
                </span>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('renewal_pending')}
              className={`text-left rounded-xl p-3 border transition-all cursor-pointer shadow-sm ${
                activeTab === 'renewal_pending'
                  ? 'bg-amber-500 text-white border-amber-600'
                  : 'bg-white border-amber-200 hover:border-amber-400'
              }`}
            >
              <div className={`text-[12px] font-bold ${activeTab === 'renewal_pending' ? 'text-amber-50' : 'text-amber-800'}`}>
                리뉴얼 미확인 (보류)
              </div>
              <div className="flex items-baseline gap-2 mt-1">
                <span className="text-[22px] font-black tabular-nums">{data.kpis.renewalPendingCount}종</span>
                <span className={`text-[12.5px] font-semibold ${activeTab === 'renewal_pending' ? 'text-amber-50' : 'text-slate-500'}`}>
                  유지/변경 클릭 필요
                </span>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('shared_change')}
              className={`text-left rounded-xl p-3 border transition-all cursor-pointer shadow-sm ${
                activeTab === 'shared_change'
                  ? 'bg-sky-600 text-white border-sky-700'
                  : 'bg-white border-sky-200 hover:border-sky-400'
              }`}
            >
              <div className={`text-[12px] font-bold ${activeTab === 'shared_change' ? 'text-sky-100' : 'text-sky-800'}`}>
                공용 15%+ 감량 주의
              </div>
              <div className="flex items-baseline gap-2 mt-1">
                <span className="text-[22px] font-black tabular-nums">{data.kpis.sharedChangeCount}종</span>
                <span className={`text-[12.5px] font-semibold ${activeTab === 'shared_change' ? 'text-sky-100' : 'text-slate-500'}`}>
                  {data.kpis.moqWarningCount > 0 ? `MOQ주의 ${data.kpis.moqWarningCount}종` : '종료 후 자동감량'}
                </span>
              </div>
            </button>
          </div>
        )}

        {/* Tabs + Search Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-xl px-3 py-2 shadow-sm">
          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                ['all', `전체 (${data?.rows.length || 0})`],
                ['delete_exclusive', `완전 종료 (${data?.kpis.deleteExclusiveCount || 0})`],
                ['renewal_pending', `리뉴얼 미확인 (${data?.kpis.renewalPendingCount || 0})`],
                ['renewal_phaseout', `리뉴얼 변경 (${data?.kpis.renewalPhaseOutCount || 0})`],
                ['shared_change', '공용 변동'],
                ['cancel_pos', `취소PO 모음 (${data?.vendorCancelGroups.length || 0}업체)`],
              ] as Array<[TabKey, string]>
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setActiveTab(k)}
                className={`px-3 py-1.5 rounded-lg text-[12.5px] font-bold transition-colors cursor-pointer ${
                  activeTab === k
                    ? 'bg-slate-900 text-white shadow-sm'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
          <div className="relative w-64 max-w-full">
            <Search className="w-4 h-4 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="품목명 · 업체명 검색..."
              className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 text-[13px] focus:outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
            />
          </div>
        </div>

        {/* Cancel PO Vendor Grouped View */}
        {activeTab === 'cancel_pos' && data ? (
          <div className="space-y-2.5">
            {data.vendorCancelGroups.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-slate-500 text-[14px] font-semibold">
                현재 취소·보류 권고 대상 PO가 없습니다.
              </div>
            ) : (
              data.vendorCancelGroups.map((grp) => (
                <div key={grp.partnerName} className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm">
                  <div className="bg-slate-900 text-white px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <Truck className="w-4 h-4 text-indigo-300" />
                      <span className="text-[14.5px] font-black">{grp.partnerName}</span>
                      {grp.partnerTel && (
                        <span className="text-[12px] text-slate-300 inline-flex items-center gap-1">
                          <Phone className="w-3 h-3" />
                          {grp.partnerTel}
                        </span>
                      )}
                      <span className="text-[12px] font-bold px-2 py-0.5 rounded-full bg-rose-500/25 text-rose-200">
                        {grp.items.length}건 · {fmtWonFull(grp.totalValue)}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopyVendorText(grp)}
                      className="flex items-center gap-1.5 px-3 py-1 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-[12px] font-bold cursor-pointer"
                    >
                      {copiedVendor === grp.partnerName ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      카톡·전화 문구 복사
                    </button>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {grp.items.map((it) => (
                      <div key={`${it.orderNo}-${it.productId}`} className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[13.5px]">
                        <div>
                          <div className="font-bold text-slate-900">{it.productName}</div>
                          <div className="text-[12px] text-slate-500">
                            {it.orderNo} · 입고예정 <b className="text-slate-700">{it.deliveryDate}</b> · {it.reason}
                          </div>
                        </div>
                        <div className="text-right tabular-nums">
                          <div className="font-black text-rose-700">{it.remainBoxes}박스</div>
                          <div className="text-[12px] font-semibold text-slate-600">{fmtWonFull(it.estimatedValue)}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        ) : (
          /* Main Table */
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-900 text-white text-[12px] font-bold">
                    <th className="py-2.5 px-3 w-[108px]">구분</th>
                    <th className="py-2.5 px-3 min-w-[240px]">품목 / 업체</th>
                    <th className="py-2.5 px-2.5 text-right w-[112px]">현재고 / 일사용</th>
                    <th className="py-2.5 px-2.5 text-center w-[132px]">종료일 Runway</th>
                    <th className="py-2.5 px-2.5 text-right w-[118px]">종료 잔여/변동</th>
                    <th className="py-2.5 px-2.5 text-center w-[156px]">유지 · 변경 결정</th>
                    <th className="py-2.5 px-2.5 text-center w-[112px]">처분 구분</th>
                    <th className="py-2.5 px-3 min-w-[190px]">권장 액션 / 취소PO</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-[13.5px]">
                  {loading ? (
                    <tr>
                      <td colSpan={8} className="py-12 text-center text-slate-400 font-semibold">
                        전환 영향도를 계산하는 중입니다...
                      </td>
                    </tr>
                  ) : filteredRows.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-12 text-center text-slate-400 font-semibold">
                        해당 조건의 품목이 없습니다.
                      </td>
                    </tr>
                  ) : (
                    filteredRows.map((r) => {
                      const bm = BUCKET_META[r.bucket];
                      const isRenewalEditable =
                        r.affectedMenus.some((m) => m.eventType === 'renewal');
                      const isSaving = savingId === r.productId;
                      return (
                        <tr
                          key={r.productId}
                          onClick={() => setSelectedRowId(r.productId)}
                          className={`${bm.rowTint} hover:bg-indigo-50/50 transition-colors cursor-pointer`}
                        >
                          <td className="py-2.5 px-3 align-middle">
                            <span
                              className={`inline-flex items-center gap-1.5 text-[11.5px] font-black px-2 py-0.5 rounded-full border whitespace-nowrap ${bm.badge}`}
                            >
                              <span className={`w-1.5 h-1.5 rounded-full ${bm.dot}`} />
                              {bm.label}
                            </span>
                            {r.moqWasteBoxes >= 1 && (
                              <div className="text-[10.5px] font-bold text-rose-700 mt-1 whitespace-nowrap">
                                ⚠ MOQ +{r.moqWasteBoxes}박
                              </div>
                            )}
                          </td>

                          <td className="py-2.5 px-3 align-middle">
                            <div className="font-bold text-slate-900 leading-snug">{r.name}</div>
                            <div className="text-[11.5px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold text-slate-700">{r.partnerName}</span>
                              <span>·</span>
                              <span>{r.orderCycle}</span>
                              <span>·</span>
                              <span>입수 {r.boxQty}</span>
                              {r.otherSurvivingCount > 0 && (
                                <span className="text-sky-700 font-semibold">
                                  · 타메뉴 {r.otherSurvivingCount}개 공용
                                </span>
                              )}
                            </div>
                          </td>

                          <td className="py-2.5 px-2.5 text-right align-middle tabular-nums whitespace-nowrap">
                            <div className="text-[14.5px] font-black text-slate-900">
                              {r.currentStock.toLocaleString()}
                              <span className="text-[11.5px] font-semibold text-slate-500 ml-0.5">
                                {r.unit === 'box' ? '봉' : r.unit}
                              </span>
                            </div>
                            <div className="text-[11.5px] text-slate-500">
                              {r.totalDailyUsage}/일 ·{' '}
                              <b className={(r.stockDaysCurrent ?? 99) < 3 ? 'text-rose-600' : 'text-slate-700'}>
                                {r.stockDaysCurrent ?? '-'}일
                              </b>
                            </div>
                          </td>

                          <td className="py-2.5 px-2.5 align-middle">
                            {renderRunwayStrip(r)}
                            <div className="text-[10.5px] text-center text-slate-500 mt-0.5 font-semibold">
                              {r.stockoutDate ? (
                                <span className="text-rose-600">{r.stockoutDate.slice(5)} 품절</span>
                              ) : (
                                <span>{r.earliestCutoffDate.slice(5)} 마감충분</span>
                              )}
                            </div>
                          </td>

                          <td className="py-2.5 px-2.5 text-right align-middle tabular-nums whitespace-nowrap">
                            {r.bucket === 'shared_change' ? (
                              <>
                                <div className={`text-[14.5px] font-black ${r.dropPct >= 15 ? 'text-sky-700' : 'text-slate-600'}`}>
                                  {r.dropPct > 0 ? `-${r.dropPct}%` : '변동대기'}
                                </div>
                                <div className="text-[11.5px] text-slate-500">
                                  후 {r.postCutoffDailyUsage}/일
                                </div>
                              </>
                            ) : r.excessUnitsAtCutoff > 0 ? (
                              <>
                                <div className="text-[14.5px] font-black text-rose-700">
                                  +{r.excessBoxesAtCutoff}박
                                </div>
                                <div className="text-[11.5px] font-bold text-rose-600">
                                  {fmtWon(r.excessValueAtCutoff)}
                                </div>
                              </>
                            ) : r.neededBoxesToCutoff > 0 ? (
                              <>
                                <div className="text-[14.5px] font-black text-indigo-700">
                                  -{r.neededBoxesToCutoff}박
                                </div>
                                <div className="text-[11.5px] text-slate-500">종료전 필요</div>
                              </>
                            ) : (
                              <span className="text-[12.5px] font-bold text-emerald-700">딱 소진</span>
                            )}
                          </td>

                          <td
                            className="py-2.5 px-2 align-middle text-center"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {isRenewalEditable ? (
                              <div className="inline-flex rounded-lg border border-slate-200 overflow-hidden bg-white shadow-xs">
                                {(
                                  [
                                    ['keep', '유지', 'bg-emerald-600 text-white'],
                                    ['phase_out', '변경', 'bg-orange-600 text-white'],
                                    ['unconfirmed', '미확인', 'bg-amber-500 text-white'],
                                  ] as Array<[ChangeoverMaterialAction, string, string]>
                                ).map(([act, lbl, activeCls]) => (
                                  <button
                                    key={act}
                                    type="button"
                                    disabled={isSaving}
                                    onClick={() => handleUpdateDecision(r.productId, { action: act })}
                                    className={`px-2 py-1 text-[11.5px] font-bold cursor-pointer transition-colors ${
                                      r.action === act
                                        ? activeCls
                                        : 'text-slate-600 hover:bg-slate-100'
                                    }`}
                                  >
                                    {lbl}
                                  </button>
                                ))}
                              </div>
                            ) : (
                              <span className="text-[11.5px] font-bold text-slate-400">
                                삭제 자동적용
                              </span>
                            )}
                          </td>

                          <td
                            className="py-2.5 px-2 align-middle text-center"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <select
                              value={r.disposal}
                              disabled={isSaving}
                              onChange={(e) =>
                                handleUpdateDecision(r.productId, {
                                  disposal: e.target.value as ChangeoverDisposal,
                                })
                              }
                              className="w-full px-1.5 py-1 rounded-md border border-slate-200 bg-white text-[12px] font-semibold text-slate-700 focus:outline-none focus:border-indigo-400"
                            >
                              {DISPOSAL_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </td>

                          <td className="py-2.5 px-3 align-middle">
                            <div
                              className={`text-[12.5px] font-bold leading-snug ${
                                r.cancelablePos.length > 0
                                  ? 'text-rose-700'
                                  : r.bucket === 'renewal_pending'
                                  ? 'text-amber-800'
                                  : 'text-slate-700'
                              }`}
                            >
                              {r.actionHint}
                            </div>
                            {r.cancelablePos.length > 0 && (
                              <div className="text-[11px] text-rose-600 font-semibold mt-0.5">
                                {r.cancelablePos
                                  .slice(0, 2)
                                  .map((p) => `${p.deliveryDate.slice(5)} ${p.remainBoxes}박`)
                                  .join(' · ')}
                                {r.cancelablePos.length > 2 ? ` 외 ${r.cancelablePos.length - 2}건` : ''}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Right Detail Drawer */}
      {selectedRow && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/35" onClick={() => setSelectedRowId(null)}>
          <div
            className="w-full max-w-[460px] h-full bg-white shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-slate-900 text-white px-5 py-4 flex items-start justify-between gap-3">
              <div>
                <span className={`text-[11px] font-black px-2 py-0.5 rounded-full border ${BUCKET_META[selectedRow.bucket].badge}`}>
                  {BUCKET_META[selectedRow.bucket].label}
                </span>
                <h2 className="text-[16px] font-black mt-1.5 leading-snug">{selectedRow.name}</h2>
                <p className="text-[12px] text-slate-300 mt-0.5">
                  {selectedRow.partnerName} · {selectedRow.orderCycle} · 입수 {selectedRow.boxQty} · 단가 {fmtWonFull(selectedRow.unitPrice)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedRowId(null)}
                className="p-1.5 rounded-lg hover:bg-white/10 text-slate-300 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {/* Summary Boxes */}
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-center">
                  <div className="text-[11px] text-slate-500 font-bold">현재고</div>
                  <div className="text-[16px] font-black text-slate-900 mt-0.5">{selectedRow.currentStock}</div>
                  <div className="text-[11px] text-slate-500">{fmtWon(selectedRow.stockValue)}</div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-center">
                  <div className="text-[11px] text-slate-500 font-bold">기발주 대기</div>
                  <div className="text-[16px] font-black text-blue-700 mt-0.5">{selectedRow.pendingUnits}</div>
                  <div className="text-[11px] text-slate-500">{selectedRow.openPos.length}건</div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-center">
                  <div className="text-[11px] text-slate-500 font-bold">종료일 잔여</div>
                  <div className={`text-[16px] font-black mt-0.5 ${selectedRow.excessUnitsAtCutoff > 0 ? 'text-rose-700' : 'text-indigo-700'}`}>
                    {selectedRow.excessUnitsAtCutoff > 0
                      ? `+${selectedRow.excessBoxesAtCutoff}박`
                      : `-${selectedRow.neededBoxesToCutoff}박`}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {selectedRow.earliestCutoffDate.slice(5)} 기준
                  </div>
                </div>
              </div>

              {/* MOQ Warning */}
              {selectedRow.moqWasteBoxes >= 1 && (
                <div className="rounded-lg bg-rose-50 border border-rose-200 p-3 text-[12.5px] text-rose-800">
                  <b>⚠ MOQ / 박스 올림 과잉 주의</b>
                  <div className="mt-1">
                    실제 부족분은 <b>{selectedRow.shortageUnitsToCutoff}개</b>이지만, 최소발주/박스 단위 적용 시{' '}
                    <b>{selectedRow.recommendedFinalBoxes}박스</b> 발주되어 약{' '}
                    <b>{selectedRow.moqWasteBoxes}박스({fmtWonFull(selectedRow.moqWasteValue)})</b>가 남습니다.
                  </div>
                </div>
              )}

              {/* Day-by-day Runway */}
              <div>
                <h3 className="text-[13px] font-black text-slate-900 mb-2">일별 예상 재고 시뮬레이션</h3>
                <table className="w-full text-[12px] border-collapse border border-slate-200 rounded-lg overflow-hidden">
                  <thead>
                    <tr className="bg-slate-100 text-slate-700 font-bold">
                      <th className="py-1.5 px-2 text-left">날짜</th>
                      <th className="py-1.5 px-2 text-right">기초</th>
                      <th className="py-1.5 px-2 text-right">입고(PO)</th>
                      <th className="py-1.5 px-2 text-right">소진</th>
                      <th className="py-1.5 px-2 text-right">기말</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {selectedRow.runway.map((d) => (
                      <tr
                        key={d.date}
                        className={
                          d.isStockout
                            ? 'bg-rose-50 text-rose-800 font-bold'
                            : d.isAfterCutoff
                            ? 'bg-slate-50 text-slate-500'
                            : ''
                        }
                      >
                        <td className="py-1.5 px-2 font-semibold">
                          {d.label}
                          {d.date === selectedRow.earliestCutoffDate && (
                            <span className="ml-1 text-[10px] font-black px-1 py-0.5 rounded bg-slate-900 text-white">
                              전환일
                            </span>
                          )}
                        </td>
                        <td className="py-1.5 px-2 text-right">{d.startQty}</td>
                        <td className="py-1.5 px-2 text-right text-blue-700 font-bold">
                          {d.inQty > 0 ? `+${d.inQty}` : '-'}
                        </td>
                        <td className="py-1.5 px-2 text-right">-{d.useQty}</td>
                        <td className="py-1.5 px-2 text-right font-bold">{d.endQty}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Open POs */}
              <div>
                <h3 className="text-[13px] font-black text-slate-900 mb-2">
                  열려 있는 발주(PO) {selectedRow.openPos.length}건
                </h3>
                {selectedRow.openPos.length === 0 ? (
                  <div className="text-[12.5px] text-slate-400">미입고 발주 없음</div>
                ) : (
                  <div className="space-y-1.5">
                    {selectedRow.openPos.map((po) => (
                      <div
                        key={`${po.orderNo}-${po.deliveryDate}`}
                        className={`rounded-lg border p-2.5 flex items-center justify-between text-[12.5px] ${
                          po.isCancelable
                            ? 'bg-rose-50 border-rose-300'
                            : 'bg-white border-slate-200'
                        }`}
                      >
                        <div>
                          <div className="font-bold text-slate-900 flex items-center gap-1.5">
                            {po.orderNo}
                            {po.isCancelable && (
                              <span className="text-[10px] font-black px-1.5 py-0.5 rounded-full bg-rose-600 text-white">
                                취소권고
                              </span>
                            )}
                            {po.isPastDue && (
                              <span className="text-[10px] font-black px-1.5 py-0.5 rounded-full bg-amber-500 text-white">
                                지연
                              </span>
                            )}
                          </div>
                          <div className="text-[11.5px] text-slate-500">
                            입고예정 {po.deliveryDate} (발주 {po.orderDate})
                          </div>
                        </div>
                        <div className="text-right tabular-nums">
                          <div className="font-black">{po.remainBoxes}박스</div>
                          <div className="text-[11px] text-slate-500">{fmtWonFull(po.estimatedValue)}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Affected Menus */}
              <div>
                <h3 className="text-[13px] font-black text-slate-900 mb-1.5">연결 메뉴</h3>
                <div className="flex flex-wrap gap-1.5">
                  {selectedRow.affectedMenus.map((m) => (
                    <span
                      key={m.eventId}
                      className={`text-[11.5px] font-bold px-2 py-1 rounded-md border ${
                        m.eventType === 'delete'
                          ? 'bg-rose-50 text-rose-800 border-rose-200'
                          : 'bg-amber-50 text-amber-800 border-amber-200'
                      }`}
                    >
                      {m.menuName} ({m.unitsPerDay}/일)
                    </span>
                  ))}
                  {selectedRow.otherSurvivingSample.map((nm) => (
                    <span
                      key={nm}
                      className="text-[11.5px] font-semibold px-2 py-1 rounded-md bg-slate-100 text-slate-600 border border-slate-200"
                    >
                      {nm}
                    </span>
                  ))}
                </div>
              </div>

              <button
                type="button"
                onClick={() => navigateTo('pur-order-status-edit')}
                className="w-full py-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[13px] font-bold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <ExternalLink className="w-4 h-4" />
                발주현황/수정에서 PO 확인하기
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add Event Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4" onClick={() => setShowAddModal(false)}>
          <div
            className="w-full max-w-md bg-white rounded-2xl shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-slate-900 text-white px-5 py-3.5 flex items-center justify-between">
              <h2 className="text-[15px] font-black">메뉴 변경 · 단종 이벤트 등록</h2>
              <button type="button" onClick={() => setShowAddModal(false)} className="text-slate-300 hover:text-white cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-3.5 text-[13px]">
              <div>
                <label className="block font-bold text-slate-700 mb-1">대상 메뉴 (현재 수주 중 BOM)</label>
                <select
                  value={newForm.bomHeaderId}
                  onChange={(e) => setNewForm({ ...newForm, bomHeaderId: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 focus:outline-none focus:border-indigo-500"
                >
                  <option value="">메뉴를 선택하세요</option>
                  {(data?.availableMenus || []).map((m) => (
                    <option key={m.bomHeaderId} value={m.bomHeaderId}>
                      {m.menuName} (금일 {m.todayQty.toLocaleString()}개)
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">변경 구분</label>
                  <select
                    value={newForm.type}
                    onChange={(e) => setNewForm({ ...newForm, type: e.target.value as ChangeoverEventType })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 focus:outline-none focus:border-indigo-500"
                  >
                    <option value="delete">완전 삭제</option>
                    <option value="renewal">리뉴얼 교체</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">시행일 (전날까지 생산)</label>
                  <input
                    type="date"
                    value={newForm.cutoffDate}
                    onChange={(e) => setNewForm({ ...newForm, cutoffDate: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>
              {newForm.type === 'renewal' && (
                <div>
                  <label className="block font-bold text-slate-700 mb-1">리뉴얼 신메뉴명 (선택)</label>
                  <input
                    type="text"
                    value={newForm.newMenuName}
                    onChange={(e) => setNewForm({ ...newForm, newMenuName: e.target.value })}
                    placeholder="예: NEW 혜자)반반제육도시락"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 focus:outline-none focus:border-indigo-500"
                  />
                </div>
              )}
              <div>
                <label className="block font-bold text-slate-700 mb-1">비고 (선택)</label>
                <input
                  type="text"
                  value={newForm.note}
                  onChange={(e) => setNewForm({ ...newForm, note: e.target.value })}
                  placeholder="전달 사항 / 본사 공지 메모"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 focus:outline-none focus:border-indigo-500"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 text-slate-700 font-bold cursor-pointer"
                >
                  취소
                </button>
                <button
                  type="button"
                  onClick={handleAddEvent}
                  disabled={savingId === 'add'}
                  className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-bold cursor-pointer disabled:opacity-50"
                >
                  등록하기
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Toast */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 bg-slate-900 text-white px-4 py-2.5 rounded-xl shadow-lg text-[13px] font-bold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          {toast}
        </div>
      )}
    </div>
  );
};

'use client';

import React, { useState, useEffect } from 'react';
import { X, Trash2, Save, RotateCcw, CheckCircle2, Calendar, PackageCheck, Copy, Check } from 'lucide-react';
import { addDaysYmd, getDisplayUnit, getWeekdayCharYmd, type PendingPoDetail, type SheetRowInput } from '@/lib/gfs/orderCalc';

interface PendingPoDetailModalProps {
  row: SheetRowInput | null;
  todayYmd: string;
  onClose: () => void;
  onRefresh: () => Promise<void>;
}

type EditableStatus = '발주' | '부분입고' | '입고완료';

interface DraftState {
  deliveryDate: string;
  orderQty: number;
  receivedQty: number;
  status: EditableStatus;
  remark: string;
}

function deriveDetailStatus(d: PendingPoDetail): EditableStatus {
  if ((Number(d.remainQty) || 0) <= 0) return '입고완료';
  if ((Number(d.receivedQty) || 0) > 0 || d.status === '부분입고') return '부분입고';
  return '발주';
}

export function PendingPoDetailModal({
  row,
  todayYmd,
  onClose,
  onRefresh,
}: PendingPoDetailModalProps) {
  const [drafts, setDrafts] = useState<Record<number, DraftState>>({});
  const [savingId, setSavingId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [savedNoticeId, setSavedNoticeId] = useState<number | null>(null);
  const [splitBanner, setSplitBanner] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<number | null>(null);

  const details = row?.pendingDetails || [];
  const rowIdentity = row ? `${row.productId || ''}|${row.name}` : '';

  useEffect(() => {
    setSplitBanner(null);
  }, [rowIdentity]);

  useEffect(() => {
    if (!row) return;
    const init: Record<number, DraftState> = {};
    for (const d of row.pendingDetails || []) {
      init[d.detailId] = {
        deliveryDate: d.deliveryDate || '',
        orderQty: Number(d.orderQty) || 0,
        receivedQty: Number(d.receivedQty) || 0,
        status: deriveDetailStatus(d),
        remark: d.remark || '',
      };
    }
    setDrafts(init);
    setSavedNoticeId(null);
  }, [row]);

  if (!row) return null;

  const pack = row.packUnit > 0 ? row.packUnit : row.packUnitAudit || 1;
  const totalRemainBoxes = row.pendingBoxes || 0;
  const totalRemainBags = Math.round(totalRemainBoxes * pack * 10) / 10;

  const updateDraft = (detailId: number, patch: Partial<DraftState>) => {
    setDrafts((prev) => {
      const cur = prev[detailId];
      if (!cur) return prev;
      return { ...prev, [detailId]: { ...cur, ...patch } };
    });
  };

  const handleStatusClick = (detailId: number, nextStatus: EditableStatus) => {
    setDrafts((prev) => {
      const cur = prev[detailId];
      if (!cur) return prev;
      let nextRec = cur.receivedQty;
      if (nextStatus === '입고완료') {
        nextRec = cur.orderQty;
      } else if (nextStatus === '발주') {
        nextRec = 0;
      } else if (nextStatus === '부분입고') {
        if (nextRec <= 0 || nextRec >= cur.orderQty) {
          nextRec = cur.orderQty > 1 ? Math.floor(cur.orderQty / 2) : 0;
        }
      }
      return {
        ...prev,
        [detailId]: { ...cur, status: nextStatus, receivedQty: nextRec },
      };
    });
  };

  const handleResetDraft = (d: PendingPoDetail) => {
    setDrafts((prev) => ({
      ...prev,
      [d.detailId]: {
        deliveryDate: d.deliveryDate || '',
        orderQty: Number(d.orderQty) || 0,
        receivedQty: Number(d.receivedQty) || 0,
        status: deriveDetailStatus(d),
        remark: d.remark || '',
      },
    }));
  };

  const handleSaveDetail = async (d: PendingPoDetail) => {
    const draft = drafts[d.detailId];
    if (!draft) return;
    if (draft.orderQty <= 0) {
      alert('발주 수량은 1 이상이어야 합니다.');
      return;
    }
    if (draft.status === '부분입고' && (draft.receivedQty <= 0 || draft.receivedQty >= draft.orderQty)) {
      alert(`부분입고 기입고 수량은 1 ~ ${draft.orderQty - 1} 사이로 입력해 주세요.`);
      return;
    }

    setSavingId(d.detailId);
    try {
      const res = await fetch('/api/purchase/order', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          detailId: d.detailId,
          deliveryDate: draft.deliveryDate,
          orderQty: draft.orderQty,
          receivedQty: draft.receivedQty,
          status: draft.status,
          remark: draft.remark,
        }),
      });
      const json = await res.json().catch(() => ({ success: false, error: `HTTP ${res.status}` }));
      if (!res.ok || !json.success) {
        alert(json.error || '기발주 수정 중 오류가 발생했습니다.');
        return;
      }
      setSavedNoticeId(d.detailId);
      if (json?.data?.wasSplit) {
        const destNo = json.data.orderNo;
        const fromNo = json.data.splitFromOrderNo || d.orderNo;
        const deliv = json.data.deliveryDate || draft.deliveryDate;
        const delivDow = getWeekdayCharYmd(deliv);
        const actionText = json.data.mergedIntoExisting
          ? '기존 전표로 자동 병합'
          : '별도 전표로 자동 분리';
        setSplitBanner(
          `${fromNo} → ${destNo} (${deliv}${delivDow ? `(${delivDow})` : ''} 입고) · 이 품목만 ${actionText}되었습니다.`
        );
      } else {
        setSplitBanner(null);
      }
      await onRefresh();
      if (draft.status === '입고완료' && details.length <= 1) {
        onClose();
      }
    } catch (err: any) {
      alert(err?.message || '네트워크 오류가 발생했습니다.');
    } finally {
      setSavingId(null);
    }
  };

  const handleCancelDetail = async (d: PendingPoDetail) => {
    const unitLabel = d.unit || 'box';
    const ok = window.confirm(
      `[${row.name}]\n발주번호: ${d.orderNo}\n수량: ${d.orderQty}${unitLabel}\n\n이 미입고 발주 항목을 취소(삭제)하시겠습니까?`
    );
    if (!ok) return;
    setDeletingId(d.detailId);
    try {
      const res = await fetch(`/api/purchase/order?detailId=${d.detailId}`, { method: 'DELETE' });
      const json = await res.json();
      if (!res.ok || !json.success) {
        alert(json.error || '발주 취소 처리 중 오류가 발생했습니다.');
        return;
      }
      await onRefresh();
      if (details.length <= 1) {
        onClose();
      }
    } catch (err: any) {
      alert(err?.message || '네트워크 오류가 발생했습니다.');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[220] bg-slate-900/45 backdrop-blur-[1px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-3xl overflow-hidden animate-in fade-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 헤더 */}
        <div className="px-6 py-4 bg-emerald-50/90 border-b border-emerald-200 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-black bg-emerald-600 text-white">
                <PackageCheck className="w-3.5 h-3.5" />
                기발주 관리 · 수정
              </span>
              <span className="text-sm font-bold text-emerald-800">{row.supplier || '-'}</span>
              {row.warehouse && (
                <span className="text-xs font-semibold text-slate-700 bg-white/90 border border-emerald-200 px-2 py-0.5 rounded">
                  {row.warehouse}
                </span>
              )}
            </div>
            <h3 className="text-lg sm:text-xl font-black text-slate-900 mt-1.5 truncate" title={row.name}>
              {row.name}
            </h3>
            <div className="text-sm font-bold text-emerald-900 mt-1">
              미입고 합계: <span className="font-mono text-lg font-black">{totalRemainBoxes}박스</span>
              <span className="text-emerald-700 font-semibold ml-1.5">
                ({totalRemainBags.toLocaleString()}{getDisplayUnit(row.unit)} · 입수 {pack})
              </span>
              <span className="text-slate-600 font-semibold ml-2.5">총 {details.length}건</span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-emerald-100/80 transition cursor-pointer"
            aria-label="닫기"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 본문 리스트 */}
        <div className="p-5 max-h-[65vh] overflow-y-auto">
          {splitBanner && (
            <div className="mb-3.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs font-bold text-emerald-900">
              <span className="inline-flex items-center gap-1.5 min-w-0">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span className="truncate">{splitBanner}</span>
              </span>
              <button
                type="button"
                onClick={() => setSplitBanner(null)}
                className="text-emerald-700 hover:text-emerald-950 p-0.5 rounded cursor-pointer shrink-0"
                aria-label="알림 닫기"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
          {details.length === 0 ? (
            <div className="py-10 text-center text-base text-slate-500">
              표시할 미입고 기발주 상세 내역이 없습니다.
            </div>
          ) : (
            <div className="space-y-3.5">
              {details.map((d) => {
                const draft = drafts[d.detailId] || {
                  deliveryDate: d.deliveryDate || '',
                  orderQty: Number(d.orderQty) || 0,
                  receivedQty: Number(d.receivedQty) || 0,
                  status: deriveDetailStatus(d),
                  remark: d.remark || '',
                };
                const origStatus = deriveDetailStatus(d);
                const isDirty =
                  draft.deliveryDate !== (d.deliveryDate || '') ||
                  draft.orderQty !== (Number(d.orderQty) || 0) ||
                  draft.receivedQty !== (Number(d.receivedQty) || 0) ||
                  draft.status !== origStatus ||
                  draft.remark !== (d.remark || '');

                const nextRemain = Math.max(0, Math.round((draft.orderQty - draft.receivedQty) * 100) / 100);
                const orderDow = getWeekdayCharYmd(d.orderDate);
                const delivDow = getWeekdayCharYmd(draft.deliveryDate);
                const isDelayed = Boolean(draft.deliveryDate && draft.deliveryDate < todayYmd && draft.status !== '입고완료');
                const isTodayArrival = Boolean(draft.deliveryDate && draft.deliveryDate === todayYmd && draft.status !== '입고완료');
                const isSaving = savingId === d.detailId;
                const isDeleting = deletingId === d.detailId;
                const unitLabel = d.unit || 'box';

                return (
                  <div
                    key={`${d.detailId}-${d.orderNo}`}
                    className={`rounded-xl border p-4 transition ${
                      isDirty
                        ? 'bg-blue-50/40 border-blue-300 ring-1 ring-blue-200'
                        : isDelayed
                        ? 'bg-rose-50/40 border-rose-200'
                        : isTodayArrival
                        ? 'bg-amber-50/40 border-amber-200'
                        : 'bg-slate-50/70 border-slate-200'
                    }`}
                  >
                    {/* 상단 행: 전표번호 · 상태 3단 스위치 · 잔량 */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200/80">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-sm font-black text-slate-800 bg-white border border-slate-200 px-2.5 py-0.5 rounded-md">
                          {d.orderNo || '-'}
                        </span>
                        <span className="text-xs font-semibold text-slate-500">
                          발주일 {d.orderDate || '-'}
                          {orderDow ? `(${orderDow})` : ''}
                        </span>
                        {isDelayed && (
                          <span className="text-[11px] font-black px-2 py-0.5 rounded-md bg-rose-600 text-white">
                            입고지연
                          </span>
                        )}
                        {isTodayArrival && (
                          <span className="text-[11px] font-black px-2 py-0.5 rounded-md bg-amber-500 text-white">
                            오늘입고
                          </span>
                        )}
                        {savedNoticeId === d.detailId && !isDirty && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md">
                            <CheckCircle2 className="w-3 h-3" />
                            저장됨
                          </span>
                        )}
                      </div>

                      {/* 3단 상태 전환 스위치 */}
                      <div className="flex items-center gap-0.5 bg-white p-0.5 rounded-xl border border-slate-200">
                        {(
                          [
                            { key: '발주', label: '미입고(발주)', activeCls: 'bg-slate-800 text-white' },
                            { key: '부분입고', label: '부분입고', activeCls: 'bg-amber-500 text-white' },
                            { key: '입고완료', label: '입고완료', activeCls: 'bg-emerald-600 text-white' },
                          ] as const
                        ).map((st) => {
                          const active = draft.status === st.key;
                          return (
                            <button
                              key={st.key}
                              type="button"
                              onClick={() => handleStatusClick(d.detailId, st.key)}
                              className={`px-2.5 py-1 rounded-lg text-xs font-black transition cursor-pointer ${
                                active ? st.activeCls : 'text-slate-600 hover:bg-slate-100'
                              }`}
                            >
                              {st.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* 중단 편집 그리드: 입고예정일 / 발주수량 / 기입고 / 잔량 */}
                    <div className="mt-3 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                      {/* 입고예정일 */}
                      <div className="sm:col-span-5 bg-white rounded-xl border border-slate-200 px-3 py-2">
                        <div className="flex items-center justify-between gap-1 mb-1">
                          <span className="text-[11px] font-bold text-slate-500 flex items-center gap-1">
                            <Calendar className="w-3 h-3 text-blue-600" />
                            입고예정일
                          </span>
                          <div className="flex items-center gap-1">
                            {[
                              { offset: 0, label: '오늘' },
                              { offset: 1, label: '내일' },
                              { offset: 2, label: '모레' },
                              { offset: 3, label: '+3일' },
                            ].map(({ offset, label }) => {
                              const targetYmd = addDaysYmd(todayYmd, offset);
                              const targetDow = getWeekdayCharYmd(targetYmd);
                              const isActive = draft.deliveryDate === targetYmd;
                              return (
                                <button
                                  key={offset}
                                  type="button"
                                  onClick={() => updateDraft(d.detailId, { deliveryDate: targetYmd })}
                                  title={`${targetYmd}${targetDow ? `(${targetDow})` : ''}`}
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold cursor-pointer transition ${
                                    isActive
                                      ? 'bg-blue-600 text-white'
                                      : 'bg-slate-100 hover:bg-blue-50 text-slate-600 hover:text-blue-700'
                                  }`}
                                >
                                  {label}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <input
                            type="date"
                            value={draft.deliveryDate}
                            onChange={(e) => updateDraft(d.detailId, { deliveryDate: e.target.value })}
                            className="w-full px-2 py-1 rounded-lg border border-slate-300 font-mono text-xs font-black text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                          />
                          <span className="text-xs font-black text-slate-600 shrink-0">
                            {delivDow ? `(${delivDow})` : ''}
                          </span>
                        </div>
                        {draft.deliveryDate && draft.deliveryDate !== (d.deliveryDate || '') && (
                          <div className="mt-1 text-[10px] font-bold text-blue-700 leading-tight">
                            저장 시 이 품목만 {draft.deliveryDate.slice(5)}({delivDow || '-'}) 납기 전표로 자동 분리
                          </div>
                        )}
                      </div>

                      {/* 발주수량 (+1/+2/+5 원클릭 추가발주 버튼 포함) */}
                      <div className="sm:col-span-3 bg-white rounded-xl border border-slate-200 px-2.5 py-2">
                        <div className="flex items-center justify-between gap-1 mb-1">
                          <span className="text-[11px] font-bold text-slate-500">발주량</span>
                          {draft.status !== '입고완료' && (
                            <div className="flex items-center gap-0.5">
                              {[1, 2, 5].map((inc) => (
                                <button
                                  key={inc}
                                  type="button"
                                  onClick={() => {
                                    const nextOrd = Math.round((draft.orderQty + inc) * 100) / 100;
                                    updateDraft(d.detailId, { orderQty: nextOrd });
                                  }}
                                  className="px-1 py-0.2 rounded bg-blue-50 hover:bg-blue-100 text-[10px] font-black text-blue-700 border border-blue-200 cursor-pointer"
                                  title={`기존 발주량에 +${inc}${unitLabel} 추가`}
                                >
                                  +{inc}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-1">
                          <input
                            type="number"
                            min={1}
                            step={1}
                            value={draft.orderQty || ''}
                            onChange={(e) => {
                              const nextOrd = Math.max(0, Number(e.target.value) || 0);
                              const nextRec =
                                draft.status === '입고완료'
                                  ? nextOrd
                                  : Math.min(draft.receivedQty, nextOrd);
                              updateDraft(d.detailId, { orderQty: nextOrd, receivedQty: nextRec });
                            }}
                            className={`w-full px-1.5 py-1 rounded-lg border text-right font-mono text-xs font-black focus:outline-none focus:ring-2 focus:ring-blue-500/30 ${
                              draft.orderQty !== Number(d.orderQty)
                                ? 'border-blue-400 bg-blue-50/50 text-blue-900'
                                : 'border-slate-300 text-slate-900'
                            }`}
                          />
                          <span className="text-[11px] font-bold text-slate-400 shrink-0">{unitLabel}</span>
                        </div>
                        {draft.orderQty !== Number(d.orderQty) && (
                          <div className={`mt-1 text-[10px] font-black font-mono ${draft.orderQty > Number(d.orderQty) ? 'text-blue-700' : 'text-rose-600'}`}>
                            {Number(d.orderQty)} → {draft.orderQty}{unitLabel} (
                            {draft.orderQty > Number(d.orderQty) ? '+' : ''}
                            {Math.round((draft.orderQty - Number(d.orderQty)) * 100) / 100})
                          </div>
                        )}
                      </div>

                      {/* 기입고 수량 */}
                      <div className="sm:col-span-2 bg-white rounded-xl border border-slate-200 px-2.5 py-2">
                        <div className="text-[11px] font-bold text-slate-500 mb-1">기입고 수량</div>
                        <div className="flex items-center gap-1">
                          <input
                            type="number"
                            min={0}
                            max={draft.orderQty}
                            step={1}
                            disabled={draft.status !== '부분입고'}
                            value={draft.receivedQty}
                            onChange={(e) => {
                              const val = Math.max(0, Math.min(draft.orderQty, Number(e.target.value) || 0));
                              const derived: EditableStatus =
                                val >= draft.orderQty ? '입고완료' : val > 0 ? '부분입고' : '발주';
                              updateDraft(d.detailId, { receivedQty: val, status: derived });
                            }}
                            className={`w-full px-1.5 py-1 rounded-lg border text-right font-mono text-xs font-black focus:outline-none focus:ring-2 focus:ring-amber-500/30 ${
                              draft.status === '부분입고'
                                ? 'border-amber-300 bg-amber-50/40 text-amber-900'
                                : 'border-slate-200 bg-slate-50 text-slate-500'
                            }`}
                          />
                          <span className="text-[11px] font-bold text-slate-400">{unitLabel}</span>
                        </div>
                      </div>

                      {/* 미입고 잔량 */}
                      <div className="sm:col-span-2 text-right px-1 py-1">
                        <div className="text-[11px] font-bold text-slate-500">미입고 잔량</div>
                        <div
                          className={`font-mono text-xl font-black leading-tight mt-0.5 ${
                            nextRemain === 0 ? 'text-slate-400 line-through' : 'text-emerald-700'
                          }`}
                        >
                          {nextRemain}
                          <span className="text-xs font-sans font-bold ml-0.5">{unitLabel}</span>
                        </div>
                      </div>
                    </div>

                    {/* 하단: 비고 입력 + 저장/되돌리기/발주취소 버튼 */}
                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                      <input
                        type="text"
                        value={draft.remark}
                        onChange={(e) => updateDraft(d.detailId, { remark: e.target.value })}
                        placeholder="비고 (입고 변경 사유 등 입력 가능)"
                        className="flex-1 min-w-[200px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-700 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/25"
                      />

                      <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
                        {draft.orderQty > Number(d.orderQty) && (
                          <button
                            type="button"
                            onClick={() => {
                              const diff = Math.round((draft.orderQty - Number(d.orderQty)) * 100) / 100;
                              const od = d.orderDate ? d.orderDate.slice(5).replace('-', '/') : '';
                              const dd = draft.deliveryDate
                                ? `${draft.deliveryDate.slice(5).replace('-', '/')}(${getWeekdayCharYmd(draft.deliveryDate) || ''})`
                                : '-';
                              const text =
                                `[${row.supplier || ''}] 추가 발주 요청\n` +
                                `- 품목: ${row.name}\n` +
                                `- 수량: 기존 ${d.orderQty}${unitLabel} → 총 ${draft.orderQty}${unitLabel} (+${diff}${unitLabel} 추가)\n` +
                                `- 발주일: ${od || '-'} / 입고예정: ${dd}\n` +
                                `- 기존 전표: ${d.orderNo || '-'}`;
                              navigator.clipboard?.writeText(text).catch(() => {});
                              setCopiedId(d.detailId);
                              window.setTimeout(() => {
                                setCopiedId((cur) => (cur === d.detailId ? null : cur));
                              }, 1800);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 cursor-pointer transition"
                            title="기존 수량·추가 수량·최종 총수량이 구분된 카톡/문자 안내 문구 복사 (이중출고 방지)"
                          >
                            {copiedId === d.detailId ? (
                              <>
                                <Check className="w-3.5 h-3.5 text-emerald-600" />
                                <span className="text-emerald-700">문구 복사됨</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5" />
                                <span>추가발주 문구</span>
                              </>
                            )}
                          </button>
                        )}
                        {isDirty && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleResetDraft(d)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold text-slate-600 bg-white hover:bg-slate-100 border border-slate-300 cursor-pointer"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              되돌리기
                            </button>
                            <button
                              type="button"
                              disabled={isSaving}
                              onClick={() => void handleSaveDetail(d)}
                              className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-lg text-xs font-black text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 shadow-2xs cursor-pointer"
                            >
                              <Save className="w-3.5 h-3.5" />
                              {isSaving ? '저장 중...' : '변경 저장'}
                            </button>
                          </>
                        )}
                        {d.receivedQty === 0 && d.detailId > 0 && (
                          <button
                            type="button"
                            disabled={isDeleting || isSaving}
                            onClick={() => void handleCancelDetail(d)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold text-rose-700 bg-white hover:bg-rose-50 border border-rose-200 hover:border-rose-300 disabled:opacity-50 cursor-pointer transition"
                            title="이 품목의 미입고 발주 건을 취소(삭제)합니다"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            {isDeleting ? '취소중...' : '발주취소'}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* 푸터 */}
        <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11.5px] font-medium text-slate-500">
            ※ 입고예정일 변경 시 다른 품목은 유지되고 이 품목만 별도 납기 전표로 자동 분리(또는 동일 납기 전표 병합)됩니다. (실재고 가산은 [② 입고 검수])
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-1.5 rounded-lg text-sm font-bold bg-slate-800 hover:bg-slate-900 text-white cursor-pointer transition shrink-0"
          >
            닫기
          </button>
        </div>
      </div>
    </div>
  );
}

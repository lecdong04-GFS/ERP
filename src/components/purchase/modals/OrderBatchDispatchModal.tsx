'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  Copy,
  Check,
  Mail,
  Send,
  CheckCircle2,
  Circle,
  Image as ImageIcon,
  Download,
  Printer,
  ChevronRight,
  UserCheck,
} from 'lucide-react';
import {
  buildOrderMethodGuide,
  type OrderChannelKind,
  type OrderGuideItem,
  type ResolvedOrderMethod,
} from '@/lib/gfs/orderMethodHelper';
import {
  GFS_BUYER_INFO,
  buildGfsPoPrintHtml,
  renderGfsPoToPngBlob,
  splitNameAndSpec,
  type GfsPoDocumentData,
} from '@/lib/gfs/poImageRenderer';

export interface BatchDispatchSupplier {
  supplier: string;
  info: ResolvedOrderMethod;
  partnerEmail?: string;
  items: OrderGuideItem[];
  isConfirmed: boolean;
}

export interface BatchDispatchDateTab {
  date: string;
  weekday: string;
  supplierCount: number;
  isToday?: boolean;
  holidayName?: string | null;
}

interface Props {
  isOpen: boolean;
  orderDate: string;
  /** 날짜별 예상/확정 발주서 전환 탭 (오늘 ~ 향후 6일) */
  dateTabs?: BatchDispatchDateTab[];
  onSelectOrderDate?: (date: string) => void;
  /** 발주일 탭 안내에 표시할 현재 전략 설명 */
  strategyLabel?: string;
  suppliers: BatchDispatchSupplier[];
  /** 오늘(선택일) 발주 수량이 0인 활성 거래처 메타 목록 (토글 시 표시) */
  emptySuppliers?: BatchDispatchSupplier[];
  onClose: () => void;
  /** 미확정 거래처 1곳의 예상발주 품목을 실제 발주서(PO)로 확정 */
  onConfirmSupplier?: (supplier: BatchDispatchSupplier) => Promise<{ ok: boolean; message: string }>;
  /** 미확정 거래처 전체의 예상발주 품목을 일괄 발주 확정 */
  onConfirmAllUnconfirmed?: (
    targets: BatchDispatchSupplier[]
  ) => Promise<{ ok: boolean; message: string }>;
}

const CHANNEL_TABS: Array<{ key: 'ALL' | OrderChannelKind; label: string }> = [
  { key: 'ALL', label: '전체' },
  { key: '카톡', label: '카톡' },
  { key: '이메일', label: '이메일' },
  { key: '발주고(GS)', label: '발주고(GS)' },
  { key: '발주고(네트웍스)', label: '발주고(네트웍스)' },
  { key: '발주고', label: '발주고(기타)' },
  { key: '통합구매', label: '통합구매' },
  { key: '자사전산', label: '자사전산' },
  { key: '전화', label: '전화' },
  { key: '기타', label: '기타' },
];

const ISSUER_STORAGE_KEY = 'gfs-po-issuer-name-v1';

function fmtDeliveryMmDd(raw?: string): string {
  if (!raw) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw.slice(5, 10);
  return raw;
}

export function OrderBatchDispatchModal({
  isOpen,
  orderDate,
  dateTabs,
  onSelectOrderDate,
  strategyLabel,
  suppliers,
  emptySuppliers,
  onClose,
  onConfirmSupplier,
  onConfirmAllUnconfirmed,
}: Props) {
  const [channelTab, setChannelTab] = useState<'ALL' | OrderChannelKind>('ALL');
  const [onlyConfirmed, setOnlyConfirmed] = useState(false);
  const [excludeSubMaterials, setExcludeSubMaterials] = useState(false);
  const [showZeroOrder, setShowZeroOrder] = useState(false);
  const [confirmingKey, setConfirmingKey] = useState<string | null>(null);
  const [selectedSupplierName, setSelectedSupplierName] = useState<string | null>(null);
  const [selectedDeliveryDate, setSelectedDeliveryDate] = useState<string>('ALL');
  const [issuer, setIssuer] = useState<string>('하진연');
  const [showPrice, setShowPrice] = useState<boolean>(false);
  const [sentMap, setSentMap] = useState<Record<string, boolean>>({});
  const [hiddenMap, setHiddenMap] = useState<Record<string, boolean>>({});
  const [hiddenItemMap, setHiddenItemMap] = useState<Record<string, boolean>>({});

  const [actionToast, setActionToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [copyingImage, setCopyingImage] = useState(false);

  const storageKey = `gfs-dispatch-sent::${orderDate}`;
  const hiddenStorageKey = `gfs-dispatch-hidden::${orderDate}`;
  const hiddenItemsStorageKey = `gfs-dispatch-hidden-items::${orderDate}`;

  const getItemHideKey = (supplier: string, it: OrderGuideItem) =>
    `${supplier}::${it.productId ?? it.name}::${it.deliveryDate || ''}`;

  useEffect(() => {
    if (!isOpen) return;
    setOnlyConfirmed(false);
    setConfirmingKey(null);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    try {
      const savedSent = window.localStorage.getItem(storageKey);
      setSentMap(savedSent ? JSON.parse(savedSent) : {});
      const savedHidden = window.localStorage.getItem(hiddenStorageKey);
      setHiddenMap(savedHidden ? JSON.parse(savedHidden) : {});
      const savedHiddenItems = window.localStorage.getItem(hiddenItemsStorageKey);
      setHiddenItemMap(savedHiddenItems ? JSON.parse(savedHiddenItems) : {});
      const savedIssuer = window.localStorage.getItem(ISSUER_STORAGE_KEY);
      if (savedIssuer !== null) setIssuer(savedIssuer);
    } catch {
      setSentMap({});
      setHiddenMap({});
      setHiddenItemMap({});
    }
  }, [isOpen, storageKey, hiddenStorageKey, hiddenItemsStorageKey]);

  const hideSupplierForDate = (supplier: string) => {
    setHiddenMap((prev) => {
      const next = { ...prev, [supplier]: true };
      try {
        window.localStorage.setItem(hiddenStorageKey, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    if (selectedSupplierName === supplier) {
      setSelectedSupplierName(null);
    }
    showToast(`${supplier}을(를) ${orderDate} 발주서에서 제외했습니다.`);
  };

  const hideItemForDate = (supplier: string, it: OrderGuideItem) => {
    const key = getItemHideKey(supplier, it);
    setHiddenItemMap((prev) => {
      const next = { ...prev, [key]: true };
      try {
        window.localStorage.setItem(hiddenItemsStorageKey, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    showToast(`[${supplier}] ${it.name} (${it.boxes}박스)을(를) ${orderDate} 발주서에서 제외했습니다.`);
  };

  const restoreAllHiddenSuppliers = () => {
    setHiddenMap({});
    setHiddenItemMap({});
    try {
      window.localStorage.removeItem(hiddenStorageKey);
      window.localStorage.removeItem(hiddenItemsStorageKey);
    } catch {
      // ignore
    }
    showToast('제외한 거래처·품목을 모두 복원했습니다.');
  };

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const showToast = (text: string, kind: 'ok' | 'err' = 'ok') => {
    setActionToast({ kind, text });
    window.setTimeout(() => setActionToast(null), 2400);
  };

  const handleIssuerChange = (val: string) => {
    setIssuer(val);
    try {
      window.localStorage.setItem(ISSUER_STORAGE_KEY, val);
    } catch {
      // ignore
    }
  };

  const toggleSent = (supplier: string, autoAdvance = false) => {
    setSentMap((prev) => {
      const nextVal = autoAdvance ? true : !prev[supplier];
      const next = { ...prev, [supplier]: nextVal };
      try {
        window.localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        // ignore
      }
      if (autoAdvance) {
        const nextUnsent = visibleSuppliers.find((s) => s.supplier !== supplier && !next[s.supplier]);
        if (nextUnsent) setSelectedSupplierName(nextUnsent.supplier);
      }
      return next;
    });
  };

  const scopedSuppliers = useMemo(() => {
    const withOrders = suppliers
      .filter((s) => (!onlyConfirmed || s.isConfirmed) && (!hiddenMap[s.supplier] || s.isConfirmed))
      .map((s) => ({
        ...s,
        items: s.items.filter((it) => {
          if (onlyConfirmed && it.isConfirmed === false) return false;
          if (excludeSubMaterials && it.isSubMaterial) return false;
          if (it.isConfirmed === false && hiddenItemMap[getItemHideKey(s.supplier, it)]) return false;
          return true;
        }),
      }))
      .filter((s) => s.items.length > 0);

    if (!showZeroOrder || onlyConfirmed || !emptySuppliers || emptySuppliers.length === 0) {
      return withOrders;
    }

    const existingNames = new Set(withOrders.map((s) => s.supplier));
    const extras = emptySuppliers
      .filter((s) => s.supplier && !existingNames.has(s.supplier) && !hiddenMap[s.supplier])
      .map((s) => ({ ...s, items: [] as OrderGuideItem[], isConfirmed: false }));

    return [...withOrders, ...extras];
  }, [suppliers, emptySuppliers, onlyConfirmed, excludeSubMaterials, showZeroOrder, hiddenMap, hiddenItemMap]);

  const hiddenCount = useMemo(() => {
    const supCnt = suppliers.filter(
      (s) => !s.isConfirmed && s.items.length > 0 && Boolean(hiddenMap[s.supplier])
    ).length;
    const itemCnt = suppliers.reduce(
      (sum, s) =>
        sum +
        s.items.filter(
          (it) => it.isConfirmed === false && Boolean(hiddenItemMap[getItemHideKey(s.supplier, it)])
        ).length,
      0
    );
    return supCnt + itemCnt;
  }, [suppliers, hiddenMap, hiddenItemMap]);

  const visibleSuppliers = useMemo(() => {
    const filtered =
      channelTab === 'ALL'
        ? scopedSuppliers
        : scopedSuppliers.filter((s) => s.info.channel === channelTab);

    return [...filtered].sort((a, b) => {
      const az = a.items.length === 0 ? 1 : 0;
      const bz = b.items.length === 0 ? 1 : 0;
      if (az !== bz) return az - bz;
      const sa = sentMap[a.supplier] ? 1 : 0;
      const sb = sentMap[b.supplier] ? 1 : 0;
      if (sa !== sb) return sa - sb;
      const ca = a.info.cutoffMinutes ?? 9999;
      const cb = b.info.cutoffMinutes ?? 9999;
      return ca - cb || a.supplier.localeCompare(b.supplier, 'ko');
    });
  }, [scopedSuppliers, channelTab, sentMap]);

  const activeSupplier = useMemo(() => {
    if (visibleSuppliers.length === 0) return null;
    if (selectedSupplierName) {
      const found = visibleSuppliers.find((s) => s.supplier === selectedSupplierName);
      if (found) return found;
    }
    return visibleSuppliers[0];
  }, [visibleSuppliers, selectedSupplierName]);

  useEffect(() => {
    setSelectedDeliveryDate('ALL');
  }, [activeSupplier?.supplier]);

  const deliveryDateGroups = useMemo(() => {
    if (!activeSupplier) return [] as Array<{ dateKey: string; label: string; count: number; boxes: number }>;
    const map = new Map<string, { count: number; boxes: number }>();
    for (const it of activeSupplier.items) {
      const k = fmtDeliveryMmDd(it.deliveryDate) || '미지정';
      const prev = map.get(k) || { count: 0, boxes: 0 };
      prev.count += 1;
      prev.boxes += Number(it.boxes) || 0;
      map.set(k, prev);
    }
    return [...map.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([dateKey, v]) => ({ dateKey, label: dateKey, count: v.count, boxes: v.boxes }));
  }, [activeSupplier]);

  const activeItems = useMemo(() => {
    if (!activeSupplier) return [] as OrderGuideItem[];
    if (selectedDeliveryDate === 'ALL' || deliveryDateGroups.length <= 1) return activeSupplier.items;
    return activeSupplier.items.filter(
      (it) => (fmtDeliveryMmDd(it.deliveryDate) || '미지정') === selectedDeliveryDate
    );
  }, [activeSupplier, selectedDeliveryDate, deliveryDateGroups.length]);

  const poDoc = useMemo<GfsPoDocumentData | null>(() => {
    if (!activeSupplier || activeItems.length === 0) return null;
    return {
      orderDate,
      supplier: activeSupplier.supplier,
      issuer: issuer.trim(),
      showPrice,
      items: activeItems.map((it) => {
        const { name, spec } = splitNameAndSpec(it.name, it.spec);
        return {
          name,
          spec,
          unit: it.unit || 'box',
          qty: it.boxes,
          unitPrice: Number(it.boxPrice) || 0,
          deliveryDate: fmtDeliveryMmDd(it.deliveryDate),
        };
      }),
    };
  }, [activeSupplier, activeItems, orderDate, issuer, showPrice]);

  if (!isOpen) return null;

  const sentCount = scopedSuppliers.filter((s) => s.items.length > 0 && sentMap[s.supplier]).length;
  const unconfirmedSuppliers = scopedSuppliers.filter((s) =>
    s.items.some((it) => it.isConfirmed === false)
  );
  const isSingleDeliveryFilter =
    selectedDeliveryDate !== 'ALL' && deliveryDateGroups.length >= 2;
  const activeUnconfirmedItems = activeSupplier
    ? activeItems.filter((it) => it.isConfirmed === false)
    : [];

  const handleConfirmOne = async () => {
    if (!activeSupplier || !onConfirmSupplier || activeUnconfirmedItems.length === 0) return;
    const totalBx = activeUnconfirmedItems.reduce((sum, it) => sum + (Number(it.boxes) || 0), 0);
    const scopeLine = isSingleDeliveryFilter
      ? `입고일(납기일): ${selectedDeliveryDate}`
      : deliveryDateGroups.length >= 2
      ? `입고일: 전체 (${deliveryDateGroups.map((g) => g.label).join(', ')})`
      : '';
    if (
      !window.confirm(
        `[${activeSupplier.supplier}] 예상발주 ${activeUnconfirmedItems.length}품목 · 총 ${totalBx}박스를\n${
          scopeLine ? `${scopeLine}\n` : ''
        }${orderDate} 발주서(PO)로 확정할까요?`
      )
    ) {
      return;
    }
    setConfirmingKey(activeSupplier.supplier);
    try {
      const res = await onConfirmSupplier({
        ...activeSupplier,
        items: activeUnconfirmedItems,
      });
      showToast(res.message, res.ok ? 'ok' : 'err');
    } catch (e: any) {
      showToast(e?.message || '발주 확정 중 오류가 발생했습니다.', 'err');
    } finally {
      setConfirmingKey(null);
    }
  };

  const handleConfirmAll = async () => {
    if (!onConfirmAllUnconfirmed || unconfirmedSuppliers.length === 0) return;
    const totalItems = unconfirmedSuppliers.reduce(
      (sum, s) => sum + s.items.filter((it) => it.isConfirmed === false).length,
      0
    );
    const totalBx = unconfirmedSuppliers.reduce(
      (sum, s) =>
        sum +
        s.items
          .filter((it) => it.isConfirmed === false)
          .reduce((a, it) => a + (Number(it.boxes) || 0), 0),
      0
    );
    if (
      !window.confirm(
        `미확정 거래처 ${unconfirmedSuppliers.length}곳 (${totalItems}품목 · 총 ${totalBx}박스)을\n${orderDate} 발주서(PO)로 일괄 확정할까요?`
      )
    ) {
      return;
    }
    setConfirmingKey('__ALL__');
    try {
      const targets = unconfirmedSuppliers.map((s) => ({
        ...s,
        items: s.items.filter((it) => it.isConfirmed === false),
      }));
      const res = await onConfirmAllUnconfirmed(targets);
      showToast(res.message, res.ok ? 'ok' : 'err');
    } catch (e: any) {
      showToast(e?.message || '일괄 발주 확정 중 오류가 발생했습니다.', 'err');
    } finally {
      setConfirmingKey(null);
    }
  };

  const handleCopyPoImage = async () => {
    if (!poDoc) return;
    setCopyingImage(true);
    try {
      const blob = await renderGfsPoToPngBlob(poDoc);
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        showToast('발주서 이미지가 복사되었습니다. 카톡방에서 Ctrl+V(⌘+V) 하세요!');
      } else {
        // Fallback: download PNG
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `발주서_${poDoc.supplier}_${poDoc.orderDate}${
          selectedDeliveryDate !== 'ALL' && deliveryDateGroups.length > 1 ? `_납기${selectedDeliveryDate}` : ''
        }.png`;
        a.click();
        URL.revokeObjectURL(url);
        showToast('브라우저 클립보드 이미지 미지원으로 PNG 파일로 저장했습니다.');
      }
    } catch (e: any) {
      showToast(e?.message || '이미지 복사 중 오류가 발생했습니다.', 'err');
    } finally {
      setCopyingImage(false);
    }
  };

  const handleDownloadPng = async () => {
    if (!poDoc) return;
    try {
      const blob = await renderGfsPoToPngBlob(poDoc);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const dateSuffix =
        selectedDeliveryDate !== 'ALL' && deliveryDateGroups.length > 1 ? `_납기${selectedDeliveryDate}` : '';
      const fileName = `발주서_${poDoc.supplier}_${poDoc.orderDate}${dateSuffix}.png`;
      a.download = fileName;
      a.click();
      URL.revokeObjectURL(url);
      showToast(`${fileName} 저장 완료`);
    } catch (e: any) {
      showToast(e?.message || 'PNG 저장 실패', 'err');
    }
  };

  const handlePrintPdf = () => {
    if (!poDoc) return;
    const html = buildGfsPoPrintHtml(poDoc);
    const w = window.open('', '_blank', 'width=960,height=800');
    if (!w) {
      showToast('팝업 차단을 해제해 주세요.', 'err');
      return;
    }
    w.document.open();
    w.document.write(html);
    w.document.close();
    w.focus();
    window.setTimeout(() => w.print(), 250);
  };

  const handleCopyText = () => {
    if (!activeSupplier) return;
    const guide = buildOrderMethodGuide({
      supplier: activeSupplier.supplier,
      orderDate,
      info: activeSupplier.info,
      items: activeItems,
    });
    navigator.clipboard?.writeText(guide.copyText).catch(() => {});
    showToast('발주 텍스트가 복사되었습니다.');
  };

  const activeGuide = activeSupplier
    ? buildOrderMethodGuide({
        supplier: activeSupplier.supplier,
        orderDate,
        info: activeSupplier.info,
        items: activeItems,
      })
    : null;

  const totalAmount = poDoc
    ? poDoc.items.reduce((s, it) => s + Math.round(it.qty * (it.unitPrice || 0)), 0)
    : 0;

  return (
    <div
      className="fixed inset-0 z-[250] flex items-center justify-center bg-slate-900/55 backdrop-blur-[1px] p-3"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[1280px] h-[90vh] bg-white rounded-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* ── 상단 헤더: 제목 + 발행자(수시확인/수정) + 단가표기 토글 ── */}
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <Send className="w-4 h-4 text-slate-900" />
              <h2 className="text-[16px] font-black text-slate-900">
                발주서 전송 센터 ({orderDate})
              </h2>
              <span className="px-2.5 py-0.5 rounded-full text-[12px] font-bold bg-slate-900 text-white tabular-nums">
                전송 {sentCount} / {scopedSuppliers.filter((s) => s.items.length > 0).length}곳
              </span>
            </div>

            {/* 발행자 즉시 확인/수정 입력칸 */}
            <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-slate-300 text-[12.5px]">
              <UserCheck className="w-3.5 h-3.5 text-blue-600 shrink-0" />
              <span className="font-bold text-slate-600">발행자</span>
              <input
                type="text"
                value={issuer}
                onChange={(e) => handleIssuerChange(e.target.value)}
                placeholder="발행자명"
                className="w-20 font-bold text-slate-900 focus:outline-none border-b border-transparent focus:border-blue-500 text-center"
              />
            </label>

            <label className="inline-flex items-center gap-1.5 text-[12.5px] font-bold text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showPrice}
                onChange={(e) => setShowPrice(e.target.checked)}
                className="w-3.5 h-3.5 rounded border-slate-300 cursor-pointer"
              />
              단가·금액 표기
            </label>

            <label className="inline-flex items-center gap-1.5 text-[12.5px] font-bold text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={onlyConfirmed}
                onChange={(e) => setOnlyConfirmed(e.target.checked)}
                className="w-3.5 h-3.5 rounded border-slate-300 cursor-pointer"
              />
              확정·바구니만
            </label>

            <label className="inline-flex items-center gap-1.5 text-[12.5px] font-bold text-amber-800 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={excludeSubMaterials}
                onChange={(e) => setExcludeSubMaterials(e.target.checked)}
                className="w-3.5 h-3.5 rounded border-amber-400 accent-amber-600 cursor-pointer"
              />
              부자재 제외
            </label>

            <label
              className="inline-flex items-center gap-1.5 text-[12.5px] font-bold text-slate-600 cursor-pointer select-none"
              title="선택한 발주일에 발주 수량이 0인 활성 거래처도 함께 표시합니다"
            >
              <input
                type="checkbox"
                checked={showZeroOrder}
                onChange={(e) => setShowZeroOrder(e.target.checked)}
                className="w-3.5 h-3.5 rounded border-slate-300 cursor-pointer"
              />
              0박스 포함
            </label>

            {hiddenCount > 0 && (
              <button
                type="button"
                onClick={restoreAllHiddenSuppliers}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 hover:bg-slate-200 border border-slate-300 text-[11.5px] font-bold text-slate-700 cursor-pointer transition whitespace-nowrap"
                title="이 날짜 발주서에서 제외한 미확정 거래처를 다시 표시합니다"
              >
                제외 {hiddenCount}곳 복원
              </button>
            )}

            {onConfirmAllUnconfirmed && unconfirmedSuppliers.length > 0 && (
              <button
                type="button"
                disabled={confirmingKey !== null}
                onClick={() => void handleConfirmAll()}
                className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[12px] font-black shadow-2xs transition cursor-pointer disabled:opacity-60 whitespace-nowrap"
                title="현재 화면의 미확정 예상발주 거래처를 모두 오늘 발주서(PO)로 확정합니다"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>
                  {confirmingKey === '__ALL__'
                    ? '일괄 확정 중...'
                    : `미확정 전체 확정 (${unconfirmedSuppliers.length}곳)`}
                </span>
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-200 transition cursor-pointer"
            aria-label="닫기"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* ── 발주일 탭 (오늘 + 향후 예상 발주 날짜별 미리보기) ── */}
        {dateTabs && dateTabs.length > 1 && onSelectOrderDate && (
          <div className="px-5 py-2 bg-indigo-50/65 border-b border-indigo-100 flex items-center gap-1.5 overflow-x-auto shrink-0">
            <span className="text-[11.5px] font-black text-indigo-900 mr-1 whitespace-nowrap">
              발주일 선택:
            </span>
            {dateTabs.map((dt) => {
              const active = dt.date === orderDate;
              return (
                <button
                  key={dt.date}
                  type="button"
                  onClick={() => onSelectOrderDate(dt.date)}
                  className={`px-2.5 py-1 rounded-lg text-[12px] font-bold transition cursor-pointer whitespace-nowrap border inline-flex items-center gap-1 ${
                    active
                      ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                      : dt.supplierCount > 0
                      ? 'bg-white text-slate-800 border-slate-200 hover:border-indigo-300 hover:text-indigo-700'
                      : 'bg-slate-100/70 text-slate-400 border-slate-200/70 hover:bg-white'
                  }`}
                >
                  <span>
                    {dt.date.slice(5)}({dt.weekday})
                    {dt.isToday ? ' 오늘' : dt.holidayName ? ` ${dt.holidayName}` : ''}
                  </span>
                  <span
                    className={`font-mono text-[11px] px-1 rounded ${
                      active
                        ? 'bg-indigo-500/80 text-white'
                        : dt.supplierCount > 0
                        ? 'bg-slate-100 text-slate-600'
                        : 'text-slate-400'
                    }`}
                  >
                    {dt.supplierCount}곳
                  </span>
                </button>
              );
            })}
            {!dateTabs.find((d) => d.date === orderDate)?.isToday && (
              <span className="ml-auto text-[11px] font-semibold text-indigo-800 whitespace-nowrap pl-2">
                사전 예상 발주서 ({strategyLabel || '표준 1.25일 × 창고버퍼 기준'})
              </span>
            )}
          </div>
        )}

        {/* ── 채널 필터 탭 ── */}
        <div className="px-5 py-2 bg-white border-b border-slate-200 flex items-center gap-1.5 overflow-x-auto shrink-0">
          {CHANNEL_TABS.map((t) => {
            const count =
              t.key === 'ALL'
                ? scopedSuppliers.length
                : scopedSuppliers.filter((s) => s.info.channel === t.key).length;
            if (t.key !== 'ALL' && count === 0) return null;
            const active = channelTab === t.key;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setChannelTab(t.key)}
                className={`px-2.5 py-1 rounded-full text-[12px] font-bold transition cursor-pointer whitespace-nowrap border ${
                  active
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {t.label}{' '}
                <span className={`font-mono ${active ? 'text-slate-300' : 'text-slate-400'}`}>
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {/* ── 본문 2단 레이아웃: 좌측 거래처 목록 / 우측 공식 발주서 미리보기 & 액션 ── */}
        {visibleSuppliers.length === 0 ? (
          <div className="flex-1 flex items-center justify-center text-slate-400 text-[14px]">
            해당 조건에 발주 수량이 있는 거래처가 없습니다.
          </div>
        ) : (
          <div className="flex-1 min-h-0 flex overflow-hidden">
            {/* 좌측: 거래처 리스트 */}
            <div className="w-72 sm:w-80 border-r border-slate-200 overflow-y-auto bg-slate-50/50 divide-y divide-slate-200/80 shrink-0">
              {visibleSuppliers.map((sup) => {
                const isSent = Boolean(sentMap[sup.supplier]);
                const isSelected = activeSupplier?.supplier === sup.supplier;
                const totalBoxes = sup.items.reduce((sum, it) => sum + it.boxes, 0);
                return (
                  <button
                    key={sup.supplier}
                    type="button"
                    onClick={() => setSelectedSupplierName(sup.supplier)}
                    className={`w-full text-left px-4 py-3 transition cursor-pointer flex items-start gap-2.5 ${
                      isSelected
                        ? 'bg-blue-50/90 border-l-4 border-l-blue-600'
                        : isSent
                        ? 'bg-slate-100/60 opacity-65 hover:opacity-100'
                        : 'bg-white hover:bg-slate-50'
                    }`}
                  >
                    <span
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleSent(sup.supplier);
                      }}
                      className="mt-0.5 shrink-0 cursor-pointer"
                      title={isSent ? '전송 완료 해제' : '전송 완료 표시'}
                    >
                      {isSent ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                      ) : (
                        <Circle className="w-4 h-4 text-slate-300 hover:text-slate-600" />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1">
                        <span
                          className={`text-[13.5px] font-bold truncate ${
                            isSent ? 'line-through text-slate-500' : 'text-slate-900'
                          }`}
                        >
                          {sup.supplier}
                        </span>
                        <div className="flex items-center gap-1 shrink-0">
                          <span className="text-[11px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                            {sup.info.channel}
                          </span>
                          {!sup.isConfirmed && sup.items.length > 0 && (
                            <span
                              role="button"
                              tabIndex={0}
                              onClick={(e) => {
                                e.stopPropagation();
                                hideSupplierForDate(sup.supplier);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  hideSupplierForDate(sup.supplier);
                                }
                              }}
                              title={`${sup.supplier}을(를) ${orderDate} 발주서에서 제외`}
                              className="p-0.5 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="mt-1 flex items-center justify-between text-[11.5px] text-slate-500 tabular-nums">
                        <span className="inline-flex items-center gap-1.5">
                          <span>
                            {sup.items.length}품목 · <strong className="text-slate-800">{totalBoxes}박스</strong>
                          </span>
                          {sup.items.length === 0 ? (
                            <span className="px-1.5 py-[1px] rounded text-[10px] font-bold bg-slate-100 text-slate-500 border border-slate-200">
                              발주없음
                            </span>
                          ) : sup.items.some((it) => it.isConfirmed === false) &&
                            sup.items.some((it) => it.isConfirmed !== false) ? (
                            <span className="px-1.5 py-[1px] rounded text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300">
                              확정+예상
                            </span>
                          ) : sup.items.some((it) => it.isConfirmed === false) ? (
                            <span className="px-1.5 py-[1px] rounded text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                              예상(미저장)
                            </span>
                          ) : (
                            <span className="px-1.5 py-[1px] rounded text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                              확정
                            </span>
                          )}
                        </span>
                        {sup.info.cutoffTime && <span>{sup.info.cutoffTime} 마감</span>}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* 우측: 공식 발주서 미리보기 + 원클릭 발송 바 */}
            <div className="flex-1 min-w-0 flex flex-col bg-slate-100/70 overflow-hidden">
              {/* 우측 상단 액션 바 */}
              <div className="px-5 py-3 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleCopyPoImage}
                    disabled={copyingImage || activeItems.length === 0}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[13px] font-bold shadow-2xs transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <ImageIcon className="w-4 h-4" />
                    <span>{copyingImage ? '이미지 생성 중...' : '발주서 이미지 복사 (카톡 ⌘V)'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleDownloadPng}
                    disabled={activeItems.length === 0}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-[12.5px] font-bold transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>PNG 저장</span>
                  </button>

                  <button
                    type="button"
                    onClick={handlePrintPdf}
                    disabled={activeItems.length === 0}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-[12.5px] font-bold transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>인쇄 / PDF</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleCopyText}
                    disabled={activeItems.length === 0}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 text-[12.5px] font-bold transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>텍스트 복사</span>
                  </button>

                  {activeSupplier?.partnerEmail && activeGuide?.emailSubject && (
                    <a
                      href={`mailto:${activeSupplier.partnerEmail}?subject=${encodeURIComponent(
                        activeGuide.emailSubject
                      )}&body=${encodeURIComponent(activeGuide.copyText)}`}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 text-[12.5px] font-bold transition"
                    >
                      <Mail className="w-3.5 h-3.5" />
                      <span>이메일 열기</span>
                    </a>
                  )}
                </div>

                {activeSupplier && activeItems.length > 0 && (
                  <div className="flex items-center gap-2">
                    {onConfirmSupplier && activeUnconfirmedItems.length > 0 && (
                      <button
                        type="button"
                        disabled={confirmingKey !== null}
                        onClick={() => void handleConfirmOne()}
                        className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[12.5px] font-black shadow-2xs transition cursor-pointer disabled:opacity-60 whitespace-nowrap"
                        title={
                          isSingleDeliveryFilter
                            ? `${selectedDeliveryDate} 입고분 미확정 품목만 발주서(PO)로 확정합니다`
                            : '이 거래처의 미확정 예상발주 수량을 실제 발주서(PO)로 확정합니다'
                        }
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        <span>
                          {confirmingKey === activeSupplier.supplier
                            ? '확정 중...'
                            : isSingleDeliveryFilter
                            ? `${selectedDeliveryDate} 입고분 확정 (${activeUnconfirmedItems.length})`
                            : `이 거래처 확정 (${activeUnconfirmedItems.length})`}
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => toggleSent(activeSupplier.supplier, true)}
                      className="inline-flex items-center gap-1 px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[12.5px] font-bold transition cursor-pointer"
                    >
                      <Check className="w-4 h-4 text-emerald-400" />
                      <span>전송 완료 & 다음</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>

              {/* 납기일별 발주서 분리 탭 (2개 이상 납기일이 섞여 있을 때만 표시) */}
              {activeSupplier && deliveryDateGroups.length >= 2 && (
                <div className="px-5 py-2 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-1.5 shrink-0">
                  <span className="text-[11.5px] font-bold text-slate-600 mr-1">납기일별 발주서:</span>
                  <button
                    type="button"
                    onClick={() => setSelectedDeliveryDate('ALL')}
                    className={`px-2.5 py-1 rounded-md text-[11.5px] font-bold border transition cursor-pointer ${
                      selectedDeliveryDate === 'ALL'
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    전체 ({activeSupplier.items.length}품목)
                  </button>
                  {deliveryDateGroups.map((g) => (
                    <button
                      key={g.dateKey}
                      type="button"
                      onClick={() => setSelectedDeliveryDate(g.dateKey)}
                      className={`px-2.5 py-1 rounded-md text-[11.5px] font-bold border transition cursor-pointer tabular-nums ${
                        selectedDeliveryDate === g.dateKey
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-blue-50 hover:border-blue-300'
                      }`}
                    >
                      {g.label} 입고 ({g.count}건 · {g.boxes}b)
                    </button>
                  ))}
                </div>
              )}

              {/* 토스트 알림 */}
              {actionToast && (
                <div
                  className={`px-5 py-2 text-[12.5px] font-bold border-b shrink-0 ${
                    actionToast.kind === 'err'
                      ? 'bg-rose-50 text-rose-800 border-rose-200'
                      : 'bg-emerald-50 text-emerald-900 border-emerald-200'
                  }`}
                >
                  {actionToast.text}
                </div>
              )}

              {/* 미확정 예상발주 혼동 방지 안내 배너 (화면 전용 — 복사/인쇄 이미지 미포함) */}
              {activeSupplier && activeUnconfirmedItems.length > 0 && (
                <div className="px-5 py-2 bg-amber-50 border-b border-amber-200 text-[12px] text-amber-900 flex flex-wrap items-center justify-between gap-2 shrink-0">
                  <span>
                    <strong>미확정 예상발주 {activeUnconfirmedItems.length}품목 (DB 미저장)</strong>이 포함되어 있습니다. 넣지 않을 품목은 행의 <strong>× 제외</strong>를 누르거나, 확정분만 보려면 상단 <strong>확정·바구니만</strong>을 체크하세요.
                  </span>
                </div>
              )}

              {/* 공식 발주서 실시간 미리보기 (업로드 양식 1:1 재현) */}
              {activeSupplier && activeItems.length === 0 ? (
                <div className="flex-1 overflow-auto p-8 flex items-center justify-center">
                  <div className="max-w-md w-full bg-white border border-slate-200 rounded-2xl p-6 text-center shadow-xs">
                    <div className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-bold bg-slate-100 text-slate-600 mb-3">
                      {activeSupplier.info.channel}
                      {activeSupplier.info.cutoffTime ? ` · ${activeSupplier.info.cutoffTime} 마감` : ''}
                    </div>
                    <h3 className="text-[18px] font-black text-slate-900">
                      {activeSupplier.supplier}
                    </h3>
                    <p className="mt-2 text-[13.5px] font-semibold text-slate-600">
                      <span className="font-mono text-slate-900">{orderDate}</span> 기준 발주 예정 품목이 없습니다 (0박스).
                    </p>
                    <p className="mt-1.5 text-[12px] text-slate-500">
                      상단 <strong className="text-indigo-700">발주일 선택</strong>에서 다른 날짜 탭을 눌러 향후 예상 발주서를 확인하실 수 있습니다.
                    </p>
                    {activeSupplier.partnerEmail && (
                      <div className="mt-4 pt-3 border-t border-slate-100 text-[11.5px] text-slate-500">
                        담당 이메일: <span className="font-mono text-slate-700">{activeSupplier.partnerEmail}</span>
                      </div>
                    )}
                  </div>
                </div>
              ) : poDoc && (
                <div className="flex-1 overflow-auto p-5 flex justify-center items-start">
                  <div className="w-full max-w-[860px] bg-white border border-slate-300 shadow-sm p-6 text-slate-900">
                    <h3 className="text-center text-[24px] font-bold tracking-[0.35em] mb-5">
                      발 주 서
                    </h3>

                    <div className="flex flex-col sm:flex-row items-stretch justify-between gap-4">
                      {/* 좌측: 일자 / 거래처 귀하 */}
                      <div className="sm:w-[38%] flex flex-col justify-end pb-2">
                        <div className="text-center text-[14px] border-b border-slate-700 pb-1.5 mb-3 tabular-nums">
                          {poDoc.orderDate}
                        </div>
                        <div className="flex items-baseline justify-between px-3 mb-6">
                          <span />
                          <span className="text-[18px] font-bold">{poDoc.supplier}</span>
                          <span className="text-[14px]">귀하</span>
                        </div>
                        <div className="text-[13.5px]">아래와 같이 발주합니다.</div>
                      </div>

                      {/* 우측: 발주자 정보 박스 */}
                      <table className="flex-1 border-collapse text-[12.5px]">
                        <tbody>
                          <tr>
                            <td
                              rowSpan={5}
                              className="border border-slate-800 w-9 text-center leading-7 font-medium"
                            >
                              발<br />주<br />자
                            </td>
                            <td className="border border-slate-800 w-24 text-center py-1.5">상호</td>
                            <td colSpan={3} className="border border-slate-800 text-center font-semibold py-1.5">
                              {GFS_BUYER_INFO.companyName}
                            </td>
                          </tr>
                          <tr>
                            <td className="border border-slate-800 text-center py-1.5">등록번호</td>
                            <td className="border border-slate-800 text-center py-1.5 tabular-nums">
                              {GFS_BUYER_INFO.bizNo}
                            </td>
                            <td className="border border-slate-800 w-16 text-center py-1.5">성명</td>
                            <td className="border border-slate-800 w-24 text-center py-1.5">
                              {GFS_BUYER_INFO.ceoName}
                            </td>
                          </tr>
                          <tr>
                            <td className="border border-slate-800 text-center py-1.5">사업장소재지</td>
                            <td colSpan={3} className="border border-slate-800 px-2.5 py-1.5">
                              {GFS_BUYER_INFO.address}
                            </td>
                          </tr>
                          <tr>
                            <td className="border border-slate-800 text-center py-1.5">업태</td>
                            <td className="border border-slate-800 py-1.5" />
                            <td className="border border-slate-800 text-center py-1.5">종목</td>
                            <td className="border border-slate-800 py-1.5" />
                          </tr>
                          <tr>
                            <td className="border border-slate-800 text-center py-1.5">전화번호</td>
                            <td className="border border-slate-800 py-1.5" />
                            <td className="border border-slate-800 text-center py-1.5">발행자</td>
                            <td className="border border-slate-800 text-center font-semibold py-1.5">
                              {poDoc.issuer || ''}
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>

                    {/* 합계금액 바 */}
                    <div className="border border-slate-800 px-3.5 py-1.5 text-[13.5px] font-medium -mt-[1px]">
                      {poDoc.showPrice
                        ? `합계금액: ₩${totalAmount.toLocaleString()} (부가세 별도)`
                        : '합계금액: (표기안함)'}
                    </div>

                    {/* 품목 테이블 */}
                    <table className="w-full border-collapse text-[13px] -mt-[1px]">
                      <thead>
                        <tr>
                          <th className="border border-slate-800 py-1.5 w-11 text-center font-semibold">No</th>
                          <th className="border border-slate-800 py-1.5 text-center font-semibold">품목</th>
                          <th className="border border-slate-800 py-1.5 w-32 text-center font-semibold">규격</th>
                          <th className="border border-slate-800 py-1.5 w-14 text-center font-semibold">단위</th>
                          <th className="border border-slate-800 py-1.5 w-16 text-center font-semibold">수량</th>
                          <th className="border border-slate-800 py-1.5 w-20 text-center font-semibold">단가</th>
                          <th className="border border-slate-800 py-1.5 w-24 text-center font-semibold">발주금액</th>
                          <th className="border border-slate-800 py-1.5 w-16 text-center font-semibold">납기</th>
                        </tr>
                      </thead>
                      <tbody>
                        {poDoc.items.map((it, idx) => {
                          const rawIt = activeItems[idx];
                          const canExclude = Boolean(activeSupplier && rawIt && rawIt.isConfirmed === false);
                          const lineAmt = Math.round(it.qty * (it.unitPrice || 0));
                          return (
                            <tr key={`${it.name}-${idx}`} className="group">
                              <td className="border border-slate-800 py-1.5 text-center tabular-nums">
                                {idx + 1}
                              </td>
                              <td className="border border-slate-800 py-1.5 px-2">
                                <div className="flex items-center justify-between gap-1.5">
                                  <span className="inline-flex items-center gap-1.5 flex-wrap">
                                    <span>{it.name}</span>
                                    {canExclude && (
                                      <span className="px-1.5 py-[1px] rounded text-[9.5px] font-black bg-amber-100 text-amber-900 border border-amber-300 leading-tight">
                                        예상·미저장
                                      </span>
                                    )}
                                  </span>
                                  {canExclude && activeSupplier && rawIt && (
                                    <button
                                      type="button"
                                      onClick={() => hideItemForDate(activeSupplier.supplier, rawIt)}
                                      title={`${it.name} (${it.qty}박스)을(를) 이 날짜 발주서에서 제외`}
                                      className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-rose-50 hover:bg-rose-100 border border-rose-200 text-[10.5px] font-bold text-rose-700 cursor-pointer shrink-0 transition"
                                    >
                                      <X className="w-3 h-3" />
                                      <span>제외</span>
                                    </button>
                                  )}
                                </div>
                              </td>
                              <td className="border border-slate-800 py-1.5 px-2 text-slate-700">
                                {it.spec}
                              </td>
                              <td className="border border-slate-800 py-1.5 text-center">{it.unit}</td>
                              <td className="border border-slate-800 py-1.5 px-2 text-right font-semibold tabular-nums">
                                {it.qty.toLocaleString()}
                              </td>
                              <td className="border border-slate-800 py-1.5 px-2 text-right tabular-nums">
                                {poDoc.showPrice && it.unitPrice > 0 ? it.unitPrice.toLocaleString() : ''}
                              </td>
                              <td className="border border-slate-800 py-1.5 px-2 text-right tabular-nums">
                                {poDoc.showPrice && lineAmt > 0 ? lineAmt.toLocaleString() : ''}
                              </td>
                              <td className="border border-slate-800 py-1.5 text-center tabular-nums">
                                {it.deliveryDate}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

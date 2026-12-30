'use client';

import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import {
  RotateCcw,
  Calendar,
  Save,
  ChevronLeft,
  ChevronRight,
  Download,
  Search,
  CheckCircle2,
  CheckSquare,
  ExternalLink,
  Boxes,
  Package,
  RefreshCw,
  Clock,
  Layers,
  Sparkles,
  TrendingUp,
  FileText,
  ChevronDown,
  X,
  Truck,
  AlertTriangle,
  ArrowDownLeft,
  Check,
  ShieldCheck,
  SlidersHorizontal,
  Zap,
  Scale,
  ShieldAlert,
  Info,
  Plus,
  Minus,
  Printer,
  Lock,
  Trash2,
  Undo2,
  ShoppingCart,
  Heart,
  BarChart3,
  Copy,
  Mail,
  Send,
  Maximize2,
  Minimize2,
  Play,
} from 'lucide-react';
import { useTabs } from '@/context/TabContext';
import { getMenuItemById } from '@/config/menuConfig';
import { exportGridToExcel } from '@/lib/excelExport';
import { ProductLifecycleBadge } from '@/components/common/ProductLifecycleBadge';
import { getProductLifecycleInfo } from '@/lib/gfs/productStatus';
import { matchesSearchKeyword } from '@/lib/gfs/norm';
import { GFS_SALES_ORDER_CHANGED_EVENT } from '@/lib/gfs/orderSyncEvent';
import {
  resolveOrderMethodInfo,
  getCutoffBadgeState,
  getNowKstMinutes,
  buildKakaoOrderText,
  CUTOFF_SLOTS,
  getCutoffSlotKey,
  getCutoffGroupLabel,
  buildOrderMethodGuide,
  type CutoffSlotKey,
  type ResolvedOrderMethod,
} from '@/lib/gfs/orderMethodHelper';
import {
  OrderBatchDispatchModal,
  type BatchDispatchDateTab,
  type BatchDispatchSupplier,
} from '@/components/purchase/modals/OrderBatchDispatchModal';
import {
  ItemOrderInsightDrawer,
  type ItemOrderInsightTarget,
} from '@/components/purchase/modals/ItemOrderInsightDrawer';
import {
  SplitDeliveryPanel,
  type SplitPanelRowRef,
} from '@/components/purchase/modals/SplitDeliveryPanel';
import {
  ManualSplitOrderModal,
  type ManualSplitTarget,
} from '@/components/purchase/modals/ManualSplitOrderModal';
import { ItemSimulationDrawer } from '@/components/purchase/modals/ItemSimulationDrawer';
import {
  AllItemsShortageModal,
  type ShortageScanEntry,
  type VirtualPlanEntry,
} from '@/components/purchase/modals/AllItemsShortageModal';
import {
  ExpectedOrderBriefingPanel,
  type BriefingRowSource,
} from '@/components/purchase/modals/ExpectedOrderBriefingPanel';
import { EasyOrderBoard } from '@/components/purchase/components/EasyOrderBoard';
import { PendingPoDetailModal } from '@/components/purchase/modals/PendingPoDetailModal';
import { SupplierMoqModal } from '@/components/purchase/modals/SupplierMoqModal';
import {
  DEFAULT_SUPPLIER_MOQ_CONFIG,
  type SupplierMoqConfig,
} from '@/lib/gfs/supplierMoq';
import {
  buildRollingWeekPlan,
  simulateItemInventory,
  simulateVirtualOrderPlan,
  type ItemSimulationResult,
} from '@/lib/gfs/itemSimulation';
import {
  DEFAULT_SPLIT_DELIVERY_CONFIG,
  planSplitDeliveries,
  resolveStorageZone,
  type SplitDeliveryConfig,
  type SplitDeliveryInputItem,
} from '@/lib/gfs/splitDelivery';
import {
  buildOrderReviewPdfHtml,
  type OrderReviewPdfItem,
  type OrderReviewPdfMode,
} from '@/lib/gfs/orderReviewPdf';
import { getKrHolidayName } from '@/lib/gfs/krHolidays';
import {
  DAY_CHARS,
  WEEKDAY_DEMAND_FACTORS,
  addDaysYmd,
  normalizeDateYmd,
  getWeekdayCharYmd,
  calcRow,
  splitWeek,
  classifyPattern,
  getExpectedArrivalSchedule,
  getScheduledExclusion,
  calcStrategyOrderDays,
  getGfsWeekdayOrderingTip,
  parseLeadTimeDays,
  getOrderAllowedDays,
  getDisplayUnit,
  formatLeadCycleLabel,
  isSubMaterialRow,
  isSubMaterialOrderWindowKst,
  type SheetRowInput,
  type StrategyMode,
} from '@/lib/gfs/orderCalc';
import { calcBoxPrice } from '@/lib/gfs/pricing';

function kstToday(): string {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

function formatOrderDays(days: number): string {
  if (!Number.isFinite(days) || days <= 0) return '-';
  return `${Number(days.toFixed(2))}일`;
}

function formatCompactWon(amt: number): string {
  const rounded = Math.round(amt);
  if (rounded <= 0) return '₩0';
  if (rounded >= 100000000) {
    return `₩${(rounded / 100000000).toFixed(1).replace(/\.0$/, '')}억`;
  }
  if (rounded >= 10000) {
    return `₩${Math.round(rounded / 10000).toLocaleString()}만`;
  }
  return `₩${rounded.toLocaleString()}`;
}

/** Date 객체를 YYYY-MM-DD 문자열로 변환 (로컬 기준) */
function toLocalISODate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** 기준 날짜가 속한 주의 월요일 Date 반환 */
function getMondayOfWeek(dateStr: string): Date {
  const d = new Date(dateStr + 'T00:00:00');
  const day = d.getDay(); // 0(일) ~ 6(토)
  const diff = day === 0 ? -6 : 1 - day; // 월요일=1 기준
  d.setDate(d.getDate() + diff);
  return d;
}

export type { StrategyMode };

/** 3단 KPI/필터 바 중앙에 배치되는 품명/거래처 검색 상자 */
function CenteredKeywordSearch({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder: string;
}) {
  return (
    <div className="flex-1 min-w-[200px] flex items-center justify-center px-1">
      <div className="relative flex items-center w-full max-w-[280px]">
        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
        <input
          type="text"
          placeholder={placeholder}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="w-full pl-8 pr-7 py-1 bg-slate-50 border border-slate-300 rounded-lg text-xs sm:text-[13px] font-medium text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 focus:bg-white transition-colors"
        />
        {value && (
          <button
            type="button"
            onClick={() => onChange('')}
            title="검색어 지우기"
            aria-label="검색어 지우기"
            className="absolute right-2 text-slate-400 hover:text-slate-600 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}

// 단종 및 대체 완료 완제품의 전용 원부자재 불용 방지 경보 맵
const DISCONTINUED_CAUTION_MAP: Record<string, string> = {
  '[상온] 스팸(340g*20캔)': '고미트햄(한성) 대체 완료 (스팸 발주 영구 중단)',
  '[상온]스팸(340g*20캔)': '고미트햄(한성) 대체 완료 (스팸 발주 영구 중단)',
  '[상온] 구운롤김 600매*8롤': '만전 점보롤김(450매*8롤) 대체 완료 (구운롤김 발주 중단)',
  '[상온]구운롤김 600매*8롤': '만전 점보롤김(450매*8롤) 대체 완료 (구운롤김 발주 중단)',
  '[상온]바릴라스파게티면(종이BOX) 5KG*3EA': '11/10 등심돈까스 단종 전용',
  '[냉장] 경양식돈까스소스H(소포장)(50g*240ea)': '11/10 등심돈까스 단종 전용',
  '[냉장]조청닭강정소스(2kg*10ea)': '11/10 등심돈까스 단종 전용',
  '[냉동] 등심돈까스140((140g*10ea)8ea)': '11/10 등심돈까스 단종 전용',
  '[냉동] 미트볼골드(1kg*10ea)': '11/10 등심돈까스 단종 전용',
  '[냉장]토마토파스타소스(2kg*6ea)': '11/10 등심돈까스 단종 전용',
  '골드)GFS]간지 9*9 1,000매*1봉': '11/10 등심돈까스 단종 전용',
  '혜자)돌아온등심돈까스 (1500)': '11/10 등심돈까스 단종 전용',
  '아이투알)혜자)등심돈까스 뚜껑 100EA*6PK [PP]': '11/10 등심돈까스 단종 전용',
  '두레)바란小(1곽-1000장)/74*57mm 1,000개입*60줄': '11/10 등심돈까스 단종 전용',
  '혜자)등심돈까스용기 (150ea*4pk/box)': '11/10 등심돈까스 단종 전용',
  '더큰)오징어&제육깻잎쌈밥': '11/17 깻잎쌈밥 단종 전용',
  '[상온] 늘푸른피클랠리쉬 (3KG*6캔)': '11/11 삭제예정',
  '[냉장] 알뜰주부진주줄줄이(1kg*10봉)': '12/29(화) 1편 삭제 · 발주 타이트하게',
};

interface SheetRow extends SheetRowInput {}

// 오늘 창고 입고 검수용 아이템 타입
interface InboundInspectItem {
  detailId: number;
  orderId: number;
  orderNo: string;
  orderDate: string;
  orderCycle: string;
  leadDays: number;
  expectedDeliveryDate: string;
  partnerId: string;
  partnerName: string;
  productId?: number;
  productCode: string;
  productName: string;
  spec: string;
  unit: string;
  warehouse: string;
  orderQty: number; // 오기로 한 박스수
  actualRecvQty: number; // 실제 도착한 박스수 (수정 가능)
  unitPrice: number;
  amount: number;
  carNo: string;
  remark: string;
  checked: boolean;
}

/** 발주 담기 바구니 항목 (납품일자 × 품목 기준 누적) */
interface StagedOrderEntry {
  key: string;
  orderDate: string;
  dayChar: string;
  rowId: number;
  productId?: number;
  name: string;
  supplier: string;
  warehouse: string;
  packUnit: number;
  bagPrice: number;
  boxPrice: number;
  qty: number;
  recommendedQty: number;
  pendingBoxes: number;
  pendingOrderNos: string[];
  deliveryDate?: string; // 사용자 지정 입고희망날짜 (YYYY-MM-DD)
}

function makeStagedKey(orderDate: string, rowId: number, splitDeliveryDate?: string): string {
  return splitDeliveryDate ? `${orderDate}::${rowId}::${splitDeliveryDate}` : `${orderDate}::${rowId}`;
}

function getStagedEntriesForRow(
  map: Record<string, StagedOrderEntry>,
  orderDate: string,
  rowId: number
): StagedOrderEntry[] {
  const prefix = `${orderDate}::${rowId}`;
  return Object.values(map).filter(
    (e) => (e.key === prefix || e.key.startsWith(`${prefix}::`)) && e.qty > 0
  );
}

function deleteStagedEntriesForRow(
  map: Record<string, StagedOrderEntry>,
  orderDate: string,
  rowId: number
): void {
  const prefix = `${orderDate}::${rowId}`;
  for (const k of Object.keys(map)) {
    if (k === prefix || k.startsWith(`${prefix}::`)) {
      delete map[k];
    }
  }
}

interface DeletedProductItem {
  id: number;
  productCode: string;
  name: string;
  category: string;
  warehouse: string;
  spec: string;
  unit: string;
  boxQty: number;
  targetOrderDays: number;
  orderCycle: string;
  status: string;
  isUsed: boolean;
  isSoftDeleted: boolean;
  isUiDeleted?: boolean;
  discontinuedDate: string;
  partnerName: string;
  currentStock: number;
  deletedAt: string;
  deletedBy: string;
}

export const MatOrderDayView: React.FC = () => {
  const { openTab } = useTabs();

  // ── 상단 메인 모드 (발주 vs 입고검수) ──
  const [mainMode, setMainMode] = useState<'order' | 'inbound'>('order');
  // ── 발주 보기 모드 (간편 발주 / 예상발주 브리핑 / 전체 발주시트) ──
  const [orderViewMode, setOrderViewMode] = useState<'easy' | 'briefing' | 'sheet'>('briefing');

  // ── 발주 제어 전략 모드 (⚡타이트 / ⚖️표준 / 🛡️보수적 안전) ──
  // 기본값은 항상 'standard'로 두어 품목 마스터(DB)의 확보일수를 그대로 반영
  const [strategyMode, setStrategyMode] = useState<StrategyMode>('standard');

  // 품목별 확보일수 커스텀 오버라이드: rowId -> 확보일수
  const [itemTargetDaysOverrides, setItemTargetDaysOverrides] = useState<Record<number, number>>({});
  const [editingOrderDays, setEditingOrderDays] = useState<{ id: number; value: string } | null>(null);
  const [savingOrderDaysId, setSavingOrderDaysId] = useState<number | null>(null);

  // 계산 근거 팝오버 활성 품목 ID
  const [activeBriefingId, setActiveBriefingId] = useState<number | null>(null);

  // 품목 클릭 시 현 재고상태 + 7일 재고추이 드로어 대상 ID
  const [insightRowId, setInsightRowId] = useState<number | null>(null);

  // 발주 필요 품목만 보기 (기본 true) vs 전체 품목 보기 / 정렬 모드 / 타요일 긴급미배정 필터
  const [showOnlyOrderable, setShowOnlyOrderable] = useState<boolean>(true);
  const [showOnlySurveyCanonical, setShowOnlySurveyCanonical] = useState<boolean>(true);
  // 부자재 노출 모드: 'auto' = 일요일 저녁(18시)~수요일만 기본 표시 (긴급/기발주/검색 시 항상 표시)
  const [subMatVisibility, setSubMatVisibility] = useState<'auto' | 'show' | 'hide'>('auto');
  const [showOnlyUrgentUnallocated, setShowOnlyUrgentUnallocated] = useState<boolean>(false);
  const [showOnlySimShortage, setShowOnlySimShortage] = useState<boolean>(false);
  const [showOnlyChangeover, setShowOnlyChangeover] = useState<boolean>(false);
  const [showOnlyStaged, setShowOnlyStaged] = useState<boolean>(false);
  const [simStripMode, setSimStripMode] = useState<'all' | 'risk' | 'off'>('all');
  const [sortMode, setSortMode] = useState<'urgency' | 'cutoff' | 'default'>('default');
  const [cutoffSlotFilter, setCutoffSlotFilter] = useState<CutoffSlotKey>('all');
  const [nowKstMinutes, setNowKstMinutes] = useState<number>(() => getNowKstMinutes());
  const [copiedRowId, setCopiedRowId] = useState<number | null>(null);
  const [orderGuideTarget, setOrderGuideTarget] = useState<{
    supplier: string;
    info: ResolvedOrderMethod;
    partnerEmail?: string;
  } | null>(null);
  const [guideCopied, setGuideCopied] = useState(false);
  const [showBatchDispatchModal, setShowBatchDispatchModal] = useState(false);
  const [dispatchTargetDate, setDispatchTargetDate] = useState<string>('');
  const [showLargeTableModal, setShowLargeTableModal] = useState(false);

  useEffect(() => {
    if (!showLargeTableModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowLargeTableModal(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showLargeTableModal]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowKstMinutes(getNowKstMinutes());
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  // 기준일자 및 요일 인덱스 (0=월, 1=화, 2=수, 3=목, 4=금, 5=토, 6=일)
  const [orderDate, setOrderDate] = useState<string>(kstToday());
  const [dayIdx, setDayIdx] = useState<number>(() => {
    const t = new Date();
    return (t.getDay() + 6) % 7; // 오늘 요일 기본값
  });

  const [supplierFilter, setSupplierFilter] = useState<string>('전체');
  const [warehouseFilter, setWarehouseFilter] = useState<string>('전체');
  const [urgencyFilter, setUrgencyFilter] = useState<'all' | 'critical' | 'warning' | 'pending' | 'zeroPrice'>('all');
  const [patternFilter, setPatternFilter] = useState<string>('전체');
  const [suppliers, setSuppliers] = useState<string[]>([]);
  const [rows, setRows] = useState<SheetRow[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [keyword, setKeyword] = useState<string>('');
  const [isSaving, setIsSaving] = useState<boolean>(false);

  // 날짜별 수동 수정값: YYYY-MM-DD -> rowId -> 수량 (주차 이동 시 타 주차 오적용 방지)
  const [overrides, setOverrides] = useState<Record<string, Record<number, number>>>({});

  // 발주 담기(장바구니) 상태: 여러 요일·검색·거래처에서 선택한 항목을 누적 후 한 번에 확정 저장
  const [stagedOrders, setStagedOrders] = useState<Record<string, StagedOrderEntry>>({});
  const [customDeliveryDates, setCustomDeliveryDates] = useState<Record<string, string>>({});
  const [showBasketModal, setShowBasketModal] = useState<boolean>(false);

  // 분할·평준화 입고 설정 (PostgreSQL 영속 저장)
  const [splitConfig, setSplitConfig] = useState<SplitDeliveryConfig>(DEFAULT_SPLIT_DELIVERY_CONFIG);
  const [isSavingSplitConfig, setIsSavingSplitConfig] = useState<boolean>(false);

  // 깔끔한 UI 접기/펼치기 상태 (더보기 메뉴 · 검토표 PDF 메뉴 · 상세필터 · 분할입고 드로어 · 수동 분할입고 모달)
  const [showMoreActions, setShowMoreActions] = useState<boolean>(false);
  const [showPrintMenu, setShowPrintMenu] = useState<boolean>(false);
  const [showAdvancedFilters, setShowAdvancedFilters] = useState<boolean>(false);
  const [showSplitDrawer, setShowSplitDrawer] = useState<boolean>(false);
  const [manualSplitTarget, setManualSplitTarget] = useState<ManualSplitTarget | null>(null);
  const [simTargetRowId, setSimTargetRowId] = useState<number | null>(null);
  const [simAutoPlay, setSimAutoPlay] = useState<boolean>(false);
  const [showShortageScanModal, setShowShortageScanModal] = useState<boolean>(false);
  const moreActionsRef = useRef<HTMLDivElement>(null);
  const printMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!showMoreActions && !showPrintMenu) return;
    const onDown = (e: MouseEvent) => {
      if (moreActionsRef.current && !moreActionsRef.current.contains(e.target as Node)) {
        setShowMoreActions(false);
      }
      if (printMenuRef.current && !printMenuRef.current.contains(e.target as Node)) {
        setShowPrintMenu(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [showMoreActions, showPrintMenu]);

  useEffect(() => {
    let active = true;
    fetch('/api/gfs/split-delivery-config', { cache: 'no-store' })
      .then((res) => res.json())
      .then((json) => {
        if (active && json?.success && json?.data) {
          setSplitConfig(json.data);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const handleSaveSplitConfig = useCallback(async (next: SplitDeliveryConfig) => {
    setIsSavingSplitConfig(true);
    try {
      const res = await fetch('/api/gfs/split-delivery-config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(next),
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.success && json?.data) {
        setSplitConfig(json.data);
      }
    } finally {
      setIsSavingSplitConfig(false);
    }
  }, []);

  // 거래처별 권장 물량(MOQ · 차량 한도) 비차단 설정
  const [supplierMoqConfig, setSupplierMoqConfig] = useState<SupplierMoqConfig>(DEFAULT_SUPPLIER_MOQ_CONFIG);
  const [showMoqModal, setShowMoqModal] = useState<boolean>(false);
  const [isSavingMoqConfig, setIsSavingMoqConfig] = useState<boolean>(false);

  useEffect(() => {
    let active = true;
    fetch('/api/gfs/supplier-moq-config', { cache: 'no-store' })
      .then((res) => res.json())
      .then((json) => {
        if (active && json?.success && json?.data) {
          setSupplierMoqConfig(json.data);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const handleSaveMoqConfig = useCallback(async (next: SupplierMoqConfig) => {
    setIsSavingMoqConfig(true);
    try {
      const res = await fetch('/api/gfs/supplier-moq-config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(next),
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.success && json?.data) {
        setSupplierMoqConfig(json.data);
        setShowMoqModal(false);
      } else {
        alert(json?.error || '물량 기준 저장에 실패했습니다.');
      }
    } finally {
      setIsSavingMoqConfig(false);
    }
  }, []);

  // 해당 주차의 실제 생성된 ERP 발주서(PO) 전표 목록 (요일별 확정완료 판정 + 드로어 공용)
  const [weekConfirmedPoList, setWeekConfirmedPoList] = useState<any[]>([]);
  const [isLoadingPo, setIsLoadingPo] = useState<boolean>(false);
  const [showPoDrawer, setShowPoDrawer] = useState<boolean>(false);
  const poDrawerRef = useRef<HTMLDivElement>(null);

  // ── 입고 검수 상태 (오늘 창고에 들어올 양) ──
  const [inboundItems, setInboundItems] = useState<InboundInspectItem[]>([]);
  const [isLoadingInbound, setIsLoadingInbound] = useState<boolean>(false);
  const [isReceivingSaving, setIsReceivingSaving] = useState<boolean>(false);
  const [inboundStatusFilter, setInboundStatusFilter] = useState<string>('전체');
  const [inboundReceivingDate, setInboundReceivingDate] = useState<string>(() => kstToday());
  const [inboundOrderDateFilter, setInboundOrderDateFilter] = useState<string>('ALL');
  const [inboundExpectedDateFilter, setInboundExpectedDateFilter] = useState<string>('ALL');
  const [inboundSkipStock, setInboundSkipStock] = useState<boolean>(false);

  // ── 품목 삭제 & 복구 상태 ──
  const [deletedCount, setDeletedCount] = useState<number>(0);
  const [totalInactiveCount, setTotalInactiveCount] = useState<number>(0);
  const [showDeletedModal, setShowDeletedModal] = useState<boolean>(false);
  const [deletedScope, setDeletedScope] = useState<'ui' | 'all'>('ui');
  const [deletedItems, setDeletedItems] = useState<DeletedProductItem[]>([]);
  const [isLoadingDeleted, setIsLoadingDeleted] = useState<boolean>(false);
  const [deletedKeyword, setDeletedKeyword] = useState<string>('');
  const [confirmDeleteRow, setConfirmDeleteRow] = useState<SheetRow | null>(null);
  const [deletingProductId, setDeletingProductId] = useState<number | null>(null);
  const [restoringId, setRestoringId] = useState<number | 'ALL' | null>(null);
  const [recentDeletedNotice, setRecentDeletedNotice] = useState<{
    id: number;
    name: string;
    partner: string;
  } | null>(null);

  // ── 비수주·장기무변동(휴면) 재고 자동 제외 상태 ──
  const [dormantDays, setDormantDays] = useState<number>(14);
  const [showDormant, setShowDormant] = useState<boolean>(false);
  const [dormantMeta, setDormantMeta] = useState<{
    dormantCount: number;
    unlinkedDormantCount: number;
    latestOrderDate: string;
    latestSnapDate: string;
  }>({ dormantCount: 0, unlinkedDormantCount: 0, latestOrderDate: '', latestSnapDate: '' });
  const [showDormantModal, setShowDormantModal] = useState<boolean>(false);
  const [dormantFilterTab, setDormantFilterTab] = useState<'all' | 'unlinked'>('unlinked');
  const [dormantKeyword, setDormantKeyword] = useState<string>('');
  const [dormantSelectedIds, setDormantSelectedIds] = useState<Set<number>>(new Set());
  const [isExcludingDormant, setIsExcludingDormant] = useState<boolean>(false);

  // ── 기발주 상세 내역 팝업 상태 (녹색 '기발주 Xb' 배지 클릭) ──
  const [pendingDetailTarget, setPendingDetailTarget] = useState<SheetRow | null>(null);
  const [deletingPendingDetailId, setDeletingPendingDetailId] = useState<number | null>(null);
  const [liveBomMeta, setLiveBomMeta] = useState<{
    date: string;
    basisNote: string;
    weekdayFactors?: number[];
    weekdayNote?: string;
  }>({ date: '', basisNote: '' });
  const [simUseWeekdayPattern, setSimUseWeekdayPattern] = useState(true);

  // 전표 드롭다운 바깥 클릭 시 닫기
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (poDrawerRef.current && !poDrawerRef.current.contains(event.target as Node)) {
        setShowPoDrawer(false);
      }
    };
    if (showPoDrawer) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [showPoDrawer]);

  // 탭 이동 헬퍼
  const handleNavigate = (menuId: string) => {
    const item = getMenuItemById(menuId);
    if (item) {
      openTab(item);
    }
  };

  // 기준일자의 주간 월요일 Date
  const mondayDate = useMemo(() => getMondayOfWeek(orderDate), [orderDate]);

  // 요일별 실제 달력 날짜 목록 (월~일, YYYY-MM-DD)
  const weekDates = useMemo(() => {
    return DAY_CHARS.map((_, i) => {
      const d = new Date(mondayDate);
      d.setDate(d.getDate() + i);
      return toLocalISODate(d);
    });
  }, [mondayDate]);

  // 현재 선택된 요일의 실제 날짜 (YYYY-MM-DD)
  const currentDayDate = weekDates[dayIdx];

  // 이번 주/미래 주차 조회 시 과거 날짜 요일로는 자동 배분하지 않도록 마스크 생성 (과거 요일 누락 방지)
  const activeDayMask = useMemo(() => {
    const todayStr = kstToday();
    const hasTodayOrFuture = weekDates.some((d) => d >= todayStr);
    return hasTodayOrFuture ? weekDates.map((d) => d >= todayStr) : undefined;
  }, [weekDates]);

  // 주간 범위 텍스트 (예: 2026.11.02 ~ 2026.11.08)
  const weekRangeText = useMemo(() => {
    const start = weekDates[0];
    const end = weekDates[6];
    return `${start} ~ ${end}`;
  }, [weekDates]);

  // 현재 선택된 요일의 확정 PO 목록 (주차 전체 조회분에서 즉시 필터)
  const confirmedPoList = useMemo(
    () =>
      weekConfirmedPoList.filter(
        (po) => String(po.orderDate || '').slice(0, 10) === currentDayDate
      ),
    [weekConfirmedPoList, currentDayDate]
  );

  // 요일(YYYY-MM-DD)별 발행 전표 건수
  const weekPoCountByDate = useMemo(() => {
    const map = new Map<string, number>();
    weekConfirmedPoList.forEach((po) => {
      const d = String(po.orderDate || '').slice(0, 10);
      if (d) map.set(d, (map.get(d) || 0) + 1);
    });
    return map;
  }, [weekConfirmedPoList]);

  // 요일(YYYY-MM-DD) × 품목별 기확정 수량·납기 레그·전표번호 맵 (당일 확정 품목은 추가 추천 0b 고정)
  const confirmedProductMapByDate = useMemo(() => {
    type DayConfirmLeg = { deliveryDate: string; boxes: number; orderNos: string[] };
    type DayConfirmEntry = {
      boxes: number;
      totalBoxes: number;
      primaryDeliveryDate: string;
      orderNos: string[];
      legs: DayConfirmLeg[];
    };
    type MutableDayEntry = {
      totalBoxes: number;
      orderNos: string[];
      legsByDeliv: Map<string, DayConfirmLeg>;
    };
    const map = new Map<
      string,
      { byProductId: Map<number, DayConfirmEntry>; byName: Map<string, DayConfirmEntry> }
    >();
    const rawMap = new Map<
      string,
      { byProductId: Map<number, MutableDayEntry>; byName: Map<string, MutableDayEntry> }
    >();
    const addEntry = (
      bucket: Map<any, MutableDayEntry>,
      key: any,
      boxes: number,
      orderNo: string,
      deliveryDate: string
    ) => {
      const prev = bucket.get(key) || {
        totalBoxes: 0,
        orderNos: [],
        legsByDeliv: new Map<string, DayConfirmLeg>(),
      };
      prev.totalBoxes += boxes;
      if (orderNo && !prev.orderNos.includes(orderNo)) prev.orderNos.push(orderNo);
      const legKey = deliveryDate || '';
      const leg = prev.legsByDeliv.get(legKey) || { deliveryDate: legKey, boxes: 0, orderNos: [] };
      leg.boxes += boxes;
      if (orderNo && !leg.orderNos.includes(orderNo)) leg.orderNos.push(orderNo);
      prev.legsByDeliv.set(legKey, leg);
      bucket.set(key, prev);
    };
    const finalize = (m: MutableDayEntry): DayConfirmEntry => {
      const legs = Array.from(m.legsByDeliv.values()).sort((a, b) =>
        (a.deliveryDate || '9999-99-99').localeCompare(b.deliveryDate || '9999-99-99')
      );
      const primary = legs[0];
      return {
        boxes: primary ? primary.boxes : m.totalBoxes,
        totalBoxes: m.totalBoxes,
        primaryDeliveryDate: primary?.deliveryDate || '',
        orderNos: m.orderNos,
        legs,
      };
    };
    weekConfirmedPoList.forEach((po) => {
      const dStr = String(po.orderDate || '').slice(0, 10);
      if (!dStr) return;
      const delivStr = String(po.deliveryDate || '').slice(0, 10);
      let dayRaw = rawMap.get(dStr);
      if (!dayRaw) {
        dayRaw = { byProductId: new Map(), byName: new Map() };
        rawMap.set(dStr, dayRaw);
      }
      const orderNo = po.orderNo || '';
      (po.details || []).forEach((d: any) => {
        const qty = Number(d.orderQty) || 0;
        const pid = Number(d.productId) || 0;
        const itemDeliv = String(d.deliveryDate || '').slice(0, 10) || delivStr;
        if (pid > 0) addEntry(dayRaw!.byProductId, pid, qty, orderNo, itemDeliv);
        const nm = String(d.productName || d.product?.name || '')
          .trim()
          .toLowerCase();
        if (nm) addEntry(dayRaw!.byName, nm, qty, orderNo, itemDeliv);
      });
    });
    rawMap.forEach((dayRaw, dStr) => {
      const byProductId = new Map<number, DayConfirmEntry>();
      const byName = new Map<string, DayConfirmEntry>();
      dayRaw.byProductId.forEach((v, k) => byProductId.set(k, finalize(v)));
      dayRaw.byName.forEach((v, k) => byName.set(k, finalize(v)));
      map.set(dStr, { byProductId, byName });
    });
    return map;
  }, [weekConfirmedPoList]);

  const getRowDayConfirmStatus = useCallback(
    (dateStr: string | undefined, r: SheetRow) => {
      if (!dateStr) return null;
      const entry = confirmedProductMapByDate.get(dateStr);
      if (!entry) return null;
      const pid = Number(r.productId ?? r.id) || 0;
      if (pid > 0 && entry.byProductId.has(pid)) {
        return entry.byProductId.get(pid) || null;
      }
      const normNameKey = (r.name || '').trim().toLowerCase();
      return normNameKey ? entry.byName.get(normNameKey) || null : null;
    },
    [confirmedProductMapByDate]
  );

  // 전표 번호 요약 텍스트 (예: #001 ~ #024)
  const poRangeSummary = useMemo(() => {
    if (confirmedPoList.length === 0) return '';
    const nums = confirmedPoList
      .map((p) => {
        const parts = p.orderNo ? p.orderNo.split('-') : [];
        return parts.length >= 3 ? parts[2] : p.orderNo;
      })
      .filter(Boolean);
    if (nums.length <= 1) return `#${nums[0] || '001'}`;
    return `#${nums[0]} ~ #${nums[nums.length - 1]}`;
  }, [confirmedPoList]);

  // 확정 전표 총액 합계
  const totalConfirmedPoAmount = useMemo(() => {
    return confirmedPoList.reduce((sum, p) => sum + (p.totalAmount || 0), 0);
  }, [confirmedPoList]);

  // 1. 발주시트 정본 로드 (스마트발주 GFS 마스터와 실시간 동기화) — 선택 요일 날짜 + 비수주 기준일수 기준
  const loadOrderSheet = useCallback(async () => {
    setIsLoading(true);
    try {
      const params = new URLSearchParams();
      if (currentDayDate) params.set('date', currentDayDate);
      params.set('dormantDays', String(dormantDays));
      const qs = `?${params.toString()}`;
      const res = await fetch(`/api/gfs/order-sheet${qs}`, { cache: 'no-store' });
      if (res.status === 401) {
        window.location.href = '/login';
        return;
      }
      if (!res.ok) throw new Error(`발주시트 조회 실패 (HTTP ${res.status})`);
      const json = await res.json();
      if (json.success && Array.isArray(json.data?.rows)) {
        setLiveBomMeta({
          date: String(json.data.liveBomDate || ''),
          basisNote: String(json.data.liveBomBasisNote || ''),
          weekdayFactors: Array.isArray(json.data.liveBomWeekdayFactors)
            ? json.data.liveBomWeekdayFactors
            : undefined,
          weekdayNote: String(json.data.liveBomWeekdayNote || ''),
        });
        const loaded: SheetRow[] = json.data.rows.map((r: any) => {
          const pack = r.packUnit || r.packUnitAudit || 0;
          const total = (r.incoming || 0) + (r.currentStock || 0);
          const masterOrderDays = Number(r.targetOrderDays ?? r.days) || 0;
          const req = (r.dailyUsage || 0) * masterOrderDays;
          const suggest = pack > 0 ? Math.ceil(Math.max(0, req - total) / pack) : 0;
          return {
            id: r.id,
            productId: r.productId,
            targetOrderDays: masterOrderDays,
            supplier: r.supplier || '',
            name: r.name,
            boxesBase: r.boxesBase || 0,
            packUnit: r.packUnit || 0,
            packUnitAudit: r.packUnitAudit || 0,
            days: masterOrderDays,
            dailyUsage: r.dailyUsage || 0,
            incoming: r.incoming || 0,
            currentStock: r.currentStock || 0,
            bagPrice: r.bagPrice || 0,
            warehouse: r.warehouse || '',
            vendor: r.vendor || '',
            finalBoxes: suggest,
            manual: false,
            pendingBoxes: r.pendingBoxes || 0,
            pendingOrderNos: r.pendingOrderNos || [],
            pendingDetails: Array.isArray(r.pendingDetails) ? r.pendingDetails : [],
            latestOrderDate: r.latestOrderDate || '',
            baseIncoming: r.baseIncoming || 0,
            orderDay: r.orderDay || '',
            isBomDriven: r.isBomDriven,
            usageSource: r.usageSource,
            liveBomUsage: r.liveBomUsage,
            surveyDailyUsage: r.surveyDailyUsage,
            suppressedSurveyDailyUsage: r.suppressedSurveyDailyUsage || 0,
            simWeekdayUsages: Array.isArray(r.simWeekdayUsages) ? r.simWeekdayUsages : undefined,
            simTargetDateActualUsage:
              typeof r.simTargetDateActualUsage === 'number' ? r.simTargetDateActualUsage : undefined,
            isDormant: Boolean(r.isDormant),
            dormantTier: r.dormantTier || 'active',
            activeBomCount: Number(r.activeBomCount) || 0,
            lastBomOrderDate: r.lastBomOrderDate || '',
            lastSnapDecreaseDate: r.lastSnapDecreaseDate || '',
            discontinuedDate: r.discontinuedDate || '',
            status: r.status || '정상',
            orderCycle: r.orderCycle || '',
            leadDays: r.leadDays,
            orderMethod: r.orderMethod || '',
            partnerRemark: r.partnerRemark || '',
            partnerTel: r.partnerTel || '',
            partnerEmail: r.partnerEmail || '',
            partnerContact: r.partnerContact || '',
            isReplaced: Boolean(r.isReplaced),
            replacementNote: r.replacementNote || '',
            changeover: r.changeover || null,
            consumedSinceSnap: Number(r.consumedSinceSnap) || 0,
            snapAsOfDate: r.snapAsOfDate || '',
            isSurveyCanonical: r.isSurveyCanonical !== false,
          };
        });
        setRows(loaded);
        setSuppliers(json.data.suppliers || []);
        setDormantMeta({
          dormantCount: Number(json.data.dormantCount) || loaded.filter((x) => x.isDormant).length,
          unlinkedDormantCount:
            Number(json.data.unlinkedDormantCount) ||
            loaded.filter((x) => x.dormantTier === 'unlinked_dormant').length,
          latestOrderDate: json.data.dormantLatestOrderDate || '',
          latestSnapDate: json.data.dormantLatestSnapDate || '',
        });
      }
    } catch (err) {
      console.error('Failed to load order sheet', err);
    } finally {
      setIsLoading(false);
    }
  }, [currentDayDate, dormantDays]);

  useEffect(() => {
    loadOrderSheet();
  }, [loadOrderSheet]);

  useEffect(() => {
    const onOrderChanged = () => {
      void loadOrderSheet();
    };
    window.addEventListener(GFS_SALES_ORDER_CHANGED_EVENT, onOrderChanged);
    return () => window.removeEventListener(GFS_SALES_ORDER_CHANGED_EVENT, onOrderChanged);
  }, [loadOrderSheet]);

  // 삭제·비활성 품목 목록 및 개수 조회
  const loadDeletedProducts = useCallback(
    async (scopeOverride?: 'ui' | 'all') => {
      const targetScope = scopeOverride ?? deletedScope;
      setIsLoadingDeleted(true);
      try {
        const res = await fetch(`/api/master/product/lifecycle?scope=${targetScope}`, {
          cache: 'no-store',
        });
        if (!res.ok) return;
        const text = await res.text();
        if (!text) return;
        const json = JSON.parse(text);
        if (json.success && json.data) {
          setDeletedItems(Array.isArray(json.data.items) ? json.data.items : []);
          setDeletedCount(Number(json.data.uiDeletedCount) || 0);
          setTotalInactiveCount(Number(json.data.totalInactiveCount) || 0);
        }
      } catch (err) {
        console.error('Failed to load deleted products', err);
      } finally {
        setIsLoadingDeleted(false);
      }
    },
    [deletedScope]
  );

  useEffect(() => {
    void loadDeletedProducts();
  }, [loadDeletedProducts]);

  // 재고조회 등 타 탭에서 품목 복구/삭제 시 발주 시트 및 삭제 건수 실시간 동기화
  useEffect(() => {
    const onLifecycleChanged = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (detail?.source === 'order') return;
      void loadOrderSheet();
      void loadDeletedProducts();
    };
    window.addEventListener('gfs-product-lifecycle-changed', onLifecycleChanged);
    return () => window.removeEventListener('gfs-product-lifecycle-changed', onLifecycleChanged);
  }, [loadOrderSheet, loadDeletedProducts]);

  // 품목 소프트 삭제 확정 (발주화면 + 재고조회 동시 제외, DB 이력 보존)
  const handleConfirmDeleteProduct = async () => {
    if (!confirmDeleteRow || deletingProductId !== null) return;
    const targetRow = confirmDeleteRow;
    const productId = targetRow.productId ?? targetRow.id;
    setDeletingProductId(productId);
    try {
      const res = await fetch('/api/master/product/lifecycle', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: productId,
          action: 'delete',
          reason: '스마트 자재발주 화면에서 담당자 삭제',
        }),
      });
      const json = await res.json();
      if (!json.success) {
        alert('품목 삭제 실패: ' + (json.error || `HTTP ${res.status}`));
        return;
      }

      setRows((prev) => prev.filter((item) => (item.productId ?? item.id) !== productId));
      setItemTargetDaysOverrides((prev) => {
        if (prev[targetRow.id] === undefined) return prev;
        const next = { ...prev };
        delete next[targetRow.id];
        return next;
      });
      setOverrides((prev) => {
        const next: Record<string, Record<number, number>> = {};
        let changed = false;
        Object.entries(prev).forEach(([dateKey, map]) => {
          if (map[targetRow.id] !== undefined) {
            const copy = { ...map };
            delete copy[targetRow.id];
            next[dateKey] = copy;
            changed = true;
          } else {
            next[dateKey] = map;
          }
        });
        return changed ? next : prev;
      });
      setStagedOrders((prev) => {
        const next: Record<string, StagedOrderEntry> = {};
        let changed = false;
        Object.entries(prev).forEach(([k, entry]) => {
          if (entry.rowId === targetRow.id || entry.productId === productId) {
            changed = true;
          } else {
            next[k] = entry;
          }
        });
        return changed ? next : prev;
      });
      if (activeBriefingId === targetRow.id) setActiveBriefingId(null);

      setConfirmDeleteRow(null);
      setRecentDeletedNotice({
        id: productId,
        name: targetRow.name,
        partner: targetRow.supplier || targetRow.vendor || '',
      });
      void loadDeletedProducts();
      window.dispatchEvent(
        new CustomEvent('gfs-product-lifecycle-changed', {
          detail: { source: 'order', action: 'delete', ids: [productId] },
        })
      );
    } catch (err: any) {
      alert('품목 삭제 중 통신 오류: ' + (err?.message || String(err)));
    } finally {
      setDeletingProductId(null);
    }
  };

  // 삭제 품목 복구 (단건 또는 일괄)
  const handleRestoreProducts = async (ids: number[], isBatch = false) => {
    if (ids.length === 0 || restoringId !== null) return;
    setRestoringId(isBatch ? 'ALL' : ids[0]);
    try {
      const res = await fetch('/api/master/product/lifecycle', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids, action: 'restore' }),
      });
      const json = await res.json();
      if (!json.success) {
        alert('품목 복구 실패: ' + (json.error || `HTTP ${res.status}`));
        return;
      }
      if (recentDeletedNotice && ids.includes(recentDeletedNotice.id)) {
        setRecentDeletedNotice(null);
      }
      await Promise.all([loadOrderSheet(), loadDeletedProducts()]);
      window.dispatchEvent(
        new CustomEvent('gfs-product-lifecycle-changed', {
          detail: { source: 'order', action: 'restore', ids },
        })
      );
    } catch (err: any) {
      alert('품목 복구 중 통신 오류: ' + (err?.message || String(err)));
    } finally {
      setRestoringId(null);
    }
  };

  const filteredDeletedItems = useMemo(() => {
    if (!deletedKeyword.trim()) return deletedItems;
    return deletedItems.filter((it) =>
      matchesSearchKeyword([it.name, it.partnerName, it.warehouse, it.productCode], deletedKeyword)
    );
  }, [deletedItems, deletedKeyword]);

  // 2. 현재 주차(월~일)의 ERP 발주서(PO) 전표 일괄 조회 (요일별 발주완료 판정 + 당일 드로어 공용)
  const loadConfirmedPo = useCallback(async () => {
    const start = weekDates[0];
    const end = weekDates[6];
    if (!start || !end) return;
    setIsLoadingPo(true);
    try {
      const res = await fetch(`/api/purchase/order?startDate=${start}&endDate=${end}`, {
        cache: 'no-store',
      });
      const json = await res.json();
      if (json.success && Array.isArray(json.data)) {
        const valid = json.data.filter(
          (po: any) => po.status !== '발주취소' && po.status !== '취소'
        );
        setWeekConfirmedPoList(valid);
      } else {
        setWeekConfirmedPoList([]);
      }
    } catch {
      setWeekConfirmedPoList([]);
    } finally {
      setIsLoadingPo(false);
    }
  }, [weekDates]);

  useEffect(() => {
    loadConfirmedPo();
  }, [loadConfirmedPo]);

  // 3. 오늘 회사 창고에 들어올 양(입고 대기 목록) 로드
  const loadInboundPending = useCallback(async () => {
    setIsLoadingInbound(true);
    try {
      const res = await fetch('/api/purchase/receiving?type=pending_orders', {
        cache: 'no-store',
      });
      const json = await res.json();
      if (json.success && Array.isArray(json.data)) {
        const mapped: InboundInspectItem[] = json.data.map((item: any) => {
          const po = item.purchaseOrder || {};
          const prod = item.product || {};
          const orderQty = Number(item.remainQty || item.orderQty || 0);
          return {
            detailId: item.id,
            orderId: item.purchaseOrderId,
            orderNo: po.orderNo || '',
            orderDate: item.orderDate || po.orderDate || '',
            orderCycle: item.orderCycle || prod.orderCycle || '',
            leadDays: Number(item.leadDays) || 1,
            expectedDeliveryDate: item.expectedDeliveryDate || po.deliveryDate || '',
            partnerId: po.partnerId || '',
            partnerName: po.partnerName || po.partner?.name || '일반거래처',
            productId: Number(item.productId || prod.id || 0) || undefined,
            productCode: item.productCode || prod.productCode || '',
            productName: item.productName || prod.name || '',
            spec: prod.spec || item.spec || '',
            unit: item.unit || 'box',
            warehouse: prod.warehouse || '냉장',
            orderQty,
            actualRecvQty: orderQty, // 기본값은 오기로 한 수량(100%)
            unitPrice: Number(item.unitPrice || 0),
            amount: Number(item.amount || orderQty * (item.unitPrice || 0)),
            carNo: '',
            remark: '',
            checked: true, // 기본 선택
          };
        });
        setInboundItems(mapped);
      } else {
        setInboundItems([]);
      }
    } catch (err) {
      console.error('Failed to load pending inbound items', err);
      setInboundItems([]);
    } finally {
      setIsLoadingInbound(false);
    }
  }, []);

  useEffect(() => {
    loadInboundPending();
  }, [loadInboundPending]);

  // 날짜 1주일 단위 이동
  const handlePrevWeek = () => {
    const d = new Date(orderDate + 'T00:00:00');
    d.setDate(d.getDate() - 7);
    setOrderDate(toLocalISODate(d));
  };

  const handleNextWeek = () => {
    const d = new Date(orderDate + 'T00:00:00');
    d.setDate(d.getDate() + 7);
    setOrderDate(toLocalISODate(d));
  };

  const handleJumpToCurrentWeek = () => {
    setOrderDate(kstToday());
    const t = new Date();
    setDayIdx((t.getDay() + 6) % 7);
  };

  // ── 시뮬레이션(롤링 7일 무쇼트) 결과 캐시 클로저 — 메인 표·발주서·시뮬레이션 100% 단일 정본 ──
  const getCachedSimPlan = useMemo(() => {
    const cache = new Map<string, ReturnType<typeof buildRollingWeekPlan>>();
    const wf = simUseWeekdayPattern ? liveBomMeta.weekdayFactors : undefined;
    return (r: SheetRow, startDate: string, mode: StrategyMode) => {
      const key = `${mode}::${r.id}::${startDate}`;
      const hit = cache.get(key);
      if (hit) return hit;
      const minSafetyDays = mode === 'tight' ? 1.0 : mode === 'safety' ? 2.0 : 1.25;
      const useWarehouseBuffer = mode !== 'tight';
      const confirmedOrderDates = weekDates.filter((dStr) => Boolean(getRowDayConfirmStatus(dStr, r)));
      const plan = buildRollingWeekPlan({
        row: r,
        startDate,
        minSafetyDays,
        arrivalMode: 'afternoon',
        usageMultiplier: 1.0,
        weekdayFactors: wf,
        confirmedOrderDates,
        useWarehouseBuffer,
      });
      cache.set(key, plan);
      return plan;
    };
  }, [weekDates, simUseWeekdayPattern, liveBomMeta.weekdayFactors, getRowDayConfirmStatus]);

  // ── 품목별 자동 계산 플랜 (getRowMetrics 및 3대 전략 미리보기 공용) ──
  const computeRowAutoPlan = useCallback(
    (r: SheetRow, targetDayIdx: number, mode: StrategyMode) => {
      const pack = r.packUnit > 0 ? r.packUnit : r.packUnitAudit > 0 ? r.packUnitAudit : 1;
      const totalStock = Math.max(
        0,
        (r.incoming || 0) + (r.currentStock || 0) - (Number(r.consumedSinceSnap) || 0)
      );
      const dailyUsage = r.dailyUsage || 0;
      const stockDays = dailyUsage > 0 ? totalStock / dailyUsage : totalStock > 0 ? 99 : 0;

      const pattern = classifyPattern(r.supplier, r.orderDay);
      const isDaily = pattern === '매일';

      const masterOrderDays = Number(r.targetOrderDays ?? r.days) || 0;
      const strategyCalc = calcStrategyOrderDays({
        masterOrderDays,
        pattern,
        orderCycle: r.orderCycle,
        strategyMode: mode,
        orderDowMon0: targetDayIdx,
        supplier: r.supplier,
        orderDay: r.orderDay,
        leadDays: r.leadDays,
        warehouse: r.warehouse,
      });
      const baseTargetDays =
        itemTargetDaysOverrides[r.id] !== undefined
          ? itemTargetDaysOverrides[r.id]
          : strategyCalc.effectiveDays;
      const minFloorDays = itemTargetDaysOverrides[r.id] !== undefined ? 0 : strategyCalc.minFloorDays;

      const lossRate = baseTargetDays > 0 ? strategyCalc.lossRate : 1.0;
      const targetStock = Math.round(dailyUsage * baseTargetDays * lossRate);
      const shortageBags = Math.max(0, targetStock - totalStock);

      const hasIncoming = (r.incoming || 0) > 0;
      const isOverstocked = stockDays >= 60;
      const isPendingOverlap = dailyUsage > 0 && (r.incoming || 0) >= dailyUsage * 1.8;
      const isCriticalShortage = stockDays < 1.2 && (r.incoming || 0) <= 0 && dailyUsage > 0;
      const isSafetyShortage =
        baseTargetDays > 0 && totalStock < targetStock && dailyUsage > 0 && !isCriticalShortage;
      const isReplacedItem = r.name.includes('스팸(340g*20캔)') || (r as any).isReplaced;
      const targetDayDate = weekDates[targetDayIdx] || currentDayDate || kstToday();
      const scheduledExcl = getScheduledExclusion(r.name);
      const scheduledDate = r.discontinuedDate || scheduledExcl?.effectiveDate || '';
      const lifecycle = getProductLifecycleInfo(
        { status: r.status, discontinuedDate: scheduledDate, name: r.name },
        targetDayDate
      );
      const isPastScheduledDeletion = Boolean(
        (scheduledDate && targetDayDate >= scheduledDate) || lifecycle?.isBlocked
      );
      const cautionLabel = DISCONTINUED_CAUTION_MAP[r.name] || '';
      const isDiscontinuedItem = Boolean(cautionLabel || lifecycle || scheduledExcl?.label);

      let auditStatus: 'critical' | 'warning' | 'normal' | 'overstock' | 'pending_overlap' = 'normal';
      let auditLabel = '정상 재고';
      if (isReplacedItem) {
        auditStatus = 'overstock';
        auditLabel = '🔄 고미트 대체완료 (발주 0b)';
      } else if (isPastScheduledDeletion) {
        auditStatus = 'warning';
        auditLabel = lifecycle?.isTerminal ? `🚫 ${lifecycle.label}` : '🚫 삭제예정일 도래';
      } else if (isDiscontinuedItem) {
        auditStatus = 'warning';
        auditLabel = '🚨 단종 불용주의';
      } else if (isOverstocked) {
        auditStatus = 'overstock';
        auditLabel = '60일+ 과잉재고';
      } else if (isCriticalShortage) {
        auditStatus = 'critical';
        auditLabel = '🚨 결품초임박';
      } else if (isSafetyShortage) {
        auditStatus = 'warning';
        auditLabel = hasIncoming ? '⚠️ 기발주포함 부족' : '⚠️ 안전미달';
      } else if (isPendingOverlap) {
        auditStatus = 'pending_overlap';
        auditLabel = '기발주 입고충분';
      }

      let suggestedBoxes =
        isOverstocked || isReplacedItem || isPastScheduledDeletion || dailyUsage <= 0
          ? 0
          : pack > 0 && shortageBags > 0
          ? Math.ceil(shortageBags / pack)
          : 0;

      const baseMask = activeDayMask || weekDates.map(() => true);
      const itemDayMask = weekDates.map(
        (dStr, i) => Boolean(baseMask[i]) && !getRowDayConfirmStatus(dStr, r)
      );
      const canUseSimUnified =
        itemTargetDaysOverrides[r.id] === undefined &&
        !isOverstocked &&
        !isReplacedItem &&
        !isPastScheduledDeletion &&
        dailyUsage > 0 &&
        Boolean(targetDayDate) &&
        targetDayDate >= kstToday();

      let week: number[];
      if (canUseSimUnified) {
        const simPlan = getCachedSimPlan(r, targetDayDate, mode);
        week = weekDates.map((dStr, i) =>
          itemDayMask[i] ? Math.max(0, Number(simPlan.byOrderDate[dStr]) || 0) : 0
        );
        suggestedBoxes = week.reduce((s, v) => s + v, 0);
      } else {
        const minTodayBoxes =
          itemTargetDaysOverrides[r.id] === undefined && strategyCalc.calendarCoverageDays > 0 && pack > 0
            ? Math.ceil(
                Math.max(
                  0,
                  Math.round(dailyUsage * strategyCalc.calendarCoverageDays * strategyCalc.lossRate) -
                    totalStock
                ) / pack
              )
            : 0;
        week = splitWeek(r, suggestedBoxes, itemDayMask, {
          weekendRelief: false,
          singleOrderCoverage:
            itemTargetDaysOverrides[r.id] === undefined && strategyCalc.isSingleOrderCoverage,
          minDayCoverage:
            minTodayBoxes > 0 ? { dow: targetDayIdx, boxes: minTodayBoxes } : undefined,
        });
      }
      const targetDayConfirm = getRowDayConfirmStatus(targetDayDate, r);
      const confirmedTodayLegs = targetDayConfirm?.legs || [];
      const confirmedPrimaryDeliveryDate = targetDayConfirm?.primaryDeliveryDate || '';

      // 분할 발주 현황 집계: 발주일(orderDate) 기준으로 그룹핑 (현재 탭 발주분 + 같은 주차/향후 예정 미입고)
      // (과거 지난주 미입고 지연분은 '분할'로 오인되지 않도록 제외)
      const splitLegMap = new Map<
        string,
        {
          orderDate: string;
          boxes: number;
          orderNos: string[];
          deliveryDates: string[];
          isCurrent: boolean;
        }
      >();
      const seenDetailKeys = new Set<string>();
      const pushSplitOrderLeg = (
        orderNo: string,
        orderDate: string,
        deliveryDate: string,
        boxes: number,
        isCurrent: boolean
      ) => {
        if (boxes <= 0) return;
        const od = orderDate || '';
        const dd = deliveryDate || '';
        const dedupKey = `${orderNo}::${dd}`;
        if (orderNo && seenDetailKeys.has(dedupKey)) {
          if (isCurrent) {
            const existing = splitLegMap.get(od);
            if (existing) existing.isCurrent = true;
          }
          return;
        }
        if (orderNo) seenDetailKeys.add(dedupKey);
        const cur = splitLegMap.get(od) || {
          orderDate: od,
          boxes: 0,
          orderNos: [],
          deliveryDates: [],
          isCurrent: false,
        };
        cur.boxes += boxes;
        if (orderNo && !cur.orderNos.includes(orderNo)) cur.orderNos.push(orderNo);
        if (dd && !cur.deliveryDates.includes(dd)) cur.deliveryDates.push(dd);
        if (isCurrent) cur.isCurrent = true;
        splitLegMap.set(od, cur);
      };

      for (const leg of confirmedTodayLegs) {
        if (leg.orderNos.length > 0) {
          for (const ono of leg.orderNos) {
            if (ono) seenDetailKeys.add(`${ono}::${leg.deliveryDate || ''}`);
          }
        }
        const cur = splitLegMap.get(targetDayDate) || {
          orderDate: targetDayDate,
          boxes: 0,
          orderNos: [],
          deliveryDates: [],
          isCurrent: false,
        };
        cur.boxes += leg.boxes;
        for (const ono of leg.orderNos) {
          if (ono && !cur.orderNos.includes(ono)) cur.orderNos.push(ono);
        }
        if (leg.deliveryDate && !cur.deliveryDates.includes(leg.deliveryDate)) {
          cur.deliveryDates.push(leg.deliveryDate);
        }
        cur.isCurrent = true;
        splitLegMap.set(targetDayDate, cur);
      }

      const weekStartYmd = weekDates[0] || '';
      const weekEndYmd = weekDates[6] || '';
      for (const pd of r.pendingDetails || []) {
        const pdOrderDate = String(pd.orderDate || '').slice(0, 10);
        const pdDelivDate = String(pd.deliveryDate || '').slice(0, 10);
        const pdQty = Number(pd.orderQty) || Number(pd.remainQty) || 0;
        const inScope =
          Boolean(pdOrderDate) &&
          ((pdOrderDate >= weekStartYmd && pdOrderDate <= weekEndYmd) ||
            pdOrderDate >= targetDayDate);
        if (!inScope) continue;
        pushSplitOrderLeg(
          pd.orderNo || '',
          pdOrderDate,
          pdDelivDate,
          pdQty,
          pdOrderDate === targetDayDate
        );
      }

      const splitScheduleLegs = Array.from(splitLegMap.values()).sort((a, b) =>
        (a.orderDate || '9999-99-99').localeCompare(b.orderDate || '9999-99-99')
      );
      const boxPrice = calcBoxPrice(r.bagPrice, pack);

      return {
        pack,
        boxPrice,
        totalStock,
        dailyUsage,
        stockDays,
        pattern,
        isDaily,
        masterOrderDays,
        minFloorDays,
        targetDays: baseTargetDays,
        lossRate,
        targetStock,
        shortageBags,
        auditStatus,
        auditLabel,
        cautionLabel,
        isPastScheduledDeletion,
        scheduledDate,
        suggestedBoxes,
        week,
        targetDayDate,
        isConfirmedOnTargetDay: Boolean(targetDayConfirm),
        confirmedTodayBoxes: targetDayConfirm?.boxes || 0,
        confirmedTodayTotalBoxes: targetDayConfirm?.totalBoxes || 0,
        confirmedPrimaryDeliveryDate,
        confirmedTodayLegs,
        confirmedTodayOrderNos: targetDayConfirm?.orderNos || [],
        splitScheduleLegs,
        autoDayQty: isPastScheduledDeletion ? 0 : week[targetDayIdx] || 0,
      };
    },
    [
      itemTargetDaysOverrides,
      weekDates,
      currentDayDate,
      activeDayMask,
      getRowDayConfirmStatus,
      getCachedSimPlan,
    ]
  );

  // ── 품목별 다이내믹 지표 산출 함수 (자동 플랜 + 날짜별 바구니·수동수정 반영) ──
  const getRowMetrics = useCallback(
    (r: SheetRow, targetDayIdx: number) => {
      const plan = computeRowAutoPlan(r, targetDayIdx, strategyMode);
      const stagedList = getStagedEntriesForRow(stagedOrders, plan.targetDayDate, r.id);
      const stagedTotalQty = stagedList.reduce((sum, e) => sum + (Number(e.qty) || 0), 0);
      const override = plan.isPastScheduledDeletion ? 0 : overrides[plan.targetDayDate]?.[r.id];
      const dayQty = plan.isPastScheduledDeletion
        ? 0
        : stagedList.length > 0
        ? stagedTotalQty
        : override !== undefined
        ? override
        : plan.autoDayQty;
      const amount = dayQty * plan.boxPrice;

      return {
        ...plan,
        dayQty,
        amount,
      };
    },
    [computeRowAutoPlan, strategyMode, overrides, stagedOrders]
  );

  const simStartDate = useMemo(() => {
    const today = kstToday();
    return currentDayDate && currentDayDate >= today ? currentDayDate : today;
  }, [currentDayDate]);

  const getItemWeekSimInputs = useCallback(
    (r: SheetRow) => {
      const plan = computeRowAutoPlan(r, dayIdx, strategyMode);
      const confirmedDayFlags = weekDates.map((dStr) => Boolean(getRowDayConfirmStatus(dStr, r)));
      const plannedSplitLegs: Array<{ orderDate: string; deliveryDate: string; boxes: number }> = [];
      const unconfirmedWeekSplitLegs: Array<Array<{ deliveryDate: string; boxes: number }>> = [];
      const confirmedWeekBoxes: number[] = [];
      const confirmedWeekLegs: Array<Array<{ deliveryDate: string; boxes: number }>> = [];
      const pack = Math.max(1, Number(r.packUnit) || 1);

      const unconfirmedWeekBoxes = weekDates.map((dStr, i) => {
        // 기확정 요일별 PO 수량 및 납기 분리 내역 집계 (시뮬레이션 하단 카드 표시용)
        const poLegMap = new Map<string, number>();
        let poDayTotal = 0;
        for (const po of r.pendingDetails || []) {
          if (po.orderDate !== dStr) continue;
          const u = String(po.unit || '').trim().toLowerCase();
          const rawQty = Math.max(0, Number(po.orderQty) || Number(po.remainQty) || 0);
          const bx =
            u === 'box' || u === '박스' || u === 'bx' || u === 'ctn' || u === ''
              ? rawQty
              : Math.round((rawQty / pack) * 10) / 10;
          if (bx <= 0) continue;
          poDayTotal += bx;
          const deliv = normalizeDateYmd(po.deliveryDate) || '';
          poLegMap.set(deliv, Math.round(((poLegMap.get(deliv) || 0) + bx) * 10) / 10);
        }
        confirmedWeekBoxes.push(Math.round(poDayTotal * 10) / 10);
        confirmedWeekLegs.push(
          Array.from(poLegMap.entries())
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([deliveryDate, boxes]) => ({ deliveryDate, boxes }))
        );

        if (dStr < simStartDate || confirmedDayFlags[i]) {
          unconfirmedWeekSplitLegs.push([]);
          return 0;
        }
        const stagedList = getStagedEntriesForRow(stagedOrders, dStr, r.id);
        if (stagedList.length > 0) {
          const total = stagedList.reduce((sum, e) => sum + Math.max(0, Number(e.qty) || 0), 0);
          const hasSplitOrCustom =
            stagedList.length >= 2 || stagedList.some((e) => Boolean(e.deliveryDate));
          if (hasSplitOrCustom) {
            const legMap = new Map<string, number>();
            for (const e of stagedList) {
              const bx = Math.max(0, Number(e.qty) || 0);
              if (bx <= 0) continue;
              const deliv = normalizeDateYmd(e.deliveryDate || '') || '';
              if (!deliv) continue;
              legMap.set(deliv, (legMap.get(deliv) || 0) + bx);
            }
            const sortedLegs = Array.from(legMap.entries())
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([deliveryDate, boxes]) => ({ deliveryDate, boxes }));
            unconfirmedWeekSplitLegs.push(sortedLegs);
            for (const l of sortedLegs) {
              plannedSplitLegs.push({
                orderDate: dStr,
                deliveryDate: l.deliveryDate,
                boxes: l.boxes,
              });
            }
          } else {
            unconfirmedWeekSplitLegs.push([]);
          }
          return total;
        }
        unconfirmedWeekSplitLegs.push([]);
        const ov = overrides[dStr]?.[r.id];
        if (ov !== undefined) return Math.max(0, Number(ov) || 0);
        return plan.isPastScheduledDeletion ? 0 : Math.max(0, Number(plan.week[i]) || 0);
      });

      return {
        unconfirmedWeekBoxes,
        confirmedDayFlags,
        plannedSplitLegs,
        unconfirmedWeekSplitLegs,
        confirmedWeekBoxes,
        confirmedWeekLegs,
      };
    },
    [
      computeRowAutoPlan,
      dayIdx,
      strategyMode,
      weekDates,
      simStartDate,
      getRowDayConfirmStatus,
      stagedOrders,
      overrides,
    ]
  );

  const handleApplySimDayBoxes = useCallback(
    (dateStr: string, productId: number, newBoxes: number) => {
      const safeBoxes = Math.max(0, Math.round(Number(newBoxes) || 0));
      setOverrides((prev) => ({
        ...prev,
        [dateStr]: {
          ...(prev[dateStr] || {}),
          [productId]: safeBoxes,
        },
      }));
      const key = makeStagedKey(dateStr, productId);
      setStagedOrders((prev) => {
        if (!prev[key]) return prev;
        if (safeBoxes <= 0) {
          const next = { ...prev };
          delete next[key];
          return next;
        }
        return {
          ...prev,
          [key]: { ...prev[key], qty: safeBoxes },
        };
      });
    },
    []
  );

  // 10일 시뮬레이션 창에서 기입한 요일별 발주 수량을 날짜별 실제 발주서(PO)로 생성·병합
  const handleCommitSimWeekOrders = useCallback(
    async (
      targetRow: SheetRow,
      entries: Array<{ orderDate: string; boxes: number; deliveryDate?: string }>
    ): Promise<{ ok: boolean; message: string }> => {
      const valid = entries.filter((e) => /^\d{4}-\d{2}-\d{2}$/.test(e.orderDate) && e.boxes > 0);
      if (valid.length === 0) {
        return { ok: false, message: '반영할 날짜별 발주 수량이 없습니다.' };
      }

      const byOrderDate = new Map<string, Array<{ boxes: number; deliveryDate?: string }>>();
      for (const e of valid) {
        const arr = byOrderDate.get(e.orderDate) || [];
        arr.push({ boxes: e.boxes, deliveryDate: e.deliveryDate });
        byOrderDate.set(e.orderDate, arr);
      }

      const pack = targetRow.packUnit > 0 ? targetRow.packUnit : targetRow.packUnitAudit > 0 ? targetRow.packUnitAudit : 1;
      const boxPrice = calcBoxPrice(targetRow.bagPrice, pack);
      const pid = Number(targetRow.productId ?? targetRow.id) || 0;
      const committedDates = [...byOrderDate.keys()].sort();
      const summaryParts: string[] = [];

      for (const oDate of committedDates) {
        const groupItems = byOrderDate.get(oDate)!;
        const res = await fetch('/api/gfs/order-result', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            orderDate: oDate,
            mergeMode: 'merge',
            memo: '10일 시뮬레이션 요일별 발주 반영',
            items: groupItems.map((it) => ({
              productId: pid,
              productCode: '',
              productName: targetRow.name,
              orderQty: it.boxes,
              unit: 'box',
              unitPrice: boxPrice,
              totalAmount: Math.round(it.boxes * boxPrice),
              partnerName: targetRow.supplier || undefined,
              ...(it.deliveryDate ? { deliveryDate: it.deliveryDate } : {}),
            })),
          }),
        });
        const json = await res.json().catch(() => null);
        if (!res.ok || !json?.success) {
          return {
            ok: false,
            message: `${oDate} 발주 반영 실패: ${json?.error || `HTTP ${res.status}`}`,
          };
        }
        const dayTotal = groupItems.reduce((s, x) => s + x.boxes, 0);
        const orderNos = Array.isArray(json.orders)
          ? json.orders.map((o: any) => o.orderNo).filter(Boolean).join(',')
          : '';
        summaryParts.push(
          `${oDate.slice(5)}(${getWeekdayCharYmd(oDate)}) ${dayTotal}b${orderNos ? ` [${orderNos}]` : ''}`
        );
      }

      // 반영된 날짜의 임시 수정치·바구니 정리 (이중 계상 방지)
      setOverrides((prev) => {
        const next = { ...prev };
        for (const oDate of committedDates) {
          if (next[oDate]?.[targetRow.id] !== undefined) {
            const copy = { ...next[oDate] };
            delete copy[targetRow.id];
            next[oDate] = copy;
          }
        }
        return next;
      });
      setStagedOrders((prev) => {
        const next = { ...prev };
        for (const oDate of committedDates) {
          deleteStagedEntriesForRow(next, oDate, targetRow.id);
        }
        return next;
      });

      await Promise.all([loadConfirmedPo(), loadOrderSheet(), loadInboundPending()]);

      return {
        ok: true,
        message: `발주서 반영 완료: ${summaryParts.join(' · ')}`,
      };
    },
    [loadConfirmedPo, loadOrderSheet, loadInboundPending]
  );

  // 품목별 확보일수 미세조정 핸들러 (±0.5일, 0일 가능)
  const handleStepTargetDays = (id: number, currentDays: number, step: number, masterDays: number) => {
    const nextDays = Math.max(0, Math.round((currentDays + step) * 100) / 100);
    setItemTargetDaysOverrides((prev) => {
      if (nextDays === masterDays) {
        const next = { ...prev };
        delete next[id];
        return next;
      }
      return { ...prev, [id]: nextDays };
    });
  };

  // 품목별 확보일수 직접 입력 확정
  const handleCommitOrderDaysInput = (id: number, raw: string, masterDays: number) => {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 0) {
      const normalized = Math.round(parsed * 100) / 100;
      setItemTargetDaysOverrides((prev) => {
        if (normalized === masterDays) {
          const next = { ...prev };
          delete next[id];
          return next;
        }
        return { ...prev, [id]: normalized };
      });
    }
    setEditingOrderDays(null);
  };

  // 변경된 확보일수를 품목 마스터(DB Product.targetOrderDays)에 영구 저장
  const handleSaveOrderDays = async (row: SheetRow, nextDays: number) => {
    const productId = row.productId ?? row.id;
    const normalized = Math.max(0, Math.round(nextDays * 100) / 100);
    setSavingOrderDaysId(row.id);
    try {
      const res = await fetch('/api/inventory/stock', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          updates: [{ id: 0, productId, targetOrderDays: normalized }],
        }),
      });
      const json = await res.json();
      if (!json.success) {
        alert('확보일수 저장 실패: ' + (json.error || `HTTP ${res.status}`));
        return;
      }
      setRows((prev) =>
        prev.map((item) =>
          item.id === row.id ? { ...item, targetOrderDays: normalized, days: normalized } : item
        )
      );
      setItemTargetDaysOverrides((prev) => {
        const next = { ...prev };
        delete next[row.id];
        return next;
      });
    } catch (err: any) {
      alert('확보일수 저장 중 통신 오류: ' + (err?.message || String(err)));
    } finally {
      setSavingOrderDaysId(null);
    }
  };

  // 보관창고 고유 목록 추출 (자재 표준 순서 우선)
  const warehouseOptions = useMemo(() => {
    const order = ['냉장1', '냉장2', '냉동', '상온', '부자재'];
    const set = new Set<string>();
    rows.forEach((r) => {
      const wh = (r.warehouse || '').trim();
      if (wh) set.add(wh);
    });
    return Array.from(set).sort((a, b) => {
      const ia = order.indexOf(a);
      const ib = order.indexOf(b);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a.localeCompare(b);
    });
  }, [rows]);

  // 부자재 기본 노출 창 판별 (화·일 재고조사 연동: KST 일요일 18:00 ~ 수요일 23:59)
  const inSubMatWindow = useMemo(() => {
    void nowKstMinutes;
    return isSubMaterialOrderWindowKst();
  }, [nowKstMinutes]);

  const effectiveShowSubMaterials = useMemo(() => {
    if (subMatVisibility === 'show') return true;
    if (subMatVisibility === 'hide') return false;
    return inSubMatWindow;
  }, [subMatVisibility, inSubMatWindow]);

  const isSubMatForcedVisible = useCallback(
    (r: SheetRow, auditStatus: string, isConfirmed: boolean, manual: boolean, hasStaged: boolean) => {
      if (keyword.trim()) return true;
      if (warehouseFilter === '부자재') return true;
      if (auditStatus === 'critical') return true; // 결품초임박은 요일 무관 항상 노출
      if ((Number(r.pendingBoxes) || 0) > 0) return true; // 기발주 있음
      if (isConfirmed || manual || hasStaged) return true; // 당일 확정·수동입력·담기
      return false;
    },
    [keyword, warehouseFilter]
  );

  // 현재 숨겨진 비긴급 부자재 품목 수 (목~일 낮에 토글 버튼 배지 표시)
  const hiddenSubMatCount = useMemo(() => {
    if (effectiveShowSubMaterials || warehouseFilter === '부자재' || keyword.trim()) return 0;
    let cnt = 0;
    rows.forEach((r) => {
      if (!isSubMaterialRow(r)) return;
      if (!showDormant && r.isDormant) return;
      const m = getRowMetrics(r, dayIdx);
      const hasStaged = getStagedEntriesForRow(stagedOrders, currentDayDate, r.id).length > 0;
      const isManual = overrides[currentDayDate]?.[r.id] !== undefined;
      if (!isSubMatForcedVisible(r, m.auditStatus, m.isConfirmedOnTargetDay, isManual, hasStaged)) {
        cnt += 1;
      }
    });
    return cnt;
  }, [
    rows,
    effectiveShowSubMaterials,
    warehouseFilter,
    keyword,
    showDormant,
    getRowMetrics,
    dayIdx,
    stagedOrders,
    overrides,
    currentDayDate,
    isSubMatForcedVisible,
  ]);

  // 요일 탭별 통계 (해당 요일 자동 분할량 기준)
  const dayStats = useMemo(() => {
    return DAY_CHARS.map((_, d) => {
      let items = 0;
      let boxes = 0;
      let amt = 0;
      rows.forEach((r) => {
        if (!showDormant && r.isDormant && !keyword.trim()) return;
        if (supplierFilter !== '전체' && r.supplier !== supplierFilter) return;
        if (warehouseFilter !== '전체' && (r.warehouse || '').trim() !== warehouseFilter) return;
        if (patternFilter !== '전체' && classifyPattern(r.supplier, r.orderDay) !== patternFilter) return;
        if (
          keyword.trim() &&
          !matchesSearchKeyword([r.name, r.supplier], keyword)
        ) {
          return;
        }
        const m = getRowMetrics(r, d);
        const isManual = overrides[weekDates[d] || currentDayDate]?.[r.id] !== undefined;
        if (
          !effectiveShowSubMaterials &&
          isSubMaterialRow(r) &&
          !isSubMatForcedVisible(r, m.auditStatus, m.isConfirmedOnTargetDay, isManual, false)
        ) {
          return;
        }
        if (m.dayQty > 0) {
          items += 1;
          boxes += m.dayQty;
          amt += m.amount;
        }
      });
      return { items, boxes, amt };
    });
  }, [
    rows,
    showDormant,
    supplierFilter,
    warehouseFilter,
    patternFilter,
    keyword,
    getRowMetrics,
    overrides,
    weekDates,
    currentDayDate,
    effectiveShowSubMaterials,
    isSubMatForcedVisible,
  ]);

  // 타 요일 납품 등으로 오늘 배정이 0이지만 재고가 매우 부족(1.5일 미만)한 품목 감지 (비수주 휴면 품목 제외)
  const offScheduleUrgentItems = useMemo(() => {
    return rows
      .map((r) => {
        if (r.isDormant) return null;
        const pattern = classifyPattern(r.supplier, r.orderDay);
        const m = getRowMetrics(r, dayIdx);
        if (
          !m.isConfirmedOnTargetDay &&
          m.suggestedBoxes > 0 &&
          m.dayQty === 0 &&
          (m.stockDays < 1.5 || r.currentStock <= 0)
        ) {
          return { r, m, pattern };
        }
        return null;
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => a.m.stockDays - b.m.stockDays);
  }, [rows, dayIdx, getRowMetrics]);

  // 현재 요일에 해당하는 발주 행 목록
  const baseDayRows = useMemo(() => {
    const mapped = rows
      .map((r) => {
        if (!showDormant && r.isDormant && !keyword.trim()) return null;
        if (supplierFilter !== '전체' && r.supplier !== supplierFilter) return null;
        if (warehouseFilter !== '전체' && (r.warehouse || '').trim() !== warehouseFilter) return null;
        const pattern = classifyPattern(r.supplier, r.orderDay);
        if (patternFilter !== '전체' && pattern !== patternFilter) return null;
        if (
          keyword.trim() &&
          !matchesSearchKeyword([r.name, r.supplier], keyword)
        ) {
          return null;
        }
        const m = getRowMetrics(r, dayIdx);
        // 부자재 재고조사(화·일) 연동: 일요일 18:00 ~ 수요일 외에는 비긴급 부자재 기본 숨김
        if (!effectiveShowSubMaterials && isSubMaterialRow(r)) {
          const hasStaged = getStagedEntriesForRow(stagedOrders, currentDayDate, r.id).length > 0;
          const isManual = overrides[currentDayDate]?.[r.id] !== undefined;
          if (!isSubMatForcedVisible(r, m.auditStatus, m.isConfirmedOnTargetDay, isManual, hasStaged)) {
            return null;
          }
        }
        if (
          showOnlySurveyCanonical &&
          !keyword.trim() &&
          r.isSurveyCanonical === false &&
          !m.isConfirmedOnTargetDay &&
          m.dayQty <= 0 &&
          !(Number(r.pendingBoxes || 0) > 0)
        ) {
          return null;
        }
        if (urgencyFilter === 'critical' && m.auditStatus !== 'critical') return null;
        if (urgencyFilter === 'warning' && m.auditStatus !== 'warning') return null;
        if (urgencyFilter === 'pending' && !(Number(r.pendingBoxes || 0) > 0)) return null;
        if (urgencyFilter === 'zeroPrice' && !(m.dayQty > 0 && m.boxPrice <= 0)) return null;
        if (showOnlyUrgentUnallocated) {
          if (
            m.isConfirmedOnTargetDay ||
            !(m.suggestedBoxes > 0 && m.dayQty === 0 && (m.stockDays < 1.5 || r.currentStock <= 0))
          ) {
            return null;
          }
          return { r, m, pattern };
        }
        // showOnlyOrderable 가 true 일 때는 선택한 요일(금일)에 발주 가능한 품목 전체 표시 (추천 0박스여도 오늘 발주 가능 거래처면 표시)
        if (showOnlyOrderable && urgencyFilter === 'all' && !keyword.trim()) {
          const leadDays = Number(r.leadDays) || parseLeadTimeDays(r.orderCycle) || 1;
          const allowedDays = getOrderAllowedDays(r.supplier, r.orderDay, r.orderCycle, leadDays);
          const canOrderToday = Boolean(allowedDays[dayIdx]);
          if (!canOrderToday && m.dayQty <= 0 && !m.isConfirmedOnTargetDay) return null;
        }
        return { r, m, pattern };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    if (sortMode === 'urgency') {
      const rank = (item: (typeof mapped)[number]) => {
        if (item.m.auditStatus === 'critical') return 0;
        if (item.m.auditStatus === 'warning') return 1;
        if (item.m.dayQty > 0) return 2;
        return 3;
      };
      mapped.sort((a, b) => rank(a) - rank(b) || a.m.stockDays - b.m.stockDays);
    } else if (sortMode === 'cutoff') {
      const getCutoffSortKey = (item: (typeof mapped)[number]) => {
        const info = resolveOrderMethodInfo({
          orderMethod: item.r.orderMethod,
          supplier: item.r.supplier,
          warehouse: item.r.warehouse,
          productName: item.r.name,
        });
        const isCompleted = (item.r.pendingBoxes || 0) > 0;
        if (isCompleted) return { tier: 3, mins: info.cutoffMinutes ?? 9999 };
        if (info.cutoffMinutes === null) return { tier: 2, mins: 9999 };
        if (info.cutoffMinutes < nowKstMinutes) return { tier: 0, mins: info.cutoffMinutes };
        return { tier: 1, mins: info.cutoffMinutes };
      };
      mapped.sort((a, b) => {
        const ka = getCutoffSortKey(a);
        const kb = getCutoffSortKey(b);
        return (
          ka.tier - kb.tier ||
          ka.mins - kb.mins ||
          a.r.supplier.localeCompare(b.r.supplier, 'ko') ||
          a.m.stockDays - b.m.stockDays
        );
      });
    }
    return mapped;
  }, [
    rows,
    showDormant,
    supplierFilter,
    warehouseFilter,
    urgencyFilter,
    patternFilter,
    keyword,
    dayIdx,
    getRowMetrics,
    showOnlyOrderable,
    showOnlySurveyCanonical,
    effectiveShowSubMaterials,
    isSubMatForcedVisible,
    stagedOrders,
    overrides,
    currentDayDate,
    showOnlyUrgentUnallocated,
    sortMode,
    nowKstMinutes,
  ]);

  const [simScanReady, setSimScanReady] = useState(false);
  useEffect(() => {
    if (baseDayRows.length === 0) return;
    if (showShortageScanModal) {
      setSimScanReady(true);
      return;
    }
    const timer = window.setTimeout(() => setSimScanReady(true), 200);
    return () => window.clearTimeout(timer);
  }, [baseDayRows.length, showShortageScanModal]);

  const shortageScanData = useMemo(() => {
    const byRowId = new Map<number, ItemSimulationResult>();
    if (!simScanReady && !showShortageScanModal) {
      return { entries: [] as ShortageScanEntry[], byRowId, totalScanned: baseDayRows.length };
    }
    const entries: ShortageScanEntry[] = [];
    for (const { r } of baseDayRows) {
      if (r.isDormant || r.isReplaced || !(Number(r.dailyUsage) > 0)) continue;
      const { unconfirmedWeekBoxes, confirmedDayFlags, plannedSplitLegs } = getItemWeekSimInputs(r);
      const sim = simulateItemInventory({
        row: r,
        startDate: simStartDate,
        weekDates,
        unconfirmedWeekBoxes,
        confirmedDayFlags,
        plannedSplitLegs,
        arrivalMode: 'afternoon',
        usageMultiplier: 1.0,
        weekdayFactors: simUseWeekdayPattern ? liveBomMeta.weekdayFactors : undefined,
        horizonDays: 10,
      });
      byRowId.set(r.id, sim);
      if (sim.shortageCount > 0) {
        entries.push({ row: r, sim, unconfirmedWeekBoxes });
      }
    }
    entries.sort((a, b) => {
      const da = a.sim.firstShortageDate || '9999-99-99';
      const db = b.sim.firstShortageDate || '9999-99-99';
      if (da !== db) return da.localeCompare(db);
      return a.sim.minBeforeDeliveryBags - b.sim.minBeforeDeliveryBags;
    });
    return { entries, byRowId, totalScanned: baseDayRows.length };
  }, [simScanReady, showShortageScanModal, baseDayRows, getItemWeekSimInputs, simStartDate, weekDates, simUseWeekdayPattern, liveBomMeta.weekdayFactors]);

  const briefingSources = useMemo<BriefingRowSource[]>(() => {
    const nextIdx = (dayIdx + 1) % 7;
    return rows.map((r) => {
      const m = getRowMetrics(r, dayIdx);
      const nextPlan = computeRowAutoPlan(r, nextIdx, strategyMode);
      return {
        row: r,
        dayQty: m.dayQty,
        autoDayQty: m.autoDayQty,
        nextDayAutoQty: nextPlan.autoDayQty,
        boxPrice: m.boxPrice,
        isConfirmedToday: m.isConfirmedOnTargetDay,
        sim: shortageScanData.byRowId.get(r.id),
      };
    });
  }, [rows, dayIdx, getRowMetrics, computeRowAutoPlan, strategyMode, shortageScanData.byRowId]);

  const prevBatchOpenRef = useRef(false);
  useEffect(() => {
    const justOpened = showBatchDispatchModal && !prevBatchOpenRef.current;
    prevBatchOpenRef.current = showBatchDispatchModal;
    if (showBatchDispatchModal) {
      setDispatchTargetDate(currentDayDate || orderDate);
    }
    if (justOpened) {
      // 다른 탭(발주관리)이나 DB에서 수정된 확정 발주 수량이 발주서 전송 창에 즉시 반영되도록 재조회
      void loadConfirmedPo();
      void loadOrderSheet();
    }
  }, [showBatchDispatchModal, currentDayDate, orderDate, loadConfirmedPo, loadOrderSheet]);

  const batchDispatchData = useMemo(() => {
    const baseDate = currentDayDate || orderDate;
    if (!showBatchDispatchModal || !baseDate) {
      return {
        dateTabs: [] as BatchDispatchDateTab[],
        suppliersByDate: {} as Record<string, BatchDispatchSupplier[]>,
        allSuppliersMeta: [] as BatchDispatchSupplier[],
      };
    }

    const horizonDates = Array.from({ length: 7 }, (_, i) => addDaysYmd(baseDate, i));
    const mapByDate = new Map<string, Map<string, BatchDispatchSupplier>>();
    const allSuppliersMetaMap = new Map<string, BatchDispatchSupplier>();
    for (const dStr of horizonDates) {
      mapByDate.set(dStr, new Map());
    }

    const pushItem = (
      dStr: string,
      r: SheetRow,
      items: BatchDispatchSupplier['items'],
      isConfirmed: boolean
    ) => {
      if (items.length === 0) return;
      const bySup = mapByDate.get(dStr);
      if (!bySup) return;
      const existing = bySup.get(r.supplier);
      if (existing) {
        existing.items.push(...items);
        if (isConfirmed) existing.isConfirmed = true;
      } else {
        bySup.set(r.supplier, {
          supplier: r.supplier,
          info: resolveOrderMethodInfo({
            orderMethod: r.orderMethod,
            supplier: r.supplier,
            warehouse: r.warehouse,
            productName: r.name,
            partnerRemark: r.partnerRemark,
            partnerTel: r.partnerTel,
            partnerEmail: r.partnerEmail,
            partnerContact: r.partnerContact,
          }),
          partnerEmail: r.partnerEmail,
          items: [...items],
          isConfirmed,
        });
      }
    };

    rows.forEach((r) => {
      if (r.supplier && !r.isDormant && !r.isReplaced && !allSuppliersMetaMap.has(r.supplier)) {
        allSuppliersMetaMap.set(r.supplier, {
          supplier: r.supplier,
          info: resolveOrderMethodInfo({
            orderMethod: r.orderMethod,
            supplier: r.supplier,
            warehouse: r.warehouse,
            productName: r.name,
            partnerRemark: r.partnerRemark,
            partnerTel: r.partnerTel,
            partnerEmail: r.partnerEmail,
            partnerContact: r.partnerContact,
          }),
          partnerEmail: r.partnerEmail,
          items: [],
          isConfirmed: false,
        });
      }
      const m = getRowMetrics(r, dayIdx);
      const leadDays = Math.max(1, Number(r.leadDays) || parseLeadTimeDays(r.orderCycle || 'D+1'));
      const pid = Number(r.productId ?? r.id) || undefined;
      const isSub = isSubMaterialRow(r);
      const pack = Math.max(1, Number(r.packUnit) || 1);
      const isSubHidden =
        !effectiveShowSubMaterials &&
        isSub &&
        !isSubMatForcedVisible(r, m.auditStatus, false, false, false);

      // 1) 오늘(baseDate): 기존 로직 100% 유지 (담김 + 확정PO + 미확정 m.dayQty)
      const sched = getExpectedArrivalSchedule({
        baseOrderYmd: baseDate,
        supplier: r.supplier,
        orderDay: r.orderDay,
        orderCycle: r.orderCycle,
        leadDays,
      });
      const defaultDeliveryDate = sched.expectedInYmd || addDaysYmd(baseDate, leadDays);
      const stagedEntries = getStagedEntriesForRow(stagedOrders, currentDayDate, r.id);
      const isConfirmedOrStagedToday =
        stagedEntries.length > 0 ||
        (m.isConfirmedOnTargetDay && m.confirmedTodayLegs.length > 0);

      if (isConfirmedOrStagedToday) {
        const items: BatchDispatchSupplier['items'] = [];
        if (stagedEntries.length > 0) {
          for (const st of stagedEntries) {
            items.push({
              productId: pid,
              isSubMaterial: isSub,
              name: r.name,
              boxes: st.qty,
              packUnit: r.packUnit,
              unit: 'box',
              boxPrice: m.boxPrice,
              deliveryDate: st.deliveryDate || defaultDeliveryDate,
              isConfirmed: true,
            });
          }
        } else {
          for (const leg of m.confirmedTodayLegs) {
            if (leg.boxes <= 0) continue;
            items.push({
              productId: pid,
              isSubMaterial: isSub,
              name: r.name,
              boxes: leg.boxes,
              packUnit: r.packUnit,
              unit: 'box',
              boxPrice: m.boxPrice,
              deliveryDate: leg.deliveryDate || defaultDeliveryDate,
              isConfirmed: true,
            });
          }
        }
        pushItem(baseDate, r, items, true);
      } else if (!r.isDormant && m.dayQty > 0 && !isSubHidden) {
        pushItem(
          baseDate,
          r,
          [
            {
              productId: pid,
              isSubMaterial: isSub,
              name: r.name,
              boxes: m.dayQty,
              packUnit: r.packUnit,
              unit: 'box',
              boxPrice: m.boxPrice,
              deliveryDate: defaultDeliveryDate,
              isConfirmed: false,
            },
          ],
          false
        );
      }

      // 2) 향후 1~6일: 기확정 미래 PO + 롤링 7일 자동 예상 발주 (현재 전략 모드와 동일 정본)
      const confirmedFutureDates = new Set<string>();
      for (const po of r.pendingDetails || []) {
        const od = String(po.orderDate || '').slice(0, 10);
        if (!od || od <= baseDate || !mapByDate.has(od)) continue;
        const remain = Number(po.remainQty) || 0;
        if (remain <= 0) continue;
        const u = String(po.unit || '').trim().toLowerCase();
        const rUnit = String(r.unit || '').trim().toLowerCase();
        const isBox =
          u === 'box' ||
          u === '박스' ||
          u === 'bx' ||
          u === 'ctn' ||
          u === '' ||
          (u === '포' && (rUnit === 'kg' || rUnit === 'g') && pack > 1);
        const boxes = isBox ? remain : Math.ceil(remain / pack);
        if (boxes <= 0) continue;
        confirmedFutureDates.add(od);
        pushItem(
          od,
          r,
          [
            {
              productId: pid,
              isSubMaterial: isSub,
              name: r.name,
              boxes,
              packUnit: r.packUnit,
              unit: 'box',
              boxPrice: m.boxPrice,
              deliveryDate: String(po.deliveryDate || '').slice(0, 10) || addDaysYmd(od, leadDays),
              isConfirmed: true,
            },
          ],
          true
        );
      }

      if (r.isDormant || r.isReplaced || !(Number(r.dailyUsage) > 0) || isSubHidden) return;
      const rolling = buildRollingWeekPlan({
        row: r,
        startDate: baseDate,
        minSafetyDays: strategyMode === 'tight' ? 1.0 : strategyMode === 'safety' ? 2.0 : 1.25,
        arrivalMode: 'afternoon',
        usageMultiplier: 1.0,
        weekdayFactors: simUseWeekdayPattern ? liveBomMeta.weekdayFactors : undefined,
        confirmedOrderDates: [
          ...(isConfirmedOrStagedToday ? [baseDate] : []),
          ...Array.from(confirmedFutureDates),
        ],
        useWarehouseBuffer: strategyMode !== 'tight',
      });

      for (let i = 1; i < rolling.days.length; i++) {
        const d = rolling.days[i];
        if (!d || d.isConfirmed || !d.isAllowedOrderDay || d.recommendedBoxes <= 0) continue;
        if (confirmedFutureDates.has(d.orderDate)) continue;
        pushItem(
          d.orderDate,
          r,
          [
            {
              productId: pid,
              isSubMaterial: isSub,
              name: r.name,
              boxes: d.recommendedBoxes,
              packUnit: r.packUnit,
              unit: 'box',
              boxPrice: m.boxPrice,
              deliveryDate: d.arrivalDate || addDaysYmd(d.orderDate, leadDays),
              isConfirmed: false,
            },
          ],
          false
        );
      }
    });

    const suppliersByDate: Record<string, BatchDispatchSupplier[]> = {};
    const dateTabs: BatchDispatchDateTab[] = [];
    horizonDates.forEach((dStr, idx) => {
      const list = Array.from(mapByDate.get(dStr)?.values() || []);
      suppliersByDate[dStr] = list;
      if (idx === 0 || list.length > 0) {
        dateTabs.push({
          date: dStr,
          weekday: getWeekdayCharYmd(dStr),
          supplierCount: list.length,
          isToday: idx === 0,
          holidayName: getKrHolidayName(dStr),
        });
      }
    });

    return {
      dateTabs,
      suppliersByDate,
      allSuppliersMeta: Array.from(allSuppliersMetaMap.values()),
    };
  }, [
    showBatchDispatchModal,
    currentDayDate,
    orderDate,
    rows,
    dayIdx,
    stagedOrders,
    effectiveShowSubMaterials,
    simUseWeekdayPattern,
    liveBomMeta.weekdayFactors,
    getRowMetrics,
    strategyMode,
    weekConfirmedPoList,
  ]);

  const virtual10DayPlans = useMemo(() => {
    if (!showShortageScanModal) return [];
    const plans: VirtualPlanEntry[] = [];
    for (const { r } of baseDayRows) {
      if (r.isDormant || r.isReplaced || !(Number(r.dailyUsage) > 0)) continue;
      const plan = simulateVirtualOrderPlan({
        row: r,
        startDate: simStartDate,
        horizonDays: 10,
        arrivalMode: 'afternoon',
        usageMultiplier: 1.0,
        weekdayFactors: simUseWeekdayPattern ? liveBomMeta.weekdayFactors : undefined,
        safetyBufferDays: 0.5,
      });
      plans.push({ row: r, plan });
    }
    return plans;
  }, [showShortageScanModal, baseDayRows, simStartDate, simUseWeekdayPattern, liveBomMeta.weekdayFactors]);

  const cutoffSlotSummary = useMemo(() => {
    const counts: Record<Exclude<CutoffSlotKey, 'all'>, { total: number; pending: number; hasUrgent: boolean; hasOverdue: boolean }> = {
      until11: { total: 0, pending: 0, hasUrgent: false, hasOverdue: false },
      '12': { total: 0, pending: 0, hasUrgent: false, hasOverdue: false },
      '13': { total: 0, pending: 0, hasUrgent: false, hasOverdue: false },
      '14': { total: 0, pending: 0, hasUrgent: false, hasOverdue: false },
      after15: { total: 0, pending: 0, hasUrgent: false, hasOverdue: false },
      none: { total: 0, pending: 0, hasUrgent: false, hasOverdue: false },
    };
    baseDayRows.forEach(({ r }) => {
      const info = resolveOrderMethodInfo({
        orderMethod: r.orderMethod,
        supplier: r.supplier,
        warehouse: r.warehouse,
        productName: r.name,
      });
      const slot = getCutoffSlotKey(info.cutoffMinutes);
      const isDone = (r.pendingBoxes || 0) > 0;
      const badge = getCutoffBadgeState(info.cutoffMinutes, nowKstMinutes, isDone);
      counts[slot].total += 1;
      if (!isDone) counts[slot].pending += 1;
      if (badge.kind === 'urgent') counts[slot].hasUrgent = true;
      if (badge.kind === 'overdue') counts[slot].hasOverdue = true;
    });
    return counts;
  }, [baseDayRows, nowKstMinutes]);

  const changeoverSummary = useMemo(() => {
    let exclusiveCount = 0;
    let pendingCount = 0;
    let sharedDropCount = 0;
    let cancelPoCount = 0;
    let earliestCutoff = '';
    const sampleMenus: string[] = [];
    for (const { r } of baseDayRows) {
      const co = r.changeover;
      if (!co) continue;
      if (co.cutoffDate && (!earliestCutoff || co.cutoffDate < earliestCutoff)) {
        earliestCutoff = co.cutoffDate;
      }
      if (co.bucket === 'delete_exclusive' || co.bucket === 'renewal_phaseout') {
        exclusiveCount++;
        if (co.cancelPoCount > 0) cancelPoCount += co.cancelPoCount;
      } else if (co.bucket === 'renewal_pending') {
        pendingCount++;
      } else if (co.bucket === 'shared_change' && co.dropPct >= 15) {
        sharedDropCount++;
      }
      if (co.label && !sampleMenus.includes(co.label) && sampleMenus.length < 3) {
        sampleMenus.push(co.label);
      }
    }
    const alertCount = exclusiveCount + pendingCount + sharedDropCount;
    return {
      totalCount: baseDayRows.filter(({ r }) => Boolean(r.changeover)).length,
      alertCount,
      exclusiveCount,
      pendingCount,
      sharedDropCount,
      cancelPoCount,
      earliestCutoff,
      sampleMenus,
    };
  }, [baseDayRows]);

  // 현재 날짜에 체크(발주 담기)한 고유 품목 수 (분할입고 건 중복 제외)
  const currentDayStagedRowCount = useMemo(() => {
    const rowIdSet = new Set<number>();
    Object.values(stagedOrders).forEach((entry) => {
      if (entry.orderDate === currentDayDate) {
        rowIdSet.add(entry.rowId);
      }
    });
    return rowIdSet.size;
  }, [stagedOrders, currentDayDate]);

  // 체크한 품목만 보기 모드일 때의 전체 행 목록 (요일패턴·정본·휴면 필터와 무관하게 체크된 모든 품목 표시)
  const stagedOnlyRows = useMemo(() => {
    if (!showOnlyStaged) return [];
    const rowIdSet = new Set<number>();
    Object.values(stagedOrders).forEach((entry) => {
      if (entry.orderDate === currentDayDate) {
        rowIdSet.add(entry.rowId);
      }
    });
    const mapped = rows
      .filter((r) => rowIdSet.has(r.id))
      .map((r) => {
        if (supplierFilter !== '전체' && r.supplier !== supplierFilter) return null;
        if (warehouseFilter !== '전체' && (r.warehouse || '').trim() !== warehouseFilter) return null;
        const pattern = classifyPattern(r.supplier, r.orderDay);
        if (patternFilter !== '전체' && pattern !== patternFilter) return null;
        if (keyword.trim() && !matchesSearchKeyword([r.name, r.supplier], keyword)) return null;
        const m = getRowMetrics(r, dayIdx);
        return { r, m, pattern };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    if (sortMode === 'urgency') {
      const rank = (item: (typeof mapped)[number]) => {
        if (item.m.auditStatus === 'critical') return 0;
        if (item.m.auditStatus === 'warning') return 1;
        if (item.m.dayQty > 0) return 2;
        return 3;
      };
      mapped.sort((a, b) => rank(a) - rank(b) || a.m.stockDays - b.m.stockDays);
    } else if (sortMode === 'cutoff') {
      const getCutoffSortKey = (item: (typeof mapped)[number]) => {
        const info = resolveOrderMethodInfo({
          orderMethod: item.r.orderMethod,
          supplier: item.r.supplier,
          warehouse: item.r.warehouse,
          productName: item.r.name,
        });
        const isCompleted = (item.r.pendingBoxes || 0) > 0;
        if (isCompleted) return { tier: 3, mins: info.cutoffMinutes ?? 9999 };
        if (info.cutoffMinutes === null) return { tier: 2, mins: 9999 };
        if (info.cutoffMinutes < nowKstMinutes) return { tier: 0, mins: info.cutoffMinutes };
        return { tier: 1, mins: info.cutoffMinutes };
      };
      mapped.sort((a, b) => {
        const ka = getCutoffSortKey(a);
        const kb = getCutoffSortKey(b);
        return (
          ka.tier - kb.tier ||
          ka.mins - kb.mins ||
          a.r.supplier.localeCompare(b.r.supplier, 'ko') ||
          a.m.stockDays - b.m.stockDays
        );
      });
    }
    return mapped;
  }, [
    showOnlyStaged,
    stagedOrders,
    currentDayDate,
    rows,
    supplierFilter,
    warehouseFilter,
    patternFilter,
    keyword,
    dayIdx,
    getRowMetrics,
    sortMode,
    nowKstMinutes,
  ]);

  const dayRows = useMemo(() => {
    let list = showOnlyStaged ? stagedOnlyRows : baseDayRows;
    if (cutoffSlotFilter !== 'all') {
      list = list.filter(({ r }) => {
        const info = resolveOrderMethodInfo({
          orderMethod: r.orderMethod,
          supplier: r.supplier,
          warehouse: r.warehouse,
          productName: r.name,
        });
        return getCutoffSlotKey(info.cutoffMinutes) === cutoffSlotFilter;
      });
    }
    if (!showOnlyStaged && showOnlySimShortage) {
      list = list.filter(({ r }) => (shortageScanData.byRowId.get(r.id)?.shortageCount || 0) > 0);
    }
    if (!showOnlyStaged && showOnlyChangeover) {
      list = list.filter(({ r }) => Boolean(r.changeover));
    }
    return list;
  }, [showOnlyStaged, stagedOnlyRows, baseDayRows, cutoffSlotFilter, showOnlySimShortage, showOnlyChangeover, shortageScanData.byRowId]);

  // 비수주·장기무변동 휴면 재고 목록 (모달 검토용)
  const dormantRows = useMemo(() => {
    return rows.filter((r) => r.isDormant);
  }, [rows]);

  const dormantFilteredModalRows = useMemo(() => {
    const q = dormantKeyword.trim().toLowerCase();
    return dormantRows.filter((r) => {
      if (dormantFilterTab === 'unlinked' && r.dormantTier !== 'unlinked_dormant') return false;
      if (
        q &&
        !r.name.toLowerCase().includes(q) &&
        !(r.supplier || '').toLowerCase().includes(q) &&
        !(r.warehouse || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [dormantRows, dormantFilterTab, dormantKeyword]);

  const handleExcludeDormantSelected = async () => {
    const ids = Array.from(dormantSelectedIds);
    if (ids.length === 0 || isExcludingDormant) return;
    if (
      !window.confirm(
        `선택한 ${ids.length}개 비수주·휴면 품목을 '발주제외' 상태로 전환할까요?\n(발주 화면과 재고조회 기본 목록에서 제외되며, [삭제복구]에서 언제든 다시 복구할 수 있습니다.)`
      )
    ) {
      return;
    }
    setIsExcludingDormant(true);
    try {
      const res = await fetch('/api/master/product/lifecycle', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ids,
          action: 'delete',
          targetStatus: '발주제외',
          reason: `최근 ${dormantDays}일 비수주·재고무변동 일괄 발주제외`,
        }),
      });
      const text = await res.text();
      let json: any = {};
      try {
        json = text ? JSON.parse(text) : {};
      } catch {
        throw new Error(`서버 응답 오류 (HTTP ${res.status})`);
      }
      if (!res.ok || !json.success) {
        alert('발주제외 전환 실패: ' + (json.error || `HTTP ${res.status}`));
        return;
      }
      const excludedSet = new Set(ids);
      setRows((prev) => prev.filter((item) => !excludedSet.has(item.productId ?? item.id)));
      setDormantSelectedIds(new Set());
      void loadDeletedProducts();
      window.dispatchEvent(
        new CustomEvent('gfs-product-lifecycle-changed', {
          detail: { source: 'order', action: 'delete', ids },
        })
      );
      alert(`${json.count || ids.length}개 품목이 '발주제외'로 정리되었습니다.`);
    } catch (err: any) {
      alert('발주제외 처리 중 오류: ' + (err?.message || String(err)));
    } finally {
      setIsExcludingDormant(false);
    }
  };

  // 합계 계산 (발주 및 런웨이 지표)
  const dayTotals = useMemo(() => {
    let boxes = 0;
    let amt = 0;
    let criticalCount = 0;
    let warningCount = 0;
    let zeroPriceCount = 0;
    let totalStockDaysSum = 0;
    let countWithUsage = 0;

    dayRows.forEach(({ r, m }) => {
      boxes += m.dayQty;
      amt += m.amount;
      if (m.auditStatus === 'critical') criticalCount++;
      if (m.auditStatus === 'warning') warningCount++;
      if (m.dayQty > 0 && (r.bagPrice || 0) <= 0) zeroPriceCount++;
      if (m.dailyUsage > 0 && m.stockDays < 60) {
        totalStockDaysSum += m.stockDays;
        countWithUsage++;
      }
    });

    const avgRunway = countWithUsage > 0 ? totalStockDaysSum / countWithUsage : 0;
    const manualOverrideCount = Object.keys(overrides[currentDayDate] || {}).length;
    return { boxes, amt, criticalCount, warningCount, zeroPriceCount, manualOverrideCount, avgRunway };
  }, [dayRows, overrides, currentDayDate]);

  // 3대 전략(타이트/표준/안전)별 순수 자동 계산 예상 금액 비교 (바구니·수동수정 제외한 요일 기준 금액)
  const strategyPreview = useMemo(() => {
    const calcMode = (mode: StrategyMode) => {
      let count = 0;
      let boxes = 0;
      let amt = 0;
      const kw = keyword.trim().toLowerCase();
      rows.forEach((r) => {
        if (!showDormant && r.isDormant && !kw) return;
        if (supplierFilter !== '전체' && r.supplier !== supplierFilter) return;
        if (warehouseFilter !== '전체' && (r.warehouse || '').trim() !== warehouseFilter) return;
        const pattern = classifyPattern(r.supplier, r.orderDay);
        if (patternFilter !== '전체' && pattern !== patternFilter) return;
        if (kw && !r.name.toLowerCase().includes(kw) && !r.supplier.toLowerCase().includes(kw)) return;

        const plan = computeRowAutoPlan(r, dayIdx, mode);
        if (
          !effectiveShowSubMaterials &&
          isSubMaterialRow(r) &&
          !isSubMatForcedVisible(r, plan.auditStatus, plan.isConfirmedOnTargetDay, false, false)
        ) {
          return;
        }
        if (urgencyFilter === 'critical' && plan.auditStatus !== 'critical') return;
        if (urgencyFilter === 'warning' && plan.auditStatus !== 'warning') return;
        if (urgencyFilter === 'pending' && !(Number(r.pendingBoxes || 0) > 0)) return;
        if (showOnlyUrgentUnallocated) {
          if (
            plan.isConfirmedOnTargetDay ||
            !(plan.suggestedBoxes > 0 && plan.autoDayQty === 0 && (plan.stockDays < 1.5 || r.currentStock <= 0))
          ) {
            return;
          }
        }

        const qty = plan.autoDayQty;
        if (qty > 0) {
          count += 1;
          boxes += qty;
          amt += qty * plan.boxPrice;
        }
      });
      return { count, boxes, amt: Math.round(amt) };
    };

    return {
      tight: calcMode('tight'),
      standard: calcMode('standard'),
      safety: calcMode('safety'),
    };
  }, [
    rows,
    showDormant,
    supplierFilter,
    warehouseFilter,
    patternFilter,
    keyword,
    urgencyFilter,
    showOnlyUrgentUnallocated,
    dayIdx,
    computeRowAutoPlan,
    effectiveShowSubMaterials,
    isSubMatForcedVisible,
  ]);

  // ── 발주 담기(장바구니) 요약·그룹 계산 ──
  const stagedList = useMemo(() => {
    return Object.values(stagedOrders)
      .filter((e) => e.qty > 0)
      .sort(
        (a, b) =>
          a.orderDate.localeCompare(b.orderDate) ||
          a.supplier.localeCompare(b.supplier, 'ko') ||
          a.name.localeCompare(b.name, 'ko')
      );
  }, [stagedOrders]);

  const stagedGroupedByDate = useMemo(() => {
    const map = new Map<
      string,
      { orderDate: string; dayChar: string; items: StagedOrderEntry[]; totalBoxes: number; totalAmount: number }
    >();
    stagedList.forEach((item) => {
      if (!map.has(item.orderDate)) {
        map.set(item.orderDate, {
          orderDate: item.orderDate,
          dayChar: item.dayChar,
          items: [],
          totalBoxes: 0,
          totalAmount: 0,
        });
      }
      const group = map.get(item.orderDate)!;
      group.items.push(item);
      group.totalBoxes += item.qty;
      group.totalAmount += item.qty * (item.boxPrice || calcBoxPrice(item.bagPrice, item.packUnit));
    });
    return Array.from(map.values()).sort((a, b) => a.orderDate.localeCompare(b.orderDate));
  }, [stagedList]);

  const stagedCountByDate = useMemo(() => {
    const map: Record<string, { count: number; boxes: number; amt: number }> = {};
    stagedList.forEach((item) => {
      if (!map[item.orderDate]) map[item.orderDate] = { count: 0, boxes: 0, amt: 0 };
      map[item.orderDate].count += 1;
      map[item.orderDate].boxes += item.qty;
      map[item.orderDate].amt += item.qty * (item.boxPrice || calcBoxPrice(item.bagPrice, item.packUnit));
    });
    return map;
  }, [stagedList]);

  const currentDayStaged = useMemo(
    () => stagedCountByDate[currentDayDate] || { count: 0, boxes: 0, amt: 0 },
    [stagedCountByDate, currentDayDate]
  );

  const stagedTotals = useMemo(() => {
    let boxes = 0;
    let amt = 0;
    let zeroPriceCount = 0;
    let duplicateCount = 0;
    stagedList.forEach((item) => {
      boxes += item.qty;
      amt += item.qty * (item.boxPrice || calcBoxPrice(item.bagPrice, item.packUnit));
      if ((item.bagPrice || 0) <= 0 && (item.boxPrice || 0) <= 0) zeroPriceCount += 1;
      if ((item.pendingBoxes || 0) > 0) duplicateCount += 1;
    });
    return {
      count: stagedList.length,
      boxes,
      amt,
      dateCount: stagedGroupedByDate.length,
      zeroPriceCount,
      duplicateCount,
    };
  }, [stagedList, stagedGroupedByDate.length]);

  const visibleStageableRows = useMemo(
    () => dayRows.filter(({ m }) => !m.isPastScheduledDeletion && Number(m.dayQty) > 0),
    [dayRows]
  );

  // ── 분할·평준화 입고 실시간 계획 산출 (5대 객관적 근거 적용) ──
  const { splitPlanResult, splitRowRefs } = useMemo(() => {
    const baseYmd = currentDayDate || kstToday();
    const inputs: SplitDeliveryInputItem[] = [];
    const refs: SplitPanelRowRef[] = [];
    for (const { r, m } of dayRows) {
      if (m.isPastScheduledDeletion || !(Number(m.dayQty) > 0)) continue;
      const { expectedInYmd } = getExpectedArrivalSchedule({
        baseOrderYmd: baseYmd,
        supplier: r.supplier || '',
        orderDay: r.orderDay,
        orderCycle: r.orderCycle,
        leadDays: r.leadDays,
      });
      const customDeliv = customDeliveryDates[makeStagedKey(baseYmd, r.id)] || '';
      const baseDeliveryDate = customDeliv || expectedInYmd || baseYmd;
      inputs.push({
        rowId: r.id,
        productId: r.productId,
        name: r.name,
        supplier: r.supplier || '',
        warehouse: r.warehouse || '',
        orderDay: r.orderDay,
        orderCycle: r.orderCycle,
        leadDays: r.leadDays,
        packUnit: m.pack || r.packUnit || 1,
        dailyUsage: m.dailyUsage || 0,
        totalStock: m.totalStock || 0,
        consumedSinceSnap: Number(r.consumedSinceSnap) || 0,
        stockDays: m.stockDays || 0,
        totalOrderBoxes: Number(m.dayQty) || 0,
        orderDate: baseYmd,
        baseDeliveryDate,
        historicalP80Boxes: r.historicalP80Boxes,
        historicalMaxBoxes: r.historicalMaxBoxes,
        historicalRcvCount: r.historicalRcvCount,
        minOrderQty: r.minOrderQty,
      });
      refs.push({
        rowId: r.id,
        productId: r.productId,
        name: r.name,
        supplier: r.supplier || '',
        dayQty: Number(m.dayQty) || 0,
        historicalP80Boxes: r.historicalP80Boxes,
        historicalRcvCount: r.historicalRcvCount,
      });
    }
    return {
      splitPlanResult: planSplitDeliveries(inputs, splitConfig),
      splitRowRefs: refs,
    };
  }, [dayRows, currentDayDate, customDeliveryDates, splitConfig]);

  const handleApplyManualSplit = useCallback(
    (rowId: number, legs: Array<{ deliveryDate: string; qty: number }>) => {
      const target = dayRows.find(({ r }) => r.id === rowId);
      if (!target || legs.length === 0) return;
      const { r, m } = target;
      const baseYmd = currentDayDate || kstToday();
      const totalQty = legs.reduce((s, l) => s + l.qty, 0);

      setStagedOrders((prev) => {
        const next: Record<string, StagedOrderEntry> = { ...prev };
        deleteStagedEntriesForRow(next, baseYmd, r.id);
        for (const leg of legs) {
          if (leg.qty <= 0) continue;
          const legKey =
            legs.length >= 2
              ? makeStagedKey(baseYmd, r.id, leg.deliveryDate)
              : makeStagedKey(baseYmd, r.id);
          next[legKey] = {
            key: legKey,
            orderDate: baseYmd,
            dayChar: DAY_CHARS[dayIdx] || '',
            rowId: r.id,
            productId: r.productId,
            name: r.name,
            supplier: r.supplier,
            warehouse: r.warehouse || '',
            packUnit: m.pack || r.packUnit || 1,
            bagPrice: r.bagPrice || 0,
            boxPrice: m.boxPrice || calcBoxPrice(r.bagPrice, m.pack || r.packUnit || 1),
            qty: leg.qty,
            recommendedQty: leg.qty,
            pendingBoxes: r.pendingBoxes || 0,
            pendingOrderNos: r.pendingOrderNos || [],
            deliveryDate: leg.deliveryDate,
          };
        }
        return next;
      });

      // 수동 입력 총량을 overrides에도 반영해 화면 합계가 즉시 일치하도록 동기화
      setOverrides((prev) => ({
        ...prev,
        [baseYmd]: { ...(prev[baseYmd] || {}), [r.id]: totalQty },
      }));
    },
    [dayRows, currentDayDate, dayIdx]
  );

  const handleStageSingleSplit = useCallback(
    (rowId: number) => {
      const target = dayRows.find(({ r }) => r.id === rowId);
      const plan = splitPlanResult.itemPlans[rowId];
      if (!target || !plan || plan.legs.length === 0) return;
      const { r, m } = target;
      const baseYmd = currentDayDate || kstToday();

      setStagedOrders((prev) => {
        const next: Record<string, StagedOrderEntry> = {};
        // 동일 날짜·품목의 기존 단일/분할 담기 항목 정리 후 새 분할 레그 삽입
        const prefix = `${baseYmd}::${r.id}`;
        for (const [k, v] of Object.entries(prev)) {
          if (k === prefix || k.startsWith(`${prefix}::`)) continue;
          next[k] = v;
        }
        for (const leg of plan.legs) {
          if (leg.qty <= 0) continue;
          const legKey = makeStagedKey(baseYmd, r.id, leg.deliveryDate);
          next[legKey] = {
            key: legKey,
            orderDate: baseYmd,
            dayChar: DAY_CHARS[dayIdx] || '',
            rowId: r.id,
            productId: r.productId,
            name: r.name,
            supplier: r.supplier,
            warehouse: r.warehouse || '',
            packUnit: m.pack || r.packUnit || 1,
            bagPrice: r.bagPrice || 0,
            boxPrice: m.boxPrice || calcBoxPrice(r.bagPrice, m.pack || r.packUnit || 1),
            qty: leg.qty,
            recommendedQty: leg.qty,
            pendingBoxes: r.pendingBoxes || 0,
            pendingOrderNos: r.pendingOrderNos || [],
            deliveryDate: leg.deliveryDate,
          };
        }
        return next;
      });
    },
    [dayRows, splitPlanResult, currentDayDate, dayIdx]
  );

  // 자동 분할 담긴 품목을 1회 입고로 합치기 (예외 처리용)
  const handleMergeSingleSplit = useCallback(
    (rowId: number) => {
      const target = dayRows.find(({ r }) => r.id === rowId);
      if (!target) return;
      const { r, m } = target;
      const baseYmd = currentDayDate || kstToday();

      setStagedOrders((prev) => {
        const existing = getStagedEntriesForRow(prev, baseYmd, r.id);
        const totalQty =
          existing.reduce((s, e) => s + (Number(e.qty) || 0), 0) || Number(m.dayQty) || 0;
        if (totalQty <= 0) return prev;
        const next: Record<string, StagedOrderEntry> = { ...prev };
        deleteStagedEntriesForRow(next, baseYmd, r.id);
        const key = makeStagedKey(baseYmd, r.id);
        const customDeliv = customDeliveryDates[key];
        const { expectedInYmd } = getExpectedArrivalSchedule({
          baseOrderYmd: baseYmd,
          supplier: r.supplier || '',
          orderDay: r.orderDay,
          orderCycle: r.orderCycle,
          leadDays: r.leadDays,
        });
        next[key] = {
          key,
          orderDate: baseYmd,
          dayChar: DAY_CHARS[dayIdx] || '',
          rowId: r.id,
          productId: r.productId,
          name: r.name,
          supplier: r.supplier,
          warehouse: r.warehouse || '',
          packUnit: m.pack || r.packUnit || 1,
          bagPrice: r.bagPrice || 0,
          boxPrice: m.boxPrice || calcBoxPrice(r.bagPrice, m.pack || r.packUnit || 1),
          qty: totalQty,
          recommendedQty: m.week[dayIdx] || totalQty,
          pendingBoxes: r.pendingBoxes || 0,
          pendingOrderNos: r.pendingOrderNos || [],
          deliveryDate: customDeliv || expectedInYmd || '',
        };
        return next;
      });
    },
    [dayRows, currentDayDate, dayIdx, customDeliveryDates]
  );

  const handleStageAllSplits = useCallback(() => {
    const baseYmd = currentDayDate || kstToday();
    let count = 0;
    let legsCount = 0;
    setStagedOrders((prev) => {
      const next: Record<string, StagedOrderEntry> = { ...prev };
      for (const { r, m } of dayRows) {
        const plan = splitPlanResult.itemPlans[r.id];
        if (!plan || !plan.isSplit || plan.legs.length < 2) continue;
        const prefix = `${baseYmd}::${r.id}`;
        for (const k of Object.keys(next)) {
          if (k === prefix || k.startsWith(`${prefix}::`)) delete next[k];
        }
        for (const leg of plan.legs) {
          if (leg.qty <= 0) continue;
          const legKey = makeStagedKey(baseYmd, r.id, leg.deliveryDate);
          next[legKey] = {
            key: legKey,
            orderDate: baseYmd,
            dayChar: DAY_CHARS[dayIdx] || '',
            rowId: r.id,
            productId: r.productId,
            name: r.name,
            supplier: r.supplier,
            warehouse: r.warehouse || '',
            packUnit: m.pack || r.packUnit || 1,
            bagPrice: r.bagPrice || 0,
            boxPrice: m.boxPrice || calcBoxPrice(r.bagPrice, m.pack || r.packUnit || 1),
            qty: leg.qty,
            recommendedQty: leg.qty,
            pendingBoxes: r.pendingBoxes || 0,
            pendingOrderNos: r.pendingOrderNos || [],
            deliveryDate: leg.deliveryDate,
          };
          legsCount += 1;
        }
        count += 1;
      }
      return next;
    });
    if (count > 0) {
      alert(
        `✅ 분할입고 ${count}개 품목(총 ${legsCount}개 납기 구간)을 발주 바구니에 담았습니다.\n우측 상단 [발주 확정 저장]을 누르면 입고일별 개별 발주서(PO)로 생성됩니다.`
      );
    }
  }, [dayRows, splitPlanResult, currentDayDate, dayIdx]);

  const isAllVisibleStaged = useMemo(
    () =>
      visibleStageableRows.length > 0 &&
      visibleStageableRows.every(({ r }) => getStagedEntriesForRow(stagedOrders, currentDayDate, r.id).length > 0),
    [visibleStageableRows, stagedOrders, currentDayDate]
  );

  const buildStagedEntry = useCallback(
    (
      r: SheetRow,
      pack: number,
      boxPrice: number,
      recommendedQty: number,
      targetDate: string,
      targetDayIdx: number,
      qty: number
    ): StagedOrderEntry => {
      const key = makeStagedKey(targetDate, r.id);
      const customDeliv = customDeliveryDates[key];
      const { expectedInYmd } = getExpectedArrivalSchedule({
        baseOrderYmd: targetDate || kstToday(),
        supplier: r.supplier || '',
        orderDay: r.orderDay,
        orderCycle: r.orderCycle,
        leadDays: r.leadDays,
      });
      return {
        key,
        orderDate: targetDate,
        dayChar: DAY_CHARS[targetDayIdx] || '',
        rowId: r.id,
        productId: r.productId,
        name: r.name,
        supplier: r.supplier,
        warehouse: r.warehouse || '',
        packUnit: pack,
        bagPrice: r.bagPrice || 0,
        boxPrice: boxPrice || calcBoxPrice(r.bagPrice, pack),
        qty,
        recommendedQty,
        pendingBoxes: r.pendingBoxes || 0,
        pendingOrderNos: r.pendingOrderNos || [],
        deliveryDate: customDeliv || expectedInYmd || '',
      };
    },
    [customDeliveryDates]
  );

  // 품목별 입고희망날짜 변경 (발주 테이블 & 바구니 모달 동시 동기화)
  const handleCustomDeliveryDateChange = useCallback(
    (orderDate: string, rowId: number, newDate: string) => {
      const key = makeStagedKey(orderDate, rowId);
      setCustomDeliveryDates((prev) => {
        if (!newDate) {
          const next = { ...prev };
          delete next[key];
          return next;
        }
        return { ...prev, [key]: newDate };
      });
      setStagedOrders((prev) => {
        const entry = prev[key];
        if (!entry) return prev;
        return {
          ...prev,
          [key]: { ...entry, deliveryDate: newDate },
        };
      });
    },
    []
  );

  // 수량 인라인 수정 (정수 박스 단위, 0 초과 시 자동 발주 담기 / 0 입력 시 바구니 제외)
  const handleDayQtyChange = (
    r: SheetRow,
    m: ReturnType<typeof getRowMetrics>,
    val: string
  ) => {
    const num = Math.max(0, Math.ceil(Number(val) || 0));
    setOverrides((prev) => ({
      ...prev,
      [currentDayDate]: { ...(prev[currentDayDate] || {}), [r.id]: num },
    }));
    if (m.isPastScheduledDeletion) return;

    const key = makeStagedKey(currentDayDate, r.id);
    setStagedOrders((prev) => {
      const next = { ...prev };
      deleteStagedEntriesForRow(next, currentDayDate, r.id);
      if (num <= 0) {
        return next;
      }
      next[key] = buildStagedEntry(
        r,
        m.pack || r.packUnit || 1,
        m.boxPrice,
        m.week[dayIdx] || 0,
        currentDayDate,
        dayIdx,
        num
      );
      return next;
    });
  };

  // 분할입고 자동적용 ON 시, 분할 대상 품목은 요일별 분할 레그로 자동 담기 (비대상은 단일 담기)
  const stageRowWithAutoSplit = (
    next: Record<string, StagedOrderEntry>,
    r: SheetRow,
    m: ReturnType<typeof getRowMetrics>,
    targetDate: string,
    targetDayIdx: number,
    qty: number
  ) => {
    deleteStagedEntriesForRow(next, targetDate, r.id);
    if (qty <= 0) return;

    const plan = splitConfig.enabled ? splitPlanResult.itemPlans[r.id] : undefined;
    if (plan && plan.isSplit && plan.legs.length >= 2 && plan.totalBoxes === qty) {
      for (const leg of plan.legs) {
        if (leg.qty <= 0) continue;
        const legKey = makeStagedKey(targetDate, r.id, leg.deliveryDate);
        next[legKey] = {
          key: legKey,
          orderDate: targetDate,
          dayChar: DAY_CHARS[targetDayIdx] || '',
          rowId: r.id,
          productId: r.productId,
          name: r.name,
          supplier: r.supplier,
          warehouse: r.warehouse || '',
          packUnit: m.pack || r.packUnit || 1,
          bagPrice: r.bagPrice || 0,
          boxPrice: m.boxPrice || calcBoxPrice(r.bagPrice, m.pack || r.packUnit || 1),
          qty: leg.qty,
          recommendedQty: leg.qty,
          pendingBoxes: r.pendingBoxes || 0,
          pendingOrderNos: r.pendingOrderNos || [],
          deliveryDate: leg.deliveryDate,
        };
      }
      return;
    }

    const key = makeStagedKey(targetDate, r.id);
    next[key] = buildStagedEntry(
      r,
      m.pack || r.packUnit || 1,
      m.boxPrice,
      m.week[targetDayIdx] || 0,
      targetDate,
      targetDayIdx,
      qty
    );
  };

  // 개별 품목 발주 담기/해제 체크박스 토글 (자동분할 ON 시 분할 대상 품목은 요일별 자동 분할 담기)
  const handleToggleStageRow = (r: SheetRow, m: ReturnType<typeof getRowMetrics>) => {
    if (m.isPastScheduledDeletion) return;
    const existingList = getStagedEntriesForRow(stagedOrders, currentDayDate, r.id);
    const isStaged = existingList.length > 0;
    if (isStaged) {
      setStagedOrders((prev) => {
        const next = { ...prev };
        deleteStagedEntriesForRow(next, currentDayDate, r.id);
        return next;
      });
      // 선택 해지 시 해당 품목에 걸려 있던 수동 고정(overrides)도 함께 풀어 전략 변경이 즉시 반영되도록 함
      setOverrides((prev) => {
        if (!prev[currentDayDate] || prev[currentDayDate][r.id] === undefined) return prev;
        const copy = { ...prev[currentDayDate] };
        delete copy[r.id];
        return { ...prev, [currentDayDate]: copy };
      });
      return;
    }

    const initialQty = m.dayQty > 0 ? m.dayQty : m.week[dayIdx] > 0 ? m.week[dayIdx] : 1;
    if (m.dayQty <= 0) {
      setOverrides((prev) => ({
        ...prev,
        [currentDayDate]: { ...(prev[currentDayDate] || {}), [r.id]: initialQty },
      }));
    }
    setStagedOrders((prev) => {
      const next = { ...prev };
      stageRowWithAutoSplit(next, r, m, currentDayDate, dayIdx, initialQty);
      return next;
    });
  };

  // 현재 화면에 표시된 발주 가능 품목 전체 담기/해제 (자동분할 ON 시 분할 대상 품목은 요일별 자동 분할 담기)
  const handleToggleAllVisibleStage = () => {
    if (visibleStageableRows.length === 0) return;
    if (isAllVisibleStaged) {
      setStagedOrders((prev) => {
        const next = { ...prev };
        visibleStageableRows.forEach(({ r }) => {
          deleteStagedEntriesForRow(next, currentDayDate, r.id);
        });
        // 전략 전환 중 0박스가 되어 숨겨진 당일 임시 기억 항목도 함께 정리
        Object.entries(next).forEach(([k, entry]) => {
          if (entry.orderDate === currentDayDate && entry.qty <= 0) {
            delete next[k];
          }
        });
        return next;
      });
      setOverrides((prev) => {
        if (!prev[currentDayDate]) return prev;
        const copy = { ...prev[currentDayDate] };
        let changed = false;
        visibleStageableRows.forEach(({ r }) => {
          if (copy[r.id] !== undefined) {
            delete copy[r.id];
            changed = true;
          }
        });
        return changed ? { ...prev, [currentDayDate]: copy } : prev;
      });
      return;
    }

    setStagedOrders((prev) => {
      const next = { ...prev };
      visibleStageableRows.forEach(({ r, m }) => {
        // 이미 담긴 품목(수동 수정/분할 포함)은 그대로 유지하여 중복 담기 방지
        const alreadyStaged = getStagedEntriesForRow(next, currentDayDate, r.id);
        if (alreadyStaged.length > 0) return;
        const qty = Number(m.dayQty) || 0;
        if (qty <= 0) return;
        stageRowWithAutoSplit(next, r, m, currentDayDate, dayIdx, qty);
      });
      return next;
    });
  };

  // 전략 모드(타이트/표준/안전) 변경: 수동 수정(overrides)이 없는 당일 선택 품목도 새 전략 수량으로 즉시 재계산
  const handleSelectStrategyMode = (nextMode: StrategyMode) => {
    setStrategyMode(nextMode);
    const dayOverrides = overrides[currentDayDate] || {};
    const rowMap = new Map(rows.map((r) => [r.id, r]));
    const wasAllVisibleStaged = isAllVisibleStaged;

    setStagedOrders((prev) => {
      let changed = false;
      const next = { ...prev };

      Object.entries(prev).forEach(([key, entry]) => {
        if (entry.orderDate !== currentDayDate) return;
        if (dayOverrides[entry.rowId] !== undefined) return;
        const row = rowMap.get(entry.rowId);
        if (!row) return;
        const plan = computeRowAutoPlan(row, dayIdx, nextMode);
        const nextQty = plan.isPastScheduledDeletion ? 0 : plan.autoDayQty;
        const nextRec = plan.week[dayIdx] || 0;
        if (entry.qty !== nextQty || entry.recommendedQty !== nextRec) {
          next[key] = buildStagedEntry(
            row,
            plan.pack,
            plan.boxPrice,
            nextRec,
            currentDayDate,
            dayIdx,
            nextQty
          );
          changed = true;
        }
      });

      // 전체 선택 상태였다면 새 전략에서 추가로 발주 가능해진 화면 품목도 자동 반영
      if (wasAllVisibleStaged && !showOnlyUrgentUnallocated) {
        const q = keyword.trim().toLowerCase();
        rows.forEach((r) => {
          if (!showDormant && r.isDormant && !q) return;
          if (supplierFilter !== '전체' && r.supplier !== supplierFilter) return;
          if (warehouseFilter !== '전체' && (r.warehouse || '').trim() !== warehouseFilter) return;
          const pattern = classifyPattern(r.supplier, r.orderDay);
          if (patternFilter !== '전체' && pattern !== patternFilter) return;
          if (q && !r.name.toLowerCase().includes(q) && !r.supplier.toLowerCase().includes(q)) return;
          if (dayOverrides[r.id] !== undefined) return;

          const key = makeStagedKey(currentDayDate, r.id);
          if (next[key]) return;

          const plan = computeRowAutoPlan(r, dayIdx, nextMode);
          if (plan.isPastScheduledDeletion || plan.autoDayQty <= 0) return;
          if (urgencyFilter === 'critical' && plan.auditStatus !== 'critical') return;
          if (urgencyFilter === 'warning' && plan.auditStatus !== 'warning') return;
          if (urgencyFilter === 'pending' && !(Number(r.pendingBoxes || 0) > 0)) return;

          next[key] = buildStagedEntry(
            r,
            plan.pack,
            plan.boxPrice,
            plan.week[dayIdx] || 0,
            currentDayDate,
            dayIdx,
            plan.autoDayQty
          );
          changed = true;
        });
      }

      return changed ? next : prev;
    });
  };

  // 바구니 모달 내부 수량 수정 (분할 담기 시 다른 차수 합산하여 overrides 동기화)
  const handleUpdateStagedQty = (key: string, rawVal: string | number) => {
    const nextQty = Math.max(1, Math.ceil(Number(rawVal) || 1));
    const entry = stagedOrders[key];
    if (!entry) return;
    const siblingEntries = getStagedEntriesForRow(stagedOrders, entry.orderDate, entry.rowId);
    const totalQty =
      siblingEntries.reduce(
        (sum, item) => sum + (item.key === key ? nextQty : Number(item.qty) || 0),
        0
      ) || nextQty;
    setStagedOrders((prev) => {
      if (!prev[key]) return prev;
      return { ...prev, [key]: { ...prev[key], qty: nextQty } };
    });
    setOverrides((prev) => ({
      ...prev,
      [entry.orderDate]: { ...(prev[entry.orderDate] || {}), [entry.rowId]: totalQty },
    }));
  };

  // 바구니 단일 항목 제외 (분할 담기 시 남은 차수가 있으면 합계로 overrides 유지)
  const handleRemoveStagedItem = (key: string) => {
    const entry = stagedOrders[key];
    const remainingEntries = entry
      ? getStagedEntriesForRow(stagedOrders, entry.orderDate, entry.rowId).filter(
          (item) => item.key !== key
        )
      : [];
    const remainingTotal = remainingEntries.reduce(
      (sum, item) => sum + (Number(item.qty) || 0),
      0
    );
    setStagedOrders((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    if (entry) {
      setOverrides((prev) => {
        if (remainingEntries.length > 0 && remainingTotal > 0) {
          return {
            ...prev,
            [entry.orderDate]: { ...(prev[entry.orderDate] || {}), [entry.rowId]: remainingTotal },
          };
        }
        if (!prev[entry.orderDate] || prev[entry.orderDate][entry.rowId] === undefined) return prev;
        const copy = { ...prev[entry.orderDate] };
        delete copy[entry.rowId];
        return { ...prev, [entry.orderDate]: copy };
      });
    }
  };

  // 바구니 전체 비우기
  const handleClearBasket = () => {
    if (stagedList.length === 0) return;
    if (confirm(`발주 바구니에 담긴 ${stagedList.length}개 항목을 모두 비우시겠습니까?`)) {
      setOverrides((prev) => {
        const next = { ...prev };
        let changed = false;
        stagedList.forEach((entry) => {
          if (next[entry.orderDate]?.[entry.rowId] !== undefined) {
            next[entry.orderDate] = { ...next[entry.orderDate] };
            delete next[entry.orderDate][entry.rowId];
            changed = true;
          }
        });
        return changed ? next : prev;
      });
      setStagedOrders({});
      setShowBasketModal(false);
    }
  };

  // 수량 초기화
  const handleResetDay = () => {
    if (confirm(`[${DAY_CHARS[dayIdx]}요일]의 수동 수정·바구니 선택을 모두 해제하고 현재 전략 계산값으로 복원하시겠습니까?`)) {
      setOverrides((prev) => {
        if (!prev[currentDayDate]) return prev;
        const next = { ...prev };
        delete next[currentDayDate];
        return next;
      });
      setStagedOrders((prev) => {
        const next: Record<string, StagedOrderEntry> = {};
        let changed = false;
        Object.entries(prev).forEach(([k, entry]) => {
          if (entry.orderDate === currentDayDate) {
            changed = true;
          } else {
            next[k] = entry;
          }
        });
        return changed ? next : prev;
      });
      setItemTargetDaysOverrides({});
      setShowOnlyUrgentUnallocated(false);
    }
  };

  // 단일 납품일자 분의 ERP 품목 매칭(/materialize) + PO 전표 생성(/order-result) 공통 실행기
  const executeBatchOrderForDate = async (
    targetDate: string,
    memo: string,
    items: {
      productId?: number;
      name: string;
      boxes: number;
      packUnit: number;
      bagPrice: number;
      boxPrice: number;
      supplierHeader: string;
      deliveryDate?: string;
    }[]
  ): Promise<{
    ok: boolean;
    orderDate: string;
    createdOrders: {
      orderNo: string;
      itemCount: number;
      merged?: boolean;
      addedBoxes?: number;
      previousTotal?: number;
      nextTotal?: number;
      summary?: string;
    }[];
    failedMat: any[];
    error?: string;
  }> => {
    // 동일 품목이 서로 다른 납기일(분할입고)로 여러 번 들어와도 납기일이 덮어씌워지지 않도록 납기일별 버킷으로 처리
    const itemsByDeliv = new Map<string, typeof items>();
    for (const it of items) {
      const dd = String(it.deliveryDate || '').trim();
      const bucketKey = /^\d{4}-\d{2}-\d{2}$/.test(dd) ? dd : '__DEFAULT__';
      const arr = itemsByDeliv.get(bucketKey) || [];
      arr.push(it);
      itemsByDeliv.set(bucketKey, arr);
    }

    const orderItems: any[] = [];
    const failedMat: any[] = [];

    for (const [bucketKey, bucketItems] of itemsByDeliv.entries()) {
      const matRes = await fetch('/api/gfs/materialize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderDate: targetDate, items: bucketItems }),
      });
      const matJson = await matRes.json().catch(() => ({ success: false, error: `HTTP ${matRes.status}` }));
      if (!matRes.ok || !matJson.success) {
        return {
          ok: false,
          orderDate: targetDate,
          createdOrders: [],
          failedMat: [],
          error: `ERP 품목 매칭 실패: ${matJson.error || `HTTP ${matRes.status}`}`,
        };
      }
      const bucketDeliv = bucketKey === '__DEFAULT__' ? undefined : bucketKey;
      failedMat.push(...((matJson.data?.failed || []) as any[]));
      const matched = (matJson.data?.matched || [])
        .filter((m: any) => m.productCode && Number(m.orderQty) > 0)
        .map((m: any) => ({
          productId: m.productId,
          productCode: m.productCode,
          productName: m.productName || m.name,
          orderQty: m.orderQty,
          unit: 'box',
          unitPrice: m.boxPrice || 0,
          totalAmount: m.totalAmount || undefined,
          partnerId: m.partnerId || undefined,
          partnerName: m.partnerName || undefined,
          deliveryDate: bucketDeliv,
        }));
      orderItems.push(...matched);
    }

    if (orderItems.length === 0) {
      const reasons = failedMat
        .slice(0, 5)
        .map((f: any) => `• ${f.name}: ${f.reason}`)
        .join('\n');
      return {
        ok: false,
        orderDate: targetDate,
        createdOrders: [],
        failedMat,
        error: 'ERP 품목 마스터와 매칭된 발주 품목이 없습니다.' + (reasons ? `\n${reasons}` : ''),
      };
    }

    const res = await fetch('/api/gfs/order-result', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderDate: targetDate, memo, items: orderItems }),
    });
    const json = await res.json().catch(() => ({ success: false, error: `HTTP ${res.status}` }));
    if (!res.ok || !json.success) {
      return {
        ok: false,
        orderDate: targetDate,
        createdOrders: [],
        failedMat,
        error: `발주 확정 실패: ${json.error || `HTTP ${res.status}`}`,
      };
    }

    return {
      ok: true,
      orderDate: targetDate,
      createdOrders: Array.isArray(json.data) ? json.data : [],
      failedMat,
    };
  };

  // 발주 확정 저장 (담은 바구니가 있으면 일괄 확정, 0건이면 실수 방지 확인 후 현재 화면 전체 일괄 저장)
  const handleSaveDay = async () => {
    const useStagedBasket = stagedList.length > 0;

    if (useStagedBasket) {
      const duplicateItems = stagedList
        .filter((it) => (it.pendingBoxes || 0) > 0)
        .map(
          (it) =>
            `• [${it.orderDate}] ${it.name} (기발주: ${it.pendingBoxes}box 차감 후 추가: ${it.qty}box, 전표: ${(it.pendingOrderNos || []).slice(0, 2).join(', ')})`
        );

      if (duplicateItems.length > 0) {
        const dupMsg =
          `ℹ️ [기존 확정 발주서 자동 병합 안내]\n\n` +
          `바구니에 담은 품목 중 ${duplicateItems.length}건은 이미 미입고 발주분이 있습니다:\n\n` +
          duplicateItems.slice(0, 5).join('\n') +
          (duplicateItems.length > 5 ? `\n...외 ${duplicateItems.length - 5}건` : '') +
          `\n\n• 같은 발주일·거래처·입고예정일의 미입고 전표('발주')가 있으면\n` +
          `  중복 전표를 만들지 않고 기존 전표에 수량을 합산·병합합니다.\n` +
          `• (카톡·문자 발주 업체는 병합 후 기존/추가/총수량을 다시 안내하세요.)\n\n` +
          `추가 발주를 진행하시겠습니까?`;
        if (!confirm(dupMsg)) return;
      }

      // 단종/변경 전용 품목 과발주 사전 경고 (maxBoxesToCutoff 초과 시 재확인)
      const changeoverOverOrderItems = stagedList
        .map((it) => {
          const matchedRow =
            rows.find((x) => x.productId === it.productId || x.id === it.rowId) || null;
          const co = matchedRow?.changeover;
          if (!co) return null;
          const isCappedBucket =
            co.bucket === 'delete_exclusive' || co.bucket === 'renewal_phaseout';
          if (
            isCappedBucket &&
            co.maxBoxesToCutoff !== null &&
            co.maxBoxesToCutoff !== undefined &&
            it.qty > co.maxBoxesToCutoff
          ) {
            return `• ${it.name}: ${it.qty}박스 담김 (단종 전 상한 ${co.maxBoxesToCutoff}박스 · ${co.cutoffDate.slice(5)} 종료)`;
          }
          if (co.bucket === 'shared_change' && co.dropPct >= 15 && it.qty > 0) {
            return `• ${it.name}: ${it.qty}박스 담김 (${co.cutoffDate.slice(5)} 이후 소요 -${co.dropPct}% 감소 예정)`;
          }
          return null;
        })
        .filter((x): x is string => Boolean(x));

      if (changeoverOverOrderItems.length > 0) {
        const coMsg =
          `🚨 [단종·리뉴얼 메뉴 과발주 주의]\n\n` +
          `담은 품목 중 ${changeoverOverOrderItems.length}건이 곧 종료/변경될 메뉴 BOM 자재입니다:\n\n` +
          changeoverOverOrderItems.slice(0, 6).join('\n') +
          (changeoverOverOrderItems.length > 6
            ? `\n...외 ${changeoverOverOrderItems.length - 6}건`
            : '') +
          `\n\n초과 발주분은 불용·폐기 위험이 있습니다. 그대로 발주를 확정하시겠습니까?`;
        if (!confirm(coMsg)) return;
      }

      const dateSummaryLines = stagedGroupedByDate
        .map(
          (g) =>
            `• ${g.orderDate} (${g.dayChar}요일): ${g.items.length}품목 · ${g.totalBoxes.toLocaleString()}박스 · ₩${Math.round(g.totalAmount).toLocaleString()}원`
        )
        .join('\n');
      const zeroPriceLine =
        stagedTotals.zeroPriceCount > 0
          ? `\n\n⚠️ 단가 미등록(₩0) 품목 ${stagedTotals.zeroPriceCount}건이 포함되어 있습니다.`
          : '';

      if (
        !confirm(
          `🛒 [발주 담기 일괄 확정 저장]\n\n` +
            `총 ${stagedTotals.dateCount}개 납품일 · ${stagedTotals.count}개 품목 (${stagedTotals.boxes.toLocaleString()}박스 / ₩${Math.round(
              stagedTotals.amt
            ).toLocaleString()}원)\n\n` +
            `${dateSummaryLines}${zeroPriceLine}\n\n` +
            `위 담은 항목을 납품일·거래처별 ERP 정식 발주서(PO)로 한꺼번에 확정 생성하시겠습니까?`
        )
      ) {
        return;
      }

      setIsSaving(true);
      try {
        const succeededDates = new Set<string>();
        const failedNamesByDate = new Map<string, Set<string>>();
        const allCreated: {
          orderDate: string;
          orderNo: string;
          itemCount: number;
          merged?: boolean;
          addedBoxes?: number;
          summary?: string;
        }[] = [];
        const allFailedMat: { orderDate: string; name: string; reason: string }[] = [];
        const dateErrors: string[] = [];

        for (const group of stagedGroupedByDate) {
          const result = await executeBatchOrderForDate(
            group.orderDate,
            `자재발주(요일별 ${group.dayChar}요일 담기일괄, 전략:${strategyMode})`,
            group.items.map((it) => ({
              productId: it.productId,
              name: it.name,
              boxes: it.qty,
              packUnit: it.packUnit || 1,
              bagPrice: it.bagPrice || 0,
              boxPrice: it.boxPrice || calcBoxPrice(it.bagPrice, it.packUnit || 1),
              supplierHeader: it.supplier,
              deliveryDate: it.deliveryDate || customDeliveryDates[it.key] || '',
            }))
          );

          result.failedMat.forEach((f: any) => {
            allFailedMat.push({ orderDate: group.orderDate, name: f.name, reason: f.reason });
            if (f?.name) {
              if (!failedNamesByDate.has(group.orderDate)) {
                failedNamesByDate.set(group.orderDate, new Set());
              }
              failedNamesByDate.get(group.orderDate)!.add(String(f.name).trim());
            }
          });

          if (result.ok) {
            succeededDates.add(group.orderDate);
            result.createdOrders.forEach((o) =>
              allCreated.push({
                orderDate: group.orderDate,
                orderNo: o.orderNo,
                itemCount: o.itemCount,
                merged: o.merged,
                addedBoxes: o.addedBoxes,
                summary: o.summary,
              })
            );
          } else {
            dateErrors.push(`[${group.orderDate}] ${result.error}`);
          }
        }

        if (succeededDates.size > 0) {
          setStagedOrders((prev) => {
            const next: Record<string, StagedOrderEntry> = {};
            Object.entries(prev).forEach(([k, entry]) => {
              if (!succeededDates.has(entry.orderDate)) {
                next[k] = entry;
                return;
              }
              // 매칭 실패(failedMat) 품목은 바구니에 남겨 재확인 가능하게 유지하고, 성공 품목 및 0박스 임시 항목만 정리
              const failedSet = failedNamesByDate.get(entry.orderDate);
              if (entry.qty > 0 && failedSet?.has(String(entry.name || '').trim())) {
                next[k] = entry;
              }
            });
            return next;
          });
          setOverrides((prev) => {
            const next = { ...prev };
            let changed = false;
            succeededDates.forEach((d) => {
              if (next[d]) {
                delete next[d];
                changed = true;
              }
            });
            return changed ? next : prev;
          });
          if (dateErrors.length === 0 && allFailedMat.length === 0) {
            setShowBasketModal(false);
          }
          await Promise.all([loadConfirmedPo(), loadInboundPending(), loadOrderSheet()]);
        }

        const failedWarn =
          allFailedMat.length > 0
            ? `\n\n⚠️ 제외/매칭실패 ${allFailedMat.length}건:\n` +
              allFailedMat
                .slice(0, 5)
                .map((f) => `• [${f.orderDate}] ${f.name}: ${f.reason}`)
                .join('\n')
            : '';
        const errSection = dateErrors.length > 0 ? `\n\n❌ 실패 내역:\n${dateErrors.join('\n')}` : '';

        if (allCreated.length > 0) {
          const mergedCnt = allCreated.filter((o) => o.merged).length;
          const newCnt = allCreated.length - mergedCnt;
          const orderPreview = allCreated
            .slice(0, 6)
            .map((o) =>
              o.merged
                ? `• [병합] ${o.orderNo} (${o.orderDate}) ${o.summary || `+${o.addedBoxes || 0}b`}`
                : `• [신규] ${o.orderNo} (${o.orderDate}, ${o.itemCount}품목)`
            )
            .join('\n');
          const summaryParts: string[] = [];
          if (mergedCnt > 0) summaryParts.push(`기존 전표 병합 ${mergedCnt}건`);
          if (newCnt > 0) summaryParts.push(`신규 발행 ${newCnt}건`);
          alert(
            `✅ 발주 담기 일괄 확정 완료!\n\n` +
              `• 처리 결과: ${summaryParts.join(' · ')}\n` +
              orderPreview +
              (allCreated.length > 6 ? `\n...외 ${allCreated.length - 6}건` : '') +
              failedWarn +
              errSection
          );
        } else {
          alert('발주 확정 실패:\n' + (dateErrors.join('\n') || '생성된 발주서가 없습니다.') + failedWarn);
        }
      } catch (err: any) {
        alert('발주 일괄 저장 중 통신 오류: ' + err.message);
      } finally {
        setIsSaving(false);
      }
      return;
    }

    // ── 바구니가 비어 있는(0건) 경우: 실수 방지를 위해 전체발주 여부 명확히 안내 ──
    const saveRows = dayRows.filter(({ m }) => Number(m.dayQty) > 0);
    if (saveRows.length === 0) {
      alert(
        `발주 담기 바구니가 비어 있고, [${DAY_CHARS[dayIdx]}요일] 현재 화면에도 발주수량이 입력된 품목이 없습니다.\n\n` +
          `테이블 왼쪽 체크박스로 발주할 품목을 담거나 수량을 입력해 주세요.`
      );
      return;
    }

    const zeroPriceLine =
      dayTotals.zeroPriceCount > 0
        ? `\n\n⚠️ 단가 미등록(₩0) 품목 ${dayTotals.zeroPriceCount}건이 포함되어 있습니다.`
        : '';

    if (
      !confirm(
        `💡 현재 '발주 담기' 바구니에 선택한 항목이 없습니다 (0건).\n\n` +
          `현재 화면 [${currentDayDate} (${DAY_CHARS[dayIdx]}요일)]에 표시된 ${
            saveRows.length
          }개 품목 전체 (${dayTotals.boxes.toLocaleString()}박스 / ₩${Math.round(
            dayTotals.amt
          ).toLocaleString()}원)를 그대로 일괄 발주 확정하시겠습니까?${zeroPriceLine}\n\n` +
          `(원하는 품목만 골라서 발주하려면 [취소]를 누른 뒤 왼쪽 체크박스나 수량 수정으로 먼저 담아 주세요.)`
      )
    ) {
      return;
    }

    // ── [안전 가드레일] 기발주 미입고 품목 안내 (부족분 계산 시 기발주 수량은 이미 차감되었으나 추가 발주 확인) ──
    const duplicateItems = saveRows
      .filter(({ r }) => (r.pendingBoxes || 0) > 0)
      .map(
        ({ r, m }) =>
          `• ${r.name} (기발주: ${r.pendingBoxes}box 차감 후 추가부족분: ${m.dayQty}box, 전표: ${(r.pendingOrderNos || []).slice(0, 2).join(', ')})`
      );

    if (duplicateItems.length > 0) {
      const msg =
        `⚠️ [기발주 포함 추가 발주 확인]\n\n` +
        `선택하신 품목 중 ${duplicateItems.length}개 품목은 기존 미입고 발주분을 차감하고도 목표 확보일수에 부족하여 추가 발주가 포함되었습니다:\n\n` +
        duplicateItems.slice(0, 5).join('\n') +
        (duplicateItems.length > 5 ? `\n...외 ${duplicateItems.length - 5}건` : '') +
        `\n\n추가 발주를 진행하시겠습니까?\n(취소를 누르면 저장이 중단됩니다.)`;
      if (!confirm(msg)) {
        return;
      }
    }

    setIsSaving(true);
    try {
      const result = await executeBatchOrderForDate(
        currentDayDate,
        `자재발주(요일별 ${DAY_CHARS[dayIdx]}요일 납품, 전략:${strategyMode})`,
        saveRows.map(({ r, m }) => {
          const pack = m.pack || r.packUnit || 1;
          const boxPrice = m.boxPrice || calcBoxPrice(r.bagPrice, pack);
          const customDeliv = customDeliveryDates[makeStagedKey(currentDayDate, r.id)] || '';
          return {
            productId: r.productId,
            name: r.name,
            boxes: m.dayQty,
            packUnit: pack,
            bagPrice: r.bagPrice,
            boxPrice,
            supplierHeader: r.supplier,
            deliveryDate: customDeliv || undefined,
          };
        })
      );

      if (result.ok) {
        const orderCount = result.createdOrders.length;
        const failedWarn =
          result.failedMat.length > 0
            ? `\n\n⚠️ 제외/매칭실패 ${result.failedMat.length}건:\n` +
              result.failedMat
                .slice(0, 5)
                .map((f: any) => `• ${f.name}: ${f.reason}`)
                .join('\n')
            : '';
        alert(
          `✅ [${DAY_CHARS[dayIdx]}요일 (${currentDayDate})] 발주 확정 완료!\n\n` +
            `• 생성된 발주서: 총 ${orderCount}건 발행 완료\n` +
            `• 상단의 [발주서 ${orderCount}건 발행] 버튼을 누르면 거래처별 전표 내역을 바로 확인하실 수 있습니다.` +
            failedWarn
        );
        setStagedOrders((prev) => {
          const next = { ...prev };
          let changed = false;
          Object.entries(prev).forEach(([k, entry]) => {
            if (entry.orderDate === currentDayDate && entry.qty <= 0) {
              delete next[k];
              changed = true;
            }
          });
          return changed ? next : prev;
        });
        setOverrides((prev) => {
          if (!prev[currentDayDate]) return prev;
          const next = { ...prev };
          delete next[currentDayDate];
          return next;
        });
        await Promise.all([loadConfirmedPo(), loadInboundPending(), loadOrderSheet()]);
      } else {
        alert(result.error || '발주 확정 실패');
      }
    } catch (err: any) {
      alert('발주 저장 중 통신 오류: ' + err.message);
    } finally {
      setIsSaving(false);
    }
  };

  // 엑셀 내보내기
  const handleExportExcel = () => {
    const exportData = dayRows.map(({ r, m, pattern }, idx) => ({
      No: idx + 1,
      거래처명: r.supplier,
      품목명: r.name,
      납품요일패턴: pattern,
      보관창고: r.warehouse || '-',
      현장실재고_봉: r.currentStock,
      입고예정_봉: r.incoming,
      일소진량_봉: m.dailyUsage,
      현재재고유지일_일: Number(m.stockDays.toFixed(1)),
      확보일수_일: m.targetDays,
      안전감사상태: m.auditLabel,
      추천수량_박스: m.suggestedBoxes,
      발주수량_박스: m.dayQty,
      입수량: m.pack || 0,
      봉단가: r.bagPrice,
      박스단가: calcBoxPrice(r.bagPrice, m.pack),
      금액: Math.round(m.amount),
      비고: r.vendor || '',
    }));

    exportGridToExcel({
      filename: `자재발주_요일별_${currentDayDate}_${DAY_CHARS[dayIdx]}요일_${strategyMode}`,
      sheetName: `${DAY_CHARS[dayIdx]}요일발주`,
      columns: [
        { key: 'No', label: 'No' },
        { key: '거래처명', label: '거래처명' },
        { key: '품목명', label: '품목명' },
        { key: '납품요일패턴', label: '발주요일' },
        { key: '보관창고', label: '보관창고' },
        { key: '현재재고유지일_일', label: '재고유지일(일)' },
        { key: '확보일수_일', label: '확보일수(일)' },
        { key: '안전감사상태', label: '감사상태' },
        { key: '발주수량_박스', label: '발주량(박스)' },
        { key: '입수량', label: '입수량' },
        { key: '봉단가', label: '봉단가' },
        { key: '박스단가', label: '박스단가' },
        { key: '금액', label: '금액' },
      ],
      data: exportData,
    });
  };

  // 담당자 검토용 예상 발주서 A4 PDF 인쇄 미리보기 (판단 이유 포함)
  const handlePrintOrderReview = () => {
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      alert('팝업이 차단되어 인쇄 미리보기 창을 열 수 없습니다. 브라우저 팝업 차단을 해제해 주세요.');
      return;
    }

    const esc = (v: unknown) =>
      String(v ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

    const strategyLabel =
      strategyMode === 'tight'
        ? '타이트(슬림)'
        : strategyMode === 'safety'
        ? '안전(여유)'
        : '표준(마스터)';

    const reviewItems = dayRows.map(({ r, m, pattern }, idx) => {
      const pack = Math.max(1, m.pack || 1);
      const curBoxes = Math.round(((Number(r.currentStock) || 0) / pack) * 10) / 10;
      const pendBoxes = Math.round(((Number(r.incoming) || 0) / pack) * 10) / 10;
      const totalHoldBoxes = Math.round((curBoxes + pendBoxes) * 10) / 10;
      const targetBoxes =
        m.dailyUsage > 0 && m.targetDays > 0
          ? Math.round(((m.dailyUsage * m.targetDays) / pack) * 10) / 10
          : 0;
      const shortageBoxes = Math.max(0, Math.round((targetBoxes - totalHoldBoxes) * 10) / 10);
      const stockDaysNum = Number.isFinite(m.stockDays) ? Number(m.stockDays.toFixed(1)) : 0;

      // 산출 근거 (이모지 없는 담백한 실무 전표 문구)
      const reasons: string[] = [];
      if (stockDaysNum > 0 && stockDaysNum < 1.5) {
        reasons.push(`[임박] 유지 ${stockDaysNum}일`);
      } else if (m.auditLabel && /미달|부족|긴급/.test(m.auditLabel)) {
        reasons.push(`[${m.auditLabel}] 유지 ${stockDaysNum}일`);
      } else if (m.dayQty === 0) {
        reasons.push(`유지 ${stockDaysNum}일 (재고충분)`);
      }

      if (m.targetDays > 0 && m.dailyUsage > 0) {
        if (m.dayQty > 0) {
          reasons.push(
            `${m.targetDays}일분(${targetBoxes}) - 보유(${totalHoldBoxes}) = 부족 ${shortageBoxes}박`
          );
        } else {
          reasons.push(`${m.targetDays}일분(${targetBoxes}) <= 보유(${totalHoldBoxes})`);
        }
      } else if (m.dailyUsage <= 0) {
        reasons.push('일사용량 0 (확인필요)');
      }

      if (m.dayQty > 0) {
        if (m.suggestedBoxes > 0 && m.dayQty !== m.suggestedBoxes) {
          reasons.push(`${pattern} 배분 (${DAY_CHARS[dayIdx]} ${m.dayQty}박 / 주간 ${m.suggestedBoxes}박)`);
        }
        if (r.manual && r.finalBoxes !== m.suggestedBoxes) {
          reasons.push(`[수기조정] ${m.suggestedBoxes} -> ${m.dayQty}박`);
        }
      }

      const sched = getExpectedArrivalSchedule({
        baseOrderYmd: currentDayDate,
        supplier: r.supplier || '',
        orderDay: r.orderDay,
        orderCycle: r.orderCycle,
        leadDays: r.leadDays,
      });
      const leadDays = sched.leadDays;
      const expectedYmd = sched.expectedInYmd;

      return {
        idx: idx + 1,
        wh: r.warehouse || '-',
        supplier: r.supplier || '-',
        orderMethod: r.orderMethod || '',
        pattern,
        inboundCycle: r.orderCycle || `D+${leadDays}`,
        expectedDate: expectedYmd ? expectedYmd.slice(5) : '',
        name: r.name,
        pack,
        curBoxes,
        pendBoxes,
        dailyUsage: Number(m.dailyUsage.toFixed(2)),
        dailyBox: pack > 0 ? Math.round((m.dailyUsage / pack) * 10) / 10 : 0,
        stockDays: stockDaysNum,
        dayQty: m.dayQty,
        amount: Math.round(m.amount),
        isUrgent: stockDaysNum > 0 && stockDaysNum < 1.5,
        isWarning: Boolean(m.auditLabel && /미달|부족|긴급/.test(m.auditLabel)),
        reasonText: reasons.join(' / '),
      };
    });

    const dataJson = JSON.stringify(reviewItems).replace(/</g, '\\u003c');
    const html = `<!DOCTYPE html>
<html lang="ko">
<head>
  <meta charset="UTF-8" />
  <title>자재 발주 검토표_${esc(currentDayDate)}_${esc(DAY_CHARS[dayIdx])}</title>
  <style>
    @page { size: A4 landscape; margin: 8mm 9mm; }
    * { box-sizing: border-box; font-family: "Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans KR", sans-serif; }
    body { margin: 0; padding: 0; color: #111827; background: #fff; font-size: 10.5px; line-height: 1.3; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    .toolbar { background: #1e293b; color: #fff; padding: 8px 14px; display: flex; justify-content: space-between; align-items: center; gap: 10px; margin-bottom: 10px; flex-wrap: wrap; }
    .toolbar-group { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .btn { padding: 5px 11px; border: 1px solid #475569; border-radius: 3px; font-weight: 700; font-size: 11.5px; cursor: pointer; background: #334155; color: #e2e8f0; }
    .btn.active { background: #ffffff; color: #0f172a; border-color: #ffffff; }
    .btn-print { background: #0f172a; color: #fff; border-color: #94a3b8; padding: 6px 14px; }
    .doc-top { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #111827; padding-bottom: 8px; margin-bottom: 8px; gap: 16px; }
    .doc-title { font-size: 20px; font-weight: 900; color: #111827; letter-spacing: 1px; margin: 0 0 6px 0; }
    .doc-meta { font-size: 11px; color: #374151; display: flex; gap: 14px; flex-wrap: wrap; }
    .doc-meta strong { color: #111827; }
    .summary-bar { display: flex; gap: 18px; margin-top: 5px; font-size: 11.5px; font-weight: 700; color: #111827; }
    .appr-table { border-collapse: collapse; text-align: center; font-size: 10.5px; flex-shrink: 0; }
    .appr-table th, .appr-table td { border: 1px solid #111827; padding: 2px 10px; }
    .appr-table th { background: #f3f4f6; font-weight: 700; color: #111827; }
    .appr-table td { height: 34px; min-width: 54px; color: #9ca3af; }
    table.main-table { width: 100%; border-collapse: collapse; border-top: 1.5px solid #111827; border-bottom: 1.5px solid #111827; font-size: 10px; }
    table.main-table th { background: #f3f4f6; color: #111827; font-weight: 800; padding: 6px 5px; border: 1px solid #9ca3af; border-bottom: 1.5px solid #111827; text-align: center; white-space: nowrap; }
    table.main-table td { border: 1px solid #d1d5db; padding: 4.5px 6px; vertical-align: middle; }
    table.main-table tr.alt { background: #fafafa; }
    table.main-table tr.group-row td { background: #f3f4f6 !important; font-weight: 800; font-size: 10.5px; color: #111827; padding: 5px 8px; border-top: 1.5px solid #374151; border-bottom: 1px solid #9ca3af; }
    .c { text-align: center; } .r { text-align: right; } .mono { font-family: monospace; }
    .qty-cell { font-family: monospace; font-size: 12.5px; font-weight: 900; color: #111827; text-align: right; white-space: nowrap; background: #f8fafc; }
    .reason-cell { font-size: 9.8px; color: #374151; line-height: 1.35; word-break: keep-all; }
    .tag-urg { font-weight: 900; color: #b91c1c; margin-right: 4px; }
    .tag-warn { font-weight: 800; color: #92400e; margin-right: 4px; }
    .check-cell { width: 78px; text-align: center; color: #374151; white-space: nowrap; }
    .footer-note { margin-top: 8px; padding-top: 6px; border-top: 1px solid #9ca3af; font-size: 10px; color: #4b5563; display: flex; justify-content: space-between; }
    @media print {
      .no-print { display: none !important; }
      tr { page-break-inside: avoid; }
    }
  </style>
</head>
<body>
  <div class="toolbar no-print">
    <div class="toolbar-group">
      <strong style="font-size:12.5px;">발주 검토표 인쇄 미리보기</strong>
      <button class="btn active" id="btnOnlyPos" onclick="setFilter(true)">발주대상(&gt;0)</button>
      <button class="btn" id="btnAll" onclick="setFilter(false)">전체 품목</button>
      <span style="color:#64748b;">|</span>
      <button class="btn active" id="btnSortScreen" onclick="setGroup('none')">긴급순</button>
      <button class="btn" id="btnSortVendor" onclick="setGroup('supplier')">거래처별</button>
      <button class="btn" id="btnSortWh" onclick="setGroup('wh')">창고별</button>
    </div>
    <div class="toolbar-group">
      <button class="btn btn-print" onclick="window.print()">인쇄 / PDF 저장</button>
      <button class="btn" onclick="window.close()">닫기</button>
    </div>
  </div>

  <div class="doc-top">
    <div>
      <h1 class="doc-title">자재 발주 검토표</h1>
      <div class="doc-meta">
        <span>발주일: <strong>${esc(currentDayDate)} (${esc(DAY_CHARS[dayIdx])})</strong></span>
        <span>기준: <strong>${esc(strategyLabel)}</strong></span>
        <span>창고: <strong>${esc(warehouseFilter)}</strong></span>
        <span>패턴: <strong>${esc(patternFilter)}</strong></span>
      </div>
      <div class="summary-bar" id="kpiPills"></div>
    </div>
    <table class="appr-table">
      <thead><tr><th rowspan="2" style="width:24px;">결<br/>재</th><th>담 당</th><th>검 토</th><th>승 인</th></tr></thead>
      <tbody><tr><td></td><td></td><td></td></tr></tbody>
    </table>
  </div>

  <table class="main-table">
    <thead>
      <tr>
        <th style="width:28px;">No</th>
        <th style="width:128px;">창고 / 거래처</th>
        <th style="width:205px;">품목명 (입수량)</th>
        <th style="width:80px;">현재고 / 미입고</th>
        <th style="width:78px;">일소진 / 유지일</th>
        <th style="width:66px;">예상발주</th>
        <th>산출 근거</th>
        <th style="width:78px;">검토 / 수정</th>
        <th style="width:82px;">예상금액</th>
      </tr>
    </thead>
    <tbody id="tableBody"></tbody>
  </table>

  <div class="footer-note">
    <span>특이사항 / 메모:</span>
    <span>출력일시: ${esc(new Date().toLocaleString('ko-KR'))}</span>
  </div>

  <script>
    const RAW = ${dataJson};
    let onlyPos = true;
    let groupBy = 'none';

    function escH(s) {
      return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
    }
    function setFilter(v) {
      onlyPos = v;
      document.getElementById('btnOnlyPos').className = 'btn ' + (v ? 'active' : '');
      document.getElementById('btnAll').className = 'btn ' + (!v ? 'active' : '');
      render();
    }
    function setGroup(g) {
      groupBy = g;
      document.getElementById('btnSortScreen').className = 'btn ' + (g === 'none' ? 'active' : '');
      document.getElementById('btnSortVendor').className = 'btn ' + (g === 'supplier' ? 'active' : '');
      document.getElementById('btnSortWh').className = 'btn ' + (g === 'wh' ? 'active' : '');
      render();
    }
    function render() {
      let list = onlyPos ? RAW.filter(x => x.dayQty > 0) : RAW.slice();
      if (groupBy === 'supplier') {
        list.sort((a, b) => a.supplier.localeCompare(b.supplier, 'ko') || b.dayQty - a.dayQty);
      } else if (groupBy === 'wh') {
        list.sort((a, b) => a.wh.localeCompare(b.wh, 'ko') || a.supplier.localeCompare(b.supplier, 'ko'));
      }
      const totalBoxes = list.reduce((s, x) => s + x.dayQty, 0);
      const totalAmt = list.reduce((s, x) => s + x.amount, 0);
      document.getElementById('kpiPills').innerHTML =
        '<span>품목수: ' + list.length + '건</span>' +
        '<span>총 발주량: ' + totalBoxes.toLocaleString() + '박스</span>' +
        '<span>예상금액 합계: ' + totalAmt.toLocaleString() + '원</span>';

      let html = '';
      let lastGroup = '';
      list.forEach((item, i) => {
        if (groupBy !== 'none') {
          const gKey = groupBy === 'supplier' ? item.supplier : item.wh;
          if (gKey !== lastGroup) {
            lastGroup = gKey;
            const gItems = list.filter(x => (groupBy === 'supplier' ? x.supplier : x.wh) === gKey);
            const gBoxes = gItems.reduce((s, x) => s + x.dayQty, 0);
            const gAmt = gItems.reduce((s, x) => s + x.amount, 0);
            html += '<tr class="group-row"><td colspan="9">' + escH(gKey) + ' (' + gItems.length + '건 / ' + gBoxes.toLocaleString() + '박스 / ' + gAmt.toLocaleString() + '원)</td></tr>';
          }
        }
        const cls = i % 2 === 1 ? 'alt' : '';
        const badge = item.isUrgent ? '<span class="tag-urg">[임박]</span>' : (item.isWarning ? '<span class="tag-warn">[미달]</span>' : '');
        const expTxt = item.expectedDate ? ' (' + item.expectedDate + ' 입고)' : '';
        html += '<tr class="' + cls + '">' +
          '<td class="c mono">' + (i + 1) + '</td>' +
          '<td><div style="font-weight:700;color:#111827;">[' + escH(item.wh) + '] ' + escH(item.supplier) + '</div>' +
              '<div style="font-size:9px;color:#6b7280;">' + escH(item.pattern) + ' / ' + escH(item.inboundCycle) + escH(expTxt) + '</div></td>' +
          '<td><div style="font-weight:700;color:#111827;">' + badge + escH(item.name) + '</div>' +
              '<div style="font-size:9px;color:#6b7280;">입수 ' + item.pack + '</div></td>' +
          '<td class="r mono"><div>' + item.curBoxes + '박</div>' +
              (item.pendBoxes > 0 ? '<div style="font-size:9px;color:#1d4ed8;">+' + item.pendBoxes + ' 미입고</div>' : '<div style="font-size:9px;color:#9ca3af;">-</div>') + '</td>' +
          '<td class="r mono"><div>' + item.dailyBox + '박</div>' +
              '<div style="font-weight:700;color:' + (item.stockDays < 1.5 ? '#b91c1c' : item.stockDays < 3 ? '#92400e' : '#374151') + ';">' + item.stockDays + '일</div></td>' +
          '<td class="qty-cell">' + item.dayQty.toLocaleString() + '</td>' +
          '<td class="reason-cell">' + escH(item.reasonText) + '</td>' +
          '<td class="check-cell">□ (&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;)</td>' +
          '<td class="r mono" style="font-weight:700;">' + item.amount.toLocaleString() + '</td>' +
        '</tr>';
      });
      if (list.length === 0) {
        html = '<tr><td colspan="9" class="c" style="padding:20px;color:#6b7280;">표시할 발주 품목이 없습니다.</td></tr>';
      }
      document.getElementById('tableBody').innerHTML = html;
    }
    render();
  </script>
</body>
</html>`;

    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
  };

  // ── 신규 검토표 PDF 인쇄 (마감 타임라인 + 입고일별 D-1/D-2 캘린더 + 거래처 매칭표 + 결재란) ──
  // mode='today'  : 오늘 발주 결재용 (핵심 3~4장)
  // mode='weekly' : 주간 전품목 검토용 (전체 리포트, 미발주 품목 전수 포함)
  const handlePrintReviewSheet = (mode: OrderReviewPdfMode) => {
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      alert('팝업이 차단되어 인쇄 미리보기 창을 열 수 없습니다. 브라우저 팝업 차단을 해제해 주세요.');
      return;
    }

    const baseYmd = currentDayDate || kstToday();
    const strategyLabel =
      strategyMode === 'tight'
        ? '타이트(슬림)'
        : strategyMode === 'safety'
        ? '안전(여유)'
        : '표준(마스터)';

    // 화면 필터와 무관하게 활성 전 품목 기준 (휴면 제외) → 누락 없는 검토표
    const sourceRows = rows.filter((r) => !r.isDormant);
    const pdfItems: OrderReviewPdfItem[] = sourceRows.map((r) => {
      const m = getRowMetrics(r, dayIdx);
      const leadDays = Number(r.leadDays) || parseLeadTimeDays(r.orderCycle) || 1;
      const leadLabel = leadDays <= 1 ? 'D-1' : `D-${leadDays}`;
      const { expectedInYmd } = getExpectedArrivalSchedule({
        baseOrderYmd: baseYmd,
        supplier: r.supplier || '',
        orderDay: r.orderDay,
        orderCycle: r.orderCycle,
        leadDays: r.leadDays,
      });
      const customDeliv = customDeliveryDates[makeStagedKey(baseYmd, r.id)] || '';
      const methodInfo = resolveOrderMethodInfo({
        orderMethod: r.orderMethod,
        supplier: r.supplier,
        warehouse: r.warehouse,
        productName: r.name,
      });
      const week = (m.week || []).slice(0, 6).map((q: number, i: number) => (i === dayIdx ? m.dayQty : q || 0));
      while (week.length < 6) week.push(0);
      const weekTotal = m.isPastScheduledDeletion ? 0 : week.reduce((a: number, b: number) => a + b, 0);
      const plan = splitConfig.enabled ? splitPlanResult.itemPlans[r.id] : undefined;
      return {
        id: r.id,
        name: r.name,
        supplier: r.supplier || '(미지정)',
        zone: resolveStorageZone(r.name, r.warehouse),
        leadDays,
        leadLabel,
        orderDay: r.orderDay || '',
        pattern: m.pattern,
        pack: m.pack,
        boxPrice: m.boxPrice,
        totalStock: m.totalStock,
        incoming: Number(r.incoming) || 0,
        dailyUsage: m.dailyUsage,
        stockDays: Number.isFinite(m.stockDays) ? m.stockDays : 0,
        targetDays: Number(Number(m.targetDays || 0).toFixed(1)),
        dayQty: m.isPastScheduledDeletion ? 0 : m.dayQty,
        week,
        weekTotal,
        expectedInYmd: customDeliv || expectedInYmd || '',
        splitPlan: plan && plan.totalBoxes === m.dayQty ? plan : null,
        isCritical: m.stockDays < 1.5 && m.dailyUsage > 0 && (Number(r.incoming) || 0) <= 0,
        isOverstocked: m.stockDays >= 60,
        isPastScheduledDeletion: m.isPastScheduledDeletion,
        isStaged: getStagedEntriesForRow(stagedOrders, baseYmd, r.id).length > 0,
        orderChannel: methodInfo.channelLabel || undefined,
        cutoffTime: methodInfo.cutoffTime,
        cutoffMinutes: methodInfo.cutoffMinutes,
      };
    });

    const html = buildOrderReviewPdfHtml({
      mode,
      orderDate: baseYmd,
      dayIdx,
      weekDates,
      strategyLabel,
      items: pdfItems,
      postSplitLoad: splitPlanResult.dailyLoad,
      splitItemCount: splitPlanResult.splitItemCount,
      shiftedBoxesTotal: splitPlanResult.shiftedBoxesTotal,
      overCapDateCount: splitPlanResult.overCapDateCount,
      includePrintToolbar: true,
    });

    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
  };

  // ── 입고 필터 옵션 (발주일 / 입고예정일 / 거래처) ──
  const inboundOrderDateOptions = useMemo(() => {
    const counts = new Map<string, number>();
    inboundItems.forEach((it) => {
      if (it.orderDate) counts.set(it.orderDate, (counts.get(it.orderDate) || 0) + 1);
    });
    return Array.from(counts.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([date, count]) => ({ date, count }));
  }, [inboundItems]);

  const inboundExpectedDateOptions = useMemo(() => {
    const counts = new Map<string, number>();
    inboundItems.forEach((it) => {
      const target = it.expectedDeliveryDate || '';
      if (target) counts.set(target, (counts.get(target) || 0) + 1);
    });
    return Array.from(counts.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([date, count]) => ({ date, count }));
  }, [inboundItems]);

  const inboundSuppliers = useMemo(() => {
    const set = new Set<string>();
    inboundItems.forEach((it) => {
      if (it.partnerName) set.add(it.partnerName);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'ko'));
  }, [inboundItems]);

  // 입고 필터링된 품목 목록
  const filteredInboundItems = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return inboundItems.filter((it) => {
      if (inboundOrderDateFilter !== 'ALL' && it.orderDate !== inboundOrderDateFilter) return false;
      if (
        inboundExpectedDateFilter !== 'ALL' &&
        (it.expectedDeliveryDate || '') !== inboundExpectedDateFilter
      ) {
        return false;
      }
      if (supplierFilter !== '전체' && it.partnerName !== supplierFilter) return false;
      if (
        kw &&
        !it.productName.toLowerCase().includes(kw) &&
        !it.partnerName.toLowerCase().includes(kw) &&
        !it.orderNo.toLowerCase().includes(kw)
      ) {
        return false;
      }
      if (inboundStatusFilter === '미납') {
        return it.actualRecvQty < it.orderQty;
      }
      if (inboundStatusFilter === '정상') {
        return it.actualRecvQty >= it.orderQty;
      }
      return true;
    });
  }, [
    inboundItems,
    inboundOrderDateFilter,
    inboundExpectedDateFilter,
    supplierFilter,
    keyword,
    inboundStatusFilter,
  ]);

  // 입고 통계 (현재 필터된 목록 기준)
  const inboundStats = useMemo(() => {
    let totalOrder = 0;
    let totalActual = 0;
    let totalAmount = 0;
    let shortCount = 0;
    filteredInboundItems.forEach((it) => {
      totalOrder += it.orderQty;
      totalActual += it.actualRecvQty;
      totalAmount += Math.round(it.actualRecvQty * it.unitPrice);
      if (it.actualRecvQty < it.orderQty) shortCount++;
    });
    return {
      totalOrder,
      totalActual,
      diff: totalOrder - totalActual,
      totalAmount,
      shortCount,
    };
  }, [filteredInboundItems]);

  const isAllInboundChecked =
    filteredInboundItems.length > 0 && filteredInboundItems.every((it) => it.checked);

  // ── 입고 검수 핸들러 ──
  const handleInboundQtyChange = (detailId: number, val: string) => {
    const num = Math.max(0, Number(val) || 0);
    setInboundItems((prev) =>
      prev.map((it) =>
        it.detailId === detailId
          ? { ...it, actualRecvQty: num, amount: Math.round(num * it.unitPrice) }
          : it
      )
    );
  };

  // 입고대기 탭에서 입고예정일(납기일) 즉시 변경 — 품목 단위 변경 시 자동 분리
  const handleInboundDeliveryDateChange = async (
    detailId: number,
    orderNo: string,
    newDate: string
  ) => {
    if (!newDate || !/^\d{4}-\d{2}-\d{2}$/.test(newDate)) return;
    const prevSnapshot = inboundItems;
    setInboundItems((prev) =>
      prev.map((it) =>
        it.detailId === detailId ? { ...it, expectedDeliveryDate: newDate } : it
      )
    );
    try {
      const res = await fetch('/api/purchase/order', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          detailId,
          deliveryDate: newDate,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || `HTTP ${res.status}`);
      }
      if (json?.data?.wasSplit) {
        await loadInboundPending();
      }
    } catch (e: any) {
      setInboundItems(prevSnapshot);
      alert(`입고예정일 변경 실패 (${orderNo}): ` + (e?.message || '오류'));
    }
  };

  const handleInboundCheck = (detailId: number, checked: boolean) => {
    setInboundItems((prev) =>
      prev.map((it) => (it.detailId === detailId ? { ...it, checked } : it))
    );
  };

  // 현재 필터로 보이는 행만 일괄 선택/해제 (숨겨진 다른 날짜 발주 오작동 방지)
  const handleToggleAllInbound = (checked: boolean) => {
    const visibleIds = new Set(filteredInboundItems.map((it) => it.detailId));
    setInboundItems((prev) =>
      prev.map((it) => (visibleIds.has(it.detailId) ? { ...it, checked } : it))
    );
  };

  // 현재 필터로 보이는 행의 검수 수량만 발주수량(100% 정상)으로 채우기
  const handleFillAllOrderQty = () => {
    const visibleIds = new Set(filteredInboundItems.map((it) => it.detailId));
    setInboundItems((prev) =>
      prev.map((it) =>
        visibleIds.has(it.detailId)
          ? {
              ...it,
              actualRecvQty: it.orderQty,
              amount: Math.round(it.orderQty * it.unitPrice),
            }
          : it
      )
    );
  };

  // ── 입고 검수 완료 및 실제 재고 반영 (POST /api/purchase/receiving) ──
  const handleConfirmInboundReceiving = async () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(inboundReceivingDate)) {
      alert('유효한 입고처리 일자(YYYY-MM-DD)를 선택해 주세요.');
      return;
    }

    const selected = filteredInboundItems.filter((it) => it.checked);
    if (selected.length === 0) {
      alert('현재 조회 목록에서 입고 처리할 품목을 체크해 주세요.');
      return;
    }

    const totalOrderQty = selected.reduce((s, it) => s + it.orderQty, 0);
    const totalActualQty = selected.reduce((s, it) => s + it.actualRecvQty, 0);
    const diffQty = totalOrderQty - totalActualQty;
    const recvDayChar = getWeekdayCharYmd(inboundReceivingDate);
    const isTodayRecv = inboundReceivingDate === kstToday();

    let warningText = '';
    if (diffQty > 0) {
      warningText =
        `\n\n⚠️ [미납/결품 안내]\n` +
        `• 총 발주량: ${totalOrderQty}box 중 ${totalActualQty}box만 도착했습니다.\n` +
        `• 미납 잔량: 총 ${diffQty}box 가 덜 들어왔습니다.\n` +
        `• ${totalActualQty}box만 입고 기록되고, ${diffQty}box는 '미입고 잔량'으로 남습니다.`;
    }

    const stockActionLine = inboundSkipStock
      ? `• 재고 반영: ⚠️ 실재고 가산 제외 (이미 실사 반영됨 — 입고전표·수불부·발주완료만 기록)`
      : `• 재고 반영: 창고 현재고(+) 및 자재수불부 즉시 반영`;

    const ok = window.confirm(
      `[창고 입고 검수 완료${inboundSkipStock ? ' (전표·발주만 기록)' : ' & 재고 즉시 반영'}]\n\n` +
        `• 검수 대상: 현재 화면 체크 ${selected.length}개 품목\n` +
        `• 실제 입고량: 총 ${totalActualQty.toLocaleString()} box\n` +
        `• 입고 일자: ${inboundReceivingDate}${recvDayChar ? ` (${recvDayChar})` : ''}${isTodayRecv ? ' (오늘 당일)' : ' ← 지정/소급 입고일'}\n` +
        `${stockActionLine}` +
        warningText +
        `\n\n선택한 [${inboundReceivingDate}] 일자로 입고 확정하시겠습니까?`
    );

    if (!ok) return;

    setIsReceivingSaving(true);
    let completedBatches = 0;
    try {
      // 거래처 단위를 유지하되 20품목 단위 배치로 묶어 서버리스 HTTP 타임아웃 및 다중 요청 부하 방지
      const byPartner = new Map<string, InboundInspectItem[]>();
      selected.forEach((it) => {
        const pid = it.partnerId || 'DEFAULT';
        if (!byPartner.has(pid)) byPartner.set(pid, []);
        byPartner.get(pid)!.push(it);
      });

      const batches: InboundInspectItem[][] = [];
      let currentBatch: InboundInspectItem[] = [];
      for (const pItems of byPartner.values()) {
        if (currentBatch.length > 0 && currentBatch.length + pItems.length > 20) {
          batches.push(currentBatch);
          currentBatch = [];
        }
        currentBatch.push(...pItems);
      }
      if (currentBatch.length > 0) batches.push(currentBatch);

      for (const batchItems of batches) {
        const first = batchItems[0];
        const distinctPartners = new Set(batchItems.map((it) => it.partnerId || it.partnerName));
        const payload = {
          receivingDate: inboundReceivingDate,
          skipInventoryUpdate: inboundSkipStock,
          partnerId:
            distinctPartners.size === 1 && first?.partnerId
              ? first.partnerId
              : undefined,
          partnerName:
            distinctPartners.size === 1 ? first?.partnerName || '' : '일괄입고검수',
          createdBy: '창고검수자',
          items: batchItems.map((it) => ({
            orderDetailId: it.detailId,
            orderNo: it.orderNo,
            partnerId: it.partnerId || undefined,
            partnerName: it.partnerName,
            productId: it.productId,
            name: it.productName,
            productCode: it.productCode,
            unit: it.unit,
            receivedQty: it.actualRecvQty,
            orderQty: it.orderQty,
            unitPrice: it.unitPrice,
            warehouse: it.warehouse,
            remark:
              it.actualRecvQty < it.orderQty
                ? `미납 ${it.orderQty - it.actualRecvQty}box 발생 (오기로 한 수량 ${it.orderQty}box 중 ${it.actualRecvQty}box만 입고)`
                : it.remark || '정상 검수 입고',
            carNo: it.carNo,
          })),
        };

        const res = await fetch('/api/purchase/receiving', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const rawText = await res.text();
        let json: any = null;
        try {
          json = rawText ? JSON.parse(rawText) : null;
        } catch {
          throw new Error(`서버 응답 오류 (HTTP ${res.status}): ${rawText.slice(0, 120)}`);
        }
        if (!res.ok || !json?.success) {
          throw new Error(json?.error || `입고 반영 실패 (HTTP ${res.status})`);
        }
        completedBatches += 1;
      }

      alert(
        `✅ ${inboundReceivingDate}${recvDayChar ? `(${recvDayChar})` : ''} 일자로 총 ${selected.length}개 품목의 입고 처리가 완료되었습니다!\n\n` +
          (inboundSkipStock
            ? `• 현재고는 추가 가산하지 않았으며, 입고 전표 및 발주서 진행상태만 기록되었습니다.\n`
            : `• 실제 도착한 ${totalActualQty.toLocaleString()}box가 창고 현재고 및 [자재수불부]에 즉시 등록되었습니다.\n`) +
          (diffQty > 0
            ? `• 미납된 ${diffQty}box는 '미입고 잔량'으로 기록되어 [발주현황/수정] 메뉴에서 부분입고 상태로 확인하실 수 있습니다.`
            : `• 전량 정상 입고 처리되었습니다.`)
      );

      await Promise.all([loadInboundPending(), loadConfirmedPo()]);
    } catch (err: any) {
      if (completedBatches > 0) {
        await Promise.all([loadInboundPending(), loadConfirmedPo()]);
      }
      alert('입고 처리 중 오류: ' + (err?.message || err));
    } finally {
      setIsReceivingSaving(false);
    }
  };

  return (
    <div className="flex flex-col h-full w-full bg-slate-100/80 text-slate-800 p-2 sm:p-3 overflow-hidden gap-2 select-none font-sans">
      {/* ── 1. 상단 커맨드 헤더 (미니멀 화이트/슬레이트 톤) ── */}
      <div className="bg-white text-slate-900 rounded-2xl border border-slate-200 px-3.5 py-2 shadow-2xs shrink-0 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-[16px] font-black text-slate-900 tracking-tight whitespace-nowrap">
            자재발주
          </h1>

          {/* 메인 모드 탭 (간편 발주 / 브리핑 / 전체 시트 / 입고검수) */}
          <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200 text-[13px]">
            <button
              type="button"
              onClick={() => {
                setMainMode('order');
                setOrderViewMode('easy');
              }}
              className={`flex items-center gap-1.5 px-3 py-1 rounded-lg font-black transition cursor-pointer whitespace-nowrap ${
                mainMode === 'order' && orderViewMode === 'easy'
                  ? 'bg-blue-700 text-white shadow-2xs'
                  : 'text-blue-700 hover:text-blue-900 hover:bg-white'
              }`}
              title="처음 보는 분도 마감시간순으로 체크만 하면 되는 간편 발주 화면"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>간편 발주</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setMainMode('order');
                setOrderViewMode('briefing');
              }}
              className={`flex items-center gap-1.5 px-3 py-1 rounded-lg font-black transition cursor-pointer whitespace-nowrap ${
                mainMode === 'order' && orderViewMode === 'briefing'
                  ? 'bg-slate-900 text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-white'
              }`}
            >
              <Zap className="w-3.5 h-3.5" />
              <span>예상발주 브리핑</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setMainMode('order');
                setOrderViewMode('sheet');
                setShowOnlyStaged(false);
              }}
              className={`flex items-center gap-1.5 px-3 py-1 rounded-lg font-black transition cursor-pointer whitespace-nowrap ${
                mainMode === 'order' && orderViewMode === 'sheet' && !showOnlyStaged
                  ? 'bg-slate-900 text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-white'
              }`}
            >
              <Package className="w-3.5 h-3.5" />
              <span>① 전체 발주시트</span>
              <span
                className={`text-[11px] font-mono px-1.5 py-0.2 rounded-full font-bold ${
                  mainMode === 'order' && orderViewMode === 'sheet' && !showOnlyStaged
                    ? 'bg-white/20 text-white'
                    : 'bg-slate-200 text-slate-700'
                }`}
              >
                {showOnlyStaged ? baseDayRows.length : dayRows.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setMainMode('order');
                setOrderViewMode('sheet');
                setShowOnlyStaged(true);
              }}
              className={`flex items-center gap-1.5 px-3 py-1 rounded-lg font-black transition cursor-pointer whitespace-nowrap ${
                mainMode === 'order' && orderViewMode === 'sheet' && showOnlyStaged
                  ? 'bg-blue-600 text-white shadow-2xs'
                  : currentDayStagedRowCount > 0
                  ? 'text-blue-700 hover:text-blue-900 hover:bg-white'
                  : 'text-slate-500 hover:text-slate-800 hover:bg-white'
              }`}
              title="각 품목 맨 앞 체크박스를 선택한 품목만 모아서 봅니다"
            >
              <CheckSquare className="w-3.5 h-3.5" />
              <span>체크한 품목</span>
              <span
                className={`text-[11px] font-mono px-1.5 py-0.2 rounded-full font-bold ${
                  mainMode === 'order' && orderViewMode === 'sheet' && showOnlyStaged
                    ? 'bg-white/20 text-white'
                    : currentDayStagedRowCount > 0
                    ? 'bg-blue-100 text-blue-800'
                    : 'bg-slate-200 text-slate-600'
                }`}
              >
                {currentDayStagedRowCount}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setMainMode('inbound')}
              className={`flex items-center gap-1.5 px-3 py-1 rounded-lg font-black transition cursor-pointer whitespace-nowrap ${
                mainMode === 'inbound'
                  ? 'bg-slate-900 text-white shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-white'
              }`}
            >
              <Truck className="w-3.5 h-3.5" />
              <span>② 입고 검수</span>
              <span
                className={`text-[11px] font-mono px-1.5 py-0.2 rounded-full font-bold ${
                  mainMode === 'inbound' ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-700'
                }`}
              >
                {inboundItems.length}
              </span>
            </button>
          </div>

          {confirmedPoList.length > 0 ? (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11.5px] font-bold bg-slate-100 text-slate-700 border border-slate-200 whitespace-nowrap">
              <CheckCircle2 className="w-3.5 h-3.5 text-slate-600" />
              {DAY_CHARS[dayIdx]}요일 확정 {confirmedPoList.length}건 ({poRangeSummary})
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11.5px] font-bold bg-amber-50 text-amber-800 border border-amber-200 whitespace-nowrap">
              <Clock className="w-3.5 h-3.5 text-amber-600" />
              {DAY_CHARS[dayIdx]}요일 미확정
            </span>
          )}
        </div>

        {/* 우측 상단 액션: Primary CTA + 바구니 + 통합 유틸리티 그룹 */}
        <div className="flex flex-wrap items-center gap-2 whitespace-nowrap">
          {mainMode === 'order' ? (
            <>
              <button
                type="button"
                onClick={handleSaveDay}
                disabled={isSaving || (stagedTotals.count === 0 && dayTotals.boxes <= 0)}
                className={`inline-flex items-center gap-1.5 h-8.5 px-3.5 rounded-xl text-[13px] font-bold shadow-2xs transition cursor-pointer whitespace-nowrap ${
                  stagedTotals.count > 0 || dayTotals.boxes > 0
                    ? 'bg-blue-600 hover:bg-blue-700 text-white active:scale-98'
                    : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                }`}
                title={
                  stagedTotals.count > 0
                    ? '발주 바구니에 담아둔 모든 품목을 납품일·거래처별 ERP 정식 발주서(PO)로 일괄 생성합니다.'
                    : dayTotals.boxes > 0
                    ? '담긴 품목이 없으면 확인 후 현재 요일 추천 품목을 일괄 발주 생성합니다.'
                    : confirmedPoList.length > 0
                    ? `${DAY_CHARS[dayIdx]}요일 추천 발주가 모두 확정 완료되었습니다.`
                    : '발주할 수량이 없습니다.'
                }
              >
                {stagedTotals.count === 0 && dayTotals.boxes <= 0 && confirmedPoList.length > 0 ? (
                  <CheckCircle2 className="w-4 h-4 stroke-[2.2] text-emerald-500" />
                ) : (
                  <Save className="w-4 h-4 stroke-[2.2]" />
                )}
                <span>
                  {isSaving
                    ? '확정 저장 중...'
                    : stagedTotals.count > 0
                    ? `담은 발주 ${stagedTotals.count}건 (${stagedTotals.boxes.toLocaleString()}b) 확정`
                    : dayTotals.boxes > 0
                    ? `${DAY_CHARS[dayIdx]}요일 발주 확정`
                    : confirmedPoList.length > 0
                    ? `${DAY_CHARS[dayIdx]}요일 발주 완료`
                    : `${DAY_CHARS[dayIdx]}요일 발주 0건`}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setShowBasketModal(true)}
                className={`inline-flex items-center gap-1.5 h-8.5 px-3 rounded-xl border text-[12.5px] font-bold transition cursor-pointer whitespace-nowrap ${
                  stagedTotals.count > 0
                    ? 'bg-slate-900 hover:bg-slate-800 border-slate-900 text-white shadow-2xs'
                    : 'bg-white hover:bg-slate-50 border-slate-200 text-slate-700'
                }`}
                title="검색·거래처·요일별로 담아둔 발주 목록을 한눈에 확인하고 수량을 최종 검토합니다."
              >
                <ShoppingCart className="w-3.5 h-3.5" />
                <span>바구니</span>
                <span
                  className={`px-1.5 py-[1px] rounded-full text-[11px] font-mono font-bold ${
                    stagedTotals.count > 0 ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {stagedTotals.count}
                </span>
              </button>

              {/* 통합 보조 유틸리티 바 (쇼트 점검 | 검토표 PDF | 도구) */}
              <div className="inline-flex items-center rounded-xl border border-slate-200 bg-slate-50/70 p-0.5 gap-0.5">
                <button
                  type="button"
                  onClick={() => setShowShortageScanModal(true)}
                  className="inline-flex items-center gap-1.5 h-7.5 px-2.5 rounded-lg text-[12.5px] font-semibold text-slate-700 hover:bg-white hover:text-slate-900 hover:shadow-2xs transition cursor-pointer whitespace-nowrap"
                  title="오후 입고 기준으로 향후 10일간 쇼트 위험이 있는 품목을 일괄 점검합니다."
                >
                  <ShieldAlert
                    className={`w-3.5 h-3.5 ${
                      shortageScanData.entries.length > 0 ? 'text-rose-500' : 'text-slate-500'
                    }`}
                  />
                  <span>쇼트 점검</span>
                  {shortageScanData.entries.length > 0 && (
                    <span className="px-1.5 py-[0.5px] rounded-full bg-rose-500 text-white text-[10.5px] font-mono font-bold">
                      {shortageScanData.entries.length}
                    </span>
                  )}
                </button>

                <span className="h-4 w-px bg-slate-200" />

                <div className="relative" ref={printMenuRef}>
                  <button
                    type="button"
                    onClick={() => setShowPrintMenu((v) => !v)}
                    className={`inline-flex items-center gap-1 h-7.5 px-2.5 rounded-lg text-[12.5px] font-semibold transition cursor-pointer whitespace-nowrap ${
                      showPrintMenu
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-700 hover:bg-white hover:text-slate-900 hover:shadow-2xs'
                    }`}
                    title="마감시간 체크리스트 · 입고일별 D-1/D-2 캘린더 · 거래처 매칭표 · 결재란이 포함된 검토표를 인쇄/PDF 저장합니다."
                  >
                    <Printer className="w-3.5 h-3.5 text-slate-500" />
                    <span>검토표 PDF</span>
                    <ChevronDown className={`w-3 h-3 text-slate-400 transition-transform ${showPrintMenu ? 'rotate-180' : ''}`} />
                  </button>
                  {showPrintMenu && (
                    <div className="absolute right-0 mt-1.5 w-72 bg-white rounded-xl border border-slate-200 shadow-lg py-1.5 z-50 text-[13px]">
                      <button
                        type="button"
                        onClick={() => {
                          setShowPrintMenu(false);
                          handlePrintReviewSheet('today');
                        }}
                        className="w-full px-3 py-2 text-left hover:bg-emerald-50 cursor-pointer"
                      >
                        <div className="font-bold text-emerald-800">① 오늘 발주 결재용</div>
                        <div className="text-[11.5px] text-slate-500 leading-snug">
                          마감시간 체크리스트 · 입고일별 D-1/D-2 · 거래처 매칭표 · 긴급 결품 · 오늘 발주 품목
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setShowPrintMenu(false);
                          handlePrintReviewSheet('weekly');
                        }}
                        className="w-full px-3 py-2 text-left hover:bg-blue-50 cursor-pointer"
                      >
                        <div className="font-bold text-blue-800">② 주간 전품목 검토용</div>
                        <div className="text-[11.5px] text-slate-500 leading-snug">
                          위 내용 + 주간 발주 전품목(월~금) + 재고충분·미발주 품목 전수 점검
                        </div>
                      </button>
                      <div className="my-1 border-t border-slate-100" />
                      <button
                        type="button"
                        onClick={() => {
                          setShowPrintMenu(false);
                          handlePrintOrderReview();
                        }}
                        className="w-full px-3 py-1.5 text-left hover:bg-slate-50 text-slate-600 text-[12px] cursor-pointer"
                      >
                        (기존) 품목별 판단근거 검토표
                      </button>
                    </div>
                  )}
                </div>

                <span className="h-4 w-px bg-slate-200" />

                <button
                  type="button"
                  onClick={() => setShowBatchDispatchModal(true)}
                  className="inline-flex items-center gap-1.5 h-7.5 px-2.5 rounded-lg text-[12.5px] font-bold bg-slate-900 hover:bg-slate-800 text-white transition cursor-pointer whitespace-nowrap"
                  title="거래처별 (주)GFS 공식 발주서 이미지 복사(카톡 ⌘V) · PNG 저장 · 인쇄 · 이메일 전송"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>발주서 전송</span>
                </button>

                <div className="relative" ref={moreActionsRef}>
                  <button
                    type="button"
                    onClick={() => setShowMoreActions((v) => !v)}
                    className={`inline-flex items-center gap-1 h-7.5 px-2.5 rounded-lg text-[12.5px] font-semibold transition cursor-pointer whitespace-nowrap ${
                      showMoreActions
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-700 hover:bg-white hover:text-slate-900 hover:shadow-2xs'
                    }`}
                    title="전송·엑셀·크게보기·휴면/복구함·새로고침 등 보조 도구"
                  >
                    <span>도구</span>
                    <ChevronDown className={`w-3 h-3 text-slate-400 transition-transform ${showMoreActions ? 'rotate-180' : ''}`} />
                  </button>
                {showMoreActions && (
                  <div className="absolute right-0 mt-1.5 w-52 bg-white rounded-xl border border-slate-200 shadow-lg py-1.5 z-50 text-[13px]">
                    <button
                      type="button"
                      onClick={() => {
                        setShowMoreActions(false);
                        setShowBatchDispatchModal(true);
                      }}
                      className="w-full px-3 py-2 text-left flex items-center gap-2 hover:bg-slate-50 text-slate-800 font-bold cursor-pointer"
                    >
                      <Send className="w-3.5 h-3.5 text-slate-500" />
                      <span>발주 전송 모음</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowMoreActions(false);
                        handleExportExcel();
                      }}
                      className="w-full px-3 py-2 text-left flex items-center gap-2 hover:bg-slate-50 text-slate-700 font-semibold cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5 text-slate-500" />
                      <span>엑셀 다운로드</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowMoreActions(false);
                        setShowLargeTableModal(true);
                      }}
                      className="w-full px-3 py-2 text-left flex items-center gap-2 hover:bg-slate-50 text-slate-700 font-semibold cursor-pointer"
                    >
                      <Maximize2 className="w-3.5 h-3.5 text-slate-500" />
                      <span>표 크게 보기</span>
                    </button>
                    <div className="my-1 border-t border-slate-100" />
                    <button
                      type="button"
                      onClick={() => {
                        setShowMoreActions(false);
                        setDormantSelectedIds(new Set());
                        setShowDormantModal(true);
                      }}
                      className="w-full px-3 py-2 text-left flex items-center justify-between hover:bg-slate-50 text-slate-700 font-semibold cursor-pointer"
                    >
                      <span className="flex items-center gap-2">
                        <Clock className="w-3.5 h-3.5 text-slate-500" />
                        비수주 휴면 관리
                      </span>
                      {dormantRows.length > 0 && (
                        <span className="px-1.5 py-0.2 rounded-full bg-slate-100 text-slate-700 text-[11px] font-mono font-bold">
                          {dormantRows.length}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowMoreActions(false);
                        setShowDeletedModal(true);
                        void loadDeletedProducts();
                      }}
                      className="w-full px-3 py-2 text-left flex items-center justify-between hover:bg-slate-50 text-slate-700 font-semibold cursor-pointer"
                    >
                      <span className="flex items-center gap-2">
                        <RotateCcw className="w-3.5 h-3.5 text-slate-500" />
                        삭제 복구함
                      </span>
                      {deletedCount > 0 && (
                        <span className="px-1.5 py-0.2 rounded-full bg-slate-100 text-slate-700 text-[11px] font-mono font-bold">
                          {deletedCount}
                        </span>
                      )}
                    </button>
                    <div className="my-1 border-t border-slate-100" />
                    <button
                      type="button"
                      onClick={() => {
                        setShowMoreActions(false);
                        handleResetDay();
                      }}
                      className="w-full px-3 py-2 text-left flex items-center gap-2 hover:bg-slate-50 text-slate-600 font-semibold cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5 text-slate-400" />
                      <span>수기 수정 초기화</span>
                    </button>
                    <button
                      type="button"
                      disabled={isLoading}
                      onClick={() => {
                        setShowMoreActions(false);
                        void loadOrderSheet();
                      }}
                      className="w-full px-3 py-2 text-left flex items-center gap-2 hover:bg-slate-50 text-slate-700 font-semibold cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 text-slate-500 ${isLoading ? 'animate-spin' : ''}`} />
                      <span>새로고침</span>
                    </button>
                  </div>
                )}
              </div>
              </div>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={handleConfirmInboundReceiving}
                disabled={isReceivingSaving || filteredInboundItems.length === 0}
                className={`flex items-center gap-1.5 px-4 py-1.5 rounded-xl text-[13px] font-black shadow-2xs transition cursor-pointer whitespace-nowrap ${
                  filteredInboundItems.length > 0
                    ? 'bg-blue-700 hover:bg-blue-800 text-white active:scale-98'
                    : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                }`}
                title={
                  inboundSkipStock
                    ? `${inboundReceivingDate} 입고 이력·발주잔량만 확정합니다 (실사 반영됨 — 현재고 가산 제외).`
                    : `${inboundReceivingDate} 기준으로 실제 도착한 수량을 창고 현재고와 자재수불부에 즉시 반영합니다.`
                }
              >
                <Truck className="w-4 h-4 stroke-[2.5]" />
                <span>
                  {isReceivingSaving
                    ? '반영 중...'
                    : inboundSkipStock
                      ? `📦 ${inboundReceivingDate.slice(5)} 입고확정 (재고가산 제외)`
                      : `🚚 ${inboundReceivingDate.slice(5)} 검수완료 & 재고반영`}
                </span>
              </button>
              <button
                type="button"
                onClick={handleFillAllOrderQty}
                className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 text-xs font-bold transition cursor-pointer whitespace-nowrap"
                title="오기로 한 발주수량 그대로 전량 정상 채우기"
              >
                <Check className="w-3.5 h-3.5 text-slate-600" />
                <span>전량 정상</span>
              </button>
              <button
                type="button"
                onClick={loadInboundPending}
                disabled={isLoadingInbound}
                className="p-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 transition cursor-pointer disabled:opacity-50 whitespace-nowrap"
                title="새로고침"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 text-slate-600 ${isLoadingInbound ? 'animate-spin' : ''}`}
                />
              </button>
            </>
          )}
        </div>
      </div>

      {/* ── 2단: 주간/요일 카드 네비게이션 + 전략·수요 인사이트 ── */}
      <div className="bg-white rounded-2xl border border-slate-200/90 px-3 py-2 shadow-2xs shrink-0 flex flex-wrap items-center justify-between gap-2">
        {mainMode === 'order' ? (
          <>
            {/* 좌측: 주간 이동 + 7개 요일 세그먼트 카드 */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-0.5 bg-slate-100 p-1 rounded-xl border border-slate-200 text-xs whitespace-nowrap">
                <button
                  type="button"
                  onClick={handlePrevWeek}
                  className="p-1 hover:bg-white rounded-lg text-slate-600 hover:text-slate-900 transition cursor-pointer"
                  title="이전 주차"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <div className="flex items-center gap-1 px-2 text-[12.5px] font-black text-slate-800 whitespace-nowrap">
                  <Calendar className="w-3.5 h-3.5 text-blue-600" />
                  <span>{weekRangeText}</span>
                </div>
                <button
                  type="button"
                  onClick={handleNextWeek}
                  className="p-1 hover:bg-white rounded-lg text-slate-600 hover:text-slate-900 transition cursor-pointer"
                  title="다음 주차"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={handleJumpToCurrentWeek}
                  className="px-2 py-0.5 text-[11px] font-black rounded-lg bg-white text-blue-700 hover:bg-blue-50 border border-slate-200 transition cursor-pointer whitespace-nowrap ml-0.5"
                >
                  이번주
                </button>
              </div>

              {/* 7개 요일 탭 버튼 (깔끔한 2줄 칩) */}
              <div className="flex flex-wrap items-center gap-1">
                {DAY_CHARS.map((d, i) => {
                  const isActive = dayIdx === i;
                  const st = dayStats[i];
                  const dateStr = weekDates[i];
                  const mmdd = dateStr ? dateStr.slice(5).replace('-', '/') : '';
                      const factorInfo = WEEKDAY_DEMAND_FACTORS[i];
                      const stagedInfo = dateStr ? stagedCountByDate[dateStr] : undefined;
                      const dayConfirmedCount = dateStr ? weekPoCountByDate.get(dateStr) || 0 : 0;
                      const isDayCompleted = st.boxes === 0 && dayConfirmedCount > 0;

                      return (
                        <button
                          key={d}
                          type="button"
                          onClick={() => setDayIdx(i)}
                          title={`[${d}요일 ${dateStr}] 수요 가중치: ${factorInfo?.pctStr} (${factorInfo?.label})${
                            dayConfirmedCount > 0 ? ` · 확정전표 ${dayConfirmedCount}건` : ''
                          }`}
                          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-[12.5px] transition cursor-pointer border whitespace-nowrap ${
                            isActive
                              ? 'bg-slate-900 text-white border-slate-900 shadow-2xs font-black'
                              : 'bg-slate-50/80 hover:bg-slate-100 text-slate-700 border-slate-200 font-bold'
                          }`}
                        >
                          <span className="font-black">{d}</span>
                          <span className={`text-[11px] font-medium ${isActive ? 'text-slate-300' : 'text-slate-400'}`}>
                            {mmdd}
                          </span>
                          <span
                            className={`text-[11px] font-mono px-1.5 py-0.2 rounded-md font-bold ${
                              isActive
                                ? 'bg-white/20 text-white'
                                : isDayCompleted
                                ? 'bg-slate-200 text-slate-700 font-sans'
                                : st.boxes > 0
                                ? 'bg-slate-200/80 text-slate-800'
                                : 'bg-slate-100 text-slate-400'
                            }`}
                          >
                            {isDayCompleted ? '✓ 완료' : st.boxes > 0 ? `${st.boxes}b` : '0'}
                          </span>
                      {stagedInfo && stagedInfo.count > 0 && (
                        <span
                          className={`text-[10px] font-mono px-1.5 py-0.2 rounded-full font-bold ${
                            isActive ? 'bg-white text-slate-900' : 'bg-slate-800 text-white'
                          }`}
                          title={`${d}요일 바구니 담김: ${stagedInfo.count}품목 (${stagedInfo.boxes}박스)`}
                        >
                          담{stagedInfo.count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 우측: 수요 가중치 인사이트 칩 + 3-tier 전략 스위치 */}
            <div className="flex flex-wrap items-center gap-2 whitespace-nowrap">
              {WEEKDAY_DEMAND_FACTORS[dayIdx] && (() => {
                const tip = getGfsWeekdayOrderingTip(dayIdx);
                const chipTone =
                  tip.tone === 'amber'
                    ? 'bg-amber-50 border-amber-200 text-amber-900'
                    : tip.tone === 'indigo'
                    ? 'bg-indigo-50 border-indigo-200 text-indigo-900'
                    : 'bg-slate-50 border-slate-200 text-slate-700';
                return (
                  <div
                    className={`hidden xl:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-[12.5px] font-bold ${chipTone}`}
                    title={`${tip.badge}: ${tip.text}${liveBomMeta.basisNote ? `\n• 적용 생산량: ${liveBomMeta.basisNote}` : ''}`}
                  >
                    <Sparkles className="w-3.5 h-3.5 shrink-0 opacity-75" />
                    <span>{DAY_CHARS[dayIdx]} 평균</span>
                    <span className="font-mono font-black">{WEEKDAY_DEMAND_FACTORS[dayIdx].pctStr}</span>
                    <span className="text-[11.5px] opacity-85">
                      · {liveBomMeta.basisNote || tip.badge}
                    </span>
                  </div>
                );
              })()}

              <div className="flex flex-wrap items-center gap-1.5">
                <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200 whitespace-nowrap">
                  <span className="text-[11.5px] font-black text-slate-600 px-1.5 flex items-center gap-1">
                    <SlidersHorizontal className="w-3 h-3 text-slate-500" />
                    전략
                  </span>
                  {(
                    [
                      {
                        mode: 'tight' as const,
                        label: '타이트',
                        activeClass: 'bg-slate-900 text-white shadow-2xs',
                        subActiveClass: 'text-slate-300',
                        title: `타이트 모드 (${DAY_CHARS[dayIdx]}요일 자동기준: ${strategyPreview.tight.boxes.toLocaleString()}b / ₩${strategyPreview.tight.amt.toLocaleString()})`,
                        info: strategyPreview.tight,
                      },
                      {
                        mode: 'standard' as const,
                        label: '표준',
                        activeClass: 'bg-slate-900 text-white shadow-2xs',
                        subActiveClass: 'text-slate-300',
                        title: `표준 모드 (${DAY_CHARS[dayIdx]}요일 자동기준: ${strategyPreview.standard.boxes.toLocaleString()}b / ₩${strategyPreview.standard.amt.toLocaleString()})`,
                        info: strategyPreview.standard,
                      },
                      {
                        mode: 'safety' as const,
                        label: '안전',
                        activeClass: 'bg-slate-900 text-white shadow-2xs',
                        subActiveClass: 'text-slate-300',
                        title: `보수적 안전 모드 (${DAY_CHARS[dayIdx]}요일 자동기준: ${strategyPreview.safety.boxes.toLocaleString()}b / ₩${strategyPreview.safety.amt.toLocaleString()})`,
                        info: strategyPreview.safety,
                      },
                    ] as const
                  ).map((item) => {
                    const active = strategyMode === item.mode;
                    return (
                      <button
                        key={item.mode}
                        type="button"
                        onClick={() => handleSelectStrategyMode(item.mode)}
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg text-xs font-black transition cursor-pointer ${
                          active ? item.activeClass : 'text-slate-600 hover:text-slate-900 hover:bg-white'
                        }`}
                        title={item.title}
                      >
                        <span>{item.label}</span>
                        <span
                          className={`text-[10.5px] font-mono font-bold ${
                            active ? item.subActiveClass : 'text-slate-400'
                          }`}
                        >
                          {formatCompactWon(item.info.amt)}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* 창고별 실측 차등 버퍼 상태 칩 */}
                <span
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-xl border text-[11px] font-bold whitespace-nowrap ${
                    strategyMode === 'tight'
                      ? 'bg-slate-100 text-slate-500 border-slate-200'
                      : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  }`}
                  title={
                    strategyMode === 'tight'
                      ? '타이트 모드에서는 실측 감모·로스 버퍼가 적용되지 않습니다 (0%).'
                      : '실측 7일 누적 소진량 대비 창고별 차등 버퍼 자동 반영 중 · 냉동 +20% / 냉장1 +10% / 냉장2 +7% / 상온 +10% / 부자재 +10%'
                  }
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      strategyMode === 'tight' ? 'bg-slate-400' : 'bg-emerald-500'
                    }`}
                  />
                  <span>{strategyMode === 'tight' ? '버퍼 OFF' : '버퍼 +7~20%'}</span>
                </span>

                {dayTotals.manualOverrideCount > 0 ? (
                  <button
                    type="button"
                    onClick={handleResetDay}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 text-[11px] font-black transition cursor-pointer"
                    title="수량 직접 수정(+/-)이 걸린 품목은 전략 변경 시에도 고정됩니다. 클릭 시 해제하고 현재 전략 수량으로 돌아갑니다."
                  >
                    <span>고정 {dayTotals.manualOverrideCount}건 · 해제</span>
                  </button>
                ) : confirmedPoList.length > 0 &&
                  strategyPreview.tight.boxes === 0 &&
                  strategyPreview.standard.boxes === 0 &&
                  strategyPreview.safety.boxes === 0 ? (
                  <span
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-bold"
                    title="오늘 요일은 이미 발주 확정되어 모든 전략이 ₩0입니다. 위 요일 탭에서 미확정 요일(금·토)을 선택하면 전략별 차이를 비교할 수 있습니다."
                  >
                    당일확정 완료 · 금/토 탭 비교
                  </span>
                ) : confirmedPoList.length > 0 &&
                  strategyPreview.tight.boxes === 0 &&
                  strategyPreview.standard.boxes === 0 &&
                  strategyPreview.safety.boxes > 0 ? (
                  <span
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-bold"
                    title={`타이트·표준 발주는 이미 확정 완료되었고, 안전 모드 선택 시 추가 가능 ${strategyPreview.safety.count}건이 있습니다. 미확정 요일(금·토) 탭에서도 전략별 차이를 비교할 수 있습니다.`}
                  >
                    표준 확정완료 · 안전 +{strategyPreview.safety.count}건
                  </span>
                ) : null}
              </div>
            </div>
          </>
        ) : (
          /* 입고 검수 모드 서브 바 */
          <>
            <div className="flex flex-wrap items-center gap-3 whitespace-nowrap">
              {/* 입고처리 일자 선택 (오늘/어제 빠른 버튼 + 날짜 선택기) */}
              <div className="flex items-center gap-1.5">
                <span className="text-xs sm:text-[13px] font-black text-slate-700 whitespace-nowrap">
                  입고처리 일자:
                </span>
                <div className="flex items-center gap-0.5 bg-slate-100 p-0.5 rounded-lg border border-slate-200 text-xs font-bold">
                  <button
                    type="button"
                    onClick={() => setInboundReceivingDate(addDaysYmd(kstToday(), -1))}
                    className={`px-2 py-0.5 rounded transition cursor-pointer ${
                      inboundReceivingDate === addDaysYmd(kstToday(), -1)
                        ? 'bg-amber-500 text-white font-black shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-white/70'
                    }`}
                    title="어제 날짜로 소급 입고 처리"
                  >
                    어제
                  </button>
                  <button
                    type="button"
                    onClick={() => setInboundReceivingDate(kstToday())}
                    className={`px-2 py-0.5 rounded transition cursor-pointer ${
                      inboundReceivingDate === kstToday()
                        ? 'bg-emerald-600 text-white font-black shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-white/70'
                    }`}
                    title="오늘 날짜로 당일 입고 처리"
                  >
                    오늘
                  </button>
                </div>
                <input
                  type="date"
                  value={inboundReceivingDate}
                  onChange={(e) => {
                    if (e.target.value) setInboundReceivingDate(e.target.value);
                  }}
                  className={`border rounded-lg px-2 py-0.5 text-xs font-mono font-bold focus:outline-none focus:ring-1 ${
                    inboundReceivingDate !== kstToday()
                      ? 'bg-amber-50 border-amber-400 text-amber-900 focus:ring-amber-500'
                      : 'bg-slate-50 border-slate-300 text-slate-800 focus:ring-emerald-500'
                  }`}
                />
                <span
                  className={`px-1.5 py-0.5 rounded text-[11px] font-black border ${
                    inboundReceivingDate !== kstToday()
                      ? 'bg-amber-100 text-amber-800 border-amber-300'
                      : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  }`}
                >
                  {getWeekdayCharYmd(inboundReceivingDate) || '-'}요일
                  {inboundReceivingDate !== kstToday() ? ' · 지정일' : ' · 당일'}
                </span>
              </div>

              <span className="text-slate-300 hidden sm:inline">|</span>

              {/* 실재고 가산 제외 옵션 (실사 재고조사표 반영 직후 중복 가산 방지) */}
              <label
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-bold cursor-pointer select-none transition ${
                  inboundSkipStock
                    ? 'bg-indigo-50 border-indigo-400 text-indigo-900'
                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
                title="체크 시 현재고(Inventory)에는 더하지 않고 입고 이력과 발주잔량(입고완료)만 확정합니다. 재고조사표 실사를 이미 업로드한 뒤 지난 입고를 마감할 때 사용하세요."
              >
                <input
                  type="checkbox"
                  checked={inboundSkipStock}
                  onChange={(e) => setInboundSkipStock(e.target.checked)}
                  className="w-3.5 h-3.5 rounded accent-indigo-600 cursor-pointer"
                />
                <span>실재고 가산 제외 (이미 실사 반영됨)</span>
              </label>

              <span className="text-slate-300 hidden sm:inline">|</span>

              <div className="flex items-center gap-2 whitespace-nowrap">
                <span className="text-xs sm:text-[13px] font-black text-slate-700 whitespace-nowrap">검수 상태:</span>
                <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded-lg border border-slate-200 text-xs font-bold whitespace-nowrap">
                  {[
                    { id: '전체', label: '전체 보기' },
                    { id: '미납', label: '⚠️ 미납/결품만' },
                    { id: '정상', label: '✅ 정상입고만' },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setInboundStatusFilter(tab.id)}
                      className={`px-3 py-1 rounded text-xs transition cursor-pointer whitespace-nowrap ${
                        inboundStatusFilter === tab.id
                          ? 'bg-blue-600 text-white font-black shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900 hover:bg-white/60 font-bold'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 whitespace-nowrap">
              <button
                type="button"
                onClick={() => handleNavigate('inv-mat-ledger')}
                className="flex items-center gap-1.5 px-3 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-700 text-xs sm:text-[13px] font-black transition cursor-pointer whitespace-nowrap"
                title="자재수불부 화면으로 이동하여 입출고 통장 내역 확인"
              >
                <span>자재수불부(입출고 통장) 확인</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </button>
            </div>
          </>
        )}
      </div>

      {/* ── 3단: 미니멀 검색 · 핵심 KPI · 접이식 상세필터/분할입고 바 ── */}
      <div className="bg-white rounded-2xl border border-slate-200/90 px-3 py-2 shadow-2xs shrink-0 flex flex-col gap-2 text-xs">
        {mainMode === 'order' ? (
          <>
            {(() => {
              const activeAdvFilterCount =
                (warehouseFilter !== '전체' ? 1 : 0) +
                (supplierFilter !== '전체' ? 1 : 0) +
                (patternFilter !== '전체' ? 1 : 0) +
                (cutoffSlotFilter !== 'all' ? 1 : 0) +
                (showDormant ? 1 : 0) +
                (sortMode !== 'default' ? 1 : 0);

              return (
                <>
                  {/* 메인 1줄 커맨드 바: 검색 + 핵심 숫자 + 원클릭 알림 + 분할/상세필터 토글 */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
                      {/* 검색창 */}
                      <div className="relative flex items-center w-full sm:w-[230px] shrink-0">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
                        <input
                          type="text"
                          placeholder="품명 · 거래처 검색..."
                          value={keyword}
                          onChange={(e) => setKeyword(e.target.value)}
                          className="w-full pl-8 pr-7 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-[12.5px] font-medium text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/25 focus:border-blue-500 focus:bg-white transition-colors"
                        />
                        {keyword && (
                          <button
                            type="button"
                            onClick={() => setKeyword('')}
                            title="검색어 지우기"
                            aria-label="검색어 지우기"
                            className="absolute right-2 text-slate-400 hover:text-slate-600 cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      {/* 슬림 핵심 KPI 요약 (1개 통합 칩 · 체크 항목이 있으면 클릭 시 체크한 품목만 토글) */}
                      <button
                        type="button"
                        onClick={() => {
                          if (currentDayStagedRowCount > 0 || showOnlyStaged) {
                            setShowOnlyStaged((prev) => !prev);
                          }
                        }}
                        className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border whitespace-nowrap transition ${
                          currentDayStaged.count > 0
                            ? 'bg-blue-600 hover:bg-blue-700 text-white border-blue-700 cursor-pointer'
                            : 'bg-slate-50 text-slate-800 border-slate-200 cursor-default'
                        }`}
                        title={
                          currentDayStaged.count > 0
                            ? showOnlyStaged
                              ? `체크한 품목만 보기 중 — 클릭하여 전체 보기`
                              : `선택(담김) ${currentDayStagedRowCount}품목 합계 — 클릭하여 체크한 품목만 보기`
                            : `당일 예상 발주 합계 · 평균 재고유지 ${dayTotals.avgRunway.toFixed(1)}일`
                        }
                      >
                        <span className={`font-mono font-black text-[13px] ${currentDayStaged.count > 0 ? 'text-white' : 'text-slate-900'}`}>
                          {currentDayStaged.count > 0
                            ? `₩${Math.round(currentDayStaged.amt).toLocaleString()}`
                            : formatCompactWon(totalConfirmedPoAmount + dayTotals.amt)}
                        </span>
                        <span className={`text-[11px] ${currentDayStaged.count > 0 ? 'text-blue-200' : 'text-slate-300'}`}>|</span>
                        <span className="font-mono font-bold text-[12.5px]">
                          {currentDayStaged.count > 0
                            ? `${currentDayStaged.boxes.toLocaleString()}b (${currentDayStagedRowCount}건)`
                            : `${dayTotals.boxes.toLocaleString()}b (${dayRows.length}건)`}
                        </span>
                        <span className={`hidden xl:inline text-[11px] ${currentDayStaged.count > 0 ? 'text-blue-100' : 'text-slate-500'}`}>
                          · 유지 {dayTotals.avgRunway.toFixed(1)}일
                        </span>
                      </button>

                      {/* 긴급/미달 알림 칩 (필요 시에만 강조) */}
                      {dayTotals.criticalCount > 0 && (
                        <button
                          type="button"
                          onClick={() => setUrgencyFilter((prev) => (prev === 'critical' ? 'all' : 'critical'))}
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-[12px] font-black transition cursor-pointer whitespace-nowrap ${
                            urgencyFilter === 'critical'
                              ? 'bg-rose-600 text-white border-rose-700'
                              : 'bg-rose-50 hover:bg-rose-100 text-rose-700 border-rose-200'
                          }`}
                          title="결품초임박 품목만 보기"
                        >
                          <span>임박</span>
                          <span className="font-mono">{dayTotals.criticalCount}</span>
                        </button>
                      )}
                      {dayTotals.warningCount > 0 && (
                        <button
                          type="button"
                          onClick={() => setUrgencyFilter((prev) => (prev === 'warning' ? 'all' : 'warning'))}
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-[12px] font-bold transition cursor-pointer whitespace-nowrap ${
                            urgencyFilter === 'warning'
                              ? 'bg-amber-600 text-white border-amber-700'
                              : 'bg-amber-50/70 hover:bg-amber-100 text-amber-800 border-amber-200'
                          }`}
                          title="안전재고 미달 품목만 보기"
                        >
                          <span>미달</span>
                          <span className="font-mono">{dayTotals.warningCount}</span>
                        </button>
                      )}
                      {offScheduleUrgentItems.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setShowOnlyUrgentUnallocated((prev) => !prev)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-[12px] font-bold cursor-pointer transition whitespace-nowrap ${
                            showOnlyUrgentUnallocated
                              ? 'bg-rose-600 text-white border-rose-700'
                              : 'bg-white text-rose-700 border-rose-200 hover:bg-rose-50'
                          }`}
                          title="오늘 납품 요일이 아닌 품목 중 재고 1.5일 미만 부족 품목"
                        >
                          <span>타요일 긴급 {offScheduleUrgentItems.length}</span>
                        </button>
                      )}
                      {(shortageScanData.entries.length > 0 || showOnlySimShortage) && (
                        <button
                          type="button"
                          onClick={() => setShowOnlySimShortage((prev) => !prev)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-[12px] font-black cursor-pointer transition whitespace-nowrap ${
                            showOnlySimShortage
                              ? 'bg-rose-600 text-white border-rose-700'
                              : 'bg-rose-50/80 hover:bg-rose-100 text-rose-700 border-rose-200'
                          }`}
                          title="10일 재고 시뮬레이션에서 쇼트 위험이 감지된 품목만 필터링"
                        >
                          <span>시뮬 쇼트</span>
                          <span className="font-mono">{shortageScanData.entries.length}</span>
                        </button>
                      )}
                      {(changeoverSummary.totalCount > 0 || showOnlyChangeover) && (
                        <button
                          type="button"
                          onClick={() => setShowOnlyChangeover((prev) => !prev)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-[12px] font-black cursor-pointer transition whitespace-nowrap ${
                            showOnlyChangeover
                              ? 'bg-amber-600 text-white border-amber-700'
                              : changeoverSummary.exclusiveCount > 0
                              ? 'bg-amber-50 hover:bg-amber-100 text-amber-900 border-amber-300'
                              : 'bg-sky-50 hover:bg-sky-100 text-sky-800 border-sky-200'
                          }`}
                          title={`종료/리뉴얼 예정 메뉴 BOM 영향 품목 (${changeoverSummary.earliestCutoff || '예정'} 기준: 전용 ${changeoverSummary.exclusiveCount} · 리뉴얼미확인 ${changeoverSummary.pendingCount} · 공용하락 ${changeoverSummary.sharedDropCount})`}
                        >
                          <span>단종·리뉴얼</span>
                          <span className="font-mono">{changeoverSummary.totalCount}</span>
                        </button>
                      )}
                      <div
                        className="inline-flex items-center rounded-xl border border-slate-200 bg-slate-100/80 p-0.5 text-[11.5px] font-semibold"
                        title="품목 아래 10일 재고 시뮬레이션 바 표시 방식"
                      >
                        {(
                          [
                            { id: 'all', label: '시뮬 전체' },
                            { id: 'risk', label: '위험만' },
                            { id: 'off', label: '접기' },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setSimStripMode(opt.id)}
                            className={`px-2 py-1 rounded-[9px] transition cursor-pointer whitespace-nowrap ${
                              simStripMode === opt.id
                                ? 'bg-white text-slate-900 shadow-2xs font-bold'
                                : 'text-slate-500 hover:text-slate-800'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                      {(urgencyFilter !== 'all' || showOnlySimShortage || showOnlyChangeover || showOnlyStaged) && (
                        <button
                          type="button"
                          onClick={() => {
                            setUrgencyFilter('all');
                            setShowOnlySimShortage(false);
                            setShowOnlyChangeover(false);
                            setShowOnlyStaged(false);
                          }}
                          className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 text-[11.5px] font-bold cursor-pointer"
                        >
                          해제
                        </button>
                      )}
                    </div>

                    {/* 우측: 오늘발주만 + 분할입고 드로어 토글 + 상세필터 토글 + 발행전표 */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setSubMatVisibility((prev) =>
                            prev === 'auto'
                              ? inSubMatWindow
                                ? 'hide'
                                : 'show'
                              : prev === 'show'
                              ? 'hide'
                              : 'auto'
                          )
                        }
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[12px] font-bold transition cursor-pointer border whitespace-nowrap ${
                          effectiveShowSubMaterials
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                            : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'
                        }`}
                        title={
                          inSubMatWindow
                            ? '부자재 정규 발주 기간(일요일 18시~수요일)입니다. 클릭하여 부자재를 숨기거나 자동 모드로 복귀할 수 있습니다.'
                            : '부자재는 화·일요일 재고조사 기준 일요일 18시~수요일에만 기본 노출됩니다. 클릭하여 전체 부자재를 즉시 표시해 수동 발주할 수 있습니다. (결품초임박·기발주·검색은 항상 표시)'
                        }
                      >
                        <span>
                          {effectiveShowSubMaterials
                            ? subMatVisibility === 'show'
                              ? '부자재 수동표시'
                              : '부자재 노출중'
                            : `부자재 숨김${hiddenSubMatCount > 0 ? ` (${hiddenSubMatCount})` : ''}`}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setShowOnlySurveyCanonical((prev) => !prev)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[12px] font-bold transition cursor-pointer border whitespace-nowrap ${
                          showOnlySurveyCanonical
                            ? 'bg-blue-700 text-white border-blue-700'
                            : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-300'
                        }`}
                        title="최신 일일 재고조사표 정본에 포함된 품목만 기본 표시합니다 (검색·기발주·당일발주는 항상 표시)"
                      >
                        <span>{showOnlySurveyCanonical ? '조사표 정본' : '조사표+기타'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setShowOnlyUrgentUnallocated(false);
                          setShowOnlyOrderable((prev) => !prev);
                        }}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[12px] font-bold transition cursor-pointer border whitespace-nowrap ${
                          showOnlyOrderable && !showOnlyUrgentUnallocated
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-300'
                        }`}
                        title="선택한 요일에 발주를 넣을 수 있는 품목 전체를 발주시트 순서대로 표시합니다 (클릭 시 전체품목 보기)"
                      >
                        <span>{showOnlyOrderable && !showOnlyUrgentUnallocated ? '금일 발주가능' : '전체품목'}</span>
                      </button>

                      {/* 분할·평준화 입고 컴팩트 토글 칩 */}
                      <button
                        type="button"
                        onClick={() => setShowSplitDrawer((v) => !v)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[12px] font-bold transition cursor-pointer border whitespace-nowrap ${
                          showSplitDrawer
                            ? 'bg-indigo-600 text-white border-indigo-700 shadow-2xs'
                            : splitConfig.enabled
                            ? 'bg-indigo-50/80 hover:bg-indigo-100 text-indigo-800 border-indigo-200'
                            : 'bg-white hover:bg-slate-50 text-slate-600 border-slate-300'
                        }`}
                        title="창고·냉장고 포화 방지 분할입고 현황 및 일일 수용 한도 설정 열기"
                      >
                        <Layers className="w-3.5 h-3.5" />
                        <span>분할입고 {splitConfig.enabled ? 'ON' : 'OFF'}</span>
                        {splitConfig.enabled && splitPlanResult.splitItemCount > 0 && (
                          <span
                            className={`px-1.5 py-0.2 rounded-full text-[11px] font-mono font-black ${
                              showSplitDrawer ? 'bg-white/20 text-white' : 'bg-indigo-600 text-white'
                            }`}
                          >
                            {splitPlanResult.splitItemCount}
                          </span>
                        )}
                        <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showSplitDrawer ? 'rotate-180' : ''}`} />
                      </button>

                      {/* 거래처 권장 물량·차량 한도 설정 (비차단) */}
                      <button
                        type="button"
                        onClick={() => setShowMoqModal(true)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[12px] font-bold transition cursor-pointer border whitespace-nowrap bg-white hover:bg-slate-50 text-slate-600 border-slate-300"
                        title="거래처별 최소 권장 박스·금액·차량 한도 설정 (발주 차단 없음)"
                      >
                        <Truck className="w-3.5 h-3.5" />
                        <span>물량 기준</span>
                        {Object.keys(supplierMoqConfig.rules || {}).length > 0 && (
                          <span className="px-1.5 py-0.2 rounded-full bg-slate-100 text-slate-700 text-[10.5px] font-mono font-bold">
                            {Object.keys(supplierMoqConfig.rules || {}).length}
                          </span>
                        )}
                      </button>

                      {/* 상세 필터 토글 */}
                      <button
                        type="button"
                        onClick={() => setShowAdvancedFilters((v) => !v)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[12px] font-bold transition cursor-pointer border whitespace-nowrap ${
                          showAdvancedFilters || activeAdvFilterCount > 0
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-300'
                        }`}
                        title="창고·거래처·발주요일·마감시간대·휴면·정렬 등 세부 필터 열기"
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5" />
                        <span>상세 필터</span>
                        {activeAdvFilterCount > 0 && (
                          <span className="px-1.5 py-0.2 rounded-full bg-blue-500 text-white text-[10.5px] font-mono font-black">
                            {activeAdvFilterCount}
                          </span>
                        )}
                        <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showAdvancedFilters ? 'rotate-180' : ''}`} />
                      </button>

                      {/* 발주표 창 전체화면 크게 보기 토글 */}
                      <button
                        type="button"
                        onClick={() => setShowLargeTableModal(true)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[12px] font-bold transition cursor-pointer border whitespace-nowrap bg-blue-50 hover:bg-blue-100 text-blue-700 border-blue-200"
                        title="발주내용 표를 브라우저 창 전체 크기로 크게 봅니다 (ESC로 닫기)"
                      >
                        <Maximize2 className="w-3.5 h-3.5" />
                        <span>전체화면</span>
                      </button>

                      {/* 발행 전표 목록 드로어 버튼 */}
                      {confirmedPoList.length > 0 && (
                        <div className="relative" ref={poDrawerRef}>
                          <button
                            type="button"
                            onClick={() => setShowPoDrawer((prev) => !prev)}
                            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl font-bold transition cursor-pointer border whitespace-nowrap text-[12px] ${
                              showPoDrawer
                                ? 'bg-slate-900 text-white border-slate-900'
                                : 'bg-white hover:bg-slate-50 text-slate-800 border-slate-300'
                            }`}
                            title="거래처별 발행된 발주서 전표 목록 확인"
                          >
                            <FileText className={`w-3.5 h-3.5 ${showPoDrawer ? 'text-white' : 'text-slate-600'}`} />
                            <span>{confirmedPoList.length}건 발행</span>
                            <ChevronDown
                              className={`w-3.5 h-3.5 transition-transform ${
                                showPoDrawer ? 'rotate-180 text-white' : 'text-slate-500'
                              }`}
                            />
                          </button>

                          {showPoDrawer && (
                            <div className="absolute right-0 top-full mt-2 w-80 sm:w-96 bg-white rounded-2xl shadow-xl border border-slate-200 p-3.5 z-50">
                              <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-100">
                                <div>
                                  <div className="text-[13px] font-black text-slate-800 flex items-center gap-1.5">
                                    <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block" />
                                    {currentDayDate} ({DAY_CHARS[dayIdx]}) 발행 발주서
                                  </div>
                                  <div className="text-[11px] text-slate-500 font-medium mt-0.5">
                                    총 <strong className="text-emerald-700">{confirmedPoList.length}건</strong> 전표 · 합계{' '}
                                    <strong className="text-slate-900 font-mono">
                                      ₩{Math.round(totalConfirmedPoAmount).toLocaleString()}
                                    </strong>원
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => setShowPoDrawer(false)}
                                  className="p-1 rounded-md text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition cursor-pointer"
                                >
                                  <X className="w-4 h-4" />
                                </button>
                              </div>
                              <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 pr-1">
                                {confirmedPoList.map((p) => {
                                  const seq = p.orderNo ? p.orderNo.split('-')[2] || '' : '';
                                  const supplierName = p.partnerName || p.partner?.name || '일반거래처';
                                  const itemCount = p.details?.length || 0;
                                  return (
                                    <div
                                      key={p.id}
                                      className="py-2 px-1.5 flex items-center justify-between hover:bg-slate-50 rounded-lg transition"
                                    >
                                      <div className="flex items-center gap-2">
                                        <span className="font-mono text-xs font-black px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200">
                                          #{seq}
                                        </span>
                                        <div>
                                          <div className="text-xs font-black text-slate-800">{supplierName}</div>
                                          <div className="text-[10.5px] font-mono text-slate-400">{p.orderNo}</div>
                                        </div>
                                      </div>
                                      <div className="text-right">
                                        <div className="text-xs font-black font-mono text-slate-900">
                                          ₩{Math.round(p.totalAmount || 0).toLocaleString()}
                                        </div>
                                        <div className="text-[10.5px] text-slate-400 font-medium">
                                          {itemCount}개 품목
                                        </div>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                              <div className="mt-3 pt-2.5 border-t border-slate-100">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setShowPoDrawer(false);
                                    handleNavigate('pur-order-status-edit');
                                  }}
                                  className="w-full py-2 px-3 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 font-extrabold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer border border-blue-200"
                                >
                                  <span>발주현황/수정 메뉴에서 전체 전표 열기</span>
                                  <ExternalLink className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* 단종·리뉴얼 예정 메뉴 BOM 자재 과발주 주의 배너 */}
                  {(changeoverSummary.exclusiveCount > 0 ||
                    changeoverSummary.pendingCount > 0 ||
                    changeoverSummary.sharedDropCount > 0 ||
                    showOnlyChangeover) && (
                    <div
                      className={`mt-2 px-3 py-1.5 rounded-xl border flex flex-wrap items-center justify-between gap-2 text-[12px] ${
                        changeoverSummary.exclusiveCount > 0
                          ? 'bg-rose-50/80 border-rose-200 text-rose-900'
                          : 'bg-amber-50/80 border-amber-200 text-amber-900'
                      }`}
                    >
                      <div className="flex flex-wrap items-center gap-1.5 font-bold">
                        <AlertTriangle
                          className={`w-3.5 h-3.5 shrink-0 ${
                            changeoverSummary.exclusiveCount > 0 ? 'text-rose-600' : 'text-amber-600'
                          }`}
                        />
                        <span>
                          {changeoverSummary.earliestCutoff
                            ? `${changeoverSummary.earliestCutoff.slice(5)} 단종·리뉴얼 예정 자재`
                            : '단종·리뉴얼 예정 자재'}
                        </span>
                        <span className="font-normal text-[11.5px] opacity-90">
                          전용{' '}
                          <strong className="font-mono font-black">
                            {changeoverSummary.exclusiveCount}
                          </strong>
                          건 · 리뉴얼미확인{' '}
                          <strong className="font-mono font-black">
                            {changeoverSummary.pendingCount}
                          </strong>
                          건 · 공용하락(-15%↑){' '}
                          <strong className="font-mono font-black">
                            {changeoverSummary.sharedDropCount}
                          </strong>
                          건
                          {changeoverSummary.cancelPoCount > 0 && (
                            <>
                              {' '}
                              · 기발주 취소검토{' '}
                              <strong className="font-mono font-black text-rose-700">
                                {changeoverSummary.cancelPoCount}
                              </strong>
                              건
                            </>
                          )}
                          {' '}— 전용 자재는 상한 초과 시 빨간 경고 표시됩니다.
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setShowOnlyChangeover((prev) => !prev)}
                          className={`px-2 py-0.5 rounded-lg text-[11.5px] font-black border cursor-pointer transition whitespace-nowrap ${
                            showOnlyChangeover
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-white hover:bg-slate-50 text-slate-800 border-slate-300'
                          }`}
                        >
                          {showOnlyChangeover ? '전체 품목 보기' : '영향 품목만 보기'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const mi = getMenuItemById('pur-menu-changeover');
                            if (mi) openTab(mi);
                          }}
                          className="px-2 py-0.5 rounded-lg text-[11.5px] font-bold bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 cursor-pointer transition whitespace-nowrap"
                        >
                          메뉴전환 보드
                        </button>
                      </div>
                    </div>
                  )}

                  {/* 접이식 상세 필터 트레이 (클릭 시에만 노출) */}
                  {showAdvancedFilters && (
                    <div className="pt-2 border-t border-slate-100 flex flex-col gap-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        {/* 보관창고 칩 */}
                        <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200">
                          {['전체', ...warehouseOptions].map((wh) => (
                            <button
                              key={wh}
                              type="button"
                              onClick={() => setWarehouseFilter(wh)}
                              className={`px-2.5 py-1 rounded-lg text-[12px] font-bold transition cursor-pointer whitespace-nowrap ${
                                warehouseFilter === wh
                                  ? 'bg-slate-900 text-white shadow-2xs'
                                  : 'text-slate-600 hover:text-slate-900 hover:bg-white'
                              }`}
                            >
                              {wh === '전체' ? '전체창고' : wh}
                            </button>
                          ))}
                        </div>

                        {/* 거래처 · 발주요일 · 비수주휴면 · 정렬 · 단가미등록 */}
                        <div className="flex flex-wrap items-center gap-1.5">
                          <select
                            value={supplierFilter}
                            onChange={(e) => setSupplierFilter(e.target.value)}
                            className="bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 text-[12px] font-bold text-slate-800 cursor-pointer"
                          >
                            <option value="전체">전체 거래처</option>
                            {suppliers.map((s) => (
                              <option key={s} value={s}>
                                {s}
                              </option>
                            ))}
                          </select>

                          <select
                            value={patternFilter}
                            onChange={(e) => setPatternFilter(e.target.value)}
                            className="bg-white border border-slate-300 rounded-xl px-2.5 py-1.5 text-[12px] font-bold text-slate-800 cursor-pointer"
                          >
                            {['전체', '월수금', '화목토', '화목금', '수금', '화금', '주5일', '매일', '기타'].map((pat) => (
                              <option key={pat} value={pat}>
                                {pat === '전체' ? '발주요일: 전체' : `발주: ${pat}`}
                              </option>
                            ))}
                          </select>

                          <div className="flex items-center bg-slate-100 border border-slate-200 rounded-xl p-0.5 gap-1">
                            <select
                              value={dormantDays}
                              onChange={(e) => setDormantDays(Number(e.target.value))}
                              aria-label="비수주 휴면 판정 기준 일수"
                              className="bg-transparent px-2 py-1 text-[11.5px] font-bold text-slate-700 cursor-pointer"
                            >
                              <option value={10}>비수주 10일</option>
                              <option value={14}>비수주 14일</option>
                              <option value={21}>비수주 21일</option>
                              <option value={30}>비수주 30일</option>
                            </select>
                            <button
                              type="button"
                              onClick={() => setShowDormant((prev) => !prev)}
                              className={`px-2 py-1 rounded-lg text-[11.5px] font-bold transition cursor-pointer ${
                                showDormant
                                  ? 'bg-slate-900 text-white'
                                  : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'
                              }`}
                            >
                              {showDormant ? `휴면 포함 (${dormantRows.length})` : `휴면 제외 (${dormantRows.length})`}
                            </button>
                          </div>

                          <button
                            type="button"
                            onClick={() =>
                              setSortMode((prev) =>
                                prev === 'default' ? 'urgency' : prev === 'urgency' ? 'cutoff' : 'default'
                              )
                            }
                            className={`px-2.5 py-1.5 rounded-xl text-[12px] font-bold transition cursor-pointer border ${
                              sortMode === 'cutoff'
                                ? 'bg-slate-900 text-white border-slate-900'
                                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                            }`}
                          >
                            {sortMode === 'default' ? '발주시트순' : sortMode === 'urgency' ? '긴급순' : '마감시각순'}
                          </button>

                          {dayTotals.zeroPriceCount > 0 && (
                            <button
                              type="button"
                              onClick={() => setUrgencyFilter((prev) => (prev === 'zeroPrice' ? 'all' : 'zeroPrice'))}
                              className={`px-2.5 py-1.5 rounded-xl border text-[12px] font-bold cursor-pointer ${
                                urgencyFilter === 'zeroPrice'
                                  ? 'bg-slate-900 text-white border-slate-900'
                                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                              }`}
                            >
                              단가미등록 {dayTotals.zeroPriceCount}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </>
              );
            })()}
          </>
        ) : (
          /* 입고 검수 KPI & 필터 바 */
          <>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200">
                <span className="text-[11px] font-bold text-emerald-800">입고예정:</span>
                <span className="font-mono font-black text-emerald-900">
                  ₩{Math.round(inboundStats.totalAmount).toLocaleString()}
                </span>
              </div>
              <div className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200">
                <span className="text-[11px] font-bold text-slate-500">발주량:</span>
                <span className="font-mono font-black text-slate-800">
                  {inboundStats.totalOrder.toLocaleString()} box
                </span>
              </div>
              <div className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-50 border border-blue-200">
                <span className="text-[11px] font-bold text-blue-800">실도착:</span>
                <span className="font-mono font-black text-blue-900">
                  {inboundStats.totalActual.toLocaleString()} box
                </span>
              </div>
              <div
                className={`flex items-center gap-1 px-2.5 py-1 rounded-lg border ${
                  inboundStats.diff > 0
                    ? 'bg-rose-50 border-rose-300 text-rose-700 animate-pulse font-black'
                    : 'bg-slate-50 border-slate-200 text-slate-600 font-bold'
                }`}
              >
                <span className="text-[11px]">미납/결품:</span>
                <span className="font-mono font-black">
                  {inboundStats.diff > 0 ? `▼ ${inboundStats.diff.toLocaleString()} box` : '0 box'}
                </span>
              </div>
            </div>

            {/* 중앙: 품명 / 거래처 / 발주번호 검색창 */}
            <CenteredKeywordSearch
              value={keyword}
              onChange={setKeyword}
              placeholder="품명 / 거래처 / 발주번호..."
            />

            <div className="flex flex-wrap items-center gap-2">
              {/* 발주일 필터 */}
              <select
                value={inboundOrderDateFilter}
                onChange={(e) => setInboundOrderDateFilter(e.target.value)}
                className={`border rounded-lg px-2 py-1 text-xs font-bold focus:outline-none focus:ring-1 focus:ring-blue-500 cursor-pointer ${
                  inboundOrderDateFilter !== 'ALL'
                    ? 'bg-blue-50 border-blue-400 text-blue-900'
                    : 'bg-slate-50 border-slate-300 text-slate-800'
                }`}
                title="발주일 기준 필터"
              >
                <option value="ALL">발주일: 전체</option>
                {inboundOrderDateOptions.map((opt) => (
                  <option key={opt.date} value={opt.date}>
                    발주 {opt.date.slice(5)}({getWeekdayCharYmd(opt.date)}) · {opt.count}
                  </option>
                ))}
              </select>

              {/* 입고예정일 필터 */}
              <select
                value={inboundExpectedDateFilter}
                onChange={(e) => setInboundExpectedDateFilter(e.target.value)}
                className={`border rounded-lg px-2 py-1 text-xs font-bold focus:outline-none focus:ring-1 focus:ring-emerald-500 cursor-pointer ${
                  inboundExpectedDateFilter !== 'ALL'
                    ? 'bg-emerald-50 border-emerald-400 text-emerald-900'
                    : 'bg-slate-50 border-slate-300 text-slate-800'
                }`}
                title="입고예정일(리드타임 D+N 기준) 필터"
              >
                <option value="ALL">입고예정: 전체</option>
                {inboundExpectedDateOptions.map((opt) => (
                  <option key={opt.date} value={opt.date}>
                    예정 {opt.date.slice(5)}({getWeekdayCharYmd(opt.date)}) · {opt.count}
                  </option>
                ))}
              </select>

              {/* 거래처 필터 */}
              <select
                value={supplierFilter}
                onChange={(e) => setSupplierFilter(e.target.value)}
                className="bg-slate-50 border border-slate-300 rounded-lg px-2 py-1 text-xs font-bold text-slate-800 focus:outline-none focus:ring-1 focus:ring-blue-500 cursor-pointer"
              >
                <option value="전체">전체 거래처</option>
                {inboundSuppliers.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>

              {(inboundOrderDateFilter !== 'ALL' ||
                inboundExpectedDateFilter !== 'ALL' ||
                supplierFilter !== '전체' ||
                keyword.trim() !== '' ||
                inboundStatusFilter !== '전체') && (
                <button
                  type="button"
                  onClick={() => {
                    setInboundOrderDateFilter('ALL');
                    setInboundExpectedDateFilter('ALL');
                    setSupplierFilter('전체');
                    setKeyword('');
                    setInboundStatusFilter('전체');
                  }}
                  className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 text-[11px] font-bold text-slate-700 cursor-pointer"
                  title="적용된 입고 필터 모두 초기화"
                >
                  필터 해제
                </button>
              )}

              <span className="px-2 py-0.5 bg-slate-100 text-slate-700 font-bold rounded border border-slate-200 text-[11px]">
                {filteredInboundItems.length === inboundItems.length
                  ? `${filteredInboundItems.length}개 입고 대기`
                  : `${filteredInboundItems.length} / ${inboundItems.length}개 표시`}
              </span>
            </div>
          </>
        )}
      </div>

      {/* ── 방금 삭제한 품목 즉시 되돌리기(Undo) 알림 배너 ── */}
      {mainMode === 'order' && recentDeletedNotice && (
        <div className="bg-slate-900 text-white px-4 py-2 rounded-xl shadow-sm shrink-0 flex flex-wrap items-center justify-between gap-2 text-xs border border-slate-700">
          <div className="flex items-center gap-2">
            <Trash2 className="w-4 h-4 text-rose-400 shrink-0" />
            <span>
              <strong className="font-black text-rose-200">[{recentDeletedNotice.name}]</strong>
              {recentDeletedNotice.partner ? ` (${recentDeletedNotice.partner})` : ''} 품목이{' '}
              <strong className="text-white">발주 화면과 재고조회 목록에서 삭제</strong>되었습니다.
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={restoringId !== null}
              onClick={() => void handleRestoreProducts([recentDeletedNotice.id])}
              className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black cursor-pointer transition disabled:opacity-50"
            >
              <Undo2 className="w-3.5 h-3.5" />
              <span>
                {restoringId === recentDeletedNotice.id ? '복구 중...' : '방금 삭제 되돌리기(복구)'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setRecentDeletedNotice(null)}
              className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              title="알림 닫기"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* ── 4. 메인 데이터 테이블 (발주 테이블 or 입고 검수 테이블 / 창 전체화면 겸용) ── */}
      <div
        className={
          showLargeTableModal
            ? 'fixed inset-0 z-[120] bg-white overflow-hidden flex flex-col'
            : 'flex-1 min-h-[420px] min-w-0 bg-white rounded-2xl border border-slate-200/90 overflow-hidden shadow-xs flex flex-col'
        }
      >
        {showLargeTableModal && (
          <div className="shrink-0 px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 flex-wrap">
              <h2 className="text-[16px] font-black text-slate-900">
                {DAY_CHARS[dayIdx]}요일({currentDayDate}) 발주 물량 입력
              </h2>
              <div className="relative flex items-center w-64">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 pointer-events-none" />
                <input
                  type="text"
                  placeholder="품명 / 거래처 검색..."
                  value={keyword}
                  onChange={(e) => setKeyword(e.target.value)}
                  className="w-full pl-9 pr-7 py-1.5 bg-white border border-slate-300 rounded-xl text-[13px] font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                />
                {keyword && (
                  <button
                    type="button"
                    onClick={() => setKeyword('')}
                    className="absolute right-2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() =>
                  setSortMode((prev) =>
                    prev === 'default' ? 'urgency' : prev === 'urgency' ? 'cutoff' : 'default'
                  )
                }
                className={`px-3 py-1.5 rounded-xl text-[13px] font-bold transition cursor-pointer border whitespace-nowrap ${
                  sortMode === 'cutoff'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                }`}
              >
                {sortMode === 'default'
                  ? '📋 발주시트순'
                  : sortMode === 'urgency'
                  ? '🚨 긴급순'
                  : '⏰ 마감시각순'}
              </button>
              <button
                type="button"
                onClick={() => setShowOnlySurveyCanonical((prev) => !prev)}
                className={`px-3 py-1.5 rounded-xl text-[13px] font-bold transition cursor-pointer border whitespace-nowrap ${
                  showOnlySurveyCanonical
                    ? 'bg-blue-700 text-white border-blue-700'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                }`}
              >
                {showOnlySurveyCanonical ? '조사표 정본' : '조사표+기타'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowOnlyUrgentUnallocated(false);
                  setShowOnlyOrderable((prev) => !prev);
                }}
                className={`px-3 py-1.5 rounded-xl text-[13px] font-bold transition cursor-pointer border whitespace-nowrap ${
                  showOnlyOrderable && !showOnlyUrgentUnallocated
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                }`}
              >
                {showOnlyOrderable && !showOnlyUrgentUnallocated ? '금일 발주가능' : '전체품목'}
              </button>
              <button
                type="button"
                onClick={() => setShowOnlyStaged((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[13px] font-bold transition cursor-pointer border whitespace-nowrap ${
                  showOnlyStaged
                    ? 'bg-blue-600 text-white border-blue-700'
                    : currentDayStagedRowCount > 0
                    ? 'bg-blue-50 text-blue-800 border-blue-300 hover:bg-blue-100'
                    : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                }`}
              >
                <CheckSquare className="w-3.5 h-3.5" />
                <span>체크한 품목 {currentDayStagedRowCount}</span>
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleSaveDay}
                disabled={isSaving || (stagedTotals.count === 0 && dayTotals.boxes <= 0)}
                className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-[13.5px] font-black transition cursor-pointer whitespace-nowrap ${
                  stagedTotals.count > 0 || dayTotals.boxes > 0
                    ? 'bg-blue-700 hover:bg-blue-800 text-white'
                    : 'bg-slate-200 text-slate-400 cursor-not-allowed'
                }`}
              >
                <Save className="w-4 h-4" />
                <span>
                  {stagedTotals.count > 0
                    ? `담은 발주 ${stagedTotals.count}건 (${stagedTotals.boxes.toLocaleString()}b) 확정`
                    : `${DAY_CHARS[dayIdx]}요일 발주 확정`}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setShowLargeTableModal(false)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-[13px] font-bold cursor-pointer"
              >
                <Minimize2 className="w-4 h-4" />
                <span>원래대로 (ESC)</span>
              </button>
            </div>
          </div>
        )}
        {mainMode === 'order' && orderViewMode === 'easy' ? (
          <div className="flex-1 min-h-0 overflow-auto p-3 bg-slate-50/70">
            <EasyOrderBoard
              currentDayDate={currentDayDate}
              nowKstMinutes={nowKstMinutes}
              items={briefingSources}
              moqConfig={supplierMoqConfig}
              onOpenMoqModal={() => setShowMoqModal(true)}
              onChangeBoxes={(rowId, nextBoxes) => {
                setOverrides((prev) => ({
                  ...prev,
                  [currentDayDate]: {
                    ...(prev[currentDayDate] || {}),
                    [rowId]: nextBoxes,
                  },
                }));
              }}
              onOpenSupplierSheet={(supplier) => {
                setSupplierFilter(supplier);
                setOrderViewMode('sheet');
              }}
              onOpenOrderGuide={(supplier, info, partnerEmail) => {
                setOrderGuideTarget({ supplier, info, partnerEmail });
                setGuideCopied(false);
              }}
              onOpenSimulation={(row) => setSimTargetRowId(row.id)}
              onOpenChangeoverBoard={() => {
                const mi = getMenuItemById('pur-menu-changeover');
                if (mi) openTab(mi);
              }}
            />
          </div>
        ) : mainMode === 'order' && orderViewMode === 'briefing' ? (
          <div className="flex-1 min-h-0 overflow-auto p-3">
            <ExpectedOrderBriefingPanel
              currentDayDate={currentDayDate}
              items={briefingSources}
              onChangeBoxes={(rowId, nextBoxes) => {
                setOverrides((prev) => ({
                  ...prev,
                  [currentDayDate]: {
                    ...(prev[currentDayDate] || {}),
                    [rowId]: nextBoxes,
                  },
                }));
              }}
              onOpenSimulation={(row) => setSimTargetRowId(row.id)}
              onOpenOrderSheet={() => setOrderViewMode('sheet')}
            />
          </div>
        ) : mainMode === 'order' ? (
          /* ──────── ① 오늘 발주할 양 테이블 ──────── */
          <div className="flex-1 flex flex-col min-h-0">
            {/* 마감 시간대 필터 바 (상세 필터 열림 또는 마감 필터 활성 시에만 노출) */}
            {(showAdvancedFilters || cutoffSlotFilter !== 'all') && (
              <div className="shrink-0 flex flex-wrap items-center gap-1.5 px-3 py-1.5 bg-slate-50/80 border-b border-slate-200">
                <span className="text-[11px] font-black text-slate-500 whitespace-nowrap mr-0.5">
                  마감시간대
                </span>
                <button
                  type="button"
                  onClick={() => setCutoffSlotFilter('all')}
                  className={`px-2 py-0.5 rounded-full text-[11px] font-bold transition cursor-pointer whitespace-nowrap border ${
                    cutoffSlotFilter === 'all'
                      ? 'bg-slate-800 text-white border-slate-800'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  전체 <span className="font-mono opacity-80">{baseDayRows.length}</span>
                </button>
                {CUTOFF_SLOTS.map((slot) => {
                  const stat = cutoffSlotSummary[slot.key];
                  if (stat.total === 0) return null;
                  const isSelected = cutoffSlotFilter === slot.key;
                  return (
                    <button
                      key={slot.key}
                      type="button"
                      onClick={() => setCutoffSlotFilter(isSelected ? 'all' : slot.key)}
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold transition cursor-pointer whitespace-nowrap border ${
                        isSelected
                          ? 'bg-blue-600 text-white border-blue-600 shadow-2xs'
                          : stat.hasOverdue
                          ? 'bg-rose-50/70 text-rose-800 border-rose-200 hover:bg-rose-100'
                          : stat.hasUrgent
                          ? 'bg-amber-50/80 text-amber-900 border-amber-300 hover:bg-amber-100'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <span>{slot.label}</span>
                      <span className={`font-mono text-[10.5px] ${isSelected ? 'text-white/90' : 'text-slate-400'}`}>
                        {stat.pending > 0 ? stat.pending : stat.total}
                      </span>
                    </button>
                  );
                })}
                {sortMode !== 'cutoff' && (
                  <button
                    type="button"
                    onClick={() => setSortMode('cutoff')}
                    className="ml-auto text-[11px] font-bold text-slate-500 hover:text-amber-800 cursor-pointer whitespace-nowrap"
                  >
                    마감시각순으로 보기 →
                  </button>
                )}
              </div>
            )}
            {showSplitDrawer && (
              <div className="px-2.5 pt-2 bg-slate-50/50 border-b border-slate-200 shrink-0">
                <SplitDeliveryPanel
                  config={splitConfig}
                  planResult={splitPlanResult}
                  rowRefs={splitRowRefs}
                  isSavingConfig={isSavingSplitConfig}
                  onChangeConfig={setSplitConfig}
                  onSaveConfig={handleSaveSplitConfig}
                  onStageAllSplits={handleStageAllSplits}
                  onStageSingleSplit={handleStageSingleSplit}
                />
              </div>
            )}
            <div className="flex-1 overflow-y-auto overflow-x-hidden">
            {isLoading ? (
              <div className="w-full h-full flex flex-col items-center justify-center p-16 gap-3 text-slate-400">
                <RefreshCw className="w-8 h-8 animate-spin text-blue-500" />
                <div className="text-sm font-bold text-slate-600">
                  자재발주(요일별) 최신 발주 데이터를 불러오고 있습니다...
                </div>
              </div>
            ) : (
              <table className="w-full table-fixed text-left border-collapse">
                <colgroup>
                  <col className="w-[2.4%]" />
                  <col className="w-[2.2%]" />
                  <col className="w-[7.0%]" />
                  <col className="w-[7.6%]" />
                  <col className="w-[16.4%]" />
                  <col className="w-[8.8%]" />
                  <col className="w-[6.6%]" />
                  <col className="w-[5.8%]" />
                  <col className="w-[7.2%]" />
                  <col className="w-[7.2%]" />
                  <col className="w-[9.4%]" />
                  <col className="w-[7.4%]" />
                  <col className="w-[7.4%]" />
                  <col className="w-[4.6%]" />
                </colgroup>
                <thead className="sticky top-0 z-10 bg-slate-100 text-slate-800 text-[11px] xl:text-[12px] 2xl:text-[13px] font-black border-b border-slate-300 tracking-tight leading-tight select-none">
                  <tr>
                    <th className="py-2 px-0.5 text-center">
                      <input
                        type="checkbox"
                        checked={isAllVisibleStaged}
                        disabled={visibleStageableRows.length === 0}
                        onChange={handleToggleAllVisibleStage}
                        className="w-3.5 h-3.5 xl:w-4 xl:h-4 rounded text-blue-600 cursor-pointer accent-blue-600 disabled:opacity-40 disabled:cursor-not-allowed"
                        title={
                          visibleStageableRows.length === 0
                            ? '현재 화면에 담을 수 있는 발주 수량 품목이 없습니다.'
                            : isAllVisibleStaged
                            ? `현재 화면 발주가능 품목 (${visibleStageableRows.length}건) 바구니에서 모두 빼기`
                            : `현재 화면 발주가능 품목 (${visibleStageableRows.length}건) 모두 바구니에 담기`
                        }
                        aria-label="현재 화면 품목 전체 발주 담기"
                      />
                    </th>
                    <th className="py-2 px-0.5 text-center">No</th>
                    <th className="py-2 px-1">거래처</th>
                    <th className="py-2 px-1">
                      발주·마감
                      <span className="block text-[9.5px] xl:text-[10.5px] text-slate-500 font-bold leading-tight">채널·시각</span>
                    </th>
                    <th className="py-2 px-1.5">품목명</th>
                    <th className="py-2 px-1 text-center">
                      패턴·창고
                      <span className="block text-[9.5px] xl:text-[10.5px] text-slate-500 font-bold leading-tight">납품·입고일</span>
                    </th>
                    <th className="py-2 px-1 text-right bg-slate-50 text-slate-800">
                      가용재고
                      <span className="block text-[9.5px] xl:text-[10.5px] text-slate-500 font-bold leading-tight">실+입고</span>
                    </th>
                    <th className="py-2 px-1 text-right">
                      일소진
                      <span className="block text-[9.5px] xl:text-[10.5px] text-slate-500 font-bold leading-tight">봉/일</span>
                    </th>
                    <th className="py-2 px-1 text-center bg-slate-100 text-slate-800 font-black border-x border-slate-200">
                      유지일
                      <span className="block text-[9.5px] xl:text-[10.5px] text-slate-500 font-bold leading-tight">시뮬</span>
                    </th>
                    <th className="py-2 px-1 text-center">
                      확보일수
                      <span className="block text-[9.5px] xl:text-[10.5px] text-slate-500 font-bold leading-tight">목표재고</span>
                    </th>
                    <th className="py-2 px-1 text-right bg-slate-100 text-slate-900 border-x border-slate-200">
                      {DAY_CHARS[dayIdx]}요일 발주
                      <span className="block text-[9.5px] xl:text-[10.5px] text-blue-700 font-bold leading-tight">자동(박스)</span>
                    </th>
                    <th className="py-2 px-1 text-right">
                      단가·입수
                      <span className="block text-[9.5px] xl:text-[10.5px] text-slate-500 font-bold leading-tight">봉/박스</span>
                    </th>
                    <th className="py-2 px-1 text-right font-black">발주금액</th>
                    <th className="py-2 px-0.5 text-center">
                      관리
                      <span className="block text-[9.5px] xl:text-[10px] text-slate-500 font-bold leading-tight">근거·삭제</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-[12px] xl:text-[13px] 2xl:text-[14px]">
                  {dayRows.length === 0 ? (
                    <tr>
                      <td colSpan={14} className="py-20 text-center">
                        <div className="max-w-md mx-auto flex flex-col items-center gap-3">
                          {showOnlyStaged ? (
                            <>
                              <CheckSquare className="w-12 h-12 text-blue-300" />
                              <div className="text-[15px] font-black text-slate-700">
                                {DAY_CHARS[dayIdx]}요일({currentDayDate})에 체크한 품목이 없습니다.
                              </div>
                              <p className="text-[13px] text-slate-500">
                                {currentDayStagedRowCount > 0
                                  ? '현재 검색어 또는 거래처·창고·패턴 필터에 맞는 체크 품목이 없습니다.'
                                  : '전체 발주시트에서 각 품목 맨 앞 체크박스를 선택하면 이곳에 모아 볼 수 있습니다.'}
                              </p>
                              <button
                                type="button"
                                onClick={() => {
                                  if (currentDayStagedRowCount > 0) {
                                    setSupplierFilter('전체');
                                    setWarehouseFilter('전체');
                                    setPatternFilter('전체');
                                    setCutoffSlotFilter('all');
                                    setKeyword('');
                                  } else {
                                    setShowOnlyStaged(false);
                                  }
                                }}
                                className="mt-1 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-lg shadow-2xs transition cursor-pointer"
                              >
                                {currentDayStagedRowCount > 0 ? '필터 초기화' : '① 전체 발주시트로 돌아가기'}
                              </button>
                            </>
                          ) : confirmedPoList.length > 0 &&
                          supplierFilter === '전체' &&
                          warehouseFilter === '전체' &&
                          patternFilter === '전체' &&
                          urgencyFilter === 'all' &&
                          cutoffSlotFilter === 'all' &&
                          !showOnlyUrgentUnallocated &&
                          !keyword.trim() ? (
                            <>
                              <CheckCircle2 className="w-12 h-12 text-emerald-500" />
                              <div className="text-[16px] font-black text-emerald-900">
                                {DAY_CHARS[dayIdx]}요일({currentDayDate}) 발주 확정 완료!
                              </div>
                              <p className="text-[13px] text-slate-600 leading-relaxed">
                                오늘 발행된 발주서 <strong className="text-emerald-700">{confirmedPoList.length}건</strong> (총{' '}
                                <strong className="font-mono text-slate-900">
                                  ₩{Math.round(totalConfirmedPoAmount).toLocaleString()}
                                </strong>
                                원) 처리가 끝났습니다. 추가 필요 잔량은 내일 이후 요일에 자동 배분됩니다.
                              </p>
                            </>
                          ) : (
                            <>
                              <Package className="w-12 h-12 text-slate-300" />
                              <div className="text-[15px] font-black text-slate-700">
                                {DAY_CHARS[dayIdx]}요일({currentDayDate})에 예정된 발주 품목이 없습니다.
                              </div>
                              <p className="text-[13px] text-slate-500">
                                거래처별 납품 요일 패턴상 오늘은 납품이 없거나, 다른 요일로 배정되어 있습니다. 상단의 다른 요일 탭을 확인하시거나 [전체 품목 보기]를 선택해 보세요.
                              </p>
                            </>
                          )}
                          <div className="flex flex-wrap items-center justify-center gap-2 mt-2">
                            {confirmedPoList.length > 0 && (
                              <button
                                type="button"
                                onClick={() => setShowPoDrawer(true)}
                                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-lg shadow-2xs transition cursor-pointer"
                              >
                                발행 전표 {confirmedPoList.length}건 확인
                              </button>
                            )}
                            {(warehouseFilter !== '전체' || urgencyFilter !== 'all' || cutoffSlotFilter !== 'all' || showOnlySimShortage) && (
                              <button
                                type="button"
                                onClick={() => {
                                  setWarehouseFilter('전체');
                                  setUrgencyFilter('all');
                                  setCutoffSlotFilter('all');
                                  setShowOnlySimShortage(false);
                                }}
                                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold rounded-lg shadow-2xs transition cursor-pointer"
                              >
                                필터 초기화
                              </button>
                            )}
                            {showOnlyOrderable && (
                              <button
                                type="button"
                                onClick={() => setShowOnlyOrderable(false)}
                                className="px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold rounded-lg shadow-2xs transition cursor-pointer"
                              >
                                전체 품목 ({rows.length}개) 재고·유지일 보기
                              </button>
                            )}
                          </div>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    dayRows.map(({ r, m, pattern }, idx) => {
                      const uLabel = getDisplayUnit(r.unit);
                      const isBriefingOpen = activeBriefingId === r.id;
                      const rowStagedList = getStagedEntriesForRow(stagedOrders, currentDayDate, r.id);
                      const isRowStaged = rowStagedList.length > 0;
                      const rowOrderInfo = resolveOrderMethodInfo({
                        orderMethod: r.orderMethod,
                        supplier: r.supplier,
                        warehouse: r.warehouse,
                        productName: r.name,
                      });
                      const rowIsDone = (r.pendingBoxes || 0) > 0;
                      const groupLabel = getCutoffGroupLabel(rowOrderInfo.cutoffMinutes, rowIsDone);
                      const prevRow = idx > 0 ? dayRows[idx - 1].r : null;
                      const prevGroupLabel = prevRow
                        ? getCutoffGroupLabel(
                            resolveOrderMethodInfo({
                              orderMethod: prevRow.orderMethod,
                              supplier: prevRow.supplier,
                              warehouse: prevRow.warehouse,
                              productName: prevRow.name,
                            }).cutoffMinutes,
                            (prevRow.pendingBoxes || 0) > 0
                          )
                        : null;
                      const showGroupHeader = sortMode === 'cutoff' && groupLabel !== prevGroupLabel;
                      const groupBadge = getCutoffBadgeState(rowOrderInfo.cutoffMinutes, nowKstMinutes, rowIsDone);
                      const rowSim = !m.isPastScheduledDeletion ? shortageScanData.byRowId.get(r.id) : undefined;
                      const hasSimStrip =
                        Boolean(rowSim) &&
                        (simStripMode === 'all' ||
                          (simStripMode === 'risk' &&
                            ((rowSim?.shortageCount || 0) > 0 || (rowSim?.warningCount || 0) > 0)));

                      return (
                        <React.Fragment key={r.id}>
                          {showGroupHeader && (
                            <tr className="bg-slate-100/90 border-y border-slate-200">
                              <td colSpan={14} className="py-1 px-3">
                                <div className="flex items-center gap-2 text-[11.5px] font-black">
                                  <span
                                    className={
                                      groupBadge.kind === 'overdue'
                                        ? 'text-rose-700'
                                        : groupBadge.kind === 'urgent'
                                        ? 'text-amber-800'
                                        : groupBadge.kind === 'completed'
                                        ? 'text-emerald-700'
                                        : 'text-slate-700'
                                    }
                                  >
                                    {groupLabel}
                                  </span>
                                  {groupBadge.kind === 'overdue' && (
                                    <span className="text-[10.5px] font-bold text-rose-600">· 마감 시간 경과</span>
                                  )}
                                  {groupBadge.kind === 'urgent' && (
                                    <span className="text-[10.5px] font-bold text-amber-700">· {groupBadge.label}</span>
                                  )}
                                </div>
                              </td>
                            </tr>
                          )}
                        <tr
                          className={`transition-colors relative border-l-4 ${
                            isRowStaged
                              ? 'border-l-blue-600 bg-blue-50/40 hover:bg-blue-50/70'
                              : idx % 2 === 0
                              ? 'border-l-transparent bg-white hover:bg-slate-50/80'
                              : 'border-l-transparent bg-slate-50/35 hover:bg-slate-100/60'
                          }`}
                        >
                          {/* 발주 담기 체크박스 */}
                          <td className="py-2 px-1 text-center">
                            <input
                              type="checkbox"
                              checked={isRowStaged}
                              disabled={m.isPastScheduledDeletion}
                              onChange={() => handleToggleStageRow(r, m)}
                              className="w-4 h-4 rounded text-blue-600 cursor-pointer accent-blue-600 disabled:opacity-40 disabled:cursor-not-allowed"
                              title={
                                m.isPastScheduledDeletion
                                  ? '삭제예정일 도래 품목은 발주 담기에서 제외됩니다.'
                                  : isRowStaged
                                  ? '발주 바구니에서 제외'
                                  : '발주 바구니에 담기'
                              }
                              aria-label={`${r.name} 발주 담기`}
                            />
                          </td>

                          {/* No */}
                          <td className="py-2 px-1 text-center text-slate-400 font-mono text-[12.5px] 2xl:text-[13px]">
                            {idx + 1}
                          </td>

                          {/* 거래처명 */}
                          <td className="py-1.5 px-1">
                            <div
                              className="text-[11.5px] xl:text-[12.5px] 2xl:text-[13.5px] font-black text-slate-800 tracking-tight leading-snug break-keep"
                              title={r.supplier}
                            >
                              {r.supplier}
                            </div>
                          </td>

                          {/* 발주방법 · 마감시각 (거래처 오른쪽 인라인 표시) */}
                          <td className="py-1.5 px-1">
                            {(() => {
                              const orderInfo = resolveOrderMethodInfo({
                                orderMethod: r.orderMethod,
                                supplier: r.supplier,
                                warehouse: r.warehouse,
                                productName: r.name,
                                partnerRemark: r.partnerRemark,
                                partnerTel: r.partnerTel,
                                partnerEmail: r.partnerEmail,
                                partnerContact: r.partnerContact,
                              });
                              const isDone = (r.pendingBoxes || 0) > 0;
                              const badge = getCutoffBadgeState(orderInfo.cutoffMinutes, nowKstMinutes, isDone);

                              if (!orderInfo.channelLabel && !orderInfo.cutoffTime && !orderInfo.note) {
                                return <span className="text-[11px] text-slate-300">-</span>;
                              }

                              const mainText = [
                                orderInfo.channelLabel,
                                orderInfo.cutoffTime,
                                orderInfo.tempTag ? `(${orderInfo.tempTag})` : '',
                              ]
                                .filter(Boolean)
                                .join(' ');

                              return (
                                <div className="flex items-center gap-1 flex-wrap">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setGuideCopied(false);
                                      setOrderGuideTarget({
                                        supplier: r.supplier,
                                        info: orderInfo,
                                        partnerEmail: r.partnerEmail,
                                      });
                                    }}
                                    className={`text-left text-[10.5px] xl:text-[11.5px] 2xl:text-[12px] font-bold tracking-tight leading-tight break-keep hover:underline cursor-pointer ${
                                      badge.kind === 'completed'
                                        ? 'text-slate-400'
                                        : badge.kind === 'overdue'
                                        ? 'text-rose-800'
                                        : badge.kind === 'urgent'
                                        ? 'text-amber-900'
                                        : 'text-slate-600'
                                    }`}
                                    title={`${orderInfo.raw || mainText} — 클릭하여 발주방법 안내 및 복/붙 양식 보기`}
                                  >
                                    {mainText || orderInfo.raw}
                                  </button>

                                  {badge.kind === 'overdue' && (
                                    <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-black bg-rose-100 text-rose-700 border border-rose-200 whitespace-nowrap">
                                      {badge.label}
                                    </span>
                                  )}
                                  {badge.kind === 'urgent' && (
                                    <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-black bg-amber-100 text-amber-800 border border-amber-300 whitespace-nowrap">
                                      {badge.label}
                                    </span>
                                  )}
                                  {badge.kind === 'completed' && (
                                    <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-500 border border-slate-200 whitespace-nowrap">
                                      {badge.label}
                                    </span>
                                  )}

                                  {orderInfo.channel === '카톡' && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const splitItems =
                                          rowStagedList.length >= 2
                                            ? rowStagedList.map((e) => ({
                                                name: r.name,
                                                boxes: e.qty,
                                                packUnit: r.packUnit,
                                                deliveryDate: e.deliveryDate || '',
                                              }))
                                            : rowStagedList.length === 0 &&
                                              m.isConfirmedOnTargetDay &&
                                              m.confirmedTodayLegs.length >= 2
                                            ? m.confirmedTodayLegs.map((l) => ({
                                                name: r.name,
                                                boxes: l.boxes,
                                                packUnit: r.packUnit,
                                                deliveryDate: l.deliveryDate || '',
                                              }))
                                            : null;
                                        const text = splitItems
                                          ? buildOrderMethodGuide({
                                              supplier: r.supplier,
                                              orderDate: currentDayDate || orderDate,
                                              info: orderInfo,
                                              items: splitItems,
                                            }).copyText
                                          : buildKakaoOrderText({
                                              supplier: r.supplier,
                                              orderDate: currentDayDate || orderDate,
                                              productName: r.name,
                                              boxes:
                                                rowStagedList.length > 0
                                                  ? rowStagedList.reduce((s, e) => s + e.qty, 0)
                                                  : m.isConfirmedOnTargetDay && m.confirmedTodayBoxes > 0
                                                  ? m.confirmedTodayBoxes
                                                  : m.dayQty,
                                            });
                                        navigator.clipboard?.writeText(text);
                                        setCopiedRowId(r.id);
                                        window.setTimeout(() => {
                                          setCopiedRowId((cur) => (cur === r.id ? null : cur));
                                        }, 1500);
                                      }}
                                      className="p-0.5 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
                                      title="카톡 발주 문구 복사"
                                      aria-label={`${r.supplier} 카톡 발주 문구 복사`}
                                    >
                                      {copiedRowId === r.id ? (
                                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                                      ) : (
                                        <Copy className="w-3.5 h-3.5" />
                                      )}
                                    </button>
                                  )}

                                  {orderInfo.channel === '이메일' && r.partnerEmail && (
                                    <a
                                      href={`mailto:${r.partnerEmail}?subject=${encodeURIComponent(
                                        `[GFS 발주] ${currentDayDate || orderDate} ${r.name}`
                                      )}`}
                                      className="p-0.5 rounded text-slate-400 hover:text-blue-600 hover:bg-blue-50 transition"
                                      title={`이메일 발주 (${r.partnerEmail})`}
                                      aria-label={`${r.supplier} 이메일 발주`}
                                    >
                                      <Mail className="w-3.5 h-3.5" />
                                    </a>
                                  )}

                                  {orderInfo.note && (
                                    <span
                                      className="inline-flex items-center text-slate-400 hover:text-slate-700 cursor-help"
                                      title={orderInfo.note}
                                      aria-label={orderInfo.note}
                                    >
                                      <Info className="w-3.5 h-3.5" />
                                    </span>
                                  )}
                                </div>
                              );
                            })()}
                          </td>

                          {/* 품목명 (클릭 시 현 재고상태 & 7일 재고추이 드로어 오픈) */}
                          <td className="py-1.5 px-1.5 font-bold text-slate-900 min-w-0 overflow-hidden">
                            <div className="flex flex-col items-start gap-0.5 min-w-0 w-full">
                              <button
                                type="button"
                                onClick={() => setInsightRowId(r.id)}
                                className="group flex items-start gap-1 min-w-0 max-w-full text-left cursor-pointer hover:text-blue-700 transition-colors"
                                title={`${r.name} — 클릭하여 현 재고상태 및 지난 7일 재고 변화·향후 발주 시뮬레이션 보기`}
                              >
                                <span className="text-[12px] xl:text-[13px] 2xl:text-[14px] font-bold tracking-tight min-w-0 group-hover:underline leading-snug break-keep">
                                  {r.name}
                                </span>
                                <BarChart3 className="w-3 h-3 xl:w-3.5 xl:h-3.5 mt-0.5 shrink-0 text-slate-300 group-hover:text-blue-600 transition-colors" />
                              </button>
                              <div className="flex flex-wrap items-center gap-0.5 max-w-full">
                                <ProductLifecycleBadge
                                  status={r.status}
                                  discontinuedDate={r.discontinuedDate}
                                  name={r.name}
                                  refDate={currentDayDate || orderDate}
                                  compact
                                />
                                {r.changeover && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      const mi = getMenuItemById('pur-menu-changeover');
                                      if (mi) openTab(mi);
                                    }}
                                    title={`${r.changeover.detail}${r.changeover.cancelPoNos.length ? ` (${r.changeover.cancelPoNos.join(', ')})` : ''} — 클릭하여 메뉴전환/단종발주 열기`}
                                    className={`inline-flex items-center gap-0.5 text-[10px] xl:text-[10.5px] font-black px-1.5 py-[1px] rounded-full border leading-tight cursor-pointer transition-opacity hover:opacity-80 ${
                                      r.changeover.bucket === 'delete_exclusive'
                                        ? 'bg-rose-100 text-rose-800 border-rose-300'
                                        : r.changeover.bucket === 'renewal_phaseout'
                                        ? 'bg-orange-100 text-orange-800 border-orange-300'
                                        : r.changeover.bucket === 'renewal_pending'
                                        ? 'bg-amber-100 text-amber-900 border-amber-300'
                                        : r.changeover.bucket === 'renewal_keep'
                                        ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                                        : 'bg-sky-100 text-sky-800 border-sky-300'
                                    }`}
                                  >
                                    {r.changeover.label}
                                  </button>
                                )}
                                {m.cautionLabel && (
                                  <span className="inline-flex items-center gap-0.5 text-[10px] xl:text-[10.5px] font-black px-1.5 py-[1px] rounded-full bg-rose-100 text-rose-800 border border-rose-300 shadow-xs leading-tight">
                                    {m.cautionLabel}
                                  </span>
                                )}
                                {r.isDormant && (
                                  <span
                                    className={`inline-flex items-center gap-0.5 text-[10px] xl:text-[10.5px] font-black px-1.5 py-[1px] rounded-full border leading-tight ${
                                      r.dormantTier === 'unlinked_dormant'
                                        ? 'bg-amber-100 text-amber-900 border-amber-300'
                                        : 'bg-slate-100 text-slate-700 border-slate-300'
                                    }`}
                                    title={`최근 ${dormantDays}일간 수주 BOM 소요 없음 (최근수주: ${
                                      r.lastBomOrderDate || '없음'
                                    } / 재고감소: ${r.lastSnapDecreaseDate || '없음'} / 활성BOM: ${
                                      r.activeBomCount ?? 0
                                    }개)`}
                                  >
                                    {r.dormantTier === 'unlinked_dormant' ? '미연결·휴면' : `비수주 ${dormantDays}일+`}
                                  </span>
                                )}
                              </div>
                            </div>
                          </td>

                          {/* 발주요일 · 리드타임(D-N) · 보관창고 · 입고예정 */}
                          <td className="py-1.5 px-1 text-center align-middle">
                            {/* 1행: 발주패턴 + D-1/D-2 + 보관창고 */}
                            <div className="inline-flex flex-wrap items-center justify-center gap-0.5">
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10.5px] xl:text-[11px] font-bold border leading-tight bg-slate-100 text-slate-800 border-slate-200">
                                {pattern}
                              </span>
                              {(() => {
                                const cycleLabel = formatLeadCycleLabel(r.orderCycle, r.leadDays);
                                const isMultiDay = Number(r.leadDays) >= 2 || /D-[2-9]|D-1\d/i.test(cycleLabel);
                                return (
                                  <span
                                    className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10.5px] xl:text-[11px] font-black border leading-tight tabular-nums ${
                                      isMultiDay
                                        ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                                        : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    }`}
                                    title={`발주 리드타임: ${cycleLabel} (${r.orderCycle || '거래처 기본값'})`}
                                  >
                                    {cycleLabel}
                                  </span>
                                );
                              })()}
                              <span
                                className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10.5px] xl:text-[11px] font-bold border leading-tight ${
                                  (r.warehouse || '').includes('냉동')
                                    ? 'bg-sky-50 text-sky-700 border-sky-200'
                                    : (r.warehouse || '').includes('냉장')
                                      ? 'bg-teal-50 text-teal-700 border-teal-200'
                                      : 'bg-amber-50/70 text-amber-800 border-amber-200/80'
                                }`}
                              >
                                {r.warehouse || '-'}
                              </span>
                            </div>
                            {(() => {
                              const baseYmd = m.targetDayDate || currentDayDate || kstToday();
                              const {
                                effectiveOrderYmd,
                                expectedInYmd,
                                leadDays,
                                isNextOrderDay,
                              } = getExpectedArrivalSchedule({
                                baseOrderYmd: baseYmd,
                                supplier: r.supplier || '',
                                orderDay: r.orderDay,
                                orderCycle: r.orderCycle,
                                leadDays: r.leadDays,
                              });
                              const rowDelivKey = makeStagedKey(currentDayDate, r.id);
                              const customDeliv = customDeliveryDates[rowDelivKey] || '';
                              const activeDelivYmd = customDeliv || expectedInYmd;
                              const isCustomDeliv = Boolean(customDeliv && customDeliv !== expectedInYmd);
                              const [, mm, dd] = activeDelivYmd.split('-');
                              const dow = getWeekdayCharYmd(activeDelivYmd);
                              const shortIn = mm && dd ? `${Number(mm)}/${Number(dd)}(${dow})` : activeDelivYmd;
                              const nextOrderDow = getWeekdayCharYmd(effectiveOrderYmd);
                              const sp = splitConfig.enabled ? splitPlanResult.itemPlans[r.id] : undefined;
                              const hasAutoSplit = Boolean(sp && sp.isSplit && sp.legs.length >= 2);
                              const stagedForRow = hasAutoSplit
                                ? getStagedEntriesForRow(stagedOrders, currentDayDate, r.id)
                                : [];
                              const isSplitStaged = stagedForRow.length >= 2;
                              const legsToShow = isSplitStaged
                                ? stagedForRow.map((e) => ({
                                    deliveryDate: e.deliveryDate || '',
                                    weekday: getWeekdayCharYmd(e.deliveryDate || ''),
                                    qty: e.qty,
                                  }))
                                : sp?.legs || [];
                              return (
                                <div className="mt-1.5 flex flex-col items-center gap-1">
                                  {/* 2행: 입고예정일 (클릭 시 희망입고일 직접 선택) */}
                                  <div
                                    className={`relative inline-flex items-center justify-center gap-0.5 px-1.5 py-0.5 rounded text-[10.5px] xl:text-[11px] font-bold border max-w-full text-center leading-tight transition cursor-pointer ${
                                      isCustomDeliv
                                        ? 'text-violet-800 bg-violet-50 border-violet-300 hover:bg-violet-100'
                                        : isNextOrderDay
                                          ? 'text-amber-800 bg-amber-50 border-amber-200 hover:bg-amber-100'
                                          : 'text-blue-700 bg-blue-50 border-blue-200 hover:bg-blue-100'
                                    }`}
                                    title={
                                      isCustomDeliv
                                        ? `사용자 지정 입고희망일: ${activeDelivYmd}(${dow}) (기본: ${expectedInYmd}) — 클릭하여 변경`
                                        : isNextOrderDay
                                          ? `${baseYmd}은 발주 불가 요일(${pattern}) · 다음 발주일 ${effectiveOrderYmd}(${nextOrderDow}) 발주 시 ${expectedInYmd}(${dow}) 입고 (${formatLeadCycleLabel(r.orderCycle, leadDays)}) — 클릭하여 희망일 변경`
                                          : `${baseYmd} 발주 시 ${expectedInYmd}(${dow}) 입고 (${formatLeadCycleLabel(r.orderCycle, leadDays)}) — 클릭하여 희망일 변경`
                                    }
                                  >
                                    <span>
                                      {isCustomDeliv
                                        ? `희망 ${shortIn}`
                                        : isNextOrderDay
                                          ? `${nextOrderDow}발주·${shortIn}`
                                          : `${shortIn} 입고`}
                                    </span>
                                    <input
                                      type="date"
                                      value={activeDelivYmd}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        handleCustomDeliveryDateChange(
                                          currentDayDate,
                                          r.id,
                                          val && val !== expectedInYmd ? val : ''
                                        );
                                      }}
                                      aria-label={`${r.name} 입고희망일 지정`}
                                      className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                                    />
                                  </div>

                                  {/* 자동 분할입고 추천 배지 (해당 시에만) */}
                                  {hasAutoSplit && sp && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        isSplitStaged
                                          ? handleMergeSingleSplit(r.id)
                                          : handleStageSingleSplit(r.id)
                                      }
                                      title={
                                        isSplitStaged
                                          ? `${sp.reason}\n✅ 자동 분할 적용됨 (${legsToShow
                                              .map((l) => `${l.deliveryDate}(${l.weekday}) ${l.qty}b`)
                                              .join(' / ')})\n클릭하면 1회 입고로 합칩니다.`
                                          : `${sp.reason}\n클릭하면 ${sp.legs
                                              .map((l) => `${l.deliveryDate}(${l.weekday}) ${l.qty}b`)
                                              .join(' / ')} 로 발주 바구니에 분할 담기됩니다.`
                                      }
                                      className={`w-full max-w-[136px] px-2 py-0.5 rounded-md border text-[11px] font-bold text-center leading-tight cursor-pointer transition ${
                                        isSplitStaged
                                          ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border-emerald-400'
                                          : 'bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border-indigo-300'
                                      }`}
                                    >
                                      {isSplitStaged ? `✓ 분할 ${legsToShow.length}회` : `분할추천 ${sp.legs.length}회`}
                                    </button>
                                  )}

                                  {/* 3행: 분할입고 · 10일 시뮬 나란히 */}
                                  {!m.isPastScheduledDeletion && (
                                    <div className="inline-flex flex-wrap items-center justify-center gap-0.5">
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setManualSplitTarget({
                                            rowId: r.id,
                                            productId: r.productId,
                                            name: r.name,
                                            supplier: r.supplier,
                                            packUnit: m.pack || r.packUnit || 1,
                                            boxPrice: m.boxPrice || calcBoxPrice(r.bagPrice, m.pack || r.packUnit || 1),
                                            baseDeliveryDate: activeDelivYmd || currentDayDate || kstToday(),
                                            currentQty: Number(m.dayQty) || 0,
                                            existingLegs:
                                              rowStagedList.length >= 2
                                                ? rowStagedList.map((e) => ({
                                                    deliveryDate: e.deliveryDate || activeDelivYmd,
                                                    qty: e.qty,
                                                  }))
                                                : undefined,
                                          });
                                        }}
                                        title="서로 다른 입고일로 나눠서 발주 입력 (예: 12/08 2박스 + 12/09 2박스)"
                                        className={`px-1.5 py-0.5 rounded text-[10.5px] xl:text-[11px] font-semibold border transition cursor-pointer whitespace-nowrap ${
                                          rowStagedList.length >= 2
                                            ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-300'
                                            : 'bg-white hover:bg-slate-50 text-slate-600 hover:text-indigo-700 border-slate-200 hover:border-indigo-300'
                                        }`}
                                      >
                                        {rowStagedList.length >= 2
                                          ? `분할(${rowStagedList.length})`
                                          : '분할'}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setSimTargetRowId(r.id)}
                                        title="오후 입고 기준으로 향후 10일 재고·쇼트 시뮬레이션을 확인합니다."
                                        className="px-1.5 py-0.5 rounded text-[10.5px] xl:text-[11px] font-semibold border bg-white hover:bg-blue-50 text-slate-600 hover:text-blue-700 border-slate-200 hover:border-blue-300 transition cursor-pointer whitespace-nowrap"
                                      >
                                        시뮬
                                      </button>
                                    </div>
                                  )}
                                </div>
                              );
                            })()}
                          </td>

                          {/* 현장 가용재고 (실재고 + 입고예정 - 당일예상소진) */}
                          <td
                            className="py-1.5 px-1 text-right bg-slate-50/70 font-mono"
                            title={`실재고 ${r.currentStock.toLocaleString()}${uLabel} + 입고예정 ${r.incoming.toLocaleString()}${uLabel}${
                              (Number(r.consumedSinceSnap) || 0) > 0
                                ? ` - 당일예상소진 ${Math.round(Number(r.consumedSinceSnap)).toLocaleString()}${uLabel}`
                                : ''
                            }${(r.pendingBoxes || 0) > 0 ? ` (기발주 ${r.pendingBoxes}box 포함)` : ''}`}
                          >
                            <div className="font-black text-slate-900 text-[12px] xl:text-[13px] 2xl:text-[14px] tabular-nums leading-tight">
                              {m.totalStock.toLocaleString()}
                              <span className="text-[10.5px] xl:text-[11px] text-slate-500 font-sans ml-0.5">{uLabel}</span>
                            </div>
                            <div className="text-[10px] xl:text-[10.5px] text-slate-500 font-sans font-medium leading-tight mt-0.5 break-all">
                              재{r.currentStock.toLocaleString()}+입{r.incoming.toLocaleString()}
                              {(Number(r.consumedSinceSnap) || 0) > 0 && (
                                <span className="text-amber-700">
                                  -소{Math.round(Number(r.consumedSinceSnap)).toLocaleString()}
                                </span>
                              )}
                              {(r.pendingBoxes || 0) > 0 && (
                                <span className="ml-0.5 text-emerald-700 font-bold">[기{r.pendingBoxes}]</span>
                              )}
                            </div>
                          </td>

                          {/* 일소진량 */}
                          <td className="py-1.5 px-1 text-right font-mono">
                            {m.dailyUsage > 0 ? (
                              <div className="flex flex-col items-end leading-tight">
                                <span className="font-extrabold text-slate-800 text-[12px] xl:text-[13px] 2xl:text-[14px] tabular-nums">
                                  {m.dailyUsage.toLocaleString()}
                                  <span className="text-[10.5px] xl:text-[11px] text-slate-500 font-sans ml-0.5">{uLabel}</span>
                                </span>
                                <div className="mt-0.5 flex flex-wrap items-center justify-end gap-0.5">
                                  {r.isBomDriven && (
                                    <span
                                      className="text-[9.5px] xl:text-[10px] px-1 py-[1px] rounded bg-slate-100 text-slate-600 border border-slate-200 font-sans font-bold tracking-tight"
                                      title={`오늘 GS25 수주 x 레시피 BOM 실시간 소요량: ${r.liveBomUsage?.toLocaleString()}${uLabel}/일 (엑셀 기준치: ${r.surveyDailyUsage?.toLocaleString()}${uLabel}/일)`}
                                    >
                                      BOM
                                    </span>
                                  )}
                                  {m.targetDays > 0 && m.lossRate > 1.001 && (
                                    <span
                                      className="text-[9.5px] xl:text-[10px] px-1 py-[1px] rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-mono font-bold tracking-tight"
                                      title={`${r.warehouse || '창고'} 실측 감모·로스 차등 버퍼 +${Math.round((m.lossRate - 1) * 100)}% 반영`}
                                    >
                                      +{Math.round((m.lossRate - 1) * 100)}%
                                    </span>
                                  )}
                                  <span className="text-[10px] xl:text-[10.5px] text-slate-500 font-sans font-semibold tabular-nums whitespace-nowrap">
                                    ({(Math.round((m.dailyUsage / (m.pack > 0 ? m.pack : 1)) * 10) / 10).toLocaleString()}b)
                                  </span>
                                </div>
                              </div>
                            ) : (r.suppressedSurveyDailyUsage || 0) > 0 ? (
                              <div
                                className="flex flex-col items-end leading-tight"
                                title={`최근 ${dormantDays}일 수주 BOM 소요와 재고 감소가 없어 과거 기준소진량(${r.suppressedSurveyDailyUsage}${uLabel}/일) 기반 자동발주를 차단했습니다.`}
                              >
                                <span className="text-slate-400 font-bold">0</span>
                                <span className="text-[10px] px-1 py-[1px] rounded bg-amber-50 text-amber-700 border border-amber-200 font-sans font-bold">
                                  휴면차단
                                </span>
                              </div>
                            ) : (
                              <span className="text-slate-400 font-bold">-</span>
                            )}
                          </td>

                          {/* 재고유지일 (Runway) */}
                          <td className="py-1.5 px-1 text-center border-x border-slate-100">
                            {m.isPastScheduledDeletion ? (
                              <div className="inline-flex flex-col items-center px-1.5 py-0.5 rounded-md text-[11.5px] 2xl:text-[12px] font-black bg-rose-50 text-rose-700 border border-rose-200 leading-tight">
                                <span>삭제도래</span>
                                <span className="text-[10.5px] font-bold">발주제외</span>
                              </div>
                            ) : (r.pendingBoxes || 0) > 0 && m.suggestedBoxes === 0 ? (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setPendingDetailTarget(r);
                                }}
                                title="클릭하여 기발주 상세 내역(발주일·입고예정일) 확인"
                                className="inline-flex flex-col items-center px-1.5 py-0.5 rounded-md text-[12px] 2xl:text-[12.5px] font-bold bg-slate-100 hover:bg-emerald-50 text-slate-700 hover:text-emerald-800 border border-slate-200 hover:border-emerald-300 leading-tight cursor-pointer transition"
                              >
                                <span>{m.stockDays.toFixed(1)}일</span>
                                <span className="text-[10.5px] font-semibold text-emerald-700 underline decoration-dotted">
                                  기발주 {r.pendingBoxes}b
                                </span>
                              </button>
                            ) : m.auditStatus === 'critical' ? (
                              <div className="inline-flex flex-col items-center px-1.5 py-0.5 rounded-md text-[12px] 2xl:text-[12.5px] font-black bg-rose-50 text-rose-700 border border-rose-200 leading-tight">
                                <span>{m.stockDays.toFixed(1)}일</span>
                                <span className="text-[10.5px] font-bold">임박</span>
                              </div>
                            ) : m.auditStatus === 'warning' ? (
                              <div className="inline-flex flex-col items-center px-1.5 py-0.5 rounded-md text-[12px] 2xl:text-[12.5px] font-black bg-amber-50 text-amber-800 border border-amber-200 leading-tight">
                                <span>{m.stockDays.toFixed(1)}일</span>
                                <span className="text-[10.5px] font-bold">미달</span>
                              </div>
                            ) : m.auditStatus === 'overstock' ? (
                              <div className="inline-flex flex-col items-center px-1.5 py-0.5 rounded-md text-[12px] 2xl:text-[12.5px] font-bold bg-slate-100 text-slate-600 border border-slate-200 leading-tight">
                                <span className="inline-flex items-center gap-0.5">
                                  <Lock className="w-3 h-3 text-slate-400" />
                                  {Math.round(m.stockDays)}일
                                </span>
                                <span className="text-[10.5px] font-semibold text-slate-500">과잉</span>
                              </div>
                            ) : m.auditStatus === 'pending_overlap' ? (
                              <div className="inline-flex flex-col items-center px-1.5 py-0.5 rounded-md text-[12px] 2xl:text-[12.5px] font-bold bg-slate-100 text-slate-700 border border-slate-200 leading-tight">
                                <span>{m.stockDays.toFixed(1)}일</span>
                                <span className="text-[10.5px] font-semibold text-slate-500">입고대기</span>
                              </div>
                            ) : (
                              <div className="inline-flex flex-col items-center px-1.5 py-0.5 rounded-md text-[12px] 2xl:text-[12.5px] font-bold bg-slate-50 text-slate-700 border border-slate-200 leading-tight">
                                <span>{m.stockDays.toFixed(1)}일</span>
                                <span className="text-[10.5px] font-semibold text-slate-500">적정</span>
                              </div>
                            )}
                            {/* 기발주 입고일별 미니 칩 (지연 빨강 · 오늘 주황 · 예정 초록) */}
                            {!m.isPastScheduledDeletion &&
                              (r.pendingBoxes || 0) > 0 &&
                              (() => {
                                const todayYmd = kstToday();
                                const detailList = (r.pendingDetails || []).filter(
                                  (pd) => (Number(pd.remainQty) || 0) > 0
                                );
                                if (detailList.length === 0) return null;
                                const packForChip = m.pack > 0 ? m.pack : 1;
                                const bucketMap = new Map<
                                  string,
                                  {
                                    sortKey: string;
                                    kind: 'delayed' | 'today' | 'future' | 'unknown';
                                    label: string;
                                    boxes: number;
                                    tooltipLines: string[];
                                  }
                                >();
                                for (const pd of detailList) {
                                  const u = String(pd.unit || '').trim().toLowerCase();
                                  const rem = Math.max(0, Number(pd.remainQty) || 0);
                                  const bx =
                                    u === 'box' || u === '박스' || u === 'bx' || u === 'ctn' || u === ''
                                      ? rem
                                      : Math.round((rem / packForChip) * 10) / 10;
                                  if (bx <= 0) continue;
                                  const dd = normalizeDateYmd(pd.deliveryDate || '');
                                  let bucketKey = dd || 'unknown';
                                  let kind: 'delayed' | 'today' | 'future' | 'unknown' = 'future';
                                  let label = '미정';
                                  let sortKey = dd || '9999-99-99';
                                  if (!dd) {
                                    kind = 'unknown';
                                  } else if (dd < todayYmd) {
                                    bucketKey = '__DELAYED__';
                                    kind = 'delayed';
                                    label = '지연';
                                    sortKey = '0000-00-00';
                                  } else if (dd === todayYmd) {
                                    kind = 'today';
                                    label = `오늘(${Number(dd.slice(8))})`;
                                  } else {
                                    kind = 'future';
                                    const dow = getWeekdayCharYmd(dd);
                                    label = `${Number(dd.slice(5, 7))}/${Number(dd.slice(8))}${dow ? `(${dow})` : ''}`;
                                  }
                                  const prev = bucketMap.get(bucketKey) || {
                                    sortKey,
                                    kind,
                                    label,
                                    boxes: 0,
                                    tooltipLines: [],
                                  };
                                  prev.boxes = Math.round((prev.boxes + bx) * 10) / 10;
                                  prev.tooltipLines.push(
                                    `${pd.orderNo || '-'} · 발주 ${pd.orderDate ? pd.orderDate.slice(5) : '-'} → 입고 ${dd ? dd.slice(5) : '미정'} · ${bx}b`
                                  );
                                  bucketMap.set(bucketKey, prev);
                                }
                                const chips = Array.from(bucketMap.values()).sort((a, b) =>
                                  a.sortKey.localeCompare(b.sortKey)
                                );
                                if (chips.length === 0) return null;
                                const visibleChips = chips.slice(0, 3);
                                const hiddenCount = chips.length - visibleChips.length;
                                const fullTooltip = chips
                                  .flatMap((c) => c.tooltipLines)
                                  .join('\n');
                                return (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setPendingDetailTarget(r);
                                    }}
                                    title={`기발주 입고 일정 (클릭하여 날짜·수량 수정)\n${fullTooltip}`}
                                    className="mt-1 flex flex-wrap items-center justify-center gap-0.5 max-w-full cursor-pointer group"
                                  >
                                    {visibleChips.map((c) => (
                                      <span
                                        key={`${c.sortKey}-${c.label}`}
                                        className={`inline-flex items-center px-1 py-[1px] rounded text-[9.5px] font-mono font-bold border leading-tight tabular-nums whitespace-nowrap group-hover:brightness-95 ${
                                          c.kind === 'delayed'
                                            ? 'bg-rose-50 text-rose-700 border-rose-200'
                                            : c.kind === 'today'
                                            ? 'bg-amber-50 text-amber-800 border-amber-300'
                                            : c.kind === 'future'
                                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                            : 'bg-slate-100 text-slate-600 border-slate-200'
                                        }`}
                                      >
                                        {c.label} {c.boxes}
                                      </span>
                                    ))}
                                    {hiddenCount > 0 && (
                                      <span className="px-1 py-[1px] rounded text-[9.5px] font-mono font-bold bg-slate-100 text-slate-600 border border-slate-200 leading-tight">
                                        +{hiddenCount}
                                      </span>
                                    )}
                                  </button>
                                );
                              })()}
                            {!m.isPastScheduledDeletion &&
                              m.dayQty > 0 &&
                              m.dailyUsage > 0 &&
                              m.pack > 0 &&
                              (() => {
                                const afterOrderDays =
                                  (m.totalStock + m.dayQty * m.pack) / m.dailyUsage;
                                const addedDays = Math.max(0, afterOrderDays - m.stockDays);
                                const reachesTarget =
                                  m.targetDays > 0 && afterOrderDays >= m.targetDays;
                                return (
                                  <div
                                    className={`mt-0.5 inline-flex flex-wrap items-center justify-center gap-x-0.5 px-1 py-0.2 rounded text-[10px] font-mono font-black border leading-tight max-w-full ${
                                      reachesTarget
                                        ? 'bg-blue-50 text-blue-700 border-blue-200'
                                        : 'bg-amber-50 text-amber-800 border-amber-200'
                                    }`}
                                    title={`오늘 ${m.dayQty}박스(${(
                                      m.dayQty * m.pack
                                    ).toLocaleString()}${uLabel}) 발주 반영 시 예상 유지일: ${afterOrderDays.toFixed(
                                      1
                                    )}일 (+${addedDays.toFixed(1)}일)`}
                                  >
                                    <span>➔{afterOrderDays.toFixed(1)}일</span>
                                    <span className="text-[9px] opacity-80">
                                      (+{addedDays.toFixed(1)})
                                    </span>
                                  </div>
                                );
                              })()}
                            {!hasSimStrip &&
                              rowSim &&
                              (() => {
                                const isShort = rowSim.shortageCount > 0;
                                const isWarn = !isShort && rowSim.warningCount > 0;
                                const firstWarnDay = isWarn
                                  ? rowSim.days.find((d) => d.status === 'warning')
                                  : undefined;
                                const fixBoxes =
                                  isShort &&
                                  rowSim.recommendedFix?.canFixWithNewOrder &&
                                  rowSim.recommendedFix.addBoxes > 0
                                    ? rowSim.recommendedFix.addBoxes
                                    : 0;
                                const shortLabel = rowSim.firstShortageDate
                                  ? `쇼트 ${rowSim.firstShortageDate.slice(5)}`
                                  : `쇼트 ${rowSim.shortageCount}일`;
                                const warnLabel = firstWarnDay
                                  ? `주의 ${firstWarnDay.date.slice(5)}`
                                  : `주의 ${rowSim.warningCount}일`;
                                const subLabel = isShort
                                  ? fixBoxes > 0
                                    ? `+${fixBoxes}b 보정`
                                    : `${rowSim.minBeforeDeliveryBags}${uLabel}`
                                  : `최소 ${rowSim.minClosingBags}${uLabel}`;
                                return (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setSimTargetRowId(r.id);
                                    }}
                                    title="클릭하면 10일 상세 시뮬레이션 창을 엽니다."
                                    className={`mt-1 w-full max-w-full mx-auto flex flex-col items-center px-1 py-0.5 rounded border transition cursor-pointer leading-tight ${
                                      isShort
                                        ? 'bg-rose-50/90 hover:bg-rose-100 text-rose-700 border-rose-200'
                                        : isWarn
                                        ? 'bg-amber-50/90 hover:bg-amber-100 text-amber-800 border-amber-200'
                                        : 'bg-emerald-50/80 hover:bg-emerald-100 text-emerald-700 border-emerald-200'
                                    }`}
                                  >
                                    <span className="text-[9.5px] xl:text-[10px] font-black tracking-tight leading-tight">
                                      {isShort ? shortLabel : isWarn ? warnLabel : '10일 안전'}
                                    </span>
                                    <span className="text-[9px] xl:text-[9.5px] font-mono font-bold opacity-85 leading-tight">
                                      {subLabel}
                                    </span>
                                  </button>
                                );
                              })()}
                          </td>

                          {/* 확보일수 (마스터 기준 · ±0.5일 / 직접입력 / DB저장) */}
                          <td className="py-1.5 px-0.5 text-center">
                            <div className="flex items-center justify-center gap-0.5">
                              <button
                                type="button"
                                onClick={() =>
                                  handleStepTargetDays(r.id, m.targetDays, -0.5, m.masterOrderDays)
                                }
                                className="w-4 h-4 2xl:w-5 2xl:h-5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold flex items-center justify-center transition cursor-pointer shrink-0"
                                title="확보일수 0.5일 축소"
                              >
                                <Minus size={9} />
                              </button>
                              {editingOrderDays?.id === r.id ? (
                                <input
                                  type="number"
                                  min={0}
                                  step="0.5"
                                  autoFocus
                                  value={editingOrderDays.value}
                                  onChange={(e) =>
                                    setEditingOrderDays({ id: r.id, value: e.target.value })
                                  }
                                  onBlur={() =>
                                    handleCommitOrderDaysInput(
                                      r.id,
                                      editingOrderDays.value,
                                      m.masterOrderDays
                                    )
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      handleCommitOrderDaysInput(
                                        r.id,
                                        editingOrderDays.value,
                                        m.masterOrderDays
                                      );
                                    } else if (e.key === 'Escape') {
                                      setEditingOrderDays(null);
                                    }
                                  }}
                                  className="w-9 xl:w-11 text-center px-0.5 py-0.5 text-[12px] font-mono font-black border border-blue-400 rounded bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
                                />
                              ) : (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setEditingOrderDays({
                                      id: r.id,
                                      value: m.targetDays > 0 ? String(m.targetDays) : '0',
                                    })
                                  }
                                  className={`font-mono font-black text-[12px] xl:text-[13px] 2xl:text-[14px] min-w-[24px] text-center px-0.5 rounded hover:bg-blue-50 transition cursor-pointer ${
                                    m.targetDays > 0 ? 'text-slate-800' : 'text-slate-400'
                                  }`}
                                  title="클릭하여 확보일수 직접 입력"
                                >
                                  {formatOrderDays(m.targetDays)}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  handleStepTargetDays(r.id, m.targetDays, 0.5, m.masterOrderDays)
                                }
                                className="w-4 h-4 2xl:w-5 2xl:h-5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold flex items-center justify-center transition cursor-pointer shrink-0"
                                title="확보일수 0.5일 가산"
                              >
                                <Plus size={9} />
                              </button>
                            </div>
                            <div className="flex flex-wrap items-center justify-center gap-0.5 mt-0.5 leading-tight">
                              <span
                                className="text-[11px] 2xl:text-[11.5px] text-slate-600 font-mono font-bold"
                                title={
                                  m.targetDays > 0
                                    ? `확보일수 ${formatOrderDays(m.targetDays)} 기준 목표재고 (일소진 × 확보일수 × 로스율 = ${m.targetStock.toLocaleString()}${uLabel})`
                                    : '확보일수 미설정'
                                }
                              >
                                {m.targetDays > 0 ? `목표 ${m.targetStock.toLocaleString()}${uLabel}` : '미설정'}
                              </span>
                              {m.targetDays !== m.masterOrderDays && (
                                <span
                                  className="text-[10.5px] text-indigo-600 font-mono font-bold"
                                  title="품목 마스터(DB) 기본 확보일수"
                                >
                                  (기본 {formatOrderDays(m.masterOrderDays)})
                                </span>
                              )}
                              {itemTargetDaysOverrides[r.id] !== undefined &&
                                itemTargetDaysOverrides[r.id] !== m.masterOrderDays && (
                                  <button
                                    type="button"
                                    disabled={savingOrderDaysId === r.id}
                                    onClick={() => handleSaveOrderDays(r, m.targetDays)}
                                    className="px-1 py-[1px] rounded bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white text-[10.5px] font-black transition cursor-pointer"
                                    title="수정한 확보일수를 품목 마스터(DB)에 영구 저장"
                                  >
                                    {savingOrderDaysId === r.id ? '저장중' : 'DB저장'}
                                  </button>
                                )}
                            </div>
                          </td>

                          {/* 요일 발주수량 (추천치 대비 확정) */}
                          <td className="py-1.5 px-1.5 text-right border-x border-slate-100">
                            <div className="flex flex-col items-end gap-0.5">
                              {m.isConfirmedOnTargetDay ? (
                                <div className="flex flex-col items-end gap-0.5 max-w-full">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setPendingDetailTarget(r);
                                    }}
                                    className="text-[11px] 2xl:text-[11.5px] font-black text-emerald-900 bg-emerald-100 hover:bg-emerald-200 border border-emerald-300 hover:border-emerald-400 px-1.5 py-[1px] rounded-full font-sans leading-tight truncate max-w-full cursor-pointer transition shadow-2xs"
                                    title={
                                      m.splitScheduleLegs.length >= 2
                                        ? `총 ${m.splitScheduleLegs.reduce((s, l) => s + l.boxes, 0)}b 분할발주 · ${m.splitScheduleLegs
                                            .map((l) => {
                                              const odTxt = l.orderDate
                                                ? `${l.orderDate.slice(5).replace('-', '/')}(${getWeekdayCharYmd(l.orderDate)})`
                                                : '미정';
                                              const ddTxt =
                                                l.deliveryDates.length > 0
                                                  ? ` (입고 ${l.deliveryDates.map((d) => d.slice(5).replace('-', '/')).join(', ')})`
                                                  : '';
                                              return `발주 ${odTxt} ${l.boxes}b${ddTxt}${l.orderNos.length > 0 ? ` [${l.orderNos.join(', ')}]` : ''}`;
                                            })
                                            .join(' / ')}\n클릭하여 발주일·입고예정일 상세 보기`
                                        : `클릭하여 발주일·입고예정일 상세 보기 (${m.confirmedTodayOrderNos.join(', ') || '전표발행완료'})`
                                    }
                                  >
                                    ✅ 금일확정 {m.confirmedTodayBoxes}b
                                  </button>
                                  {m.splitScheduleLegs.length >= 2 && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setPendingDetailTarget(r);
                                      }}
                                      className="text-[9.5px] leading-tight text-slate-600 hover:text-emerald-800 font-semibold font-sans text-right max-w-full break-keep cursor-pointer"
                                      title={`분할발주 합계 ${m.splitScheduleLegs.reduce((s, l) => s + l.boxes, 0)}b — 클릭하여 수정`}
                                    >
                                      <span className="text-indigo-600 font-bold mr-0.5">분할</span>
                                      {m.splitScheduleLegs.map((l, idx) => {
                                        const odLabel = l.orderDate
                                          ? l.orderDate.slice(5).replace('-', '/')
                                          : '미정';
                                        return (
                                          <React.Fragment key={`${l.orderDate || 'none'}-${idx}`}>
                                            {idx > 0 && <span className="text-slate-300 mx-0.5">·</span>}
                                            <span
                                              className={
                                                l.isCurrent
                                                  ? 'text-emerald-800 font-black'
                                                  : 'text-slate-500 font-semibold'
                                              }
                                            >
                                              {odLabel} {l.boxes}b
                                            </span>
                                          </React.Fragment>
                                        );
                                      })}
                                    </button>
                                  )}
                                </div>
                              ) : (r.pendingBoxes || 0) > 0 ? (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setPendingDetailTarget(r);
                                  }}
                                  className="text-[11px] 2xl:text-[11.5px] font-black text-emerald-800 bg-emerald-100 hover:bg-emerald-200 border border-emerald-300 hover:border-emerald-400 px-1.5 py-[1px] rounded-full font-sans leading-tight truncate max-w-full cursor-pointer transition shadow-2xs"
                                  title={`클릭하여 발주일·입고예정일 상세 보기 (${(r.pendingOrderNos || []).join(', ') || '전표발행완료'})`}
                                >
                                  ✅ 기발주 {r.pendingBoxes}b
                                </button>
                              ) : m.week[dayIdx] > 0 && m.dayQty !== m.week[dayIdx] ? (
                                <span className="text-[11px] 2xl:text-[11.5px] font-bold text-slate-600 bg-slate-100 px-1.5 py-[1px] rounded font-mono leading-tight">
                                  자동계산 {m.week[dayIdx]}b
                                </span>
                              ) : null}
                              <div className="inline-flex items-center justify-end bg-white border border-slate-200 rounded-lg p-0.5 shadow-2xs gap-0">
                                <button
                                  type="button"
                                  disabled={m.isPastScheduledDeletion || m.dayQty <= 0}
                                  onClick={() => handleDayQtyChange(r, m, String(Math.max(0, m.dayQty - 1)))}
                                  className="w-[18px] xl:w-5 h-6 shrink-0 flex items-center justify-center rounded text-xs font-black text-slate-500 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-30 disabled:cursor-not-allowed transition cursor-pointer"
                                  title="1박스 감소"
                                  aria-label={`${r.name} 발주수량 1박스 감소`}
                                >
                                  -
                                </button>
                                <input
                                  type="number"
                                  min={0}
                                  value={m.dayQty}
                                  disabled={m.isPastScheduledDeletion}
                                  onFocus={(e) => e.currentTarget.select()}
                                  onChange={(e) => handleDayQtyChange(r, m, e.target.value)}
                                  className={`w-9 xl:w-11 2xl:w-13 text-right px-0.5 py-0.5 bg-white border rounded text-[12px] xl:text-[13px] 2xl:text-[14px] font-black font-mono focus:outline-none focus:ring-2 disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed ${
                                    r.changeover &&
                                    (r.changeover.bucket === 'delete_exclusive' ||
                                      r.changeover.bucket === 'renewal_phaseout') &&
                                    r.changeover.maxBoxesToCutoff !== null &&
                                    r.changeover.maxBoxesToCutoff !== undefined &&
                                    m.dayQty > r.changeover.maxBoxesToCutoff
                                      ? 'border-rose-500 bg-rose-50 ring-1 ring-rose-300 text-rose-900 focus:ring-rose-500'
                                      : isRowStaged
                                      ? 'border-blue-500 ring-1 ring-blue-300 text-blue-950 focus:ring-blue-500'
                                      : (r.pendingBoxes || 0) > 0
                                      ? 'border-emerald-300 text-emerald-950 focus:ring-emerald-500'
                                      : 'border-amber-300 text-amber-950 focus:ring-amber-500'
                                  }`}
                                />
                                <button
                                  type="button"
                                  disabled={m.isPastScheduledDeletion}
                                  onClick={() => handleDayQtyChange(r, m, String(m.dayQty + 1))}
                                  className="w-[18px] xl:w-5 h-6 shrink-0 flex items-center justify-center rounded text-xs font-black text-slate-600 hover:bg-blue-50 hover:text-blue-700 disabled:opacity-30 disabled:cursor-not-allowed transition cursor-pointer"
                                  title="1박스 추가"
                                  aria-label={`${r.name} 발주수량 1박스 증가`}
                                >
                                  +
                                </button>
                                <span className="hidden xl:inline text-[10.5px] font-black text-amber-950 pr-0.5">b</span>
                              </div>
                              {r.changeover &&
                                (() => {
                                  const co = r.changeover;
                                  const isCapped =
                                    co.bucket === 'delete_exclusive' ||
                                    co.bucket === 'renewal_phaseout';
                                  const overCap =
                                    isCapped &&
                                    co.maxBoxesToCutoff !== null &&
                                    co.maxBoxesToCutoff !== undefined &&
                                    m.dayQty > co.maxBoxesToCutoff;
                                  const sharedDropWarn =
                                    co.bucket === 'shared_change' &&
                                    co.dropPct >= 15 &&
                                    m.dayQty > m.suggestedBoxes &&
                                    m.dayQty > 0;
                                  if (overCap) {
                                    return (
                                      <div
                                        className="mt-0.5 text-[9.5px] xl:text-[10px] font-black text-rose-700 bg-rose-50 border border-rose-200 rounded px-1 py-0.2 leading-tight text-center max-w-full"
                                        title={`${co.cutoffDate} 종료 예정 전용 자재 — 종료 전 필요 상한 ${co.maxBoxesToCutoff}박스 초과 (불용·폐기 주의)`}
                                      >
                                        ⚠ 상한 {co.maxBoxesToCutoff}b 초과
                                      </div>
                                    );
                                  }
                                  if (sharedDropWarn) {
                                    return (
                                      <div
                                        className="mt-0.5 text-[9.5px] xl:text-[10px] font-bold text-amber-800 bg-amber-50 border border-amber-200 rounded px-1 py-0.2 leading-tight text-center max-w-full"
                                        title={`${co.cutoffDate} 이후 소요량 -${co.dropPct}% 하락 예정 — 추천(${m.suggestedBoxes}b) 초과 발주 주의`}
                                      >
                                        ⚠ -{co.dropPct}% 감량주의
                                      </div>
                                    );
                                  }
                                  return null;
                                })()}
                            </div>
                          </td>

                          {/* 봉단가 / 박스단가 + 입수량 */}
                          <td
                            className="py-1.5 px-1 text-right font-mono text-slate-800 font-bold leading-tight"
                            title={`${uLabel}단가: ₩${r.bagPrice.toLocaleString()} / 입수: ${m.pack}${uLabel} / 박스단가: ₩${calcBoxPrice(r.bagPrice, m.pack).toLocaleString()}`}
                          >
                            <div className="flex flex-wrap items-center justify-end gap-x-1 gap-y-0.5">
                              <span className="text-[11.5px] xl:text-[12.5px] 2xl:text-[13.5px] tabular-nums">
                                {r.bagPrice > 0 ? (
                                  `₩${r.bagPrice.toLocaleString()}`
                                ) : (
                                  <span className="text-[10.5px] font-sans text-amber-600">미등록</span>
                                )}
                              </span>
                              <span className="text-[9.5px] xl:text-[10.5px] font-sans font-bold px-1 rounded bg-slate-100 text-slate-600 border border-slate-200 whitespace-nowrap">
                                {m.pack > 0 ? `${m.pack}입` : '-'}
                              </span>
                            </div>
                            {r.bagPrice > 0 && m.pack > 0 && (
                              <div className="text-[10px] xl:text-[11px] font-medium text-slate-500 mt-0.5 tabular-nums">
                                박₩{calcBoxPrice(r.bagPrice, m.pack).toLocaleString()}
                              </div>
                            )}
                          </td>

                          {/* 발주금액 */}
                          <td
                            className={`py-1.5 px-1 text-right font-black font-mono text-[11px] xl:text-[12.5px] 2xl:text-[13.5px] tabular-nums whitespace-nowrap ${
                              currentDayStaged.count > 0 && !isRowStaged
                                ? 'text-slate-400 line-through decoration-slate-300'
                                : isRowStaged
                                ? 'text-blue-950'
                                : 'text-slate-900'
                            }`}
                            title={
                              currentDayStaged.count > 0 && !isRowStaged
                                ? `미선택 제외됨 (추천금액: ₩${Math.round(m.amount).toLocaleString()})`
                                : `₩${Math.round(m.amount).toLocaleString()}`
                            }
                          >
                            ₩{Math.round(m.amount).toLocaleString()}
                          </td>

                          {/* 계산근거 팝오버 + 품목 삭제 버튼 */}
                          <td className="py-1.5 px-0.5 text-center relative">
                            <div className="inline-flex flex-wrap items-center justify-center gap-0.5">
                              <button
                                type="button"
                                onClick={() => setActiveBriefingId(isBriefingOpen ? null : r.id)}
                                className={`px-1 py-0.5 rounded-md text-[11px] xl:text-[12px] font-black transition cursor-pointer border ${
                                  isBriefingOpen
                                    ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                                    : 'bg-blue-50 text-blue-700 hover:bg-blue-100 border-blue-200'
                                }`}
                                title="클릭하여 4줄 정밀 계산 근거를 확인합니다."
                              >
                                💡
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteRow(r)}
                                className="p-0.5 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 border border-transparent hover:border-rose-200 transition cursor-pointer"
                                title={`[${r.name}] 발주 및 재고조회 목록에서 삭제`}
                                aria-label={`${r.name} 삭제`}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>

                            {/* 4줄 계산 근거 팝오버 카드 */}
                            {isBriefingOpen && (
                              <div className="absolute right-0 top-full mt-1.5 w-80 sm:w-96 bg-white rounded-2xl shadow-xl border border-blue-200 p-3.5 z-50 text-left animate-in fade-in slide-in-from-top-1">
                                <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-100">
                                  <div className="text-xs font-black text-slate-800 flex items-center gap-1.5">
                                    <Sparkles className="w-3.5 h-3.5 text-blue-600" />
                                    <span>[{r.name}] 정밀 계산 근거</span>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => setActiveBriefingId(null)}
                                    className="p-1 rounded-md text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition cursor-pointer"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                </div>

                                <div className="space-y-1.5 text-xs">
                                  <div className="p-2 rounded-lg bg-slate-50 border border-slate-100 text-slate-700">
                                    <div className="font-bold text-slate-900">① 현장 총 가용재고</div>
                                    <div className="text-[11.5px] text-slate-600 font-mono mt-0.5">
                                      실재고 {r.currentStock}{uLabel} + 입고예정 {r.incoming}{uLabel}
                                      {(Number(r.consumedSinceSnap) || 0) > 0
                                        ? ` - 당일예상소진 ${Number(r.consumedSinceSnap).toLocaleString()}${uLabel}`
                                        : ''}{' '}
                                      = <strong>{m.totalStock.toLocaleString()}{uLabel}</strong>
                                      <span className="ml-1 text-blue-700 font-bold">(Runway: {m.stockDays.toFixed(1)}일치)</span>
                                    </div>
                                  </div>

                                  <div className="p-2 rounded-lg bg-slate-50 border border-slate-100 text-slate-700">
                                    <div className="font-bold text-slate-900">② 일소진량 및 확보일수</div>
                                    <div className="text-[11.5px] text-slate-600 font-mono mt-0.5">
                                      일평균 {m.dailyUsage.toLocaleString()}{uLabel}/일 × 발주 {formatOrderDays(m.targetDays)}
                                      {m.targetDays !== m.masterOrderDays && (
                                        <span className="text-indigo-600 font-bold">
                                          {' '}(기준 {formatOrderDays(m.masterOrderDays)}
                                          {strategyMode === 'tight' && m.minFloorDays > 0
                                            ? ` · 하한 ${formatOrderDays(m.minFloorDays)}`
                                            : ''}
                                          )
                                        </span>
                                      )}
                                      {m.targetDays > 0 && m.lossRate > 1.001 && (
                                        <span className="text-emerald-700 font-bold">
                                          {' '}(+{Math.round((m.lossRate - 1) * 100)}% {r.warehouse || '창고'} 버퍼)
                                        </span>
                                      )}
                                    </div>
                                  </div>

                                  <div className="p-2 rounded-lg bg-slate-50 border border-slate-100 text-slate-700">
                                    <div className="font-bold text-slate-900">③ 안전재고 목표 대비 부족분</div>
                                    <div className="text-[11.5px] text-slate-600 font-mono mt-0.5">
                                      목표 {m.targetStock.toLocaleString()}{uLabel} - 가용 {m.totalStock.toLocaleString()}{uLabel} ={' '}
                                      <strong className="text-rose-600 font-bold">{m.shortageBags.toLocaleString()}{uLabel} 부족</strong>
                                    </div>
                                  </div>

                                  <div className="p-2 rounded-lg bg-blue-50/70 border border-blue-200 text-blue-900">
                                    <div className="font-black text-blue-950">④ 박스 입수 단위 올림 추천</div>
                                    <div className="text-[11.5px] font-mono mt-0.5">
                                      부족분 ÷ 입수({m.pack}{uLabel}) ➔ 올림{' '}
                                      <strong className="text-blue-700 font-black">[{m.suggestedBoxes}박스]</strong>
                                      <span className="block text-[11px] text-slate-500 font-sans mt-0.5">
                                        오늘({DAY_CHARS[dayIdx]}요일) 남은 납품일 가중 배정: <strong>{m.week[dayIdx]}박스</strong>
                                      </span>
                                    </div>
                                  </div>
                                </div>
                              </div>
                            )}
                          </td>
                        </tr>
                        {hasSimStrip && rowSim && (() => {
                          const isShort = rowSim.shortageCount > 0;
                          const isWarn = !isShort && rowSim.warningCount > 0;
                          const firstWarnDay = isWarn
                            ? rowSim.days.find((d) => d.status === 'warning')
                            : undefined;
                          const firstShortDay = isShort
                            ? rowSim.days.find((d) => d.status === 'shortage')
                            : undefined;
                          const fix = rowSim.recommendedFix;
                          const canQuickFix = Boolean(fix?.canFixWithNewOrder && fix.addBoxes > 0);
                          const maxScaleBags = Math.max(
                            1,
                            ...rowSim.days.map((d) => Math.max(0, d.closingBags)),
                            rowSim.days[0]?.openingBags || 0,
                            (Number(r.dailyUsage) || 1) * 3
                          );
                          const stripWeekInputs = getItemWeekSimInputs(r);
                          const stripConfirmedDates = weekDates.filter((_, i) =>
                            Boolean(stripWeekInputs.confirmedDayFlags[i])
                          );
                          const stripRollingPlan = buildRollingWeekPlan({
                            row: r,
                            startDate: simStartDate,
                            minSafetyDays: strategyMode === 'tight' ? 1.0 : strategyMode === 'safety' ? 2.0 : 1.25,
                            arrivalMode: 'afternoon',
                            usageMultiplier: 1.0,
                            weekdayFactors: simUseWeekdayPattern ? liveBomMeta.weekdayFactors : undefined,
                            confirmedOrderDates: stripConfirmedDates,
                            useWarehouseBuffer: strategyMode !== 'tight',
                          });
                          const stripRollingDays = stripRollingPlan.days.filter((d) => {
                            const isSun = d.weekday === '일';
                            if (!isSun) return true;
                            const wkIdx = weekDates.indexOf(d.orderDate);
                            const hasConf =
                              wkIdx >= 0 && (Number(stripWeekInputs.confirmedWeekBoxes[wkIdx]) || 0) > 0;
                            const hasPlan =
                              wkIdx >= 0 && (Number(stripWeekInputs.unconfirmedWeekBoxes[wkIdx]) || 0) > 0;
                            return hasConf || hasPlan || d.recommendedBoxes > 0;
                          });
                          const stripHasSeven = stripRollingDays.length >= 7;
                          return (
                            <tr
                              className={`!border-t-0 border-l-4 border-b border-slate-200/90 transition-colors ${
                                isRowStaged
                                  ? 'border-l-blue-600 bg-blue-50/40'
                                  : idx % 2 === 0
                                  ? 'border-l-transparent bg-white'
                                  : 'border-l-transparent bg-slate-50/35'
                              }`}
                            >
                              <td colSpan={14} className="pl-[4.6%] pr-2 pt-0 pb-2">
                                <div className="flex items-center gap-2 w-full">
                                  {/* 좌측: 차분한 상태 지표 + 원클릭 영상 재생 */}
                                  <div className="shrink-0 w-[124px] xl:w-[144px] flex items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setSimAutoPlay(false);
                                        setSimTargetRowId(r.id);
                                      }}
                                      className={`min-w-0 inline-flex items-center gap-1 text-[11px] xl:text-[11.5px] cursor-pointer group text-left whitespace-nowrap ${
                                        isShort
                                          ? 'text-rose-700 font-bold'
                                          : isWarn
                                          ? 'text-amber-700 font-semibold'
                                          : 'text-slate-500 font-medium'
                                      }`}
                                      title={
                                        fix?.message
                                          ? `${fix.message}\n클릭하면 10일 상세 시뮬레이션 창을 엽니다.`
                                          : '클릭하면 10일 상세 시뮬레이션 창을 엽니다.'
                                      }
                                    >
                                      <span
                                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                          isShort
                                            ? 'bg-rose-500'
                                            : isWarn
                                            ? 'bg-amber-400'
                                            : 'bg-emerald-500/80'
                                        }`}
                                      />
                                      <span className="group-hover:underline">
                                        {isShort
                                          ? `${firstShortDay?.date.slice(5) || ''}(${firstShortDay?.weekday || ''}) 쇼트`
                                          : isWarn
                                          ? `${firstWarnDay?.date.slice(5) || ''}(${firstWarnDay?.weekday || ''}) 주의`
                                          : '10일 안전'}
                                      </span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setSimAutoPlay(true);
                                        setSimTargetRowId(r.id);
                                      }}
                                      className="shrink-0 inline-flex items-center gap-0.5 rounded-md border border-indigo-200 bg-indigo-50/90 hover:bg-indigo-600 hover:text-white hover:border-indigo-600 text-indigo-700 px-1.5 py-0.5 text-[10px] font-extrabold transition cursor-pointer whitespace-nowrap"
                                      title="추천 발주량 vs 미발주 10일 시뮬레이션 애니메이션 재생"
                                      aria-label={`${r.name} 시뮬레이션 재생`}
                                    >
                                      <Play className="w-2.5 h-2.5 fill-current" />
                                      <span>재생</span>
                                    </button>
                                  </div>

                                  {/* 중앙: 재고 수위 파형이 반영된 일체형 10일 게이지 트랙 */}
                                  <div
                                    onClick={() => setSimTargetRowId(r.id)}
                                    className="flex-1 min-w-0 grid grid-cols-10 divide-x divide-slate-200/70 rounded-lg border border-slate-200/80 bg-slate-50/60 overflow-hidden h-9 xl:h-8 cursor-pointer hover:border-slate-300 transition-colors"
                                    title="클릭하면 10일 상세 시뮬레이션 창을 엽니다."
                                  >
                                    {rowSim.days.map((d, dIdx) => {
                                      const dayShort = d.status === 'shortage';
                                      const dayWarn = d.status === 'warning';
                                      const hasIncoming = d.totalIncomingBoxes > 0;
                                      const isFirstShort = firstShortDay?.date === d.date;
                                      const dayNum = Number(d.date.slice(8, 10));
                                      const shortVal =
                                        d.beforeDeliveryBags < 0 ? d.beforeDeliveryBags : d.closingBags;
                                      const fillPct =
                                        d.closingBags <= 0
                                          ? 0
                                          : Math.min(100, Math.max(14, Math.round((d.closingBags / maxScaleBags) * 100)));
                                      return (
                                        <div
                                          key={d.date}
                                          className={`relative h-full px-0.5 xl:px-1.5 flex flex-col xl:flex-row items-center justify-center xl:justify-between gap-0 xl:gap-0.5 leading-tight select-none min-w-0 ${
                                            dIdx === 0 ? 'bg-indigo-50/45' : ''
                                          }`}
                                          title={`${d.date}(${d.weekday}) | 기초 ${d.openingBags}${uLabel} · 입고 +${d.totalIncomingBoxes}b(${d.totalIncomingBags}${uLabel}) · 소진 -${d.expectedUsageBags}${uLabel} · 기말 ${d.closingBags}${uLabel} (${d.remainingDays}일치)`}
                                        >
                                          {/* 배경 수위 게이지 (상태별 색상 구분: 입고=블루, 여유=민트, 주의=앰버, 쇼트=로즈) */}
                                          {dayShort ? (
                                            <div
                                              className={`absolute inset-0 pointer-events-none ${
                                                isFirstShort
                                                  ? 'bg-rose-500/[0.22] border-b-2 border-rose-600'
                                                  : 'bg-rose-400/[0.10] border-b-2 border-rose-300'
                                              }`}
                                            />
                                          ) : (
                                            <div
                                              style={{ height: `${fillPct}%` }}
                                              className={`absolute inset-x-0 bottom-0 pointer-events-none transition-all ${
                                                hasIncoming
                                                  ? 'bg-sky-500/[0.20] border-t-2 border-sky-500/85'
                                                  : dayWarn
                                                  ? 'bg-amber-400/[0.28] border-t-2 border-amber-500'
                                                  : 'bg-emerald-500/[0.16] border-t-2 border-emerald-500/65'
                                              }`}
                                            />
                                          )}

                                          {/* 날짜 · 요일 */}
                                          <span
                                            className={`relative z-[1] text-[10px] xl:text-[11px] whitespace-nowrap ${
                                              dIdx === 0
                                                ? 'text-indigo-700 font-extrabold'
                                                : d.weekday === '일'
                                                ? 'text-rose-400/90 font-medium'
                                                : d.weekday === '토'
                                                ? 'text-sky-600/80 font-medium'
                                                : 'text-slate-600'
                                            }`}
                                          >
                                            {dayNum}({d.weekday})
                                          </span>

                                          {/* 핵심 수치: 입고(+Nb) / 쇼트(-N) / 기말재고 */}
                                          <span className="relative z-[1] font-mono tabular-nums whitespace-nowrap">
                                            {hasIncoming ? (
                                              <span className="px-1 py-[1px] rounded bg-sky-600 text-white text-[9.5px] xl:text-[10px] font-bold shadow-2xs">
                                                +{d.totalIncomingBoxes}b
                                              </span>
                                            ) : dayShort ? (
                                              <span
                                                className={`text-[10.5px] xl:text-[11.5px] ${
                                                  isFirstShort
                                                    ? 'font-extrabold text-rose-800'
                                                    : 'font-semibold text-rose-600'
                                                }`}
                                              >
                                                {shortVal}
                                              </span>
                                            ) : dayWarn ? (
                                              <span className="text-[10.5px] xl:text-[11px] font-bold text-amber-900">
                                                {d.closingBags}
                                              </span>
                                            ) : (
                                              <span className="text-[10.5px] xl:text-[11px] font-medium text-emerald-800/85">
                                                {d.closingBags}
                                              </span>
                                            )}
                                          </span>
                                        </div>
                                      );
                                    })}
                                  </div>

                                  {/* 우측 중앙: 롤링 7일 발주 미니 매트릭스 (오늘부터 6~7일 연속 진행 + 1.25일 방어 자동추천) */}
                                  <div
                                    onClick={() => setSimTargetRowId(r.id)}
                                    className={`shrink-0 flex items-center h-9 xl:h-8 rounded-lg border border-slate-200/90 bg-white overflow-hidden cursor-pointer hover:border-indigo-300 hover:shadow-2xs transition-all ${
                                      stripHasSeven ? 'w-[224px] xl:w-[252px]' : 'w-[192px] xl:w-[216px]'
                                    }`}
                                    title={`롤링 7일 발주 수량 (기준: 최소 1.25일치 · 방어선 ${stripRollingPlan.safetyFloorBags}${uLabel} · 추천합계 ${stripRollingPlan.totalBoxes}b)\n클릭하면 시뮬레이션 창에서 상세 확인·적용할 수 있습니다.`}
                                  >
                                    <div
                                      className={`w-full h-full grid divide-x divide-slate-200/70 ${
                                        stripHasSeven ? 'grid-cols-7' : 'grid-cols-6'
                                      }`}
                                    >
                                      {stripRollingDays.map((rd, rIdx) => {
                                        const wkIdx = weekDates.indexOf(rd.orderDate);
                                        const isConfirmed =
                                          rd.isConfirmed ||
                                          (wkIdx >= 0 && Boolean(stripWeekInputs.confirmedDayFlags[wkIdx]));
                                        const isActiveDay = rd.orderDate === currentDayDate;
                                        const confQty =
                                          wkIdx >= 0
                                            ? Number(stripWeekInputs.confirmedWeekBoxes[wkIdx]) || 0
                                            : 0;
                                        const confLegs =
                                          wkIdx >= 0 ? stripWeekInputs.confirmedWeekLegs[wkIdx] || [] : [];
                                        const unconfQty =
                                          wkIdx >= 0
                                            ? Number(stripWeekInputs.unconfirmedWeekBoxes[wkIdx]) || 0
                                            : 0;
                                        const unconfLegs =
                                          wkIdx >= 0
                                            ? stripWeekInputs.unconfirmedWeekSplitLegs[wkIdx] || []
                                            : [];
                                        const isSplitUnconf = !isConfirmed && unconfLegs.length >= 2;
                                        const recQty = rd.recommendedBoxes;
                                        const hasPlanned = !isConfirmed && unconfQty > 0;
                                        const hasRecOnly = !isConfirmed && !hasPlanned && recQty > 0;
                                        const isUnderRec =
                                          !isConfirmed && hasPlanned && recQty > unconfQty;

                                        let cellBg = 'bg-slate-100/65 text-slate-300';
                                        let topBar = '';
                                        let valueText = '';
                                        let valueClass = 'text-[9.5px] font-medium';
                                        let dayLabelClass = 'text-[8.5px] font-bold opacity-80';
                                        const arrText =
                                          rd.isAllowedOrderDay && rd.arrivalDate
                                            ? ` → ${rd.arrivalDate.slice(5)}(${rd.arrivalWeekday}) 입고`
                                            : '';
                                        let tooltip = `${rd.orderDate.slice(5)}(${rd.weekday})${arrText}`;

                                        if (isConfirmed) {
                                          if (confQty > 0) {
                                            cellBg = 'bg-slate-800 text-white';
                                            topBar = 'shadow-[inset_0_2px_0_0_#34d399]';
                                            valueText = `${confQty}b`;
                                            valueClass = 'text-[10px] font-black font-mono tabular-nums text-white';
                                            dayLabelClass = 'text-[8.5px] font-bold text-slate-300';
                                            const legStr =
                                              confLegs.length > 0
                                                ? ` (${confLegs
                                                    .map((l) => `${l.deliveryDate ? l.deliveryDate.slice(5) : '미정'} ${l.boxes}b`)
                                                    .join(' · ')})`
                                                : '';
                                            tooltip += ` · 확정 ${confQty}b${legStr}`;
                                          } else {
                                            cellBg = 'bg-slate-100 text-slate-400';
                                            valueText = '확';
                                            valueClass = 'text-[9px] font-semibold text-slate-400';
                                            dayLabelClass = 'text-[8.5px] font-semibold text-slate-400';
                                            tooltip += ' · 확정 (0b)';
                                          }
                                        } else if (isSplitUnconf) {
                                          cellBg = 'bg-indigo-600 text-white';
                                          topBar = 'shadow-[inset_0_2px_0_0_#a5b4fc]';
                                          valueText = `${unconfQty}b`;
                                          valueClass = 'text-[10px] font-black font-mono tabular-nums text-white';
                                          dayLabelClass = 'text-[8.5px] font-bold text-indigo-200';
                                          tooltip += ` · 분할 예정 ${unconfQty}b (${unconfLegs
                                            .map((l) => `${l.deliveryDate.slice(5)} ${l.boxes}b`)
                                            .join(' · ')})${recQty > 0 ? ` / 1.25일 추천 ${recQty}b` : ''}`;
                                        } else if (hasPlanned) {
                                          cellBg = isUnderRec
                                            ? 'bg-amber-50 text-amber-950'
                                            : 'bg-sky-50 text-sky-900';
                                          topBar = isUnderRec
                                            ? 'shadow-[inset_0_2px_0_0_#f59e0b]'
                                            : isActiveDay
                                            ? 'shadow-[inset_0_2px_0_0_#0284c7,inset_0_-2px_0_0_#4f46e5]'
                                            : 'shadow-[inset_0_2px_0_0_#0ea5e9]';
                                          valueText = `${unconfQty}b`;
                                          valueClass = isUnderRec
                                            ? 'text-[10px] font-black font-mono tabular-nums text-amber-900'
                                            : 'text-[10px] font-extrabold font-mono tabular-nums text-sky-900';
                                          dayLabelClass = isUnderRec
                                            ? 'text-[8.5px] font-bold text-amber-700'
                                            : 'text-[8.5px] font-bold text-sky-600';
                                          tooltip += ` · 예정 ${unconfQty}b${
                                            recQty > 0 ? ` (1.25일 방어 추천 ${recQty}b)` : ''
                                          }`;
                                        } else if (hasRecOnly) {
                                          // 계획 0b인데 롤링 1.25일 방어 자동추천 수량이 있는 날!
                                          cellBg = 'bg-indigo-50/85 text-indigo-900';
                                          topBar = isActiveDay
                                            ? 'shadow-[inset_0_2px_0_0_#6366f1,inset_0_-2px_0_0_#4338ca]'
                                            : 'shadow-[inset_0_2px_0_0_#818cf8]';
                                          valueText = `${recQty}b`;
                                          valueClass = 'text-[10px] font-extrabold font-mono tabular-nums text-indigo-700';
                                          dayLabelClass = 'text-[8.5px] font-bold text-indigo-600';
                                          tooltip += ` · 1.25일 방어 자동추천 ${recQty}b (현재 입력 0b · 클릭하여 적용)`;
                                        } else if (rd.isAllowedOrderDay) {
                                          cellBg = isActiveDay ? 'bg-indigo-50/45 text-indigo-800' : 'bg-white text-slate-500';
                                          topBar = isActiveDay ? 'shadow-[inset_0_-2px_0_0_#4f46e5]' : '';
                                          valueText = isActiveDay ? '-' : '·';
                                          valueClass = isActiveDay
                                            ? 'text-[10px] font-bold text-indigo-400'
                                            : 'text-[10px] font-bold text-slate-300';
                                          dayLabelClass =
                                            rIdx === 0 || isActiveDay
                                              ? 'text-[8.5px] font-extrabold text-indigo-700'
                                              : 'text-[8.5px] font-semibold text-slate-500';
                                          tooltip += ' · 발주 가능 (0b, 방어선 충족)';
                                        } else {
                                          topBar = isActiveDay ? 'shadow-[inset_0_-2px_0_0_#cbd5e1]' : '';
                                          tooltip += ' · 발주 불가 요일';
                                        }

                                        return (
                                          <div
                                            key={`${r.id}-roll-${rd.orderDate}`}
                                            className={`h-full flex flex-col items-center justify-center leading-none gap-[2px] select-none px-0.5 ${cellBg} ${topBar}`}
                                            title={tooltip}
                                          >
                                            <span className={dayLabelClass}>{rd.weekday}</span>
                                            <span className={valueClass}>{valueText || '\u00A0'}</span>
                                          </div>
                                        );
                                      })}
                                    </div>
                                  </div>

                                  {/* 우측: 최저 재고 또는 즉시 보정 */}
                                  <div className="shrink-0 w-[72px] xl:w-[86px] flex justify-end">
                                    {canQuickFix && fix ? (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          const simInputs = getItemWeekSimInputs(r);
                                          const curBoxes =
                                            fix.targetOrderDowIdx >= 0
                                              ? simInputs.unconfirmedWeekBoxes[fix.targetOrderDowIdx] || 0
                                              : 0;
                                          handleApplySimDayBoxes(fix.targetOrderDate, r.id, curBoxes + fix.addBoxes);
                                        }}
                                        className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold shadow-2xs transition cursor-pointer whitespace-nowrap"
                                        title={fix.message}
                                      >
                                        +{fix.addBoxes}b 보정
                                      </button>
                                    ) : (
                                      <span
                                        onClick={() => setSimTargetRowId(r.id)}
                                        className={`text-[11px] font-mono tabular-nums cursor-pointer whitespace-nowrap ${
                                          isShort
                                            ? 'text-rose-600 font-semibold'
                                            : isWarn
                                            ? 'text-amber-700 font-medium'
                                            : 'text-slate-400'
                                        }`}
                                        title="10일 구간 최저 재고 (클릭 시 상세 보기)"
                                      >
                                        {isShort
                                          ? `최저 ${rowSim.minBeforeDeliveryBags}${uLabel}`
                                          : `최소 ${rowSim.minClosingBags}${uLabel}`}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </td>
                            </tr>
                          );
                        })()}
                        </React.Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            )}
            </div>
          </div>
        ) : (
          /* ──────── ② 오늘 회사창고에 들어올 양 (입고 검수 & 재고 반영) 테이블 ──────── */
          <div className="flex-1 overflow-y-auto overflow-x-hidden">
            {isLoadingInbound ? (
              <div className="w-full h-full flex flex-col items-center justify-center p-16 gap-3 text-slate-400">
                <RefreshCw className="w-8 h-8 animate-spin text-emerald-500" />
                <div className="text-sm font-bold text-slate-600">
                  창고 입고 대기 목록을 불러오고 있습니다...
                </div>
              </div>
            ) : (
              <table className="w-full table-fixed text-left border-collapse">
                <colgroup>
                  <col className="w-[2.6%]" />
                  <col className="w-[2.4%]" />
                  <col className="w-[9.5%]" />
                  <col className="w-[11.0%]" />
                  <col className="w-[7.8%]" />
                  <col className="w-[19.0%]" />
                  <col className="w-[4.5%]" />
                  <col className="w-[6.2%]" />
                  <col className="w-[8.5%]" />
                  <col className="w-[10.0%]" />
                  <col className="w-[8.5%]" />
                  <col className="w-[10.0%]" />
                </colgroup>
                <thead className="sticky top-0 z-10 bg-slate-100 text-slate-800 text-[11px] xl:text-[12px] 2xl:text-[13px] font-black border-b border-slate-300 tracking-tight leading-tight select-none">
                  <tr>
                    <th className="py-2.5 px-1 text-center">
                      <input
                        type="checkbox"
                        checked={isAllInboundChecked}
                        onChange={(e) => handleToggleAllInbound(e.target.checked)}
                        className="w-4 h-4 rounded text-emerald-600 cursor-pointer accent-emerald-600"
                        title="전체 선택"
                      />
                    </th>
                    <th className="py-2.5 px-1 text-center">No</th>
                    <th className="py-2.5 px-1.5 text-center">
                      발주번호
                      <span className="block text-[10.5px] text-slate-500 font-bold leading-tight">발주일</span>
                    </th>
                    <th className="py-2.5 px-1 text-center">
                      입고예정
                      <span className="block text-[10.5px] text-slate-500 font-bold leading-tight">리드타임</span>
                    </th>
                    <th className="py-2.5 px-1.5">거래처</th>
                    <th className="py-2.5 px-2">품목명</th>
                    <th className="py-2.5 px-1 text-center">창고</th>
                    <th className="py-2.5 px-1.5 text-right bg-slate-200/60 font-black">
                      발주량
                      <span className="block text-[10.5px] 2xl:text-[11px] text-slate-500 font-bold leading-tight">예정</span>
                    </th>
                    <th className="py-2.5 px-1.5 text-right bg-emerald-50/70 text-emerald-900 border-x border-emerald-200">
                      실도착(✏️)
                      <span className="block text-[10.5px] 2xl:text-[11px] text-emerald-700 font-bold leading-tight">검수입력</span>
                    </th>
                    <th className="py-2.5 px-1 text-center">
                      판정 · 차이
                      <span className="block text-[10.5px] 2xl:text-[11px] text-slate-500 font-bold leading-tight">미납/상태</span>
                    </th>
                    <th className="py-2.5 px-1.5 text-right font-black">입고금액</th>
                    <th className="py-2.5 px-1.5">차량/검수메모</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-[13.5px] 2xl:text-[14.5px]">
                  {filteredInboundItems.length === 0 ? (
                    <tr>
                      <td colSpan={12} className="py-20 text-center">
                        <div className="max-w-md mx-auto flex flex-col items-center gap-3">
                          <Truck className="w-12 h-12 text-slate-300" />
                          <div className="text-[15px] font-black text-slate-700">
                            {inboundItems.length > 0
                              ? '현재 필터 조건에 맞는 입고 대기 품목이 없습니다.'
                              : '현재 입고 대기 중인 발주 물량이 없습니다.'}
                          </div>
                          <p className="text-[13px] text-slate-500">
                            {inboundItems.length > 0
                              ? `전체 ${inboundItems.length}건의 입고 대기 품목 중 발주일/입고예정일/거래처/검색어 필터에 해당하는 건이 없습니다.`
                              : '이미 모든 물량이 검수 완료되었거나, 아직 확정된 발주서가 없습니다. 상단 [오늘 발주 주문서] 탭에서 발주서를 먼저 생성해 주세요.'}
                          </p>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    filteredInboundItems.map((item, idx) => {
                      const diff = item.orderQty - item.actualRecvQty;
                      const isShort = diff > 0;
                      const isZero = item.actualRecvQty === 0;
                      const actualAmount = Math.round(item.actualRecvQty * item.unitPrice);

                      return (
                        <tr
                          key={item.detailId}
                          className={`hover:bg-emerald-50/30 transition-colors ${
                            !item.checked
                              ? 'opacity-50 bg-slate-50/80'
                              : isShort
                              ? 'bg-rose-50/20'
                              : idx % 2 === 0
                              ? 'bg-white'
                              : 'bg-slate-50/40'
                          }`}
                        >
                          {/* 선택 체크박스 */}
                          <td className="py-2 px-1 text-center">
                            <input
                              type="checkbox"
                              checked={item.checked}
                              onChange={(e) => handleInboundCheck(item.detailId, e.target.checked)}
                              className="w-4 h-4 rounded text-emerald-600 cursor-pointer accent-emerald-600"
                            />
                          </td>

                          {/* No */}
                          <td className="py-2 px-1 text-center text-slate-400 font-mono text-[12.5px] 2xl:text-[13px]">
                            {idx + 1}
                          </td>

                          {/* 발주번호 / 발주일 */}
                          <td className="py-2 px-1 text-center">
                            <span
                              className="inline-block max-w-full truncate px-1.5 py-0.5 rounded bg-slate-100 text-slate-800 font-mono text-[11.5px] 2xl:text-[12px] font-bold border border-slate-200"
                              title={`${item.orderNo} (발주일: ${item.orderDate})`}
                            >
                              {item.orderNo}
                            </span>
                            <div className="text-[10.5px] text-slate-500 font-mono mt-0.5">
                              발주 {item.orderDate.slice(5)}({getWeekdayCharYmd(item.orderDate) || '-'})
                            </div>
                          </td>

                          {/* 입고예정일 (클릭하여 즉시 수정) */}
                          <td className="py-2 px-1 text-center" onClick={(e) => e.stopPropagation()}>
                            <div className="flex flex-col items-center gap-0.5">
                              <input
                                type="date"
                                value={item.expectedDeliveryDate || ''}
                                onChange={(e) => handleInboundDeliveryDateChange(item.detailId, item.orderNo, e.target.value)}
                                className={`w-full max-w-[112px] px-1 py-0.5 rounded font-mono text-[10.5px] xl:text-[11px] font-black border cursor-pointer focus:outline-none focus:ring-2 focus:ring-emerald-400 ${
                                  item.expectedDeliveryDate === inboundReceivingDate
                                    ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                                    : item.expectedDeliveryDate && item.expectedDeliveryDate < inboundReceivingDate
                                      ? 'bg-amber-50 text-amber-800 border-amber-300'
                                      : 'bg-slate-100 text-slate-700 border-slate-200'
                                }`}
                                title={`${item.productName} 입고예정일 변경 (다른 품목과 납기가 다르면 자동 분리)`}
                              />
                              <div className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-500">
                                {item.expectedDeliveryDate && (
                                  <span>({getWeekdayCharYmd(item.expectedDeliveryDate) || '-'})</span>
                                )}
                                {(item.orderCycle || item.leadDays != null) && (
                                  <span>{formatLeadCycleLabel(item.orderCycle, item.leadDays)}</span>
                                )}
                              </div>
                            </div>
                          </td>

                          {/* 거래처명 */}
                          <td className="py-2 px-1">
                            <div
                              className="text-[12.5px] 2xl:text-[13.5px] font-black text-slate-800 tracking-tight truncate"
                              title={item.partnerName}
                            >
                              {item.partnerName}
                            </div>
                          </td>

                          {/* 품목명 */}
                          <td className="py-2 px-1.5 font-bold text-slate-900 min-w-0 overflow-hidden">
                            <div
                              className="text-[13.5px] 2xl:text-[14.5px] font-bold tracking-tight leading-tight truncate"
                              title={item.productName}
                            >
                              {item.productName}
                            </div>
                            {item.spec && (
                              <span className="block text-[11px] 2xl:text-[11.5px] font-medium text-slate-500 truncate mt-0.5">
                                {item.spec}
                              </span>
                            )}
                          </td>

                          {/* 보관창고 */}
                          <td className="py-2 px-1 text-center">
                            <span
                              className={`inline-block px-1.5 py-0.5 rounded text-[11.5px] 2xl:text-[12px] font-bold border ${
                                item.warehouse.includes('냉동')
                                  ? 'bg-cyan-50 text-cyan-700 border-cyan-200'
                                  : item.warehouse.includes('냉장')
                                  ? 'bg-blue-50 text-blue-700 border-blue-200'
                                  : 'bg-amber-50 text-amber-700 border-amber-200'
                              }`}
                            >
                              {item.warehouse || '일반'}
                            </span>
                          </td>

                          {/* 오기로 한 수량 (발주량) */}
                          <td className="py-2 px-1.5 text-right font-mono font-black text-[13.5px] 2xl:text-[14.5px] text-slate-800 bg-slate-100/50 tabular-nums">
                            {item.orderQty.toLocaleString()}{' '}
                            <span className="text-[11.5px] font-sans text-slate-500 font-normal">
                              {item.unit}
                            </span>
                          </td>

                          {/* 실제 도착 수량 (인라인 수정 인풋!) */}
                          <td className="py-1.5 px-1.5 text-right bg-emerald-50/60 border-x border-emerald-200">
                            <div className="flex items-center justify-end gap-1">
                              <input
                                type="number"
                                min={0}
                                max={item.orderQty * 2}
                                value={item.actualRecvQty}
                                onChange={(e) =>
                                  handleInboundQtyChange(item.detailId, e.target.value)
                                }
                                className={`w-10 xl:w-12 2xl:w-16 text-right px-1 py-0.5 bg-white border rounded-md text-[12.5px] xl:text-[13.5px] 2xl:text-[15px] font-black font-mono focus:outline-none focus:ring-2 shadow-2xs ${
                                  isShort
                                    ? 'border-rose-400 text-rose-700 focus:ring-rose-500'
                                    : 'border-emerald-300 text-emerald-900 focus:ring-emerald-500'
                                }`}
                              />
                              <span className="text-[11.5px] font-bold text-emerald-800 shrink-0">
                                {item.unit}
                              </span>
                            </div>
                          </td>

                          {/* 입고 검수 판정 · 미납/차이 */}
                          <td className="py-1.5 px-1 text-center">
                            {isZero ? (
                              <div className="inline-flex flex-col items-center px-1.5 py-0.5 rounded-md text-[11.5px] 2xl:text-[12px] font-extrabold bg-rose-50 text-rose-700 border border-rose-200 leading-tight">
                                <span className="inline-flex items-center gap-0.5">
                                  <AlertTriangle className="w-3 h-3" />
                                  미입고/결품
                                </span>
                                <span className="text-[10.5px] 2xl:text-[11px] font-black text-rose-800">
                                  ▼ {item.orderQty} {item.unit}
                                </span>
                              </div>
                            ) : isShort ? (
                              <div className="inline-flex flex-col items-center px-1.5 py-0.5 rounded-md text-[11.5px] 2xl:text-[12px] font-extrabold bg-amber-50 text-amber-800 border border-amber-200 leading-tight">
                                <span className="inline-flex items-center gap-0.5">
                                  <Clock className="w-3 h-3" />
                                  부분입고
                                </span>
                                <span className="text-[10.5px] 2xl:text-[11px] font-black text-amber-900">
                                  ▼ {diff} {item.unit} 미납
                                </span>
                              </div>
                            ) : diff < 0 ? (
                              <div className="inline-flex flex-col items-center px-1.5 py-0.5 rounded-md text-[11.5px] 2xl:text-[12px] font-extrabold bg-blue-50 text-blue-700 border border-blue-200 leading-tight">
                                <span className="inline-flex items-center gap-0.5">
                                  <CheckCircle2 className="w-3 h-3" />
                                  초과입고
                                </span>
                                <span className="text-[10.5px] 2xl:text-[11px] font-black text-blue-800">
                                  ▲ +{Math.abs(diff)} {item.unit}
                                </span>
                              </div>
                            ) : (
                              <div className="inline-flex flex-col items-center px-1.5 py-0.5 rounded-md text-[11.5px] 2xl:text-[12px] font-extrabold bg-emerald-50 text-emerald-700 border border-emerald-200 leading-tight">
                                <span className="inline-flex items-center gap-0.5">
                                  <CheckCircle2 className="w-3 h-3" />
                                  정상입고
                                </span>
                                <span className="text-[10.5px] 2xl:text-[11px] font-bold text-slate-400">차이 0</span>
                              </div>
                            )}
                          </td>

                          {/* 입고금액 (실제 들어온 수량 기준 연산) */}
                          <td
                            className="py-2 px-1.5 text-right font-black font-mono text-[13.5px] 2xl:text-[14.5px] text-slate-900 tabular-nums truncate"
                            title={`₩${Math.round(actualAmount).toLocaleString()}`}
                          >
                            ₩{Math.round(actualAmount).toLocaleString()}
                          </td>

                          {/* 차량/검수메모 */}
                          <td className="py-1.5 px-1.5">
                            <input
                              type="text"
                              placeholder="차량 / 메모"
                              value={item.remark}
                              onChange={(e) => {
                                const val = e.target.value;
                                setInboundItems((prev) =>
                                  prev.map((it) =>
                                    it.detailId === item.detailId ? { ...it, remark: val } : it
                                  )
                                );
                              }}
                              className="w-full px-2 py-1 bg-slate-50 hover:bg-white focus:bg-white border border-slate-200 focus:border-blue-400 rounded-md text-[12.5px] 2xl:text-[13px] text-slate-700 outline-none"
                            />
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            )}
          </div>
        )}

        {/* ── 하단 총합계 고정 바 ── */}
        <div className="bg-slate-50/95 border-t border-slate-200 px-4 py-2.5 flex flex-wrap items-center justify-between text-[13px] font-extrabold shrink-0 gap-3">
          {mainMode === 'order' ? (
            <>
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="text-slate-600">
                  납품일{' '}
                  <strong className="text-slate-900">
                    {currentDayDate} ({DAY_CHARS[dayIdx]})
                  </strong>
                </span>
                <span className="text-slate-300">|</span>
                <span className="text-slate-600">
                  표시{' '}
                  <strong className="text-emerald-700 font-mono">{dayRows.length}</strong>건
                </span>
                <button
                  type="button"
                  onClick={handleToggleAllVisibleStage}
                  disabled={visibleStageableRows.length === 0}
                  className={`px-2.5 py-1 rounded-xl text-xs font-black border transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                    isAllVisibleStaged
                      ? 'bg-slate-200 hover:bg-slate-300 text-slate-800 border-slate-300'
                      : 'bg-blue-600 hover:bg-blue-500 text-white border-blue-700 shadow-2xs'
                  }`}
                  title="현재 화면에 필터·표시된 추천/발주가능 품목을 발주 바구니에 한꺼번에 담거나 뺍니다."
                >
                  {isAllVisibleStaged
                    ? `✓ 현재목록 담기해제 (${visibleStageableRows.length})`
                    : `+ 현재목록 전체담기 (${visibleStageableRows.length})`}
                </button>
                {stagedTotals.count > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowBasketModal(true)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 text-xs font-black transition cursor-pointer"
                    title="바구니에 담은 전체 품목 확인 및 수량 편집"
                  >
                    <ShoppingCart className="w-3.5 h-3.5 text-indigo-600" />
                    <span>
                      바구니 {stagedTotals.count}건 · {stagedTotals.boxes.toLocaleString()}b · ₩
                      {Math.round(stagedTotals.amt).toLocaleString()}
                    </span>
                  </button>
                )}
                {dayTotals.manualOverrideCount > 0 && (
                  <span className="px-2 py-0.5 rounded-lg bg-amber-100 text-amber-800 text-[11px] font-bold">
                    수동수정 {dayTotals.manualOverrideCount}건
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-4">
                {currentDayStaged.count > 0 ? (
                  <>
                    <div className="flex items-baseline gap-1.5">
                      <span className="text-blue-700 text-xs font-black">
                        {DAY_CHARS[dayIdx]}요일 선택 박스 ({currentDayStaged.count}건)
                      </span>
                      <span className="font-mono font-black text-blue-700 text-base">
                        {currentDayStaged.boxes.toLocaleString()}{' '}
                        <span className="text-xs font-sans">box</span>
                      </span>
                    </div>
                    <div className="flex items-baseline gap-1.5">
                      <span className="text-blue-700 text-xs font-black">발주총액(선택)</span>
                      <span className="font-mono font-black text-blue-900 text-lg sm:text-xl">
                        ₩{Math.round(currentDayStaged.amt).toLocaleString()}
                      </span>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="flex items-baseline gap-1.5">
                      <span className="text-slate-500 text-xs">{DAY_CHARS[dayIdx]}요일 발주수량</span>
                      <span className="font-mono font-black text-blue-700 text-base">
                        {dayTotals.boxes.toLocaleString()}{' '}
                        <span className="text-xs font-sans">box</span>
                      </span>
                    </div>
                    <div className="flex items-baseline gap-1.5">
                      <span className="text-slate-500 text-xs">발주총액</span>
                      <span className="font-mono font-black text-emerald-800 text-lg sm:text-xl">
                        ₩{Math.round(totalConfirmedPoAmount + dayTotals.amt).toLocaleString()}
                      </span>
                    </div>
                  </>
                )}
                <button
                  type="button"
                  onClick={handleSaveDay}
                  disabled={isSaving || (stagedTotals.count === 0 && dayTotals.boxes <= 0)}
                  className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl text-xs sm:text-[13px] font-black shadow-xs transition cursor-pointer disabled:cursor-not-allowed ${
                    stagedTotals.count > 0 || dayTotals.boxes > 0
                      ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                      : confirmedPoList.length > 0
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : 'bg-slate-200 text-slate-400'
                  }`}
                  title="담은 발주 또는 현재 요일 추천 발주를 ERP 정식 발주서(PO)로 확정 저장합니다."
                >
                  {stagedTotals.count === 0 && dayTotals.boxes <= 0 && confirmedPoList.length > 0 ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {isSaving
                      ? '저장 중...'
                      : stagedTotals.count > 0
                      ? `담은 발주 ${stagedTotals.count}건 확정 저장`
                      : dayTotals.boxes > 0
                      ? `${DAY_CHARS[dayIdx]}요일 발주 확정`
                      : confirmedPoList.length > 0
                      ? `${DAY_CHARS[dayIdx]}요일 발주 완료`
                      : `${DAY_CHARS[dayIdx]}요일 발주 0건`}
                  </span>
                </button>
              </div>
            </>
          ) : (
            /* 입고 검수 하단 합계 바 */
            <>
              <div className="flex items-center gap-4">
                <span className="text-slate-600">
                  검수 대상:{' '}
                  <strong className="text-slate-900 font-mono">
                    {filteredInboundItems.filter((it) => it.checked).length}
                  </strong>
                  개 품목 선택됨
                </span>
                {inboundStats.diff > 0 && (
                  <span className="text-rose-700 bg-rose-100 px-2.5 py-0.5 rounded-full text-xs font-black">
                    🚨 총 {inboundStats.diff}box 미납 (거래처 독촉 필요)
                  </span>
                )}
              </div>

              <div className="flex items-center gap-6">
                <div>
                  <span className="text-slate-600 mr-2">오기로 한 총 박스수:</span>
                  <span className="font-mono font-black text-slate-700 text-base">
                    {inboundStats.totalOrder.toLocaleString()}{' '}
                    <span className="text-xs font-sans">box</span>
                  </span>
                </div>
                <div>
                  <span className="text-slate-600 mr-2">실제 입고 반영 박스수:</span>
                  <span className="font-mono font-black text-emerald-700 text-base">
                    {inboundStats.totalActual.toLocaleString()}{' '}
                    <span className="text-xs font-sans">box</span>
                  </span>
                </div>
                <div>
                  <span className="text-slate-600 mr-2">실제 입고 확정 총액:</span>
                  <span className="font-mono font-black text-slate-900 text-lg sm:text-xl text-emerald-800">
                    ₩
                    {Math.round(
                      filteredInboundItems
                        .filter((it) => it.checked)
                        .reduce((s, it) => s + it.actualRecvQty * it.unitPrice, 0)
                    ).toLocaleString()}
                  </span>
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* ── 품목 삭제 확인 모달 ── */}
      {confirmDeleteRow && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
          onClick={() => {
            if (deletingProductId === null) setConfirmDeleteRow(null);
          }}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-md w-full p-5 space-y-4 select-text"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
                  <Trash2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-black text-slate-900">품목 삭제 확인</h3>
                  <p className="text-xs text-slate-500 font-medium">
                    발주 화면 및 재고조회 목록에서 동시에 제외됩니다.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={deletingProductId !== null}
                onClick={() => setConfirmDeleteRow(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-slate-50 rounded-xl border border-slate-200 p-3.5 space-y-1.5 text-xs">
              <div className="font-black text-sm text-slate-900">{confirmDeleteRow.name}</div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-600 font-bold">
                <span>거래처: {confirmDeleteRow.supplier || confirmDeleteRow.vendor || '-'}</span>
                <span>창고: {confirmDeleteRow.warehouse || '-'}</span>
                <span>현재고: {(confirmDeleteRow.currentStock || 0).toLocaleString()}봉</span>
              </div>
            </div>

            <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 text-xs text-emerald-900 font-medium leading-relaxed">
              💡 기존 발주/입고/수불부 이력과 단가 데이터는 안전하게 보존되며, 잘못 삭제한 경우 상단{' '}
              <strong className="font-black">[삭제복구]</strong> 버튼에서 언제든지 즉시 복구할 수 있습니다.
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={deletingProductId !== null}
                onClick={() => setConfirmDeleteRow(null)}
                className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs cursor-pointer transition"
              >
                취소
              </button>
              <button
                type="button"
                disabled={deletingProductId !== null}
                onClick={() => void handleConfirmDeleteProduct()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-black text-xs cursor-pointer transition shadow-xs disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{deletingProductId !== null ? '삭제 처리 중...' : '예, 발주·재고에서 삭제'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── 삭제 품목 복구 관리 모달 ── */}
      {showDeletedModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
          onClick={() => setShowDeletedModal(false)}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-4xl w-full max-h-[85vh] flex flex-col overflow-hidden select-text"
            onClick={(e) => e.stopPropagation()}
          >
            {/* 헤더 */}
            <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-blue-100 text-blue-700 flex items-center justify-center shrink-0">
                  <RotateCcw className="w-[18px] h-[18px]" />
                </div>
                <div>
                  <h3 className="text-base font-black text-slate-900">삭제 품목 복구 관리</h3>
                  <p className="text-xs text-slate-500 font-medium">
                    복구하면 발주 화면과 재고조회 페이지에 기존 설정(확보일수·입수·재고) 그대로 즉시 복원됩니다.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowDeletedModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* 필터/검색/일괄복구 툴바 */}
            <div className="px-5 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2.5 bg-white">
              <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-xl border border-slate-200 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => setDeletedScope('ui')}
                  className={`px-3 py-1 rounded-lg transition cursor-pointer ${
                    deletedScope === 'ui'
                      ? 'bg-rose-600 text-white font-black shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-white'
                  }`}
                >
                  발주화면 삭제 ({deletedCount})
                </button>
                <button
                  type="button"
                  onClick={() => setDeletedScope('all')}
                  className={`px-3 py-1 rounded-lg transition cursor-pointer ${
                    deletedScope === 'all'
                      ? 'bg-slate-800 text-white font-black shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-white'
                  }`}
                >
                  전체 비활성·기존 삭제·이관 ({totalInactiveCount})
                </button>
              </div>

              <div className="flex items-center gap-2">
                <div className="relative flex items-center">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
                  <input
                    type="text"
                    value={deletedKeyword}
                    onChange={(e) => setDeletedKeyword(e.target.value)}
                    placeholder="품명 / 거래처 / 창고 검색..."
                    className="pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-medium text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-blue-500 w-56"
                  />
                </div>
                {deletedScope === 'ui' && deletedItems.some((it) => it.isUiDeleted) && (
                  <button
                    type="button"
                    disabled={restoringId !== null}
                    onClick={() => {
                      const targetIds = deletedItems
                        .filter((it) => it.isUiDeleted)
                        .map((it) => it.id);
                      void handleRestoreProducts(targetIds, true);
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black cursor-pointer transition shadow-2xs disabled:opacity-50"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>{restoringId === 'ALL' ? '일괄 복구중...' : '직접 삭제 품목 전체 복구'}</span>
                  </button>
                )}
              </div>
            </div>

            {/* 목록 본문 */}
            <div className="flex-1 overflow-y-auto p-4 bg-slate-50/50">
              {isLoadingDeleted ? (
                <div className="py-16 flex flex-col items-center justify-center gap-2 text-slate-500 text-xs font-bold">
                  <RefreshCw className="w-6 h-6 animate-spin text-blue-600" />
                  <span>삭제된 품목 목록을 불러오는 중입니다...</span>
                </div>
              ) : filteredDeletedItems.length === 0 ? (
                <div className="py-16 flex flex-col items-center justify-center gap-2 text-slate-400 text-sm font-bold">
                  <CheckCircle2 className="w-10 h-10 text-emerald-400" />
                  <span>
                    {deletedScope === 'ui'
                      ? '발주 화면에서 삭제한 품목이 없습니다.'
                      : '조건에 일치하는 비활성 품목이 없습니다.'}
                  </span>
                </div>
              ) : (
                <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-slate-100 text-slate-700 font-black border-b border-slate-200">
                      <tr>
                        <th className="py-2.5 px-3">품목명</th>
                        <th className="py-2.5 px-2.5">거래처</th>
                        <th className="py-2.5 px-2 text-center">창고</th>
                        <th className="py-2.5 px-2 text-right">현재고</th>
                        <th className="py-2.5 px-2 text-center">확보일수</th>
                        <th className="py-2.5 px-2 text-center">상태</th>
                        <th className="py-2.5 px-2.5">삭제일시 / 담당자</th>
                        <th className="py-2.5 px-3 text-center">복구</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredDeletedItems.map((it) => (
                        <tr key={it.id} className="hover:bg-blue-50/40 transition">
                          <td className="py-2.5 px-3">
                            <div className="font-black text-slate-900">{it.name}</div>
                            {it.spec && (
                              <div className="text-[11px] text-slate-500 font-medium">{it.spec}</div>
                            )}
                          </td>
                          <td className="py-2.5 px-2.5 font-bold text-slate-700">
                            {it.partnerName || '-'}
                          </td>
                          <td className="py-2.5 px-2 text-center">
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-bold border border-slate-200 text-[11px]">
                              {it.warehouse || '-'}
                            </span>
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono font-bold text-slate-800">
                            {it.currentStock.toLocaleString()}봉
                          </td>
                          <td className="py-2.5 px-2 text-center font-mono font-bold text-indigo-700">
                            {it.targetOrderDays > 0 ? `${it.targetOrderDays}일` : '-'}
                          </td>
                          <td className="py-2.5 px-2 text-center">
                            <span
                              className={`inline-block px-2 py-0.5 rounded-full font-black text-[11px] border ${
                                it.status === '삭제'
                                  ? 'bg-rose-50 text-rose-700 border-rose-200'
                                  : 'bg-slate-100 text-slate-600 border-slate-300'
                              }`}
                            >
                              {it.status || '비활성'}
                            </span>
                          </td>
                          <td className="py-2.5 px-2.5 text-[11px] text-slate-500 font-mono">
                            {it.deletedAt ? (
                              <div>
                                <div>{it.deletedAt}</div>
                                {it.deletedBy && (
                                  <div className="font-sans text-slate-600 font-bold">{it.deletedBy}</div>
                                )}
                              </div>
                            ) : (
                              '-'
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            <button
                              type="button"
                              disabled={restoringId !== null}
                              onClick={() => void handleRestoreProducts([it.id])}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-black text-[11.5px] cursor-pointer transition shadow-2xs disabled:opacity-50 whitespace-nowrap"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>{restoringId === it.id ? '복구중' : '복구'}</span>
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── 발주 담기 바구니 확인 및 일괄 확정 모달 ── */}
      {showBasketModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
          onClick={() => {
            if (!isSaving) setShowBasketModal(false);
          }}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-4xl w-full max-h-[85vh] flex flex-col overflow-hidden select-text"
            onClick={(e) => e.stopPropagation()}
          >
            {/* 모달 헤더 */}
            <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                  <ShoppingCart className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
                    <span>발주 담기 바구니</span>
                    <span className="text-xs font-mono px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 border border-blue-200">
                      {stagedTotals.count}품목 · {stagedTotals.boxes.toLocaleString()}박스 · ₩
                      {Math.round(stagedTotals.amt).toLocaleString()}원
                    </span>
                  </h3>
                  <p className="text-xs text-slate-500 font-medium mt-0.5">
                    검색·거래처·요일을 오가며 담아둔 모든 품목입니다. 최종 확인 후 한꺼번에 ERP 발주서(PO)로 확정 생성합니다.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {stagedList.length > 0 && (
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={handleClearBasket}
                    className="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-black transition cursor-pointer disabled:opacity-50"
                  >
                    바구니 비우기
                  </button>
                )}
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => setShowBasketModal(false)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-200/70 transition cursor-pointer disabled:opacity-50"
                  aria-label="바구니 닫기"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* 모달 본문 */}
            <div className="flex-1 overflow-y-auto p-4 bg-slate-50/50 space-y-4">
              {stagedList.length === 0 ? (
                <div className="py-16 flex flex-col items-center justify-center gap-3 text-center">
                  <ShoppingCart className="w-12 h-12 text-slate-300" />
                  <div className="text-sm font-black text-slate-700">발주 바구니가 비어 있습니다.</div>
                  <p className="text-xs text-slate-500 max-w-md leading-relaxed">
                    테이블 왼쪽 체크박스를 선택하거나 발주 수량(박스)을 입력·수정하면 자동으로 바구니에 담깁니다. 검색어나 거래처, 다른 요일 탭으로 이동해도 담은 항목은 그대로 유지됩니다.
                  </p>
                </div>
              ) : (
                stagedGroupedByDate.map((group) => (
                  <div
                    key={group.orderDate}
                    className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-2xs"
                  >
                    <div className="px-4 py-2.5 bg-slate-100 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2 font-black text-slate-800">
                        <Calendar className="w-3.5 h-3.5 text-blue-600" />
                        <span>
                          {group.orderDate} ({group.dayChar}요일) 납품분
                        </span>
                      </div>
                      <div className="flex items-center gap-3 font-mono font-bold text-slate-700">
                        <span>{group.items.length}품목</span>
                        <span className="text-blue-700">{group.totalBoxes.toLocaleString()}박스</span>
                        <span className="text-emerald-800">
                          ₩{Math.round(group.totalAmount).toLocaleString()}원
                        </span>
                      </div>
                    </div>

                    <table className="w-full text-left border-collapse text-xs">
                      <thead className="bg-slate-50 text-slate-600 font-black border-b border-slate-200">
                        <tr>
                          <th className="py-2 px-3 w-[16%]">거래처</th>
                          <th className="py-2 px-2.5">품목명</th>
                          <th className="py-2 px-2 text-center w-[9%]">추천</th>
                          <th className="py-2 px-2 text-center w-[19%]">확정 발주량</th>
                          <th className="py-2 px-2 text-right w-[12%]">박스단가</th>
                          <th className="py-2 px-3 text-right w-[13%]">발주금액</th>
                          <th className="py-2 px-2 text-center w-[7%]">제외</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {group.items.map((item) => {
                          const unitBoxPrice =
                            item.boxPrice || calcBoxPrice(item.bagPrice, item.packUnit || 1);
                          const lineAmount = Math.round(item.qty * unitBoxPrice);
                          return (
                            <tr key={item.key} className="hover:bg-blue-50/40 transition">
                              <td className="py-2 px-3 font-bold text-slate-700 truncate max-w-[130px]" title={item.supplier}>
                                {item.supplier || '-'}
                              </td>
                              <td className="py-2 px-2.5">
                                <div className="font-black text-slate-900 leading-snug">{item.name}</div>
                                <div className="flex flex-wrap items-center gap-1 mt-0.5">
                                  {item.warehouse && (
                                    <span className="px-1.5 py-[1px] rounded bg-slate-100 text-slate-600 font-bold text-[10.5px] border border-slate-200">
                                      {item.warehouse}
                                    </span>
                                  )}
                                  {(item.pendingBoxes || 0) > 0 && (
                                    <span className="px-1.5 py-[1px] rounded bg-emerald-50 text-emerald-700 font-bold text-[10.5px] border border-emerald-200">
                                      기발주 {item.pendingBoxes}b
                                    </span>
                                  )}
                                  {unitBoxPrice <= 0 && (
                                    <span className="px-1.5 py-[1px] rounded bg-amber-50 text-amber-700 font-bold text-[10.5px] border border-amber-200">
                                      단가 미등록
                                    </span>
                                  )}
                                  <label className="inline-flex items-center gap-1 px-1.5 py-[1px] rounded bg-violet-50 text-violet-800 font-bold text-[10.5px] border border-violet-200">
                                    <span>입고희망</span>
                                    <input
                                      type="date"
                                      disabled={isSaving}
                                      value={item.deliveryDate || customDeliveryDates[item.key] || ''}
                                      onChange={(e) =>
                                        handleCustomDeliveryDateChange(
                                          item.orderDate,
                                          item.rowId,
                                          e.target.value
                                        )
                                      }
                                      className="bg-transparent font-mono text-[10.5px] font-bold text-violet-900 focus:outline-none cursor-pointer"
                                    />
                                  </label>
                                </div>
                              </td>
                              <td className="py-2 px-2 text-center font-mono text-slate-500 font-bold">
                                {item.recommendedQty > 0 ? `${item.recommendedQty}b` : '-'}
                              </td>
                              <td className="py-2 px-2">
                                <div className="flex items-center justify-center gap-1">
                                  <button
                                    type="button"
                                    disabled={isSaving || item.qty <= 1}
                                    onClick={() => handleUpdateStagedQty(item.key, item.qty - 1)}
                                    className="w-6 h-6 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center font-bold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                                    title="1박스 줄이기"
                                  >
                                    <Minus size={11} />
                                  </button>
                                  <input
                                    type="number"
                                    min={1}
                                    disabled={isSaving}
                                    value={item.qty}
                                    onFocus={(e) => e.currentTarget.select()}
                                    onChange={(e) => handleUpdateStagedQty(item.key, e.target.value)}
                                    className="w-14 text-right px-1.5 py-0.5 border border-blue-300 rounded font-mono font-black text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                                  />
                                  <button
                                    type="button"
                                    disabled={isSaving}
                                    onClick={() => handleUpdateStagedQty(item.key, item.qty + 1)}
                                    className="w-6 h-6 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center font-bold cursor-pointer disabled:opacity-40"
                                    title="1박스 늘리기"
                                  >
                                    <Plus size={11} />
                                  </button>
                                  <span className="text-[11px] font-bold text-slate-500">b</span>
                                </div>
                              </td>
                              <td className="py-2 px-2 text-right font-mono text-slate-700 font-bold">
                                {unitBoxPrice > 0 ? `₩${unitBoxPrice.toLocaleString()}` : '-'}
                              </td>
                              <td className="py-2 px-3 text-right font-mono font-black text-slate-900">
                                ₩{lineAmount.toLocaleString()}
                              </td>
                              <td className="py-2 px-2 text-center">
                                <button
                                  type="button"
                                  disabled={isSaving}
                                  onClick={() => handleRemoveStagedItem(item.key)}
                                  className="p-1 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer disabled:opacity-40"
                                  title="바구니에서 빼기"
                                  aria-label={`${item.name} 바구니에서 빼기`}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                ))
              )}
            </div>

            {/* 모달 푸터 */}
            <div className="px-5 py-3.5 border-t border-slate-200 bg-white flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="text-xs font-extrabold text-slate-700">
                {stagedList.length > 0 ? (
                  <>
                    총 <strong className="text-blue-700 font-mono">{stagedTotals.dateCount}개</strong> 납품일 ·{' '}
                    <strong className="text-slate-900 font-mono">{stagedTotals.count}개</strong> 품목 ·{' '}
                    <strong className="text-blue-700 font-mono">
                      {stagedTotals.boxes.toLocaleString()}박스
                    </strong>{' '}
                    ·{' '}
                    <strong className="text-emerald-800 font-mono text-sm">
                      ₩{Math.round(stagedTotals.amt).toLocaleString()}원
                    </strong>
                  </>
                ) : (
                  <span>발주할 품목을 체크해 담아주세요.</span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => setShowBasketModal(false)}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-700 text-xs font-black transition cursor-pointer disabled:opacity-50"
                >
                  계속 담기 (닫기)
                </button>
                <button
                  type="button"
                  disabled={isSaving || stagedList.length === 0}
                  onClick={() => void handleSaveDay()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-300 disabled:text-slate-500 text-white text-xs sm:text-[13px] font-black shadow-xs transition cursor-pointer disabled:cursor-not-allowed"
                >
                  <Save className="w-4 h-4" />
                  <span>
                    {isSaving
                      ? '확정 저장 중...'
                      : `한꺼번에 ERP 발주 확정 저장 (${stagedTotals.count}건)`}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── 비수주·장기무변동(휴면) 재고 검토 및 발주제외 관리 모달 ── */}
      {showDormantModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
          onClick={() => !isExcludingDormant && setShowDormantModal(false)}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-5xl w-full max-h-[86vh] flex flex-col overflow-hidden select-text"
            onClick={(e) => e.stopPropagation()}
          >
            {/* 헤더 */}
            <div className="px-5 py-4 bg-amber-50/70 border-b border-amber-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
                  <Clock className="w-[18px] h-[18px]" />
                </div>
                <div>
                  <h3 className="text-base font-black text-slate-900">
                    비수주·휴면 재고 관리 (최근 {dormantDays}일 기준)
                  </h3>
                  <p className="text-xs text-slate-600 font-medium">
                    최근 {dormantDays}일간 <strong>수주 완제품 BOM 소요 = 0</strong> 이면서{' '}
                    <strong>재고조사표 감소 = 0</strong>인 품목입니다. 기본 발주목록에서는 자동 제외(일사용량 0 차단)됩니다.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isExcludingDormant}
                onClick={() => setShowDormantModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-amber-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* 필터·기간·검색 툴바 */}
            <div className="px-5 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2.5 bg-white">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200 text-xs font-bold">
                  <button
                    type="button"
                    onClick={() => setDormantFilterTab('unlinked')}
                    className={`px-3 py-1 rounded-lg transition cursor-pointer ${
                      dormantFilterTab === 'unlinked'
                        ? 'bg-amber-600 text-white font-black shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-white'
                    }`}
                  >
                    BOM 미연결 완전미사용 ({dormantMeta.unlinkedDormantCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setDormantFilterTab('all')}
                    className={`px-3 py-1 rounded-lg transition cursor-pointer ${
                      dormantFilterTab === 'all'
                        ? 'bg-slate-800 text-white font-black shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-white'
                    }`}
                  >
                    전체 휴면 ({dormantRows.length})
                  </button>
                </div>

                <select
                  value={dormantDays}
                  onChange={(e) => setDormantDays(Number(e.target.value))}
                  className="bg-slate-50 border border-slate-300 rounded-xl px-2.5 py-1.5 text-xs font-black text-slate-800 cursor-pointer"
                >
                  <option value={10}>기준: 최근 10일</option>
                  <option value={14}>기준: 최근 14일</option>
                  <option value={21}>기준: 최근 21일</option>
                  <option value={30}>기준: 최근 30일</option>
                </select>
              </div>

              <div className="flex items-center gap-2">
                <div className="relative flex items-center">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
                  <input
                    type="text"
                    value={dormantKeyword}
                    onChange={(e) => setDormantKeyword(e.target.value)}
                    placeholder="품명 / 거래처 / 창고 검색..."
                    className="pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-medium text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-amber-500 w-52"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const visibleIds = dormantFilteredModalRows.map((r) => r.productId ?? r.id);
                    const allChecked = visibleIds.length > 0 && visibleIds.every((id) => dormantSelectedIds.has(id));
                    setDormantSelectedIds((prev) => {
                      const next = new Set(prev);
                      if (allChecked) {
                        visibleIds.forEach((id) => next.delete(id));
                      } else {
                        visibleIds.forEach((id) => next.add(id));
                      }
                      return next;
                    });
                  }}
                  className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 text-xs font-black text-slate-700 cursor-pointer transition"
                >
                  표시항목 전체선택
                </button>
              </div>
            </div>

            {/* 목록 테이블 */}
            <div className="flex-1 overflow-auto bg-white">
              {dormantFilteredModalRows.length === 0 ? (
                <div className="py-16 text-center text-sm text-slate-500 font-bold">
                  해당 조건의 비수주·휴면 품목이 없습니다.
                </div>
              ) : (
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-slate-50 sticky top-0 z-10 border-b border-slate-200 text-slate-600 font-extrabold">
                    <tr>
                      <th className="py-2.5 px-3 w-10 text-center">선택</th>
                      <th className="py-2.5 px-2">품목명</th>
                      <th className="py-2.5 px-2 text-center">창고</th>
                      <th className="py-2.5 px-2">거래처</th>
                      <th className="py-2.5 px-2 text-right">현재고</th>
                      <th className="py-2.5 px-2 text-center">활성BOM</th>
                      <th className="py-2.5 px-2 text-center">최근수주일</th>
                      <th className="py-2.5 px-2 text-center">마지막감소일</th>
                      <th className="py-2.5 px-2 text-right">기존기준일사용</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {dormantFilteredModalRows.map((r) => {
                      const pid = r.productId ?? r.id;
                      const checked = dormantSelectedIds.has(pid);
                      return (
                        <tr
                          key={r.id}
                          onClick={() =>
                            setDormantSelectedIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(pid)) next.delete(pid);
                              else next.add(pid);
                              return next;
                            })
                          }
                          className={`cursor-pointer transition-colors ${
                            checked ? 'bg-amber-50/80 hover:bg-amber-100/70' : 'hover:bg-slate-50'
                          }`}
                        >
                          <td className="py-2 px-3 text-center" onClick={(e) => e.stopPropagation()}>
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setDormantSelectedIds((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(pid)) next.delete(pid);
                                  else next.add(pid);
                                  return next;
                                })
                              }
                              className="w-3.5 h-3.5 accent-amber-600 cursor-pointer"
                            />
                          </td>
                          <td className="py-2 px-2 font-bold text-slate-900">
                            <span>{r.name}</span>
                            {r.dormantTier === 'unlinked_dormant' && (
                              <span className="ml-1.5 px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-black">
                                BOM 미연결
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-2 text-center font-bold text-slate-600">{r.warehouse || '-'}</td>
                          <td className="py-2 px-2 text-slate-600 truncate max-w-[140px]">{r.supplier || '-'}</td>
                          <td className="py-2 px-2 text-right font-mono font-bold text-slate-800">
                            {Number(r.currentStock || 0).toLocaleString()}
                          </td>
                          <td className="py-2 px-2 text-center font-mono">
                            <span
                              className={`px-1.5 py-0.5 rounded text-[11px] font-bold ${
                                (r.activeBomCount || 0) === 0
                                  ? 'bg-slate-100 text-slate-500'
                                  : 'bg-blue-50 text-blue-700'
                              }`}
                            >
                              {r.activeBomCount || 0}개
                            </span>
                          </td>
                          <td className="py-2 px-2 text-center font-mono text-slate-600">
                            {r.lastBomOrderDate || '없음'}
                          </td>
                          <td className="py-2 px-2 text-center font-mono text-slate-600">
                            {r.lastSnapDecreaseDate || '없음'}
                          </td>
                          <td className="py-2 px-2 text-right font-mono">
                            {(r.suppressedSurveyDailyUsage || 0) > 0 ? (
                              <span className="text-amber-700 font-black">
                                {r.suppressedSurveyDailyUsage?.toLocaleString()} (차단됨)
                              </span>
                            ) : (
                              <span className="text-slate-400">-</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>

            {/* 푸터 */}
            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-slate-600 font-medium">
                {dormantMeta.latestOrderDate && (
                  <span>최근 수주 기준: <strong className="font-mono">{dormantMeta.latestOrderDate}</strong></span>
                )}
                {dormantMeta.latestSnapDate && (
                  <span className="ml-3">최근 재고조사표: <strong className="font-mono">{dormantMeta.latestSnapDate}</strong></span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isExcludingDormant}
                  onClick={() => setShowDormantModal(false)}
                  className="px-4 py-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-xs font-black cursor-pointer transition"
                >
                  닫기
                </button>
                <button
                  type="button"
                  disabled={isExcludingDormant || dormantSelectedIds.size === 0}
                  onClick={() => void handleExcludeDormantSelected()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:bg-slate-300 disabled:text-slate-500 text-white text-xs font-black shadow-xs transition cursor-pointer disabled:cursor-not-allowed"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>
                    {isExcludingDormant
                      ? '처리 중...'
                      : `선택 품목 영구 발주제외 (${dormantSelectedIds.size}건)`}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 품목 클릭 시 현 재고상태 & 7일 재고 변화 + 발주 시뮬레이션 드로어 */}
      {(() => {
        if (insightRowId === null) return null;
        const targetRow = rows.find((x) => x.id === insightRowId);
        if (!targetRow) return null;
        const m = getRowMetrics(targetRow, dayIdx);
        const stagedEntry = stagedOrders[makeStagedKey(currentDayDate, targetRow.id)];
        const insightItem: ItemOrderInsightTarget = {
          rowId: targetRow.id,
          productId: targetRow.productId,
          name: targetRow.name,
          supplier: targetRow.supplier,
          warehouse: targetRow.warehouse || '',
          pattern: m.pattern,
          pack: m.pack,
          boxPrice: m.boxPrice,
          currentStock: targetRow.currentStock,
          incoming: targetRow.incoming,
          totalStock: m.totalStock,
          dailyUsage: m.dailyUsage,
          stockDays: m.stockDays,
          targetDays: m.targetDays,
          targetStock: m.targetStock,
          shortageBags: m.shortageBags,
          suggestedBoxes: m.suggestedBoxes,
          autoDayQty: m.autoDayQty,
          dayQty: m.dayQty,
          pendingBoxes: targetRow.pendingBoxes || 0,
          pendingOrderNos: targetRow.pendingOrderNos || [],
          isConfirmedOnTargetDay: m.isConfirmedOnTargetDay,
          confirmedTodayBoxes: m.confirmedTodayBoxes,
          isStaged: Boolean(stagedEntry && stagedEntry.qty > 0),
          targetDayDate: m.targetDayDate,
          targetDayIdx: dayIdx,
          auditStatus: m.auditStatus,
          auditLabel: m.auditLabel,
          orderCycle: targetRow.orderCycle,
          leadDays: targetRow.leadDays,
        };
        return (
          <ItemOrderInsightDrawer
            item={insightItem}
            refDate={currentDayDate || orderDate}
            onClose={() => setInsightRowId(null)}
            onAdjustQty={(_rowId, nextQty) => handleDayQtyChange(targetRow, m, String(nextQty))}
            onResetToAuto={(_rowId) => {
              setOverrides((prev) => {
                if (!prev[currentDayDate] || prev[currentDayDate][targetRow.id] === undefined) return prev;
                const copy = { ...prev[currentDayDate] };
                delete copy[targetRow.id];
                return { ...prev, [currentDayDate]: copy };
              });
            }}
            onToggleStage={() => handleToggleStageRow(targetRow, m)}
          />
        );
      })()}

      {/* ── 기발주 상세 내역 및 인라인 수정 팝업 모달 (녹색 '기발주 Xb' 클릭) ── */}
      <PendingPoDetailModal
        row={
          pendingDetailTarget
            ? rows.find((x) => x.id === pendingDetailTarget.id) || pendingDetailTarget
            : null
        }
        todayYmd={kstToday()}
        onClose={() => setPendingDetailTarget(null)}
        onRefresh={async () => {
          const editedRowId = pendingDetailTarget?.id;
          if (editedRowId && currentDayDate) {
            setStagedOrders((prev) => {
              const next = { ...prev };
              deleteStagedEntriesForRow(next, currentDayDate, editedRowId);
              return next;
            });
            setOverrides((prev) => {
              if (!prev[currentDayDate] || prev[currentDayDate][editedRowId] === undefined) {
                return prev;
              }
              const copy = { ...prev[currentDayDate] };
              delete copy[editedRowId];
              return { ...prev, [currentDayDate]: copy };
            });
          }
          await Promise.all([loadOrderSheet(), loadConfirmedPo(), loadInboundPending()]);
        }}
      />

      {/* ── 거래처별 권장 물량 · 차량 한도 설정 모달 (비차단) ── */}
      <SupplierMoqModal
        open={showMoqModal}
        config={supplierMoqConfig}
        suppliers={Array.from(new Set(rows.map((r) => r.supplier).filter(Boolean)))}
        isSaving={isSavingMoqConfig}
        onClose={() => setShowMoqModal(false)}
        onSave={handleSaveMoqConfig}
      />

      {/* ── 발주방법별 안내 및 복/붙 도우미 모달 ── */}
      {orderGuideTarget && (() => {
        const supplierItems = baseDayRows
          .filter((x) => x.r.supplier === orderGuideTarget.supplier)
          .flatMap((x) => {
            const stagedEntries = getStagedEntriesForRow(stagedOrders, currentDayDate, x.r.id);
            if (stagedEntries.length > 0) {
              return stagedEntries.map((st) => ({
                name: x.r.name,
                boxes: st.qty,
                packUnit: x.r.packUnit,
                deliveryDate: st.deliveryDate || '',
              }));
            }
            if (x.m.isConfirmedOnTargetDay && x.m.confirmedTodayLegs.length > 0) {
              return x.m.confirmedTodayLegs.map((leg) => ({
                name: x.r.name,
                boxes: leg.boxes,
                packUnit: x.r.packUnit,
                deliveryDate: leg.deliveryDate || '',
              }));
            }
            return [
              {
                name: x.r.name,
                boxes: x.m.dayQty,
                packUnit: x.r.packUnit,
              },
            ];
          });
        const guide = buildOrderMethodGuide({
          info: orderGuideTarget.info,
          supplier: orderGuideTarget.supplier,
          orderDate: currentDayDate || orderDate,
          items: supplierItems,
        });

        return (
          <div
            className="fixed inset-0 z-[250] flex items-center justify-center bg-slate-900/45 backdrop-blur-[1px] p-4"
            onClick={() => setOrderGuideTarget(null)}
          >
            <div
              className="w-full max-w-lg bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3">
                <div>
                  <div className="text-[11.5px] font-bold text-slate-500">
                    {orderGuideTarget.supplier} · {orderGuideTarget.info.channelLabel || '발주 안내'}
                    {orderGuideTarget.info.cutoffTime ? ` · ${orderGuideTarget.info.cutoffTime} 마감` : ''}
                  </div>
                  <h3 className="text-[15px] font-black text-slate-900 mt-0.5">{guide.title}</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setOrderGuideTarget(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 cursor-pointer"
                  aria-label="닫기"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-4">
                {orderGuideTarget.info.note && (
                  <div className="px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-xs font-bold text-amber-900">
                    ※ 특이사항/연락처: {orderGuideTarget.info.note}
                  </div>
                )}

                <div className="space-y-1.5">
                  <div className="text-xs font-black text-slate-700">진행 순서</div>
                  <ul className="space-y-1 text-[13px] text-slate-700 bg-slate-50 border border-slate-200 rounded-xl p-3">
                    {guide.steps.map((s, idx) => (
                      <li key={idx} className="leading-relaxed">
                        {s}
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-black text-slate-700">복/붙용 발주 내용 (편집 가능)</span>
                    <span className="text-[11px] text-slate-500">
                      오늘 발주 품목 {supplierItems.filter((x) => x.boxes > 0).length}건 자동 반영
                    </span>
                  </div>
                  <textarea
                    defaultValue={guide.copyText}
                    rows={7}
                    id="gfs-order-guide-textarea"
                    className="w-full p-3 text-[13px] font-sans leading-relaxed text-slate-800 bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
                {orderGuideTarget.info.channel === '이메일' && orderGuideTarget.partnerEmail && (
                  <a
                    href={`mailto:${orderGuideTarget.partnerEmail}?subject=${encodeURIComponent(
                      guide.emailSubject || `[GFS 발주] ${orderGuideTarget.supplier}`
                    )}&body=${encodeURIComponent(guide.copyText)}`}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold"
                  >
                    <Mail className="w-3.5 h-3.5" />
                    메일 앱 열기
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const el = document.getElementById('gfs-order-guide-textarea') as HTMLTextAreaElement | null;
                    const textToCopy = el?.value ?? guide.copyText;
                    navigator.clipboard?.writeText(textToCopy);
                    setGuideCopied(true);
                    window.setTimeout(() => setGuideCopied(false), 1800);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-black cursor-pointer transition"
                >
                  {guideCopied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  {guideCopied ? '복사 완료!' : guide.copyLabel}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ── 오늘 발주 전송 모음 모달 (채널별 + 날짜별 예상 발주서 미리보기·확정) ── */}
      {(() => {
        const activeDispatchDate =
          dispatchTargetDate && batchDispatchData.suppliersByDate[dispatchTargetDate]
            ? dispatchTargetDate
            : currentDayDate || orderDate;
        const activeDispatchSuppliers =
          batchDispatchData.suppliersByDate[activeDispatchDate] || [];
        return (
      <OrderBatchDispatchModal
        isOpen={showBatchDispatchModal}
        orderDate={activeDispatchDate}
        dateTabs={batchDispatchData.dateTabs}
        onSelectOrderDate={setDispatchTargetDate}
        strategyLabel={
          strategyMode === 'tight'
            ? '타이트 1.0일 · 버퍼 없음'
            : strategyMode === 'safety'
            ? '안전 2.0일 × 창고버퍼'
            : '표준 1.25일 × 창고버퍼'
        }
        onClose={() => setShowBatchDispatchModal(false)}
        onConfirmSupplier={async (sup) => {
          const targetDate = activeDispatchDate;
          const payloadItems = sup.items
            .filter((it) => it.isConfirmed === false && Number(it.boxes) > 0 && it.productId)
            .map((it) => ({
              productId: it.productId!,
              productCode: '',
              productName: it.name,
              orderQty: Number(it.boxes) || 0,
              unit: it.unit || 'box',
              unitPrice: Number(it.boxPrice) || 0,
              totalAmount: Math.round((Number(it.boxes) || 0) * (Number(it.boxPrice) || 0)),
              partnerName: sup.supplier,
              ...(it.deliveryDate && /^\d{4}-\d{2}-\d{2}$/.test(it.deliveryDate)
                ? { deliveryDate: it.deliveryDate }
                : {}),
            }));
          if (payloadItems.length === 0) {
            return { ok: false, message: '확정할 미확정 품목이 없습니다.' };
          }
          const res = await fetch('/api/gfs/order-result', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              orderDate: targetDate,
              mergeMode: 'merge',
              memo: '발주서 전송센터 예상발주 확정',
              items: payloadItems,
            }),
          });
          const json = await res.json().catch(() => null);
          if (!res.ok || !json?.success) {
            return { ok: false, message: json?.error || `발주 확정 실패 (HTTP ${res.status})` };
          }
          await Promise.all([loadConfirmedPo(), loadOrderSheet(), loadInboundPending()]);
          const totalBx = payloadItems.reduce((s, x) => s + x.orderQty, 0);
          return {
            ok: true,
            message: `[${sup.supplier}] ${targetDate} · ${payloadItems.length}품목 · ${totalBx}박스 확정 완료`,
          };
        }}
        onConfirmAllUnconfirmed={async (targets) => {
          const targetDate = activeDispatchDate;
          const payloadItems = targets.flatMap((sup) =>
            sup.items
              .filter((it) => it.isConfirmed === false && Number(it.boxes) > 0 && it.productId)
              .map((it) => ({
                productId: it.productId!,
                productCode: '',
                productName: it.name,
                orderQty: Number(it.boxes) || 0,
                unit: it.unit || 'box',
                unitPrice: Number(it.boxPrice) || 0,
                totalAmount: Math.round((Number(it.boxes) || 0) * (Number(it.boxPrice) || 0)),
                partnerName: sup.supplier,
                ...(it.deliveryDate && /^\d{4}-\d{2}-\d{2}$/.test(it.deliveryDate)
                  ? { deliveryDate: it.deliveryDate }
                  : {}),
              }))
          );
          if (payloadItems.length === 0) {
            return { ok: false, message: '일괄 확정할 미확정 품목이 없습니다.' };
          }
          const res = await fetch('/api/gfs/order-result', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              orderDate: targetDate,
              mergeMode: 'merge',
              memo: '발주서 전송센터 예상발주 일괄 확정',
              items: payloadItems,
            }),
          });
          const json = await res.json().catch(() => null);
          if (!res.ok || !json?.success) {
            return { ok: false, message: json?.error || `일괄 확정 실패 (HTTP ${res.status})` };
          }
          await Promise.all([loadConfirmedPo(), loadOrderSheet(), loadInboundPending()]);
          const totalBx = payloadItems.reduce((s, x) => s + x.orderQty, 0);
          return {
            ok: true,
            message: `${targetDate} · ${targets.length}곳 (${payloadItems.length}품목 · ${totalBx}박스) 일괄 확정 완료`,
          };
        }}
        suppliers={activeDispatchSuppliers}
        emptySuppliers={batchDispatchData.allSuppliersMeta}
      />
        );
      })()}

      <ManualSplitOrderModal
        target={manualSplitTarget}
        onClose={() => setManualSplitTarget(null)}
        onApply={handleApplyManualSplit}
      />

      {(() => {
        const simRow = simTargetRowId !== null ? rows.find((x) => x.id === simTargetRowId) || null : null;
        const simInputs = simRow
          ? getItemWeekSimInputs(simRow)
          : {
              unconfirmedWeekBoxes: [0, 0, 0, 0, 0, 0, 0],
              confirmedDayFlags: [false, false, false, false, false, false, false],
              plannedSplitLegs: [],
              unconfirmedWeekSplitLegs: [[], [], [], [], [], [], []],
              confirmedWeekBoxes: [0, 0, 0, 0, 0, 0, 0],
              confirmedWeekLegs: [[], [], [], [], [], [], []],
            };
        const simMetrics = simRow ? getRowMetrics(simRow, dayIdx) : null;
        return (
          <ItemSimulationDrawer
            open={simRow !== null}
            onClose={() => {
              setSimTargetRowId(null);
              setSimAutoPlay(false);
            }}
            row={simRow}
            autoPlayReplay={simAutoPlay}
            strategyMode={strategyMode}
            startDate={simStartDate}
            weekDates={weekDates}
            unconfirmedWeekBoxes={simInputs.unconfirmedWeekBoxes}
            confirmedDayFlags={simInputs.confirmedDayFlags}
            plannedSplitLegs={simInputs.plannedSplitLegs}
            unconfirmedWeekSplitLegs={simInputs.unconfirmedWeekSplitLegs}
            confirmedWeekBoxes={simInputs.confirmedWeekBoxes}
            confirmedWeekLegs={simInputs.confirmedWeekLegs}
            weekdayFactors={liveBomMeta.weekdayFactors}
            weekdayNote={liveBomMeta.weekdayNote}
            formulaInfo={
              simMetrics
                ? {
                    targetDayDate: simMetrics.targetDayDate,
                    targetDayIdx: dayIdx,
                    targetDays: simMetrics.targetDays,
                    masterOrderDays: simMetrics.masterOrderDays,
                    lossRate: simMetrics.lossRate,
                    targetStock: simMetrics.targetStock,
                    totalStock: simMetrics.totalStock,
                    shortageBags: simMetrics.shortageBags,
                    suggestedBoxes: simMetrics.suggestedBoxes,
                    autoDayQty: simMetrics.autoDayQty,
                  }
                : null
            }
            onApplyDayBoxes={handleApplySimDayBoxes}
            onCommitWeekOrders={
              simRow
                ? (entries) => handleCommitSimWeekOrders(simRow, entries)
                : undefined
            }
          />
        );
      })()}

      <AllItemsShortageModal
        open={showShortageScanModal}
        onClose={() => setShowShortageScanModal(false)}
        entries={shortageScanData.entries}
        virtualPlans={virtual10DayPlans}
        totalScanned={shortageScanData.totalScanned}
        startDate={simStartDate}
        weekDates={weekDates}
        useWeekdayPattern={simUseWeekdayPattern}
        onToggleWeekdayPattern={setSimUseWeekdayPattern}
        weekdayNote={liveBomMeta.weekdayNote}
        onOpenItemSim={(rowId) => setSimTargetRowId(rowId)}
        onAdjustOrderBoxes={handleApplySimDayBoxes}
        onApplySingleFix={(entry) => {
          const fix = entry.sim.recommendedFix;
          if (!fix || !fix.canFixWithNewOrder || fix.addBoxes <= 0) return;
          const curBoxes = Number(entry.unconfirmedWeekBoxes[fix.targetOrderDowIdx]) || 0;
          handleApplySimDayBoxes(fix.targetOrderDate, entry.row.id, curBoxes + fix.addBoxes);
        }}
        onApplyAllFixable={() => {
          for (const entry of shortageScanData.entries) {
            const fix = entry.sim.recommendedFix;
            if (!fix || !fix.canFixWithNewOrder || fix.addBoxes <= 0) continue;
            const curBoxes = Number(entry.unconfirmedWeekBoxes[fix.targetOrderDowIdx]) || 0;
            handleApplySimDayBoxes(fix.targetOrderDate, entry.row.id, curBoxes + fix.addBoxes);
          }
        }}
      />
    </div>
  );
};

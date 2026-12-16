'use client';

import React, { useState, useMemo, useEffect, useRef } from 'react';
import * as XLSX from 'xlsx';
import { MasterActionBar } from '../common/MasterActionBar';
import { MasterDataGrid, MasterGridColumnDef } from '../common/MasterDataGrid';
import {
  ChevronLeft,
  ChevronRight,
  RotateCw,
  Search,
  CheckCircle2,
  AlertCircle,
  Upload,
  Calendar,
  DollarSign,
  Boxes,
  ShieldAlert,
  Sparkles,
  Lock,
  Unlock,
  RotateCcw,
  X,
  ArrowLeftRight,
} from 'lucide-react';
import { exportGridToExcel } from '@/lib/excelExport';
import { ProductSubstituteModal } from '../modals/ProductSubstituteModal';
import { StockItemDetailModal, type StockDetailItem } from '../modals/StockItemDetailModal';
import { MonthlyClosingReportView } from '../../inventory/screens/MonthlyClosingReportView';
import { matchesSearchKeyword, normName } from '@/lib/gfs/norm';
import {
  isTerminalProductStatus,
  normalizeOrderCycleText,
  parseExcelLifecycle,
} from '@/lib/gfs/productStatus';
import {
  calcBagPriceFromBox,
  calcBoxPrice,
  normalizePackUnit,
} from '@/lib/gfs/pricing';
import { ProductLifecycleBadge } from '@/components/common/ProductLifecycleBadge';

function getKoreanDayOfWeek(dateStr: string): string {
  if (!dateStr) return '';
  const days = ['일', '월', '화', '수', '목', '금', '토'];
  const d = new Date(dateStr + 'T00:00:00');
  return isNaN(d.getTime()) ? '' : days[d.getDay()];
}

// 재고조사표 정본 시트 (서버 lib/gfs/canonical.ts와 동일 기준)
const AUDIT_SHEETS = ['부자재', '냉장1', '냉장2', '냉동', '상온'] as const;

/** 조달일수 파싱: D+1→1, D+2/D-2→2, 없으면 2 */
function parseLeadDays(s: string): number {
  const m = /D[+-](\d+)/i.exec(s || '');
  if (m) return Math.max(1, parseInt(m[1], 10));
  return 2;
}

/** 안전재고 자동계산: ROUND(유효일사용량(현재고 기준 봉/낱개)×조달일수×1.5) */
function calcSafetyStock(dailyInBaseUnit: number, _pack: number, leadDays: number): number {
  if (!(dailyInBaseUnit > 0)) return 0;
  return Math.max(1, Math.round(dailyInBaseUnit * leadDays * 1.5));
}

interface StockItem {
  id: number;
  whName: string;
  vendor: string;
  orderSupplier: string; // 발주처 (발주서 정본 거래처명)
  orderDays: number; // 확보일수 (발주서 G열)
  itemCode: string;
  lotNo: string; // LOT번호 (입고 시 자동채번)
  lotDate: string; // 입고일 원본(YYYY-MM-DD, 순위 계산용) — 화면 표시는 입고일
  burnRank: number; // 소진순위 (같은 품목+창고 내 입고일 빠른 순, 1부터)
  fefoWarn: boolean; // 나중 LOT 유통기한이 더 빠르면 true
  itemType: string;
  category: string;
  itemName: string;
  spec: string;
  unit: string;
  inboundDate: string; // 입고일 (D+2 등)
  expiryDate: string; // 유통기한
  orderDay: string; // 발주일
  dailyUsage: number; // BOM 일사용량 (현재고 기준 봉/낱개/롤 단위)
  liveDailyUsage?: number; // 당일 수주연동 LIVE 일사용량
  masterDailyUsage?: number; // 공장 발주서 마스터 기준치 (H열)
  usageSource?: 'LIVE_ORDER' | 'MASTER' | 'ESTIMATED'; // 일사용량 출처
  liveMenuCount?: number; // 반영된 완제품 수
  liveDiffPercent?: number; // 마스터 기준치 대비 변동률 (%)
  actualDailyUsage?: number; // 당일 실사용량 (전일재고 + 입고량 - 현재고)
  hasPrevStock?: boolean; // 전일 재고 실사 존재 여부
  prevSnapDate?: string; // 비교 기준 전일 실사 일자 (YYYY-MM-DD)
  estDailyUsage?: number; // 추정일사용량 (1개월 재고조사표 실소진량 기반, 현재고 기준 봉/낱개/롤 단위)
  packUnit: number; // 입수량
  boxQty: number; // 박스
  pieceQty: number; // 낱개(봉)
  inQty: number;
  outQty: number;
  prevStock: number; // 전일재고 (어제 마감 재고)
  currentStock: number; // 현재고
  diffStock?: number; // 전일대비증감 (현재고 - 전일재고)
  safetyStock: number;
  shortage: number; // currentStock - safetyStock (negative = danger)
  status: string; // 품절/부족/과잉/정상
  stockDays: number | null; // 재고유지일 — 발주서 엑셀 N열 보이는 숫자 그대로 (없으면 null)
  gfsDays: number | null; // GFS 버팀일 스냅샷 (산출 시점 live 값)
  gfsAsOf: string; // 스냅샷 기준일
  unitPrice: number; // 봉단가
  boxPrice?: number; // 박스단가 (= 봉단가 × 입수량)
  totalAmount: number; // currentQty * unitPrice
  snapId?: number; // 스냅샷 조회 행이면 InventorySnapshot.id (저장 라우팅용)
  productId?: number;
  productStatus?: string; // 생애주기 상태 (정상/삭제/삭제예정/이관/불용/출고정지)
  isUsed?: boolean;
  discontinuedDate?: string; // 단종/삭제예정일 (YYYY-MM-DD)
}

/** 재고상태 판정: 품절(0) / 부족(안전미달) / 과잉(3배 이상) / 정상 */
export function calcStockStatus(current: number, safety: number): string {
  if (!(current > 0)) return '품절';
  if (current < safety) return '부족';
  if (safety > 0 && current >= safety * 3) return '과잉';
  return '정상';
}

/** 재고유지일 계산: 발주서 정본 N열(재고유지일) 최우선, 없으면 총재고(현재고+입고량) ÷ 일사용량 */
export function calcStockDays(
  current: number,
  daily: number,
  fallback?: number | null,
  incoming: number = 0
): number | null {
  if (fallback != null && !isNaN(Number(fallback))) {
    return Math.round(Number(fallback) * 10) / 10;
  }
  const tot = (Number(current) || 0) + (Number(incoming) || 0);
  const d = Number(daily) || 0;
  if (d > 0) {
    return Math.round((tot / d) * 10) / 10;
  }
  return null;
}

/** KST 오늘 YYYY-MM-DD */
function kstToday(): string {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

/** 로컬 자정 기준 Date → YYYY-MM-DD (UTC 변환 오차 방지) */
function toLocalISODate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** 유통기한 임박일수 (YYYY-MM-DD만 판정, 파싱불가 null) */
export function expiryInDays(expiry: string, base: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec((expiry || '').trim());
  if (!m) return null;
  const t = new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00`).getTime();
  const b = new Date(`${base}T00:00:00`).getTime();
  if (isNaN(t) || isNaN(b)) return null;
  return Math.floor((t - b) / 86400000);
}

/** 입고일 키 (비교용 YYYYMMDD, 파싱불가 99999999) */
function inboundKey(s: string): string {
  const m = /(\d{4})-(\d{2})-(\d{2})/.exec(s || '');
  if (m) return `${m[1]}${m[2]}${m[3]}`;
  const mShort = /^(\d{2})-(\d{2})$/.exec((s || '').trim());
  if (mShort) {
    const curYear = new Date().getFullYear();
    return `${curYear}${mShort[1]}${mShort[2]}`;
  }
  const m2 = /D\+(\d+)/.exec(s || '');
  if (m2) return `9${m2[1].padStart(7, '0')}`;
  return '99999999';
}

/**
 * LOT 소진순위 부여 (선입선출): 같은 품목+창고 그룹 내 입고일 빠른 순 1,2,3...
 * 나중 LOT 유통기한이 더 빠르면 fefoWarn=true (FEFO 역전)
 * 입력 배열을 직접 수정하고 반환
 */
export function applyBurnRank(rows: StockItem[]): StockItem[] {
  const groups = new Map<string, StockItem[]>();
  rows.forEach((r) => {
    const k = `${normName(r.itemName)}||${r.whName}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(r);
  });
  groups.forEach((g) => {
    if (g.length <= 1) {
      if (g[0]) {
        g[0].burnRank = 1;
        g[0].fefoWarn = false;
      }
      return;
    }
    const sorted = [...g].sort((a, b) => {
      const ka = inboundKey(a.lotDate || a.inboundDate);
      const kb = inboundKey(b.lotDate || b.inboundDate);
      if (ka !== kb) return ka < kb ? -1 : 1;
      return (a.expiryDate || '') < (b.expiryDate || '') ? -1 : 1;
    });
    sorted.forEach((r, i) => {
      r.burnRank = i + 1;
    });
    // FEFO 역전: 앞선 LOT 중 자신보다 늦은 유통기한이 하나라도 있으면 선입주의 경고
    let maxExpBefore = '';
    sorted.forEach((r, i) => {
      const exp = r.expiryDate || '';
      r.fefoWarn = i > 0 && !!maxExpBefore && !!exp && exp < maxExpBefore;
      if (exp && exp > maxExpBefore) maxExpBefore = exp;
    });
  });
  return rows;
}

const WAREHOUSES = ['냉장1', '냉장2', '냉동', '상온', '부자재'];
const ITEM_TYPES = ['원자재', '부자재', '반제품', '완제품'];

const SAMPLE_STOCK_DATA: StockItem[] = [
  {
    id: 1,
    whName: '상온',
    vendor: '평화영농조합',
    itemCode: 'M10001',
    lotNo: 'LOT-261030-01', burnRank: 1, fefoWarn: false, lotDate: '',
    itemType: '원자재',
    category: '곡류',
    itemName: '신동진 햅쌀 (1등급)', orderSupplier: '', orderDays: 0, gfsDays: null, gfsAsOf: '',
    spec: '20kg/포',
    unit: 'kg',
    inboundDate: 'D+1',
    expiryDate: '2027-04-30',
    orderDay: '월수금',
    dailyUsage: 6.5,
    packUnit: 20,
    boxQty: 167,
    pieceQty: 10,
    prevStock: 3200,
    inQty: 1000,
    outQty: 850,
    currentStock: 3350,
    safetyStock: 2000,
    status: '정상',
        stockDays: 669.23,
        shortage: 1350,
    unitPrice: 2850,
    totalAmount: 9547500,
  },
  {
    id: 2,
    whName: '상온',
    vendor: '오뚜기',
    itemCode: 'M10002',
    lotNo: 'LOT-261030-02', burnRank: 1, fefoWarn: false, lotDate: '',
    itemType: '원자재',
    category: '조미료',
    itemName: '오뚜기 골드마요네즈', orderSupplier: '', orderDays: 0, gfsDays: null, gfsAsOf: '',
    spec: '3.2kg/통',
    unit: 'kg',
    inboundDate: 'D+2',
    expiryDate: '2027-02-28',
    orderDay: '월수금',
    dailyUsage: 3.2,
    packUnit: 10,
    boxQty: 45,
    pieceQty: 0,
    prevStock: 480,
    inQty: 120,
    outQty: 150,
    currentStock: 450,
    safetyStock: 300,
    status: '정상',
        stockDays: 178.13,
        shortage: 150,
    unitPrice: 4200,
    totalAmount: 1890000,
  },
  {
    id: 3,
    whName: '상온',
    vendor: '동원',
    itemCode: 'M10003',
    lotNo: 'LOT-261030-03', burnRank: 1, fefoWarn: false, lotDate: '',
    itemType: '원자재',
    category: '수산가공',
    itemName: '동원 참치통조림 살코기', orderSupplier: '', orderDays: 0, gfsDays: null, gfsAsOf: '',
    spec: '1.88kg/캔',
    unit: 'kg',
    inboundDate: 'D+2',
    expiryDate: '2027-10-15',
    orderDay: '화목토',
    dailyUsage: 1.8,
    packUnit: 6,
    boxQty: 13,
    pieceQty: 2,
    prevStock: 240,
    inQty: 100,
    outQty: 260,
    currentStock: 80,
    safetyStock: 150,
    status: '부족',
        stockDays: 100,
        shortage: -70, // 부족!
    unitPrice: 11500,
    totalAmount: 920000,
  },
  {
    id: 4,
    whName: '상온',
    vendor: '농심태경',
    itemCode: 'M10004',
    lotNo: 'LOT-261030-04', burnRank: 1, fefoWarn: false, lotDate: '',
    itemType: '원자재',
    category: '건어물',
    itemName: '삼각김밥용 조미김', orderSupplier: '', orderDays: 0, gfsDays: null, gfsAsOf: '',
    spec: '1000매/속',
    unit: '매',
    inboundDate: 'D+2',
    expiryDate: '2027-06-30',
    orderDay: '월수금',
    dailyUsage: 12.5,
    packUnit: 1000,
    boxQty: 37,
    pieceQty: 0,
    prevStock: 45000,
    inQty: 20000,
    outQty: 28000,
    currentStock: 37000,
    safetyStock: 20000,
    status: '정상',
        stockDays: 4560,
        shortage: 17000,
    unitPrice: 48,
    totalAmount: 1776000,
  },
  {
    id: 5,
    whName: '부자재',
    vendor: '글로벌코리아',
    itemCode: 'M20001',
    lotNo: 'LOT-261030-05', burnRank: 1, fefoWarn: false, lotDate: '',
    itemType: '부자재',
    category: '포장재',
    itemName: '삼각김밥 삼면포장필름', orderSupplier: '', orderDays: 0, gfsDays: null, gfsAsOf: '',
    spec: '5000m/roll',
    unit: 'roll',
    inboundDate: 'D+2',
    expiryDate: '2028-01-31',
    orderDay: '월수금',
    dailyUsage: 0.4,
    packUnit: 1,
    boxQty: 33,
    pieceQty: 0,
    prevStock: 35,
    inQty: 10,
    outQty: 12,
    currentStock: 33,
    safetyStock: 20,
    status: '정상',
        stockDays: 107.5,
        shortage: 13,
    unitPrice: 85000,
    totalAmount: 2805000,
  },
  {
    id: 6,
    whName: '부자재',
    vendor: '두레',
    itemCode: 'M20002',
    lotNo: 'LOT-261030-06', burnRank: 1, fefoWarn: false, lotDate: '',
    itemType: '부자재',
    category: '용기',
    itemName: '11찬도시락 2단 트레이', orderSupplier: '', orderDays: 0, gfsDays: null, gfsAsOf: '',
    spec: '400ea/box',
    unit: 'ea',
    inboundDate: 'D+2',
    expiryDate: '2028-06-30',
    orderDay: '월수금',
    dailyUsage: 2.1,
    packUnit: 400,
    boxQty: 3,
    pieceQty: 200,
    prevStock: 2800,
    inQty: 0,
    outQty: 1400,
    currentStock: 1400,
    safetyStock: 2000,
    status: '부족',
        stockDays: 666.67,
        shortage: -600, // 부족!
    unitPrice: 380,
    totalAmount: 532000,
  },
  {
    id: 7,
    whName: '냉장1',
    vendor: '한성',
    itemCode: 'M10010',
    lotNo: 'LOT-261030-07', burnRank: 1, fefoWarn: false, lotDate: '',
    itemType: '원자재',
    category: '축산물',
    itemName: '국내산 돈육 전지 (슬라이스)', orderSupplier: '', orderDays: 0, gfsDays: null, gfsAsOf: '',
    spec: '10kg/box',
    unit: 'kg',
    inboundDate: 'D+1',
    expiryDate: '2026-11-20',
    orderDay: '화목토',
    dailyUsage: 8.2,
    packUnit: 10,
    boxQty: 93,
    pieceQty: 0,
    prevStock: 850,
    inQty: 500,
    outQty: 420,
    currentStock: 930,
    safetyStock: 500,
    status: '정상',
        stockDays: 174.39,
        shortage: 430,
    unitPrice: 8900,
    totalAmount: 8277000,
  },
  {
    id: 8,
    whName: '냉장1',
    vendor: 'CJ',
    itemCode: 'M10011',
    lotNo: 'LOT-261030-08', burnRank: 1, fefoWarn: false, lotDate: '',
    itemType: '원자재',
    category: '축산물',
    itemName: 'CJ 델리햄 슬라이스', orderSupplier: '', orderDays: 0, gfsDays: null, gfsAsOf: '',
    spec: '1kg/pack',
    unit: 'kg',
    inboundDate: 'D+1',
    expiryDate: '2026-11-25',
    orderDay: '화목토',
    dailyUsage: 4.4,
    packUnit: 10,
    boxQty: 6,
    pieceQty: 0,
    prevStock: 180,
    inQty: 100,
    outQty: 220,
    currentStock: 60,
    safetyStock: 120,
    status: '부족',
        stockDays: 36.36,
        shortage: -60, // 부족!
    unitPrice: 12800,
    totalAmount: 768000,
  },
  {
    id: 9,
    whName: '냉장2',
    vendor: '한울(네트웍스)',
    itemCode: 'M10020',
    lotNo: 'LOT-261030-09', burnRank: 1, fefoWarn: false, lotDate: '',
    itemType: '원자재',
    category: '채소류',
    itemName: '세척 당근채 (신선편의)', orderSupplier: '', orderDays: 0, gfsDays: null, gfsAsOf: '',
    spec: '5kg/bag',
    unit: 'kg',
    inboundDate: 'D+1',
    expiryDate: '2026-11-02',
    orderDay: '화목토',
    dailyUsage: 5.1,
    packUnit: 5,
    boxQty: 36,
    pieceQty: 0,
    prevStock: 210,
    inQty: 150,
    outQty: 180,
    currentStock: 180,
    safetyStock: 100,
    status: '정상',
        stockDays: 64.71,
        shortage: 80,
    unitPrice: 4100,
    totalAmount: 738000,
  },
  {
    id: 10,
    whName: '냉장2',
    vendor: '한울(네트웍스)',
    itemCode: 'M10021',
    lotNo: 'LOT-261030-10', burnRank: 1, fefoWarn: false, lotDate: '',
    itemType: '원자재',
    category: '채소류',
    itemName: '양상추 (탈수완료)', orderSupplier: '', orderDays: 0, gfsDays: null, gfsAsOf: '',
    spec: '5kg/bag',
    unit: 'kg',
    inboundDate: 'D+1',
    expiryDate: '2026-11-02',
    orderDay: '화목토',
    dailyUsage: 3.8,
    packUnit: 5,
    boxQty: 10,
    pieceQty: 0,
    prevStock: 90,
    inQty: 80,
    outQty: 120,
    currentStock: 50,
    safetyStock: 60,
    status: '부족',
        stockDays: 34.21,
        shortage: -10, // 부족!
    unitPrice: 5300,
    totalAmount: 265000,
  },
  {
    id: 11,
    whName: '냉동',
    vendor: '현대그린푸드',
    itemCode: 'M10030',
    lotNo: 'LOT-261030-11', burnRank: 1, fefoWarn: false, lotDate: '',
    itemType: '원자재',
    category: '냉동가공',
    itemName: '숯불바비큐 패티 (80g)', orderSupplier: '', orderDays: 0, gfsDays: null, gfsAsOf: '',
    spec: '8kg/box',
    unit: 'kg',
    inboundDate: 'D+2',
    expiryDate: '2027-10-10',
    orderDay: '월수금',
    dailyUsage: 6.3,
    packUnit: 8,
    boxQty: 80,
    pieceQty: 0,
    prevStock: 620,
    inQty: 300,
    outQty: 280,
    currentStock: 640,
    safetyStock: 400,
    status: '정상',
        stockDays: 149.21,
        shortage: 240,
    unitPrice: 9700,
    totalAmount: 6208000,
  },
  {
    id: 12,
    whName: '냉동',
    vendor: '현대그린푸드',
    itemCode: 'M10031',
    lotNo: 'LOT-261030-12', burnRank: 1, fefoWarn: false, lotDate: '',
    itemType: '원자재',
    category: '냉동가공',
    itemName: '케이준 치킨텐더 (가공)', orderSupplier: '', orderDays: 0, gfsDays: null, gfsAsOf: '',
    spec: '5kg/box',
    unit: 'kg',
    inboundDate: 'D+2',
    expiryDate: '2027-09-30',
    orderDay: '월수금',
    dailyUsage: 2.7,
    packUnit: 5,
    boxQty: 52,
    pieceQty: 0,
    prevStock: 410,
    inQty: 0,
    outQty: 150,
    currentStock: 260,
    safetyStock: 300,
    status: '부족',
        stockDays: 96.3,
        shortage: -40, // 부족!
    unitPrice: 10500,
    totalAmount: 2730000,
  },
  {
    id: 13,
    whName: '상온',
    vendor: '당사',
    itemCode: 'P10001',
    lotNo: 'LOT-261030-13', burnRank: 1, fefoWarn: false, lotDate: '',
    itemType: '완제품',
    category: '삼각김밥',
    itemName: '참치마요삼각김밥', orderSupplier: '', orderDays: 0, gfsDays: null, gfsAsOf: '',
    spec: '110g',
    unit: 'ea',
    inboundDate: 'D+1',
    expiryDate: '2026-11-01',
    orderDay: '매일',
    dailyUsage: 120,
    packUnit: 1,
    boxQty: 1800,
    pieceQty: 0,
    prevStock: 1200,
    inQty: 5400,
    outQty: 4800,
    currentStock: 1800,
    safetyStock: 800,
    status: '정상',
        stockDays: 60,
        shortage: 1000,
    unitPrice: 650,
    totalAmount: 1170000,
  },
  {
    id: 14,
    whName: '상온',
    vendor: '당사',
    itemCode: 'P10004',
    lotNo: 'LOT-261030-14', burnRank: 1, fefoWarn: false, lotDate: '',
    itemType: '완제품',
    category: '도시락',
    itemName: '11가지찬도시락', orderSupplier: '', orderDays: 0, gfsDays: null, gfsAsOf: '',
    spec: '430g',
    unit: 'ea',
    inboundDate: 'D+1',
    expiryDate: '2026-11-01',
    orderDay: '매일',
    dailyUsage: 45,
    packUnit: 1,
    boxQty: 550,
    pieceQty: 0,
    prevStock: 450,
    inQty: 2200,
    outQty: 2100,
    currentStock: 550,
    safetyStock: 300,
    status: '정상',
        stockDays: 61.11,
        shortage: 250,
    unitPrice: 2800,
    totalAmount: 1540000,
  },
];

export const StockLookupView: React.FC = () => {
  const [data, setData] = useState<StockItem[]>(SAMPLE_STOCK_DATA);
  const [targetDate, setTargetDate] = useState(kstToday);
  const [density, setDensity] = useState<'normal' | 'spacious' | 'large'>('spacious');
  const [selectedWh, setSelectedWh] = useState('전체');
  const [selectedType, setSelectedType] = useState('전체');
  const [selectedVendor, setSelectedVendor] = useState('전체');
  const [selectedStatus, setSelectedStatus] = useState('전체');
  const [selectedExpiry, setSelectedExpiry] = useState('전체');
  const [onlyShortage, setOnlyShortage] = useState(false);
  const [includeDiscontinued, setIncludeDiscontinued] = useState(false);
  const [restoringProductId, setRestoringProductId] = useState<number | null>(null);
  const [substituteTargetProductId, setSubstituteTargetProductId] = useState<number | null>(null);
  const lifecycleSyncRef = useRef({ targetDate, includeDiscontinued });
  lifecycleSyncRef.current = { targetDate, includeDiscontinued };
  const [keyword, setKeyword] = useState('');
  const [selectedRowId, setSelectedRowId] = useState<number | null>(null);
  const [detailItem, setDetailItem] = useState<StockItem | null>(null);
  const [dirtyRowIds, setDirtyRowIds] = useState<Set<number>>(new Set());
  const [priceEditedIds, setPriceEditedIds] = useState<Set<number>>(new Set());
  const [manualPriceEditedIds, setManualPriceEditedIds] = useState<Set<number>>(new Set());
  const [newRowIds, setNewRowIds] = useState<Set<number>>(new Set());
  const [isSaving, setIsSaving] = useState(false);
  const [saveStatusMsg, setSaveStatusMsg] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [isDownloadingSurvey, setIsDownloadingSurvey] = useState(false);
  const [isDownloadingReport, setIsDownloadingReport] = useState(false);
  const [isMonthlyReportOpen, setIsMonthlyReportOpen] = useState(false);
  const [isLiving, setIsLiving] = useState(false);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isAddingItem, setIsAddingItem] = useState(false);
  const [addForm, setAddForm] = useState({
    whName: '상온',
    itemName: '',
    vendor: '',
    itemCode: '',
    unit: 'kg',
    packUnit: '1',
    inboundDate: 'D+2',
    dailyUsage: '0',
    safetyStock: '0',
    boxQty: '0',
    pieceQty: '0',
    unitPrice: '0',
  });
  const fileRef = useRef<HTMLInputElement>(null);
  const justUploadedRef = useRef(false);
  // 빨간펜: 업로드 시 이상행(급변·신규) 목록 — 사람은 보고 판단, 저장은 직접
  const [reviewList, setReviewList] = useState<{ id: number; name: string; kind: string; oldQty: number; curQty: number }[]>([]);
  const [reviewOpen, setReviewOpen] = useState(false);
  // 자동채움 잠금: 기본값 false(즉시 마우스 클릭 수정 가능), 필요 시 상단 버튼으로 잠금 전환 가능
  const [locked, setLocked] = useState(false);
  // 소진 시뮬레이터: 선택 행 품목의 LOT 순차 차감 미리보기 (DB 반영 없음)
  const [simOpen, setSimOpen] = useState(false);
  const [simQty, setSimQty] = useState('');
  const [simResult, setSimResult] = useState<{
    itemName: string;
    whName: string;
    lines: { lotNo: string; inbound: string; expiry: string; cur: number; take: number; remain: number }[];
    totalTake: number;
    shortage: number;
    fromExpiry: string;
    toExpiry: string;
  } | null>(null);

  const runSimulation = () => {
    const qty = Math.floor(Number(simQty) || 0);
    if (qty <= 0) {
      alert('사용수량(봉)을 입력하세요.');
      return;
    }
    const sel = data.find((d) => d.id === selectedRowId);
    if (!sel) {
      alert('표에서 품목을 먼저 클릭하세요.');
      return;
    }
    const key = `${normName(sel.itemName)}||${sel.whName}`;
    const group = data
      .filter((d) => `${normName(d.itemName)}||${d.whName}` === key && d.currentStock > 0)
      .sort((a, b) => (a.burnRank || 999) - (b.burnRank || 999));
    if (group.length === 0) {
      alert('소진 가능한 재고가 없습니다.');
      return;
    }
    let left = qty;
    const lines = group.map((g) => {
      const take = Math.min(left, g.currentStock);
      left -= take;
      return {
        lotNo: g.lotNo || '-',
        inbound: g.inboundDate || '-',
        expiry: g.expiryDate || '-',
        cur: g.currentStock,
        take,
        remain: g.currentStock - take,
      };
    });
    const used = lines.filter((l) => l.take > 0);
    setSimResult({
      itemName: sel.itemName,
      whName: sel.whName,
      lines,
      totalTake: qty - left,
      shortage: left,
      fromExpiry: used.length > 0 ? used[0].expiry : '-',
      toExpiry: used.length > 1 ? used[used.length - 1].expiry : used.length === 1 ? used[0].expiry : '-',
    });
  };

  const [mergeInfo, setMergeInfo] = useState('');
  // 날짜별 스냅샷 모드: true면 화면 데이터가 해당 날짜 확정분, false면 현재고 LIVE
  const [snapshotMode, setSnapshotMode] = useState(false);
  // DB에 저장되어 있는 전체 실사 일자 목록
  const [availableSnapDates, setAvailableSnapDates] = useState<{ date: string; count: number }[]>([]);
  // 일사용량 모드: 'LIVE' (당일 수주연동 실시간) vs 'MASTER' (발주서 마스터 고정치)
  const [usageMode, setUsageMode] = useState<'LIVE' | 'MASTER'>('LIVE');

  // 일사용량 모드 즉시 전환 (BOM 일사용량, 안전재고, 버팀일 재계산)
  const toggleUsageMode = (mode: 'LIVE' | 'MASTER') => {
    setUsageMode(mode);
    setData((prev) =>
      applyBurnRank(
        prev.map((item) => {
          const liveVal = item.liveDailyUsage;
          const masterVal = item.masterDailyUsage ?? (item.usageSource === 'MASTER' ? item.dailyUsage : 0);
          const estVal = item.estDailyUsage || 0;
          const chosen = mode === 'LIVE'
            ? (liveVal != null && liveVal > 0 ? liveVal : (masterVal > 0 ? masterVal : estVal))
            : (masterVal > 0 ? masterVal : estVal);
          const effectiveDaily = chosen > 0 ? chosen : 0;
          const pack = Number(item.packUnit) || 1;
          const autoSafety = calcSafetyStock(effectiveDaily, pack, parseLeadDays(item.inboundDate || item.orderSupplier || ''));
          const safety = autoSafety > 0 ? autoSafety : item.safetyStock;
          const curIn = Number(item.inQty) || 0;
          const cur = Number(item.currentStock) || 0;
          const nDays = calcStockDays(cur, effectiveDaily, null);
          return {
            ...item,
            dailyUsage: chosen,
            safetyStock: safety,
            shortage: cur - safety,
            status: calcStockStatus(cur, safety),
            stockDays: nDays,
            gfsDays: nDays,
            usageSource: (mode === 'LIVE' && liveVal != null && liveVal > 0) ? 'LIVE_ORDER' : (masterVal > 0 ? 'MASTER' : 'ESTIMATED'),
          };
        })
      )
    );
  };

  // 기준일 스냅샷 확정 정보 (업로드 여부)
  const currentSnapInfo = useMemo(() => {
    return availableSnapDates.find((d) => d.date === targetDate);
  }, [availableSnapDates, targetDate]);

  const isCurrentDateUploaded = !!currentSnapInfo || snapshotMode;

  // 최근 7일 캘린더 트래커 (기준일 포함 최근 7일의 업로드 여부)
  const recentDaysTracker = useMemo(() => {
    const list: Array<{ date: string; label: string; uploaded: boolean; count?: number; isTarget: boolean }> = [];
    const base = new Date((targetDate || kstToday()) + 'T00:00:00');
    for (let i = -5; i <= 1; i++) {
      const d = new Date(base);
      d.setDate(d.getDate() + i);
      const iso = toLocalISODate(d);
      const snap = availableSnapDates.find((s) => s.date === iso);
      const m = d.getMonth() + 1;
      const day = d.getDate();
      list.push({
        date: iso,
        label: `${m}/${day}`,
        uploaded: !!snap,
        count: snap?.count,
        isTarget: iso === targetDate,
      });
    }
    return list;
  }, [availableSnapDates, targetDate]);
  const estMapRef = useRef<{
    byWhAndKey: Record<string, { estDailyUsage: number; estDailyBox: number; sampleCount: number }>;
    byKeyOnly: Record<string, { estDailyUsage: number; estDailyBox: number; sampleCount: number }>;
  }>({ byWhAndKey: {}, byKeyOnly: {} });

  const loadStockData = (
    baseRows?: any[] | null,
    snapDate?: string,
    discOverride?: boolean,
    prefetched?: {
      snapPromise?: Promise<any>;
      estPromise?: Promise<any>;
      prevPromise?: Promise<any>;
      livePromise?: Promise<any>;
    }
  ) => {
    const isSnap = !!snapDate && !!baseRows;
    const showDisc = discOverride ?? includeDiscontinued;
    const targetDay = snapDate || targetDate || kstToday();

    setMergeInfo('불러오는 중...');
    const estPromise =
      prefetched?.estPromise ||
      fetch(`/api/inventory/estimated-usage?days=20&targetDate=${targetDay}`).then((res) => res.json()).catch(() => null);

    // 20일 추정사용량(보조지표)이 메인 표 렌더링을 막지 않도록 백그라운드 반영
    estPromise.then((estJson) => {
      if (estJson?.success && estJson.data) {
        estMapRef.current = {
          byWhAndKey: estJson.data.byWhAndKey || {},
          byKeyOnly: estJson.data.byKeyOnly || {},
        };
        setData((prev) =>
          prev.map((row) => {
            if (row.estDailyUsage && row.estDailyUsage > 0) return row;
            const nk = normName(row.itemName);
            const ent = estMapRef.current.byWhAndKey[`${row.whName}|${nk}`] || estMapRef.current.byKeyOnly[nk];
            if (!ent) return row;
            const estD = Math.round((Number(ent.estDailyUsage) || 0) * 100) / 100;
            return estD > 0 ? { ...row, estDailyUsage: estD } : row;
          })
        );
      }
    });

    Promise.all([
      baseRows
        ? Promise.resolve({ success: true, data: baseRows })
        : fetch(`/api/inventory/stock?targetDate=${targetDay}${showDisc ? '&includeDiscontinued=true' : ''}`).then((res) => res.json()),
      prefetched?.snapPromise || fetch('/api/gfs/snapshot').then((res) => res.json()).catch(() => null),
      prefetched?.prevPromise || fetch(`/api/inventory/snapshot?prevTo=${targetDay}`).then((res) => res.json()).catch(() => null),
      prefetched?.livePromise || fetch(`/api/gfs/live-usage?date=${targetDay}`).then((res) => res.json()).catch(() => null),
    ])
      .then(([json, snapJson, yesterdaySnapJson, liveUsageJson]) => {
        const estJson: any = null;
        const lookupEst = (wh: string, normKey: string) => {
          if (!normKey) return null;
          return estMapRef.current.byWhAndKey[`${wh}|${normKey}`] || estMapRef.current.byKeyOnly[normKey] || null;
        };

        // 실시간 수주연동 LIVE 일사용량 맵 구축
        const liveUsageByNorm = new Map<string, any>();
        const liveUsageByCode = new Map<string, any>();
        if (liveUsageJson?.success && Array.isArray(liveUsageJson.data?.rows)) {
          liveUsageJson.data.rows.forEach((r: any) => {
            const kn = normName(r.productName || '');
            if (kn) liveUsageByNorm.set(kn, r);
            const kc = String(r.productCode || '').trim();
            if (kc) liveUsageByCode.set(kc, r);
          });
        }
        const liveOrderMenuCount = liveUsageJson?.data?.menuCount || 0;

        // 전일 재고 스냅샷 맵 구축 (품목명/창고 기준)
        const yesterdayMap = new Map<string, number>();
        const prevKnownSet = new Set<string>();
        const prevSnapDate = yesterdaySnapJson?.data?.date || '';
        if (yesterdaySnapJson?.success && Array.isArray(yesterdaySnapJson.data?.rows)) {
          yesterdaySnapJson.data.rows.forEach((r: any) => {
            const nm = normName(r.productName || r.product?.name || '');
            const wh = r.warehouse || '상온';
            const qty = r.currentQty != null
              ? Number(r.currentQty)
              : (Number(r.boxQty) * Number(r.packUnit || 1) + Number(r.pieceQty || 0));
            if (nm) {
              yesterdayMap.set(`${wh}|${nm}`, qty);
              prevKnownSet.add(`${wh}|${nm}`);
              if (!yesterdayMap.has(nm)) {
                yesterdayMap.set(nm, qty);
                prevKnownSet.add(nm);
              }
            }
          });
        }

        if (json.success && json.data && json.data.length > 0) {
          let estMatched = 0;
          const snapMap: Record<string, { stockDays: number | null; asOf: string; productName: string }> =
            snapJson?.success && snapJson.data?.map ? snapJson.data.map : {};
          const snapAsOf: string = snapJson?.success ? snapJson.data?.asOf || '' : '';
          const snapByNorm = new Map<string, { stockDays: number | null; asOf: string }>();
          Object.values(snapMap).forEach((s: any) => {
            const k = normName(s.productName || '');
            if (k && !snapByNorm.has(k) && s.stockDays != null) snapByNorm.set(k, s);
          });
          const snapOf = (code: string, name: string) => {
            if (code && snapMap[code] && snapMap[code].stockDays != null) return snapMap[code];
            const n = snapByNorm.get(normName(name || ''));
            return n || null;
          };
          const snapSrc: Record<string, number> = snapJson?.success && snapJson.data?.sources ? snapJson.data.sources : {};
          const loaded: StockItem[] = [];
          const seen = new Set<string>();
          json.data.forEach((inv: any, idx: number) => {
            const rawUnitPrice = Number(inv.bagPrice ?? inv.unitPrice) || 0;
            const price = rawUnitPrice > 0
              ? rawUnitPrice
              : (inv.currentQty > 0 && Number(inv.stockAmount) > 0 ? Number(inv.stockAmount) / Number(inv.currentQty) : 0);
            const name = inv.productName || inv.product?.name || '';
            const wh = inv.warehouse || '상온';
            const norm = normName(name);
            seen.add(norm);
            const inQty = Number(inv.inQty) || 0;
            const current = inv.currentQty !== undefined && inv.currentQty !== null
              ? Number(inv.currentQty)
              : 0;

            const pack =
              (Number(inv.packUnit) > 0 ? Number(inv.packUnit) : 0) ||
              inv.product?.boxQty ||
              1;
            const box = inv.boxQty !== undefined && Number(inv.boxQty) > 0
              ? Number(inv.boxQty)
              : Math.floor(current / pack);
            const piece = inv.pieceQty !== undefined && Number(inv.pieceQty) > 0
              ? Number(inv.pieceQty)
              : Math.round((current % pack) * 10) / 10;
            const uprice = Number(inv.unitPrice) > 0 ? Number(inv.unitPrice) : price;
            const rawDailyU = Number(inv.dailyUsage) > 0 ? Number(inv.dailyUsage) : 0;
            // 쌀 등 대용량 포대 자재(packUnit >= 100, 예: 평화햅쌀 500kg/포)의 일사용량이 포대 단위(7.5포)로 들어온 경우 kg 기본 단위로 통일
            const normalizedDailyU =
              pack >= 100 && rawDailyU > 0 && rawDailyU < 50 && current > 100
                ? rawDailyU * pack
                : rawDailyU;
            const dailyU = Math.round(normalizedDailyU * 100) / 100;
            const estEntry = lookupEst(wh, norm);
            const estDaily = estEntry ? Math.round((Number(estEntry.estDailyUsage) || 0) * 100) / 100 : 0;
            if (estDaily > 0) estMatched += 1;
            const cleanCode = String(inv.itemCode || inv.productCode || inv.product?.productCode || '').split('#')[0];

            // 실시간 수주연동 LIVE 계산값 조회
            const liveEntry = (cleanCode ? liveUsageByCode.get(cleanCode) : null) || liveUsageByNorm.get(norm);
            const liveDailyVal = liveEntry && liveEntry.liveDaily != null && !isNaN(Number(liveEntry.liveDaily))
              ? Number(liveEntry.liveDaily)
              : null;
            const liveDiffPct = liveEntry && liveEntry.diffPercent != null ? Number(liveEntry.diffPercent) : undefined;
            const liveMenus = liveEntry?.menuCount || 0;
            const baseDailyVal = dailyU > 0 ? dailyU : (liveEntry && Number(liveEntry.baselineDaily) > 0 ? Number(liveEntry.baselineDaily) : 0);

            // 사용 모드에 따른 최종 일사용량 및 버팀일 산출
            const chosenDaily = usageMode === 'LIVE' && liveDailyVal != null && liveDailyVal > 0
              ? liveDailyVal
              : (baseDailyVal > 0 ? baseDailyVal : estDaily);
            const effectiveDaily = chosenDaily > 0 ? chosenDaily : 0;

            const snapEntry = snapOf(cleanCode, name);
            const fallbackDays = (usageMode === 'LIVE' && liveDailyVal != null && liveDailyVal > 0)
              ? null
              : (snapEntry && snapEntry.stockDays != null ? Number(snapEntry.stockDays) : null);
            const cycleFromProduct = normalizeOrderCycleText(inv.product?.orderCycle);
            const inbound =
              cycleFromProduct ||
              (inv.inboundDate ? String(inv.inboundDate) : '') ||
              (inv.lastInDate ? String(inv.lastInDate).slice(5) : '') ||
              (inv.product?.partner?.leadTime ? `D+${inv.product.partner.leadTime}` : 'D+2');
            const autoSafety = calcSafetyStock(effectiveDaily, pack, parseLeadDays(inbound));
            const safety =
              isSnap && Number(inv.safetyStock) > 0
                ? Number(inv.safetyStock)
                : autoSafety > 0
                ? autoSafety
                : Number(inv.product?.safetyStockQty) > 0
                ? Number(inv.product.safetyStockQty)
                : 0;
            const nDays = calcStockDays(current, effectiveDaily, fallbackDays);

            const yKeyWh = `${wh}|${norm}`;
            const hasY = prevKnownSet.has(yKeyWh) || prevKnownSet.has(norm);
            const yQty = yesterdayMap.get(yKeyWh) ?? yesterdayMap.get(norm);
            const hasPrevStock = hasY || (inv.prevStock != null && !isNaN(Number(inv.prevStock)));
            const prevStockVal = yQty != null
              ? yQty
              : (inv.prevStock != null && !isNaN(Number(inv.prevStock))
                ? Number(inv.prevStock)
                : current);
            const diffStockVal = Math.round((current - prevStockVal) * 10) / 10;
            const rawUsage = (prevStockVal + inQty) - current;
            const actualUsageVal = hasPrevStock && rawUsage > 0 ? Math.round(rawUsage * 100) / 100 : 0;

            loaded.push({
              id: inv.id || idx + 1,
              snapId: isSnap ? inv.id : 0,
              whName: wh,
              vendor: inv.vendor || inv.product?.partner?.name || inv.product?.partnerId || '',
              orderSupplier: '',
              orderDays: Number(inv.product?.targetOrderDays ?? inv.targetOrderDays) || 0,
              itemCode: cleanCode,
              lotNo: inv.lotNo || '',
              lotDate: inv.lastInDate || '',
              itemType: inv.itemType || inv.category || inv.product?.category || '원자재',
              category: inv.product?.kind || inv.category || '원부자재',
              itemName: name,
              spec: inv.spec || inv.product?.spec || '',
              unit: pack >= 100 && /kg\/포|kg\b/i.test(name) ? 'kg' : (inv.unit || inv.product?.unit || 'kg'),
              inboundDate: inbound,
              expiryDate: inv.expiryDate || '',
              orderDay: inv.product?.partner?.orderDay || '',
              dailyUsage: chosenDaily,
              liveDailyUsage: liveDailyVal ?? undefined,
              masterDailyUsage: baseDailyVal > 0 ? baseDailyVal : undefined,
              usageSource: (liveDailyVal != null && liveDailyVal > 0 && usageMode === 'LIVE')
                ? 'LIVE_ORDER'
                : (baseDailyVal > 0 ? 'MASTER' : 'ESTIMATED'),
              liveMenuCount: liveMenus,
              liveDiffPercent: liveDiffPct,
              actualDailyUsage: actualUsageVal,
              hasPrevStock,
              prevSnapDate,
              estDailyUsage: estDaily,
              packUnit: pack,
              boxQty: box,
              pieceQty: piece,
              prevStock: prevStockVal,
              diffStock: diffStockVal,
              inQty: inQty,
              outQty: 0,
              currentStock: current,
              safetyStock: safety,
              shortage: current - safety,
              status: calcStockStatus(current, safety),
              stockDays: nDays,
              gfsDays: nDays,
              gfsAsOf: snapAsOf,
              burnRank: 0,
              fefoWarn: false,
              unitPrice: uprice,
              boxPrice: Number(inv.boxPrice) || calcBoxPrice(uprice, pack),
              totalAmount: Math.round(current * uprice),
              productId: inv.productId || inv.product?.id || undefined,
              productStatus: inv.productStatus || inv.product?.status || (inv.product?.isUsed === false ? '삭제' : '정상'),
              isUsed: inv.product?.isUsed !== false,
              discontinuedDate: inv.discontinuedDate || inv.product?.discontinuedDate || '',
            });
          });
          const freshIds = new Set<number>();
          setData(applyBurnRank(loaded));
          setDirtyRowIds(new Set());
          setPriceEditedIds(new Set());
          setNewRowIds(freshIds);
          setSnapshotMode(isSnap);
          const prevLabel = prevSnapDate ? `전일(${prevSnapDate.slice(5)}) 대비 ` : '';
          const liveSuffix = liveOrderMenuCount > 0
            ? ` · ⚡ 당일 수주 ${liveOrderMenuCount}종 실시간 연동 (${usageMode === 'LIVE' ? 'LIVE 일사용량' : '마스터 기준'})`
            : '';
          setMergeInfo(
            isSnap
              ? `${snapDate ? snapDate.slice(5) : ''} 확정 실사 ${loaded.length}건 · ${prevLabel}실사 기반 당일 실사용량 자동 산출${liveSuffix}`
              : `✅ DB 100% 일원화 정본 (${loaded.length}개 품목) · ${prevLabel}실시간 재고평가 연동${liveSuffix}`
          );
        }
      })
      .catch((err) => {
        console.error('Failed to load stock data', err);
        setMergeInfo('⚠️ 재고 데이터를 불러오지 못했습니다. 새로고침해 주세요.');
      });
  };

  // 날짜별 로드: 해당 날짜 스냅샷이 있으면 확정분, 없으면 현재고 LIVE (병렬 프리페치로 워터폴 제거)
  const loadByDate = async (date: string, discOverride?: boolean) => {
    const showDisc = discOverride ?? includeDiscontinued;
    const prefetched = {
      snapPromise: fetch('/api/gfs/snapshot').then((res) => res.json()).catch(() => null),
      estPromise: fetch(`/api/inventory/estimated-usage?days=20&targetDate=${date}`).then((res) => res.json()).catch(() => null),
      prevPromise: fetch(`/api/inventory/snapshot?prevTo=${date}`).then((res) => res.json()).catch(() => null),
      livePromise: fetch(`/api/gfs/live-usage?date=${date}`).then((res) => res.json()).catch(() => null),
    };
    try {
      const res = await fetch(`/api/inventory/snapshot?date=${date}`, { cache: 'no-store' });
      const json = await res.json();
      if (json.success && json.data?.exists && Array.isArray(json.data.rows)) {
        loadStockData(json.data.rows, date, showDisc, prefetched);
        return;
      }
    } catch {
      /* 스냅샷 조회 실패 시 현재고로 폴백 */
    }
    loadStockData(null, date, showDisc, prefetched);
  };

  // DB에 보관된 전체 실사 일자 목록 로드
  const loadAvailableSnapDates = async () => {
    try {
      const res = await fetch('/api/inventory/snapshot?dates=1', { cache: 'no-store' });
      const json = await res.json();
      if (json.success && Array.isArray(json.data)) {
        setAvailableSnapDates(json.data);
      }
    } catch (err) {
      console.error('Failed to load snapshot dates', err);
    }
  };

  useEffect(() => {
    // 진입 시 당일 스냅샷이 있으면 확정 실사 로드, 없으면 최신 발주서 기준 LIVE 로드
    const today = kstToday();
    setTargetDate(today);
    void loadByDate(today);
    void loadAvailableSnapDates();
  }, []);

  // 발주 화면 등 타 탭에서 품목 삭제/복구 시 현재 재고조회 테이블 실시간 동기화
  useEffect(() => {
    const onLifecycleChanged = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (detail?.source === 'stock') return;
      const { targetDate: td, includeDiscontinued: showDisc } = lifecycleSyncRef.current;
      void loadByDate(td || kstToday(), showDisc);
    };
    window.addEventListener('gfs-product-lifecycle-changed', onLifecycleChanged);
    return () => window.removeEventListener('gfs-product-lifecycle-changed', onLifecycleChanged);
  }, []);

  const handleDeleteProduct = async (row: StockDetailItem, reason: string): Promise<boolean> => {
    if (!row.productId) return false;
    try {
      const res = await fetch('/api/master/product/lifecycle', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: row.productId, action: 'delete', reason }),
      });
      const json = await res.json();
      if (!json.success) {
        alert('품목 삭제 실패: ' + (json.error || `HTTP ${res.status}`));
        return false;
      }
      setData((prev) =>
        prev.map((item) =>
          item.productId === row.productId
            ? { ...item, productStatus: '삭제', isUsed: false }
            : item
        )
      );
      setSaveStatusMsg(`🗑️ [${row.itemName}] 품목이 미사용(삭제) 처리되어 재고조회·발주 목록에서 제외되었습니다.`);
      window.dispatchEvent(
        new CustomEvent('gfs-product-lifecycle-changed', {
          detail: { source: 'stock', action: 'delete', ids: [row.productId] },
        })
      );
      return true;
    } catch (err: any) {
      alert('품목 삭제 중 통신 오류: ' + (err?.message || String(err)));
      return false;
    }
  };

  const handleRestoreProduct = async (row: StockItem | StockDetailItem) => {
    if (!row.productId || restoringProductId) return;
    setRestoringProductId(row.productId);
    try {
      const res = await fetch('/api/master/product/lifecycle', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: row.productId, action: 'restore' }),
      });
      const json = await res.json();
      if (!json.success) {
        alert('품목 복구 실패: ' + (json.error || `HTTP ${res.status}`));
        return;
      }
      setData((prev) =>
        prev.map((item) =>
          item.productId === row.productId
            ? { ...item, productStatus: '정상', isUsed: true }
            : item
        )
      );
      setSaveStatusMsg(`✅ [${row.itemName}] 품목이 정상 복구되어 발주 및 재고조회에 다시 표시됩니다.`);
      window.dispatchEvent(
        new CustomEvent('gfs-product-lifecycle-changed', {
          detail: { source: 'stock', action: 'restore', ids: [row.productId] },
        })
      );
    } catch (err: any) {
      alert('품목 복구 중 통신 오류: ' + (err?.message || String(err)));
    } finally {
      setRestoringProductId(null);
    }
  };

  const openAddModal = () => {
    setAddForm({
      whName: selectedWh !== '전체' ? selectedWh : '상온',
      itemName: '',
      vendor: '',
      itemCode: '',
      unit: 'kg',
      packUnit: '1',
      inboundDate: 'D+2',
      dailyUsage: '0',
      safetyStock: '0',
      boxQty: '0',
      pieceQty: '0',
      unitPrice: '0',
    });
    setIsAddModalOpen(true);
  };

  const handleAddNewItem = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = addForm.itemName.trim();
    if (!trimmedName) {
      alert('품명을 입력해주세요.');
      return;
    }
    const wh = addForm.whName || '상온';
    const normNew = normName(trimmedName);
    const dup = data.find((d) => d.whName === wh && normName(d.itemName) === normNew && d.productStatus !== '삭제');
    if (dup) {
      alert(`[${wh}] 창고에 동일한 품명(${dup.itemName})이 이미 등록되어 있습니다.`);
      return;
    }

    const pack = Math.max(1, Number(addForm.packUnit) || 1);
    const box = Math.max(0, Number(addForm.boxQty) || 0);
    const piece = Math.max(0, Number(addForm.pieceQty) || 0);
    const current = Math.round((box * pack + piece) * 100) / 100;
    const daily = Math.max(0, Number(addForm.dailyUsage) || 0);
    const uprice = Math.max(0, Number(addForm.unitPrice) || 0);
    const inbound = normalizeOrderCycleText(addForm.inboundDate) || addForm.inboundDate || 'D+2';
    const safety =
      Number(addForm.safetyStock) > 0
        ? Number(addForm.safetyStock)
        : calcSafetyStock(daily, pack, parseLeadDays(inbound));

    setIsAddingItem(true);
    try {
      const matRes = await fetch('/api/gfs/materialize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: [
            {
              productCode: addForm.itemCode.trim() || undefined,
              name: trimmedName,
              boxes: 1,
              packUnit: pack,
              bagPrice: uprice,
              supplierHeader: addForm.vendor.trim() || undefined,
              safetyStock: safety,
            },
          ],
        }),
      });
      const matJson = await matRes.json();
      if (!matJson.success) {
        alert(`품목 기준정보 등록 실패: ${matJson.error || '알 수 없는 오류'}`);
        return;
      }

      const matched = Array.isArray(matJson.data?.matched) ? matJson.data.matched[0] : null;
      const resolvedCode = matched?.productCode || addForm.itemCode.trim() || '';
      const resolvedProductId = matched?.productId || undefined;

      const stockRes = await fetch('/api/inventory/stock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          preserveZeroStock: true,
          effectiveDate: targetDate,
          items: [
            {
              productCode: resolvedCode || undefined,
              productName: trimmedName,
              warehouse: wh,
              currentQty: current,
              unitPrice: uprice,
              priceEdited: uprice > 0,
              priceSource: 'manual',
              vendor: addForm.vendor.trim(),
              safetyStock: safety,
              packUnit: pack,
              orderCycle: inbound,
              status: '정상',
              isUsed: true,
            },
          ],
        }),
      });
      const stockJson = await stockRes.json();
      if (!stockJson.success) {
        alert(`현재고 등록 실패: ${stockJson.error || '알 수 없는 오류'}`);
        return;
      }

      const tempId = Date.now();
      const newItem: StockItem = {
        id: tempId,
        snapId: 0,
        whName: wh,
        vendor: addForm.vendor.trim(),
        orderSupplier: '',
        orderDays: 0,
        itemCode: resolvedCode,
        lotNo: '',
        lotDate: targetDate,
        itemType: wh === '부자재' ? '부자재' : '원자재',
        category: wh === '부자재' ? '부자재' : '원부자재',
        itemName: trimmedName,
        spec: '',
        unit: addForm.unit || 'kg',
        inboundDate: inbound,
        expiryDate: '',
        orderDay: '',
        dailyUsage: daily,
        usageSource: daily > 0 ? 'MASTER' : 'ESTIMATED',
        actualDailyUsage: 0,
        hasPrevStock: false,
        estDailyUsage: daily,
        packUnit: pack,
        boxQty: box,
        pieceQty: piece,
        prevStock: current,
        diffStock: 0,
        inQty: 0,
        outQty: 0,
        currentStock: current,
        safetyStock: safety,
        shortage: current - safety,
        status: calcStockStatus(current, safety),
        stockDays: calcStockDays(current, daily),
        gfsDays: calcStockDays(current, daily),
        gfsAsOf: '',
        burnRank: 0,
        fefoWarn: false,
        unitPrice: uprice,
        boxPrice: calcBoxPrice(uprice, pack),
        totalAmount: Math.round(current * uprice),
        productId: resolvedProductId,
        productStatus: '정상',
        isUsed: true,
        discontinuedDate: '',
      };

      setData((prev) => applyBurnRank([newItem, ...prev]));
      setSelectedRowId(tempId);
      if (snapshotMode) {
        setDirtyRowIds((prev) => new Set(prev).add(tempId));
        setNewRowIds((prev) => new Set(prev).add(tempId));
      }
      setIsAddModalOpen(false);
      setSaveStatusMsg(`✅ [${trimmedName}] 신규 품목이 등록되었습니다.`);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('gfs-product-lifecycle-changed'));
      }
    } catch (err: any) {
      alert('신규 품목 등록 중 오류: ' + (err?.message || String(err)));
    } finally {
      setIsAddingItem(false);
    }
  };

  // 단축키 Ctrl+S / Cmd+S 로 저장 지원
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 's') {
        e.preventDefault();
        handleSave();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [dirtyRowIds, data]);

  // 셀 직접입력 시 연계 자동 계산 및 변경점 추적
  const handleCellChange = (rowId: any, columnKey: string, newValue: any) => {
    setData((prev) => {
      const next = prev.map((item, idx) => {
        const match = item.id === rowId || idx === rowId;
        if (!match) return item;

        const updated: StockItem = { ...item, [columnKey]: newValue };
        if (columnKey === 'inboundDate') {
          const normalizedCycle = normalizeOrderCycleText(newValue);
          if (normalizedCycle) updated.inboundDate = normalizedCycle;
        }
        if (columnKey === 'orderDays') {
          const parsedDays = parseFloat(String(newValue ?? '').replace(/[^0-9.]/g, ''));
          updated.orderDays =
            Number.isFinite(parsedDays) && parsedDays >= 0
              ? Math.round(parsedDays * 100) / 100
              : 0;
        }

        // 박스/낱개 수정 시 현재고 연동 계산 (엑셀 수식: 박스×입수+낱개)
        if (columnKey === 'boxQty' || columnKey === 'pieceQty') {
          const box = Number(columnKey === 'boxQty' ? newValue : updated.boxQty) || 0;
          const piece = Number(columnKey === 'pieceQty' ? newValue : updated.pieceQty) || 0;
          const pack = Number(updated.packUnit) || 0;
          updated.currentStock = box * pack + piece;
        }

        // 입수량 수정 시: 현재고가 있으면 박스/낱개 재산출, 없으면 0 유지 + 박스단가 재계산
        if (columnKey === 'packUnit') {
          const pack = Number(newValue) || 0;
          const cur = Number(updated.currentStock) || 0;
          if (pack > 0 && cur > 0) {
            updated.boxQty = Math.floor(cur / pack);
            updated.pieceQty = Math.round((cur % pack) * 10) / 10;
          } else {
            const box = Number(updated.boxQty) || 0;
            const piece = Number(updated.pieceQty) || 0;
            updated.currentStock = box * pack + piece;
          }
          updated.boxPrice = calcBoxPrice(Number(updated.unitPrice) || 0, normalizePackUnit(pack));
        }

        // 봉단가 <-> 박스단가 양방향 동기화
        if (columnKey === 'unitPrice') {
          const nextBag = Number(newValue) || 0;
          updated.unitPrice = nextBag;
          updated.boxPrice = calcBoxPrice(nextBag, normalizePackUnit(updated.packUnit));
        }
        if (columnKey === 'boxPrice') {
          const nextBox = Number(newValue) || 0;
          updated.boxPrice = nextBox;
          updated.unitPrice = calcBagPriceFromBox(nextBox, normalizePackUnit(updated.packUnit));
        }

        // 이월재고, 입출고 수정 시 현재고 연동 계산
        const prevStock = Number(columnKey === 'prevStock' ? newValue : updated.prevStock) || 0;
        const inQty = Number(columnKey === 'inQty' ? newValue : updated.inQty) || 0;
        const outQty = Number(columnKey === 'outQty' ? newValue : updated.outQty) || 0;

        if (columnKey === 'prevStock' || columnKey === 'outQty') {
          updated.currentStock = prevStock + inQty - outQty;
        }

        // 현재고(또는 이월/출고) 직접 수정 시 박스/낱개 역산 동기화
        if (
          columnKey === 'currentStock' ||
          columnKey === 'prevStock' ||
          columnKey === 'outQty'
        ) {
          const pack = Number(updated.packUnit) || 0;
          const cur = Number(updated.currentStock) || 0;
          if (pack > 0) {
            updated.boxQty = Math.floor(cur / pack);
            updated.pieceQty = Math.round((cur % pack) * 10) / 10;
          }
        }

        const currentStock = Number(updated.currentStock) || 0;
        const curPrev = Number(updated.prevStock) || 0;
        const curInQ = Number(updated.inQty) || 0;
        updated.diffStock = Math.round((currentStock - curPrev) * 10) / 10;
        const netConsumed = curPrev + curInQ - currentStock;
        updated.actualDailyUsage = updated.hasPrevStock !== false && netConsumed > 0 ? Math.round(netConsumed * 100) / 100 : 0;
        const unitPrice = Number(updated.unitPrice) || 0;
        const dailyUsage = Number(updated.dailyUsage) || 0;
        const estDaily = Number(updated.estDailyUsage) || 0;
        const effectiveDaily = dailyUsage > 0 ? dailyUsage : estDaily;

        if (columnKey === 'dailyUsage' || columnKey === 'packUnit' || columnKey === 'inboundDate') {
          updated.safetyStock = calcSafetyStock(
            effectiveDaily,
            Number(updated.packUnit) || 1,
            parseLeadDays(updated.inboundDate || updated.orderSupplier || '')
          );
        }
        const safetyStock = Number(updated.safetyStock) || 0;

        // 과부족, 재고유지일 및 재고금액 실시간 자동 계산
        updated.shortage = currentStock - safetyStock;
        updated.status = calcStockStatus(currentStock, safetyStock);
        updated.stockDays = effectiveDaily > 0
          ? Math.round((currentStock / effectiveDaily) * 10) / 10
          : (updated.stockDays ?? null);
        updated.gfsDays = updated.stockDays;
        updated.totalAmount = Math.round(currentStock * unitPrice);

        return updated;
      });
      // 유통기한 수정 시 FEFO 역전 여부만 재계산
      if (columnKey === 'expiryDate') {
        return applyBurnRank(next);
      }
      return next;
    });
    setDirtyRowIds((prev) => new Set(prev).add(Number(rowId)));
    if (columnKey === 'unitPrice' || columnKey === 'boxPrice') {
      setPriceEditedIds((prev) => new Set(prev).add(Number(rowId)));
      setManualPriceEditedIds((prev) => new Set(prev).add(Number(rowId)));
    }
  };

  // ERP LIVE 재계산: 금일 수주 x BOM = 자재별 일사용량 → 재고유지일 스냅샷 갱신
  const handleLiveRecalc = async () => {
    setIsLiving(true);
    try {
      const res = await fetch(`/api/gfs/live-usage?date=${targetDate}`);
      const json = await res.json();
      if (!json.success) {
        alert('LIVE 계산 실패: ' + (json.error || '알 수 없는 오류'));
        return;
      }
      const rows = json.data?.rows || [];
      if (rows.length === 0) {
        alert(`수주 없음 (${json.data?.asOf || ''}). 수주 등록 후 다시 시도하세요.`);
        return;
      }
      const saveRes = await fetch('/api/gfs/snapshot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source: 'erp',
          asOf: json.data.asOf,
          items: rows.map((r: any) => ({
            productCode: r.productCode,
            productName: r.productName,
            warehouse: r.warehouse || '',
            stockDays: r.liveDays,
          })),
        }),
      });
      const saveJson = await saveRes.json();
      if (!saveJson.success) {
        alert('스냅샷 저장 실패: ' + (saveJson.error || '알 수 없는 오류'));
        return;
      }
      alert(`LIVE 재계산 완료 (${json.data.asOf} 수주 ${json.data.orderCount}건 · 메뉴 ${json.data.menuCount}종)\n재고유지일 ${saveJson.data.saved}건 갱신됨`);
      void loadByDate(targetDate);
    } catch (e: any) {
      alert('LIVE 계산 중 오류: ' + e.message);
    } finally {
      setIsLiving(false);
    }
  };

  // 일일 재고조사표 엑셀 업로드 → 표 자동채움 (5시트 정본 그대로)
  const handleUploadFile = async (file: File) => {
    setIsUploading(true);
    try {
      // 파일명에서 일자 자동 감지 (예: 2026-11-03, 20261103, 11월 3일, 261103 등)
      let uploadTargetDate = targetDate;
      const matchYMD = file.name.match(/(20\d{2})[-_.](\d{1,2})[-_.](\d{1,2})/);
      if (matchYMD) {
        uploadTargetDate = `${matchYMD[1]}-${matchYMD[2].padStart(2, '0')}-${matchYMD[3].padStart(2, '0')}`;
      } else {
        const matchCompact = file.name.match(/(20\d{2})(\d{2})(\d{2})/);
        if (matchCompact) {
          uploadTargetDate = `${matchCompact[1]}-${matchCompact[2]}-${matchCompact[3]}`;
        } else {
          const matchMD = file.name.match(/(\d{1,2})월\s*(\d{1,2})일/);
          if (matchMD) {
            const nowY = new Date().getFullYear();
            uploadTargetDate = `${nowY}-${matchMD[1].padStart(2, '0')}-${matchMD[2].padStart(2, '0')}`;
          }
        }
      }
      if (uploadTargetDate !== targetDate) {
        setTargetDate(uploadTargetDate);
      }

      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      // 시트별 행 수집: R3 헤더, R4~ 데이터 (1거래처 2ID 3제품명 4발주주기 5일사용량 6유통기한/상태 7박스 8낱개 9현재고 10입수량 12봉단가)
      const cleanCodeOf = (s: unknown) => String(s ?? '').split('#')[0].trim();
      const next = data.map((d) => ({ ...d }));
      const nextByCodeName = new Map<string, StockItem>();
      const nextByCode = new Map<string, StockItem>();
      const nextByWhName = new Map<string, StockItem>();
      const nextByName = new Map<string, StockItem>();
      const nextByWhNorm = new Map<string, StockItem>();
      const nextByNorm = new Map<string, StockItem>();
      const registerRow = (d: StockItem) => {
        const cc = cleanCodeOf(d.itemCode);
        if (cc && d.itemName && !nextByCodeName.has(`${cc}|${d.itemName}`)) {
          nextByCodeName.set(`${cc}|${d.itemName}`, d);
        }
        if (cc && !nextByCode.has(cc)) {
          nextByCode.set(cc, d);
        }
        if (d.whName && d.itemName && !nextByWhName.has(`${d.whName}|${d.itemName}`)) {
          nextByWhName.set(`${d.whName}|${d.itemName}`, d);
        }
        if (d.itemName && !nextByName.has(d.itemName)) {
          nextByName.set(d.itemName, d);
        }
        const nk = normName(d.itemName);
        if (nk) {
          if (d.whName && !nextByWhNorm.has(`${d.whName}|${nk}`)) {
            nextByWhNorm.set(`${d.whName}|${nk}`, d);
          }
          if (!nextByNorm.has(nk)) nextByNorm.set(nk, d);
        }
      };
      next.forEach(registerRow);
      const dirtyIds = new Set<number>(dirtyRowIds);
      const priceEdited = new Set<number>(priceEditedIds);
      const freshIds = new Set<number>(newRowIds);
      const seenInUpload = new Map<number, { code: string; isTerminal: boolean; qty: number }>();
      const review: { id: number; name: string; kind: string; oldQty: number; curQty: number }[] = [];
      let added = 0;
      let updated = 0;
      let same = 0;
      let autoFilled = 0;
      let parsed = 0;
      let skippedExcluded = 0;
      let tempId = -(Date.now() % 1000000) - 1;
      // 시트 감지: 표준 5개 창고 시트 우선, 없으면 주말 통합/단일 시트 자동 탐색
      const availableStandardSheets = AUDIT_SHEETS.filter((s) => wb.Sheets[s] != null);
      const isMultiSheet = availableStandardSheets.length > 0;
      const sheetsToProcess: { sheetName: string; defaultWh: string }[] = isMultiSheet
        ? availableStandardSheets.map((s) => ({ sheetName: s, defaultWh: s }))
        : wb.SheetNames.filter((sn) => wb.Sheets[sn] && !/불용|폐기|수식|코드|참고|기준/i.test(sn.trim()))
            .map((s) => ({ sheetName: s, defaultWh: '' }));

      // 만약 유효 시트가 하나도 걸러지지 않았다면 첫 번째 시트 채택
      if (sheetsToProcess.length === 0 && wb.SheetNames.length > 0) {
        sheetsToProcess.push({ sheetName: wb.SheetNames[0], defaultWh: '' });
      }

      for (const { sheetName, defaultWh } of sheetsToProcess) {
        const ws = wb.Sheets[sheetName];
        if (!ws) continue;
        const rows: any[][] = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null });
        if (!rows || rows.length === 0) continue;

        // 헤더 행 탐색 (최대 상위 10행 스캔)
        let headerIdx = -1;
        let isUpgradedSurveyTemplate = Boolean(wb.Sheets['요약']);
        let colMap = {
          name: 3,
          vendor: 1,
          code: 2,
          inbound: 4,
          daily: 5,
          expiry: 6,
          box: 7,
          piece: 8,
          current: 9,
          pack: 10,
          price: 12,
          wh: -1,
        };

        for (let r = 0; r < Math.min(10, rows.length); r++) {
          const row = rows[r];
          if (!Array.isArray(row)) continue;
          const hasNameHeader = row.some((c: any) => {
            const s = String(c ?? '').replace(/\s+/g, '');
            return /제품명|품명|품목명|자재명|원부자재명/.test(s);
          });
          if (hasNameHeader) {
            headerIdx = r;
            const hasUpgradedHeader = row.some((c: any) => {
              const s = String(c ?? '').replace(/\s+/g, '');
              return /투입완제품|금일소요량|전일\(봉\)/.test(s);
            });
            if (hasUpgradedHeader) isUpgradedSurveyTemplate = true;
            const newMap = isUpgradedSurveyTemplate
              ? {
                  name: -1,
                  vendor: -1,
                  code: -1,
                  inbound: -1,
                  daily: -1,
                  expiry: -1,
                  box: -1,
                  piece: -1,
                  current: -1,
                  pack: -1,
                  price: -1,
                  wh: -1,
                }
              : { ...colMap };
            row.forEach((cellVal: any, cIdx: number) => {
              const s = String(cellVal ?? '').replace(/\s+/g, '');
              if (/제품명|품명|품목명|자재명|원부자재명/.test(s)) newMap.name = cIdx;
              else if (/거래처|공급처|매입처|업체명|공급사/.test(s)) newMap.vendor = cIdx;
              else if (/ID|품번|품목코드|자재코드|^코드$/.test(s)) newMap.code = cIdx;
              else if (/입고일|발주주기|주기|리드타임/.test(s)) newMap.inbound = cIdx;
              else if (/일사용량|일일사용량|일사용/.test(s)) newMap.daily = cIdx;
              else if (/유통기한|소비기한|기한/.test(s)) newMap.expiry = cIdx;
              else if (/박스|box/i.test(s)) newMap.box = cIdx;
              else if (/낱개|낱개\(봉\)|봉수량|^봉$|^ea$/i.test(s) && !/입수|단가|전일|소요/.test(s)) newMap.piece = cIdx;
              else if (/현재고|실사재고|재고수량|^재고$/i.test(s)) newMap.current = cIdx;
              else if (/입수량|포장단위|^입수$/i.test(s)) newMap.pack = cIdx;
              else if (/봉단가|매입단가|^단가$/i.test(s)) newMap.price = cIdx;
              else if (/창고|보관창고|저장위치|창고명/.test(s)) newMap.wh = cIdx;
            });
            colMap = newMap;
            break;
          }
        }

        const startRow = headerIdx >= 0 ? headerIdx + 1 : 4;
        const SHEET_MAX_ROW: Record<string, number> = {
          부자재: 120,
          냉장1: 52,
          냉장2: 77,
          냉동: 73,
          상온: 88,
        };
        // 창고별 발주대상 마지노선 품목 (구양식 하단 삭제/불용행 자동 차단; 신규 업그레이드 양식은 합계 행까지 전체 반영)
        const SHEET_CUTOFF_KEYWORDS: Record<string, string> = {
          상온: '곱창삼각김밥김소프트',
          냉동: '홍피망슬라이스',
          냉장2: '진미채무침(ff용)',
          냉장1: '새콤한코울슬로우',
          부자재: '7칸공용뚜껑',
        };
        const cutoffKeyword = isUpgradedSurveyTemplate ? '' : (SHEET_CUTOFF_KEYWORDS[sheetName] || '');
        const maxRowLimit = isUpgradedSurveyTemplate ? rows.length : (SHEET_MAX_ROW[sheetName] || rows.length);
        const effectiveEndRow = Math.min(rows.length, maxRowLimit);

        // 부자재 시트가 전량 0재고인 경우 기존 DB 부자재 재고 보존(A2 정책)
        let sheetHasNonZeroStock = false;
        if (sheetName === '부자재') {
          for (let i = startRow; i < effectiveEndRow; i++) {
            const r = rows[i];
            if (!r) continue;
            if (r.some((c: any) => String(c ?? '').replace(/\s+/g, '') === '합계')) break;
            const nm = String(r[colMap.name] ?? '').trim();
            if (nm.length < 2 || nm === 'None' || nm === 'undefined' || /[\r\n]/.test(nm)) continue;
            const bx = colMap.box >= 0 ? Number(r[colMap.box]) || 0 : 0;
            const pc = colMap.piece >= 0 ? Number(r[colMap.piece]) || 0 : 0;
            const pk = colMap.pack >= 0 ? Number(r[colMap.pack]) || 0 : 0;
            const rc = colMap.current >= 0 && r[colMap.current] != null && !isNaN(Number(r[colMap.current]))
              ? Number(r[colMap.current])
              : null;
            const cq = rc !== null ? rc : (bx * pk + pc);
            if (cq > 0) {
              sheetHasNonZeroStock = true;
              break;
            }
          }
        }
        const preserveSheetStock = sheetName === '부자재' && !sheetHasNonZeroStock;

        for (let i = startRow; i < effectiveEndRow; i++) {
          const r = rows[i];
          if (!r) continue;
          if (r.some((c: any) => String(c ?? '').replace(/\s+/g, '') === '합계')) break;
          const rawNameCell = String(r[colMap.name] ?? '').trim();
          const name = rawNameCell.replace(/^\[신규\]\s*/, '').trim();
          if (name.length < 2 || name === 'None' || name === 'undefined') continue;
          // 부자재 다중행 메뉴 라벨(줄바꿈 포함) 및 헤더 반복행 차단
          if (/[\r\n]/.test(name) || /^(제품명|품명|품목명|자재명|합계|소계)$/.test(name)) continue;
          const norm = normName(name);
          if (!norm) continue;

          const box = colMap.box >= 0 ? Number(r[colMap.box]) || 0 : 0;
          const piece = colMap.piece >= 0 ? Number(r[colMap.piece]) || 0 : 0;
          const pack = colMap.pack >= 0 ? Number(r[colMap.pack]) || 0 : 0;

          const price = colMap.price >= 0 ? Number(r[colMap.price]) || 0 : 0;
          const vendor = colMap.vendor >= 0 ? String(r[colMap.vendor] ?? '').trim() : '';
          const itemId = colMap.code >= 0 && r[colMap.code] != null && String(r[colMap.code]).trim() !== '' ? String(r[colMap.code]).trim() : '';
          const cleanItemId = cleanCodeOf(itemId);
          const inboundRaw = colMap.inbound >= 0 ? String(r[colMap.inbound] ?? '').trim() : '';
          const inbound = normalizeOrderCycleText(inboundRaw) || inboundRaw;
          const expiry = colMap.expiry >= 0 && r[colMap.expiry] != null && String(r[colMap.expiry]).trim() !== '' ? String(r[colMap.expiry]).trim() : '';
          const lifecycle = parseExcelLifecycle(expiry, uploadTargetDate);
          const isDeletedRow = lifecycle.isTerminal || lifecycle.isScheduled || /삭제|불용|이관|단종/.test(expiry);

          // 창고명 우선 결정 (표준 시트명 우선 → 열 데이터)
          let wh = defaultWh;
          if (!wh && colMap.wh >= 0 && r[colMap.wh]) {
            wh = String(r[colMap.wh]).trim();
          }

          let exist =
            (wh ? nextByWhName.get(`${wh}|${name}`) : undefined) ||
            nextByName.get(name) ||
            (wh ? nextByWhNorm.get(`${wh}|${norm}`) : undefined) ||
            nextByNorm.get(norm) ||
            (cleanItemId ? nextByCodeName.get(`${cleanItemId}|${name}`) : undefined) ||
            (cleanItemId ? nextByCode.get(cleanItemId) : undefined);

          const hasNinePieceTypo =
            (pack === 1 && /9개입|9개/.test(name) && (exist?.packUnit || 0) === 9) ||
            (pack === 30 && /혜자도시락김/.test(name) && (exist?.packUnit || 0) === 300);
          const effectivePack = hasNinePieceTypo ? (exist?.packUnit || pack) : pack;

          const rawCurrentCell = colMap.current >= 0 ? r[colMap.current] : null;
          const rawCurrent =
            rawCurrentCell != null && String(rawCurrentCell).trim() !== '' && !isNaN(Number(rawCurrentCell))
              ? Number(rawCurrentCell)
              : null;
          const calcFromBoxPiece = box * (effectivePack || 0) + piece;
          const current =
            rawCurrent !== null && !(isUpgradedSurveyTemplate && rawCurrent === 0 && calcFromBoxPiece > 0)
              ? rawCurrent
              : calcFromBoxPiece;

          if (exist && seenInUpload.has(exist.id)) {
            if (isDeletedRow && current <= 0) {
              parsed += 1;
              continue;
            }
          }

          // 박스/낱개 역산출 보정 (현재고는 있으나 박스/낱개가 비어있는 경우)
          let resolvedBox = box;
          let resolvedPiece = piece;
          if (current > 0 && box === 0 && piece === 0 && effectivePack > 0) {
            resolvedBox = Math.floor(current / effectivePack);
            resolvedPiece = Math.round((current % effectivePack) * 100) / 100;
          }

          // 기존에 없는 0재고 삭제/부자재 라벨행은 신규 품목으로 생성하지 않음
          if (!exist && current <= 0 && (isDeletedRow || /^(내피|뚜껑|용기|필름|스티커|바코드|라벨)$/.test(expiry))) {
            if (cutoffKeyword && norm.includes(normName(cutoffKeyword))) break;
            continue;
          }

          // 발주대상(정상) 품목만 인식하고, 발주제외/미등록 품목은 자동 필터링
          if (!exist || exist.productStatus === '발주제외') {
            skippedExcluded += 1;
            if (cutoffKeyword && norm.includes(normName(cutoffKeyword))) break;
            continue;
          }

          if (!wh) {
            if (exist?.whName) {
              wh = exist.whName;
            } else if (name.startsWith('[냉장]')) {
              wh = '냉장1';
            } else if (name.startsWith('[냉동]')) {
              wh = '냉동';
            } else if (name.startsWith('[상온]')) {
              wh = '상온';
            } else if (/적색|청색|필름|봉투|스티커|박스|롤|감열지|용기/i.test(name)) {
              wh = '부자재';
            } else {
              wh = '상온';
            }
          }

          let fFormula = '';
          if (colMap.daily >= 0) {
            const fCell = ws[XLSX.utils.encode_cell({ r: i, c: colMap.daily })];
            fFormula = String(fCell?.f || '');
          }
          const rawDaily = colMap.daily >= 0 ? Number(r[colMap.daily]) || 0 : 0;
          const daily =
            rawDaily > 0 && (wh !== '부자재' || fFormula.includes('/K')) && effectivePack > 0
              ? Math.round(rawDaily * effectivePack * 100) / 100
              : Math.round(rawDaily * 100) / 100;
          const estEntry = estMapRef.current.byWhAndKey[`${wh}|${norm}`] || estMapRef.current.byKeyOnly[norm] || null;
          const estDaily = estEntry ? Math.round((Number(estEntry.estDailyUsage) || 0) * 100) / 100 : 0;
          // 안전재고 자동계산 (신규·0인 것만, 기존 수기값 유지)
          const autoSafety = calcSafetyStock(daily > 0 ? daily : estDaily, effectivePack, parseLeadDays(inbound));
          if (exist) {
            // 동일 norm의 삭제/0재고 중복행이 활성 재고(>0)를 0으로 덮어쓰지 않도록 보호
            if (isDeletedRow && current <= 0 && exist.currentStock > 0 && exist.itemName !== name) {
              parsed += 1;
              continue;
            }
            const oldStock = exist.currentStock;
            const nextCurrent = preserveSheetStock ? exist.currentStock : current;
            const nextBox = preserveSheetStock ? exist.boxQty : resolvedBox;
            const nextPiece = preserveSheetStock ? exist.pieceQty : resolvedPiece;
            const matchedStrictly =
              (wh && exist.whName === wh) ||
              (cleanItemId && cleanCodeOf(exist.itemCode) === cleanItemId) ||
              exist.itemName === name;
            const nextName = matchedStrictly && name ? name : exist.itemName;
            const nextProductStatus = lifecycle.status;
            const nextDiscDate = lifecycle.discontinuedDate || '';
            const nextIsUsed = !lifecycle.isTerminal;
            const shouldBackfillPrice = price > 0 && (exist.unitPrice || 0) <= 0;
            const newSafety = (!exist.safetyStock || exist.safetyStock <= 0) && autoSafety > 0 ? autoSafety : exist.safetyStock;
            // 유지일: 현재고 ÷ 일사용량 실시간 계산
            const fallbackDays = exist.stockDays;
            const effDaily = daily || exist.dailyUsage || estDaily;
            const nDays = calcStockDays(nextCurrent, effDaily, fallbackDays);
            const changed =
              exist.itemName !== nextName ||
              exist.whName !== wh ||
              (vendor && exist.vendor !== vendor) ||
              (inbound && exist.inboundDate !== inbound) ||
              exist.currentStock !== nextCurrent ||
              shouldBackfillPrice ||
              (expiry && exist.expiryDate !== expiry) ||
              (effectivePack > 0 && exist.packUnit !== effectivePack) ||
              (exist.productStatus || '정상') !== nextProductStatus ||
              (exist.discontinuedDate || '') !== nextDiscDate ||
              newSafety !== exist.safetyStock ||
              nDays !== exist.stockDays;
            seenInUpload.set(exist.id, { code: cleanItemId, isTerminal: isDeletedRow, qty: nextCurrent });
            exist.itemName = nextName;
            exist.whName = wh;
            if (vendor) exist.vendor = vendor;
            if (!exist.itemCode && itemId) exist.itemCode = itemId;
            if (inbound) exist.inboundDate = inbound;
            if (daily) {
              exist.dailyUsage = daily;
            }
            exist.estDailyUsage = estDaily;
            if (expiry) exist.expiryDate = expiry;
            if (effectivePack > 0) exist.packUnit = effectivePack;
            exist.productStatus = nextProductStatus;
            exist.discontinuedDate = nextDiscDate;
            exist.isUsed = nextIsUsed;
            if (!preserveSheetStock) {
              exist.boxQty = nextBox;
              exist.pieceQty = nextPiece;
              exist.currentStock = nextCurrent;
              exist.prevStock = oldStock;
              exist.diffStock = Math.round((nextCurrent - oldStock) * 10) / 10;
              const netUse = (oldStock + (exist.inQty || 0)) - nextCurrent;
              exist.actualDailyUsage = netUse > 0 ? Math.round(netUse * 100) / 100 : 0;
              exist.hasPrevStock = true;
            }
            if (shouldBackfillPrice) {
              exist.unitPrice = price;
              priceEdited.add(exist.id);
            }
            exist.boxPrice = calcBoxPrice(exist.unitPrice, normalizePackUnit(exist.packUnit));
            exist.totalAmount = Math.round(exist.currentStock * exist.unitPrice);
            exist.safetyStock = newSafety;
            exist.shortage = exist.currentStock - newSafety;
            exist.status = calcStockStatus(exist.currentStock, newSafety);
            exist.stockDays = nDays;
            // 빨간펜: 기존 대비 ±50% 이상 급변 행 표시 (부자재 0재고 보존 시 제외)
            if (!preserveSheetStock && oldStock > 0 && Math.abs(nextCurrent - oldStock) / oldStock >= 0.5) {
              review.push({ id: exist.id, name: exist.itemName, kind: nextCurrent > oldStock ? '급증' : '급감', oldQty: oldStock, curQty: nextCurrent });
            }
            if (changed) {
              updated += 1;
              if (autoSafety > 0) autoFilled += 1;
              dirtyIds.add(exist.id);
            } else {
              same += 1;
            }
          } else {
            const newSafety = autoSafety > 0 ? autoSafety : 0;
            if (autoSafety > 0) autoFilled += 1;
            const nEffDaily = daily > 0 ? daily : estDaily;
            const nDays = calcStockDays(current, nEffDaily, null);
            const row: StockItem = {
              id: tempId--,
              whName: wh,
              vendor,
              lotNo: '',
              lotDate: '',
              orderSupplier: '',
              orderDays: 0,
              itemCode: itemId,
              burnRank: 0,
              fefoWarn: false,
              itemType: wh === '부자재' ? '부자재' : '원자재',
              category: '원부자재',
              itemName: name,
              spec: '',
              unit: effectivePack >= 100 && /kg\/포|kg\b/i.test(name) ? 'kg' : 'box',
              inboundDate: inbound,
              expiryDate: expiry,
              orderDay: '',
              dailyUsage: daily,
              actualDailyUsage: 0,
              hasPrevStock: false,
              estDailyUsage: estDaily,
              packUnit: effectivePack || 1,
              boxQty: resolvedBox,
              pieceQty: resolvedPiece,
              prevStock: current,
              inQty: 0,
              outQty: 0,
              currentStock: current,
              safetyStock: newSafety,
              shortage: current - newSafety,
              status: calcStockStatus(current, newSafety),
              stockDays: nDays,
              gfsDays: null,
              gfsAsOf: '',
              unitPrice: price,
              boxPrice: calcBoxPrice(price, normalizePackUnit(effectivePack || 1)),
              totalAmount: Math.round(current * price),
              productStatus: lifecycle.status,
              discontinuedDate: lifecycle.discontinuedDate || '',
              isUsed: !lifecycle.isTerminal,
            };
            next.push(row);
            registerRow(row);
            seenInUpload.set(row.id, { code: cleanItemId, isTerminal: isDeletedRow, qty: current });
            freshIds.add(row.id);
            dirtyIds.add(row.id);
            added += 1;
            if (current > 0) {
              review.push({ id: row.id, name, kind: '신규', oldQty: 0, curQty: current });
            }
          }
          parsed += 1;
          if (cutoffKeyword && norm.includes(normName(cutoffKeyword))) {
            break;
          }
        }
      }
      if (parsed === 0) {
        alert('엑셀에서 품목 행을 찾지 못했습니다. 일일 재고조사표 양식인지 확인하세요.');
        return;
      }
      justUploadedRef.current = true;
      setData(applyBurnRank(next));
      setDirtyRowIds(dirtyIds);
      setPriceEditedIds(priceEdited);
      setNewRowIds(freshIds);
      setReviewList(review);
      setReviewOpen(review.length > 0);
      const formatLabel = isMultiSheet
        ? `표준 5개 창고 시트 (${availableStandardSheets.join(', ')})`
        : `주말/통합 양식 (${sheetsToProcess.map((s) => s.sheetName).join(', ')})`;
      alert(
        `업로드 반영 완료 (${uploadTargetDate} 기준):\n` +
        `• 양식 구분: ${formatLabel}\n` +
        `• 수집 품목: 총 ${parsed}건 (변경 ${updated}건 · 동일 ${same}건 · 발주제외 필터링 ${skippedExcluded}건)\n` +
        `• 안전재고 자동계산: ${autoFilled}건 · 수량 급변 확인필요: ${review.length}건\n\n` +
        `⚠️ 알림: 현재 화면 표에 임시 반영된 상태입니다.\n` +
        `반드시 상단의 [저장 (Ctrl+S)] 버튼을 누르셔야 데이터베이스에 [${uploadTargetDate} 확정 실사]로 영구 저장됩니다.`
      );
    } catch (e: any) {
      alert('엑셀 파싱 실패: ' + (e.message || '알 수 없는 오류'));
    } finally {
      setIsUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  // 재고 직접 수정 내역 일괄 DB 저장 (선(先) 검증 가드레일 + 청크 분할 고속 저장)
  const handleSave = async () => {
    if (dirtyRowIds.size === 0) {
      alert('수정된 재고 내역이 없습니다.');
      return;
    }

    // 0) 사전 정합성 검사 (Client-side Pre-flight Check - 서버 500 에러 및 타임아웃 100% 예방)
    setSaveStatusMsg('데이터 무결성 검증 중...');
    const validationErrors: string[] = [];
    data.forEach((d, idx) => {
      if (!d.itemName || !d.itemName.trim()) {
        validationErrors.push(`행 #${idx + 1}: 품명이 비어 있습니다.`);
      }
      if (isNaN(Number(d.currentStock))) {
        validationErrors.push(`행 #${idx + 1} [${d.itemName}]: 현재고 수량이 유효한 숫자가 아닙니다.`);
      }
    });

    if (validationErrors.length > 0) {
      alert(
        `저장 전 데이터 무결성 검사 실패 (${validationErrors.length}건):\n` +
          validationErrors.slice(0, 5).join('\n') +
          (validationErrors.length > 5 ? `\n...외 ${validationErrors.length - 5}건` : '')
      );
      setSaveStatusMsg(null);
      return;
    }

    setIsSaving(true);
    try {
      const dirty = data.filter((d) => dirtyRowIds.has(d.id));
      const existing = dirty.filter((d) => !newRowIds.has(d.id));
      const fresh = dirty.filter((d) => newRowIds.has(d.id));
      const existingInv = existing.filter((d) => !(d.snapId || 0));
      const isToday = targetDate === kstToday();
      const shouldSyncLive = isToday || !snapshotMode || existingInv.length > 0;

      // 1) 신규행: 품목 자동생성(materialize) — 비정형/삭제/0재고 라벨 제외 및 품번 전달로 중복 생성 차단
      const codeByNorm = new Map<string, string>();
      const freshForMat = fresh.filter((d) => {
        if (/[\r\n]/.test(d.itemName || '')) return false;
        const exp = String(d.expiryDate || '').trim();
        if (/삭제|불용|이관|단종/.test(exp) && d.currentStock <= 0) return false;
        if (/^(내피|뚜껑|용기|필름|스티커|바코드|라벨)$/.test(exp) && d.currentStock <= 0) return false;
        return true;
      });
      if (freshForMat.length > 0) {
        setSaveStatusMsg(`신규 품목 기준정보 등록 중 (${freshForMat.length}건)...`);
        const matRes = await fetch('/api/gfs/materialize', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            items: freshForMat.map((d) => ({
              productCode: d.itemCode || undefined,
              name: d.itemName,
              boxes: 1,
              packUnit: d.packUnit,
              bagPrice: d.unitPrice,
              supplierHeader: d.vendor,
              safetyStock: d.safetyStock,
              expiryDate: d.expiryDate || undefined,
            })),
          }),
        });
        const matJson = await matRes.json();
        if (!matJson.success) {
          alert(`신규 품목 생성 실패: ${matJson.error || '알 수 없는 오류'}`);
          return;
        }
        (matJson.data?.matched || []).forEach((m: any) => {
          if (m.productCode && m.productName) codeByNorm.set(normName(m.productName), m.productCode);
        });
      }
      const codeOf = (d: StockItem) =>
        (newRowIds.has(d.id) ? codeByNorm.get(normName(d.itemName)) : undefined) || d.itemCode || '';

      // 2) 날짜별 스냅샷 저장 (표 전체 상태 = 해당 날짜 확정분, 멱등 교체)
      setSaveStatusMsg(`확정 스냅샷 저장 중 (${data.length}건)...`);
      const snapRes = await fetch('/api/inventory/snapshot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          date: targetDate,
          rows: data.map((d) => ({
            productCode: codeOf(d),
            productName: d.itemName,
            warehouse: d.whName,
            lotNo: d.lotNo || '',
            expiryDate: d.expiryDate || '',
            currentQty: d.currentStock,
            dailyUsage: d.dailyUsage,
            packUnit: d.packUnit,
            boxQty: d.boxQty,
            pieceQty: d.pieceQty,
            unit: d.unit,
            unitPrice: d.unitPrice,
            safetyStock: d.safetyStock,
            inboundDate: d.inboundDate || '',
            vendor: d.vendor || '',
            itemCode: d.itemCode || '',
            category: d.category || '',
            itemType: d.itemType || '',
            spec: d.spec || '',
            productStatus: d.productStatus || '정상',
            discontinuedDate: d.discontinuedDate || '',
            orderCycle: normalizeOrderCycleText(d.inboundDate) || '',
          })),
        }),
      });
      const snapJson = await snapRes.json();
      if (!snapJson.success) {
        alert(`스냅샷 저장 실패: ${snapJson.error || '알 수 없는 오류'}`);
        return;
      }

      // 3) 오늘분, 명시적 LIVE 현재고 수정, 또는 엑셀 업로드 직후에는 현재고(Inventory) + 마스터(입수량/발주주기/생애주기/단가)까지 동기화
      const isTodayOrFuture = targetDate >= kstToday() || justUploadedRef.current;
      let liveSyncSuccess = false;
      if (shouldSyncLive && isTodayOrFuture) {
        try {
          setSaveStatusMsg('LIVE 현재고 동기화 중...');
          // 3-1) 유효한 ID가 있는 기존 행만 PUT 일괄 갱신
          const validExisting = existingInv.filter((d) => Number(d.id) > 0);
          if (validExisting.length > 0) {
            const updates = validExisting.map((d) => ({
              id: Number(d.id),
              warehouse: d.whName,
              currentQty: d.currentStock,
              dailyUsage: d.dailyUsage,
              ...(priceEditedIds.has(d.id)
                ? {
                    unitPrice: d.unitPrice,
                    priceEdited: true,
                    priceSource: (manualPriceEditedIds.has(d.id) ? 'manual' : 'upload') as 'manual' | 'upload',
                  }
                : {
                    priceEdited: false,
                    priceSource: (justUploadedRef.current ? 'upload' : 'manual') as 'manual' | 'upload',
                  }),
              stockAmount: d.totalAmount,
              safetyStock: d.safetyStock,
              expiryDate: d.expiryDate,
              packUnit: d.packUnit,
              boxQty: d.boxQty,
              orderCycle: normalizeOrderCycleText(d.inboundDate) || d.inboundDate,
              targetOrderDays: d.orderDays,
              productName: d.itemName,
              status: d.productStatus,
              discontinuedDate: d.discontinuedDate,
              isUsed: d.isUsed,
              effectiveDate: targetDate,
            }));

            await fetch('/api/inventory/stock', {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ updates }),
            });
          }

          // 3-2) PUT 대상(existingInv)을 제외한 신규/스냅샷 기원 행만 POST 동기화 (이중 DB 갱신 제거)
          const putHandledIds = new Set(validExisting.map((d) => d.id));
          const syncRows = (dirty.length > 0 ? dirty : data).filter((d) => !putHandledIds.has(d.id));
          const syncItems = syncRows.map((d) => ({
            productCode: codeOf(d) || undefined,
            productName: d.itemName,
            warehouse: d.whName,
            currentQty: d.currentStock,
            ...(priceEditedIds.has(d.id)
              ? {
                  unitPrice: d.unitPrice,
                  priceEdited: true,
                  priceSource: (manualPriceEditedIds.has(d.id) ? 'manual' : 'upload') as 'manual' | 'upload',
                }
              : {
                  ...(d.unitPrice > 0 ? { unitPrice: d.unitPrice } : {}),
                  priceEdited: false,
                  priceSource: 'upload' as const,
                }),
            expiryDate: d.expiryDate,
            vendor: d.vendor,
            safetyStock: d.safetyStock,
            packUnit: d.packUnit,
            orderCycle: normalizeOrderCycleText(d.inboundDate) || d.inboundDate,
            targetOrderDays: d.orderDays,
            status: d.productStatus,
            discontinuedDate: d.discontinuedDate,
            isUsed: d.isUsed,
          }));

          const CHUNK = 150;
          for (let i = 0; i < syncItems.length; i += CHUNK) {
            const chunk = syncItems.slice(i, i + CHUNK);
            await fetch('/api/inventory/stock', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                items: chunk,
                preserveZeroStock: true,
                effectiveDate: targetDate,
              }),
            });
          }
          liveSyncSuccess = true;
        } catch (syncErr) {
          console.warn('현재고 LIVE 동기화 경고:', syncErr);
        }
      }

      justUploadedRef.current = false;
      setDirtyRowIds(new Set());
      setPriceEditedIds(new Set());
      setManualPriceEditedIds(new Set());
      setNewRowIds(new Set());
      alert(
        `저장 완료 (${targetDate} 실사 확정 ${snapJson.count}건 저장됨${
          liveSyncSuccess ? ' · 현재고 LIVE 동기화 완료' : ''
        })`
      );
      void loadByDate(targetDate);
      void loadAvailableSnapDates();
    } catch (err: any) {
      console.error(err);
      alert(`저장 중 오류 발생: ${err.message}`);
    } finally {
      setIsSaving(false);
      setSaveStatusMsg(null);
    }
  };

  // Day shift
  const shiftDay = (delta: number) => {
    const d = new Date(targetDate + 'T00:00:00');
    d.setDate(d.getDate() + delta);
    const next = toLocalISODate(d);
    setTargetDate(next);
    void loadByDate(next);
  };

  // Filtered rows
  const vendors = useMemo(() => {
    const s = new Set<string>();
    data.forEach((d) => { if (d.vendor) s.add(d.vendor); });
    return [...s].sort((a, b) => a.localeCompare(b, 'ko'));
  }, [data]);

  const filteredData = useMemo(() => {
    return data.filter((item) => {
      if (!includeDiscontinued) {
        // 명시적으로 삭제(status='삭제')되었거나 미사용(isUsed=false) 처리된 품목은 잔여 재고가 있더라도 숨김
        if (item.productStatus === '삭제' || item.isUsed === false) {
          return false;
        }
        if (item.currentStock <= 0 && isTerminalProductStatus(item.productStatus)) {
          return false;
        }
      }
      if (selectedWh !== '전체' && item.whName !== selectedWh) return false;
      if (selectedType !== '전체' && item.itemType !== selectedType) return false;
      if (selectedVendor !== '전체' && item.vendor !== selectedVendor) return false;
      if (selectedStatus !== '전체' && item.status !== selectedStatus) return false;
      if (selectedExpiry !== '전체') {
        const dd = expiryInDays(item.expiryDate, targetDate);
        if (dd === null) return false;
        if (selectedExpiry === '만료' && dd >= 0) return false;
        if (selectedExpiry === 'D-7' && !(dd >= 0 && dd <= 7)) return false;
        if (selectedExpiry === 'D-30' && !(dd >= 0 && dd <= 30)) return false;
      }
      if (onlyShortage && item.shortage >= 0) return false;
      if (
        keyword.trim() &&
        !matchesSearchKeyword([item.itemName, item.itemCode, item.category, item.vendor], keyword)
      ) {
        return false;
      }
      return true;
    });
  }, [data, includeDiscontinued, selectedWh, selectedType, selectedVendor, selectedStatus, selectedExpiry, targetDate, onlyShortage, keyword]);

  // Summaries
  const summaries = useMemo(() => {
    let prevStock = 0;
    let inQty = 0;
    let outQty = 0;
    let currentStock = 0;
    let diffStock = 0;
    let totalAmount = 0;

    filteredData.forEach((row) => {
      prevStock += row.prevStock;
      inQty += row.inQty;
      outQty += row.outQty;
      currentStock += row.currentStock;
      diffStock += (row.diffStock ?? (row.currentStock - row.prevStock));
      totalAmount += row.totalAmount;
    });

    return {
      prevStock,
      inQty,
      outQty,
      currentStock,
      diffStock,
      totalAmount,
    };
  }, [filteredData]);

  // 창고별 등록 품목 수 (원클릭 탭 버튼용)
  const whCounts = useMemo(() => {
    const counts: Record<string, number> = {
      '전체': data.length,
      '상온': 0,
      '냉장1': 0,
      '냉장2': 0,
      '냉동': 0,
      '부자재': 0,
    };
    data.forEach((d) => {
      const wh = d.whName;
      if (counts[wh] !== undefined) {
        counts[wh]++;
      }
    });
    return counts;
  }, [data]);

  // 안전재고 부족 및 품절 통계 (KPI 요약 카드용)
  const shortageStats = useMemo(() => {
    let shortageCount = 0;
    let outOfStockCount = 0;
    data.forEach((row) => {
      if (row.currentStock <= 0 || row.status === '품절') {
        outOfStockCount++;
        shortageCount++;
      } else if (row.status === '부족' || row.shortage < 0) {
        shortageCount++;
      }
    });
    return { shortageCount, outOfStockCount };
  }, [data]);

  // 오늘/어제 등 상대 일자 퀵 점프
  const setDateOffset = (offsetDays: number) => {
    const d = new Date(kstToday() + 'T00:00:00');
    d.setDate(d.getDate() + offsetDays);
    const next = toLocalISODate(d);
    setTargetDate(next);
    void loadByDate(next);
  };

  const columns: MasterGridColumnDef[] = [
    {
      key: 'whName',
      label: locked ? '창고명 🔒' : '창고명',
      width: '3.8%',
      minWidth: '54px',
      align: 'center',
      sortable: true,
      filterable: true,
      editable: !locked,
      ...(locked ? { format: 'text' as const } : { format: 'dropdown' as const, options: WAREHOUSES }),
    },
    {
      key: 'vendor',
      label: '거래처',
      width: '6.8%',
      minWidth: '88px',
      align: 'left',
      sortable: true,
      filterable: true,
      editable: false,
      render: (v) => <span title={String(v || '')}>{v}</span>,
    },
    {
      key: 'itemCode',
      label: '품번',
      width: '4.2%',
      minWidth: '58px',
      align: 'center',
      sortable: true,
      filterable: true,
      editable: false,
    },
    {
      key: 'itemType',
      label: '구분',
      width: '4.0%',
      minWidth: '50px',
      align: 'center',
      sortable: true,
      editable: false,
    },
    {
      key: 'itemName',
      label: '품명',
      width: '15.5%',
      minWidth: '180px',
      sortable: true,
      filterable: true,
      editable: false,
      render: (v, row) => {
        const isDeletedRow = row.productStatus === '삭제' || row.isUsed === false;
        return (
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setDetailItem(row);
              }}
              className={`text-left font-black tracking-tight truncate cursor-pointer hover:text-blue-700 hover:underline transition-colors ${
                isDeletedRow ? 'line-through text-slate-400' : 'text-slate-900'
              } ${
                density === 'large' ? 'text-[16px]' : density === 'spacious' ? 'text-[15px]' : 'text-[13px]'
              }`}
              title={`${String(v || '')} — 클릭하여 전 창고·LOT 전체 내용 보기 및 미사용 삭제`}
            >
              {v}
            </button>
            <ProductLifecycleBadge
              status={row.productStatus}
              discontinuedDate={row.discontinuedDate}
              isUsed={row.isUsed}
              name={String(v || '')}
              refDate={targetDate}
            />
            {isDeletedRow && row.productId ? (
              <button
                type="button"
                disabled={restoringProductId === row.productId}
                onClick={(e) => {
                  e.stopPropagation();
                  void handleRestoreProduct(row);
                }}
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[10.5px] font-black shrink-0 cursor-pointer transition shadow-2xs disabled:opacity-50"
                title="잘못 삭제된 품목을 즉시 복구하여 발주 및 재고조회에 다시 표시합니다."
              >
                <RotateCcw size={10} />
                <span>{restoringProductId === row.productId ? '복구중' : '복구'}</span>
              </button>
            ) : row.productId ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setSubstituteTargetProductId(row.productId!);
                }}
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-slate-100 hover:bg-blue-600 text-slate-600 hover:text-white border border-slate-200 hover:border-blue-600 text-[10.5px] font-bold shrink-0 cursor-pointer transition"
                title="대체품 지정/변경 (BOM 일괄 치환 및 재고 전환)"
              >
                <ArrowLeftRight size={10} />
                <span>대체</span>
              </button>
            ) : null}
          </div>
        );
      },
    },
    {
      key: 'unit',
      label: '단위',
      width: '2.6%',
      minWidth: '36px',
      align: 'center',
      editable: false,
    },
    {
      key: 'orderDays',
      label: locked ? '확보일수 🔒' : '확보일수',
      width: '3.8%',
      minWidth: '54px',
      align: 'right',
      sortable: true,
      editable: !locked,
      render: (val: number) => {
        const num = Number(val) || 0;
        if (num <= 0) return <span className="text-slate-300">-</span>;
        return <span className="font-semibold text-indigo-700">{Number(num.toFixed(2))}일</span>;
      },
    },
    {
      key: 'inboundDate',
      label: locked ? '발주주기 🔒' : '발주주기',
      width: '3.6%',
      minWidth: '52px',
      align: 'center',
      editable: !locked,
    },
    {
      key: 'dailyUsage',
      label: usageMode === 'LIVE' ? 'BOM 일사용량 ⚡' : (locked ? 'BOM 일사용량 🔒' : 'BOM 일사용량'),
      width: '5.7%',
      minWidth: '85px',
      align: 'right',
      format: 'number',
      sortable: true,
      editable: !locked,
      render: (v, row) => {
        const num = Number(v);
        if (!(num > 0)) return <span className="text-gray-400">-</span>;
        const pack = Number(row.packUnit) || 1;
        const disp = Number(num.toFixed(2)).toLocaleString();
        const rawBox = num / pack;
        const boxVal = rawBox < 0.05 ? Number(rawBox.toFixed(3)) : rawBox < 0.1 ? Number(rawBox.toFixed(2)) : Number(rawBox.toFixed(1));
        const boxTxt = pack > 1 ? `(${boxVal}박)` : '';
        const isLive = row.usageSource === 'LIVE_ORDER';
        const diffPct = row.liveDiffPercent;
        const masterVal = row.masterDailyUsage;

        return (
          <div className="flex items-center justify-end gap-1">
            {isLive && (
              <span
                className="inline-flex items-center text-[10px] px-1 py-0.5 rounded font-black bg-emerald-100 text-emerald-800"
                title={`당일 수주 ${row.liveMenuCount || 0}종 연동 LIVE 계산${masterVal ? ` (마스터 기준치: ${masterVal})` : ''}`}
              >
                ⚡
              </span>
            )}
            <span
              className={`font-mono whitespace-nowrap ${isLive ? 'text-emerald-700 font-bold' : 'text-gray-800'}`}
              title={
                isLive
                  ? `⚡ 수주연동 LIVE 일사용량: ${disp} (반영 메뉴 ${row.liveMenuCount || 0}종)${
                      masterVal ? `\n마스터 기준치: ${masterVal} (변동률 ${diffPct && diffPct > 0 ? `+${diffPct}` : diffPct || 0}%)` : ''
                    }${pack > 1 ? `\n약 ${(num / pack).toFixed(2)}박스/일 (입수량 ${pack})` : ''}`
                  : (pack > 1
                      ? `BOM 일사용량(마스터): ${disp} (약 ${(num / pack).toFixed(2)}박스/일, 입수량 ${pack})`
                      : `BOM 일사용량(마스터): ${disp}`)
              }
            >
              {disp}
              {boxTxt && <span className={`ml-0.5 text-[10px] font-sans ${isLive ? 'text-emerald-600' : 'text-gray-500'}`}>{boxTxt}</span>}
            </span>
            {isLive && diffPct != null && Math.abs(diffPct) >= 20 && (
              <span
                className={`text-[9px] px-1 rounded font-mono font-bold ${
                  diffPct > 0 ? 'bg-amber-100 text-amber-800' : 'bg-blue-100 text-blue-800'
                }`}
                title={`마스터 기준치 대비 수주 변동률: ${diffPct > 0 ? `+${diffPct}` : diffPct}%`}
              >
                {diffPct > 0 ? `+${diffPct}%` : `${diffPct}%`}
              </span>
            )}
          </div>
        );
      },
    },
    {
      key: 'actualDailyUsage',
      label: '당일 실사용량',
      width: '5.7%',
      minWidth: '76px',
      align: 'right',
      format: 'number',
      sortable: true,
      editable: false,
      render: (v, row) => {
        if (row.hasPrevStock === false || row.prevStock === undefined || row.prevStock === null) {
          return <span className="text-gray-400 font-mono text-xs" title="비교할 전일 실사 재고 없음">-</span>;
        }

        const prev = Number(row.prevStock) || 0;
        const inQ = Number(row.inQty) || 0;
        const cur = Number(row.currentStock) || 0;
        const pack = Number(row.packUnit) || 1;
        const netConsumed = prev + inQ - cur;
        const usage = netConsumed > 0 ? Math.round(netConsumed * 100) / 100 : 0;
        const prevLabel = row.prevSnapDate ? `${row.prevSnapDate.slice(5)} 대비 ` : '전일 대비 ';

        if (usage > 0) {
          const disp = Number(usage.toFixed(2)).toLocaleString();
          const rawBox = usage / pack;
          const boxVal = pack > 1 ? (rawBox < 0.05 ? Number(rawBox.toFixed(3)) : rawBox < 0.1 ? Number(rawBox.toFixed(2)) : Number(rawBox.toFixed(1))) : 0;
          const boxTxt = pack > 1 ? `(${boxVal}박)` : '';
          return (
            <span
              className="font-mono font-bold text-emerald-700 whitespace-nowrap"
              title={`${prevLabel}실사용량: ${disp} (전일 ${prev.toLocaleString()} + 입고 ${inQ.toLocaleString()} - 현재 ${cur.toLocaleString()})${
                pack > 1 ? ` · 약 ${(usage / pack).toFixed(2)}박스 (입수량 ${pack})` : ''
              }`}
            >
              {disp}
              {boxTxt && <span className="ml-0.5 text-[10px] text-emerald-600 font-normal font-sans">{boxTxt}</span>}
            </span>
          );
        }

        if (cur > prev + inQ) {
          const increase = Math.round((cur - (prev + inQ)) * 10) / 10;
          return (
            <span
              className="font-mono text-blue-600 font-semibold text-xs whitespace-nowrap"
              title={`${prevLabel}재고 증가 (+${increase.toLocaleString()}): 전일 ${prev.toLocaleString()} → 현재 ${cur.toLocaleString()} (신규 입고 반영)`}
            >
              0 <span className="text-[10px] text-blue-500 font-sans">(+입고)</span>
            </span>
          );
        }

        return <span className="text-gray-400 font-mono text-xs" title={`${prevLabel}재고 변동 없음 (사용량 0)`}>0</span>;
      },
    },
    {
      key: 'packUnit',
      label: locked ? '입수량 🔒' : '입수량',
      width: '3.2%',
      minWidth: '44px',
      align: 'right',
      format: 'number',
      editable: !locked,
    },
    {
      key: 'boxQty',
      label: locked ? '박스 🔒' : '박스',
      width: '2.8%',
      minWidth: '38px',
      align: 'right',
      format: 'number',
      editable: !locked,
    },
    {
      key: 'pieceQty',
      label: locked ? '낱개 🔒' : '낱개',
      width: '2.8%',
      minWidth: '38px',
      align: 'right',
      format: 'number',
      editable: !locked,
    },
    {
      key: 'inQty',
      label: '입고수량',
      width: '3.4%',
      minWidth: '48px',
      align: 'right',
      format: 'number',
      sortable: true,
      editable: false,
    },
    {
      key: 'prevStock',
      label: locked ? '전일재고 🔒' : '전일재고',
      width: '3.8%',
      minWidth: '52px',
      align: 'right',
      format: 'number',
      sortable: true,
      editable: !locked,
    },
    {
      key: 'currentStock',
      label: locked ? '현재고 🔒' : '현재고',
      width: '4.0%',
      minWidth: '56px',
      align: 'right',
      format: 'number',
      sortable: true,
      editable: !locked,
      isDangerText: (v, row) => row.currentStock < row.safetyStock,
      render: (v, row) => (
        <span
          className={`font-black font-mono ${
            row.currentStock < row.safetyStock ? 'text-red-600' : 'text-slate-900'
          } ${density === 'large' ? 'text-[16px]' : density === 'spacious' ? 'text-[15px]' : 'text-[13px]'}`}
        >
          {Number(v).toLocaleString()}
        </span>
      ),
    },
    {
      key: 'stockDays',
      label: '재고유지일',
      width: '4.2%',
      minWidth: '58px',
      align: 'right',
      sortable: true,
      editable: false,
      render: (v) => {
        const num = Number(v);
        const hasVal = v != null && v !== '' && !isNaN(num);
        const colorCls = !hasVal
          ? 'text-gray-400'
          : num < 1.5
          ? 'text-red-600 font-black'
          : num < 3
          ? 'text-amber-700 font-black'
          : 'text-indigo-700 font-black';
        return (
          <span className={`font-mono font-bold ${colorCls} ${density === 'large' ? 'text-[15px]' : density === 'spacious' ? 'text-[14px]' : 'text-[12.5px]'}`}>
            {hasVal ? `${num.toFixed(1)}일` : '-'}
          </span>
        );
      },
    },
    {
      key: 'safetyStock',
      label: '안전재고',
      width: '3.8%',
      minWidth: '54px',
      align: 'right',
      format: 'number',
      sortable: true,
      editable: true,
      render: (v, row) => {
        const num = Number(v) || 0;
        const effDaily = Number(row.dailyUsage) > 0 ? Number(row.dailyUsage) : Number(row.estDailyUsage) || 0;
        const lead = parseLeadDays(row.inboundDate || row.orderSupplier || '');
        return (
          <span
            className={`font-mono font-bold text-slate-700 ${density === 'large' ? 'text-[15px]' : density === 'spacious' ? 'text-[14px]' : 'text-[12.5px]'}`}
            title={
              effDaily > 0
                ? `자동 산출: ROUND(일소모량 ${Number(effDaily.toFixed(2))} × 조달 ${lead}일(${row.inboundDate || 'D+2'}) × 1.5) = ${num.toLocaleString()} (클릭하여 직접 수정 가능)`
                : '일사용량 미확인 품목 (클릭하여 직접 입력 가능)'
            }
          >
            {num > 0 ? num.toLocaleString() : '-'}
          </span>
        );
      },
    },
    {
      key: 'shortage',
      label: '과부족',
      width: '3.8%',
      minWidth: '54px',
      align: 'right',
      format: 'number',
      highlightNegative: true,
      sortable: true,
      editable: false,
      render: (v) => (
        <span className={`font-mono font-black ${
          Number(v) < 0 ? 'text-red-600' : 'text-blue-700'
        } ${density === 'large' ? 'text-[15px]' : density === 'spacious' ? 'text-[14px]' : 'text-[12.5px]'}`}>
          {Number(v) > 0 ? `+${Number(v).toLocaleString()}` : Number(v).toLocaleString()}
        </span>
      ),
    },
    {
      key: 'status',
      label: '상태',
      width: '3.0%',
      minWidth: '44px',
      align: 'center',
      sortable: true,
      filterable: true,
      editable: false,
      render: (v) => {
        const s = String(v || '정상');
        const cls =
          s === '품절'
            ? 'bg-gray-800 text-white border-gray-800'
            : s === '부족'
            ? 'bg-red-100 text-red-700 border-red-300'
            : s === '과잉'
            ? 'bg-amber-100 text-amber-800 border-amber-300'
            : 'bg-emerald-50 text-emerald-700 border-emerald-300';
        return (
          <span className={`inline-block px-1.5 py-0.5 text-[11px] font-black border rounded-full shadow-2xs ${cls}`}>
            {s}
          </span>
        );
      },
    },
    {
      key: 'unitPrice',
      label: locked ? '봉단가 🔒' : '봉단가',
      width: '4.4%',
      minWidth: '64px',
      align: 'right',
      format: 'currency',
      editable: !locked,
      render: (v) => (
        <span className={`font-mono font-bold text-slate-800 ${density === 'large' ? 'text-[15px]' : density === 'spacious' ? 'text-[14px]' : 'text-[12.5px]'}`}>
          ₩{Number(v || 0).toLocaleString()}
        </span>
      ),
    },
    {
      key: 'boxPrice',
      label: locked ? '박스단가 🔒' : '박스단가',
      width: '4.8%',
      minWidth: '72px',
      align: 'right',
      format: 'currency',
      editable: !locked,
      render: (v, row) => {
        const bp = Number(v) > 0 ? Number(v) : calcBoxPrice(Number(row.unitPrice) || 0, normalizePackUnit(row.packUnit));
        return (
          <span className={`font-mono font-semibold text-blue-700 ${density === 'large' ? 'text-[15px]' : density === 'spacious' ? 'text-[14px]' : 'text-[12.5px]'}`}>
            ₩{bp.toLocaleString()}
          </span>
        );
      },
    },
    {
      key: 'totalAmount',
      label: '재고금액',
      width: '5.8%',
      minWidth: '78px',
      align: 'right',
      format: 'currency',
      sortable: true,
      editable: false,
      render: (v) => (
        <span className={`font-mono font-black text-indigo-700 ${density === 'large' ? 'text-[15px]' : density === 'spacious' ? 'text-[14px]' : 'text-[12.5px]'}`}>
          ₩{Number(v || 0).toLocaleString()}
        </span>
      ),
    },
  ];

  const SURVEY_WAREHOUSE_LIST = ['부자재', '냉장1', '냉장2', '냉동', '상온'] as const;
  const isSingleSurveyWh = (SURVEY_WAREHOUSE_LIST as readonly string[]).includes(selectedWh);

  const handleDownloadSurveyTemplate = async (mode: 'blank' | 'filled' = 'blank') => {
    const isFilled = mode === 'filled';
    if (isFilled ? isDownloadingReport : isDownloadingSurvey) return;
    if (isFilled) setIsDownloadingReport(true);
    else setIsDownloadingSurvey(true);
    try {
      const params = new URLSearchParams({ date: targetDate, mode });
      if (isSingleSurveyWh) params.set('warehouse', selectedWh);
      const res = await fetch(`/api/inventory/survey-template?${params.toString()}`, {
        cache: 'no-store',
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => null);
        throw new Error(errJson?.error || `서버 응답 오류 (HTTP ${res.status})`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const prefix = isFilled ? '현재고_보고서' : '일일_재고조사표';
      a.download = isSingleSurveyWh
        ? `${prefix}_${selectedWh}_${targetDate}.xlsx`
        : `${prefix}_${targetDate}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err: any) {
      alert(
        `${isFilled ? '현재고 엑셀 보고서' : '재고조사표 양식'} 다운로드 실패: ${err?.message || '알 수 없는 오류'}`
      );
    } finally {
      if (isFilled) setIsDownloadingReport(false);
      else setIsDownloadingSurvey(false);
    }
  };

  return (
    <div className="flex flex-col h-full bg-slate-50 text-[14px] select-none">
      {/* 1. Header Action Bar */}
      <MasterActionBar
        title="실시간 통합 재고조회 (실사 연동)"
        buttons={[
          {
            key: 'add',
            label: '품목 추가',
            icon: 'new',
            onClick: openAddModal,
          },
          {
            key: 'save',
            label: isSaving ? (saveStatusMsg || '저장 중...') : dirtyRowIds.size > 0 ? `저장 (${dirtyRowIds.size}건)` : '저장',
            icon: 'save',
            onClick: handleSave,
          },
          {
            key: 'upload',
            label: isUploading
              ? '업로드 중...'
              : isCurrentDateUploaded
              ? '✅ 재고조사표 덮어쓰기'
              : '📤 재고조사표 업로드',
            icon: 'upload',
            onClick: () => fileRef.current?.click(),
          },
          {
            key: 'survey-download',
            label: isDownloadingSurvey
              ? '조사표 생성 중...'
              : isSingleSurveyWh
              ? `📋 ${selectedWh} 조사표 양식`
              : '📋 재고조사표 양식',
            icon: 'download',
            onClick: () => void handleDownloadSurveyTemplate('blank'),
          },
          {
            key: 'lock',
            label: locked ? '🔒 잠금중 (수정모드 켜기)' : '✏️ 수정모드 (잠그기)',
            icon: 'reset',
            onClick: () => setLocked((v) => !v),
          },
          {
            key: 'live',
            label: isLiving ? 'LIVE 계산중...' : '재고유지일 LIVE 재계산',
            icon: 'search',
            onClick: handleLiveRecalc,
          },
          {
            key: 'download',
            label: isDownloadingReport
              ? '보고서 생성 중...'
              : isSingleSurveyWh
              ? `📊 ${selectedWh} 재고 보고서`
              : '📊 현재고 엑셀 보고서',
            icon: 'download',
            onClick: () => void handleDownloadSurveyTemplate('filled'),
          },
          {
            key: 'monthly-closing',
            label: '📑 월말 보고서',
            icon: 'template',
            onClick: () => setIsMonthlyReportOpen(true),
          },
        ]}
        helpContent="창고별/품목별 실시간 재고를 조회하고 수정/저장할 수 있습니다. 엑셀이 채운 셀(창고명·유통기한·박스·낱개·현재고·단가)은 기본 잠금(🔒)이며, 수정모드에서만 편집됩니다. 이월·입고·출고·안전재고는 항상 수정 가능합니다. (Ctrl+S로 저장)"
      />
      <input
        ref={fileRef}
        type="file"
        accept=".xlsx,.xls"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleUploadFile(f);
        }}
      />

      {/* 2. [섹션 A] 핵심 지표 4대 KPI 요약 대시보드 카드 */}
      <section className="px-5 pt-3.5 pb-2 bg-slate-100/70 border-b border-slate-200">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {/* Card 1: 총 재고 평가금액 */}
          <div className="bg-white rounded-xl p-3 border border-slate-200 shadow-2xs flex items-center justify-between hover:shadow-xs transition">
            <div className="space-y-0.5">
              <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                <DollarSign size={13} className="text-indigo-600" /> 총 재고 평가금액
              </span>
              <div className="text-xl font-black font-mono text-slate-900 tracking-tight">
                ₩{summaries.totalAmount.toLocaleString()}
              </div>
              <div className="text-[11px] font-medium text-slate-500">
                원부재료 단가 연동 총 재고자산
              </div>
            </div>
            <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600 shrink-0">
              <DollarSign size={20} />
            </div>
          </div>

          {/* Card 2: 관리 품목 및 총 재고 수량 */}
          <div className="bg-white rounded-xl p-3 border border-slate-200 shadow-2xs flex items-center justify-between hover:shadow-xs transition">
            <div className="space-y-0.5">
              <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                <Boxes size={13} className="text-blue-600" /> 관리 품목 · 재고량
              </span>
              <div className="text-xl font-black text-slate-900 tracking-tight flex items-baseline gap-1.5">
                <span>{filteredData.length.toLocaleString()}개</span>
                <span className="text-xs font-mono font-bold text-slate-500">({summaries.currentStock.toLocaleString()} 단위)</span>
              </div>
              <div className="text-[11px] font-medium text-slate-500">
                전체 {data.length.toLocaleString()}개 품목 중 {selectedWh !== '전체' ? `[${selectedWh}]` : '전체 창고'}
              </div>
            </div>
            <div className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-100 flex items-center justify-center text-blue-600 shrink-0">
              <Boxes size={20} />
            </div>
          </div>

          {/* Card 3: 안전재고 위험 알림 (부족 / 품절) - 클릭 시 필터 토글 */}
          <button
            type="button"
            onClick={() => setOnlyShortage((prev) => !prev)}
            className={`bg-white rounded-xl p-3 border text-left transition cursor-pointer flex items-center justify-between ${
              onlyShortage
                ? 'ring-2 ring-rose-500 border-rose-300 bg-rose-50/50 shadow-xs'
                : shortageStats.shortageCount > 0
                ? 'border-rose-200 hover:border-rose-300 hover:shadow-xs'
                : 'border-slate-200 hover:shadow-xs'
            }`}
          >
            <div className="space-y-0.5">
              <span className="text-[11px] font-bold text-rose-600 uppercase tracking-wider flex items-center gap-1">
                <ShieldAlert size={13} className="text-rose-600" /> 안전재고 미달 위험 {onlyShortage && <span className="bg-rose-600 text-white text-[9px] px-1 py-0.2 rounded font-black">필터적용중</span>}
              </span>
              <div className="text-xl font-black font-mono text-rose-600 tracking-tight flex items-baseline gap-1.5">
                <span>{shortageStats.shortageCount.toLocaleString()}건</span>
                {shortageStats.outOfStockCount > 0 && (
                  <span className="text-xs font-bold text-rose-700 bg-rose-100 px-1.5 py-0.2 rounded">
                    품절 {shortageStats.outOfStockCount}
                  </span>
                )}
              </div>
              <div className="text-[11px] font-semibold text-rose-700/80">
                {onlyShortage ? '클릭 시 전체 품목 표시' : '클릭 시 위험 품목만 모아보기'}
              </div>
            </div>
            <div className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
              shortageStats.shortageCount > 0
                ? 'bg-rose-50 border-rose-200 text-rose-600'
                : 'bg-slate-50 border-slate-200 text-slate-400'
            }`}>
              <ShieldAlert size={20} />
            </div>
          </button>

          {/* Card 4: 일일 실사 등록 현황 & 주간 출석 신호등 */}
          <div className="bg-white rounded-xl p-3 border border-slate-200 shadow-2xs flex flex-col justify-between hover:shadow-xs transition">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                <Calendar size={13} className="text-emerald-600" /> {targetDate.slice(5)} 실사 상태
              </span>
              {isCurrentDateUploaded ? (
                <span className="inline-flex items-center gap-1 bg-emerald-100 text-emerald-800 text-[10px] font-black px-2 py-0.5 rounded-full border border-emerald-300">
                  <CheckCircle2 size={11} /> 실사 확정 ({currentSnapInfo?.count || data.length}건)
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 bg-amber-100 text-amber-900 text-[10px] font-black px-2 py-0.5 rounded-full border border-amber-300 animate-pulse">
                  <AlertCircle size={11} /> 미등록 (LIVE 추정)
                </span>
              )}
            </div>

            {/* 미니 주간 출석부 칩 (최근 7일) */}
            <div className="flex items-center justify-between gap-1 pt-1.5 mt-1 border-t border-slate-100">
              <span className="text-[10px] font-bold text-slate-500 shrink-0">주간실사:</span>
              <div className="flex items-center gap-1 overflow-x-auto">
                {recentDaysTracker.map((item) => (
                  <button
                    key={item.date}
                    type="button"
                    onClick={() => {
                      setTargetDate(item.date);
                      void loadByDate(item.date);
                    }}
                    className={`px-1.5 py-0.5 rounded text-[10px] font-bold transition flex items-center gap-0.5 cursor-pointer ${
                      item.isTarget
                        ? 'bg-blue-600 text-white font-black shadow-2xs'
                        : item.uploaded
                        ? 'bg-emerald-50 text-emerald-800 border border-emerald-300 hover:bg-emerald-100'
                        : 'bg-slate-100 text-slate-400 hover:bg-slate-200'
                    }`}
                    title={`${item.date}: ${item.uploaded ? `재고조사표 등록됨 (${item.count}건)` : '미등록'}`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full ${item.isTarget ? 'bg-white' : item.uploaded ? 'bg-emerald-500' : 'bg-slate-300'}`} />
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 3. [섹션 B] 통합 필터 & 운영 컨트롤 데크 */}
      <section className="px-5 py-3 bg-white border-b border-slate-200 shadow-2xs space-y-2.5">
        {/* 상단 라인: 기준일 네비게이션 + 실사 히스토리 + BOM 산출 모드 + 스냅샷 배지 */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2.5">
            {/* 기준일자 네비게이터 */}
            <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200">
              <span className="font-extrabold text-slate-700 px-2 flex items-center gap-1.5 text-xs">
                <Calendar size={14} className="text-blue-600" />
                기준일:
              </span>
              <button
                type="button"
                onClick={() => shiftDay(-1)}
                className="w-7 h-7 flex items-center justify-center bg-white hover:bg-slate-200 border border-slate-300 rounded-lg text-slate-700 transition cursor-pointer"
                title="이전 날짜 (D-1)"
              >
                <ChevronLeft size={15} />
              </button>
              <div className="flex items-center bg-white border border-slate-300 rounded-lg px-2 py-0.5">
                <input
                  type="date"
                  value={targetDate}
                  onChange={(e) => {
                    const next = e.target.value;
                    setTargetDate(next);
                    if (/^\d{4}-\d{2}-\d{2}$/.test(next)) {
                      void loadByDate(next);
                    }
                  }}
                  className="bg-transparent font-mono font-black text-slate-900 text-xs focus:outline-none cursor-pointer"
                />
                <span className="text-xs font-bold text-slate-500 ml-1 font-sans">
                  ({getKoreanDayOfWeek(targetDate)})
                </span>
              </div>
              <button
                type="button"
                onClick={() => shiftDay(1)}
                className="w-7 h-7 flex items-center justify-center bg-white hover:bg-slate-200 border border-slate-300 rounded-lg text-slate-700 transition cursor-pointer"
                title="다음 날짜 (D+1)"
              >
                <ChevronRight size={15} />
              </button>

              <button
                type="button"
                onClick={() => setDateOffset(0)}
                className="px-2.5 py-1 text-xs font-bold rounded-lg bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 transition cursor-pointer ml-0.5"
              >
                오늘
              </button>
              <button
                type="button"
                onClick={() => setDateOffset(-1)}
                className="px-2.5 py-1 text-xs font-bold rounded-lg bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 transition cursor-pointer"
              >
                어제
              </button>
            </div>

            {/* BOM 일사용량 모드 토글 (수주연동 LIVE vs 마스터 기준치) */}
            <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200">
              <button
                type="button"
                onClick={() => toggleUsageMode('LIVE')}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-black transition cursor-pointer ${
                  usageMode === 'LIVE'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-emerald-700 hover:bg-white'
                }`}
                title="당일 실제 완제품 수주량에 따라 BOM 일사용량과 버팀일을 실시간 정밀 연동합니다 (권장)."
              >
                <span>⚡ 수주연동 LIVE</span>
              </button>
              <button
                type="button"
                onClick={() => toggleUsageMode('MASTER')}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-black transition cursor-pointer ${
                  usageMode === 'MASTER'
                    ? 'bg-slate-800 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-white'
                }`}
                title="발주서 마스터 양식(H열)의 고정 일사용량 및 기준 재고유지일을 표시합니다."
              >
                <span>📋 마스터 기준치</span>
              </button>
            </div>

            {/* 실사 히스토리 퀵 드롭다운 */}
            {availableSnapDates.length > 0 && (
              <select
                value={availableSnapDates.some((d) => d.date === targetDate) ? targetDate : ''}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val) {
                    setTargetDate(val);
                    void loadByDate(val);
                  }
                }}
                className="h-9 px-3 bg-white text-slate-800 border border-slate-300 font-bold rounded-xl text-xs hover:border-slate-400 cursor-pointer shadow-2xs"
                title="데이터베이스에 저장된 실사 일자 목록"
              >
                <option value="">📅 실사 히스토리 ({availableSnapDates.length}일분) ▾</option>
                {availableSnapDates.map((d) => (
                  <option key={d.date} value={d.date}>
                    {d.date} ({d.count}건 확정)
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* 우측: 수정 건수 뱃지 & 데이터 모드 표시 */}
          <div className="flex items-center gap-2">
            {dirtyRowIds.size > 0 && (
              <span className="bg-amber-100 text-amber-900 border border-amber-300 px-3 py-1 rounded-xl text-xs font-black animate-pulse shadow-2xs">
                수정 중: {dirtyRowIds.size}건 (저장 필요)
              </span>
            )}
            <span title={mergeInfo}>
              {snapshotMode ? (
                <span className="bg-emerald-100 text-emerald-900 border border-emerald-300 px-3 py-1 rounded-xl text-xs font-black shadow-2xs flex items-center gap-1">
                  <CheckCircle2 size={13} className="text-emerald-700" /> {targetDate.slice(5)} 확정 실사 스냅샷
                </span>
              ) : (
                <span className="bg-amber-100 text-amber-900 border border-amber-300 px-3 py-1 rounded-xl text-xs font-black shadow-2xs flex items-center gap-1">
                  <Sparkles size={13} className="text-amber-700" /> 현재고 전산 LIVE
                </span>
              )}
            </span>
          </div>
        </div>

        {/* 하단 라인: 창고 세그먼트 탭 + 검색 + 거래처 + 상태 + 안전재고 토글 + 글자크기 줌 */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-2">
            {/* 창고 세그먼트 탭 버튼 (원클릭 전환) */}
            <div className="h-10 flex items-center gap-1 bg-slate-100 px-1 rounded-xl border border-slate-200">
              {(['전체', '상온', '냉장1', '냉장2', '냉동', '부자재'] as const).map((w) => {
                const count = whCounts[w] || 0;
                const isSelected = selectedWh === w;
                return (
                  <button
                    key={w}
                    type="button"
                    onClick={() => setSelectedWh(w)}
                    className={`h-8 px-3 rounded-lg text-[13px] font-black transition cursor-pointer flex items-center gap-1.5 ${
                      isSelected
                        ? 'bg-blue-600 text-white shadow-xs'
                        : 'text-slate-700 hover:text-slate-950 hover:bg-white'
                    }`}
                  >
                    <span>{w}</span>
                    <span
                      className={`text-[10.5px] px-1.5 py-0.2 rounded-full font-mono ${
                        isSelected
                          ? 'bg-white/20 text-white'
                          : 'bg-slate-200 text-slate-600'
                      }`}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* 통합 검색창 */}
            <div className="relative w-72 min-w-[220px]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              <input
                type="text"
                placeholder="품명, 품번, 거래처 검색..."
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                className="h-10 pl-9 pr-8 w-full bg-slate-50 border border-slate-300 rounded-xl text-[13px] font-semibold text-slate-900 shadow-2xs focus:ring-2 focus:ring-blue-500 focus:bg-white focus:outline-none"
              />
              {keyword && (
                <button
                  type="button"
                  onClick={() => setKeyword('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  <X size={14} />
                </button>
              )}
            </div>

            {/* 거래처 드롭다운 */}
            <select
              value={selectedVendor}
              onChange={(e) => setSelectedVendor(e.target.value)}
              className="h-10 px-3.5 bg-slate-50 border border-slate-300 rounded-xl text-[13px] font-bold text-slate-800 shadow-2xs focus:ring-2 focus:ring-blue-500 focus:outline-none min-w-[160px] max-w-[220px]"
            >
              <option value="전체">전체 거래처 ({vendors.length})</option>
              {vendors.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>

            {/* 상태 드롭다운 */}
            <select
              value={selectedStatus}
              onChange={(e) => setSelectedStatus(e.target.value)}
              className="h-10 px-3.5 bg-slate-50 border border-slate-300 rounded-xl text-[13px] font-bold text-slate-800 shadow-2xs focus:ring-2 focus:ring-blue-500 focus:outline-none min-w-[115px]"
            >
              <option value="전체">전체 상태</option>
              <option value="정상">정상</option>
              <option value="부족">부족</option>
              <option value="과잉">과잉</option>
              <option value="품절">품절</option>
            </select>

            {/* 안전재고 미달만 필터 토글 버튼 */}
            <button
              type="button"
              onClick={() => setOnlyShortage((prev) => !prev)}
              className={`h-10 px-3.5 rounded-xl text-[13px] font-black transition flex items-center gap-1.5 cursor-pointer shadow-2xs ${
                onlyShortage
                  ? 'bg-rose-600 text-white shadow-xs'
                  : 'bg-rose-50 text-rose-700 border border-rose-300 hover:bg-rose-100'
              }`}
            >
              <ShieldAlert size={15} />
              <span>안전재고 미달만</span>
              {shortageStats.shortageCount > 0 && (
                <span className={`px-1.5 py-0.2 rounded-full text-[10.5px] font-mono ${onlyShortage ? 'bg-white/20 text-white' : 'bg-rose-200 text-rose-800'}`}>
                  {shortageStats.shortageCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                const nextVal = !includeDiscontinued;
                setIncludeDiscontinued(nextVal);
                if (!snapshotMode) {
                  void loadByDate(targetDate, nextVal);
                }
              }}
              className={`h-10 inline-flex items-center gap-1.5 px-3.5 rounded-xl text-[13px] font-black transition cursor-pointer whitespace-nowrap ${
                includeDiscontinued
                  ? 'bg-slate-800 text-white shadow-xs'
                  : 'bg-slate-100 text-slate-700 border border-slate-300 hover:bg-slate-200'
              }`}
              title="삭제·이관·불용·출고정지 품목 표시 (표시된 삭제 품목은 품명 옆 [복구] 버튼으로 복원 가능)"
            >
              <span>삭제·이관 포함</span>
            </button>
          </div>

          {/* 우측: 글자크기 줌 & 필터 리셋 */}
          <div className="flex items-center gap-2">
            <div className="h-10 flex items-center gap-1 bg-slate-100 px-1.5 rounded-xl border border-slate-200">
              <span className="text-[12px] font-black text-slate-500 px-1">글자:</span>
              {(['normal', 'spacious', 'large'] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDensity(d)}
                  className={`h-8 px-2.5 rounded-lg text-[13px] font-bold transition cursor-pointer ${
                    density === d
                      ? 'bg-blue-600 text-white font-black shadow-xs'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-white'
                  }`}
                >
                  {d === 'normal' ? '보통' : d === 'spacious' ? '시원하게' : '크게'}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => {
                setKeyword('');
                setSelectedWh('전체');
                setSelectedType('전체');
                setSelectedVendor('전체');
                setSelectedStatus('전체');
                setSelectedExpiry('전체');
                setOnlyShortage(false);
                void loadByDate(targetDate);
              }}
              title="필터 초기화 및 새로고침"
              className="h-9.5 px-3 text-slate-700 hover:text-slate-900 bg-slate-100 border border-slate-300 rounded-xl hover:bg-slate-200 transition cursor-pointer flex items-center gap-1 font-bold text-xs"
            >
              <RotateCw size={13} />
              <span>초기화</span>
            </button>
          </div>
        </div>
      </section>

      {/* 2-0. 당일 재고조사표 미등록 안내 슬림 배너 */}
      {!isCurrentDateUploaded && (
        <div className="mx-5 mt-2.5 bg-gradient-to-r from-amber-50 to-orange-50 border border-amber-300 rounded-xl px-4 py-2 flex items-center justify-between text-amber-900 text-xs shrink-0 shadow-2xs">
          <div className="flex items-center gap-2.5">
            <AlertCircle className="w-4.5 h-4.5 text-amber-600 shrink-0" />
            <span>
              <strong>[재고조사표 미등록 안내]</strong> <strong>{targetDate}</strong> 일자의 현장 실사 재고조사표가 아직 업로드되지 않아,{' '}
              <span className="text-amber-900 font-black bg-amber-100 px-1.5 py-0.5 rounded border border-amber-300">실시간 전산 추정치(LIVE 현재고)</span>가 표시되고 있습니다.
              현장 재고조사표 엑셀을 업로드하시면 해당 일자의 확정 실사 재고로 보관됩니다.
            </span>
          </div>
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="inline-flex items-center gap-1.5 bg-amber-600 hover:bg-amber-700 text-white font-black px-3 py-1.5 rounded-lg text-xs shrink-0 cursor-pointer transition shadow-xs"
          >
            <Upload size={13} />
            <span>재고조사표 엑셀 올리기</span>
          </button>
        </div>
      )}

      {/* 2-1. 빨간펜 확인필요 패널 (담당자 판단용, 클릭하면 해당 행으로 이동) */}
      {reviewOpen && reviewList.length > 0 && (
        <div className="mx-5 mt-2.5 bg-rose-50 border border-rose-300 rounded-xl px-4 py-2.5 shrink-0">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="font-black text-rose-800 text-xs flex items-center gap-1">
                <AlertCircle size={14} /> 확인필요 이상행 {reviewList.length}건
              </span>
              <span className="text-xs text-rose-600">클릭하면 해당 품목으로 이동 · 확인 후 저장하세요</span>
            </div>
            <button
              type="button"
              onClick={() => setReviewOpen(false)}
              className="px-2.5 py-0.5 bg-white border border-rose-300 rounded-lg text-xs font-bold text-slate-700 hover:bg-rose-100 transition cursor-pointer"
            >
              닫기
            </button>
          </div>
          <div className="mt-2 flex gap-1.5 flex-wrap max-h-[80px] overflow-auto">
            {reviewList.map((rv) => (
              <button
                key={`${rv.kind}-${rv.id}`}
                type="button"
                onClick={() => {
                  setKeyword(rv.name);
                  setSelectedRowId(rv.id);
                }}
                title="클릭하면 해당 품목만 표시"
                className="px-2.5 py-1 bg-white border border-rose-300 rounded-lg text-xs hover:bg-rose-100 text-left cursor-pointer transition flex items-center gap-1.5"
              >
                <span className={`font-black ${rv.kind === '신규' ? 'text-emerald-700' : 'text-rose-700'}`}>
                  [{rv.kind}]
                </span>
                <span className="text-slate-800 font-bold">{rv.name}</span>
                <span className="font-mono text-slate-500 text-[11px]">
                  {rv.oldQty.toLocaleString()} → {rv.curQty.toLocaleString()}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 4. [섹션 C] 메인 데이터 그리드 (라운드 카드 & 서브 툴바) */}
      <main className="flex-1 px-5 pb-5 pt-3 min-h-0 flex flex-col">
        <div className="flex-1 bg-white rounded-2xl border border-slate-200 shadow-xs flex flex-col overflow-hidden">
          {/* 테이블 상단 요약 바 */}
          <div className="px-5 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs font-bold text-slate-700">
            <div className="flex items-center gap-3">
              <span>표시 항목: <strong className="text-blue-700 text-sm font-black font-mono">{filteredData.length.toLocaleString()}</strong>개 품목</span>
              <span className="text-slate-300">|</span>
              <span>창고: <strong className="text-slate-900 font-bold">{selectedWh}</strong></span>
              {selectedVendor !== '전체' && (
                <>
                  <span className="text-slate-300">|</span>
                  <span>거래처: <strong className="text-slate-900 font-bold">{selectedVendor}</strong></span>
                </>
              )}
              {selectedStatus !== '전체' && (
                <>
                  <span className="text-slate-300">|</span>
                  <span>상태: <strong className="text-slate-900 font-bold">{selectedStatus}</strong></span>
                </>
              )}
            </div>

            <div className="flex items-center gap-4 text-xs">
              <span className="flex items-center gap-1.5">
                {locked ? (
                  <span className="text-slate-500 flex items-center gap-1">
                    <Lock size={12} className="text-slate-400" /> 자동채움 셀 잠금중 (수정 시 상단 잠금 해제)
                  </span>
                ) : (
                  <span className="text-emerald-700 font-bold flex items-center gap-1">
                    <Unlock size={12} className="text-emerald-600" /> 실시간 편집 모드 (셀 클릭하여 즉시 수정)
                  </span>
                )}
              </span>
              <span className="text-slate-300">|</span>
              <span className="text-indigo-900 font-black">
                합계 재고금액: ₩{summaries.totalAmount.toLocaleString()}
              </span>
            </div>
          </div>

          {/* MasterDataGrid */}
          <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
            <MasterDataGrid
              columns={columns}
              data={filteredData}
              selectedRowId={selectedRowId}
              onRowClick={(row) => setSelectedRowId(row.id)}
              onCellChange={handleCellChange}
              showRowIndex={true}
              summaryRow={false}
              enablePagination={false}
              density={density}
            />
          </div>
        </div>
      </main>

      <ProductSubstituteModal
        isOpen={substituteTargetProductId !== null}
        sourceProductId={substituteTargetProductId}
        onClose={() => setSubstituteTargetProductId(null)}
        onSuccess={() => {
          loadStockData(undefined, undefined, includeDiscontinued);
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('gfs-product-lifecycle-changed'));
          }
        }}
      />

      <StockItemDetailModal
        item={detailItem}
        allItems={data}
        targetDate={targetDate}
        onClose={() => setDetailItem(null)}
        onDeleteProduct={handleDeleteProduct}
        onRestoreProduct={handleRestoreProduct}
      />

      {/* 신규 품목 추가 모달 */}
      {isAddModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-[1px] flex items-center justify-center p-4"
          onClick={() => !isAddingItem && setIsAddModalOpen(false)}
        >
          <div
            className="w-full max-w-lg bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between">
              <div>
                <h3 className="text-sm font-black">신규 품목 추가</h3>
                <p className="text-[11px] text-slate-300 mt-0.5">
                  기준정보(품목 마스터)와 현재고에 즉시 등록됩니다
                </p>
              </div>
              <button
                type="button"
                onClick={() => !isAddingItem && setIsAddModalOpen(false)}
                className="p-1.5 rounded-lg bg-white/10 hover:bg-rose-500 text-white transition cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleAddNewItem} className="p-5 space-y-3.5 text-xs">
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">창고 *</label>
                  <select
                    value={addForm.whName}
                    onChange={(e) => setAddForm((f) => ({ ...f, whName: e.target.value }))}
                    className="w-full h-9 px-2.5 bg-slate-50 border border-slate-300 rounded-lg font-bold text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    {['상온', '냉장1', '냉장2', '냉동', '부자재'].map((w) => (
                      <option key={w} value={w}>{w}</option>
                    ))}
                  </select>
                </div>
                <div className="col-span-2">
                  <label className="block font-bold text-slate-700 mb-1">품명 *</label>
                  <input
                    type="text"
                    required
                    autoFocus
                    placeholder="예: [상온] 신규 자재명 (규격)"
                    value={addForm.itemName}
                    onChange={(e) => setAddForm((f) => ({ ...f, itemName: e.target.value }))}
                    className="w-full h-9 px-3 bg-slate-50 border border-slate-300 rounded-lg font-bold text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">거래처</label>
                  <input
                    type="text"
                    placeholder="예: 삼양사"
                    value={addForm.vendor}
                    onChange={(e) => setAddForm((f) => ({ ...f, vendor: e.target.value }))}
                    className="w-full h-9 px-3 bg-slate-50 border border-slate-300 rounded-lg font-medium text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">품번 (비우면 자동생성)</label>
                  <input
                    type="text"
                    placeholder="자동 채번"
                    value={addForm.itemCode}
                    onChange={(e) => setAddForm((f) => ({ ...f, itemCode: e.target.value }))}
                    className="w-full h-9 px-3 bg-slate-50 border border-slate-300 rounded-lg font-mono text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">단위</label>
                  <select
                    value={addForm.unit}
                    onChange={(e) => setAddForm((f) => ({ ...f, unit: e.target.value }))}
                    className="w-full h-9 px-2.5 bg-slate-50 border border-slate-300 rounded-lg font-bold text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    {['kg', 'ea', '포', '봉', '박스', 'L', '롤'].map((u) => (
                      <option key={u} value={u}>{u}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">입수량 (박스당)</label>
                  <input
                    type="number"
                    min="1"
                    step="any"
                    value={addForm.packUnit}
                    onChange={(e) => setAddForm((f) => ({ ...f, packUnit: e.target.value }))}
                    className="w-full h-9 px-3 bg-slate-50 border border-slate-300 rounded-lg font-mono font-bold text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">발주주기</label>
                  <select
                    value={addForm.inboundDate}
                    onChange={(e) => setAddForm((f) => ({ ...f, inboundDate: e.target.value }))}
                    className="w-full h-9 px-2.5 bg-slate-50 border border-slate-300 rounded-lg font-bold text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    {['D+1', 'D+2', 'D+3', 'D+4', 'D+5', 'D+7'].map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">일사용량</label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={addForm.dailyUsage}
                    onChange={(e) => {
                      const val = e.target.value;
                      const suggested = calcSafetyStock(
                        Number(val) || 0,
                        Math.max(1, Number(addForm.packUnit) || 1),
                        parseLeadDays(addForm.inboundDate)
                      );
                      setAddForm((f) => ({ ...f, dailyUsage: val, safetyStock: String(suggested) }));
                    }}
                    className="w-full h-9 px-3 bg-slate-50 border border-slate-300 rounded-lg font-mono font-bold text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">안전재고</label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={addForm.safetyStock}
                    onChange={(e) => setAddForm((f) => ({ ...f, safetyStock: e.target.value }))}
                    className="w-full h-9 px-3 bg-slate-50 border border-slate-300 rounded-lg font-mono font-bold text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">봉단가 (원)</label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={addForm.unitPrice}
                    onChange={(e) => setAddForm((f) => ({ ...f, unitPrice: e.target.value }))}
                    className="w-full h-9 px-3 bg-slate-50 border border-slate-300 rounded-lg font-mono font-bold text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3 bg-slate-50 p-3 rounded-xl border border-slate-200">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">현재고 (박스)</label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={addForm.boxQty}
                    onChange={(e) => setAddForm((f) => ({ ...f, boxQty: e.target.value }))}
                    className="w-full h-8.5 px-2.5 bg-white border border-slate-300 rounded-lg font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">현재고 (낱개)</label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={addForm.pieceQty}
                    onChange={(e) => setAddForm((f) => ({ ...f, pieceQty: e.target.value }))}
                    className="w-full h-8.5 px-2.5 bg-white border border-slate-300 rounded-lg font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div className="flex flex-col justify-end">
                  <span className="text-[11px] font-bold text-slate-500">총 현재고</span>
                  <span className="h-8.5 flex items-center font-mono font-black text-sm text-blue-700">
                    {(
                      (Number(addForm.boxQty) || 0) * Math.max(1, Number(addForm.packUnit) || 1) +
                      (Number(addForm.pieceQty) || 0)
                    ).toLocaleString()}{' '}
                    {addForm.unit}
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={isAddingItem}
                  onClick={() => setIsAddModalOpen(false)}
                  className="h-9 px-4 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold cursor-pointer"
                >
                  취소
                </button>
                <button
                  type="submit"
                  disabled={isAddingItem}
                  className="h-9 px-5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white font-black cursor-pointer shadow-xs"
                >
                  {isAddingItem ? '등록 중...' : '등록 및 저장'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 월말 기말재고·원부재료 사용률 보고서 모달 */}
      {isMonthlyReportOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[1px] p-3 md:p-6 print:p-0 print:bg-white"
          onClick={() => setIsMonthlyReportOpen(false)}
        >
          <div
            className="relative w-[96vw] max-w-6xl h-[92vh] bg-slate-50 rounded-2xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col print:w-full print:h-auto print:max-w-none print:rounded-none print:shadow-none print:border-0"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="print:hidden flex items-center justify-between px-5 py-3 bg-white border-b border-slate-200 shrink-0">
              <span className="text-sm font-black text-slate-900">
                📑 월말 기말재고조사 · 원부재료 사용률 보고서
              </span>
              <button
                type="button"
                onClick={() => setIsMonthlyReportOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                title="닫기"
              >
                <X className="w-5 h-5" />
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


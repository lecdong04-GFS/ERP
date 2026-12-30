'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useTabs } from '@/context/TabContext';
import { getMenuItemById } from '@/config/menuConfig';
import { exportGridToExcel } from '@/lib/excelExport';
import { readJsonSafe } from '@/lib/http';
import { escapeHtml } from '@/lib/sanitize';
import {
  calcBagPriceFromBox,
  calcBoxPrice,
  isBagUnitLabel,
  isBoxUnitLabel,
  normalizePackUnit,
} from '@/lib/gfs/pricing';
import {
  ExternalLink,
  Search,
  RotateCcw,
  FileSpreadsheet,
  ShieldCheck,
  Trash2,
  Save,
  Truck,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Clock,
  Calendar,
  Maximize2,
  Layers,
  ArrowRight,
  Filter,
  Check,
  Undo2,
  X,
  Sparkles,
  Info,
  ChevronRight,
  RefreshCw,
  SlidersHorizontal,
  Upload,
  Printer,
} from 'lucide-react';
import { ReceivingUploadModal } from '../modals/ReceivingUploadModal';
import { ProductLifecycleBadge } from '@/components/common/ProductLifecycleBadge';
import { buildReceivingLedgerPrintHtml } from '@/lib/purchase/printReceivingLedger';

// KST 시간 헬퍼
function kstToday(): string {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

function kstDaysAgo(n: number): string {
  return new Date(Date.now() + 9 * 3600 * 1000 - n * 86400000).toISOString().slice(0, 10);
}

function getKoreanDayOfWeek(dateStr: string): string {
  if (!dateStr) return '';
  const days = ['일', '월', '화', '수', '목', '금', '토'];
  const d = new Date(dateStr);
  return isNaN(d.getTime()) ? '' : `(${days[d.getDay()]})`;
}

// 입고 행 데이터 인터페이스
interface ReceivingRow {
  id: number;                // ReceivingDetail ID
  receivingId: number;       // Parent Receiving ID
  receivingNo: string;       // 전표번호 (RCV-20261106-001)
  receivingDate: string;     // 입고일자
  partnerId: string;         // 거래처 ID
  partnerName: string;       // 매입처명
  partnerRemark?: string;    // 거래처 비고 (합차/물류 그룹)
  status: string;            // '입고완료' | '부분입고' | '취소' | '입고'
  productId: number;
  productCode: string;
  productName: string;
  productStatus?: string;
  discontinuedDate?: string;
  isUsed?: boolean;
  category: string;          // '원재료' | '부자재'
  spec: string;
  unit: string;
  packUnit: number;          // 입수량
  orderQty: number;          // 발주수량
  recvQty: number;           // 입고수량 (editable)
  buyPrice: number;          // 적용 입고단가 (editable)
  bagPrice: number;          // 봉단가 (editable)
  boxPrice: number;          // 박스단가 (editable)
  recvAmt: number;           // 입고금액 (recvQty * buyPrice)
  diffQty: number;           // 차이수량 (recvQty - orderQty)
  warehouse: string;         // 창고명 (editable)
  expiryDate: string;        // 유통기한 (editable)
  carNo: string;             // 차량번호 (editable)
  carTemp: string;           // 차량온도 (editable)
  markStatus: string;        // 'O' | 'X' (HACCP 표시)
  lookStatus: string;        // 'O' | 'X' (HACCP 외관)
  carClean: string;          // 'O' | 'X' (HACCP 차량청결)
  totalJudge: string;        // 'O' | 'X' (HACCP 종합판정)
  lotNo: string;             // LOT번호 (editable)
  remark: string;            // 비고 (editable)
  checked: boolean;
  isModified: boolean;       // 수정 여부
  original: {
    recvQty: number;
    buyPrice: number;
    warehouse: string;
    expiryDate: string;
    carNo: string;
    carTemp: string;
    markStatus: string;
    lookStatus: string;
    carClean: string;
    totalJudge: string;
    lotNo: string;
    remark: string;
  };
}

interface PendingInboundRow {
  id: number;
  purchaseOrderId: number;
  orderNo: string;
  orderDate: string;
  expectedDeliveryDate: string;
  orderCycle: string;
  leadDays: number;
  partnerName: string;
  partnerRemark?: string;
  productId: number;
  productCode: string;
  productName: string;
  productStatus?: string;
  discontinuedDate?: string;
  isUsed?: boolean;
  warehouse: string;
  unit: string;
  packUnit: number;
  orderQty: number;
  remainQty: number;
  unitPrice: number;
  bagPrice: number;
  boxPrice: number;
  expectedAmt: number;
}

export const ReceivingStatusEditView: React.FC = () => {
  const { openTab } = useTabs();

  // 뷰 모드 ('history': 입고 확정 이력 | 'expected': 금일 입고예정)
  const [viewMode, setViewMode] = useState<'history' | 'expected'>('history');
  const [pendingRows, setPendingRows] = useState<PendingInboundRow[]>([]);
  const [pendingDateFilter, setPendingDateFilter] = useState<'date' | 'all'>('date');
  const [expectedTargetDate, setExpectedTargetDate] = useState<string>(kstToday());
  const [pendingRecvQtys, setPendingRecvQtys] = useState<Record<number, number>>({});
  const [pendingActionId, setPendingActionId] = useState<number | null>(null);

  // 검색 및 필터 상태
  const [startDate, setStartDate] = useState<string>(kstDaysAgo(7));
  const [endDate, setEndDate] = useState<string>(kstToday());
  const [supplierFilter, setSupplierFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('전체');
  const [keyword, setKeyword] = useState<string>('');
  const [selectAll, setSelectAll] = useState<boolean>(false);

  // 데이터 상태
  const [rows, setRows] = useState<ReceivingRow[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);

  // 파일 업로드 모달 상태
  const [uploadModalOpen, setUploadModalOpen] = useState<boolean>(false);
  const [showLargeTableModal, setShowLargeTableModal] = useState<boolean>(false);

  useEffect(() => {
    if (!showLargeTableModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowLargeTableModal(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showLargeTableModal]);
  const [selectedUploadFile, setSelectedUploadFile] = useState<File | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) {
      setSelectedUploadFile(f);
      setUploadModalOpen(true);
    }
    e.target.value = '';
  };

  // ── 1. 데이터 로드 (실제 DB 연동) ──
  const loadReceivingData = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (startDate) params.set('startDate', startDate);
      if (endDate) params.set('endDate', endDate);
      if (statusFilter !== '전체') params.set('status', statusFilter);
      if (supplierFilter !== 'ALL') params.set('partnerId', supplierFilter);
      if (keyword.trim()) params.set('search', keyword.trim());

      const [res, pendingRes] = await Promise.all([
        fetch(`/api/purchase/receiving?${params.toString()}`, { cache: 'no-store' }),
        fetch('/api/purchase/receiving?type=pending_orders', { cache: 'no-store' }),
      ]);
      const [json, pendingJson] = await Promise.all([res.json(), pendingRes.json()]);

      if (pendingJson?.success && Array.isArray(pendingJson.data)) {
        const mappedPending: PendingInboundRow[] = pendingJson.data.map((dt: any) => {
          const remain = Number(dt.remainQty || 0);
          const uPrice = Number(dt.unitPrice || 0);
          const pUnit = normalizePackUnit(dt.packUnit || dt.product?.boxQty);
          return {
            id: dt.id,
            purchaseOrderId: dt.purchaseOrderId,
            orderNo: dt.purchaseOrder?.orderNo || `PO-${dt.purchaseOrderId}`,
            orderDate: dt.orderDate || dt.purchaseOrder?.orderDate || '',
            expectedDeliveryDate: dt.expectedDeliveryDate || dt.purchaseOrder?.deliveryDate || '',
            orderCycle: dt.orderCycle || dt.product?.orderCycle || '',
            leadDays: Number(dt.leadDays || 0),
            partnerName: dt.purchaseOrder?.partnerName || dt.purchaseOrder?.partner?.name || '공급사',
            partnerRemark: dt.purchaseOrder?.partner?.remark || '',
            productId: dt.productId || 0,
            productCode: dt.productCode || dt.product?.productCode || '',
            productName: dt.productName || dt.product?.name || '',
            productStatus: dt.product?.status || '정상',
            discontinuedDate: dt.product?.discontinuedDate || '',
            isUsed: dt.product?.isUsed !== false,
            warehouse: dt.warehouse || dt.product?.warehouse || '상온',
            unit: dt.unit || dt.product?.unit || 'box',
            packUnit: pUnit,
            orderQty: Number(dt.orderQty || 0),
            remainQty: remain,
            unitPrice: uPrice,
            bagPrice: Number(dt.bagPrice || 0),
            boxPrice: Number(dt.boxPrice || 0),
            expectedAmt: Math.round(remain * uPrice),
          };
        });
        setPendingRows(mappedPending);
      } else {
        setPendingRows([]);
      }

      if (json.success && Array.isArray(json.data)) {
        const loaded: ReceivingRow[] = [];

        json.data.forEach((rcv: any) => {
          // 전표 레벨 차량정보/온도 파싱
          let parsedCarNo = '경기88바1234';
          let parsedCarTemp = '18.0℃';
          let parsedJudge = 'O';

          if (rcv.remark) {
            const carMatch = rcv.remark.match(/차량:\s*([^,\s·]+)/);
            if (carMatch) parsedCarNo = carMatch[1];
            const tempMatch = rcv.remark.match(/온도:\s*([^,\s·]+)/);
            if (tempMatch) parsedCarTemp = tempMatch[1];
            const judgeMatch = rcv.remark.match(/판정:\s*([^,\s·]+)/);
            if (judgeMatch) parsedJudge = judgeMatch[1];
          }

          (rcv.details || []).forEach((dt: any) => {
            const qty = Number(dt.receivedQty || 0);
            const price = Number(dt.unitPrice || 0);
            const amt = Number(dt.amount || Math.round(qty * price));
            const packUnit = normalizePackUnit(dt.packUnit || dt.product?.boxQty || dt.boxQty);
            const unitStr = dt.unit || dt.product?.unit || 'box';
            const isBox = isBoxUnitLabel(unitStr) || (!isBagUnitLabel(unitStr) && packUnit > 1);
            const bagPrice =
              Number(dt.bagPrice) > 0
                ? Number(dt.bagPrice)
                : isBox && packUnit > 1 && price > 0
                  ? calcBagPriceFromBox(price, packUnit)
                  : price;
            const boxPrice =
              Number(dt.boxPrice) > 0
                ? Number(dt.boxPrice)
                : calcBoxPrice(bagPrice, packUnit);

            // 결품/차이 분석 (비고 또는 수량에서 파생)
            let orderQty = qty;
            let diffQty = 0;
            if (dt.remark?.includes('부족') || rcv.status === '부분입고') {
              const shortageMatch = dt.remark?.match(/(\d+)박스\s*부족/);
              const shortage = shortageMatch ? Number(shortageMatch[1]) : 2;
              orderQty = qty + shortage;
              diffQty = -shortage;
            }

            const rowCarNo = dt.remark?.includes('차량:') ? dt.remark.replace(/.*차량:\s*([^,\s·]+).*/, '$1') : parsedCarNo;
            const rowJudge = dt.inspectResult === '불합격' ? 'X' : (parsedJudge === 'X' ? 'X' : 'O');

            const rowStatus =
              rcv.status === '취소' || dt.remark?.includes('[품목취소]') || qty <= 0
                ? '취소'
                : rcv.status || '입고완료';

            loaded.push({
              id: dt.id,
              receivingId: rcv.id,
              receivingNo: rcv.receivingNo,
              receivingDate: rcv.receivingDate,
              partnerId: rcv.partnerId || '',
              partnerName: rcv.partner?.name || rcv.partnerName || '공급사',
              partnerRemark: rcv.partner?.remark || '',
              status: rowStatus,
              productId: dt.productId,
              productCode: dt.productCode || dt.product?.productCode || `P-${dt.id}`,
              productName: dt.product?.name || dt.productName || '원료',
              productStatus: dt.product?.status || '정상',
              discontinuedDate: dt.product?.discontinuedDate || '',
              isUsed: dt.product?.isUsed !== false,
              category: dt.product?.category || (dt.productName?.includes('용기') || dt.productName?.includes('뚜껑') ? '부자재' : '원재료'),
              spec: dt.product?.spec || '-',
              unit: unitStr,
              packUnit,
              orderQty,
              recvQty: qty,
              buyPrice: price,
              bagPrice,
              boxPrice,
              recvAmt: amt,
              diffQty,
              warehouse: dt.warehouse || '상온',
              expiryDate: dt.expiryDate || '2027-10-25',
              carNo: rowCarNo,
              carTemp: parsedCarTemp,
              markStatus: 'O',
              lookStatus: 'O',
              carClean: 'O',
              totalJudge: rowJudge,
              lotNo: dt.lotNo || `LOT-${rcv.receivingDate.replace(/-/g, '')}`,
              remark: dt.remark || '',
              checked: false,
              isModified: false,
              original: {
                recvQty: qty,
                buyPrice: price,
                warehouse: dt.warehouse || '상온',
                expiryDate: dt.expiryDate || '2027-10-25',
                carNo: rowCarNo,
                carTemp: parsedCarTemp,
                markStatus: 'O',
                lookStatus: 'O',
                carClean: 'O',
                totalJudge: rowJudge,
                lotNo: dt.lotNo || `LOT-${rcv.receivingDate.replace(/-/g, '')}`,
                remark: dt.remark || '',
              },
            });
          });
        });

        setRows(loaded);
      } else {
        setRows([]);
      }
    } catch (err) {
      console.error('Failed to load receiving data', err);
    } finally {
      setLoading(false);
      setSelectAll(false);
    }
  }, [startDate, endDate, statusFilter, supplierFilter, keyword]);

  useEffect(() => {
    loadReceivingData();
  }, [loadReceivingData]);

  // 입고예정 탭에서 입고예정일(납기일) 즉시 변경
  const handlePendingDeliveryDateChange = async (purchaseOrderId: number, orderNo: string, newDate: string) => {
    if (!newDate || !/^\d{4}-\d{2}-\d{2}$/.test(newDate)) return;
    const prevSnapshot = pendingRows;
    setPendingRows((prev) =>
      prev.map((p) =>
        p.purchaseOrderId === purchaseOrderId ? { ...p, expectedDeliveryDate: newDate } : p
      )
    );
    try {
      const res = await fetch('/api/purchase/order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_order',
          orderId: purchaseOrderId,
          deliveryDate: newDate,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || `HTTP ${res.status}`);
      }
    } catch (e: any) {
      setPendingRows(prevSnapshot);
      alert(`입고예정일 변경 실패 (${orderNo}): ` + (e?.message || '오류'));
    }
  };

  // 입고예정 탭: 개별 발주 품목 즉시 입고완료(또는 부분입고) 처리
  const handleCompletePendingRow = async (p: PendingInboundRow) => {
    const qty = pendingRecvQtys[p.id] !== undefined ? Number(pendingRecvQtys[p.id]) : Number(p.remainQty);
    if (!Number.isFinite(qty) || qty <= 0) {
      alert('입고할 수량을 1 이상으로 입력해주세요.');
      return;
    }
    const recvDate = expectedTargetDate || kstToday();
    const label = qty < p.remainQty ? `부분입고 (${qty}/${p.remainQty}${p.unit})` : `입고완료 (${qty}${p.unit})`;
    if (
      !confirm(
        `[${p.productName}]\n${p.orderNo} · ${p.partnerName}\n입고일자: ${recvDate}\n처리: ${label}\n\n창고 실재고와 자재수불부에 즉시 반영하시겠습니까?`
      )
    ) {
      return;
    }
    setPendingActionId(p.id);
    try {
      const res = await fetch('/api/purchase/receiving', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          receivingDate: recvDate,
          partnerName: p.partnerName,
          items: [
            {
              orderDetailId: p.id,
              orderNo: p.orderNo,
              productId: p.productId,
              productCode: p.productCode,
              productName: p.productName,
              partnerName: p.partnerName,
              recvQty: qty,
              receivedQty: qty,
              unit: p.unit || 'box',
              unitPrice: p.unitPrice,
              warehouse: p.warehouse || '상온',
              remark: `입고예정 탭에서 ${label} 처리`,
            },
          ],
        }),
      });
      const parsed = await readJsonSafe(res, '입고완료 처리에 실패했습니다.');
      if (!parsed.ok) {
        throw new Error(parsed.errorMessage);
      }
      setPendingRecvQtys((prev) => {
        const next = { ...prev };
        delete next[p.id];
        return next;
      });
      await loadReceivingData();
    } catch (e: any) {
      alert(`입고완료 실패 (${p.productName}): ` + (e?.message || '오류'));
    } finally {
      setPendingActionId(null);
    }
  };

  // 입고예정 탭: 부분입고된 품목의 발주량을 기입고량으로 줄여 잔량종결 (예: 40발주 중 28입고 -> 발주 28·잔량 0·입고완료)
  const handleClosePartialRemainder = async (p: PendingInboundRow) => {
    const receivedSoFar = Math.max(0, Math.round((Number(p.orderQty) - Number(p.remainQty)) * 100) / 100);
    if (receivedSoFar <= 0) {
      await handleDeletePendingRow(p);
      return;
    }
    if (
      !confirm(
        `[${p.productName}]\n` +
          `발주번호: ${p.orderNo} (${p.partnerName})\n\n` +
          `• 발주수량: ${p.orderQty}${p.unit} → ${receivedSoFar}${p.unit}로 수정\n` +
          `• 미입고 잔량: ${p.remainQty}${p.unit} 제거(종결)\n` +
          `• 기존 입고분(${receivedSoFar}${p.unit})과 창고 재고는 그대로 유지됩니다.\n\n` +
          `잔량종결(입고완료 마감) 처리하시겠습니까?`
      )
    ) {
      return;
    }
    setPendingActionId(p.id);
    try {
      const res = await fetch('/api/purchase/order', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          detailId: p.id,
          orderQty: receivedSoFar,
          receivedQty: receivedSoFar,
          status: '입고완료',
          remark: `잔량종결 (${p.orderQty}→${receivedSoFar}${p.unit}, 잔량 ${p.remainQty} 제거)`,
        }),
      });
      const parsed = await readJsonSafe(res, '잔량종결 처리에 실패했습니다.');
      if (!parsed.ok) {
        throw new Error(parsed.errorMessage);
      }
      await loadReceivingData();
    } catch (e: any) {
      alert(`잔량종결 실패 (${p.productName}): ` + (e?.message || '오류'));
    } finally {
      setPendingActionId(null);
    }
  };

  // 입고예정 탭: 개별 미입고 발주 품목 삭제(취소)
  const handleDeletePendingRow = async (p: PendingInboundRow) => {
    if (
      !confirm(
        `[${p.productName}]\n발주번호: ${p.orderNo} (${p.partnerName})\n미입고 잔량: ${p.remainQty}${p.unit}\n\n이 미입고 발주 항목을 삭제(취소)하시겠습니까?`
      )
    ) {
      return;
    }
    setPendingActionId(p.id);
    try {
      const res = await fetch(`/api/purchase/order?detailId=${p.id}`, { method: 'DELETE' });
      const parsed = await readJsonSafe(res, '발주 항목 삭제에 실패했습니다.');
      if (!parsed.ok) {
        throw new Error(parsed.errorMessage);
      }
      await loadReceivingData();
    } catch (e: any) {
      alert(`삭제 실패 (${p.productName}): ` + (e?.message || '오류'));
    } finally {
      setPendingActionId(null);
    }
  };

  // ── 2. 거래처 목록 추출 ──
  const distinctSuppliers = useMemo(() => {
    const map = new Map<string, string>();
    rows.forEach((r) => {
      if (r.partnerName) map.set(r.partnerName, r.partnerName);
    });
    pendingRows.forEach((p) => {
      if (p.partnerName) map.set(p.partnerName, p.partnerName);
    });
    return Array.from(map.keys());
  }, [rows, pendingRows]);

  const todayStr = kstToday();
  const tomorrowStr = kstDaysAgo(-1);
  const dayAfterStr = kstDaysAgo(-2);

  const todayExpectedCount = useMemo(() => {
    return pendingRows.filter((p) => p.expectedDeliveryDate === todayStr).length;
  }, [pendingRows, todayStr]);

  const tomorrowExpectedCount = useMemo(() => {
    return pendingRows.filter((p) => p.expectedDeliveryDate === tomorrowStr).length;
  }, [pendingRows, tomorrowStr]);

  const dayAfterExpectedCount = useMemo(() => {
    return pendingRows.filter((p) => p.expectedDeliveryDate === dayAfterStr).length;
  }, [pendingRows, dayAfterStr]);

  const filteredPendingRows = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return pendingRows
      .filter((p) => {
        if (pendingDateFilter === 'date' && p.expectedDeliveryDate !== expectedTargetDate) return false;
        if (supplierFilter !== 'ALL' && p.partnerName !== supplierFilter) return false;
        if (kw) {
          const hit =
            p.productName.toLowerCase().includes(kw) ||
            p.productCode.toLowerCase().includes(kw) ||
            p.orderNo.toLowerCase().includes(kw) ||
            p.partnerName.toLowerCase().includes(kw) ||
            p.warehouse.toLowerCase().includes(kw);
          if (!hit) return false;
        }
        return true;
      })
      .sort(
        (a, b) =>
          (a.expectedDeliveryDate || '').localeCompare(b.expectedDeliveryDate || '') ||
          a.partnerName.localeCompare(b.partnerName) ||
          a.productName.localeCompare(b.productName)
      );
  }, [pendingRows, pendingDateFilter, expectedTargetDate, supplierFilter, keyword]);

  // ── 3. 필터링된 행 목록 ──
  const filteredRows = useMemo(() => {
    return rows.filter((r) => {
      if (supplierFilter !== 'ALL' && r.partnerName !== supplierFilter) return false;
      if (statusFilter === '전체') {
        if (r.status === '취소') return false;
      } else {
        if (statusFilter === '입고완료') {
          if (r.status !== '입고완료' && r.status !== '입고' && r.status !== '검수완료') return false;
        } else if (r.status !== statusFilter) {
          return false;
        }
      }
      if (keyword.trim()) {
        const q = keyword.trim().toLowerCase();
        const match =
          r.productName.toLowerCase().includes(q) ||
          r.productCode.toLowerCase().includes(q) ||
          r.receivingNo.toLowerCase().includes(q) ||
          r.partnerName.toLowerCase().includes(q) ||
          r.lotNo.toLowerCase().includes(q) ||
          r.carNo.toLowerCase().includes(q);
        if (!match) return false;
      }
      return true;
    });
  }, [rows, supplierFilter, statusFilter, keyword]);

  // ── 4. 핵심 KPI 계산 ──
  const stats = useMemo(() => {
    const totalDetails = filteredRows.length;
    const receivingNos = new Set(filteredRows.map((r) => r.receivingNo));
    const totalHeaders = receivingNos.size;
    const totalAmount = filteredRows.reduce((sum, r) => sum + (r.recvAmt || 0), 0);
    const shortageCount = filteredRows.filter((r) => r.diffQty < 0 || r.status === '부분입고').length;
    const passCount = filteredRows.filter((r) => r.totalJudge === 'O').length;
    const haccpPassRate = totalDetails > 0 ? Math.round((passCount / totalDetails) * 100) : 100;
    const modifiedCount = filteredRows.filter((r) => r.isModified).length;
    const checkedCount = filteredRows.filter((r) => r.checked).length;

    return {
      totalDetails,
      totalHeaders,
      totalAmount,
      shortageCount,
      haccpPassRate,
      modifiedCount,
      checkedCount,
    };
  }, [filteredRows, rows]);

  // ── 5. 전체선택 제어 ──
  const handleSelectAll = (checked: boolean) => {
    setSelectAll(checked);
    const visibleIds = new Set(filteredRows.map((r) => r.id));
    setRows((prev) =>
      prev.map((r) => (visibleIds.has(r.id) ? { ...r, checked } : r))
    );
  };

  // ── 6. 개별 행 선택 ──
  const handleSelectRow = (id: number, checked: boolean) => {
    setRows((prev) =>
      prev.map((r) => (r.id === id ? { ...r, checked } : r))
    );
  };

  // ── 7. 인라인 데이터 수정 핸들러 ──
  const handleCellChange = (id: number, field: keyof ReceivingRow, val: any) => {
    setRows((prev) =>
      prev.map((r) => {
        if (r.id !== id) return r;

        const updated: any = { ...r, [field]: val };
        const pack = normalizePackUnit(updated.packUnit);
        const isBox = isBoxUnitLabel(updated.unit) || (!isBagUnitLabel(updated.unit) && pack > 1);

        // 수량 또는 봉/박스/구매단가 변경 시 양방향 동기화 및 금액 자동 재계산
        if (field === 'recvQty') {
          const qty = Number(val) || 0;
          updated.recvQty = qty;
          updated.recvAmt = Math.round(qty * (Number(updated.buyPrice) || 0));
          updated.diffQty = qty - updated.orderQty;
        } else if (field === 'bagPrice') {
          const bag = Number(val) || 0;
          const box = calcBoxPrice(bag, pack);
          updated.bagPrice = bag;
          updated.boxPrice = box;
          updated.buyPrice = isBox && pack > 1 ? box : bag;
          updated.recvAmt = Math.round((Number(updated.recvQty) || 0) * updated.buyPrice);
        } else if (field === 'boxPrice') {
          const box = Number(val) || 0;
          const bag = calcBagPriceFromBox(box, pack);
          updated.boxPrice = box;
          updated.bagPrice = bag;
          updated.buyPrice = isBox && pack > 1 ? box : bag;
          updated.recvAmt = Math.round((Number(updated.recvQty) || 0) * updated.buyPrice);
        } else if (field === 'buyPrice') {
          const price = Number(val) || 0;
          updated.buyPrice = price;
          if (isBox && pack > 1) {
            updated.boxPrice = price;
            updated.bagPrice = calcBagPriceFromBox(price, pack);
          } else {
            updated.bagPrice = price;
            updated.boxPrice = calcBoxPrice(price, pack);
          }
          updated.recvAmt = Math.round((Number(updated.recvQty) || 0) * price);
        }

        // dirty check (원본 대비 변경 여부)
        const isDirty =
          updated.recvQty !== r.original.recvQty ||
          updated.buyPrice !== r.original.buyPrice ||
          updated.warehouse !== r.original.warehouse ||
          updated.expiryDate !== r.original.expiryDate ||
          updated.carNo !== r.original.carNo ||
          updated.carTemp !== r.original.carTemp ||
          updated.markStatus !== r.original.markStatus ||
          updated.lookStatus !== r.original.lookStatus ||
          updated.carClean !== r.original.carClean ||
          updated.totalJudge !== r.original.totalJudge ||
          updated.lotNo !== r.original.lotNo ||
          updated.remark !== r.original.remark;

        updated.isModified = isDirty;
        return updated;
      })
    );
  };

  // ── 8. 수정사항 원복 (Revert Single Row) ──
  const handleRevertRow = (id: number) => {
    setRows((prev) =>
      prev.map((r) => {
        if (r.id !== id) return r;
        return {
          ...r,
          ...r.original,
          recvAmt: r.original.recvQty * r.original.buyPrice,
          diffQty: r.original.recvQty - r.orderQty,
          isModified: false,
        };
      })
    );
  };

  // ── 9. 변경사항 일괄 저장 (PUT /api/purchase/receiving) ──
  const handleBatchSave = async () => {
    const modifiedRows = filteredRows.filter((r) => r.isModified);
    if (modifiedRows.length === 0) {
      alert('현재 화면에 수정된 입고 내역이 없습니다.');
      return;
    }

    if (!confirm(`총 ${modifiedRows.length}건의 수정사항을 저장하고 창고 실재고 및 발주 잔량에 즉시 반영하시겠습니까?`)) {
      return;
    }

    setSaving(true);
    try {
      const updates = modifiedRows.map((r) => ({
        detailId: r.id,
        receivedQty: r.recvQty,
        unitPrice: r.buyPrice,
        warehouse: r.warehouse,
        expiryDate: r.expiryDate,
        lotNo: r.lotNo,
        inspectResult: r.totalJudge === 'X' ? '불합격' : '합격',
        remark: r.remark || `차량:${r.carNo}, 온도:${r.carTemp}`,
      }));

      const res = await fetch('/api/purchase/receiving', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updates }),
      });

      const parsed = await readJsonSafe(res, '입고 수정 저장에 실패했습니다.');
      if (parsed.ok) {
        alert(parsed.data?.message || '입고 수정사항이 안전하게 저장되고 재고에 동기화되었습니다.');
        loadReceivingData();
      } else {
        alert('저장 실패: ' + parsed.errorMessage);
      }
    } catch (err: any) {
      alert('오류 발생: ' + err.message);
    } finally {
      setSaving(false);
    }
  };

  // ── 10. 단일 행 저장 ──
  const handleSingleSave = async (row: ReceivingRow) => {
    setSaving(true);
    try {
      const res = await fetch('/api/purchase/receiving', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          detailId: row.id,
          receivedQty: row.recvQty,
          unitPrice: row.buyPrice,
          warehouse: row.warehouse,
          expiryDate: row.expiryDate,
          lotNo: row.lotNo,
          inspectResult: row.totalJudge === 'X' ? '불합격' : '합격',
          remark: row.remark,
        }),
      });

      const parsed = await readJsonSafe(res, '입고 수정 저장에 실패했습니다.');
      if (parsed.ok) {
        alert(`[${row.productName}] 수정사항이 정상 저장되었습니다.`);
        loadReceivingData();
      } else {
        alert('저장 실패: ' + parsed.errorMessage);
      }
    } catch (err: any) {
      alert('오류: ' + err.message);
    } finally {
      setSaving(false);
    }
  };

  // ── 11. 선택 입고 취소 / 롤백 (DELETE /api/purchase/receiving) ──
  const handleCancelSelected = async () => {
    const checkedRows = filteredRows.filter(
      (r) => r.checked && r.status !== '취소' && r.recvQty > 0
    );
    if (checkedRows.length === 0) {
      alert('취소(롤백)할 유효한 입고 행을 체크박스로 선택해주세요.');
      return;
    }

    const confirmMsg =
      `선택하신 ${checkedRows.length}건의 입고 항목을 취소(롤백)하시겠습니까?\n\n` +
      `⚠️ 주의:\n` +
      `1. 창고 현재고에서 해당 입고수량이 즉시 차감됩니다.\n` +
      `2. 발주서 잔량(remainQty)이 원래대로 복원되어 자재발주 화면에 재출현합니다.\n` +
      `3. 자재수불부에 '입고취소' 거래가 투명하게 기록됩니다.`;

    if (!confirm(confirmMsg)) return;

    const reason = prompt('입고 취소 사유를 입력하세요 (예: 거래처 반품, 수량 오등록):', '검수 불량 및 거래처 반품');
    if (reason === null) return;

    setSaving(true);
    let cancelledDone = 0;
    try {
      const CHUNK_SIZE = 20;
      const allIds = checkedRows.map((r) => r.id);
      for (let i = 0; i < allIds.length; i += CHUNK_SIZE) {
        const chunkIds = allIds.slice(i, i + CHUNK_SIZE);
        const res = await fetch('/api/purchase/receiving', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            detailIds: chunkIds,
            cancelReason: reason || '사용자 입고취소',
          }),
        });
        const parsed = await readJsonSafe(res, '입고 취소에 실패했습니다.');
        if (!parsed.ok) {
          throw new Error(parsed.errorMessage);
        }
        cancelledDone += chunkIds.length;
      }

      alert(`선택한 ${cancelledDone}건의 입고 항목이 정상 취소(롤백)되었습니다.`);
      loadReceivingData();
    } catch (err: any) {
      if (cancelledDone > 0) {
        alert(`${cancelledDone}건은 취소되었으나 일부 실패했습니다: ${err?.message || '오류'}\n화면을 새로고침합니다.`);
        loadReceivingData();
      } else {
        alert('취소 실패: ' + (err?.message || '알 수 없는 오류'));
      }
    } finally {
      setSaving(false);
    }
  };

  // ── 11-B. 선택 입고 행 완전 삭제 (재고/발주 잔량 안전 롤백 후 DB 행 삭제) ──
  const handleDeleteSelected = async () => {
    const checkedRows = rows.filter((r) => r.checked);
    if (checkedRows.length === 0) {
      alert('삭제할 입고 행을 체크박스로 선택해주세요.');
      return;
    }
    const ok = confirm(
      `선택하신 ${checkedRows.length}건의 입고 내역을 완전 삭제하시겠습니까?\n\n` +
        `1. 유효 입고 건은 창고 재고 차감 및 발주 잔량 복원을 먼저 수행합니다.\n` +
        `2. 이미 취소된 행도 목록과 DB에서 완전히 제거됩니다.\n` +
        `3. 자재수불부에 '입고취소' 감사 기록이 남습니다.`
    );
    if (!ok) return;

    setSaving(true);
    let deletedDone = 0;
    try {
      const detailIds = checkedRows.map((r) => r.id);
      const CHUNK_SIZE = 10;
      for (let i = 0; i < detailIds.length; i += CHUNK_SIZE) {
        const chunkIds = detailIds.slice(i, i + CHUNK_SIZE);
        const res = await fetch('/api/purchase/receiving', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            detailIds: chunkIds,
            hardDelete: true,
            cancelReason: '사용자 입고행 완전삭제',
          }),
        });
        const parsed = await readJsonSafe(res, '입고 행 삭제에 실패했습니다.');
        if (!parsed.ok) {
          throw new Error(parsed.errorMessage);
        }
        deletedDone += chunkIds.length;
      }
      alert(`선택한 ${deletedDone}건이 완전 삭제되었습니다.`);
      loadReceivingData();
    } catch (err: any) {
      if (deletedDone > 0) {
        alert(`${deletedDone}건 삭제 후 일부 오류: ${err?.message || '오류'}\n화면을 새로고침합니다.`);
        loadReceivingData();
      } else {
        alert('삭제 실패: ' + (err?.message || '알 수 없는 오류'));
      }
    } finally {
      setSaving(false);
    }
  };

  // ── 12. 엑셀 내보내기 ──
  const handleExportExcel = () => {
    if (viewMode === 'expected') {
      if (filteredPendingRows.length === 0) {
        alert('내보낼 입고 예정 데이터가 없습니다.');
        return;
      }
      exportGridToExcel({
        filename: `GFS_입고예정_${todayStr}`,
        sheetName: '입고예정',
        columns: [
          { key: '구분', label: '구분' },
          { key: '입고예정일', label: '입고예정일' },
          { key: '발주번호', label: '발주번호' },
          { key: '발주일', label: '발주일' },
          { key: '매입처', label: '매입처' },
          { key: '창고', label: '창고' },
          { key: '품번', label: '품번' },
          { key: '품명', label: '품명' },
          { key: '단위', label: '단위' },
          { key: '발주수량', label: '발주수량', format: 'number' },
          { key: '입고예정잔량', label: '입고예정잔량', format: 'number' },
          { key: '적용단가', label: '적용단가', format: 'currency' },
          { key: '예정금액', label: '예정금액', format: 'currency' },
        ],
        data: filteredPendingRows.map((p) => ({
          구분: p.expectedDeliveryDate === todayStr ? '금일입고' : p.expectedDeliveryDate < todayStr ? '입고지연' : '입고예정',
          입고예정일: p.expectedDeliveryDate || '-',
          발주번호: p.orderNo,
          발주일: p.orderDate,
          매입처: p.partnerName,
          창고: p.warehouse,
          품번: p.productCode,
          품명: p.productName,
          단위: p.unit,
          발주수량: p.orderQty,
          입고예정잔량: p.remainQty,
          적용단가: p.unitPrice,
          예정금액: p.expectedAmt,
        })),
      });
      return;
    }

    if (filteredRows.length === 0) {
      alert('내보낼 입고 데이터가 없습니다.');
      return;
    }

    const exportData = filteredRows.map((r) => ({
      상태: r.status,
      입고일자: r.receivingDate,
      입고번호: r.receivingNo,
      매입처: r.partnerName,
      구분: r.category,
      품목코드: r.productCode,
      품명: r.productName,
      규격: r.spec,
      단위: r.unit,
      입고수량: r.recvQty,
      구매단가: r.buyPrice,
      입고공급가액: r.recvAmt,
      차이수량: r.diffQty,
      입고창고: r.warehouse,
      유통기한: r.expiryDate,
      차량번호: r.carNo,
      차량온도: r.carTemp,
      HACCP종합: r.totalJudge,
      LOT번호: r.lotNo,
      비고: r.remark,
    }));

    exportGridToExcel({
      filename: `GFS_입고현황수정_${startDate}_${endDate}`,
      sheetName: '입고현황',
      columns: [
        { key: '상태', label: '상태' },
        { key: '입고일자', label: '입고일자' },
        { key: '입고번호', label: '입고번호' },
        { key: '매입처', label: '매입처' },
        { key: '구분', label: '구분' },
        { key: '품목코드', label: '품목코드' },
        { key: '품명', label: '품명' },
        { key: '규격', label: '규격' },
        { key: '단위', label: '단위' },
        { key: '입고수량', label: '입고수량', format: 'number' },
        { key: '구매단가', label: '구매단가', format: 'currency' },
        { key: '입고공급가액', label: '입고공급가액', format: 'currency' },
        { key: '차이수량', label: '차이수량', format: 'number' },
        { key: '입고창고', label: '입고창고' },
        { key: '유통기한', label: '유통기한' },
        { key: '차량번호', label: '차량번호' },
        { key: '차량온도', label: '차량온도' },
        { key: 'HACCP종합', label: 'HACCP종합' },
        { key: 'LOT번호', label: 'LOT번호' },
        { key: '비고', label: '비고' },
      ],
      data: exportData,
    });
  };

  // ── 12-2. 원·부자재 입고관리대장 (GFS-S-600-01) 출력 ──
  // ★ 해당 날짜(targetDate)의 [확정 입고분 + 미입고 예정분(D-1/D-2·입고희망일 기준)]을 한 장표로 통합 출력
  const handlePrintReceivingLedger = () => {
    const isExpected = viewMode === 'expected';
    const targetDate = isExpected ? expectedTargetDate || todayStr : endDate || todayStr;
    const kw = keyword.trim().toLowerCase();

    // 1) 당일 확정 입고분 (receivingDate === targetDate)
    const dayReceived = rows
      .filter((r) => {
        if (r.status === '취소') return false;
        if (r.receivingDate !== targetDate) return false;
        if (supplierFilter !== 'ALL' && r.partnerName !== supplierFilter) return false;
        if (kw) {
          const hit =
            r.productName.toLowerCase().includes(kw) ||
            r.productCode.toLowerCase().includes(kw) ||
            r.receivingNo.toLowerCase().includes(kw) ||
            r.partnerName.toLowerCase().includes(kw) ||
            r.warehouse.toLowerCase().includes(kw);
          if (!hit) return false;
        }
        return true;
      })
      .map((r) => ({
        orderDate: r.receivingDate,
        productName: r.productName,
        spec: r.spec || (r.packUnit > 1 ? `${r.packUnit}${r.unit}` : ''),
        unit: r.unit || 'box',
        totalQty: r.recvQty,
        shortageQty: r.diffQty < 0 ? Math.abs(r.diffQty) : 0,
        expiryDate: '',
        carTemp: '',
        markStatus: r.markStatus,
        lookStatus: r.lookStatus,
        carClean: r.carClean,
        totalJudge: r.totalJudge,
        remark: r.partnerName || r.remark,
        logisticsGroup: r.partnerRemark || '',
        warehouse: r.warehouse,
        receiveStatus: (r.status === '부분입고' ? 'partial' : 'done') as 'done' | 'partial' | 'pending',
      }));

    // 2) 당일 미입고 예정분 (expectedDeliveryDate === targetDate)
    const dayPending = pendingRows
      .filter((p) => {
        if (p.expectedDeliveryDate !== targetDate) return false;
        if (supplierFilter !== 'ALL' && p.partnerName !== supplierFilter) return false;
        if (kw) {
          const hit =
            p.productName.toLowerCase().includes(kw) ||
            p.productCode.toLowerCase().includes(kw) ||
            p.orderNo.toLowerCase().includes(kw) ||
            p.partnerName.toLowerCase().includes(kw) ||
            p.warehouse.toLowerCase().includes(kw);
          if (!hit) return false;
        }
        return true;
      })
      .map((r) => ({
        orderDate: r.orderDate || targetDate,
        productName: r.productName,
        spec: r.packUnit > 1 ? `${r.packUnit}${r.unit}` : '',
        unit: r.unit || 'box',
        totalQty: r.remainQty,
        shortageQty: 0,
        expiryDate: '',
        carTemp: '',
        markStatus: '',
        lookStatus: '',
        carClean: '',
        totalJudge: '',
        remark: r.partnerName,
        logisticsGroup: r.partnerRemark || '',
        warehouse: r.warehouse,
        receiveStatus: 'pending' as 'done' | 'partial' | 'pending',
      }));

    // 당일 확정 + 예정 통합 후 거래처명 → 품목명 순 정렬
    const ledgerItems = [...dayReceived, ...dayPending].sort(
      (a, b) =>
        (a.remark || '').localeCompare(b.remark || '') ||
        a.productName.localeCompare(b.productName)
    );

    if (ledgerItems.length === 0) {
      alert(`${targetDate}에 입고 예정이거나 확정 입고된 품목이 없습니다. 날짜를 확인해 주세요.`);
      return;
    }

    const win = window.open('', '_blank', 'width=1280,height=860');
    if (!win) {
      alert('팝업 차단을 해제한 뒤 다시 시도해 주세요.');
      return;
    }

    const html = buildReceivingLedgerPrintHtml({
      writtenDate: targetDate,
      items: ledgerItems,
      rowsPerPage: 13,
    });

    win.document.open();
    win.document.write(html);
    win.document.close();
  };

  // ── 12-1. A4 출력 (입고예정 검수표 / 입고현황 명세표) ──
  const handlePrintSheet = () => {
    const isExpected = viewMode === 'expected';
    const targetList = isExpected ? filteredPendingRows : filteredRows;
    if (targetList.length === 0) {
      alert(isExpected ? '출력할 입고 예정 품목이 없습니다.' : '출력할 입고 현황 데이터가 없습니다.');
      return;
    }

    const win = window.open('', '_blank', 'width=1200,height=820');
    if (!win) {
      alert('팝업 차단을 해제한 뒤 다시 시도해 주세요.');
      return;
    }

    const titleText = isExpected
      ? `입고 예정 및 현장 검수표 (${pendingDateFilter === 'date' ? `${expectedTargetDate} 입고예정` : '전체 미입고'})`
      : `입고 현황 명세표 (${startDate} ~ ${endDate})`;

    const totalAmt = isExpected
      ? filteredPendingRows.reduce((s, r) => s + r.expectedAmt, 0)
      : filteredRows.filter((r) => r.status !== '취소').reduce((s, r) => s + r.recvAmt, 0);

    const rowsHtml = isExpected
      ? filteredPendingRows
          .map((r, i) => {
            const isOverdue = r.expectedDeliveryDate && r.expectedDeliveryDate < todayStr;
            const statusLabel = r.expectedDeliveryDate === todayStr ? '금일입고' : isOverdue ? '지연' : '예정';
            return `<tr>
              <td class="c">${i + 1}</td>
              <td class="c">${escapeHtml(statusLabel)}</td>
              <td class="c mono">${escapeHtml(r.expectedDeliveryDate || '-')}</td>
              <td class="c mono">${escapeHtml(r.orderNo)}</td>
              <td>${escapeHtml(r.partnerName)}</td>
              <td class="c">${escapeHtml(r.warehouse)}</td>
              <td><strong>${escapeHtml(r.productName)}</strong><div class="sub">${escapeHtml(r.productCode)}</div></td>
              <td class="r mono">${r.remainQty.toLocaleString()} ${escapeHtml(r.unit)}</td>
              <td class="r mono">₩${r.unitPrice.toLocaleString()}</td>
              <td class="r mono">₩${r.expectedAmt.toLocaleString()}</td>
              <td class="c check-box"></td>
              <td class="c check-box"></td>
              <td class="c check-box"></td>
            </tr>`;
          })
          .join('')
      : filteredRows
          .map((r, i) => `<tr>
            <td class="c">${i + 1}</td>
            <td class="c">${escapeHtml(r.status)}</td>
            <td class="c mono">${escapeHtml(r.receivingDate)}</td>
            <td class="c mono">${escapeHtml(r.receivingNo)}</td>
            <td>${escapeHtml(r.partnerName)}</td>
            <td class="c">${escapeHtml(r.warehouse)}</td>
            <td><strong>${escapeHtml(r.productName)}</strong><div class="sub">${escapeHtml(r.productCode)}</div></td>
            <td class="r mono">${r.recvQty.toLocaleString()} ${escapeHtml(r.unit)}</td>
            <td class="r mono">₩${r.buyPrice.toLocaleString()}</td>
            <td class="r mono">₩${r.recvAmt.toLocaleString()}</td>
            <td class="c mono">${escapeHtml(r.expiryDate || '-')}</td>
            <td class="c">${escapeHtml(r.totalJudge)}</td>
            <td>${escapeHtml(r.remark || '')}</td>
          </tr>`)
          .join('');

    const headerCols = isExpected
      ? `<th style="width:32px">No</th>
         <th style="width:58px">구분</th>
         <th style="width:78px">입고예정일</th>
         <th style="width:105px">발주번호</th>
         <th style="width:120px">매입처</th>
         <th style="width:58px">창고</th>
         <th>품명 / 품번</th>
         <th style="width:80px">입고예정량</th>
         <th style="width:74px">단가</th>
         <th style="width:86px">예정금액</th>
         <th style="width:68px">실입고량</th>
         <th style="width:62px">품온/상태</th>
         <th style="width:56px">검수확인</th>`
      : `<th style="width:32px">No</th>
         <th style="width:58px">상태</th>
         <th style="width:78px">입고일자</th>
         <th style="width:105px">전표번호</th>
         <th style="width:120px">매입처</th>
         <th style="width:58px">창고</th>
         <th>품명 / 품번</th>
         <th style="width:80px">입고수량</th>
         <th style="width:74px">단가</th>
         <th style="width:86px">입고금액</th>
         <th style="width:78px">유통기한</th>
         <th style="width:54px">HACCP</th>
         <th style="width:90px">비고</th>`;

    win.document.write(`<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(titleText)}</title>
<style>
  @page { size: A4 landscape; margin: 10mm; }
  * { box-sizing: border-box; }
  body { font-family: 'Malgun Gothic', 'Apple SD Gothic Neo', sans-serif; color: #111827; margin: 0; font-size: 11px; }
  .head { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #111827; padding-bottom: 8px; margin-bottom: 10px; }
  .head h1 { margin: 0; font-size: 17px; font-weight: 800; }
  .meta { font-size: 11px; color: #4b5563; text-align: right; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  th, td { border: 1px solid #9ca3af; padding: 5px 6px; word-break: keep-all; overflow-wrap: break-word; }
  th { background: #f3f4f6; font-weight: 800; text-align: center; font-size: 10.5px; }
  .c { text-align: center; }
  .r { text-align: right; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  .sub { font-size: 9.5px; color: #6b7280; font-family: ui-monospace, monospace; }
  .check-box { height: 22px; background: #fafafa; }
  .foot { margin-top: 8px; display: flex; justify-content: space-between; font-weight: 700; font-size: 11.5px; }
  @media print { .no-print { display: none; } }
</style>
</head>
<body>
  <div class="head">
    <div>
      <h1>GFS ${escapeHtml(titleText)}</h1>
      <div style="margin-top:3px;color:#4b5563">출력일시: ${escapeHtml(todayStr)} · 총 ${targetList.length}건</div>
    </div>
    <div class="meta">
      <div>합계 금액: <strong>₩${totalAmt.toLocaleString()}</strong></div>
      <div>담당자 확인: _______________</div>
    </div>
  </div>
  <table>
    <thead><tr>${headerCols}</tr></thead>
    <tbody>${rowsHtml}</tbody>
  </table>
  <div class="foot">
    <span>※ 현장 입고 검수 시 차량온도·유통기한·외관상태 확인 후 서명해 주세요.</span>
    <span>총 ${targetList.length}품목 / 합계 ₩${totalAmt.toLocaleString()}</span>
  </div>
  <script>window.onload = function(){ setTimeout(function(){ window.print(); }, 250); };</script>
</body>
</html>`);
    win.document.close();
  };

  // ── 13. 파이프라인 탭 이동 ──
  const openPipelineTab = (menuId: string) => {
    const item = getMenuItemById(menuId);
    if (item) {
      openTab(item);
    }
  };

  // ── 14. 날짜 프리셋 설정 ──
  const setDatePreset = (preset: 'today' | 'yesterday' | '7days' | '30days' | 'month' | 'all') => {
    const today = kstToday();
    if (preset === 'today') {
      setStartDate(today);
      setEndDate(today);
    } else if (preset === 'yesterday') {
      const y = kstDaysAgo(1);
      setStartDate(y);
      setEndDate(y);
    } else if (preset === '7days') {
      setStartDate(kstDaysAgo(7));
      setEndDate(today);
    } else if (preset === '30days') {
      setStartDate(kstDaysAgo(30));
      setEndDate(today);
    } else if (preset === 'month') {
      setStartDate(today.slice(0, 7) + '-01');
      setEndDate(today);
    } else if (preset === 'all') {
      setStartDate('2026-01-01');
      setEndDate('2026-12-31');
    }
  };

  return (
    <div className="flex flex-col h-full bg-slate-100/80 text-slate-800 text-[14px] overflow-y-auto">
      {/* ── [섹션 1] 컴팩트 모던 탑 헤더 & 액션바 ── */}
      <header className="px-5 py-3 bg-white border-b border-slate-200 shrink-0 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* 타이틀 및 상태 뱃지 */}
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-blue-600 to-indigo-700 flex items-center justify-center text-white shadow-xs shrink-0">
              <Truck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2.5 flex-wrap">
                <h1 className="text-lg font-black text-slate-950 tracking-tight">
                  입고 현황 및 단가수정
                </h1>
                <span className="text-xs font-mono font-bold px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-800 border border-blue-200">
                  전표 {stats.totalHeaders}건 · {stats.totalDetails}품목
                </span>
                {stats.modifiedCount > 0 && (
                  <span className="inline-flex items-center gap-1 text-xs font-black px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 animate-pulse">
                    <Sparkles size={13} className="text-amber-600" />
                    수정 대기 {stats.modifiedCount}건
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* 우측 주요 액션 버튼 컨트롤 */}
          <div className="flex items-center gap-2 flex-wrap">
            {stats.modifiedCount > 0 && (
              <button
                type="button"
                onClick={handleBatchSave}
                disabled={saving}
                className="h-9 px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-black text-[13px] flex items-center gap-1.5 shadow-xs cursor-pointer transition-all"
              >
                <Save size={15} />
                <span>일괄저장 ({stats.modifiedCount})</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleCancelSelected}
              disabled={saving || stats.checkedCount === 0}
              className={`h-9 px-3 rounded-lg border font-bold text-[13px] flex items-center gap-1.5 cursor-pointer transition-colors ${
                stats.checkedCount > 0
                  ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                  : 'border-slate-200 bg-slate-50 text-slate-400 cursor-not-allowed'
              }`}
              title="선택한 입고 항목을 취소(롤백) 처리하고 목록에 취소 상태로 남깁니다"
            >
              <XCircle size={14} />
              <span>선택취소</span>
            </button>

            <button
              type="button"
              onClick={handleDeleteSelected}
              disabled={saving || stats.checkedCount === 0}
              className={`h-9 px-3 rounded-lg border font-bold text-[13px] flex items-center gap-1.5 cursor-pointer transition-colors ${
                stats.checkedCount > 0
                  ? 'border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100'
                  : 'border-slate-200 bg-slate-50 text-slate-400 cursor-not-allowed'
              }`}
              title="선택한 입고 항목의 재고·발주 잔량을 안전 롤백한 뒤 목록과 DB에서 완전히 삭제합니다"
            >
              <Trash2 size={14} />
              <span>선택삭제</span>
            </button>

            <input
              type="file"
              ref={fileInputRef}
              onChange={handleFileSelect}
              accept=".csv, .xlsx, .xls"
              className="hidden"
            />

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="h-9 px-3 rounded-lg border border-blue-300 bg-blue-50 hover:bg-blue-100 text-blue-900 font-bold text-[13px] flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Upload size={14} className="text-blue-700" />
              <span>파일 업로드</span>
            </button>

            <button
              type="button"
              onClick={handleExportExcel}
              disabled={viewMode === 'expected' ? filteredPendingRows.length === 0 : filteredRows.length === 0}
              className="h-9 px-3 rounded-lg border border-emerald-300 bg-white hover:bg-emerald-50 text-emerald-800 font-bold text-[13px] flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-40"
            >
              <FileSpreadsheet size={14} className="text-emerald-700" />
              <span>엑셀</span>
            </button>

            <button
              type="button"
              onClick={handlePrintReceivingLedger}
              disabled={rows.length === 0 && pendingRows.length === 0}
              className="h-9 px-3.5 rounded-lg border border-slate-800 bg-slate-900 hover:bg-slate-800 text-white font-bold text-[13px] flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-40"
              title="해당 날짜의 확정 입고분 + 입고 예정분을 합쳐 원·부자재 입고관리대장(GFS-S-600-01)으로 출력합니다"
            >
              <Printer size={14} />
              <span>입고관리대장</span>
            </button>

            <button
              type="button"
              onClick={handlePrintSheet}
              disabled={viewMode === 'expected' ? filteredPendingRows.length === 0 : filteredRows.length === 0}
              className="h-9 px-3 rounded-lg border border-indigo-300 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-[13px] flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-40"
              title="현재 화면(입고 예정 또는 입고 현황)을 A4 가로 명세표로 즉시 인쇄합니다"
            >
              <Printer size={14} />
              <span>A4 인쇄</span>
            </button>

            <button
              type="button"
              onClick={loadReceivingData}
              disabled={loading}
              className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-bold text-[13px] flex items-center gap-1 cursor-pointer transition-colors"
              title="새로고침"
            >
              <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            </button>
          </div>
        </div>

        {/* ── 컴팩트 파이프라인 빠른 연결 바 ── */}
        <div className="mt-2 pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="hidden xl:flex items-center gap-1.5 text-slate-500 font-semibold">
            <span className="w-2 h-2 rounded-full bg-blue-500" />
            <span className="text-slate-700 font-bold">물류 흐름:</span>
            <span>발주산출</span>
            <ChevronRight size={12} />
            <span>자재발주</span>
            <ChevronRight size={12} />
            <span>발주현황</span>
            <ChevronRight size={12} />
            <span>입고등록</span>
            <ChevronRight size={12} />
            <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-800 font-black border border-blue-200">
              입고현황·단가수정
            </span>
            <ChevronRight size={12} />
            <span>현재고·수불부</span>
          </div>

          <div className="flex items-center gap-1.5 ml-auto">
            <button
              type="button"
              onClick={() => openPipelineTab('pur-mat-order-day')}
              className="px-2.5 py-1 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs transition flex items-center gap-1 cursor-pointer"
            >
              <span>자재발주</span>
              <ExternalLink size={11} />
            </button>
            <button
              type="button"
              onClick={() => openPipelineTab('pur-receiving-reg')}
              className="px-2.5 py-1 rounded-md bg-blue-50 hover:bg-blue-100 text-blue-800 font-bold text-xs transition flex items-center gap-1 cursor-pointer"
            >
              <span>입고등록</span>
              <ExternalLink size={11} />
            </button>
            <button
              type="button"
              onClick={() => openPipelineTab('inv-lookup')}
              className="px-2.5 py-1 rounded-md bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-bold text-xs transition flex items-center gap-1 cursor-pointer"
            >
              <span>현재고</span>
              <ExternalLink size={11} />
            </button>
            <button
              type="button"
              onClick={() => openPipelineTab('inv-mat-ledger')}
              className="px-2.5 py-1 rounded-md bg-purple-50 hover:bg-purple-100 text-purple-800 font-bold text-xs transition flex items-center gap-1 cursor-pointer"
            >
              <span>자재수불부</span>
              <ExternalLink size={11} />
            </button>
          </div>
        </div>
      </header>

      {/* ── [섹션 2] 슬림 KPI 요약 스트립 4종 ── */}
      <section className="px-5 py-2.5 grid grid-cols-2 lg:grid-cols-4 gap-3 shrink-0">
        <div className="bg-white rounded-xl px-4 py-2.5 border border-slate-200 shadow-2xs flex items-center justify-between">
          <div>
            <div className="text-xs font-bold text-slate-500">총 입고 실적</div>
            <div className="text-xl font-black text-slate-900 font-mono mt-0.5">
              {stats.totalHeaders}<span className="text-xs font-bold text-slate-500 ml-0.5">전표</span>
              <span className="text-slate-300 mx-1.5">/</span>
              {stats.totalDetails}<span className="text-xs font-bold text-slate-500 ml-0.5">품목</span>
            </div>
          </div>
          <div className="w-9 h-9 rounded-lg bg-blue-50 border border-blue-100 flex items-center justify-center text-blue-600 shrink-0">
            <Truck size={18} />
          </div>
        </div>

        <div className="bg-white rounded-xl px-4 py-2.5 border border-slate-200 shadow-2xs flex items-center justify-between">
          <div>
            <div className="text-xs font-bold text-slate-500">총 입고 공급가액</div>
            <div className="text-xl font-black text-indigo-800 font-mono mt-0.5">
              ₩{stats.totalAmount.toLocaleString()}
            </div>
          </div>
          <div className="w-9 h-9 rounded-lg bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-700 font-black text-base font-mono shrink-0">
            ₩
          </div>
        </div>

        <div className="bg-white rounded-xl px-4 py-2.5 border border-slate-200 shadow-2xs flex items-center justify-between">
          <div>
            <div className="text-xs font-bold text-slate-500">결품 · 분할입고</div>
            <div className="text-xl font-black font-mono mt-0.5 flex items-center gap-2">
              <span className={stats.shortageCount > 0 ? 'text-rose-600' : 'text-emerald-700'}>
                {stats.shortageCount}<span className="text-xs font-bold text-slate-500 ml-0.5">건</span>
              </span>
              {stats.shortageCount > 0 && (
                <span className="text-[11px] font-black px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-200">
                  주의
                </span>
              )}
            </div>
          </div>
          <div className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${
            stats.shortageCount > 0
              ? 'bg-rose-50 border-rose-200 text-rose-600'
              : 'bg-emerald-50 border-emerald-200 text-emerald-600'
          }`}>
            <AlertTriangle size={18} />
          </div>
        </div>

        <div className="bg-white rounded-xl px-4 py-2.5 border border-slate-200 shadow-2xs flex items-center justify-between">
          <div>
            <div className="text-xs font-bold text-slate-500">HACCP 콜드체인 합격률</div>
            <div className="text-xl font-black text-emerald-700 font-mono mt-0.5">
              {stats.haccpPassRate}%
            </div>
          </div>
          <div className="w-9 h-9 rounded-lg bg-emerald-50 border border-emerald-100 flex items-center justify-center text-emerald-600 shrink-0">
            <ShieldCheck size={18} />
          </div>
        </div>
      </section>

      {/* ── [섹션 3] 슬림 통합 검색·필터 컨트롤 바 ── */}
      <section className="px-5 pb-2.5 shrink-0">
        <div className="bg-white rounded-xl px-3.5 py-2.5 border border-slate-200 shadow-2xs flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            {/* 프리셋 버튼 */}
            <div className="flex items-center gap-0.5 bg-slate-100 p-1 rounded-lg">
              {[
                { key: 'today', label: '오늘' },
                { key: 'yesterday', label: '어제' },
                { key: '7days', label: '7일' },
                { key: 'month', label: '이번달' },
                { key: 'all', label: '전체' },
              ].map((p) => (
                <button
                  key={p.key}
                  type="button"
                  onClick={() => setDatePreset(p.key as any)}
                  className="px-2.5 py-1 rounded-md text-xs font-bold text-slate-700 hover:bg-white hover:text-slate-950 transition cursor-pointer"
                >
                  {p.label}
                </button>
              ))}
            </div>

            {/* Date Pickers */}
            <div className="flex items-center gap-1">
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="h-8.5 px-2.5 rounded-lg border border-slate-300 bg-white text-slate-900 font-mono text-xs font-bold focus:ring-2 focus:ring-blue-500 focus:outline-none"
              />
              <span className="text-slate-400 font-bold">~</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="h-8.5 px-2.5 rounded-lg border border-slate-300 bg-white text-slate-900 font-mono text-xs font-bold focus:ring-2 focus:ring-blue-500 focus:outline-none"
              />
            </div>

            {/* 매입처 드롭다운 */}
            <select
              value={supplierFilter}
              onChange={(e) => setSupplierFilter(e.target.value)}
              className="h-8.5 px-2.5 rounded-lg border border-slate-300 bg-white text-slate-900 text-xs font-bold focus:ring-2 focus:ring-blue-500 focus:outline-none max-w-[165px]"
            >
              <option value="ALL">전체 매입처 ({distinctSuppliers.length})</option>
              {distinctSuppliers.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>

            {/* 상태 필터 탭 (입고 확정 이력 전용 — 입고 예정 탭에서 클릭 시 이력 탭으로 자동 전환) */}
            <div className="flex items-center gap-0.5 bg-slate-100 p-1 rounded-lg">
              {(['전체', '입고완료', '부분입고', '취소'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => {
                    setStatusFilter(st);
                    if (viewMode !== 'history') setViewMode('history');
                  }}
                  title={
                    viewMode === 'expected'
                      ? '클릭하면 [입고 확정 이력] 탭으로 전환해 해당 상태만 조회합니다'
                      : `${st} 상태만 보기`
                  }
                  className={`px-2.5 py-1 rounded-md text-xs font-bold transition cursor-pointer ${
                    viewMode === 'history' && statusFilter === st
                      ? 'bg-blue-600 text-white shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
            {viewMode === 'expected' && (
              <span className="text-[11px] text-slate-400 font-medium hidden sm:inline">
                (상태 버튼은 확정 이력용)
              </span>
            )}
          </div>

          {/* 우측: 실시간 통합 키워드 검색 */}
          <div className="relative min-w-[240px] flex-1 max-w-xs">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input
              type="text"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="품명, 코드, 입고번호, LOT, 차량 검색..."
              className="h-8.5 w-full pl-9 pr-8 rounded-lg border border-slate-300 bg-white text-slate-900 text-xs font-medium placeholder-slate-400 focus:ring-2 focus:ring-blue-500 focus:outline-none"
            />
            {keyword && (
              <button
                type="button"
                onClick={() => setKeyword('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X size={14} />
              </button>
            )}
          </div>
        </div>
      </section>

      {/* ── [섹션 4] 고해상도 메인 입고현황/수정 데이터 그리드 (넉넉한 최소 높이 보장) ── */}
      <main className="flex-1 px-5 pb-4 min-h-[480px] flex flex-col">
        {showLargeTableModal && (
          <div
            className="fixed inset-0 z-[190] bg-slate-900/50 backdrop-blur-[1px]"
            onClick={() => setShowLargeTableModal(false)}
          />
        )}
        <div
          className={
            showLargeTableModal
              ? 'fixed inset-2 sm:inset-4 z-[200] bg-white rounded-2xl border border-slate-300 shadow-2xl flex flex-col overflow-hidden'
              : 'flex-1 bg-white rounded-2xl border border-slate-200 shadow-xs flex flex-col overflow-hidden'
          }
        >
          {showLargeTableModal && (
            <div className="px-5 py-3 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-3 flex-wrap">
                <h2 className="text-base font-black">
                  입고현황 및 단가수정 ({startDate} ~ {endDate})
                </h2>
                <div className="relative w-64">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                  <input
                    type="text"
                    value={keyword}
                    onChange={(e) => setKeyword(e.target.value)}
                    placeholder="품명, 코드, 입고번호, LOT 검색..."
                    className="w-full pl-9 pr-7 py-1.5 rounded-xl bg-slate-800 border border-slate-700 text-white text-sm placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  {keyword && (
                    <button
                      type="button"
                      onClick={() => setKeyword('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                    >
                      <X size={15} />
                    </button>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2">
                {stats.modifiedCount > 0 && (
                  <button
                    type="button"
                    onClick={handleBatchSave}
                    disabled={saving}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-[13.5px] font-black cursor-pointer disabled:opacity-50"
                  >
                    <Save className="w-4 h-4" />
                    <span>{saving ? '저장 중...' : `수정사항 ${stats.modifiedCount}건 저장`}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowLargeTableModal(false)}
                  className="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl bg-slate-700 hover:bg-slate-600 text-white text-[13px] font-bold cursor-pointer"
                >
                  <X className="w-4 h-4" />
                  <span>닫기 (ESC)</span>
                </button>
              </div>
            </div>
          )}

          {/* 뷰 모드 전환 바 (입고 확정 이력 vs 금일 입고예정) */}
          <div className="px-6 py-2.5 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
            <div className="inline-flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200">
              <button
                type="button"
                onClick={() => setViewMode('history')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-black transition cursor-pointer flex items-center gap-1.5 ${
                  viewMode === 'history'
                    ? 'bg-slate-900 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span>입고 확정 이력</span>
                <span className={`px-1.5 py-0.2 rounded-full text-[11px] font-mono ${
                  viewMode === 'history' ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-700'
                }`}>
                  {filteredRows.length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('expected')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-black transition cursor-pointer flex items-center gap-1.5 ${
                  viewMode === 'expected'
                    ? 'bg-blue-600 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Truck size={13} />
                <span>입고 예정 (발주 대기)</span>
                <span className={`px-1.5 py-0.2 rounded-full text-[11px] font-mono ${
                  viewMode === 'expected'
                    ? 'bg-white/20 text-white'
                    : todayExpectedCount > 0
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-slate-200 text-slate-700'
                }`}>
                  금일 {todayExpectedCount} · 내일 {tomorrowExpectedCount} · 모레 {dayAfterExpectedCount} · 전체 {pendingRows.length}
                </span>
              </button>
            </div>

            {viewMode === 'expected' && (
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex items-center bg-slate-100 p-0.5 rounded-lg border border-slate-200 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setExpectedTargetDate(todayStr);
                      setPendingDateFilter('date');
                    }}
                    className={`px-2.5 py-1 rounded-md font-bold cursor-pointer transition ${
                      pendingDateFilter === 'date' && expectedTargetDate === todayStr
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    금일 ({todayExpectedCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setExpectedTargetDate(tomorrowStr);
                      setPendingDateFilter('date');
                    }}
                    className={`px-2.5 py-1 rounded-md font-bold cursor-pointer transition ${
                      pendingDateFilter === 'date' && expectedTargetDate === tomorrowStr
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    내일 ({tomorrowExpectedCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setExpectedTargetDate(dayAfterStr);
                      setPendingDateFilter('date');
                    }}
                    className={`px-2.5 py-1 rounded-md font-bold cursor-pointer transition ${
                      pendingDateFilter === 'date' && expectedTargetDate === dayAfterStr
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    모레 ({dayAfterExpectedCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingDateFilter('all')}
                    className={`px-2.5 py-1 rounded-md font-bold cursor-pointer transition ${
                      pendingDateFilter === 'all' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    미입고 전체 ({pendingRows.length})
                  </button>
                </div>

                <label className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-white border border-slate-300 text-xs font-bold text-slate-700">
                  <span>입고예정일</span>
                  <input
                    type="date"
                    value={expectedTargetDate}
                    onChange={(e) => {
                      if (e.target.value) {
                        setExpectedTargetDate(e.target.value);
                        setPendingDateFilter('date');
                      }
                    }}
                    className="bg-transparent font-mono text-xs font-bold text-slate-900 focus:outline-none cursor-pointer"
                  />
                </label>

                <button
                  type="button"
                  onClick={() => openPipelineTab('pur-receiving-reg')}
                  className="px-3 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 text-xs font-black flex items-center gap-1 cursor-pointer"
                >
                  <span>입고등록(GSR) 처리</span>
                  <ExternalLink size={12} />
                </button>
              </div>
            )}
          </div>

          {viewMode === 'expected' ? (
            <>
              <div className="flex-1 overflow-auto">
                {loading ? (
                  <div className="flex flex-col items-center justify-center h-64 text-slate-500 gap-3">
                    <RefreshCw className="w-8 h-8 animate-spin text-blue-600" />
                    <span className="font-bold text-sm">입고 예정 발주 내역을 불러오는 중입니다...</span>
                  </div>
                ) : filteredPendingRows.length === 0 ? (
                  <div className="flex flex-col items-center justify-center h-64 text-slate-400 gap-2.5">
                    <Truck className="w-12 h-12 opacity-30" />
                    <span className="font-bold text-base text-slate-600">
                      {pendingDateFilter === 'date'
                        ? `${expectedTargetDate} 입고 예정인 미입고 발주 품목이 없습니다.`
                        : '현재 미입고 상태의 발주 품목이 없습니다.'}
                    </span>
                    {pendingDateFilter === 'date' && pendingRows.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setPendingDateFilter('all')}
                        className="mt-1 px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
                      >
                        미입고 전체 ({pendingRows.length}건) 보기
                      </button>
                    )}
                  </div>
                ) : (
                  <table className="w-full text-left border-collapse min-w-[1100px]">
                    <thead className="sticky top-0 z-10 bg-slate-100 border-b border-slate-300 text-[12px] font-black text-slate-700">
                      <tr>
                        <th className="py-2.5 px-3 text-center w-12">No</th>
                        <th className="py-2.5 px-3 text-center w-24">구분</th>
                        <th className="py-2.5 px-3 text-center w-28">입고예정일</th>
                        <th className="py-2.5 px-3 text-center w-36">발주번호 / 발주일</th>
                        <th className="py-2.5 px-3 w-36">매입처</th>
                        <th className="py-2.5 px-3 text-center w-20">창고</th>
                        <th className="py-2.5 px-3 min-w-[220px]">품명 / 품번</th>
                        <th className="py-2.5 px-3 text-right w-24">발주수량</th>
                        <th className="py-2.5 px-3 text-right w-28">입고예정 잔량</th>
                        <th className="py-2.5 px-3 text-right w-24">적용단가</th>
                        <th className="py-2.5 px-3 text-right w-28">예정금액</th>
                        <th className="py-2.5 px-2 text-center w-48">입고 처리 · 삭제</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 text-[13px]">
                      {filteredPendingRows.map((p, idx) => {
                        const isToday = p.expectedDeliveryDate === todayStr;
                        const isOverdue = Boolean(p.expectedDeliveryDate && p.expectedDeliveryDate < todayStr);
                        const boxEst = p.packUnit > 1 ? Math.round((p.remainQty / p.packUnit) * 10) / 10 : 0;
                        return (
                          <tr key={p.id} className="hover:bg-blue-50/40 transition-colors">
                            <td className="py-2 px-3 text-center font-mono text-xs text-slate-500">{idx + 1}</td>
                            <td className="py-2 px-3 text-center">
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-black border ${
                                  isToday
                                    ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                                    : isOverdue
                                    ? 'bg-rose-100 text-rose-800 border-rose-300'
                                    : 'bg-slate-100 text-slate-700 border-slate-300'
                                }`}
                              >
                                {isToday ? '금일입고' : isOverdue ? '입고지연' : '입고예정'}
                              </span>
                            </td>
                            <td className="py-2 px-2 text-center font-mono font-bold text-slate-900">
                              <div className="inline-flex flex-col items-center gap-0.5">
                                <input
                                  type="date"
                                  value={p.expectedDeliveryDate || ''}
                                  onChange={(e) => handlePendingDeliveryDateChange(p.purchaseOrderId, p.orderNo, e.target.value)}
                                  className="font-mono text-[11.5px] font-bold text-slate-900 bg-white hover:bg-emerald-50 border border-slate-300 hover:border-emerald-400 px-1 py-0.5 rounded cursor-pointer focus:outline-none focus:ring-2 focus:ring-emerald-400"
                                  title={`${p.orderNo} 입고예정일 즉시 변경`}
                                />
                                {p.orderCycle && (
                                  <span className="text-[10px] text-slate-500">({p.orderCycle})</span>
                                )}
                              </div>
                            </td>
                            <td className="py-2 px-3 text-center">
                              <div className="font-mono text-xs font-bold text-slate-800">{p.orderNo}</div>
                              <div className="font-mono text-[10.5px] text-slate-400">{p.orderDate}</div>
                            </td>
                            <td className="py-2 px-3 font-bold text-slate-800 truncate max-w-[160px]" title={p.partnerName}>
                              {p.partnerName}
                            </td>
                            <td className="py-2 px-3 text-center">
                              <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-xs font-bold text-slate-700">
                                {p.warehouse}
                              </span>
                            </td>
                            <td className="py-2 px-3">
                              <div className="flex items-center gap-1.5">
                                <span className="font-bold text-slate-900">{p.productName}</span>
                                <ProductLifecycleBadge
                                  status={p.productStatus}
                                  discontinuedDate={p.discontinuedDate}
                                  isUsed={p.isUsed}
                                  name={p.productName}
                                />
                              </div>
                              <div className="font-mono text-[11px] text-slate-400">{p.productCode}</div>
                            </td>
                            <td className="py-2 px-3 text-right font-mono text-slate-600">
                              {p.orderQty.toLocaleString()} {p.unit}
                            </td>
                            <td className="py-2 px-3 text-right">
                              <div className="font-mono font-black text-blue-700">
                                {p.remainQty.toLocaleString()} {p.unit}
                              </div>
                              {boxEst > 0 && (
                                <div className="text-[10.5px] text-slate-500">약 {boxEst}박스</div>
                              )}
                            </td>
                            <td className="py-2 px-3 text-right font-mono text-slate-700">
                              ₩{p.unitPrice.toLocaleString()}
                            </td>
                            <td className="py-2 px-3 text-right font-mono font-black text-indigo-700">
                              ₩{p.expectedAmt.toLocaleString()}
                            </td>
                            <td className="py-2 px-2 text-center">
                              <div className="inline-flex items-center justify-center gap-1">
                                <input
                                  type="number"
                                  min={0}
                                  step="any"
                                  value={pendingRecvQtys[p.id] !== undefined ? pendingRecvQtys[p.id] : p.remainQty}
                                  onChange={(e) => {
                                    const v = Number(e.target.value);
                                    setPendingRecvQtys((prev) => ({ ...prev, [p.id]: Number.isFinite(v) ? v : 0 }));
                                  }}
                                  disabled={pendingActionId === p.id}
                                  className="w-14 h-7 px-1.5 text-right font-mono text-xs font-bold border border-slate-300 rounded bg-white focus:outline-none focus:ring-2 focus:ring-emerald-400"
                                  title="실제 입고할 수량 수정 가능 (부분입고 지원)"
                                />
                                <button
                                  type="button"
                                  onClick={() => handleCompletePendingRow(p)}
                                  disabled={pendingActionId === p.id}
                                  className="h-7 px-2 rounded bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white text-[11px] font-black flex items-center gap-0.5 whitespace-nowrap cursor-pointer transition"
                                  title="입력한 수량으로 입고완료(또는 부분입고) 처리하고 재고·수불부에 반영"
                                >
                                  <CheckCircle2 size={12} />
                                  <span>{pendingActionId === p.id ? '처리중' : '입고완료'}</span>
                                </button>
                                {p.orderQty > p.remainQty ? (
                                  <button
                                    type="button"
                                    onClick={() => handleClosePartialRemainder(p)}
                                    disabled={pendingActionId === p.id}
                                    className="h-7 px-1.5 rounded border border-amber-300 bg-amber-50 hover:bg-amber-100 disabled:opacity-40 text-amber-900 text-[10.5px] font-black whitespace-nowrap cursor-pointer transition"
                                    title={`기존 입고분(${Math.round((p.orderQty - p.remainQty) * 100) / 100}${p.unit})과 재고는 유지하고, 발주량을 기입고량으로 줄여 잔량(${p.remainQty}${p.unit})을 종결`}
                                  >
                                    잔량종결
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => handleDeletePendingRow(p)}
                                    disabled={pendingActionId === p.id}
                                    className="h-7 w-7 rounded border border-rose-200 bg-rose-50 hover:bg-rose-100 disabled:opacity-40 text-rose-700 flex items-center justify-center cursor-pointer transition"
                                    title="이 미입고 발주 항목 삭제(취소)"
                                  >
                                    <Trash2 size={13} />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>

              <div className="px-6 py-3 bg-slate-100 border-t border-slate-200 flex flex-wrap items-center justify-between gap-4 font-bold text-xs text-slate-700">
                <div className="flex items-center gap-4">
                  <span>입고 예정 품목: <strong className="text-blue-700">{filteredPendingRows.length}</strong>건</span>
                  <span className="text-slate-300">|</span>
                  <span>총 예정금액 합계: <strong className="text-indigo-700 font-mono text-base font-black">₩{filteredPendingRows.reduce((s, r) => s + r.expectedAmt, 0).toLocaleString()}</strong></span>
                </div>
                <div className="text-slate-500 font-medium">
                  상단 <span className="text-indigo-700 font-bold">[A4 인쇄]</span>를 누르면 현장 검수용 입고예정 명세표를 출력할 수 있습니다.
                </div>
              </div>
            </>
          ) : (
            <>
          {/* 테이블 상단 정보 요약 행 */}
          <div className="px-5 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-[13px] font-bold text-slate-700 shrink-0">
            <div className="flex items-center gap-3">
              <label className="flex items-center gap-2 cursor-pointer font-black text-slate-900 text-[13px]">
                <input
                  type="checkbox"
                  checked={selectAll}
                  onChange={(e) => handleSelectAll(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                />
                <span>전체선택 ({stats.checkedCount}/{filteredRows.length})</span>
              </label>
              <span className="text-slate-300">|</span>
              <span>표시 항목: <strong className="text-slate-950 font-black">{filteredRows.length}</strong>개 품목</span>
              {stats.modifiedCount > 0 && (
                <span className="text-amber-800 bg-amber-100 px-2.5 py-0.5 rounded-full font-black text-xs border border-amber-300">
                  수정 중: {stats.modifiedCount}건 (저장 필요)
                </span>
              )}
            </div>

            <div className="flex items-center gap-3 text-slate-600 font-semibold text-xs">
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" /> 정상입고
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-amber-500" /> 부분입고/수정중
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-rose-500" /> 입고취소
              </span>
              {!showLargeTableModal && (
                <button
                  type="button"
                  onClick={() => setShowLargeTableModal(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 text-xs font-bold cursor-pointer transition whitespace-nowrap"
                  title="입고 품목 테이블만 전체화면 팝업으로 크게 봅니다."
                >
                  <Maximize2 className="w-3.5 h-3.5 text-slate-600" />
                  <span>크게 보기</span>
                </button>
              )}
            </div>
          </div>

          {/* 테이블 본체 (가로/세로 스크롤 여유롭게 지원) */}
          <div className="flex-1 min-h-[340px] overflow-auto">
            {loading ? (
              <div className="h-full flex flex-col items-center justify-center py-20 text-slate-400">
                <RefreshCw className="w-8 h-8 animate-spin text-blue-600 mb-3" />
                <p className="font-bold text-base text-slate-600">입고 내역 및 재고 데이터를 조회하고 있습니다...</p>
              </div>
            ) : filteredRows.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center py-24 text-slate-400">
                <div className="w-16 h-16 rounded-2xl bg-slate-100 flex items-center justify-center text-slate-400 mb-4 shadow-inner">
                  <Truck className="w-8 h-8 text-slate-400" />
                </div>
                <p className="font-black text-lg text-slate-700">등록된 실 입고 내역이 없습니다</p>
                <p className="text-xs text-slate-500 mt-1.5 max-w-md text-center leading-relaxed">
                  가상(샘플) 데이터가 모두 정리되었습니다. 실제 발주된 자재가 공장에 도착하면 
                  <strong> [입고등록(GSR)]</strong> 메뉴를 통해 검수 및 실재고 입고 처리를 진행하실 수 있습니다.
                </p>
                <div className="mt-5 flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => openPipelineTab('pur-receiving-reg')}
                    className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-xs cursor-pointer"
                  >
                    <span>입고등록(GSR) 바로가기</span>
                    <ExternalLink size={13} />
                  </button>
                  <button
                    type="button"
                    onClick={() => openPipelineTab('pur-mat-order-day')}
                    className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer"
                  >
                    <span>자재발주(요일별) 바로가기</span>
                    <ExternalLink size={13} />
                  </button>
                </div>
              </div>
            ) : (
              <table className="w-full min-w-[1480px] text-left border-collapse">
                {/* 고가독성 테이블 헤더 */}
                <thead className="bg-slate-100/95 backdrop-blur sticky top-0 z-10 border-b-2 border-slate-300 text-slate-800 text-xs font-black tracking-tight">
                  <tr>
                    <th className="py-3 px-2 text-center w-10">선택</th>
                    <th className="py-3 px-2 text-center w-20">상태</th>
                    <th className="py-3 px-2 text-center w-24">입고일자</th>
                    <th className="py-3 px-2 text-center w-32">입고번호</th>
                    <th className="py-3 px-2 text-left min-w-[115px]">매입처</th>
                    <th className="py-3 px-2 text-center w-16">구분</th>
                    <th className="py-3 px-3 text-left min-w-[260px]">원부재료 품명 / 규격</th>
                    <th className="py-3 px-2 text-right w-28">입고수량</th>
                    <th className="py-3 px-2 text-right w-32">구매단가</th>
                    <th className="py-3 px-2 text-right w-28">공급가액</th>
                    <th className="py-3 px-2 text-center w-16">차이</th>
                    <th className="py-3 px-2 text-center w-20">창고</th>
                    <th className="py-3 px-2 text-center w-32">유통기한</th>
                    <th className="py-3 px-2 text-center w-32">차량 / 온도</th>
                    <th className="py-3 px-2 text-center w-28">HACCP (표/외/청/종)</th>
                    <th className="py-3 px-2 text-center w-24">LOT</th>
                    <th className="py-3 px-2 text-left min-w-[110px]">비고</th>
                    <th className="py-3 px-2 text-center w-16">관리</th>
                  </tr>
                </thead>

                {/* 고가독성 테이블 바디 */}
                <tbody className="divide-y divide-slate-200 text-[13px]">
                  {filteredRows.map((row) => {
                    const isCancelled = row.status === '취소';
                    const isPartial = row.status === '부분입고' || row.diffQty < 0;

                    return (
                      <tr
                        key={row.id}
                        className={`transition-colors ${
                          row.isModified
                            ? 'bg-amber-50 border-l-4 border-l-amber-500 font-medium'
                            : isCancelled
                            ? 'bg-rose-50/60 text-slate-400 line-through'
                            : row.checked
                            ? 'bg-blue-50/70'
                            : 'hover:bg-slate-50/90'
                        }`}
                      >
                        {/* 1. 선택 체크박스 */}
                        <td className="py-2 px-0.5 text-center">
                          <input
                            type="checkbox"
                            checked={row.checked}
                            onChange={(e) => handleSelectRow(row.id, e.target.checked)}
                            className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                          />
                        </td>

                        {/* 2. 상태 배지 */}
                        <td className="py-2 px-0.5 text-center">
                          {isCancelled ? (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-black bg-rose-100 text-rose-800 border border-rose-300 whitespace-nowrap">
                              취소됨
                            </span>
                          ) : isPartial ? (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-black bg-amber-100 text-amber-900 border border-amber-300 whitespace-nowrap">
                              부분입고
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-300 whitespace-nowrap">
                              입고완료
                            </span>
                          )}
                        </td>

                        {/* 3. 입고일자 */}
                        <td className="py-2 px-1 text-center font-mono font-bold text-slate-900 text-[11px] whitespace-nowrap">
                          {row.receivingDate.slice(2)}<span className="text-[10px] font-semibold text-slate-500 font-sans">({getKoreanDayOfWeek(row.receivingDate)})</span>
                        </td>

                        {/* 4. 입고번호 */}
                        <td className="py-2 px-1 text-center" title={row.receivingNo}>
                          <span className="inline-block max-w-full truncate font-mono text-[10.5px] font-bold text-slate-700 bg-slate-100 px-1 py-0.5 rounded border border-slate-200">
                            {row.receivingNo}
                          </span>
                        </td>

                        {/* 5. 매입처(공급사) */}
                        <td className="py-2 px-1 text-left font-bold text-slate-900 text-[12px] truncate" title={row.partnerName}>
                          {row.partnerName}
                        </td>

                        {/* 6. 구분 배지 */}
                        <td className="py-2 px-0.5 text-center">
                          <span
                            className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-black whitespace-nowrap ${
                              row.category === '원재료'
                                ? 'bg-blue-50 text-blue-700 border border-blue-200'
                                : 'bg-purple-50 text-purple-700 border border-purple-200'
                            }`}
                          >
                            {row.category}
                          </span>
                        </td>

                        {/* 7. 품명 및 규격 */}
                        <td className="py-2.5 px-3 text-left" title={`${row.productName} (${row.productCode} · ${row.spec})`}>
                          <div className="font-bold text-slate-950 text-[13.5px] tracking-tight leading-snug flex items-center gap-1.5 flex-wrap">
                            <span>{row.productName}</span>
                            <ProductLifecycleBadge
                              status={row.productStatus}
                              discontinuedDate={row.discontinuedDate}
                              isUsed={row.isUsed}
                              name={row.productName}
                              refDate={row.receivingDate}
                            />
                          </div>
                          <div className="flex items-center gap-1.5 mt-0.5 text-xs text-slate-500 font-medium">
                            <span className="font-mono text-slate-600">{row.productCode}</span>
                            {row.spec && (
                              <>
                                <span>·</span>
                                <span>{row.spec}</span>
                              </>
                            )}
                          </div>
                        </td>

                        {/* 8. 입고수량 */}
                        <td className="py-2.5 px-2 text-right">
                          <div className="flex items-center justify-end gap-1">
                            <input
                              type="number"
                              disabled={isCancelled}
                              value={row.recvQty}
                              onChange={(e) => handleCellChange(row.id, 'recvQty', e.target.value)}
                              className="w-16 h-8 px-1.5 text-right font-black text-[13px] text-blue-800 bg-blue-50/70 hover:bg-blue-100/50 focus:bg-white border border-blue-400 focus:border-blue-600 rounded-lg focus:ring-1 focus:ring-blue-400 focus:outline-none transition"
                            />
                            <span className="text-xs font-bold text-slate-600 shrink-0">{row.unit}</span>
                          </div>
                        </td>

                        {/* 9. 구매단가 */}
                        <td className="py-2.5 px-2 text-right">
                          <div className="flex items-center justify-end gap-1">
                            <span className="text-xs font-bold text-slate-400">₩</span>
                            <input
                              type="number"
                              disabled={isCancelled}
                              value={row.buyPrice}
                              onChange={(e) => handleCellChange(row.id, 'buyPrice', e.target.value)}
                              className="w-20 h-8 px-1.5 text-right font-black text-[13px] text-slate-950 bg-slate-50 hover:bg-white focus:bg-white border border-slate-300 focus:border-blue-600 rounded-lg focus:ring-1 focus:ring-blue-400 focus:outline-none transition"
                            />
                          </div>
                          <div className="mt-0.5 text-[11px] font-semibold text-slate-500 whitespace-nowrap" title={`입수 ${row.packUnit} · 봉 ₩${row.bagPrice.toLocaleString()} · 박스 ₩${row.boxPrice.toLocaleString()}`}>
                            입수{row.packUnit} · ₩{row.bagPrice.toLocaleString()}
                          </div>
                        </td>

                        {/* 10. 입고공급가액 */}
                        <td className="py-2.5 px-2 text-right font-mono font-black text-indigo-900 text-[13px] whitespace-nowrap" title={`₩${row.recvAmt.toLocaleString()}`}>
                          ₩{row.recvAmt.toLocaleString()}
                        </td>

                        {/* 11. 수량차이 */}
                        <td className="py-2 px-0.5 text-center">
                          {row.diffQty < 0 ? (
                            <span className="inline-flex items-center px-1 py-0.5 rounded text-[10px] font-black bg-rose-100 text-rose-800 border border-rose-300 whitespace-nowrap">
                              {row.diffQty}
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-1 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-600 whitespace-nowrap">
                              정상
                            </span>
                          )}
                        </td>

                        {/* 12. 입고창고 (드롭다운) */}
                        <td className="py-2.5 px-1.5 text-center">
                          <select
                            disabled={isCancelled}
                            value={row.warehouse}
                            onChange={(e) => handleCellChange(row.id, 'warehouse', e.target.value)}
                            className="h-8 w-full px-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-800 focus:ring-1 focus:ring-blue-500 focus:outline-none"
                          >
                            <option value="상온">상온</option>
                            <option value="냉장1">냉장1</option>
                            <option value="냉장2">냉장2</option>
                            <option value="냉동">냉동</option>
                            <option value="부자재">부자재</option>
                          </select>
                        </td>

                        {/* 13. 유통기한 (데이트 피커) */}
                        <td className="py-2.5 px-1.5 text-center">
                          <input
                            type="date"
                            disabled={isCancelled}
                            value={row.expiryDate}
                            onChange={(e) => handleCellChange(row.id, 'expiryDate', e.target.value)}
                            className="h-8 w-full px-1.5 rounded-lg border border-slate-300 bg-white text-xs font-mono font-bold text-slate-800 focus:ring-1 focus:ring-blue-500 focus:outline-none"
                          />
                        </td>

                        {/* 14. 차량번호 / 차량온도 */}
                        <td className="py-2.5 px-1.5 text-center">
                          <div className="flex items-center justify-center gap-1">
                            <input
                              type="text"
                              disabled={isCancelled}
                              value={row.carNo}
                              onChange={(e) => handleCellChange(row.id, 'carNo', e.target.value)}
                              placeholder="차량"
                              className="h-8 w-16 px-1.5 rounded-lg border border-slate-300 text-xs font-bold text-slate-800 bg-white focus:ring-1 focus:ring-blue-500 focus:outline-none"
                            />
                            <input
                              type="text"
                              disabled={isCancelled}
                              value={row.carTemp}
                              onChange={(e) => handleCellChange(row.id, 'carTemp', e.target.value)}
                              placeholder="온도"
                              className="h-8 w-12 px-1 rounded-lg border border-slate-300 text-xs font-mono font-bold text-slate-800 bg-white text-center focus:ring-1 focus:ring-blue-500 focus:outline-none"
                            />
                          </div>
                        </td>

                        {/* 15. HACCP 4대 검수 토글 (표시 / 외관 / 청결 / 종합) */}
                        <td className="py-2.5 px-1.5 text-center">
                          <div className="flex items-center justify-center gap-1">
                            {/* 표시 */}
                            <button
                              type="button"
                              title="라벨/표시상태 (클릭 시 토글)"
                              onClick={() => handleCellChange(row.id, 'markStatus', row.markStatus === 'O' ? 'X' : 'O')}
                              className={`w-6 h-7 rounded text-xs font-black border transition cursor-pointer flex items-center justify-center ${
                                row.markStatus === 'O'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-300 hover:bg-emerald-100'
                                  : 'bg-rose-50 text-rose-700 border-rose-300 hover:bg-rose-100'
                              }`}
                            >
                              {row.markStatus}
                            </button>

                            {/* 외관 */}
                            <button
                              type="button"
                              title="포장/외관파손 (클릭 시 토글)"
                              onClick={() => handleCellChange(row.id, 'lookStatus', row.lookStatus === 'O' ? 'X' : 'O')}
                              className={`w-6 h-7 rounded text-xs font-black border transition cursor-pointer flex items-center justify-center ${
                                row.lookStatus === 'O'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-300 hover:bg-emerald-100'
                                  : 'bg-rose-50 text-rose-700 border-rose-300 hover:bg-rose-100'
                              }`}
                            >
                              {row.lookStatus}
                            </button>

                            {/* 청결 */}
                            <button
                              type="button"
                              title="차량적재함 청결 (클릭 시 토글)"
                              onClick={() => handleCellChange(row.id, 'carClean', row.carClean === 'O' ? 'X' : 'O')}
                              className={`w-6 h-7 rounded text-xs font-black border transition cursor-pointer flex items-center justify-center ${
                                row.carClean === 'O'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-300 hover:bg-emerald-100'
                                  : 'bg-rose-50 text-rose-700 border-rose-300 hover:bg-rose-100'
                              }`}
                            >
                              {row.carClean}
                            </button>

                            {/* 종합판정 */}
                            <button
                              type="button"
                              title="HACCP 종합판정 (클릭 시 토글)"
                              onClick={() => handleCellChange(row.id, 'totalJudge', row.totalJudge === 'O' ? 'X' : 'O')}
                              className={`w-6 h-7 rounded text-xs font-black border transition cursor-pointer flex items-center justify-center ${
                                row.totalJudge === 'O'
                                  ? 'bg-emerald-600 text-white border-emerald-700'
                                  : 'bg-rose-600 text-white border-rose-700'
                              }`}
                            >
                              {row.totalJudge}
                            </button>
                          </div>
                        </td>

                        {/* 16. LOT 번호 */}
                        <td className="py-2.5 px-1.5 text-center">
                          <input
                            type="text"
                            disabled={isCancelled}
                            value={row.lotNo}
                            onChange={(e) => handleCellChange(row.id, 'lotNo', e.target.value)}
                            className="h-8 w-full px-1.5 rounded-lg border border-slate-300 text-xs font-mono font-bold text-slate-800 bg-white focus:ring-1 focus:ring-blue-500 focus:outline-none"
                          />
                        </td>

                        {/* 17. 비고 */}
                        <td className="py-2.5 px-1.5 text-left">
                          <input
                            type="text"
                            disabled={isCancelled}
                            value={row.remark}
                            onChange={(e) => handleCellChange(row.id, 'remark', e.target.value)}
                            placeholder="메모..."
                            className="h-8 w-full px-2 rounded-lg border border-slate-300 text-xs font-medium text-slate-800 bg-white focus:ring-1 focus:ring-blue-500 focus:outline-none"
                          />
                        </td>

                        {/* 18. 우측 개별 관리 버튼 */}
                        <td className="py-2 px-0.5 text-center">
                          <div className="flex items-center justify-center gap-0.5">
                            {row.isModified ? (
                              <>
                                <button
                                  type="button"
                                  title="변경사항 즉시 저장"
                                  onClick={() => handleSingleSave(row)}
                                  disabled={saving}
                                  className="p-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs cursor-pointer transition"
                                >
                                  <Save size={14} />
                                </button>
                                <button
                                  type="button"
                                  title="원래대로 취소"
                                  onClick={() => handleRevertRow(row.id)}
                                  className="p-1 rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-700 shadow-xs cursor-pointer transition"
                                >
                                  <Undo2 size={14} />
                                </button>
                              </>
                            ) : (
                              <>
                                {!isCancelled && (
                                  <button
                                    type="button"
                                    title="이 품목 입고 취소 (롤백 후 취소 상태로 유지)"
                                    onClick={async () => {
                                      if (confirm(`[${row.productName}] 품목의 입고를 취소하고 재고를 차감하시겠습니까?`)) {
                                        setSaving(true);
                                        try {
                                          const res = await fetch('/api/purchase/receiving', {
                                            method: 'DELETE',
                                            headers: { 'Content-Type': 'application/json' },
                                            body: JSON.stringify({ detailIds: [row.id], cancelReason: '개별 품목 취소' }),
                                          });
                                          const json = await res.json();
                                          if (json.success) {
                                            alert('취소되었습니다.');
                                            loadReceivingData();
                                          } else {
                                            alert('취소 실패: ' + json.error);
                                          }
                                        } finally {
                                          setSaving(false);
                                        }
                                      }
                                    }}
                                    disabled={saving}
                                    className="p-1.5 rounded-lg border border-amber-200 text-amber-700 hover:bg-amber-50 transition cursor-pointer"
                                  >
                                    <X size={15} />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  title={
                                    isCancelled
                                      ? '취소된 행 완전히 삭제'
                                      : '재고·발주 잔량 롤백 후 완전히 삭제'
                                  }
                                  onClick={async () => {
                                    const msg = isCancelled
                                      ? `[${row.productName}] 취소된 입고 내역을 목록과 DB에서 완전히 삭제하시겠습니까?`
                                      : `[${row.productName}] 품목의 재고를 차감하고 발주 잔량을 복원한 뒤 목록과 DB에서 완전히 삭제하시겠습니까?`;
                                    if (confirm(msg)) {
                                      setSaving(true);
                                      try {
                                        const res = await fetch('/api/purchase/receiving', {
                                          method: 'DELETE',
                                          headers: { 'Content-Type': 'application/json' },
                                          body: JSON.stringify({
                                            detailIds: [row.id],
                                            hardDelete: true,
                                            cancelReason: '개별 품목 완전삭제',
                                          }),
                                        });
                                        const json = await res.json();
                                        if (json.success) {
                                          alert('완전 삭제되었습니다.');
                                          loadReceivingData();
                                        } else {
                                          alert('삭제 실패: ' + json.error);
                                        }
                                      } finally {
                                        setSaving(false);
                                      }
                                    }
                                  }}
                                  disabled={saving}
                                  className="p-1.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 transition cursor-pointer"
                                >
                                  <Trash2 size={15} />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>

          {/* ── 테이블 하단 요약 합계 바 ── */}
          <div className="px-6 py-3.5 bg-slate-100 border-t border-slate-200 flex flex-wrap items-center justify-between gap-4 font-bold text-xs text-slate-700">
            <div className="flex items-center gap-4">
              <span>선택 품목: <strong className="text-blue-700">{stats.checkedCount}</strong>개</span>
              <span className="text-slate-300">|</span>
              <span>총 입고수량 합계: <strong className="text-slate-900 font-mono text-sm">{filteredRows.reduce((acc, r) => acc + r.recvQty, 0).toLocaleString()}</strong></span>
              <span className="text-slate-300">|</span>
              <span>총 공급가액 합계: <strong className="text-indigo-700 font-mono text-base font-black">₩{stats.totalAmount.toLocaleString()}</strong></span>
            </div>

            <div className="text-slate-500 font-medium">
              💡 실시간 수정 후 상단의 <span className="text-emerald-700 font-bold">[변경사항 일괄저장]</span>을 누르면 창고 실재고와 수불부에 즉시 원자적 반영됩니다.
            </div>
          </div>
            </>
          )}
        </div>
      </main>

      {/* ── 입고 파일 업로드 검증 및 확정 모달 ── */}
      <ReceivingUploadModal
        isOpen={uploadModalOpen}
        file={selectedUploadFile}
        onClose={() => setUploadModalOpen(false)}
        onSuccess={(msg) => {
          if (msg) alert(msg);
          loadReceivingData();
        }}
      />
    </div>
  );
};

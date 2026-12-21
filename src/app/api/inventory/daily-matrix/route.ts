import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { requireSession } from '@/lib/apiAuth';
import { kstToday } from '@/lib/kst';
import { isTerminalProductStatus } from '@/lib/gfs/productStatus';
import { isBagUnitLabel, normalizePackUnit } from '@/lib/gfs/pricing';
import { buildDailyMatrixXlsxBuffer } from '@/lib/gfs/dailyMatrixXlsx';

export const dynamic = 'force-dynamic';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const WH_ORDER: Record<string, number> = {
  냉장1: 0,
  냉장2: 1,
  냉동: 2,
  상온: 3,
  부자재: 4,
};

function enumerateDates(startDate: string, endDate: string, maxDays = 62): string[] {
  const out: string[] = [];
  const startMs = new Date(`${startDate}T00:00:00Z`).getTime();
  const endMs = new Date(`${endDate}T00:00:00Z`).getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs > endMs) return out;
  const totalDays = Math.min(maxDays, Math.floor((endMs - startMs) / 86400000) + 1);
  for (let i = 0; i < totalDays; i++) {
    out.push(new Date(startMs + i * 86400000).toISOString().slice(0, 10));
  }
  return out;
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

/**
 * GET /api/inventory/daily-matrix?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD&warehouse=전체
 * 원·부자재 수불 관리대장 (날짜별 가로 매트릭스: 입고 · 재고 · 발주)
 */
export async function GET(req: NextRequest) {
  const auth = await requireSession();
  if (auth.error) return auth.error;

  try {
    const { searchParams } = new URL(req.url);
    const today = kstToday();
    const rawEnd = searchParams.get('endDate') || today;
    const endDate = DATE_RE.test(rawEnd) ? rawEnd : today;
    const defaultStart = `${endDate.slice(0, 7)}-01`;
    const rawStart = searchParams.get('startDate') || defaultStart;
    const startDate = DATE_RE.test(rawStart) ? rawStart : defaultStart;
    const whFilter = (searchParams.get('warehouse') || '전체').trim();
    const format = searchParams.get('format') === 'xlsx' ? 'xlsx' : 'json';
    const stockUnit: 'box' | 'bag' = searchParams.get('stockUnit') === 'bag' ? 'bag' : 'box';
    const onlyActive = searchParams.get('onlyActive') !== '0';
    const kw = (searchParams.get('keyword') || '').trim().toLowerCase();

    const dates = enumerateDates(startDate, endDate, 62);
    if (dates.length === 0) {
    return NextResponse.json(
        { success: false, error: '올바른 조회 기간(startDate <= endDate)을 지정해 주세요.' },
        { status: 400 },
      );
    }

    const [products, rcvDetails, snapshots, poDetails] = await Promise.all([
      prisma.product.findMany({
        where: {
          category: { notIn: ['완성품', '반제품'] },
        },
        select: {
          id: true,
          productCode: true,
          name: true,
          spec: true,
          unit: true,
          warehouse: true,
          boxQty: true,
          status: true,
          isUsed: true,
          partner: { select: { name: true } },
        },
      }),
      prisma.receivingDetail.findMany({
        where: {
          receivedQty: { gt: 0 },
          receiving: {
            receivingDate: { gte: startDate, lte: endDate },
            status: { not: '취소' },
          },
        },
        select: {
          productId: true,
          productCode: true,
          receivedQty: true,
          unit: true,
          boxQty: true,
          receiving: { select: { receivingDate: true } },
        },
      }),
      prisma.inventorySnapshot.findMany({
        where: {
          snapshotDate: { gte: startDate, lte: endDate },
        },
        select: {
          snapshotDate: true,
          productId: true,
          productCode: true,
          currentQty: true,
          packUnit: true,
          warehouse: true,
        },
      }),
      prisma.purchaseOrderDetail.findMany({
        where: {
          orderQty: { gt: 0 },
          purchaseOrder: {
            orderDate: { gte: startDate, lte: endDate },
            status: { notIn: ['발주취소', '취소'] },
          },
        },
        select: {
          productId: true,
          productCode: true,
          orderQty: true,
          unit: true,
          purchaseOrder: { select: { orderDate: true } },
        },
      }),
    ]);

    const prodById = new Map<number, (typeof products)[number]>();
    const prodByCode = new Map<string, (typeof products)[number]>();
    for (const p of products) {
      prodById.set(p.id, p);
      if (p.productCode) {
        const prev = prodByCode.get(p.productCode);
        if (!prev || (!prev.isUsed && p.isUsed)) prodByCode.set(p.productCode, p);
      }
    }

    type DayCell = { inBox: number; stockBag: number | null; stockBox: number | null; orderBox: number };
    const dayMapByProd = new Map<number, Map<string, DayCell>>();
    const touchedProdIds = new Set<number>();

    const getCell = (pid: number, dt: string): DayCell => {
      let dm = dayMapByProd.get(pid);
      if (!dm) {
        dm = new Map();
        dayMapByProd.set(pid, dm);
      }
      let cell = dm.get(dt);
      if (!cell) {
        cell = { inBox: 0, stockBag: null, stockBox: null, orderBox: 0 };
        dm.set(dt, cell);
      }
      return cell;
    };

    // 1) 입고 집계 (box 기준)
    for (const r of rcvDetails) {
      const prod =
        (r.productId ? prodById.get(r.productId) : undefined) ||
        (r.productCode ? prodByCode.get(r.productCode) : undefined);
      if (!prod) continue;
      const dt = r.receiving?.receivingDate || '';
      if (!dt) continue;
      const pack = normalizePackUnit(prod.boxQty || r.boxQty);
      const qty = Number(r.receivedQty || 0);
      const boxVal = isBagUnitLabel(r.unit) ? qty / pack : qty;
      const cell = getCell(prod.id, dt);
      cell.inBox = round1(cell.inBox + boxVal);
      touchedProdIds.add(prod.id);
    }

    // 2) 일일 재고조사 스냅샷 집계 (봉 & box 동시)
    for (const s of snapshots) {
      const prod =
        (s.productId ? prodById.get(s.productId) : undefined) ||
        (s.productCode ? prodByCode.get(s.productCode) : undefined);
      if (!prod) continue;
      const dt = s.snapshotDate || '';
      if (!dt) continue;
      const pack = normalizePackUnit(prod.boxQty || s.packUnit);
      const bags = Number(s.currentQty || 0);
      const cell = getCell(prod.id, dt);
      cell.stockBag = round1((cell.stockBag ?? 0) + bags);
      cell.stockBox = round1((cell.stockBag ?? 0) / pack);
      touchedProdIds.add(prod.id);
    }

    // 3) 발주 집계 (box 기준)
    for (const o of poDetails) {
      const prod =
        (o.productId ? prodById.get(o.productId) : undefined) ||
        (o.productCode ? prodByCode.get(o.productCode) : undefined);
      if (!prod) continue;
      const dt = o.purchaseOrder?.orderDate || '';
      if (!dt) continue;
      const pack = normalizePackUnit(prod.boxQty);
      const qty = Number(o.orderQty || 0);
      const boxVal = isBagUnitLabel(o.unit) ? qty / pack : qty;
      const cell = getCell(prod.id, dt);
      cell.orderBox = round1(cell.orderBox + boxVal);
      touchedProdIds.add(prod.id);
    }

    // 대상 품목 구성: 활성 품목 또는 조회 기간에 입/재고/발주 이력이 존재하는 품목
    const rows: any[] = [];
    for (const p of products) {
      const wh = (p.warehouse || '').trim() || '기타';
      if (whFilter !== '전체' && wh !== whFilter) continue;
      const isActive = p.isUsed && !isTerminalProductStatus(p.status);
      const hasActivity = touchedProdIds.has(p.id);
      if (!isActive && !hasActivity) continue;

      const dm = dayMapByProd.get(p.id);
      let totalIn = 0;
      let totalOrder = 0;
      let latestStockBag: number | null = null;
      let latestStockBox: number | null = null;
      let hasMovement = false;
      const days: Record<string, DayCell> = {};

      for (const dt of dates) {
        const cell = dm?.get(dt);
        if (cell) {
          days[dt] = cell;
          totalIn += cell.inBox;
          totalOrder += cell.orderBox;
          if (cell.inBox > 0 || cell.orderBox > 0 || (cell.stockBag !== null && cell.stockBag > 0)) {
            hasMovement = true;
          }
          if (cell.stockBag !== null) {
            latestStockBag = cell.stockBag;
            latestStockBox = cell.stockBox;
          }
        }
      }

      rows.push({
        id: p.id,
        productCode: p.productCode,
        name: p.name,
        spec: p.spec || '',
        unit: p.unit || '봉',
        warehouse: wh,
        supplier: p.partner?.name || '',
        boxQty: normalizePackUnit(p.boxQty),
        totalIn: round1(totalIn),
        totalOrder: round1(totalOrder),
        latestStockBag,
        latestStockBox,
        hasMovement,
        days,
      });
    }

    rows.sort((a, b) => {
      const wa = WH_ORDER[a.warehouse] ?? 99;
      const wb = WH_ORDER[b.warehouse] ?? 99;
      if (wa !== wb) return wa - wb;
      if (a.supplier !== b.supplier) return a.supplier.localeCompare(b.supplier, 'ko');
      return a.name.localeCompare(b.name, 'ko');
    });

    const summary = {
      itemCount: rows.length,
      activeItemCount: rows.filter((r) => r.hasMovement).length,
      totalInBoxes: round1(rows.reduce((s, r) => s + r.totalIn, 0)),
      totalOrderBoxes: round1(rows.reduce((s, r) => s + r.totalOrder, 0)),
      snapshotDateCount: dates.filter((dt) => snapshots.some((s) => s.snapshotDate === dt)).length,
    };

    if (format === 'xlsx') {
      const exportRows = rows.filter((r) => {
        if (onlyActive && !r.hasMovement) return false;
        if (kw && !r.name.toLowerCase().includes(kw) && !r.supplier.toLowerCase().includes(kw)) {
          return false;
        }
        return true;
      });
      const xlsxBuf = buildDailyMatrixXlsxBuffer({
        startDate,
        endDate,
        dates,
        rows: exportRows,
        stockUnit,
      });
      const filename = `원부자재_수불관리대장_${startDate}_${endDate}.xlsx`;
      const encoded = encodeURIComponent(filename);
      return new NextResponse(new Uint8Array(xlsxBuf), {
        status: 200,
        headers: {
          'Content-Type':
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename="daily_material_ledger_${startDate}_${endDate}.xlsx"; filename*=UTF-8''${encoded}`,
          'Cache-Control': 'no-store',
        },
      });
    }

    return NextResponse.json(
      {
        success: true,
        data: {
          startDate,
          endDate,
          dates,
          rows,
          summary,
        },
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err: any) {
    console.error('[GET /api/inventory/daily-matrix] error:', err);
    return NextResponse.json(
      { success: false, error: err?.message || '원·부자재 수불 관리대장 조회 실패' },
      { status: 500 },
    );
  }
}

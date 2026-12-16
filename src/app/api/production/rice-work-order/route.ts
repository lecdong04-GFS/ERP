import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { requireSession } from '@/lib/apiAuth';
import { kstToday } from '@/lib/kst';
import { isDummyBomDetail, menuKey } from '@/lib/gfs/bomMatch';
import {
  generateRiceWorkOrder,
  normalizeBaseProductName,
  type BomMaterialInput,
  type RawOrderInput,
} from '@/lib/production/riceScheduleEngine';

async function loadBomByNormName(): Promise<Map<string, BomMaterialInput[]>> {
  const headers = await prisma.bomHeader.findMany({
    where: { isUsed: true },
    include: {
      parentProduct: { select: { id: true, name: true } },
      details: {
        include: {
          childProduct: { select: { id: true, name: true, unit: true, warehouse: true } },
        },
        orderBy: { sortOrder: 'asc' },
      },
    },
  });

  const headerByParentId = new Map<number, (typeof headers)[number]>();
  for (const h of headers) {
    if (h.parentProductId && !headerByParentId.has(h.parentProductId)) {
      headerByParentId.set(h.parentProductId, h);
    }
  }

  const expandDetails = (
    details: (typeof headers)[number]['details'],
    parentFactor: number,
    visited: Set<number>
  ): BomMaterialInput[] => {
    const out: BomMaterialInput[] = [];
    for (const d of details) {
      if (!d.childProduct?.name) continue;
      if (isDummyBomDetail(d.unit, d.unitQty)) continue;
      const yf = 100 / Math.max(1, Number(d.yieldRate) || 100);
      const subHeader = d.childProductId ? headerByParentId.get(d.childProductId) : undefined;
      if (subHeader && !visited.has(d.childProductId) && subHeader.details.length > 0) {
        const nextVisited = new Set(visited);
        nextVisited.add(d.childProductId);
        // 반제품 1단위당 하위 원물 전개 (unitQty * yieldFactor 누적)
        const childFactor = parentFactor * (Number(d.unitQty) || 1) * yf;
        out.push(...expandDetails(subHeader.details, childFactor, nextVisited));
      } else {
        out.push({
          materialName: d.childProduct.name,
          unitQty: (Number(d.unitQty) || 0) * parentFactor,
          unit: d.unit || d.childProduct.unit || 'g',
          yieldRate: Number(d.yieldRate) || 100,
          warehouse: d.childProduct.warehouse || '',
          nextProcess: d.nextProcess || '',
        });
      }
    }
    return out;
  };

  const map = new Map<string, BomMaterialInput[]>();
  for (const h of headers) {
    const rawParentName = h.parentProduct?.name || '';
    const parentNorm = normalizeBaseProductName(rawParentName).replace(/\s+/g, '');
    const mk = menuKey(rawParentName);
    if (!parentNorm && !mk) continue;
    const mats = expandDetails(h.details, 1, new Set([h.parentProductId]));
    for (const k of [parentNorm, mk]) {
      if (!k) continue;
      if (!map.has(k) || mats.length > (map.get(k)?.length || 0)) {
        map.set(k, mats);
      }
    }
  }
  return map;
}

function prevCalendarDate(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((ymd || '').trim());
  if (!m) return '';
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) - 1));
  return dt.toISOString().slice(0, 10);
}

async function loadSalesOrdersForDate(
  orderDate: string,
  onlyShift?: '1편' | '2편'
): Promise<RawOrderInput[]> {
  if (!orderDate) return [];
  const orders = await prisma.salesOrder.findMany({
    where: { orderDate, status: { not: '취소' } },
    include: {
      details: {
        include: {
          product: { select: { name: true } },
        },
      },
    },
  });

  const rows: RawOrderInput[] = [];
  for (const so of orders) {
    for (const d of so.details) {
      const name = d.product?.name || '';
      if (!name) continue;
      if ((!onlyShift || onlyShift === '2편') && (d.orderQty2 || 0) > 0) {
        rows.push({ productName: name, shiftType: '2편', eaQty: d.orderQty2 });
      }
      if ((!onlyShift || onlyShift === '1편') && (d.orderQty1 || 0) > 0) {
        rows.push({ productName: name, shiftType: '1편', eaQty: d.orderQty1 });
      }
      if ((d.orderQty2 || 0) === 0 && (d.orderQty1 || 0) === 0 && (d.totalQty || 0) > 0) {
        const inferred: '1편' | '2편' = so.shift === '1편' ? '1편' : '2편';
        if (!onlyShift || onlyShift === inferred) {
          rows.push({
            productName: name,
            shiftType: inferred,
            eaQty: d.totalQty,
          });
        }
      }
    }
  }
  return rows;
}

async function loadProductionDayOrders(workDate: string): Promise<RawOrderInput[]> {
  const prevDate = prevCalendarDate(workDate);
  const [prevShift2, currShift1] = await Promise.all([
    prevDate ? loadSalesOrdersForDate(prevDate, '2편') : Promise.resolve([]),
    loadSalesOrdersForDate(workDate, '1편'),
  ]);
  if (prevShift2.length > 0 || currShift1.length > 0) {
    if (prevShift2.length === 0 && currShift1.length > 0) {
      const currShift2 = await loadSalesOrdersForDate(workDate, '2편');
      return [...currShift2, ...currShift1];
    }
    return [...prevShift2, ...currShift1];
  }
  return [];
}

async function findBaselineOrderDate(workDate: string): Promise<string> {
  const latest = await prisma.salesOrder.findFirst({
    where: { orderDate: { lt: workDate }, status: { not: '취소' } },
    orderBy: { orderDate: 'desc' },
    select: { orderDate: true },
  });
  return latest?.orderDate || '';
}

export async function GET(req: NextRequest) {
  const auth = await requireSession();
  if (auth.error) return auth.error;

  try {
    const { searchParams } = new URL(req.url);
    const workDate = searchParams.get('date') || kstToday();

    const [bomByNormName, confirmedOrders, baselineDate] = await Promise.all([
      loadBomByNormName(),
      loadProductionDayOrders(workDate),
      findBaselineOrderDate(workDate),
    ]);

    const baselineOrders = baselineDate ? await loadProductionDayOrders(baselineDate) : [];

    const pre10 = generateRiceWorkOrder({
      mode: 'pre10',
      workDate,
      orders: baselineOrders.length > 0 ? baselineOrders : confirmedOrders,
      bomByNormName,
    });

    const post10 = generateRiceWorkOrder({
      mode: 'post10',
      workDate,
      orders: confirmedOrders,
      pre10BaselineOrders: baselineOrders,
      bomByNormName,
    });

    return NextResponse.json({
      success: true,
      data: {
        workDate,
        baselineDate,
        hasConfirmedOrders: confirmedOrders.length > 0,
        pre10,
        post10,
      },
    });
  } catch (error: any) {
    console.error('[GET /api/production/rice-work-order]', error);
    return NextResponse.json(
      { success: false, error: error?.message || '작업지시서 자동 생성 중 오류가 발생했습니다.' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireSession();
  if (auth.error) return auth.error;

  try {
    const body = await req.json();
    const workDate = String(body?.date || kstToday());
    const ordviewRows: RawOrderInput[] = Array.isArray(body?.ordviewRows) ? body.ordviewRows : [];

    const [bomByNormName, baselineDate] = await Promise.all([
      loadBomByNormName(),
      findBaselineOrderDate(workDate),
    ]);
    const baselineOrders = baselineDate ? await loadProductionDayOrders(baselineDate) : [];

    const pre10 = generateRiceWorkOrder({
      mode: 'pre10',
      workDate,
      orders: baselineOrders.length > 0 ? baselineOrders : ordviewRows,
      bomByNormName,
    });

    const post10 = generateRiceWorkOrder({
      mode: 'post10',
      workDate,
      orders: ordviewRows,
      pre10BaselineOrders: baselineOrders,
      bomByNormName,
    });

    return NextResponse.json({
      success: true,
      data: {
        workDate,
        baselineDate,
        hasConfirmedOrders: ordviewRows.length > 0,
        source: 'ordview-excel',
        pre10,
        post10,
      },
    });
  } catch (error: any) {
    console.error('[POST /api/production/rice-work-order]', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'ordview 엑셀 기반 작업지시서 생성 중 오류가 발생했습니다.' },
      { status: 500 }
    );
  }
}


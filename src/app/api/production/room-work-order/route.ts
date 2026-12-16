import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { requireSession } from '@/lib/apiAuth';
import { kstToday } from '@/lib/kst';
import { buildRoomWorkOrder, type RoomOrderInput } from '@/lib/production/recipeWorkOrderEngine';
import { loadRecipeMasterFromDisk } from '@/lib/production/recipeMasterStore';

function prevCalendarDate(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((ymd || '').trim());
  if (!m) return '';
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) - 1));
  return dt.toISOString().slice(0, 10);
}

async function loadOrdersForDate(
  orderDate: string,
  onlyShift?: '1편' | '2편'
): Promise<RoomOrderInput[]> {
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

  const rows: RoomOrderInput[] = [];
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

/**
 * 실제 공장 생산일(workDate = D) 기준 편성 물량 로드:
 * - 오전 2편: 전일(D-1) 수주전표의 2편(익일 오전 납품분)
 * - 오후 1편: 당일(D) 수주전표의 1편(당일 오후 납품분)
 * 전일 수주가 없는 최초일자 등 예외 시에만 당일 수주의 2편으로 폴백.
 */
async function loadProductionDayOrders(workDate: string): Promise<RoomOrderInput[]> {
  const prevDate = prevCalendarDate(workDate);
  const [prevShift2, currShift1] = await Promise.all([
    prevDate ? loadOrdersForDate(prevDate, '2편') : Promise.resolve([]),
    loadOrdersForDate(workDate, '1편'),
  ]);

  if (prevShift2.length > 0 || currShift1.length > 0) {
    if (prevShift2.length === 0 && currShift1.length > 0) {
      const currShift2 = await loadOrdersForDate(workDate, '2편');
      return [...currShift2, ...currShift1];
    }
    return [...prevShift2, ...currShift1];
  }
  return [];
}

export async function GET(req: NextRequest) {
  const auth = await requireSession();
  if (auth.error) return auth.error;

  try {
    const { searchParams } = new URL(req.url);
    const workDate = searchParams.get('date') || kstToday();
    const shiftFilter = searchParams.get('shift') || '전체';

    let orderSourceDate = workDate;
    let isFallbackDate = false;
    let orders = await loadProductionDayOrders(workDate);

    if (orders.length === 0) {
      const latest = await prisma.salesOrder.findFirst({
        where: { orderDate: { lt: workDate }, status: { not: '취소' } },
        orderBy: { orderDate: 'desc' },
        select: { orderDate: true },
      });
      if (latest?.orderDate) {
        orderSourceDate = latest.orderDate;
        isFallbackDate = true;
        orders = await loadProductionDayOrders(latest.orderDate);
      }
    }

    const result = buildRoomWorkOrder({
      workDate,
      orderSourceDate,
      isFallbackDate,
      shiftFilter,
      orders,
      recipes: loadRecipeMasterFromDisk(),
    });

    return NextResponse.json({
      success: true,
      data: result,
    });
  } catch (error: any) {
    console.error('[GET /api/production/room-work-order]', error);
    return NextResponse.json(
      { success: false, error: error?.message || '실별 작업지시서 생성 중 오류가 발생했습니다.' },
      { status: 500 }
    );
  }
}

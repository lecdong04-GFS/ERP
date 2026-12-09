import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { requireSession } from '@/lib/apiAuth';
import { kstToday } from '@/lib/kst';
import { buildRoomWorkOrder, type RoomOrderInput } from '@/lib/production/recipeWorkOrderEngine';
import { loadRecipeMasterFromDisk } from '@/lib/production/recipeMasterStore';

async function loadOrdersForDate(orderDate: string): Promise<RoomOrderInput[]> {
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
      if ((d.orderQty2 || 0) > 0) {
        rows.push({ productName: name, shiftType: '2편', eaQty: d.orderQty2 });
      }
      if ((d.orderQty1 || 0) > 0) {
        rows.push({ productName: name, shiftType: '1편', eaQty: d.orderQty1 });
      }
      if ((d.orderQty2 || 0) === 0 && (d.orderQty1 || 0) === 0 && (d.totalQty || 0) > 0) {
        rows.push({
          productName: name,
          shiftType: so.shift === '1편' ? '1편' : '2편',
          eaQty: d.totalQty,
        });
      }
    }
  }
  return rows;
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
    let orders = await loadOrdersForDate(workDate);

    if (orders.length === 0) {
      const latest = await prisma.salesOrder.findFirst({
        where: { orderDate: { lt: workDate }, status: { not: '취소' } },
        orderBy: { orderDate: 'desc' },
        select: { orderDate: true },
      });
      if (latest?.orderDate) {
        orderSourceDate = latest.orderDate;
        isFallbackDate = true;
        orders = await loadOrdersForDate(latest.orderDate);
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

import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { requireSession } from '@/lib/apiAuth';
import { kstToday } from '@/lib/kst';
import { touchDashboardSnapshot } from '@/lib/dashboard/touch';

/**
 * POST /api/inventory/survey-exclude
 * 재고조사표 화면에서 미사용 품목을 완전 삭제하지 않고 '발주제외' 처리
 * - 발주 화면 및 재고조사표(화면·엑셀 양식)에서 즉시 숨김
 * - DB 이력/재고 보존 (언제든 '정상'으로 복구 가능)
 */
export async function POST(req: NextRequest) {
  const auth = await requireSession({ categoryId: 'inventory', action: 'write' });
  if (auth.error) return auth.error;
  const me = auth.user;

  try {
    const body = await req.json();
    const productId = Number(body.productId);
    const reason = String(body.reason || '재고조사표 미사용 발주제외').trim();

    if (!Number.isFinite(productId) || productId <= 0) {
      return NextResponse.json(
        { success: false, error: '유효한 품목 ID가 필요합니다.' },
        { status: 400 },
      );
    }

    const existing = await prisma.product.findUnique({
      where: { id: productId },
      select: { id: true, productCode: true, name: true, status: true, remark: true },
    });
    if (!existing) {
      return NextResponse.json(
        { success: false, error: '품목을 찾을 수 없습니다.' },
        { status: 404 },
      );
    }

    const today = kstToday();
    const note = `${reason} (${today})`;
    const nextRemark = existing.remark
      ? existing.remark.includes(note)
        ? existing.remark
        : `${existing.remark} | ${note}`
      : note;

    await prisma.product.update({
      where: { id: productId },
      data: {
        status: '발주제외',
        isUsed: false,
        remark: nextRemark,
      },
    });

    await touchDashboardSnapshot().catch(() => {});

    await prisma.systemLog
      .create({
        data: {
          logDate: new Date().toISOString(),
          userId: Number(me.id) || undefined,
          loginId: String(me.loginId || ''),
          userName: String(me.name || ''),
          action: '품목발주제외',
          menuId: 'inv-raw-mat-stocktake',
          menuName: '원부재료재고실사(GSR)',
          detail: `${me.name || me.loginId} [${existing.name}] (${existing.productCode}) 발주제외 처리 (이전 상태: ${existing.status})`,
        },
      })
      .catch(() => {});

    return NextResponse.json({
      success: true,
      productId: existing.id,
      name: existing.name,
      message: `[${existing.name}] 품목이 '발주제외' 처리되어 발주 화면과 재고조사표에서 숨겨졌습니다.`,
    });
  } catch (err: any) {
    console.error('[POST /api/inventory/survey-exclude] error:', err);
    return NextResponse.json(
      { success: false, error: err?.message || '발주제외 처리 중 오류가 발생했습니다.' },
      { status: 500 },
    );
  }
}

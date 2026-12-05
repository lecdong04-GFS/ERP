import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { requireSession } from '@/lib/apiAuth';
import { kstToday } from '@/lib/kst';
import { getLatestAiInspection, runAiSystemInspection } from '@/lib/gfs/aiInspector';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// GET /api/admin/ai-inspector — 최근 AI 점검 리포트 및 이력 조회
export async function GET() {
  const auth = await requireSession();
  if (auth.error) return auth.error;

  try {
    const data = await getLatestAiInspection();
    return NextResponse.json({ success: true, ...data });
  } catch (err: any) {
    console.error('GET /api/admin/ai-inspector error:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'AI 점검 리포트 조회 실패' },
      { status: 500 }
    );
  }
}

// POST /api/admin/ai-inspector — 즉시 전체 시스템 점검 실행
export async function POST() {
  const auth = await requireSession();
  if (auth.error) return auth.error;

  try {
    const userName = auth.user?.name || '관리자';
    const report = await runAiSystemInspection({
      trigger: 'manual',
      triggeredBy: userName,
      persist: true,
    });

    await prisma.systemLog
      .create({
        data: {
          logDate: kstToday(),
          userId: typeof auth.user?.id === 'number' ? auth.user.id : null,
          userName,
          menuName: 'AI 시스템 점검관',
          action: '전체시스템점검',
          detail: `건강도 ${report.healthScore}점 (정상 ${report.okCount} / 주의 ${report.warningCount} / 긴급 ${report.dangerCount}) — ${report.aiBriefing}`,
        },
      })
      .catch(() => {});

    const { history } = await getLatestAiInspection();
    return NextResponse.json({ success: true, latest: report, history });
  } catch (err: any) {
    console.error('POST /api/admin/ai-inspector error:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'AI 시스템 점검 실행 실패' },
      { status: 500 }
    );
  }
}

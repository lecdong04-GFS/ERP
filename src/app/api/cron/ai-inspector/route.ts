import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { kstToday } from '@/lib/kst';
import { runAiSystemInspection } from '@/lib/gfs/aiInspector';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// GET /api/cron/ai-inspector — Vercel Cron 매일 오전 8시(KST) 자동 시스템 점검
export async function GET(req: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret) {
    const authHeader = req.headers.get('authorization');
    if (authHeader !== `Bearer ${cronSecret}`) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
  } else {
    // CRON_SECRET 미설정 시 Vercel Cron 공식 헤더 확인
    const isVercelCron = req.headers.get('x-vercel-cron') === '1';
    if (!isVercelCron && process.env.NODE_ENV === 'production') {
      return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
    }
  }

  try {
    const report = await runAiSystemInspection({
      trigger: 'cron',
      triggeredBy: 'AI 자동점검관 (매일 08:00)',
      persist: true,
    });

    await prisma.systemLog
      .create({
        data: {
          logDate: kstToday(),
          userId: null,
          userName: 'AI 시스템 점검관',
          menuName: 'AI 시스템 점검관',
          action: '정기자동점검',
          detail: `[자동점검] 건강도 ${report.healthScore}점 (정상 ${report.okCount} / 주의 ${report.warningCount} / 긴급 ${report.dangerCount})`,
        },
      })
      .catch(() => {});

    return NextResponse.json({
      success: true,
      runId: report.runId,
      healthScore: report.healthScore,
      overallStatus: report.overallStatus,
      okCount: report.okCount,
      warningCount: report.warningCount,
      dangerCount: report.dangerCount,
      ranAtKst: report.ranAtKst,
    });
  } catch (err: any) {
    console.error('GET /api/cron/ai-inspector error:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Cron AI 점검 실패' },
      { status: 500 }
    );
  }
}

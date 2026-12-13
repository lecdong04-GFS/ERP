import { NextResponse } from 'next/server';
import { loadCachedUserRecord, requireSession } from '@/lib/apiAuth';

export const dynamic = 'force-dynamic';

// GET /api/user/me — 현재 로그인 사용자 프로필 및 실효 권한 매트릭스 조회 (30초 캐시 재사용)
export async function GET() {
  const auth = await requireSession();
  if (auth.error) return auth.error;

  try {
    const dbRecord = auth.user.loginId
      ? await loadCachedUserRecord(auth.user.loginId)
      : null;

    if (!dbRecord || !dbRecord.isActive) {
      return NextResponse.json(
        { success: false, error: '비활성화되었거나 존재하지 않는 사용자입니다.' },
        { status: 401 }
      );
    }

    return NextResponse.json({
      success: true,
      user: {
        id: dbRecord.userId,
        loginId: dbRecord.loginId,
        name: dbRecord.name,
        department: dbRecord.department,
        position: dbRecord.position,
        role: dbRecord.role,
        isAdmin: dbRecord.isAdmin,
      },
      permissions: dbRecord.permissions,
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || '사용자 정보 조회 실패' },
      { status: 500 }
    );
  }
}

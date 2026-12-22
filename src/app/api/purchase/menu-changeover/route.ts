import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { requireSession } from '@/lib/apiAuth';
import { kstToday } from '@/lib/kst';
import { invalidateLiveUsageCache } from '@/lib/gfs/liveUsage';
import {
  computeChangeoverPlan,
  loadChangeoverStore,
  saveChangeoverStore,
  type ChangeoverDisposal,
  type ChangeoverEventDef,
  type ChangeoverEventType,
  type ChangeoverMaterialAction,
} from '@/lib/gfs/menuChangeover';

export const dynamic = 'force-dynamic';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const VALID_ACTIONS = new Set<ChangeoverMaterialAction>(['unconfirmed', 'phase_out', 'keep']);
const VALID_DISPOSALS = new Set<ChangeoverDisposal>([
  'none',
  'vendor_cancel',
  'reassign',
  'hq_compensation',
  'discard',
]);

// GET /api/purchase/menu-changeover?date=YYYY-MM-DD
export async function GET(req: NextRequest) {
  const auth = await requireSession();
  if ('error' in auth && auth.error) return auth.error;

  try {
    const { searchParams } = new URL(req.url);
    const rawDate = searchParams.get('date') || '';
    const asOfDate = DATE_RE.test(rawDate) ? rawDate : kstToday();
    const plan = await computeChangeoverPlan({ asOfDate, includeFinalized: true });
    return NextResponse.json({ success: true, data: plan });
  } catch (err: any) {
    console.error('GET /api/purchase/menu-changeover error:', err);
    return NextResponse.json(
      { success: false, error: err?.message || '메뉴 전환/단종 분석 조회 실패' },
      { status: 500 }
    );
  }
}

// POST /api/purchase/menu-changeover (create event / finalize / restore)
export async function POST(req: NextRequest) {
  const auth = await requireSession();
  if ('error' in auth && auth.error) return auth.error;

  try {
    const body = await req.json();
    const mode = String(body?.mode || 'create-event');
    const store = await loadChangeoverStore();

    if (mode === 'finalize') {
      const eventId = String(body?.eventId || '');
      const ev = store.events.find((e) => e.id === eventId);
      if (!ev) {
        return NextResponse.json({ success: false, error: '이벤트를 찾을 수 없습니다.' }, { status: 404 });
      }
      if (ev.bomHeaderId > 0) {
        await prisma.bomHeader.update({
          where: { id: ev.bomHeaderId },
          data: { isUsed: false },
        });
      }
      ev.status = 'finalized';
      ev.finalizedAt = new Date().toISOString();
      await saveChangeoverStore(store);
      invalidateLiveUsageCache();
      await prisma.systemLog
        .create({
          data: {
            logDate: kstToday(),
            userId: auth.user?.id || null,
            userName: auth.user?.name || auth.user?.loginId || 'system',
            action: '메뉴전환확정',
            menuId: 'pur-menu-changeover',
            detail: `${ev.menuName} (${ev.cutoffDate}, ${ev.type === 'delete' ? '삭제' : '리뉴얼'}) BOM 비활성화 완료`,
          },
        })
        .catch(() => null);
      const plan = await computeChangeoverPlan({ asOfDate: kstToday(), includeFinalized: true });
      return NextResponse.json({ success: true, data: plan });
    }

    if (mode === 'restore') {
      const eventId = String(body?.eventId || '');
      const ev = store.events.find((e) => e.id === eventId);
      if (!ev) {
        return NextResponse.json({ success: false, error: '이벤트를 찾을 수 없습니다.' }, { status: 404 });
      }
      if (ev.bomHeaderId > 0) {
        await prisma.bomHeader.update({
          where: { id: ev.bomHeaderId },
          data: { isUsed: true },
        });
      }
      ev.status = 'active';
      ev.finalizedAt = undefined;
      await saveChangeoverStore(store);
      invalidateLiveUsageCache();
      const plan = await computeChangeoverPlan({ asOfDate: kstToday(), includeFinalized: true });
      return NextResponse.json({ success: true, data: plan });
    }

    // create-event
    const bomHeaderId = Number(body?.bomHeaderId) || 0;
    const type: ChangeoverEventType = body?.type === 'renewal' ? 'renewal' : 'delete';
    const cutoffDate = DATE_RE.test(String(body?.cutoffDate || ''))
      ? String(body.cutoffDate)
      : kstToday();
    const note = String(body?.note || '').trim();
    const newMenuName = String(body?.newMenuName || '').trim();

    if (!bomHeaderId) {
      return NextResponse.json({ success: false, error: '대상 메뉴(BOM)를 선택해주세요.' }, { status: 400 });
    }
    const header = await prisma.bomHeader.findUnique({
      where: { id: bomHeaderId },
      include: { parentProduct: { select: { name: true } } },
    });
    if (!header) {
      return NextResponse.json({ success: false, error: '선택한 BOM을 찾을 수 없습니다.' }, { status: 404 });
    }

    const exists = store.events.find((e) => e.bomHeaderId === bomHeaderId && e.status === 'active');
    if (exists) {
      exists.type = type;
      exists.cutoffDate = cutoffDate;
      exists.note = note || exists.note;
      exists.newMenuName = newMenuName || exists.newMenuName;
    } else {
      const next: ChangeoverEventDef = {
        id: `evt-${Date.now()}`,
        bomHeaderId,
        menuName: String(body?.menuName || header.parentProduct?.name || `BOM#${bomHeaderId}`).trim(),
        type,
        cutoffDate,
        status: 'active',
        newMenuName: newMenuName || undefined,
        note: note || undefined,
        createdAt: new Date().toISOString(),
      };
      store.events.unshift(next);
    }

    await saveChangeoverStore(store);
    const plan = await computeChangeoverPlan({ asOfDate: kstToday(), includeFinalized: true });
    return NextResponse.json({ success: true, data: plan });
  } catch (err: any) {
    console.error('POST /api/purchase/menu-changeover error:', err);
    return NextResponse.json(
      { success: false, error: err?.message || '이벤트 저장 실패' },
      { status: 500 }
    );
  }
}

// PATCH /api/purchase/menu-changeover (update decision for material or batch, or edit event)
export async function PATCH(req: NextRequest) {
  const auth = await requireSession();
  if ('error' in auth && auth.error) return auth.error;

  try {
    const body = await req.json();
    const store = await loadChangeoverStore();
    const nowIso = new Date().toISOString();

    if (body?.target === 'event') {
      const eventId = String(body?.eventId || '');
      const ev = store.events.find((e) => e.id === eventId);
      if (!ev) {
        return NextResponse.json({ success: false, error: '이벤트를 찾을 수 없습니다.' }, { status: 404 });
      }
      if (body.type === 'delete' || body.type === 'renewal') ev.type = body.type;
      if (DATE_RE.test(String(body.cutoffDate || ''))) ev.cutoffDate = String(body.cutoffDate);
      if (body.note !== undefined) ev.note = String(body.note || '').trim();
      if (body.newMenuName !== undefined) ev.newMenuName = String(body.newMenuName || '').trim() || undefined;
    } else if (body?.target === 'batch-decisions' && Array.isArray(body?.productIds)) {
      const nextAction = VALID_ACTIONS.has(body.action) ? (body.action as ChangeoverMaterialAction) : null;
      if (nextAction) {
        for (const rawPid of body.productIds) {
          const k = String(Number(rawPid));
          const prev = store.decisions[k] || { action: 'unconfirmed', disposal: 'none', updatedAt: nowIso };
          store.decisions[k] = {
            ...prev,
            action: nextAction,
            updatedAt: nowIso,
          };
        }
      }
    } else {
      // Single material decision
      const productId = Number(body?.productId);
      if (!productId) {
        return NextResponse.json({ success: false, error: 'productId가 필요합니다.' }, { status: 400 });
      }
      const k = String(productId);
      const prev = store.decisions[k] || {
        action: 'unconfirmed' as ChangeoverMaterialAction,
        disposal: 'none' as ChangeoverDisposal,
        updatedAt: nowIso,
      };
      store.decisions[k] = {
        action: VALID_ACTIONS.has(body.action) ? (body.action as ChangeoverMaterialAction) : prev.action,
        disposal: VALID_DISPOSALS.has(body.disposal) ? (body.disposal as ChangeoverDisposal) : prev.disposal,
        note: body.note !== undefined ? String(body.note || '') : prev.note,
        updatedAt: nowIso,
      };
    }

    await saveChangeoverStore(store);
    const asOfDate = DATE_RE.test(String(body?.asOfDate || '')) ? String(body.asOfDate) : kstToday();
    const plan = await computeChangeoverPlan({ asOfDate, includeFinalized: true });
    return NextResponse.json({ success: true, data: plan });
  } catch (err: any) {
    console.error('PATCH /api/purchase/menu-changeover error:', err);
    return NextResponse.json(
      { success: false, error: err?.message || '결정 사항 저장 실패' },
      { status: 500 }
    );
  }
}

// DELETE /api/purchase/menu-changeover?id=...
export async function DELETE(req: NextRequest) {
  const auth = await requireSession();
  if ('error' in auth && auth.error) return auth.error;

  try {
    const { searchParams } = new URL(req.url);
    const id = String(searchParams.get('id') || '');
    if (!id) {
      return NextResponse.json({ success: false, error: 'id가 필요합니다.' }, { status: 400 });
    }
    const store = await loadChangeoverStore();
    store.events = store.events.filter((e) => e.id !== id);
    await saveChangeoverStore(store);
    const plan = await computeChangeoverPlan({ asOfDate: kstToday(), includeFinalized: true });
    return NextResponse.json({ success: true, data: plan });
  } catch (err: any) {
    console.error('DELETE /api/purchase/menu-changeover error:', err);
    return NextResponse.json(
      { success: false, error: err?.message || '이벤트 삭제 실패' },
      { status: 500 }
    );
  }
}

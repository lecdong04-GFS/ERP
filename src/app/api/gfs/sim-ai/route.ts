import { NextRequest, NextResponse } from 'next/server';
import { requireSession } from '@/lib/apiAuth';
import { GFS_ORDERING_KNOWLEDGE } from '@/lib/gfs/orderingKnowledge';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface SimDayLite {
  date: string;
  weekday: string;
  openingBags: number;
  expectedUsageBags: number;
  poIncomingBoxes: number;
  plannedIncomingBoxes: number;
  totalIncomingBoxes: number;
  beforeDeliveryBags: number;
  closingBags: number;
  remainingDays: number;
  status: string;
}

interface RollingDayLite {
  orderDate: string;
  weekday: string;
  recommendedBoxes: number;
  arrivalDate?: string;
}

interface SimAiBody {
  model?: string;
  question?: string;
  itemName: string;
  unitLabel: string;
  packUnit: number;
  dailyUsage: number;
  safetyFloorBags: number;
  minSafetyDays: number;
  leadDays?: number;
  orderDay?: string;
  warehouse?: string;
  supplier?: string;
  currentStockBags?: number;
  incomingBags?: number;
  consumedSinceSnap?: number;
  targetOrderDays?: number;
  lossRate?: number;
  pendingPoCount?: number;
  plannedDays: SimDayLite[];
  baselineDays?: SimDayLite[];
  rollingTotalBoxes?: number;
  rollingDays?: RollingDayLite[];
}

function getOllamaConfig() {
  const configured = (process.env.OLLAMA_BASE_URL || '').trim().replace(/\/+$/, '');
  const isVercel = Boolean(process.env.VERCEL);
  if (!configured && isVercel) {
    return { baseUrl: null as string | null, isVercel: true };
  }
  return { baseUrl: configured || 'http://127.0.0.1:11434', isVercel };
}

function pickPreferredModel(models: string[]): string {
  const envModel = (process.env.OLLAMA_MODEL || '').trim();
  if (envModel && models.includes(envModel)) return envModel;
  // GFS 전용 전문가 프로필이 있으면 최우선 선택
  const expert = models.find((m) => /^gfs-order-expert/i.test(m));
  if (expert) return expert;
  // 일반 대화/요약 속도가 빠른 모델 우선 선택 (대용량 64k KV 캐시 변형은 후순위)
  const nonLargeCtx = models.filter((m) => !/64k|128k/i.test(m));
  const pool = nonLargeCtx.length > 0 ? nonLargeCtx : models;
  const gemma = pool.find((m) => /gemma/i.test(m));
  if (gemma) return gemma;
  const qwen = pool.find((m) => /qwen/i.test(m));
  if (qwen) return qwen;
  return pool[0] || '';
}

function stripThinkBlocks(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

export async function GET() {
  const auth = await requireSession({ categoryId: 'purchase', action: 'read' });
  if (auth.error) return auth.error;

  const { baseUrl, isVercel } = getOllamaConfig();
  if (!baseUrl) {
    return NextResponse.json({
      available: false,
      models: [] as string[],
      defaultModel: '',
      reason: isVercel
        ? 'Vercel 배포 환경에서는 PC의 로컬 AI(Ollama)에 직접 접근할 수 없습니다. 로컬(http://localhost:3000)에서 사용하거나 환경변수 OLLAMA_BASE_URL(터널 주소)을 설정해 주세요.'
        : 'Ollama 주소가 설정되지 않았습니다.',
    });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const res = await fetch(`${baseUrl}/api/tags`, {
      method: 'GET',
      signal: controller.signal,
      cache: 'no-store',
    });
    if (!res.ok) {
      return NextResponse.json({
        available: false,
        models: [] as string[],
        defaultModel: '',
        reason: `Ollama 응답 오류 (HTTP ${res.status})`,
      });
    }
    const data = (await res.json()) as { models?: Array<{ name?: string }> };
    const models = (data.models || [])
      .map((m) => String(m.name || '').trim())
      .filter(Boolean);
    return NextResponse.json({
      available: models.length > 0,
      models,
      defaultModel: pickPreferredModel(models),
      reason: models.length === 0 ? 'Ollama에 설치된 모델이 없습니다.' : undefined,
    });
  } catch {
    return NextResponse.json({
      available: false,
      models: [] as string[],
      defaultModel: '',
      reason: 'PC의 Ollama 서버(127.0.0.1:11434)에 연결할 수 없습니다. Ollama 앱이 켜져 있는지 확인해 주세요.',
    });
  } finally {
    clearTimeout(timer);
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireSession({ categoryId: 'purchase', action: 'read' });
  if (auth.error) return auth.error;

  const { baseUrl, isVercel } = getOllamaConfig();
  if (!baseUrl) {
    return NextResponse.json(
      {
        ok: false,
        error: isVercel
          ? 'Vercel 배포 환경에서는 PC의 로컬 AI(Ollama)에 직접 접근할 수 없습니다. localhost:3000에서 사용하거나 OLLAMA_BASE_URL 터널을 연결해 주세요.'
          : 'Ollama 주소가 설정되지 않았습니다.',
      },
      { status: 503 }
    );
  }

  let body: SimAiBody;
  try {
    body = (await req.json()) as SimAiBody;
  } catch {
    return NextResponse.json({ ok: false, error: '요청 형식이 올바르지 않습니다.' }, { status: 400 });
  }

  if (!body.itemName || !Array.isArray(body.plannedDays) || body.plannedDays.length === 0) {
    return NextResponse.json(
      { ok: false, error: '시뮬레이션 데이터가 부족합니다.' },
      { status: 400 }
    );
  }

  const startedAt = Date.now();
  const unit = body.unitLabel || '봉';
  const pack = Math.max(1, Number(body.packUnit) || 1);
  const daily = Math.round((Number(body.dailyUsage) || 0) * 10) / 10;

  // 설치 모델 조회 및 최종 모델 선택
  let targetModel = (body.model || '').trim();
  if (!targetModel) {
    try {
      const tagsRes = await fetch(`${baseUrl}/api/tags`, { cache: 'no-store' });
      if (tagsRes.ok) {
        const tagsData = (await tagsRes.json()) as { models?: Array<{ name?: string }> };
        const models = (tagsData.models || []).map((m) => String(m.name || '')).filter(Boolean);
        targetModel = pickPreferredModel(models);
      }
    } catch {
      // 아래 chat 호출에서 오류 처리
    }
  }
  if (!targetModel) {
    return NextResponse.json(
      { ok: false, error: '사용할 Ollama 모델을 찾지 못했습니다. Ollama 실행 상태를 확인해 주세요.' },
      { status: 503 }
    );
  }

  // 요약 JSON 구성 (컨텍스트를 작고 명확하게 유지하여 속도·정확도 확보)
  const compactPlanned = body.plannedDays.map((d) => ({
    날짜: `${d.date.slice(5)}(${d.weekday})`,
    기초: Math.round(d.openingBags),
    소진: Math.round(d.expectedUsageBags),
    기발주입고b: d.poIncomingBoxes,
    신규계획입고b: d.plannedIncomingBoxes,
    입고전: Math.round(d.beforeDeliveryBags),
    기말: Math.round(d.closingBags),
    버팀일: d.remainingDays,
    상태: d.status,
  }));

  const baseMinBefore =
    body.baselineDays && body.baselineDays.length > 0
      ? Math.round(Math.min(...body.baselineDays.map((d) => d.beforeDeliveryBags)))
      : null;
  const baseFirstShort = body.baselineDays?.find((d) => d.status === 'shortage');
  const plannedMinBefore = Math.round(
    Math.min(...body.plannedDays.map((d) => d.beforeDeliveryBags))
  );
  const plannedMinClosing = Math.round(Math.min(...body.plannedDays.map((d) => d.closingBags)));
  const plannedAvgDays =
    Math.round(
      (body.plannedDays.reduce((s, d) => s + Math.max(0, d.remainingDays), 0) /
        body.plannedDays.length) *
        10
    ) / 10;
  const totalPlannedBoxes = body.plannedDays.reduce((s, d) => s + d.plannedIncomingBoxes, 0);

  const summary = {
    품목: body.itemName,
    보관창고: body.warehouse || '미지정',
    거래처: body.supplier || '미지정',
    단위: unit,
    입수_박스당: pack,
    일소진: daily,
    현재실재고: body.currentStockBags !== undefined ? Math.round(body.currentStockBags) : undefined,
    기발주입고예정: body.incomingBags !== undefined ? Math.round(body.incomingBags) : undefined,
    스냅샷이후소진: body.consumedSinceSnap !== undefined ? Math.round(body.consumedSinceSnap) : undefined,
    미입고PO건수: body.pendingPoCount,
    적용발주일수: body.targetOrderDays,
    적용창고버퍼배율: body.lossRate,
    리드타임: body.leadDays ? `D-${body.leadDays}` : '미상',
    발주요일: body.orderDay || '미상',
    최소방어기준일: body.minSafetyDays,
    최소방어수량: Math.round(body.safetyFloorBags),
    신규계획발주합계_박스: totalPlannedBoxes,
    추천안_최저입고전: plannedMinBefore,
    추천안_최저기말: plannedMinClosing,
    추천안_평균버팀일: plannedAvgDays,
    미발주시_최저입고전: baseMinBefore,
    미발주시_첫쇼트일: baseFirstShort ? `${baseFirstShort.date.slice(5)}(${baseFirstShort.weekday})` : '없음',
    롤링추천요일별:
      body.rollingDays && body.rollingDays.length > 0
        ? body.rollingDays.map(
            (r) =>
              `${r.orderDate.slice(5)}(${r.weekday}): ${r.recommendedBoxes}b${
                r.arrivalDate ? `→${r.arrivalDate.slice(5)}입고` : ''
              }`
          )
        : undefined,
    일자별_시뮬레이션: compactPlanned,
  };

  const userQuestion = (body.question || '').trim() ||
    '현재 발주 계획(추천안)이 적정한지, 과다하거나 부족한 구간이 있는지 핵심만 진단해 주세요.';

  const systemPrompt = [
    GFS_ORDERING_KNOWLEDGE,
    '',
    `[추가 주의] 현재 품목의 낱개 단위는 "${unit}", 박스 단위는 "b"입니다. 반드시 둘을 구분하세요.`,
  ].join('\n');

  const callChat = async (includeThinkFlag: boolean) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 55000);
    try {
      const payload: Record<string, unknown> = {
        model: targetModel,
        stream: false,
        keep_alive: '10m',
        options: {
          temperature: 0.2,
          num_predict: 420,
        },
        messages: [
          { role: 'system', content: systemPrompt },
          {
            role: 'user',
            content: `시뮬레이션 데이터:\n${JSON.stringify(summary)}\n\n질문: ${userQuestion}`,
          },
        ],
      };
      if (includeThinkFlag && /qwen3|gemma4|gfs-order-expert/i.test(targetModel)) {
        payload.think = false;
      }
      const res = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      return res;
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    let res = await callChat(true);
    if (res.status === 400 && /qwen3|gemma4|gfs-order-expert/i.test(targetModel)) {
      res = await callChat(false);
    }
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return NextResponse.json(
        {
          ok: false,
          error: `Ollama 호출 실패 (HTTP ${res.status}): ${errText.slice(0, 160)}`,
        },
        { status: 502 }
      );
    }
    const data = (await res.json()) as { message?: { content?: string } };
    const answer = stripThinkBlocks(String(data?.message?.content || ''));
    if (!answer) {
      return NextResponse.json(
        { ok: false, error: '로컬 AI가 빈 응답을 반환했습니다.' },
        { status: 502 }
      );
    }
    return NextResponse.json({
      ok: true,
      answer,
      model: targetModel,
      elapsedMs: Date.now() - startedAt,
    });
  } catch (err: unknown) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return NextResponse.json(
      {
        ok: false,
        error: isAbort
          ? '로컬 AI 응답 시간이 초과되었습니다(55초). 더 가벼운 모델로 전환하거나 다시 시도해 주세요.'
          : 'PC의 Ollama 서버에 연결할 수 없습니다. Ollama 앱이 켜져 있는지 확인해 주세요.',
      },
      { status: 504 }
    );
  }
}

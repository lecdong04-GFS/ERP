import recipeMasterData from '@/data/recipeMaster.json';
import { normName } from '@/lib/gfs/norm';
import { menuKey } from '@/lib/gfs/bomMatch';

export interface RecipeNode {
  seq: number;
  depth: number;
  code: string;
  name: string;
  name2?: string;
  gyeCode: string;
  gyeName: string;
  gyeRaw: string;
  category: string;
  baseQty: number;
  inputQty: number;
  unit: string;
  ratio: number;
  masterYield: number;
  recipeYield: number;
}

export interface RecipeEntry {
  fileName: string;
  productCode: string;
  productName: string;
  gyeCode: string;
  gyeName: string;
  nodes: RecipeNode[];
}

export type RoomGroupKey =
  | '성형장'
  | '취반실'
  | '조리실'
  | '튀김실'
  | '샐러드실'
  | '커팅실'
  | '채소작업실'
  | '계량·선별실'
  | '부자재전실'
  | '보관고';

export interface RoomOrderInput {
  productName: string;
  shiftType: '1편' | '2편';
  eaQty: number;
}

export interface TaskIngredientRow {
  code: string;
  name: string;
  unit: string;
  qty: number;
  shift2Qty: number;
  shift1Qty: number;
  fromGyeCode: string;
  fromGyeName: string;
  category: string;
}

export interface RoomTaskRow {
  id: string;
  gyeCode: string;
  gyeName: string;
  roomGroup: RoomGroupKey;
  code: string;
  name: string;
  category: string;
  unit: string;
  baseQty: number;
  totalQty: number;
  shift2Qty: number;
  shift1Qty: number;
  batchCount: number | null;
  minDepth: number;
  riceColorBadge?: '흰밥' | '흑미밥' | '복합' | '빨간밥';
  riceColorRank?: number;
  estimatedMin?: number;
  usedInProducts: Array<{ productName: string; qty: number; eaQty: number }>;
  ingredients: TaskIngredientRow[];
}

export interface WarehouseIssueRow {
  id: string;
  warehouseCode: string;
  warehouseName: string;
  targetGyeCode: string;
  targetGyeName: string;
  targetRoomGroup: RoomGroupKey;
  code: string;
  name: string;
  unit: string;
  totalQty: number;
  shift2Qty: number;
  shift1Qty: number;
  usedInTasks: string[];
}

export interface RoomSummaryRow {
  gyeCode: string;
  gyeName: string;
  roomGroup: RoomGroupKey;
  taskCount: number;
  totalKg: number;
  totalEa: number;
}

export interface RoomWorkOrderResult {
  workDate: string;
  orderSourceDate: string;
  isFallbackDate: boolean;
  shiftFilter: string;
  summary: {
    totalOrderEa: number;
    shift2Ea: number;
    shift1Ea: number;
    orderedProductCount: number;
    matchedProductCount: number;
    recipeMasterCount: number;
    unmatchedProducts: Array<{ productName: string; eaQty: number }>;
    roomCount: number;
    taskCount: number;
    warehouseIssueCount: number;
  };
  roomSummaries: RoomSummaryRow[];
  roomTasks: RoomTaskRow[];
  warehouseIssues: WarehouseIssueRow[];
}

const WAREHOUSE_CODES = new Set(['17', '19', '20', '21', '22']);

function formatDisplayGyeName(gyeCode: string, gyeName: string): string {
  if (gyeCode === '5' && gyeName === '성형장(김밥)') return '성형장(김밥포장)';
  return gyeName;
}

export function classifyRoomGroup(gyeCode: string, gyeName: string): RoomGroupKey {
  if (WAREHOUSE_CODES.has(gyeCode) || /보관고|냉동고|냉장고/.test(gyeName)) return '보관고';
  if (['151', '152', '36'].includes(gyeCode) || /취반|로터리/.test(gyeName)) return '취반실';
  if (['551', '552', '553'].includes(gyeCode) || /조리실/.test(gyeName)) return '조리실';
  if (['501', '502', '503'].includes(gyeCode) || /튀김실|오븐/.test(gyeName)) return '튀김실';
  if (['100', '101', '102', '103'].includes(gyeCode) || /샐러드/.test(gyeName)) return '샐러드실';
  if (['11', '12', '401'].includes(gyeCode) || /커팅실/.test(gyeName)) return '커팅실';
  if (['30', '31', '32'].includes(gyeCode) || /채소작업실/.test(gyeName)) return '채소작업실';
  if (gyeCode === '554' || /부자재전실/.test(gyeName)) return '부자재전실';
  if (['23', '24', '25', '45', '46', '27', '28', '29'].includes(gyeCode) || /계량실|선별실/.test(gyeName)) return '계량·선별실';
  return '성형장';
}

const ROOM_GROUP_ORDER: Record<RoomGroupKey, number> = {
  성형장: 1,
  취반실: 2,
  조리실: 3,
  튀김실: 4,
  샐러드실: 5,
  커팅실: 6,
  채소작업실: 7,
  '계량·선별실': 8,
  부자재전실: 9,
  보관고: 10,
};

// 현장 타임테이블 기준 실 내부 세부 공정 우선순위
const SUB_GYE_ORDER: Record<string, number> = {
  // 성형장
  '4': 1, '6': 2, '5': 3, '7': 4, '8': 5, '3': 6, '2': 7, '49': 8,
  // 취반실: 미반류 -> 로터리 -> 계량
  '152': 1, '36': 2, '151': 3,
  // 조리실: 데침/삶기 -> 볶음 -> 면 믹싱
  '551': 1, '552': 2, '553': 3,
  // 튀김실: 튀김 -> 제트오븐 -> 콤비오븐
  '501': 1, '502': 2, '503': 3,
  // 샐러드실: 믹싱 -> 계량 -> 개봉 -> 외장소독
  '101': 1, '100': 2, '102': 3, '103': 4,
  // 커팅실: 커팅 -> 탈수 -> 개봉
  '11': 1, '401': 2, '12': 3,
  // 채소작업실: 세척 -> 커팅 -> 계량
  '30': 1, '31': 2, '32': 3,
  // 계량·선별실: 냉동해동 -> 계량 -> 양념/소스/분말 -> 선별
  '45': 1, '46': 2, '23': 3, '24': 4, '25': 5, '27': 6, '28': 7, '29': 8,
};

function getRicePrepOrder(name: string): number {
  const n = (name || '').toLowerCase();
  if (/도시락밥/.test(n)) return 1;
  if (/삼각/.test(n) && /조미|백미/.test(n)) return 2;
  if (/김밥조미/.test(n)) return 3;
  if (/김밥밥/.test(n)) return 4;
  if (/파프리카/.test(n)) return 5;
  if (/흑미/.test(n)) return 6;
  if (/옥수수/.test(n)) return 7;
  return 9;
}

// 수주 품목명 -> 레시피 마스터 파일명/완성품명 별칭 사전
const RECIPE_NAME_ALIAS: Record<string, string> = {
  [normName('참치마요꼬마김밥')]: '디핑)참치마요꼬마김밥',
  [normName('혜자)백설갈비양념제육')]: '혜자)갈비양념제육',
  [normName('NEW혜자백설갈비양념제육')]: '혜자)갈비양념제육',
  [normName('혜자)반반제육도시락')]: 'NEW혜자)반반제육',
  [normName('혜자)반반제육')]: 'NEW혜자)반반제육',
  [normName('NEW혜자)반반제육')]: 'NEW혜자)반반제육',
  [normName('이달의도시락11월')]: '이달의도시락11월(K세일편)',
  [normName('에드워드)치킨스테이크&계란장조림버터')]: '에드워드리)치킨스테이크',
  [normName('이벤트)에드)BBQ치킨도시락')]: '에드워드리)치킨스테이크',
  [normName('착한1900핫도그(오리지널)')]: '슈퍼)착한1900핫도그(오리지널)',
  [normName('착한1900핫도그(사라다)')]: '슈퍼)착한1900핫도그(사라다)',
  [normName('삼각)전주비빔')]: '삼각)전주비빔',
  [normName('제철)여수갓김치참치김밥2')]: '제철)여수갓김치참치김밥',
  [normName('혜자)두부구이&김치제육2')]: '혜자)두부구이&김치제육',
};

const ALL_RECIPES: RecipeEntry[] = (recipeMasterData as any).recipes || [];

function classifyFormingRiceColor(
  name: string,
  ingredientText: string
): { badge: '흰밥' | '흑미밥' | '복합' | '빨간밥'; rank: number } {
  const n = (name || '').toLowerCase();
  const ing = (ingredientText || '').toLowerCase();
  if (/커플/.test(n)) return { badge: '복합', rank: 3 };
  if (/김치볶음|전주비빔|비빔밥|고추장|파프리카|매콤|제육김치볶음/.test(n) || /김치볶음밥|비빔밥용고추장|고추장소스|파프리카/.test(ing)) {
    return { badge: '빨간밥', rank: 4 };
  }
  if (/흑미|잡곡|곤드레|현미|명불허전|반반제육|갈비양념제육|두부구이&김치제육|두툼돈까스/.test(n) || /흑미/.test(ing)) {
    return { badge: '흑미밥', rank: 2 };
  }
  return { badge: '흰밥', rank: 1 };
}

function estimateFormingDurationMin(gyeCode: string, qty: number): number | undefined {
  if (!(qty > 0)) return undefined;
  const uphMap: Record<string, number> = {
    '4': 1400, // 성형장(도시락)
    '5': 1500, // 성형장(김밥)
    '6': 1500, // 성형장(김밥성형)
    '7': 2500, // 성형장(삼각김밥)
    '8': 2400, // 성형장(더큰삼각)
    '2': 1500, // 성형장(샌드위치)
    '3': 1500, // 성형장(햄버거)
    '49': 1400, // 성형장(조리면)
  };
  const uph = uphMap[gyeCode] || 1500;
  return Math.max(5, Math.round((qty / uph) * 60));
}

function buildRecipeLookup(recipes: RecipeEntry[]) {
  const byExact = new Map<string, RecipeEntry>();
  const byFile = new Map<string, RecipeEntry>();
  const byMenuKey = new Map<string, RecipeEntry>();

  for (const r of recipes) {
    const nn = normName(r.productName);
    if (nn && !byExact.has(nn)) byExact.set(nn, r);

    const fnBase = normName(r.fileName.replace(/\.xls$/i, ''));
    if (fnBase && !byFile.has(fnBase)) byFile.set(fnBase, r);

    const mk = menuKey(r.productName);
    if (mk && !byMenuKey.has(mk)) byMenuKey.set(mk, r);
    const fnMk = menuKey(r.fileName.replace(/\.xls$/i, ''));
    if (fnMk && !byMenuKey.has(fnMk)) byMenuKey.set(fnMk, r);
  }

  return (rawName: string): RecipeEntry | null => {
    const clean = (rawName || '').replace(/^\(주문\)\s*/, '').trim();
    const nn = normName(clean);
    if (byExact.has(nn)) return byExact.get(nn)!;
    if (byFile.has(nn)) return byFile.get(nn)!;

    const aliasTarget = RECIPE_NAME_ALIAS[nn];
    if (aliasTarget) {
      const ann = normName(aliasTarget);
      if (byExact.has(ann)) return byExact.get(ann)!;
      if (byFile.has(ann)) return byFile.get(ann)!;
      const amk = menuKey(aliasTarget);
      if (amk && byMenuKey.has(amk)) return byMenuKey.get(amk)!;
    }

    const mk = menuKey(clean);
    if (mk && byMenuKey.has(mk)) return byMenuKey.get(mk)!;

    // 2편/1편/끝숫자 제거 재시도
    const stripped = clean.replace(/[12]편$/, '').replace(/[12]$/, '').trim();
    const snn = normName(stripped);
    if (byExact.has(snn)) return byExact.get(snn)!;
    if (byFile.has(snn)) return byFile.get(snn)!;
    const strippedAlias = RECIPE_NAME_ALIAS[snn];
    if (strippedAlias) {
      const sann = normName(strippedAlias);
      if (byExact.has(sann)) return byExact.get(sann)!;
      if (byFile.has(sann)) return byFile.get(sann)!;
      const samk = menuKey(strippedAlias);
      if (samk && byMenuKey.has(samk)) return byMenuKey.get(samk)!;
    }
    const smk = menuKey(stripped);
    if (smk && byMenuKey.has(smk)) return byMenuKey.get(smk)!;

    // 부분 포함 폴백 (예: 에드워드 치킨스테이크)
    if (snn.length >= 4) {
      for (const r of recipes) {
        const rn = normName(r.productName);
        if (rn.length >= 4 && (snn.includes(rn) || rn.includes(snn))) return r;
      }
    }
    return null;
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

const INTEGER_UNITS = new Set(['개', '장', '매']);

function roundByUnit(n: number, unit: string): number {
  if (!(n > 0)) return 0;
  if (INTEGER_UNITS.has((unit || '').trim())) {
    return Math.ceil(n - 1e-6);
  }
  return round3(n);
}

export function buildRoomWorkOrder(params: {
  workDate: string;
  orderSourceDate: string;
  isFallbackDate: boolean;
  shiftFilter: string;
  orders: RoomOrderInput[];
  recipes?: RecipeEntry[];
}): RoomWorkOrderResult {
  const { workDate, orderSourceDate, isFallbackDate, shiftFilter, orders } = params;
  const activeRecipes = params.recipes && params.recipes.length > 0 ? params.recipes : ALL_RECIPES;
  const findRecipe = buildRecipeLookup(activeRecipes);

  const filteredOrders = orders.filter((o) => {
    if (!(o.eaQty > 0)) return false;
    if (shiftFilter === '1편' && o.shiftType !== '1편') return false;
    if (shiftFilter === '2편' && o.shiftType !== '2편') return false;
    return true;
  });

  // 완제품별 수주 집계
  const productDemand = new Map<string, { productName: string; shift2Ea: number; shift1Ea: number }>();
  for (const o of filteredOrders) {
    const key = o.productName.trim();
    const cur = productDemand.get(key) || { productName: key, shift2Ea: 0, shift1Ea: 0 };
    if (o.shiftType === '2편') cur.shift2Ea += o.eaQty;
    else cur.shift1Ea += o.eaQty;
    productDemand.set(key, cur);
  }

  let totalOrderEa = 0;
  let shift2Ea = 0;
  let shift1Ea = 0;
  let matchedProductCount = 0;
  const unmatchedProducts: Array<{ productName: string; eaQty: number }> = [];

  // 실별 작업 집계 맵
  const taskMap = new Map<
    string,
    {
      gyeCode: string;
      gyeName: string;
      roomGroup: RoomGroupKey;
      code: string;
      name: string;
      category: string;
      unit: string;
      baseQty: number;
      totalQty: number;
      shift2Qty: number;
      shift1Qty: number;
      minDepth: number;
      usedInMap: Map<string, { productName: string; qty: number; eaQty: number }>;
      ingMap: Map<string, TaskIngredientRow>;
    }
  >();

  // 보관고별 불출 집계 맵
  const whMap = new Map<
    string,
    {
      warehouseCode: string;
      warehouseName: string;
      targetGyeCode: string;
      targetGyeName: string;
      targetRoomGroup: RoomGroupKey;
      code: string;
      name: string;
      unit: string;
      totalQty: number;
      shift2Qty: number;
      shift1Qty: number;
      usedInTasks: Set<string>;
    }
  >();

  for (const dem of productDemand.values()) {
    const eaTotal = dem.shift2Ea + dem.shift1Ea;
    totalOrderEa += eaTotal;
    shift2Ea += dem.shift2Ea;
    shift1Ea += dem.shift1Ea;

    const recipe = findRecipe(dem.productName);
    if (!recipe) {
      unmatchedProducts.push({ productName: dem.productName, eaQty: eaTotal });
      continue;
    }
    matchedProductCount++;

    // depth 스택으로 트리 순회하며 각 노드의 필요 수량(1편/2편) 역산
    const stack: Array<{ node: RecipeNode; s2: number; s1: number; taskKey?: string }> = [];

    for (const node of recipe.nodes) {
      while (stack.length > 0 && stack[stack.length - 1].node.depth >= node.depth) {
        stack.pop();
      }

      let s2 = 0;
      let s1 = 0;
      const parentEntry = stack.length > 0 ? stack[stack.length - 1] : null;

      if (node.depth === 0 || !parentEntry) {
        s2 = dem.shift2Ea;
        s1 = dem.shift1Ea;
      } else {
        const parentBase = parentEntry.node.baseQty > 0 ? parentEntry.node.baseQty : 1;
        const yieldPct = node.recipeYield >= 1 && node.recipeYield <= 10000 ? node.recipeYield : 100;
        const factor = (node.inputQty / parentBase) * (100 / yieldPct);
        s2 = parentEntry.s2 * factor;
        s1 = parentEntry.s1 * factor;
      }

      const tot = s2 + s1;
      // 레시피 원본에서 '시장꼬마김밥(성형)' 등 (성형) 반제품이 5번(김밥포장)으로 잘못 들어간 경우 6번(김밥성형)으로 보정
      const effGyeCode =
        node.gyeCode === '5' && node.category === '반제품' && node.name.includes('(성형)')
          ? '6'
          : node.gyeCode;
      const dispGyeName =
        effGyeCode === '6' && node.gyeCode === '5'
          ? '성형장(김밥성형)'
          : formatDisplayGyeName(effGyeCode, node.gyeName);
      const roomGroup = classifyRoomGroup(effGyeCode, dispGyeName);
      const isWarehouse = roomGroup === '보관고';
      const unit = node.unit || (node.depth === 0 ? '개' : 'Kg');

      let currentTaskKey: string | undefined;

      // 1) 부모 작업의 하위 투입재료로 기록
      if (parentEntry?.taskKey) {
        const pTask = taskMap.get(parentEntry.taskKey);
        if (pTask && tot > 0) {
          const ingKey = `${node.code}::${node.name}::${unit}::${effGyeCode}`;
          const prevIng = pTask.ingMap.get(ingKey);
          if (prevIng) {
            prevIng.qty += tot;
            prevIng.shift2Qty += s2;
            prevIng.shift1Qty += s1;
          } else {
            pTask.ingMap.set(ingKey, {
              code: node.code,
              name: node.name,
              unit,
              qty: tot,
              shift2Qty: s2,
              shift1Qty: s1,
              fromGyeCode: effGyeCode,
              fromGyeName: dispGyeName,
              category: node.category,
            });
          }
        }
      }

      // 2) 보관고(원재료) -> 불출 지시서 집계 / 작업실(완성품·반제품) -> 실별 작업지시서 집계
      if (isWarehouse) {
        if (tot > 0 && parentEntry) {
          const parentEffGyeCode =
            parentEntry.node.gyeCode === '5' &&
            parentEntry.node.category === '반제품' &&
            parentEntry.node.name.includes('(성형)')
              ? '6'
              : parentEntry.node.gyeCode;
          const parentDispGye =
            parentEffGyeCode === '6' && parentEntry.node.gyeCode === '5'
              ? '성형장(김밥성형)'
              : formatDisplayGyeName(parentEffGyeCode, parentEntry.node.gyeName);
          const tGroup = classifyRoomGroup(parentEffGyeCode, parentDispGye);
          const whKey = `${effGyeCode}::${parentEffGyeCode}::${node.code}::${node.name}::${unit}`;
          const prevWh = whMap.get(whKey);
          if (prevWh) {
            prevWh.totalQty += tot;
            prevWh.shift2Qty += s2;
            prevWh.shift1Qty += s1;
            prevWh.usedInTasks.add(parentEntry.node.name);
          } else {
            whMap.set(whKey, {
              warehouseCode: effGyeCode,
              warehouseName: dispGyeName,
              targetGyeCode: parentEffGyeCode,
              targetGyeName: parentDispGye,
              targetRoomGroup: tGroup,
              code: node.code,
              name: node.name,
              unit,
              totalQty: tot,
              shift2Qty: s2,
              shift1Qty: s1,
              usedInTasks: new Set([parentEntry.node.name]),
            });
          }
        }
      } else {
        currentTaskKey = `${effGyeCode}::${node.code}::${node.name}::${unit}`;
        const prevTask = taskMap.get(currentTaskKey);
        if (prevTask) {
          prevTask.totalQty += tot;
          prevTask.shift2Qty += s2;
          prevTask.shift1Qty += s1;
          if (node.depth < prevTask.minDepth) prevTask.minDepth = node.depth;
          const prevUsed = prevTask.usedInMap.get(dem.productName);
          if (prevUsed) {
            prevUsed.qty += tot;
          } else {
            prevTask.usedInMap.set(dem.productName, {
              productName: dem.productName,
              qty: tot,
              eaQty: eaTotal,
            });
          }
        } else {
          const usedInMap = new Map<string, { productName: string; qty: number; eaQty: number }>();
          usedInMap.set(dem.productName, {
            productName: dem.productName,
            qty: tot,
            eaQty: eaTotal,
          });
          taskMap.set(currentTaskKey, {
            gyeCode: effGyeCode,
            gyeName: dispGyeName,
            roomGroup,
            code: node.code,
            name: node.name,
            category: node.category,
            unit,
            baseQty: node.baseQty,
            totalQty: tot,
            shift2Qty: s2,
            shift1Qty: s1,
            minDepth: node.depth,
            usedInMap,
            ingMap: new Map(),
          });
        }
      }

      stack.push({ node, s2, s1, taskKey: currentTaskKey });
    }
  }

  // 결과 정렬 및 반올림 (개·장·매는 정수 올림 처리, 2편+1편 합 일치)
  const rawRoomTasks: RoomTaskRow[] = Array.from(taskMap.entries())
    .map(([id, t]) => {
      const isIntUnit = INTEGER_UNITS.has((t.unit || '').trim());
      const shift2Qty = roundByUnit(t.shift2Qty, t.unit);
      const shift1Qty = roundByUnit(t.shift1Qty, t.unit);
      const totalQty = isIntUnit ? shift2Qty + shift1Qty : round3(t.totalQty);
      const batchCount = t.baseQty > 1 && totalQty > 0 ? round2(totalQty / t.baseQty) : null;
      const ingredients = Array.from(t.ingMap.values())
        .map((ing) => {
          const ingInt = INTEGER_UNITS.has((ing.unit || '').trim());
          const s2 = roundByUnit(ing.shift2Qty, ing.unit);
          const s1 = roundByUnit(ing.shift1Qty, ing.unit);
          return {
            ...ing,
            qty: ingInt ? s2 + s1 : round3(ing.qty),
            shift2Qty: s2,
            shift1Qty: s1,
          };
        })
        .sort((a, b) => b.qty - a.qty);

      let riceColorBadge: '흰밥' | '흑미밥' | '복합' | '빨간밥' | undefined;
      let riceColorRank: number | undefined;
      let estimatedMin: number | undefined;
      if (t.roomGroup === '성형장') {
        const ingText = ingredients.map((i) => i.name).join(' ');
        const rc = classifyFormingRiceColor(t.name, ingText);
        riceColorBadge = rc.badge;
        riceColorRank = rc.rank;
        estimatedMin = estimateFormingDurationMin(t.gyeCode, totalQty);
      }

      return {
        id,
        gyeCode: t.gyeCode,
        gyeName: t.gyeName,
        roomGroup: t.roomGroup,
        code: t.code,
        name: t.name,
        category: t.category,
        unit: t.unit,
        baseQty: t.baseQty,
        totalQty,
        shift2Qty,
        shift1Qty,
        batchCount,
        minDepth: t.minDepth,
        riceColorBadge,
        riceColorRank,
        estimatedMin,
        usedInProducts: Array.from(t.usedInMap.values())
          .map((u) => ({ ...u, qty: roundByUnit(u.qty, t.unit) }))
          .sort((a, b) => b.qty - a.qty),
        ingredients,
      };
    })
    .filter((t) => t.totalQty > 0);

  // 김밥포장(5)은 하위 김밥성형(6)의 밥 색상·순위를 그대로 상속하여 100% 동일 순서 보장
  const gimbapFormingColorByProduct = new Map<string, { badge: '흰밥' | '흑미밥' | '복합' | '빨간밥'; rank: number }>();
  for (const t of rawRoomTasks) {
    if (t.gyeCode === '6' && t.riceColorBadge && t.riceColorRank) {
      for (const u of t.usedInProducts) {
        gimbapFormingColorByProduct.set(u.productName, { badge: t.riceColorBadge, rank: t.riceColorRank });
      }
    }
  }
  for (const t of rawRoomTasks) {
    if (t.gyeCode === '5') {
      const pName = t.usedInProducts[0]?.productName;
      const inherited = pName ? gimbapFormingColorByProduct.get(pName) : undefined;
      if (inherited) {
        t.riceColorBadge = inherited.badge;
        t.riceColorRank = inherited.rank;
      }
    }
  }

  const roomTasks: RoomTaskRow[] = rawRoomTasks.sort((a, b) => {
      const gDiff = ROOM_GROUP_ORDER[a.roomGroup] - ROOM_GROUP_ORDER[b.roomGroup];
      if (gDiff !== 0) return gDiff;
      const subDiff = (SUB_GYE_ORDER[a.gyeCode] ?? 99) - (SUB_GYE_ORDER[b.gyeCode] ?? 99);
      if (subDiff !== 0) return subDiff;
      const cDiff = a.gyeName.localeCompare(b.gyeName, 'ko');
      if (cDiff !== 0) return cDiff;
      if (a.gyeCode === '152' && b.gyeCode === '152') {
        const riceDiff = getRicePrepOrder(a.name) - getRicePrepOrder(b.name);
        if (riceDiff !== 0) return riceDiff;
      }
      if (a.roomGroup === '성형장' && b.roomGroup === '성형장') {
        const rDiff = (a.riceColorRank || 9) - (b.riceColorRank || 9);
        if (rDiff !== 0) return rDiff;
        // 김밥성형(6)과 김밥포장(5)은 완제품 수주수량 기준으로 동일 순서 배치
        const eaA = a.usedInProducts.reduce((s, u) => s + u.eaQty, 0) || a.totalQty;
        const eaB = b.usedInProducts.reduce((s, u) => s + u.eaQty, 0) || b.totalQty;
        if (eaA !== eaB) return eaB - eaA;
      }
      return b.totalQty - a.totalQty;
    });

  const warehouseIssues: WarehouseIssueRow[] = Array.from(whMap.entries())
    .map(([id, w]) => {
      const isInt = INTEGER_UNITS.has((w.unit || '').trim());
      const shift2Qty = roundByUnit(w.shift2Qty, w.unit);
      const shift1Qty = roundByUnit(w.shift1Qty, w.unit);
      return {
        id,
        warehouseCode: w.warehouseCode,
        warehouseName: w.warehouseName,
        targetGyeCode: w.targetGyeCode,
        targetGyeName: w.targetGyeName,
        targetRoomGroup: w.targetRoomGroup,
        code: w.code,
        name: w.name,
        unit: w.unit,
        totalQty: isInt ? shift2Qty + shift1Qty : round3(w.totalQty),
        shift2Qty,
        shift1Qty,
        usedInTasks: Array.from(w.usedInTasks),
      };
    })
    .filter((w) => w.totalQty > 0)
    .sort((a, b) => {
      const wDiff = a.warehouseName.localeCompare(b.warehouseName, 'ko');
      if (wDiff !== 0) return wDiff;
      const tDiff = a.targetGyeName.localeCompare(b.targetGyeName, 'ko');
      if (tDiff !== 0) return tDiff;
      return b.totalQty - a.totalQty;
    });

  // 실별 요약 집계
  const roomSummaryMap = new Map<string, RoomSummaryRow>();
  for (const t of roomTasks) {
    const key = `${t.gyeCode}::${t.gyeName}`;
    const cur = roomSummaryMap.get(key) || {
      gyeCode: t.gyeCode,
      gyeName: t.gyeName,
      roomGroup: t.roomGroup,
      taskCount: 0,
      totalKg: 0,
      totalEa: 0,
    };
    cur.taskCount++;
    if (t.unit.toLowerCase() === 'kg') cur.totalKg = round2(cur.totalKg + t.totalQty);
    else if (t.unit === '개' || t.unit === '장') cur.totalEa = Math.round(cur.totalEa + t.totalQty);
    roomSummaryMap.set(key, cur);
  }

  const roomSummaries = Array.from(roomSummaryMap.values()).sort((a, b) => {
    const gDiff = ROOM_GROUP_ORDER[a.roomGroup] - ROOM_GROUP_ORDER[b.roomGroup];
    if (gDiff !== 0) return gDiff;
    const subDiff = (SUB_GYE_ORDER[a.gyeCode] ?? 99) - (SUB_GYE_ORDER[b.gyeCode] ?? 99);
    if (subDiff !== 0) return subDiff;
    return a.gyeName.localeCompare(b.gyeName, 'ko');
  });

  return {
    workDate,
    orderSourceDate,
    isFallbackDate,
    shiftFilter,
    summary: {
      totalOrderEa,
      shift2Ea,
      shift1Ea,
      orderedProductCount: productDemand.size,
      matchedProductCount,
      recipeMasterCount: activeRecipes.length,
      unmatchedProducts,
      roomCount: roomSummaries.length,
      taskCount: roomTasks.length,
      warehouseIssueCount: warehouseIssues.length,
    },
    roomSummaries,
    roomTasks,
    warehouseIssues,
  };
}

/**
 * 거래처별 최소/적정 발주 물량(MOQ · 차량 한도) 설정 및 비차단(Non-blocking) 판정 헬퍼
 *
 * 원칙:
 * - 절대 발주 확정·수량 입력·마감 체크를 차단하지 않는다.
 * - 마감 임박(60분 이내) 또는 결품 위험이 있으면 발주가 항상 최우선이다.
 * - 설정된 거래처에만 조용한 참고 배지로 노출한다.
 */

export interface SupplierMoqRule {
  /** 1회 발주 권장 최소 박스 수 (0/미설정이면 미적용) */
  minBoxes?: number;
  /** 1회 발주 권장 최대/차량 적재 한도 박스 수 (0/미설정이면 미적용) */
  maxBoxes?: number;
  /** 1회 발주 권장 최소 금액 (원, 0/미설정이면 미적용) */
  minAmount?: number;
  /** 짧은 참고 메모 (예: "차량 공간 70b±", "최소발주 200롤") */
  note?: string;
}

export interface SupplierMoqConfig {
  rules: Record<string, SupplierMoqRule>;
}

/** DB 비고에서 확인된 실제 거래처 제약만 기본 시드로 포함 */
export const DEFAULT_SUPPLIER_MOQ_CONFIG: SupplierMoqConfig = {
  rules: {
    상지인터내쇼날: {
      minBoxes: 65,
      maxBoxes: 75,
      note: '1회 70박스± (차량 공간)',
    },
    대동전산폼: {
      minBoxes: 5,
      note: '최소발주 5박스(200롤)',
    },
  },
};

function normName(s?: string): string {
  return String(s || '')
    .replace(/\s+/g, '')
    .toLowerCase();
}

export function resolveSupplierMoqRule(
  supplier: string,
  config?: SupplierMoqConfig | null
): { key: string; rule: SupplierMoqRule } | null {
  const rules = config?.rules;
  if (!rules) return null;
  const raw = String(supplier || '').trim();
  if (!raw) return null;

  if (rules[raw]) {
    const r = rules[raw];
    if ((r.minBoxes || 0) > 0 || (r.maxBoxes || 0) > 0 || (r.minAmount || 0) > 0) {
      return { key: raw, rule: r };
    }
    return null;
  }

  const target = normName(raw);
  for (const [k, r] of Object.entries(rules)) {
    if (!((r.minBoxes || 0) > 0 || (r.maxBoxes || 0) > 0 || (r.minAmount || 0) > 0)) {
      continue;
    }
    const nk = normName(k);
    if (!nk) continue;
    if (target === nk || (nk.length >= 2 && target.includes(nk)) || (target.length >= 2 && nk.includes(target))) {
      return { key: k, rule: r };
    }
  }
  return null;
}

export type SupplierMoqStatus =
  | 'ok'
  | 'under_boxes'
  | 'under_amount'
  | 'under_both'
  | 'over_max';

export interface SupplierMoqEvaluation {
  ruleKey: string;
  rule: SupplierMoqRule;
  status: SupplierMoqStatus;
  totalBoxes: number;
  totalAmount: number;
  missingBoxes: number;
  missingAmount: number;
  overBoxes: number;
  shortLabel: string;
  detailLabel: string;
  /** 마감 임박 또는 결품 위험으로 발주를 미루면 안 되는 상태 */
  orderFirst: boolean;
  /** 여유 상황에서만 '다음 발주일 이월 검토 가능' 표시 */
  canSuggestDefer: boolean;
}

function fmtWonCompact(amt: number): string {
  const n = Math.round(amt);
  if (n >= 10000) {
    const man = Math.round((n / 10000) * 10) / 10;
    return `₩${man}만`;
  }
  return `₩${n.toLocaleString()}`;
}

export function evaluateSupplierMoq(params: {
  ruleKey: string;
  rule: SupplierMoqRule;
  totalBoxes: number;
  totalAmount: number;
  hasUrgentShortage: boolean;
  isCutoffImminent: boolean;
}): SupplierMoqEvaluation {
  const { ruleKey, rule, totalBoxes, totalAmount, hasUrgentShortage, isCutoffImminent } = params;
  const minBoxes = Math.max(0, Number(rule.minBoxes) || 0);
  const maxBoxes = Math.max(0, Number(rule.maxBoxes) || 0);
  const minAmount = Math.max(0, Number(rule.minAmount) || 0);

  const underBoxes = minBoxes > 0 && totalBoxes < minBoxes;
  const underAmount = minAmount > 0 && totalAmount < minAmount;
  const overMax = maxBoxes > 0 && totalBoxes > maxBoxes;

  const missingBoxes = underBoxes ? Math.max(0, Math.ceil(minBoxes - totalBoxes)) : 0;
  const missingAmount = underAmount ? Math.max(0, Math.round(minAmount - totalAmount)) : 0;
  const overBoxes = overMax ? Math.max(0, Math.ceil(totalBoxes - maxBoxes)) : 0;

  let status: SupplierMoqStatus = 'ok';
  if (underBoxes && underAmount) status = 'under_both';
  else if (underBoxes) status = 'under_boxes';
  else if (underAmount) status = 'under_amount';
  else if (overMax) status = 'over_max';

  const orderFirst = hasUrgentShortage || isCutoffImminent;
  const isUnder = status === 'under_boxes' || status === 'under_amount' || status === 'under_both';

  let shortLabel = '';
  let detailLabel = '';

  if (status === 'over_max') {
    shortLabel = `${totalBoxes}b / 한도 ${maxBoxes}b (+${overBoxes}b)`;
    detailLabel = `차량 한도(${maxBoxes}b) 대비 ${overBoxes}b 초과`;
  } else if (status === 'under_both') {
    shortLabel = `${totalBoxes}b/${minBoxes}b · ${fmtWonCompact(totalAmount)}/${fmtWonCompact(minAmount)}`;
    detailLabel = `권장 최소치 대비 ${missingBoxes}b · ${fmtWonCompact(missingAmount)} 부족`;
  } else if (status === 'under_boxes') {
    shortLabel = `${totalBoxes}b / 최소 ${minBoxes}b (-${missingBoxes}b)`;
    detailLabel = `권장 최소 물량(${minBoxes}b) 대비 ${missingBoxes}b 부족`;
  } else if (status === 'under_amount') {
    shortLabel = `${fmtWonCompact(totalAmount)} / 최소 ${fmtWonCompact(minAmount)}`;
    detailLabel = `권장 최소 금액(${fmtWonCompact(minAmount)}) 대비 ${fmtWonCompact(missingAmount)} 부족`;
  } else {
    const rangeTxt =
      minBoxes > 0 && maxBoxes > 0
        ? `${minBoxes}~${maxBoxes}b`
        : minBoxes > 0
        ? `${minBoxes}b+`
        : minAmount > 0
        ? `${fmtWonCompact(minAmount)}+`
        : '';
    shortLabel = `${totalBoxes}b 적정${rangeTxt ? ` (${rangeTxt})` : ''}`;
    detailLabel = rule.note || '권장 발주 기준 충족';
  }

  return {
    ruleKey,
    rule,
    status,
    totalBoxes,
    totalAmount,
    missingBoxes,
    missingAmount,
    overBoxes,
    shortLabel,
    detailLabel,
    orderFirst,
    canSuggestDefer: isUnder && !orderFirst,
  };
}

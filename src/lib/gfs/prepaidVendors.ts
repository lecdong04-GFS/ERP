export type PrepaidVendorGroup = 'eprinting' | 'raw';
export type PrepaidUnitMode = 'roll' | 'boxBag';
export type PrepaidRiskLevel = 'danger' | 'warn' | 'ok' | 'none';

export interface PrepaidVendorItemDef {
  key: string;
  group: PrepaidVendorGroup;
  vendorNo: number;
  vendorName: string;
  productId: number;
  productCode: string;
  displayName: string;
  unitMode: PrepaidUnitMode;
  pieceUnitLabel: string;
  defaultDeliveryCycle: string;
  shiftFieldLabel: string;
  defaultShiftStatus: string;
}

export interface PrepaidMetaEntry {
  shiftStatus?: string;
  deliveryCycle?: string;
  note?: string;
  updatedAt?: string;
  updatedBy?: string;
}

export interface PrepaidMetaStore {
  /** date(YYYY-MM-DD) -> itemKey -> shiftStatus */
  dailyShift: Record<string, Record<string, string>>;
  /** itemKey -> persistent cycle / note overrides */
  itemConfig: Record<string, PrepaidMetaEntry>;
  /** user-added custom prepaid items */
  customItems: PrepaidVendorItemDef[];
  /** removed default item keys */
  removedKeys: string[];
}

/**
 * 선지급업체 재고 및 일 사용량 — 통합 마스터 (9개 업체 · 36개 품목)
 * - 이프린팅(e-printing): 22종 (롤 단위)
 * - 선지급 원재료 8개사: 14종 (박스/봉·통·병 단위)
 */
export const PREPAID_VENDOR_ITEMS: PrepaidVendorItemDef[] = [
  // ── 이프린팅 (22종) ───────────────────────────────────────────
  {
    key: 'ep-01',
    group: 'eprinting',
    vendorNo: 1,
    vendorName: '이프린팅',
    productId: 397,
    productCode: '30003604',
    displayName: '삼각)전주비빔',
    unitMode: 'roll',
    pieceUnitLabel: '롤',
    defaultDeliveryCycle: 'D-2',
    shiftFieldLabel: '금일 2편 완료',
    defaultShiftStatus: 'X',
  },
  {
    key: 'ep-02',
    group: 'eprinting',
    vendorNo: 1,
    vendorName: '이프린팅',
    productId: 1560,
    productCode: 'SUB-2612-0001',
    displayName: '삼각)스팸마요',
    unitMode: 'roll',
    pieceUnitLabel: '롤',
    defaultDeliveryCycle: 'D-2',
    shiftFieldLabel: '금일 2편 완료',
    defaultShiftStatus: 'X',
  },
  {
    key: 'ep-03',
    group: 'eprinting',
    vendorNo: 1,
    vendorName: '이프린팅',
    productId: 395,
    productCode: '30003561',
    displayName: '더큰)스팸김치볶음밥',
    unitMode: 'roll',
    pieceUnitLabel: '롤',
    defaultDeliveryCycle: 'D-2',
    shiftFieldLabel: '금일 2편 완료',
    defaultShiftStatus: 'X',
  },
  {
    key: 'ep-04',
    group: 'eprinting',
    vendorNo: 1,
    vendorName: '이프린팅',
    productId: 399,
    productCode: '30003718',
    displayName: '더큰)들기름묵은지참치',
    unitMode: 'roll',
    pieceUnitLabel: '롤',
    defaultDeliveryCycle: 'D-2',
    shiftFieldLabel: '금일 2편 완료',
    defaultShiftStatus: 'X',
  },
  {
    key: 'ep-05',
    group: 'eprinting',
    vendorNo: 1,
    vendorName: '이프린팅',
    productId: 394,
    productCode: '30003577',
    displayName: '더큰)스팸계란볶음밥',
    unitMode: 'roll',
    pieceUnitLabel: '롤',
    defaultDeliveryCycle: 'D-2',
    shiftFieldLabel: '금일 2편 완료',
    defaultShiftStatus: 'X',
  },
  {
    key: 'ep-06',
    group: 'eprinting',
    vendorNo: 1,
    vendorName: '이프린팅',
    productId: 393,
    productCode: '30003542',
    displayName: '더큰)리챔참치마요',
    unitMode: 'roll',
    pieceUnitLabel: '롤',
    defaultDeliveryCycle: 'D-2',
    shiftFieldLabel: '금일 2편 완료',
    defaultShiftStatus: 'X',
  },
  {
    key: 'ep-07',
    group: 'eprinting',
    vendorNo: 1,
    vendorName: '이프린팅',
    productId: 1163,
    productCode: '30003769',
    displayName: '커플)곱창김참치&비빔밥',
    unitMode: 'roll',
    pieceUnitLabel: '롤',
    defaultDeliveryCycle: 'D-2',
    shiftFieldLabel: '금일 2편 완료',
    defaultShiftStatus: 'X',
  },
  {
    key: 'ep-08',
    group: 'eprinting',
    vendorNo: 1,
    vendorName: '이프린팅',
    productId: 904,
    productCode: 'RM-2611-1354',
    displayName: '더큰)찜닭에당면',
    unitMode: 'roll',
    pieceUnitLabel: '롤',
    defaultDeliveryCycle: 'D-2',
    shiftFieldLabel: '금일 2편 완료',
    defaultShiftStatus: 'X',
  },
  {
    key: 'ep-09',
    group: 'eprinting',
    vendorNo: 1,
    vendorName: '이프린팅',
    productId: 1124,
    productCode: '30003761',
    displayName: '디핑)시장꼬마김밥',
    unitMode: 'roll',
    pieceUnitLabel: '롤',
    defaultDeliveryCycle: 'D-2',
    shiftFieldLabel: '금일 2편 완료',
    defaultShiftStatus: 'X',
  },
  {
    key: 'ep-10',
    group: 'eprinting',
    vendorNo: 1,
    vendorName: '이프린팅',
    productId: 1562,
    productCode: 'SUB-2612-0003',
    displayName: '디핑)참치마요꼬마김밥',
    unitMode: 'roll',
    pieceUnitLabel: '롤',
    defaultDeliveryCycle: 'D-2',
    shiftFieldLabel: '금일 2편 완료',
    defaultShiftStatus: 'X',
  },
  {
    key: 'ep-11',
    group: 'eprinting',
    vendorNo: 1,
    vendorName: '이프린팅',
    productId: 405,
    productCode: '30003316',
    displayName: '혜자)돌아온명불허전',
    unitMode: 'roll',
    pieceUnitLabel: '롤',
    defaultDeliveryCycle: 'D-2',
    shiftFieldLabel: '금일 2편 완료',
    defaultShiftStatus: 'X',
  },
  {
    key: 'ep-12',
    group: 'eprinting',
    vendorNo: 1,
    vendorName: '이프린팅',
    productId: 1403,
    productCode: '90000131',
    displayName: '이달의 도시락 10월',
    unitMode: 'roll',
    pieceUnitLabel: '롤',
    defaultDeliveryCycle: 'D-2',
    shiftFieldLabel: '금일 2편 완료',
    defaultShiftStatus: 'X',
  },
  {
    key: 'ep-13',
    group: 'eprinting',
    vendorNo: 1,
    vendorName: '이프린팅',
    productId: 591,
    productCode: 'GFS-20261102-017',
    displayName: '혜자)통등심돈까스&치킨까스',
    unitMode: 'roll',
    pieceUnitLabel: '롤',
    defaultDeliveryCycle: 'D-2',
    shiftFieldLabel: '금일 2편 완료',
    defaultShiftStatus: 'X',
  },
  {
    key: 'ep-14',
    group: 'eprinting',
    vendorNo: 1,
    vendorName: '이프린팅',
    productId: 406,
    productCode: '30003398',
    displayName: '혜자)갈비양념제육',
    unitMode: 'roll',
    pieceUnitLabel: '롤',
    defaultDeliveryCycle: 'D-2',
    shiftFieldLabel: '금일 2편 완료',
    defaultShiftStatus: 'X',
  },
  {
    key: 'ep-15',
    group: 'eprinting',
    vendorNo: 1,
    vendorName: '이프린팅',
    productId: 590,
    productCode: '30003636',
    displayName: '혜자)두툼돈까스&순창제육',
    unitMode: 'roll',
    pieceUnitLabel: '롤',
    defaultDeliveryCycle: 'D-2',
    shiftFieldLabel: '금일 2편 완료',
    defaultShiftStatus: 'X',
  },
  {
    key: 'ep-16',
    group: 'eprinting',
    vendorNo: 1,
    vendorName: '이프린팅',
    productId: 903,
    productCode: 'RM-2611-1353',
    displayName: '이달의 도시락 11월',
    unitMode: 'roll',
    pieceUnitLabel: '롤',
    defaultDeliveryCycle: 'D-2',
    shiftFieldLabel: '금일 2편 완료',
    defaultShiftStatus: 'X',
  },
  {
    key: 'ep-17',
    group: 'eprinting',
    vendorNo: 1,
    vendorName: '이프린팅',
    productId: 396,
    productCode: '30003152',
    displayName: 'NEW뭘좋아할지몰라',
    unitMode: 'roll',
    pieceUnitLabel: '롤',
    defaultDeliveryCycle: 'D-2',
    shiftFieldLabel: '금일 2편 완료',
    defaultShiftStatus: 'X',
  },
  {
    key: 'ep-18',
    group: 'eprinting',
    vendorNo: 1,
    vendorName: '이프린팅',
    productId: 390,
    productCode: 'PM-00020',
    displayName: '혜자)반반제육도시락',
    unitMode: 'roll',
    pieceUnitLabel: '롤',
    defaultDeliveryCycle: 'D-2',
    shiftFieldLabel: '금일 2편 완료',
    defaultShiftStatus: 'X',
  },
  {
    key: 'ep-19',
    group: 'eprinting',
    vendorNo: 1,
    vendorName: '이프린팅',
    productId: 409,
    productCode: '30003595',
    displayName: '혜자)두부구이&김치제육',
    unitMode: 'roll',
    pieceUnitLabel: '롤',
    defaultDeliveryCycle: 'D-2',
    shiftFieldLabel: '금일 2편 완료',
    defaultShiftStatus: 'X',
  },
  {
    key: 'ep-20',
    group: 'eprinting',
    vendorNo: 1,
    vendorName: '이프린팅',
    productId: 1561,
    productCode: 'SUB-2612-0002',
    displayName: '이벤트)에드)BBQ치킨도시락',
    unitMode: 'roll',
    pieceUnitLabel: '롤',
    defaultDeliveryCycle: 'D-2',
    shiftFieldLabel: '금일 2편 완료',
    defaultShiftStatus: 'X',
  },
  {
    key: 'ep-21',
    group: 'eprinting',
    vendorNo: 1,
    vendorName: '이프린팅',
    productId: 402,
    productCode: '30003423',
    displayName: '슈퍼)착한제육비빔밥',
    unitMode: 'roll',
    pieceUnitLabel: '롤',
    defaultDeliveryCycle: 'D-2',
    shiftFieldLabel: '금일 2편 완료',
    defaultShiftStatus: 'X',
  },
  {
    key: 'ep-22',
    group: 'eprinting',
    vendorNo: 1,
    vendorName: '이프린팅',
    productId: 401,
    productCode: '30003576',
    displayName: '슈퍼)착한제육덮밥',
    unitMode: 'roll',
    pieceUnitLabel: '롤',
    defaultDeliveryCycle: 'D-2',
    shiftFieldLabel: '금일 2편 완료',
    defaultShiftStatus: 'X',
  },

  // ── 선지급 원재료 8개사 (14종) ─────────────────────────────────
  {
    key: 'raw-01',
    group: 'raw',
    vendorNo: 2,
    vendorName: '진주햄',
    productId: 70,
    productCode: 'RM-00008',
    displayName: '[냉장] 골드88세절K(1kg*10봉)',
    unitMode: 'boxBag',
    pieceUnitLabel: '봉',
    defaultDeliveryCycle: '월~토',
    shiftFieldLabel: '익일 2편밀어주기',
    defaultShiftStatus: 'O',
  },
  {
    key: 'raw-02',
    group: 'raw',
    vendorNo: 2,
    vendorName: '진주햄',
    productId: 71,
    productCode: 'RM-00009',
    displayName: '[냉장] 알뜰주부진주줄줄이(1kg*10봉)',
    unitMode: 'boxBag',
    pieceUnitLabel: '봉',
    defaultDeliveryCycle: '월~토',
    shiftFieldLabel: '익일 2편밀어주기',
    defaultShiftStatus: 'O',
  },
  {
    key: 'raw-03',
    group: 'raw',
    vendorNo: 3,
    vendorName: 'CJ제일제당',
    productId: 179,
    productCode: 'RM-00035',
    displayName: '[냉동] 크레잇꼬마돈카츠(1kg(90ea)*8봉)',
    unitMode: 'boxBag',
    pieceUnitLabel: '봉',
    defaultDeliveryCycle: '월~토',
    shiftFieldLabel: '익일 2편밀어주기',
    defaultShiftStatus: 'X',
  },
  {
    key: 'raw-04',
    group: 'raw',
    vendorNo: 3,
    vendorName: 'CJ제일제당',
    productId: 278,
    productCode: '30001140',
    displayName: '[상온] 대두유(18L*통)',
    unitMode: 'boxBag',
    pieceUnitLabel: '통',
    defaultDeliveryCycle: '월~토',
    shiftFieldLabel: '익일 2편밀어주기',
    defaultShiftStatus: 'O(계량실)',
  },
  {
    key: 'raw-05',
    group: 'raw',
    vendorNo: 3,
    vendorName: 'CJ제일제당',
    productId: 864,
    productCode: 'RM-2611-1314',
    displayName: '[상온]해찬들고추장(14kg)',
    unitMode: 'boxBag',
    pieceUnitLabel: '통',
    defaultDeliveryCycle: '월~토',
    shiftFieldLabel: '익일 2편밀어주기',
    defaultShiftStatus: 'O',
  },
  {
    key: 'raw-06',
    group: 'raw',
    vendorNo: 4,
    vendorName: '다미푸드텍',
    productId: 43,
    productCode: 'RM-00001',
    displayName: '[냉장] 쌈장마요소스(3KG*5EA)',
    unitMode: 'boxBag',
    pieceUnitLabel: '봉',
    defaultDeliveryCycle: '화/목/토',
    shiftFieldLabel: '익일 2편밀어주기',
    defaultShiftStatus: 'O',
  },
  {
    key: 'raw-07',
    group: 'raw',
    vendorNo: 4,
    vendorName: '다미푸드텍',
    productId: 44,
    productCode: '30003367',
    displayName: '[냉장] 잡채용소스_JH (3kg*5ea)',
    unitMode: 'boxBag',
    pieceUnitLabel: '봉',
    defaultDeliveryCycle: '화/목/토',
    shiftFieldLabel: '익일 2편밀어주기',
    defaultShiftStatus: 'O',
  },
  {
    key: 'raw-08',
    group: 'raw',
    vendorNo: 4,
    vendorName: '다미푸드텍',
    productId: 45,
    productCode: '20194666',
    displayName: '[냉장] 카츠도시락용소스 (3kg*5ea)',
    unitMode: 'boxBag',
    pieceUnitLabel: '봉',
    defaultDeliveryCycle: '화/목/토',
    shiftFieldLabel: '익일 2편밀어주기',
    defaultShiftStatus: 'O',
  },
  {
    key: 'raw-09',
    group: 'raw',
    vendorNo: 4,
    vendorName: '다미푸드텍',
    productId: 42,
    productCode: '30002904',
    displayName: '[냉장] 할라피뇨칠리소스(3kg*5ea)',
    unitMode: 'boxBag',
    pieceUnitLabel: '봉',
    defaultDeliveryCycle: '화/목/토',
    shiftFieldLabel: '익일 2편밀어주기',
    defaultShiftStatus: 'O',
  },
  {
    key: 'raw-10',
    group: 'raw',
    vendorNo: 5,
    vendorName: '정원식품',
    productId: 670,
    productCode: 'GFS-20261102-025',
    displayName: '[상온] 메추리알장조림(1.7kg*10ea)',
    unitMode: 'boxBag',
    pieceUnitLabel: '봉',
    defaultDeliveryCycle: '화/목/토',
    shiftFieldLabel: '익일 2편밀어주기',
    defaultShiftStatus: 'O',
  },
  {
    key: 'raw-11',
    group: 'raw',
    vendorNo: 6,
    vendorName: 'SPC(삼립)',
    productId: 225,
    productCode: '30003715',
    displayName: '[냉동] 핫도그번 ((1봉*6EA)*6봉))',
    unitMode: 'boxBag',
    pieceUnitLabel: '봉',
    defaultDeliveryCycle: 'D-2',
    shiftFieldLabel: '익일 2편밀어주기',
    defaultShiftStatus: 'X',
  },
  {
    key: 'raw-12',
    group: 'raw',
    vendorNo: 7,
    vendorName: '사조대림',
    productId: 1412,
    productCode: 'PO-RM-20261123-65',
    displayName: '[상온]참치액(900g*10ea)',
    unitMode: 'boxBag',
    pieceUnitLabel: '병',
    defaultDeliveryCycle: '목',
    shiftFieldLabel: '익일 2편밀어주기',
    defaultShiftStatus: 'O',
  },
  {
    key: 'raw-13',
    group: 'raw',
    vendorNo: 8,
    vendorName: '으뜸농산',
    productId: 1511,
    productCode: 'MAT-995121-011',
    displayName: '[냉장]무첨가단무지(3kg*4ea)',
    unitMode: 'boxBag',
    pieceUnitLabel: '봉',
    defaultDeliveryCycle: 'D-2',
    shiftFieldLabel: '익일 2편밀어주기',
    defaultShiftStatus: '',
  },
  {
    key: 'raw-14',
    group: 'raw',
    vendorNo: 9,
    vendorName: 'NS유통',
    productId: 1587,
    productCode: '30003810',
    displayName: '[냉동] 동원)동그랑땡(710g*10봉)',
    unitMode: 'boxBag',
    pieceUnitLabel: '봉',
    defaultDeliveryCycle: '화/금',
    shiftFieldLabel: '익일 2편밀어주기',
    defaultShiftStatus: '',
  },
];

export const PREPAID_META_SNAPSHOT_KEY = 'prepaid_vendor_meta_v1';

export function round1(v: number): number {
  return Math.round((v || 0) * 10) / 10;
}

export function round2(v: number): number {
  return Math.round((v || 0) * 100) / 100;
}

export function splitBoxAndPiece(
  totalPieceQty: number,
  boxQty: number,
  unitMode: PrepaidUnitMode,
): { box: number; piece: number } {
  const safeQty = Math.max(0, Number(totalPieceQty) || 0);
  if (unitMode === 'roll' || boxQty <= 1) {
    return { box: 0, piece: round2(safeQty) };
  }
  const box = Math.floor(safeQty / boxQty + 1e-9);
  const piece = round2(Math.max(0, safeQty - box * boxQty));
  return { box, piece };
}

export function formatNum(v: number): string {
  const r = Math.round(v * 10) / 10;
  if (Math.abs(r - Math.round(r)) < 1e-6) return String(Math.round(r));
  return r.toFixed(1);
}

export function formatPrepaidQty(
  totalPieceQty: number,
  boxQty: number,
  unitMode: PrepaidUnitMode,
  pieceUnitLabel: string,
): string {
  const safeQty = Number(totalPieceQty) || 0;
  if (safeQty <= 0) {
    return unitMode === 'roll' ? `0 ${pieceUnitLabel}` : `0`;
  }
  if (unitMode === 'roll' || boxQty <= 1) {
    const label = unitMode === 'roll' ? '롤' : pieceUnitLabel;
    return `${formatNum(safeQty)} ${label}`;
  }
  const { box, piece } = splitBoxAndPiece(safeQty, boxQty, unitMode);
  const parts: string[] = [];
  if (box > 0) parts.push(`${box.toLocaleString()}박스`);
  if (piece > 0) parts.push(`${formatNum(piece)}${pieceUnitLabel}`);
  return parts.length > 0 ? parts.join(' ') : '0';
}

export function calcStockDays(currentQty: number, dailyUsage: number): number | null {
  if (!Number.isFinite(dailyUsage) || dailyUsage <= 0) return null;
  if (!Number.isFinite(currentQty) || currentQty <= 0) return 0;
  return round1(currentQty / dailyUsage);
}

export function getRiskLevel(stockDays: number | null, currentQty: number): PrepaidRiskLevel {
  if (stockDays === null) {
    return currentQty <= 0 ? 'warn' : 'none';
  }
  if (stockDays < 3) return 'danger';
  if (stockDays < 5) return 'warn';
  return 'ok';
}

export function isUncoveredUrgent(
  stockDays: number | null,
  projectedStockDays: number | null,
  currentQty: number,
  pendingBox: number,
): boolean {
  if (stockDays === null) return currentQty <= 0 && pendingBox <= 0;
  if (stockDays >= 3) return false;
  if (projectedStockDays !== null && projectedStockDays >= 3) return false;
  return true;
}

import { escapeHtml } from '@/lib/sanitize';

export interface ReceivingLedgerItem {
  orderDate: string;      // 발주일 또는 입고일 (YYYY-MM-DD)
  productName: string;    // 원재료명
  spec: string;           // 규격
  unit: string;           // 단위 (box 등)
  totalQty: number;       // 총입하량
  shortageQty?: number;   // 미입하량 (0이면 공란)
  expiryDate?: string;    // 유통기한
  carTemp?: string;       // 차량온도
  markStatus?: string;    // 표시사항 ('O' | 'X' | '')
  lookStatus?: string;    // 외관상태 ('O' | 'X' | '')
  carClean?: string;      // 차량청결 ('O' | 'X' | '')
  totalJudge?: string;    // 종합판정 ('O' | 'X' | '적' | '부' | '')
  remark?: string;        // 비고 (공급업체명)
  carNo?: string;         // 차량번호 (수기 기재용 공란 기본)
  logisticsGroup?: string; // 합차 물류 그룹명 (선택)
  warehouse?: string;     // 보관창고/온도대 (냉동/냉장/상온 등, 선택)
  deviationNote?: string; // 이탈사항 (자동/수기)
  receiveStatus?: 'done' | 'partial' | 'pending'; // 입고 진행 상태 표시
}

export interface StorageTempInfo {
  key: 'frozen' | 'chilled1' | 'chilled2' | 'chilled' | 'ambient' | 'sub' | 'other';
  label: string;
  rank: number;
}

/**
 * 창고명(warehouse) 또는 품목명(productName)에서 보관 온도대 및 세부 보관장소 판별
 * — 합차 묶음 안에서 냉동(1) → 냉장1(2) → 냉장2(2.5) → 냉장(2.8) → 상온(3) → 부자재(4) 순서로 정렬
 */
export function resolveStorageTemp(
  warehouse?: string,
  productName?: string
): StorageTempInfo {
  const wh = String(warehouse || '').replace(/\s+/g, '');
  const nm = String(productName || '').replace(/\s+/g, '');

  const check = (src: string): StorageTempInfo | null => {
    if (!src) return null;
    if (src.includes('냉동')) return { key: 'frozen', label: '냉동', rank: 1 };
    if (src.includes('냉장1')) return { key: 'chilled1', label: '냉장1', rank: 2 };
    if (src.includes('냉장2')) return { key: 'chilled2', label: '냉장2', rank: 2.5 };
    if (src.includes('냉장')) return { key: 'chilled', label: '냉장', rank: 2.8 };
    if (src.includes('부자재') || src.includes('포장')) return { key: 'sub', label: '부자재', rank: 4 };
    if (src.includes('상온') || src.includes('실온')) {
      return { key: 'ambient', label: '상온', rank: 3 };
    }
    return null;
  };

  return check(wh) || check(nm) || { key: 'ambient', label: '상온', rank: 3 };
}

export interface LogisticsGroupInfo {
  key: string;
  label: string;
  shortTag: string;
  rank: number;
}

/**
 * 거래처명(및 선택적 비고)으로부터 실제 합차(공동배송) 물류 그룹 판별
 * — 입고관리대장에서 같은 차량으로 실어 오는 업체끼리 자동 묶어 출력하기 위함
 */
export function resolveLogisticsGroup(
  partnerName?: string,
  partnerRemark?: string
): LogisticsGroupInfo {
  const n = String(partnerName || '').replace(/\s+/g, '');
  const r = String(partnerRemark || '').replace(/\s+/g, '');
  const both = `${n} ${r}`;

  if (
    both.includes('네트웍스') ||
    /더원씨푸드|롯데웰푸드|만전식품|삼성웰스토리|엠아이|이너피스|이레팜|디와이|천안fs|천안FS|한울|현대그린푸드|후레시미트|후레쉬미트|흥선|SG&P|에스지앤피|골드필름|두레|성경|아이투알|정우|케미코/i.test(n)
  ) {
    return { key: 'networks', label: '네트웍스(합차)', shortTag: '네트웍스', rank: 1 };
  }
  if (
    both.includes('금행') ||
    /농심태경|다미푸드텍|동방푸드마스타|일미농수산|제이아이|청학|푸른원/.test(n)
  ) {
    return { key: 'geumhaeng', label: '금행물류(합차)', shortTag: '금행', rank: 2 };
  }
  if (
    both.includes('CJ·사조') ||
    both.includes('CJ물류') ||
    /씨제이|CJ제일제당|\(CJ\)|엠디에스|사조대림|사조오양|사조/i.test(n)
  ) {
    return { key: 'cj_sajo', label: 'CJ·사조(합차)', shortTag: 'CJ·사조', rank: 3 };
  }
  if (
    both.includes('한성·진주') ||
    both.includes('한성물류') ||
    /한성기업|한성|진주햄/i.test(n)
  ) {
    return { key: 'hansung_jinju', label: '한성·진주햄(합차)', shortTag: '한성·진주', rank: 4 };
  }
  if (
    both.includes('이우유통') ||
    /이우유통|매일유업|반찬단지/.test(n)
  ) {
    return { key: 'iwoo', label: '이우유통(합차)', shortTag: '이우', rank: 5 };
  }
  if (both.includes('진보물류') || /그래도푸드/.test(n)) {
    return { key: 'jinbo', label: '진보물류', shortTag: '진보', rank: 6 };
  }
  if (/대상/.test(n)) {
    return { key: 'daesang', label: '대상(합차)', shortTag: '대상', rank: 7 };
  }
  return { key: `single:${n || 'etc'}`, label: partnerName || '단독', shortTag: '', rank: 8 };
}

export interface ReceivingLedgerPrintOptions {
  writtenDate: string; // 작성일자 YYYY-MM-DD
  items: ReceivingLedgerItem[];
  rowsPerPage?: number;
  /** 마지막 장에 수기 기록용 빈 양식 1장을 추가할지 여부 (기본: true) */
  includeBlankPage?: boolean;
}

function formatKoreanDateFull(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(ymd || '').trim());
  if (!m) return ymd || '';
  return `${m[1]}년 ${Number(m[2])}월 ${Number(m[3])}일`;
}

function formatMonthDay(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(ymd || '').trim());
  if (!m) return ymd || '';
  return `${Number(m[2])}월 ${Number(m[3])}일`;
}

function formatJudgeHtml(judge?: string): string {
  const v = String(judge || '').trim();
  if (v === 'O' || v === '적' || v === '합격') {
    return '<span class="judge-selected">적</span> / <span class="judge-dim">부</span>';
  }
  if (v === 'X' || v === '부' || v === '불합격') {
    return '<span class="judge-dim">적</span> / <span class="judge-fail">부</span>';
  }
  return '적 / 부';
}

const SPEC_UNIT_RE = '(?:kg|g|ml|l|ea|pk|p|장|매|롤|봉|개입|개|캔|팩|줄|통|병|box|박스|inch|mm|cm|m|mic)';
const NUM_RE = '\\d{1,3}(?:,\\d{3})*(?:\\.\\d+)?|\\d+(?:\\.\\d+)?';

/**
 * 맨 끝의 균형 잡힌 (...) 또는 [...] 블록을 추출 (중첩 괄호 및 여분의 닫는 괄호 허용)
 */
function popTrailingBalancedGroup(input: string): { rest: string; inner: string } | null {
  const s = input.trim();
  if (!s) return null;
  let end = s.length - 1;
  // 비정상 중복 닫힘 예: ((1봉*6EA)*6봉))
  while (end > 0 && s[end] === ')' && s[end - 1] === ')') {
    const opens = (s.match(/\(/g) || []).length;
    const closes = (s.match(/\)/g) || []).length;
    if (closes > opens) end--;
    else break;
  }
  const closeCh = s[end];
  const openCh = closeCh === ')' ? '(' : closeCh === ']' ? '[' : '';
  if (!openCh) return null;

  let depth = 0;
  for (let i = end; i >= 0; i--) {
    if (s[i] === closeCh) depth++;
    else if (s[i] === openCh) {
      depth--;
      if (depth === 0) {
        return {
          rest: s.slice(0, i).trim(),
          inner: s.slice(i + 1, end).trim(),
        };
      }
    }
  }
  return null;
}

function looksLikeSpecToken(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  if (new RegExp(`^\\d{3,4}$`).test(t)) return true; // (1000), (1500), (3000), (4000) 롤 매수
  if (new RegExp(`(?:${NUM_RE})\\s*${SPEC_UNIT_RE}`, 'i').test(t)) return true;
  if (new RegExp(`^(?:${NUM_RE})\\s*[*xX×]\\s*(?:${NUM_RE})(?:\\s*${SPEC_UNIT_RE})?$`, 'i').test(t)) return true;
  return false;
}

/**
 * GFS 품목명에서 뒤에 붙은 규격(중량·입수·치수·롤수 등)을 분리해
 * 원재료명 칸에는 순수 품목명만, 규격 칸에는 규격만 깔끔하게 표시
 */
export function splitLedgerNameAndSpec(
  rawName: string,
  existingSpec?: string
): { name: string; spec: string } {
  const src = String(rawName || '').trim().replace(/\s+/g, ' ');
  const fbSpec = String(existingSpec || '').trim();
  if (!src) return { name: '', spec: fbSpec };

  const specParts: string[] = [];
  let work = src;
  let tailNote = '';

  // 1) 맨 끝 꼬리표 보존: [PP], -S&P, -한성, 업무용, ★, (D-2) 등
  const mTail = work.match(
    /(\s*(?:\[(?:PP|PET|PS|냉동|냉장|상온|실온)\]|-(?:리뉴얼|한성|반찬단지|대림|이우유통|NS유통|금행|변경|저염|고급|S&P)|업무용|행복한맛남|★|\(D-\d+\)))\s*$/i
  );
  if (mTail && mTail.index !== undefined && mTail.index > 0) {
    tailNote = mTail[1].trim();
    work = work.slice(0, mTail.index).trim();
  }

  // 2) 괄호 뒤에 곱셈 배수가 바로 붙은 형태: 예) (5kg)*3
  const mParenMult = work.match(
    new RegExp(`^(.*?)\\s*\\(([^()]*\\d+\\s*${SPEC_UNIT_RE}[^()]*)\\)\\s*([*xX×]\\s*(?:${NUM_RE})\\s*${SPEC_UNIT_RE}?)\\s*$`, 'i')
  );
  if (mParenMult && mParenMult[1].trim()) {
    work = mParenMult[1].trim();
    specParts.unshift(`${mParenMult[2].trim()}${mParenMult[3].replace(/\s+/g, '')}`);
  }

  // 3) 반복 추출: 맨 끝 괄호 규격(중첩 포함) · 이어붙은 수량/입수 · 공백 구분 규격
  for (let iter = 0; iter < 5; iter++) {
    // 3a) 끝 괄호/대괄호 규격 그룹
    const grp = popTrailingBalancedGroup(work);
    if (grp && grp.rest && looksLikeSpecToken(grp.inner)) {
      work = grp.rest;
      specParts.unshift(grp.inner.replace(/\s*\*\s*/g, '*'));
      continue;
    }

    // 3b) 공백 유무 무관, 괄호 바깥 뒤쪽 규격 (콤마 천단위 포함: 1,000매*1봉, 100ea*32봉, 1,000개입)
    const mTrail = work.match(
      new RegExp(
        `^(.*?)(?:\\s+|(?<=\\))|(?<=\\])|(?<=mm))((?:(?:${NUM_RE})\\s*${SPEC_UNIT_RE}(?:\\s*[*xX×/]\\s*(?:${NUM_RE})\\s*${SPEC_UNIT_RE}?)*)|(?:(?:${NUM_RE})\\s*개입)|(?:(?:${NUM_RE})\\s*[*xX×]\\s*(?:${NUM_RE})))\\s*$`,
        'i'
      )
    );
    if (mTrail && mTrail[1].trim() && !/^\[\S+\]$/.test(mTrail[1].trim()) && mTrail[1].trim().length >= 2) {
      work = mTrail[1].replace(/[/_-]+$/, '').trim();
      specParts.unshift(mTrail[2].trim().replace(/\s*\*\s*/g, '*'));
      continue;
    }

    // 3c) 공백 없이 붙은 중량·배수 규격 (예: 국내산들기름1.8L*6, 더진한고추장돼지불고기2kg, 숯불갈비맛소스_2kg)
    const mCompact = work.match(
      new RegExp(
        `^(.*?)[_\\s]*((?:${NUM_RE})\\s*(?:kg|g|ml|l)(?:\\s*[*xX×]\\s*(?:${NUM_RE})\\s*${SPEC_UNIT_RE}?)?)(?:\\s*(pk|p|ea))?\\s*$`,
        'i'
      )
    );
    if (mCompact && mCompact[1].trim().length >= 3) {
      const baseSpec = mCompact[2].trim().replace(/\s*\*\s*/g, '*');
      const suffix = mCompact[3] ? mCompact[3].trim() : '';
      const compactSpec = suffix ? `${baseSpec} ${suffix}` : baseSpec;
      work = mCompact[1].replace(/[_]+$/, '').trim();
      const baseNorm = baseSpec.toLowerCase().replace(/\s+/g, '');
      const dup = specParts.some((sp) => sp.toLowerCase().replace(/\s+/g, '').includes(baseNorm));
      if (!dup) specParts.unshift(compactSpec);
      continue;
    }

    // 3d) 규격을 떼어낸 뒤 남는 꼬리 접미사 정리 (예: ...2.5kg(냉장)BOX, ...PK, ...1/2김(...)PK)
    if (specParts.length > 0) {
      const cleaned = work
        .replace(/\s*\((?:냉동|냉장|상온|실온|원)\)\s*(?:BOX|PK)?$/i, '')
        .replace(/\s*BOX$/i, '')
        .replace(/\s*PK$/i, '')
        .replace(/\s*\/\s*$/, '')
        .trim();
      if (cleaned !== work && cleaned.length >= 2) {
        work = cleaned;
        continue;
      }
    }

    break;
  }

  // 4) 규격을 떼고 남은 이름 안에 '1곽-1000장/74*57mm' 같은 치수·단위가 끝부분에 붙어 있으면 마저 분리
  const mSlashDim = work.match(
    new RegExp(`^(.*?)\\s*/\\s*((?:${NUM_RE})\\s*[*xX×]\\s*(?:${NUM_RE})\\s*(?:mm|cm|inch)?)\\s*$`, 'i')
  );
  if (mSlashDim && mSlashDim[1].trim().length >= 2) {
    work = mSlashDim[1].trim();
    specParts.unshift(mSlashDim[2].trim());
  }

  // 5) 남은 규격이 있다면 기존 이름 꼬리표 복원
  if (specParts.length > 0) {
    // 예: '두레)바란小(1곽-1000장)' → 괄호 안의 중복 매수도 깔끔히 규격으로 합칠지 유지할지
    const cleanName = tailNote
      ? tailNote.startsWith('-')
        ? `${work}${tailNote}`.trim()
        : `${work} ${tailNote}`.trim()
      : work;
    const dedupSpecs = specParts.filter((sp, idx) => {
      if (idx === 0 && specParts.length > 1) {
        const norm = sp.toLowerCase().replace(/\s+/g, '');
        return !specParts.slice(1).some((later) => later.toLowerCase().replace(/\s+/g, '').includes(norm));
      }
      return true;
    });
    return {
      name: cleanName,
      spec: dedupSpecs.join(' '),
    };
  }

  return { name: src, spec: fbSpec };
}

function formatOx(val?: string): string {
  const v = String(val || '').trim().toUpperCase();
  if (v === 'O') return 'O';
  if (v === 'X') return '<span style="color:#dc2626;font-weight:900;">X</span>';
  return '';
}

/**
 * GFS-S-600-01 원.부자재입고관리대장 A4 가로 인쇄 HTML 생성
 */
export function buildReceivingLedgerPrintHtml(options: ReceivingLedgerPrintOptions): string {
  const rowsPerPage = options.rowsPerPage ?? 13;
  // 합차(공동배송) 물류 그룹 → 보관온도(냉동→냉장→상온) → 거래처명 → 품목명 순으로 자동 정렬
  const items = [...(options.items || [])].sort((a, b) => {
    const ga = resolveLogisticsGroup(a.remark, a.logisticsGroup);
    const gb = resolveLogisticsGroup(b.remark, b.logisticsGroup);
    const ta = resolveStorageTemp(a.warehouse, a.productName);
    const tb = resolveStorageTemp(b.warehouse, b.productName);
    return (
      ga.rank - gb.rank ||
      ga.key.localeCompare(gb.key, 'ko') ||
      ta.rank - tb.rank ||
      String(a.remark || '').localeCompare(String(b.remark || ''), 'ko') ||
      String(a.productName || '').localeCompare(String(b.productName || ''), 'ko')
    );
  });
  const writtenDateKo = formatKoreanDateFull(options.writtenDate);

  const chunks: ReceivingLedgerItem[][] = [];
  for (let i = 0; i < items.length; i += rowsPerPage) {
    chunks.push(items.slice(i, i + rowsPerPage));
  }
  if (chunks.length === 0) {
    chunks.push([]);
  } else if (options.includeBlankPage !== false) {
    // 항상 마지막에 미예정·누락 입고 수기 기록용 빈 양식 1장 추가
    chunks.push([]);
  }

  const totalPages = chunks.length;

  const pagesHtml = chunks
    .map((chunk, pageIdx) => {
      const pageNo = pageIdx + 1;

      // 본문 13행 고정 (남은 행은 빈 행)
      const paddedRows: Array<ReceivingLedgerItem | null> = [...chunk];
      while (paddedRows.length < rowsPerPage) {
        paddedRows.push(null);
      }

      let prevGroupKey = '';
      let prevTempKey = '';
      const bodyRowsHtml = paddedRows
        .map((r) => {
          if (!r) {
            return `
              <tr class="data-row">
                <td class="c">&nbsp;</td>
                <td></td>
                <td></td>
                <td class="c"></td>
                <td class="c qty-cell"></td>
                <td class="c qty-cell"></td>
                <td class="c"></td>
                <td class="c"></td>
                <td class="c"></td>
                <td class="c"></td>
                <td class="c"></td>
                <td class="c">적 / 부</td>
                <td class="c"></td>
                <td></td>
              </tr>
            `;
          }

          const shortageText =
            typeof r.shortageQty === 'number' && r.shortageQty > 0
              ? r.shortageQty.toLocaleString()
              : '';

          const statusBadgeHtml =
            r.receiveStatus === 'done'
              ? '<span class="st-badge st-done">✓입고</span>'
              : r.receiveStatus === 'partial'
              ? '<span class="st-badge st-part">부분</span>'
              : '';
          const rowStatusClass =
            r.receiveStatus === 'done'
              ? 'row-done'
              : r.receiveStatus === 'partial'
              ? 'row-part'
              : '';

          const grp = resolveLogisticsGroup(r.remark, r.logisticsGroup);
          const temp = resolveStorageTemp(r.warehouse, r.productName);
          const isGroupStart = prevGroupKey !== '' && prevGroupKey !== grp.key;
          const isFirstRowOfGroup = prevGroupKey !== grp.key;
          const isTempChangeInGroup = !isFirstRowOfGroup && prevTempKey !== '' && prevTempKey !== temp.key;
          const isFirstRowOfTemp = isFirstRowOfGroup || prevTempKey !== temp.key;
          prevGroupKey = grp.key;
          prevTempKey = temp.key;
          const lgTagHtml =
            isFirstRowOfGroup && grp.shortTag
              ? `<span class="lg-tag lg-${escapeHtml(grp.key)}">${escapeHtml(grp.shortTag)}</span>`
              : '';
          const tempTagHtml = isFirstRowOfTemp
            ? `<span class="tp-tag tp-${escapeHtml(temp.key)}">${escapeHtml(temp.label)}</span>`
            : '';

          const split = splitLedgerNameAndSpec(r.productName, r.spec);
          return `
            <tr class="data-row ${rowStatusClass} ${isGroupStart ? 'group-divider' : isTempChangeInGroup ? 'temp-divider' : ''}">
              <td class="c">${escapeHtml(formatMonthDay(r.orderDate))}</td>
              <td class="name-cell" title="${escapeHtml(r.productName)}">${statusBadgeHtml}${tempTagHtml}${escapeHtml(split.name)}</td>
              <td class="c spec-cell" title="${escapeHtml(split.spec)}">${escapeHtml(split.spec)}</td>
              <td class="c">${escapeHtml(r.unit || 'box')}</td>
              <td class="c qty-cell">${Number(r.totalQty || 0).toLocaleString()}</td>
              <td class="c qty-cell">${escapeHtml(shortageText)}</td>
              <td class="c mono">${escapeHtml(r.expiryDate || '')}</td>
              <td class="c mono">${escapeHtml(r.carTemp || '')}</td>
              <td class="c">${formatOx(r.markStatus)}</td>
              <td class="c">${formatOx(r.lookStatus)}</td>
              <td class="c">${formatOx(r.carClean)}</td>
              <td class="c">${formatJudgeHtml(r.totalJudge)}</td>
              <td class="c mono">${escapeHtml(r.carNo || '')}</td>
              <td class="c remark-cell">${lgTagHtml}${escapeHtml(r.remark || '')}</td>
            </tr>
          `;
        })
        .join('');

      // 해당 페이지의 이탈사항 자동 추출 (불량 X 또는 미입하 발생 시)
      const deviations = chunk
        .filter(
          (r) =>
            r.totalJudge === 'X' ||
            r.totalJudge === '부' ||
            r.markStatus === 'X' ||
            r.lookStatus === 'X' ||
            r.carClean === 'X' ||
            (typeof r.shortageQty === 'number' && r.shortageQty > 0) ||
            Boolean(r.deviationNote)
        )
        .slice(0, 4);

      const devRowsHtml = Array.from({ length: 4 })
        .map((_, idx) => {
          const d = deviations[idx];
          if (!d) {
            return `
              <tr class="dev-row">
                <td>&nbsp;</td>
                <td></td>
                <td></td>
                <td class="c"></td>
                <td class="c"></td>
              </tr>
            `;
          }
          const reasons: string[] = [];
          if (d.deviationNote) reasons.push(d.deviationNote);
          if (typeof d.shortageQty === 'number' && d.shortageQty > 0) {
            reasons.push(`미입하 ${d.shortageQty}${d.unit || 'box'}`);
          }
          if (d.markStatus === 'X') reasons.push('표시사항 불량');
          if (d.lookStatus === 'X') reasons.push('외관상태 불량');
          if (d.carClean === 'X') reasons.push('차량청결 불량');
          if ((d.totalJudge === 'X' || d.totalJudge === '부') && reasons.length === 0) {
            reasons.push('입고검사 부적합');
          }
          return `
            <tr class="dev-row">
              <td>${escapeHtml(d.productName)}</td>
              <td>${escapeHtml(reasons.join(', '))}</td>
              <td></td>
              <td class="c"></td>
              <td class="c"></td>
            </tr>
          `;
        })
        .join('');

      return `
        <section class="page-section">
          <!-- 상단 문서 헤더 -->
          <table class="header-table">
            <tr>
              <td class="doc-meta-cell">
                <table class="doc-meta-inner">
                  <tr>
                    <th>문서번호</th>
                    <td class="mono-bold">GFS-S-600-01</td>
                  </tr>
                  <tr>
                    <th>제정일자</th>
                    <td>2017.11.17</td>
                  </tr>
                  <tr>
                    <th>개정일자</th>
                    <td>2018.05.25</td>
                  </tr>
                </table>
              </td>
              <td class="title-cell">
                <div class="title-main">원·부자재 입고관리대장</div>
                <div class="title-sub">RECEIVING INSPECTION LEDGER · HACCP QUALITY RECORD</div>
              </td>
              <td class="sign-wrap-cell">
                <table class="sign-inner">
                  <tr>
                    <th rowspan="2" class="sign-vertical">결<br/>재</th>
                    <th>작 성</th>
                    <th>검 토</th>
                    <th>승 인</th>
                  </tr>
                  <tr>
                    <td class="sign-box"></td>
                    <td class="sign-box"></td>
                    <td class="sign-box"></td>
                  </tr>
                </table>
              </td>
            </tr>
          </table>

          <!-- 메타 정보 줄 -->
          <div class="meta-bar">
            <div class="meta-left">
              <span class="meta-chip">작성일자</span>
              <span class="meta-date">${escapeHtml(writtenDateKo)}</span>
            </div>
            <div class="meta-right">
              <span>▣ 범례: <b>양호 [O]</b> · <b>불량 [X]</b></span>
              <span>▣ 점검주기: <b>입고시</b></span>
              <span class="meta-page">Page <b>${pageNo}</b> / ${totalPages}</span>
            </div>
          </div>

          <!-- 본문 14열 테이블 -->
          <table class="main-table">
            <thead>
              <tr>
                <th style="width:5.0%;">발주일</th>
                <th style="width:25.0%;">원 &nbsp; 재 &nbsp; 료 &nbsp; 명</th>
                <th style="width:10.0%;">규 격</th>
                <th style="width:3.5%;">단위</th>
                <th style="width:5.5%;">총입하량</th>
                <th style="width:5.0%;">미입하량</th>
                <th style="width:7.0%;">유통기한</th>
                <th style="width:5.0%;">차량온도</th>
                <th style="width:4.5%;">표시사항</th>
                <th style="width:4.5%;">외관상태</th>
                <th style="width:4.5%;">차량청결</th>
                <th style="width:5.0%;">종합판정</th>
                <th style="width:7.0%;">차량번호</th>
                <th style="width:8.5%;">비 고</th>
              </tr>
            </thead>
            <tbody>
              ${bodyRowsHtml}
            </tbody>
          </table>

          <!-- 하단 이탈사항 표 (4행) -->
          <table class="dev-table">
            <thead>
              <tr>
                <th style="width:20%;">원재료명 (이탈 품목)</th>
                <th style="width:24%;">이 탈 사 항</th>
                <th style="width:36%;">조 치 내 역 &nbsp; 및 &nbsp; 결 과</th>
                <th style="width:10%;">완료일자</th>
                <th style="width:10%;">확인자</th>
              </tr>
            </thead>
            <tbody>
              ${devRowsHtml}
            </tbody>
          </table>

          <!-- 하단 점검 기준 각주 (2열 균형 배치) -->
          <div class="footnote">
            <div class="footnote-grid">
              <div><b>1) 농산물</b> : 이물, 부패냉해, 표면건조, 고르기, 온도상태, 중량미달, 선도불량, 표시사항, 외관상태, 이미이취, 규격준수, 표면상태</div>
              <div><b>2) 냉장제품</b> : 온도상태, 중량부족, 이물혼입, 포장불량, 표시사항, 성상상태, 유통기한, 규격준수, 이미이취, 차량온도(0~10℃)</div>
              <div><b>3) 냉동제품</b> : 온도상태, 중량부족, 이물혼입, 포장불량, 표시사항, 성상상태, 유통기한, 규격준수, 이미이취, 차량온도(-18℃이하)</div>
              <div><b>4) 상온제품</b> : 온도상태, 중량부족, 이물혼입, 포장불량, 표시사항, 성상상태, 유통기한, 규격준수, 이미이취, 포장/제품상태</div>
            </div>
          </div>
        </section>
      `;
    })
    .join('');

  return `<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8" />
  <title>원.부자재입고관리대장 (GFS-S-600-01)_${escapeHtml(options.writtenDate)}</title>
  <style>
    @page {
      size: A4 landscape;
      margin: 8mm 10mm;
    }
    * {
      box-sizing: border-box;
      font-family: 'Malgun Gothic', 'Apple SD Gothic Neo', 'Noto Sans KR', sans-serif;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    html, body {
      margin: 0;
      padding: 0;
      color: #0f172a;
      font-size: 10.5px;
      background: #e2e8f0;
    }
    body {
      padding: 14px 12px 28px;
    }
    .no-print {
      display: flex;
      justify-content: space-between;
      align-items: center;
      background: #0f172a;
      color: #fff;
      padding: 10px 16px;
      border-radius: 10px;
      margin: 0 auto 14px;
      width: 297mm;
      max-width: 100%;
      font-size: 12.5px;
      box-shadow: 0 4px 16px rgba(15, 23, 42, 0.18);
    }

    /* A4 가로(297mm × 210mm) 실물 미리보기 시트 (상하 8mm, 좌우 10mm 균등 여백) */
    .page-section {
      width: 297mm;
      height: 210mm;
      padding: 8mm 10mm;
      margin: 0 auto 18px;
      background: #fff;
      box-shadow: 0 8px 28px rgba(15, 23, 42, 0.14);
      border-radius: 2px;
      display: flex;
      flex-direction: column;
      page-break-after: always;
      break-after: page;
    }
    .page-section:last-of-type {
      page-break-after: auto;
      break-after: auto;
      margin-bottom: 0;
    }

    /* 상단 헤더 (높이 19mm 고정, 3영역 완전 정렬) */
    .header-table {
      width: 100%;
      height: 19mm;
      border-collapse: collapse;
      border: 1.5px solid #0f172a;
      flex: 0 0 auto;
    }
    .header-table > tbody > tr > td {
      padding: 0;
      vertical-align: stretch;
      border: none;
    }
    .doc-meta-cell {
      width: 58mm;
      border-right: 1px solid #0f172a !important;
    }
    .doc-meta-inner {
      width: 100%;
      height: 100%;
      border-collapse: collapse;
    }
    .doc-meta-inner tr + tr th,
    .doc-meta-inner tr + tr td {
      border-top: 0.75px solid #475569;
    }
    .doc-meta-inner th,
    .doc-meta-inner td {
      padding: 0 4px;
      font-size: 9.5px;
      text-align: center;
      height: 6.2mm;
    }
    .doc-meta-inner th {
      background: #e8eef5;
      font-weight: 800;
      color: #1e293b;
      width: 20mm;
      border-right: 0.75px solid #475569;
    }
    .mono-bold {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-weight: 800;
      letter-spacing: 0.3px;
    }

    .title-cell {
      text-align: center !important;
      vertical-align: middle !important;
      background: #ffffff;
    }
    .title-main {
      font-size: 21px;
      font-weight: 900;
      letter-spacing: 3px;
      color: #0f172a;
      line-height: 1.15;
    }
    .title-sub {
      margin-top: 2px;
      font-size: 7.5px;
      font-weight: 700;
      letter-spacing: 1.6px;
      color: #64748b;
    }

    .sign-wrap-cell {
      width: 60mm;
      border-left: 1px solid #0f172a !important;
    }
    .sign-inner {
      width: 100%;
      height: 100%;
      border-collapse: collapse;
    }
    .sign-inner th,
    .sign-inner td {
      text-align: center;
      font-size: 9.5px;
      padding: 0;
    }
    .sign-inner th {
      background: #e8eef5;
      font-weight: 800;
      color: #1e293b;
      height: 5.8mm;
      border-bottom: 0.75px solid #475569;
      border-left: 0.75px solid #475569;
    }
    .sign-inner th.sign-vertical {
      width: 7mm;
      border-left: none;
      border-bottom: none;
      line-height: 1.35;
    }
    .sign-inner td.sign-box {
      height: 13.2mm;
      border-left: 0.75px solid #475569;
      width: 17.6mm;
    }

    /* 메타 정보 바 (높이 7mm) */
    .meta-bar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      height: 7mm;
      padding: 0 1px;
      font-size: 10.5px;
      color: #1e293b;
      flex: 0 0 auto;
    }
    .meta-left {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .meta-chip {
      display: inline-block;
      background: #0f172a;
      color: #fff;
      font-size: 9px;
      font-weight: 800;
      padding: 1.5px 6px;
      border-radius: 3px;
      letter-spacing: 0.5px;
    }
    .meta-date {
      font-weight: 900;
      font-size: 11px;
      color: #0f172a;
    }
    .meta-right {
      display: flex;
      align-items: center;
      gap: 16px;
      font-size: 10px;
    }
    .meta-page {
      display: inline-block;
      background: #f1f5f9;
      border: 0.75px solid #94a3b8;
      border-radius: 3px;
      padding: 1px 7px;
      font-size: 9.5px;
      color: #0f172a;
    }

    /* 본문 13열 테이블 (정확히 118.5mm: 헤더 8mm + 13행 × 8.5mm) */
    .main-table,
    .dev-table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
      border: 1.5px solid #0f172a;
    }
    .main-table {
      flex: 1 1 auto;
    }
    .main-table th,
    .main-table td,
    .dev-table th,
    .dev-table td {
      border: 0.75px solid #475569;
      padding: 0 5px;
      font-size: 10px;
      vertical-align: middle;
    }
    .main-table thead th {
      background: #e8eef5;
      color: #0f172a;
      font-weight: 800;
      text-align: center;
      white-space: nowrap;
      height: 8mm;
      border-bottom: 1.25px solid #0f172a;
    }
    .data-row td {
      height: 8.5mm;
    }
    .main-table tbody tr:nth-child(even) td {
      background: #f8fafc;
    }
    .main-table tbody tr.row-done td {
      background: #ecfdf5 !important;
    }
    .main-table tbody tr.row-part td {
      background: #fffbeb !important;
    }
    .st-badge {
      display: inline-block;
      font-size: 8px;
      font-weight: 900;
      padding: 0.5px 4px;
      border-radius: 3px;
      margin-right: 4px;
      vertical-align: middle;
      line-height: 1.3;
      letter-spacing: -0.2px;
    }
    .st-done {
      background: #059669;
      color: #fff;
      border: 0.75px solid #047857;
    }
    .st-part {
      background: #d97706;
      color: #fff;
      border: 0.75px solid #b45309;
    }
    .st-wait {
      background: #fff;
      color: #475569;
      border: 0.75px solid #94a3b8;
    }
    .meta-status {
      background: #f1f5f9;
      border: 0.75px solid #cbd5e1;
      border-radius: 3px;
      padding: 1px 7px;
      font-size: 9.5px;
    }
    .st-txt-done { color: #047857; }
    .st-txt-part { color: #b45309; }
    .st-txt-wait { color: #475569; }
    .main-table tbody tr.group-divider td {
      border-top: 2px solid #0f172a !important;
    }
    .main-table tbody tr.temp-divider td {
      border-top: 1.5px dashed #64748b !important;
    }
    .tp-tag {
      display: inline-block;
      font-size: 7.5px;
      font-weight: 900;
      padding: 0 3px;
      border-radius: 2px;
      margin-right: 3px;
      vertical-align: middle;
      line-height: 1.25;
      border: 0.6px solid #64748b;
    }
    .tp-frozen { background: #e0f2fe; border-color: #0284c7; color: #0c4a6e; }
    .tp-chilled1 { background: #ccfbf1; border-color: #0d9488; color: #134e4a; }
    .tp-chilled2 { background: #cffafe; border-color: #0891b2; color: #164e63; }
    .tp-chilled { background: #ccfbf1; border-color: #0d9488; color: #134e4a; }
    .tp-ambient { background: #fef3c7; border-color: #b45309; color: #78350f; }
    .tp-sub { background: #f3e8ff; border-color: #7c3aed; color: #4c1d95; }
    .tp-other { background: #f1f5f9; border-color: #94a3b8; color: #334155; }
    .lg-tag {
      display: inline-block;
      font-size: 7.5px;
      font-weight: 900;
      padding: 0 3px;
      border-radius: 2px;
      margin-right: 3px;
      vertical-align: middle;
      line-height: 1.25;
      border: 0.6px solid #64748b;
      background: #e2e8f0;
      color: #0f172a;
    }
    .lg-networks { background: #dbeafe; border-color: #3b82f6; color: #1e3a8a; }
    .lg-geumhaeng { background: #fef3c7; border-color: #d97706; color: #78350f; }
    .lg-hansung { background: #e0e7ff; border-color: #6366f1; color: #312e81; }
    .lg-cj_sajo { background: #ffedd5; border-color: #ea580c; color: #9a3412; }
    .lg-hansung_jinju { background: #e0e7ff; border-color: #6366f1; color: #312e81; }
    .lg-iwoo { background: #dcfce7; border-color: #16a34a; color: #14532d; }
    .lg-jinbo { background: #f3e8ff; border-color: #9333ea; color: #581c87; }
    .lg-daesang { background: #ffe4e6; border-color: #e11d48; color: #881337; }

    /* 하단 이탈사항 표 (정확히 33mm: 헤더 7mm + 4행 × 6.5mm) */
    .dev-table {
      margin-top: 2.5mm;
      flex: 0 0 auto;
    }
    .dev-table thead th {
      background: #e8eef5;
      color: #0f172a;
      font-weight: 800;
      text-align: center;
      white-space: nowrap;
      height: 7mm;
      border-bottom: 1.25px solid #0f172a;
    }
    .dev-row td {
      height: 6.5mm;
    }

    .c { text-align: center; white-space: nowrap; }
    .r { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; font-weight: 700; }
    .main-table td.qty-cell { font-size: 15px; font-variant-numeric: tabular-nums; font-weight: 800; color: #0f172a; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 9.5px; }
    .main-table td.name-cell { font-size: 12.8px; font-weight: 700; color: #0f172a; letter-spacing: -0.025em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .main-table td.spec-cell { font-size: 9.5px; text-align: center; color: #334155; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .remark-cell { color: #334155; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

    .judge-selected { font-weight: 900; color: #047857; text-decoration: underline; }
    .judge-fail { font-weight: 900; color: #dc2626; text-decoration: underline; }
    .judge-dim { color: #94a3b8; }

    /* 하단 점검 기준 각주 (2×2 균형 카드, 높이 ~11.5mm) */
    .footnote {
      margin-top: 2.2mm;
      padding: 4px 8px;
      background: #f8fafc;
      border: 0.75px solid #cbd5e1;
      border-radius: 3px;
      font-size: 8.4px;
      line-height: 1.45;
      color: #334155;
      flex: 0 0 auto;
    }
    .footnote-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      column-gap: 12px;
      row-gap: 1.5px;
    }
    .footnote b {
      color: #0f172a;
    }

    @media print {
      .no-print { display: none !important; }
      html, body {
        width: 100%;
        height: auto;
        margin: 0;
        padding: 0;
        background: #fff !important;
      }
      .page-section {
        width: 100%;
        height: 192mm;
        padding: 0;
        margin: 0;
        box-shadow: none;
        border-radius: 0;
      }
    }
  </style>
</head>
<body>
  <div class="no-print">
    <div>
      <b>📋 원·부자재 입고관리대장 (GFS-S-600-01)</b>
      <span style="margin-left:10px;font-size:11px;color:#cbd5e1;">작성일 ${escapeHtml(writtenDateKo)} · 총 ${items.length}품목 · ${totalPages}페이지</span>
    </div>
    <div style="display:flex;gap:8px;">
      <button onclick="window.print()" style="padding:6px 14px;border:none;border-radius:6px;background:#2563eb;color:#fff;font-weight:800;cursor:pointer;">인쇄 / PDF 저장</button>
      <button onclick="window.close()" style="padding:6px 12px;border:none;border-radius:6px;background:#475569;color:#fff;font-weight:700;cursor:pointer;">닫기</button>
    </div>
  </div>
  ${pagesHtml}
  <script>
    window.onload = function() {
      setTimeout(function() { window.print(); }, 400);
    };
  </script>
</body>
</html>`;
}


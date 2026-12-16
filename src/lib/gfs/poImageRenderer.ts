'use client';

export interface GfsPoItem {
  name: string;
  spec: string;
  unit: string;
  qty: number;
  unitPrice: number;
  deliveryDate: string; // MM-DD
}

export interface GfsPoDocumentData {
  orderDate: string; // YYYY-MM-DD
  supplier: string;
  issuer: string;
  showPrice: boolean;
  items: GfsPoItem[];
}

export const GFS_BUYER_INFO = {
  companyName: '(주)GFS',
  bizNo: '732-87-00559',
  ceoName: '이문규',
  address: '경상남도 거창군 가조면 석강3길 181',
  bizType: '',
  bizItem: '',
  phone: '',
} as const;

/** 품목명 문자열에서 규격(괄호 안 중량·입수 표기)을 자연스럽게 분리 */
export function splitNameAndSpec(rawName: string, explicitSpec?: string): { name: string; spec: string } {
  const trimmed = (rawName || '').trim();
  if (explicitSpec && explicitSpec.trim()) {
    return { name: trimmed, spec: explicitSpec.trim() };
  }
  const m = trimmed.match(/^(.*?)\s*\(([^()]*?(?:kg|g|ml|l|ea|pk|봉|개|매|롤|캔|팩|box|줄|통)[^()]*)\)\s*$/i);
  if (m && m[1].trim()) {
    return { name: m[1].trim(), spec: m[2].trim() };
  }
  return { name: trimmed, spec: '' };
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let s = text;
  while (s.length > 1 && ctx.measureText(s + '…').width > maxWidth) {
    s = s.slice(0, -1);
  }
  return s + '…';
}

/**
 * (주)GFS 공식 발주서 양식을 2x 고해상도 PNG Blob으로 렌더링 (외부 라이브러리 0개)
 * 카톡방 Ctrl+V / ⌘+V 바로 붙여넣기 및 이메일 첨부파일 저장용
 */
export async function renderGfsPoToPngBlob(doc: GfsPoDocumentData): Promise<Blob> {
  const scale = 2;
  const W = 920;
  const padX = 24;
  const padTop = 28;
  const padBottom = 28;
  const tableW = W - padX * 2;

  const titleH = 52;
  const headerBoxH = 160;
  const totalBarH = 34;
  const thH = 34;
  const rowH = 32;
  const minRows = Math.max(doc.items.length, 6);
  const H = padTop + titleH + headerBoxH + totalBarH + thH + minRows * rowH + padBottom;

  const canvas = document.createElement('canvas');
  canvas.width = W * scale;
  canvas.height = H * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');
  ctx.scale(scale, scale);

  const fontBase = '"Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans KR", sans-serif';

  // 배경 흰색
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, W, H);

  // 1. 제목: 발 주 서
  ctx.fillStyle = '#111827';
  ctx.font = `700 28px ${fontBase}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('발  주  서', W / 2, padTop + 22);

  // 2. 좌측 (발주일 / 거래처명 귀하 / 안내문) & 우측 (발주자 정보 박스)
  const topY = padTop + titleH;
  const leftW = 356;
  const rightX = padX + leftW + 12;
  const rightW = tableW - leftW - 12;

  // 좌측 발주일 + 밑줄
  ctx.fillStyle = '#111827';
  ctx.font = `400 15px ${fontBase}`;
  ctx.textAlign = 'center';
  ctx.fillText(doc.orderDate, padX + leftW / 2 - 12, topY + 46);

  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padX, topY + 62);
  ctx.lineTo(padX + leftW - 16, topY + 62);
  ctx.stroke();

  // 좌측 거래처명 귀하
  ctx.font = `700 19px ${fontBase}`;
  ctx.textAlign = 'center';
  ctx.fillText(truncateText(ctx, doc.supplier, leftW - 86), padX + (leftW - 56) / 2, topY + 90);
  ctx.font = `400 15px ${fontBase}`;
  ctx.textAlign = 'right';
  ctx.fillText('귀하', padX + leftW - 22, topY + 90);

  // 아래와 같이 발주합니다.
  ctx.textAlign = 'left';
  ctx.font = `400 14.5px ${fontBase}`;
  ctx.fillText('아래와 같이 발주합니다.', padX + 4, topY + 136);

  // 우측 발주자 테이블 (5행 × 32px = 160px)
  const bRowH = 32;
  const bY = topY;
  const labelStripW = 42;
  const subLabelW = 114;
  const valStart = rightX + labelStripW + subLabelW;
  const valW = rightW - labelStripW - subLabelW;
  const halfValW = Math.floor(valW / 2);
  const midLabelW = 76;

  ctx.strokeStyle = '#1F2937';
  ctx.lineWidth = 1;
  ctx.strokeRect(rightX, bY, rightW, headerBoxH);

  // 발주자 세로 구분선
  ctx.beginPath();
  ctx.moveTo(rightX + labelStripW, bY);
  ctx.lineTo(rightX + labelStripW, bY + headerBoxH);
  ctx.moveTo(valStart, bY);
  ctx.lineTo(valStart, bY + headerBoxH);
  ctx.stroke();

  // 가로선 4개
  for (let i = 1; i < 5; i++) {
    ctx.beginPath();
    ctx.moveTo(rightX + labelStripW, bY + i * bRowH);
    ctx.lineTo(rightX + rightW, bY + i * bRowH);
    ctx.stroke();
  }

  // 2열 분할되는 행 (row 1: 등록번호/성명, row 3: 업태/종목, row 4: 전화번호/발행자)
  const splitRows = [1, 3, 4];
  const col2X = valStart + halfValW - 14;
  for (const rIdx of splitRows) {
    const ry = bY + rIdx * bRowH;
    ctx.beginPath();
    ctx.moveTo(col2X, ry);
    ctx.lineTo(col2X, ry + bRowH);
    ctx.moveTo(col2X + midLabelW, ry);
    ctx.lineTo(col2X + midLabelW, ry + bRowH);
    ctx.stroke();
  }

  // 세로 '발 주 자'
  ctx.fillStyle = '#111827';
  ctx.font = `500 14px ${fontBase}`;
  ctx.textAlign = 'center';
  ctx.fillText('발', rightX + labelStripW / 2, bY + 42);
  ctx.fillText('주', rightX + labelStripW / 2, bY + 80);
  ctx.fillText('자', rightX + labelStripW / 2, bY + 118);

  const drawCellText = (
    text: string,
    x: number,
    y: number,
    w: number,
    h: number,
    align: 'left' | 'center' | 'right' = 'center',
    font = `400 13.5px ${fontBase}`
  ) => {
    ctx.font = font;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    const tx = align === 'left' ? x + 8 : align === 'right' ? x + w - 8 : x + w / 2;
    ctx.fillText(truncateText(ctx, text, w - 12), tx, y + h / 2);
  };

  // Row 0: 상호
  drawCellText('상호', rightX + labelStripW, bY, subLabelW, bRowH);
  drawCellText(GFS_BUYER_INFO.companyName, valStart, bY, valW, bRowH, 'center', `600 14px ${fontBase}`);
  // Row 1: 등록번호 / 성명
  drawCellText('등록번호', rightX + labelStripW, bY + bRowH, subLabelW, bRowH);
  drawCellText(GFS_BUYER_INFO.bizNo, valStart, bY + bRowH, col2X - valStart, bRowH);
  drawCellText('성명', col2X, bY + bRowH, midLabelW, bRowH);
  drawCellText(GFS_BUYER_INFO.ceoName, col2X + midLabelW, bY + bRowH, rightX + rightW - (col2X + midLabelW), bRowH);
  // Row 2: 사업장소재지
  drawCellText('사업장소재지', rightX + labelStripW, bY + bRowH * 2, subLabelW, bRowH);
  drawCellText(GFS_BUYER_INFO.address, valStart, bY + bRowH * 2, valW, bRowH, 'left');
  // Row 3: 업태 / 종목
  drawCellText('업태', rightX + labelStripW, bY + bRowH * 3, subLabelW, bRowH);
  drawCellText(GFS_BUYER_INFO.bizType, valStart, bY + bRowH * 3, col2X - valStart, bRowH);
  drawCellText('종목', col2X, bY + bRowH * 3, midLabelW, bRowH);
  drawCellText(GFS_BUYER_INFO.bizItem, col2X + midLabelW, bY + bRowH * 3, rightX + rightW - (col2X + midLabelW), bRowH);
  // Row 4: 전화번호 / 발행자
  drawCellText('전화번호', rightX + labelStripW, bY + bRowH * 4, subLabelW, bRowH);
  drawCellText(GFS_BUYER_INFO.phone, valStart, bY + bRowH * 4, col2X - valStart, bRowH);
  drawCellText('발행자', col2X, bY + bRowH * 4, midLabelW, bRowH);
  drawCellText(doc.issuer || '', col2X + midLabelW, bY + bRowH * 4, rightX + rightW - (col2X + midLabelW), bRowH, 'center', `600 13.5px ${fontBase}`);

  // 3. 합계금액 바
  const totalY = topY + headerBoxH;
  ctx.strokeRect(padX, totalY, tableW, totalBarH);
  const totalAmount = doc.items.reduce((s, it) => s + Math.round(it.qty * (it.unitPrice || 0)), 0);
  const totalLabel = doc.showPrice
    ? `합계금액: ₩${totalAmount.toLocaleString()} (부가세 별도)`
    : '합계금액: (표기안함)';
  drawCellText(totalLabel, padX + 12, totalY, tableW - 24, totalBarH, 'left', `500 14px ${fontBase}`);

  // 4. 품목 테이블
  const tblY = totalY + totalBarH;
  const cols = [
    { label: 'No', w: 54, align: 'center' as const },
    { label: '품목', w: 300, align: 'left' as const },
    { label: '규격', w: 146, align: 'left' as const },
    { label: '단위', w: 66, align: 'center' as const },
    { label: '수량', w: 72, align: 'right' as const },
    { label: '단가', w: 80, align: 'right' as const },
    { label: '발주금액', w: 94, align: 'right' as const },
    { label: '납기', w: 60, align: 'center' as const },
  ];
  // 마지막 컬럼 너비를 정확히 tableW에 맞춤
  const sumW = cols.slice(0, -1).reduce((s, c) => s + c.w, 0);
  cols[cols.length - 1].w = tableW - sumW;

  const fullTableH = thH + minRows * rowH;
  ctx.strokeRect(padX, tblY, tableW, fullTableH);

  // 헤더 행
  let cx = padX;
  for (let i = 0; i < cols.length; i++) {
    const col = cols[i];
    if (i > 0) {
      ctx.beginPath();
      ctx.moveTo(cx, tblY);
      ctx.lineTo(cx, tblY + fullTableH);
      ctx.stroke();
    }
    drawCellText(col.label, cx, tblY, col.w, thH, 'center', `600 13.5px ${fontBase}`);
    cx += col.w;
  }
  ctx.beginPath();
  ctx.moveTo(padX, tblY + thH);
  ctx.lineTo(padX + tableW, tblY + thH);
  ctx.stroke();

  // 데이터 행
  for (let r = 0; r < minRows; r++) {
    const ry = tblY + thH + r * rowH;
    if (r > 0) {
      ctx.beginPath();
      ctx.moveTo(padX, ry);
      ctx.lineTo(padX + tableW, ry);
      ctx.stroke();
    }
    const it = doc.items[r];
    if (!it) continue;

    const lineAmt = Math.round(it.qty * (it.unitPrice || 0));
    const vals = [
      String(r + 1),
      it.name,
      it.spec,
      it.unit || 'box',
      it.qty.toLocaleString(),
      doc.showPrice && it.unitPrice > 0 ? it.unitPrice.toLocaleString() : '',
      doc.showPrice && lineAmt > 0 ? lineAmt.toLocaleString() : '',
      it.deliveryDate || '',
    ];

    let x = padX;
    for (let c = 0; c < cols.length; c++) {
      drawCellText(
        vals[c],
        x,
        ry,
        cols[c].w,
        rowH,
        cols[c].align,
        c === 4 ? `600 13.5px ${fontBase}` : `400 13.5px ${fontBase}`
      );
      x += cols[c].w;
    }
  }

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('PNG 생성에 실패했습니다.'));
    }, 'image/png');
  });
}

function esc(s: string): string {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function buildGfsPoPrintHtml(doc: GfsPoDocumentData): string {
  const totalAmount = doc.items.reduce((s, it) => s + Math.round(it.qty * (it.unitPrice || 0)), 0);
  const totalText = doc.showPrice
    ? `합계금액: ₩${totalAmount.toLocaleString()} (부가세 별도)`
    : '합계금액: (표기안함)';
  const rowsHtml = doc.items
    .map((it, i) => {
      const amt = Math.round(it.qty * (it.unitPrice || 0));
      return `<tr>
        <td style="text-align:center">${i + 1}</td>
        <td>${esc(it.name)}</td>
        <td>${esc(it.spec)}</td>
        <td style="text-align:center">${esc(it.unit || 'box')}</td>
        <td style="text-align:right;font-weight:700">${it.qty.toLocaleString()}</td>
        <td style="text-align:right">${doc.showPrice && it.unitPrice > 0 ? it.unitPrice.toLocaleString() : ''}</td>
        <td style="text-align:right">${doc.showPrice && amt > 0 ? amt.toLocaleString() : ''}</td>
        <td style="text-align:center">${esc(it.deliveryDate)}</td>
      </tr>`;
    })
    .join('');

  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>발주서_${esc(doc.supplier)}_${esc(doc.orderDate)}</title>
<style>
  @page { size: A4 portrait; margin: 14mm; }
  body { font-family: "Malgun Gothic", "Apple SD Gothic Neo", sans-serif; color: #111; margin: 0; }
  h1 { text-align: center; font-size: 26px; letter-spacing: 0.35em; margin: 0 0 16px; }
  .top { display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; }
  .left { flex: 0 0 38%; padding-bottom: 8px; }
  .date { text-align: center; font-size: 14px; border-bottom: 1px solid #333; padding-bottom: 6px; margin-bottom: 14px; }
  .recip { display: flex; justify-content: space-between; align-items: baseline; padding: 0 12px; margin-bottom: 24px; }
  .recip b { font-size: 18px; }
  .sub { font-size: 13.5px; }
  table { width: 100%; border-collapse: collapse; }
  .buyer { flex: 1; }
  .buyer td { border: 1px solid #222; padding: 5px 8px; font-size: 12.5px; }
  .buyer .vlabel { width: 32px; text-align: center; line-height: 2; }
  .buyer .k { text-align: center; width: 92px; }
  .total-bar { border: 1px solid #222; border-top: 1px solid #222; padding: 6px 12px; font-size: 13px; margin-top: -1px; }
  .items th, .items td { border: 1px solid #222; padding: 6px 7px; font-size: 12.5px; }
  .items th { font-weight: 600; text-align: center; background: #fff; }
</style></head><body>
  <h1>발 주 서</h1>
  <div class="top">
    <div class="left">
      <div class="date">${esc(doc.orderDate)}</div>
      <div class="recip"><span></span><b>${esc(doc.supplier)}</b><span>귀하</span></div>
      <div class="sub">아래와 같이 발주합니다.</div>
    </div>
    <table class="buyer">
      <tr><td rowspan="5" class="vlabel">발<br>주<br>자</td><td class="k">상호</td><td colspan="3" style="text-align:center;font-weight:600">${GFS_BUYER_INFO.companyName}</td></tr>
      <tr><td class="k">등록번호</td><td style="text-align:center">${GFS_BUYER_INFO.bizNo}</td><td class="k" style="width:62px">성명</td><td style="text-align:center">${GFS_BUYER_INFO.ceoName}</td></tr>
      <tr><td class="k">사업장소재지</td><td colspan="3">${GFS_BUYER_INFO.address}</td></tr>
      <tr><td class="k">업태</td><td></td><td class="k" style="width:62px">종목</td><td></td></tr>
      <tr><td class="k">전화번호</td><td></td><td class="k" style="width:62px">발행자</td><td style="text-align:center;font-weight:600">${esc(doc.issuer)}</td></tr>
    </table>
  </div>
  <div class="total-bar">${totalText}</div>
  <table class="items" style="margin-top:-1px">
    <thead><tr><th style="width:42px">No</th><th>품목</th><th style="width:128px">규격</th><th style="width:52px">단위</th><th style="width:58px">수량</th><th style="width:68px">단가</th><th style="width:82px">발주금액</th><th style="width:56px">납기</th></tr></thead>
    <tbody>${rowsHtml}</tbody>
  </table>
</body></html>`;
}

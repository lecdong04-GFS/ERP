import zlib from 'zlib';
import type { MonthlyClosingReportData } from '@/lib/gfs/monthlyClosingService';

// Zero-dependency native OOXML (.xlsx) generator for Monthly Closing & Usage Rate Report
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildZip(entries: { name: string; data: Buffer }[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8');
    const crc = crc32(e.data);
    const compressed = zlib.deflateRawSync(e.data, { level: 6 });

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(8, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(e.data.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(e.data.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

function xmlEsc(v: string | number | null | undefined): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function cellStr(ref: string, val: string, style: number): string {
  return `<c r="${ref}" t="inlineStr" s="${style}"><is><t xml:space="preserve">${xmlEsc(val)}</t></is></c>`;
}

function cellNum(ref: string, val: number, style: number): string {
  return `<c r="${ref}" s="${style}"><v>${Number.isFinite(val) ? val : 0}</v></c>`;
}

function cellFormula(ref: string, formula: string, style: number, cachedVal?: number): string {
  const v = cachedVal !== undefined && Number.isFinite(cachedVal) ? `<v>${cachedVal}</v>` : '';
  return `<c r="${ref}" s="${style}"><f>${xmlEsc(formula)}</f>${v}</c>`;
}

function cellEmpty(ref: string, style: number): string {
  return `<c r="${ref}" s="${style}"/>`;
}

// Styles:
// 0: default
// 1: Title (18pt bold navy)
// 2: Approval header (9pt bold slate fill, center, border)
// 3: Approval sign box (center, border)
// 4: Section heading (11pt bold navy, left)
// 5: Note / subtitle (9pt gray, left)
// 6: Note right-aligned (9pt bold dark gray)
// 7: KPI label (9pt bold slate fill, center, border)
// 8: KPI value currency (13pt bold dark navy, right/center, border)
// 9: KPI value highlight percent (14pt bold indigo, indigo-50 fill, center, border)
// 10: Table header (10pt bold white on navy #1E3A5F, center, border)
// 11: Group label (10pt bold dark navy on #F1F5F9, center, border)
// 12: Text left normal (10pt, border)
// 13: Text center normal (10pt, border)
// 14: Currency normal (10pt, #,##0, right, border)
// 15: Percent normal (10pt, 0.0%, right, border)
// 16: Subtotal text left (10pt bold, #F8FAFC fill, border)
// 17: Subtotal currency (10pt bold, #F8FAFC fill, #,##0, right, border)
// 18: Subtotal percent (10pt bold, #F8FAFC fill, 0.0%, right, border)
// 19: Grand total label (10.5pt bold navy, #DBEAFE fill, border)
// 20: Grand total currency (11pt bold navy, #DBEAFE fill, #,##0, right, border)
// 21: Grand total percent (11pt bold navy, #DBEAFE fill, 0.0%, right, border)
// 22: Usage highlight label (11pt bold indigo, #E0E7FF fill, border)
// 23: Usage highlight percent (13pt bold indigo, #E0E7FF fill, 0.0%, right, border)
// 24: Unused/Warning text (10pt bold rose #B91C1C, #FEF2F2 fill, border)
// 25: Unused/Warning currency (10pt bold rose #B91C1C, #FEF2F2 fill, #,##0, right, border)
// 26: Unused/Warning percent (10pt bold rose #B91C1C, #FEF2F2 fill, 0.0%, right, border)
// 27: Decimal qty (10pt, #,##0.0, right, border)
function buildStylesXml(): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="3">
    <numFmt numFmtId="164" formatCode="#,##0"/>
    <numFmt numFmtId="165" formatCode="0.0%"/>
    <numFmt numFmtId="166" formatCode="#,##0.0"/>
  </numFmts>
  <fonts count="12">
    <font><sz val="10"/><color rgb="FF111827"/><name val="맑은 고딕"/></font>
    <font><b/><sz val="18"/><color rgb="FF0F172A"/><name val="맑은 고딕"/></font>
    <font><b/><sz val="9"/><color rgb="FF334155"/><name val="맑은 고딕"/></font>
    <font><b/><sz val="11"/><color rgb="FF1E3A5F"/><name val="맑은 고딕"/></font>
    <font><sz val="9"/><color rgb="FF475569"/><name val="맑은 고딕"/></font>
    <font><b/><sz val="13"/><color rgb="FF0F172A"/><name val="맑은 고딕"/></font>
    <font><b/><sz val="14"/><color rgb="FF3730A3"/><name val="맑은 고딕"/></font>
    <font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="맑은 고딕"/></font>
    <font><b/><sz val="10"/><color rgb="FF1E293B"/><name val="맑은 고딕"/></font>
    <font><b/><sz val="11"/><color rgb="FF1E3A8A"/><name val="맑은 고딕"/></font>
    <font><b/><sz val="13"/><color rgb="FF3730A3"/><name val="맑은 고딕"/></font>
    <font><b/><sz val="10"/><color rgb="FFB91C1C"/><name val="맑은 고딕"/></font>
  </fonts>
  <fills count="8">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1E3A5F"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF8FAFC"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFDBEAFE"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE0E7FF"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFEF2F2"/></patternFill></fill>
  </fills>
  <borders count="3">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFCBD5E1"/></left>
      <right style="thin"><color rgb="FFCBD5E1"/></right>
      <top style="thin"><color rgb="FFCBD5E1"/></top>
      <bottom style="thin"><color rgb="FFCBD5E1"/></bottom>
      <diagonal/>
    </border>
    <border>
      <left style="thin"><color rgb="FF94A3B8"/></left>
      <right style="thin"><color rgb="FF94A3B8"/></right>
      <top style="medium"><color rgb="FF1E3A5F"/></top>
      <bottom style="medium"><color rgb="FF1E3A5F"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="28">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
    <xf numFmtId="0" fontId="1" fillId="0" borderId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="2" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="3" fillId="0" borderId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="4" fillId="0" borderId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="2" fillId="0" borderId="0" applyFont="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="2" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="164" fontId="5" fillId="0" borderId="1" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="165" fontId="6" fillId="6" borderId="2" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="7" fillId="3" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="8" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="1" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="165" fontId="0" fillId="0" borderId="1" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="8" fillId="4" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="164" fontId="8" fillId="4" borderId="1" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="165" fontId="8" fillId="4" borderId="1" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="9" fillId="5" borderId="2" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="164" fontId="9" fillId="5" borderId="2" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="165" fontId="9" fillId="5" borderId="2" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="9" fillId="6" borderId="2" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="165" fontId="10" fillId="6" borderId="2" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="11" fillId="7" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="164" fontId="11" fillId="7" borderId="1" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="165" fontId="11" fillId="7" borderId="1" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="166" fontId="0" fillId="0" borderId="1" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
  </cellXfs>
</styleSheet>`;
}

function buildReportSheetXml(data: MonthlyClosingReportData): string {
  const { effective: e, derived: d, year, monthNum, prevMonth, nextMonthFirstDay, reportDate } = data;
  const rows: string[] = [];
  const merges: string[] = [];

  const prevMNum = Number(prevMonth.split('-')[1]);
  const nextMNum = Number(nextMonthFirstDay.split('-')[1]);

  // Row 1-3: Title + Approval Box (A~G, 7 columns)
  rows.push(
    `<row r="1" ht="24" customHeight="1">` +
      cellStr('A1', `${year}년 ${monthNum}월 기말재고조사 및 원부재료 사용률 보고서`, 1) +
      cellStr('D1', '결\n재', 2) +
      cellStr('E1', '담 당', 2) +
      cellStr('F1', '팀 장', 2) +
      cellStr('G1', '대표이사', 2) +
      `</row>`,
  );
  rows.push(
    `<row r="2" ht="22" customHeight="1">` +
      cellEmpty('D2', 2) +
      cellEmpty('E2', 3) +
      cellEmpty('F2', 3) +
      cellEmpty('G2', 3) +
      `</row>`,
  );
  rows.push(
    `<row r="3" ht="22" customHeight="1">` +
      cellEmpty('D3', 2) +
      cellEmpty('E3', 3) +
      cellEmpty('F3', 3) +
      cellEmpty('G3', 3) +
      `</row>`,
  );
  merges.push('A1:C3', 'D1:D3', 'E2:E3', 'F2:F3', 'G2:G3');

  // Row 4: Spacer
  rows.push(`<row r="4" ht="8" customHeight="1"/>`);

  // Row 5-6: KPI Summary Strip (5 cards across A~G)
  rows.push(
    `<row r="5" ht="24" customHeight="1">` +
      cellStr('A5', '당월 총 매출금액', 7) +
      cellEmpty('B5', 7) +
      cellStr('C5', '당월 매입 총액', 7) +
      cellStr('D5', '정상 원·부자재 합계', 7) +
      cellStr('E5', '불용 원·부자재 합계', 7) +
      cellStr('F5', '당월 원부재료 사용률', 7) +
      cellEmpty('G5', 7) +
      `</row>`,
  );
  rows.push(
    `<row r="6" ht="30" customHeight="1">` +
      cellFormula('A6', 'D11', 8, e.salesAmount) +
      cellEmpty('B6', 8) +
      cellFormula('C6', 'D12', 8, e.purchaseAmount) +
      cellFormula('D6', 'D13', 8, d.normalTotal) +
      cellFormula('E6', 'D14', 25, d.unusedTotal) +
      cellFormula('F6', 'D31', 9, d.usageRate) +
      cellEmpty('G6', 9) +
      `</row>`,
  );
  merges.push('A5:B5', 'A6:B6', 'F5:G5', 'F6:G6');

  // Row 7: Basis & Report Date
  rows.push(
    `<row r="7" ht="20" customHeight="1">` +
      cellStr('A7', '■ 작성기준: 가용(정상)재고 및 불용재고 별도 합산 기준 (단위: 원, VAT 별도)', 5) +
      cellStr('F7', `보고일자: ${reportDate}`, 6) +
      `</row>`,
  );
  merges.push('A7:E7', 'F7:G7');

  // Row 8: Spacer
  rows.push(`<row r="8" ht="8" customHeight="1"/>`);

  // Row 9: Table 1 Heading
  rows.push(
    `<row r="9" ht="22" customHeight="1">` +
      cellStr('A9', `■ 1. ${year}년 ${monthNum}월 매출·매입 및 기말재고 총괄표`, 4) +
      `</row>`,
  );
  merges.push('A9:G9');

  // Row 10: Table 1 Header
  rows.push(
    `<row r="10" ht="26" customHeight="1">` +
      cellStr('A10', '구 분', 10) +
      cellStr('B10', '항 목', 10) +
      cellStr('C10', '상세 분류', 10) +
      cellStr('D10', '금 액 (원)', 10) +
      cellStr('E10', '재고 비중', 10) +
      cellStr('F10', '매입대비율', 10) +
      cellStr('G10', '비 고', 10) +
      `</row>`,
  );

  // Row 11: 당월 총 매출금액
  rows.push(
    `<row r="11" ht="23" customHeight="1">` +
      cellStr('A11', '당월 실적', 11) +
      cellStr('B11', '당월 총 매출금액', 12) +
      cellStr('C11', `${monthNum}월 당월 총 매출액`, 12) +
      cellNum('D11', e.salesAmount, 14) +
      cellStr('E11', '-', 13) +
      cellStr('F11', '-', 13) +
      cellStr('G11', '매입률·사용률 산출 기준 (100%)', 12) +
      `</row>`,
  );

  // Row 12: 당월 매입 총액
  rows.push(
    `<row r="12" ht="23" customHeight="1">` +
      cellEmpty('A12', 11) +
      cellStr('B12', '당월 매입 총액', 12) +
      cellStr('C12', `매출 대비 매입률 (${(d.purchaseRate * 100).toFixed(1)}%)`, 12) +
      cellNum('D12', e.purchaseAmount, 14) +
      cellStr('E12', '-', 13) +
      cellFormula('F12', 'IF(D12>0,1,0)', 15, e.purchaseAmount > 0 ? 1 : 0) +
      cellStr('G12', `매출 금액 대비 ${(d.purchaseRate * 100).toFixed(1)}%`, 12) +
      `</row>`,
  );
  merges.push('A11:A12');

  // Row 13: 정상 원재료 + 정상 부자재 (formula = D17+D20)
  rows.push(
    `<row r="13" ht="23" customHeight="1">` +
      cellStr('A13', '핵심 재고', 11) +
      cellStr('B13', '정상 원재료 + 정상 부자재', 16) +
      cellStr('C13', '정상(가용) 원·부자재 합계', 16) +
      cellFormula('D13', 'D17+D20', 17, d.normalTotal) +
      cellFormula('E13', 'IF(D15>0,D13/D15,0)', 18, d.normalRatio) +
      cellFormula('F13', 'IF(D12>0,D13/D12,0)', 18, e.purchaseAmount > 0 ? d.normalTotal / e.purchaseAmount : 0) +
      cellStr('G13', `정상 가용 재고 (${(d.normalRatio * 100).toFixed(1)}%)`, 12) +
      `</row>`,
  );

  // Row 14: 불용 원자재 + 불용 부자재 (formula = D18+D21)
  rows.push(
    `<row r="14" ht="23" customHeight="1">` +
      cellEmpty('A14', 11) +
      cellStr('B14', '불용 원자재 + 불용 부자재', 24) +
      cellStr('C14', '불용 원·부자재 합계', 24) +
      cellFormula('D14', 'D18+D21', 25, d.unusedTotal) +
      cellFormula('E14', 'IF(D15>0,D14/D15,0)', 26, d.unusedRatio) +
      cellFormula('F14', 'IF(D12>0,D14/D12,0)', 26, e.purchaseAmount > 0 ? d.unusedTotal / e.purchaseAmount : 0) +
      cellStr('G14', `불용 재고 합계 (${(d.unusedRatio * 100).toFixed(1)}%)`, 24) +
      `</row>`,
  );
  merges.push('A13:A14');

  // Row 15: 기말재고 총액 (formula = D13+D14)
  rows.push(
    `<row r="15" ht="26" customHeight="1">` +
      cellStr('A15', '재고 합계', 19) +
      cellStr('B15', '기말재고 총액', 19) +
      cellStr('C15', '정상 재고 + 불용 재고 총계', 19) +
      cellFormula('D15', 'D13+D14', 20, d.closingTotal) +
      cellFormula('E15', 'IF(D15>0,1,0)', 21, d.closingTotal > 0 ? 1 : 0) +
      cellFormula('F15', 'IF(D12>0,D15/D12,0)', 21, d.closingToPurchaseRate) +
      cellStr('G15', `매출 대비 재고율 ${(d.closingToSalesRate * 100).toFixed(1)}%`, 19) +
      `</row>`,
  );

  // Row 16: 폐기물 총액
  rows.push(
    `<row r="16" ht="23" customHeight="1">` +
      cellStr('A16', '손실 관리', 11) +
      cellStr('B16', '폐기물 총액', 12) +
      cellStr('C16', '당월 확정 폐기 처리액', 12) +
      cellNum('D16', e.discardAmount, 14) +
      cellStr('E16', '-', 13) +
      cellFormula('F16', 'IF(D12>0,D16/D12,0)', 15, d.discardToPurchaseRate) +
      cellStr(
        'G16',
        `매입 대비 ${(d.discardToPurchaseRate * 100).toFixed(2)}% / 매출 대비 ${(d.discardToSalesRate * 100).toFixed(2)}%`,
        12,
      ) +
      `</row>`,
  );

  // Row 17-22: 세부 내역 (원재료 정상/불용/소계, 부자재 정상/불용/소계)
  rows.push(
    `<row r="17" ht="22" customHeight="1">` +
      cellStr('A17', '세부 내역', 11) +
      cellStr('B17', '원재료', 13) +
      cellStr('C17', '정상(가용) 원재료', 12) +
      cellNum('D17', e.normalRawMaterial, 14) +
      cellFormula('E17', 'IF(D15>0,D17/D15,0)', 15, d.closingTotal > 0 ? e.normalRawMaterial / d.closingTotal : 0) +
      cellFormula('F17', 'IF(D12>0,D17/D12,0)', 15, e.purchaseAmount > 0 ? e.normalRawMaterial / e.purchaseAmount : 0) +
      cellStr('G17', '냉장1·냉장2·냉동·상온 정상분', 12) +
      `</row>`,
  );
  rows.push(
    `<row r="18" ht="22" customHeight="1">` +
      cellEmpty('A18', 11) +
      cellEmpty('B18', 13) +
      cellStr('C18', '불용 원자재', 24) +
      cellNum('D18', e.unusedRawMaterial, 25) +
      cellFormula('E18', 'IF(D15>0,D18/D15,0)', 26, d.closingTotal > 0 ? e.unusedRawMaterial / d.closingTotal : 0) +
      cellFormula('F18', 'IF(D12>0,D18/D12,0)', 26, e.purchaseAmount > 0 ? e.unusedRawMaterial / e.purchaseAmount : 0) +
      cellStr('G18', `원재료 내 불용비중 ${(d.rawUnusedRatio * 100).toFixed(1)}%`, 24) +
      `</row>`,
  );
  rows.push(
    `<row r="19" ht="23" customHeight="1">` +
      cellEmpty('A19', 11) +
      cellStr('B19', '원재료 소계', 16) +
      cellStr('C19', '정상 원재료 + 불용 원자재', 16) +
      cellFormula('D19', 'D17+D18', 17, d.rawMaterialTotal) +
      cellFormula('E19', 'IF(D15>0,D19/D15,0)', 18, d.closingTotal > 0 ? d.rawMaterialTotal / d.closingTotal : 0) +
      cellFormula('F19', 'IF(D12>0,D19/D12,0)', 18, e.purchaseAmount > 0 ? d.rawMaterialTotal / e.purchaseAmount : 0) +
      cellEmpty('G19', 16) +
      `</row>`,
  );
  rows.push(
    `<row r="20" ht="22" customHeight="1">` +
      cellEmpty('A20', 11) +
      cellStr('B20', '부자재', 13) +
      cellStr('C20', '정상(가용) 부자재', 12) +
      cellNum('D20', e.normalSubMaterial, 14) +
      cellFormula('E20', 'IF(D15>0,D20/D15,0)', 15, d.closingTotal > 0 ? e.normalSubMaterial / d.closingTotal : 0) +
      cellFormula('F20', 'IF(D12>0,D20/D12,0)', 15, e.purchaseAmount > 0 ? e.normalSubMaterial / e.purchaseAmount : 0) +
      cellStr('G20', '부자재 창고 정상분', 12) +
      `</row>`,
  );
  rows.push(
    `<row r="21" ht="22" customHeight="1">` +
      cellEmpty('A21', 11) +
      cellEmpty('B21', 13) +
      cellStr('C21', '불용 부자재', 24) +
      cellNum('D21', e.unusedSubMaterial, 25) +
      cellFormula('E21', 'IF(D15>0,D21/D15,0)', 26, d.closingTotal > 0 ? e.unusedSubMaterial / d.closingTotal : 0) +
      cellFormula('F21', 'IF(D12>0,D21/D12,0)', 26, e.purchaseAmount > 0 ? e.unusedSubMaterial / e.purchaseAmount : 0) +
      cellStr('G21', `부자재 내 불용비중 ${(d.subUnusedRatio * 100).toFixed(1)}%`, 24) +
      `</row>`,
  );
  rows.push(
    `<row r="22" ht="23" customHeight="1">` +
      cellEmpty('A22', 11) +
      cellStr('B22', '부자재 소계', 16) +
      cellStr('C22', '정상 부자재 + 불용 부자재', 16) +
      cellFormula('D22', 'D20+D21', 17, d.subMaterialTotal) +
      cellFormula('E22', 'IF(D15>0,D22/D15,0)', 18, d.closingTotal > 0 ? d.subMaterialTotal / d.closingTotal : 0) +
      cellFormula('F22', 'IF(D12>0,D22/D12,0)', 18, e.purchaseAmount > 0 ? d.subMaterialTotal / e.purchaseAmount : 0) +
      cellEmpty('G22', 16) +
      `</row>`,
  );
  merges.push('A17:A22', 'B17:B18', 'B20:B21');

  // Row 23: Spacer
  rows.push(`<row r="23" ht="10" customHeight="1"/>`);

  // Row 24: Table 2 Heading — 원부재료 사용률 산출표
  rows.push(
    `<row r="24" ht="22" customHeight="1">` +
      cellStr(
        'A24',
        `■ 2. ${year}년 ${monthNum}월 원부재료 사용액 및 사용률 산출표  [공식: (${prevMNum}월 기말 + ${monthNum}월 매입 − ${monthNum}월 기말 + ${nextMNum}/1 2편 사용액) ÷ ${monthNum}월 매출]`,
        4,
      ) +
      `</row>`,
  );
  merges.push('A24:G24');

  // Row 25: Table 2 Header
  rows.push(
    `<row r="25" ht="25" customHeight="1">` +
      cellStr('A25', '부 호', 10) +
      cellStr('B25', '산출 항목', 10) +
      cellStr('C25', '기준 / 근거', 10) +
      cellStr('D25', '금 액 (원)', 10) +
      cellStr('E25', '매출대비율', 10) +
      cellStr('F25', '비 고', 10) +
      cellEmpty('G25', 10) +
      `</row>`,
  );
  merges.push('F25:G25');

  // Row 26: (+) 전월 기말재고
  rows.push(
    `<row r="26" ht="22" customHeight="1">` +
      cellStr('A26', '(+)', 13) +
      cellStr('B26', `${prevMNum}월 기말재고 (기초재고)`, 12) +
      cellStr('C26', data.prevSnapshotDate ? `${data.prevSnapshotDate} 기말 실사 기준` : `${prevMonth} 기말재고`, 12) +
      cellNum('D26', e.prevClosingTotal, 14) +
      cellFormula('E26', 'IF(D11>0,D26/D11,0)', 15, e.salesAmount > 0 ? e.prevClosingTotal / e.salesAmount : 0) +
      cellStr('F26', '전월 말일 마감 재고 총액', 12) +
      cellEmpty('G26', 12) +
      `</row>`,
  );
  merges.push('F26:G26');

  // Row 27: (+) 당월 총매입
  rows.push(
    `<row r="27" ht="22" customHeight="1">` +
      cellStr('A27', '(+)', 13) +
      cellStr('B27', `${monthNum}월 총 매입금액`, 12) +
      cellStr('C27', `${monthNum}월 입고 확정 총액`, 12) +
      cellFormula('D27', 'D12', 14, e.purchaseAmount) +
      cellFormula('E27', 'IF(D11>0,D27/D11,0)', 15, d.purchaseRate) +
      cellStr('F27', '총괄표 당월 매입 총액 연동', 12) +
      cellEmpty('G27', 12) +
      `</row>`,
  );
  merges.push('F27:G27');

  // Row 28: (-) 당월 말 재고액
  rows.push(
    `<row r="28" ht="22" customHeight="1">` +
      cellStr('A28', '(-)', 13) +
      cellStr('B28', `${monthNum}월 말 기말재고 총액`, 12) +
      cellStr(
        'C28',
        data.closingSnapshotDate ? `${data.closingSnapshotDate} 실사 스냅샷 기준` : 'ERP 실시간 현재고 기준',
        12,
      ) +
      cellFormula('D28', 'D15', 14, d.closingTotal) +
      cellFormula('E28', 'IF(D11>0,D28/D11,0)', 15, d.closingToSalesRate) +
      cellStr('F28', '정상 + 불용 기말재고 총계 차감', 12) +
      cellEmpty('G28', 12) +
      `</row>`,
  );
  merges.push('F28:G28');

  // Row 29: (+) 익월 1일 2편 사용 원부재료 가액
  rows.push(
    `<row r="29" ht="22" customHeight="1">` +
      cellStr('A29', '(+)', 13) +
      cellStr('B29', `${nextMNum}월 1일 2편 사용 원부재료 가액`, 12) +
      cellStr(
        'C29',
        data.shift2OrderDate
          ? `${data.shift2OrderDate} 2편(${data.shift2OrderQty.toLocaleString()}개) × BOM`
          : `${nextMonthFirstDay} 2편 투입 원부재료`,
        12,
      ) +
      cellNum('D29', e.nextMonthShift2Amount, 14) +
      cellFormula('E29', 'IF(D11>0,D29/D11,0)', 15, e.salesAmount > 0 ? e.nextMonthShift2Amount / e.salesAmount : 0) +
      cellStr('F29', '당월 매출 귀속 2편 기간귀속 보정', 12) +
      cellEmpty('G29', 12) +
      `</row>`,
  );
  merges.push('F29:G29');

  // Row 30: (=) 당월 원부재료 총 사용액
  rows.push(
    `<row r="30" ht="25" customHeight="1">` +
      cellStr('A30', '(=)', 19) +
      cellStr('B30', `${monthNum}월 원부재료 총 사용액`, 19) +
      cellStr('C30', '전월기말 + 당월매입 − 당월기말 + 익월1일 2편', 19) +
      cellFormula('D30', 'D26+D27-D28+D29', 20, d.usageAmount) +
      cellFormula('E30', 'IF(D11>0,D30/D11,0)', 21, d.usageRate) +
      cellStr('F30', '당월 매출 대비 실제 투입 원부재료 원가', 19) +
      cellEmpty('G30', 19) +
      `</row>`,
  );
  merges.push('F30:G30');

  // Row 31: 당월 원부재료 사용률 (%)
  rows.push(
    `<row r="31" ht="28" customHeight="1">` +
      cellStr('A31', '결과', 22) +
      cellStr('B31', `${year}년 ${monthNum}월 원부재료 사용률`, 22) +
      cellStr('C31', `${monthNum}월 총 사용액 ÷ ${monthNum}월 총 매출금액`, 22) +
      cellFormula('D31', 'IF(D11>0,D30/D11,0)', 23, d.usageRate) +
      cellFormula('E31', 'D31', 23, d.usageRate) +
      cellStr('F31', `매입률 ${(d.purchaseRate * 100).toFixed(1)}% 대비 차이 ${((d.usageRate - d.purchaseRate) * 100).toFixed(1)}%p`, 22) +
      cellEmpty('G31', 22) +
      `</row>`,
  );
  merges.push('D31:E31', 'F31:G31');

  const cols = `
    <cols>
      <col min="1" max="1" width="12" customWidth="1"/>
      <col min="2" max="2" width="26" customWidth="1"/>
      <col min="3" max="3" width="30" customWidth="1"/>
      <col min="4" max="4" width="19" customWidth="1"/>
      <col min="5" max="5" width="13" customWidth="1"/>
      <col min="6" max="6" width="13" customWidth="1"/>
      <col min="7" max="7" width="32" customWidth="1"/>
    </cols>`;

  const mergeXml = `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>`;

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetViews><sheetView tabSelected="1" workbookViewId="0"><pane ySplit="0" activePane="topLeft" state="normal"/></sheetView></sheetViews>
  <sheetFormatPr defaultRowHeight="21"/>
  ${cols}
  <sheetData>${rows.join('')}</sheetData>
  ${mergeXml}
  <printOptions horizontalCentered="1"/>
  <pageMargins left="0.25" right="0.25" top="0.3" bottom="0.3" header="0.1" footer="0.1"/>
  <pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="1"/>
</worksheet>`;
}

function buildInventoryDetailSheetXml(data: MonthlyClosingReportData): string {
  const rows: string[] = [];
  rows.push(
    `<row r="1" ht="26" customHeight="1">` +
      cellStr(
        'A1',
        `${data.year}년 ${data.monthNum}월 창고별 기말재고 명세 (${data.closingSnapshotDate || '실시간 현재고'} 기준)`,
        4,
      ) +
      `</row>`,
  );
  rows.push(
    `<row r="2" ht="24" customHeight="1">` +
      cellStr('A2', 'No', 10) +
      cellStr('B2', '창고', 10) +
      cellStr('C2', '구분', 10) +
      cellStr('D2', '상태', 10) +
      cellStr('E2', '거래처', 10) +
      cellStr('F2', '품명 (규격)', 10) +
      cellStr('G2', '현재고(봉)', 10) +
      cellStr('H2', '봉단가(원)', 10) +
      cellStr('I2', '재고금액(원)', 10) +
      cellStr('J2', '유통기한/비고', 10) +
      `</row>`,
  );

  let rIdx = 3;
  for (let i = 0; i < data.inventoryItems.length; i++) {
    const it = data.inventoryItems[i];
    const isUn = it.status === '불용';
    rows.push(
      `<row r="${rIdx}" ht="20" customHeight="1">` +
        cellNum(`A${rIdx}`, i + 1, 13) +
        cellStr(`B${rIdx}`, it.warehouse, 13) +
        cellStr(`C${rIdx}`, it.group, 13) +
        cellStr(`D${rIdx}`, it.status, isUn ? 24 : 13) +
        cellStr(`E${rIdx}`, it.supplier, 12) +
        cellStr(`F${rIdx}`, it.productName, 12) +
        cellNum(`G${rIdx}`, it.qty, 27) +
        cellNum(`H${rIdx}`, it.unitPrice, 14) +
        cellFormula(`I${rIdx}`, `ROUND(G${rIdx}*H${rIdx},0)`, isUn ? 25 : 14, it.amount) +
        cellStr(`J${rIdx}`, it.expiryDate, 13) +
        `</row>`,
    );
    rIdx++;
  }

  const lastDataRow = rIdx - 1;
  const sumAmt = data.inventoryItems.reduce((s, x) => s + x.amount, 0);
  rows.push(
    `<row r="${rIdx}" ht="24" customHeight="1">` +
      cellStr(`A${rIdx}`, '합계', 19) +
      cellEmpty(`B${rIdx}`, 19) +
      cellEmpty(`C${rIdx}`, 19) +
      cellEmpty(`D${rIdx}`, 19) +
      cellEmpty(`E${rIdx}`, 19) +
      cellStr(`F${rIdx}`, `총 ${data.inventoryItems.length}개 품목`, 19) +
      cellEmpty(`G${rIdx}`, 19) +
      cellEmpty(`H${rIdx}`, 19) +
      (lastDataRow >= 3
        ? cellFormula(`I${rIdx}`, `SUM(I3:I${lastDataRow})`, 20, sumAmt)
        : cellNum(`I${rIdx}`, 0, 20)) +
      cellEmpty(`J${rIdx}`, 19) +
      `</row>`,
  );

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetViews><sheetView workbookViewId="0"><pane ySplit="2" topLeftCell="A3" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
  <sheetFormatPr defaultRowHeight="20"/>
  <cols>
    <col min="1" max="1" width="6" customWidth="1"/>
    <col min="2" max="2" width="10" customWidth="1"/>
    <col min="3" max="3" width="10" customWidth="1"/>
    <col min="4" max="4" width="8" customWidth="1"/>
    <col min="5" max="5" width="20" customWidth="1"/>
    <col min="6" max="6" width="42" customWidth="1"/>
    <col min="7" max="7" width="12" customWidth="1"/>
    <col min="8" max="8" width="13" customWidth="1"/>
    <col min="9" max="9" width="16" customWidth="1"/>
    <col min="10" max="10" width="16" customWidth="1"/>
  </cols>
  <sheetData>${rows.join('')}</sheetData>
  <mergeCells count="1"><mergeCell ref="A1:J1"/></mergeCells>
  <printOptions horizontalCentered="1"/>
  <pageMargins left="0.2" right="0.2" top="0.25" bottom="0.25" header="0.1" footer="0.1"/>
  <pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>
</worksheet>`;
}

function buildShift2DetailSheetXml(data: MonthlyClosingReportData): string {
  const rows: string[] = [];
  const nextMNum = Number(data.nextMonthFirstDay.split('-')[1]);
  rows.push(
    `<row r="1" ht="26" customHeight="1">` +
      cellStr(
        'A1',
        `${nextMNum}월 1일 2편(오전) 투입 원부재료 가액 산출 근거 (${data.shift2OrderDate || data.month} 2편 수주 ${data.shift2OrderQty.toLocaleString()}개 기준)`,
        4,
      ) +
      `</row>`,
  );
  rows.push(
    `<row r="2" ht="24" customHeight="1">` +
      cellStr('A2', 'No', 10) +
      cellStr('B2', '창고', 10) +
      cellStr('C2', '거래처', 10) +
      cellStr('D2', '원부재료 품명', 10) +
      cellStr('E2', '2편 소요량(봉)', 10) +
      cellStr('F2', '봉단가(원)', 10) +
      cellStr('G2', '사용 가액(원)', 10) +
      cellStr('H2', '투입 완제품', 10) +
      `</row>`,
  );

  let rIdx = 3;
  for (let i = 0; i < data.shift2Items.length; i++) {
    const it = data.shift2Items[i];
    rows.push(
      `<row r="${rIdx}" ht="20" customHeight="1">` +
        cellNum(`A${rIdx}`, i + 1, 13) +
        cellStr(`B${rIdx}`, it.warehouse, 13) +
        cellStr(`C${rIdx}`, it.supplier, 12) +
        cellStr(`D${rIdx}`, it.productName, 12) +
        cellNum(`E${rIdx}`, it.bags, 27) +
        cellNum(`F${rIdx}`, it.unitPrice, 14) +
        cellFormula(`G${rIdx}`, `ROUND(E${rIdx}*F${rIdx},0)`, 14, it.amount) +
        cellStr(`H${rIdx}`, it.parents.join(', '), 12) +
        `</row>`,
    );
    rIdx++;
  }

  const lastDataRow = rIdx - 1;
  const sumAmt = data.shift2Items.reduce((s, x) => s + x.amount, 0);
  rows.push(
    `<row r="${rIdx}" ht="24" customHeight="1">` +
      cellStr(`A${rIdx}`, '합계', 19) +
      cellEmpty(`B${rIdx}`, 19) +
      cellEmpty(`C${rIdx}`, 19) +
      cellStr(`D${rIdx}`, `총 ${data.shift2Items.length}개 원부재료`, 19) +
      cellEmpty(`E${rIdx}`, 19) +
      cellEmpty(`F${rIdx}`, 19) +
      (lastDataRow >= 3
        ? cellFormula(`G${rIdx}`, `SUM(G3:G${lastDataRow})`, 20, sumAmt)
        : cellNum(`G${rIdx}`, 0, 20)) +
      cellEmpty(`H${rIdx}`, 19) +
      `</row>`,
  );

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetViews><sheetView workbookViewId="0"><pane ySplit="2" topLeftCell="A3" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
  <sheetFormatPr defaultRowHeight="20"/>
  <cols>
    <col min="1" max="1" width="6" customWidth="1"/>
    <col min="2" max="2" width="10" customWidth="1"/>
    <col min="3" max="3" width="20" customWidth="1"/>
    <col min="4" max="4" width="40" customWidth="1"/>
    <col min="5" max="5" width="14" customWidth="1"/>
    <col min="6" max="6" width="13" customWidth="1"/>
    <col min="7" max="7" width="16" customWidth="1"/>
    <col min="8" max="8" width="44" customWidth="1"/>
  </cols>
  <sheetData>${rows.join('')}</sheetData>
  <mergeCells count="1"><mergeCell ref="A1:H1"/></mergeCells>
  <printOptions horizontalCentered="1"/>
  <pageMargins left="0.2" right="0.2" top="0.25" bottom="0.25" header="0.1" footer="0.1"/>
  <pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>
</worksheet>`;
}

export function buildMonthlyClosingXlsxBuffer(data: MonthlyClosingReportData): Buffer {
  const sheetNames = ['기말재고_사용률_보고서', '창고별_기말재고_명세', '익월1일_2편_사용원부재료'];
  const sheetXmls = [
    buildReportSheetXml(data),
    buildInventoryDetailSheetXml(data),
    buildShift2DetailSheetXml(data),
  ];

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  ${sheetNames
    .map(
      (_, i) =>
        `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    )
    .join('\n  ')}
</Types>`;

  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    ${sheetNames
      .map((name, i) => `<sheet name="${xmlEsc(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
      .join('\n    ')}
  </sheets>
  <calcPr calcId="191029" fullCalcOnLoad="1"/>
</workbook>`;

  const wbRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${sheetNames
    .map(
      (_, i) =>
        `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
    )
    .join('\n  ')}
  <Relationship Id="rId${sheetNames.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const entries: { name: string; data: Buffer }[] = [
    { name: '[Content_Types].xml', data: Buffer.from(contentTypes, 'utf8') },
    { name: '_rels/.rels', data: Buffer.from(rootRels, 'utf8') },
    { name: 'xl/workbook.xml', data: Buffer.from(workbookXml, 'utf8') },
    { name: 'xl/_rels/workbook.xml.rels', data: Buffer.from(wbRels, 'utf8') },
    { name: 'xl/styles.xml', data: Buffer.from(buildStylesXml(), 'utf8') },
    ...sheetXmls.map((xml, i) => ({
      name: `xl/worksheets/sheet${i + 1}.xml`,
      data: Buffer.from(xml, 'utf8'),
    })),
  ];

  return buildZip(entries);
}

import zlib from 'zlib';
import { SURVEY_WAREHOUSES, type SurveyWarehouse } from '@/lib/gfs/surveyShelfOrder';

export interface SurveyOrderBomLine {
  parent: string;
  orderQty: number;
  rawDisplay: string;
  bags: number;
}

export interface SurveySheetItem {
  id: number;
  supplier: string;
  name: string;
  warehouse: SurveyWarehouse;
  boxQty: number;
  price: number;
  prevBags: number;
  orderBoms: SurveyOrderBomLine[];
  totalOrderBags: number;
  isNewItem?: boolean;
}

export interface BuildSurveyXlsxParams {
  dateStr: string;
  orderDateUsed: string;
  orderTotalQty: number;
  itemsByWarehouse: Record<SurveyWarehouse, SurveySheetItem[]>;
  singleWarehouse?: SurveyWarehouse | null;
}

/* ───────── Minimal Zero-Dependency ZIP Writer (STORE/DEFLATE) ───────── */

const CRC32_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    tbl[i] = c >>> 0;
  }
  return tbl;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildZipBuffer(entries: Array<{ name: string; content: string | Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const rawBuf = Buffer.isBuffer(entry.content)
      ? entry.content
      : Buffer.from(entry.content, 'utf8');
    const compBuf = zlib.deflateRawSync(rawBuf, { level: 6 });
    const crc = crc32(rawBuf);

    // Local file header (30 bytes + filename)
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4); // version needed
    lfh.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    lfh.writeUInt16LE(8, 8); // deflate
    lfh.writeUInt16LE(0, 10); // mod time
    lfh.writeUInt16LE(0, 12); // mod date
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(compBuf.length, 18);
    lfh.writeUInt32LE(rawBuf.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);

    localParts.push(lfh, nameBuf, compBuf);

    // Central directory header (46 bytes + filename)
    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4); // version made by
    cdh.writeUInt16LE(20, 6); // version needed
    cdh.writeUInt16LE(0x0800, 8); // UTF-8 flag
    cdh.writeUInt16LE(8, 10); // deflate
    cdh.writeUInt16LE(0, 12);
    cdh.writeUInt16LE(0, 14);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(compBuf.length, 20);
    cdh.writeUInt32LE(rawBuf.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(0, 36);
    cdh.writeUInt32LE(0, 38);
    cdh.writeUInt32LE(offset, 42);

    centralParts.push(cdh, nameBuf);
    offset += lfh.length + nameBuf.length + compBuf.length;
  }

  const centralSize = centralParts.reduce((s, b) => s + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

/* ───────── OOXML Helpers ───────── */

function xmlEscape(val: string): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatBomText(item: SurveySheetItem): { text: string; lines: number } {
  const orderBoms = item.orderBoms || [];
  if (orderBoms.length === 0) return { text: '-', lines: 1 };
  const lines = orderBoms.map((b) => `• ${b.parent}`);
  return { text: lines.join('\n'), lines: lines.length };
}

function cellStr(ref: string, val: string, style: number): string {
  return `<c r="${ref}" t="inlineStr" s="${style}"><is><t xml:space="preserve">${xmlEscape(val)}</t></is></c>`;
}

function cellNum(ref: string, val: number | null | undefined, style: number): string {
  if (val === null || val === undefined || !Number.isFinite(val)) {
    return `<c r="${ref}" s="${style}"/>`;
  }
  return `<c r="${ref}" s="${style}"><v>${val}</v></c>`;
}

function cellFormula(ref: string, formula: string, style: number): string {
  return `<c r="${ref}" s="${style}"><f>${xmlEscape(formula)}</f><v>0</v></c>`;
}

function cellEmpty(ref: string, style: number): string {
  return `<c r="${ref}" s="${style}"/>`;
}

function displayWidth(s: string): number {
  let w = 0;
  for (let i = 0; i < s.length; i++) {
    w += s.charCodeAt(i) > 127 ? 1.9 : 1.0;
  }
  return w;
}

function buildStylesXml(): string {
  // Style indices (0..32):
  // 0..30: v4 redesigned palette
  // 31: shortage risk prevBags (centered, muted->rose bold #BE123C on soft rose #FFE4E6)
  // 32: shortage risk prevBags (same for odd rows)
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="2">
    <numFmt numFmtId="164" formatCode="#,##0"/>
    <numFmt numFmtId="165" formatCode="#,##0.#"/>
  </numFmts>
  <fonts count="9">
    <font><b/><sz val="10.5"/><color rgb="FF0F172A"/><name val="맑은 고딕"/></font>
    <font><b/><sz val="17"/><color rgb="FF0F172A"/><name val="맑은 고딕"/></font>
    <font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="맑은 고딕"/></font>
    <font><b/><sz val="10"/><color rgb="FF475569"/><name val="맑은 고딕"/></font>
    <font><b/><sz val="11"/><color rgb="FF000000"/><name val="맑은 고딕"/></font>
    <font><b/><sz val="9.5"/><color rgb="FF1E293B"/><name val="맑은 고딕"/></font>
    <font><b/><sz val="11.5"/><color rgb="FF0F172A"/><name val="맑은 고딕"/></font>
    <font><b/><sz val="10.5"/><color rgb="FFBE123C"/><name val="맑은 고딕"/></font>
    <font><b/><sz val="10.5"/><color rgb="FF1D4ED8"/><name val="맑은 고딕"/></font>
  </fonts>
  <fills count="11">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1E293B"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFFFBEB"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF8FAFC"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1D4ED8"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFEFF6FF"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFFE4E6"/></patternFill></fill>
  </fills>
  <borders count="6">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FF94A3B8"/></left>
      <right style="thin"><color rgb="FF94A3B8"/></right>
      <top style="thin"><color rgb="FF94A3B8"/></top>
      <bottom style="thin"><color rgb="FF94A3B8"/></bottom>
      <diagonal/>
    </border>
    <border>
      <left style="thin"><color rgb="FF475569"/></left>
      <right style="thin"><color rgb="FF475569"/></right>
      <top style="thin"><color rgb="FF475569"/></top>
      <bottom style="thin"><color rgb="FF475569"/></bottom>
      <diagonal/>
    </border>
    <border>
      <left style="thin"><color rgb="FFD97706"/></left>
      <right style="thin"><color rgb="FFD97706"/></right>
      <top style="thin"><color rgb="FFD97706"/></top>
      <bottom style="thin"><color rgb="FFD97706"/></bottom>
      <diagonal/>
    </border>
    <border>
      <left style="thin"><color rgb="FF475569"/></left>
      <right style="thin"><color rgb="FF475569"/></right>
      <top style="medium"><color rgb="FF0F172A"/></top>
      <bottom style="double"><color rgb="FF0F172A"/></bottom>
      <diagonal/>
    </border>
    <border>
      <left style="thin"><color rgb="FFF43F5E"/></left>
      <right style="thin"><color rgb="FFF43F5E"/></right>
      <top style="thin"><color rgb="FFF43F5E"/></top>
      <bottom style="thin"><color rgb="FFF43F5E"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="35">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"><alignment vertical="center"/></xf>
    <xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="6" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="7" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="2" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="2" fillId="2" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="2" fillId="8" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="4" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="4" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="4" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="5" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="5" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="4" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="165" fontId="3" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="165" fontId="3" fillId="4" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="165" fontId="6" fillId="3" borderId="3" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="3" borderId="3" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="164" fontId="4" fillId="6" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="164" fontId="4" fillId="9" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="4" fillId="5" borderId="4" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="164" fontId="4" fillId="5" borderId="4" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="4" fillId="5" borderId="4" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="4" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="4" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="165" fontId="3" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="165" fontId="3" fillId="4" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="165" fontId="7" fillId="10" borderId="5" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="165" fontId="8" fillId="9" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="165" fontId="8" fillId="6" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="165" fontId="4" fillId="6" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
  </cellXfs>
</styleSheet>`;
}

function buildWarehouseSheet(
  whName: SurveyWarehouse,
  items: SurveySheetItem[],
  dateStr: string,
  orderDateUsed: string,
  orderTotalQty: number
): { xml: string; lastDataRow: number } {
  const colWidths = [5.0, 24.0, 46.0, 28.0, 6.5, 8.0, 9.5, 8.5, 8.5, 9.5, 8.0, 10.5, 9.5, 12.0];
  const colsXml =
    '<cols>' +
    colWidths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('') +
    '</cols>';

  const shortOrderMd = orderDateUsed ? orderDateUsed.slice(5).replace('-', '/') : dateStr.slice(5).replace('-', '/');
  const orderSummaryLabel =
    orderTotalQty > 0
      ? `기준일: ${dateStr}  |  ${shortOrderMd} 수주: ${orderTotalQty.toLocaleString()}개`
      : `기준일: ${dateStr}  |  등록된 수주 없음`;

  const rowsXml: string[] = [];
  rowsXml.push(
    `<row r="1" ht="28" customHeight="1">` +
      cellStr('A1', `일일 재고조사표 — [${whName}]`, 1) +
      cellStr('E1', orderSummaryLabel, 2) +
      cellEmpty('F1', 2) +
      cellEmpty('G1', 2) +
      cellEmpty('H1', 2) +
      cellEmpty('I1', 2) +
      cellEmpty('J1', 2) +
      cellEmpty('K1', 2) +
      cellStr('L1', '작성', 4) +
      cellStr('M1', '검토', 4) +
      cellStr('N1', '승인', 4) +
      `</row>`
  );
  rowsXml.push(
    `<row r="2" ht="22" customHeight="1">` +
      cellStr('A2', '조사자:', 2) +
      cellEmpty('B2', 2) +
      cellEmpty('C2', 2) +
      cellStr(
        'D2',
        '조사시간:       :       |  ※ 노란 칸만 기입 · 분홍 전일재고=금일소요 대비 부족 · 버팀일=현재고÷금일소요 자동계산',
        3
      ) +
      cellEmpty('L2', 5) +
      cellEmpty('M2', 5) +
      cellEmpty('N2', 5) +
      `</row>`
  );
  rowsXml.push(
    `<row r="3" ht="14" customHeight="1">` +
      cellEmpty('L3', 5) +
      cellEmpty('M3', 5) +
      cellEmpty('N3', 5) +
      `</row>`
  );

  const headers: Array<[string, string, number]> = [
    ['A4', 'No', 6],
    ['B4', '거래처', 6],
    ['C4', '제품명 (규격)', 6],
    ['D4', `투입 완제품\n(${shortOrderMd} 수주)`, 6],
    ['E4', '입수량', 6],
    ['F4', '전일\n(봉)', 6],
    ['G4', '금일소요\n(봉)', 6],
    ['H4', '박스\n(입력)', 7],
    ['I4', '낱개(봉)\n(입력)', 7],
    ['J4', '현재고(봉)\n(자동)', 6],
    ['K4', '버팀일\n(일)', 6],
    ['L4', '유통기한\n/ 비고', 7],
    ['M4', '봉단가', 6],
    ['N4', '금액\n(자동)', 6],
  ];
  rowsXml.push(
    `<row r="4" ht="36" customHeight="1">${headers.map(([ref, text, st]) => cellStr(ref, text, st)).join('')}</row>`
  );

  items.forEach((it, i) => {
    const idx = i + 1;
    const r = 4 + idx;
    const odd = idx % 2 === 0;
    const { text: bomText } = formatBomText(it);
    const displayName = it.isNewItem ? `[신규] ${it.name}` : it.name;

    const nameLines = Math.max(1, Math.ceil(displayWidth(displayName) / 43));
    let bomWrapped = 0;
    for (const ln of bomText.split('\n')) {
      bomWrapped += Math.max(1, Math.ceil(displayWidth(ln) / 26));
    }
    const lineCnt = Math.max(bomWrapped, nameLines);
    const rowHt = Math.max(25, Math.min(170, lineCnt * 15.5 + 8));

    const stCenter = odd ? 9 : 8;
    const stVendor = odd ? 26 : 25;
    const stName = odd ? 11 : 10;
    const stBom = odd ? 13 : 12;
    const stNum = odd ? 15 : 14;
    const stNumCenter = odd ? 28 : 27;
    const isShortageRisk = it.totalOrderBags > 0 && it.prevBags < it.totalOrderBags;
    const stPrev = isShortageRisk ? 31 : odd ? 30 : 29;
    const stDemand = it.totalOrderBags > 0 ? (odd ? 33 : 32) : stCenter;
    const stAuto = odd ? 21 : 20;

    const curFormula = `IF(AND(H${r}="",I${r}=""),"",N(H${r})*E${r}+N(I${r}))`;
    const daysFormula = `IF(OR(J${r}="",G${r}<=0),"",ROUND(J${r}/G${r},1))`;
    const amtFormula = `IF(J${r}="","",J${r}*M${r})`;

    rowsXml.push(
      `<row r="${r}" ht="${rowHt.toFixed(1)}" customHeight="1">` +
        cellNum(`A${r}`, idx, stCenter) +
        cellStr(`B${r}`, it.supplier, stVendor) +
        cellStr(`C${r}`, displayName, stName) +
        cellStr(`D${r}`, bomText, stBom) +
        cellNum(`E${r}`, it.boxQty, stNumCenter) +
        cellNum(`F${r}`, it.prevBags, stPrev) +
        (it.totalOrderBags > 0 ? cellNum(`G${r}`, it.totalOrderBags, stDemand) : cellStr(`G${r}`, '-', stCenter)) +
        cellEmpty(`H${r}`, 18) +
        cellEmpty(`I${r}`, 18) +
        cellFormula(`J${r}`, curFormula, stAuto) +
        cellFormula(`K${r}`, daysFormula, 34) +
        cellEmpty(`L${r}`, 19) +
        cellNum(`M${r}`, it.price, stNum) +
        cellFormula(`N${r}`, amtFormula, stAuto) +
        `</row>`
    );
  });

  const lastDataRow = 4 + items.length;
  const totR = lastDataRow + 1;
  const sumRange = (col: string) => (items.length > 0 ? `SUM(${col}5:${col}${lastDataRow})` : '0');
  rowsXml.push(
    `<row r="${totR}" ht="28" customHeight="1">` +
      cellStr(`A${totR}`, '합계', 22) +
      cellEmpty(`B${totR}`, 24) +
      cellStr(`C${totR}`, `총 ${items.length}개 품목`, 22) +
      cellEmpty(`D${totR}`, 24) +
      cellEmpty(`E${totR}`, 24) +
      cellFormula(`F${totR}`, sumRange('F'), 23) +
      cellFormula(`G${totR}`, sumRange('G'), 23) +
      cellFormula(`H${totR}`, sumRange('H'), 23) +
      cellFormula(`I${totR}`, sumRange('I'), 23) +
      cellFormula(`J${totR}`, sumRange('J'), 23) +
      cellEmpty(`K${totR}`, 24) +
      cellEmpty(`L${totR}`, 24) +
      cellEmpty(`M${totR}`, 24) +
      cellFormula(`N${totR}`, sumRange('N'), 23) +
      `</row>`
  );

  const merges = [
    'A1:D1',
    'E1:K1',
    'A2:C2',
    'D2:K2',
    'L2:L3',
    'M2:M3',
    'N2:N3',
    `A${totR}:B${totR}`,
  ];
  const mergeXml =
    `<mergeCells count="${merges.length}">` +
    merges.map((m) => `<mergeCell ref="${m}"/>`).join('') +
    `</mergeCells>`;

  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
  <sheetViews>
    <sheetView workbookViewId="0" showGridLines="0">
      <pane ySplit="4" topLeftCell="A5" activePane="bottomLeft" state="frozen"/>
    </sheetView>
  </sheetViews>
  <sheetFormatPr defaultRowHeight="24"/>
  ${colsXml}
  <sheetData>${rowsXml.join('')}</sheetData>
  ${mergeXml}
  <pageMargins left="0.2" right="0.2" top="0.3" bottom="0.3" header="0.15" footer="0.15"/>
  <pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>
</worksheet>`;

  return { xml, lastDataRow };
}

function buildSummarySheet(
  whMeta: Array<{ wh: SurveyWarehouse; count: number; lastDataRow: number }>,
  dateStr: string,
  orderDateUsed: string,
  orderTotalQty: number
): string {
  const colWidths = [15.0, 14.0, 16.0, 17.0, 17.0, 18.0, 21.0];
  const colsXml =
    '<cols>' +
    colWidths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('') +
    '</cols>';

  const rowsXml: string[] = [];
  rowsXml.push(
    `<row r="1" ht="30" customHeight="1">${cellStr('A1', `(주)GFS 일일 재고조사표 — 창고별 통합 요약 (${dateStr})`, 1)}</row>`
  );
  rowsXml.push(
    `<row r="2" ht="22" customHeight="1">${cellStr(
      'A2',
      `※ ${orderDateUsed || dateStr} 수주 총 ${orderTotalQty.toLocaleString()}개 기준 · 각 창고 시트의 노란 칸(박스·낱개)을 기입하면 아래 집계가 자동 계산됩니다.`,
      3
    )}</row>`
  );
  rowsXml.push(
    `<row r="4" ht="30" customHeight="1">` +
      cellStr('A4', '보관창고', 6) +
      cellStr('B4', '활성 품목수', 6) +
      cellStr('C4', '입력 완료 건수', 6) +
      cellStr('D4', '전일 총재고(봉)', 6) +
      cellStr('E4', '금일 총소요(봉)', 6) +
      cellStr('F4', '금일 총재고(봉)', 6) +
      cellStr('G4', '총 재고금액(원)', 6) +
      `</row>`
  );

  whMeta.forEach((m, i) => {
    const r = 5 + i;
    const odd = (i + 1) % 2 === 0;
    const stC = odd ? 9 : 8;
    const stN = odd ? 15 : 14;
    const stA = odd ? 21 : 20;
    const hasRows = m.count > 0;
    rowsXml.push(
      `<row r="${r}" ht="26" customHeight="1">` +
        cellStr(`A${r}`, m.wh, stC) +
        cellNum(`B${r}`, m.count, stN) +
        cellFormula(`C${r}`, hasRows ? `COUNT('${m.wh}'!J5:J${m.lastDataRow})` : '0', stN) +
        cellFormula(`D${r}`, hasRows ? `SUM('${m.wh}'!F5:F${m.lastDataRow})` : '0', stN) +
        cellFormula(`E${r}`, hasRows ? `SUM('${m.wh}'!G5:G${m.lastDataRow})` : '0', stA) +
        cellFormula(`F${r}`, hasRows ? `SUM('${m.wh}'!J5:J${m.lastDataRow})` : '0', stA) +
        cellFormula(`G${r}`, hasRows ? `SUM('${m.wh}'!N5:N${m.lastDataRow})` : '0', stA) +
        `</row>`
    );
  });

  const lastSumR = 4 + whMeta.length;
  const totR = lastSumR + 1;
  rowsXml.push(
    `<row r="${totR}" ht="30" customHeight="1">` +
      cellStr(`A${totR}`, '전체 합계', 22) +
      cellFormula(`B${totR}`, `SUM(B5:B${lastSumR})`, 23) +
      cellFormula(`C${totR}`, `SUM(C5:C${lastSumR})`, 23) +
      cellFormula(`D${totR}`, `SUM(D5:D${lastSumR})`, 23) +
      cellFormula(`E${totR}`, `SUM(E5:E${lastSumR})`, 23) +
      cellFormula(`F${totR}`, `SUM(F5:F${lastSumR})`, 23) +
      cellFormula(`G${totR}`, `SUM(G5:G${lastSumR})`, 23) +
      `</row>`
  );

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
  <sheetViews><sheetView workbookViewId="0" showGridLines="0"/></sheetViews>
  <sheetFormatPr defaultRowHeight="24"/>
  ${colsXml}
  <sheetData>${rowsXml.join('')}</sheetData>
  <mergeCells count="2"><mergeCell ref="A1:G1"/><mergeCell ref="A2:G2"/></mergeCells>
  <pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.2" footer="0.2"/>
  <pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="1"/>
</worksheet>`;
}

export function buildSurveyXlsxBuffer(params: BuildSurveyXlsxParams): Buffer {
  const { dateStr, orderDateUsed, orderTotalQty, itemsByWarehouse, singleWarehouse } = params;
  const targetWarehouses: SurveyWarehouse[] = singleWarehouse ? [singleWarehouse] : [...SURVEY_WAREHOUSES];

  const whSheets: Array<{ name: string; xml: string }> = [];
  const whMeta: Array<{ wh: SurveyWarehouse; count: number; lastDataRow: number }> = [];

  for (const wh of targetWarehouses) {
    const list = itemsByWarehouse[wh] || [];
    const { xml, lastDataRow } = buildWarehouseSheet(wh, list, dateStr, orderDateUsed, orderTotalQty);
    whSheets.push({ name: wh, xml });
    whMeta.push({ wh, count: list.length, lastDataRow });
  }

  const allSheets: Array<{ name: string; xml: string }> = singleWarehouse
    ? whSheets
    : [{ name: '요약', xml: buildSummarySheet(whMeta, dateStr, orderDateUsed, orderTotalQty) }, ...whSheets];

  const sheetsEntries: string[] = [];
  const relsEntries: string[] = [];
  const ctEntries: string[] = [];
  const definedNames: string[] = [];
  const zipEntries: Array<{ name: string; content: string }> = [];

  allSheets.forEach((s, idx) => {
    const id = idx + 1;
    sheetsEntries.push(`<sheet name="${xmlEscape(s.name)}" sheetId="${id}" r:id="rId${id}"/>`);
    relsEntries.push(
      `<Relationship Id="rId${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${id}.xml"/>`
    );
    ctEntries.push(
      `<Override PartName="/xl/worksheets/sheet${id}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
    );
    if (s.name !== '요약') {
      definedNames.push(
        `<definedName name="_xlnm.Print_Titles" localSheetId="${idx}">'${xmlEscape(s.name)}'!$1:$4</definedName>`
      );
    }
    zipEntries.push({ name: `xl/worksheets/sheet${id}.xml`, content: s.xml });
  });

  const styleRid = allSheets.length + 1;
  relsEntries.push(
    `<Relationship Id="rId${styleRid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`
  );

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>${sheetsEntries.join('')}</sheets>
  ${definedNames.length > 0 ? `<definedNames>${definedNames.join('')}</definedNames>` : ''}
  <calcPr calcId="191029" fullCalcOnLoad="1"/>
</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${relsEntries.join('')}
</Relationships>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  ${ctEntries.join('')}
</Types>`;

  return buildZipBuffer([
    { name: '[Content_Types].xml', content: contentTypesXml },
    { name: '_rels/.rels', content: rootRelsXml },
    { name: 'xl/workbook.xml', content: workbookXml },
    { name: 'xl/_rels/workbook.xml.rels', content: workbookRelsXml },
    { name: 'xl/styles.xml', content: buildStylesXml() },
    ...zipEntries,
  ]);
}

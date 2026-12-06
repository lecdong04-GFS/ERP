import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';

export const maxDuration = 60;
import { requireSession } from '@/lib/apiAuth';
import { kstToday, makeDocNo } from '@/lib/kst';
import { normName } from '@/lib/gfs/norm';
import { touchDashboardSnapshot } from '@/lib/dashboard/touch';
import {
  calcBagPriceFromBox,
  calcBoxPrice,
  isBagUnitLabel,
  isBoxUnitLabel,
  normalizePackUnit,
  pickLatestValidPurchasePrice,
} from '@/lib/gfs/pricing';

function normalizeDate(val: any): string {
  if (!val) return '';
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  if (/^\d{4}\.\d{2}\.\d{2}/.test(s)) return s.slice(0, 10).replace(/\./g, '-');
  if (/^\d{4}\/\d{2}\/\d{2}/.test(s)) return s.slice(0, 10).replace(/\//g, '-');
  if (/^\d{8}$/.test(s)) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  const mdy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
  if (mdy) {
    let year = Number(mdy[3]);
    if (year < 100) year += 2000;
    const month = String(mdy[1]).padStart(2, '0');
    const day = String(mdy[2]).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  const n = Number(s);
  if (!isNaN(n) && n > 20000 && n < 60000) {
    const d = new Date(Math.round((n - 25569) * 86400 * 1000));
    return d.toISOString().slice(0, 10);
  }
  return s;
}

function normalizeMaterialName(name: string): string {
  if (!name) return '';
  return name
    .replace(/^\[(냉동|냉장|상온|소모품|부자재|포장재)\]\s*/, '')
    .replace(/^[●★■◆▲▼*]/, '')
    .replace(/_?(리테일|네트웍스|금행|동원|진보|CJ|대선|DS유통|NS유통|이우|직배|오쉐프|쉐프원)/gi, '')
    .replace(/\(.*?\)/g, '')
    .replace(/\([^)]*$/g, '') // 엑셀 30자 잘림 등으로 닫히지 않은 괄호 제거
    .replace(/\[.*?\]/g, '')
    .replace(/box|pk/gi, '')
    .replace(/[0-9]+(kg|g|ea|봉|통|캔|박스|롤|매|줄|L|ml|%)/gi, '')
    .replace(/[\(\)\*\-\_\/\,\.\s]/g, '')
    .toLowerCase()
    .trim();
}

export interface UploadReceivingItem {
  receivingDate: string;
  orderNo?: string;
  orderDate?: string;
  partnerName: string;
  category: string;
  productName: string;
  spec?: string;
  unit?: string;
  orderPrice?: number;
  orderQty?: number;
  orderAmt?: number;
  carNo?: string;
  recvQty: number;
  expiryDate?: string;
  carTemp?: string;
  markStatus?: string;
  lookStatus?: string;
  carClean?: string;
  totalJudge?: string;
  buyPrice: number;
  recvAmt: number;
  diffQty?: number;
  diffAmt?: number;
  lotNo?: string;
}

export async function POST(req: NextRequest) {
  const auth = await requireSession({ categoryId: 'purchase', action: 'write' });
  if (auth.error) return auth.error;

  try {
    const body = await req.json();
    const {
      rows = [],
      options = {
        updateStock: true,
        updatePrice: true,
        syncPo: false,
        createLedger: true,
      },
    } = body as {
      rows: UploadReceivingItem[];
      options?: {
        updateStock?: boolean;
        updatePrice?: boolean;
        syncPo?: boolean;
        createLedger?: boolean;
        allowDuplicate?: boolean;
      };
    };

    if (!Array.isArray(rows) || rows.length === 0) {
      return NextResponse.json(
        { success: false, error: '업로드할 입고 품목 데이터가 없습니다.' },
        { status: 400 }
      );
    }

    // 1. 거래처 + 입고일자별 그룹핑
    const grouped = new Map<string, { partnerName: string; receivingDate: string; items: UploadReceivingItem[] }>();

    for (const row of rows) {
      const pName = (row.partnerName || '공급사미지정').trim();
      const rDate = normalizeDate(row.receivingDate) || kstToday();
      row.receivingDate = rDate;
      if (row.orderDate) row.orderDate = normalizeDate(row.orderDate);
      const key = `${rDate}|${pName}`;

      if (!grouped.has(key)) {
        grouped.set(key, { partnerName: pName, receivingDate: rDate, items: [] });
      }
      grouped.get(key)!.items.push(row);
    }

    let totalImportedDetails = 0;
    let totalImportedReceivings = 0;
    let totalImportedAmount = 0;
    let skippedDuplicateCount = 0;

    const uploadDates = Array.from(new Set(Array.from(grouped.values()).map((g) => g.receivingDate)));

    // 2. 고속 일괄 트랜잭션 (사전 메모리 캐싱으로 수천 회의 DB 라운드트립 제거)
    await prisma.$transaction(
      async (tx) => {
        // [캐싱 0] 동일 입고일 중복 업로드 방지용 기존 입고 상세 조회
        const existingRecvDetails =
          !options.allowDuplicate && uploadDates.length > 0
            ? await tx.receivingDetail.findMany({
                where: { receiving: { receivingDate: { in: uploadDates } } },
                select: {
                  productId: true,
                  receivedQty: true,
                  receiving: { select: { receivingDate: true } },
                },
              })
            : [];
        const existingDateProdQtySet = new Set<string>();
        const existingDateProdSet = new Set<string>();
        for (const ed of existingRecvDetails) {
          const d = ed.receiving?.receivingDate;
          if (!d) continue;
          existingDateProdSet.add(`${d}|${ed.productId}`);
          existingDateProdQtySet.add(`${d}|${ed.productId}|${Math.round(Number(ed.receivedQty || 0) * 100)}`);
        }
        // [캐싱 1] 모든 파트너 사전 조회
        const allPartners = await tx.partner.findMany();
        const partnerMap = new Map<string, any>();
        for (const p of allPartners) {
          partnerMap.set(p.name.trim(), p);
        }

        // 새 파트너 등록 필요 시 생성
        let newPartnerSeq = 1;
        for (const [_, group] of grouped.entries()) {
          const pName = group.partnerName;
          if (!partnerMap.has(pName)) {
            const found = allPartners.find(
              (p) => p.name.includes(pName) || pName.includes(p.name)
            );
            if (found) {
              partnerMap.set(pName, found);
            } else {
              const newId = `V${Date.now().toString().slice(-6)}${String(newPartnerSeq++).padStart(2, '0')}`;
              const created = await tx.partner.create({
                data: {
                  id: newId,
                  name: pName,
                  partnerType: 'P',
                },
              });
              partnerMap.set(pName, created);
              allPartners.push(created);
            }
          }
        }

        // [캐싱 2] 품목 사전 조회 (활성 원재료/부자재 및 정규 품번 우선 정렬)
        const rawProducts = await tx.product.findMany({
          where: {
            category: { notIn: ['완성품', '반제품'] },
          },
          orderBy: [{ isUsed: 'desc' }, { id: 'asc' }],
        });
        const allProducts = [...rawProducts].sort((a, b) => {
          if (a.isUsed !== b.isUsed) return a.isUsed ? -1 : 1;
          const aMat = a.productCode.startsWith('MAT-') || a.productCode.startsWith('GFS-') ? 1 : 0;
          const bMat = b.productCode.startsWith('MAT-') || b.productCode.startsWith('GFS-') ? 1 : 0;
          if (aMat !== bMat) return aMat - bMat;
          return a.id - b.id;
        });
        const activeProducts = allProducts.filter((p) => p.isUsed);
        const searchPool = activeProducts.length > 0 ? activeProducts : allProducts;

        const productMap = new Map<string, any>();
        const canonProductMap = new Map<string, any>();
        const normalizedProductMap = new Map<string, any>();
        for (const p of searchPool) {
          if (!productMap.has(p.name.trim())) productMap.set(p.name.trim(), p);
          if (!productMap.has(p.name.replace(/\s+/g, ''))) productMap.set(p.name.replace(/\s+/g, ''), p);
          const canon = normName(p.name);
          if (canon && !canonProductMap.has(canon)) {
            canonProductMap.set(canon, p);
          }
          const norm = normalizeMaterialName(p.name);
          if (norm && !normalizedProductMap.has(norm)) {
            normalizedProductMap.set(norm, p);
          }
        }

        // [캐싱 3] 발주서(PO) 사전 조회 (명시된 orderNo + 미입고 대기 중인 기존 발주서 일괄 조회)
        const orderNos = Array.from(
          new Set(rows.map((r) => (r.orderNo || '').trim()).filter(Boolean))
        );
        const poOrConditions: any[] = [];
        if (orderNos.length > 0) {
          poOrConditions.push({ orderNo: { in: orderNos } });
        }
        if (options.syncPo) {
          poOrConditions.push({
            status: { notIn: ['발주취소', '취소', '입고완료'] },
            details: { some: { remainQty: { gt: 0 } } },
          });
        }
        const existingPos =
          poOrConditions.length > 0
            ? await tx.purchaseOrder.findMany({
                where: { OR: poOrConditions },
                include: { details: true },
                orderBy: [{ orderDate: 'asc' }, { id: 'asc' }],
              })
            : [];
        const poMap = new Map<string, any>();
        const syncedPoMap = new Map<string, any>();
        const pendingDetailsByProductId = new Map<number, Array<{ po: any; detail: any }>>();
        for (const po of existingPos) {
          poMap.set(po.orderNo, po);
          if (orderNos.includes(po.orderNo)) {
            syncedPoMap.set(po.orderNo, po);
          }
          if (!['발주취소', '취소', '입고완료'].includes(po.status)) {
            for (const d of po.details || []) {
              if ((d.remainQty || 0) > 0) {
                const list = pendingDetailsByProductId.get(d.productId) || [];
                list.push({ po, detail: d });
                pendingDetailsByProductId.set(d.productId, list);
              }
            }
          }
        }

        // [캐싱 4] 재고(Inventory) 사전 조회 (품목당 정본 1행 우선 매칭으로 중복 창고 행 생성 원천 차단)
        const allInventories = await tx.inventory.findMany({ orderBy: { id: 'asc' } });
        const invMap = new Map<string, any>(); // key: `${productId}_${warehouse}`
        const invByProdId = new Map<number, any>();
        for (const inv of allInventories) {
          invMap.set(`${inv.productId}_${inv.warehouse}`, inv);
          if (!invByProdId.has(inv.productId)) {
            invByProdId.set(inv.productId, inv);
          }
        }

        // [캐싱 5] 구매단가(ProductPrice) 사전 조회
        const allPrices = options.updatePrice
          ? await tx.productPrice.findMany({
              orderBy: [{ effectiveDate: 'desc' }, { id: 'desc' }],
            })
          : [];
        const pricesByProductId = new Map<number, typeof allPrices>();
        for (const pr of allPrices) {
          const list = pricesByProductId.get(pr.productId);
          if (list) list.push(pr);
          else pricesByProductId.set(pr.productId, [pr]);
        }
        const priceCreates: any[] = [];
        const dirtyPriceMap = new Map<number, { purchasePrice: number; remark: string }>();
        const invPriceSyncMap = new Map<number, number>();
        const receivingHeaders: any[] = [];
        const pendingReceivingDetails: { receivingNo: string; detail: any }[] = [];
        const ledgerCreates: any[] = [];
        const poDetailCreates: any[] = [];
        const dirtyPoDetailMap = new Map<number, { unit: string; receivedQty: number; remainQty: number }>();
        const invCreates: any[] = [];
        const dirtyInvMap = new Map<
          number,
          { currentQty: number; stockAmount: number; unitPrice: number; lastInDate: string; expiryDate: string; lotNo: string }
        >();
        let newProductSeq = 1;

        // 그룹별 Receiving 헤더 및 상세 생성
        let seq = 1;
        for (const [_, group] of grouped.entries()) {
          const partner = partnerMap.get(group.partnerName);
          const partnerId = partner?.id || 'V_DEFAULT';
          const groupDate = group.receivingDate;
          const receivingNo = makeDocNo('RC', groupDate) + `-${String(seq++).padStart(3, '0')}`;

          const groupTotalAmt = group.items.reduce((s, it) => s + (it.recvAmt || 0), 0);
          totalImportedAmount += groupTotalAmt;

          const detailCreates: any[] = [];

          for (const item of group.items) {
            const rawName = (item.productName || '').trim();
            const cleanName = rawName.replace(/\u00A0/g, ' ');
            const matchKey = cleanName.replace(/\s+/g, '');

            // 창고 자동 분류
            let warehouse = '상온';
            const cat = item.category || '';
            if (cat === '부자재' || cat === '포장재' || /용기|뚜껑|바구니|롤|비닐|박스|에코젠|PP/i.test(cleanName)) {
              warehouse = '부자재';
            } else if (/냉동/i.test(cleanName)) {
              warehouse = '냉동';
            } else if (/냉장/i.test(cleanName) || /치즈|김치|햄|소시지/i.test(cleanName)) {
              warehouse = '냉장1';
            } else {
              warehouse = '상온';
            }

            // 품목(Product) 확인 (정확 일치 -> 정본 별칭(normName) -> 정규화 매칭 -> 포함 매칭 -> 없을 때만 신규 생성)
            let product = productMap.get(cleanName) || productMap.get(matchKey);
            if (!product) {
              const cleanSpec = (item.spec || '').trim();
              const canonCandidates = [
                normName(cleanName),
                ...(cleanSpec && cleanSpec !== '-'
                  ? [normName(`${cleanName}(${cleanSpec})`), normName(`${cleanName} ${cleanSpec}`)]
                  : []),
              ].filter(Boolean);
              for (const ck of canonCandidates) {
                const hit = canonProductMap.get(ck);
                if (hit) {
                  product = hit;
                  break;
                }
              }
            }
            if (!product) {
              const normKey = normalizeMaterialName(cleanName);
              if (normKey && normalizedProductMap.has(normKey)) {
                product = normalizedProductMap.get(normKey);
              } else if (normKey && normKey.length >= 3) {
                const found = searchPool.find((p) => {
                  const pNorm = normalizeMaterialName(p.name);
                  return pNorm && (pNorm.includes(normKey) || normKey.includes(pNorm));
                });
                if (found) {
                  product = found;
                }
              }
              // 비활성(isUsed=false) 마스터 품목 중에서도 정규화 일치 시 신규 가짜 품목 대신 재활성화 매칭
              if (!product && normKey && normKey.length >= 3) {
                const inactiveMatch = allProducts.find((p) => {
                  if (p.isUsed) return false;
                  const pNorm = normalizeMaterialName(p.name);
                  return pNorm && (pNorm === normKey || pNorm.includes(normKey) || normKey.includes(pNorm));
                });
                if (inactiveMatch) {
                  await tx.product.update({
                    where: { id: inactiveMatch.id },
                    data: { isUsed: true, status: '사용' },
                  });
                  inactiveMatch.isUsed = true;
                  searchPool.push(inactiveMatch);
                  product = inactiveMatch;
                }
              }
            }

            if (!product) {
              const pCode = `MAT-${Date.now().toString().slice(-6)}-${String(newProductSeq++).padStart(3, '0')}`;
              product = await tx.product.create({
                data: {
                  productCode: pCode,
                  name: cleanName,
                  spec: item.spec || '-',
                  unit: item.unit || 'box',
                  category: warehouse === '부자재' ? '부자재' : '원재료',
                  warehouse,
                  partnerId,
                  boxQty: 1,
                  isUsed: true,
                },
              });
              allProducts.push(product);
              searchPool.push(product);
              const newCanon = normName(cleanName);
              if (newCanon) canonProductMap.set(newCanon, product);
              const newNorm = normalizeMaterialName(cleanName);
              if (newNorm) normalizedProductMap.set(newNorm, product);
            }

            // 검색 캐시에 등록하여 이후 동일 항목 즉시 매칭
            productMap.set(cleanName, product);
            productMap.set(matchKey, product);

            // 동일 입고일 + 동일 품목 중복 업로드 차단 (수량까지 같거나 이미 당일 입고 기록이 존재하는 경우 건너뜀)
            if (!options.allowDuplicate && item.recvQty > 0) {
              const dupQtyKey = `${groupDate}|${product.id}|${Math.round(Number(item.recvQty) * 100)}`;
              const dupProdKey = `${groupDate}|${product.id}`;
              if (existingDateProdQtySet.has(dupQtyKey) || existingDateProdSet.has(dupProdKey)) {
                skippedDuplicateCount++;
                continue;
              }
            }

            if (product.warehouse && ['냉장1', '냉장2', '냉동', '상온', '부자재'].includes(product.warehouse)) {
              warehouse = product.warehouse;
            }

            const packUnit = normalizePackUnit(product.boxQty);
            const isBoxInput =
              isBoxUnitLabel(item.unit) ||
              (!isBagUnitLabel(item.unit) && packUnit > 1);
            const savedUnit = isBoxInput ? 'box' : (String(item.unit || '').trim() || product.unit || '봉');
            const bagRecvQty = isBoxInput ? item.recvQty * packUnit : item.recvQty;
            const rawBuyPrice = Number(item.buyPrice) || 0;
            const bagBuyPrice =
              isBoxInput && packUnit > 1 && rawBuyPrice > 0
                ? calcBagPriceFromBox(rawBuyPrice, packUnit)
                : rawBuyPrice;

            // 구매단가 최신화 (ProductPrice: 변동 시에만 봉단가 기준 추가 + 동일 품목 전체 재고 단가 동기화)
            if (options.updatePrice && bagBuyPrice > 0) {
              const latestPrices = (pricesByProductId.get(product.id) || []).slice(0, 10);
              const curMasterBag = pickLatestValidPurchasePrice(latestPrices);
              const priceChanged = Math.abs(curMasterBag - bagBuyPrice) > 0.01;
              if (priceChanged) {
                const sameDay = latestPrices.find(
                  (pr) => normalizeDate(pr.effectiveDate) === groupDate
                );
                const priceRemark = `입고파일 단가수정 반영 (${groupDate})`;
                if (sameDay) {
                  sameDay.purchasePrice = bagBuyPrice;
                  if (sameDay.id) {
                    dirtyPriceMap.set(sameDay.id, {
                      purchasePrice: bagBuyPrice,
                      remark: priceRemark,
                    });
                  }
                } else {
                  const newPriceData = {
                    productId: product.id,
                    purchasePrice: bagBuyPrice,
                    effectiveDate: groupDate,
                    remark: priceRemark,
                  };
                  priceCreates.push(newPriceData);
                  const list = pricesByProductId.get(product.id);
                  if (list) list.unshift(newPriceData as any);
                  else pricesByProductId.set(product.id, [newPriceData as any]);
                }
              }
              const existingProdInv = invByProdId.get(product.id);
              if (
                existingProdInv?.id &&
                (priceChanged || Math.abs((Number(existingProdInv.unitPrice) || 0) - bagBuyPrice) > 0.01)
              ) {
                invPriceSyncMap.set(product.id, bagBuyPrice);
              }
            }

            // 발주서 연동 (PurchaseOrder / PurchaseOrderDetail: 박스 수량 및 박스 단가 기준)
            if (options.syncPo && item.orderNo) {
              const orderNo = item.orderNo.trim();
              let po = poMap.get(orderNo);
              if (!po) {
                po = await tx.purchaseOrder.create({
                  data: {
                    orderNo,
                    orderDate: normalizeDate(item.orderDate) || groupDate,
                    partnerId,
                    partnerName: group.partnerName,
                    deliveryDate: groupDate,
                    status: item.diffQty && item.diffQty < 0 ? '부분입고' : '입고완료',
                    totalAmount: 0,
                  },
                  include: { details: true },
                });
                poMap.set(orderNo, po);
              }
              syncedPoMap.set(orderNo, po);

              // PurchaseOrderDetail 확인 또는 생성
              const poDetail = po.details?.find((d: any) => d.productId === product.id);
              const orderQty = item.orderQty || item.recvQty || 0;
              const fallbackBoxPrice =
                bagBuyPrice > 0 ? calcBoxPrice(bagBuyPrice, packUnit) : 0;
              const orderPrice =
                Number(item.orderPrice || item.buyPrice || fallbackBoxPrice) || 0;
              const detailAmount = Math.round(
                Number(item.orderAmt) || orderQty * orderPrice
              );

              if (!poDetail) {
                const newPodData = {
                  purchaseOrderId: po.id,
                  productId: product.id,
                  productCode: product.productCode,
                  productName: product.name,
                  category: product.category,
                  unit: savedUnit,
                  orderQty,
                  unitPrice: orderPrice,
                  amount: detailAmount,
                  receivedQty: item.recvQty,
                  remainQty: Math.max(0, orderQty - item.recvQty),
                };
                poDetailCreates.push(newPodData);
                if (!po.details) po.details = [];
                po.details.push(newPodData);
              } else {
                const newRecv = (poDetail.receivedQty || 0) + item.recvQty;
                const newRemain = Math.max(0, (poDetail.orderQty || 0) - newRecv);
                poDetail.unit = poDetail.unit || savedUnit;
                poDetail.receivedQty = newRecv;
                poDetail.remainQty = newRemain;
                if (poDetail.id) {
                  dirtyPoDetailMap.set(poDetail.id, {
                    unit: poDetail.unit,
                    receivedQty: newRecv,
                    remainQty: newRemain,
                  });
                }
              }

              // ★ 외부 발주번호(pc*/wh* 등)로 입고 업로드 시에도 기존 ERP 미입고 발주서(PO-*)에서 동일 품목 자동 차감
              //   - 입고예정일(deliveryDate)이 이번 입고일(groupDate) 이하인 발주서, 또는
              //   - D+2 등록 거래처가 실제로 D+1에 조기 입고된 경우(입고전표 발주일 === ERP PO 발주일)만 차감
              //   - 다른 날 발주된 미래 입고예정 발주서(예: 12/02 입고 시 12/03 발주·12/05 예정분)는 절대 선차감 금지!
              if (!orderNo.startsWith('PO-') && item.recvQty > 0) {
                const extOrderDate = normalizeDate(item.orderDate) || normalizeDate(po?.orderDate) || '';
                const erpCandidates = (pendingDetailsByProductId.get(product.id) || [])
                  .filter((c) => {
                    if (!String(c.po.orderNo || '').startsWith('PO-')) return false;
                    if ((c.detail.remainQty || 0) <= 0) return false;
                    const poOrderDate = normalizeDate(c.po.orderDate) || '';
                    if (poOrderDate && poOrderDate > groupDate) return false;
                    const poDelivDate = normalizeDate(c.po.deliveryDate) || '';
                    const isSameOrderDate = Boolean(extOrderDate && poOrderDate && poOrderDate === extOrderDate);
                    if (poDelivDate && poDelivDate > groupDate && !isSameOrderDate) return false;
                    return true;
                  })
                  .sort((a, b) => {
                    // 1순위: 발주일이 입고전표 발주일(extOrderDate)과 정확히 일치 (D+2→D+1 조기입고 정밀 매칭)
                    const aSameOd = extOrderDate && (normalizeDate(a.po.orderDate) || '') === extOrderDate ? 0 : 1;
                    const bSameOd = extOrderDate && (normalizeDate(b.po.orderDate) || '') === extOrderDate ? 0 : 1;
                    if (aSameOd !== bSameOd) return aSameOd - bSameOd;
                    // 2순위: 입고예정일이 이번 입고일(groupDate)과 정확히 일치
                    const aExact = (normalizeDate(a.po.deliveryDate) || '') === groupDate ? 0 : 1;
                    const bExact = (normalizeDate(b.po.deliveryDate) || '') === groupDate ? 0 : 1;
                    if (aExact !== bExact) return aExact - bExact;
                    // 3순위: 동일 거래처
                    const aSameP = a.po.partnerId === partnerId ? 0 : 1;
                    const bSameP = b.po.partnerId === partnerId ? 0 : 1;
                    if (aSameP !== bSameP) return aSameP - bSameP;
                    // 4순위: 오래된 발주서 우선 (FIFO)
                    return (
                      String(a.po.orderDate || '').localeCompare(String(b.po.orderDate || '')) ||
                      (Number(a.po.id) || 0) - (Number(b.po.id) || 0)
                    );
                  });
                if (erpCandidates.length > 0) {
                  let remainingToDeduct = item.recvQty;
                  for (const { po: erpPo, detail: erpDetail } of erpCandidates) {
                    if (remainingToDeduct <= 0) break;
                    const avail = Number(erpDetail.remainQty) || 0;
                    if (avail <= 0) continue;
                    const deduct = Math.min(remainingToDeduct, avail);
                    const newRecv = (Number(erpDetail.receivedQty) || 0) + deduct;
                    const newRemain = Math.max(0, (Number(erpDetail.orderQty) || 0) - newRecv);
                    erpDetail.receivedQty = newRecv;
                    erpDetail.remainQty = newRemain;
                    dirtyPoDetailMap.set(erpDetail.id, {
                      unit: erpDetail.unit || savedUnit,
                      receivedQty: newRecv,
                      remainQty: newRemain,
                    });
                    syncedPoMap.set(erpPo.orderNo, erpPo);
                    remainingToDeduct -= deduct;
                  }
                }
              }
            } else if (options.syncPo && item.recvQty > 0) {
              // 발주번호가 없는 엑셀 업로드 시 동일 품목의 미입고 발주 자동 차감 연동 (미래 입고예정 발주서 선차감 방지)
              const candidates = (pendingDetailsByProductId.get(product.id) || [])
                .filter((c) => {
                  if ((c.detail.remainQty || 0) <= 0) return false;
                  const poOrderDate = normalizeDate(c.po.orderDate) || '';
                  if (poOrderDate && poOrderDate > groupDate) return false;
                  const poDelivDate = normalizeDate(c.po.deliveryDate) || '';
                  if (poDelivDate && poDelivDate > groupDate) return false;
                  return true;
                })
                .sort((a, b) => {
                  const aExact = (normalizeDate(a.po.deliveryDate) || '') === groupDate ? 0 : 1;
                  const bExact = (normalizeDate(b.po.deliveryDate) || '') === groupDate ? 0 : 1;
                  if (aExact !== bExact) return aExact - bExact;
                  const aSameP = a.po.partnerId === partnerId ? 0 : 1;
                  const bSameP = b.po.partnerId === partnerId ? 0 : 1;
                  if (aSameP !== bSameP) return aSameP - bSameP;
                  return (
                    String(a.po.orderDate || '').localeCompare(String(b.po.orderDate || '')) ||
                    (Number(a.po.id) || 0) - (Number(b.po.id) || 0)
                  );
                });
              if (candidates.length > 0) {
                let remainingToDeduct = item.recvQty;
                for (const { po, detail } of candidates) {
                  if (remainingToDeduct <= 0) break;
                  const avail = Number(detail.remainQty) || 0;
                  if (avail <= 0) continue;
                  const deduct = Math.min(remainingToDeduct, avail);
                  const newRecv = (Number(detail.receivedQty) || 0) + deduct;
                  const newRemain = Math.max(0, (Number(detail.orderQty) || 0) - newRecv);
                  detail.receivedQty = newRecv;
                  detail.remainQty = newRemain;
                  dirtyPoDetailMap.set(detail.id, {
                    unit: detail.unit || savedUnit,
                    receivedQty: newRecv,
                    remainQty: newRemain,
                  });
                  syncedPoMap.set(po.orderNo, po);
                  remainingToDeduct -= deduct;
                }
              }
            }

            const rawLot = item.lotNo
              ? String(item.lotNo).replace(/\d{1,2}\/\d{1,2}\/\d{2,4}/g, groupDate.replace(/-/g, '').slice(2))
              : '';
            const lotNo =
              rawLot ||
              `LOT-${groupDate.replace(/-/g, '')}-${product.productCode.slice(-4)}`;
            const expiryDate = normalizeDate(item.expiryDate) || '2027-10-25';
            const inspectResult = item.totalJudge === 'X' ? '불합격' : '합격';

            // 실재고 (Inventory: 봉/낱개 수량 및 봉 단가 기준 가산)
            const invKey = `${product.id}_${warehouse}`;
            const existingInv = invMap.get(invKey) || invByProdId.get(product.id);

            if (options.updateStock && item.recvQty > 0) {
              if (existingInv) {
                const nextQty = (Number(existingInv.currentQty) || 0) + bagRecvQty;
                const finalUnitPrice =
                  bagBuyPrice > 0 ? bagBuyPrice : (Number(existingInv.unitPrice) || 0);
                const nextStockAmount = Math.round(nextQty * finalUnitPrice);
                existingInv.currentQty = nextQty;
                existingInv.unitPrice = finalUnitPrice;
                existingInv.stockAmount = nextStockAmount;
                existingInv.lastInDate = groupDate;
                existingInv.expiryDate = expiryDate;
                existingInv.lotNo = lotNo;
                if (existingInv.id) {
                  dirtyInvMap.set(existingInv.id, {
                    currentQty: nextQty,
                    stockAmount: nextStockAmount,
                    unitPrice: finalUnitPrice,
                    lastInDate: groupDate,
                    expiryDate,
                    lotNo,
                  });
                }
              } else {
                const newInvData = {
                  productId: product.id,
                  productCode: product.productCode,
                  productName: product.name,
                  category: product.category,
                  lotNo,
                  expiryDate,
                  warehouse,
                  currentQty: bagRecvQty,
                  unit: product.unit || '봉',
                  unitPrice: bagBuyPrice,
                  stockAmount: Math.round(bagRecvQty * bagBuyPrice),
                  lastInDate: groupDate,
                };
                invCreates.push(newInvData);
                invMap.set(invKey, newInvData);
                invByProdId.set(product.id, newInvData);
              }
            }

            // 자재수불부 (MaterialLedger: 봉 수량 및 봉 단가 기준 배치 등록)
            if (options.createLedger && item.recvQty > 0) {
              const curInv = invByProdId.get(product.id);
              const ledgerCurQty = curInv ? curInv.currentQty : bagRecvQty;
              ledgerCreates.push({
                ledgerDate: groupDate,
                productId: product.id,
                productCode: product.productCode,
                productName: product.name,
                category: product.category,
                unit: product.unit || '봉',
                carryOverQty: 0,
                inQty: bagRecvQty,
                outQty: 0,
                adjustQty: 0,
                currentQty: ledgerCurQty,
                unitPrice: bagBuyPrice,
                stockAmount: Math.round(ledgerCurQty * bagBuyPrice),
                txnType: '정규입고',
                refNo: receivingNo,
                remark: `[파일업로드] ${group.partnerName} (${cleanName}, 차량:${item.carNo || '-'}, 온도:${item.carTemp || '-'})`,
              });
            }

            detailCreates.push({
              productId: product.id,
              productCode: product.productCode,
              productName: product.name,
              lotNo,
              expiryDate,
              receivedQty: item.recvQty,
              unit: savedUnit,
              unitPrice: item.buyPrice,
              amount: item.recvAmt,
              boxQty: packUnit,
              warehouse,
              inspectResult,
              remark: `차량:${item.carNo || '-'}, 온도:${item.carTemp || '-'}, 판정:${inspectResult}, 규격:${item.spec || '-'}`,
            });

            totalImportedDetails++;
          }

          // Receiving 마스터 전표 및 상세 배치 큐 적재 (중복 제외 후 유효 품목이 있는 경우만 생성)
          if (detailCreates.length === 0) {
            continue;
          }
          const actualGroupAmt = detailCreates.reduce((s, d) => s + (Number(d.amount) || 0), 0);
          totalImportedAmount += actualGroupAmt - groupTotalAmt;
          receivingHeaders.push({
            receivingNo,
            receivingDate: groupDate,
            partnerId,
            partnerName: group.partnerName,
            status: '입고완료',
            totalAmount: actualGroupAmt,
            remark: `[입고현황 파일 업로드] 총 ${detailCreates.length}개 품목 정상 검수 완료`,
          });
          for (const d of detailCreates) {
            pendingReceivingDetails.push({ receivingNo, detail: d });
          }

          totalImportedReceivings++;
        }

        if (receivingHeaders.length > 0) {
          await tx.receiving.createMany({ data: receivingHeaders });
          const createdReceivings = await tx.receiving.findMany({
            where: { receivingNo: { in: receivingHeaders.map((h) => h.receivingNo) } },
            select: { id: true, receivingNo: true },
          });
          const recvIdByNo = new Map<string, number>();
          for (const r of createdReceivings) {
            recvIdByNo.set(r.receivingNo, r.id);
          }
          const detailRows = pendingReceivingDetails
            .map((item) => {
              const receivingId = recvIdByNo.get(item.receivingNo);
              return receivingId ? { receivingId, ...item.detail } : null;
            })
            .filter(Boolean);
          if (detailRows.length > 0) {
            await tx.receivingDetail.createMany({ data: detailRows });
          }
        }

        if (priceCreates.length > 0) {
          await tx.productPrice.createMany({ data: priceCreates });
        }
        const dirtyPriceEntries = Array.from(dirtyPriceMap.entries());
        for (let i = 0; i < dirtyPriceEntries.length; i += 15) {
          await Promise.all(
            dirtyPriceEntries.slice(i, i + 15).map(([id, data]) =>
              tx.productPrice.update({ where: { id }, data })
            )
          );
        }

        const invPriceEntries = Array.from(invPriceSyncMap.entries());
        for (let i = 0; i < invPriceEntries.length; i += 15) {
          await Promise.all(
            invPriceEntries.slice(i, i + 15).map(([productId, unitPrice]) =>
              tx.inventory.updateMany({ where: { productId }, data: { unitPrice } })
            )
          );
        }

        if (invCreates.length > 0) {
          await tx.inventory.createMany({ data: invCreates });
        }
        const dirtyInvEntries = Array.from(dirtyInvMap.entries());
        for (let i = 0; i < dirtyInvEntries.length; i += 15) {
          await Promise.all(
            dirtyInvEntries.slice(i, i + 15).map(([id, data]) =>
              tx.inventory.update({ where: { id }, data })
            )
          );
        }

        if (poDetailCreates.length > 0) {
          await tx.purchaseOrderDetail.createMany({ data: poDetailCreates });
        }
        const dirtyPoEntries = Array.from(dirtyPoDetailMap.entries());
        for (let i = 0; i < dirtyPoEntries.length; i += 15) {
          await Promise.all(
            dirtyPoEntries.slice(i, i + 15).map(([id, data]) =>
              tx.purchaseOrderDetail.update({ where: { id }, data })
            )
          );
        }

        if (ledgerCreates.length > 0) {
          await tx.materialLedger.createMany({ data: ledgerCreates });
        }

        // 발주 연동(syncPo) 시 모든 수정/생성된 PO 헤더의 총액 및 입수상태를 메모리 상세 합계 기준으로 재계산
        if (options.syncPo) {
          const poList = Array.from(syncedPoMap.values());
          for (let i = 0; i < poList.length; i += 15) {
            await Promise.all(
              poList.slice(i, i + 15).map((po) => {
                const allDetails = po.details || [];
                const sumAmount = Math.round(
                  allDetails.reduce((s: number, d: any) => s + (Number(d.amount) || 0), 0)
                );
                const allDone =
                  allDetails.length > 0 && allDetails.every((d: any) => (d.remainQty || 0) <= 0);
                const anyRecv = allDetails.some((d: any) => (d.receivedQty || 0) > 0);
                return tx.purchaseOrder.update({
                  where: { id: po.id },
                  data: {
                    totalAmount: sumAmount,
                    status: allDone ? '입고완료' : anyRecv ? '부분입고' : '발주',
                  },
                });
              })
            );
          }
        }
      },
      { timeout: 120000, maxWait: 20000 }
    );

    if (totalImportedDetails === 0 && skippedDuplicateCount > 0) {
      return NextResponse.json(
        {
          success: false,
          error: `선택한 파일의 ${skippedDuplicateCount}개 품목이 모두 해당 입고일(${uploadDates.join(', ')})에 이미 등록되어 있어 중복 등록이 차단되었습니다.`,
        },
        { status: 409 }
      );
    }

    await touchDashboardSnapshot();

    const dupNote =
      skippedDuplicateCount > 0 ? ` (이미 등록된 중복 ${skippedDuplicateCount}건 자동 제외)` : '';

    return NextResponse.json({
      success: true,
      message: `입고 파일의 총 ${totalImportedDetails}개 품목(전표 ${totalImportedReceivings}건, 총액 ₩${totalImportedAmount.toLocaleString()})이 성공적으로 등록되었습니다.${dupNote}`,
      data: {
        totalDetails: totalImportedDetails,
        totalHeaders: totalImportedReceivings,
        totalAmount: totalImportedAmount,
        skippedDuplicates: skippedDuplicateCount,
      },
    });
  } catch (error: any) {
    console.error('Receiving upload error:', error);
    return NextResponse.json(
      { success: false, error: error.message || '입고 파일 처리 중 오류가 발생했습니다.' },
      { status: 500 }
    );
  }
}

/**
 * 거래처별 발주채널 및 마감시간 마스터 (엑셀 발주시트 기준)
 * 검토표 PDF 인쇄 시 마감시간 타임라인 체크리스트 및 거래처 매칭표 생성에 사용됩니다.
 */

export interface SupplierOrderChannelInfo {
  channel: string; // 발주채널 (예: 발주고, GS통합구매, 카톡, 진주전산, CJ전산, 이메일)
  deadline: string; // 마감시간 표시 (예: '11:00', '13:00', '14:00', '수시')
  deadlineHour: number; // 정렬용 시(hour, 미정=99)
  note?: string; // 특이사항 메모
}

interface ChannelRule {
  keywords: string[];
  info: SupplierOrderChannelInfo;
}

const SUPPLIER_CHANNEL_RULES: ChannelRule[] = [
  // 11:00 마감
  { keywords: ['씨제이제일제당', 'cj제일제당', 'cj'], info: { channel: 'CJ전산', deadline: '11:00', deadlineHour: 11, note: '일부 16시' } },
  { keywords: ['풍림푸드'], info: { channel: 'GS통합구매', deadline: '11:00', deadlineHour: 11 } },
  { keywords: ['와이디에스'], info: { channel: '카톡', deadline: '11:00', deadlineHour: 11 } },
  { keywords: ['일미농수산'], info: { channel: '카톡', deadline: '11:00', deadlineHour: 11 } },
  { keywords: ['태원식품'], info: { channel: '카톡', deadline: '11:00', deadlineHour: 11 } },
  { keywords: ['동원산업'], info: { channel: '카톡', deadline: '11:00', deadlineHour: 11 } },
  { keywords: ['삼양냉동'], info: { channel: '카톡', deadline: '11:00', deadlineHour: 11 } },
  { keywords: ['정원식품'], info: { channel: '카톡', deadline: '11:00', deadlineHour: 11 } },

  // 12:00 마감
  { keywords: ['한성기업'], info: { channel: '이메일', deadline: '12:00', deadlineHour: 12 } },

  // 13:00 마감
  { keywords: ['진주햄'], info: { channel: '진주전산', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['광주식품'], info: { channel: '발주고', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['이너피스'], info: { channel: '발주고', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['푸드머스'], info: { channel: '발주고', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['성경'], info: { channel: '발주고', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['더원씨푸드'], info: { channel: '발주고', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['만전식품'], info: { channel: '발주고', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['천안fs', '후레쉬서브'], info: { channel: '발주고', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['엠아이'], info: { channel: '발주고', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['롯데웰푸드'], info: { channel: '발주고', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['이엔푸드'], info: { channel: '발주고', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['다인소재'], info: { channel: '카톡', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['어그레이트'], info: { channel: '발주고', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['오뚜기'], info: { channel: '통합구매', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['흥선'], info: { channel: '통합구매', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['한울'], info: { channel: '발주고', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['현대그린푸드'], info: { channel: '발주고', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['후레시미트', '후레쉬미트'], info: { channel: '발주고', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['삼성웰스토리'], info: { channel: '발주고', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['디와이후레쉬'], info: { channel: '발주고', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['미트뱅크'], info: { channel: '발주고', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['매일유업'], info: { channel: '통합구매', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['반찬단지'], info: { channel: '통합구매', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['그래도푸드'], info: { channel: '통합구매', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['야미푸드'], info: { channel: '카톡', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['지앤원'], info: { channel: '카톡', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['이우유통'], info: { channel: '카톡', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['부림'], info: { channel: '카톡', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['평화영농', '평화'], info: { channel: '카톡', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['사조오양'], info: { channel: '통합구매', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['다미푸드텍', '다미푸드택'], info: { channel: '카톡', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['청학'], info: { channel: '통합구매', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['푸른원'], info: { channel: '통합구매', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['농심태경'], info: { channel: '통합구매', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['에프와이지'], info: { channel: '카톡', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['글로벌코리아'], info: { channel: '카톡', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['gmro', '지엠알오'], info: { channel: '카톡', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['대동전산폼'], info: { channel: '카톡', deadline: '13:00', deadlineHour: 13, note: 'MOQ 5b' } },
  { keywords: ['대영하이텍'], info: { channel: '카톡', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['한국아사히소교'], info: { channel: '카톡/메일', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['골드필름'], info: { channel: '발주고', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['거성테크'], info: { channel: '카톡', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['e-printing', 'i-printing', '이프린팅'], info: { channel: '카톡', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['송원기공'], info: { channel: '발주고', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['sg&p', '에스지앤피'], info: { channel: '발주고', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['아이투알'], info: { channel: '발주고', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['케미코'], info: { channel: '발주고', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['정우'], info: { channel: '발주고', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['두레'], info: { channel: '발주고', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['상지인터내쇼날', '상지'], info: { channel: '카톡', deadline: '13:00', deadlineHour: 13, note: '1회 70b±' } },
  { keywords: ['이레팜'], info: { channel: '발주고', deadline: '13:00', deadlineHour: 13 } },

  // 14:00 마감
  { keywords: ['맘스터치'], info: { channel: 'GS통합구매', deadline: '14:00', deadlineHour: 14 } },
  { keywords: ['아워홈'], info: { channel: 'GS통합구매', deadline: '14:00', deadlineHour: 14 } },
  { keywords: ['대상'], info: { channel: '통합구매', deadline: '14:00', deadlineHour: 14 } },
  { keywords: ['엠디에스코리아'], info: { channel: '전산등록', deadline: '14:00', deadlineHour: 14 } },
  { keywords: ['선진fs'], info: { channel: '통합구매', deadline: '14:00', deadlineHour: 14 } },
  { keywords: ['사조대림'], info: { channel: '카톡', deadline: '14:00', deadlineHour: 14 } },
  { keywords: ['에스엔피인터내셔널'], info: { channel: '카톡', deadline: '14:00', deadlineHour: 14 } },

  // 15:00 ~ 16:00 마감
  { keywords: ['ns유통'], info: { channel: '카톡', deadline: '15:00', deadlineHour: 15 } },
  { keywords: ['동방푸드마스타'], info: { channel: '카톡', deadline: '15:00', deadlineHour: 15 } },
  { keywords: ['spc삼립', '삼립'], info: { channel: '삼립전산', deadline: '16:00', deadlineHour: 16 } },
  { keywords: ['하늘푸드'], info: { channel: '카톡', deadline: '16:00', deadlineHour: 16 } },

  // 수시(카톡)
  { keywords: ['사옹원'], info: { channel: '카톡', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['제이제이'], info: { channel: '카톡', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['제이아이'], info: { channel: '카톡', deadline: '13:00', deadlineHour: 13 } },
  { keywords: ['제니코'], info: { channel: '카톡', deadline: '13:00', deadlineHour: 13 } },
];

export function getSupplierOrderChannel(supplierName?: string | null): SupplierOrderChannelInfo {
  const norm = String(supplierName || '').toLowerCase().replace(/\s+/g, '');
  if (!norm) return { channel: '확인필요', deadline: '수시', deadlineHour: 99 };
  for (const rule of SUPPLIER_CHANNEL_RULES) {
    if (rule.keywords.some((kw) => norm.includes(kw.toLowerCase().replace(/\s+/g, '')))) {
      return rule.info;
    }
  }
  return { channel: '전산/카톡', deadline: '13:00', deadlineHour: 13 };
}

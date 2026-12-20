/*!
 * rlaw_engine.js — 설계검토기 2차 법령 검증 엔진 (R-LAW-01 ~ R-LAW-16)
 * design_step1_housing_v1.md §3-2·§3-3·§3-4 구현. 브라우저 <script> 와 Node require 겸용.
 *
 *   브라우저: <script src="lib/rlaw_engine.js"></script> → window.RLawEngine
 *   Node    : const RLawEngine = require('./lib/rlaw_engine.js')
 *
 * 입력: R-EX 엔진(ReX 1.3.0) analyzeWorkbook() 결과(rexResult) + options
 *   RLawEngine.evaluate(rexResult, { baseDate:'2026-12-18', region:null|'서울'|…, seoulDowntown:null,
 *                                    districtUnitPlan:null, quiet:false })
 * 출력: { engine, ruleSet, baseDate, snapshot{3줄}, input{…}, rules[16], summary{pass,fail,stop,na,total,byRule},
 *         stops[], cards[] }
 *
 * 3대 원칙
 *  1) 기준일(baseDate, 기본 2026-12-18) 분기 — 일조 2026-11-12 개편, 다함께돌봄 2026-11-07,
 *     기계식 주차 2026-07-27, 주택법 리모델링 동의 75→70% 2027-01-01,
 *     한시 용적률 완화 만료(2·3종 2028-05-18 / 준주거·상업 주거복합 2028-03-27 / 관광숙박 2029-01-04),
 *     건축법 §52⑤⑥ 2028-08-12.
 *  2) 지역 분기 — 서울특별시는 서울 조례(도시계획 제10139호·건축 제10170호·주차장 제10187호·주택·정비 제10117호)
 *     원문 대조 기준, 서울 외(또는 지역 미상·주소↔파일명 충돌)는 상위법 잠정계산 + STOP [지자체 조례 확인].
 *  3) 용도·트랙 분기 — 공동주택·주상복합·오피스텔·지산·생숙·물류 등 비대상 규칙은 N/A(비대상).
 *
 * 판정 항목 공통 형식: { id, title, step, status:'PASS'|'FAIL'|'STOP'|'NA', findings[],
 *   basis{statutes[],tags[],quote}, message, stops[안전 멈춤 4요소], card{학습 카드 3요소+appliedHere} }
 *
 * v1.0.0 (2026-12-19) 최초 구현 — R-LAW-01~16, 안전 멈춤 S-01~S-24 축·태그, 학습 카드 스키마.
 * v1.1.0 (2026-12-19) 원문 대조 반영 — R-LAW-13 교통영향평가(도시교통정비 촉진법 시행령 별표1, 서울특별시 교통영향평가에 관한 조례 별표1), R-LAW-14 ZEB(녹색건축법 §17⑥·영 §12·별표1, 제로에너지건축물 인증에 관한 규칙, 에너지절약형 친환경주택의 건설기준, 건축물의 에너지절약설계기준).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else if (typeof define === 'function' && define.amd) define([], factory);
  else root.RLawEngine = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var VERSION = '1.2.0';
  var DEFAULT_BASE_DATE = '2026-12-18';
  var PASS = 'PASS', FAIL = 'FAIL', STOP = 'STOP', NA = 'NA';
  var TOL = { area: 0.01, pct: 0.01, count: 0.5, height: 0.01 };

  // ── 기준일(시행일·부칙 만료일) — ISO 문자열 비교(YYYY-MM-DD)
  var DATES = {
    ZEB_MANDATE_2025_01_01: '2025-01-01',        // 녹색건축법 시행령 §12 개정 시행(ZEB 의무 등급·별표1, 대통령령 제35081호)
    GREEN_HOUSING_ZEB_2025_06_30: '2025-06-30',  // 에너지절약형 친환경주택의 건설기준 개정(고시 제2025-313호 — ZEB 5등급 수준, 1차에너지 100kWh/㎡·yr 미만)
    ENERGY_DESIGN_2025_12_31: '2025-12-31',      // 건축물의 에너지절약설계기준 개정(고시 제2025-738호 — 연면적 1,000㎡↑ ZEB 5등급 수준 의무항목)
    CARE_CENTER_2026_11_07: '2026-11-07',       // 주택건설기준 규정 §55조의2 개정(다함께돌봄센터 포함)
    SUNLIGHT_2026_11_12: '2026-11-12',           // 건축법 §61① 일조 개편(10m/17m)
    MECH_PARKING_2026_07_27: '2026-07-27',       // 주차장법 시행규칙 §16조의2 기계식 규격
    REMODEL_CONSENT_2027_01_01: '2027-01-01',    // 주택법 시행령 별표4 리모델링 동의 75→70%
    RELIEF_RC_2028_03_27: '2028-03-27',          // 서울 도시계획 조례 §51②3 준주거·상업 주거복합 완화 만료
    RELIEF_2_3_2028_05_18: '2028-05-18',         // 서울 도시계획 조례 §51②9 제2·3종 일반주거 완화 만료
    FIRE_52_2028_08_12: '2028-08-12',            // 건축법 §52⑤⑥ 지하주차장·배관 마감 시행
    RELIEF_TOURISM_2029_01_04: '2029-01-04'      // 서울 도시계획 조례 §51②1사 관광숙박 완화 만료
  };

  // ── 축(안전 멈춤 5대 축, safety_stop_spec_v1 §4)
  var AXES = {
    1: '축 1. 유권해석 필요',
    2: '축 2. 개별 필지·자치구 조례 미확인',
    3: '축 3. 고시·공동부령 미대조',
    4: '축 4. 절차·실사 미확인',
    5: '축 5. 스냅샷 불일치'
  };

  // ── 법령 스냅샷(2026-12-18 현행, law.go.kr 원문 대조)
  var SNAPSHOT = {
    baseDate: DEFAULT_BASE_DATE,
    lines: [
      '기준 시점: 2026-12-18 현행 기준',
      '상위법·고시 버전: 건축법(법률 제21880호, 2026.11.12. 시행)·건축법 시행령(대통령령 제36817호, 2026.11.12. 시행)·국토계획법(법률 제21812호, 2026.12.17. 시행)·국토계획법 시행령(대통령령 제36878호, 2026.12.3. 시행)·주차장법(법률 제21413호, 2026.8.28. 시행)·주차장법 시행령(대통령령 제36623호, 2026.8.28. 시행)·주차장법 시행규칙(국토교통부령 제1604호, 2026.7.27. 시행)·주택법(법률 제21902호, 2026.9.8. 시행)·도정법(법률 제21447호, 2026.7.1. 시행)·녹색건축법(법률 제21467호, 2026.9.18. 시행)·녹색건축법 시행령(대통령령 제36231호, 2026.3.31. 시행)·제로에너지건축물 인증에 관한 규칙(기후에너지환경부령 제1호, 2025.10.1. 시행)·환경영향평가법(법률 제21065호, 2025.10.23. 시행)·도시교통정비 촉진법(법률 제21814호, 2026.12.17. 시행)·도시교통정비 촉진법 시행령(대통령령 제36683호, 2026.9.15. 시행)·교육환경보호법(법률 제21919호, 2026.12.16. 시행)·피난방화규칙(국토교통부령 제1631호, 2026.10.6. 시행)·장애인등편의법(법률 제20973호, 2026.11.12. 시행)·재건축진단 고시(국토부고시 제2026-360호, 2026.7.8.)·에너지절약형 친환경주택의 건설기준(국토부고시 제2026-360호, 2026.7.8. 시행)·건축물의 에너지절약설계기준(국토부고시 제2026-360호, 2026.7.8. 시행)',
      '지자체 조례 버전: 서울특별시 도시계획 조례 제10139호(2026.7.13.)·서울특별시 건축 조례 제10170호(2026.11.12.)·서울특별시 주차장 설치 및 관리 조례 제10187호(2026.10.1.)·서울특별시 주택 조례·서울특별시 도시 및 주거환경정비 조례 제10117호(2026.5.18.)·서울특별시 교통영향평가에 관한 조례 제9155호(2024.3.26.) / [자치구 조례 미확인]·서울 외 시·도 조례 미확인'
    ]
  };

  // ── 서울 도시계획 조례 §44·§48 용도지역 16종 상한(원문 대조표 cap_table_v0.1) + 시행령 §84·§85 범위
  var ZONES = {
    z1jeon:  { label: '제1종전용주거지역', bcr: 50, far: 100, bcrMax: 50, farMin: 50, farMax: 100 },
    z2jeon:  { label: '제2종전용주거지역', bcr: 40, far: 120, bcrMax: 50, farMin: 50, farMax: 150 },
    z1il:    { label: '제1종일반주거지역', bcr: 60, far: 150, bcrMax: 60, farMin: 100, farMax: 200 },
    z2il:    { label: '제2종일반주거지역', bcr: 60, far: 200, reliefFar: 250, reliefKey: 'RELIEF_2_3_2028_05_18', bcrMax: 60, farMin: 100, farMax: 250 },
    z3il:    { label: '제3종일반주거지역', bcr: 50, far: 250, reliefFar: 300, reliefKey: 'RELIEF_2_3_2028_05_18', bcrMax: 50, farMin: 100, farMax: 300 },
    junjugeo:{ label: '준주거지역', bcr: 60, far: 400, bcrMax: 70, farMin: 200, farMax: 500 },
    center:  { label: '중심상업지역', bcr: 60, far: 1000, downtownFar: 800, bcrMax: 90, farMin: 200, farMax: 1500 },
    general: { label: '일반상업지역', bcr: 60, far: 800, downtownFar: 600, bcrMax: 80, farMin: 200, farMax: 1300 },
    near:    { label: '근린상업지역', bcr: 60, far: 600, downtownFar: 500, bcrMax: 70, farMin: 200, farMax: 900 },
    distrib: { label: '유통상업지역', bcr: 60, far: 600, downtownFar: 500, bcrMax: 80, farMin: 200, farMax: 1100 },
    jeongong:{ label: '전용공업지역', bcr: 60, far: 200, bcrMax: 70, farMin: 150, farMax: 300 },
    ilgong:  { label: '일반공업지역', bcr: 60, far: 200, bcrMax: 70, farMin: 150, farMax: 350 },
    jungong: { label: '준공업지역', bcr: 60, far: 400, bcrMax: 70, farMin: 150, farMax: 400 },
    bogan:   { label: '보전녹지지역', bcr: 20, far: 50, bcrMax: 20, farMin: 50, farMax: 80 },
    saengsan:{ label: '생산녹지지역', bcr: 20, far: 50, bcrMax: 20, farMin: 50, farMax: 100 },
    jayeon:  { label: '자연녹지지역', bcr: 20, far: 50, bcrMax: 20, farMin: 50, farMax: 100 }
  };
  var ZONE_PATTERNS = [
    [/제?1종전용주거지역/, 'z1jeon'], [/제?2종전용주거지역/, 'z2jeon'],
    [/제?1종일반주거지역/, 'z1il'], [/제?2종일반주거지역/, 'z2il'], [/제?3종일반주거지역/, 'z3il'],
    [/준주거지역/, 'junjugeo'], [/중심상업지역/, 'center'], [/일반상업지역/, 'general'], [/근린상업지역/, 'near'], [/유통상업지역/, 'distrib'],
    [/전용공업지역/, 'jeongong'], [/일반공업지역/, 'ilgong'], [/준공업지역/, 'jungong'],
    [/보전녹지지역/, 'bogan'], [/생산녹지지역/, 'saengsan'], [/자연녹지지역/, 'jayeon']
  ];
  var DOWNTOWN_ZONES = { center: 1, general: 1, near: 1, distrib: 1 };
  var COMMERCIAL_ZONES = { center: 1, general: 1, near: 1, distrib: 1 };

  // ── 지역 인식 토큰
  var REGION_TOKENS = [
    [/서울특별시|서울시|^서울|서울\s/, '서울'],
    [/부산광역시|부산시|^부산|부산\s/, '부산'],
    [/대구광역시|대구시|^대구|대구\s/, '대구'],
    [/인천광역시|인천시|^인천|인천\s/, '인천'],
    [/광주광역시|^광주\s/, '광주'],
    [/대전광역시|대전시|^대전|대전\s/, '대전'],
    [/울산광역시|울산시|^울산|울산\s/, '울산'],
    [/세종특별자치시|세종시/, '세종'],
    [/경기도|^경기\s/, '경기'],
    [/강원특별자치도|강원도|^강원\s/, '강원'],
    [/충청북도|^충북\s/, '충북'],
    [/충청남도|^충남\s/, '충남'],
    [/전북특별자치도|전라북도|^전북\s/, '전북'],
    [/전라남도|^전남\s/, '전남'],
    [/경상북도|^경북\s/, '경북'],
    [/경상남도|^경남\s/, '경남'],
    [/제주특별자치도|제주도|제주시|서귀포시/, '제주']
  ];
  var CITY_TO_PROVINCE = [
    [/수원시|성남시|고양시|용인시|부천시|안산시|안양시|남양주시|화성시|평택시|의정부시|시흥시|파주시|김포시|이천시|양주시|구리시|오산시|안성시|포천시|의왕시|하남시|여주시|과천시|동탄|시화|미사강변|판교|삼송|덕은/, '경기'],
    [/춘천시|원주시|강릉시|동해시|태백시|속초시|삼척시/, '강원'],
    [/청주시|충주시|제천시|증평군/, '충북'],
    [/천안시|아산시|공주시|보령시|논산시|계룡시|당진시|서산시/, '충남'],
    [/전주시|군산시|익산시|정읍시|남원시|김제시/, '전북'],
    [/목포시|여수시|순천시|나주시|광양시/, '전남'],
    [/포항시|경주시|김천시|안동시|구미시|영주시|영천시|상주시|문경시|경산시/, '경북'],
    [/창원시|진주시|통영시|사천시|김해시|밀양시|거제시|양산시/, '경남'],
    [/송도|청라|영종|검단/, '인천'],
    [/해운대|센텀|기장군/, '부산']
  ];

  // ── 규칙 메타(근거 법조문·태그·단계 간 연계·확인 포인트)
  var RULE_IDS = ['R-LAW-01', 'R-LAW-02', 'R-LAW-03', 'R-LAW-04', 'R-LAW-05', 'R-LAW-06', 'R-LAW-07', 'R-LAW-08',
    'R-LAW-09', 'R-LAW-10', 'R-LAW-11', 'R-LAW-12', 'R-LAW-13', 'R-LAW-14', 'R-LAW-15', 'R-LAW-16'];

  function st(kind, name, article, version, effective) {
    return { kind: kind, name: name, article: article, version: version || null, effective: effective || null, checked: DEFAULT_BASE_DATE };
  }
  var B = {
    KOK: [st('법률', '국토의 계획 및 이용에 관한 법률', '제76조·제77조·제78조·제84조', '법률 제21812호', '2026-12-17'), st('시행령', '국토의 계획 및 이용에 관한 법률 시행령', '제71조·제84조·제85조·제94조', '대통령령 제36878호', '2026-12-03')],
    SEOUL_CITY: [st('조례', '서울특별시 도시계획 조례', '제33조·제44조·제48조·제49조·제50조·제51조', '서울특별시조례 제10139호', '2026-07-13')],
    SEOUL_BLD: [st('조례', '서울특별시 건축 조례', '제7조·제24조·제26조·제30조·제33조·제35조·별표4', '서울특별시조례 제10170호', '2026-11-12')],
    SEOUL_PARK: [st('조례', '서울특별시 주차장 설치 및 관리 조례', '제20조·제21조·제23조·제25조·별표2·별표3', '서울특별시조례 제10187호', '2026-10-01')],
    BLD: [st('법률', '건축법', '제42조·제43조·제44조·제46조·제52조·제58조·제60조·제61조·제84조', '법률 제21880호', '2026-11-12'), st('시행령', '건축법 시행령', '제27조·제27조의2·제28조·제31조·제46조·제80조의2·제82조·제86조·제119조', '대통령령 제36817호', '2026-11-12')],
    PARK: [st('법률', '주차장법', '제19조·제19조의13', '법률 제21413호', '2026-08-28'), st('시행령', '주차장법 시행령', '별표1·제7조·제12조의5', '대통령령 제36623호', '2026-08-28'), st('시행규칙', '주차장법 시행규칙', '제3조·제6조·제11조·제16조의2', '국토교통부령 제1604호', '2026-07-27'), st('법률', '환경친화적 자동차의 개발 및 보급 촉진에 관한 법률', '시행령 제18조의5~7', null, null)],
    HOUSING: [st('법률', '주택법', '제15조·제18조·제19조·제54조·제66조', '법률 제21902호', '2026-09-08'), st('시행령', '주택법 시행령', '제27조·별표4', '대통령령 제36697호', null)],
    REG: [st('부령', '주택건설기준 등에 관한 규정', '제28조·제55조의2', '국토교통부령', '2026-09-08'), st('조례', '서울특별시 주택 조례', '제8조의4·별표1', null, null), st('시행규칙', '아동복지법 시행규칙', '별표1의2', null, null)],
    REDEV: [st('법률', '도시 및 주거환경정비법', '제2조·제31조·제35조·제45조·제50조·제50조의2·제57조·제72~78조·제83~86조', '법률 제21447호', '2026-07-01'), st('시행령', '도시 및 주거환경정비법 시행령', '별표1', '대통령령 제36424호', '2026-07-01'), st('조례', '서울특별시 도시 및 주거환경정비 조례', '제6조·제9조의2·제10조', '서울특별시조례 제10117호', '2026-05-18'), st('고시', '주택 재건축 판정을 위한 재건축진단 기준', '가중치·판정', '국토교통부고시 제2026-360호', '2026-07-08')],
    ENV: [st('법률', '환경영향평가법', '제22조·제43조', '법률 제21065호', '2025-10-23'), st('시행령', '환경영향평가법 시행령', '별표3·별표4', null, '2026-09-18'), st('법률', '교육환경 보호에 관한 법률', '제6조·제8조·제9조', '법률 제21919호', '2026-12-16'), st('법률', '자연재해대책법', '시행령 별표1', null, null), st('법률', '지하안전관리에 관한 특별법', '시행령 제13조·제23조', null, null)],
    TRAFFIC: [st('법률', '도시교통정비 촉진법', '제15조·제16조·제17조·제19조', '법률 제21814호', '2026-12-17'), st('시행령', '도시교통정비 촉진법 시행령', '별표1·제13조의2·제13조의4', '대통령령 제36683호', '2026-09-15'), st('조례', '서울특별시 교통영향평가에 관한 조례', '제3조·제5조·별표1', '서울특별시조례 제9155호', '2024-03-26')],
    CERT: [st('법률', '녹색건축물 조성 지원법', '제14조·제16조·제17조', '법률 제21467호', '2026-09-18'), st('시행령', '녹색건축물 조성 지원법 시행령', '제9조·제10조·제12조·별표1', '대통령령 제36231호', '2026-03-31'), st('부령', '제로에너지건축물 인증에 관한 규칙', '제2조·제5조의2·제5조의3', '기후에너지환경부령 제1호', '2025-10-01'), st('고시', '에너지절약형 친환경주택의 건설기준', '제3조·제7조·제15조·제17조·제18조·부칙', '국토교통부고시 제2026-360호', '2026-07-08'), st('고시', '건축물의 에너지절약설계기준', '제15조제3항·제4항·제21조·부칙', '국토교통부고시 제2026-360호', '2026-07-08'), st('법률', '장애인·노인·임산부 등의 편의증진 보장에 관한 법률', '제10조의2·시행령 별표2의2·2의3', '법률 제20973호', '2026-11-12'), st('법률', '건축법', '제53조의2·시행령 제63조의7', '법률 제21880호', '2026-11-12'), st('고시', '범죄예방 건축기준', '전문', '국토교통부고시 제2021-930호', null)],
    FIRE: [st('법률', '건축법', '제52조제5항·제6항', '법률 제21880호', '2028-08-12'), st('시행령', '건축법 시행령', '제46조', '대통령령 제36817호', '2026-11-12'), st('부령', '건축물의 피난·방화구조 등의 기준에 관한 규칙', '제14조', '국토교통부령 제1631호', '2026-10-06'), st('부령', '소방시설 설치 및 관리에 관한 법률 시행규칙', '제3조', null, null)],
    AGENDA: [st('법률', '주택법', '제15조·제16조·제18조·제19조', '법률 제21902호', '2026-09-08'), st('법률', '도시 및 주거환경정비법', '제50조의2·제57조', '법률 제21447호', '2026-07-01'), st('법률', '도시개발법', '제17조·제19조', '법률 제21447호', '2026-07-01'), st('법률', '공공주택 특별법', '제18조·제33조·제35조', '법률 제21895호', '2026-09-08'), st('법률', '산업입지 및 개발에 관한 법률', '제21조', '법률 제21467호', '2026-09-18'), st('법률', '민간임대주택에 관한 특별법', '제29조', '법률 제21065호', '2026-01-02')]
  };

  function cp(axis, tag, what, how) { return { axis: axis, axisName: AXES[axis], tag: tag, what: what, how: how }; }

  var RULE_META = {
    'R-LAW-01': {
      title: '용도지역 건축제한 (용도 허용·건폐율·용적률 상한)', step: 1,
      statutes: B.KOK.concat(B.SEOUL_CITY),
      tags: ['[별표·조례 대조]', '[수치·조문]'],
      quote: '국토계획법 §76·§77·§78, 영 §71·§84·§85, 서울 도시계획 조례 §33·§44·§48 — 용도지역별 허용 용도와 건폐율·용적률(제44조·제48조 원문 상한).',
      link: { fromStep: '1단계 땅 보기(용도지역·지구단위계획)', toStep: '3단계 건축법 본체(건폐율·용적률·배치) · 4단계 주차·성능', why: '용도지역은 건폐율·용적률 상한의 출발값이며, 같은 상한이 주차 설치제한·조경·공개공지·심의 문턱까지 파급된다.', sharedInputs: ['용도지역', '대지면적', '용도', '건축면적·용적률산정면적'] },
      checkPoints: [
        cp(2, '[지자체 조례 확인]', '서울 외 17개 시·도 조례(용도지역별 건폐율·용적률)', '해당 시·도 도시계획 조례 별표·조문 원문'),
        cp(2, '[입지·도면 확인]', '서울도심 범역(상업 4종 단서 800/600/500%)·지구단위계획구역 지정 여부', '토지이용계획확인서·서울 도시계획 조례 시행규칙 별표5 도면'),
        cp(1, '[해석·유권 확인]', '서울 전용·일반공업 조례 미규정(✕*) 해석(S-01)', '법제처·서울시 유권해석'),
        cp(2, '[입지·도면 확인]', '복수 용도지역 가중평균 경계(330㎡/도로변 띠 상업 660㎡ — 국토계획법 §84·영 §94)', '지적도·용도지역 도면')
      ]
    },
    'R-LAW-02': {
      title: '한시 용적률 완화 (기준일·부칙 만료)', step: 1,
      statutes: B.SEOUL_CITY.concat([st('조례', '서울특별시 도시계획 조례 부칙', '부칙 <제9644호 2025.5.19.> 제2조·부칙 <제9439호 2025.1.3.> 제2조·부칙 <제9948호 2026.1.5.> 제2조', null, null)]),
      tags: ['[시행일·부칙]', '[별표·조례 대조]'],
      quote: '서울 도시계획 조례 §51② — 제2종 200→250%(2028.5.18.까지), 제3종 250→300%(2028.5.18.까지), 준주거·상업 주거복합(2028.3.27.까지), 상업 관광숙박(2029.1.4.까지) 허가·승인 신청분.',
      link: { fromStep: '1단계 용도지역 상한(조례 §48)', toStep: '3단계 건폐율·용적률 판정', why: '같은 용도지역·같은 계획용적률도 허가·승인 신청일(기준일)이 만료일 전이면 완화 상한이 적용되고 이후면 종전 상한으로 되돌아간다.', sharedInputs: ['기준일(허가·승인 신청일)', '용도지역', '건축물 용도(주거복합·관광숙박)'] },
      checkPoints: [
        cp(3, '[고시·공동부령 확인]', '서울 도시계획 조례 §51②9 시장 세부 운영기준 고시(공공기여·완화 세부)', '서울시 고시·운영기준 원문'),
        cp(5, '[시행일·부칙]', '기준일이 완화 만료일(2028-05-18/2028-03-27/2029-01-04) 근처인지', '허가·승인 신청 예정일 확정'),
        cp(2, '[지자체 조례 확인]', '서울 외 시·도 한시 완화 조례', '해당 시·도 도시계획 조례 부칙')
      ]
    },
    'R-LAW-03': {
      title: '사업 트랙 분기 (주택법 사업계획승인 vs 건축법 허가 등)', step: 2,
      statutes: B.HOUSING.concat([st('법률', '도시 및 주거환경정비법', '제2조·제50조', '법률 제21447호', '2026-07-01'), st('법률', '도시개발법', '제2조·제17조', '법률 제21447호', '2026-07-01'), st('법률', '도시재정비 촉진을 위한 특별법', '제2조', null, null), st('법률', '빈집 및 소규모주택 정비에 관한 특례법', '제2조', null, null), st('법률', '건축법', '제11조', '법률 제21880호', '2026-11-12')]),
      tags: ['[수치·조문]', '[트랙 분기]'],
      quote: '주택법 §15①·영 §27 — 공동주택 30세대 이상(단지형 연립·다세대 50세대) 사업계획승인, 주상복합 예외(준주거·상업, 300세대 미만, 동일 건축물, 주택 연면적 90% 미만) 충족 시 건축법 허가.',
      link: { fromStep: '1단계 용도지역·사업 규모', toStep: '2단계 트랙 분기 → 3단계 허가·5단계 심의', why: '세대수·용도·면적이 사업계획승인과 건축허가를 가르고, 그 선택이 의제·통합심의·착공신고 주체(R-LAW-16)를 바꾼다.', sharedInputs: ['세대수', '공동주택 여부', '용도지역', '주택 외 용도 연면적 비율'] },
      checkPoints: [
        cp(2, '[입지·도면 확인]', '단지형 연립·다세대 50세대 특례 요건(영 §27①2 각 목)', '주택법 시행령 제10조 해당 여부·전용면적 실측'),
        cp(2, '[입지·도면 확인]', '주상복합 예외 4요건(용도지역·300세대 미만·동일 건축물·주택 연면적 90% 미만)', '사업계획서·분양면적표'),
        cp(4, '[절차·실사 확인]', '리모델링 여부(증가 세대수 30세대 경계) · 사업주체 분할 합산(영 §27⑤)', '사업주체·리모델링 계획 확인')
      ]
    },
    'R-LAW-04': {
      title: '면적·높이·층수 산정 (시행령 제119조)', step: 3,
      statutes: B.BLD.concat([st('법률', '건축법', '제84조', '법률 제21880호', '2026-11-12')]),
      tags: ['[수치·조문]'],
      quote: '건축법 시행령 §119조① — 대지면적(건축선·도로 사이 제외), 바닥면적(노대·필로티 등), 연면적·용적률 제외(지하층·지상 주차용·피난안전구역 등).',
      link: { fromStep: '3단계 제119조 면적 정의', toStep: '1단계 용도지역 상한(건폐율·용적률) · 4단계 주차·부대복리', why: '대지면적·용적률산정면적이 모든 비율·주차·조경·조례 문턱의 분모이므로 산정 정의가 어긋나면 뒤 단계 판정이 모두 뒤집힌다.', sharedInputs: ['대지면적(공부상/제척 후)', '건축면적', '지상·지하연면적', '용적률산정면적'] },
      checkPoints: [
        cp(1, '[해석·유권 확인]', '노대 음수·필로티·층 구분·복합공동주택 해석(S-02)', '허가권자 질의회신·적용사례'),
        cp(2, '[입지·도면 확인]', '건축선·도로 사이 대지면적 제외 범위(영 §119조①1)', '대지측량도·도로현황')
      ]
    },
    'R-LAW-05': {
      title: '대지·도로·접도·건축선', step: 3,
      statutes: B.BLD.concat([st('법률', '건축법', '제2조제1항제11호·제44조·제46조·제47조', '법률 제21880호', '2026-11-12')]),
      tags: ['[수치·조문]'],
      quote: '도로 4m 이상, 막다른 도로 2/3/6m(길이 10m/35m), 접도 2m 이상·연면적 2,000㎡ 이상은 6m 도로에 4m, 가각전제 2/3/4m.',
      link: { fromStep: '1단계 토지이용계획·도로', toStep: '3단계 건축선·대지 안의 공지·배치', why: '도로 폭과 접도가 건축선 후퇴→대지면적 제외→공지·조경·건폐율 분모까지 연쇄로 바꾼다.', sharedInputs: ['접한 도로 너비·접면 길이', '막다른 도로 길이', '연면적'] },
      checkPoints: [
        cp(2, '[입지·도면 확인]', '전면 도로 폭·접면 길이·막다른 도로 길이·도로 모퉁이 교차각', '지적도·도로대장·현장 답사'),
        cp(4, '[절차·실사 확인]', '지형적 조건 도로 지정·공고(3m/2m) 및 지정 건축선 고시', '구청 고시·도로관리청 확인')
      ]
    },
    'R-LAW-06': {
      title: '대지 안의 공지 (건축선·인접대지경계선 이격)', step: 3,
      statutes: B.BLD.concat(B.SEOUL_BLD),
      tags: ['[별표·조례 대조]'],
      quote: '건축법 §58·영 §80조의2·별표2, 서울 건축 조례 §30·별표4 — 아파트 3m, 연립 2m/1.5m, 다세대 1m, 도시형(아파트형) 2m, 판매·숙박 등 1,000㎡↑ 3m. 서울 별표4에 포괄 바목 없음 → 미열거 용도 미부과.',
      link: { fromStep: '3단계 도로·건축선(법 §46)', toStep: '3단계 배치·대지면적·조경', why: '후퇴 건축선이 공지 측정 시작점이고, 공지로 비는 면적이 대지면적·건폐율·조경 모수를 줄인다.', sharedInputs: ['용도(세부 유형)', '해당 용도 바닥면적', '건축선·인접대지경계선 이격'] },
      checkPoints: [
        cp(2, '[입지·도면 확인]', '건축선·인접대지경계선으로부터 실제 이격 거리(배치도 실측)', '배치도·대지측량도'),
        cp(1, '[해석·유권 확인]', '공지 측정 기준점(외벽 마감면 vs 중심선, 처마·발코니·지하층 돌출부)(S-03)', '허가권자 해석·질의회신'),
        cp(2, '[입지·도면 확인]', '지구단위계획 한계선·20m 도로 2면 특례(영 별표2 비고2, 건축선 한정)', '지구단위계획 지침·도로 폭')
      ]
    },
    'R-LAW-07': {
      title: '가로구역 높이·일조 제한', step: 3,
      statutes: B.BLD.concat(B.SEOUL_BLD),
      tags: ['[수치·조문]', '[시행일·부칙]'],
      quote: '건축법 §60 가로구역 최고높이 · §61① 정북 일조(2026-11-12 개편: 10m 이하 1.5m / 10~17m 5m / 17m 초과 높이 1/2), 영 §86③ 채광창 2배(근린상업·준주거 4배)·인동 0.5배.',
      link: { fromStep: '3단계 제119조 높이(영 §119조①5)', toStep: '3단계 배치·일조·채광', why: '건축물 높이는 가로구역 최고높이와 정북 일조·채광창·인동거리 사선에 동시에 들어간다.', sharedInputs: ['건축물 높이', '층수', '전면도로 폭', '정북 인접대지 용도·이격'] },
      checkPoints: [
        cp(2, '[입지·도면 확인]', '전면도로 중심선 기준 가로구역 최고높이 고시값·지구단위계획 높이', '시장·구청장 고시·지구단위계획 지침'),
        cp(2, '[입지·도면 확인]', '정북 인접대지 용도지역·방향·채광창·인동거리 실측', '배치도·인접대지 현황'),
        cp(5, '[시행일·부칙]', '일조 개편(2026-11-12) 전후 기준일 여부(S-23)', '허가 신청 예정일')
      ]
    },
    'R-LAW-08': {
      title: '조경·공개공지', step: 3,
      statutes: B.BLD.concat(B.SEOUL_BLD),
      tags: ['[별표·조례 대조]'],
      quote: '서울 건축 조례 §24 조경(연면적 2천㎡↑ 15%·1천~2천 10%·1천 미만 5%, 대지 200㎡↑) · §26 공개공지(해당 용도 바닥면적 5천㎡↑, 대지 10%↑, 1개소 90㎡·최소폭 9m·필로티 8m).',
      link: { fromStep: '3단계 대지면적·연면적(제119조)', toStep: '3단계 배치·4단계 완화', why: '연면적·대지면적·용도 바닥면적이 조경 비율과 공개공지 의무를 정하고, 공개공지는 용적률·높이 1.2배 완화로 되돌아온다.', sharedInputs: ['대지면적', '연면적', '용도별 바닥면적', '조경·공개공지 계획면적'] },
      checkPoints: [
        cp(2, '[지자체 조례 확인]', '서울 외 시·도 조경·공개공지 비율', '해당 시·도 건축 조례'),
        cp(2, '[입지·도면 확인]', '공개공지 위치·폭(9m)·개소(2개소 이내)·필로티 유효높이(8m)', '배치도·공개공지 도면'),
        cp(2, '[입지·도면 확인]', '옥상조경 2/3·50% 상한, 필로티 1/2 산입 등 산정 방법', '조경계획도')
      ]
    },
    'R-LAW-09': {
      title: '구조·피난·방화·마감', step: 3,
      statutes: B.FIRE,
      tags: ['[수치·조문]', '[시행일·부칙]'],
      quote: '방화구획(피난방화규칙 §14): 10층↓ 1,000㎡(소화설비 3,000) / 11층↑ 200㎡(불연 500·소화설비 600/1,500), 매층·필로티 구획. 법 §52⑤⑥(2028-08-12 시행 후 최초 허가·신고분): 지하주차장·배관 불연마감.',
      link: { fromStep: '3단계 용도·층수·연면적(별표1·제119조)', toStep: '4단계 소방 동의·BF·ZEB', why: '용도·층수·연면적이 방화구획 면적과 피난계단·내화구조 의무를 정하고, 소방 동의·성능위주설계 판정의 전제가 된다.', sharedInputs: ['용도', '층수·지하층수', '연면적', '기준일'] },
      checkPoints: [
        cp(4, '[절차·실사 확인]', '방화구획 도면(층별 구획면적)·방화문·내화채움 성적서', '건축도면·품질인정서'),
        cp(4, '[절차·실사 확인]', '소방 동의 회신(접수일부터 5일/특급 10일)·성능위주설계 대상', '소방서 협의 문서'),
        cp(5, '[시행일·부칙]', '법 §52⑤⑥ 2028-08-12 경과조치(S-21)', '기준일(허가·신고 신청일)')
      ]
    },
    'R-LAW-10': {
      title: '부설주차장 (법정대수·장애인·전기차·기계식)', step: 4,
      statutes: B.PARK.concat(B.SEOUL_PARK),
      tags: ['[별표·조례 대조]', '[수치·조문]'],
      quote: '주차장법 §19·영 별표1, 서울 주차장 조례 제10187호 별표2·3·§25① — 공동주택 특별시 75/65㎡당 1대·세대당 1대(60㎡ 이하 0.7), 광역 85/70, 그 밖 95/75, 군 110/85. 장애인 3%(10대 미만 제외), 전기차 5% 반올림.',
      link: { fromStep: '3단계 세대수·전용면적·용도별 바닥면적', toStep: '4단계 주차 구조·기계식·전기차 충전', why: '세대수·전용면적(제119조)과 용도별 바닥면적이 법정 주차대수의 입력이고, 주차대수는 지하층수·연면적·전기차 충전 의무로 이어진다.', sharedInputs: ['세대수·전용면적', '용도별 바닥면적', '법정·계획 주차대수', '지역(특별시/광역/그 밖/군)'] },
      checkPoints: [
        cp(2, '[지자체 조례 확인]', '서울 외 시·도 주차장 조례 별표(광역 85/70, 시 95/75, 군 110/85)·자치구 인근 설치 거리', '해당 시·도·구 조례'),
        cp(4, '[절차·실사 확인]', '별표3 설치제한지역(도심 상업·준주거·혼잡구역 500m) 해당 여부·비고10·11 예외(S-19)', '구청 확인·지도'),
        cp(5, '[시행일·부칙]', '기계식 주차 규격(2026-07-27 개정: 중형 2,350kg·대형 2,650kg)', '기준일·기계식 도입 여부')
      ]
    },
    'R-LAW-11': {
      title: '주민공동시설·부대복리 (총량·필수시설)', step: 4,
      statutes: B.REG,
      tags: ['[별표·조례 대조]', '[수치·조문]'],
      quote: '주택건설기준 규정 §55조의2 — 100세대↑ 세대당 2.5㎡(1,000세대↑ 500+2/세대), 150/300/500세대 필수시설(경로당·놀이터·어린이집·주민운동시설·작은도서관·다함께돌봄센터), 서울 주택 조례 §8조의4 ×1.25. 관리사무소 등 50세대↑ 10+(N−50)×0.05, 최대 100㎡(§28).',
      link: { fromStep: '2단계 주택법 사업계획승인', toStep: '4단계 부대복리·심의', why: '세대수가 주민공동시설 총량과 필수시설 종류, 심의·ZEB·주차 문턱까지 동시에 정하는 공통 분자다.', sharedInputs: ['세대수', '주민공동시설 계획면적', '기준일'] },
      checkPoints: [
        cp(2, '[지자체 조례 확인]', '서울 외 시·도 주택 조례 별표1(시설별 세부면적)', '해당 시·도 조례'),
        cp(3, '[고시·공동부령 확인]', '시설별 세부면적 기준(국토부 제공 기준·조례 별표1)', '조례 별표 원문'),
        cp(4, '[절차·실사 확인]', '인근 공공도서관 300m 이내·입주예정자 과반수 반대 등 면제 사유(§55조의2④)', '사업계획승인권자 확인')
      ]
    },
    'R-LAW-12': {
      title: '건축위원회 심의·통합심의', step: 5,
      statutes: B.SEOUL_BLD.concat([st('법률', '경관법', '제28조', null, null), st('법률', '주택법', '제18조', '법률 제21902호', '2026-09-08'), st('법률', '도시 및 주거환경정비법', '제50조의2', '법률 제21447호', '2026-07-01')]),
      tags: ['[별표·조례 대조]', '[의제/별도심의]'],
      quote: '서울 건축 조례 §7①1 — 다중이용·분양목적·경관지구 건축물 중 연면적 10만㎡ 이상 또는 21층 이상은 시 위원회; §7①2 — 분양목적 연면적 3,000㎡·공동주택 30세대(50세대)·오피스텔 50실 이상은 구 위원회.',
      link: { fromStep: '2단계 트랙·3단계 규모', toStep: '5단계 서울 인허가 5관문(심의→허가)', why: '연면적·층수·세대수 문턱이 시/구 심의를 가르고, 심의 결과가 허가 전제와 공개공지·조경 완화에 작용한다.', sharedInputs: ['연면적', '지상 층수', '세대수·오피스텔 실수', '분양목적·경관지구 여부'] },
      checkPoints: [
        cp(2, '[지자체 조례 확인]', '서울 외 시·도 건축위원회 심의 문턱', '해당 시·도 건축 조례'),
        cp(2, '[입지·도면 확인]', '시가지·특화경관지구·분양목적 해당 여부·구청 운영기준', '구청 건축과·경관지구 고시')
      ]
    },
    'R-LAW-13': {
      title: '영향평가 (환경·소규모환경·교통·교육환경·재해·지하안전)', step: 2,
      statutes: B.ENV.concat(B.TRAFFIC),
      tags: ['[별표·조례 대조]', '[절차·실사 확인]', '[수치·조문]'],
      quote: '환경영향평가법 영 별표3·4 — 정비·주택 30만㎡↑/도시개발·민간임대 25만㎡↑/유통·물류 20만㎡↑, 소규모 도시지역 6만㎡↑(녹지 1만㎡↑)·계획관리 1만㎡↑. 교통영향평가(도시교통정비 촉진법 시행령 별표1, 2024.2.6. 개정) 도시교통정비지역 건축 연면적 기준: 아파트 60,000·공공업무 7,000·일반업무 25,000·숙박 40,000·판매(도매 13,000/소매 6,000/상점 11,000)·창고 55,000·공장 75,000㎡, 복합용도 Swa≥10,000. 서울특별시 교통영향평가에 관한 조례(제9155호) 별표1: 아파트 50,000·공공업무 6,000·일반업무 20,000·숙박 20,000·판매(도매 8,000/상점 7,000/할인점 등 3,000)·창고 35,000·공장 56,000㎡, 복합용도 Swa≥10,000; 조례 §3② 설치제한지역 3,000㎡ 이상(주택·오피스텔 제외). 교육환경보호구역 200m(절대 50m).',
      link: { fromStep: '1단계 사업면적·입지규제 · 2단계 트랙', toStep: '2단계 사업계획승인·5단계 심의', why: '사업면적·트랙·대지 위치가 영향평가 대상 여부를 정하고, 평가·협의 완료가 심의·승인의 절차 전제가 된다.', sharedInputs: ['사업면적(대지면적)', '트랙·용도', '교육환경보호구역·학교 거리', '지하층수'] },
      checkPoints: [
        cp(2, '[지자체 조례 확인]', '서울 외 시·도 교통영향평가 조례 별표(시행령 별표1의 50% 이상 범위)·도시교통정비지역 지정 여부', '해당 시·도 조례 별표·국토부 지정 고시'),
        cp(2, '[입지·도면 확인]', '서울 조례 §3② 부설주차장 설치제한지역 내 3,000㎡ 이상 시설물(주택·오피스텔 제외) 해당 여부', '서울특별시 주차장 설치 및 관리 조례 §21① 설치제한지역 경계'),
        cp(2, '[입지·도면 확인]', '학교 경계 200m(절대보호구역 50m) 이내 여부', '교육환경보호구역 경계도면'),
        cp(4, '[절차·실사 확인]', '교통영향평가서 제출·심의(건축허가·사업계획승인 신청 전)·환경영향평가 협의·재해영향평가·지하안전영향평가 대상(굴착 깊이 10m·지하 2층↓)', '교통영향평가서·협의서·굴착 계획 도면')
      ]
    },
    'R-LAW-14': {
      title: '인증·성능 (에너지절약계획서·ZEB·BF·CPTED·성능등급)', step: 4,
      statutes: B.CERT,
      tags: ['[수치·조문]', '[고시 원문 대조]'],
      quote: '에너지절약계획서 500㎡↑(녹색건축법 §14·영 §10①) · ZEB 인증 의무는 영 별표1 소유·관리 주체(영 §9② 각 호 기관·교육감·공공주택사업자)에 한정 — 공동주택 30세대↑ 5등급, 비주거 500㎡↑ 5등급, 별표1 17개 용도·1,000㎡↑ 4등급(영 §12④·인증규칙 §5조의2, 2025.1.1. 시행; 2024.12.17. 개정 부칙 §3 경과조치) · 민간: 공동주택 30세대↑은 「에너지절약형 친환경주택의 건설기준」(고시 제2025-313호, 2025.6.30. 시행) 제7조 1차에너지 100kWh/㎡·yr 미만 또는 시방기준, 비주거 연면적 1,000㎡↑은 「건축물의 에너지절약설계기준」(고시 제2025-738호, 2025.12.31. 시행) 제15조③④ 의무항목·제21조② 150kWh/㎡·yr 미만(ZEB 5등급 수준) · BF 공공 열거 용도/민간 초고층·지하연계 복합(장애인등편의법 §10조의2③) · CPTED 9종(영 §63조의7).',
      link: { fromStep: '3단계 용도·연면적·층수 · 2단계 트랙', toStep: '5단계 사용승인(본인증)', why: '연면적·세대수·층수가 인증 의무를 정하고, 예비인증→본인증이 사용승인 서류와 맞물린다.', sharedInputs: ['연면적', '공동주택 세대수', '용도(오피스텔·숙박·문화 등)', '층수·높이'] },
      checkPoints: [
        cp(2, '[입지·도면 확인]', '소유·관리 주체가 영 §9② 각 호 기관·교육감·공공주택사업자이면 ZEB 인증 의무(공동주택 30세대↑ 5등급·비주거 500㎡↑ 5등급·17개 용도 1,000㎡↑ 4등급; 규칙 §5조의3 완화)', '사업주체 확인·ZEB 예비/본인증서'),
        cp(3, '[고시·공동부령 확인]', '민간 공동주택은 「에너지절약형 친환경주택의 건설기준」 제7조 설계조건(1차에너지 100kWh/㎡·yr 미만 또는 시방기준)·에너지절약계획서 제출, 비주거 1,000㎡↑은 「건축물의 에너지절약설계기준」 제15조③④ 의무항목', '친환경주택 에너지절약계획서·에너지절약계획서·에너지소요량 평가서'),
        cp(2, '[입지·도면 확인]', '장애인등편의법 시행령 별표2의2·2의3 세부 용도·연면적 기준', '별표 원문·설계도서'),
        cp(4, '[절차·실사 확인]', '에너지절약계획서 제출·ZEB·BF 예비/본인증서 확보', '인증서·허가 서류')
      ]
    },
    'R-LAW-15': {
      title: '정비사업 절차·동의율·재건축진단', step: 2,
      statutes: B.REDEV,
      tags: ['[단계·동의율]', '[수치·조문]'],
      quote: '도정법 §35② 재개발 조합설립 3/4+토지 1/2, §35③ 재건축 각 동 과반수+전체 70%+토지 70%, §31① 추진위 과반수, 영 별표1 재개발 노후·불량 60%·재건축 200세대/1만㎡, 재건축진단 55/45(고시 제2026-360호).',
      link: { fromStep: '1단계 용도지역·노후도 · 2단계 정비 트랙', toStep: '2단계 사업시행계획인가·5단계 정비구역', why: '정비사업은 10단계 절차와 단계별 동의율이 다음 인가의 전제이고, 사업시행계획인가가 건축허가·주택법 승인을 의제한다.', sharedInputs: ['사업 유형(재개발/재건축/주거환경개선)', '토지등소유자 수·토지면적', '구분소유자·동별 동의', '노후도·안전진단'] },
      checkPoints: [
        cp(4, '[절차·실사 확인]', '동의율·토지등소유자 수·구분소유자 산정·동의서 검인(도정법 §36③)', '동의서·토지조서'),
        cp(4, '[절차·실사 확인]', '정비구역 지정 요건(노후·불량 60%·200세대/1만㎡)·재건축진단 실제 의뢰·결과(S-17)', '정비계획서·재건축진단서'),
        cp(2, '[지자체 조례 확인]', '서울 외 시·도 정비 조례(입안 요청·제안 비율·노후도 범위)', '해당 시·도 정비 조례')
      ]
    },
    'R-LAW-16': {
      title: '후속법·의제 행렬 (트랙별 인허가 의제·별도 심의)', step: 2,
      statutes: B.AGENDA,
      tags: ['[의제/별도심의]'],
      quote: '주택법 §19① 건축법 허가 의제·§18① 통합심의 / 도정법 §57① 20종(+4) 의제·§50조의2① 통합심의 / 도시개발법 §19①15·16 의제 / 건축법 일반 트랙은 의제 없음(개별 심의).',
      link: { fromStep: '2단계 사업 트랙 확정(R-LAW-03)', toStep: '3~5단계 허가·심의·착공·사용승인', why: '트랙이 정해지면 어떤 인허가가 의제되고 무엇이 별도 심의·협의로 남는지가 달라지고, 착공신고 주체(주택법 §16② vs 건축법 §21)도 바뀐다.', sharedInputs: ['사업 트랙', '심의 필요 항목(건축·경관·교육·교통·재해·환경)', '교육시설 200m'] },
      checkPoints: [
        cp(1, '[해석·유권 확인]', '정비·특별법 의제/통합심의 중첩 범위(S-04)', '사업시행계획인가 의제 목록·허가권자 협의'),
        cp(4, '[절차·실사 확인]', '관계 행정기관 협의(도정법 30일·주택법 20일)·교육감 협의(200m)', '협의 문서')
      ]
    }
  };

  // ────────────────────────────────────────────────────────────── utilities
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function num(v) { return isNum(v) ? v : (typeof v === 'string' && v.trim() !== '' && isFinite(Number(v)) ? Number(v) : null); }
  function r2(n) { return n == null || !isFinite(n) ? null : Math.round(n * 100) / 100; }
  function fmt(n, d) {
    if (n == null || !isFinite(n)) return '-';
    var dd = d == null ? (Math.abs(n) < 1 ? 2 : 1) : d;
    return Number(n).toLocaleString('en-US', { minimumFractionDigits: dd, maximumFractionDigits: dd });
  }
  function esc(s) { return String(s == null ? '' : s); }
  function nz(s) { return String(s == null ? '' : s).replace(/[\s\u00a0\u3000]+/g, ''); }
  function uniq(arr) { var o = [], seen = {}; arr.forEach(function (x) { var k = String(x); if (!seen[k]) { seen[k] = 1; o.push(x); } }); return o; }
  function ymd(s) { return /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) ? String(s) : null; }
  function draftStop(axis, tag, reason, checkItems) { return { axis: axis, axisName: AXES[axis], tag: tag, reason: reason, checkItems: checkItems || [] }; }

  // ────────────────────────────────────────────────────────────── region / zone / use detection
  function regionFromText(text) {
    var t = String(text || '');
    if (!t) return null;
    for (var i = 0; i < REGION_TOKENS.length; i++) if (REGION_TOKENS[i][0].test(t)) return REGION_TOKENS[i][1];
    for (var j = 0; j < CITY_TO_PROVINCE.length; j++) if (CITY_TO_PROVINCE[j][0].test(t)) return CITY_TO_PROVINCE[j][1];
    return null;
  }

  function detectRegion(rex, opts) {
    var ov = rex.overview || {};
    var addr = ov.addr || '';
    var name = ov.name || '';
    var file = rex.file || '';
    var fromAddr = regionFromText(addr);
    var fromName = regionFromText(name);
    var fromFile = regionFromText(file);
    var metaR = rex.meta && rex.meta.region;
    var broadMap = { '서울': '서울', '부산': '부산', '대구': '대구', '인천': '인천', '대전': '대전', '울산': '울산', '경기': '경기', '강원': '강원', '충북': '충북', '전북': '전북' };
    var fromMeta = metaR && broadMap[metaR] ? broadMap[metaR] : null;
    if (opts && opts.region) {
      return { region: opts.region, source: 'option', regionKind: opts.region === '서울' ? '서울' : (opts.region === '미상' ? '미상' : '광역·도'), conflict: false, fromAddr: fromAddr, fromName: fromName, fromFile: fromFile };
    }
    var conflict = null;
    if (fromAddr && fromFile && fromAddr !== fromFile) conflict = { a: fromAddr, b: fromFile, source: '주소↔파일명' };
    else if (!fromAddr && fromName && fromFile && fromName !== fromFile) conflict = { a: fromName, b: fromFile, source: '사업명↔파일명' };
    var region = fromAddr || fromName || fromFile || fromMeta || null;
    var source = fromAddr ? 'addr' : (fromName ? 'name' : (fromFile ? 'file' : (fromMeta ? 'meta' : null)));
    return {
      region: region, source: source, regionKind: conflict ? '충돌' : (region === '서울' ? '서울' : (region ? '광역·도' : '미상')),
      conflict: conflict, fromAddr: fromAddr, fromName: fromName, fromFile: fromFile
    };
  }

  function parseZoneInfo(zoneText) {
    var raw = String(zoneText || '');
    var z = nz(raw);
    var keys = [];
    ZONE_PATTERNS.forEach(function (p) { if (p[0].test(z) && keys.indexOf(p[1]) < 0) keys.push(p[1]); });
    var planned = /예정|지정예정|→|종상향/.test(z);
    var heightLimit = null;
    var hm = /최고높이(?:제한지역)?\(?(\d+(?:\.\d+)?)m\)?/.exec(z) || /높이제한\(?(\d+(?:\.\d+)?)m\)?/.exec(z);
    if (hm) heightLimit = Number(hm[1]);
    return {
      raw: raw, keys: keys, zones: keys.map(function (k) { return { key: k, label: ZONES[k].label }; }),
      multi: keys.length > 1, unknown: keys.length === 0, planned: planned, heightLimit: heightLimit,
      flags: {
        hasDistrictUnit: /지구단위계획구역|지구단위구역|제1종지구단위계획구역|특별계획구역|지구단위계획/.test(z),
        hasRedevelopment: /정비구역|재개발|재건축|재정비촉진|도시환경정비|주거환경개선/.test(z),
        hasRedevelopmentFostering: /재정비촉진지구|재정비촉진구역/.test(z),
        hasLandscape: /경관지구|경관관리구역|미관지구/.test(z),
        hasSchoolZone: /교육환경보호구역|상대보호구역|절대보호구역/.test(z),
        hasUrbanDev: /도시개발구역|도시개발사업/.test(z)
      }
    };
  }

  function classifyUse(rex) {
    var ov = rex.overview || {};
    var pr = rex.primaryRecord || {};
    var mix = pr.mix || null;
    var areaByUse = (mix && mix.areaByUse) || [];
    var uses = (mix && mix.uses) || [];
    var names = [];
    if (ov.use) names.push(ov.use);
    if (ov.name) names.push(ov.name);
    if (rex.file) names.push(rex.file);
    if (rex.primary) names.push(rex.primary);
    uses.forEach(function (u) { if (u && u.name) names.push(u.name); });
    areaByUse.forEach(function (a) { if (a && a.name) names.push(a.name); });
    var text = names.join(' ');
    var flags = {
      isHousingText: /공동주택|아파트|연립주택|다세대주택|도시형생활주택|주상복합|임대주택|청년주택/.test(text),
      isOfficetel: /오피스텔/.test(text),
      isKnowledge: /지식산업센터|지산/.test(text),
      isLodging: /생활형숙박|숙박시설|호텔|리조트|생숙시설/.test(text) && !/관광휴게/.test(text),
      isLogistics: /물류|창고/.test(text),
      isNeighborhood: /근린생활/.test(text),
      isSales: /판매시설|상가|판매/.test(text),
      isBusiness: /업무시설|사무소|업무복합/.test(text) && !/오피스텔/.test(ov.use || ''),
      isParkingOnly: /주차전용건축물|주차장용지/.test(text),
      isApartment: /아파트/.test(text) && !/아파트형/.test(text),
      isRowHouse: /연립주택|연립/.test(text),
      isMultiHouse: /다세대주택|다세대/.test(text),
      isUrbanHousing: /도시형생활주택/.test(text),
      isHotel: /호텔/.test(text),
      isResidentialComplexName: /주상복합/.test(text),
      isYouthHousing: /역세권.*청년주택|청년주택/.test(text)
    };
    var units = num(ov.units);
    var unitsKind = ov.unitsKind || null;
    var housingUnitsFromMix = 0, housingMixFound = false;
    uses.forEach(function (u) {
      if (!u || u.units == null) return;
      if (/공동주택|임대주택|도시형생활주택|아파트|연립|다세대/.test(u.name || '')) { housingUnitsFromMix += Number(u.units) || 0; housingMixFound = true; }
    });
    var commercialMix = 0;
    uses.forEach(function (u) { if (u && /판매시설|업무시설|오피스텔|근린생활시설/.test(u.name || '')) { if ((u.units || 0) > 0 || (u.supply || u.exc || 0) > 0) commercialMix++; } });
    areaByUse.forEach(function (a) { if (a && /판매시설|업무시설|오피스텔|근린생활시설/.test(a.name || '') && (a.area || 0) > 0) commercialMix++; });

    // 세대수(공동주택) 추정
    var inferHousing = false;
    if (!flags.isOfficetel && !flags.isKnowledge && !flags.isLodging && !flags.isLogistics && unitsKind === '세대수' && units != null && units >= 30) {
      if (flags.isHousingText || /주거지역/.test(String(ov.zone || '')) || num(ov.landRate) >= 15) inferHousing = true;
    }
    var isHousing = flags.isHousingText || housingMixFound || inferHousing;
    if (flags.isOfficetel && !/공동주택/.test(text) && !/주상복합/.test(text)) isHousing = false;
    if (flags.isKnowledge && !/공동주택/.test(ov.use || '')) isHousing = /공동주택/.test(ov.use || '') ? true : false;
    if (flags.isLogistics && !/공동주택/.test(text)) isHousing = false;

    var housingUnits = null;
    if (isHousing) {
      if (housingMixFound && housingUnitsFromMix > 0) housingUnits = housingUnitsFromMix;
      else if (unitsKind !== '호실수' && units != null) housingUnits = units;
      else if (units != null && !flags.isOfficetel) housingUnits = units;
    }
    var officetelUnits = num(ov.officetelUnits);
    if (officetelUnits == null) {
      var osum = 0; uses.forEach(function (u) { if (u && /오피스텔/.test(u.name || '') && u.units != null) osum += Number(u.units) || 0; });
      if (osum > 0) officetelUnits = osum;
      else if (flags.isOfficetel && unitsKind === '호실수' && units != null) officetelUnits = units;
    }
    var isMixed = false;
    if (isHousing && (commercialMix > 0 || flags.isResidentialComplexName)) isMixed = true;
    if (flags.isResidentialComplexName && isHousing) isMixed = true;

    var categories = [];
    if (isHousing) categories.push('공동주택');
    if (flags.isOfficetel) categories.push('오피스텔');
    if (flags.isKnowledge) categories.push('지식산업센터');
    if (flags.isLodging) categories.push('숙박');
    if (flags.isLogistics) categories.push('물류');
    if (flags.isNeighborhood) categories.push('근린생활시설');
    if (flags.isSales) categories.push('판매시설');
    if (flags.isBusiness) categories.push('업무시설');
    if (flags.isParkingOnly) categories.push('주차전용건축물');
    if (!categories.length) categories.push('기타');

    var useCategory = '기타·복합';
    if (isHousing && isMixed && !flags.isUrbanHousing) useCategory = '주상복합';
    else if (isHousing) useCategory = '공동주택';
    else if (flags.isKnowledge) useCategory = '지식산업센터';
    else if (flags.isLodging) useCategory = '생활형숙박·호텔';
    else if (flags.isLogistics) useCategory = '물류창고';
    else if (flags.isOfficetel) useCategory = '오피스텔';
    else if (flags.isSales || flags.isNeighborhood || flags.isBusiness || flags.isParkingOnly) useCategory = '근생·업무·판매';
    else if (flags.isRowHouse || flags.isMultiHouse) useCategory = '공동주택';

    return {
      text: text, rawUse: ov.use || null, flags: flags, isHousing: isHousing, isMixed: isMixed,
      isOfficetel: flags.isOfficetel, isKnowledge: flags.isKnowledge, isLodging: flags.isLodging, isLogistics: flags.isLogistics,
      isNeighborhood: flags.isNeighborhood, isSales: flags.isSales, isBusiness: flags.isBusiness, isParkingOnly: flags.isParkingOnly,
      isApartment: flags.isApartment, isRowHouse: flags.isRowHouse, isMultiHouse: flags.isMultiHouse, isUrbanHousing: flags.isUrbanHousing, isHotel: flags.isHotel,
      housingUnits: housingUnits, officetelUnits: officetelUnits, units: units, unitsKind: unitsKind,
      categories: categories, useCategory: useCategory, uses: uses, areaByUse: areaByUse
    };
  }

  function useAreaSum(useObj, re) {
    // areaByUse 우선, 없으면 mix.uses supply/exc 합산
    var by = 0, found = false;
    (useObj.areaByUse || []).forEach(function (a) { if (a && re.test(a.name || '') && num(a.area) != null) { by += num(a.area); found = true; } });
    if (found) return { area: by, source: '용도별 면적' };
    var us = 0;
    (useObj.uses || []).forEach(function (u) { if (u && re.test(u.name || '')) { var v = num(u.supply); if (v == null) v = num(u.exc); if (v != null) { us += v; found = true; } } });
    return { area: found ? us : null, source: '분양면적표(공급/전용)' };
  }

  // 사업 트랙 분류(R-LAW-03·13·16 공용)
  function classifyTrack(ctx) {
    var t = [ctx.ov.name || '', ctx.file || '', ctx.ov.zone || '', ctx.use.text || ''].join(' ');
    var zf = ctx.zone.flags;
    var u = ctx.use;
    var out = { key: 'unknown', label: '미확인', status: STOP, reason: '', stop: null, detail: null };
    var stop = draftStop(2, '[입지·도면 확인]', '', []);
    function set(key, label, detail) { out.key = key; out.label = label; out.status = PASS; out.detail = detail; return out; }
    var nameFile = [ctx.ov.name || '', ctx.file || ''].join(' ');
    var harborRedev = /항만재개발/.test(t) && !/도시환경정비|정비구역제/.test(t);
    var redevKw = /도시환경정비|정비구역|재개발사업|재건축사업|주거환경개선|재개발|재건축/;
    if (/재정비\s*촉진\s*지구|재정비\s*촉진\s*구역/.test(nameFile)) return set('redev_special', '도시재정비 촉진 특별법(재정비촉진지구)', '재정비촉진지구 지정·사업시행인가 트랙');
    if (/도시개발사업|도시개발구역/.test(t) || zf.hasUrbanDev) return set('urbdev', '도시개발법(실시계획인가)', '도시개발구역 실시계획 인가');
    if (redevKw.test(nameFile)) return set('redev', '도정법 정비사업(정비구역 지정~사업시행계획인가)', '정비사업 10단계 트랙');
    if (!harborRedev && /재정비\s*촉진\s*지구|재정비\s*촉진\s*구역/.test(t)) return set('redev_special', '도시재정비 촉진 특별법(재정비촉진지구)', '재정비촉진지구 지정·사업시행인가 트랙');
    if (!harborRedev && (redevKw.test(t) || zf.hasRedevelopment)) return set('redev', '도정법 정비사업(정비구역 지정~사업시행계획인가)', '정비사업 10단계 트랙');
    if (u.flags.isYouthHousing) {
      out.key = 'youth_special'; out.label = '역세권 청년주택(특례 트랙)'; out.status = STOP;
      out.reason = '역세권 청년주택 특례(공공기여·상한용적률·주택법 적용 특례) 트랙 — 일반 주택법·건축법 분기로 확정하지 않습니다.';
      out.stop = draftStop(1, '[해석·유권 확인]', out.reason, ['역세권 청년주택 적용 지침·사업 방식(공공지원 민간임대 등)', '지자체 협약·사업계획승인 대상 여부']);
      return out;
    }
    if (/공공주택지구|공공주택 특별법/.test(t)) return set('public_housing', '공공주택 특별법(지구계획 승인)', '공공주택지구 트랙');
    if (/산업단지\s*(개발|조성)|산업단지사업|산업입지법/.test(t) && !u.isHousing && !u.isOfficetel && !u.isMixed) return set('industrial', '산업입지법(실시계획 승인)', '산업단지 트랙');

    if (u.isHousing) {
      var n = u.housingUnits != null ? u.housingUnits : (u.unitsKind === '세대수' ? u.units : null);
      if (n == null) {
        out.key = 'unknown'; out.label = '공동주택 세대수 미확인';
        out.reason = '공동주택 세대수를 읽지 못해 사업계획승인(30세대) 문턱을 판정할 수 없습니다.';
        out.stop = draftStop(2, '[입지·도면 확인]', out.reason, ['사업계획서상 세대수(분배·임대 포함)', '단지형 연립·다세대 여부']);
        return out;
      }
      if (u.isMixed) {
        var zoneOk = ctx.zone.keys.some(function (k) { return k === 'junjugeo' || COMMERCIAL_ZONES[k]; });
        var nonDistrib = ctx.zone.keys.some(function (k) { return k === 'junjugeo' || (COMMERCIAL_ZONES[k] && k !== 'distrib'); });
        if (ctx.zone.unknown || ctx.zone.multi || !ctx.zone.keys.length) {
          out.key = 'unknown'; out.label = '주상복합 예외 판정 불가(용도지역 미확정)';
          out.reason = '주상복합 예외(주택법 시행령 §27④)는 준주거·상업지역(유통상업 제외)에서만 적용되는데 용도지역이 단일로 확정되지 않았습니다.';
          out.stop = draftStop(2, '[입지·도면 확인]', out.reason, ['용도지역(준주거·상업 여부)', '주택 연면적 비율(90% 미만)', '동일 건축물 여부']);
          return out;
        }
        if (!zoneOk) {
          out.key = 'housing_act'; out.label = '주택법 사업계획승인(주상복합 예외 대상 용도지역 아님)'; out.status = PASS; return out;
        }
        if (n >= 300 || !nonDistrib) return set('housing_act', '주택법 사업계획승인(주상복합 예외 미적용: ' + (n >= 300 ? '300세대 이상' : '유통상업') + ')', '주택법 §15①·영 §27①2');
        // 300세대 미만: 주택 연면적 비율 90% 미만 확인
        var hArea = useAreaSum(u, /공동주택|임대주택|도시형생활주택|아파트|연립|다세대/);
        var totalArea = null;
        if (u.areaByUse && u.areaByUse.length) totalArea = u.areaByUse.reduce(function (a, x) { return a + (num(x.area) || 0); }, 0);
        else if (u.uses && u.uses.length) {
          var sa = 0, saN = 0;
          u.uses.forEach(function (x) { var v = num(x.supply); if (v == null) v = num(x.exc); if (v != null) { sa += v; saN++; } });
          if (saN > 0 && sa > 0) totalArea = sa;
          if (hArea.area == null && saN > 0) {
            var hs = 0;
            u.uses.forEach(function (x) { if (/공동주택|임대주택|도시형생활주택|아파트|연립|다세대/.test(x.name || '')) { var v = num(x.supply); if (v == null) v = num(x.exc); if (v != null) hs += v; } });
            if (hs > 0) hArea = { area: hs, source: '분양면적표(공급/전용)' };
          }
        }
        if (hArea.area != null && totalArea && totalArea > 0) {
          var ratio = hArea.area / totalArea * 100;
          if (hArea.area >= totalArea * 0.999) {
            return set('housing_act', '주택법 사업계획승인(주택 연면적 100% — 주택 외 용도 면적 없음, 주상복합 혼합 아님)', '주상복합 예외 불충족(주택 연면적 90% 이상)');
          } else {
            out.detail = { housingRatio: r2(ratio), housingArea: r2(hArea.area), totalArea: r2(totalArea) };
            if (ratio < 90) return set('mixed_exception', '주상복합 예외 → 건축법 건축허가(300세대 미만·주택 연면적 ' + fmt(ratio, 1) + '%<90%)', '단, 30세대 이상이면 주택법 §54 사업주체(입주자모집 규정) 적용');
            return set('housing_act', '주택법 사업계획승인(주택 연면적 비율 ' + fmt(ratio, 1) + '% ≥ 90%)', '주상복합 예외 불충족');
          }
        }
        out.key = 'unknown'; out.label = '주상복합 예외 판정 불가(주택 연면적 비율 미확인)';
        out.reason = '300세대 미만 주상복합 후보이지만 주택 연면적 비율(90% 미만 요건)을 계산할 용도별 면적이 없습니다.';
        out.stop = draftStop(2, '[입지·도면 확인]', out.reason, ['주택 연면적·주택 외 시설 연면적(용도별 분양면적표)', '동일 건축물 여부']);
        return out;
      }
      if (n < 30) return set('building_permit', '건축법 건축허가(공동주택 ' + fmt(n, 0) + '세대 < 30세대)', '주택법 §15① 사업계획승인 대상 아님');
      if (n < 50 && (u.isRowHouse || u.isMultiHouse)) {
        out.key = 'unknown'; out.label = '단지형 연립·다세대 50세대 특례 경계(' + fmt(n, 0) + '세대)';
        out.reason = '연립·다세대 ' + fmt(n, 0) + '세대는 단지형 여부에 따라 50세대 특례(사업계획승인 제외 가능)가 갈립니다.';
        out.stop = draftStop(2, '[입지·도면 확인]', out.reason, ['단지형 연립·다세대 해당 여부(주택법 시행령 §10①2·3)', '세대별 전용면적·진입도로']);
        return out;
      }
      return set('housing_act', '주택법 사업계획승인(공동주택 ' + fmt(n, 0) + '세대 ≥ 30세대)', '주택법 §15①·영 §27①2');
    }

    if (u.isOfficetel || u.isKnowledge || u.isLodging || u.isLogistics || u.isNeighborhood || u.isSales || u.isBusiness || u.isParkingOnly) {
      return set('building_permit', '건축법 건축허가(주택법 사업계획승인 대상 아님 — ' + u.useCategory + ')', '건축법 §11 건축허가');
    }
    out.key = 'unknown'; out.label = '용도·세대수 미확인';
    out.reason = '용도와 세대수를 읽지 못해 사업 트랙을 분기할 수 없습니다.';
    out.stop = draftStop(2, '[입지·도면 확인]', out.reason, ['건축물 용도(건축법 별표1)', '세대수·연면적']);
    return out;
  }

  function buildContext(rex, opts) {
    if (!rex || typeof rex !== 'object') throw new Error('R-EX 결과(rexResult)가 필요합니다');
    var ov = rex.overview || {};
    var pr = rex.primaryRecord || {};
    var baseDate = ymd(opts && opts.baseDate) || DEFAULT_BASE_DATE;
    var regionInfo = detectRegion(rex, opts);
    var zoneInfo = parseZoneInfo(ov.zone);
    var useInfo = classifyUse(rex);
    var height = num(ov.height);
    var heightLaw = num(ov.heightLaw);
    var ctx = {
      rex: rex, file: rex.file || null, ov: ov, pr: pr, meta: rex.meta || {},
      primary: rex.primary || null, baseDate: baseDate, opts: opts || {},
      region: regionInfo.region, regionSource: regionInfo.source, regionKind: regionInfo.regionKind, regionConflict: regionInfo.conflict,
      regionFromAddr: regionInfo.fromAddr, regionFromName: regionInfo.fromName, regionFromFile: regionInfo.fromFile,
      addr: ov.addr || '', name: ov.name || null,
      zoneRaw: ov.zone || '', zone: zoneInfo, use: useInfo,
      site: num(ov.site), useArea: num(ov.useArea), deducted: num(ov.deducted),
      bld: num(ov.bld), gfa: num(ov.gfa), gfaUp: num(ov.gfaUp), gfaDown: num(ov.gfaDown), farArea: num(ov.farArea),
      bcr: num(ov.bcr), far: num(ov.far), farLaw: num(ov.farLaw), bcrLaw: num(ov.bcrLaw),
      floors: num(ov.floors), basements: num(ov.basements), height: height, heightLaw: heightLaw,
      heightLimit: heightLaw != null ? heightLaw : zoneInfo.heightLimit,
      land: num(ov.land), landRate: num(ov.landRate), landLawPct: num(ov.landLawPct),
      pub: num(ov.pub), pubRate: num(ov.pubRate), pubLawPct: num(ov.pubLawPct),
      siteDefsDiffer: !!ov.siteDefsDiffer, siteDefsDifferFlag: !!ov.siteDefsDiffer,
      park: pr.park || null, amen: (pr.amen || []).slice(), types: pr.types || null,
      mix: pr.mix || null, units: num(ov.units), unitsKind: ov.unitsKind || null,
      surroundings: ov.surroundings || (opts && opts.surroundings) || null,
      isSeoul: regionInfo.region === '서울' && !regionInfo.conflict
    };
    ctx.track = classifyTrack(ctx);
    // 기준일 판정 helpers
    ctx.before = function (dateKey) { return baseDate < DATES[dateKey]; };
    ctx.afterEq = function (dateKey) { return baseDate >= DATES[dateKey]; };
    return ctx;
  }

  // ────────────────────────────────────────────────────────────── rule builder
  function mkF(title, status, message, extra) {
    var f = { title: title, status: status, message: message };
    if (extra) for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) f[k] = extra[k];
    return f;
  }
  function stopF(title, stop, message, extra) {
    var f = mkF(title, STOP, message, extra || {});
    f.stop = stop;
    return f;
  }
  function overall(findings) {
    var main = findings.filter(function (f) { return !f.optional; });
    if (!main.length) main = findings;
    var hasFail = false, hasStop = false, hasPass = false;
    main.forEach(function (f) { if (f.status === FAIL) hasFail = true; else if (f.status === STOP) hasStop = true; else if (f.status === PASS) hasPass = true; });
    if (hasFail) return FAIL; if (hasStop) return STOP; if (hasPass) return PASS; return NA;
  }
  function cardState(status) { return status === NA ? '비대상' : (status === STOP ? '확인필요' : '대상'); }

  function buildRule(ctx, id, findings, extra) {
    var meta = RULE_META[id];
    var status = overall(findings);
    var stops = [];
    findings.forEach(function (f) {
      if (f.stop) stops.push({ ruleId: id, axis: f.stop.axis, axisName: f.stop.axisName || AXES[f.stop.axis], tag: f.stop.tag, reason: f.stop.reason, checkItems: f.stop.checkItems || [] });
    });
    if (extra && extra.stops) extra.stops.forEach(function (s) { stops.push(Object.assign({ ruleId: id, axisName: AXES[s.axis] }, s)); });
    // stops 중복 제거(tag+reason)
    var seenStop = {}; stops = stops.filter(function (s) { var k = s.tag + '|' + s.reason; if (seenStop[k]) return false; seenStop[k] = 1; return true; });

    var checkPoints = (meta.checkPoints || []).slice();
    stops.forEach(function (s) {
      var c = { axis: s.axis, axisName: s.axisName, tag: s.tag, what: s.reason, how: (s.checkItems || []).join(' · ') };
      if (!checkPoints.some(function (x) { return x.tag === c.tag && x.what === c.what; })) checkPoints.push(c);
    });

    var cardsBasis = {
      statutes: meta.statutes, tags: meta.tags.slice(), quote: meta.quote || null,
      snapshot: { baseDate: ctx.baseDate, checked: DEFAULT_BASE_DATE }
    };
    var appliedCells = [];
    findings.forEach(function (f) { if (f.cells) f.cells.forEach(function (c) { if (c) appliedCells.push(c); }); });
    appliedCells = uniq(appliedCells).slice(0, 8);

    var primaryMsg = findings.filter(function (f) { return f.status === FAIL; }).concat(findings.filter(function (f) { return f.status === STOP; })).concat(findings.filter(function (f) { return f.status === PASS; }))[0];
    var message = primaryMsg ? primaryMsg.message : (status === NA ? '해당 없음(비대상)' : '');
    if (findings.length > 1 && status !== NA) {
      var briefParts = findings.map(function (f) { return '[' + f.status + '] ' + f.title + ': ' + f.message; });
      message = briefParts.join(' / ');
    }

    return {
      id: id, title: meta.title, step: meta.step, status: status,
      inputs: extra && extra.inputs ? extra.inputs : null,
      basis: { statutes: meta.statutes, tags: meta.tags.slice(), quote: meta.quote || null },
      findings: findings, message: message,
      stops: stops,
      card: {
        cardId: id + '@' + ctx.baseDate, title: meta.title, step: meta.step, ruleId: id, state: cardState(status),
        basis: cardsBasis,
        link: meta.link,
        checkPoints: checkPoints,
        appliedHere: {
          file: ctx.file, sheet: ctx.primary, cells: appliedCells,
          value: (extra && extra.value != null) ? extra.value : null,
          state: cardState(status), note: message.length > 400 ? message.slice(0, 400) + '…' : message
        }
      }
    };
  }

  // ────────────────────────────────────────────────────────────── R-LAW-01
  function evalRule01(ctx) {
    var id = 'R-LAW-01', f = [], ov = ctx.ov, z = ctx.zone, u = ctx.use;
    var inputs = { zone: ctx.zoneRaw, use: u.rawUse || u.useCategory, bcr: ctx.bcr, far: ctx.far, site: ctx.site, region: ctx.region || '미상' };
    // 지역 충돌
    if (ctx.regionConflict) {
      var rs = draftStop(5, '[스냅샷 불일치]', '주소("' + ctx.addr + '")의 지역(' + ctx.regionFromAddr + ')과 파일명("' + ctx.file + '")의 지역(' + ctx.regionFromFile + ')이 달라 지역 분기·조례 적용을 확정할 수 없습니다. 복사 잔재(R-EX-16) 확인이 먼저입니다.', ['사업지 실제 소재지(주소) 확인', '파일명·시트 사업명의 복사 잔재 여부(R-EX-16)']);
      f.push(stopF('지역 분기', rs, rs.reason, { cells: [] }));
      return buildRule(ctx, id, f, { inputs: inputs, value: null });
    }
    // 용도지역 인식
    if (z.unknown) {
      var s1 = draftStop(2, '[입지·도면 확인]', '용도지역을 인식하지 못했습니다(표기: "' + ctx.zoneRaw + '"). 용도지역·지구단위계획 확인 없이 건폐율·용적률 상한을 적용할 수 없습니다.', ['토지이용계획확인서상 용도지역', '지구단위계획구역·특별계획구역·정비구역 여부']);
      f.push(stopF('용도지역 인식', s1, s1.reason));
      return buildRule(ctx, id, f, { inputs: inputs, value: null });
    }
    if (z.planned) {
      var s2 = draftStop(2, '[입지·도면 확인]', '용도지역이 "지정예정·종상향" 표기입니다("' + ctx.zoneRaw + '"). 결정·고시 전 용도지역으로 상한을 확정할 수 없습니다.', ['도시관리계획 결정·고시 여부', '종상향(용도지역 변경) 진행 상태']);
      f.push(stopF('용도지역 지정예정', s2, s2.reason));
      return buildRule(ctx, id, f, { inputs: inputs, value: null });
    }
    if (z.multi) {
      var s3 = draftStop(2, '[입지·도면 확인]', '복수 용도지역에 걸친 대지입니다(' + z.zones.map(function (x) { return x.label; }).join(' + ') + '). 국토계획법 §84·영 §94: 가장 작은 부분이 330㎡(도로변 띠 모양 상업지역 660㎡) 이하면 면적 비율 가중평균, 그 밖에는 최대 면적 지역 기준 — 구역별 면적이 필요합니다.', ['용도지역별 편입 면적(지적도)', '330㎡/660㎡ 경계 해당 여부', '가중평균 용적률 계산']);
      f.push(stopF('복수 용도지역', s3, s3.reason));
      return buildRule(ctx, id, f, { inputs: inputs, value: null });
    }
    var zk = z.keys[0], Z = ZONES[zk];
    f.push(mkF('용도지역 인식', PASS, Z.label + ' — 조례 제44조 건폐율 상한 ' + Z.bcr + '% · 제48조 용적률 상한 ' + Z.far + '%'));

    // 서울 외 → 상위법 범위 잠정 + STOP
    if (!ctx.isSeoul) {
      var rr = ctx.region ? ctx.region : '미상';
      var s4 = draftStop(2, '[지자체 조례 확인]', '사업지 지역이 "' + rr + '"(서울 외)으로, 서울 도시계획 조례 상한(건폐율 ' + Z.bcr + '%·용적률 ' + Z.far + '%)을 적용할 수 없습니다. 국토계획법 시행령 §84·§85 범위(건폐율 ≤' + Z.bcrMax + '%·용적률 ' + Z.farMin + '~' + Z.farMax + '%) 안에서 해당 시·도 조례 상한을 확인해야 합니다.' + (ctx.bcr != null ? ' [참고] 계획 건폐율 ' + fmt(ctx.bcr) + '%·용적률 ' + fmt(ctx.far) + '%.' : ''), ['해당 시·도 도시계획 조례 별표·조문(용도지역별 건폐율·용적률)', '지구단위계획구역 상한', '사업지 관할 시·군·구']);
      var provisional = { zoneLabel: Z.label, seoulCaps: { bcr: Z.bcr, far: Z.far }, parentRange: { bcrMax: Z.bcrMax, farMin: Z.farMin, farMax: Z.farMax }, bcr: ctx.bcr, far: ctx.far };
      f.push(stopF('지역 분기(서울 외)', s4, s4.reason, { values: provisional }));
      return buildRule(ctx, id, f, { inputs: inputs, value: provisional });
    }

    // 서울 단일 용도지역 — 건폐율
    var hasDU = ctx.opts.districtUnitPlan === true || (ctx.opts.districtUnitPlan == null && z.flags.hasDistrictUnit);
    if (ctx.bcr == null) {
      f.push(stopF('건폐율 계획값', draftStop(2, '[입지·도면 확인]', '건폐율 계획값이 없어 상한 비교를 할 수 없습니다.', ['건축면적·대지면적(건폐율 역산)', '대지면적 정의(공부상 vs 제척 후)']), '건폐율 계획값 미입력'));
    } else if (ctx.bcr > Z.bcr + TOL.pct) {
      if (hasDU) {
        f.push(stopF('건폐율 상한', draftStop(2, '[입지·도면 확인]', '계획 건폐율 ' + fmt(ctx.bcr) + '%가 조례 상한 ' + Z.bcr + '%를 넘지만 지구단위계획구역입니다 — 조례 제47조①(지구단위계획 완화 80~90% 등)·지구단위계획 지침의 적용 상한을 확인해야 합니다.', ['지구단위계획 지침상 건폐율', '조례 제47조 완화 적용 근거']), '건폐율 ' + fmt(ctx.bcr) + '% > 상한 ' + Z.bcr + '% (지구단위계획 완화 확인 필요)'));
      } else {
        f.push(mkF('건폐율 상한', FAIL, '계획 건폐율 ' + fmt(ctx.bcr) + '% > ' + Z.label + ' 조례 상한 ' + Z.bcr + '% (초과 ' + fmt(ctx.bcr - Z.bcr) + '%p)', { value: ctx.bcr, limit: Z.bcr }));
      }
    } else {
      f.push(mkF('건폐율 상한', PASS, '계획 건폐율 ' + fmt(ctx.bcr) + '% ≤ ' + Z.label + ' 상한 ' + Z.bcr + '%', { value: ctx.bcr, limit: Z.bcr }));
    }

    // 서울 단일 용도지역 — 용적률
    var farCap = Z.far, reliefNote = '';
    if (Z.reliefFar && ctx.before(Z.reliefKey)) { farCap = Z.reliefFar; reliefNote = ' (한시 완화 ' + Z.reliefFar + '%, ' + DATES[Z.reliefKey] + '까지)'; }
    if (ctx.far == null) {
      f.push(stopF('용적률 계획값', draftStop(2, '[입지·도면 확인]', '용적률 계획값이 없어 상한 비교를 할 수 없습니다.', ['용적률산정면적·대지면적']), '용적률 계획값 미입력'));
    } else {
      var exceeded = ctx.far > farCap + TOL.pct;
      if (!exceeded) {
        // 상업 4종 서울도심 단서
        if (DOWNTOWN_ZONES[zk] && Z.downtownFar != null) {
          var sd = ctx.opts.seoulDowntown;
          if (sd === true) {
            if (ctx.far > Z.downtownFar + TOL.pct) f.push(mkF('용적률 상한(서울도심)', FAIL, '서울도심 ' + Z.label + ' 상한 ' + Z.downtownFar + '% 초과 — 계획 ' + fmt(ctx.far) + '%', { value: ctx.far, limit: Z.downtownFar }));
            else f.push(mkF('용적률 상한(서울도심)', PASS, '서울도심 ' + Z.label + ' 상한 ' + Z.downtownFar + '% 이하 — 계획 ' + fmt(ctx.far) + '%', { value: ctx.far, limit: Z.downtownFar }));
          } else if (sd === false) {
            f.push(mkF('용적률 상한', PASS, '계획 용적률 ' + fmt(ctx.far) + '% ≤ ' + Z.label + ' 상한 ' + Z.far + '% (서울도심 해당 없음)', { value: ctx.far, limit: Z.far }));
          } else if (ctx.far > Z.downtownFar + TOL.pct) {
            f.push(stopF('용적률 상한(서울도심 단서)', draftStop(2, '[입지·도면 확인]', '계획 용적률 ' + fmt(ctx.far) + '%는 ' + Z.label + ' 본문 상한 ' + Z.far + '% 이하이지만 서울도심 단서 상한 ' + Z.downtownFar + '%를 넘습니다. 이 대지가 서울도심(조례 시행규칙 별표5)인지 확인해야 합니다.', ['서울도심 범역 해당 여부(시행규칙 별표5 도면)', '4대문 안 이외 상업지역 단서 배제(부칙 제13조④) 적용 여부']), '용적률 ' + fmt(ctx.far) + '% — 서울도심(' + Z.downtownFar + '%) 해당 여부 확인 필요', { value: ctx.far, limit: Z.downtownFar }));
          } else {
            f.push(mkF('용적률 상한', PASS, '계획 용적률 ' + fmt(ctx.far) + '% ≤ 서울도심 단서 ' + Z.downtownFar + '% ≤ 본문 ' + Z.far + '%', { value: ctx.far, limit: Z.far }));
          }
        } else {
          f.push(mkF('용적률 상한', PASS, '계획 용적률 ' + fmt(ctx.far) + '% ≤ ' + Z.label + ' 상한 ' + farCap + '%' + reliefNote, { value: ctx.far, limit: farCap }));
        }
      } else {
        // 초과 — 예외·완화 트리거 확인
        var handled = false;
        if ((zk === 'junjugeo' || COMMERCIAL_ZONES[zk]) && u.isMixed && ctx.before('RELIEF_RC_2028_03_27')) {
          var rcMsg = '계획 용적률 ' + fmt(ctx.far) + '%가 ' + Z.label + ' 기본 상한 ' + farCap + '%를 넘습니다. 준주거·상업 주거복합 한시 완화(2028-03-27까지, 별표16·§51②3)와 §51②9 시장 세부 운영기준 고시를 확인해야 합니다.';
          f.push(stopF('용적률 상한(주거복합)', draftStop(3, '[고시·공동부령 확인]', rcMsg, ['서울 도시계획 조례 별표16 주거복합 용적률', '§51②9 시장 세부 운영기준 고시(공공기여)', '주거용 외 용도 10% 이상·주거용 부분 400% 이하']), '용적률 ' + fmt(ctx.far) + '% > ' + farCap + '% — 주거복합 한시 완화·운영기준 확인 필요', { value: ctx.far, limit: farCap }));
          handled = true;
        }
        if (!handled && (ctx.track.key === 'redev' || ctx.track.key === 'redev_special') && !hasDU) {
          var rdMsg = '계획 용적률 ' + fmt(ctx.far) + '%가 ' + Z.label + ' 조례 기본 상한 ' + farCap + '%를 넘지만 정비사업(도정법·재정비촉진) 트랙입니다 — 정비계획·사업시행계획의 법적상한용적률(도정법 §54 등)과 정비구역 용적률을 확인해야 합니다.';
          f.push(stopF('용적률 상한(정비사업)', draftStop(2, '[입지·도면 확인]', rdMsg, ['정비계획·정비구역 고시 용적률', '도정법 §54 법적상한용적률(건축위 심의 대상)', '재정비촉진계획 상한']), '용적률 ' + fmt(ctx.far) + '% > ' + farCap + '% — 정비사업 법적상한용적률 확인 필요', { value: ctx.far, limit: farCap }));
          handled = true;
        }
        if (!handled && zk === 'jungong' && (u.isHousing || u.isOfficetel)) {
          f.push(stopF('용적률 상한(준공업 공동주택 등)', draftStop(3, '[고시·공동부령 확인]', '준공업지역 공동주택·오피스텔 등은 조례 제50조 제2호·별표17 특례(250%, 공공시설 제공 시 400%까지)가 적용됩니다. 계획 용적률 ' + fmt(ctx.far) + '% — 별표17 적용 요건(공공시설 제공·공공임대 등)을 확인해야 합니다.', ['서울 도시계획 조례 별표17 적용 여부', '공공시설 등 제공·지구단위계획 여부']), '용적률 ' + fmt(ctx.far) + '% — 준공업 별표17 특례 확인 필요', { value: ctx.far, limit: farCap }));
          handled = true;
        }
        if (!handled && hasDU) {
          f.push(stopF('용적률 상한(지구단위계획)', draftStop(2, '[입지·도면 확인]', '계획 용적률 ' + fmt(ctx.far) + '% > ' + Z.label + ' 상한 ' + farCap + '%이지만 지구단위계획구역입니다 — 조례 제49조②(규칙으로 정하는 용적률, 110% 이하)과 지구단위계획 지침을 확인해야 합니다.', ['지구단위계획 지침상 용적률', '조례 제49조② 110% 범위']), '용적률 ' + fmt(ctx.far) + '% > 상한 ' + farCap + '% (지구단위계획 확인 필요)', { value: ctx.far, limit: farCap }));
          handled = true;
        }
        if (!handled) {
          f.push(mkF('용적률 상한', FAIL, '계획 용적률 ' + fmt(ctx.far) + '% > ' + Z.label + ' 상한 ' + farCap + '%' + reliefNote + ' (초과 ' + fmt(ctx.far - farCap) + '%p)', { value: ctx.far, limit: farCap }));
        }
      }
    }

    // 용도 허용 1차 대조(명백한 불허 조합)
    var useVerdict = 'PASS', useMsg = '명백한 불허 용도 조합 없음(세부 규모·도로 조건은 서울 도시계획 조례 별표 확인)';
    var isApartment = u.isApartment || (u.isHousing && !u.isRowHouse && !u.isMultiHouse && !u.isUrbanHousing);
    if ((zk === 'general' || zk === 'near') && u.isHousing && !u.isMixed) {
      useVerdict = FAIL; useMsg = Z.label + '에 공동주택(주거복합 예외 아님)은 불허 — 서울 도시계획 조례 별표 ' + (zk === 'general' ? '9' : '10') + ' (주거복합은 별표16 별도)';
    } else if (zk === 'z2il' && u.isOfficetel && !u.isHousing) {
      useVerdict = FAIL; useMsg = '제2종일반주거지역에 오피스텔은 불허 — 서울 도시계획 조례 별표5 (오피스텔 ✕)';
    } else if ((zk === 'junjugeo' || zk === 'jungong' || /주거지역/.test(Z.label)) && u.isLodging && !u.isHotel) {
      useVerdict = FAIL; useMsg = Z.label + '에 일반·생활숙박시설은 불허(관광숙박 제외) — 서울 도시계획 조례 별표';
    } else if (zk === 'jeongong' || zk === 'ilgong') {
      useVerdict = 'STOP'; useMsg = '전용·일반공업지역은 서울 조례에 별표(허용 용도)가 없어(✕*) 해석상 불허 — S-01 유권해석 확인 필요';
    }
    if (useVerdict === 'STOP') f.push(stopF('용도 허용 여부', draftStop(1, '[해석·유권 확인]', useMsg, ['서울 전용·일반공업 조례 미규정(✕*) 해석', '법제처·서울시 유권해석']), useMsg));
    else f.push(mkF('용도 허용 여부(1차)', useVerdict, useMsg));
    if (u.isMixed && (zk === 'general' || zk === 'near' || zk === 'center')) f.push(mkF('주거복합 용도·비율', PASS, '상업지역 주거복합 — 서울 도시계획 조례 §50·별표16(주거용 외 용도 10% 이상, 주거용 부분 용적률 400% 이하) 별도 확인'));

    return buildRule(ctx, id, f, { inputs: inputs, value: { bcr: ctx.bcr, far: ctx.far, bcrCap: Z.bcr, farCap: farCap } });
  }

  // ────────────────────────────────────────────────────────────── R-LAW-02
  function evalRule02(ctx) {
    var id = 'R-LAW-02', f = [], z = ctx.zone, u = ctx.use;
    var inputs = { baseDate: ctx.baseDate, zone: ctx.zoneRaw, far: ctx.far, use: u.useCategory };
    if (ctx.regionConflict || !ctx.isSeoul) {
      var st0 = draftStop(2, '[지자체 조례 확인]', '서울 도시계획 조례 §51②·부칙 한시 용적률 완화는 서울 기준입니다. 사업지 지역(' + (ctx.region || '미상') + ')의 한시 완화 조례·부칙을 확인해야 합니다.', ['해당 시·도 도시계획 조례 한시 완화 부칙', '허가·승인 신청 예정일(기준일)']);
      f.push(stopF('지역 분기(서울 외)', st0, st0.reason));
      return buildRule(ctx, id, f, { inputs: inputs });
    }
    if (z.unknown || z.multi) {
      f.push(stopF('용도지역 미확정', draftStop(2, '[입지·도면 확인]', '용도지역이 단일로 확정되지 않아 한시 완화 대상 여부(2·3종·준주거·상업)를 판정할 수 없습니다.', ['용도지역(단일)', '지구단위계획구역 여부']), '용도지역 미확정 — 한시 완화 대상 판정 불가'));
      return buildRule(ctx, id, f, { inputs: inputs });
    }
    var zk = z.keys[0], Z = ZONES[zk];
    if (zk === 'z2il' || zk === 'z3il') {
      var expiry = DATES.RELIEF_2_3_2028_05_18;
      if (ctx.before('RELIEF_2_3_2028_05_18')) {
        var cap = Z.reliefFar;
        var msg = '기준일 ' + ctx.baseDate + ' < 만료일 ' + expiry + ' → ' + Z.label + ' 한시 완화 상한 ' + cap + '%(기본 ' + Z.far + '%) 적용 가능';
        if (ctx.far != null) {
          if (ctx.far > cap + TOL.pct) f.push(mkF('한시 용적률 완화', FAIL, msg + ' — 계획 ' + fmt(ctx.far) + '% > ' + cap + '% (완화 적용 후에도 초과)', { value: ctx.far, limit: cap }));
          else f.push(mkF('한시 용적률 완화', PASS, msg + ' — 계획 ' + fmt(ctx.far) + '% ≤ ' + cap + '%', { value: ctx.far, limit: cap }));
        } else f.push(mkF('한시 용적률 완화', PASS, msg + ' — 계획 용적률 미입력'));
        if (ctx.far != null && ctx.far > Z.far + TOL.pct && ctx.far <= cap + TOL.pct) {
          f.push(mkF('완화 의존 확인', PASS, '기본 상한 ' + Z.far + '%를 넘는 부분은 한시 완화(§51②9)에 의존 — §51②9 시장 세부 운영기준 고시·공공기여 조건 확인 필요'));
        }
      } else {
        f.push(mkF('한시 용적률 완화', PASS, '기준일 ' + ctx.baseDate + ' ≥ 만료일 ' + expiry + ' → 한시 완화 만료(기본 ' + Z.far + '% 적용, R-LAW-01 참조)'));
      }
      return buildRule(ctx, id, f, { inputs: inputs, value: { expiry: expiry, reliefCap: Z.reliefFar || null, baseCap: Z.far } });
    }
    if (zk === 'junjugeo' || COMMERCIAL_ZONES[zk]) {
      // 주거복합·관광숙박
      if (u.isMixed && ctx.before('RELIEF_RC_2028_03_27')) {
        f.push(stopF('한시 용적률 완화(준주거·상업 주거복합)', draftStop(3, '[고시·공동부령 확인]', '준주거·상업 주거복합 한시 완화(2028-03-27까지, 조례 §51②3·별표16) 대상입니다 — 별표16·§51②9 시장 세부 운영기준 고시(공공기여) 원문 대조가 남아 있어 완화 상한을 확정하지 않습니다.', ['서울 도시계획 조례 별표16 주거복합 용적률', '§51②9 시장 세부 운영기준 고시', '주거용 외 용도 10% 이상·주거용 부분 400% 이하']), '주거복합 한시 완화(2028-03-27까지) — 별표16·시장 고시 확인 필요'));
      } else if (u.isHotel && COMMERCIAL_ZONES[zk] && ctx.before('RELIEF_TOURISM_2029_01_04')) {
        f.push(mkF('한시 용적률 완화(관광숙박)', PASS, '상업지역 관광숙박시설 완화(§51②1사, 만료 ' + DATES.RELIEF_TOURISM_2029_01_04 + ') 대상 — 기준일 ' + ctx.baseDate + ' 이전 신청분; 세부 완화율(120~130%)은 조례 원문·심의 확인', { expiry: DATES.RELIEF_TOURISM_2029_01_04 }));
      } else {
        f.push(mkF('한시 용적률 완화', NA, Z.label + ' — 한시 용적률 완화 대상 용도(주거복합·관광숙박)에 해당하지 않거나 만료되었습니다.'));
      }
      return buildRule(ctx, id, f, { inputs: inputs });
    }
    f.push(mkF('한시 용적률 완화', NA, Z.label + ' — 서울 도시계획 조례 §51② 한시 완화 대상 용도지역이 아닙니다.'));
    return buildRule(ctx, id, f, { inputs: inputs });
  }

  // ────────────────────────────────────────────────────────────── R-LAW-03
  function evalRule03(ctx) {
    var id = 'R-LAW-03', f = [], u = ctx.use;
    var tr = ctx.track;
    var inputs = { track: tr.key, label: tr.label, housingUnits: u.housingUnits, units: u.units, unitsKind: u.unitsKind, mixed: u.isMixed, use: u.useCategory };
    if (tr.status === STOP) {
      f.push(stopF('사업 트랙 판정', tr.stop || draftStop(2, '[입지·도면 확인]', tr.reason, ['용도·세대수']), tr.reason));
    } else {
      var msg = tr.label + (tr.detail ? ' — ' + tr.detail : '');
      f.push(mkF('사업 트랙 분기', PASS, msg));
      // 경계 참고
      if (tr.key === 'building_permit' && u.isHousing && u.housingUnits != null && u.housingUnits < 30) {
        f.push(mkF('30세대 경계', PASS, '공동주택 ' + fmt(u.housingUnits, 0) + '세대 < 30세대 → 주택법 사업계획승인 대상 아님(건축법 허가). 경계 사례: 29세대.', { boundary: '29/30' }));
      }
    }
    return buildRule(ctx, id, f, { inputs: inputs, value: { track: tr.key, label: tr.label }, stops: [] });
  }

  // ────────────────────────────────────────────────────────────── R-LAW-04
  function evalRule04(ctx) {
    var id = 'R-LAW-04', f = [], ov = ctx.ov, u = ctx.use;
    var inputs = { site: ctx.site, useArea: ctx.useArea, bld: ctx.bld, gfaUp: ctx.gfaUp, gfaDown: ctx.gfaDown, gfa: ctx.gfa, farArea: ctx.farArea, floors: ctx.floors, basements: ctx.basements };
    if (ctx.site == null || ctx.gfa == null) {
      f.push(stopF('제119조 면적 입력', draftStop(2, '[입지·도면 확인]', '대지면적 또는 연면적이 없어 제119조 면적 산정 검산을 할 수 없습니다.', ['대지면적·건축면적·지상/지하 연면적(설계개요)', '층별면적표']), '핵심 면적 입력 누락'));
      return buildRule(ctx, id, f, { inputs: inputs });
    }
    f.push(mkF('면적 입력', PASS, '대지 ' + fmt(ctx.site, 0) + '㎡ · 건축 ' + fmt(ctx.bld, 0) + '㎡ · 지상연면적 ' + fmt(ctx.gfaUp, 0) + '㎡ · 지하 ' + fmt(ctx.gfaDown != null ? ctx.gfaDown : 0, 0) + '㎡ · 총연면적 ' + fmt(ctx.gfa, 0) + '㎡'));
    if (ctx.bld != null && ctx.bld > ctx.site + TOL.area) {
      f.push(mkF('건축면적 ≤ 대지면적', FAIL, '건축면적 ' + fmt(ctx.bld, 0) + '㎡ > 대지면적 ' + fmt(ctx.site, 0) + '㎡ (건폐율 ' + fmt(ctx.bld / ctx.site * 100) + '%) — 대지면적 오기 또는 도면·개요 불일치(물리적으로 불가)', { value: ctx.bld, limit: ctx.site }));
    }
    if (ctx.farArea != null && ctx.gfaUp != null && ctx.farArea > ctx.gfaUp + TOL.area) {
      f.push(mkF('용적률산정면적 ≤ 지상연면적', FAIL, '용적률산정면적 ' + fmt(ctx.farArea, 0) + '㎡ > 지상연면적 ' + fmt(ctx.gfaUp, 0) + '㎡ (차이 ' + fmt(ctx.farArea - ctx.gfaUp, 1) + '㎡) — 영 §119조①4 제외(지하층·지상 주차용 등) 반영 오류', { value: ctx.farArea, limit: ctx.gfaUp }));
    } else if (ctx.farArea != null && ctx.gfaUp != null) {
      f.push(mkF('용적률산정면적 ≤ 지상연면적', PASS, '용적률산정면적 ' + fmt(ctx.farArea, 0) + '㎡ ≤ 지상연면적 ' + fmt(ctx.gfaUp, 0) + '㎡ (제외 ' + fmt(ctx.gfaUp - ctx.farArea, 1) + '㎡)'));
    }
    if (ctx.gfaUp != null && ctx.gfaDown != null && Math.abs(ctx.gfa - (ctx.gfaUp + ctx.gfaDown)) > TOL.area) {
      f.push(mkF('총연면적 = 지상 + 지하', FAIL, '총연면적 ' + fmt(ctx.gfa, 1) + '㎡ ≠ 지상 ' + fmt(ctx.gfaUp, 1) + ' + 지하 ' + fmt(ctx.gfaDown, 1) + ' = ' + fmt(ctx.gfaUp + ctx.gfaDown, 1) + '㎡'));
    }
    if (ctx.farArea != null && ctx.site != null && ctx.far != null) {
      var calcFar = ctx.farArea / ctx.site * 100;
      if (Math.abs(calcFar - ctx.far) > 0.1) f.push(stopF('용적률 역산', draftStop(5, '[스냅샷 불일치]', '개요 용적률 ' + fmt(ctx.far) + '% vs 역산 ' + fmt(calcFar) + '%(용적률산정면적÷대지면적) — 분모·면적 정의 확인 필요(R-EX-06).', ['용적률산정면적·대지면적 정의', '분모(공부상 vs 제척 후)']), '용적률 역산 불일치: 개요 ' + fmt(ctx.far) + '% vs ' + fmt(calcFar) + '%'));
      else f.push(mkF('용적률 역산', PASS, '용적률산정면적 ÷ 대지면적 = ' + fmt(calcFar) + '% (개요 ' + fmt(ctx.far) + '% 일치)'));
    }
    if (ctx.siteDefsDiffer || (ctx.deducted != null && ctx.deducted > 0 && ctx.useArea != null && Math.abs(ctx.useArea - ctx.site) > TOL.area)) {
      f.push(stopF('대지면적 정의(공부상 vs 제척 후)', draftStop(2, '[입지·도면 확인]', '대지면적 ' + fmt(ctx.site, 0) + '㎡와 제척·기부채납 후 실사용면적 ' + fmt(ctx.useArea, 0) + '㎡(제척 ' + fmt(ctx.deducted, 0) + '㎡)이 다릅니다. 영 §119조①1 대지면적은 건축선과 도로 사이·도시계획시설 도로·공원 등 포함분을 제외하므로, 어느 값을 분모로 쓸지 확정해야 합니다(R-EX-14).', ['제척·기부채납 부지의 법적 성격(도로·공원 등 도시계획시설 여부)', '영 §119조①1 대지면적 산정', 'R-EX-14 분모 정의']), '대지면적 분모 혼용: 공부상 ' + fmt(ctx.site, 0) + '㎡ vs 실사용 ' + fmt(ctx.useArea, 0) + '㎡ — 적용 분모 확인 필요'));
    } else {
      f.push(mkF('대지면적 정의', PASS, '대지면적 ' + fmt(ctx.site, 0) + '㎡ (제척·기부채납 차이 없음)'));
    }
    if (ctx.floors == null) f.push(mkF('층수', STOP, '지상 층수가 입력되지 않았습니다 — 제119조 층수·높이 산정 확인 필요', { stop: draftStop(2, '[입지·도면 확인]', '층수 미입력 — 층별면적표·단면도 확인 필요', ['층별면적표', '단면도·높이']) }));
    return buildRule(ctx, id, f, { inputs: inputs, value: { bcrFromBld: ctx.bld != null && ctx.site ? r2(ctx.bld / ctx.site * 100) : null } });
  }

  // ────────────────────────────────────────────────────────────── R-LAW-05
  function evalRule05(ctx) {
    var id = 'R-LAW-05', f = [];
    var inputs = { gfa: ctx.gfa, site: ctx.site };
    var items = ['전면 도로 너비·접면 길이(도로 4m 이상, 접도 2m 이상)', '막다른 도로 길이·폭(10m/35m → 2/3/6m)', '모퉁이 교차각·가각전제(2/3/4m)', '지형적 조건 지정 도로·지정 건축선 고시'];
    var detail = '대지·도로·건축선 입력(도로 폭·접도 길이)이 개요서에 없어 판정할 수 없습니다.';
    if (ctx.gfa != null && ctx.gfa >= 2000) detail += ' 연면적 ' + fmt(ctx.gfa, 0) + '㎡ ≥ 2,000㎡ → 영 §28② 너비 6m 이상 도로에 4m 이상 접도 요건 적용 대상.';
    if (ctx.gfa != null && ctx.gfa < 2000) detail += ' 연면적 ' + fmt(ctx.gfa, 0) + '㎡ < 2,000㎡ → 일반 접도 2m 기준(법 §44①).';
    var st0 = draftStop(2, '[입지·도면 확인]', detail, items);
    f.push(stopF('도로·접도·건축선', st0, detail));
    return buildRule(ctx, id, f, { inputs: inputs });
  }

  // ────────────────────────────────────────────────────────────── R-LAW-06
  function evalRule06(ctx) {
    var id = 'R-LAW-06', f = [], u = ctx.use, z = ctx.zone;
    var inputs = { use: u.useCategory, zone: ctx.zoneRaw, gfa: ctx.gfa, site: ctx.site };
    if (ctx.regionConflict) {
      var c0 = draftStop(5, '[스냅샷 불일치]', '지역(주소↔파일명) 충돌로 서울 조례 적용을 확정할 수 없습니다.', ['실제 사업지 주소', '파일명·시트 복사 잔재(R-EX-16)']);
      f.push(stopF('지역 분기', c0, c0.reason));
      return buildRule(ctx, id, f, { inputs: inputs });
    }
    if (!ctx.isSeoul) {
      var s0 = draftStop(2, '[지자체 조례 확인]', (ctx.region || '미상') + ' 지역 — 서울 건축 조례 §30·별표4 대신 해당 시·도 조례의 대지 안의 공지 기준(건축선·인접대지경계선별 이격거리)을 확인해야 합니다.', ['해당 시·도 건축 조례 대지 안의 공지 별표', '시행령 별표2 적용 여부']);
      f.push(stopF('지역 분기(서울 외)', s0, s0.reason));
      return buildRule(ctx, id, f, { inputs: inputs });
    }
    // 서울 별표4 적용 행 판정
    var rows = null, rowNote = '', listed = true;
    var salesArea = useAreaSum(u, /판매시설|숙박시설|문화|집회|의료|운동/);
    var logArea = useAreaSum(u, /창고|공장|운수|자동차|위험물/);
    if (u.isApartment && !u.isOfficetel) { rows = { line: '건축선 3m', edge: '인접대지경계선 3m' }; rowNote = '아파트(별표4 제2호)'; }
    else if (u.isRowHouse) { rows = { line: '건축선 2m', edge: '인접대지경계선 1.5m' }; rowNote = '연립주택(별표4 제2호)'; }
    else if (u.isMultiHouse) { rows = { line: '건축선 1m', edge: '인접대지경계선 1m' }; rowNote = '다세대주택(별표4 제2호)'; }
    else if (u.isUrbanHousing) {
      if (/아파트형/.test(u.text)) { rows = { line: '건축선 2m', edge: '인접대지경계선 2m' }; rowNote = '도시형생활주택(아파트형)(별표4 제2호)'; }
      else { listed = false; rowNote = '도시형생활주택(비아파트형) — 별표4 행 없음'; }
    }
    else if (u.isHousing) { rows = { line: '건축선 3m', edge: '인접대지경계선 3m' }; rowNote = '공동주택(아파트 기준 — 연립·다세대 외 공동주택, 별표4 제2호)'; }
    else if (u.isSales || /숙박시설/.test(u.text) || /문화|집회|의료|운동/.test(u.text)) {
      var a = salesArea.area;
      if (a == null) {
        // 면적 미상 → STOP
        var s1 = draftStop(2, '[입지·도면 확인]', '판매·숙박·문화집회·의료·운동시설은 해당 용도 바닥면적 1,000㎡ 경계에 따라 건축선 1m/3m·인접선 1m/1.5m가 갈립니다 — 용도별 바닥면적을 확인해야 합니다.', ['해당 용도 바닥면적 합계(1,000㎡ 경계)', '배치도상 건축선·인접대지경계선 이격']);
        f.push(stopF('대지 안의 공지(서울 별표4)', s1, s1.reason));
        return buildRule(ctx, id, f, { inputs: inputs });
      }
      if (a >= 1000) { rows = { line: '건축선 3m', edge: '인접대지경계선 1.5m(판매·숙박·문화, 상업지역 제외)' }; rowNote = '판매·숙박·문화·의료·운동 1,000㎡ 이상(별표4)'; }
      else { rows = { line: '건축선 1m', edge: '인접대지경계선 1m(판매·숙박·문화)' }; rowNote = '판매·숙박·문화·의료·운동 1,000㎡ 미만(별표4)'; }
    }
    else if (u.isLogistics || /공장/.test(u.text) || /운수|자동차|위험물/.test(u.text)) {
      var la = logArea.area;
      if (la == null) {
        var s2 = draftStop(2, '[입지·도면 확인]', '공장·창고·운수·자동차·위험물은 당해 용도 바닥면적 500㎡ 경계로 공지 기준이 갈립니다 — 면적을 확인해야 합니다.', ['해당 용도 바닥면적(500㎡ 경계)', '준공업지역 여부']);
        f.push(stopF('대지 안의 공지(서울 별표4)', s2, s2.reason));
        return buildRule(ctx, id, f, { inputs: inputs });
      }
      if (la >= 500) {
        if (u.isLogistics || /창고/.test(u.text)) { rows = { line: (z.keys[0] === 'jungong' ? '건축선 1.5m' : '건축선 3m'), edge: '인접대지경계선 행 없음(창고)' }; rowNote = '창고 500㎡ 이상(별표4)'; }
        else { rows = { line: '건축선 ' + (z.keys[0] === 'jungong' ? '1m' : '1.5m'), edge: '인접대지경계선 ' + (z.keys[0] === 'jungong' ? '1m' : '1.5m') }; rowNote = '공장·운수·자동차·위험물 500㎡ 이상(별표4)'; }
      } else { listed = false; rowNote = '500㎡ 미만 — 별표4 행 없음'; }
    }
    else { listed = false; rowNote = '별표4 미열거 용도(근린생활·오피스텔·업무·지식산업센터 등)'; }

    if (!listed) {
      f.push(mkF('대지 안의 공지(서울 별표4)', PASS, rowNote + ' → 서울 건축 조례 §30·별표4 공지 의무 미부과(포괄 바목 없음, P1-1 닫힘). 단, 법 §61 일조권·지구단위계획 한계선·민법 §242(0.5m)는 별도.', { row: rowNote }));
    } else {
      var s3 = draftStop(2, '[입지·도면 확인]', rowNote + ' 적용 대상 — 건축선 ' + rows.line + ' / ' + rows.edge + '. 배치도상 실제 이격 거리(건축선·인접대지경계선, 처마·발코니 돌출 포함)가 입력되지 않아 충족 여부를 판정할 수 없습니다.', ['배치도상 건축선·인접대지경계선으로부터 이격 거리(실측)', '측정 기준점(외벽 마감면·처마·발코니·지하층 돌출부)', '지구단위계획 한계선·20m 도로 2면 특례']);
      f.push(stopF('대지 안의 공지(서울 별표4)', s3, s3.reason, { row: rowNote, required: rows }));
    }
    if (z.flags.hasDistrictUnit) f.push(mkF('지구단위계획 한계선', PASS, '지구단위계획구역 — 지구단위계획 지침의 한계선(건축지정선) 별도 확인 필요'));
    return buildRule(ctx, id, f, { inputs: inputs, value: rowNote });
  }

  // ────────────────────────────────────────────────────────────── R-LAW-07
  function evalRule07(ctx) {
    var id = 'R-LAW-07', f = [], z = ctx.zone, u = ctx.use;
    var inputs = { height: ctx.height, heightLimit: ctx.heightLimit, floors: ctx.floors, zone: ctx.zoneRaw, baseDate: ctx.baseDate };
    var isResidentialZone = /주거지역/.test(ctx.zoneRaw) || z.keys.some(function (k) { return /il$|jeon$/.test(k); });
    // 기준일 일조 분기
    var newSun = ctx.afterEq('SUNLIGHT_2026_11_12');
    var sunRule = newSun ? '신규(2026-11-12 개편): 높이 10m 이하 1.5m / 10m 초과~17m 이하 5m / 17m 초과 높이의 1/2' : '종전(2026-11-12 전): 높이 9m 이하 1.5m / 9m 초과 높이의 1/2';
    f.push(mkF('일조 기준일 분기', PASS, '기준일 ' + ctx.baseDate + (newSun ? ' ≥ ' : ' < ') + '2026-11-12 → ' + sunRule));

    // 가로구역 최고높이 (직접 비교 가능한 경우)
    var heightFail = false;
    if (ctx.height != null && ctx.heightLimit != null) {
      if (ctx.height > ctx.heightLimit + TOL.height) f.push(mkF('가로구역 최고높이', FAIL, '계획 높이 ' + fmt(ctx.height) + 'm > 최고높이 ' + fmt(ctx.heightLimit) + 'm (초과 ' + fmt(ctx.height - ctx.heightLimit) + 'm)', { value: ctx.height, limit: ctx.heightLimit }));
      else f.push(mkF('가로구역 최고높이', PASS, '계획 높이 ' + fmt(ctx.height) + 'm ≤ 최고높이 ' + fmt(ctx.heightLimit) + 'm', { value: ctx.height, limit: ctx.heightLimit }));
    } else if (ctx.heightLimit != null && ctx.height == null) {
      f.push(stopF('가로구역 최고높이', draftStop(2, '[입지·도면 확인]', '가로구역 최고높이 ' + fmt(ctx.heightLimit) + 'm가 확인되지만 계획 건축물 높이가 입력되지 않아 비교할 수 없습니다.', ['건축물 높이(영 §119조①5)', '최고높이 고시 원문']), '계획 높이 미입력 — 최고높이 ' + fmt(ctx.heightLimit) + 'm'));
    } else {
      f.push(mkF('가로구역 최고높이', STOP, '가로구역 최고높이 고시값이 없어 비교하지 못했습니다 — 시장·구청장 지정·공고 가로구역 최고높이 확인 필요', { stop: draftStop(2, '[입지·도면 확인]', '가로구역 최고높이 고시 미확인', ['시장·구청장 가로구역 최고높이 고시', '지구단위계획 높이']) }));
    }

    // 일조
    var nonResidentialOnly = !u.isHousing && !isResidentialZone;
    if (nonResidentialOnly && ctx.heightLimit == null) {
      f.push(mkF('일조 제한', NA, '비주거·비주거지역(용도지역 "' + (z.keys[0] ? ZONES[z.keys[0]].label : ctx.zoneRaw) + '") — 정북 일조·채광창·인동거리 적용 대상 아님(지정·공고 가로구역은 별도 확인)'));
    } else {
      var tierTxt = '';
      if (ctx.height != null) {
        if (newSun) tierTxt = ctx.height <= 10 ? '높이 ' + fmt(ctx.height) + 'm ≤ 10m → 1.5m 이상' : (ctx.height <= 17 ? '높이 ' + fmt(ctx.height) + 'm (10~17m) → 5m 이상' : '높이 ' + fmt(ctx.height) + 'm > 17m → ' + fmt(ctx.height / 2) + 'm 이상');
        else tierTxt = ctx.height <= 9 ? '높이 ' + fmt(ctx.height) + 'm ≤ 9m → 1.5m 이상' : '높이 ' + fmt(ctx.height) + 'm > 9m → ' + fmt(ctx.height / 2) + 'm 이상';
      }
      var extra = u.isHousing ? '공동주택 채광창 2배(근린상업·준주거 4배)·인동 0.5배(또는 10m 이상 & 낮은 동 0.5배)' : '';
      var s7 = draftStop(2, '[입지·도면 확인]', '정북방향 인접대지경계선·방향·채광창·인동거리 실측이 없어 일조 충족 여부를 판정할 수 없습니다.' + (tierTxt ? ' 적용 기준: ' + tierTxt + '.' : '') + (extra ? ' ' + extra : ''), ['정북 인접대지 용도지역(전용·일반주거지역 여부)과 이격 거리', '채광창·주개구부 방향, 인동거리', '20m 도로 접면·지구단위계획 제외 여부']);
      f.push(stopF('일조 제한', s7, s7.reason));
    }
    if (!ctx.isSeoul) f.push(mkF('조례 분기', STOP, (ctx.region || '미상') + ' 지역 — 일조·가로구역 기준은 서울 조례 제33조·제35조 기준으로 정리되었습니다. 해당 시·도 조례 확인 필요', { stop: draftStop(2, '[지자체 조례 확인]', '일조·가로구역 조례(서울 외)', ['해당 시·도 건축 조례 일조·높이 제한']) }));
    return buildRule(ctx, id, f, { inputs: inputs, value: { height: ctx.height, heightLimit: ctx.heightLimit, sunlightRule: newSun ? '2026-11-12 개편' : '종전' } });
  }

  // ────────────────────────────────────────────────────────────── R-LAW-08
  function evalRule08(ctx) {
    var id = 'R-LAW-08', f = [], u = ctx.use, z = ctx.zone;
    var inputs = { site: ctx.site, gfa: ctx.gfa, land: ctx.land, landRate: ctx.landRate, landLawPct: ctx.landLawPct, pub: ctx.pub, pubRate: ctx.pubRate, pubLawPct: ctx.pubLawPct };
    if (ctx.regionConflict) {
      f.push(stopF('지역 분기', draftStop(5, '[스냅샷 불일치]', '주소↔파일명 지역 충돌로 조례 기준을 확정할 수 없습니다.', ['실제 사업지 주소']), '지역 충돌'));
      return buildRule(ctx, id, f, { inputs: inputs });
    }
    if (!ctx.isSeoul) {
      var s0 = draftStop(2, '[지자체 조례 확인]', (ctx.region || '미상') + ' 지역 — 서울 건축 조례의 조경 비율(5/10/15%)과 공개공지 10% 기준은 서울 기준입니다. 해당 시·도 조례(조경·공개공지 비율)를 확인해야 합니다.', ['해당 시·도 건축 조례 조경 비율', '공개공지 대상·비율', '조경계획면적·공개공지 계획면적']);
      f.push(stopF('지역 분기(서울 외)', s0, s0.reason));
      return buildRule(ctx, id, f, { inputs: inputs });
    }
    // 조경
    if (u.isParkingOnly) {
      f.push(mkF('대지 안의 조경', NA, '주차전용건축물 — 서울 건축 조례 §24④4 조경 면제 대상'));
    } else if (ctx.site != null && ctx.site < 200) {
      f.push(mkF('대지 안의 조경', NA, '대지 ' + fmt(ctx.site, 0) + '㎡ < 200㎡ — 조경 의무 없음(법 §42①)'));
    } else if (ctx.gfa == null) {
      f.push(stopF('대지 안의 조경', draftStop(2, '[입지·도면 확인]', '연면적이 없어 조경 비율 구간(1,000/2,000㎡)을 판정할 수 없습니다.', ['연면적 합계', '조경계획면적']), '연면적 미입력'));
    } else {
      var reqPct = ctx.gfa >= 2000 ? 15 : (ctx.gfa >= 1000 ? 10 : 5);
      var landRate = ctx.landRate;
      if (landRate == null && ctx.land != null && ctx.site) landRate = ctx.land / ctx.site * 100;
      if (landRate == null) {
        f.push(stopF('대지 안의 조경', draftStop(2, '[입지·도면 확인]', '조경면적·조경률이 입력되지 않아 비교할 수 없습니다(필요 ' + reqPct + '%).', ['조경계획면적', '옥상조경·필로티 산입 방법']), '조경면적 미입력'));
      } else if (landRate > 100 + TOL.pct && ctx.land != null && ctx.site) {
        var lrMsg0 = '조경면적 ' + fmt(ctx.land, 1) + '㎡ ÷ 대지면적 ' + fmt(ctx.site, 0) + '㎡ = ' + fmt(landRate) + '% > 100% — 조경면적이 대지면적보다 큼(셀 착오·다른 분모 사용 의심). 조경면적·대지면적 원본 셀 확인 필요.';
        f.push(stopF('대지 안의 조경', draftStop(5, '[스냅샷 불일치]', lrMsg0, ['조경계획면적 원본 셀', '대지면적 분모(동일 시트 셀)']), lrMsg0));
      } else if (ctx.siteDefsDiffer && ctx.land != null && ctx.useArea) {
        var lrUse = ctx.land / ctx.useArea * 100;
        var lrMsg = '조경의무 대상이나 대지면적 분모가 공부상 ' + fmt(ctx.site, 0) + '㎡ vs 실사용 ' + fmt(ctx.useArea, 0) + '㎡로 다릅니다 — 공부상 기준 조경률 ' + fmt(landRate) + '% / 실사용 기준 ' + fmt(lrUse) + '% (필요 ' + reqPct + '%). 적용 분모 확인 필요.';
        f.push(stopF('대지 안의 조경', draftStop(2, '[입지·도면 확인]', lrMsg, ['대지면적 분모(공부상 vs 기부채납 후)', '조경계획면적·옥상조경 산입']), lrMsg));
      } else if (landRate + TOL.pct < reqPct) {
        f.push(mkF('대지 안의 조경', FAIL, '조경률 ' + fmt(landRate) + '% < 연면적 ' + fmt(ctx.gfa, 0) + '㎡ 기준 필요 ' + reqPct + '% (부족 ' + fmt(reqPct - landRate) + '%p, 약 ' + fmt((reqPct - landRate) / 100 * ctx.site, 0) + '㎡)', { value: landRate, limit: reqPct }));
      } else {
        f.push(mkF('대지 안의 조경', PASS, '조경률 ' + fmt(landRate) + '% ≥ 연면적 ' + fmt(ctx.gfa, 0) + '㎡ 기준 ' + reqPct + '% (서울 조례 §24①)', { value: landRate, limit: reqPct }));
      }
      if (ctx.landLawPct != null && Math.abs(ctx.landLawPct - reqPct) > 0.1) f.push(mkF('조경 법정% 대조', PASS, '파일 기재 법정 조경률 ' + fmt(ctx.landLawPct) + '% vs 현행 서울 조례 기준 ' + reqPct + '% — 파일은 작성 당시 기준일 수 있음(R-EX-20)'));
    }
    // 공개공지
    var targetRe = /문화|집회|판매시설|업무시설|오피스텔|숙박시설|의료시설|운동시설|위락시설|종교시설|운수시설|장례식장/;
    var targetArea = useAreaSum(u, targetRe);
    var zoneOk = z.keys.some(function (k) { return k === 'junjugeo' || COMMERCIAL_ZONES[k] || k === 'jungong'; });
    var hasTargetUse = targetRe.test(u.text);
    if (!hasTargetUse) {
      f.push(mkF('공개공지', NA, '공개공지 의무 대상 용도(문화집회·판매·업무·숙박·의료·운동·위락·종교·운수·장례) 아님'));
    } else if (!zoneOk && !z.unknown) {
      f.push(mkF('공개공지', NA, '공개공지 대상 용도지역(일반·준주거·상업·준공업·지정공고) 아님 — ' + z.zones.map(function (x) { return x.label; }).join('+') + ' (영 §27의2①). 단, 자발적 설치 시 완화 준용'));
    } else if (targetArea.area == null) {
      f.push(stopF('공개공지', draftStop(2, '[입지·도면 확인]', '공개공지 의무 대상 용도가 있으나 해당 용도 바닥면적 합계(5,000㎡ 경계)를 계산할 수 없습니다.', ['해당 용도 바닥면적 합계(용도별 면적표)', '공개공지 계획면적·위치·폭']), '공개공지 대상 용도 바닥면적 미확인'));
    } else if (targetArea.area < 5000) {
      f.push(mkF('공개공지', NA, '대상 용도 바닥면적 합계 ' + fmt(targetArea.area, 0) + '㎡ < 5,000㎡ — 공개공지 설치 의무 대상 아님(영 §27의2①·서울 조례 §26①)'));
    } else {
      var pubRate = ctx.pubRate;
      if (pubRate == null && ctx.pub != null && ctx.site) pubRate = ctx.pub / ctx.site * 100;
      if (pubRate == null) {
        f.push(mkF('공개공지', FAIL, '대상 용도 바닥면적 ' + fmt(targetArea.area, 0) + '㎡ ≥ 5,000㎡ → 공개공지 의무 대상이나 공개공지 계획면적이 입력되지 않았습니다(대지 10% = ' + fmt(ctx.site * 0.1, 0) + '㎡ 필요)', { limit: 10 }));
      } else if (ctx.siteDefsDiffer) {
        var pubMsg = '공개공지 의무 대상(대상 용도 ' + fmt(targetArea.area, 0) + '㎡ ≥ 5,000㎡)이나 대지면적 분모가 공부상 ' + fmt(ctx.site, 0) + '㎡ vs 실사용 ' + fmt(ctx.useArea, 0) + '㎡로 다릅니다 — 10% 분모 확인 필요. [참고] 공개공지 ' + fmt(ctx.pub || 0, 0) + '㎡ = 공부상 ' + fmt(ctx.pub / ctx.site * 100) + '% / 실사용 ' + (ctx.useArea ? fmt(ctx.pub / ctx.useArea * 100) + '%' : '-');
        var pubStop = draftStop(2, '[입지·도면 확인]', pubMsg, ['대지면적 분모(공부상 vs 기부채납 후)', '공개공지 계획면적·지하철 출입구·필로티 1/2 산입', '최소 90㎡·최소폭 9m']);
        f.push(stopF('공개공지', pubStop, '공개공지 의무 대상 — 대지면적 분모(공부상 vs 실사용) 확인 필요'));
      } else if (pubRate + TOL.pct < 10) {
        f.push(mkF('공개공지', FAIL, '공개공지 ' + fmt(pubRate) + '% (' + fmt(ctx.pub || 0, 0) + '㎡) < 대지 10% (' + fmt(ctx.site * 0.1, 0) + '㎡) — 서울 조례 §26①2', { value: pubRate, limit: 10 }));
      } else {
        f.push(mkF('공개공지', PASS, '공개공지 ' + fmt(pubRate) + '% ≥ 대지 10% — 서울 조례 §26①2 (최소 1개소 90㎡·최소폭 9m·필로티 8m 별도 확인)', { value: pubRate, limit: 10 }));
      }
    }
    return buildRule(ctx, id, f, { inputs: inputs, value: { landRate: ctx.landRate, pubRate: ctx.pubRate } });
  }

  // ────────────────────────────────────────────────────────────── R-LAW-09
  function evalRule09(ctx) {
    var id = 'R-LAW-09', f = [], u = ctx.use;
    var inputs = { floors: ctx.floors, basements: ctx.basements, gfaUp: ctx.gfaUp, baseDate: ctx.baseDate, use: u.useCategory };
    var newFire = ctx.afterEq('FIRE_52_2028_08_12');
    f.push(mkF('법 §52⑤⑥ 기준일 분기', PASS, '기준일 ' + ctx.baseDate + (newFire ? ' ≥ ' : ' < ') + '2028-08-12 → ' + (newFire ? '지하층 주차장 내부 마감재·단열재 불연 + 노출 배관 마감 화재안전 기준 적용(시행 후 최초 허가·신고분)' : '법 §52⑤⑥ 미시행 — 현행 허가에서는 적용 없음(2028-08-12 시행 후 최초 허가·신고분부터)')));
    var comp = null;
    if (ctx.floors != null) {
      if (ctx.floors >= 11) comp = '11층 이상: 방화구획 200㎡ 이내(자동식 소화설비 600㎡), 불연마감 500㎡(1,500㎡)';
      else comp = '10층 이하: 방화구획 1,000㎡ 이내(자동식 소화설비 3,000㎡)';
    }
    var stairs = [];
    if (ctx.floors != null) {
      if (ctx.floors >= 5) stairs.push('5층 이상 → 피난계단(영 §35①)');
      if (ctx.floors >= 11) stairs.push((u.isHousing ? '16층 이상' : '11층 이상') + ' → 특별피난계단' + (u.isHousing && ctx.floors < 16 ? ' (공동주택 16층 이상 기준 — 현 ' + fmt(ctx.floors, 0) + '층)' : ''));
      if (u.isHousing && ctx.floors >= 4) stairs.push('아파트 4층 이상 → 대피공간 2㎡(공동 3㎡)+60분+ 방화문(영 §46④)');
      if (ctx.floors >= 50) stairs.push('50층 이상 → 초고층 피난안전구역(30개 층마다)');
      else if (ctx.floors >= 30) stairs.push('30~49층 → 준초고층 피난안전구역(층수 1/2 ± 5층)');
    }
    if (ctx.basements != null && ctx.basements >= 3) stairs.push('지하 3층 이하 → 특별피난계단(영 §35①)');
    var detail = '방화구획·피난계단·내화·마감재는 설계도면·성적서가 필요해 판정하지 않습니다.' + (comp ? ' 적용 기준: ' + comp + '.' : '') + (stairs.length ? ' 의무 후보: ' + stairs.join(' / ') + '.' : '') + ' 소방 동의 회신 기한 접수일부터 5일(특급 10일).';
    var st0 = draftStop(4, '[절차·실사 확인]', detail, ['층별 방화구획 면적·방화문/셔터 성능(피난방화규칙 §14)', '피난계단·특별피난계단·대피공간 도면(영 §34·§35·§46)', '내화구조·마감재 성적서 및 소방 동의(소방시설법 §6·시행규칙 §3)']);
    f.push(stopF('방화구획·피난·소방', st0, detail));
    if (ctx.floors == null) f.push(mkF('층수', STOP, '층수가 입력되지 않아 방화구획 기준(10층/11층)을 확정할 수 없습니다', { stop: draftStop(2, '[입지·도면 확인]', '층수 미입력', ['층별면적표·단면도']) }));
    return buildRule(ctx, id, f, { inputs: inputs });
  }

  // ────────────────────────────────────────────────────────────── R-LAW-10
  function evalRule10(ctx) {
    var id = 'R-LAW-10', f = [], pk = ctx.park || null, u = ctx.use;
    var law = pk ? num(pk.law) : null, plan = pk ? num(pk.plan) : null, disabled = pk ? num(pk.disabled) : null, ev = pk ? num(pk.ev) : null;
    var inputs = { law: law, plan: plan, disabled: disabled, ev: ev, use: u.useCategory, region: ctx.region || '미상' };
    var mechNew = ctx.afterEq('MECH_PARKING_2026_07_27');
    if (ctx.regionConflict || !ctx.isSeoul) {
      var msg = (ctx.regionConflict ? '주소↔파일명 지역 충돌' : (ctx.region || '미상') + ' 지역') + ' — 서울 주차장 조례 별표2·3이 아닌 해당 시·도 주차장 조례(공동주택 광역 85/70·시 95/75·군 110/85 등)를 확인해야 합니다.';
      if (law != null && plan != null) msg += ' [파일 자체 기준] 법정 ' + fmt(law, 1) + '대 vs 계획 ' + fmt(plan, 0) + '대' + (plan + TOL.count < law ? ' → 파일 기준으로도 ' + fmt(law - plan, 1) + '대 미달(참고)' : ' → 충족') + '.';
      var s0 = draftStop(2, '[지자체 조례 확인]', msg, ['해당 시·도 주차장 조례 별표(부설주차장 설치기준)', '자치구 인근 설치 거리·기계식 특례', '별표3 설치제한지역 해당 여부']);
      f.push(stopF('지역 분기(서울 외)', s0, msg, { values: { law: law, plan: plan, diff: law != null && plan != null ? r2(plan - law) : null } }));
      return buildRule(ctx, id, f, { inputs: inputs });
    }
    // 서울
    if (law == null || plan == null) {
      f.push(stopF('주차대수', draftStop(2, '[입지·도면 확인]', '법정 주차대수 또는 계획 주차대수가 입력되지 않아 비교할 수 없습니다.', ['법정 주차대수 산정표(용도·전용면적별)', '계획 주차대수(지상·지하·기계식)']), '주차 법정/계획 대수 미입력'));
    } else if (plan + TOL.count < law) {
      var ratio10 = plan / law * 100;
      f.push(mkF('주차대수 ≥ 법정', FAIL, '계획 ' + fmt(plan, 1) + '대 < 법정 ' + fmt(law, 1) + '대 (부족 ' + fmt(law - plan, 1) + '대, 충족률 ' + fmt(ratio10, 1) + '%) — 서울 주차장 조례 별표2', { value: plan, limit: law }));
      if (ratio10 >= 99.5) f.push(mkF('경계(허용오차 1대)', PASS, '차이 ' + fmt(law - plan, 1) + '대 ≤ 허용오차 1대 — 반올림·소수 처리 확인(경계)', { boundary: true }));
    } else if (plan > law + TOL.count) {
      f.push(mkF('주차대수 ≥ 법정', PASS, '계획 ' + fmt(plan, 1) + '대 ≥ 법정 ' + fmt(law, 1) + '대 (여유 ' + fmt(plan - law, 1) + '대, ' + fmt(plan / law * 100, 1) + '%)', { value: plan, limit: law }));
    } else {
      f.push(mkF('주차대수 ≥ 법정', PASS, '계획 ' + fmt(plan, 1) + '대 = 법정 ' + fmt(law, 1) + '대 (허용오차 1대 이내 — 딱 맞음/경계)', { value: plan, limit: law, boundary: true }));
    }
    if (disabled != null && law != null) {
      if (law < 10) f.push(mkF('장애인 주차', PASS, '법정 ' + fmt(law, 1) + '대 < 10대 — 장애인 전용 주차 설치 제외(서울 조례 §25①)', { value: disabled }));
      else {
        var reqD = Math.ceil(law * 0.03 - 1e-9);
        if (disabled + 0.001 < reqD) f.push(mkF('장애인 주차', FAIL, '장애인 주차 ' + fmt(disabled, 0) + '대 < ceil(법정 ' + fmt(law, 1) + '대 × 3%) = ' + fmt(reqD, 0) + '대 — 서울 주차장 조례 §25①', { value: disabled, limit: reqD }));
        else f.push(mkF('장애인 주차', PASS, '장애인 주차 ' + fmt(disabled, 0) + '대 ≥ ceil(법정 × 3%) = ' + fmt(reqD, 0) + '대', { value: disabled, limit: reqD }));
      }
    } else if (law != null && law >= 10) {
      f.push(mkF('장애인 주차', STOP, '장애인 주차 대수가 입력되지 않았습니다 — 법정 ' + fmt(law, 1) + '대 × 3% = ' + fmt(Math.ceil(law * 0.03 - 1e-9), 0) + '대 이상 필요(서울 조례 §25①). 확인 필요 포인트로 남깁니다.', { optional: true }));
    }
    if (ev != null && plan != null) {
      if (plan >= 50) {
        var reqEv = Math.round(plan * 0.05);
        if (ev + 0.001 < reqEv) f.push(mkF('전기차 충전 주차', FAIL, '전기차 주차 ' + fmt(ev, 0) + '대 < 반올림(총주차 ' + fmt(plan, 0) + ' × 5%) = ' + fmt(reqEv, 0) + '대 — 환경친화적 자동차법 시행령 §18조의5~7', { value: ev, limit: reqEv }));
        else f.push(mkF('전기차 충전 주차', PASS, '전기차 주차 ' + fmt(ev, 0) + '대 ≥ 반올림(총주차 ' + fmt(plan, 0) + ' × 5%) = ' + fmt(reqEv, 0) + '대', { value: ev, limit: reqEv }));
      } else f.push(mkF('전기차 충전 주차', NA, '총주차 ' + fmt(plan, 0) + '대 < 50대 — 전기차 충전시설 설치 의무 면제', { value: ev }));
    } else if (plan != null && plan >= 50) {
      f.push(mkF('전기차 충전 주차', STOP, '전기차 충전 주차 대수 미입력 — 총주차 50대 이상은 5% 반올림(약 ' + fmt(Math.round(plan * 0.05), 0) + '대) 이상(환경친화적 자동차법 시행령 §18조의5~7)', { optional: true }));
    }
    f.push(mkF('기계식 주차 규격 기준일', PASS, '기준일 ' + ctx.baseDate + (mechNew ? ' ≥ ' : ' < ') + '2026-07-27 → ' + (mechNew ? '개정 규격(중형 2,350kg·대형 2,650kg) 적용' : '종전 규격 적용')));
    // 설치제한지역·자치구 인근거리 → STOP 체크(보조)
    if (ctx.zone.keys.some(function (k) { return COMMERCIAL_ZONES[k] || k === 'junjugeo'; })) {
      f.push(mkF('설치제한지역(별표3)', STOP, '상업·준주거지역 — 도심 10대 권역·교통혼잡특별관리구역 500m 이내 설치제한지역(상한) 해당 여부와 비고10·11 예외를 확인해야 합니다(S-19).', { optional: true, stop: draftStop(4, '[절차·실사 확인]', '설치제한지역(별표3) 해당 여부·예외 확인', ['도심 권역·교통혼잡특별관리구역 경계', '별표3 최고한도·비고10·11']) }));
    }
    return buildRule(ctx, id, f, { inputs: inputs, value: { law: law, plan: plan } });
  }

  // ────────────────────────────────────────────────────────────── R-LAW-11
  function evalRule11(ctx) {
    var id = 'R-LAW-11', f = [], u = ctx.use;
    var units = u.housingUnits != null ? u.housingUnits : (u.isHousing ? ctx.units : null);
    var inputs = { housingUnits: units, unitsKind: ctx.unitsKind, amen: (ctx.amen || []).length, region: ctx.region || '미상', baseDate: ctx.baseDate };
    if (!u.isHousing) {
      f.push(mkF('주민공동시설·부대복리', NA, '공동주택이 아닌 용도(' + u.useCategory + ') — 주택건설기준 등에 관한 규정 §55조의2·§28 주민공동시설·관리사무소 의무 비대상(오탐 방지)')); 
      return buildRule(ctx, id, f, { inputs: inputs });
    }
    if (units == null) {
      f.push(stopF('세대수', draftStop(2, '[입지·도면 확인]', '공동주택이지만 세대수가 입력되지 않아 주민공동시설 총량을 계산할 수 없습니다.', ['세대수', '주민공동시설 계획면적']), '공동주택 세대수 미확인'));
      return buildRule(ctx, id, f, { inputs: inputs });
    }
    if (ctx.regionConflict || !ctx.isSeoul) {
      var amens = ctx.amen || [];
      var short = amens.filter(function (a) { return num(a.law) != null && num(a.plan) != null && num(a.plan) + TOL.area < num(a.law); }).map(function (a) { return a.name + ' ' + fmt(a.plan, 1) + '<' + fmt(a.law, 1); });
      var msg = (ctx.regionConflict ? '주소↔파일명 지역 충돌' : (ctx.region || '미상') + ' 지역') + ' — 서울 주택 조례 §8조의4(×1.25)·별표1이 아닌 해당 시·도 주택 조례를 확인해야 합니다.';
      if (short.length) msg += ' [파일 자체 기준] 미달 ' + short.join(' · ') + ' (참고).';
      var s0 = draftStop(2, '[지자체 조례 확인]', msg, ['해당 시·도 주택 조례 주민공동시설 별표1', '시설별 세부면적 기준(국토부 기준)', '세대수·시설별 계획면적']);
      f.push(stopF('지역 분기(서울 외)', s0, msg));
      return buildRule(ctx, id, f, { inputs: inputs });
    }
    // 서울 — 100세대 미만
    if (units < 100) {
      f.push(mkF('주민공동시설 총량', NA, '서울 조례 §8조의4·규정 §55조의2① — 100세대 미만 주민공동시설 총량 의무 없음(' + fmt(units, 0) + '세대)'));
      // 관리사무소 등 §28은 50세대 이상
      if (units >= 50) {
        var reqM = Math.min(100, 10 + (units - 50) * 0.05);
        f.push(mkF('관리사무소 등', PASS, '규정 §28: 50세대 이상 → 10+(N−50)×0.05 = ' + fmt(reqM, 2) + '㎡ 이상(최대 100㎡) — 계획 확인 필요'));
      }
      return buildRule(ctx, id, f, { inputs: inputs });
    }
    var reqTotal = units >= 1000 ? (500 + units * 2) * 1.25 : units * 2.5 * 1.25;
    var amens2 = ctx.amen || [];
    var groupRe = /주민공동시설|주민공동시설등|경로당|어린이집|작은도서관|주민운동시설|어린이놀이터|다함께돌봄/;
    var group = amens2.filter(function (a) { return groupRe.test(a.name || ''); });
    var totalRow = group.filter(function (a) { return /^주민공동시설(등)?$/.test(a.name || ''); });
    var indiv = group.filter(function (a) { return !/^주민공동시설(등)?$/.test(a.name || ''); });
    var indivSum = 0, indivN = 0;
    indiv.forEach(function (a) { if (num(a.plan) != null) { indivSum += num(a.plan); indivN++; } });
    var totalRowPlan = totalRow.reduce(function (s, a) { return s + (num(a.plan) || 0); }, 0);
    var allGroupPlanN = 0, allGroupPlanSum = 0;
    group.forEach(function (a) { if (num(a.plan) != null) { allGroupPlanSum += num(a.plan); allGroupPlanN++; } });
    var planTotal = allGroupPlanN > 0 ? allGroupPlanSum : null;
    if (planTotal == null) {
      f.push(stopF('주민공동시설 총량', draftStop(2, '[입지·도면 확인]', '서울 조례 §8조의4 총량 기준 ' + fmt(reqTotal, 2) + '㎡(' + fmt(units, 0) + '세대)가 필요하지만 주민공동시설 계획면적을 읽지 못했습니다.', ['주민공동시설 시설별 계획면적', '시설별 법정면적(서울 주택 조례 별표1)']), '주민공동시설 계획면적 미입력 — 총량 기준 ' + fmt(reqTotal, 2) + '㎡'));
    } else if (planTotal + TOL.area < reqTotal) {
      f.push(mkF('주민공동시설 총량', FAIL, '주민공동시설 계획 ' + fmt(planTotal, 2) + '㎡ < 서울 조례 §8조의4 기준 ' + fmt(reqTotal, 2) + '㎡ (' + fmt(units, 0) + '세대 — ' + (units >= 1000 ? '500+2/세대' : '2.5/세대') + ' × 1.25, 부족 ' + fmt(reqTotal - planTotal, 2) + '㎡)', { value: r2(planTotal), limit: r2(reqTotal) }));
    } else {
      f.push(mkF('주민공동시설 총량', PASS, '주민공동시설 계획 ' + fmt(planTotal, 2) + '㎡ ≥ 서울 조례 §8조의4 기준 ' + fmt(reqTotal, 2) + '㎡ (' + fmt(units, 0) + '세대, ' + (units >= 1000 ? '500+2/세대' : '2.5/세대') + ' × 1.25)', { value: r2(planTotal), limit: r2(reqTotal) }));
    }
    if (!amens2.length) {
      // 부대복리 표를 읽지 못한 경우 — 시설 누락으로 단정하지 않고 STOP 유지
      f.push(mkF('부대복리 표 미인식', STOP, '주민공동시설·부대복리 표를 읽지 못했습니다 — 시설별 계획면적·법정면적을 확인해야 합니다(표 미인식=미설치 아님)', { optional: true }));
      return buildRule(ctx, id, f, { inputs: inputs });
    }
    // 시설별 파일 법정 vs 계획
    var shortList = [];
    amens2.forEach(function (a) {
      var lw = num(a.law), pl = num(a.plan);
      if (lw != null && pl != null && !/^주민공동시설(등)?$/.test(a.name || '') && pl + TOL.area < lw) shortList.push(a.name + ' ' + fmt(pl, 1) + '<' + fmt(lw, 1));
    });
    if (shortList.length) f.push(mkF('부대복리 시설별 계획 ≥ 법정(파일 기준)', FAIL, '미달: ' + shortList.join(' · ') + ' — 파일의 법정면적은 작성 당시 기준일 수 있으니 현행 서울 주택 조례 별표1과 대조 필요', { value: shortList.length }));
    else if (amens2.length) f.push(mkF('부대복리 시설별 계획 ≥ 법정(파일 기준)', PASS, '시설별 법정·계획 비교 시 미달 없음(' + amens2.length + '개 시설 인식)'));
    // 필수시설 존재(규정 §55조의2③)
    var has = function (re) { return amens2.some(function (a) { return re.test(a.name || ''); }); };
    var reqFac = [];
    if (units >= 150) reqFac.push({ n: '경로당', re: /경로당/ }, { n: '어린이놀이터', re: /어린이놀이터|놀이터/ });
    if (units >= 300) reqFac.push({ n: '어린이집', re: /어린이집/ });
    if (units >= 500) {
      reqFac.push({ n: '주민운동시설', re: /주민운동/ }, { n: '작은도서관', re: /도서관/ });
      if (ctx.afterEq('CARE_CENTER_2026_11_07')) reqFac.push({ n: '다함께돌봄센터', re: /다함께돌봄/ });
    }
    if (reqFac.length) {
      var missing = reqFac.filter(function (x) { return !has(x.re); }).map(function (x) { return x.n; });
      // 다함께돌봄은 2026-11-07 시행 기준(기준일 분기)
      if (missing.indexOf('다함께돌봄센터') >= 0 && ctx.before('CARE_CENTER_2026_11_07')) missing = missing.filter(function (x) { return x !== '다함께돌봄센터'; });
      if (missing.length) f.push(mkF('필수 주민공동시설', FAIL, fmt(units, 0) + '세대 필수시설 누락(표에서 미발견): ' + missing.join(', ') + ' — 규정 §55조의2③', { value: missing }));
      else f.push(mkF('필수 주민공동시설', PASS, fmt(units, 0) + '세대 필수시설(' + reqFac.map(function (x) { return x.n; }).join('·') + ') 표에서 확인'));
    }
    // 다함께돌봄 66㎡ (500세대↑, 2026 개정)
    if (units >= 500) {
      var care = amens2.filter(function (a) { return /다함께돌봄/.test(a.name || ''); })[0];
      if (ctx.afterEq('CARE_CENTER_2026_11_07')) {
        if (!care) f.push(mkF('다함께돌봄센터 66㎡', FAIL, '500세대 이상 — 다함께돌봄센터(66㎡ 이상)가 표에 없습니다(아동복지법 시행규칙 별표1의2·2026 개정 신설 기준 — 파일 작성 당시 기준과 다를 수 있음)', { limit: 66 }));
        else if (num(care.plan) != null && num(care.plan) < 66) f.push(mkF('다함께돌봄센터 66㎡', FAIL, '다함께돌봄 ' + fmt(care.plan, 1) + '㎡ < 66㎡', { value: num(care.plan), limit: 66 }));
        else f.push(mkF('다함께돌봄센터 66㎡', PASS, '다함께돌봄센터 ' + (care ? fmt(care.plan, 1) + '㎡' : '확인') + ' ≥ 66㎡'));
      } else f.push(mkF('다함께돌봄센터 66㎡', PASS, '기준일 ' + ctx.baseDate + ' < 2026-11-07 — 2026 개정(다함께돌봄센터 66㎡) 시행 전 기준'));
    }
    // 관리사무소 등(§28)
    if (units >= 50) {
      var reqM2 = Math.min(100, 10 + (units - 50) * 0.05);
      var mgmt = amens2.filter(function (a) { return /관리사무소/.test(a.name || ''); })[0];
      if (mgmt && num(mgmt.plan) != null) {
        if (num(mgmt.plan) + TOL.area < reqM2) f.push(mkF('관리사무소 등(§28)', FAIL, '관리사무소 ' + fmt(mgmt.plan, 1) + '㎡ < 10+(N−50)×0.05 = ' + fmt(reqM2, 2) + '㎡ (관리사무소+휴게시설 합계 기준)', { value: num(mgmt.plan), limit: r2(reqM2) }));
        else f.push(mkF('관리사무소 등(§28)', PASS, '관리사무소 ' + fmt(mgmt.plan, 1) + '㎡ ≥ 기준 ' + fmt(reqM2, 2) + '㎡', { value: num(mgmt.plan), limit: r2(reqM2) }));
      } else {
        f.push(mkF('관리사무소 등(§28)', STOP, '관리사무소 계획면적 미입력 — 50세대 이상 기준 10+(N−50)×0.05 = ' + fmt(reqM2, 2) + '㎡ 이상(최대 100㎡)', { optional: true }));
      }
    }
    return buildRule(ctx, id, f, { inputs: inputs, value: { units: units, requiredTotal: r2(reqTotal), planTotal: planTotal != null ? r2(planTotal) : null } });
  }

  // ────────────────────────────────────────────────────────────── R-LAW-12
  function evalRule12(ctx) {
    var id = 'R-LAW-12', f = [], u = ctx.use, z = ctx.zone;
    var inputs = { gfa: ctx.gfa, floors: ctx.floors, units: u.housingUnits != null ? u.housingUnits : ctx.units, officetelUnits: u.officetelUnits, region: ctx.region || '미상', track: ctx.track.key };
    if (ctx.regionConflict || !ctx.isSeoul) {
      var msg = (ctx.regionConflict ? '주소↔파일명 지역 충돌' : (ctx.region || '미상') + ' 지역') + ' — 서울 건축 조례 §7① 심의 문턱(시: 10만㎡ 이상 또는 21층 이상, 구: 분양목적 3,000㎡·공동주택 30(50)세대·오피스텔 50실)은 서울 기준입니다. 해당 시·도·시·군·구 건축위원회 심의 조례를 확인해야 합니다.';
      var s0 = draftStop(2, '[지자체 조례 확인]', msg, ['해당 시·도 건축 조례 건축위원회 심의 대상', '구·군 운영기준·경관지구 지정']);
      f.push(stopF('지역 분기(서울 외)', s0, msg));
      return buildRule(ctx, id, f, { inputs: inputs });
    }
    if (ctx.gfa == null && ctx.floors == null) {
      f.push(stopF('심의 문턱 입력', draftStop(2, '[입지·도면 확인]', '연면적·층수가 모두 없어 건축위원회 심의 문턱을 판정할 수 없습니다.', ['연면적 합계', '지상 층수']), '연면적·층수 미입력'));
      return buildRule(ctx, id, f, { inputs: inputs });
    }
    var simGfa = ctx.gfa != null && ctx.gfa >= 100000, simFloor = ctx.floors != null && ctx.floors >= 21;
    var uH = u.housingUnits != null ? u.housingUnits : (u.isHousing ? ctx.units : null);
    var oH = u.officetelUnits;
    var gfa3k = ctx.gfa != null && ctx.gfa >= 3000;
    var guHouse = uH != null && uH >= 30, guOffi = oH != null && oH >= 50;
    var verdict = '비대상';
    if (simGfa || simFloor) verdict = '시 위원회 심의 대상';
    else if (gfa3k || guHouse || guOffi) verdict = '구 위원회 심의 대상';
    var nearSimGfa = simGfa && ctx.gfa <= 120000, nearSimFloor = simFloor && ctx.floors <= 24;
    var nearGuGfa = !simGfa && !simFloor && gfa3k && ctx.gfa <= 4000;
    var nearGuHouse = !simGfa && !simFloor && guHouse && uH <= 39;
    var nearGuOffi = !simGfa && !simFloor && guOffi && oH <= 59;
    var nearThreshold = nearSimGfa || nearSimFloor || nearGuGfa || nearGuHouse || nearGuOffi;
    var basisBits = [];
    if (simGfa) basisBits.push('연면적 ' + fmt(ctx.gfa, 0) + '㎡ ≥ 10만㎡');
    if (simFloor) basisBits.push('지상 ' + fmt(ctx.floors, 0) + '층 ≥ 21층');
    if (!simGfa && !simFloor) {
      if (gfa3k) basisBits.push('연면적 ' + fmt(ctx.gfa, 0) + '㎡ ≥ 3,000㎡');
      if (guHouse) basisBits.push('공동주택 ' + fmt(uH, 0) + '세대 ≥ 30세대');
      if (guOffi) basisBits.push('오피스텔 ' + fmt(oH, 0) + '실 ≥ 50실');
    }
    var msg = '서울 건축 조례 §7① — ' + verdict + (basisBits.length ? ' (' + basisBits.join(' · ') + ')' : ' (분양목적·다중이용·경관지구 문턱 미달)') + '. 분양목적·다중이용·경관지구 해당을 전제로 한 1차 분기 — 구청 운영기준 확인 필요.';
    f.push(mkF('건축위원회 심의 대상', PASS, msg, { value: verdict, boundary: nearThreshold }));
    if (uH != null && uH >= 30 && uH < 50) f.push(mkF('공동주택 30/50세대 경계', PASS, '공동주택 ' + fmt(uH, 0) + '세대 — 30세대 이상 구 심의 대상(주택법 시행령 §27①2가목 50세대 특례 해당 시 50세대 기준)', { boundary: true }));
    // 다중이용 16층↑
    if (ctx.floors != null && ctx.floors >= 16) f.push(mkF('다중이용 16층 이상', PASS, '지상 ' + fmt(ctx.floors, 0) + '층 — 다중이용건축물·분양목적 등 해당 시 구조안전·경관·성능위주 등 별도 심의 가능'));
    // 경관지구
    if (z.flags.hasLandscape) {
      var land4 = (ctx.floors != null && ctx.floors >= 4) || (ctx.height != null && ctx.height >= 16);
      f.push(mkF('경관지구 심의', PASS, (land4 ? '경관지구·경관관리구역(미관지구 포함) 내 4층/16m 이상 — 경관심의 대상 여부 확인 필요' : '경관지구·경관관리구역 표기 있음 — 4층/16m 미만') + ' (경관법 §28·서울 경관조례)'));
    }
    // 통합심의
    var tr = ctx.track.key;
    if (tr === 'housing_act') f.push(mkF('통합심의', PASS, '주택법 §18① 사업계획승인 — 건축심의·도시계획·교통영향·경관·교육환경·재해영향 등 통합심의 대상(승인권자 필요 인정 또는 신청 시)'));
    else if (tr === 'redev') f.push(mkF('통합심의', PASS, '도정법 §50조의2① — 건축위·경관·교육환경·도시계획·교통·소방·재해·환경 중 둘 이상이면 통합심의 의무'));
    else f.push(mkF('통합심의', PASS, '통합심의 없음(개별 심의 — 건축위·경관·교육환경·교통·재해·환경 개별 절차)'));
    return buildRule(ctx, id, f, { inputs: inputs, value: verdict });
  }

  // ────────────────────────────────────────────────────────────── 교통영향평가 대상 판정 (원문 대조)
  // 도시교통정비 촉진법 시행령 [별표 1] <개정 2024.2.6.> 교통영향평가 대상사업의 범위 및 제출·심의 시기 — 건축물 단일용도, 도시교통정비지역 기준
  // 서울특별시 교통영향평가에 관한 조례 [별표 1] <신설 2019.1.3., 개정 2024.3.26.> 교통영향평가 대상사업의 범위(제3조 관련) — 서울특별시조례 제9155호
  // 각 항목 [lo, hi]: 조문상 용도 분류가 둘 이상 문턱으로 갈리는 경우(지식산업센터 공장↔업무시설, 판매시설 세부용도, 위락·관광휴게)
  var TRAFFIC_USE = [
    { key: 'apartment',  label: '공동주택(아파트)', re: /공동주택|아파트|임대주택/, seoul: [50000, 50000], natl: [60000, 60000] },
    { key: 'neigh1',     label: '제1종 근린생활시설', re: /제1종근린/, seoul: [8000, 13000], natl: [12000, 25000] },
    { key: 'neigh2',     label: '제2종 근린생활시설', re: /제2종근린/, seoul: [8000, 8000], natl: [15000, 15000] },
    { key: 'neigh',      label: '근린생활시설', re: /근린생활/, seoul: [8000, 8000], natl: [12000, 12000] },
    { key: 'religion',   label: '종교시설', re: /종교시설|종교집회/, seoul: [12000, 12000], natl: [15000, 15000] },
    { key: 'wedding',    label: '예식장', re: /예식장/, seoul: [1500, 1500], natl: [3000, 3000] },
    { key: 'culture',    label: '문화 및 집회시설', re: /문화및집회|공연장|집회장|전시장|관람장|영화관|박물관|미술관/, seoul: [8000, 8000], natl: [15000, 15000] },
    { key: 'zoo',        label: '동·식물원', re: /동[·ㆍ]?식물원/, seoul: [17000, 17000], natl: [20000, 20000] },
    { key: 'retail',     label: '판매시설', re: /판매시설|상점|도매시장|소매시장|백화점|쇼핑센터|할인점/, seoul: [3000, 7000], natl: [6000, 11000] },
    { key: 'transport',  label: '운수시설', re: /운수시설|여객자동차터미널|공항시설|항만시설|철도시설/, seoul: [6000, 6000], natl: [11000, 11000] },
    { key: 'medical',    label: '의료시설(병원)', re: /의료시설|병원|의원|한의원/, seoul: [13000, 13000], natl: [25000, 25000] },
    { key: 'edu_univ',   label: '교육연구시설(대학)', re: /^대학|대학교/, seoul: [80000, 80000], natl: [100000, 100000] },
    { key: 'edu',        label: '교육연구시설', re: /교육연구|교육원|연구소|도서관|학원|학교/, seoul: [28000, 28000], natl: [37000, 37000] },
    { key: 'sports',     label: '운동시설', re: /운동시설|체육관|운동장/, seoul: [8000, 8000], natl: [10000, 10000] },
    { key: 'business_pub', label: '업무시설(공공업무시설)', re: /공공업무/, seoul: [6000, 6000], natl: [7000, 7000] },
    { key: 'business',   label: '업무시설(일반업무·오피스텔)', re: /업무시설|오피스텔|사무소/, seoul: [20000, 20000], natl: [25000, 25000] },
    { key: 'lodging',    label: '숙박시설', re: /숙박시설|생활형숙박|호텔|여관|리조트/, seoul: [20000, 20000], natl: [40000, 40000] },
    { key: 'amusement',  label: '위락시설', re: /위락시설|주점|단란주점|유원시설|무도장/, seoul: [4000, 7000], natl: [6000, 11000] },
    { key: 'factory',    label: '공장', re: /공장/, seoul: [56000, 56000], natl: [75000, 75000] },
    { key: 'warehouse',  label: '창고시설', re: /창고시설|창고|물류|집배송/, seoul: [35000, 35000], natl: [55000, 55000] },
    { key: 'auto',       label: '자동차 관련 시설(주차장·검사·정비)', re: /자동차|주차장|주차전용|정비|검사|매매장/, seoul: [10000, 18000], natl: [13000, 25000] },
    { key: 'broadcast',  label: '방송통신시설', re: /방송통신|방송국|전신전화|통신용/, seoul: [27000, 27000], natl: [43000, 43000] },
    { key: 'cemetery',   label: '묘지 관련 시설', re: /묘지|화장시설|봉안/, seoul: [6000, 6000], natl: [12000, 12000] },
    { key: 'tourism',    label: '관광휴게시설', re: /관광휴게/, seoul: [5000, 15000], natl: [10000, 30000] },
    { key: 'funeral',    label: '장례시설', re: /장례/, seoul: [3000, 3000], natl: [6000, 6000] }
  ];

  function trafficCls(name) {
    var s = String(name == null ? '' : name).replace(/\s+/g, '');
    if (!s) return null;
    if (/지식산업센터|지산/.test(s)) {
      if (/업무형/.test(s)) return { key: 'business', label: '지식산업센터(업무형→일반업무시설)', seoul: [20000, 20000], natl: [25000, 25000] };
      if (/제조형/.test(s)) return { key: 'factory', label: '지식산업센터(제조형→공장)', seoul: [56000, 56000], natl: [75000, 75000] };
      return { key: 'knowledge', label: '지식산업센터(공장/업무시설 분류 미확정)', seoul: [20000, 56000], natl: [25000, 75000] };
    }
    if (/도시형생활주택|연립|다세대|기숙사|사회복지|부대복리|주민공동시설|경로당|어린이집|관리사무소|노유자|수련시설/.test(s)) return null;
    for (var i = 0; i < TRAFFIC_USE.length; i++) {
      if (TRAFFIC_USE[i].re.test(s)) return { key: TRAFFIC_USE[i].key, label: TRAFFIC_USE[i].label, seoul: TRAFFIC_USE[i].seoul, natl: TRAFFIC_USE[i].natl };
    }
    return null;
  }

  function trafficClassesFromText(u) {
    var list = [];
    var rawAll = String(u.rawUse || '') + ' ' + String(u.text || '');
    var nonAptHouse = /연립|다세대|도시형생활/.test(rawAll) && !/아파트/.test(rawAll);
    function add(c) { if (!c) return; if (c.key === 'apartment' && nonAptHouse) return; if (!list.some(function (x) { return x.key === c.key; })) list.push(c); }
    var raw = String(u.rawUse || '');
    raw.split(/[,，\/·ㆍ+()]/).forEach(function (p) { add(trafficCls(p)); });
    if (!list.length && u.text) {
      var txt = String(u.text);
      ['아파트', '오피스텔', '지식산업센터', '숙박시설', '창고시설', '근린생활시설', '판매시설', '업무시설', '주차전용건축물', '공장'].forEach(function (kw) { if (txt.indexOf(kw) >= 0) add(trafficCls(kw)); });
    }
    if (u.isHousing && !u.isRowHouse && !u.isMultiHouse && !u.isUrbanHousing) add(trafficCls('아파트'));
    if (u.isOfficetel) add(trafficCls('오피스텔'));
    if (u.isKnowledge) add(trafficCls('지식산업센터'));
    if (u.isLodging) add(trafficCls('숙박시설'));
    if (u.isLogistics) add(trafficCls('창고시설'));
    if (u.isNeighborhood) add(trafficCls('근린생활시설'));
    if (u.isSales) add(trafficCls('판매시설'));
    if (u.isBusiness) add(trafficCls('업무시설'));
    if (u.isParkingOnly) add(trafficCls('주차장'));
    return list;
  }

  function trafficGather(ctx) {
    var u = ctx.use, rows = [], src = null;
    if (u.areaByUse && u.areaByUse.length) {
      u.areaByUse.forEach(function (a) { var ar = num(a && a.area); if (ar != null && ar > 0) rows.push({ name: (a && a.name) || '', area: ar }); });
      src = '용도별 면적표';
    } else if (u.uses && u.uses.length) {
      u.uses.forEach(function (x) { var ar = num(x && x.supply); if (ar == null) ar = num(x && x.exc); if (ar != null && ar > 0) rows.push({ name: (x && x.name) || '', area: ar }); });
      src = '분양면적표(공급면적)';
    }
    var agg = {}, order = [], excluded = [], mappedArea = 0, totalArea = 0;
    rows.forEach(function (r) {
      var c = trafficCls(r.name);
      totalArea += r.area;
      if (!c) { excluded.push(r.name + ' ' + fmt(r.area, 0) + '㎡'); return; }
      mappedArea += r.area;
      if (!agg[c.key]) { agg[c.key] = { key: c.key, label: c.label, seoul: c.seoul, natl: c.natl, area: 0, names: [] }; order.push(c.key); }
      agg[c.key].area += r.area;
      agg[c.key].names.push(r.name);
    });
    return { list: order.map(function (k) { return agg[k]; }), src: src, hasRows: rows.length > 0, totalArea: r2(totalArea), mappedArea: r2(mappedArea), excluded: excluded };
  }

  function trafficJudge(ctx, seoulMode) {
    var u = ctx.use, tr = ctx.track.key, parts = [];
    var dev = null;
    if (tr === 'urbdev') dev = { label: '도시개발사업(부지면적)', seoul: 50000, natl: 100000 };
    else if (tr === 'redev' || tr === 'redev_special') dev = { label: '정비사업(부지면적)', seoul: 25000, natl: 50000 };
    else if (tr === 'public_housing') dev = { label: '공공주택지구조성사업(부지면적)', seoul: 50000, natl: 100000 };
    if (dev) {
      var sa = ctx.site != null ? ctx.site : ctx.useArea;
      var dth = seoulMode ? dev.seoul : dev.natl;
      if (sa != null) {
        var dv = sa >= dth ? '대상' : '비대상';
        parts.push({ scope: '개발사업', label: dev.label, verdict: dv, value: r2(sa), threshold: dth, near: dv === '비대상' && sa >= dth * 0.9,
          text: dev.label + ' ' + fmt(sa, 0) + '㎡ ' + (dv === '대상' ? '≥ ' : '< ') + fmt(dth, 0) + '㎡ → ' + dv });
      } else {
        parts.push({ scope: '개발사업', label: dev.label, verdict: '확인필요', text: dev.label + ' — 부지면적 미입력 → 확인필요' });
      }
    }
    var g = trafficGather(ctx), gfa = ctx.gfa, srcSuffix = g.src ? ' [' + g.src + ']' : '';
    if (g.list.length) {
      if (g.list.length === 1) {
        var c0 = g.list[0], rr = seoulMode ? c0.seoul : c0.natl, area0 = c0.area;
        var v1 = area0 >= rr[1] ? '대상' : (area0 < rr[0] ? '비대상' : '확인필요');
        parts.push({ scope: '건축물', label: c0.label, verdict: v1, value: r2(area0), threshold: rr[1], thresholdMin: rr[0],
          near: (v1 === '비대상' && area0 >= rr[0] * 0.9) || (v1 === '대상' && area0 <= rr[1] * 1.1),
          text: c0.label + ' ' + fmt(area0, 0) + '㎡ ' + (v1 === '대상' ? '≥ ' : (v1 === '비대상' ? '< ' : '… ')) + (rr[0] === rr[1] ? fmt(rr[1], 0) : fmt(rr[0], 0) + '~' + fmt(rr[1], 0)) + '㎡ → ' + v1 + srcSuffix });
      } else {
        var swaLo = 0, swaHi = 0;
        g.list.forEach(function (x) { var rxx = seoulMode ? x.seoul : x.natl; swaLo += x.area / rxx[0] * 10000; swaHi += x.area / rxx[1] * 10000; });
        var v2 = swaHi >= 10000 ? '대상' : (swaLo < 10000 ? '비대상' : '확인필요');
        var comps = g.list.map(function (x) { return x.label + ' ' + fmt(x.area, 0) + '㎡'; }).join(' + ');
        parts.push({ scope: '건축물', label: '복합용도', verdict: v2, value: r2(swaHi), swaLo: r2(swaLo), swaHi: r2(swaHi), threshold: 10000, swa: true,
          near: (v2 === '비대상' && swaLo >= 9000) || (v2 === '대상' && swaHi <= 11000),
          text: '복합용도 Swa ' + (Math.abs(swaHi - swaLo) < 1 ? fmt(swaHi, 0) : fmt(swaHi, 0) + '~' + fmt(swaLo, 0)) + (v2 === '대상' ? ' ≥ 10,000' : (v2 === '비대상' ? ' < 10,000' : ' — 10,000 경계(확정 불가)')) + ' (' + comps + ') → ' + v2 + srcSuffix });
      }
    } else {
      var classes = trafficClassesFromText(u);
      if (gfa == null) parts.push({ scope: '건축물', label: '연면적 미입력', verdict: '확인필요', text: '연면적 미입력 → 확인필요' });
      else if (!classes.length && (u.isRowHouse || u.isMultiHouse || u.isUrbanHousing)) parts.push({ scope: '건축물', label: '공동주택(아파트 외)', verdict: '비대상', value: r2(gfa), text: '공동주택(연립·다세대·도시형생활주택) — 별표1 공동주택은 「아파트」만 규정(미열거) → 비대상 (서울 조례 §3②도 주택 제외)' });
      else if (!classes.length) parts.push({ scope: '건축물', label: '용도 미확인', verdict: '확인필요', text: '용도 미확인(' + (u.useCategory || '기타') + ') → 확인필요' });
      else if (classes.length === 1) {
        var c1 = classes[0], r1 = seoulMode ? c1.seoul : c1.natl;
        var v3 = gfa >= r1[1] ? '대상' : (gfa < r1[0] ? '비대상' : '확인필요');
        parts.push({ scope: '건축물', label: c1.label, verdict: v3, value: r2(gfa), threshold: r1[1], thresholdMin: r1[0],
          near: (v3 === '비대상' && gfa >= r1[0] * 0.9) || (v3 === '대상' && gfa <= r1[1] * 1.1),
          text: c1.label + ' ' + fmt(gfa, 0) + '㎡(총연면적) ' + (v3 === '대상' ? '≥ ' : (v3 === '비대상' ? '< ' : '… ')) + (r1[0] === r1[1] ? fmt(r1[1], 0) : fmt(r1[0], 0) + '~' + fmt(r1[1], 0)) + '㎡ → ' + v3 + ' [용도별 면적표 미기재 — 총연면적 기준]' });
      } else {
        var loMin = Infinity, hiMax = 0;
        classes.forEach(function (c) { var rx = seoulMode ? c.seoul : c.natl; if (rx[0] < loMin) loMin = rx[0]; if (rx[1] > hiMax) hiMax = rx[1]; });
        var v4 = gfa >= hiMax ? '대상' : (gfa < loMin ? '비대상' : '확인필요');
        parts.push({ scope: '건축물', label: '복합용도(' + classes.map(function (c) { return c.label.split('(')[0]; }).join(' + ') + ')', verdict: v4, value: r2(gfa), threshold: hiMax, thresholdMin: loMin, swa: true,
          near: (v4 === '비대상' && gfa >= loMin * 0.9),
          text: '복합용도(' + classes.map(function (c) { return c.label.split('(')[0]; }).join(' + ') + ') 총연면적 ' + fmt(gfa, 0) + '㎡ — 용도별 면적표 미기재, 문턱 ' + fmt(loMin, 0) + '~' + fmt(hiMax, 0) + '㎡ → ' + v4 });
      }
    }
    var verdict = '비대상';
    if (parts.some(function (p) { return p.verdict === '대상'; })) verdict = '대상';
    else if (parts.some(function (p) { return p.verdict === '확인필요'; })) verdict = '확인필요';
    // 용도 표기(rawUse)에 있으나 면적표에서 확인되지 않는 용도가 있고, 그 면적이 결과를 뒤집을 수 있는 경우 → 확인필요
    if (verdict === '비대상' && g.list.length && gfa != null) {
      var rawClasses = [];
      var rawStr = String(u.rawUse || '');
      var rawAll = rawStr + ' ' + String(u.text || '');
      var nonAptRaw = /연립|다세대|도시형생활/.test(rawAll) && !/아파트/.test(rawAll);
      rawStr.split(/[,，\/·ㆍ+()]/).forEach(function (p) { var cx = trafficCls(p); if (!cx) return; if (cx.key === 'apartment' && nonAptRaw) return; if (!rawClasses.some(function (x) { return x.key === cx.key; })) rawClasses.push(cx); });
      var missingRaw = rawClasses.filter(function (c) {
        return !g.list.some(function (x) {
          if (x.key === c.key) return true;
          if (c.key === 'knowledge' && (x.key === 'business' || x.key === 'factory')) return true;
          if (x.key === 'knowledge' && (c.key === 'business' || c.key === 'factory')) return true;
          return false;
        });
      });
      if (missingRaw.length) {
        var extra = Math.max(0, gfa - g.mappedArea);
        var minMissingLo = Infinity;
        missingRaw.forEach(function (c) { var rx = seoulMode ? c.seoul : c.natl; if (rx[0] < minMissingLo) minMissingLo = rx[0]; });
        var baseSwaLo = 0;
        g.list.forEach(function (x) { var rxx = seoulMode ? x.seoul : x.natl; baseSwaLo += x.area / rxx[0] * 10000; });
        if (baseSwaLo + extra / minMissingLo * 10000 >= 10000) {
          parts.push({ scope: '건축물', label: '용도 표기 용도의 면적 미확인', verdict: '확인필요', text: '용도 표기에는 ' + missingRaw.map(function (c) { return c.label.split('(')[0]; }).join('·') + '이 있으나 면적표에서 확인되지 않음(잔여 연면적 ' + fmt(extra, 0) + '㎡) → 확인필요' });
          verdict = '확인필요';
        }
      }
    }
    return { verdict: verdict, parts: parts, gather: g };
  }

  function trafficSummaryText(res) {
    return (res.parts || []).map(function (p) { return p.text; }).join(' · ');
  }

  function trafficValueOf(res) {
    if (!res) return null;
    var p0 = (res.parts || []).filter(function (p) { return p.verdict === '대상'; })[0] || (res.parts || [])[0] || null;
    return { verdict: res.verdict, parts: (res.parts || []).map(function (p) { return { scope: p.scope, label: p.label, verdict: p.verdict, value: p.value != null ? p.value : null, threshold: p.threshold != null ? p.threshold : null, swaHi: p.swaHi != null ? p.swaHi : null, swaLo: p.swaLo != null ? p.swaLo : null, text: p.text }; }), highlighted: p0 ? { value: p0.value, threshold: p0.threshold } : null };
  }

  function trafficFindings(ctx) {
    var out = [];
    if (ctx.regionConflict) {
      var nc = trafficJudge(ctx, false);
      var msgC = '주소("' + ctx.addr + '")의 지역(' + ctx.regionFromAddr + ')과 파일명(' + ctx.file + ')의 지역(' + ctx.regionFromFile + ')이 달라 서울 조례 별표1·시행령 별표1 적용을 확정할 수 없습니다. [시행령 별표1 도시교통정비지역 기준 잠정] ' + trafficSummaryText(nc) + '. 서울 조례 적용 시 문턱이 더 낮습니다(아파트 50,000·일반업무 20,000·숙박 20,000㎡).';
      out.push(stopF('교통영향평가', draftStop(5, '[스냅샷 불일치]', msgC, ['사업지 실제 소재지(주소) 확인', '파일명·시트 사업명의 복사 잔재 여부(R-EX-16)', '확정 후 해당 시·도 교통영향평가 조례 별표 적용']), msgC));
      return { findings: out, value: { verdict: '확인필요', regionConflict: true, national: trafficValueOf(nc) } };
    }
    if (!ctx.isSeoul) {
      var nat = trafficJudge(ctx, false);
      var msgN = (ctx.region || '미상') + ' 지역 — 교통영향평가는 도시교통정비 촉진법 시행령 별표1(도시교통정비지역 기준)과 해당 시·도 조례(시행령 별표1 규모의 50% 이상 범위에서 달리 정할 수 있음, 영 §13조의2⑦) 별표를 확인해야 합니다. [시행령 별표1 잠정] ' + trafficSummaryText(nat) + '.';
      out.push(stopF('교통영향평가', draftStop(2, '[지자체 조례 확인]', msgN, ['해당 시·도 교통영향평가 조례 별표1 용도별 문턱', '도시교통정비지역·교통권역 지정 고시', '교통영향평가서 제출·심의 시기(인허가 신청 전, 별표1 비고4)']), msgN));
      return { findings: out, value: { verdict: '확인필요(서울 외)', national: trafficValueOf(nat) } };
    }
    var res = trafficJudge(ctx, true), detail = trafficSummaryText(res);
    if (res.verdict === '대상') {
      var big = (ctx.gfa != null && ctx.gfa >= 100000) || (ctx.floors != null && ctx.floors >= 21);
      var salesOrTransport = res.parts.some(function (p) { return p.scope === '건축물' && /판매시설|운수시설/.test(p.label || ''); });
      var mwy = (big ? ' 교통영향평가심의위원회 심의 대상(21층 이상 또는 연면적 10만㎡ 이상 — 영 §13조의4②1·서울 조례 §5②1).' : '') + (salesOrTransport ? ' 판매시설·운수시설 — 교통영향평가심의위원회 심의 대상(영 §13조의4②2·서울 조례 §5②2).' : '');
      var msgT = '교통영향평가 대상 — ' + detail + ' (서울특별시 교통영향평가에 관한 조례 별표1, 서울특별시조례 제9155호; 도시교통정비 촉진법 §15·시행령 별표1). 교통영향평가서 제출·심의 시기: 건축허가 또는 개별법 인가·허가(사업계획승인 등) 신청 전(별표1 비고4).' + mwy;
      out.push(mkF('교통영향평가', PASS, msgT, { threshold: (trafficValueOf(res).highlighted || {}).threshold, value: (trafficValueOf(res).highlighted || {}).value, boundary: res.parts.some(function (p) { return p.near; }) }));
    } else if (res.verdict === '비대상') {
      var msgB = '교통영향평가 비대상 — ' + detail + ' (서울특별시 교통영향평가에 관한 조례 별표1). 단, 「서울특별시 주차장 설치 및 관리 조례」 §21① 부설주차장 설치제한지역에 건설되는 연면적 3,000㎡ 이상 시설물(주택·오피스텔 제외)이면 조례 §3②에 따라 대상 — 해당 지역 여부 확인 필요.';
      out.push(mkF('교통영향평가', PASS, msgB, { threshold: (trafficValueOf(res).highlighted || {}).threshold, value: (trafficValueOf(res).highlighted || {}).value, boundary: res.parts.some(function (p) { return p.near; }) }));
    } else {
      var reason = '교통영향평가 대상 판정에 필요한 값이 부족합니다: ' + detail;
      out.push(stopF('교통영향평가', draftStop(2, '[입지·도면 확인]', reason, ['용도별 건축 연면적(복합용도 Swa 계산용)', '건축물 용도(건축법 시행령 별표1)', '연면적·부지면적']), reason));
    }
    return { findings: out, value: trafficValueOf(res) };
  }

  // ────────────────────────────────────────────────────────────── R-LAW-13
  // 교육환경보호구역 설치제한시설(교육환경법 §9) — 용도별 제한 경고 (주변 현황·용도 기반 자동 가늠)
  function educationalUseLimit(text) {
    var t = String(text || '');
    if (/숙박|호텔|생활형숙박|생숙/.test(t)) return { key: 'lodging', label: '숙박업·관광숙박업', art: '교육환경법 §9 27호', abs: '절대보호구역 금지', rel: '상대보호구역 지역위원회 심의(출석위원 3분의 2 이상) 대상' };
    if (/위락|유흥|단란주점|카지노|경마|경륜|경정/.test(t)) return { key: 'amusement', label: '유흥주점·단란주점 등 위락·사행시설', art: '교육환경법 §9 26호 등', abs: '절대보호구역 금지', rel: '상대보호구역 지역위원회 심의 대상' };
    if (/노래연습장/.test(t)) return { key: 'karaoke', label: '노래연습장업', art: '교육환경법 §9 24호', abs: '절대보호구역 금지', rel: '상대보호구역 지역위원회 심의 대상(유치원·대학 제외)' };
    if (/오피스텔/.test(t)) return { key: 'officetel', label: '오피스텔(건축법상 업무시설 — 주거+업무)', art: '교육환경법 §9 열거 아님(생활형숙박 전환 시 §9 27호)', abs: '원칙 허용 — 다만 숙박업(생활형숙박)·위락이 들어가면 금지', rel: '교육감 협의(200m)·지역위원회 심의 여부 확인 — 숙박업 전환·부대시설에 숙박·위락 확인' };
    return null;
  }

  function evalRule13(ctx) {
    var id = 'R-LAW-13', f = [], u = ctx.use, z = ctx.zone, tr = ctx.track.key;
    var siteArea = ctx.useArea != null ? ctx.useArea : ctx.site;
    var inputs = { site: ctx.site, useArea: ctx.useArea, gfa: ctx.gfa, floors: ctx.floors, basements: ctx.basements, zone: ctx.zoneRaw, track: tr, use: u.useCategory };
    inputs.surroundings = !!ctx.surroundings;
    // 환경영향평가 대상 규모(영 별표3)
    var envThreshold = null, envLabel = '';
    if (tr === 'urbdev') { envThreshold = 250000; envLabel = '도시개발·공공지원민간임대 25만㎡↑'; }
    else if (tr === 'redev' || tr === 'redev_special' || tr === 'housing_act' || tr === 'building_permit' || tr === 'mixed_exception') {
      if (u.isLogistics || u.isParkingOnly) { envThreshold = 200000; envLabel = '유통·물류·주차장 20만㎡↑'; }
      else { envThreshold = 300000; envLabel = '정비사업·주택건설·대지조성·공공주택지구조성 30만㎡↑'; }
    }
    if (envThreshold != null && siteArea != null) {
      if (siteArea >= envThreshold) f.push(mkF('환경영향평가', PASS, '환경영향평가 대상 — 사업면적 ' + fmt(siteArea, 0) + '㎡ ≥ ' + fmt(envThreshold, 0) + '㎡ (' + envLabel + ', 환경영향평가법 시행령 별표3)', { threshold: envThreshold, value: siteArea }));
      else f.push(mkF('환경영향평가', PASS, '환경영향평가 비대상 — 사업면적 ' + fmt(siteArea, 0) + '㎡ < ' + fmt(envThreshold, 0) + '㎡ (' + envLabel + ')', { threshold: envThreshold, value: siteArea }));
    } else {
      f.push(mkF('환경영향평가', STOP, '사업면적·트랙이 확정되지 않아 환경영향평가 대상 여부를 판정할 수 없습니다.', { stop: draftStop(2, '[입지·도면 확인]', '환경영향평가 대상 판정용 사업면적·트랙 확인', ['사업면적', '사업 트랙·용도']), optional: true }));
    }
    // 소규모 환경영향평가 (영 별표4)
    var smThreshold = null, smLabel = '';
    var zoneText = ctx.zoneRaw;
    if (/계획관리지역/.test(zoneText)) { smThreshold = 10000; smLabel = '계획관리지역 10,000㎡↑'; }
    else if (/보전관리지역|자연환경보전지역/.test(zoneText)) { smThreshold = 5000; smLabel = '보전관리·자연환경보전 5,000㎡↑'; }
    else if (/생산관리지역|농림지역/.test(zoneText)) { smThreshold = 7500; smLabel = '생산관리·농림 7,500㎡↑'; }
    else if (z.keys.some(function (k) { return ['bogan', 'saengsan', 'jayeon'].indexOf(k) >= 0; })) { smThreshold = 10000; smLabel = '도시지역 녹지 1만㎡↑'; }
    else if (z.keys.length) { smThreshold = 60000; smLabel = '도시지역 기반시설·지구단위계획 6만㎡↑'; }
    if (smThreshold != null && siteArea != null) {
      if (siteArea >= smThreshold) f.push(mkF('소규모 환경영향평가', PASS, '소규모 환경영향평가 대상 — 사업면적 ' + fmt(siteArea, 0) + '㎡ ≥ ' + fmt(smThreshold, 0) + '㎡ (' + smLabel + ', 환경영향평가법 시행령 별표4)', { threshold: smThreshold, value: siteArea }));
      else f.push(mkF('소규모 환경영향평가', PASS, '소규모 환경영향평가 비대상 — 사업면적 ' + fmt(siteArea, 0) + '㎡ < ' + fmt(smThreshold, 0) + '㎡ (' + smLabel + ')', { threshold: smThreshold, value: siteArea }));
    }
    // 교육환경보호구역·교육환경평가 (주변 현황 기반 자동 가늠 — VWorld LT_C_UO101·학교 POI)
    var surr = ctx.surroundings || null;
    var EDU_FLOOR_TH = 21, EDU_GFA_TH = 100000, DEPTH_PER_BASEMENT = 3.5;
    var in200 = surr ? (surr.in200 || (surr.schools || []).filter(function (s) { return (s.distance != null && s.distance <= 200) || /절대보호구역|상대보호구역/.test(s.zone || ''); })) : [];
    var hasAbs = surr ? (!!surr.hasAbsoluteZone || in200.some(function (s) { return s.zone === '절대보호구역' || (s.distance != null && s.distance <= 50); })) : false;
    var bigEdu = (ctx.floors != null && ctx.floors >= EDU_FLOOR_TH) || (ctx.gfa != null && ctx.gfa >= EDU_GFA_TH);
    var isRedev = tr === 'redev' || tr === 'redev_special';
    if (in200.length) {
      var schoolTxt = in200.slice(0, 3).map(function (s) { return s.name + (s.distance != null ? ' ' + s.distance + 'm' : '') + (s.zone ? '(' + s.zone + ')' : ''); }).join(' · ');
      if (bigEdu || isRedev) {
        f.push(mkF('교육환경평가', PASS, '교육환경평가서 승인 대상 — 교육환경보호구역 200m 내 학교(' + schoolTxt + ')' + (isRedev ? ' · 정비사업' : '') + ' + ' + [ctx.floors != null && ctx.floors >= EDU_FLOOR_TH ? '지상 ' + fmt(ctx.floors, 0) + '층 ≥ 21층' : null, ctx.gfa != null && ctx.gfa >= EDU_GFA_TH ? '연면적 ' + fmt(ctx.gfa, 0) + '㎡ ≥ 10만㎡' : null, isRedev ? '정비사업(정비구역)' : null].filter(Boolean).join(' / ') + ' → 관할 교육감에게 교육환경평가서 제출·승인(건축허가·사업시행계획인가 신청 예정일 60일 전, 교육환경법 §6①5·§8①·건축법 §11① 단서·영 §8①)', { value: schoolTxt }));
      } else {
        f.push(mkF('교육환경평가', PASS, '교육환경평가서 승인 대상 아님 — 200m 내 학교(' + schoolTxt + ')가 있으나 대규모(21층↑ 또는 연면적 10만㎡↑) 미달(지상 ' + (ctx.floors != null ? fmt(ctx.floors, 0) + '층' : '—') + ' · 연면적 ' + (ctx.gfa != null ? fmt(ctx.gfa, 0) + '㎡' : '—') + '). 다만 교육환경보호구역 설치제한(§9)·교육감 협의(200m) 확인 필요', { value: schoolTxt }));
      }
      var lim = educationalUseLimit([ctx.ov.use || '', ctx.use.text || '', ctx.name || ''].join(' '));
      if (lim) {
        f.push(stopF('교육환경보호구역 설치제한시설', draftStop(4, '[절차·실사 확인]', '목표 용도가 교육환경보호구역 설치제한시설에 해당할 수 있습니다 — ' + lim.label + ' (' + lim.art + '): ' + (hasAbs ? lim.abs : lim.rel) + '. 보호구역 경계도면(절대 50m·상대 200m)과 지역교육환경보호위원회 심의 결과를 확인하세요(교육환경법 §9).',
          ['교육환경보호구역 경계도면(절대/상대)', '용도의 상세 — 숙박·위락·노래연습장 등 제9조 열거 행위·시설 해당 여부', '지역교육환경보호위원회 심의(출석위원 3분의 2 이상) 결과']), '교육환경보호구역 설치제한시설(' + lim.label + ') — ' + (hasAbs ? lim.abs : lim.rel)));
      }
    } else if (surr) {
      var nearest = surr.nearestSchool || (surr.schools && surr.schools[0]) || null;
      f.push(mkF('교육환경평가', PASS, '교육환경보호구역(200m) 내 학교 없음' + (nearest ? ' — 가장 가까운 학교 ' + nearest.name + (nearest.distance != null ? ' ' + nearest.distance + 'm' : '') : '') + '. 교육환경평가·제9조 금지행위 비대상.', { value: nearest ? nearest.name : null }));
    } else if (z.flags.hasSchoolZone) {
      f.push(stopF('교육환경', draftStop(4, '[절차·실사 확인]', '용도지역·지구 표기에 교육환경보호구역(상대·절대보호구역)이 포함됨 — 학교경계 200m(절대 50m) 내 금지행위·교육환경평가서 승인 대상 여부를 확인해야 합니다(교육환경보호법 §6·§8·§9).', ['교육환경보호구역 경계도면(상대/절대)', '교육환경평가서 승인 대상·교육감 협의', '금지행위·시설 해당 여부']), '교육환경보호구역 포함 — 교육환경평가·금지행위 확인 필요'));
    } else {
      f.push(mkF('교육환경평가', STOP, '주변 학교·교육환경보호구역 정보가 없어 교육환경평가·설치제한을 가늠하지 못했습니다(지번 조회 또는 교육환경보호구역 경계도면 확인).', { optional: true, stop: draftStop(2, '[입지·도면 확인]', '교육환경보호구역(200m)·학교 거리 미확인', ['교육환경보호구역 경계도면(절대 50m·상대 200m)', '반경 200m 내 학교 위치']) }));
    }
    // 교통영향평가 — 도시교통정비 촉진법 시행령 별표1·서울특별시 교통영향평가에 관한 조례 별표1 원문 대조(2024.2.6. 개정 / 2024.3.26. 개정)
    var traffic = trafficFindings(ctx);
    traffic.findings.forEach(function (ff) { f.push(ff); });
    // 지하안전영향평가 — 지하층수 × 3.5m 추정 굴착깊이 (10m↑ 소규모 / 20m↑ 지하안전평가)
    var depthM = ctx.basements != null ? Math.round(ctx.basements * DEPTH_PER_BASEMENT * 10) / 10 : null;
    if (depthM != null) {
      if (depthM >= 20) f.push(mkF('지하안전영향평가', PASS, '지하안전평가 대상(추정) — 지하 ' + fmt(ctx.basements, 0) + '층 × ' + DEPTH_PER_BASEMENT + 'm ≈ ' + depthM + 'm ≥ 20m (지하안전법 §14·영 §13①1). 지하안전평가 실시·협의', { value: depthM }));
      else if (depthM >= 10) f.push(mkF('지하안전영향평가', PASS, '소규모 지하안전평가 대상(추정) — 지하 ' + fmt(ctx.basements, 0) + '층 × ' + DEPTH_PER_BASEMENT + 'm ≈ ' + depthM + 'm (10m 이상 20m 미만, 지하안전법 §23·영 §23·별표1 사업). 사업 종류 확인 후 협의', { value: depthM }));
      else f.push(mkF('지하안전영향평가', PASS, '굴착 깊이 추정 ' + depthM + 'm < 10m — 지하안전평가·소규모 대상 아님(집수정·엘리베이터 피트·정화조 제외 최대 굴착깊이 기준)', { value: depthM }));
    } else {
      f.push(mkF('지하안전영향평가', STOP, '지하층수 미확인 — 굴착 깊이를 가늠할 수 없습니다(지하안전법 §14·§23).', { optional: true, stop: draftStop(4, '[절차·실사 확인]', '지하안전영향평가 대상 확인', ['굴착 깊이·흙막이 도면(지하안전법 시행령 §13·§23)']) }));
    }
    // 재해영향평가 — 자동 판정 보류 + 주변 하천·사업면적 참고
    var disItems = [];
    if (siteArea != null) disItems.push('사업면적 ' + fmt(siteArea, 0) + '㎡');
    if (surr && surr.watercourses && surr.watercourses.length) disItems.push('주변 하천 ' + surr.watercourses.map(function (w) { return w.name + (w.distance != null ? ' ' + w.distance + 'm' : ''); }).join(' · '));
    f.push(mkF('재해영향평가', STOP, '재해영향평가 대상 여부는 사업 종류·입지(경사지·하천 인접 등)·지자체 협의가 필요해 판정하지 않았습니다' + (disItems.length ? ' — ' + disItems.join(' · ') : '') + '.', { optional: true, stop: draftStop(4, '[절차·실사 확인]', '재해영향평가 대상 확인', ['자연재해대책법 시행령 별표1 대상 요건', '사업지 경사·하천 인접 현황']) }));
    // 기타 설치제한·인허가 특이구역 — 토지이음 지정현황·VWorld GIS (문화재·비행안전·개발제한·정비구역·수변·경관·군사 등)
    if (surr && surr.overlays) {
      surr.overlays.forEach(function (o) {
        if (!o || !o.required) return;
        var msg = o.kind + ' — ' + o.name + (o.detail ? ' (' + o.detail + ')' : '') + ': ' + (o.action || '행위제한 확인') + '.';
        f.push(stopF(o.kind, draftStop(2, '[입지·도면 확인]', msg, [o.name, '토지이음 지정현황·고시 원문 확인', o.action || '행위제한 확인']), msg));
      });
    }
    if (surr && surr.landUseRestrictions && surr.landUseRestrictions.length) {
      var blocked = surr.landUseRestrictions.filter(function (x) { return /불가|제한/.test(x.allowed || ''); });
      if (blocked.length) {
        var bTxt = blocked.slice(0, 4).map(function (x) { return x.zone + ' ' + x.act + ' ' + x.allowed; }).join(' / ');
        f.push(stopF('토지이음 행위제한', draftStop(4, '[절차·실사 확인]', '토지이음 토지이용규제 행위제한에서 불가·제한 항목이 있습니다 — ' + bTxt + '. 원문(arLandUseInfo)으로 확인하세요.', ['토지이음 토지이용규제 행위제한 원문', '지역지구 코드·시군구 조례']), '토지이음 행위제한 불가·제한 ' + blocked.length + '건 — 확인 필요'));
      }
    }
    return buildRule(ctx, id, f, { inputs: inputs, value: { envThreshold: envThreshold, smThreshold: smThreshold, siteArea: siteArea, traffic: traffic.value, edu: { in200: in200.length, hasAbs: hasAbs, big: bigEdu, redev: isRedev }, depthM: depthM, surroundings: !!surr } });
  }

  // ────────────────────────────────────────────────────────────── R-LAW-14
  function evalRule14(ctx) {
    var id = 'R-LAW-14', f = [], u = ctx.use;
    var inputs = { gfa: ctx.gfa, floors: ctx.floors, height: ctx.height, housingUnits: u.housingUnits, use: u.useCategory };
    // 에너지절약계획서
    if (ctx.gfa != null && ctx.gfa >= 500) f.push(mkF('에너지절약계획서', PASS, '연면적 ' + fmt(ctx.gfa, 0) + '㎡ ≥ 500㎡ — 에너지절약계획서 제출 대상(녹색건축법 §14·영 §10; 단독주택·냉난방 미설치 창고 등 제외)', { value: ctx.gfa }));
    else if (ctx.gfa != null) f.push(mkF('에너지절약계획서', NA, '연면적 ' + fmt(ctx.gfa, 0) + '㎡ < 500㎡ — 비대상'));
    // ZEB — 녹색건축법 §17⑥·영 §12·별표1(대통령령 제36231호, 별표1 개정 2025.10.1., 2025.1.1. 시행) 원문 대조
    //  · ZEB 인증 의무 = 영 별표1의 5요건 모두 충족: ① 소유·관리 주체가 영 §9② 각 호 기관·교육감·공공주택사업자 ② 신축·재축·전부개축·별동증축 ③ 인증 대상 건축물(기숙사 제외) ④ 공동주택 30세대↑ 또는 그 밖의 건축물 연면적 500㎡↑ ⑤ 에너지절약계획서 등 제출 대상. 민간은 제1호 요건을 충족하지 않아 인증 의무 비대상.
    //  · 공공 의무 등급(영 §12④): 인증규칙 §5조의2 17개 용도(건축법 시행령 별표1 제5~16호·23·24·26~28호) & 연면적 1,000㎡↑ → 4등급, 그 밖 → 5등급. 완화: 인증규칙 §5조의3.
    //  · 민간 ZEB 5등급 수준 설계 의무: ① 공동주택 30세대↑(주택법 §15① 사업계획승인) — 「에너지절약형 친환경주택의 건설기준」 제7조(고시 제2025-313호, 2025.6.30. 시행) 1차에너지 100kWh/㎡·yr 미만 또는 시방기준 ② 공동주택 외 연면적 1,000㎡↑ — 「건축물의 에너지절약설계기준」 제15조③④(고시 제2025-738호, 2025.12.31. 시행) 의무항목.
    var hUnits = u.housingUnits != null ? u.housingUnits : null;
    var trKey = ctx.track.key;
    var housingActTrack = (trKey === 'housing_act' || trKey === 'public_housing' || trKey === 'redev' || trKey === 'redev_special' || trKey === 'urbdev');
    var publicHint = /(?:^|[\s(\[._-])(?:LH|SH|한국토지주택공사|서울주택도시공사|공공주택사업자|지방자치단체|교육감|교육청|공공기관)/.test([ctx.name || '', ctx.file || '', ctx.addr || ''].join(' '));
    if (publicHint) {
      f.push(stopF('ZEB 인증 의무(공공)', draftStop(2, '[입지·도면 확인]', '사업명·위치에 공공기관 등 표기가 있어 ZEB 인증 의무(녹색건축법 §17⑥·영 §12·별표1) 해당 여부를 확인해야 합니다 — 공동주택 30세대↑ 또는 그 밖의 건축물 연면적 500㎡↑ 5등급, 인증규칙 §5조의2 17개 용도 & 연면적 1,000㎡↑ 4등급(2025.1.1. 시행; 2024.12.17. 개정부칙 §3: 시행 전 허가·신고·협의 신청분은 종전 규정). 소유·관리 주체가 영 §9② 각 호 기관·교육감·공공주택사업자일 때만 의무입니다.', ['사업주체가 영 §9② 각 호 기관·교육감·공공주택사업자에 해당하는지', 'ZEB 인증등급(4등급/5등급) 및 규칙 §5조의3 완화 해당 여부', 'ZEB 예비인증·본인증서(사용승인 신청 시 첨부)']), '공공 표기 — ZEB 인증 의무(별표1 5요건) 확인 필요'));
    } else {
      f.push(mkF('ZEB 인증 의무(녹색건축법 §17⑥)', PASS, '민간 소유·관리 전제 — ZEB 인증 의무 비대상. 영 별표1 제1호 소유·관리 주체(제9② 각 호 기관·교육감·공공주택사업자)에 해당할 때만 의무(공동주택 30세대↑ 5등급, 그 밖의 건축물 연면적 500㎡↑ 5등급, 인증규칙 §5조의2 17개 용도 & 연면적 1,000㎡↑ 4등급, 영 §12④·2025.1.1. 시행). 민간은 인증을 받을 수 있으나 의무는 아님(인증규칙 §6②). 소유·관리 주체가 공공이면 별도 확인.', { value: '비대상(민간)' }));
    }
    var zebDesignDone = false;
    if (u.isHousing && hUnits != null && hUnits >= 30 && housingActTrack) {
      zebDesignDone = true;
      if (ctx.baseDate >= DATES.GREEN_HOUSING_ZEB_2025_06_30) {
        f.push(mkF('친환경주택 건설기준(ZEB 5등급 수준)', PASS, '공동주택 ' + fmt(hUnits, 0) + '세대(≥30세대) — 「에너지절약형 친환경주택의 건설기준」(국토교통부고시 제2025-313호, 2025.6.30. 시행; 현행 제2026-360호) 제7조: 단지 단위면적당 1차에너지소요량 100kWh/㎡·yr 미만으로 설계하거나 시방기준(창·단열 1등급, 거실 조명밀도 6W/㎡ 이하, 신·재생에너지 50점 이상, 환기 열교환효율 75% 이상 등)을 충족해야 합니다(ZEB 5등급 수준). 친환경주택 에너지절약계획서를 사업계획승인 신청 시 제출(제15조·제17조), 승인권자 검토·미충족 시 승인 불가(제18조), 감리자 이행확인서(제20조). 부칙 §2: 시행 후 법 §15①·③ 사업계획승인(의제 포함) 신청분부터 적용(시행 당시 건축심의 신청 주택은 종전 규정 — 부칙 §4).', { value: hUnits, threshold: 30 }));
      } else {
        f.push(mkF('친환경주택 건설기준(ZEB 5등급 수준)', PASS, '기준일 ' + ctx.baseDate + ' < 2025-06-30 — 「에너지절약형 친환경주택의 건설기준」 개정(ZEB 5등급 수준, 1차에너지 100kWh/㎡·yr 미만) 시행 전 기준: 종전 1차에너지소요량 120kWh/㎡·yr 미만(또는 시방기준) 적용.', { value: hUnits }));
      }
    }
    var nonHousingPart = !u.isHousing || u.isMixed;
    if ((!zebDesignDone || nonHousingPart) && ctx.gfa != null && ctx.gfa >= 1000) {
      var unknownNote = trKey === 'unknown' ? ' [트랙 미확정 — 주택법 사업계획승인이면 「에너지절약형 친환경주택의 건설기준」 적용]' : '';
      if (ctx.baseDate >= DATES.ENERGY_DESIGN_2025_12_31) {
        var bigEval = /업무시설|교육연구/.test(u.text) && ctx.gfa >= 3000;
        f.push(mkF('에너지절약설계기준 강화(ZEB 5등급 수준)', PASS, (u.isHousing ? '주거 외 부분' : u.useCategory) + ' 연면적 ' + fmt(ctx.gfa, 0) + '㎡ ≥ 1,000㎡ — 「건축물의 에너지절약설계기준」(국토교통부고시 제2025-738호, 2025.12.31. 시행; 현행 제2026-360호) 제15조③: 신축·재축·전부개축·별동증축 시 에너지성능지표 의무항목(건축부문 7번 0.6점 이상, 기계설비부문 1·2번 각 0.8점 이상, 전기설비부문 1번 0.8점 이상 또는 거실 전면 고효율 LED, 신·재생에너지 설비부문 4점 이상) + 중앙식 공조는 제15조④ 추가 의무(기계 3번 0.8점, 공기조화기 부착형 열회수형환기장치, 기계 9번 채택).' + (bigEval ? ' 업무시설·교육연구시설 연면적 3,000㎡ 이상은 1차에너지소요량 평가서 제출 대상(제21조①) — 150kWh/㎡·yr 미만(공공기관 130) 적합(제21조②).' : '') + ' 부칙 §2: 시행 당시 건축허가를 받았거나 신청·건축심의 신청한 건축물 등은 종전 규정 가능.' + unknownNote, { value: ctx.gfa, threshold: 1000 }));
      } else {
        f.push(mkF('에너지절약설계기준 강화(ZEB 5등급 수준)', PASS, '기준일 ' + ctx.baseDate + ' < 2025-12-31 — 「건축물의 에너지절약설계기준」 개정(연면적 1,000㎡↑ 에너지성능지표 의무항목·신·재생 4점) 시행 전 기준 적용(시행 당시 허가·신청·건축심의 신청분은 종전 규정 가능 — 부칙 §2).' + unknownNote, { value: ctx.gfa }));
      }
    } else if (!zebDesignDone && (ctx.gfa != null && ctx.gfa < 1000)) {
      f.push(mkF('에너지절약설계기준 강화(ZEB 5등급 수준)', NA, '연면적 ' + fmt(ctx.gfa, 0) + '㎡ < 1,000㎡ — 「건축물의 에너지절약설계기준」 제15조③ 강화 의무항목 비대상(에너지절약계획서 500㎡↑는 별도)'));
    }
    // BF
    var superHigh = (ctx.floors != null && ctx.floors >= 50) || (ctx.height != null && ctx.height >= 200);
    if (superHigh) f.push(stopF('BF(장애물 없는 생활환경)', draftStop(2, '[입지·도면 확인]', '초고층(50층 이상 또는 200m 이상) — 민간 BF 의무인증 대상(장애인등편의법 §10조의2③·영 별표2의3 6호). 지하연계 복합건축물 해당 여부도 확인 필요.', ['장애인등편의법 시행령 별표2의3 초고층·지하연계 복합 기준', 'BF 예비인증·본인증서']), '초고층 — 민간 BF 의무인증 대상 확인 필요'));
    else f.push(mkF('BF(장애물 없는 생활환경)', PASS, '민간 용도(' + u.useCategory + ') — BF 의무인증 비대상(공공 열거 용도·민간 초고층·지하연계 복합 아님, 영 별표2의2·2의3). 단, 장애인등편의법 §7·§9조의2 편의시설 적합성 확인은 별도.'));
    // CPTED
    var cpted = u.isHousing || u.isOfficetel || /다중생활|문화.*집회|교육연구|노유자|수련|일용품.*소매|숙박/.test(u.text);
    if (cpted) f.push(mkF('범죄예방(CPTED)', PASS, '범죄예방 건축기준 대상(건축법 §53조의2·영 §63조의7 9종) — 국토교통부 고시 제2021-930호 기준 준수 확인 필요'));
    else f.push(mkF('범죄예방(CPTED)', NA, '범죄예방 건축기준 대상 9종에 해당하지 않음(영 §63조의7)'));
    // 성능등급
    if (u.isHousing && hUnits != null && hUnits >= 500) f.push(mkF('공동주택성능등급', PASS, '500세대 이상 — 공동주택성능등급 표시 대상(주택법 §39·영 §58)'));
    return buildRule(ctx, id, f, { inputs: inputs });
  }

  // ────────────────────────────────────────────────────────────── R-LAW-15
  function evalRule15(ctx) {
    var id = 'R-LAW-15', f = [], tr = ctx.track;
    var inputs = { track: tr.key, label: tr.label, zone: ctx.zoneRaw };
    if (tr.key === 'redev' || tr.key === 'redev_special') {
      var isRe = tr.key === 'redev';
      var msg = (isRe ? '도정법 정비사업(재개발·재건축·주거환경개선)' : '도시재정비 촉진 특별법(재정비촉진지구)') + ' — 절차 10단계·동의율·노후도·재건축진단 실사 입력이 없어 확인이 필요합니다. 기준: 재개발 조합설립 3/4+토지 1/2, 재건축 각 동 과반수+전체 70%+토지 70%, 추진위 과반수, 정비구역 요건 재개발 노후·불량 60%·재건축 200세대/1만㎡, 재건축진단 55/45(고시 제2026-360호).';
      var s0 = draftStop(4, '[절차·실사 확인]', msg, ['사업 유형(재개발·재건축·주거환경개선)과 진행 단계', '토지등소유자 수·토지면적·동별 구분소유자 동의율(동의서 검인)', '노후·불량 현황, 재건축진단 결과(55/45)']);
      f.push(stopF('정비사업 절차·동의율·진단', s0, msg));
      if (!isRe) f.push(stopF('재정비촉진 특별법 의제', draftStop(1, '[해석·유권 확인]', '재정비촉진지구 — 도시재정비 촉진 특별법상 사업시행인가 의제·통합심의 범위가 도정법과 달라 별도 확인이 필요합니다.', ['재정비촉진계획·사업시행인가 의제 목록', '도정법 준용 범위']), '재정비촉진 특별법 의제 범위 확인 필요'));
    } else {
      f.push(mkF('정비사업 절차·동의율·진단', NA, '정비사업(도정법·재정비촉진) 트랙이 아닙니다(' + ctx.track.label + ') — 비대상'));
    }
    return buildRule(ctx, id, f, { inputs: inputs });
  }

  // ────────────────────────────────────────────────────────────── R-LAW-16
  function evalRule16(ctx) {
    var id = 'R-LAW-16', f = [], tr = ctx.track;
    var inputs = { track: tr.key, label: tr.label };
    var t = tr.key;
    if (t === 'building_permit' || t === 'mixed_exception') {
      f.push(mkF('후속·의제 행렬', PASS, (t === 'mixed_exception' ? '주상복합 예외 → 건축법 제11조 건축허가 트랙(단, 30세대 이상이면 주택법 §54 사업주체 — 입주자모집 규정 적용). ' : '건축법 제11조 건축허가 트랙 — ') + '인허가 의제 없음. 건축위원회 심의·경관심의·교육환경평가·교통영향평가·재해영향평가·환경영향평가·에너지사용계획 협의는 개별 심의(통합심의 없음). 착공신고 건축법 §21.'));
    } else if (t === 'housing_act') {
      f.push(mkF('후속·의제 행렬', PASS, '주택법 §15① 사업계획승인 — 건축법 §11 허가·§14 신고·§16 변경·§20 가설건축물 의제(§19①1), 도시·군관리계획·개발행위허가 의제(§19①5), 통합심의(§18①: 건축·도시계획·광역교통·교통영향·경관·교육환경·성능위주·재해영향 등), 관계기관 협의 20일(§19③), 착공신고 주택법 §16②(20일 내 수리 통지).'));
    } else if (t === 'redev') {
      f.push(mkF('후속·의제 행렬', PASS, '도정법 §50 사업시행계획인가 — 건축법 §11 허가·§20 가설건축물·§29 건축협의 의제(§57①3), 주택법 §15 사업계획승인·공공주택법 §35 의제(§57①1·2) 등 20종(+공장 4종) 의제. 통합심의 의무(§50조의2① 둘 이상), 관계기관 협의 30일(§57④), 교육감 협의 200m(§57⑤), 착공신고 건축법 §21(시공보증 확인).'));
    } else if (t === 'urbdev') {
      f.push(mkF('후속·의제 행렬', PASS, '도시개발법 §17 실시계획인가 — 건축법 §11 허가·§14 신고·§16 변경·§20 가설건축물 의제(§19①15), 주택법 §15 사업계획승인 의제(§19①16). 통합심의 없음(개별 심의), 관계기관 협의 20일, 착공신고 건축법 §21, 실시계획에 지구단위계획 포함(§17①).'));
    } else if (t === 'public_housing') {
      f.push(mkF('후속·의제 행렬', PASS, '공공주택 특별법 §17 지구계획 승인 — 건축법 허가 등 의제(§18①1), 주택법 사업계획승인 의제(§18①28), 공공주택통합심의위원회(§33①), 관계기관 협의 30일, 착공신고 주택법 §16②.'));
    } else if (t === 'industrial') {
      f.push(mkF('후속·의제 행렬', PASS, '산업입지법 실시계획 승인 — 건축법 §11·§14·§16·§20·§29 의제(§21①24), 주택법 §15 사업계획승인은 의제 목록에 없음. 통합심의 없음(개별 심의), 착공신고 건축법 §21.'));
    } else if (t === 'redev_special') {
      var s1 = draftStop(1, '[해석·유권 확인]', '도시재정비 촉진 특별법(재정비촉진지구) — 사업시행인가 의제·통합심의 범위가 도정법과 달라 별도 확인이 필요합니다.', ['재정비촉진계획·사업시행인가 의제 목록', '도정법 준용 범위·통합심의 대상']);
      f.push(stopF('후속·의제 행렬', s1, s1.reason));
    } else if (t === 'youth_special') {
      var s2 = draftStop(1, '[해석·유권 확인]', '역세권 청년주택 특례 트랙 — 공공기여·상한용적률·주택법 적용 특례와 인허가 의제 범위를 일반 행렬로 확정할 수 없습니다.', ['역세권 청년주택 지침·협약', '사업계획승인·건축허가 의제 범위']);
      f.push(stopF('후속·의제 행렬', s2, s2.reason));
    } else {
      var s3 = draftStop(1, '[해석·유권 확인]', '사업 트랙이 확정되지 않아 의제 범위를 판정할 수 없습니다: ' + tr.reason, ['사업 트랙(주택법·도정법·도개법·건축법)', '인허가 의제 목록']);
      f.push(stopF('후속·의제 행렬', s3, s3.reason));
    }
    return buildRule(ctx, id, f, { inputs: inputs, value: tr.label });
  }

  var EVAL = {
    'R-LAW-01': evalRule01, 'R-LAW-02': evalRule02, 'R-LAW-03': evalRule03, 'R-LAW-04': evalRule04,
    'R-LAW-05': evalRule05, 'R-LAW-06': evalRule06, 'R-LAW-07': evalRule07, 'R-LAW-08': evalRule08,
    'R-LAW-09': evalRule09, 'R-LAW-10': evalRule10, 'R-LAW-11': evalRule11, 'R-LAW-12': evalRule12,
    'R-LAW-13': evalRule13, 'R-LAW-14': evalRule14, 'R-LAW-15': evalRule15, 'R-LAW-16': evalRule16
  };

  // ────────────────────────────────────────────────────────────── evaluate()
  function evaluate(rexResult, options) {
    var opts = options || {};
    var ctx = buildContext(rexResult, opts);
    var rules = RULE_IDS.map(function (id) { return EVAL[id](ctx); });
    var summary = { pass: 0, fail: 0, stop: 0, na: 0, total: rules.length, byRule: {} };
    var stops = [], cards = [];
    rules.forEach(function (r) {
      if (r.status === PASS) summary.pass++; else if (r.status === FAIL) summary.fail++; else if (r.status === STOP) summary.stop++; else if (r.status === NA) summary.na++;
      summary.byRule[r.id] = r.status;
      (r.stops || []).forEach(function (s) { stops.push({ ruleId: r.id, ruleTitle: r.title, axis: s.axis, axisName: s.axisName, tag: s.tag, reason: s.reason, checkItems: s.checkItems }); });
      cards.push(r.card);
    });
    var inputs = {
      file: ctx.file, name: ctx.name, addr: ctx.addr,
      region: ctx.region || '미상', regionKind: ctx.regionKind, regionSource: ctx.regionSource,
      regionConflict: ctx.regionConflict || null,
      zoneRaw: ctx.zoneRaw, zones: ctx.zone.zones, zoneFlags: ctx.zone.flags,
      useCategory: ctx.use.useCategory, useFlags: { isHousing: ctx.use.isHousing, isMixed: ctx.use.isMixed, isOfficetel: ctx.use.isOfficetel, isKnowledge: ctx.use.isKnowledge, isLodging: ctx.use.isLodging, isLogistics: ctx.use.isLogistics },
      housingUnits: ctx.use.housingUnits, officetelUnits: ctx.use.officetelUnits, units: ctx.units, unitsKind: ctx.unitsKind,
      site: ctx.site, useArea: ctx.useArea, deducted: ctx.deducted, bld: ctx.bld, gfa: ctx.gfa, gfaUp: ctx.gfaUp, gfaDown: ctx.gfaDown, farArea: ctx.farArea,
      bcr: ctx.bcr, far: ctx.far, floors: ctx.floors, basements: ctx.basements, height: ctx.height, heightLimit: ctx.heightLimit,
      landRate: ctx.landRate, pubRate: ctx.pubRate, park: ctx.park ? { law: ctx.park.law, plan: ctx.park.plan, disabled: ctx.park.disabled, ev: ctx.park.ev } : null,
      parkLawFromFile: ctx.bcrLaw != null ? { bcrLaw: ctx.bcrLaw, farLaw: ctx.farLaw } : null,
      track: { key: ctx.track.key, label: ctx.track.label, status: ctx.track.status, detail: ctx.track.detail || null },
      baseDate: ctx.baseDate
    };
    return {
      engine: 'R-LAW ' + VERSION, ruleSet: 'R-LAW-01~16', baseDate: ctx.baseDate,
      snapshot: { baseDate: ctx.baseDate, lines: SNAPSHOT.lines.slice() },
      input: inputs, rules: rules, summary: summary, stops: stops, cards: cards
    };
  }

  return {
    VERSION: VERSION, BASE_DATE: DEFAULT_BASE_DATE, DATES: DATES, AXES: AXES, ZONES: ZONES, RULE_META: RULE_META,
    SNAPSHOT: SNAPSHOT, RULE_IDS: RULE_IDS,
    evaluate: evaluate,
    _internal: {
      detectRegion: detectRegion, parseZoneInfo: parseZoneInfo, classifyUse: classifyUse, classifyTrack: classifyTrack,
      buildContext: buildContext, useAreaSum: useAreaSum
    }
  };
});

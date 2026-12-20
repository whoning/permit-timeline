/*!
 * review_v2.js — 설계검토기 통합 UI v3.0.1 (2026-12-20)
 *
 *  · 단일 통합 4단계 위자드: ① 주소·기본조건 → ② 대지·면적 → ③ 타입·비주거·가정값 → ④ 결과
 *  · 예시 필지·지번을 한 번 넣으면 뒤 단계까지 모든 입력이 빈칸 없이 자동으로 채워진다.
 *  · 2단계는 순수 대지·면적 입력(안 관리 바 없음). 4단계 「결과 요약」 제목 옆의 작은 A안/B안/C안 탭으로
 *    선택한 안 하나만 SVG 도식 대시보드(대지·건폐율 / 용적률 게이지 / 층수·높이 단면 / 주차 배분)로 보여 준다.
 *  · 토지·규모 수치로 바로 확인된 결과만 배지로, 도면이 있어야 확인할 항목은 「도면 설계 시 고려사항」으로 분리한다.
 *    (안전 멈춤·STOP·PASS·확인 필요·자동 판정 보류 같은 내부 용어는 화면에서 쓰지 않는다.)
 *  · 하단은 3개 세그먼트 탭 「3안 비교 · 상세 검산 · 관련 법규」로 정리한다(접이식 상세 4줄 제거).
 *    설계 개요 A3 시트는 「설계 개요 미리보기 · 인쇄」 버튼으로 여는 모달에서 인쇄·PNG 저장을 한다.
 *  · 주소 조회만으로 주변 학교(200m)·문화재·비행안전·개발제한·정비구역·수변 등 주변 현황을 읽어
 *    교육환경평가·지하안전영향평가·교통/환경/재해영향평가·설치제한구역을 자동 가늠해 표시한다(Plan3Engine.assessImpacts).
 *
 *  ② 계획단계 (v3.0) — 1단계 엑셀·자료 넣기에서 1차 엑셀 산식·수식 오류 요약 + 오류 셀 값 보정,
 *     2단계 추가 입력은 3탭(규모·대지 / 타입·동층별 / 주차·부대복리), 3단계에서 법령 판정(R-LAW 16규칙),
 *     4단계에서 보정 전(원본) vs 보정 후 비교 요약과 동별 개요·용도별 면적표(동별 가배분)까지 이어 준다.
 *
 *  엔진 원본(lib/*.js)은 수정하지 않고 public/lib/*.js 를 그대로 window 전역으로 읽는다.
 *  기준일(baseDate)은 기본 2026-12-19 이고 화면에서 바꾸면 R-LAW·Plan3 판정과 조회에 함께 쓰인다.
 *  기존 4~5단계(판정 기준표 v0.5, 개요v1 내보내기) 기능은 건드리지 않는다 — DOM·이벤트만 덧붙인다.
 */
(function () {
  'use strict';

  var REX = window.RexEngine, RLAW = window.RLawEngine, P3E = window.Plan3Engine;
  if (!REX || !RLAW || !P3E) {
    try { console.error('[review_v2] 엔진 로드 실패 — RexEngine:' + !!REX + ' RLawEngine:' + !!RLAW + ' Plan3Engine:' + !!P3E); } catch (e) {}
    return;
  }

  /* ── 작은 유틸 ─────────────────────────────────────────────────────── */
  var BASE_DEFAULT = '2026-12-19';
  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; });
  }
  function numv(v) {
    if (v === '' || v == null) return null;
    var n = Number(String(v).replace(/,/g, '').replace(/[^0-9.\-]/g, ''));
    return isFinite(n) ? n : null;
  }
  function nf(v, d) {
    if (v == null || v === '' || !isFinite(+v)) return '—';
    return (+v).toLocaleString('ko-KR', { maximumFractionDigits: d == null ? 2 : d, minimumFractionDigits: d == null ? 0 : d });
  }
  function pctf(v) { return v == null || !isFinite(+v) ? '—' : (+v).toFixed(1).replace(/\.0$/, '') + '%'; }
  function vstr(v) {
    if (v == null) return '';
    if (typeof v === 'object') {
      try { return Object.keys(v).map(function (k) { return k + ' ' + vstr(v[k]); }).join(' · '); } catch (e) { return String(v); }
    }
    return String(v);
  }
  function toast2(t) { try { if (typeof toast === 'function') toast(t); } catch (e) {} }

  function readBaseDate() {
    try { var v = localStorage.getItem('review.v2.baseDate'); if (/^\d{4}-\d{2}-\d{2}$/.test(v || '')) return v; } catch (e) {}
    return BASE_DEFAULT;
  }

  /* ── 상태 ─────────────────────────────────────────────────────────── */
  var V2 = { version: '3.0.1', baseDate: readBaseDate() };

  var P3 = {
    targetUse: 'apt',
    manual: { addr: '', jibun: '', siteArea: '', useAprDay: '', heightLimit: '', roadWidth: '', projectName: '', bcr: '', far: '',
              zones: [{ key: 'z3il', area: '' }] },
    site: null,        // 조회·Mock·직접입력으로 확정한 SiteContext
    src: '',           // 'live' | 'api-mock' | 'mock' | 'manual'
    lookup: null,      // { kind:'ok'|'err'|'busy', text }
    result: null,      // Plan3Engine.evaluate() 결과
    err: '',
    altSel: 'A',       // 법령·학습 카드에서 보고 있는 안
    gen: 0,            // 3안 생성 세대(보완 블록 서명)
    cardDirty: true,   // 1단계 주소 카드 다시 그리기 플래그
    altDirty: true,    // 2단계 안 선택 카드 다시 그리기 플래그
    resDirty: true,    // 4단계 간편 결과 다시 그리기 플래그
    detailTab: 'cmp',  // 하단 상세 탭 — 'cmp'(3안 비교) | 'calc'(상세 검산) | 'law'(관련 법규)
    manualOpen: false, // 직접 입력 접기 상태
    autoFilled: false, // 3안 자동 생성값이 그대로인지
    lastScnStr: ''     // 자동 생성 직후 장면 직렬화(비교용)
  };

  var EX = { files: [], cur: null, tab: 'rex' };   // 엑셀 통합 검토 결과(브라우저 메모리)

  /* 내장 예시 필지 5종 — lib/datahub_site.js MOCK_SITES 와 같은 값(사내 DataHub 없이 시험).
   주변 학교(반경 200m 절대/상대보호구역)·문화재/비행안전/개발제한/정비구역 등 지정현황·전면 도로폭·하천을
   필지마다 실제처럼 다르게 넣어 두어, 주소만 넣어도 영향평가·설치제한 자동 가늠이 Mock 별로 구분된다. */
  var MOCKS = {
    'seoul-z3-apt': { address: '서울특별시 관악구 신림동 123-4', jibun: '신림동 123-4', pnu: '1162010100101230004', sido: '서울특별시', sgg: '관악구', region: '서울', siteArea: 18000,
      zones: [{ name: '제3종일반주거지역', area: 18000 }], baseDate: '2026-12-19', targetUse: 'apt', projectName: '신림동 3종일반 공동주택 신축사업', useAprDay: '2015-06-30', landPrice: 3200000, roadWidth: 12,
      buildingRegister: { mainUse: '공동주택', bldNm: null, floors: null, basements: null },
      surroundings: {
        source: 'mock',
        schools: [
          { name: '신림중학교', level: '중', distance: 120, zone: '상대보호구역', address: '서울 관악구 신림동 일대' },
          { name: '신림초등학교', level: '초', distance: 340, address: '서울 관악구 신림동 일대' },
          { name: '당곡고등학교', level: '고', distance: 420, address: '서울 관악구 신림동 일대' }
        ],
        schoolZones: [{ name: '상대보호구역', remark: '신림중학교', dyear: '2024' }],
        overlays: [],
        roads: { frontWidth: 12, name: '법원단지길', length: 65 },
        watercourses: [],
        facilities: [{ kind: '지하철역', name: '신림역(2호선)', distance: 520 }]
      } },
    'seoul-general-mixed': { address: '서울특별시 동작구 대방동 345-6', jibun: '대방동 345-6', pnu: '1159010700103450006', sido: '서울특별시', sgg: '동작구', region: '서울', siteArea: 3000,
      zones: [{ name: '일반상업지역', area: 1800 }, { name: '제2종일반주거지역', area: 1200 }], baseDate: '2026-12-19', targetUse: 'mixed', projectName: '대방동 주상복합 신축사업',
      heightLimit: 90, useAprDay: '1998-04-20', landPrice: 4100000, roadWidth: 25,
      surroundings: {
        source: 'mock',
        schools: [
          { name: '대방초등학교', level: '초', distance: 45, zone: '절대보호구역', address: '서울 동작구 대방동' },
          { name: '대방중학교', level: '중', distance: 160, zone: '상대보호구역', address: '서울 동작구 대방동' },
          { name: '영등포여자고등학교', level: '고', distance: 520, address: '서울 동작구 여의대방로' }
        ],
        schoolZones: [{ name: '절대보호구역', remark: '대방초등학교', dyear: '2023' }, { name: '상대보호구역', remark: '대방중학교', dyear: '2023' }],
        overlays: [
          { name: '등록문화재 ○○ 주변 역사문화환경 보존지역', kind: '문화재', detail: '현상변경 허가 대상 여부 검토' }
        ],
        roads: { frontWidth: 25, name: '대방동로', length: 48 },
        watercourses: [],
        facilities: [{ kind: '지하철역', name: '대방역(1호선)', distance: 380 }]
      } },
    'seoul-jungong-kic': { address: '서울특별시 구로구 구로동 112-3', jibun: '구로동 112-3', pnu: '1153010100101120003', sido: '서울특별시', sgg: '구로구', region: '서울', siteArea: 10000,
      zones: [{ name: '준공업지역', area: 10000 }], baseDate: '2026-12-19', targetUse: 'kic', projectName: '구로동 지식산업센터 신축', useAprDay: '2004-09-10', landPrice: 2100000, roadWidth: 20,
      surroundings: {
        source: 'mock',
        schools: [
          { name: '구로초등학교', level: '초', distance: 360, address: '서울 구로구 구로동' },
          { name: '구로중학교', level: '중', distance: 540, address: '서울 구로구 구로동' }
        ],
        schoolZones: [],
        overlays: [
          { name: '김포공항 비행안전구역 제3구역', kind: '비행안전구역', detail: '건축물 높이 제한 검토' }
        ],
        roads: { frontWidth: 20, name: '공단로', length: 50 },
        watercourses: [{ name: '도림천', distance: 180, type: '하천' }],
        facilities: [{ kind: '지하철역', name: '구로디지털단지역(2호선)', distance: 650 }]
      } },
    'seoul-z2-redev': { address: '서울특별시 은평구 역촌동 45-2', jibun: '역촌동 45-2', pnu: '1138010600100450002', sido: '서울특별시', sgg: '은평구', region: '서울', siteArea: 24000,
      zones: [{ name: '제2종일반주거지역', area: 24000 }], baseDate: '2026-12-19', targetUse: 'apt', projectName: '역촌동 ○○아파트 재건축 정비사업', useAprDay: '1996-12-01', landPrice: 2800000, roadWidth: 8,
      surroundings: {
        source: 'mock',
        schools: [
          { name: '역촌초등학교', level: '초', distance: 150, zone: '상대보호구역', address: '서울 은평구 역촌동' },
          { name: '신사중학교', level: '중', distance: 430, address: '서울 은평구 신사동' }
        ],
        schoolZones: [{ name: '상대보호구역', remark: '역촌초등학교', dyear: '2022' }],
        overlays: [
          { name: '역촌1 주택정비사업 정비구역', kind: '정비구역', detail: '정비구역 지정 고시' }
        ],
        roads: { frontWidth: 8, name: '역촌로', length: 70 },
        watercourses: [],
        facilities: []
      } },
    'gyeonggi-officetel': { address: '경기도 성남시 수정구 태평동 123-5', jibun: '태평동 123-5', pnu: '4113310200101230005', sido: '경기도', sgg: '성남시 수정구', region: '경기', siteArea: 2000,
      zones: [{ name: '준주거지역', area: 2000 }], baseDate: '2026-12-19', targetUse: 'officetel', projectName: '성남 태평동 오피스텔 신축', useAprDay: '2020-01-15', landPrice: 3500000, roadWidth: 10,
      surroundings: {
        source: 'mock',
        schools: [
          { name: '태평초등학교', level: '초', distance: 150, zone: '상대보호구역', address: '성남시 수정구 태평동' },
          { name: '성남중학교', level: '중', distance: 410, address: '성남시 수정구 태평동' }
        ],
        schoolZones: [{ name: '상대보호구역', remark: '태평초등학교', dyear: '2024' }],
        overlays: [
          { name: '개발제한구역 경계 인접(30m)', kind: '개발제한구역', detail: '인접 개발제한구역 — 경계 30m', adjacent: true }
        ],
        roads: { frontWidth: 10, name: '태평로', length: 40 },
        watercourses: [{ name: '탄천', distance: 260, type: '하천' }],
        facilities: []
      } }
  };
  var MOCK_ORDER = ['seoul-z3-apt', 'seoul-general-mixed', 'seoul-jungong-kic', 'seoul-z2-redev', 'gyeonggi-officetel'];
  var USE_OPTS = [['apt', '공동주택'], ['mixed', '주상복합'], ['officetel', '오피스텔'], ['kic', '지식산업센터'], ['neighborhood', '근린생활시설']];

  var USE_OPTS = [['apt', '공동주택'], ['mixed', '주상복합'], ['officetel', '오피스텔'], ['kic', '지식산업센터'], ['neighborhood', '근린생활시설']];

  /* RLawEngine 용도지역 키 → 기존 앱(4단계) ZONES 코드 */
  var ZONE_APP = { z1jeon: 'r1x', z2jeon: 'r2x', z1il: 'r1', z2il: 'r2', z3il: 'r3', junjugeo: 'rq', center: 'cc', general: 'cg', near: 'cn', distrib: 'cd',
                   jeongong: 'ix', ilgong: 'ig', jungong: 'iq', bogan: 'gc', saengsan: 'gp', jayeon: 'gn' };

  function zoneLabel(key) {
    if (!key) return '';
    if (RLAW.ZONES && RLAW.ZONES[key]) return RLAW.ZONES[key].label;
    if (String(key).indexOf('n:') === 0) return String(key).slice(2);
    return String(key);
  }
  function zoneKeyByLabel(name) {
    var t = String(name || '').replace(/\s+/g, '');
    if (!t) return '';
    var keys = Object.keys(RLAW.ZONES || {});
    for (var i = 0; i < keys.length; i++) if (String(RLAW.ZONES[keys[i]].label).replace(/\s+/g, '') === t) return keys[i];
    for (var j = 0; j < keys.length; j++) if (t.indexOf(String(RLAW.ZONES[keys[j]].label).replace(/\s+/g, '')) >= 0) return keys[j];
    return '';
  }

  /* datahub_site.js normalizeSite() 와 같은 구조의 SiteContext 를 브라우저에서 만든다(Mock · 직접입력용) */
  /* 주변 현황 정규화 — lib/datahub_site.js normalizeSurroundings() 와 같은 규칙(브라우저용) */
  var OVERLAY_KINDS = [
    { kind: '문화재', re: /문화재|국가유산|역사문화환경|보존지역|향토유적|향토문화재|매장문화재/, action: '현상변경 허가·매장문화재 조사(문화재보호법 §35·§74 등) 대상 여부 확인', required: true },
    { kind: '비행안전구역', re: /비행안전|비행금지|비행제한|접근관제|방공식별|비행장교통|제한고도|공항.*고도/, action: '건축물 높이 제한(공항시설법·비행안전구역 고도제한) 확인', required: true },
    { kind: '개발제한구역', re: /개발제한구역/, action: '개발제한구역 행위제한·개발행위허가 대상 확인(국토계획법 §80·영 §77)', required: true },
    { kind: '정비구역', re: /정비구역|재정비촉진(지구|구역)|주거환경개선사업지구|도시환경정비사업/, action: '정비사업 사업시행계획인가·교육감 협의 대상 확인(도정법 §50·§57)', required: true },
    { kind: '수변·하천', re: /수변구역|상수원보호구역|하천구역|하천|호소|습지보호지역/, action: '수변구역 행위제한(한강수계법 등)·하천점용 허가 확인', required: true },
    { kind: '경관·고도지구', re: /경관지구|경관관리구역|미관지구|고도지구|중점경관관리구역/, action: '경관지구·고도지구 건축물 높이 제한·경관심의 확인', required: true },
    { kind: '군사시설보호구역', re: /군사시설보호|군사기지|군작전구역|방공식별/, action: '군사시설보호구역 국방부 협의 대상 확인', required: true },
    { kind: '지구단위계획구역', re: /지구단위계획|지구단위구역|특별계획구역/, action: '지구단위계획구역 지침(건폐율·용적률·높이) 확인', required: false },
    { kind: '방재지구', re: /방재지구|급경사재해예방|자연재해위험개선/, action: '방재지구 행위제한·재해영향평가 확인', required: true }
  ];
  function classifyOverlay(text) {
    var t = String(text || '').trim(); if (!t) return null;
    for (var i = 0; i < OVERLAY_KINDS.length; i++) if (OVERLAY_KINDS[i].re.test(t)) return OVERLAY_KINDS[i];
    return null;
  }
  function schoolLevelOf(name) {
    var t = String(name || '');
    if (/유치원/.test(t)) return '유치원'; if (/특수학교/.test(t)) return '특수';
    if (/초등학교|초교/.test(t)) return '초'; if (/중학교|중교/.test(t)) return '중';
    if (/고등학교|고교/.test(t)) return '고'; if (/대학교|대학/.test(t)) return '대학';
    return '기타';
  }
  function zoneNameFrom(v) {
    var t = String(v || '');
    if (/절대보호구역|절대구역/.test(t)) return '절대보호구역';
    if (/상대보호구역|상대구역/.test(t)) return '상대보호구역';
    return null;
  }
  function normalizeClientSurroundings(rawSurr) {
    if (!rawSurr || typeof rawSurr !== 'object') return null;
    var schools = (rawSurr.schools || []).map(function (s) {
      if (typeof s === 'string') return { name: s, level: schoolLevelOf(s), distance: null, zone: null, address: null };
      var dist = s.distance != null && s.distance !== '' && isFinite(Number(s.distance)) ? Number(s.distance) : null;
      var zn = s.zone || zoneNameFrom(s.zoneName || '');
      return { name: s.name || s.schoolName || '', level: s.level || schoolLevelOf(s.name || ''), distance: dist, zone: zn || null, address: s.address || null };
    }).filter(function (s) { return s.name; });
    schools.sort(function (a, b) { return (a.distance == null ? 1e9 : a.distance) - (b.distance == null ? 1e9 : b.distance); });
    var schoolZones = (rawSurr.schoolZones || []).map(function (z) {
      if (typeof z === 'string') return { name: zoneNameFrom(z) || z, remark: null, dyear: null };
      return { name: zoneNameFrom(z.name || z.uname || '') || z.name || '', remark: z.remark || null, dyear: z.dyear || null };
    }).filter(function (z) { return z.name; });
    var in200 = schools.filter(function (s) { return (s.distance != null && s.distance <= 200) || /절대보호구역|상대보호구역/.test(s.zone || ''); });
    var absSchools = in200.filter(function (s) { return s.zone === '절대보호구역' || (s.distance != null && s.distance <= 50); });
    var relSchools = in200.filter(function (s) { return absSchools.indexOf(s) < 0; });
    var zoneAbs = schoolZones.some(function (z) { return z.name === '절대보호구역'; });
    var zoneRel = schoolZones.some(function (z) { return z.name === '상대보호구역'; });
    var overlays = (rawSurr.overlays || rawSurr.restrictions || []).map(function (o) {
      if (typeof o === 'string') { var inf0 = classifyOverlay(o); return { name: o, kind: inf0 ? inf0.kind : '기타', detail: null, action: inf0 ? inf0.action : '지정현황·행위제한 확인', required: inf0 ? inf0.required : false, adjacent: false }; }
      var nm = o.name || o.uname || o.remark || '';
      var inf = classifyOverlay(nm) || classifyOverlay(o.kind || '') || { kind: o.kind || '기타', action: o.action || '지정현황·행위제한 확인', required: false };
      return { name: nm, kind: o.kind || inf.kind, detail: o.detail || null, action: o.action || inf.action, required: o.required != null ? !!o.required : inf.required, adjacent: !!o.adjacent };
    }).filter(function (o) { return o.name; });
    var uo = []; overlays.forEach(function (o) { if (!uo.some(function (x) { return x.name === o.name && x.kind === o.kind; })) uo.push(o); });
    var roads = rawSurr.roads || null;
    if (roads && typeof roads === 'object') {
      roads = { frontWidth: roads.frontWidth != null && roads.frontWidth !== '' && isFinite(Number(roads.frontWidth)) ? Number(roads.frontWidth) : null,
        name: roads.name || null, length: roads.length != null && isFinite(Number(roads.length)) ? Number(roads.length) : null };
      if (roads.frontWidth == null && !roads.name && roads.length == null) roads = null;
    } else if (typeof roads === 'number' && isFinite(roads)) roads = { frontWidth: roads, name: null, length: null };
    else roads = null;
    var watercourses = (rawSurr.watercourses || []).map(function (w) {
      if (typeof w === 'string') return { name: w, distance: null, type: '하천' };
      return { name: w.name || '', distance: w.distance != null && isFinite(Number(w.distance)) ? Number(w.distance) : null, type: w.type || '하천' };
    }).filter(function (w) { return w.name; });
    var facilities = (rawSurr.facilities || []).map(function (f) {
      if (typeof f === 'string') return { kind: '시설', name: f, distance: null };
      return { kind: f.kind || '시설', name: f.name || '', distance: f.distance != null && isFinite(Number(f.distance)) ? Number(f.distance) : null };
    }).filter(function (f) { return f.name; });
    var landUseRestrictions = (rawSurr.landUseRestrictions || []).slice(0, 60);
    if (!(schools.length || schoolZones.length || uo.length || roads || watercourses.length || facilities.length || landUseRestrictions.length)) return null;
    return {
      source: rawSurr.source || null, schools: schools, schoolZones: schoolZones, in200: in200,
      nearestSchool: schools.length ? schools[0] : null, schoolCount200: in200.length,
      absoluteCount: absSchools.length + (zoneAbs && !absSchools.length ? 1 : 0),
      relativeCount: relSchools.length + (zoneRel && !relSchools.length && !zoneAbs ? 1 : 0),
      hasAbsoluteZone: absSchools.length > 0 || zoneAbs,
      hasRelativeZone: relSchools.length > 0 || zoneRel || absSchools.length > 0 || zoneAbs,
      overlays: uo, roads: roads, watercourses: watercourses, facilities: facilities, landUseRestrictions: landUseRestrictions
    };
  }

  /* datahub_site.js normalizeSite() 와 같은 구조의 SiteContext 를 브라우저에서 만든다(Mock · 직접입력용) */
  function normalizeClientSite(raw, targetUse) {
    raw = raw || {};
    var baseDate = V2.baseDate;
    var siteArea = raw.siteArea != null && raw.siteArea !== '' ? Number(raw.siteArea) : null;
    if (!(siteArea > 0)) siteArea = null;
    var zones = (raw.zones || []).map(function (z) {
      return typeof z === 'string' ? { name: z, area: null } : { name: z && z.name, area: z && z.area != null && z.area !== '' ? Number(z.area) : null };
    }).filter(function (z) { return z.name; });
    if (zones.length === 1 && zones[0].area == null && siteArea != null) zones[0].area = siteArea;
    var uad = raw.useAprDay ? String(raw.useAprDay).replace(/\D/g, '') : '';
    var useAprDay = /^\d{8}$/.test(uad) ? uad.slice(0, 4) + '-' + uad.slice(4, 6) + '-' + uad.slice(6, 8) : '';
    var buildingAge = null;
    if (useAprDay) {
      var a = Date.parse(useAprDay + 'T00:00:00Z'), b = Date.parse(baseDate + 'T00:00:00Z');
      if (isFinite(a) && isFinite(b)) buildingAge = Math.round((b - a) / 86400000 / 365.25 * 10) / 10;
    }
    var surroundings = normalizeClientSurroundings(raw.surroundings);
    var overlays = (raw.overlays || []).slice();
    if (surroundings && surroundings.overlays) surroundings.overlays.forEach(function (o) { if (o.name && overlays.indexOf(o.name) < 0) overlays.push(o.name); });
    var districtUnitPlan = raw.districtUnitPlan === true || overlays.some(function (o) { return /지구단위계획|지구단위구역|특별계획구역/.test(o); });
    var roadWidth = raw.roadWidth != null && raw.roadWidth !== '' ? Number(raw.roadWidth) : null;
    if (!(roadWidth > 0) && surroundings && surroundings.roads && surroundings.roads.frontWidth != null) roadWidth = surroundings.roads.frontWidth;
    if (!(roadWidth > 0)) roadWidth = null;
    var stopFields = [];
    if (roadWidth == null) stopFields.push({ id: 'roadWidth', field: 'roadWidth', label: '현황 도로 폭·접도 길이(지목상 도로 포함)',
      reason: 'DataHub 지번 조회로는 접한 도로의 현황 폭·접도 길이를 확인하지 못했습니다. 건축법 §44 접도·§46 가각·대지 안의 공지 판정에 필요합니다.', axis: 2, tag: '[입지·도면 확인]' });
    if (districtUnitPlan) stopFields.push({ id: 'districtUnitDetail', field: 'districtUnitDetail', label: '지구단위계획 세부 고시값(건폐율·용적률·높이·층수)',
      reason: '지구단위계획구역 표기만 확인 — 구역 지침의 건폐율·용적률·높이·층수 고시값은 미확인입니다(조례 완화·고시 확인 필요).', axis: 3, tag: '[고시·공동부령 확인]' });
    if (raw.heightLimit == null) stopFields.push({ id: 'heightLimit', field: 'heightLimit', label: '가로구역 최고높이 고시',
      reason: '가로구역별 최고높이 지정·공고 값을 확인하지 못했습니다.', axis: 2, tag: '[입지·도면 확인]' });
    if (buildingAge == null) stopFields.push({ id: 'useAprDay', field: 'buildingAge', label: '건축물 사용승인일(노후도)',
      reason: '건축물대장 사용승인일을 확인하지 못해 경과연수(재건축 진단 연한 등)를 계산하지 못했습니다.', axis: 2, tag: '[입지·도면 확인]' });
    if (!zones.length) stopFields.push({ id: 'zones', field: 'zones', label: '용도지역', reason: '용도지역을 확인하지 못했습니다.', axis: 2, tag: '[입지·도면 확인]' });
    if (zones.length > 1 && zones.some(function (z) { return z.area == null; })) stopFields.push({ id: 'zoneAreas', field: 'zoneAreas', label: '복수 용도지역 구역별 편입면적',
      reason: '용도지역이 둘 이상이지만 구역별 면적이 없어 가중평균(국토계획법 §84·영 §94)을 계산할 수 없습니다.', axis: 2, tag: '[입지·도면 확인]' });
    return {
      address: raw.address || null, jibun: raw.jibun || null, pnu: raw.pnu || null,
      sido: raw.sido || null, sgg: raw.sgg || null, region: raw.region || null,
      siteArea: siteArea, zones: zones, zoneText: zones.map(function (z) { return z.name; }).join(', '),
      overlays: overlays, districtUnitPlan: districtUnitPlan, baseDate: baseDate,
      targetUse: targetUse || raw.targetUse || null, useAprDay: useAprDay || null, buildingAge: buildingAge,
      landPrice: raw.landPrice != null ? Number(raw.landPrice) : null,
      roadWidth: roadWidth,
      heightLimit: raw.heightLimit != null ? Number(raw.heightLimit) : null,
      buildingRegister: raw.buildingRegister || null, projectName: raw.projectName || null,
      caps: raw.caps && (raw.caps.bcr != null || raw.caps.far != null) ? { bcr: raw.caps.bcr != null ? Number(raw.caps.bcr) : null, far: raw.caps.far != null ? Number(raw.caps.far) : null, source: raw.caps.source || null } : null,
      surroundings: surroundings,
      stopFields: stopFields, provenance: null
    };
  }

  /* ── 공용: R-LAW / R-EX 렌더 조각 ─────────────────────────────────── */
  var ST_CLS = { PASS: 'pass', FAIL: 'fail', STOP: 'stop', NA: 'na' };
  function chip(st) { var s = String(st == null ? '' : st); var lbl = { PASS: '적합', FAIL: '불일치', STOP: '설계 반영', NA: '해당 없음' }; return '<span class="v2-b st-' + (ST_CLS[s] || 'na') + '">' + esc(lbl[s] || s || '—') + '</span>'; }
  function chipKr(st) { var m = { '통과': 'pass', '불일치': 'fail', '확인 필요': 'stop' }; var lbl = { '통과': '적합', '불일치': '불일치', '확인 필요': '설계 반영' }; return '<span class="v2-b st-' + (m[st] || 'na') + '">' + esc(lbl[st] || st || '—') + '</span>'; }

  function badgesHtml(rlaw) {
    if (!rlaw || !rlaw.rules) return '';
    return rlaw.rules.map(function (r) {
      var tip = r.id + ' ' + r.status + ' · ' + r.title + (r.message ? '\n' + r.message : '');
      return '<span class="v2-rb st-' + (ST_CLS[r.status] || 'na') + '" title="' + esc(tip) + '">' + esc(String(r.id).replace('R-LAW-', '')) + '</span>';
    }).join('');
  }

  function findingsHtml(r, friendly) {
    var fs = r.findings || [];
    if (!fs.length) return '';
    return '<ul class="v2-find">' + fs.map(function (f) {
      var t = friendly ? cleanUi(f.title || '') : (f.title || '');
      var m = friendly ? cleanUi(f.message || '') : (f.message || '');
      return '<li>' + chip(f.status) + ' <b>' + esc(t) + '</b> ' + esc(m) + '</li>';
    }).join('') + '</ul>';
  }
  function basisHtml(b, friendly) {
    if (!b) return '';
    var out = '';
    if (b.statutes && b.statutes.length) {
      out += '<ul class="v2-stat">' + b.statutes.map(function (s) {
        return '<li><span class="v2-kind">' + esc(s.kind || '') + '</span> ' + esc(s.name || '') + ' ' + esc(s.article || '') +
          (s.version ? ' <i>' + esc(s.version) + '</i>' : '') + (s.effective ? ' <span>시행 ' + esc(s.effective) + '</span>' : '') + '</li>';
      }).join('') + '</ul>';
    }
    if (b.tags && b.tags.length && !friendly) out += '<div class="v2-tags">' + b.tags.map(function (t) { return '<span>' + esc(t) + '</span>'; }).join('') + '</div>';
    if (b.quote) out += '<p class="v2-quote">' + esc(friendly ? cleanUi(b.quote) : b.quote) + '</p>';
    return out;
  }
  function stopItemHtml(s, friendly) {
    var items = (s.checkItems && s.checkItems.length) ? s.checkItems : [];
    var head = friendly ? cleanUi(s.ruleTitle || '') : (s.ruleId || '');
    var badge = friendly
      ? '<span class="v2-b st-stop">설계 반영</span>'
      : '<span class="v2-b st-stop">설계 반영</span> <span class="v2-stop-tag">' + esc(s.tag || '') + '</span> <span class="v2-stop-axis">' + esc(s.axisName || '') + '</span>';
    return '<li class="v2-stop"><div class="v2-stop-h">' + badge + '</div>' +
      '<div class="v2-stop-r"><b>' + esc(head) + '</b> ' + esc(cleanUi(s.reason || '')) + '</div>' +
      (items.length ? '<div class="v2-stop-c">확인할 항목: ' + items.map(function (x, i) { return '<span>' + (i + 1) + '. ' + esc(cleanUi(x)) + '</span>'; }).join(' ') + '</div>' : '') + '</li>';
  }
  function stopsBlock(stops, open) {
    if (!stops || !stops.length) return '<p class="v2-none">설계 단계 반영 항목이 없습니다.</p>';
    return '<details class="v2-stops"' + (open ? ' open' : '') + '><summary>설계 반영 ' + stops.length + '건 — [상태] [축·태그] [사유] [확인할 항목]</summary><ul class="v2-stoplist">' +
      stops.map(function (st) { return stopItemHtml(st, false); }).join('') + '</ul></details>';
  }
  function cardMiniHtml(c, friendly) {
    if (!c) return '';
    var link = c.link || {};
    var cps = c.checkPoints || [];
    var cu = function (x) { return friendly ? cleanUi(x) : x; };
    return '<div class="v2-cardmini">' +
      '<div><h5>① 근거 법조문</h5>' + basisHtml(c.basis, friendly) + '</div>' +
      '<div><h5>② 단계 간 연계 이유</h5><p class="v2-link"><b>' + esc(cu(link.fromStep || '')) + '</b> → <b>' + esc(cu(link.toStep || '')) + '</b></p><p>' + esc(cu(link.why || '')) + '</p>' +
        (link.sharedInputs && link.sharedInputs.length ? '<p class="v2-shared">공통 입력: ' + link.sharedInputs.map(function (x) { return esc(cu(x)); }).join(' · ') + '</p>' : '') + '</div>' +
      '<div><h5>③ 설계 시 확인 포인트</h5>' + (cps.length ? '<ul class="v2-cp">' + cps.map(function (p) {
        return '<li><span class="v2-stop-tag">' + esc(p.tag || '') + '</span> ' + esc(cu(p.what || p.reason || '')) + (p.how ? ' <i>→ ' + esc(cu(p.how)) + '</i>' : '') + '</li>';
      }).join('') + '</ul>' : '<p class="v2-none">없음</p>') + '</div>' +
      '</div>' + appliedHtml(c.appliedHere, friendly);
  }
  function appliedHtml(a, friendly) {
    if (!a) return '';
    var val = vstr(a.value);
    var cu = function (x) { return friendly ? cleanUi(x) : x; };
    return '<div class="v2-applied"><span class="v2-k">적용</span>' + (a.state ? chipStateKr(a.state) : '') +
      (val ? ' <b>' + esc(cu(val)) + '</b>' : '') + (a.note ? '<p>' + esc(cu(a.note)) + '</p>' : '') +
      (a.file ? '<span class="v2-meta">' + esc(a.file) + (a.sheet ? ' · ' + esc(a.sheet) : '') + (a.cells && a.cells.length ? ' · ' + esc(a.cells.join(', ')) : '') + '</span>' : '') + '</div>';
  }
  function chipStateKr(st) {
    var m = { '대상': 'pass', '비대상': 'na', '확인필요': 'stop', '확인 필요': 'stop' };
    var lbl = { '대상': '대상', '비대상': '해당 없음', '확인필요': '설계 반영', '확인 필요': '설계 반영' };
    return '<span class="v2-b st-' + (m[st] || 'na') + '">' + esc(lbl[st] || st) + '</span>';
  }

  function ruleHtml(r, friendly) {
    var short = cleanUi(String(r.message || '').replace(/\s+/g, ' '));
    if (short.length > 110) short = short.slice(0, 110) + '…';
    return '<details class="v2-rule" data-rid="' + esc(r.id) + '"><summary>' + chip(r.status) + (friendly ? '' : ' <code>' + esc(r.id) + '</code>') + ' <b>' + esc(friendly ? cleanUi(r.title || '') : (r.title || '')) + '</b><span class="v2-rmsg">' + esc(short) + '</span></summary>' +
      '<div class="v2-rbody">' + '<p class="v2-rfull">' + esc(cleanUi(r.message || '')) + '</p>' + findingsHtml(r, friendly) +
      '<div class="v2-sub"><h5>근거</h5>' + basisHtml(r.basis, friendly) + '</div>' +
      (r.stops && r.stops.length ? '<div class="v2-sub"><h5>설계 단계 반영</h5><ul class="v2-stoplist">' + r.stops.map(function (st) { return stopItemHtml(st, friendly); }).join('') + '</ul></div>' : '') +
      (r.card ? (friendly ? (r.card.checkPoints && r.card.checkPoints.length ? '<div class="v2-sub"><h5>실무 확인 포인트</h5>' + lawCheckPointsHtml(r.card) + '</div>' : '') : '<div class="v2-sub"><h5>학습 카드</h5>' + cardMiniHtml(r.card, false) + '</div>') : '') + '</div></details>';
  }
  function rlawSummaryHtml(l) {
    var s = l.summary || {};
    return '<div class="v2-sumline"><span class="v2-stat"><b>' + (s.total || 16) + '</b> 규칙</span>' +
      '<span class="v2-stat st-pass"><b>' + (s.pass || 0) + '</b> PASS</span><span class="v2-stat st-fail"><b>' + (s.fail || 0) + '</b> FAIL</span>' +
      '<span class="v2-stat st-stop"><b>' + (s.stop || 0) + '</b> STOP</span><span class="v2-stat st-na"><b>' + (s.na || 0) + '</b> NA</span>' +
      '<span class="v2-stat"><b>' + ((l.stops || []).length) + '</b> 안전 멈춤</span>' +
      '<span class="v2-meta">' + esc(l.engine || '') + ' · 기준일 ' + esc(l.baseDate || '') + '</span></div>';
  }
  function rlawBlock(l, opts) {
    opts = opts || {};
    if (!l) return '';
    var html = rlawSummaryHtml(l);
    if (l.snapshot && l.snapshot.lines && l.snapshot.lines.length) {
      html += '<details class="v2-snap"><summary>기준 스냅샷 3줄 (기준 시점 · 상위법 버전 · 조례)</summary><ul>' + l.snapshot.lines.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul></details>';
    }
    if (opts.stopsOpen) html += stopsBlock(l.stops, true);
    else if (l.stops && l.stops.length) html += stopsBlock(l.stops, false);
    html += '<div class="v2-rules">' + (l.rules || []).map(ruleHtml).join('') + '</div>';
    return html;
  }
  function cardsHtml(l) {
    if (!l || !l.cards) return '';
    return '<div class="v2-cards">' + l.cards.map(function (c) {
      return '<details class="v2-cardx"><summary>' + chipStateKr(c.state) + ' <code>' + esc(c.ruleId) + '</code> <b>' + esc(c.title || '') + '</b>' +
        '<span class="v2-cid">' + esc(c.cardId || '') + '</span></summary>' + cardMiniHtml(c) + '</details>';
    }).join('') + '</div>';
  }

  /* ── R-EX(1차) 렌더 ──────────────────────────────────────────────── */
  function rexBlock(rex) {
    if (!rex) return '';
    if (!rex.ok) return '<p class="v2-err">R-EX 분석 실패: ' + esc(rex.error || '알 수 없는 오류') + '</p>';
    var s = rex.summary || {};
    var meta = rex.meta || {};
    var html = '<div class="v2-sumline"><span class="v2-stat"><b>' + (s.total || 0) + '</b> 항목</span>' +
      '<span class="v2-stat st-pass"><b>' + (s.pass || 0) + '</b> 통과</span><span class="v2-stat st-fail"><b>' + (s.fail || 0) + '</b> 불일치</span>' +
      '<span class="v2-stat st-stop"><b>' + (s.need || 0) + '</b> 확인 필요</span>' +
      '<span class="v2-meta">R-EX v' + esc(meta.engine || '') + ' · 기준일 ' + esc(meta.baseDate || '') + ' · 시트 ' + (rex.sheets || []).length + '장 · 주 개요 「' + esc(rex.primary || '—') + '」' +
      (meta.region ? ' · 지역 ' + esc(meta.region) : '') + '</span></div>';
    if (rex.sheets && rex.sheets.length) {
      html += '<div class="v2-sheets">' + rex.sheets.map(function (sh) {
        return '<span class="v2-sheet' + (sh.name === rex.primary ? ' on' : '') + '">' + esc(sh.name) + ' <i>' + esc(sh.role || '') + (sh.hidden && sh.hidden !== 'visible' ? ' · ' + esc(sh.hidden) : '') + '</i></span>';
      }).join('') + '</div>';
    }
    if ((rex.errors || []).length) {
      html += '<details class="v2-errbox" open><summary>수식 오류값 ' + rex.errors.length + '칸 (#REF! · #DIV/0! 등)</summary><ul>' + rex.errors.slice(0, 40).map(function (e) {
        return '<li>' + esc(e.sheet) + '!' + esc(e.cell) + ' — ' + esc(e.err) + '</li>';
      }).join('') + (rex.errors.length > 40 ? '<li>… 외 ' + (rex.errors.length - 40) + '칸</li>' : '') + '</ul></details>';
    }
    var order = { '불일치': 0, '확인 필요': 1, '통과': 2 };
    var checks = (rex.checks || []).slice().sort(function (a, b) { return (order[a.status] == null ? 9 : order[a.status]) - (order[b.status] == null ? 9 : order[b.status]); });
    html += '<div class="v2-rules">' + checks.map(function (c) {
      var extra = '';
      if (c.expected != null || c.diff != null) extra += '<div class="v2-kv"><span>값</span><b>' + esc(vstr(c.value)) + '</b><span>기대</span><b>' + esc(vstr(c.expected)) + '</b><span>차이</span><b>' + esc(vstr(c.diff)) + '</b></div>';
      if (c.cells && c.cells.length && typeof c.cells[0] === 'object') {
        extra += '<ul class="v2-cells">' + c.cells.slice(0, 20).map(function (x) {
          return '<li>' + esc(x.sheet || '') + '!' + esc(x.cell || '') + (x.err ? ' — ' + esc(x.err) : '') + (x.item ? ' (' + esc(x.item) + ')' : '') + '</li>';
        }).join('') + '</ul>';
      }
      return '<details class="v2-rule" data-rid="' + esc(c.id) + '"><summary>' + chipKr(c.status) + ' <code>' + esc(c.id) + '</code> <b>' + esc(c.title || '') + '</b><span class="v2-rmsg">' + esc(c.message || '') + '</span></summary>' +
        '<div class="v2-rbody"><p class="v2-rfull">' + esc(c.message || '') + '</p>' + extra + '</div></details>';
    }).join('') + '</div>';
    return html;
  }

  /* ── CSS ─────────────────────────────────────────────────────────── */
  var CSS = `
#planModeBar{display:none}
html body.planmode #planModeBar{display:flex;align-items:center;gap:0;max-width:1480px;width:100%;height:38px;overflow:hidden;margin:0 auto;padding:6px max(16px,env(safe-area-inset-left,0px)) 0;box-sizing:border-box}
#planModeBar .pmb-l{font-family:var(--f-mono);font-size:11.5px;letter-spacing:.14em;text-transform:uppercase;color:var(--sw-mut);margin-right:12px;white-space:nowrap}
#planModeBar button{appearance:none;border:1px solid var(--sw-ink);background:var(--rv-paper);color:var(--sw-ink);font-size:12px;font-weight:600;padding:5px 14px;cursor:pointer;margin-right:-1px;display:flex;align-items:center;gap:6px;line-height:1.4}
#planModeBar button small{font-family:var(--f-mono);font-size:8.5px;letter-spacing:.04em;color:var(--sw-mut);font-weight:400}
#planModeBar button[aria-selected="true"]{background:var(--sw-ink);color:var(--rv-paper)}
#planModeBar button[aria-selected="true"] small{color:rgba(247,246,242,.72)}
#plan3Root{width:100%;box-sizing:border-box;min-height:0;padding:8px max(16px,env(safe-area-inset-left,0px)) 28px;max-width:1480px;margin:0 auto;overflow:auto;height:100%}
.v2-p3{display:flex;flex-direction:column;gap:12px;font-size:12.5px;color:var(--sw-ink)}
.v2-kick{font-family:var(--f-mono);font-size:8.5px;letter-spacing:.13em;text-transform:uppercase;color:var(--sw-mut);display:flex;align-items:center;gap:7px}
.v2-kick .dot{width:5px;height:5px;background:var(--sw-acc);display:inline-block;flex:none}
.v2-p3 h1{font-size:24px;font-weight:700;letter-spacing:-.04em;margin:3px 0 2px;line-height:1.15}
.v2-p3 .v2-lead{margin:0;color:var(--sw-mut);font-size:12.5px;max-width:110ch}
.v2-p3bar{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;margin-top:8px}
.v2-p3note{font-size:11.5px;color:var(--sw-mut)}
.v2-card{background:var(--rv-paper);border:1px solid var(--sw-ink);padding:16px 18px}
.v2-card>h2{font-size:13px;letter-spacing:.01em;margin:0 0 12px;display:flex;align-items:center;gap:8px;font-weight:700}
.v2-card>h2 .num{font-family:var(--f-mono);font-size:9.5px;border:1px solid var(--sw-ink);padding:1px 5px;letter-spacing:.06em}
.v2-card>h2 .v2-h2s{font-weight:400;color:var(--sw-mut);font-size:11px;margin-left:4px}
.v2-row{display:flex;flex-wrap:wrap;gap:8px 10px;align-items:flex-end}
.v2-f{display:flex;flex-direction:column;gap:3px;font-size:11px;color:var(--sw-mut);flex:1 1 140px;min-width:0}
.v2-f.grow2{flex:2 1 320px}
.v2-f b{font-weight:600;color:var(--sw-ink)}
.v2-f input,.v2-f select{width:100%;min-height:32px;border:1px solid var(--sw-hair);background:#fff;color:var(--sw-ink);padding:4px 8px;font-size:12.5px;font-weight:500}
.v2-f input:focus,.v2-f select:focus{outline:1.5px solid var(--sw-acc);outline-offset:0}
.v2-msg{font-size:11.5px;margin:8px 0 0;color:var(--sw-mut)}
.v2-msg.ok{color:var(--sw-ink)} .v2-msg.err{color:var(--warn)}
.v2-mock{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}
.v2-mock>span{font-size:11.5px;color:var(--sw-mut);align-self:center;margin-right:2px}
.v2-mock button{appearance:none;border:1px solid var(--sw-hair);background:#fff;color:var(--sw-ink);padding:5px 9px;cursor:pointer;text-align:left;line-height:1.3;font-size:11px}
.v2-mock button b{display:block;font-size:11.5px;font-weight:600}
.v2-mock button i{font-style:normal;color:var(--sw-mut);font-family:var(--f-mono);font-size:9.5px}
.v2-mock button:hover{border-color:var(--sw-ink)}
.v2-mock button.on{border-color:var(--sw-ink);box-shadow:inset 0 0 0 1px var(--sw-ink)}
.v2-man{margin-top:12px;border-top:1px solid var(--sw-hair2);padding-top:10px}
.v2-man summary{cursor:pointer;font-size:11.5px;font-weight:600;color:var(--sw-ink);margin-bottom:6px}
.v2-zrow{display:flex;gap:6px;align-items:center;margin-top:6px}
.v2-zrow select{flex:1 1 auto}
.v2-zrow input{flex:0 0 120px}
.v2-x{border:1px solid var(--sw-hair);background:transparent;width:26px;height:26px;cursor:pointer;line-height:1}
.v2-act{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:12px;border-top:1px solid var(--sw-hair2);padding-top:12px}
.v2-act .btn.pri{background:var(--sw-ink);border-color:var(--sw-ink);color:var(--rv-paper);font-weight:600;padding:7px 16px;font-size:12.5px}
.v2-act .v2-note{font-size:11.5px;color:var(--sw-mut)}
.v2-bd{display:inline-flex;align-items:center;gap:6px;font-size:11px;color:var(--sw-mut);font-family:var(--f-mono);letter-spacing:.02em}
.v2-bd input{font-family:var(--f-mono);border:1px solid var(--sw-hair);background:#fff;padding:3px 6px;font-size:11.5px;min-height:28px}
.v2-stops{margin:12px 0 0;border:1px solid var(--sw-hair);background:#fff;padding:8px 10px}
.v2-stops>summary{cursor:pointer;font-size:11.5px;font-weight:600}
.v2-stoplist{list-style:none;margin:8px 0 0;padding:0;display:flex;flex-direction:column;gap:8px}
.v2-stop{border-left:3px solid var(--sw-acc);padding:2px 0 2px 9px}
.v2-stop-h{display:flex;flex-wrap:wrap;gap:6px;align-items:center;font-size:11px}
.v2-stop-tag{font-family:var(--f-mono);font-size:11px;border:1px solid var(--sw-hair);padding:0 5px;color:var(--sw-ink);white-space:nowrap}
.v2-stop-axis{color:var(--sw-mut);font-size:11.5px}
.v2-stop-r{font-size:11.5px;margin-top:2px}
.v2-stop-c{font-size:11px;color:var(--sw-mut);margin-top:1px}
.v2-stop-c span{margin-right:8px}
.v2-sumline{display:flex;flex-wrap:wrap;gap:6px;align-items:stretch;margin:0 0 10px}
.v2-stat{border:1px solid var(--sw-hair);background:#fff;padding:4px 9px;font-size:11.5px;color:var(--sw-mut);display:flex;align-items:baseline;gap:5px}
.v2-stat b{font-family:var(--f-mono);font-size:14px;color:var(--sw-ink);font-weight:600}
.v2-stat.st-fail b{color:var(--warn)} .v2-stat.st-stop b{color:var(--sw-acc-text,#C23C16)}
.v2-stat.st-pass{border-color:var(--sw-ink)}
.v2-meta{font-family:var(--f-mono);font-size:11px;color:var(--sw-mut);align-self:center;margin-left:4px}
.v2-altgrid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
@media(max-width:980px){.v2-altgrid{grid-template-columns:1fr}}
.v2-alt{border:1px solid var(--sw-ink);background:#fff;display:flex;flex-direction:column;min-width:0}
.v2-alt.on{box-shadow:inset 0 0 0 2px var(--sw-ink)}
.v2-alt header{display:flex;align-items:baseline;gap:8px;padding:9px 12px 0}
.v2-altk{font-family:var(--f-mono);font-size:11px;letter-spacing:.08em;background:var(--sw-ink);color:var(--rv-paper);padding:1px 7px}
.v2-alt h3{margin:0;font-size:13.5px;font-weight:700;letter-spacing:-.02em}
.v2-conc{margin:6px 12px 0;font-size:11px;color:var(--sw-mut);line-height:1.5;min-height:49px}
.v2-kpis{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:1px;background:var(--sw-hair2);border-top:1px solid var(--sw-hair2);border-bottom:1px solid var(--sw-hair2);margin:8px 0 0}
.v2-kpis div{background:#fff;padding:6px 8px 5px;min-width:0}
.v2-kpis dt{font-family:var(--f-mono);font-size:8.5px;letter-spacing:.06em;color:var(--sw-mut);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.v2-kpis dd{margin:1px 0 0;font-family:var(--f-mono);font-size:13px;font-weight:600;letter-spacing:-.02em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.v2-kpis dd u{text-decoration:none;font-size:11.5px;color:var(--sw-mut);font-weight:400;margin-left:2px}
.v2-badges{display:flex;flex-wrap:wrap;gap:3px;padding:8px 12px 0}
.v2-rb{font-family:var(--f-mono);font-size:11.5px;width:22px;height:20px;display:inline-flex;align-items:center;justify-content:center;border:1px solid transparent;cursor:default}
.v2-altsum{padding:5px 12px 0;font-family:var(--f-mono);font-size:9.5px;color:var(--sw-mut)}
.v2-altfoot{margin-top:auto;padding:10px 12px 12px;display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.v2-altfoot .btn.pri{background:var(--sw-ink);border-color:var(--sw-ink);color:var(--rv-paper);font-weight:600}
.v2-b{font-family:var(--f-mono);font-size:11.5px;letter-spacing:.04em;padding:1px 5px;border:1px solid transparent;white-space:nowrap;display:inline-block;line-height:1.5}
.v2-b.st-pass{background:var(--sw-ink);color:var(--rv-paper)}
.v2-b.st-fail{background:var(--warn);color:#fff}
.v2-b.st-stop{background:#FBEDE7;color:var(--warn);border-color:var(--warn)}
.v2-b.st-na{background:transparent;color:var(--sw-mut);border-color:var(--sw-hair);border-style:dashed}
.v2-rb.st-pass{background:var(--sw-ink);color:var(--rv-paper)}
.v2-rb.st-fail{background:var(--warn);color:#fff}
.v2-rb.st-stop{background:#FBEDE7;color:var(--warn);border-color:var(--warn)}
.v2-rb.st-na{color:var(--sw-mut);border-color:var(--sw-hair);border-style:dashed}
.v2-legend{display:flex;gap:10px;align-items:center;flex-wrap:wrap;font-size:11.5px;color:var(--sw-mut);margin:0 0 8px}
.v2-legend .v2-b{margin-right:3px}
.v2-tblwrap{overflow-x:auto}
table.v2-cmp{border-collapse:collapse;width:100%;font-size:11.5px}
table.v2-cmp th,table.v2-cmp td{border-bottom:1px solid var(--sw-hair2);padding:5px 8px;text-align:left;vertical-align:top;white-space:nowrap}
table.v2-cmp th{font-family:var(--f-mono);font-size:9.5px;letter-spacing:.05em;color:var(--sw-mut);border-bottom:1px solid var(--sw-ink);font-weight:500}
table.v2-cmp td.n{font-family:var(--f-mono);text-align:right}
table.v2-cmp td.w{white-space:normal;min-width:130px}
table.v2-cmp tr.grp td{border-top:1px solid var(--sw-hair);font-family:var(--f-mono);font-size:11.5px;letter-spacing:.08em;color:var(--sw-mut);padding-top:9px}
table.v2-cmp tr.key td{background:#fff}
table.v2-cmp td.k{font-weight:600}
table.v2-cmp td.note{color:var(--sw-mut);font-size:11.5px;white-space:normal;max-width:220px}
.v2-tabs{display:flex;flex-wrap:wrap;gap:0;border-bottom:1px solid var(--sw-ink);margin:0 0 10px}
.v2-tabs button{appearance:none;border:0;background:transparent;padding:6px 14px;font-size:11.5px;color:var(--sw-mut);cursor:pointer;position:relative;font-weight:500}
.v2-tabs button[aria-selected="true"]{color:var(--sw-ink);font-weight:700}
.v2-tabs button[aria-selected="true"]::after{content:"";position:absolute;left:0;right:0;bottom:-1px;height:2px;background:var(--sw-acc)}
.v2-tabs button:hover{color:var(--sw-ink)}
.v2-tabs .v2-tabsp{flex:1}
.v2-dhead{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:8px}
.v2-dhead h2{margin:0;font-size:13px;display:flex;align-items:center;gap:8px}
.v2-dhead .v2-altbtn{appearance:none;border:1px solid var(--sw-hair);background:#fff;font-family:var(--f-mono);font-size:11.5px;padding:3px 10px;cursor:pointer}
.v2-dhead .v2-altbtn[aria-pressed="true"]{background:var(--sw-ink);color:var(--rv-paper);border-color:var(--sw-ink)}
.v2-rules{display:flex;flex-direction:column;gap:0}
details.v2-rule{border-bottom:1px solid var(--sw-hair2)}
details.v2-rule>summary{display:flex;align-items:center;gap:7px;padding:6px 2px;cursor:pointer;font-size:11.5px;list-style:none}
details.v2-rule>summary::-webkit-details-marker{display:none}
details.v2-rule>summary::before{content:"▸";font-size:11.5px;color:var(--sw-mut);width:9px;flex:none}
details.v2-rule[open]>summary::before{content:"▾"}
details.v2-rule summary code{font-family:var(--f-mono);font-size:11px;color:var(--sw-mut)}
details.v2-rule summary b{font-weight:600;white-space:nowrap}
.v2-rmsg{color:var(--sw-mut);font-size:11.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;flex:1}
.v2-rbody{padding:2px 2px 12px 18px;font-size:11.5px}
.v2-rfull{margin:0 0 6px;color:var(--sw-ink);white-space:pre-wrap}
.v2-find{margin:0 0 8px;padding:0;list-style:none;display:flex;flex-direction:column;gap:3px}
.v2-sub{margin-top:8px}
.v2-sub h5,.v2-cardmini h5{margin:0 0 4px;font-family:var(--f-mono);font-size:9.5px;letter-spacing:.08em;color:var(--sw-mut);font-weight:500}
.v2-stat{list-style:none}
ul.v2-stat{margin:0 0 4px;padding:0;display:flex;flex-direction:column;gap:2px;font-size:11px}
.v2-kind{font-family:var(--f-mono);font-size:11.5px;border:1px solid var(--sw-hair);padding:0 4px;color:var(--sw-mut)}
.v2-stat i{font-style:normal;color:var(--sw-mut)}
.v2-stat span{color:var(--sw-mut)}
.v2-tags{display:flex;gap:4px;flex-wrap:wrap;margin:4px 0}
.v2-tags span{font-family:var(--f-mono);font-size:9.5px;border:1px solid var(--sw-hair);padding:0 5px}
.v2-quote{margin:4px 0 0;font-size:11px;color:var(--sw-mut)}
.v2-snap{margin:0 0 8px;font-size:11px}
.v2-snap summary{cursor:pointer;color:var(--sw-mut)}
.v2-snap ul{margin:4px 0 0;padding-left:16px}
.v2-cardmini{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;border:1px solid var(--sw-hair);background:#fff;padding:10px 12px}
@media(max-width:980px){.v2-cardmini{grid-template-columns:1fr}}
.v2-cardmini p{margin:0 0 4px}
.v2-link{font-size:11px}
.v2-shared{color:var(--sw-mut);font-size:11.5px}
ul.v2-cp{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:4px;font-size:11px}
ul.v2-cp i{font-style:normal;color:var(--sw-mut)}
.v2-applied{padding:8px 12px;border:1px solid var(--sw-hair);border-top:0;background:#fff;font-size:11px}
.v2-applied .v2-k{font-family:var(--f-mono);font-size:11.5px;letter-spacing:.08em;color:var(--sw-mut);margin-right:6px}
.v2-applied p{margin:4px 0 0;color:var(--sw-mut);font-size:11.5px}
.v2-cardx{border-bottom:1px solid var(--sw-hair2)}
.v2-cardx>summary{display:flex;align-items:center;gap:7px;padding:6px 2px;cursor:pointer;font-size:11.5px;list-style:none}
.v2-cardx>summary::-webkit-details-marker{display:none}
.v2-cardx>summary::before{content:"▸";font-size:11.5px;color:var(--sw-mut);width:9px}
.v2-cardx[open]>summary::before{content:"▾"}
.v2-cardx summary code{font-family:var(--f-mono);font-size:11px;color:var(--sw-mut)}
.v2-cid{margin-left:auto;font-family:var(--f-mono);font-size:11.5px;color:var(--sw-mut)}
.v2-cards>div, .v2-cardx>div{border:1px solid var(--sw-hair);border-top:0}
.v2-err{color:var(--warn);font-size:12px}
.v2-none{color:var(--sw-mut);font-size:11px;margin:4px 0}
.v2-kv{display:flex;gap:6px 10px;flex-wrap:wrap;font-size:11px;color:var(--sw-mut);margin:4px 0}
.v2-kv b{color:var(--sw-ink);font-family:var(--f-mono);font-weight:500}
ul.v2-cells{margin:4px 0 0;padding-left:16px;font-size:11.5px;color:var(--sw-mut)}
.v2-sheets{display:flex;flex-wrap:wrap;gap:4px;margin:0 0 8px}
.v2-sheet{font-size:11px;border:1px solid var(--sw-hair);padding:1px 6px;color:var(--sw-mut)}
.v2-sheet.on{border-color:var(--sw-ink);color:var(--sw-ink);font-weight:600}
.v2-sheet i{font-style:normal;color:var(--sw-mut);font-weight:400}
.v2-errbox{margin:0 0 8px;font-size:11px;border:1px solid var(--warn);background:#FBEDE7;padding:6px 9px}
.v2-errbox summary{cursor:pointer;font-weight:600;color:var(--warn)}
.v2-errbox ul{margin:4px 0 0;padding-left:16px}
.v2-p3note4{margin:0 0 8px;padding:7px 12px;border:1px solid var(--sw-ink);background:#fff;font-size:11.5px;color:var(--sw-ink)}
.v2-p3note4 .v2-k{font-family:var(--f-mono);font-size:11.5px;letter-spacing:.08em;color:var(--sw-mut);margin-right:6px}
/* ── 2단계 통합 검토 블록 ── */
#engReview{margin:6px 0 10px;border:1px solid var(--sw-ink);background:var(--rv-paper);padding:12px 14px 10px}
.v2-erh{display:flex;flex-wrap:wrap;align-items:flex-end;gap:8px 14px;border-bottom:1px solid var(--sw-ink);padding-bottom:8px;margin-bottom:8px}
.v2-erh h3{margin:2px 0 0;font-size:15px;font-weight:700;letter-spacing:-.02em}
.v2-erh h3 small{font-weight:400;color:var(--sw-mut);font-size:11px;font-family:var(--f-mono);margin-left:6px}
.v2-ertools{margin-left:auto;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.v2-ertools .btn.pri{background:var(--sw-ink);border-color:var(--sw-ink);color:var(--rv-paper);font-weight:600}
.v2-erfiles{display:flex;flex-wrap:wrap;gap:4px;margin:0 0 8px}
.v2-erfiles button{appearance:none;border:1px solid var(--sw-hair);background:#fff;padding:3px 9px;font-size:11px;cursor:pointer;color:var(--sw-ink)}
.v2-erfiles button[aria-selected="true"]{border-color:var(--sw-ink);background:var(--sw-ink);color:var(--rv-paper);font-weight:600}
.v2-erbody{max-height:none}
.v2-loading{padding:10px 0;font-size:12px;color:var(--sw-mut)}
.v2-er{font-size:12px}
/* ── 통합 v2 위자드 (2026-12-20) — 4단계 · 간편 결과 ── */
#planRoot .v2-steptabs{display:flex;flex-wrap:wrap;gap:0;border-bottom:1px solid var(--sw-ink,#141413);margin:6px 0 14px}
#planRoot .v2-steptabs button{appearance:none;border:0;background:transparent;padding:8px 14px 9px;font-size:13px;color:var(--sw-mut,#4A4842);cursor:pointer;display:flex;align-items:center;gap:6px;font-weight:500;border-bottom:2px solid transparent;margin-bottom:-1px}
#planRoot .v2-steptabs button i{font-style:normal;font-family:var(--f-mono,monospace);font-size:10.5px;width:18px;height:18px;border-radius:999px;border:1px solid currentColor;display:inline-flex;align-items:center;justify-content:center;line-height:1}
#planRoot .v2-steptabs button.done{color:var(--sw-ink,#141413)}
#planRoot .v2-steptabs button.done i{background:var(--sw-ink,#141413);color:#fff;border-color:var(--sw-ink,#141413)}
#planRoot .v2-steptabs button[aria-selected="true"]{color:var(--sw-ink,#141413);font-weight:700;border-bottom-color:var(--sw-acc,#E04E26)}
#planRoot .v2-steptabs button[aria-selected="true"] i{background:var(--sw-acc,#E04E26);border-color:var(--sw-acc,#E04E26);color:#fff}
#planRoot .v2-subh{display:flex;align-items:baseline;gap:8px;font-size:13.5px;font-weight:700;margin:20px 0 8px;color:var(--sw-ink,#141413);border-top:1px solid var(--ap-line,rgba(20,20,19,.1));padding-top:12px}
#planRoot .v2-subh:first-child{border-top:0;padding-top:0;margin-top:4px}
#planRoot .v2-subh span{font-weight:400;font-size:11.5px;color:var(--sw-mut,#4A4842)}
#planRoot .p3c{background:transparent;border:0;border-radius:0;box-shadow:none;padding:0;margin:0 0 6px}
#planRoot .p3c-top{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:0 0 10px}
#planRoot .p3c-lab{font-size:15px;font-weight:700;letter-spacing:-.02em}
#planRoot .p3c-sel{font-size:12.5px;color:var(--sw-mut,#4A4842)}
#planRoot .p3c-date{margin-left:auto;display:flex;align-items:center;gap:6px;font-size:12px;color:var(--sw-mut,#4A4842)}
#planRoot .p3c-date input{width:auto;min-height:30px;height:30px;padding:2px 10px;border-radius:999px;font-size:12px;border:1px solid var(--ap-line,rgba(20,20,19,.1));background:#fff;color:var(--sw-ink,#141413)}
#planRoot .p3c-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
#planRoot .p3c-row input[type=text]{flex:1 1 280px;width:auto;text-align:left;font-size:15px;min-height:44px;border-radius:12px}
#planRoot .p3c-row select{flex:0 1 140px;width:auto;font-size:13.5px;min-height:44px;border-radius:12px}
#planRoot .p3c-row .btn{border-radius:999px;padding:0 16px;min-height:44px;font-size:13.5px;white-space:nowrap}
#planRoot .p3c-row .btn.pri{background:var(--sw-ink,#141413);border-color:var(--sw-ink,#141413);color:var(--rv-paper,#F7F6F2);font-weight:600}
#planRoot .p3c-mock{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:12px}
#planRoot .p3c-mock>span{font-size:12px;color:var(--sw-mut,#4A4842);margin-right:4px;white-space:nowrap}
#planRoot .p3c-mock>span i{font-style:normal;color:var(--sw-mut,#4A4842);font-size:11px}
#planRoot .p3c-mock button{appearance:none;border:1px solid var(--ap-line,rgba(20,20,19,.1));border-radius:999px;background:#fff;color:var(--sw-mut,#4A4842);padding:6px 12px;font-size:12px;cursor:pointer;line-height:1.35;transition:border-color .2s var(--ap-ease,cubic-bezier(.22,1,.36,1)),background .2s,color .2s}
#planRoot .p3c-mock button:hover{border-color:var(--sw-ink,#141413);color:var(--sw-ink,#141413)}
#planRoot .p3c-mock button.on{background:var(--sw-ink,#141413);border-color:var(--sw-ink,#141413);color:#fff;font-weight:600}
#planRoot .p3c-msg{margin:8px 0 0;font-size:12.5px;color:var(--sw-mut,#4A4842)}
#planRoot .p3c-msg.ok{color:var(--sw-ink,#141413);font-weight:600}
#planRoot .p3c-msg.err{color:var(--warn,#a1401b);font-weight:600}
#planRoot .p3c-msg[hidden]{display:none}
#planRoot .p3c-man{margin:10px 0 0;border-top:1px solid var(--ap-line,rgba(20,20,19,.1));padding-top:8px}
#planRoot .p3c-man>summary{cursor:pointer;font-size:13px;font-weight:600;padding:2px 0;color:var(--sw-mut,#4A4842)}
#planRoot .p3c-man[open]>summary{color:var(--sw-ink,#141413);margin-bottom:8px}
#planRoot .p3c-man input[type=date]{border:1px solid var(--ap-line,rgba(20,20,19,.1));border-radius:10px;padding:8px 11px;font-size:14px;min-height:40px;background:#fff;color:var(--rv-in-ink,#141413)}
#planRoot .p3c-z{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:10px}
#planRoot .p3c-zl{font-size:13px;color:var(--sw-mut,#4A4842);margin-right:2px}
#planRoot .p3c-z .v2-zrow{margin:0}
#planRoot .p3c-z .v2-zrow select{width:auto;flex:0 0 auto;max-width:220px}
#planRoot .p3c-z .v2-zrow input{width:120px;flex:0 0 120px}
#planRoot .p3c-z .btn{border-radius:999px}
#planRoot .p3c-z .v2-x{border-radius:8px}
#planRoot .p3c-manact{margin-top:10px;display:flex;justify-content:flex-end}
#planRoot .p3c-manact .btn{border-radius:999px;background:var(--sw-ink,#141413);border-color:var(--sw-ink,#141413);color:var(--rv-paper,#F7F6F2);font-weight:600;padding:7px 18px;font-size:13.5px}
#planRoot .v2-zrow select{width:auto}
#planRoot .v2-zrow input{width:120px}
#planRoot .v2-scnwrap{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:16px;border-top:1px solid var(--ap-line,rgba(20,20,19,.1));padding-top:10px}
#planRoot .v2-scnlab{font-size:11.5px;color:var(--sw-mut,#4A4842);font-family:var(--f-mono,monospace);letter-spacing:.06em}
#planRoot .v2-scnwrap .w2tabs{margin:0}
#planRoot .v2-altpick{margin:0 0 16px}
#planRoot .v2-altpick-h{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;margin:0 0 8px}
#planRoot .v2-altpick-h b{font-size:13.5px}
#planRoot .v2-altpick-h span{font-size:11.5px;color:var(--sw-mut,#4A4842)}
#planRoot .v2-altgrid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
@media(max-width:980px){#planRoot .v2-altgrid{grid-template-columns:1fr}}
#planRoot .p3s-card{appearance:none;text-align:left;border:1px solid var(--ap-line,rgba(20,20,19,.1));border-radius:16px;background:#fff;padding:12px 14px;cursor:pointer;display:flex;flex-direction:column;gap:8px;font:inherit;color:inherit;transition:border-color .2s var(--ap-ease,cubic-bezier(.22,1,.36,1)),box-shadow .2s,transform .2s}
#planRoot .p3s-card:hover{border-color:var(--sw-ink,#141413);transform:translateY(-1px)}
#planRoot .p3s-card.on{border-color:var(--sw-ink,#141413);box-shadow:inset 0 0 0 1.5px var(--sw-ink,#141413)}
#planRoot .p3s-card-h{display:flex;align-items:center;gap:8px}
#planRoot .p3s-k{font-family:var(--f-mono,monospace);font-size:11px;font-weight:700;background:var(--sw-ink,#141413);color:#fff;border-radius:999px;padding:2px 9px}
#planRoot .p3s-card-h b{font-size:14px;letter-spacing:-.02em}
#planRoot .p3s-kpis{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px 10px}
#planRoot .p3s-kpis span{display:flex;flex-direction:column;gap:1px;min-width:0}
#planRoot .p3s-kpis i{font-style:normal;font-size:11px;color:var(--sw-mut,#4A4842)}
#planRoot .p3s-kpis span:last-child:nth-child(odd){grid-column:1/-1}
#planRoot .p3s-kpis b{font-size:14px;font-weight:700;letter-spacing:-.02em;white-space:nowrap}
#planRoot .p3s-kpis u{text-decoration:none;font-size:11px;font-weight:400;color:var(--sw-mut,#4A4842);margin-left:2px}
#planRoot .p3s-card-f{font-size:11.5px;color:var(--sw-mut,#4A4842);font-family:var(--f-mono,monospace)}
#planRoot .v2-surrstrip{display:flex;align-items:center;flex-wrap:wrap;gap:6px;margin:10px 0 0;font-size:12px;color:var(--sw-ink,#141413)}
#planRoot .v2-surrstrip-h{font-family:var(--f-mono,monospace);font-size:10.5px;letter-spacing:.06em;color:var(--sw-mut,#4A4842);margin-right:2px}
#planRoot .v2-surrbit{border:1px solid var(--ap-line,rgba(20,20,19,.1));border-radius:999px;padding:3px 10px;background:#fff;font-size:11.5px}
#planRoot .v2-rt-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap;margin:0 0 10px}
#planRoot .v2-kick{font-family:var(--f-mono,monospace);font-size:10px;letter-spacing:.13em;text-transform:uppercase;color:var(--sw-mut,#4A4842);display:flex;align-items:center;gap:7px}
#planRoot .v2-kick .dot{width:5px;height:5px;background:var(--sw-acc,#E04E26);display:inline-block;flex:none}
#planRoot .v2-rt-title{font-size:22px;font-weight:700;letter-spacing:-.04em;margin:4px 0 2px;line-height:1.2}
#planRoot .v2-rt-sub{margin:0;font-size:12.5px;color:var(--sw-mut,#4A4842)}
#planRoot .v2-rt-act{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-left:auto}
#planRoot .p3s-altbtn{appearance:none;border:1px solid var(--ap-line,rgba(20,20,19,.1));border-radius:999px;background:#fff;padding:5px 14px;font-size:12.5px;font-weight:600;color:var(--sw-mut,#4A4842);cursor:pointer;transition:background .2s,color .2s,border-color .2s}
#planRoot .p3s-altbtn:hover{border-color:var(--sw-ink,#141413);color:var(--sw-ink,#141413)}
#planRoot .p3s-altbtn[aria-pressed="true"]{background:var(--sw-ink,#141413);border-color:var(--sw-ink,#141413);color:#fff}
#planRoot .p3s-apply{border-radius:999px;background:var(--sw-acc,#E04E26);border-color:var(--sw-acc,#E04E26);color:#fff;font-weight:600;padding:8px 18px;font-size:13.5px}
#planRoot .v2-rt-kpis{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:1px;background:var(--ap-line,rgba(20,20,19,.12));border:1px solid var(--ap-line,rgba(20,20,19,.12));border-radius:14px;overflow:hidden;margin:10px 0 12px}
@media(max-width:980px){#planRoot .v2-rt-kpis{grid-template-columns:repeat(3,minmax(0,1fr))}}
#planRoot .v2-rt-kpis>div{background:#fff;padding:10px 12px;min-width:0}
#planRoot .v2-rt-kpis dt{font-family:var(--f-mono,monospace);font-size:10px;letter-spacing:.05em;color:var(--sw-mut,#4A4842);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#planRoot .v2-rt-kpis dd{margin:2px 0 0;font-family:var(--f-mono,monospace);font-size:16px;font-weight:700;letter-spacing:-.02em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#planRoot .v2-rt-kpis dd u{text-decoration:none;font-size:11px;font-weight:400;color:var(--sw-mut,#4A4842);margin-left:2px}
#planRoot .v2-rt-badges{display:flex;flex-direction:column;gap:8px;margin:0 0 12px}
#planRoot .v2-rt-brow{display:flex;align-items:center;flex-wrap:wrap;gap:6px;padding:8px 10px;border:1px solid var(--ap-line,rgba(20,20,19,.1));border-radius:12px;background:#fff}
#planRoot .v2-rt-bgl{font-family:var(--f-mono,monospace);font-size:10px;letter-spacing:.06em;color:var(--sw-mut,#4A4842);margin-right:4px;white-space:nowrap}
#planRoot .v2-impb{display:inline-flex;align-items:center;gap:5px;border:1px solid var(--ap-line,rgba(20,20,19,.12));border-radius:999px;padding:3px 10px;font-size:12px;cursor:default;background:#fff;color:var(--sw-ink,#141413)}
#planRoot .v2-impb b{font-weight:600}
#planRoot .v2-impb.t-hit{background:var(--sw-ink,#141413);border-color:var(--sw-ink,#141413);color:#fff}
#planRoot .v2-impb.t-warn{background:var(--warn,#a1401b);border-color:var(--warn,#a1401b);color:#fff}
#planRoot .v2-impb.t-stop{background:#FBEDE7;border-color:var(--warn,#a1401b);color:var(--warn,#a1401b)}
#planRoot .v2-impb.t-ok{border-style:solid;color:var(--sw-mut,#4A4842)}
#planRoot .v2-impb.t-na{border-style:dashed;color:var(--sw-mut,#4A4842)}
#planRoot .v2-imp-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:8px}
#planRoot .v2-imp{border:1px solid var(--ap-line,rgba(20,20,19,.12));border-radius:12px;padding:9px 11px;background:#fff;display:flex;flex-direction:column;gap:4px;min-width:0}
#planRoot .v2-imp.t-hit{border-color:var(--sw-ink,#141413);box-shadow:inset 3px 0 0 var(--sw-ink,#141413)}
#planRoot .v2-imp.t-warn{border-color:var(--warn,#a1401b);box-shadow:inset 3px 0 0 var(--warn,#a1401b);background:#FFF8F4}
#planRoot .v2-imp.t-stop{border-color:var(--warn,#a1401b);border-style:dashed}
#planRoot .v2-imp.t-ok{background:#fff}
#planRoot .v2-imp.t-na{opacity:.82}
#planRoot .v2-imp-h{display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap}
#planRoot .v2-imp-h b{font-size:12.5px}
#planRoot .v2-imp-st{font-family:var(--f-mono,monospace);font-size:11px;font-weight:700;border-radius:999px;padding:1px 8px;border:1px solid currentColor}
#planRoot .v2-imp.t-hit .v2-imp-st{background:var(--sw-ink,#141413);border-color:var(--sw-ink,#141413);color:#fff}
#planRoot .v2-imp.t-warn .v2-imp-st{background:var(--warn,#a1401b);border-color:var(--warn,#a1401b);color:#fff}
#planRoot .v2-imp.t-stop .v2-imp-st{color:var(--warn,#a1401b)}
#planRoot .v2-imp.t-ok .v2-imp-st{color:var(--sw-mut,#4A4842)}
#planRoot .v2-imp.t-na .v2-imp-st{color:var(--sw-mut,#4A4842);border-style:dashed}
#planRoot .v2-imp p{margin:0;font-size:12px;line-height:1.5;color:var(--sw-ink,#141413)}
#planRoot .v2-imp-b{font-size:10.5px;color:var(--sw-mut,#4A4842);font-family:var(--f-mono,monospace)}
#planRoot .v2-flags{display:flex;flex-wrap:wrap;gap:6px;margin:10px 0 0}
#planRoot .v2-flag{display:inline-flex;align-items:center;gap:4px;border:1px solid var(--ap-line,rgba(20,20,19,.14));border-radius:8px;padding:4px 8px;font-size:11.5px;background:#fff;cursor:default}
#planRoot .v2-flag b{font-weight:700}
#planRoot .v2-flag i{font-style:normal;font-family:var(--f-mono,monospace);font-size:10px;border:1px solid currentColor;border-radius:999px;padding:0 5px;margin-left:2px}
#planRoot .v2-flag.t-warn{border-color:var(--warn,#a1401b);background:#FFF8F4;color:var(--warn,#a1401b)}
#planRoot .v2-flag.t-stop{border-style:dashed;color:var(--sw-mut,#4A4842)}
#planRoot .v2-flag.t-ok{color:var(--sw-mut,#4A4842)}
#planRoot .v2-warns{margin:10px 0 0;padding:9px 12px 9px 28px;border:1px solid var(--warn,#a1401b);border-radius:12px;background:#FFF8F4;font-size:12.5px;color:var(--warn,#a1401b);display:flex;flex-direction:column;gap:3px}
#planRoot .v2-warns b{font-weight:700}
#planRoot .v2-chk{margin:8px 0 0;font-size:12px;color:var(--sw-mut,#4A4842)}
#planRoot .v2-chk b{color:var(--sw-ink,#141413)}
#planRoot .v2-chk .no{color:var(--warn,#a1401b)}
#planRoot .v2-det{margin:8px 0 0;border:1px solid var(--ap-line,rgba(20,20,19,.12));border-radius:14px;background:#fff;overflow:hidden}
#planRoot .v2-det>summary{cursor:pointer;padding:11px 14px;font-size:13px;font-weight:600;color:var(--sw-ink,#141413);list-style:none;display:flex;align-items:center;gap:8px}
#planRoot .v2-det>summary::-webkit-details-marker{display:none}
#planRoot .v2-det>summary::before{content:"▸";color:var(--sw-mut,#4A4842);font-size:12px}
#planRoot .v2-det[open]>summary::before{content:"▾"}
#planRoot .v2-det[open]>summary{border-bottom:1px solid var(--ap-line,rgba(20,20,19,.1))}
#planRoot .v2-detbody,#planRoot .v2-det>.plov,#planRoot .v2-det>.res,#planRoot .v2-det>#plSum{padding:12px 14px}
#planRoot .v2-det .pl-tools{margin:0 0 10px;padding:12px 14px 0}
#planRoot .p3s-sum{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:0 0 8px}
#planRoot .p3s-sum .v2-b{font-size:11px;padding:2px 8px;border-radius:999px}
#planRoot .p3s-sum-n{font-size:12px;font-weight:600;margin-left:2px}
#planRoot .p3s-sum-m{font-family:var(--f-mono,monospace);font-size:11px;color:var(--sw-mut,#4A4842);margin-left:4px}
#planRoot .p3s-badges{padding:0;margin:0 0 12px}
#planRoot .p3s-badges .v2-rb{width:28px;height:24px;font-size:11.5px;border-radius:6px}
#planRoot .p3s-block{margin:0 0 12px}
#planRoot .p3s-bt{font-size:13.5px;font-weight:700;margin:0 0 6px;display:flex;align-items:baseline;gap:6px;flex-wrap:wrap}
#planRoot .p3s-bt b{font-family:var(--f-mono,monospace);font-size:15px}
#planRoot .p3s-bt span{font-weight:400;font-size:11.5px;color:var(--sw-mut,#4A4842)}
#planRoot .v2-detbody .v2-stoplist{gap:6px;margin-top:0}
#planRoot .v2-detbody .v2-stop{border-left:3px solid var(--sw-acc,#E04E26);padding:2px 0 2px 10px}
#planRoot .v2-detbody .v2-stop-r{font-size:12.5px}
#planRoot .v2-detbody .v2-stop-c{font-size:11.5px}
#planRoot .p3s-cards{display:flex;flex-direction:column;border:1px solid var(--ap-line,rgba(20,20,19,.1));border-radius:14px;overflow:hidden;background:#fff}
#planRoot .p3s-cards details.v2-cardx{border-bottom:1px solid var(--sw-hair2,rgba(20,20,19,.09));padding:0 12px}
#planRoot .p3s-cards details.v2-cardx:last-child{border-bottom:0}
#planRoot .p3s-cards details.v2-cardx>summary{padding:9px 0;font-size:13px}
#planRoot .p3s-cards .v2-cardmini{border:0;padding:4px 0 12px;gap:14px;font-size:12.5px}
#planRoot .p3s-cards .v2-cardmini h5{font-size:11.5px}
#planRoot .p3s-more{margin:8px 0 0;font-size:12.5px}
#planRoot .p3s-more>summary{cursor:pointer;color:var(--sw-mut,#4A4842);padding:4px 0}
#planRoot .p3s-more>summary:hover{color:var(--sw-ink,#141413)}
#planRoot .p3s-note{margin:6px 0 0;font-size:12px;color:var(--sw-mut,#4A4842);line-height:1.55}
#planRoot .v2-detbody .v2-rules{margin-top:8px}
#planRoot .v2-detbody details.v2-rule>summary{padding:7px 2px;font-size:13px}
#planRoot .v2-detbody .v2-rbody{padding:2px 2px 12px 18px;font-size:12.5px}
#planRoot .v2-detbody .v2-quote,#planRoot .v2-detbody .v2-stat{font-size:12px}
#planRoot .p3s-warn{margin:6px 0 8px;font-size:12px;color:var(--sw-mut,#4A4842)}
/* ── v2.4 결과 화면 — 도식 대시보드 · 도면 설계 시 고려사항 (2026-12-20) ── */
#planRoot .v2-alttabs{display:inline-flex;align-items:center;gap:2px;padding:2px;border:1px solid var(--ap-line,rgba(20,20,19,.12));border-radius:999px;background:#F1EFE7}
#planRoot .v2-alttab{appearance:none;border:0;background:transparent;border-radius:999px;padding:5px 15px;font-size:12.5px;font-weight:600;color:var(--sw-mut,#4A4842);cursor:pointer;line-height:1.3;transition:background .22s var(--ap-ease,cubic-bezier(.22,1,.36,1)),color .22s}
#planRoot .v2-alttab:hover{color:var(--sw-ink,#141413)}
#planRoot .v2-alttab[aria-selected="true"]{background:var(--sw-ink,#141413);color:#fff}
#planRoot .v2-alttab:disabled{opacity:.35;cursor:default}
#planRoot .v2-altaction{display:flex;align-items:center}
#planRoot .v2-altaction .p3s-apply{border-radius:999px;background:var(--sw-acc,#E04E26);border-color:var(--sw-acc,#E04E26);color:#fff;font-weight:600;padding:8px 18px;font-size:13.5px}
#planRoot .v2-rt-head{margin:0 0 4px}
#planRoot .v2-rt-head .v2-rt-title{border-top:0;padding-top:0;font-size:21px;font-weight:700;letter-spacing:-.04em;margin:0 0 3px;line-height:1.2}
#planRoot .v2-rt-sub{margin:0;font-size:12.5px;color:var(--sw-mut,#4A4842)}
#planRoot .v2-siteflags{display:flex;flex-wrap:wrap;gap:5px 6px;margin:10px 0 0}
#planRoot .v2-sflag{display:inline-flex;align-items:center;gap:5px;font-size:11.5px;color:var(--sw-ink,#141413);border:1px solid var(--ap-line,rgba(20,20,19,.12));border-radius:999px;padding:3px 10px;background:#fff}
#planRoot .v2-sflag b{font-weight:700}
#planRoot .v2-sflag i{font-style:normal;font-family:var(--f-mono,monospace);font-size:10px;color:var(--sw-mut,#4A4842)}
#planRoot .v2-sflag.t-warn{border-color:var(--warn,#B8421B);color:var(--warn,#B8421B)}
#planRoot .v2-dash{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));margin:16px 0 2px;border-top:1px solid var(--sw-ink,#141413);border-bottom:1px solid var(--ap-line,rgba(20,20,19,.12))}
#planRoot .v2-dcol{padding:14px 18px 12px;min-width:0;border-left:1px solid var(--ap-line,rgba(20,20,19,.12));display:flex;flex-direction:column;gap:2px}
#planRoot .v2-dcol:first-child{border-left:0;padding-left:0}
#planRoot .v2-dcol:last-child{padding-right:0}
@media(max-width:1080px){#planRoot .v2-dash{grid-template-columns:repeat(2,minmax(0,1fr))}#planRoot .v2-dcol:nth-child(3){border-left:0;padding-left:0;border-top:1px solid var(--ap-line,rgba(20,20,19,.12))}#planRoot .v2-dcol:nth-child(4){border-top:1px solid var(--ap-line,rgba(20,20,19,.12))}}
@media(max-width:620px){#planRoot .v2-dash{grid-template-columns:1fr}#planRoot .v2-dcol{border-left:0!important;padding-left:0!important;border-top:1px solid var(--ap-line,rgba(20,20,19,.12))}#planRoot .v2-dcol:first-child{border-top:0}}
#planRoot .v2-dh{display:flex;align-items:center;justify-content:space-between;gap:6px;min-height:20px}
#planRoot .v2-dlab{font-family:var(--f-mono,monospace);font-size:10.5px;letter-spacing:.08em;color:var(--sw-mut,#4A4842);text-transform:uppercase}
#planRoot .v2-dpill{font-size:11px;font-weight:700;border-radius:999px;padding:1px 8px;line-height:1.5;white-space:nowrap}
#planRoot .v2-dpill.ok{background:var(--sw-ink,#141413);color:#fff}
#planRoot .v2-dpill.bad{background:var(--warn,#B8421B);color:#fff}
#planRoot .v2-dpill.mute{border:1px solid var(--ap-line,rgba(20,20,19,.16));color:var(--sw-mut,#4A4842);font-weight:600}
#planRoot .v2-dfig{font-size:29px;font-weight:800;letter-spacing:-.045em;line-height:1.14;color:var(--sw-ink,#141413);margin:5px 0 0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#planRoot .v2-dfig em{font-style:normal;font-size:14px;font-weight:600;letter-spacing:-.02em;color:var(--sw-mut,#4A4842)}
#planRoot .v2-dsub{font-size:11.5px;color:var(--sw-mut,#4A4842);margin:1px 0 2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#planRoot .v2-svg{display:block;width:100%;max-width:340px;height:auto;margin:8px 0 2px;overflow:visible}
#planRoot .v2-svg text{font-family:var(--f-body,Pretendard,sans-serif)}
#planRoot .v2-svgt{font-size:10.5px;fill:#141413;font-weight:600}
#planRoot .v2-svgt2{font-size:9.5px;fill:#4A4842;font-weight:500}
#planRoot .v2-svgb{font-size:10px;fill:#fff;font-weight:700}
#planRoot .v2-svgn{font-size:27px;font-weight:800;fill:#141413;letter-spacing:-.03em}
#planRoot .v2-conf{margin:16px 0 0}
#planRoot .v2-sec-h{display:flex;align-items:baseline;gap:8px;margin:0 0 8px}
#planRoot .v2-sec-h b{font-size:13.5px;font-weight:700;letter-spacing:-.01em}
#planRoot .v2-sec-h span{font-size:11.5px;color:var(--sw-mut,#4A4842)}
#planRoot .v2-chips{display:flex;flex-wrap:wrap;gap:6px}
#planRoot .v2-cf{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--sw-ink,#141413);border:1px solid var(--ap-line,rgba(20,20,19,.14));border-radius:999px;padding:4px 11px 4px 8px;background:#fff;white-space:nowrap}
#planRoot .v2-cf span{font-weight:500}
#planRoot .v2-cf.bad{border-color:var(--warn,#B8421B);color:var(--warn,#B8421B)}
#planRoot .v2-improw{display:flex;flex-wrap:wrap;gap:6px;margin-top:2px}
#planRoot .v2-impnone{font-size:12px;color:var(--sw-mut,#4A4842)}
#planRoot .v2-impb{display:inline-flex;align-items:center;gap:5px;border:1px solid var(--ap-line,rgba(20,20,19,.14));border-radius:999px;padding:4px 11px;font-size:12px;background:#fff;color:var(--sw-ink,#141413);white-space:nowrap;cursor:default}
#planRoot .v2-impb b{font-weight:600}
#planRoot .v2-impb i{font-style:normal;font-size:11px;opacity:.86}
#planRoot .v2-impb.t-hit{background:var(--sw-ink,#141413);border-color:var(--sw-ink,#141413);color:#fff}
#planRoot .v2-impb.t-warn{background:var(--warn,#B8421B);border-color:var(--warn,#B8421B);color:#fff}
#planRoot .v2-impb.t-ok,#planRoot .v2-impb.t-na{color:var(--sw-mut,#4A4842)}
#planRoot .v2-impb.t-na{border-style:dashed}
#planRoot .v2-notes{list-style:none;margin:10px 0 0;padding:0;display:flex;flex-direction:column;gap:5px}
#planRoot .v2-notes li{font-size:12px;color:var(--sw-ink,#141413);padding-left:10px;border-left:2px solid var(--sw-acc,#E04E26);line-height:1.45}
#planRoot .v2-dwg{margin:18px 0 0;padding:15px 0 0;border-top:1px solid var(--ap-line,rgba(20,20,19,.12))}
#planRoot .v2-dwg .v2-sec-h{margin:0 0 2px}
#planRoot .v2-sec-n{font-family:var(--f-mono,monospace);font-size:10.5px;color:var(--sw-mut,#4A4842);margin-left:auto}
#planRoot .v2-cklist{list-style:none;margin:4px 0 0;padding:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:36px}
@media(max-width:860px){#planRoot .v2-cklist{grid-template-columns:1fr}}
#planRoot .v2-ck{display:grid;grid-template-columns:30px minmax(0,1fr);gap:11px;align-items:start;padding:11px 0;border-top:1px solid var(--ap-line,rgba(20,20,19,.1));margin:0}
#planRoot .v2-ck-ico{width:30px;height:30px;border-radius:9px;background:#F1EFE7;color:var(--sw-ink,#141413);display:inline-flex;align-items:center;justify-content:center}
#planRoot .v2-ck-b{min-width:0}
#planRoot .v2-ck-h{display:flex;align-items:baseline;gap:6px;flex-wrap:wrap}
#planRoot .v2-ck-tag{font-family:var(--f-mono,monospace);font-size:9.5px;letter-spacing:.06em;color:var(--sw-mut,#4A4842);border:1px solid var(--ap-line,rgba(20,20,19,.14));border-radius:4px;padding:0 5px;line-height:1.65;white-space:nowrap}
#planRoot .v2-ck-h b{font-size:13px;font-weight:700;letter-spacing:-.01em}
#planRoot .v2-ck p{margin:2px 0 0;font-size:12px;line-height:1.5;color:var(--sw-mut,#4A4842)}
@keyframes v2swap{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none}}
#planRoot [data-pl="3"] .v2-swap{animation:v2swap .42s var(--ap-ease,cubic-bezier(.22,1,.36,1)) both}
@keyframes v2arc{from{stroke-dasharray:0 100}}
#planRoot .v2-far-arc{animation:v2arc 1s var(--ap-ease,cubic-bezier(.22,1,.36,1)) both}
@keyframes v2bar{from{transform:scaleX(0)}}
#planRoot .v2-pk-fill{transform-box:fill-box;transform-origin:left center;animation:v2bar .7s var(--ap-ease,cubic-bezier(.22,1,.36,1)) both}
@media(prefers-reduced-motion:reduce){#planRoot .v2-swap,#planRoot .v2-far-arc,#planRoot .v2-pk-fill{animation:none!important}}
/* ── v2.5 하단 상세 탭 · 설계 개요 미리보기 모달 (2026-12-20) ── */
#planRoot .v2-altaction{display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:flex-end}
#planRoot .v2-prevbtn{border-radius:999px;padding:8px 16px;font-size:13px;font-weight:600;border:1px solid var(--ap-line,rgba(20,20,19,.14));background:#fff;color:var(--sw-ink,#141413);white-space:nowrap;min-height:38px}
#planRoot .v2-prevbtn:hover{border-color:var(--sw-ink,#141413);background:#F7F6F2}
#planRoot .v2-dtabs{margin:24px 0 0;padding:16px 0 0;border-top:1px solid var(--sw-ink,#141413)}
#planRoot .v2-dtabs-bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:0 0 14px}
#planRoot .v2-dtabgrp{display:inline-flex;align-items:center;gap:2px;padding:3px;border:1px solid var(--ap-line,rgba(20,20,19,.12));border-radius:999px;background:#F1EFE7}
#planRoot .v2-dtab{appearance:none;border:0;background:transparent;border-radius:999px;padding:6px 17px;font-size:13px;font-weight:600;color:var(--sw-mut,#4A4842);cursor:pointer;line-height:1.3;transition:background .22s var(--ap-ease,cubic-bezier(.22,1,.36,1)),color .22s}
#planRoot .v2-dtab:hover{color:var(--sw-ink,#141413)}
#planRoot .v2-dtab[aria-selected="true"]{background:var(--sw-ink,#141413);color:#fff}
#planRoot .v2-dtab:focus-visible{outline:2px solid var(--sw-acc,#E04E26);outline-offset:1px}
#planRoot .v2-dtabs-grow{flex:1 1 auto}
#planRoot .v2-dtabs-bar #plToPlan{border-radius:999px;padding:7px 16px;font-size:12.5px;font-weight:600;border:1px solid var(--ap-line,rgba(20,20,19,.14));background:#fff;color:var(--sw-ink,#141413);min-height:36px;white-space:nowrap}
#planRoot .v2-dtabs-bar #plToPlan:hover{border-color:var(--sw-ink,#141413);background:#F7F6F2}
#planRoot .v2-dpane{outline:none}
#planRoot .v2-dpane[hidden]{display:none}
#planRoot .v2-dpane.v2-dswap{animation:v2swap .32s var(--ap-ease,cubic-bezier(.22,1,.36,1)) both}
@media(prefers-reduced-motion:reduce){#planRoot .v2-dpane.v2-dswap{animation:none!important}}
/* 3안 비교 */
#planRoot .v2-cmpwrap{border:1px solid var(--ap-line,rgba(20,20,19,.12));border-radius:16px;overflow:hidden;background:#fff}
#planRoot table.v2-cmptbl{width:100%;border-collapse:collapse;table-layout:fixed;font-size:13px}
#planRoot table.v2-cmptbl col.v2-cmpc0{width:118px}
#planRoot table.v2-cmptbl th,#planRoot table.v2-cmptbl td{padding:12px 16px;text-align:left;border-bottom:1px solid var(--sw-hair2,rgba(20,20,19,.08));vertical-align:top;box-sizing:border-box}
#planRoot table.v2-cmptbl tbody tr:last-child th,#planRoot table.v2-cmptbl tbody tr:last-child td{border-bottom:0}
#planRoot table.v2-cmptbl thead th{padding-top:13px;padding-bottom:12px;border-bottom:1px solid var(--ap-line,rgba(20,20,19,.14));background:#FAF9F5;vertical-align:bottom}
#planRoot table.v2-cmptbl thead th.v2-cmpc0{font-family:var(--f-mono,monospace);font-size:10.5px;letter-spacing:.08em;color:var(--sw-mut,#4A4842);font-weight:500;vertical-align:bottom}
#planRoot table.v2-cmptbl thead th.v2-cmpalt.on{background:#fff;box-shadow:inset 0 3px 0 var(--sw-acc,#E04E26)}
#planRoot .v2-cmphd{display:flex;align-items:center;gap:6px}
#planRoot .v2-cmpk{font-family:var(--f-mono,monospace);font-size:13px;font-weight:700;color:var(--sw-mut,#4A4842);letter-spacing:.02em}
#planRoot .v2-cmpalt.on .v2-cmpk{color:var(--sw-ink,#141413)}
#planRoot .v2-cmpsel{font-size:10.5px;font-weight:700;border-radius:999px;padding:1px 7px;background:var(--sw-ink,#141413);color:#fff;line-height:1.5}
#planRoot .v2-cmpnm{display:block;margin-top:3px;font-size:11.5px;font-weight:500;color:var(--sw-mut,#4A4842);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#planRoot table.v2-cmptbl tbody th{font-weight:600;color:var(--sw-ink,#141413);white-space:nowrap;background:#FAF9F5;font-size:12.5px}
#planRoot table.v2-cmptbl tbody th .v2-cmpdot{display:inline-block;width:5px;height:5px;border-radius:50%;background:var(--sw-acc,#E04E26);margin-left:6px;vertical-align:middle}
#planRoot table.v2-cmptbl tbody tr.same th{color:var(--sw-mut,#4A4842);font-weight:500}
#planRoot .v2-cmpv{font-family:var(--f-mono,monospace);font-size:16px;font-weight:700;letter-spacing:-.02em;line-height:1.25;color:var(--sw-mut,#4A4842);white-space:nowrap}
#planRoot table.v2-cmptbl tr.diff .v2-cmpv{color:var(--sw-ink,#141413)}
#planRoot table.v2-cmptbl td.on .v2-cmpv{color:var(--sw-ink,#141413)}
#planRoot .v2-cmps{display:block;margin-top:3px;font-size:11.5px;color:var(--sw-mut,#4A4842);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#planRoot .v2-cmps.bad{color:var(--warn,#B8421B);font-weight:600}
#planRoot .v2-cmpnone{font-family:var(--f-mono,monospace);font-size:14px;color:var(--sw-mut,#4A4842)}
@media(max-width:860px){#planRoot table.v2-cmptbl col.v2-cmpc0{width:84px}#planRoot table.v2-cmptbl th,#planRoot table.v2-cmptbl td{padding:10px 10px}#planRoot .v2-cmpv{font-size:14px}}
/* 상세 검산 — 검산 · 부대복리 · 주차 · 최대 세대수 */
#planRoot #plPaneCalc{padding:2px 0 0}
#planRoot #plPaneCalc .plsum{display:flex;flex-wrap:wrap;gap:12px;margin:0 0 18px;align-items:stretch}
#planRoot #plPaneCalc .plst{flex:1 1 280px;border:1px solid var(--ap-line,rgba(20,20,19,.12));border-radius:14px;background:#fff;padding:12px 16px;display:flex;flex-direction:column;justify-content:center;min-width:0}
#planRoot #plPaneCalc .plst.good{border-color:var(--ap-line,rgba(20,20,19,.12));background:#fff}
#planRoot #plPaneCalc .plst.bad{border-color:var(--warn,#B8421B);background:#FFF8F4}
#planRoot #plPaneCalc .plst b{font-size:17px;font-weight:700;letter-spacing:-.02em}
#planRoot #plPaneCalc .plst.good b{color:var(--sw-ink,#141413)}
#planRoot #plPaneCalc .plst.bad b{color:var(--warn,#B8421B)}
#planRoot #plPaneCalc .plst span{font-size:12px;color:var(--sw-mut,#4A4842);line-height:1.45}
#planRoot #plPaneCalc .plsum .kpi{flex:1 1 100%;display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:1px;margin:0;border:1px solid var(--ap-line,rgba(20,20,19,.12));border-radius:14px;overflow:hidden;background:var(--ap-line,rgba(20,20,19,.12))}
@media(max-width:980px){#planRoot #plPaneCalc .plsum .kpi{grid-template-columns:repeat(3,minmax(0,1fr))}}
#planRoot #plPaneCalc .kpi div{background:#fff;border:0;border-radius:0;padding:10px 14px;min-width:0;flex:none;margin:0}
#planRoot #plPaneCalc .kpi span{display:block;font-family:var(--f-mono,monospace);font-size:10.5px;letter-spacing:.04em;color:var(--sw-mut,#4A4842);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#planRoot #plPaneCalc .kpi b{display:block;margin-top:2px;font-family:var(--f-mono,monospace);font-size:16px;font-weight:700;letter-spacing:-.02em;color:var(--sw-ink,#141413);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#planRoot #plPaneCalc .res{overflow-x:auto}
#planRoot #plPaneCalc .res h3{margin:24px 0 8px;padding-top:16px;border-top:1px solid var(--ap-line,rgba(20,20,19,.12));font-size:14px;font-weight:700;letter-spacing:-.02em;color:var(--sw-ink,#141413)}
#planRoot #plPaneCalc .res h3:first-child{margin-top:0;padding-top:0;border-top:0}
#planRoot #plPaneCalc .res table{width:100%;border-collapse:collapse;margin:4px 0 8px;font-size:12.5px;max-width:none}
#planRoot #plPaneCalc .res th,#planRoot #plPaneCalc .res td{border:0;border-bottom:1px solid var(--sw-hair2,rgba(20,20,19,.09));padding:8px 10px;text-align:left;vertical-align:top}
#planRoot #plPaneCalc .res thead th{font-family:var(--f-mono,monospace);font-size:10.5px;letter-spacing:.05em;color:var(--sw-mut,#4A4842);border-bottom:1px solid var(--ap-line,rgba(20,20,19,.16));font-weight:500;white-space:nowrap;background:transparent}
#planRoot #plPaneCalc .res tbody th{font-weight:600;color:var(--sw-ink,#141413);background:#FAF9F5;white-space:nowrap}
#planRoot #plPaneCalc .res tbody tr:last-child th,#planRoot #plPaneCalc .res tbody tr:last-child td{border-bottom:0}
#planRoot #plPaneCalc .res td:nth-child(2),#planRoot #plPaneCalc .res td:nth-child(3),#planRoot #plPaneCalc .res td:nth-child(4){white-space:nowrap}
#planRoot #plPaneCalc .note{font-size:11.5px;line-height:1.6;color:var(--sw-mut,#4A4842);margin:6px 0 10px}
/* 결과 화면의 버튼 줄 — 다른 화면의 간립 바(.bar, position:absolute·height:18px) 규칙을 되돌린다 */
#planRoot .bar{position:static;top:auto;display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:10px 0;height:auto;min-height:0;padding:0;overflow:visible;background:transparent;border-radius:0;box-shadow:none;cursor:default;touch-action:auto;white-space:normal;clip-path:none;-webkit-clip-path:none;transition:none;color:inherit;font-family:inherit;font-size:inherit}
#planRoot #plPaneCalc .bar .btn{border-radius:999px;padding:7px 16px;font-size:12.5px;font-weight:600}
/* 관련 법규 */
#planRoot .v2-lawsum{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:0 0 14px}
#planRoot .v2-lawsum .v2-b{font-size:11.5px;padding:2px 9px;border-radius:999px}
#planRoot .v2-lawmeta{margin-left:auto;font-family:var(--f-mono,monospace);font-size:11px;color:var(--sw-mut,#4A4842)}
#planRoot .v2-lawsec{margin:0 0 20px}
#planRoot .v2-lawsec:last-child{margin-bottom:0}
#planRoot .v2-lawlist{list-style:none;margin:0;padding:0;border-top:1px solid var(--ap-line,rgba(20,20,19,.12))}
#planRoot .v2-lawlist>li{padding:10px 0;border-bottom:1px solid var(--sw-hair2,rgba(20,20,19,.08))}
#planRoot .v2-lawlist .v2-law-h{display:flex;align-items:center;gap:7px;flex-wrap:wrap}
#planRoot .v2-lawlist .v2-law-h b{font-size:13px}
#planRoot .v2-lawlist p{margin:4px 0 0;font-size:12.5px;line-height:1.55;color:var(--sw-ink,#141413)}
#planRoot .v2-lawlist .v2-law-b{font-size:11.5px;color:var(--sw-mut,#4A4842)}
#planRoot .v2-lawlist .v2-stop-h{margin:0 0 2px}
#planRoot .v2-lawlist .v2-stop-r{font-size:12.5px;margin-top:2px;color:var(--sw-ink,#141413)}
#planRoot .v2-lawlist .v2-stop-r b{margin-right:4px}
#planRoot .v2-lawlist .v2-stop-c{font-size:11.5px;color:var(--sw-mut,#4A4842);margin-top:3px;line-height:1.5}
#planRoot .v2-lawbody .p3s-block{margin:0 0 18px}
#planRoot .v2-lawbody .v2-stoplist{gap:8px;margin-top:0}
#planRoot .v2-lawbody .v2-stop{border-left:3px solid var(--sw-acc,#E04E26);padding:2px 0 2px 10px}
#planRoot .v2-lawbody .v2-stop-r{font-size:12.5px}
#planRoot .v2-lawbody .v2-stop-c{font-size:11.5px}
#planRoot .v2-lawbody .v2-rules{border-top:1px solid var(--ap-line,rgba(20,20,19,.12))}
#planRoot .v2-lawbody details.v2-rule>summary{padding:9px 2px;font-size:12.5px}
#planRoot .v2-lawbody details.v2-rule>summary b{white-space:normal}
#planRoot .v2-lawbody .v2-rbody{padding:2px 2px 14px 18px;font-size:12.5px}
#planRoot .v2-lawbody .v2-quote,#planRoot .v2-lawbody .v2-stat{font-size:12px}
#planRoot .v2-lawbody .p3s-more{margin:8px 0 0;font-size:12.5px}
#planRoot .v2-lawbody .p3s-more>summary{cursor:pointer;color:var(--sw-mut,#4A4842);padding:4px 0}
#planRoot .v2-lawbody .p3s-note{margin:6px 0 0;font-size:12px;color:var(--sw-mut,#4A4842);line-height:1.55}
#planRoot .v2-lawbody .v2-sub h5{margin:10px 0 4px;font-family:var(--f-mono,monospace);font-size:10.5px;letter-spacing:.06em;color:var(--sw-mut,#4A4842);font-weight:600}
/* 설계 개요 미리보기 모달 */
#planRoot .v2-sheetmodal{position:fixed;inset:0;z-index:999;display:flex;align-items:center;justify-content:center;padding:20px}
#planRoot .v2-sheetmodal[hidden]{display:none}
#planRoot .v2-sheetmodal-back{position:absolute;inset:0;background:rgba(20,20,19,.5);backdrop-filter:blur(2px)}
#planRoot .v2-sheetmodal-box{position:relative;z-index:1;display:flex;flex-direction:column;width:min(1280px,100%);height:min(860px,100%);background:#F7F6F2;border:1px solid rgba(20,20,19,.14);border-radius:18px;box-shadow:0 24px 64px rgba(20,20,19,.3);overflow:hidden;animation:v2modal .22s var(--ap-ease,cubic-bezier(.22,1,.36,1)) both}
@keyframes v2modal{from{opacity:0;transform:translateY(10px) scale(.985)}to{opacity:1;transform:none}}
@media(prefers-reduced-motion:reduce){#planRoot .v2-sheetmodal-box{animation:none!important}}
#planRoot .v2-sheetmodal-h{display:flex;align-items:center;gap:12px;padding:12px 16px 12px 20px;border-bottom:1px solid var(--ap-line,rgba(20,20,19,.12));background:#fff}
#planRoot .v2-sheetmodal-h h3{margin:0;font-size:16px;font-weight:700;letter-spacing:-.02em;color:var(--sw-ink,#141413)}
#planRoot .v2-sheetmodal-h p{margin:2px 0 0;font-size:12px;color:var(--sw-mut,#4A4842)}
#planRoot .v2-sheetmodal-act{display:flex;align-items:center;gap:8px;margin-left:auto}
#planRoot .v2-sheetmodal-act .btn{border-radius:999px;padding:0 16px;min-height:36px;font-size:13px;font-weight:600;white-space:nowrap}
#planRoot .v2-sheetmodal-act #plPng{background:#fff;border:1px solid var(--ap-line,rgba(20,20,19,.16));color:var(--sw-ink,#141413)}
#planRoot .v2-sheetmodal-act #plPng:hover{border-color:var(--sw-ink,#141413)}
#planRoot .v2-sheetmodal-act #plPrint{background:var(--sw-ink,#141413);border:1px solid var(--sw-ink,#141413);color:#fff}
#planRoot .v2-sheetmodal-x{width:36px;min-width:36px!important;padding:0!important;border:0!important;background:transparent!important;color:var(--sw-mut,#4A4842);font-size:15px;line-height:1}
#planRoot .v2-sheetmodal-x:hover{color:var(--sw-ink,#141413)}
#planRoot .v2-sheetmodal-body{flex:1 1 auto;min-height:0;overflow:auto;padding:16px 20px 18px;background:#F1EFE7}
#planRoot .v2-sheetmodal-body .plov{background:transparent;margin:0 auto;padding:0}
#planRoot .v2-sheetmodal-body .plfit{box-shadow:0 8px 26px rgba(20,20,19,.14),0 0 0 1px rgba(20,20,19,.1)}
#planRoot .v2-sheetempty{margin:0;padding:24px 4px;text-align:center;font-size:13px;color:var(--sw-mut,#4A4842)}
/* ── v3.0 계획단계: 1단계 오류 보정 · 3단계 법령 판정 · 4단계 보정 비교 · 2단계 3탭 ── */
.v2-er{padding-top:2px}
.v2-er1{margin:12px 0 4px}
.v2-er .v2-erh h3{display:flex;align-items:baseline;gap:8px}
.v2-er .v2-erh h3 small{font-weight:400;color:var(--sw-mut);font-size:11px;font-family:var(--f-mono)}
.v2-okmsg{margin:8px 0 0;padding:8px 11px;border:1px solid var(--sw-hair);background:#fff;font-size:12px;color:var(--sw-ink)}
.v2-fixbox{margin:10px 0 0;border:1px solid var(--warn);background:#FFF8F4;padding:10px 12px}
.v2-fixh{display:flex;flex-wrap:wrap;align-items:baseline;gap:8px;margin:0 0 8px}
.v2-fixh b{font-size:12.5px;color:var(--warn)}
.v2-fixh span{font-size:11.5px;color:var(--sw-mut)}
table.v2-fixtbl{width:100%;border-collapse:collapse;font-size:11.5px;background:#fff;border:1px solid var(--ap-line,rgba(20,20,19,.12))}
table.v2-fixtbl th,table.v2-fixtbl td{padding:6px 8px;border-bottom:1px solid var(--ap-line,rgba(20,20,19,.08));text-align:left;vertical-align:middle}
table.v2-fixtbl th{font-weight:600;color:var(--sw-mut);font-size:11px;white-space:nowrap}
table.v2-fixtbl td.mono{font-family:var(--f-mono);font-size:11px;white-space:nowrap}
table.v2-fixtbl td.s{max-width:190px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
table.v2-fixtbl td.err{color:var(--warn);font-family:var(--f-mono);font-weight:700;white-space:nowrap}
input.v2-fixin{width:110px;min-height:28px;padding:3px 8px;border:1px solid var(--sw-hair);border-radius:6px;font-size:12px;font-weight:600;background:#fff;color:var(--sw-ink)}
input.v2-fixin:focus{outline:1.5px solid var(--sw-acc);outline-offset:0}
.v2-fixact{display:flex;gap:8px;align-items:center;margin:10px 0 0}
.v2-badbox{margin:8px 0 0;font-size:11.5px}
.v2-badbox>summary{cursor:pointer;font-weight:600;color:var(--sw-ink)}
.v2-badlist{margin:6px 0 0;padding-left:18px;display:flex;flex-direction:column;gap:3px;color:var(--sw-ink)}
.v2-badlist li{line-height:1.45}
.v2-fixstrip{margin:8px 0 0}
.v2-fixcard{border:1px solid var(--ap-line,rgba(20,20,19,.14));border-radius:12px;background:#fff;padding:10px 12px}
.v2-fixcard-h{display:flex;align-items:center;flex-wrap:wrap;gap:6px 8px;margin:0 0 6px}
.v2-fixcard-h b{font-size:12.5px;font-weight:700}
.v2-fixedit{font-size:10.5px;font-weight:700;border-radius:999px;padding:1px 8px;background:var(--sw-ink);color:#fff}
.v2-fixedit.none{border:1px solid var(--ap-line,rgba(20,20,19,.18));background:#fff;color:var(--sw-mut);font-weight:600}
.v2-fixrows{display:flex;align-items:center;flex-wrap:wrap;gap:4px 6px;font-size:12px}
.v2-fixl{color:var(--sw-mut);margin-right:2px}
.v2-fixl + .v2-fixl{margin-left:14px}
.v2-fixnum{font-weight:700;font-family:var(--f-mono)}
.v2-fixold{font-family:var(--f-mono);color:var(--sw-mut);text-decoration:line-through}
.v2-fixarr{color:var(--sw-mut)}
.v2-fixnew{font-family:var(--f-mono);font-weight:800;color:var(--sw-acc)}
#vInput .w2tabpane{display:block}
#vInput .w2tabpane[hidden]{display:none}
#vInput .w2subh{font-size:12.5px;font-weight:700;margin:14px 0 6px;padding-top:10px;border-top:1px solid var(--ap-line,rgba(20,20,19,.1));color:var(--sw-ink)}
#vInput .w2tabpane>.w2pane[data-w2body]{margin-top:2px}
#vInput .w2tabpane>.w2pane[data-w2body] .w2tabs{display:none}
#engReview{margin:6px 0 10px;border:1px solid var(--sw-ink);background:var(--rv-paper);padding:12px 14px 10px}

.v2-draw{display:flex;flex-direction:column;gap:6px;margin:8px 0 0}
.v2-drawrow{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;padding:8px 11px;border:1px solid var(--ap-line,rgba(20,20,19,.12));border-radius:10px;background:#fff;font-size:12px}
.v2-drawrow b{font-size:12.5px;font-weight:700;min-width:110px}
.v2-drawv{font-family:var(--f-mono);font-weight:700}
.v2-drawl{color:var(--sw-mut)}
.v2-drawn{color:var(--sw-mut);font-size:11.5px}

`;

  function injectCss() {
    if (document.getElementById('v2css')) return;
    var st = document.createElement('style'); st.id = 'v2css'; st.textContent = CSS; document.head.appendChild(st);
  }

  /* ── ① 단일 통합 4단계 위자드 (2026-12-20)
   *  ① 주소·기본조건 → ② 대지·면적/안 선택(A·B·C) → ③ 타입·비주거·가정값 → ④ 간편 결과
   *  · 예시 필지·지번을 한 번 넣으면 A·B·C 3안을 만들어 뒤 단계까지 모든 입력을 빈칸 없이 채운다.
   *  · 결과는 간편 요약(선택안 KPI·법령/영향평가 배지·입지·설치제한 자동 가늠·핵심 경고)만 먼저 보이고,
   *    하단은 3개 탭(3안 비교·상세 검산·관련 법규)으로, 설계 개요 A3 시트는 미리보기 모달로 연다. */
  var PA = window.PlanApp || null;

  function zoneOptions(selected) {
    var keys = Object.keys(RLAW.ZONES || {});
    var html = keys.map(function (k) { return '<option value="' + esc(k) + '"' + (k === selected ? ' selected' : '') + '>' + esc(RLAW.ZONES[k].label) + '</option>'; }).join('');
    if (selected && !(RLAW.ZONES || {})[selected]) html += '<option value="' + esc(selected) + '" selected>' + esc(zoneLabel(selected)) + '</option>';
    return html;
  }

  function nstr(v) { return v == null || v === '' ? '' : String(v); }
  function parseAmount(s) { if (s == null) return ''; var n = numv(s); return n == null ? '' : n; }

  /* 지역 코드 — 규모검토 P.지역(가 서울 / 나 광역시·세종·수도권 시 / 다 그 밖의 시 / 라 그 밖의 지역) */
  function regionCode(site) {
    var t = ((site && site.sido) || '') + ' ' + ((site && site.address) || '') + ' ' + ((site && site.jibun) || '');
    if (/서울/.test(t)) return '가';
    if (/부산|대구|인천|광주|대전|울산|세종|경기|성남|수원|용인|고양|부천|안산|안양|남양주|화성|평택|의정부|시흥|파주|김포|양주|구리/.test(t)) return '나';
    return '다';
  }

  /* 키 순서와 무관한 JSON 문자열 — 자동 채운 값이 그대로인지(사용자가 손대지 않았는지) 비교용 */
  function stableStr(o) {
    if (o == null || typeof o !== 'object') return JSON.stringify(o);
    if (Array.isArray(o)) return '[' + o.map(stableStr).join(',') + ']';
    return '{' + Object.keys(o).sort().map(function (k) { return JSON.stringify(k) + ':' + stableStr(o[k]); }).join(',') + '}';
  }

  function planHook() { return (window.PlanUI && window.PlanUI.v2) || null; }

  function planCurHasData() {
    var H = planHook(); if (!H) return false;
    var P = H.P;
    if ((P.사업명 || '').trim() || (P.대지위치 || '').trim() || (numv(P.대지면적) || 0) > 0) return true;
    if ((P.타입 || []).some(function (t) { return (numv(t.세대수) || 0) > 0 && (numv(t.전용) || 0) > 0; })) return true;
    return (P.비주거 || []).some(function (b) { return (numv(b.공급면적) || 0) > 0; });
  }
  function planHasAnyData() {
    if (planCurHasData()) return true;
    var H = planHook(); if (!H) return false;
    return (H.P.scn || []).some(function (s) { var d = s && s.d; return !!(d && (((d.사업명 || '').trim()) || (numv(d.대지면적) || 0) > 0)); });
  }

  /* ── 1단계 — 주소(지번)·예시 필지·직접 입력 통합 카드 ─────────────── */
  function mockChipHtml(k) {
    var m = MOCKS[k];
    var on = P3.src === 'mock' && P3.site && (P3.site.address === m.address || P3.site.jibun === m.jibun);
    var label = ({ apt: '공동주택', mixed: '주상복합', officetel: '오피스텔', kic: '지식산업센터', neighborhood: '근린생활' })[m.targetUse] || m.targetUse;
    var zone = (m.zones || []).map(function (z) { return z.name; }).join('+');
    return '<button type="button" data-mock="' + k + '"' + (on ? ' class="on"' : '') + ' title="' + esc(zone + ' · ' + nf(m.siteArea, 0) + '㎡ · ' + (m.region || '')) + '">' + esc(label + ' · ' + (m.jibun || m.address)) + '</button>';
  }

  function p3SelText() {
    if (!P3.site) return '';
    var s = P3.site, bits = [];
    if (s.jibun || s.address) bits.push(s.jibun || s.address);
    if (s.zoneText) bits.push(s.zoneText);
    if (s.siteArea) bits.push(nf(s.siteArea, 0) + '㎡');
    bits.push(P3.src === 'mock' ? '예시 필지' : P3.src === 'api-mock' ? 'DataHub mock' : P3.src === 'live' ? 'DataHub 조회' : '직접 입력');
    return bits.join(' · ');
  }

  function planCardHtml() {
    var m = P3.manual;
    var zones = (m.zones || []).map(function (z, i) {
      return '<div class="v2-zrow"><select data-zopt="' + i + '" aria-label="용도지역 ' + (i + 1) + '">' + zoneOptions(z.key) + '</select>' +
        '<input type="text" inputmode="decimal" data-zarea="' + i + '" value="' + esc(z.area) + '" placeholder="편입면적 ㎡" aria-label="용도지역 편입면적">' +
        (m.zones.length > 1 ? '<button type="button" class="v2-x" data-delzone="' + i + '" aria-label="용도지역 삭제">✕</button>' : '') + '</div>';
    }).join('');
    var lk = P3.lookup || {};
    return '<div id="p3Card" class="p3c">' +
      '<div class="p3c-top"><span class="p3c-lab">주소(지번)</span>' +
        '<span class="p3c-sel" id="p3Sel">' + (P3.site ? '✓ ' + esc(p3SelText()) : '') + '</span>' +
        '<label class="p3c-date">기준일 <input type="date" id="p3Base" value="' + esc(V2.baseDate) + '"></label></div>' +
      '<div class="p3c-row">' +
        '<input type="text" class="lft" id="p3Addr" value="' + esc(m.addr) + '" placeholder="주소·지번" aria-label="주소·지번">' +
        '<select id="p3Use" aria-label="목표 용도">' + USE_OPTS.map(function (u) { return '<option value="' + u[0] + '"' + (P3.targetUse === u[0] ? ' selected' : '') + '>' + u[1] + '</option>'; }).join('') + '</select>' +
        '<button type="button" class="btn sm" id="p3Lookup">지번 조회</button>' +
      '</div>' +
      '<div class="p3c-mock"><span>예시 필지</span>' + MOCK_ORDER.map(mockChipHtml).join('') + '</div>' +
      '<p class="p3c-msg' + (lk.kind === 'err' ? ' err' : (lk.kind === 'ok' ? ' ok' : '')) + '" id="p3LookupMsg"' + (lk.text ? '' : ' hidden') + '>' + esc(lk.text || '') + '</p>' +
      '<details class="p3c-man"' + (P3.manualOpen ? ' open' : '') + '><summary>직접 입력 (대지·용도지역·조건)</summary>' +
        '<div class="grid">' +
          '<label class="pf"><span>지번</span><input type="text" class="lft" data-m="jibun" value="' + esc(m.jibun) + '" placeholder="신림동 123-4"></label>' +
          '<label class="pf"><span>대지면적 <i>㎡</i></span><input type="text" inputmode="decimal" data-m="siteArea" value="' + esc(m.siteArea) + '" placeholder="18000"></label>' +
          '<label class="pf"><span>사용승인일</span><input type="date" data-m="useAprDay" value="' + esc(/^\d{4}-\d{2}-\d{2}$/.test(m.useAprDay) ? m.useAprDay : '') + '"></label>' +
          '<label class="pf"><span>가로구역 최고높이 <i>m</i></span><input type="text" inputmode="decimal" data-m="heightLimit" value="' + esc(m.heightLimit) + '" placeholder="미확인 시 비움"></label>' +
          '<label class="pf"><span>현황 도로 폭 <i>m</i></span><input type="text" inputmode="decimal" data-m="roadWidth" value="' + esc(m.roadWidth) + '" placeholder="미확인 시 비움"></label>' +
          '<label class="pf"><span>사업명</span><input type="text" class="lft" data-m="projectName" value="' + esc(m.projectName) + '" placeholder="신림동 공동주택 신축사업"></label>' +
          '<label class="pf"><span>고시 건폐율 상한 <i>%</i></span><input type="text" inputmode="decimal" data-m="bcr" value="' + esc(m.bcr) + '" placeholder="법정 상한"></label>' +
          '<label class="pf"><span>고시 용적률 상한 <i>%</i></span><input type="text" inputmode="decimal" data-m="far" value="' + esc(m.far) + '" placeholder="법정 상한"></label>' +
        '</div>' +
        '<div class="p3c-z"><span class="p3c-zl">용도지역</span>' + zones + '<button type="button" class="btn sm" id="p3AddZone">+ 용도지역</button></div>' +
        '<div class="p3c-manact"><button type="button" class="btn sm pri" id="p3RunManual">이 입력으로 채우기 →</button></div>' +
      '</details>' +
    '</div>';
  }

  /* ── 상태 표시·카드 다시 그리기 ──────────────────────────────────── */
  function p3Msg(kind, text) { P3.lookup = { kind: kind || '', text: text || '' }; P3.cardDirty = true; scheduleEnhance(); }

  function fillManualFromSite(site) {
    var m = P3.manual;
    m.addr = site.address || site.jibun || '';
    m.jibun = site.jibun || '';
    m.siteArea = site.siteArea != null ? String(site.siteArea) : '';
    m.zones = (site.zones || []).map(function (z) {
      var k = zoneKeyByLabel(z.name);
      return { key: k || ('n:' + z.name), area: z.area != null ? String(z.area) : '' };
    });
    if (!m.zones.length) m.zones = [{ key: 'z3il', area: '' }];
    m.heightLimit = site.heightLimit != null ? String(site.heightLimit) : '해당없음';
    m.roadWidth = site.roadWidth != null ? String(site.roadWidth) : '해당없음';
    m.useAprDay = site.useAprDay || '해당없음';
    m.projectName = site.projectName || '';
    if (site.targetUse) P3.targetUse = site.targetUse;
  }

  function buildManualSite() {
    var m = P3.manual;
    var area = numv(m.siteArea);
    if (!(area > 0)) return { error: '대지면적(㎡)을 입력하세요.' };
    var zs = [];
    m.zones.forEach(function (z) { if (z.key) zs.push({ name: zoneLabel(z.key), area: z.area === '' || z.area == null ? null : numv(z.area) }); });
    if (!zs.length) return { error: '용도지역을 고르세요.' };
    if (zs.length === 1 && zs[0].area == null) zs[0].area = area;
    var bcr = numv(m.bcr), far = numv(m.far);
    var raw = {
      address: (m.addr || '').trim() || (m.jibun || '').trim() || null, jibun: (m.jibun || '').trim() || null, pnu: null, sido: null, sgg: null, region: null,
      siteArea: area, zones: zs, overlays: [], districtUnitPlan: false, baseDate: V2.baseDate, targetUse: P3.targetUse,
      useAprDay: m.useAprDay || null, heightLimit: numv(m.heightLimit), roadWidth: numv(m.roadWidth),
      projectName: (m.projectName || '').trim() || null,
      caps: (bcr != null || far != null) ? { bcr: bcr, far: far, source: '직접 입력 고시 상한' } : null
    };
    return { site: normalizeClientSite(raw, P3.targetUse) };
  }

  /* ── 지번 조회 / 예시 필지 선택 — 예시·조회 성공 시 3안과 모든 단계를 자동으로 꽉 채운다 ── */
  function pickMock(key) {
    var m = MOCKS[key]; if (!m) return;
    var raw = JSON.parse(JSON.stringify(m)); raw.baseDate = V2.baseDate;
    var site = normalizeClientSite(raw, m.targetUse || P3.targetUse);
    P3.targetUse = site.targetUse || P3.targetUse;
    fillManualFromSite(site);
    P3.site = site; P3.src = 'mock';
    P3.lookup = { kind: '', text: '예시 필지 적용 중…' };
    P3.cardDirty = true; scheduleEnhance();
    var ok = generateABC({});
    if (ok) {
      P3.lookup = { kind: 'ok', text: '예시 필지 적용 — 1~3단계 입력값이 채워졌습니다. 「다음」으로 확인하세요.' };
      P3.cardDirty = true; scheduleEnhance();
    }
  }

  function doLookup(thenGenerate) {
    var q = (P3.manual.addr || '').trim();
    if (!q) { p3Msg('err', '주소·지번을 입력하세요.'); return; }
    if (location.protocol === 'file:') { p3Msg('err', '파일로 열면 지번 조회를 쓸 수 없습니다 — 예시 필지나 직접 입력을 쓰세요.'); return; }
    p3Msg('', '지번 조회 중…');
    var url = '/api/site/lookup?address=' + encodeURIComponent(q) + '&targetUse=' + encodeURIComponent(P3.targetUse) + '&baseDate=' + encodeURIComponent(V2.baseDate) + (/[?&]mock=1/.test(location.search) ? '&mock=1' : '');
    fetch(url, { headers: { 'Accept': 'application/json' } })
      .then(function (res) { return res.json().then(function (j) { return { status: res.status, ok: res.ok, j: j || {} }; }); })
      .then(function (x) {
        if (x.ok && x.j.ok && x.j.site) {
          var s = x.j.site; s.baseDate = V2.baseDate;
          P3.site = s; P3.src = x.j.mode === 'mock' ? 'api-mock' : 'live';
          fillManualFromSite(s);
          var w = (x.j.warnings || []).join(' ');
          P3.lookup = { kind: 'ok', text: (x.j.mode === 'mock' ? '[mock] ' : '[DataHub] ') + (w || '조회 완료') };
          P3.cardDirty = true; scheduleEnhance();
          if (thenGenerate) {
            var g = generateABC({});
            if (g) { P3.lookup = { kind: 'ok', text: (x.j.mode === 'mock' ? '[mock] ' : '[DataHub] ') + '조회 완료 — 입력값이 채워졌습니다.' }; P3.cardDirty = true; scheduleEnhance(); }
          }
        } else {
          var msg = (x.j && (x.j.message || x.j.error)) || ('조회 실패 (' + x.status + ')');
          if (x.status === 503 || /DATAHUB|DataHub|DATAHUB_CREDENTIAL/.test(String(msg))) msg = '지번 조회(DataHub)가 설정되지 않았습니다.';
          else msg = String(msg).slice(0, 140);
          p3Msg('err', msg + ' — 예시 필지나 직접 입력을 쓰세요.');
        }
      })
      .catch(function () { p3Msg('err', '지번 조회 서버에 연결할 수 없습니다 — 예시 필지나 직접 입력을 쓰세요.'); });
  }

  /* ── Plan3 결과 → 규모검토 장면(P 스냅샷) — 모든 입력 칸을 빈칸 없이 채운다.
   *   지상연면적 = 공급합(타입) + 부대시설 + 비주거(지상) → 용적률 = Plan3 farPct
   *   타입의 벽체공유 = (지상 목표 − 부대·비주거 − 전용합 − 코어공용 30%) ÷ 세대수
   *   주차배수 = (Plan3 계획 주차 − 비주거 법정) ÷ 세대수, 대당면적 42㎡(40×1.05 복도) */
  function altToSceneD(key, r, site) {
    var a = r.alternatives && r.alternatives[key]; if (!a || !a.overview) return null;
    var ov = a.overview, oi = ov.input || {}, p = a.plan || {};
    var region = regionCode(site || r.site);
    var amenSum = Math.round((ov.amen || []).reduce(function (s, f) { return s + (+f.plan || 0); }, 0) * 100) / 100;
    var uses = ov.uses || [];
    var ovTypes = ov.types || [];
    var nonHousing = uses.filter(function (u) {
      return u.kind === 'nonhousing' || (ovTypes.length === 0 && uses.length > 1 && /근린생활|지원시설/.test(u.name || ''));
    });
    var nonHArea = Math.round(nonHousing.reduce(function (s, u) { return s + (+u.area || 0); }, 0) * 10) / 10;
    var farArea = +oi.farArea || 0;
    var core = 30, types = [], amenUse = amenSum;
    if (ovTypes.length) {
      var exclSum = ovTypes.reduce(function (s, t) { return s + t.count * t.excl; }, 0);
      var cntAll = ovTypes.reduce(function (s, t) { return s + t.count; }, 0);
      try {
        if (PA && PA.amenLegal && cntAll > 0) {
          var legalAmen = +(PA.amenLegal(cntAll, region === '가', null).합계) || 0;
          if (legalAmen > amenUse) amenUse = Math.ceil(legalAmen * 100) / 100;
        }
      } catch (e) {}
      var targetSupply = farArea - amenUse - nonHArea;
      var wallPer = cntAll ? (targetSupply - exclSum - exclSum * core / 100) / cntAll : 0;
      if (!(wallPer >= 0)) { core = 0; wallPer = cntAll ? (targetSupply - exclSum) / cntAll : 0; }
      if (!(wallPer >= 0)) wallPer = 0;
      var wallR = String(Math.floor(wallPer * 100) / 100);
      types = ovTypes.map(function (t) { return { 구분: '분양', 세대수: String(t.count), 전용: String(t.excl), 벽체공유: wallR }; });
    } else {
      core = 0;
      var kTypes = [];
      uses.forEach(function (u) {
        if (nonHousing.indexOf(u) >= 0) return;
        var ua = null;
        if (/제조형|공장/.test(u.name)) ua = 150; else if (/업무형/.test(u.name)) ua = 70; else if (/지식산업센터/.test(u.name)) ua = 150;
        else if (/근린생활|지원시설/.test(u.name)) ua = 80; else if (/오피스텔/.test(u.name)) ua = 30;
        if (!ua) return;
        var n = Math.floor((+u.area || 0) / ua);
        if (n > 0) kTypes.push({ area: +u.area || 0, count: n });
      });
      var kCnt = kTypes.reduce(function (s, t) { return s + t.count; }, 0);
      try {
        if (PA && PA.amenLegal && kCnt > 0) { var la2 = +(PA.amenLegal(kCnt, region === '가', null).합계) || 0; if (la2 > amenUse) amenUse = Math.ceil(la2 * 100) / 100; }
      } catch (e) {}
      var targetH = farArea - nonHArea - amenUse;
      var areaSumK = kTypes.reduce(function (s, t) { return s + t.area; }, 0);
      if (kTypes.length && areaSumK > 0 && targetH > 0) {
        types = kTypes.map(function (t) {
          var per = targetH * t.area / areaSumK / t.count;
          return { 구분: '분양', 세대수: String(t.count), 전용: String(Math.floor(per * 100) / 100), 벽체공유: '0' };
        });
      } else if (p.units > 0 && targetH > 0) {
        types.push({ 구분: '분양', 세대수: String(p.units), 전용: String(Math.floor(targetH / p.units * 100) / 100), 벽체공유: '0' });
      }
    }
    var cnt = types.reduce(function (s, t) { return s + (+t.세대수 || 0); }, 0);
    // 조경계획은 법정(서울 15% 가정) 이상으로 보정 → 부적합 방지
    var landPlan = numv(oi.landPlan);
    var legalLand = Math.round((+oi.site || 0) * 0.15 * 10) / 10;
    if (landPlan == null || landPlan < legalLand) landPlan = legalLand;
    var nonHousingRows = nonHousing.map(function (u) { return { 용도: /노유자/.test(u.name) ? '노유자' : '근생', 층: '지상', 공급면적: String(Math.round(+u.area || 0)), 기타공용: '0' }; });
    // 비주거가 없는 용도(공동주택·오피스텔 단일용도)도 비주거 칸을 빈칸 없이 0㎡ 행으로 채워 둔다(toInput 은 공급면적>0 만 계산).
    if (!nonHousingRows.length) nonHousingRows = [{ 용도: '근생', 층: '지상', 공급면적: '0', 기타공용: '0' }];
    var d = {
      사업명: oi.name || '', 대지위치: oi.addr || '',
      건폐율: nstr(oi.bcrLim), 용적률: nstr(oi.farLim),
      기준용적률: nstr(oi.farLim),          // 기준=상한 → 완화 검산 비활성(빈칸 방지)
      상한세대수: '해당없음',
      지역: region, 설치제한지역: region === '가',
      대지면적: nstr(oi.site), 건축면적: nstr(oi.bld),
      코어공용: String(core), 기계전기: nstr(parseAmount(oi.mech)), 기타공용: '0',
      대당면적: '42', 주차배수: '1.2', 비주거주차: '0',
      지하층수: nstr(oi.basements), 지상층수: nstr(oi.floors), 높이: nstr(oi.height),
      높이상한: oi.heightLaw != null ? String(oi.heightLaw) : '해당없음',
      층수상한: oi.heightLaw != null ? String(Math.max(1, Math.floor(+oi.heightLaw / 3))) : '해당없음',
      부대시설: amenUse ? String(amenUse) : '0',
      조경계획: String(landPlan),
      공개공지계획: oi.pubPlan != null ? String(oi.pubPlan) : '0',
      부대가중: '1.1', 조경법정: '15',
      타입: types,
      비주거: nonHousingRows,
      조례: null
    };
    // 주차배수·비주거주차 보정 — 규모검토의 계획 주차(세대수×배수 + 비주거 계획)가 Plan3 parkPlan 과 같아지도록
    try {
      var H = planHook();
      if (PA && H && cnt > 0) {
        var rr = PA.compute(H.toInput(d));
        var legalNon = ((rr.주차 && rr.주차.법정근생) || 0) + ((rr.주차 && rr.주차.법정노유자) || 0);
        d.비주거주차 = String(legalNon);
        if (p.park && +p.park.plan > 0) {
          var rem = (+p.park.plan) - legalNon;
          if (rem > 0) d.주차배수 = String(Math.floor(rem / cnt * 1e4) / 1e4);
        }
      }
    } catch (e) {}
    if (!d.주차배수) d.주차배수 = '1.2';
    return d;
  }

  function buildScenes(r, site) {
    var out = [];
    ['A', 'B', 'C'].forEach(function (k) { var d = altToSceneD(k, r, site); if (d) out.push({ name: '안 ' + k, d: d }); });
    return out;
  }

  /* ── ⚡ A·B·C 3안 자동 생성 — 현재 단계는 유지하고 뒤 단계까지 전부 채운다 ── */
  function generateABC(opt) {
    opt = opt || {};
    if (!P3.site) { p3Msg('err', '먼저 예시 필지를 고르거나 지번을 조회하세요.'); return false; }
    var r = null;
    try { r = P3E.evaluate(P3.site, { baseDate: V2.baseDate, targetUse: P3.targetUse }); } catch (e) { r = { ok: false, error: '3안 계산 오류: ' + (e && e.message ? e.message : e) }; }
    if (!r || !r.ok) { P3.result = null; P3.err = (r && r.error) || '3안을 만들지 못했습니다.'; p3Msg('err', P3.err); return false; }
    P3.result = r; P3.err = ''; P3.gen++;
    // 직접 입력 상한도 계산된 고시 상한으로 채워 빈칸을 없앤다
    try { P3.manual.bcr = String(r.caps.bcr); P3.manual.far = String(r.caps.far); } catch (e) {}
    var scenes = buildScenes(r, P3.site);
    if (!scenes.length) { p3Msg('err', '3안을 만들지 못했습니다.'); return false; }
    var H = planHook(); if (!H) { p3Msg('err', '규모검토 화면을 찾지 못했습니다.'); return false; }
    if (!opt.skipConfirm && planCurHasData() && !(P3.autoFilled && P3.lastScnStr && stableStr(H.P.scn) === P3.lastScnStr)) {
      var ok = false;
      try { ok = window.confirm('지금 규모검토 입력(안 구성 포함)을 이 지번의 A·B·C 3안으로 채울까요?'); } catch (e) {}
      if (!ok) return false;
    }
    H.fill(scenes, null, false);   // 현재 단계(1단계)는 그대로 → 사용자가 「다음 → 다음」으로 이어서 확인
    P3.autoFilled = true; P3.altSel = 'A'; P3.detailTab = 'cmp'; closeSheetModal();
    try { P3.lastScnStr = stableStr(H.P.scn); } catch (e) {}
    P3.cardDirty = true; P3.altDirty = true; P3.resDirty = true; scheduleEnhance();
    toast2('입력값을 채웠습니다');
    return true;
  }

  function runManualGenerate() {
    var b = buildManualSite();
    if (b.error) { p3Msg('err', b.error); toast2(b.error); return; }
    P3.site = b.site; P3.src = 'manual';
    var ok = generateABC({});
    if (ok) { P3.lookup = { kind: 'ok', text: '입력값으로 채워졌습니다.' }; P3.cardDirty = true; scheduleEnhance(); }
  }

  function appUse(u) {
    if (u === 'apt' || u === 'mixed' || u === 'officetel' || u === 'retail' || u === 'hotel' || u === 'culture' || u === 'etc') return u;
    if (u === 'kic') return 'etc';
    if (u === 'neighborhood') return 'retail';
    return 'etc';
  }

  /* ── 2단계 — 안 선택 카드(A·B·C) · 주변 현황 스트립 ──────────────── */
  function curAlt() {
    var H = planHook();
    if (H && H.P && H.P.scn && H.P.scn[H.P.cur]) {
      var nm = H.P.scn[H.P.cur].name || '';
      var m = /^안\s*([ABC])(\b|\s|$)/.exec(nm);
      if (m) return m[1];
    }
    return P3.altSel || 'A';
  }

  function pickAlt(k) {
    if (!k) return;
    P3.altSel = k;
    var H = planHook();
    var idx = altSceneIndex(k);
    if (H && idx >= 0 && H.P && H.P.scn && idx !== H.P.cur) {
      try { H.switchScn(idx); } catch (e) {}
      try { H.result(); } catch (e) {}
    }
    P3.altDirty = true; P3.resDirty = true; scheduleEnhance();
  }

  function shortAltName(a) { return String((a && a.name) || '').replace(/^[ABC]안\s*·\s*/, ''); }

  /* ── 실시간 계산 — 2·3단계에서 입력을 고쳐도 4단계 카드·판정이 어긋나지 않게 각 안의 장면(P.scn)으로 다시 계산 ── */
  function altSceneIndex(k) {
    var H = planHook(); if (!H || !H.P || !H.P.scn) return -1;
    var re = new RegExp('^안\\s*' + k + '(\\b|\\s|$)');
    for (var i = 0; i < H.P.scn.length; i++) if (re.test(H.P.scn[i].name || '')) return i;
    return -1;
  }

  function altMetrics(k, a) {
    var p = (a && a.plan) || {};
    var m = { far: p.far, gfa: p.gfa, floors: p.floors, basements: p.basements, units: p.units,
      parkPlan: p.park && p.park.plan, parkLaw: p.park && p.park.law, unitWord: p.unitWord || p.unitsKind || '세대' };
    try {
      var H = planHook(), idx = altSceneIndex(k);
      if (H && idx >= 0 && H.P.scn[idx] && H.P.scn[idx].d && PA && PA.compute) {
        var inp = H.toInput(H.P.scn[idx].d);
        if (inp.대지면적 > 0 && inp.타입.length) {
          var rr = PA.compute(inp);
          m.far = rr.용적률 * 100; m.gfa = rr.연면적;
          m.floors = inp.지상층수 > 0 ? inp.지상층수 : p.floors;
          m.basements = inp.지하층수 != null ? inp.지하층수 : p.basements;
          m.units = rr.세대수;
          m.parkPlan = rr.주차.총주차;
          m.parkLaw = rr.주차.법정공동 + rr.주차.법정근생 + rr.주차.법정노유자;
        }
      }
    } catch (e) {}
    return m;
  }

  function altSummaryCard(k, r, cur) {
    var a = r.alternatives[k];
    var m = altMetrics(k, a);
    return '<button type="button" class="p3s-card' + (k === cur ? ' on' : '') + '" data-p3pick="' + k + '" aria-pressed="' + (k === cur) + '">' +
      '<span class="p3s-card-h"><span class="p3s-k">' + k + '</span><b>' + esc(shortAltName(a)) + '</b></span>' +
      '<span class="p3s-kpis">' +
        '<span><i>용적률</i><b>' + pctf(m.far) + '</b></span>' +
        '<span><i>연면적</i><b>' + nf(m.gfa, 0) + '<u>㎡</u></b></span>' +
        '<span><i>규모</i><b>지상 ' + esc(m.floors) + ' / 지하 ' + esc(m.basements) + '</b></span>' +
        '<span><i>' + esc(m.unitWord) + '</i><b>' + nf(m.units, 0) + '</b></span>' +
        '<span><i>주차 계획/법정</i><b>' + nf(m.parkPlan, 0) + ' / ' + nf(m.parkLaw, 0) + '</b></span>' +
      '</span>' +
    '</button>';
  }

  function altPickHtml() {
    var r = P3.result;
    if (!r) {
      return '<div class="v2-altpick"><div class="v2-altpick-h"><b>A·B·C 3안</b><span>3안 없음 — 1단계에서 예시 필지 선택 또는 지번 조회</span></div></div>';
    }
    var cur = curAlt();
    return '<div class="v2-altpick">' +
      '<div class="v2-altpick-h"><b>A·B·C 3안</b><span>카드를 눌러 전환</span></div>' +
      '<div class="v2-altgrid">' + ['A', 'B', 'C'].map(function (k) { return r.alternatives[k] ? altSummaryCard(k, r, cur) : ''; }).join('') + '</div>' +
    '</div>';
  }

  /* ── 현재 안(2·3단계에서 수정한 입력값 포함) 기준 영향평가·설치제한 재계산 ── */
  function livePlanOf(alt, inp, rr) {
    var p0 = (alt && alt.plan) || {}, p = {};
    Object.keys(p0).forEach(function (k) { p[k] = p0[k]; });
    if (!inp || !rr) return p;
    if (inp.건축면적 > 0) p.bld = inp.건축면적;
    if (inp.지상층수 > 0) p.floors = inp.지상층수;
    if (inp.지하층수 != null) p.basements = inp.지하층수;
    if (inp.높이 > 0) p.height = inp.높이;
    p.site = inp.대지면적;
    p.gfa = rr.연면적; p.gfaUp = rr.지상연면적; p.gfaDown = rr.지하연면적; p.farArea = rr.용적률산정면적;
    p.far = rr.용적률 * 100; p.bcr = rr.건폐율 * 100; p.units = rr.세대수;
    if (alt && (alt.archKey === 'apt' || alt.archKey === 'mixed')) p.housingUnits = rr.세대수;
    if (alt && alt.archKey === 'officetel') p.officetelUnits = rr.세대수;
    p.nonHousingArea = (inp.비주거 || []).reduce(function (s, b) { return s + (+b.공급면적 || 0) + (+b.기타공용 || 0); }, 0);
    var ratio = (p0.farArea && rr.용적률산정면적) ? rr.용적률산정면적 / p0.farArea : 1;
    if (Array.isArray(p0.areaByUse) && isFinite(ratio) && ratio > 0) p.areaByUse = p0.areaByUse.map(function (rw) { return Object.assign({}, rw, { area: Math.round((+rw.area || 0) * ratio * 100) / 100 }); });
    if (inp.조경계획 != null) { p.land = inp.조경계획; p.landRate = inp.대지면적 ? inp.조경계획 / inp.대지면적 * 100 : p0.landRate; }
    if (inp.기준 && inp.기준.조경법정 != null) p.landLawPct = inp.기준.조경법정 * 100;
    if (inp.공개공지계획 != null) { p.pub = inp.공개공지계획; p.pubRate = inp.대지면적 ? inp.공개공지계획 / inp.대지면적 * 100 : p0.pubRate; }
    // 주차: 공동주택·주상복합·오피스텔은 입력값(PA.compute)이 Plan3와 같은 기준. 지식산업센터·근린생활은 규모검토 검산이 공동주택 기준이라 Plan3의 용도별 법정 주차(지산 제조형 350㎡ 등)를 유지한다.
    if (rr.주차 && alt && alt.archKey !== 'kic' && alt.archKey !== 'neighborhood') p.park = { law: rr.주차.법정공동 + rr.주차.법정근생 + rr.주차.법정노유자, plan: rr.주차.총주차, ground: p0.park ? p0.park.ground : 0, under: Math.max(0, rr.주차.총주차 - (p0.park ? p0.park.ground : 0)), disabled: rr.주차.법정장애인, ev: rr.주차.법정전기차 };
    return p;
  }

  /* 현재 안 입력값 기준 R-LAW 16규칙 재평가(긴급 일관성) — Plan3 의 toRexLike 로 같은 모양을 만들어 엔진에 다시 넣는다 */
  function liveAmenList(rr) {
    function tier(N, table, overPer) { for (var i = 0; i < table.length; i++) if (N < table[i][0]) return table[i][1]; return table[table.length - 1][1] + (N - 2000) * (overPer || 0); }
    function r2(x) { return Math.round(x * 100) / 100; }
    var units = rr.세대수, fac = [];
    if (units >= 50) { var mgmt = Math.min(100, 10 + (units - 50) * 0.05); fac.push({ name: '관리사무소', law: r2(mgmt), plan: Math.ceil(mgmt * 100) / 100 }); }
    if (units < 100) return fac;
    var reqTotal = units >= 1000 ? (500 + units * 2) * 1.25 : units * 2.5 * 1.25;
    var group = [];
    if (units >= 150) group.push({ name: '경로당', law: tier(units, [[300, 99], [500, 198], [1000, 330], [1500, 580], [2000, 725]], 0.2) });
    if (units >= 300) group.push({ name: '어린이집', law: tier(units, [[500, 198], [1000, 330], [1500, 580], [2000, 725]], 0.2) });
    if (units >= 300) group.push({ name: '작은도서관', law: tier(units, [[500, 108], [1000, 158], [1500, 203], [2000, 298]], 0.1) });
    if (units >= 150) group.push({ name: '어린이놀이터', law: null, plan: units < 300 ? 300 : 500 });
    if (units >= 500) { group.push({ name: '주민운동시설', law: null, plan: 300 }); group.push({ name: '다함께돌봄센터', law: 66, plan: 66 }); }
    group.forEach(function (g) { if (g.plan == null) g.plan = Math.ceil(g.law * 100) / 100; });
    var sum = group.reduce(function (a, g) { return a + g.plan; }, 0);
    if (sum + 0.01 < reqTotal) group.push({ name: '주민공동시설', law: null, plan: Math.ceil((reqTotal - sum) * 100) / 100 });
    return fac.concat(group);
  }
  function liveRlaw(alt, k, site) {
    var base = alt && alt.rlaw;
    try {
      if (!P3E || typeof P3E.toRexLike !== 'function' || !window.RLawEngine || !PA || !PA.compute) return base;
      var H = planHook(); if (!H) return base;
      var inp = H.toInput();
      if (!(inp.대지면적 > 0) || !inp.타입.length) return base;
      if (k !== curAlt()) return base;
      var rr = PA.compute(inp);
      var p = livePlanOf(alt, inp, rr);
      var core = inp.코어공용비율 || 0;
      p.types = (inp.타입 || []).map(function (t) { return { excl: t.전용, count: t.세대수, ratio: 0, supply: t.전용 + (t.벽체공유 || 0) + core * t.전용 }; });
      p.amen = { facilities: liveAmenList(rr) };
      var siteLive = Object.assign({}, site || P3.site || {}, { siteArea: inp.대지면적 });
      if (!siteLive.targetUse) siteLive.targetUse = alt && alt.archKey;
      var caps = (P3.result && P3.result.caps) || (P3E.resolveCaps ? P3E.resolveCaps(siteLive) : null);
      var arch = P3E.ARCHES && P3E.ARCHES[siteLive.targetUse];
      if (!arch || !caps) return base;
      var rex = P3E.toRexLike(p, k, arch, siteLive, caps);
      var opts = { baseDate: V2.baseDate, region: siteLive.region };
      if (siteLive.seoulDowntown === true || siteLive.seoulDowntown === false) opts.seoulDowntown = siteLive.seoulDowntown;
      if (siteLive.districtUnitPlan === true || siteLive.districtUnitPlan === false) opts.districtUnitPlan = siteLive.districtUnitPlan;
      var out = RLAW.evaluate(rex, opts);
      return (out && out.rules && out.rules.length === 16) ? out : base;
    } catch (e) { return base; }
  }

  function liveImpacts(alt, k, site) {
    var base = alt && alt.impacts;
    if (!base || !window.Plan3Engine || typeof P3E.assessImpacts !== 'function') return base;
    var H = planHook(); if (!H || k !== curAlt()) return base;
    try {
      var inp = H.toInput();
      if (!(inp.대지면적 > 0) || !inp.타입.length || !PA || !PA.compute) return base;
      var rr = PA.compute(inp);
      var siteLive = Object.assign({}, site || P3.site || {}, { siteArea: inp.대지면적 });
      var planLive = livePlanOf(alt, inp, rr);
      var caps = (P3.result && P3.result.caps) || {};
      var th = (typeof P3E.checkThresholds === 'function') ? P3E.checkThresholds(planLive, siteLive, caps) : alt.thresholds;
      return P3E.assessImpacts(siteLive, planLive, caps, th, alt.rlawDigest && alt.rlawDigest.track);
    } catch (e) { return base; }
  }

  /* 영향평가 카드 '핵심 한 줄' — 긴 근거·법조문은 ④ 상세와 title 에만 둔다 */
  function shortSchool(name) { return String(name || '').replace(/(초등학교|중학교|고등학교)$/, function (m) { return ({ '초등학교': '초', '중학교': '중', '고등학교': '고' })[m] || m; }); }
  function impactShort(it, alt, site) {
    var p = (alt && alt.plan) || {};
    var edu = (alt && alt.impacts && alt.impacts.school) || null;
    // 현재 안(2·3단계에서 수정한 입력값) 기준 층수·연면적
    var fLive = p.floors, gLive = p.gfa;
    try { var Hq = planHook(); if (Hq && PA && PA.compute) { var iq = Hq.toInput(); if (iq.대지면적 > 0 && iq.타입.length) { var rq = PA.compute(iq); fLive = iq.지상층수 > 0 ? iq.지상층수 : p.floors; gLive = rq.연면적; } } } catch (eq) {}
    var id = it.id;
    if (id === 'edu') {
      var sch = edu && (edu.nearest || (edu.schools && edu.schools[0]));
      var nm = sch ? shortSchool(sch.name) + (sch.distance != null ? ' ' + sch.distance + 'm' : '') : '';
      if (it.status === '대상') {
        var why = [];
        if (fLive != null && fLive >= 21) why.push('지상 ' + fLive + '층');
        if (gLive != null && gLive >= 100000) why.push('연면적 10만㎡');
        if (!why.length) why.push('정비사업');
        return (nm || '학교 200m 내') + ' · ' + why.join(' · ');
      }
      if (it.status === '비대상') {
        if (edu && edu.count200 === 0) return '200m 내 학교 없음' + (nm ? ' · 최근접 ' + nm : '');
        if (sch) return nm + (fLive != null ? ' · 지상 ' + fLive + '층' : '') + ' (미달)';
      }
      return '학교 정보 없음';
    }
    if (id === 'eduLimit') {
      var useL = String((site && site.targetUseLabel) || '').split('(')[0] || '대상 용도';
      if (it.status === '주의') {
        var s1 = edu && (edu.nearest || (edu.schools && edu.schools[0]));
        return useL + ' · ' + (s1 ? shortSchool(s1.name) + (s1.distance != null ? ' ' + s1.distance + 'm' : '') : '보호구역') + ' · §9 제한';
      }
      if (it.status === '해당 없음') return (edu && edu.count200 === 0) ? '200m 내 학교 없음' : useL + ' · §9 열거 아님';
      return '학교 정보 없음';
    }
    if (id === 'under') {
      if (it.basements != null && it.depthM != null) return '지하 ' + it.basements + '층(약 ' + it.depthM + 'm)';
      return '지하층수 미확인';
    }
    if (id === 'traffic') {
      var parts = String(it.detail || '').split(' · ');
      var pick = parts.filter(function (x) { return /→\s*대상/.test(x); })[0] || parts[0] || '';
      var head = pick.split('→')[0].trim().replace('공동주택(아파트)', '아파트').replace('업무시설(일반업무·오피스텔)', '업무시설').replace('복합용도 Swa ', '복합 ').replace(/\s*\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();
      if (head && !/㎡/.test(head)) head += '㎡';
      return head;
    }
    if (id === 'disaster') {
      var mw = /주변 하천: ([^·]+)$/.exec(String(it.detail || ''));
      return '자동 판정 보류' + (mw ? ' · 하천 ' + mw[1].trim() : '');
    }
    return String(it.detail || '').split(' — ')[0];
  }
  var IMP_SHORT = { edu: '교육환경', eduLimit: '설치제한', under: '지하안전', traffic: '교통영향', env: '환경영향', smallEnv: '소규모환경', disaster: '재해영향' };

  /* ── 4단계 — 도식 대시보드 + 확인된 결과 + 도면 설계 시 고려사항 (v2.4 · 2026-12-20) ──
   *  · 결과 요약 제목 옆 A·B·C 탭(PlanUI 가 그린다)으로 선택 안만 깔끔하게 보여 준다.
   *  · SVG 삽도: 대지 대비 건축면적(건폐율) · 용적률 게이지 · 층수·높이 단면 매스 · 지상/지하 주차 배분.
   *  · 토지·규모 수치로 바로 확인된 결과만 배지로, 도면이 있어야 확인할 항목은 「도면 설계 시 고려사항」으로 분리.
   *  · 안전 멈춤·STOP·PASS·확인 필요·자동 판정 보류 같은 내부 용어는 화면 문구에서 걷어 낸다. */

  function cleanUi(s) {
    return String(s == null ? '' : s)
      .replace(/\[(?:입지·도면 확인|지자체 조례 확인|절차·실사 확인|고시·공동부령 확인|해석·유권 확인|법령 확인|도면 확인)\]/g, '')
      .replace(/\s*축\s*\d+\b/g, '')
      .replace(/\[상태\]\s*\[축·태그\]\s*\[사유\]\s*\[확인할 항목\]/g, '')
      .replace(/안전\s*멈춤/g, '설계 반영')
      .replace(/확인\s*필요\s*\(\s*STOP\s*\)/g, '설계 단계 확인')
      .replace(/확인\s*필요/g, '확인')
      .replace(/\s*\(\s*R-LAW-\d+\s*\)/g, '')
      .replace(/\bR-LAW-\d+\b/g, '')
      .replace(/\[STOP\]/g, '[설계 반영]')
      .replace(/\[PASS\]/g, '[적합]')
      .replace(/\[FAIL\]/g, '[불일치]')
      .replace(/\[NA\]/g, '[해당 없음]')
      .replace(/\bSTOP\b/g, '설계 반영')
      .replace(/\bPASS\b/g, '적합')
      .replace(/\bFAIL\b/g, '불일치')
      .replace(/\bNA\b/g, '해당 없음')
      .replace(/자동\s*판정\s*보류/g, '설계 단계 검토')
      .replace(/자동\s*판정하지\s*않음/g, '설계 단계에서 검토')
      .replace(/판정할\s*수\s*없습니다/g, '도면·자료로 확인합니다')
      .replace(/판정하지\s*않습니다/g, '도면·자료로 확인합니다');
  }

  function okIco(ok) {
    if (ok) return '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><circle cx="8" cy="8" r="7" fill="#141413"/><path d="M4.6 8.2l2.2 2.2 4.6-4.8" fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    return '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><circle cx="8" cy="8" r="7" fill="#B8421B"/><path d="M8 4.2v4.8M8 11.3v.4" fill="none" stroke="#fff" stroke-width="1.7" stroke-linecap="round"/></svg>';
  }

  /* ── SVG 도식 4종 ─────────────────────────────────────────────────── */
  function svgSite(p, rr, inp, caps) {
    var site = (inp && inp.대지면적 > 0) ? inp.대지면적 : (p.site || 0);
    var bld = (inp && inp.건축면적 > 0) ? inp.건축면적 : (p.bld || 0);
    var bcr = site > 0 ? bld / site : 0;
    var cap = (caps && caps.bcr != null) ? caps.bcr : (inp && inp.기준 && inp.기준.건폐율상한 != null ? inp.기준.건폐율상한 * 100 : null);
    var bad = cap != null && bcr * 100 > cap + 1e-6;
    var sx = 36, sy = 28, sw = 188, sh = 86;
    var r = Math.max(0.0001, Math.min(1, bcr));
    var fw = Math.max(8, sw * Math.sqrt(r)), fh = Math.max(6, sh * Math.sqrt(r));
    var fx = sx + (sw - fw) / 2, fy = sy + (sh - fh) / 2;
    var fill = bad ? '#B8421B' : '#141413';
    var fit = fw >= 54 && fh >= 15;
    var s = '<svg class="v2-svg" viewBox="0 0 260 136" role="img" aria-label="대지면적 대비 건축면적 도식">';
    s += '<rect x="' + sx + '" y="' + sy + '" width="' + sw + '" height="' + sh + '" rx="3" fill="#F7F6F2" stroke="#141413" stroke-opacity=".34" stroke-width="1.2"/>';
    s += '<line x1="' + sx + '" y1="20" x2="' + (sx + sw) + '" y2="20" stroke="#141413" stroke-opacity=".34" stroke-width="1"/>';
    s += '<line x1="' + sx + '" y1="16" x2="' + sx + '" y2="24" stroke="#141413" stroke-opacity=".34" stroke-width="1"/>';
    s += '<line x1="' + (sx + sw) + '" y1="16" x2="' + (sx + sw) + '" y2="24" stroke="#141413" stroke-opacity=".34" stroke-width="1"/>';
    s += '<text x="' + (sx + sw / 2) + '" y="13" text-anchor="middle" class="v2-svgt">대지 ' + nf(site, 0) + '㎡</text>';
    s += '<rect x="' + fx.toFixed(1) + '" y="' + fy.toFixed(1) + '" width="' + fw.toFixed(1) + '" height="' + fh.toFixed(1) + '" rx="1.5" fill="' + fill + '"/>';
    if (fit) s += '<text x="' + (fx + fw / 2).toFixed(1) + '" y="' + (fy + fh / 2 + 3.5).toFixed(1) + '" text-anchor="middle" class="v2-svgb">' + nf(bld, 0) + '㎡</text>';
    s += '<text x="' + sx + '" y="' + (sy + sh + 17) + '" class="v2-svgt2">' + (cap != null ? '건폐율 상한 ' + pctf(cap) : '건폐율 ' + pctf(bcr * 100)) + '</text>';
    s += '</svg>';
    return s;
  }

  function svgFar(p, rr, inp, caps) {
    var far = rr ? rr.용적률 * 100 : p.far;
    var cap = (caps && caps.far != null) ? caps.far : (inp && inp.기준 && inp.기준.용적률상한 != null ? inp.기준.용적률상한 * 100 : null);
    var val = (far != null && isFinite(far)) ? far : 0;
    var max = Math.max(val, cap || 0, 1) * 1.12;
    var frac = Math.max(0, Math.min(1, val / max));
    var bad = cap != null && val > cap + 1e-6;
    var cx = 130, cy = 104, R = 84;
    var d = 'M ' + (cx - R) + ' ' + cy + ' A ' + R + ' ' + R + ' 0 0 1 ' + (cx + R) + ' ' + cy;
    var col = bad ? '#B8421B' : '#141413';
    var s = '<svg class="v2-svg" viewBox="0 0 260 136" role="img" aria-label="용적률 게이지">';
    s += '<path d="' + d + '" fill="none" stroke="#E8E4DA" stroke-width="13" stroke-linecap="round"/>';
    if (frac > 0.002) s += '<path class="v2-far-arc" d="' + d + '" fill="none" stroke="' + col + '" stroke-width="13" stroke-linecap="round" pathLength="100" stroke-dasharray="' + (frac * 100).toFixed(2) + ' 100"/>';
    if (cap != null) {
      var cf = Math.max(0, Math.min(1, cap / max));
      var a = Math.PI * (1 - cf);
      var tx = cx + R * Math.cos(a), ty = cy - R * Math.sin(a);
      var tx2 = cx + (R + 9) * Math.cos(a), ty2 = cy - (R + 9) * Math.sin(a);
      s += '<line x1="' + tx.toFixed(1) + '" y1="' + ty.toFixed(1) + '" x2="' + tx2.toFixed(1) + '" y2="' + ty2.toFixed(1) + '" stroke="#E04E26" stroke-width="2" stroke-linecap="round"/>';
      s += '<circle cx="' + tx.toFixed(1) + '" cy="' + ty.toFixed(1) + '" r="3.2" fill="#fff" stroke="#E04E26" stroke-width="1.6"/>';
    }
    s += '<text x="' + cx + '" y="' + (cy - 10) + '" text-anchor="middle" class="v2-svgt" style="font-size:12px">' + (cap != null ? '상한 ' + pctf(cap) : '용적률') + '</text>';
    var gfaT = rr ? rr.연면적 : p.gfa;
    s += '<text x="' + cx + '" y="' + (cy + 20) + '" text-anchor="middle" class="v2-svgt2">연면적 ' + nf(gfaT, 0) + '㎡</text>';
    s += '</svg>';
    return s;
  }

  function svgMass(p, rr, inp) {
    var floors = (inp && inp.지상층수 > 0) ? inp.지상층수 : (p.floors || 0);
    var basements = (inp && inp.지하층수 != null) ? inp.지하층수 : (p.basements || 0);
    var height = (inp && inp.높이 > 0) ? inp.높이 : (p.height || 0);
    var hl = (inp && inp.기준 && inp.기준.높이상한 != null) ? inp.기준.높이상한 : null;
    var gy = 100, topY = 16;
    var scaleMax = Math.max(height || 1, hl || 0) * 1.1;
    var pxM = (gy - topY) / scaleMax;
    var th = Math.max(10, height * pxM);
    var tw = 62, tx = 130 - tw / 2;
    var n = Math.max(1, Math.round(floors || 1));
    var nShow = Math.min(n, 36);
    var bh = th / nShow;
    var s = '<svg class="v2-svg" viewBox="0 0 260 136" role="img" aria-label="지상·지하 층수와 높이 단면 도식">';
    if (hl != null) {
      var ly = gy - hl * pxM;
      s += '<line x1="24" y1="' + ly.toFixed(1) + '" x2="236" y2="' + ly.toFixed(1) + '" stroke="#E04E26" stroke-width="1.2" stroke-dasharray="4 3"/>';
      s += '<text x="236" y="' + (ly - 4).toFixed(1) + '" text-anchor="end" class="v2-svgt2" style="fill:#C23C16">높이 상한 ' + nf(hl, 1) + 'm</text>';
    }
    for (var i = 0; i < nShow; i++) {
      var y = gy - (i + 1) * bh;
      s += '<rect x="' + tx + '" y="' + y.toFixed(2) + '" width="' + tw + '" height="' + Math.max(0.6, bh - 0.5).toFixed(2) + '" fill="#141413" fill-opacity="' + (i % 2 ? '0.8' : '0.94') + '"/>';
    }
    var b = Math.max(0, Math.round(basements || 0));
    if (b > 0) {
      var bTotal = Math.min(28, Math.max(12, b * 8));
      var bBand = bTotal / b;
      for (var j = 0; j < b; j++) {
        s += '<rect x="' + tx + '" y="' + (gy + j * bBand + 0.3).toFixed(2) + '" width="' + tw + '" height="' + (bBand - 0.6).toFixed(2) + '" fill="#4A4842" fill-opacity="' + (j % 2 ? '0.78' : '0.92') + '"/>';
      }
    }
    s += '<line x1="22" y1="' + gy + '" x2="238" y2="' + gy + '" stroke="#141413" stroke-width="1.4"/>';
    for (var gx = 34; gx <= 226; gx += 16) s += '<line x1="' + gx + '" y1="' + (gy + 2) + '" x2="' + (gx - 5) + '" y2="' + (gy + 8) + '" stroke="#141413" stroke-opacity=".28" stroke-width="1"/>';
    if (b > 0) s += '<text x="' + (tx - 8) + '" y="' + (gy + 12) + '" text-anchor="end" class="v2-svgt">지하 ' + b + '층</text>';
    s += '<line x1="' + (tx + tw + 12) + '" y1="' + gy + '" x2="' + (tx + tw + 12) + '" y2="' + (gy - th).toFixed(1) + '" stroke="#141413" stroke-opacity=".38" stroke-width="1"/>';
    s += '<line x1="' + (tx + tw + 8) + '" y1="' + gy + '" x2="' + (tx + tw + 16) + '" y2="' + gy + '" stroke="#141413" stroke-opacity=".38" stroke-width="1"/>';
    s += '<line x1="' + (tx + tw + 8) + '" y1="' + (gy - th).toFixed(1) + '" x2="' + (tx + tw + 16) + '" y2="' + (gy - th).toFixed(1) + '" stroke="#141413" stroke-opacity=".38" stroke-width="1"/>';
    s += '<text x="' + (tx + tw + 21) + '" y="' + (gy - th / 2 + 3) + '" class="v2-svgt2">' + nf(height, 1) + 'm</text>';
    s += '</svg>';
    return s;
  }

  function svgPark(p, rr) {
    var plan = 0, law = 0;
    if (rr && rr.주차) {
      plan = rr.주차.총주차 || 0;
      law = (rr.주차.법정공동 || 0) + (rr.주차.법정근생 || 0) + (rr.주차.법정노유자 || 0);
    } else if (p.park) { plan = p.park.plan || 0; law = p.park.law || 0; }
    var pk = p.park || {};
    var g = Math.max(0, Math.min(plan, +pk.ground || 0));
    var u = Math.max(0, plan - g);
    var maxV = Math.max(plan, law, 1);
    var x0 = 52, bw = 188, y1 = 20, h1 = 20, y2 = 60, h2 = 12;
    var gw = bw * g / maxV, uw = bw * u / maxV, lw = bw * law / maxV;
    var ok = plan >= law;
    var s = '<svg class="v2-svg" viewBox="0 0 260 126" role="img" aria-label="지상·지하 주차 배분 도식">';
    s += '<text x="' + x0 + '" y="13" class="v2-svgt2">계획</text>';
    s += '<rect x="' + x0 + '" y="' + y1 + '" width="' + bw + '" height="' + h1 + '" rx="3" fill="#F1EFE7"/>';
    if (gw > 0.5) s += '<rect class="v2-pk-fill" x="' + x0 + '" y="' + y1 + '" width="' + gw.toFixed(1) + '" height="' + h1 + '" rx="2" fill="#E04E26"/>';
    if (uw > 0.5) s += '<rect class="v2-pk-fill" x="' + (x0 + gw).toFixed(1) + '" y="' + y1 + '" width="' + uw.toFixed(1) + '" height="' + h1 + '" rx="2" fill="#141413"/>';
    s += '<text x="' + x0 + '" y="' + (y2 - 4) + '" class="v2-svgt2">법정</text>';
    s += '<rect x="' + x0 + '" y="' + y2 + '" width="' + bw + '" height="' + h2 + '" rx="3" fill="#F1EFE7"/>';
    s += '<rect class="v2-pk-fill" x="' + x0 + '" y="' + y2 + '" width="' + Math.max(2, lw).toFixed(1) + '" height="' + h2 + '" rx="2" fill="#B9B4A6"/>';
    var diff = plan - law;
    s += '<text x="' + x0 + '" y="94" class="v2-svgt">' + (ok ? '법정보다 ' + nf(diff, 0) + '대 여유' : '법정보다 ' + nf(-diff, 0) + '대 부족') + '</text>';
    s += '<rect x="' + x0 + '" y="105" width="9" height="9" rx="2" fill="#E04E26"/><text x="' + (x0 + 13) + '" y="113" class="v2-svgt2">지상 ' + nf(g, 0) + '대</text>';
    s += '<rect x="' + (x0 + 78) + '" y="105" width="9" height="9" rx="2" fill="#141413"/><text x="' + (x0 + 91) + '" y="113" class="v2-svgt2">지하 ' + nf(u, 0) + '대</text>';
    s += '</svg>';
    return s;
  }

  /* ── 도식 대시보드 (4칸, 카드 중첩 없이 구분선만) ─────────────────── */
  function dashHtml(p, rr, inp, caps) {
    var bcrPct = rr ? rr.건폐율 * 100 : (p.bcr != null ? p.bcr : null);
    var farPct = rr ? rr.용적률 * 100 : (p.far != null ? p.far : null);
    var bcrCap = (caps && caps.bcr != null) ? caps.bcr : (inp && inp.기준 && inp.기준.건폐율상한 != null ? inp.기준.건폐율상한 * 100 : null);
    var farCap = (caps && caps.far != null) ? caps.far : (inp && inp.기준 && inp.기준.용적률상한 != null ? inp.기준.용적률상한 * 100 : null);
    var bcrOk = bcrCap == null || bcrPct == null || bcrPct <= bcrCap + 1e-6;
    var farOk = farCap == null || farPct == null || farPct <= farCap + 1e-6;
    var site = inp && inp.대지면적 > 0 ? inp.대지면적 : (p.site || 0);
    var bld = inp && inp.건축면적 > 0 ? inp.건축면적 : (p.bld || 0);
    var floors = inp && inp.지상층수 > 0 ? inp.지상층수 : p.floors;
    var basements = inp && inp.지하층수 != null ? inp.지하층수 : p.basements;
    var height = inp && inp.높이 > 0 ? inp.높이 : p.height;
    var hl = inp && inp.기준 && inp.기준.높이상한 != null ? inp.기준.높이상한 : null;
    var units = rr ? rr.세대수 : p.units;
    var unitWord = p.unitWord || p.unitsKind || '세대';
    var gfaUp = rr ? rr.지상연면적 : p.gfaUp;
    var gfaDown = rr ? rr.지하연면적 : p.gfaDown;
    var gfa = rr ? rr.연면적 : p.gfa;
    var plan = 0, law = 0;
    if (rr && rr.주차) { plan = rr.주차.총주차 || 0; law = (rr.주차.법정공동 || 0) + (rr.주차.법정근생 || 0) + (rr.주차.법정노유자 || 0); }
    else if (p.park) { plan = p.park.plan || 0; law = p.park.law || 0; }
    var pk = p.park || {};
    var g = Math.max(0, Math.min(plan, +pk.ground || 0));
    var u = Math.max(0, plan - g);
    var pill = function (ok, y, n) { return '<span class="v2-dpill ' + (ok ? 'ok' : 'bad') + '">' + (ok ? y : n) + '</span>'; };
    var massPill = hl != null ? pill((height || 0) <= hl + 1e-6, '적합', '초과') : '';
    return '<div class="v2-dash">' +
      '<div class="v2-dcol"><div class="v2-dh"><span class="v2-dlab">대지 · 건폐율</span>' + (bcrCap != null ? pill(bcrOk, '적합', '초과') : '') + '</div>' +
        '<div class="v2-dfig">' + pctf(bcrPct) + '</div>' +
        svgSite(p, rr, inp, caps) + '</div>' +
      '<div class="v2-dcol"><div class="v2-dh"><span class="v2-dlab">용적률</span>' + (farCap != null ? pill(farOk, '적합', '초과') : '') + '</div>' +
        '<div class="v2-dfig">' + pctf(farPct) + '</div>' +
        svgFar(p, rr, inp, caps) + '</div>' +
      '<div class="v2-dcol"><div class="v2-dh"><span class="v2-dlab">규모 · 높이</span>' + massPill + '</div>' +
        '<div class="v2-dfig">지상 ' + esc(floors) + '층<em> · ' + nf(units, 0) + esc(unitWord) + '</em></div>' +
        svgMass(p, rr, inp) + '</div>' +
      '<div class="v2-dcol"><div class="v2-dh"><span class="v2-dlab">주차</span>' + pill(plan >= law, '충족', '부족') + '</div>' +
        '<div class="v2-dfig">' + nf(plan, 0) + '대<em> · 법정 ' + nf(law, 0) + '대</em></div>' +
        svgPark(p, rr) + '</div>' +
      '</div>';
  }

  /* ── 확인된 결과 — 법정 기준 충족(검산) · 영향평가 배지 ──────────── */
  var CHECK_FMT = {
    '용적률': function (c) { return '용적률 ' + pctf(c.값 * 100) + ' · 상한 ' + pctf(c.기준 * 100); },
    '건폐율': function (c) { return '건폐율 ' + pctf(c.값 * 100) + ' · 상한 ' + pctf(c.기준 * 100); },
    '주차대수': function (c) { return '주차 ' + nf(c.값, 0) + '대 · 법정 ' + nf(c.기준, 0) + '대'; },
    '85㎡ 이하 세대비': function (c) { return '85㎡ 이하 ' + pctf(c.값 * 100) + ' (기준 ' + pctf(c.기준 * 100) + ')'; },
    '높이': function (c) { return '높이 ' + nf(c.값, 1) + 'm · 상한 ' + nf(c.기준, 1) + 'm'; },
    '지상 층수': function (c) { return '지상 ' + nf(c.값, 0) + '층 · 상한 ' + nf(c.기준, 0) + '층'; },
    '부대복리 법정 면적': function (c) { return '부대복리 ' + nf(c.값, 1) + '㎡ · 법정 ' + nf(c.기준, 1) + '㎡'; },
    '비주거 주차 최고한도(설치제한지역)': function (c) { return '비주거 주차 ' + nf(c.값, 0) + '대 · 한도 ' + nf(c.기준, 0) + '대'; },
    '조경': function (c) { return '조경 ' + nf(c.값, 0) + '㎡ · 법정 ' + nf(c.기준, 0) + '㎡'; },
    '공개공지': function (c) { return '공개공지 ' + nf(c.값, 0) + '㎡ · 법정 ' + nf(c.기준, 0) + '㎡'; }
  };
  /* 대시보드에서 이미 보여 주는 항목(건폐율·용적률·주차·높이·층수)은 칩에서 빼 중복을 줄인다 */
  var CHECK_SKIP_TOP = { '용적률': 1, '건폐율': 1, '주차대수': 1, '높이': 1, '지상 층수': 1 };

  function confirmedHtml(rr, imp, l, alt, site) {
    var chips = [];
    if (rr && rr.검산) {
      rr.검산.forEach(function (c) {
        if (CHECK_SKIP_TOP[c.항목]) return;
        if (c.판정 !== '적합' && c.판정 !== '부적합') return;
        if (/비주거 주차/.test(c.항목) && !(+c.값) && !(+c.기준)) return;
        var t = CHECK_FMT[c.항목] ? CHECK_FMT[c.항목](c) : (c.항목 + ' ' + vstr(c.값) + ' / 기준 ' + vstr(c.기준));
        chips.push('<span class="v2-cf' + (c.판정 === '적합' ? '' : ' bad') + '">' + okIco(c.판정 === '적합') + '<span>' + esc(t) + '</span></span>');
      });
    }
    // 영향평가 · 인허가 대상 여부 — 실제 대상(hit)·설치제한 주의(warn)만 배지로 보여 주고 비대상·해당 없음 배지는 숨긴다(v3.0.1).
    // 전부 비대상이면 「대상 항목 없음」 한 줄, 확인 필요(stop)만 남으면 영역을 숨긴다.
    var allItems = (imp && imp.items) || [];
    var items = allItems.filter(function (it) { return it.tone === 'hit' || it.tone === 'warn'; });
    items.sort(function (a, b) { var w = { hit: 0, warn: 1 }; return (w[a.tone] == null ? 9 : w[a.tone]) - (w[b.tone] == null ? 9 : w[b.tone]); });
    var impHtml = items.map(function (it) {
      var name = it.id === 'eduLimit' ? '설치제한시설' : (it.label || IMP_SHORT[it.id] || '');
      var long = it.label || name;
      var line = impactShort(it, alt, site);
      var showLine = line && line !== '—' && String(line).length <= 48;
      return '<span class="v2-impb t-' + esc(it.tone || 'na') + '" title="' + esc(long + (it.detail ? ' — ' + it.detail : '') + (it.basis ? ' · ' + it.basis : '')) + '"><b>' + esc(name) + '</b> ' + esc(cleanUi(it.status)) + (showLine ? ' <i>' + esc(cleanUi(line)) + '</i>' : '') + '</span>';
    }).join('');
    var impUndetermined = allItems.some(function (it) { return it.tone === 'stop'; });
    var impBlock = '';
    if (impHtml) impBlock = '<div class="v2-sec-h"><b>영향평가 · 인허가 대상 여부</b></div><div class="v2-improw">' + impHtml + '</div>';
    else if (allItems.length && !impUndetermined) impBlock = '<div class="v2-sec-h"><b>영향평가 · 인허가 대상 여부</b></div><div class="v2-improw"><span class="v2-impnone">대상 항목 없음</span></div>';
    var notes = ((imp && imp.warnings) || []).slice();
    var bad = rr ? rr.검산.filter(function (c) { return c.판정 === '부적합'; }).length : 0;
    if (bad) notes.unshift('검산 부적합 ' + bad + '건 — 아래 「상세 검산」에서 확인');
    var noteHtml = notes.length ? '<ul class="v2-notes">' + notes.map(function (w) { return '<li>' + esc(cleanUi(w)) + '</li>'; }).join('') + '</ul>' : '';
    if (!chips.length && !impBlock && !noteHtml) return '';
    return '<div class="v2-conf">' +
      (chips.length ? '<div class="v2-sec-h"><b>법정 기준 충족</b></div><div class="v2-chips">' + chips.join('') + '</div>' : '') +
      impBlock +
      noteHtml + '</div>';
  }

  /* ── 도면 설계 시 고려사항 — 도면(배치·평면·단면)이 있어야 확인할 항목 ── */
  var CK_ICO = {
    sun: '<circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.6M12 18.9v2.6M2.5 12h2.6M18.9 12h2.6M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M18.7 5.3l-1.8 1.8M7.1 16.9l-1.8 1.8"/>',
    setback: '<rect x="3.5" y="3.5" width="17" height="17" rx="1.5"/><rect x="7.5" y="7.5" width="9" height="9" rx="1" stroke-dasharray="2.4 2"/><path d="M12 5.5v2M12 16.5v2M5.5 12h2M16.5 12h2"/>',
    road: '<path d="M8.5 3.5L5.5 20.5M15.5 3.5l3 17M12 4v2.6M12 10.7v2.6M12 17.4v2.6"/>',
    height: '<path d="M4 20.5h16M7 20.5V9.5l5-4 5 4v11"/><path d="M12 8v8M9.5 10.5L12 8l2.5 2.5"/>',
    fire: '<path d="M12 3.2l7.5 2.9v5.4c0 4.4-3 8.1-7.5 9.3-4.5-1.2-7.5-4.9-7.5-9.3V6.1L12 3.2z"/><path d="M12 8.2c1.6 1.8 2.6 3 2.6 4.8a2.6 2.6 0 11-5.2 0c0-1 .5-1.8 1.2-2.6.2 1 .7 1.5 1.2 1.8-.2-1.4-.1-2.6.2-4z"/>',
    flood: '<path d="M3 8.5c2.2-1.8 4.3-1.8 6.5 0s4.3 1.8 6.5 0 4.3-1.8 6.5 0M3 13.5c2.2-1.8 4.3-1.8 6.5 0s4.3 1.8 6.5 0 4.3-1.8 6.5 0M3 18.5c2.2-1.8 4.3-1.8 6.5 0s4.3 1.8 6.5 0 4.3-1.8 6.5 0"/>',
    heritage: '<path d="M4 21h16M6 21V10M10 21V10M14 21V10M18 21V10M3.5 10h17L12 4l-8.5 6z"/>',
    plane: '<path d="M21 12l-7.4 1.1-2.7 5.8h-1.7l1.1-5.5-4.2.6-1.5 2h-1.2l.7-3-.7-3h1.2l1.5 2 4.2.6-1.1-5.5h1.7l2.7 5.8L21 12z"/>',
    renew: '<path d="M20 12a8 8 0 10-2.4 5.7M20 5.5v5h-5"/>',
    leaf: '<path d="M5 19c0-8 5-13 14-14 0 9-4 14-12 14H5z"/><path d="M5 19l7-7"/>',
    scale: '<path d="M12 4v16M7 20h10M5 7h14M5 7l-2.5 6h5L5 7zM19 7l-2.5 6h5L19 7z"/>',
    traffic: '<rect x="6" y="3.5" width="12" height="14.5" rx="3"/><path d="M6 10h12M9 18.5v2M15 18.5v2M9 7h.01M15 7h.01"/>',
    park: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M9.5 17V8h4a2.8 2.8 0 010 5.6h-4"/>',
    review: '<path d="M6 3.5h9l3 3v14H6z"/><path d="M9 11h6M9 14.5h6M9 7.8h3"/>',
    doc: '<path d="M6 3.5h8l4 4v13H6z"/><path d="M14 3.5v4h4M9 12h6M9 15.5h6"/>',
    school: '<path d="M3 10l9-5 9 5-9 5-9-5z"/><path d="M7 12.5v4.5c2.8 1.8 7.2 1.8 10 0v-4.5M21 10v6"/>',
    zone: '<path d="M4 7l8-3.5L20 7v10l-8 3.5L4 17V7z"/><path d="M4 7l8 3.5L20 7M12 10.5V20.5"/>',
    default: '<circle cx="12" cy="12" r="8"/><path d="M12 8v5M12 15.8v.4"/>'
  };
  function ckIcon(name) {
    return '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (CK_ICO[name] || CK_ICO.default) + '</svg>';
  }

  function stopToCheck(st, ctx) {
    var id = st.ruleId || '', r = String(st.reason || '');
    if (id === 'R-LAW-05') {
      var m = /너비\s*([\d.]+)m\s*이상\s*도로에\s*([\d.]+)m\s*이상\s*접도/.exec(r);
      var line = m ? ('너비 ' + m[1] + 'm 이상 도로에 ' + m[2] + 'm 이상 접도') : '도로 폭·접도 길이 — 배치도에서 확인';
      if (ctx.roadWidth) line += ' (전면 도로 ' + ctx.roadWidth + 'm)';
      return { key: 'road', ord: 1, ico: 'road', cat: '배치', title: '접도 · 건축선', line: line };
    }
    if (id === 'R-LAW-06') {
      var m6 = /건축선\s*(?:건축선\s*)?([\d.]+m)\s*\/\s*인접대지경계선\s*([\d.]+m)/.exec(r);
      return { key: 'setback', ord: 2, ico: 'setback', cat: '배치', title: '대지 안의 공지', line: m6 ? ('건축선 ' + m6[1] + ' · 인접대지경계선 ' + m6[2] + ' 이격') : '건축선·인접대지경계선 이격 — 배치도에서 확인' };
    }
    if (id === 'R-LAW-07') {
      if (/가로구역/.test(r)) {
        return { key: 'street', ord: 4, ico: 'height', cat: '높이', title: '가로구역 최고높이', line: ctx.heightLimit ? ('가로구역 최고높이 ' + ctx.heightLimit + 'm 이하') : '가로구역별 최고높이 고시 — 높이 계획에 반영' };
      }
      var m7 = /높이\s*([\d.]+)m\s*>\s*17m\s*→\s*([\d.]+)m\s*이상/.exec(r);
      return { key: 'sun', ord: 3, ico: 'sun', cat: '배치', title: '일조권 사선제한', line: m7 ? ('높이 ' + m7[1] + 'm → 정북 이격 ' + m7[2] + 'm 이상') : '정북방향 이격 · 채광창 — 배치·단면에서 확인' };
    }
    if (id === 'R-LAW-09') {
      var ma = /방화구획\s*([\d,]+㎡)\s*이내/.exec(r);
      var mb = /의무 후보:\s*([^/.]+)/.exec(r);
      var bits = [];
      if (ma) bits.push('방화구획 ' + ma[1] + ' 이내');
      if (mb) bits.push(mb[1].split('/')[0].replace(/→/g, ' ').replace(/\s+/g, ' ').trim());
      return { key: 'fire', ord: 5, ico: 'fire', cat: '도면', title: '피난 · 방화', line: bits.length ? bits.join(' · ') : '피난계단·방화구획 — 평면·단면에 반영' };
    }
    if (id === 'R-LAW-01') {
      if (/서울도심/.test(r)) return { key: 'zoneLimit', ord: 11, ico: 'scale', cat: '조례·고시', title: '용도지역 상한', line: '서울도심 해당 시 상한 적용 — 조례 별표5 확인' };
      return { key: 'zoneLimit', ord: 11, ico: 'scale', cat: '조례·고시', title: '지자체 조례 상한', line: ctx.regionText + ' 조례 건폐율·용적률 상한 — 서울 기준 잠정' };
    }
    if (id === 'R-LAW-02') {
      var dm = /(\d{4}-\d{2}-\d{2})까지/.exec(r);
      var l2 = /서울 외|경기|지역이/.test(r) ? (ctx.regionText + ' 한시 용적률 완화 조례·부칙 확인')
        : ((dm ? dm[1] + '까지 · ' : '') + '한시 완화 운영기준 고시 확인');
      return { key: 'relief', ord: 10, ico: 'scale', cat: '조례·고시', title: '한시 용적률 완화', line: l2 };
    }
    if (id === 'R-LAW-08') {
      return { key: 'landscape', ord: 9, ico: 'leaf', cat: '조례·고시', title: '조경 · 공개공지', line: ctx.regionText + ' 조례 비율 — 조경 15%·공개공지 10%는 서울 기준' };
    }
    if (id === 'R-LAW-10') {
      return { key: 'parkzone', ord: 12, ico: 'park', cat: '조례·고시', title: '부설주차장 설치제한지역', line: /경기|서울 외|지역이/.test(r) ? (ctx.regionText + ' 주차장 조례 법정 기준 확인') : '설치제한지역(별표3) 적용·예외 — 주차계획에 반영' };
    }
    if (id === 'R-LAW-12') {
      return { key: 'review', ord: 13, ico: 'review', cat: '조례·고시', title: '건축위원회 심의', line: ctx.regionText + ' 심의 조례 문턱 확인' };
    }
    if (id === 'R-LAW-15') {
      return { key: 'redev', ord: 14, ico: 'renew', cat: '절차', title: '정비사업 절차 · 동의율', line: '정비구역·동의율·노후도 실사 — 사업 방식에 반영' };
    }
    if (id === 'R-LAW-13') {
      if (/재해영향평가/.test(r)) {
        return { key: 'disaster', ord: 7, ico: 'flood', cat: '인허가', title: '재해영향평가', line: '대상 여부 — 입지·지자체 협의로 확인' + (ctx.watercourse ? ' · 하천 ' + ctx.watercourse : '') };
      }
      if (/교통영향평가/.test(r)) {
        return { key: 'traffic-b', ord: 8, ico: 'traffic', cat: '인허가', title: '교통영향평가 대상 범위', line: '용도별 면적 배분에 따라 대상 여부 확정' };
      }
      if (/설치제한시설/.test(r)) {
        return { key: 'edulimit', ord: 16, ico: 'school', cat: '인허가', title: '교육환경보호구역 설치제한시설', line: '숙박 전환·부대시설 — 교육감 협의·지역위원회 심의' };
      }
      var head = r.split(':')[0] || r;
      var act = r.split(':').slice(1).join(':').trim();
      var kind = head.split('—')[0].trim();
      var name = head.split('—').slice(1).join('—').replace(/\([^)]*\)/g, '').trim() || kind;
      var ico = /문화재/.test(r) ? 'heritage' : /비행/.test(r) ? 'plane' : /정비구역/.test(r) ? 'renew' : /개발제한/.test(r) ? 'leaf' : /하천|수변/.test(r) ? 'flood' : /경관|고도/.test(r) ? 'height' : 'zone';
      var actS = act.replace(/\([^)]*\)/g, '').replace(/\s+/g, ' ').replace(/\s*확인\.?$/, '').replace(/\s*검토\.?$/, '').trim();
      if (actS.length > 44) actS = actS.split(/[·,]/)[0].trim();
      var kindTitle = { '문화재': '문화재 보존지역', '비행안전구역': '비행안전구역', '정비구역': '정비구역', '개발제한구역': '개발제한구역', '수변·하천': '하천 · 수변', '경관·고도지구': '경관 · 고도지구', '군사시설보호구역': '군사시설보호구역', '방재지구': '방재지구', '지구단위계획구역': '지구단위계획구역' }[kind] || kind;
      return { key: 'overlay:' + kind + ':' + name, ord: 6, ico: ico, cat: '입지', title: kindTitle, line: name + (actS ? ' · ' + actS : '') };
    }
    return null;
  }

  function checklistOf(alt, l, imp, site) {
    var H = planHook(), inp = null, rr = null;
    try { if (H && PA && PA.compute) { inp = H.toInput(); if (inp.대지면적 > 0 && inp.타입.length) rr = PA.compute(inp); } } catch (e) {}
    var surr = (site && site.surroundings) || {};
    var wc = (surr.watercourses || [])[0];
    var ctx = {
      roadWidth: site && site.roadWidth != null ? site.roadWidth : null,
      heightLimit: (inp && inp.기준 && inp.기준.높이상한 != null) ? inp.기준.높이상한 : (site && site.heightLimit != null ? site.heightLimit : null),
      watercourse: wc ? (wc.name + (wc.distance != null ? ' ' + wc.distance + 'm' : '')) : '',
      regionText: String((site && site.sido) || '').replace(/특별시$|광역시$|도$/, '') || '지자체'
    };
    var items = [], seen = {};
    function add(it) { if (!it || seen[it.key]) return; seen[it.key] = 1; items.push(it); }
    ((l && l.stops) || []).forEach(function (st) { add(stopToCheck(st, ctx)); });
    (site && site.stopFields || []).forEach(function (sf) {
      if (sf.id === 'roadWidth' && !seen.road) add({ key: 'road', ord: 1, ico: 'road', cat: '배치', title: '접도 · 건축선', line: '전면 도로 폭·접도 길이 — 배치도에서 확인' });
      else if (sf.id === 'heightLimit' && !seen.street) add({ key: 'street', ord: 4, ico: 'height', cat: '높이', title: '가로구역 최고높이', line: '가로구역별 최고높이 고시 — 높이 계획에 반영' });
      else if (sf.id === 'useAprDay') add({ key: 'age', ord: 15, ico: 'doc', cat: '자료', title: '건축물 사용승인일', line: '건축물대장 사용승인일 — 경과연수·재건축 판단' });
      else if (sf.id === 'districtUnitDetail') add({ key: 'district', ord: 10, ico: 'zone', cat: '조례·고시', title: '지구단위계획 지침', line: '건폐율·용적률·높이·층수 고시값 확인' });
      else if (sf.id === 'zones') add({ key: 'zones', ord: 16, ico: 'zone', cat: '자료', title: '용도지역', line: '용도지역 지정현황 확인' });
      else if (sf.id === 'zoneAreas') add({ key: 'zoneAreas', ord: 16, ico: 'zone', cat: '자료', title: '복수 용도지역 면적', line: '구역별 편입면적 — 용적률 가중평균 계산' });
    });
    ((imp && imp.items) || []).forEach(function (it) {
      if (it.id === 'disaster' && it.tone === 'stop' && !seen.disaster) add({ key: 'disaster', ord: 7, ico: 'flood', cat: '인허가', title: '재해영향평가', line: '대상 여부 — 입지·지자체 협의로 확인' + (ctx.watercourse ? ' · 하천 ' + ctx.watercourse : '') });
      if (it.id === 'traffic' && it.tone === 'stop' && !seen['traffic-b']) add({ key: 'traffic-b', ord: 8, ico: 'traffic', cat: '인허가', title: '교통영향평가 대상 범위', line: '용도별 면적 배분에 따라 대상 여부 확정' });
    });
    if (rr && rr.검산) {
      var hasHeightChk = rr.검산.some(function (c) { return (c.항목 === '높이' || c.항목 === '지상 층수') && c.판정 === '미입력' && c.기준 == null; });
      if (hasHeightChk) add({ key: 'heightcap', ord: 10, ico: 'height', cat: '조례·고시', title: '높이 · 층수 상한', line: '정비계획·지구단위 고시 상한 — 높이·층수 계획에 반영' });
      var hasLease = rr.검산.some(function (c) { return c.항목 === '의무임대' && c.판정 === '미입력'; });
      if (hasLease) add({ key: 'lease', ord: 10, ico: 'scale', cat: '조례·고시', title: '의무임대 · 상한세대수', line: '상한세대수(고시) 기준 의무임대·소형주택 비율 확인' });
    }
    items.sort(function (a, b) { return (a.ord || 99) - (b.ord || 99); });
    return items;
  }

  function checklistHtml(alt, l, imp, site) {
    var items = checklistOf(alt, l, imp, site);
    if (!items.length) return '';
    var rows = items.map(function (it) {
      return '<li class="v2-ck"><span class="v2-ck-ico" aria-hidden="true">' + ckIcon(it.ico) + '</span>' +
        '<div class="v2-ck-b"><div class="v2-ck-h"><span class="v2-ck-tag">' + esc(it.cat) + '</span><b>' + esc(it.title) + '</b></div>' +
        '<p>' + esc(it.line) + '</p></div></li>';
    }).join('');
    return '<section class="v2-dwg" id="p3Checklist">' +
      '<div class="v2-sec-h"><b>도면 설계 시 고려사항</b><span>배치·평면·단면이 나오면 확인·반영</span><span class="v2-sec-n">' + items.length + '항목</span></div>' +
      '<ul class="v2-cklist">' + rows + '</ul></section>';
  }

  /* ── 결과 요약 제목 옆 A·B·C 탭 + 설계 개요 미리보기·인쇄 · 이 안으로 개요 채우기 ── */
  function resHeadHtml() {
    var r = P3.result, cur = curAlt();
    var tabs = ['A', 'B', 'C'].map(function (k) {
      var has = !!(r && r.alternatives && r.alternatives[k]);
      return '<button type="button" role="tab" class="v2-alttab" data-p3alt="' + k + '" aria-selected="' + (k === cur) + '"' + (has ? '' : ' disabled') + '>' + k + '안</button>';
    }).join('');
    var hasAlt = !!(r && r.alternatives && r.alternatives[cur]);
    var preview = hasAlt ? '<button type="button" class="btn sm v2-prevbtn" data-sheetopen aria-haspopup="dialog" aria-controls="plSheetModal">설계 개요 미리보기 · 인쇄</button>' : '';
    var apply = hasAlt ? '<button type="button" class="btn sm p3s-apply" data-applyalt="' + cur + '">이 안으로 개요 채우기 →</button>' : '';
    return { tabs: tabs, apply: preview + apply };
  }

  /* ── 「3안 비교」 탭 — A·B·C 핵심 수치 비교표 (v2.5) ───────────────────
   *   용적률·건폐율·연면적·세대수·층수·주차만 한 표로 비교한다.
   *   3안이 같은 항목은 옅게(동일), 차이가 나는 항목은 진하게 강조하고 지금 보는 안 열에 표시를 둔다. */
  function cmpHtmlV2() {
    var H = planHook(); if (!H || !H.P || !H.P.scn || !H.P.scn.length) return null;
    try { if (typeof H.syncCur === 'function') H.syncCur(); } catch (e) {}
    if (typeof PA === 'undefined' || !PA || !PA.compute) return null;
    var P = H.P, r = P3.result;
    var cols = P.scn.map(function (sc, i) {
      var m = /^안\s*([ABC])/i.exec(sc.name || '');
      var key = m ? m[1].toUpperCase() : (['A', 'B', 'C'][i] || 'A');
      var a = r && r.alternatives && r.alternatives[key];
      var nm = a && a.name ? shortAltName(a) : '';
      var uw = (a && a.plan && (a.plan.unitWord || a.plan.unitsKind)) || '세대';
      var rr = null;
      try { var inp = H.toInput(sc.d); if (inp.대지면적 > 0 && inp.타입.length) rr = PA.compute(inp); } catch (e) {}
      return { key: key, name: nm, rr: rr, on: i === P.cur, uw: uw };
    });
    if (!cols.length) return null;
    var n = function (v, d) { return nf(v, d == null ? 0 : d); };
    var pct = function (v) { return (v == null || !isFinite(+v)) ? null : ((+v).toFixed(1).replace(/\.0$/, '') + '%'); };
    var lawOf = function (c) { var k = c.rr && c.rr.주차; return k ? ((k.법정공동 || 0) + (k.법정근생 || 0) + (k.법정노유자 || 0)) : null; };
    var rows = [
      { label: '용적률', main: function (c) { return c.rr ? pct(c.rr.용적률 * 100) : null; } },
      { label: '건폐율', main: function (c) { return c.rr ? pct(c.rr.건폐율 * 100) : null; } },
      { label: '연면적', main: function (c) { return c.rr ? n(c.rr.연면적, 0) + '㎡' : null; },
        sub: function (c) { return c.rr ? '지상 ' + n(c.rr.지상연면적, 0) + ' · 지하 ' + n(c.rr.지하연면적, 0) : ''; } },
      { label: '세대수', main: function (c) { return c.rr ? n(c.rr.세대수, 0) + c.uw : null; } },
      { label: '층수', main: function (c) { return c.rr ? '지상 ' + n(c.rr.규모.지상층수, 0) + ' · 지하 ' + n(c.rr.규모.지하층수, 0) : null; },
        sub: function (c) { return c.rr && c.rr.규모.높이 ? '높이 ' + n(c.rr.규모.높이, 1) + 'm' : ''; } },
      { label: '주차', main: function (c) { return c.rr ? n(c.rr.주차.총주차, 0) + '대' : null; },
        sub: function (c) { if (!c.rr) return ''; var law = lawOf(c), d = c.rr.주차.총주차 - law; return '법정 ' + n(law, 0) + '대 · ' + (d >= 0 ? '여유 +' + n(d, 0) : '부족 ' + n(-d, 0)) + '대'; },
        bad: function (c) { return !!(c.rr && c.rr.주차.총주차 < lawOf(c)); } }
    ];
    var head = '<thead><tr><th class="v2-cmpc0">구분</th>' + cols.map(function (c) {
      return '<th class="v2-cmpalt' + (c.on ? ' on' : '') + '" scope="col"><div class="v2-cmphd"><span class="v2-cmpk">' + esc(c.key) + '안</span>' + (c.on ? '<span class="v2-cmpsel">현재</span>' : '') + '</div>' +
        (c.name ? '<span class="v2-cmpnm" title="' + esc(c.name) + '">' + esc(c.name) + '</span>' : '') + '</th>';
    }).join('') + '</tr></thead>';
    var body = '<tbody>' + rows.map(function (row) {
      var mains = cols.map(function (c) { return row.main(c); });
      var valid = mains.filter(function (x) { return x != null; });
      var same = valid.length > 1 && valid.every(function (x) { return x === valid[0]; });
      var cells = cols.map(function (c, i) {
        var mv = mains[i];
        if (mv == null) return '<td' + (c.on ? ' class="on"' : '') + '><span class="v2-cmpnone">입력 없음</span></td>';
        var sb = row.sub ? row.sub(c) : '';
        var bad = row.bad ? row.bad(c) : false;
        return '<td' + (c.on ? ' class="on"' : '') + '><span class="v2-cmpv">' + esc(mv) + '</span>' + (sb ? '<span class="v2-cmps' + (bad ? ' bad' : '') + '">' + esc(sb) + '</span>' : '') + '</td>';
      }).join('');
      return '<tr class="' + (same ? 'same' : 'diff') + '"><th scope="row">' + esc(row.label) + (same ? '' : '<i class="v2-cmpdot" aria-hidden="true"></i>') + '</th>' + cells + '</tr>';
    }).join('') + '</tbody>';
    return '<div class="v2-cmpwrap"><table class="v2-cmptbl" aria-label="A·B·C 3안 핵심 수치 비교"><colgroup><col class="v2-cmpc0"><col><col><col></colgroup>' + head + body + '</table></div>';
  }

  /* ── v2.5 하단 상세 탭 전환 · 설계 개요 미리보기 모달 ─────────────── */
  function syncDetailTab(name, animate) {
    var wrap = document.getElementById('p3DetailTabs'); if (!wrap) return;
    var cur = name || P3.detailTab || 'cmp';
    P3.detailTab = cur;
    $$('.v2-dtab', wrap).forEach(function (b) {
      var on = b.getAttribute('data-dtab') === cur;
      b.setAttribute('aria-selected', on ? 'true' : 'false');
      b.tabIndex = on ? 0 : -1;
    });
    $$('.v2-dpane', wrap).forEach(function (p) {
      var on = p.getAttribute('data-dtab') === cur;
      var wasShown = !p.hidden;
      p.hidden = !on;
      if (on && animate && !wasShown) {
        p.classList.remove('v2-dswap'); void p.offsetWidth; p.classList.add('v2-dswap');
        setTimeout(function () { try { p.classList.remove('v2-dswap'); } catch (e) {} }, 520);
      }
    });
  }
  function selectDetailTab(name) { if (name === 'cmp' || name === 'calc' || name === 'law') syncDetailTab(name, true); }

  function sheetModalEl() { return document.getElementById('plSheetModal'); }
  function openSheetModal() {
    var m = sheetModalEl(); if (!m) return;
    var r = P3.result, cur = curAlt();
    var a = r && r.alternatives && r.alternatives[cur];
    var sub = document.getElementById('plSheetSub');
    if (sub) sub.textContent = 'A3 가로 · ' + (a && a.name ? a.name : (cur + '안')) + ' · 인쇄 또는 PNG 저장(300dpi)';
    m.hidden = false;
    var body = m.querySelector('.v2-sheetmodal-body'); if (body) body.scrollTop = 0;
    var fit = function () { var H = planHook(); if (H && H.fitSheet) { try { H.fitSheet(); } catch (e) {} } };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(function () { fit(); setTimeout(fit, 70); }); else { fit(); setTimeout(fit, 70); }
  }
  function closeSheetModal() { var m = sheetModalEl(); if (m && !m.hidden) m.hidden = true; }
  function sheetModalOpen() { var m = sheetModalEl(); return !!(m && !m.hidden); }

  /* ── 4단계 — 결과 요약 (선택한 안 하나만) ────────────────────────── */
  function siteStopHtml(s) {
    return '<li class="v2-stop"><div class="v2-stop-h"><span class="v2-b st-stop">자료 확인</span> <span class="v2-stop-tag">' + esc(s.tag || '') + '</span> <span class="v2-stop-axis">' + esc(s.axisName || ('축 ' + (s.axis || ''))) + '</span></div>' +
      '<div class="v2-stop-r"><b>' + esc(s.label || s.field || '') + '</b> — ' + esc(cleanUi(s.reason || '')) + '</div></li>';
  }

  function resultTopHtml() {
    var r = P3.result; var H = planHook();
    if (!r || !H) return '<p class="v2-none">아직 결과가 없습니다 — 1단계에서 예시 필지나 지번을 넣어 보세요.</p>';
    var k = curAlt();
    var alt = (r.alternatives && (r.alternatives[k] || r.alternatives.A)) || {};
    var p = alt.plan || {};
    var site = r.site || P3.site || {};
    var l = liveRlaw(alt, k, site) || alt.rlaw || null;
    var imp = liveImpacts(alt, k, site) || { items: [], siteFlags: [], warnings: [] };
    var caps = r.caps || {};
    var inp = null, rr = null;
    try { inp = H.toInput(); if (PA && inp.대지면적 > 0 && inp.타입.length) rr = PA.compute(inp); } catch (e) {}
    var tu = site.targetUse || (P3.site && P3.site.targetUse) || '';
    var mismatch = (tu === 'kic' || tu === 'neighborhood') ? '지식산업센터·근린생활 — 검산(주차·세대비)은 공동주택 기준'
      : (tu === 'officetel' ? '오피스텔 — 주차 법정은 공동주택 기준' : '');
    var flags = (imp.siteFlags || []).map(function (f) {
      var st = (f.status && f.status !== '확인') ? ' <i>' + esc(f.status) + '</i>' : '';
      var kd = f.kind || '입지', lb = f.label || '';
      var tx = lb.indexOf(kd) >= 0 ? esc(lb) : '<b>' + esc(kd) + '</b> ' + esc(lb);
      return '<span class="v2-sflag t-' + esc(f.tone || 'ok') + '" title="' + esc((f.detail || '') + (f.basis ? ' · ' + f.basis : '')) + '">' + tx + st + '</span>';
    }).join('');
    return '<div class="v2-rt-head"><div>' +
        '<h3 class="v2-rt-title">' + esc(alt.name || ('안 ' + k)) + '</h3>' +
        '<p class="v2-rt-sub">' + esc(site.jibun || site.address || '') + (caps.rlawZoneText ? ' · ' + esc(caps.rlawZoneText) : '') + (site.targetUseLabel ? ' · ' + esc(site.targetUseLabel) : '') + ' · 기준일 ' + esc(V2.baseDate) + (caps.reliefApplied ? ' · 한시완화' : '') + (caps.provisional ? ' · 잠정(비서울)' : '') + '</p>' +
      '</div></div>' +
      (flags ? '<div class="v2-siteflags">' + flags + '</div>' : '') +
      dashHtml(p, rr, inp, caps) +
      confirmedHtml(rr, imp, l, alt, site) +
      (mismatch ? '<p class="p3s-warn">' + esc(mismatch) + '</p>' : '') +
      checklistHtml(alt, l, imp, site);
  }

  /* ── 「관련 법규」 탭 — 적용 법령 조항 · 판정 근거 · 실무 체크포인트 (v2.5) ──
   *  · 접이식 「상세 ④ 법령 판정 …」을 없애고 탭 패널 안에 바로 정리한다.
   *  · 학습 카드·기준 스냅샷·규칙 코드처럼 내부 작업 용어는 화면에 쓰지 않는다. */
  function lawCheckPointsHtml(card) {
    var cps = (card && card.checkPoints) || [];
    if (!cps.length) return '';
    return '<ul class="v2-cp">' + cps.map(function (p) {
      return '<li><span class="v2-stop-tag">' + esc(cleanUi(p.tag || '')) + '</span> ' + esc(cleanUi(p.what || p.reason || '')) +
        (p.how ? ' <i>→ ' + esc(cleanUi(p.how)) + '</i>' : '') + '</li>';
    }).join('') + '</ul>';
  }
  function lawStopHtml(s) {
    var items = (s && s.checkItems) || [];
    return '<li class="v2-stop"><div class="v2-stop-h">' + (s.tag ? '<span class="v2-stop-tag">' + esc(cleanUi(s.tag)) + '</span>' : '') + '</div>' +
      '<div class="v2-stop-r"><b>' + esc(cleanUi(s.ruleTitle || '')) + '</b> ' + esc(cleanUi(s.reason || '')) + '</div>' +
      (items.length ? '<div class="v2-stop-c">확인할 항목: ' + items.map(function (x, i) { return '<span>' + (i + 1) + '. ' + esc(cleanUi(x)) + '</span>'; }).join(' ') + '</div>' : '') + '</li>';
  }
  function lawRuleHtml(r) {
    var short = cleanUi(String(r.message || '').replace(/\s+/g, ' '));
    if (short.length > 110) short = short.slice(0, 110) + '…';
    var cp = (r.card && r.card.checkPoints) || [];
    return '<details class="v2-rule" data-rid="' + esc(r.id) + '"><summary>' + chip(r.status) + ' <b>' + esc(cleanUi(r.title || '')) + '</b><span class="v2-rmsg">' + esc(short) + '</span></summary>' +
      '<div class="v2-rbody"><p class="v2-rfull">' + esc(cleanUi(r.message || '')) + '</p>' + findingsHtml(r, true) +
      '<div class="v2-sub"><h5>판정 근거</h5>' + basisHtml(r.basis, true) + '</div>' +
      (r.stops && r.stops.length ? '<div class="v2-sub"><h5>설계 단계 반영</h5><ul class="v2-stoplist">' + r.stops.map(lawStopHtml).join('') + '</ul></div>' : '') +
      (cp.length ? '<div class="v2-sub"><h5>실무 확인 포인트</h5>' + lawCheckPointsHtml(r.card) + '</div>' : '') +
      '</div></details>';
  }

  function detailHtml() {
    var r = P3.result; if (!r) return '';
    var k = curAlt();
    var site = r.site || P3.site || {};
    var a = (r.alternatives && (r.alternatives[k] || r.alternatives.A)) || {};
    var l = liveRlaw(a, k, site) || a.rlaw; if (!l) return '';
    var s = l.summary || {};
    var stops = l.stops || [];
    var siteStops = (site && site.stopFields) || [];
    var notes = [].concat((r.caps && r.caps.notes) || [], r.notes || []);
    var rank = { 'FAIL': 0, 'STOP': 1, 'PASS': 2, 'NA': 3 };
    var rules = (l.rules || []).slice().sort(function (x, y) {
      var d = (rank[x.status] == null ? 9 : rank[x.status]) - (rank[y.status] == null ? 9 : rank[y.status]);
      return d || String(x.id || '').localeCompare(String(y.id || ''));
    });
    var html = '<div class="v2-lawbody">';
    html += '<div class="v2-lawsum"><span class="v2-b st-pass">적합 ' + (s.pass || 0) + '</span>' +
      '<span class="v2-b st-fail">불일치 ' + (s.fail || 0) + '</span>' +
      '<span class="v2-b st-stop">설계 반영 ' + (s.stop || 0) + '</span>' +
      '<span class="v2-b st-na">해당 없음 ' + (s.na || 0) + '</span>' +
      '<span class="v2-lawmeta">' + esc(a.name || '') + ' · 기준일 ' + esc(l.baseDate || V2.baseDate) + '</span></div>';
    if (stops.length) {
      html += '<section class="v2-lawsec" id="p3LawStops"><div class="v2-sec-h"><b>실무 체크포인트</b><span>설계 단계에서 반영·확인</span><span class="v2-sec-n">' + stops.length + '건</span></div>' +
        '<ul class="v2-lawlist">' + stops.map(lawStopHtml).join('') + '</ul></section>';
    }
    html += '<section class="v2-lawsec" id="p3LawRules"><div class="v2-sec-h"><b>적용 법령 조항</b><span>조항별 판정과 근거 법조문</span><span class="v2-sec-n">' + rules.length + '항목</span></div>' +
      '<div class="v2-rules">' + rules.map(lawRuleHtml).join('') + '</div></section>';
    var impAll = liveImpacts(a, k, site);
    if (impAll && impAll.items && impAll.items.length) {
      html += '<section class="v2-lawsec" id="p3LawImpacts"><div class="v2-sec-h"><b>입지 · 설치제한 판정 근거</b><span>주소 조회 주변 현황 기준</span><span class="v2-sec-n">' + impAll.items.length + '항목</span></div>' +
        '<ul class="v2-lawlist">' + impAll.items.map(function (it) {
          var stt = it.tone === 'stop' ? '설계 단계 검토' : cleanUi(it.status);
          return '<li><div class="v2-law-h"><b>' + esc(it.label || '') + '</b> <span class="v2-impb t-' + esc(it.tone || 'na') + '">' + esc(stt) + '</span></div>' +
            (it.detail ? '<p>' + esc(cleanUi(it.detail)) + '</p>' : '') +
            (it.basis ? '<p class="v2-law-b">' + esc(cleanUi(it.basis)) + '</p>' : '') + '</li>';
        }).join('') + '</ul></section>';
    }
    if (siteStops.length) html += '<details class="p3s-more" id="p3Stops"><summary>주소 조회로 확인하지 못한 입력 ' + siteStops.length + '건</summary><ul class="v2-stoplist">' + siteStops.map(siteStopHtml).join('') + '</ul></details>';
    if (notes.length) html += '<details class="p3s-more"><summary>참고 메모 (' + notes.length + ')</summary><p class="p3s-note">' + notes.map(function (x) { return esc(cleanUi(x)); }).join('<br>') + '</p></details>';
    html += '</div>';
    return html;
  }

  /* ── 서명·다시 그리기 ───────────────────────────────────────────── */
  function cardSig() {
    var lk = P3.lookup ? ((P3.lookup.kind || '') + '|' + (P3.lookup.text || '')) : '';
    var st = P3.site ? ((P3.site.address || '') + '|' + (P3.site.jibun || '') + '|' + (P3.site.siteArea || '') + '|' + (P3.site.zoneText || '') + '|' + P3.src + '|' + (P3.site.roadWidth || '')) : '';
    return [V2.baseDate, P3.targetUse, st, lk].join('~');
  }
  function altSig() {
    var cur = curAlt(); var H = planHook(); var scn = '';
    try { scn = H ? stableStr(H.snap()) : ''; } catch (e) {}
    var site = P3.site ? (P3.site.jibun || P3.site.address || '') + '|' + (P3.site.roadWidth || '') + '|' + (P3.site.siteArea || '') : '';
    return [P3.gen, cur, V2.baseDate, site, scn].join('~');
  }
  function resSig() {
    var cur = curAlt(); var H = planHook(); var scn = '';
    try { scn = H ? stableStr(H.snap()) : ''; } catch (e) {}
    var site = P3.site ? (P3.site.jibun || P3.site.address || '') + '|' + (P3.site.roadWidth || '') + '|' + (P3.site.siteArea || '') : '';
    return [P3.gen, cur, V2.baseDate, site, scn].join('~');
  }

  function ensureCard() {
    var slot = document.getElementById('p3CardSlot'); if (!slot) slot = document.querySelector('#planRoot [data-pl="0"]'); if (!slot) return;
    var cur = document.getElementById('p3Card');
    var sig = cardSig();
    if (cur && !P3.cardDirty && cur.dataset.sig === sig) return;
    var man = cur && cur.querySelector('.p3c-man'); if (man) P3.manualOpen = !!man.open;
    var ae = document.activeElement;
    if (cur && ae && cur.contains(ae) && (ae.tagName === 'INPUT' || ae.tagName === 'SELECT')) { cur.dataset.sig = sig; P3.cardDirty = false; return; }
    slot.innerHTML = planCardHtml();
    var nc = document.getElementById('p3Card'); if (nc) nc.dataset.sig = sig;
    P3.cardDirty = false;
  }

  function ensureResHead() {
    var tabsEl = document.getElementById('p3AltTabs'), applyEl = document.getElementById('p3ApplySlot');
    if (!tabsEl && !applyEl) return;
    var sig = curAlt() + '|' + (P3.result && P3.result.alternatives ? Object.keys(P3.result.alternatives).join('') : '');
    var h = resHeadHtml();
    if (tabsEl && tabsEl.dataset.sig !== sig) { tabsEl.innerHTML = h.tabs; tabsEl.dataset.sig = sig; }
    if (applyEl && applyEl.dataset.sig !== sig) { applyEl.innerHTML = h.apply; applyEl.dataset.sig = sig; }
    P3.altDirty = false;
  }

  function ensureResult() {
    var top = document.getElementById('p3ResultTop'), sup = document.getElementById('p3Sup');
    if (!top || !sup) return;
    var sig = resSig();
    if (top.dataset.sig === sig && sup.dataset.sig === sig && !P3.resDirty) return;
    top.dataset.sig = sig; sup.dataset.sig = sig;
    var k = curAlt(), prev = top.dataset.alt || '';
    top.innerHTML = resultTopHtml();
    sup.innerHTML = detailHtml();
    top.dataset.alt = k;
    if (prev && prev !== k) {
      top.classList.remove('v2-swap'); void top.offsetWidth; top.classList.add('v2-swap');
      setTimeout(function () { try { top.classList.remove('v2-swap'); } catch (e) {} }, 700);
    }
    P3.resDirty = false;
  }

  function enhance() {
    var root = document.getElementById('planRoot'); if (!root || root.hidden) return;
    var H = planHook();
    if (H && H.P) {
      try { if (typeof H.syncCur === 'function') H.syncCur(); } catch (e) {}
      // 4단계에 들어오면 — 예시·지번이 있고 아직 3안이 없으면 여기서 자동으로 만든다
      if (H.P.sc === 3 && P3.site && !P3.result && !P3.autoBusy) {
        P3.autoBusy = true;
        try { generateABC({ skipConfirm: true }); } catch (e) {} finally { P3.autoBusy = false; }
      }
    }
    ensureCard();
    ensureResHead();
    ensureResult();
    syncDetailTab(P3.detailTab || 'cmp', false);
  }

  var enhancePending = false;
  function scheduleEnhance() {
    if (enhancePending) return;
    enhancePending = true;
    var run = function () { enhancePending = false; try { enhance(); } catch (e) { try { console.error('[review_v2] enhance — ' + (e && e.message ? e.message : e)); } catch (x) {} } };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run); else setTimeout(run, 16);
  }

  function clearSite() {
    P3.result = null; P3.gen++; P3.autoFilled = false; P3.lastScnStr = ''; P3.altDirty = true; P3.resDirty = true; P3.cardDirty = true;
    P3.detailTab = 'cmp'; closeSheetModal();
    P3.site = null; P3.src = null; P3.lookup = { kind: '', text: '' }; P3.err = '';
    scheduleEnhance();
  }

  function onP3Click(e) {
    var el = e.target && e.target.closest ? e.target : null; if (!el) return;
    if (el.closest('[data-sheetclose]')) { closeSheetModal(); return; }
    var t = el.closest('button'); if (!t) return;
    if (t.dataset.dtab) { selectDetailTab(t.dataset.dtab); return; }
    if (t.closest('[data-sheetopen]')) { openSheetModal(); return; }
    if (t.id === 'plNew' || t.id === 'plDel') { clearSite(); return; }
    if (t.dataset.mock) { pickMock(t.dataset.mock); return; }
    if (t.id === 'p3Lookup') { doLookup(true); return; }
    if (t.id === 'p3RunManual') { runManualGenerate(); return; }
    if (t.id === 'p3AddZone') { P3.manual.zones.push({ key: 'z2il', area: '' }); P3.cardDirty = true; scheduleEnhance(); return; }
    if (t.dataset.delzone != null) { P3.manual.zones.splice(+t.dataset.delzone, 1); if (!P3.manual.zones.length) P3.manual.zones.push({ key: 'z3il', area: '' }); P3.cardDirty = true; scheduleEnhance(); return; }
    if (t.dataset.p3pick) { pickAlt(t.dataset.p3pick); return; }
    if (t.dataset.p3alt) { pickAlt(t.dataset.p3alt); return; }
    if (t.dataset.applyalt) { applyAltToProject(t.dataset.applyalt); return; }
  }

  function onP3Input(e) {
    var el = e.target; if (!el) return;
    if (el.id === 'p3Addr') { P3.manual.addr = el.value; return; }
    if (el.dataset && el.dataset.m) { P3.manual[el.dataset.m] = el.value; return; }
    if (el.dataset && el.dataset.zarea != null) { P3.manual.zones[+el.dataset.zarea].area = el.value; return; }
    scheduleEnhance();   // PlanUI 입력 변경 → 간편 결과 요약 갱신
  }

  function onP3Change(e) {
    var el = e.target; if (!el) return;
    if (el.id === 'p3Base') { setBaseDate(el.value); return; }
    if (el.id === 'p3Use') { P3.targetUse = el.value; if (P3.site) { P3.site.targetUse = P3.targetUse; generateABC({}); } else { P3.cardDirty = true; scheduleEnhance(); } return; }
    if (el.dataset && el.dataset.zopt != null) { P3.manual.zones[+el.dataset.zopt].key = el.value; return; }
    if (el.dataset && el.dataset.m === 'useAprDay') { P3.manual.useAprDay = el.value; return; }
    scheduleEnhance();
  }

  function installPlanObserver() {
    var root = document.getElementById('planRoot'); if (!root) return;
    if (!root.__p3bound) {
      root.__p3bound = 1;
      root.addEventListener('click', onP3Click);
      root.addEventListener('input', onP3Input);
      root.addEventListener('change', onP3Change);
      root.addEventListener('click', function () { setTimeout(scheduleEnhance, 45); });
      // 설계 개요 미리보기 모달 — Esc 로 닫기
      document.addEventListener('keydown', function (e) {
        if ((e.key === 'Escape' || e.key === 'Esc') && sheetModalOpen()) closeSheetModal();
      });
      if (window.MutationObserver) {
        root.__p3mo = new MutationObserver(function () { scheduleEnhance(); });
        root.__p3mo.observe(root, { childList: true, subtree: true });
      }
    }
    scheduleEnhance();
  }

  /* 이 안으로 개요 채우기 — alt.overview(ovw-v1)를 4단계 프로젝트(S.cur.input)로 반영하고 4단계로 이동 */
  function applyAltToProject(key) {
    var r = P3.result; if (!r) return false;
    var alt = r.alternatives[key]; if (!alt || !alt.overview) return false;
    if (typeof makeProject !== 'function' || typeof goStep !== 'function' || typeof openProject !== 'function') { toast2('앱 연결을 찾지 못했습니다'); return false; }
    var ov = alt.overview, oi = ov.input || {};
    var p = makeProject(false), inp = p.input;
    var sv = function (x) { return x == null ? '' : String(x); };
    var siteInfo = r.site || {};
    inp.name = oi.name || ('새 땅 기획 ' + key + '안');
    inp.type = (['housing', 'permit', 'redev'].indexOf(oi.type) >= 0) ? oi.type : 'permit';
    inp.owner = oi.owner || 'private';
    inp.addr = oi.addr || siteInfo.address || '';
    inp.sido = (P3.site && P3.site.sido) || (/^(서울|서울특별시|서울시)/.test(inp.addr) ? '서울특별시' : (/경기/.test(inp.addr) ? '경기도' : ''));
    inp.sgg = (P3.site && P3.site.sgg) || '';
    inp.zone = ZONE_APP[oi.zone] || '';
    inp.use = appUse(oi.use);
    inp.useText = oi.useText || '';
    inp.site = sv(oi.site); inp.bld = sv(oi.bld); inp.gfaUp = sv(oi.gfaUp); inp.gfaDown = sv(oi.gfaDown); inp.gfa = sv(oi.gfa);
    inp.farArea = sv(oi.farArea);
    inp.floors = sv(oi.floors); inp.basements = sv(oi.basements); inp.height = sv(oi.height); inp.hh = sv(oi.hh);
    inp.resRatio = oi.resRatio != null ? String(oi.resRatio) : '';
    inp.bcrLim = sv(oi.bcrLim); inp.farLim = sv(oi.farLim); inp.bcrPlan = sv(oi.bcrPlan); inp.farPlan = sv(oi.farPlan);
    inp.parkPlan = sv(oi.parkPlan); inp.parkLaw = sv(oi.parkLaw); inp.parkDetail = oi.parkDetail || ''; inp.parkArea = sv(oi.parkArea);
    var mechIn = oi.mech || '';
    // v3.0.1: 기계·전기실이 비어 있거나 숫자만 있으면 기본값(세대수·연면적 비율) 문자열로 채운다 — 2단계 「기계·전기·주차장」 카드
    if (typeof window !== 'undefined' && typeof window.mechDefaultText === 'function' && !/[가-힣]/.test(mechIn)) {
      try { var md0 = window.mechDefaultText(oi.hh, oi.gfa || oi.gfaUp); if (md0) mechIn = md0; } catch (e) { /* */ }
    }
    inp.amen = oi.amen || ''; inp.mech = mechIn; inp.landPlan = sv(oi.landPlan); inp.pubPlan = sv(oi.pubPlan);
    inp.heightLaw = sv(oi.heightLaw); inp.road = oi.road || ''; inp.memo = oi.memo || '';
    inp.bcrLim = sv(oi.bcrLim); inp.flags = inp.flags || {};
    inp.src = {};
    ['name', 'addr', 'site', 'bld', 'gfaUp', 'gfaDown', 'gfa', 'farArea', 'floors', 'basements', 'height', 'hh', 'bcrLim', 'farLim', 'bcrPlan', 'farPlan',
     'parkPlan', 'parkLaw', 'parkDetail', 'parkArea', 'amen', 'mech', 'landPlan', 'pubPlan', 'heightLaw', 'road', 'memo'].forEach(function (k) { inp.src[k] = '기획 3안 ' + key + '안'; });
    if (oi.site) inp.parcels = [{ id: (typeof uid === 'function' ? uid() : ('p3' + Date.now())), name: '획지1', zone: inp.zone, area: String(oi.site), far: '', bcr: '', resRatio: '', path: '' }];
    var seen = {};
    var types = (ov.types || []).map(function (t, i) {
      var base = String(t.excl).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '') + 'A';
      seen[base] = (seen[base] || 0) + 1;
      var nm = seen[base] > 1 ? base + seen[base] : base;
      return { id: 'p3-' + key + '-' + i, name: nm, ex: t.excl, count: t.count, supply: t.supply, contract: t.contract, ratioPct: t.ratioPct };
    });
    p.web4 = { dtypes: types, ddongs: [], rent: {}, review: {}, nonres: [], custom: [], add: [] };
    // v3.0: 기획 3안 동별 가배분(표준 주동) → 4단계 「동별 개요」·「용도별 면적표(지상/지하)」까지 빈칸 없이 채운다
    var da = ov.dongAlloc || null;
    if (!da && P3E.buildDongAllocation) { try { da = P3E.buildDongAllocation(alt); } catch (e) { da = null; } }
    if (da && da.ddongs && da.ddongs.length) {
      var dtypes = (da.types && da.types.length)
        ? da.types.map(function (t, i) { return { id: 'p3-ty-' + key + '-' + i, name: t.name, ex: t.ex }; })
        : types.map(function (t) { return { id: t.id, name: t.name, ex: t.ex }; });
      p.web4 = {
        dtypes: dtypes,
        ddongs: JSON.parse(JSON.stringify(da.ddongs)),
        rent: {}, review: {}, nonres: da.nonres || [], custom: [], add: []
      };
    }
    p.p3 = { key: key, name: alt.name, baseDate: V2.baseDate, overview: ov };
    p.updatedAt = Date.now();
    (typeof S !== 'undefined' && S.projects ? S.projects : []).push(p);
    if (typeof dirtyIds !== 'undefined') dirtyIds.add(p.id);
    if (typeof flush === 'function') flush();
    try { if (typeof hideHome === 'function') hideHome(); } catch (e) {}
    try { if (document.body.classList.contains('planmode') && typeof homePlanMode === 'function') homePlanMode(false); } catch (e) {}
    try { openProject(p); } catch (e) {}
    try { if (typeof S !== 'undefined') S.maxStep = Math.max(S.maxStep || 1, 4); goStep(4); } catch (e) {}
    try { renderP3Note(p); } catch (e) {}
    var dn = p.web4 && p.web4.ddongs ? p.web4.ddongs.length : 0;
    if (dn) {
      // 동별 가배분을 개요 모델에 반영(Web4.render → hydrateDongs 가 다시 넣기도 한다)
      try { if (window.Web4 && Web4.render) Web4.render(); } catch (e) {}
    }
    toast2(key + '안 개요를 4단계에 채웠습니다 — ' + (dn ? '표준 주동 ' + dn + '개동(동별 개요·용도별 면적표 포함) · ' : '') + '엑셀(.xlsx) 내보내기 가능');
    return true;
  }

  /* 4단계 설계 개요 맨 위 — 기획 3안에서 채운 개요임을 알리는 줄(기획 프로젝트가 아니면 숨김) */
  function renderP3Note(p) {
    var pane = document.getElementById('w4paneOverview'); if (!pane) return;
    var ov = document.getElementById('wOvwFull'); if (!ov) return;
    var note = document.getElementById('p3Note');
    if (!note) {
      note = document.createElement('div'); note.id = 'p3Note'; note.className = 'v2-p3note4';
      pane.insertBefore(note, ov);
    }
    if (p && p.p3) {
      note.hidden = false;
      note.innerHTML = '<span class="v2-k">기획 3안 핸드오프</span> <b>' + esc(p.p3.name || (p.p3.key + '안')) + '</b> · 기준일 ' + esc(p.p3.baseDate || '') +
        ' — alt.overview 값과 표준 주동 ' + ((p.web4 && p.web4.ddongs) ? p.web4.ddongs.length : 0) + '개동(동별 개요·용도별 면적표 포함)을 4단계 사업 조건·설계 개요에 채웠습니다.';
    } else { note.hidden = true; note.innerHTML = ''; }
    try { renderFixStrip(); } catch (e) {}
  }

/* ── ② 계획단계 엑셀 검토 — ① 1차 엑셀 검산(수식 오류 요약·보정) / ③ 법령 판정 (v3.0) ───────── */
  function exCur() {
    return EX.files.filter(function (f) { return f.name === EX.cur; })[0] || EX.files[EX.files.length - 1] || null;
  }
  function exFileTabs(cur) {
    if (EX.files.length <= 1) return '';
    return '<div class="v2-erfiles">' + EX.files.map(function (f) {
      return '<button type="button" data-erfile="' + esc(f.name) + '" aria-selected="' + (f.name === cur.name) + '">' + esc(f.name) + '</button>';
    }).join('') + '</div>';
  }

  function runExcelReview(files) {
    (files || []).forEach(function (f) {
      var ent = { name: f.name, status: 'reading', rex: null, rlaw: null, wb: null, edits: {}, undo: {}, before: null, error: '' };
      EX.files = EX.files.filter(function (x) { return x.name !== f.name; });
      EX.files.push(ent);
      EX.cur = f.name;
      renderExcelReview();
      (async function () {
        try {
          var buf = await f.arrayBuffer();
          var wb = XLSX.read(new Uint8Array(buf), { type: 'array', cellFormula: true, cellStyles: true, cellNF: true });
          ent.wb = wb;
          var rex = REX.analyzeWorkbook(wb, { fileName: f.name });
          ent.rex = rex;
          ent.rlaw = (rex && rex.ok) ? RLAW.evaluate(rex, { baseDate: V2.baseDate }) : null;
          ent.before = {
            errors: ((rex && rex.errors) || []).length,
            fail: (rex && rex.summary && rex.summary.fail) || 0,
            need: (rex && rex.summary && rex.summary.need) || 0,
            pass: (rex && rex.summary && rex.summary.pass) || 0,
            rlaw: ent.rlaw && ent.rlaw.summary ? { pass: ent.rlaw.summary.pass || 0, fail: ent.rlaw.summary.fail || 0, stop: ent.rlaw.summary.stop || 0, na: ent.rlaw.summary.na || 0 } : null
          };
          ent.status = 'done';
        } catch (e) { ent.status = 'error'; ent.error = String((e && e.message) || e); }
        renderExcelReview();
      })();
    });
  }

  /* ── 1단계: 엑셀 산식·수식 오류 요약 + 오류 셀 값 보정 ───────────────── */
  function w1ReviewHtml(cur) {
    if (!cur) return '';
    var head = '<div class="v2-erh"><div><div class="v2-kick"><span class="dot"></span>계획단계 · 1단계 엑셀 검산</div>' +
      '<h3>엑셀 산식·수식 오류 요약</h3></div></div>' + exFileTabs(cur);
    if (cur.status === 'reading') return head + '<div class="v2-loading">『' + esc(cur.name) + '』 — 엑셀 산식·수식 검산 중…</div>';
    if (cur.status === 'error') return head + '<p class="v2-err">분석 실패: ' + esc(cur.error) + '</p>';
    if (!cur.rex || !cur.rex.ok) return head + '<p class="v2-err">' + esc((cur.rex && cur.rex.error) || '엑셀을 읽지 못했습니다.') + '</p>';
    var s = cur.rex.summary || {};
    var errs = cur.rex.errors || [];
    var edited = Object.keys(cur.edits).length;
    var sum = '<div class="v2-sumline"><span class="v2-stat st-fail"><b>' + (s.fail || 0) + '</b> 불일치</span>' +
      '<span class="v2-stat st-stop"><b>' + (s.need || 0) + '</b> 확인 항목</span>' +
      '<span class="v2-stat st-pass"><b>' + (s.pass || 0) + '</b> 적합</span>' +
      '<span class="v2-stat' + (errs.length ? ' st-fail' : ' st-pass') + '"><b>' + errs.length + '</b> 수식 오류 칸</span>' +
      (edited ? '<span class="v2-meta">보정 ' + edited + '칸 반영</span>' : '') +
      (cur.before ? '<span class="v2-meta">최초 오류 ' + cur.before.errors + '칸 · 불일치 ' + cur.before.fail + '건</span>' : '') + '</div>';
    var fix;
    if (errs.length) {
      fix = '<div class="v2-fixbox"><div class="v2-fixh"><b>수식 오류 셀 값 보정</b><span>오류값(#REF!·#DIV/0! 등)이 있는 셀에 올바른 값을 넣고 「반영」을 누르면 다시 검산합니다.</span></div>' +
        '<table class="v2-fixtbl"><thead><tr><th>시트</th><th>셀</th><th>항목</th><th>오류값</th><th>보정값</th><th></th></tr></thead><tbody>' +
        errs.slice(0, 40).map(function (e) {
          var key = e.sheet + '!' + e.cell, cv = cur.edits[key] != null ? cur.edits[key] : '';
          return '<tr><td class="s">' + esc(e.sheet) + '</td><td class="mono">' + esc(e.cell) + '</td><td>' + esc(e.item || '') + '</td><td class="err">' + esc(e.err) + '</td>' +
            '<td><input type="text" class="v2-fixin" data-fixsheet="' + esc(e.sheet) + '" data-fixcell="' + esc(e.cell) + '" value="' + esc(cv) + '" placeholder="보정값" aria-label="' + esc(e.cell) + ' 보정값"></td>' +
            '<td><button type="button" class="btn sm" data-fixapply="' + esc(key) + '">반영</button></td></tr>';
        }).join('') + '</tbody></table>' +
        (errs.length > 40 ? '<p class="v2-none">… 외 ' + (errs.length - 40) + '칸</p>' : '') +
        '<div class="v2-fixact"><button type="button" class="btn pri sm" id="w1FixAll">입력한 값 모두 반영</button>' + (edited ? '<button type="button" class="btn sm" id="w1FixReset">보정 되돌리기</button>' : '') + '</div></div>';
    } else {
      fix = '<p class="v2-okmsg">수식 오류값(#REF! · #DIV/0! 등) 없음' + (edited ? ' — 입력한 보정값을 반영해 다시 검산했습니다.' : '.') + '</p>';
    }
    var bad = (cur.rex.checks || []).filter(function (c) { return c.status === '불일치'; });
    var badHtml = bad.length ? '<details class="v2-badbox"><summary>불일치 항목 ' + bad.length + '건 — 산식·합계 어긋남</summary><ul class="v2-badlist">' +
      bad.slice(0, 12).map(function (c) { return '<li><b>' + esc(c.title || '') + '</b> — ' + esc(String(c.message || '').slice(0, 140)) + '</li>'; }).join('') +
      (bad.length > 12 ? '<li>… 외 ' + (bad.length - 12) + '건</li>' : '') + '</ul></details>' : '';
    return head + sum + fix + badHtml;
  }

  /* ── 3단계: 법령 판정 (적합 / 불일치 / 설계 반영 / 해당 없음 — 실무 한국어) ───────── */
  function rlawBlockFriendly(l) {
    if (!l) return '';
    var s = l.summary || {};
    var html = '<div class="v2-sumline"><span class="v2-stat"><b>' + (s.total || 16) + '</b> 규칙</span>' +
      '<span class="v2-stat st-pass"><b>' + (s.pass || 0) + '</b> 적합</span><span class="v2-stat st-fail"><b>' + (s.fail || 0) + '</b> 불일치</span>' +
      '<span class="v2-stat st-stop"><b>' + (s.stop || 0) + '</b> 설계 반영</span><span class="v2-stat st-na"><b>' + (s.na || 0) + '</b> 해당 없음</span></div>';
    if (l.stops && l.stops.length) {
      html += '<div class="v2-sub"><h5>설계 단계에서 확인할 항목</h5><ul class="v2-stoplist">' + l.stops.map(function (st) { return stopItemHtml(st, true); }).join('') + '</ul></div>';
    }
    html += '<div class="v2-rules">' + (l.rules || []).map(function (r) { return ruleHtml(r, true); }).join('') + '</div>';
    return html;
  }

  function engReviewHtml(cur) {
    if (!cur) return '';
    var head = '<div class="v2-erh"><div><div class="v2-kick"><span class="dot"></span>계획단계 · 3단계 법령 판정</div>' +
      '<h3>법령 판정<small>' + esc(cur.name) + '</small></h3></div>' +
      '<div class="v2-ertools"><label class="v2-bd">기준일 <input type="date" id="erBase" value="' + esc(V2.baseDate) + '"></label></div></div>' + exFileTabs(cur);
    if (cur.status === 'reading') return head + '<div class="v2-loading">『' + esc(cur.name) + '』 — 엑셀 검산 → 법령 판정 실행 중…</div>';
    if (cur.status === 'error') return head + '<p class="v2-err">분석 실패: ' + esc(cur.error) + '</p>';
    if (!cur.rex || !cur.rex.ok) return head + '<p class="v2-err">' + esc((cur.rex && cur.rex.error) || '엑셀을 읽지 못했습니다.') + '</p>';
    if (!cur.rlaw) return head + '<p class="v2-err">법령 판정을 만들지 못했습니다.</p>';
    return head + rlawBlockFriendly(cur.rlaw);
  }

  /* ── 4단계: 엑셀 보정 전(원본) vs 보정 후 비교 요약 ──────────────────── */
  function fixStripHtml() {
    var done = EX.files.filter(function (f) { return f.status === 'done' && f.rex && f.rex.ok; });
    if (!done.length) return '';
    return '<div class="v2-fixstrip">' + done.map(function (f) {
      var s = f.rex.summary || {}, b = f.before || {};
      var ed = Object.keys(f.edits).length;
      var errNow = (f.rex.errors || []).length, err0 = b.errors != null ? b.errors : errNow;
      var failNow = s.fail || 0, fail0 = b.fail != null ? b.fail : failNow;
      var chg = function (a, c, unit) {
        if (a === c) return '<span class="v2-fixnum">' + c + unit + '</span>';
        return '<span class="v2-fixold">' + a + unit + '</span><span class="v2-fixarr">→</span><span class="v2-fixnew">' + c + unit + '</span>';
      };
      return '<div class="v2-fixcard"><div class="v2-fixcard-h"><span class="v2-k">엑셀 보정 전 → 보정 후</span><b>' + esc(f.name) + '</b>' +
        (ed ? '<span class="v2-fixedit">보정 ' + ed + '칸</span>' : '<span class="v2-fixedit none">보정 없음</span>') + '</div>' +
        '<div class="v2-fixrows"><span class="v2-fixl">수식 오류</span>' + chg(err0, errNow, '칸') +
        '<span class="v2-fixl">불일치</span>' + chg(fail0, failNow, '건') +
        '<span class="v2-fixl">확인 항목</span>' + chg(b.need != null ? b.need : (s.need || 0), s.need || 0, '건') + '</div></div>';
    }).join('') + '</div>';
  }
  function renderFixStrip() {
    var pane = document.getElementById('w4paneOverview'); if (!pane) return;
    var note = document.getElementById('p3Note');
    var box = document.getElementById('exFixStrip');
    var html = fixStripHtml();
    if (!html) { if (box) box.remove(); return; }
    if (!box) { box = document.createElement('div'); box.id = 'exFixStrip'; if (note && note.nextSibling) pane.insertBefore(box, note.nextSibling); else pane.insertBefore(box, pane.firstChild); }
    box.innerHTML = html;
  }

  /* ── 오류 셀 값 보정 — 워크북 값을 바꾸고 다시 검산한다 ───────────────── */
  function applyFix(sheet, cell, raw) {
    var cur = exCur(); if (!cur || !cur.wb) return false;
    var val = String(raw == null ? '' : raw).trim();
    if (val === '') { toast2('보정값을 입력하세요'); return false; }
    var ws = cur.wb.Sheets[sheet]; if (!ws) { toast2('시트를 찾지 못했습니다: ' + sheet); return false; }
    var key = sheet + '!' + cell;
    var c0 = ws[cell];
    if (!cur.undo[key]) cur.undo[key] = c0 ? { v: c0.v, t: c0.t, f: c0.f, w: c0.w } : null;
    var cellObj = ws[cell] || (ws[cell] = {});
    var numStr = val.replace(/,/g, '');
    if (/^[-+]?\d+(\.\d+)?$/.test(numStr)) { cellObj.v = Number(numStr); cellObj.t = 'n'; }
    else { cellObj.v = val; cellObj.t = 's'; }
    cellObj.f = undefined; cellObj.w = undefined;
    cur.edits[key] = val;
    try {
      var rex = REX.analyzeWorkbook(cur.wb, { fileName: cur.name });
      cur.rex = rex;
      cur.rlaw = (rex && rex.ok) ? RLAW.evaluate(rex, { baseDate: V2.baseDate }) : null;
    } catch (e) { toast2('다시 검산하지 못했습니다: ' + ((e && e.message) || e)); return false; }
    renderExcelReview();
    toast2(cell + ' 보정값을 반영해 다시 검산했습니다');
    return true;
  }
  function resetFixes() {
    var cur = exCur(); if (!cur || !cur.wb) return;
    Object.keys(cur.undo || {}).forEach(function (key) {
      var p = key.split('!'), sheet = p[0], cell = p[1], ws = cur.wb.Sheets[sheet]; if (!ws) return;
      var o = cur.undo[key];
      if (o == null) delete ws[cell]; else ws[cell] = Object.assign({}, o);
    });
    cur.undo = {}; cur.edits = {};
    try {
      var rex = REX.analyzeWorkbook(cur.wb, { fileName: cur.name });
      cur.rex = rex;
      cur.rlaw = (rex && rex.ok) ? RLAW.evaluate(rex, { baseDate: V2.baseDate }) : null;
    } catch (e) {}
    renderExcelReview();
    toast2('보정을 되돌렸습니다');
  }

  /* ── 3단계: 도면 수치 확인 (전면도로 폭·정북 이격·방화구획 — 2단계 「규모·대지 > 도면 수치」 입력값) ── */
  function drawNum(v) {
    if (v === '' || v == null) return null;
    var n = Number(String(v).replace(/,/g, ''));
    return isFinite(n) ? n : null;
  }
  function drawReviewHtml() {
    var i = null; try { i = (typeof S !== 'undefined' && S.cur) ? S.cur.input : null; } catch (e) { i = null; }
    if (!i) return '';
    var road = drawNum(i.drawRoad), north = drawNum(i.drawNorth), fire = drawNum(i.drawFire);
    if (road == null && north == null && fire == null) return '';
    var h = drawNum(i.height);
    var rows = [];
    if (road != null) {
      var okR = road >= 4;
      rows.push({ name: '전면도로 폭', val: nf(road, 1) + 'm', legal: '4m 이상', ok: okR, note: okR ? '건축법 §44 도로 요건(폭 4m 이상) 충족' : '4m 미만 — 건축선·도로(지정도로) 확인 필요' });
    }
    if (north != null) {
      var legalN = h ? Math.round(h * 0.5 * 10) / 10 : null;
      var okN = legalN != null ? north >= legalN : null;
      rows.push({ name: '정북 이격거리', val: nf(north, 1) + 'm', legal: legalN != null ? '높이 ' + nf(h, 1) + 'm × 1/2 = ' + nf(legalN, 1) + 'm 이상' : '최고높이 입력 후 판정', ok: okN, note: okN == null ? '최고높이를 넣으면 일조권 사선제한을 판정합니다' : (okN ? '일조권 사선제한(건축법 §61·영 §86) 충족' : '이격 부족 — 높이 조정 또는 이격 확보 필요') });
    }
    if (fire != null) {
      var okF = fire <= 1000 + 1e-6;
      rows.push({ name: '방화구획 최대 면적', val: nf(fire, 1) + '㎡', legal: '1,000㎡ 이하(내화구조)', ok: okF, note: okF ? '방화구획 기준(건축법 시행령 §40) 충족' : '1,000㎡ 초과 — 스프링클러 등 완화 사유 확인' });
    }
    var nOk = rows.filter(function (r) { return r.ok === true; }).length, nBad = rows.filter(function (r) { return r.ok === false; }).length;
    return '<div class="v2-erh"><div><div class="v2-kick"><span class="dot"></span>계획단계 · 3단계 도면 수치</div><h3>도면 수치 확인</h3></div>' +
      '<div class="v2-ertools"><span class="v2-meta">적합 ' + nOk + ' · 불일치 ' + nBad + '</span></div></div>' +
      '<div class="v2-draw">' + rows.map(function (r) {
        var st = r.ok === true ? '<span class="v2-b st-pass">적합</span>' : (r.ok === false ? '<span class="v2-b st-fail">불일치</span>' : '<span class="v2-b st-stop">설계 반영</span>');
        return '<div class="v2-drawrow"><b>' + esc(r.name) + '</b>' + st + '<span class="v2-drawv">입력 ' + esc(r.val) + '</span><span class="v2-drawl">기준 ' + esc(r.legal) + '</span><span class="v2-drawn">' + esc(r.note) + '</span></div>';
      }).join('') + '</div>';
  }
  function renderDrawReview() {
    var el = document.getElementById('drawReview'); if (!el) return;
    var html = drawReviewHtml();
    if (!html) { el.hidden = true; el.innerHTML = ''; return; }
    el.hidden = false; el.innerHTML = html;
  }

  function renderExcelReview() {
    var w1 = document.getElementById('w1Review');
    var e3 = document.getElementById('engReview');
    var cur = exCur();
    if (!EX.files.length || !cur) {
      if (w1) { w1.hidden = true; w1.innerHTML = ''; }
      if (e3) { e3.hidden = true; e3.innerHTML = ''; }
      renderFixStrip(); renderDrawReview();
      return;
    }
    if (w1) { w1.hidden = false; w1.innerHTML = w1ReviewHtml(cur); }
    if (e3) { e3.hidden = false; e3.innerHTML = engReviewHtml(cur); }
    renderFixStrip(); renderDrawReview();
  }

  /* ── 화면 전환 · 이벤트 ──────────────────────────────────────────── */
  function wireExcelReview() {
    var w1 = document.getElementById('w1Review');
    if (w1) {
      w1.addEventListener('click', function (e) {
        var b = e.target.closest ? e.target.closest('button') : null; if (!b) return;
        if (b.dataset.erfile) { EX.cur = b.dataset.erfile; renderExcelReview(); return; }
        if (b.dataset.fixapply) {
          var key = b.dataset.fixapply, p = key.split('!');
          var inp = w1.querySelector('input.v2-fixin[data-fixsheet="' + (window.CSS && CSS.escape ? CSS.escape(p[0]) : p[0]).replace(/"/g, '\\"') + '"][data-fixcell="' + p[1] + '"]');
          applyFix(p[0], p[1], inp ? inp.value : '');
          return;
        }
        if (b.id === 'w1FixAll') {
          var ins = $$('input.v2-fixin', w1).filter(function (el) { return String(el.value || '').trim() !== ''; });
          if (!ins.length) { toast2('보정할 값을 입력하세요'); return; }
          ins.forEach(function (el) { applyFix(el.dataset.fixsheet, el.dataset.fixcell, el.value); });
          return;
        }
        if (b.id === 'w1FixReset') { resetFixes(); return; }
      });
      w1.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' && e.target && e.target.classList && e.target.classList.contains('v2-fixin')) {
          e.preventDefault();
          applyFix(e.target.dataset.fixsheet, e.target.dataset.fixcell, e.target.value);
        }
      });
    }
    var el = document.getElementById('engReview');
    if (!el) return;
    el.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('button') : null; if (!b) return;
      if (b.dataset.erfile) { EX.cur = b.dataset.erfile; renderExcelReview(); return; }
    });
    el.addEventListener('change', function (e) {
      if (e.target && e.target.id === 'erBase') setBaseDate(e.target.value);
    });
  }

  function setBaseDate(v) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v || ''))) return;
    V2.baseDate = v;
    try { localStorage.setItem('review.v2.baseDate', v); } catch (e) {}
    EX.files.forEach(function (f) {
      if (f.rex && f.rex.ok) { try { f.rlaw = RLAW.evaluate(f.rex, { baseDate: v }); } catch (e) { f.error = String((e && e.message) || e); } }
    });
    var H = planHook();
    var wasAuto = false;
    if (P3.autoFilled && P3.lastScnStr && H) { try { wasAuto = stableStr(H.P.scn) === P3.lastScnStr; } catch (e) {} }
    if (P3.site) {
      var r = null;
      try { r = P3E.evaluate(P3.site, { baseDate: v, targetUse: P3.targetUse }); } catch (e) { r = null; }
      if (r && r.ok) {
        P3.result = r; P3.gen++;
        if (wasAuto && H) { var sc = buildScenes(r, P3.site); if (sc.length) { H.fill(sc, null, true); P3.autoFilled = true; try { P3.lastScnStr = stableStr(H.P.scn); } catch (e) {} } }
      } else { P3.result = null; P3.err = (r && r.error) || ''; }
    }
    P3.cardDirty = true; P3.altDirty = true; P3.resDirty = true; scheduleEnhance();
    renderExcelReview();
    toast2('기준일을 ' + v + '(으)로 바꿔 다시 판정했습니다');
  }

  /* ── DOM 만들기 ─────────────────────────────────────────────────── */
  function buildDom() {
    var s1 = document.querySelector('#step1 .w1');
    if (s1 && !document.getElementById('w1Review')) {
      var r1 = document.createElement('section');
      r1.id = 'w1Review'; r1.className = 'v2-er v2-er1'; r1.hidden = true; r1.setAttribute('aria-live', 'polite');
      var act = s1.querySelector('.w1act');
      if (act) s1.insertBefore(r1, act); else s1.appendChild(r1);
    }
    var s3 = document.getElementById('step3');
    if (s3 && !document.getElementById('engReview')) {
      var er = document.createElement('section');
      er.id = 'engReview'; er.className = 'v2-er v2-er3'; er.hidden = true; er.setAttribute('aria-live', 'polite');
      var vv = s3.querySelector('#vVerdict');
      if (vv) s3.insertBefore(er, vv); else s3.appendChild(er);
    }
    if (s3 && !document.getElementById('drawReview')) {
      var dr = document.createElement('section');
      dr.id = 'drawReview'; dr.className = 'v2-er v2-er3'; dr.hidden = true; dr.setAttribute('aria-live', 'polite');
      var vv2 = s3.querySelector('#vVerdict');
      if (vv2) s3.insertBefore(dr, vv2); else s3.appendChild(dr);
    }
  }

  function wireChrome() {
    // 엑셀 업로드 가로채기 — 기존 w1Ingest 를 감싸 R-EX·R-LAW 통합 검토를 함께 실행한다
    if (typeof window.w1Ingest === 'function' && !window.w1Ingest.__v2wrapped) {
      var orig = window.w1Ingest;
      var wrapped = function (files) {
        var arr = Array.prototype.slice.call(files || []);
        var xls = arr.filter(function (f) { return /\.(xlsx|xlsm|xls)$/i.test(f.name || ''); });
        if (xls.length) runExcelReview(xls);
        return orig.apply(this, arguments);
      };
      wrapped.__v2wrapped = true;
      window.w1Ingest = wrapped;
    }
    // 프로젝트를 열 때마다 4단계 개요 위 기획 3안 안내줄을 맞춘다
    if (typeof window.openProject === 'function' && !window.openProject.__v2wrapped) {
      var origOpen = window.openProject;
      var wrappedOpen = function (p) {
        var r = origOpen.apply(this, arguments);
        try { renderP3Note(p); } catch (e) {}
        return r;
      };
      wrappedOpen.__v2wrapped = true;
      window.openProject = wrappedOpen;
    }
    // 4단계로 갈 때마다 엑셀 보정 전/후 비교 요약을 개요 위에 맞춘다
    if (typeof window.goStep === 'function' && !window.goStep.__v2wrapped) {
      var origStep = window.goStep;
      var wrappedStep = function (n) {
        var r = origStep.apply(this, arguments);
        try { if (n === 4) setTimeout(renderFixStrip, 0); if (n === 3) setTimeout(renderDrawReview, 0); } catch (e) {}
        return r;
      };
      wrappedStep.__v2wrapped = true;
      window.goStep = wrappedStep;
    }
  }

  function boot() {
    injectCss();
    buildDom();
    wireExcelReview();
    wireChrome();
    installPlanObserver();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();

  /* 시험·디버그용 손잡이 */
  V2.setBaseDate = setBaseDate;
  V2.openPlan = function (step) {
    if (!document.body.classList.contains('planmode')) { var b = document.getElementById('bPlan'); if (b) b.click(); }
    if (step != null && window.PlanUI && window.PlanUI.v2) { try { window.PlanUI.v2.go(step); } catch (e) {} }
  };
  V2.P3 = P3; V2.EX = EX; V2.clearSite = clearSite; V2.liveImpacts = liveImpacts; V2.impactShort = impactShort; V2.altMetrics = altMetrics; V2.liveRlaw = liveRlaw;
  V2.lookup = doLookup; V2.runPlan3 = generateABC; V2.generate = generateABC; V2.applyAlt = applyAltToProject; V2.pickMock = pickMock; V2.runExcelReview = runExcelReview;
  V2.curAlt = curAlt; V2.resultTopHtml = resultTopHtml; V2.detailHtml = detailHtml; V2.altPickHtml = altPickHtml; V2.planCardHtml = planCardHtml; V2.pickAlt = pickAlt; V2.checklistOf = checklistOf; V2.cleanUi = cleanUi;
  V2.cmpHtml = cmpHtmlV2; V2.shortAltName = shortAltName; V2.selectDetailTab = selectDetailTab; V2.openSheet = openSheetModal; V2.closeSheet = closeSheetModal; V2.sheetOpen = sheetModalOpen;
  V2.engines = { rex: REX.VERSION, rlaw: RLAW.VERSION, plan3: P3E.VERSION };
  window.ReviewV2 = V2;
})();

/*!
 * plan3_engine.js — 새 땅 기획 3안 엔진
 *   A안 법정 최대 사업성안 · B안 심의·공사비 문턱 최적화안 · C안 타입·용도 균형안
 *   각 안마다 RLawEngine.evaluate() 16규칙(법령·심의·영향평가·안전멈춤·학습 카드)을 붙이고,
 *   3안 비교표와 4단계 개요v1 핸드오프 JSON(toOverviewSchema)을 만든다. 브라우저 <script> / Node require 겸용.
 *
 *   브라우저: <script src="lib/rlaw_engine.js"></script><script src="lib/plan3_engine.js"></script> → window.Plan3Engine
 *   Node    : const Plan3Engine = require('./lib/plan3_engine.js')
 *
 * 입력 SiteContext (normalizeSite 참조):
 *   { address, jibun, pnu, sido, sgg, region, siteArea,
 *     zones:[{name:'제3종일반주거지역', area:18000}],           // 단일/복합(면적 가중평균: 국토계획법 §84·영 §94 330㎡ 규칙)
 *     baseDate:'2026-12-19', targetUse:'apt'|'mixed'|'officetel'|'kic'|'neighborhood',
 *     caps:{bcr, far},                                          // 선택적 고시·지구단위계획 상한
 *     districtUnitPlan, overlays:[], heightLimit, roadWidth,   // 선택
 *     useAprDay, buildingAge, projectName, redevelopment,       // 선택(노후·정비사업 트랙)
 *     stopFields:[...] }                                        // DataHub 어댑터가 넘긴 확인 필요 필드
 *
 * 출력: { ok, engine, baseDate, site, caps, alternatives:{A,B,C}, comparison, notes }
 *   alt = { key, name, concept, plan{…}, thresholds{…}, rlaw{RLawEngine.evaluate 결과}, rlawDigest, overview{ovw-v1} }
 *
 * 기준: design_step1_housing_v1.md §4(기획단계 3안 핵심 변수·문턱 표) · R-LAW 1.1.0(2026-12-18 현행)
 * v1.0.0 (2026-12-19) 최초 구현
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./rlaw_engine.js'));
  else if (typeof define === 'function' && define.amd) define(['./rlaw_engine'], factory);
  else root.Plan3Engine = factory(root.RLawEngine);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (RLawArg) {
  'use strict';

  var VERSION = '1.1.0';
  var DEFAULT_BASE_DATE = '2026-12-18';
  var TOL = { area: 0.01, pct: 0.01, count: 0.5, height: 0.01 };

  function getRLaw() {
    if (RLawArg && typeof RLawArg.evaluate === 'function') return RLawArg;
    if (typeof globalThis !== 'undefined' && globalThis.RLawEngine) return globalThis.RLawEngine;
    return null;
  }

  // ────────────────────────────────────────────────────────────── utilities
  function num(v) {
    if (v === '' || v === null || v === undefined) return null;
    if (typeof v === 'boolean') return null;
    var n = Number(String(v).replace(/,/g, ''));
    return isFinite(n) ? n : null;
  }
  function r1(x) { return x == null || !isFinite(x) ? null : Math.round(x * 10) / 10; }
  function r2(x) { return x == null || !isFinite(x) ? null : Math.round(x * 100) / 100; }
  function r3(x) { return x == null || !isFinite(x) ? null : Math.round(x * 1000) / 1000; }
  function ceil9(x) { return Math.ceil(x - 1e-9); }
  function fmt(n, d) {
    if (n == null || !isFinite(n)) return '—';
    if (typeof n !== 'number') return String(n);
    var dd = d == null ? (Math.abs(n) < 1 ? 2 : 1) : d;
    return n.toLocaleString('en-US', { minimumFractionDigits: dd, maximumFractionDigits: dd });
  }
  function pct(v) { return v == null ? 0 : v; }
  function isoDate(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
    return m ? String(s) : null;
  }
  function ymdFromCompact(s) {
    var m = /^(\d{4})(\d{2})(\d{2})$/.exec(String(s || '').replace(/\D/g, ''));
    return m ? m[1] + '-' + m[2] + '-' + m[3] : (isoDate(s) || null);
  }
  function daysBetween(a, b) {
    var ta = Date.parse(a + 'T00:00:00Z'), tb = Date.parse(b + 'T00:00:00Z');
    if (!isFinite(ta) || !isFinite(tb)) return null;
    return Math.round((tb - ta) / 86400000);
  }

  // ────────────────────────────────────────────────────────────── 문턱 상수 (design_step1_housing_v1 §4-2)
  var TH = {
    SIM_GFA: 100000, SIM_FLOORS: 21,
    GU_GFA: 3000, GU_HOUSING: 30, GU_OFFICETEL: 50,
    HOUSING_ACT: 30,
    TRAFFIC_APT: 50000, TRAFFIC_SALES_LO: 3000, TRAFFIC_SALES_HI: 7000, TRAFFIC_SWA: 10000,
    ENV: 300000, ENV_LOGISTICS: 200000, SMALL_ENV: 60000, DEV_REDEV: 25000,
    ZEB_NONHOME: 1000, ZEB_HOME_UNITS: 30, MULTIUSE_FLOORS: 16,
    CARE_CENTER: 500, CARE_AREA: 66,
    FAR_SMALL_PART: 330, FAR_SMALL_STRIP: 660
  };

  // ────────────────────────────────────────────────────────────── 용도지역 → 서울 도시계획 조례 상한(RLawEngine.ZONES와 동일 원본)
  var ZONE_PATTERNS = [
    [/제?1종전용주거지역/, 'z1jeon'], [/제?2종전용주거지역/, 'z2jeon'],
    [/제?1종일반주거지역/, 'z1il'], [/제?2종일반주거지역/, 'z2il'], [/제?3종일반주거지역/, 'z3il'],
    [/준주거지역/, 'junjugeo'], [/중심상업지역/, 'center'], [/일반상업지역/, 'general'],
    [/근린상업지역/, 'near'], [/유통상업지역/, 'distrib'],
    [/전용공업지역/, 'jeongong'], [/일반공업지역/, 'ilgong'], [/준공업지역/, 'jungong'],
    [/보전녹지지역/, 'bogan'], [/생산녹지지역/, 'saengsan'], [/자연녹지지역/, 'jayeon']
  ];
  var COMMERCIAL = { center: 1, general: 1, near: 1, distrib: 1 };

  function zoneKeyOf(name) {
    var z = String(name || '').replace(/\s+/g, '');
    for (var i = 0; i < ZONE_PATTERNS.length; i++) if (ZONE_PATTERNS[i][0].test(z)) return ZONE_PATTERNS[i][1];
    return null;
  }

  function regionOf(text) {
    var t = String(text || '');
    if (/서울특별시|서울시|^서울|서울\s/.test(t)) return '서울';
    if (/부산광역시|부산시|^부산|부산\s/.test(t)) return '부산';
    if (/대구광역시|대구시|^대구|대구\s/.test(t)) return '대구';
    if (/인천광역시|인천시|^인천|인천\s/.test(t)) return '인천';
    if (/광주광역시|^광주\s/.test(t)) return '광주';
    if (/대전광역시|대전시|^대전|대전\s/.test(t)) return '대전';
    if (/울산광역시|^울산\s/.test(t)) return '울산';
    if (/세종특별자치시|세종시/.test(t)) return '세종';
    if (/경기도|^경기\s|성남시|수원시|용인시|고양시|부천시|안산시|안양시|남양주시|화성시|평택시|의정부시|시흥시|파주시|김포시|광주시|양주시|구리시/.test(t)) return '경기';
    if (/강원특별자치도|강원도/.test(t)) return '강원';
    if (/충청북도/.test(t)) return '충북';
    if (/충청남도/.test(t)) return '충남';
    if (/전북특별자치도|전라북도/.test(t)) return '전북';
    if (/전라남도/.test(t)) return '전남';
    if (/경상북도/.test(t)) return '경북';
    if (/경상남도/.test(t)) return '경남';
    if (/제주특별자치도|제주도|제주시|서귀포시/.test(t)) return '제주';
    return null;
  }

  // ────────────────────────────────────────────────────────────── 유형별 기획 기준(건폐율·전용률·층고·타입믹스·용도 구성)
  var ARCHES = {
    apt: {
      key: 'apt', label: '공동주택', useText: '공동주택', unitsKind: '세대수', unitWord: '세대',
      bcrBase: 14, eff: 0.72, floorHeight: 2.9, parapet: 1.5, cFarFactor: 0.85,
      compA: [{ name: '공동주택', share: 1, kind: 'housing' }],
      compB: [{ name: '공동주택', share: 1, kind: 'housing' }],
      compC: [{ name: '공동주택', share: 1, kind: 'housing' }],
      types: {
        A: [{ excl: 59, ratio: 1 }],
        B: [{ excl: 84, ratio: 0.8 }, { excl: 59, ratio: 0.2 }],
        C: [{ excl: 59, ratio: 0.4 }, { excl: 84, ratio: 0.6 }]
      }
    },
    mixed: {
      key: 'mixed', label: '주상복합', useText: '주상복합(공동주택, 업무시설, 판매시설)', unitsKind: '세대수', unitWord: '세대',
      bcrBase: 35, eff: 0.72, floorHeight: 3.0, parapet: 1.5, cFarFactor: 0.85,
      compA: [
        { name: '공동주택', share: 0.75, kind: 'housing' },
        { name: '업무시설', share: 0.15, kind: 'nonhousing', parkBasis: 200 },
        { name: '판매시설', share: 0.10, kind: 'nonhousing', parkBasis: 134 }
      ],
      compB: [
        { name: '공동주택', share: 0.85, kind: 'housing' },
        { name: '업무시설', share: 0.10, kind: 'nonhousing', parkBasis: 200 },
        { name: '판매시설', share: 0.05, kind: 'nonhousing', parkBasis: 134 }
      ],
      compC: [
        { name: '공동주택', share: 0.70, kind: 'housing' },
        { name: '업무시설', share: 0.18, kind: 'nonhousing', parkBasis: 200 },
        { name: '판매시설', share: 0.07, kind: 'nonhousing', parkBasis: 134 },
        { name: '근린생활시설', share: 0.05, kind: 'nonhousing', parkBasis: 134 }
      ],
      types: {
        A: [{ excl: 59, ratio: 1 }],
        B: [{ excl: 84, ratio: 0.8 }, { excl: 59, ratio: 0.2 }],
        C: [{ excl: 59, ratio: 0.4 }, { excl: 84, ratio: 0.6 }]
      }
    },
    officetel: {
      key: 'officetel', label: '오피스텔', useText: '오피스텔', unitsKind: '호실수', unitWord: '호실',
      bcrBase: 45, eff: 0.55, floorHeight: 3.0, parapet: 1.5, cFarFactor: 0.85,
      compA: [{ name: '오피스텔', share: 1, kind: 'officetel' }],
      compB: [{ name: '오피스텔', share: 1, kind: 'officetel' }],
      compC: [{ name: '오피스텔', share: 1, kind: 'officetel' }],
      types: {
        A: [{ excl: 24, ratio: 1 }],
        B: [{ excl: 30, ratio: 1 }],
        C: [{ excl: 24, ratio: 0.4 }, { excl: 36, ratio: 0.4 }, { excl: 48, ratio: 0.2 }]
      }
    },
    kic: {
      key: 'kic', label: '지식산업센터', useText: '지식산업센터', unitsKind: '호실수', unitWord: '호실',
      bcrBase: 50, eff: 0.7, floorHeight: 4.0, parapet: 1.5, cFarFactor: 0.8,
      compA: [
        { name: '지식산업센터(제조형 공장)', share: 0.70, kind: 'kic', parkBasis: 350, unitArea: 150 },
        { name: '지식산업센터(업무형)', share: 0.20, kind: 'kic', parkBasis: 200, unitArea: 70 },
        { name: '지원시설(근린생활시설)', share: 0.10, kind: 'kic', parkBasis: 134, unitArea: null }
      ],
      compB: [
        { name: '지식산업센터(제조형 공장)', share: 0.85, kind: 'kic', parkBasis: 350, unitArea: 150 },
        { name: '지식산업센터(업무형)', share: 0.10, kind: 'kic', parkBasis: 200, unitArea: 70 },
        { name: '지원시설(근린생활시설)', share: 0.05, kind: 'kic', parkBasis: 134, unitArea: null }
      ],
      compC: [
        { name: '지식산업센터(제조형 공장)', share: 0.60, kind: 'kic', parkBasis: 350, unitArea: 150 },
        { name: '지식산업센터(업무형)', share: 0.25, kind: 'kic', parkBasis: 200, unitArea: 70 },
        { name: '지원시설(근린생활시설)', share: 0.15, kind: 'kic', parkBasis: 134, unitArea: null }
      ],
      types: { A: [], B: [], C: [] }
    },
    neighborhood: {
      key: 'neighborhood', label: '근린생활시설', useText: '근린생활시설', unitsKind: '호실수', unitWord: '실',
      bcrBase: 55, eff: 0.6, floorHeight: 3.6, parapet: 1.5, cFarFactor: 0.85,
      compA: [{ name: '근린생활시설', share: 1, kind: 'kic', parkBasis: 134, unitArea: 80 }],
      compB: [{ name: '근린생활시설', share: 1, kind: 'kic', parkBasis: 134, unitArea: 80 }],
      compC: [{ name: '근린생활시설', share: 1, kind: 'kic', parkBasis: 134, unitArea: 80 }],
      types: { A: [], B: [], C: [] }
    }
  };

  var VARIANT_META = {
    A: { key: 'A', name: 'A안 · 법정 최대 사업성안', short: 'A안', concept: '법정 용적률 상한(한시완화 포함, 기준일 체크)을 그대로 쓰고 유형별 기준 건폐율로 배치 — 연면적·세대수를 최대로 뽑는 안. 문턱(심의·영향평가)은 그대로 감수한다.' },
    B: { key: 'B', name: 'B안 · 심의·공사비 문턱 최적화안', short: 'B안', concept: '시 건축위 심의(21층·10만㎡)와 교통영향평가 문턱 직전으로 용적률을 낮추고, 지상주차 40%로 지하 굴착·지하층수를 줄이는 안.' },
    C: { key: 'C', name: 'C안 · 타입·용도 균형안', short: 'C안', concept: '용적률 상한의 85%(준공업 지산 80%)로 여유를 두고, 전용평형 믹스(59/84 등)와 주상복합 비주거 비율을 균형 배치하는 안.' }
  };

  // ────────────────────────────────────────────────────────────── 부대복리(서울 주택 조례 별표1·규정 §55조의2, PlanApp.amenLegal과 동일 구간)
  function amenTier(N, table, overPer) {
    for (var i = 0; i < table.length; i++) if (N < table[i][0]) return table[i][1];
    return table[table.length - 1][1] + (N - 2000) * (overPer || 0);
  }

  function buildAmen(units, site) {
    var fac = [];
    if (units >= 50) {
      var mgmt = Math.min(100, 10 + (units - 50) * 0.05);
      fac.push({ name: '관리사무소', law: r2(mgmt), plan: Math.ceil(mgmt * 100) / 100, group: false });
    }
    if (units < 100) return { total: 0, planned: 0, facilities: fac, note: '100세대 미만 — 주민공동시설 총량 의무 없음(관리사무소 등 §28만)' };

    var reqTotal = units >= 1000 ? (500 + units * 2) * 1.25 : units * 2.5 * 1.25;
    var group = [];
    if (units >= 150) group.push({ name: '경로당', law: r2(amenTier(units, [[300, 99], [500, 198], [1000, 330], [1500, 580], [2000, 725]], 0.2)), plan: null });
    if (units >= 300) group.push({ name: '어린이집', law: r2(amenTier(units, [[500, 198], [1000, 330], [1500, 580], [2000, 725]], 0.2)), plan: null });
    if (units >= 300) group.push({ name: '작은도서관', law: r2(amenTier(units, [[500, 108], [1000, 158], [1500, 203], [2000, 298]], 0.1)), plan: null });
    if (units >= 150) group.push({ name: '어린이놀이터', law: null, plan: units < 300 ? 300 : 500 });
    if (units >= 500) {
      group.push({ name: '주민운동시설', law: null, plan: 300 });
      group.push({ name: '다함께돌봄센터', law: TH.CARE_AREA, plan: TH.CARE_AREA });
    }
    group.forEach(function (g) { if (g.plan == null) g.plan = Math.ceil(g.law * 100) / 100; });
    var sum = group.reduce(function (a, g) { return a + g.plan; }, 0);
    if (sum + TOL.area < reqTotal) {
      group.push({ name: '주민공동시설', law: null, plan: Math.ceil((reqTotal - sum) * 100) / 100 });
      sum = group.reduce(function (a, g) { return a + g.plan; }, 0);
    }
    group.forEach(function (g) { g.group = true; });
    return { total: r2(reqTotal), planned: r2(sum), facilities: fac.concat(group) };
  }

  function allocateCounts(units, mixes) {
    if (!mixes || !mixes.length) return [];
    var tot = mixes.reduce(function (s, m) { return s + m.ratio; }, 0);
    var out = mixes.map(function (m) { return { excl: m.excl, ratio: m.ratio, exact: units * m.ratio / tot, count: Math.floor(units * m.ratio / tot) }; });
    var rem = units - out.reduce(function (s, x) { return s + x.count; }, 0);
    out.sort(function (a, b) { return (b.exact - b.count) - (a.exact - a.count); });
    for (var i = 0; i < rem; i++) out[i % out.length].count++;
    out.sort(function (a, b) { return a.excl - b.excl; });
    return out.map(function (x) { return { excl: x.excl, count: x.count, ratio: units ? x.count / units : 0 }; });
  }

  // ────────────────────────────────────────────────────────────── SiteContext 정규화
  function normalizeSite(input) {
    var s = {};
    for (var k in input) if (Object.prototype.hasOwnProperty.call(input, k)) s[k] = input[k];
    s.siteArea = num(s.siteArea != null ? s.siteArea : s.site);
    var zIn = s.zones;
    if (!Array.isArray(zIn)) zIn = (s.zoneText || s.zone) ? [s.zoneText || s.zone] : [];
    s.zones = zIn.map(function (z) {
      if (typeof z === 'string') return { name: z, area: null };
      return { name: z && (z.name || z.label || z.text) ? (z.name || z.label || z.text) : '', area: num(z && (z.area != null ? z.area : z.size)) };
    }).filter(function (z) { return z.name; });
    s.region = s.region || regionOf(s.address || '') || regionOf(s.sido || '') || null;
    s.baseDate = isoDate(s.baseDate) || DEFAULT_BASE_DATE;
    s.targetUse = String(s.targetUse || s.use || 'apt').toLowerCase();
    if (s.targetUse === '아파트' || s.targetUse === '공동주택') s.targetUse = 'apt';
    if (s.targetUse === '주상복합') s.targetUse = 'mixed';
    if (s.targetUse === '지산' || s.targetUse === '지식산업센터') s.targetUse = 'kic';
    s.overlays = Array.isArray(s.overlays) ? s.overlays.slice() : [];
    s.stopFields = Array.isArray(s.stopFields) ? s.stopFields.slice() : [];
    if (s.caps && typeof s.caps === 'object') {
      s.caps = { bcr: num(s.caps.bcr), far: num(s.caps.far), source: s.caps.source || null };
    }
    if (s.heightLimit != null) s.heightLimit = num(s.heightLimit);
    if (s.useAprDay) s.useAprDay = ymdFromCompact(s.useAprDay) || String(s.useAprDay);
    // 노후도(경과연수) — useAprDay(건축물대장 사용승인일) 기준
    if (s.buildingAge == null && s.useAprDay) {
      var d = daysBetween(s.useAprDay, s.baseDate);
      if (d != null) s.buildingAge = r1(d / 365.25);
    }
    return s;
  }

  // ────────────────────────────────────────────────────────────── 용도지역 → 건폐율·용적률 상한(단일/지배/가중평균)
  function resolveCaps(site) {
    var R = getRLaw();
    if (!R || !R.ZONES) return { ok: false, error: 'RLawEngine이 필요합니다(용도지역 상한표).' };
    var ZONES = R.ZONES;
    var DATES = R.DATES || {};
    var isSeoul = site.region === '서울';
    if (!site.zones.length) return { ok: false, error: '용도지역(zones)이 비어 있어 건폐율·용적률 상한을 정할 수 없습니다 — 확인 필요.' };
    var list = site.zones.map(function (z) {
      var key = zoneKeyOf(z.name);
      return { name: z.name, key: key, label: key ? ZONES[key].label : z.name, area: z.area != null ? z.area : null };
    });
    var unknown = list.filter(function (z) { return !z.key; });
    if (unknown.length) return { ok: false, error: '용도지역 "' + unknown[0].name + '"을(를) 인식하지 못했습니다 — 표준 명칭(예: 제3종일반주거지역)으로 확인 필요.' };

    function capsFor(key) {
      var Z = ZONES[key];
      if (isSeoul) {
        var far = Z.far, relief = false, reliefDate = null;
        if (Z.reliefFar != null && Z.reliefKey && DATES[Z.reliefKey] && site.baseDate < DATES[Z.reliefKey]) {
          far = Z.reliefFar; relief = true; reliefDate = DATES[Z.reliefKey];
        }
        return { bcr: Z.bcr, far: far, bcrBase: Z.bcr, farBase: Z.far, reliefApplied: relief, reliefDate: reliefDate, provisional: false };
      }
      // 서울 외: 서울 조례 값을 쓸 수 없다 → 국토계획법 시행령 §84·§85 범위의 상한으로 '잠정 계산'
      return { bcr: Z.bcrMax, far: Z.farMax, bcrBase: Z.bcr, farBase: Z.far, reliefApplied: false, reliefDate: null, provisional: true };
    }

    var notes = [];
    var mode, bcr, far, reliefApplied = false, reliefDate = null, provisional = !isSeoul, rlawZoneText, zoneKey = list[0].key;
    var unique = [];
    list.forEach(function (z) { if (unique.indexOf(z.key) < 0) unique.push(z.key); });

    if (unique.length === 1) {
      mode = 'single';
      var c = capsFor(list[0].key);
      bcr = c.bcr; far = c.far; reliefApplied = c.reliefApplied; reliefDate = c.reliefDate; provisional = c.provisional;
      rlawZoneText = ZONES[list[0].key].label;
      if (reliefApplied) notes.push(ZONES[list[0].key].label + ' 한시 용적률 완화 적용: 기본 ' + c.farBase + '% → ' + c.far + '% (기준일 ' + site.baseDate + ' < 만료일 ' + reliefDate + ')');
    } else {
      var anyNoArea = list.some(function (z) { return z.area == null || !(z.area > 0); });
      if (anyNoArea) return { ok: false, error: '복수 용도지역은 구역별 편입면적(area)이 있어야 가중평균·최대면적 기준을 정할 수 있습니다 — 확인 필요(지적도).' };
      var total = list.reduce(function (a, z) { return a + z.area; }, 0);
      var minArea = Math.min.apply(null, list.map(function (z) { return z.area; }));
      var maxZ = list.slice().sort(function (a, b) { return b.area - a.area; })[0];
      if (minArea <= TH.FAR_SMALL_PART) {
        mode = 'weighted';
        var bc = 0, fc = 0, anyRel = false;
        list.forEach(function (z) { var cc = capsFor(z.key); bc += cc.bcr * z.area / total; fc += cc.far * z.area / total; if (cc.reliefApplied) anyRel = true; if (cc.provisional) provisional = true; });
        bcr = r2(bc); far = r2(fc); reliefApplied = anyRel;
        rlawZoneText = list.map(function (z) { return ZONES[z.key].label; }).join(', ');
        notes.push('복합 용도지역(최소 편입면적 ' + minArea + '㎡ ≤ 330㎡) → 국토계획법 §84·영 §94 면적 비율 가중평균: 건폐율 ' + bcr + '% · 용적률 ' + far + '% (도로변 띠 상업지역은 660㎡ 예외 — 도면 확인)');
      } else {
        mode = 'dominant';
        var cd = capsFor(maxZ.key);
        bcr = cd.bcr; far = cd.far; reliefApplied = cd.reliefApplied; reliefDate = cd.reliefDate; provisional = cd.provisional;
        zoneKey = maxZ.key;
        rlawZoneText = ZONES[maxZ.key].label;
        notes.push('복합 용도지역: 최소 편입면적 ' + minArea + '㎡ > 330㎡ → 국토계획법 §84·영 §94 최대 면적 지역(' + ZONES[maxZ.key].label + ' ' + fmt(maxZ.area, 0) + '㎡) 기준 적용');
      }
    }

    // 고시·지구단위계획 상한(선택) — 조례 상한과 min
    var gosiApplied = false;
    if (site.caps && (site.caps.bcr != null || site.caps.far != null)) {
      if (site.caps.bcr != null) { bcr = Math.min(bcr, site.caps.bcr); gosiApplied = true; }
      if (site.caps.far != null) { far = Math.min(far, site.caps.far); gosiApplied = true; }
      provisional = !isSeoul ? false : provisional;
      notes.push('고시·계획 상한 적용' + (site.caps.source ? ' (' + site.caps.source + ')' : '') + ': 건폐율 ' + bcr + '% · 용적률 ' + far + '%');
    }

    if (site.overlays && site.overlays.length) {
      rlawZoneText += ', ' + site.overlays.join(', ');
    }
    if (site.districtUnitPlan === true) {
      notes.push('지구단위계획구역 — 세부 고시값(건폐율·용적률·높이·층수) 미입력이면 확인 필요(S-07·S-12). 현재 상한은 ' + (gosiApplied ? '입력 고시값' : '조례 상한 잠정치') + '.');
    }
    if (provisional) notes.push('서울 외 지역(' + (site.region || '미상') + ') — 서울 조례 상한 대신 국토계획법 시행령 §84·§85 범위 상한으로 잠정 계산. 해당 시·도 조례 확인 필요.');
    if (mode === 'weighted') notes.push('복합 용도지역 가중평균 상한은 Plan3 계산치 — R-LAW-01은 용도지역 복수 표기로 STOP(확인 필요)을 냅니다.');

    return {
      ok: true, mode: mode, isSeoul: isSeoul, provisional: provisional,
      zones: list, zoneKeys: unique, zoneKey: zoneKey,
      bcr: r2(bcr), far: r2(far),
      reliefApplied: reliefApplied, reliefDate: reliefDate,
      gosiApplied: gosiApplied, rlawZoneText: rlawZoneText, notes: notes
    };
  }

  // ────────────────────────────────────────────────────────────── 교통영향평가 판정(RLawEngine trafficJudge와 같은 식·같은 문턱)
  function trafficClassOf(name) {
    var s = String(name || '').replace(/\s+/g, '');
    if (/지식산업센터|지산/.test(s)) {
      if (/제조형/.test(s)) return { key: 'factory', lo: 56000, hi: 56000, label: '지식산업센터(제조형→공장)' };
      if (/업무형/.test(s)) return { key: 'business', lo: 20000, hi: 20000, label: '지식산업센터(업무형→일반업무시설)' };
      return { key: 'knowledge', lo: 20000, hi: 56000, label: '지식산업센터' };
    }
    if (/공동주택|아파트|임대주택/.test(s)) return { key: 'apartment', lo: 50000, hi: 50000, label: '공동주택(아파트)' };
    if (/오피스텔|업무시설|사무소/.test(s)) return { key: 'business', lo: 20000, hi: 20000, label: '업무시설(일반업무·오피스텔)' };
    if (/판매시설|상점|판매/.test(s)) return { key: 'retail', lo: 3000, hi: 7000, label: '판매시설' };
    if (/숙박/.test(s)) return { key: 'lodging', lo: 20000, hi: 20000, label: '숙박시설' };
    if (/근린생활/.test(s)) return { key: 'neigh', lo: 8000, hi: 8000, label: '근린생활시설' };
    return null;
  }

  function isRedevelopmentSite(site) {
    if (site.redevelopment === true) return true;
    return /재건축|재개발|정비구역|재정비촉진/.test([site.projectName, site.name].join(' '));
  }

  function trafficVerdict(plan, site, caps) {
    var isSeoul = caps.isSeoul === true;
    var parts = [];
    if (isRedevelopmentSite(site)) {
      var dth = isSeoul ? TH.DEV_REDEV : 50000;
      var dv = site.siteArea >= dth ? '대상' : '비대상';
      parts.push({ scope: '개발사업', label: '정비사업(부지면적)', verdict: dv, value: site.siteArea, threshold: dth,
        text: '정비사업(부지면적) ' + fmt(site.siteArea, 0) + '㎡ ' + (dv === '대상' ? '≥ ' : '< ') + fmt(dth, 0) + '㎡ → ' + dv });
    }
    var agg = {}, order = [];
    (plan.areaByUse || []).forEach(function (row) {
      var c = trafficClassOf(row.name);
      if (!c || !(row.area > 0)) return;
      if (!agg[c.key]) { agg[c.key] = { key: c.key, label: c.label, lo: c.lo, hi: c.hi, area: 0 }; order.push(c.key); }
      agg[c.key].area += row.area;
    });
    var list = order.map(function (k) { return agg[k]; });
    var swaLo = null, swaHi = null;
    if (list.length === 1) {
      var c0 = list[0];
      var v1 = c0.area >= c0.hi ? '대상' : (c0.area < c0.lo ? '비대상' : '확인필요');
      parts.push({ scope: '건축물', label: c0.label, verdict: v1, value: r2(c0.area), threshold: c0.hi, thresholdMin: c0.lo,
        text: c0.label + ' ' + fmt(c0.area, 0) + '㎡ → ' + v1 });
    } else if (list.length > 1) {
      swaLo = 0; swaHi = 0;
      list.forEach(function (x) { swaLo += x.area / x.lo * 10000; swaHi += x.area / x.hi * 10000; });
      var v2 = swaHi >= TH.TRAFFIC_SWA ? '대상' : (swaLo < TH.TRAFFIC_SWA ? '비대상' : '확인필요');
      parts.push({ scope: '건축물', label: '복합용도', verdict: v2, swaLo: r2(swaLo), swaHi: r2(swaHi), threshold: TH.TRAFFIC_SWA,
        text: '복합용도 Swa ' + fmt(swaHi, 0) + '~' + fmt(swaLo, 0) + ' → ' + v2 + ' (' + list.map(function (x) { return x.label + ' ' + fmt(x.area, 0) + '㎡'; }).join(' + ') + ')' });
    }
    var verdict = '비대상';
    if (parts.some(function (p) { return p.verdict === '대상'; })) verdict = '대상';
    else if (parts.some(function (p) { return p.verdict === '확인필요'; })) verdict = '확인필요';
    return { verdict: verdict, parts: parts, swaLo: swaLo != null ? r2(swaLo) : null, swaHi: swaHi != null ? r2(swaHi) : null,
      detail: parts.map(function (p) { return p.text; }).join(' · ') };
  }

  // ────────────────────────────────────────────────────────────── 문턱 목록(심의·영향평가·인증)
  function checkThresholds(plan, site, caps) {
    var provisional = caps.isSeoul !== true;
    var housingUnits = plan.housingUnits != null ? plan.housingUnits : null;
    var offUnits = plan.officetelUnits != null ? plan.officetelUnits : null;
    var list = [];

    var sim = (plan.gfa >= TH.SIM_GFA) || (plan.floors >= TH.SIM_FLOORS);
    list.push({ id: 'sim', label: '시 건축위원회 심의', hit: sim,
      basis: '서울 건축 조례 §7① — 연면적 10만㎡↑ 또는 지상 21층↑',
      detail: [plan.gfa >= TH.SIM_GFA ? '연면적 ' + fmt(plan.gfa, 0) + '㎡ ≥ 100,000㎡' : null,
               plan.floors >= TH.SIM_FLOORS ? '지상 ' + plan.floors + '층 ≥ 21층' : null].filter(Boolean).join(' · ') || '미달' });
    var gu = !sim && (plan.gfa >= TH.GU_GFA || (housingUnits || 0) >= TH.GU_HOUSING || (offUnits || 0) >= TH.GU_OFFICETEL);
    list.push({ id: 'gu', label: '구 건축위원회 심의', hit: gu,
      basis: '서울 건축 조례 §7①2 — 분양목적 3,000㎡↑ · 공동주택 30세대↑ · 오피스텔 50실↑',
      detail: sim ? '시 심의 대상이라 별도 구 심의 아님' : [plan.gfa >= TH.GU_GFA ? '연면적 ' + fmt(plan.gfa, 0) + '㎡ ≥ 3,000㎡' : null,
        (housingUnits || 0) >= TH.GU_HOUSING ? '공동주택 ' + fmt(housingUnits, 0) + '세대 ≥ 30세대' : null,
        (offUnits || 0) >= TH.GU_OFFICETEL ? '오피스텔 ' + fmt(offUnits, 0) + '실 ≥ 50실' : null].filter(Boolean).join(' · ') || '미달' });

    var tv = trafficVerdict(plan, site, caps);
    list.push({ id: 'traffic', label: '교통영향평가', hit: tv.verdict === '대상', verdict: tv.verdict,
      basis: '서울특별시 교통영향평가 조례 별표1 — 아파트 5만㎡ · 복합 Swa 10,000 · 업무 2만㎡ · 판매 3,000~7,000㎡',
      detail: tv.detail });

    var env = site.siteArea >= TH.ENV;
    list.push({ id: 'env', label: '환경영향평가', hit: env, basis: '환경영향평가법 시행령 별표3 — 정비·주택 30만㎡↑',
      detail: '사업면적 ' + fmt(site.siteArea, 0) + '㎡ ' + (env ? '≥' : '<') + ' 300,000㎡' });
    var smEnv = !env && site.siteArea >= TH.SMALL_ENV;
    list.push({ id: 'smallEnv', label: '소규모 환경영향평가', hit: smEnv, basis: '환경영향평가법 시행령 별표4 — 도시지역 지구단위계획 6만㎡↑',
      detail: '사업면적 ' + fmt(site.siteArea, 0) + '㎡ ' + (smEnv ? '≥' : '<') + ' 60,000㎡' });

    var nonHousing = plan.nonHousingArea || 0;
    var zebHit = (nonHousing >= TH.ZEB_NONHOME && plan.gfa >= TH.ZEB_NONHOME) || (housingUnits != null && housingUnits >= TH.ZEB_HOME_UNITS);
    list.push({ id: 'zeb', label: 'ZEB·에너지절약설계기준(5등급 수준)', hit: (nonHousing >= TH.ZEB_NONHOME) || (housingUnits != null && housingUnits >= TH.ZEB_HOME_UNITS),
      basis: '건축물의 에너지절약설계기준 §15③ — 비주거 연면적 1,000㎡↑ / 에너지절약형 친환경주택 기준 — 공동주택 30세대↑',
      detail: [nonHousing >= TH.ZEB_NONHOME ? '비주거 ' + fmt(nonHousing, 0) + '㎡ ≥ 1,000㎡' : null, housingUnits != null && housingUnits >= TH.ZEB_HOME_UNITS ? '공동주택 ' + fmt(housingUnits, 0) + '세대 ≥ 30세대' : null].filter(Boolean).join(' · ') || '미달' });
    list.push({ id: 'multiUse', label: '다중이용 16층↑(구조·경관·성능위주 심의 가능)', hit: plan.floors >= TH.MULTIUSE_FLOORS, basis: '건축법 시행령 §5의5 등',
      detail: '지상 ' + plan.floors + '층 ' + (plan.floors >= TH.MULTIUSE_FLOORS ? '≥' : '<') + ' 16층' });

    var reviewIds = { sim: 1, gu: 1, traffic: 1, env: 1, smallEnv: 1 };
    var reviewHits = list.filter(function (t) { return reviewIds[t.id] && t.hit; });
    var reviewPending = list.filter(function (t) { return reviewIds[t.id] && !t.hit && t.id === 'traffic' && t.verdict === '확인필요'; });
    var hitCount = reviewHits.length;
    return { list: list, reviewHitCount: hitCount, reviewHits: reviewHits.map(function (t) { return t.label; }),
      reviewPending: reviewPending.map(function (t) { return t.label; }), provisional: provisional,
      trafficVerdict: tv.verdict, sim: sim, gu: gu };
  }

  // ────────────────────────────────────────────────────────────── 기획안 1개 계산
  function buildPlan(site, caps, arch, cfg) {
    var S = site.siteArea;
    var bcrPct = cfg.bcrPct != null ? cfg.bcrPct : Math.min(arch.bcrBase, caps.bcr);
    bcrPct = Math.min(bcrPct, caps.bcr);
    var farPct = Math.min(cfg.farPct, caps.far);
    var bld = r2(S * bcrPct / 100);
    var farArea = r2(S * farPct / 100);
    var far = r2(farArea / S * 100);
    var bcr = r2(bld / S * 100);
    var comp = cfg.comp, mixes = cfg.typeMix || [];
    var groundShare = cfg.groundShare || 0;
    var parkFactor = cfg.parkFactor || 1.05;

    var machine = r2(farArea * 0.03);
    var areaByUse = comp.map(function (c) { return { name: c.name, kind: c.kind, share: c.share, area: r2(farArea * c.share) }; });
    var types = [], units = 0, housingUnits = null, officetelUnits = null, amen = { total: 0, planned: 0, facilities: [] };
    var parkLawRaw = 0, parkDetail = [];
    var unitsEstimated = false;

    if (arch.key === 'apt' || arch.key === 'mixed') {
      var housingShare = comp.filter(function (c) { return c.kind === 'housing'; }).reduce(function (a, c) { return a + c.share; }, 0);
      var unitGross = mixes.reduce(function (a, m) { return a + (m.ratio / mixes.reduce(function (s, x) { return s + x.ratio; }, 0)) * (m.excl / arch.eff); }, 0);
      var u0 = Math.max(0, Math.floor((farArea * housingShare - machine) / unitGross));
      amen = buildAmen(u0, site);
      units = Math.max(0, Math.floor((farArea * housingShare - machine - amen.total) / unitGross));
      for (var it = 0; it < 4; it++) {
        var a2 = buildAmen(units, site);
        var u2 = Math.max(0, Math.floor((farArea * housingShare - machine - a2.total) / unitGross));
        amen = a2;
        if (u2 === units) break;
        units = u2;
      }
      housingUnits = units;
      types = allocateCounts(units, mixes).map(function (t) {
        return { name: '전용 ' + t.excl + '㎡', excl: t.excl, count: t.count, ratio: r3(t.ratio), supply: r2(t.excl / arch.eff), contract: r2(t.excl / arch.eff) };
      });
      // 공동주택 법정 주차 — 면적기준(서울 75/65㎡당 1대) vs 세대기준(60㎡ 이하 0.7·그 외 1대)
      types.forEach(function (t) {
        var c1 = t.count * t.excl / (t.excl <= 85 ? 75 : 65);
        var c2 = t.count * (t.excl <= 60 ? 0.7 : 1);
        parkLawRaw += Math.max(c1, c2);
        parkDetail.push({ use: '공동주택', type: t.name, count: t.count, c1: r2(c1), c2: r2(c2), legal: r2(Math.max(c1, c2)) });
      });
    } else if (arch.key === 'officetel') {
      var unitGrossO = mixes.reduce(function (a, m) { return a + (m.ratio / mixes.reduce(function (s, x) { return s + x.ratio; }, 0)) * (m.excl / arch.eff); }, 0);
      units = Math.max(0, Math.floor((farArea - machine) / unitGrossO));
      officetelUnits = units;
      types = allocateCounts(units, mixes).map(function (t) {
        return { name: '전용 ' + t.excl + '㎡', excl: t.excl, count: t.count, ratio: r3(t.ratio), supply: r2(t.excl / arch.eff), contract: r2(t.excl / arch.eff) };
      });
      types.forEach(function (t) {
        var per = t.excl <= 30 ? 0.5 : (t.excl <= 60 ? 0.8 : 1);
        var legal = t.count * per;
        parkLawRaw += legal;
        parkDetail.push({ use: '오피스텔', type: t.name, count: t.count, per: per, legal: r2(legal) });
      });
    } else { // kic / neighborhood (unitArea 기반 호실수 추정)
      unitsEstimated = true;
      units = 0;
      comp.forEach(function (c) {
        if (c.unitArea) units += Math.floor((farArea * c.share) / c.unitArea);
      });
      types = [];
      comp.forEach(function (c) {
        var legal = (farArea * c.share) / c.parkBasis;
        parkLawRaw += legal;
        parkDetail.push({ use: c.name, area: r2(farArea * c.share), basis: c.parkBasis, legal: r2(legal) });
      });
    }
    // 비주거(주상복합) 주차
    if (arch.key === 'mixed') {
      comp.filter(function (c) { return c.kind === 'nonhousing'; }).forEach(function (c) {
        var a = farArea * c.share, legal = a / c.parkBasis;
        parkLawRaw += legal;
        parkDetail.push({ use: c.name, area: r2(a), basis: c.parkBasis, legal: r2(legal) });
      });
    }

    var parkLaw = parkLawRaw > 0 ? Math.ceil(parkLawRaw - 1e-9) : 0;
    var parkPlan = parkLaw > 0 ? Math.max(parkLaw, Math.ceil(parkLaw * parkFactor - 1e-9)) : 0;
    var parkGround = groundShare > 0 ? Math.round(parkPlan * groundShare) : 0;
    var parkUnder = parkPlan - parkGround;
    var parkDisabled = parkLaw >= 10 ? Math.ceil(parkLaw * 0.03 - 1e-9) : 0;
    var parkEv = parkPlan >= 50 ? Math.round(parkPlan * 0.05) : 0;
    var underArea = r2(parkUnder * 40 * 1.05);   // 대당 40㎡ + 복도 5%
    var groundArea = r2(parkGround * 30);        // 지상주차 1대당 30㎡(개략)

    var gfaUp = r2(farArea + groundArea);
    var gfaDown = r2(underArea + gfaUp * 0.01);
    var gfa = r2(gfaUp + gfaDown);
    var basements = Math.max(1, ceil9(gfaDown / (S * 0.8)));
    var floors = Math.max(1, ceil9(farArea / bld));
    var height = r1(floors * arch.floorHeight + arch.parapet);

    // 조경(서울 건축 조례 §24): 연면적 2천㎡↑ 15% / 1천~2천 10% / 1천 미만 5%
    var landPct = gfa >= 2000 ? 15 : (gfa >= 1000 ? 10 : 5);
    var land = r2(S * landPct / 100);
    // 공개공지(영 §27의2①·서울 조례 §26①): 대상 용도 바닥면적 5,000㎡↑ & 준주거·상업·준공업
    var targetRe = /문화|집회|판매시설|업무시설|오피스텔|숙박시설|의료시설|운동시설|위락시설|종교시설|운수시설|장례식장/;
    var targetArea = 0;
    areaByUse.forEach(function (r) { if (targetRe.test(r.name)) targetArea += r.area; });
    var zoneOk = caps.zoneKeys.some(function (k) { return k === 'junjugeo' || COMMERCIAL[k] || k === 'jungong'; });
    var pubObligation = zoneOk && targetArea >= 5000;
    var pub = pubObligation ? r2(S * 0.10) : null;

    var nonHousingArea = areaByUse.filter(function (r) { return r.kind !== 'housing'; }).reduce(function (a, r) { return a + r.area; }, 0);

    return {
      site: S, bcr: bcr, far: far, bld: bld, farArea: farArea,
      gfaUp: gfaUp, gfaDown: gfaDown, gfa: gfa, floors: floors, basements: basements, height: height,
      units: units, unitsKind: arch.unitsKind, unitWord: arch.unitWord, unitsEstimated: unitsEstimated,
      housingUnits: housingUnits, officetelUnits: officetelUnits,
      types: types,
      areaByUse: areaByUse, nonHousingArea: r2(nonHousingArea),
      amen: amen,
      park: {
        law: parkLaw, plan: parkPlan, ground: parkGround, under: parkUnder, disabled: parkDisabled, ev: parkEv,
        underArea: underArea, groundArea: groundArea, detail: parkDetail,
        basis: '서울 주차장 조례 별표2 · 주택건설기준 규정 §27(서울 75/65㎡·세대당 0.7/1, 오피스텔 0.5/0.8/1, 근생 134㎡·기타 200㎡당 1대, 지산 제조형 350㎡ 기준은 확인 필요)'
      },
      land: land, landRate: landPct, landLawPct: landPct,
      pub: pub, pubRate: pub != null ? 10 : null, pubLawPct: pub != null ? 10 : null,
      pubObligation: pubObligation, pubTargetArea: r2(targetArea),
      machineArea: machine,
      groundShare: groundShare, parkFactor: parkFactor,
      comp: comp, typeMix: mixes
    };
  }

  function passesB(plan, site, caps) {
    var th = checkThresholds(plan, site, caps);
    if (th.sim) return false;
    if (th.trafficVerdict === '대상' || th.trafficVerdict === '확인필요') return false;
    // 사업계획승인 30세대 문턱은 세대수가 그 근처일 때만 인색하게 본다(대단지에서는 의미 없음)
    if (plan.housingUnits != null && plan.housingUnits >= TH.HOUSING_ACT && plan.housingUnits < 60) {
      // 30세대 미만으로 내릴 수 있으면 B가 그 문턱도 피한다
      return false;
    }
    return true;
  }

  // ────────────────────────────────────────────────────────────── R-LAW용 rex-like 입력
  function useTextFor(altKey, arch, site) {
    var t = arch.useText;
    if (arch.key === 'apt' && isRedevelopmentSite(site)) return '공동주택(재건축)';
    return t;
  }

  function toRexLike(plan, altKey, arch, site, caps) {
    var name = (site.projectName || (site.jibun || site.address || '대상지')) + ' 기획 ' + altKey + '안';
    var ov = {
      name: site.projectName || name,
      addr: site.address || site.jibun || '',
      zone: caps.rlawZoneText,
      use: useTextFor(altKey, arch, site),
      site: plan.site,
      bld: plan.bld, gfaUp: plan.gfaUp, gfaDown: plan.gfaDown, gfa: plan.gfa, farArea: plan.farArea,
      bcr: plan.bcr, far: plan.far, bcrLaw: caps.bcr, farLaw: caps.far,
      floors: plan.floors, basements: plan.basements, height: plan.height,
      heightLaw: site.heightLimit != null ? site.heightLimit : null,
      units: plan.units, unitsKind: plan.unitsKind,
      officetelUnits: plan.officetelUnits,
      land: plan.land, landRate: plan.landRate, landLawPct: plan.landLawPct,
      pub: plan.pub, pubRate: plan.pubRate, pubLawPct: plan.pubLawPct,
      surroundings: site.surroundings || null
    };
    var mixUses = [];
    if (arch.key === 'mixed') {
      mixUses.push({ name: '공동주택', units: plan.housingUnits, unitWord: '세대', supply: r2(plan.housingUnits * (plan.types.reduce(function (a, t) { return a + t.count * t.supply; }, 0) / (plan.housingUnits || 1))) });
      plan.areaByUse.filter(function (r) { return r.kind !== 'housing'; }).forEach(function (r) { mixUses.push({ name: r.name, units: null, supply: r.area }); });
    } else if (arch.key === 'officetel') {
      mixUses.push({ name: '오피스텔', units: plan.officetelUnits, unitWord: '호실', supply: plan.farArea });
    } else if (arch.key === 'kic' || arch.key === 'neighborhood') {
      plan.areaByUse.forEach(function (r) { mixUses.push({ name: r.name, units: null, supply: r.area }); });
    }
    return {
      file: name,
      primary: '기획 3안',
      overview: ov,
      primaryRecord: {
        park: { law: plan.park.law, plan: plan.park.plan, ground: plan.park.ground, under: plan.park.under, disabled: plan.park.disabled, ev: plan.park.ev },
        amen: plan.amen.facilities || [],
        types: null,
        mix: { uses: mixUses, areaByUse: plan.areaByUse.map(function (r) { return { name: r.name, area: r.area }; }) }
      },
      meta: { region: site.region || null, engine: 'Plan3 ' + VERSION }
    };
  }

  // ────────────────────────────────────────────────────────────── R-LAW 결과 요약
  function digestRLaw(rlaw) {
    var by = {};
    (rlaw.rules || []).forEach(function (r) { by[r.id] = r; });
    function val(id) { var r = by[id]; return r && r.card && r.card.appliedHere ? r.card.appliedHere.value : null; }
    function st(id) { return by[id] ? by[id].status : null; }
    function msg(id) { return by[id] ? by[id].message : null; }
    var r03 = val('R-LAW-03'), r12 = val('R-LAW-12'), r13 = val('R-LAW-13');
    return {
      engine: rlaw.engine, baseDate: rlaw.baseDate,
      summary: rlaw.summary,
      stops: (rlaw.stops || []).length,
      cards: (rlaw.cards || []).length,
      byRule: rlaw.summary ? rlaw.summary.byRule : {},
      track: r03 && r03.track ? r03 : (rlaw.input && rlaw.input.track ? rlaw.input.track : null),
      simVerdict: r12 || null,
      trafficVerdict: r13 && r13.traffic ? r13.traffic.verdict : null,
      status: {
        zone: st('R-LAW-01'), relief: st('R-LAW-02'), track: st('R-LAW-03'), area: st('R-LAW-04'), road: st('R-LAW-05'),
        setack: st('R-LAW-06'), height: st('R-LAW-07'), land: st('R-LAW-08'), fire: st('R-LAW-09'), park: st('R-LAW-10'),
        amen: st('R-LAW-11'), review: st('R-LAW-12'), env: st('R-LAW-13'), cert: st('R-LAW-14'), redev: st('R-LAW-15'), matrix: st('R-LAW-16')
      },
      messages: {
        zone: msg('R-LAW-01'), review: msg('R-LAW-12'), env: msg('R-LAW-13'), park: msg('R-LAW-10'), amen: msg('R-LAW-11')
      }
    };
  }

  // ────────────────────────────────────────────────────────────── 영향평가·설치제한구역 자동 가늠 (주변 현황 기반)
  //   site.surroundings(VWorld 교육환경보호구역·학교 POI·문화재·보호구역, 토지이음 지정현황) +
  //   plan(층수·연면적·지하층수·용도)으로 '주소 조회만으로' 영향평가·설치제한을 가늠한다.
  //    · 교육환경평가 — 반경 200m 내 학교(절대 50m·상대 200m) + 대규모(21층↑ 또는 연면적 10만㎡↑)·정비사업 결합
  //      (교육환경법 §6①5·§8①, 건축법 §11① 단서·시행령 §8① — 21층↑ 또는 연면적 10만㎡↑)
  //    · 교육환경보호구역 설치제한시설 — 제9조 용도별(숙박·위락·노래연습장·오피스텔 등) 제한 경고
  //    · 지하안전영향평가 — 지하층수 × 3.5m 추정 굴착깊이: 10m↑ 소규모(§23·영 §23), 20m↑ 지하안전평가(§14·영 §13①)
  //    · 교통영향평가·환경영향평가·소규모환경영향평가 — 기존 문턱(checkThresholds) 연동
  //    · 재해영향평가 — 자동 판정 보류(확인 필요) + 주변 하천 등 참고
  //    · 기타 설치제한·인허가 특이구역 — 문화재·비행안전·개발제한·정비구역·수변·경관·군사 등(토지이음·VWorld GIS)
  var DEPTH_PER_BASEMENT = 3.5;   // 지하 1개 층당 추정 굴착 깊이(m) — 실제는 흙막이·구조 도면 확인
  var EDU_FLOORS = 21, EDU_GFA = 100000;
  var UNDER_DEPTH = 10, UNDER_DEPTH_BIG = 20;
  var ARCH_USE_LABEL = { apt: '공동주택(아파트)', mixed: '주상복합(공동주택+업무+판매)', officetel: '오피스텔', kic: '지식산업센터', neighborhood: '근린생활시설' };

  function useLimitOf(text) {
    var t = String(text || '');
    if (/숙박|호텔|생활형숙박|생숙/.test(t)) return { key: 'lodging', label: '숙박업·관광숙박업', art: '교육환경법 §9 27호', abs: '절대보호구역 금지', rel: '상대보호구역 지역위원회 심의(출석위원 3분의 2 이상) 대상' };
    if (/위락|유흥|단란주점|카지노|경마|경륜|경정/.test(t)) return { key: 'amusement', label: '유흥주점·단란주점 등 위락·사행시설', art: '교육환경법 §9 26호 등', abs: '절대보호구역 금지', rel: '상대보호구역 지역위원회 심의 대상' };
    if (/노래연습장/.test(t)) return { key: 'karaoke', label: '노래연습장업', art: '교육환경법 §9 24호', abs: '절대보호구역 금지', rel: '상대보호구역 지역위원회 심의 대상(유치원·대학 제외)' };
    if (/오피스텔/.test(t)) return { key: 'officetel', label: '오피스텔(건축법상 업무시설 — 주거+업무)', art: '교육환경법 §9 열거 아님(생활형숙박 전환 시 §9 27호)', abs: '원칙 허용 — 다만 숙박업(생활형숙박)·위락이 들어가면 금지', rel: '교육감 협의(200m)·지역위원회 심의 여부 확인 — 숙박업 전환·부대시설에 숙박·위락 확인' };
    return null;
  }

  function assessImpacts(site, plan, caps, thresholds, track) {
    site = site || {}; plan = plan || {}; caps = caps || {}; thresholds = thresholds || {};
    var surr = site.surroundings || null;
    var useLabel = ARCH_USE_LABEL[site.targetUse] || plan.useText || site.targetUse || '';
    var bigEdu = (plan.floors != null && plan.floors >= EDU_FLOORS) || (plan.gfa != null && plan.gfa >= EDU_GFA);
    var trKey = track ? (track.key || (track.track && (track.track.key || track.track))) : null;
    var isRedev = isRedevelopmentSite(site) || trKey === 'redev' || trKey === 'redev_special';
    var out = { hasSurroundings: !!surr, source: surr ? (surr.source || 'datahub') : null, school: null, items: [], siteFlags: [], warnings: [] };
    function push(id, label, status, tone, detail, basis, extra) {
      var o = { id: id, label: label, status: status, tone: tone, detail: detail, basis: basis };
      if (extra) Object.keys(extra).forEach(function (k) { o[k] = extra[k]; });
      out.items.push(o);
    }
    if (!surr) {
      push('edu', '교육환경평가', '확인 필요', 'stop', '주변 학교·교육환경보호구역 정보 미확인 — 지번 조회(VWorld LT_C_UO101·학교 POI) 필요', '교육환경법 §6①·§8①');
      push('eduLimit', '교육환경보호구역 설치제한시설', '정보 없음', 'na', '주변 학교 정보 없음', '교육환경법 §9');
    } else {
      var in200 = surr.in200 || [];
      var nearest = surr.nearestSchool || (surr.schools && surr.schools[0]) || null;
      var hasAbs = !!surr.hasAbsoluteZone || in200.some(function (s) { return s.zone === '절대보호구역' || (s.distance != null && s.distance <= 50); });
      var schoolTxt = in200.slice(0, 3).map(function (s) { return s.name + (s.distance != null ? ' ' + s.distance + 'm' : '') + (s.zone ? '(' + s.zone + ')' : ''); }).join(' · ');
      if (in200.length) {
        if (bigEdu || isRedev) {
          var why = [];
          if (plan.floors != null && plan.floors >= EDU_FLOORS) why.push('지상 ' + plan.floors + '층 ≥ 21층');
          if (plan.gfa != null && plan.gfa >= EDU_GFA) why.push('연면적 ' + fmt(plan.gfa, 0) + '㎡ ≥ 10만㎡');
          if (isRedev) why.push('정비사업(정비구역)');
          push('edu', '교육환경평가', '대상', 'hit',
            '교육환경보호구역(200m) 내 학교 — ' + schoolTxt + ' + ' + why.join(' / ') + ' → 관할 교육감에게 교육환경평가서 제출·승인(건축허가·사업시행계획인가 신청 예정일 60일 전)',
            '교육환경법 §6①·§8①, 건축법 §11① 단서·시행령 §8①');
          out.warnings.push('교육환경평가서 승인 대상 — ' + schoolTxt);
        } else {
          push('edu', '교육환경평가', '비대상', 'ok',
            '200m 내 학교(' + schoolTxt + ')가 있으나 대규모(21층↑ 또는 연면적 10만㎡↑) 미달 — 교육환경평가서 승인 대상은 아님. 다만 교육환경보호구역 설치제한(§9)·교육감 협의(200m)는 확인 필요',
            '교육환경법 §6①5·§8①, 건축법 §11① 단서');
        }
      } else {
        push('edu', '교육환경평가', '비대상', 'ok',
          '반경 200m 내 학교 없음' + (nearest ? ' — 가장 가까운 학교 ' + nearest.name + (nearest.distance != null ? ' ' + nearest.distance + 'm' : '') : ''),
          '교육환경법 §6①5·§8①');
      }
      var lim = useLimitOf(useLabel);
      var inZone = in200.length > 0 || (surr.schoolZones && surr.schoolZones.length > 0);
      if (inZone && lim) {
        push('eduLimit', '교육환경보호구역 설치제한시설', '주의', 'warn',
          '현재 목표 용도 ' + useLabel + ' — ' + lim.label + ': ' + (hasAbs ? lim.abs : lim.rel) + ' (' + lim.art + '). 보호구역 경계도면·교육감(지역교육환경보호위원회) 확인 필요',
          '교육환경법 §9·시행령 §22');
        out.warnings.push('교육환경보호구역 설치제한: ' + lim.label + ' — ' + (hasAbs ? lim.abs : lim.rel));
      } else if (inZone) {
        push('eduLimit', '교육환경보호구역 설치제한시설', '해당 없음', 'na',
          useLabel + ' — 교육환경법 §9 열거 금지행위·시설(숙박·위락·노래연습장 등) 아님. 단 부대시설에 해당 용도가 들어가면 제한',
          '교육환경법 §9');
      } else {
        push('eduLimit', '교육환경보호구역 설치제한시설', '해당 없음', 'na', '교육환경보호구역(200m) 내 학교 없음', '교육환경법 §9');
      }
      out.school = { count200: in200.length, schools: in200, nearest: nearest, hasAbs: hasAbs, zones: surr.schoolZones || [] };
    }
    // 지하안전영향평가 — 지하층수 × 3.5m 추정 굴착깊이
    if (plan.basements != null && plan.basements > 0) {
      var depthM = Math.round(plan.basements * DEPTH_PER_BASEMENT * 10) / 10;
      if (depthM >= UNDER_DEPTH_BIG) {
        push('under', '지하안전영향평가', '지하안전평가 대상', 'hit',
          '지하 ' + plan.basements + '층 × ' + DEPTH_PER_BASEMENT + 'm ≈ ' + depthM + 'm ≥ 20m — 지하안전평가 대상(지하안전법 §14·영 §13①1). 지하안전평가 실시·협의(사업계획 인가·승인 전)',
          '지하안전법 §14·시행령 §13①1', { depthM: depthM, basements: plan.basements });
        out.warnings.push('지하안전평가 대상(추정 굴착 ' + depthM + 'm)');
      } else if (depthM >= UNDER_DEPTH) {
        push('under', '지하안전영향평가', '소규모 지하안전평가 대상', 'hit',
          '지하 ' + plan.basements + '층 × ' + DEPTH_PER_BASEMENT + 'm ≈ ' + depthM + 'm (10m 이상 20m 미만) — 소규모 지하안전평가 대상(지하안전법 §23·영 §23·별표1 사업). 사업 종류 확인 후 협의',
          '지하안전법 §23·시행령 §23·별표1', { depthM: depthM, basements: plan.basements });
      } else {
        push('under', '지하안전영향평가', '비대상', 'ok',
          '지하 ' + plan.basements + '층 × ' + DEPTH_PER_BASEMENT + 'm ≈ ' + depthM + 'm < 10m — 지하안전평가·소규모 대상 아님(집수정·엘리베이터 피트·정화조 제외 최대 굴착깊이 기준)',
          '지하안전법 §14·§23', { depthM: depthM, basements: plan.basements });
      }
    } else {
      push('under', '지하안전영향평가', '확인 필요', 'stop', '지하층수 미확인 — 굴착 깊이를 가늠할 수 없음', '지하안전법 §14·§23');
    }
    // 교통영향평가 (문턱 연동)
    var listOf = {};
    (thresholds.list || []).forEach(function (t) { listOf[t.id] = t; });
    var tv = thresholds.trafficVerdict || (thresholds.traffic && thresholds.traffic.verdict) || (listOf.traffic && listOf.traffic.verdict) || null;
    if (tv) push('traffic', '교통영향평가', tv === '대상' ? '대상' : (tv === '비대상' ? '비대상' : '확인 필요'), tv === '대상' ? 'hit' : (tv === '비대상' ? 'ok' : 'stop'),
      (listOf.traffic && listOf.traffic.detail) || ('판정 ' + tv), '도시교통정비 촉진법 시행령 별표1·서울특별시 교통영향평가에 관한 조례 별표1');
    ['env', 'smallEnv'].forEach(function (id) {
      var t = listOf[id]; if (!t) return;
      push(id, t.label, t.hit ? '대상' : '비대상', t.hit ? 'hit' : 'ok', t.detail, t.basis);
    });
    // 재해영향평가 — 자동 판정 보류 + 주변 하천 참고
    var disDetail = '대상 여부는 사업 종류·입지(경사지·하천 인접 등)·지자체 협의로 확인 — 자동 판정하지 않음';
    if (surr && surr.watercourses && surr.watercourses.length) disDetail += ' · 주변 하천: ' + surr.watercourses.map(function (w) { return w.name + (w.distance != null ? ' ' + w.distance + 'm' : ''); }).join(', ');
    push('disaster', '재해영향평가', '확인 필요', 'stop', disDetail, '자연재해대책법 시행령 별표1');
    // 기타 설치제한·인허가 특이구역
    if (surr) {
      (surr.overlays || []).forEach(function (o, i) {
        out.siteFlags.push({ id: 'ov' + i, kind: o.kind, label: o.name, status: o.adjacent ? '인접' : '해당', tone: o.required ? 'warn' : 'stop',
          detail: (o.action || '지정현황·행위제한 확인') + (o.detail ? ' · ' + o.detail : ''), adjacent: !!o.adjacent, basis: '토지이음 지역지구등 지정현황·VWorld GIS' });
        if (o.required) out.warnings.push(o.kind + ': ' + o.name);
      });
      if (surr.roads && surr.roads.frontWidth != null) out.siteFlags.push({ id: 'road', kind: '도로', label: '전면 도로 폭 ' + surr.roads.frontWidth + 'm' + (surr.roads.name ? ' (' + surr.roads.name + ')' : ''), status: '확인', tone: 'ok',
        detail: '건축법 §44 접도·§46 가각·대지 안의 공지 판정에 사용', basis: 'VWorld 도로 레이어' });
      (surr.watercourses || []).forEach(function (w, i) {
        out.siteFlags.push({ id: 'water' + i, kind: '하천', label: w.name + (w.distance != null ? ' ' + w.distance + 'm' : ''), status: '주변', tone: 'ok', detail: '수변구역·하천점용·재해영향평가 검토 참고', basis: 'VWorld 하천 레이어' });
      });
      if (surr.landUseRestrictions && surr.landUseRestrictions.length) {
        var blocked = surr.landUseRestrictions.filter(function (x) { return /불가|제한/.test(x.allowed || ''); }).length;
        out.siteFlags.push({ id: 'landUseInfo', kind: '행위제한', label: '토지이음 행위제한 ' + surr.landUseRestrictions.length + '건' + (blocked ? ' (불가 ' + blocked + '건)' : ''), status: '확인', tone: blocked ? 'warn' : 'ok',
          detail: '토지이용규제정보서비스(arLandUseInfo) 지역지구별 행위 가능여부 — 상세 원문 확인', basis: '토지이음 토지이용규제정보' });
      }
    }
    // 부설주차장 설치제한지역(서울 주차장 조례 별표3) — 상업·준주거
    if (caps.isSeoul && (site.zones || []).some(function (z) { return /상업지역|준주거지역/.test(z.name || ''); })) {
      out.siteFlags.push({ id: 'parkZone', kind: '설치제한지역', label: '부설주차장 설치제한지역(서울 조례 별표3)', status: '해당', tone: 'warn',
        detail: '상업·준주거지역 — 비주거 주차를 별표3 기준(최고한도)으로 산정', basis: '서울특별시 주차장 설치 및 관리 조례 §21①·별표3' });
    }
    return out;
  }

  // ────────────────────────────────────────────────────────────── 4단계 개요v1 핸드오프 JSON
  function toOverviewSchema(alt, site, caps) {
    if (alt && alt.overview && !site && !caps) return alt.overview;
    var p = alt.plan;
    var d = alt.rlawDigest || {};
    var trackKey = d.track && d.track.track ? d.track.track : null;
    var ovType = trackKey === 'housing_act' ? 'housing' : (trackKey === 'redev' ? 'redev' : 'permit');
    var hh = p.housingUnits != null ? p.housingUnits : null;
    var housingArea = p.areaByUse.filter(function (r) { return r.kind === 'housing'; }).reduce(function (a, r) { return a + r.area; }, 0);
    var resRatio = alt.archKey === 'mixed' ? r2(housingArea / p.farArea * 100) : null;
    var amenText = (p.amen && p.amen.facilities || [])
      .map(function (f) { return f.name + ' ' + fmt(f.plan, 0) + '㎡'; }).join(' · ');
    var parkDetailText = p.park.plan + '대 (지상 ' + p.park.ground + '·지하 ' + p.park.under + '·장애인 ' + p.park.disabled + '·전기차 ' + p.park.ev + ')';
    var road = site.roadWidth != null ? ('폭 ' + site.roadWidth + 'm') : '현황 도로 폭 미확인 — 확인 필요';

    return {
      schema: 'ovw-v1',
      generator: 'Plan3Engine ' + VERSION,
      alternative: alt.key,
      title: alt.name,
      input: {
        name: (site.projectName || (site.jibun || site.address || '대상지')) + ' (' + alt.key + '안)',
        type: ovType,
        owner: 'private',
        addr: site.address || site.jibun || '',
        zone: caps.zoneKey || null,
        zoneText: caps.rlawZoneText,
        use: site.targetUse,
        useText: alt.useText || null,
        site: p.site,
        bld: p.bld,
        gfaUp: p.gfaUp,
        gfaDown: p.gfaDown,
        gfa: p.gfa,
        farArea: p.farArea,
        floors: p.floors,
        basements: p.basements,
        height: p.height,
        hh: hh,
        units: p.units,
        unitsKind: p.unitsKind,
        resRatio: resRatio,
        bcrLim: caps.bcr,
        farLim: caps.far,
        bcrPlan: p.bcr,
        farPlan: p.far,
        parkPlan: p.park.plan,
        parkLaw: p.park.law,
        parkDetail: parkDetailText,
        parkArea: p.park.underArea,
        amen: amenText,
        mech: fmt(p.machineArea, 0) + '㎡',
        landPlan: p.land,
        pubPlan: p.pub != null ? p.pub : null,
        heightLaw: site.heightLimit != null ? site.heightLimit : null,
        road: road,
        memo: alt.name + ' — ' + alt.concept
      },
      uses: p.areaByUse.map(function (r) { return { name: r.name, kind: r.kind, area: r.area, sharePct: r2(r.share * 100) }; }),
      types: p.types.map(function (t) { return { name: t.name, excl: t.excl, count: t.count, supply: t.supply, contract: t.contract, ratioPct: r2(t.ratio * 100) }; }),
      amen: (p.amen.facilities || []).map(function (f) { return { name: f.name, law: f.law, plan: f.plan }; }),
      park: {
        law: p.park.law, plan: p.park.plan, ground: p.park.ground, under: p.park.under,
        disabled: p.park.disabled, ev: p.park.ev, underArea: p.park.underArea, groundArea: p.park.groundArea
      },
      thresholds: alt.thresholds.list.map(function (t) { return { id: t.id, label: t.label, hit: t.hit, detail: t.detail }; }),
      rlaw: { summary: d.summary || null, byRule: d.byRule || {}, track: d.track || null, stops: d.stops, snapshot: alt.rlaw ? alt.rlaw.snapshot : null },
      notes: (alt.notes || []).slice()
    };
  }

  // ────────────────────────────────────────────────────────────── 평가 실행
  function evaluate(siteInput, options) {
    var opts = options || {};
    var R = getRLaw();
    if (!R || typeof R.evaluate !== 'function') return { ok: false, engine: 'Plan3 ' + VERSION, error: 'RLawEngine이 필요합니다(lib/rlaw_engine.js 로드 순서 확인).' };
    if (!siteInput || typeof siteInput !== 'object') return { ok: false, engine: 'Plan3 ' + VERSION, error: 'SiteContext가 필요합니다.' };

    var site = normalizeSite(siteInput);
    if (opts.baseDate) site.baseDate = isoDate(opts.baseDate) || site.baseDate;
    if (opts.region) site.region = opts.region;
    if (opts.targetUse) site.targetUse = opts.targetUse;
    if (opts.projectName) site.projectName = opts.projectName;
    if (site.region == null) site.region = regionOf(site.address || '') || regionOf(site.sido || '');
    var arch = ARCHES[site.targetUse];
    if (!arch) return { ok: false, engine: 'Plan3 ' + VERSION, error: '목표 용도(targetUse="' + site.targetUse + '")를 지원하지 않습니다 — apt/mixed/officetel/kic/neighborhood.' };
    if (site.siteArea == null || !(site.siteArea > 0)) return { ok: false, engine: 'Plan3 ' + VERSION, error: '대지면적(siteArea)이 필요합니다.' };
    if (site.zones.length && site.zones.some(function (z) { return z.area == null; }) && site.zones.length > 1) {
      return { ok: false, engine: 'Plan3 ' + VERSION, error: '복수 용도지역은 구역별 편입면적(area)이 필요합니다 — 확인 필요.' };
    }
    var caps = resolveCaps(site);
    if (!caps.ok) return { ok: false, engine: 'Plan3 ' + VERSION, error: caps.error };

    var commonNotes = [];
    if (caps.reliefApplied) commonNotes.push('기준일 ' + site.baseDate + ' 한시 용적률 완화 적용(' + caps.reliefDate + '까지). 만료 후에는 기본 상한으로 떨어집니다.');
    if (site.buildingAge != null) {
      commonNotes.push('노후도: 사용승인일 ' + site.useAprDay + ' → 경과 ' + site.buildingAge + '년 (기준일 ' + site.baseDate + ')' + (site.buildingAge >= 30 ? ' — 준공 30년 경과(재건축 진단 대상 연한)' : ' — 준공 30년 미만(재건축 연한 전)'));
    }
    (site.stopFields || []).forEach(function (f) { commonNotes.push('확인 필요(STOP) — ' + (f.label || f.field || f) + (f.reason ? ': ' + f.reason : '')); });

    var bcrBase = Math.min(arch.bcrBase, caps.bcr);

    // ── A안: 법정 최대 사업성
    var planA = buildPlan(site, caps, arch, { farPct: caps.far, bcrPct: bcrBase, comp: arch.compA, typeMix: arch.types.A, groundShare: 0, parkFactor: 1.05 });

    // ── B안: 문턱 최적화(이분탐색 — 시 심의·교통영향평가 회피, 지상주차 40%)
    function mkB(scale) {
      return buildPlan(site, caps, arch, { farPct: r2(caps.far * scale), bcrPct: bcrBase, comp: arch.compB, typeMix: arch.types.B, groundShare: 0.4, parkFactor: 1.10 });
    }
    var scaleB = 1;
    if (!passesB(mkB(1), site, caps)) {
      var lo = 0.05, hi = 1;
      for (var i = 0; i < 40; i++) {
        var mid = (lo + hi) / 2;
        if (passesB(mkB(mid), site, caps)) lo = mid; else hi = mid;
      }
      scaleB = lo;
    }
    var planB = mkB(scaleB);

    // ── C안: 타입·용도 균형
    var planC = buildPlan(site, caps, arch, { farPct: r2(caps.far * arch.cFarFactor), bcrPct: bcrBase, comp: arch.compC, typeMix: arch.types.C, groundShare: 0, parkFactor: 1.08 });

    function finish(key, plan) {
      var th = checkThresholds(plan, site, caps);
      var rex = toRexLike(plan, key, arch, site, caps);
      var rlaw = R.evaluate(rex, {
        baseDate: site.baseDate,
        region: site.region,
        seoulDowntown: site.seoulDowntown === true ? true : (site.seoulDowntown === false ? false : undefined),
        districtUnitPlan: site.districtUnitPlan === true ? true : (site.districtUnitPlan === false ? false : undefined)
      });
      var dg = digestRLaw(rlaw);
      var notes = [];
      if (th.provisional) notes.push('비서울 — 서울 문턱 기준은 참고용(잠정), 지자체 조례 확인 필요.');
      if (key === 'B') notes.push('B안 용적률 = 상한 × ' + r3(scaleB) + (scaleB < 1 ? ' (문턱 회피 이분탐색 결과)' : ' (상한 그대로 — 문턱 미저촉)') + ', 지상주차 ' + Math.round(0.4 * 100) + '%.');
      var alt = {
        key: key, archKey: arch.key, name: VARIANT_META[key].name, short: VARIANT_META[key].short, concept: VARIANT_META[key].concept,
        plan: plan, thresholds: th, rlaw: rlaw, rlawDigest: dg, notes: notes,
        useText: useTextFor(key, arch, site)
      };
      alt.overview = toOverviewSchema(alt, site, caps);
      return alt;
    }

    var altA = finish('A', planA);
    var altB = finish('B', planB);
    var altC = finish('C', planC);

    function applyRLawTrack(alt) {
      // thresholds 중 track 관련 표기: R-LAW-03의 label
      var tr = alt.rlawDigest.track;
      alt.thresholds.track = tr ? { key: tr.track, label: tr.label, status: (alt.rlawDigest.status || {}).track } : null;
      return alt;
    }
    [altA, altB, altC].forEach(applyRLawTrack);
    // 주소 조회만으로 가늠한 영향평가·설치제한구역 (VWorld·토지이음 주변 현황 + 계획 규모)
    [altA, altB, altC].forEach(function (a) { a.impacts = assessImpacts(site, a.plan, caps, a.thresholds, a.rlawDigest && a.rlawDigest.track); });

    // ── 3안 비교표
    function row(group, key, label, unit, fn, note) {
      return { group: group, key: key, label: label, unit: unit || '', A: fn(altA), B: fn(altB), C: fn(altC), note: note || null };
    }
    function typesSummary(alt) {
      var p = alt.plan;
      if (p.types && p.types.length) return p.types.map(function (t) { return t.excl + '㎡ ' + t.count + p.unitWord + '(' + Math.round(t.ratio * 100) + '%)'; }).join(' / ');
      return p.areaByUse.map(function (r) { return r.name.replace(/^지식산업센터/, '지산').replace(/\(.*\)/, '') + ' ' + Math.round(r.share * 100) + '%'; }).join(' / ');
    }
    var rows = [
      row('대지', 'site', '대지면적', '㎡', function (a) { return a.plan.site; }),
      row('비율', 'bcr', '건폐율', '%', function (a) { return a.plan.bcr; }, '상한 ' + caps.bcr + '%'),
      row('비율', 'far', '용적률', '%', function (a) { return a.plan.far; }, '상한 ' + caps.far + '%' + (caps.reliefApplied ? ' (한시완화)' : '')),
      row('규모', 'bld', '건축면적', '㎡', function (a) { return a.plan.bld; }),
      row('규모', 'farArea', '용적률산정연면적', '㎡', function (a) { return a.plan.farArea; }),
      row('규모', 'gfaUp', '연면적(지상)', '㎡', function (a) { return a.plan.gfaUp; }),
      row('규모', 'gfaDown', '연면적(지하)', '㎡', function (a) { return a.plan.gfaDown; }),
      row('규모', 'gfa', '연면적 합계', '㎡', function (a) { return a.plan.gfa; }),
      row('규모', 'floors', '지상 층수', '층', function (a) { return a.plan.floors; }),
      row('규모', 'basements', '지하층수', '층', function (a) { return a.plan.basements; }),
      row('규모', 'height', '건물 높이', 'm', function (a) { return a.plan.height; }),
      row('세대·호실', 'units', '세대/호실수', '', function (a) { return a.plan.units; }, ''),
      row('세대·호실', 'unitWord', '단위', '', function (a) { return a.plan.unitWord; }),
      row('세대·호실', 'typesSummary', '타입 믹스', '', function (a) { return typesSummary(a); }),
      row('주차', 'parkLaw', '법정 주차대수', '대', function (a) { return a.plan.park.law; }),
      row('주차', 'parkPlan', '계획 주차대수', '대', function (a) { return a.plan.park.plan; }),
      row('주차', 'parkGround', '지상 주차', '대', function (a) { return a.plan.park.ground; }),
      row('주차', 'parkUnder', '지하 주차', '대', function (a) { return a.plan.park.under; }),
      row('주차', 'parkUnderArea', '지하 주차장 면적', '㎡', function (a) { return a.plan.park.underArea; }),
      row('검토', 'reviews', '걸리는 심의·영향평가 수', '건', function (a) { return a.thresholds.reviewHitCount; }, '시·구 심의, 교통·환경·소규모환경영향평가'),
      row('검토', 'reviewList', '걸리는 심의·영향평가', '', function (a) {
        var s = a.thresholds.reviewHits.join(', ') || '없음';
        if (a.thresholds.reviewPending && a.thresholds.reviewPending.length) s += (s === '없음' ? '' : ' / ') + '확인필요: ' + a.thresholds.reviewPending.join(', ');
        if (a.thresholds.provisional) s = '잠정(서울 기준) — ' + s;
        return s;
      }),
      row('검토', 'track', '인허가 트랙', '', function (a) { return a.thresholds.track ? a.thresholds.track.label : '—'; }),
      row('검토', 'simVerdict', 'R-LAW-12 심의 판정', '', function (a) { return a.rlawDigest.simVerdict || '—'; }),
      row('검토', 'trafficVerdict', '교통영향평가 판정', '', function (a) { return a.rlawDigest.trafficVerdict || '—'; }),
      row('검토', 'eduVerdict', '교육환경평가(자동 가늠)', '', function (a) { var x = (a.impacts && a.impacts.items || []).filter(function (i) { return i.id === 'edu'; })[0]; return x ? x.status : '—'; }),
      row('검토', 'underVerdict', '지하안전영향평가(자동 가늠)', '', function (a) { var x = (a.impacts && a.impacts.items || []).filter(function (i) { return i.id === 'under'; })[0]; return x ? x.status : '—'; }),
      row('검토', 'rlawPass', 'R-LAW 통과', '건', function (a) { return a.rlawDigest.summary.pass; }),
      row('검토', 'rlawFail', 'R-LAW 위반', '건', function (a) { return a.rlawDigest.summary.fail; }),
      row('검토', 'rlawStop', 'R-LAW 확인 필요', '건', function (a) { return a.rlawDigest.summary.stop; }),
      row('검토', 'rlawNa', 'R-LAW 비대상', '건', function (a) { return a.rlawDigest.summary.na; }),
      row('검토', 'stops', '안전 멈춤 항목 수', '건', function (a) { return a.rlawDigest.stops; })
    ];

    var comparison = {
      columns: [
        { key: 'A', name: altA.name }, { key: 'B', name: altB.name }, { key: 'C', name: altC.name }
      ],
      rows: rows
    };

    var result = {
      ok: true,
      engine: 'Plan3 ' + VERSION,
      rlawEngine: 'R-LAW ' + (R.VERSION || '?'),
      baseDate: site.baseDate,
      site: {
        address: site.address || null, jibun: site.jibun || null, pnu: site.pnu || null, projectName: site.projectName || null,
        region: site.region, siteArea: site.siteArea,
        zones: site.zones, zoneText: caps.rlawZoneText, targetUse: site.targetUse, targetUseLabel: arch.label,
        buildingAge: site.buildingAge != null ? site.buildingAge : null, useAprDay: site.useAprDay || null,
        heightLimit: site.heightLimit != null ? site.heightLimit : null, roadWidth: site.roadWidth != null ? site.roadWidth : null,
        surroundings: site.surroundings || null,
        stopFields: site.stopFields || []
      },
      caps: {
        mode: caps.mode, isSeoul: caps.isSeoul, provisional: caps.provisional,
        bcr: caps.bcr, far: caps.far, reliefApplied: caps.reliefApplied, reliefDate: caps.reliefDate,
        gosiApplied: caps.gosiApplied, zoneKey: caps.zoneKey, rlawZoneText: caps.rlawZoneText, notes: caps.notes
      },
      alternatives: { A: altA, B: altB, C: altC },
      comparison: comparison,
      notes: commonNotes,
      toOverviewSchema: function (key) { var a = result.alternatives[key]; return a ? a.overview : null; }
    };
    return result;
  }

  // ────────────────────────────────────────────────────────────── exports
  return {
    VERSION: VERSION, BASE_DATE: DEFAULT_BASE_DATE,
    ARCHES: ARCHES, TH: TH, VARIANT_META: VARIANT_META,
    evaluate: evaluate,
    assessImpacts: assessImpacts,
    normalizeSite: normalizeSite,
    resolveCaps: resolveCaps,
    checkThresholds: checkThresholds,
    trafficVerdict: trafficVerdict,
    buildAmen: buildAmen,
    toOverviewSchema: toOverviewSchema,
    toRexLike: toRexLike,
    toRexLike: toRexLike,
    DEPTH_PER_BASEMENT: DEPTH_PER_BASEMENT, EDU_FLOORS: EDU_FLOORS, EDU_GFA: EDU_GFA,
    _internal: { zoneKeyOf: zoneKeyOf, regionOf: regionOf, trafficClassOf: trafficClassOf, allocateCounts: allocateCounts, amenTier: amenTier, isRedevelopmentSite: isRedevelopmentSite, useLimitOf: useLimitOf }
  };
});

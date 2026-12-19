/*!
 * review_v2.js — 설계검토기 통합 UI v2 (2026-12-19)
 *
 *  ① 기획단계 > 새 땅 기획 3안
 *     지번·주소 → /api/site/lookup(DataHub) 또는 내장 예시 필지(Mock 5종) / 직접 입력
 *     → Plan3Engine.evaluate() 로 A안(법정 최대) · B안(문턱 최적화) · C안(타입·용도 균형) 3안
 *     → 각 안의 RLawEngine 16규칙 판정 배지(PASS/FAIL/STOP/NA) · 안전 멈춤 4요소 · 학습 카드 3요소
 *     → [이 안으로 개요 채우기] alt.overview 를 4단계 개요(입력) 상태로 반영
 *
 *  ② 계획단계 — 엑셀 파일 업로드 시 자동 실행
 *     RexEngine.analyzeWorkbook() 1차(엑셀 산식·누락·복사 잔재) +
 *     RLawEngine.evaluate()      2차(16규칙·안전 멈춤·학습 카드) 통합 검토 블록을 2단계에 표시.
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
  var V2 = { version: '2.0.0', baseDate: readBaseDate() };

  var P3 = {
    targetUse: 'apt',
    manual: { addr: '', jibun: '', siteArea: '', useAprDay: '', heightLimit: '', roadWidth: '', projectName: '', bcr: '', far: '',
              zones: [{ key: 'z3il', area: '' }] },
    site: null,        // 조회·Mock·직접입력으로 확정한 SiteContext
    src: '',           // 'live' | 'api-mock' | 'mock' | 'manual'
    lookup: null,      // { kind:'ok'|'err'|'busy', text }
    result: null,      // Plan3Engine.evaluate() 결과
    err: '',
    alt: 'A',          // 상세를 볼 안
    dtab: 'rules'      // 'rules' | 'cards' | 'stops'
  };

  var EX = { files: [], cur: null, tab: 'rex' };   // 엑셀 통합 검토 결과(브라우저 메모리)

  /* 내장 예시 필지 5종 — lib/datahub_site.js MOCK_SITES 와 같은 값(사내 DataHub 없이 시험) */
  var MOCKS = {
    'seoul-z3-apt': { address: '서울특별시 관악구 신림동 123-4', jibun: '신림동 123-4', pnu: '1162010100101230004', sido: '서울특별시', sgg: '관악구', region: '서울', siteArea: 18000,
      zones: [{ name: '제3종일반주거지역', area: 18000 }], baseDate: '2026-12-19', targetUse: 'apt', projectName: '신림동 3종일반 공동주택 신축사업', useAprDay: '2015-06-30', landPrice: 3200000,
      buildingRegister: { mainUse: '공동주택', bldNm: null, floors: null, basements: null } },
    'seoul-general-mixed': { address: '서울특별시 동작구 대방동 345-6', jibun: '대방동 345-6', pnu: '1159010700103450006', sido: '서울특별시', sgg: '동작구', region: '서울', siteArea: 3000,
      zones: [{ name: '일반상업지역', area: 1800 }, { name: '제2종일반주거지역', area: 1200 }], baseDate: '2026-12-19', targetUse: 'mixed', projectName: '대방동 주상복합 신축사업',
      heightLimit: 90, useAprDay: '1998-04-20', landPrice: 4100000 },
    'seoul-jungong-kic': { address: '서울특별시 구로구 구로동 112-3', jibun: '구로동 112-3', pnu: '1153010100101120003', sido: '서울특별시', sgg: '구로구', region: '서울', siteArea: 10000,
      zones: [{ name: '준공업지역', area: 10000 }], baseDate: '2026-12-19', targetUse: 'kic', projectName: '구로동 지식산업센터 신축', useAprDay: '2004-09-10', landPrice: 2100000 },
    'seoul-z2-redev': { address: '서울특별시 은평구 역촌동 45-2', jibun: '역촌동 45-2', pnu: '1138010600100450002', sido: '서울특별시', sgg: '은평구', region: '서울', siteArea: 24000,
      zones: [{ name: '제2종일반주거지역', area: 24000 }], baseDate: '2026-12-19', targetUse: 'apt', projectName: '역촌동 ○○아파트 재건축 정비사업', useAprDay: '1996-12-01', landPrice: 2800000 },
    'gyeonggi-officetel': { address: '경기도 성남시 수정구 태평동 123-5', jibun: '태평동 123-5', pnu: '4113310200101230005', sido: '경기도', sgg: '성남시 수정구', region: '경기', siteArea: 2000,
      zones: [{ name: '준주거지역', area: 2000 }], baseDate: '2026-12-19', targetUse: 'officetel', projectName: '성남 태평동 오피스텔 신축', useAprDay: '2020-01-15', landPrice: 3500000 }
  };
  var MOCK_ORDER = ['seoul-z3-apt', 'seoul-general-mixed', 'seoul-jungong-kic', 'seoul-z2-redev', 'gyeonggi-officetel'];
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
    var overlays = (raw.overlays || []).slice();
    var districtUnitPlan = raw.districtUnitPlan === true || overlays.some(function (o) { return /지구단위계획|지구단위구역|특별계획구역/.test(o); });
    var stopFields = [];
    if (raw.roadWidth == null) stopFields.push({ id: 'roadWidth', field: 'roadWidth', label: '현황 도로 폭·접도 길이(지목상 도로 포함)',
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
      roadWidth: raw.roadWidth != null ? Number(raw.roadWidth) : null,
      heightLimit: raw.heightLimit != null ? Number(raw.heightLimit) : null,
      buildingRegister: raw.buildingRegister || null, projectName: raw.projectName || null,
      stopFields: stopFields, provenance: null
    };
  }

  /* ── 공용: R-LAW / R-EX 렌더 조각 ─────────────────────────────────── */
  var ST_CLS = { PASS: 'pass', FAIL: 'fail', STOP: 'stop', NA: 'na' };
  function chip(st) { var s = String(st == null ? '' : st); return '<span class="v2-b st-' + (ST_CLS[s] || 'na') + '">' + esc(s || '—') + '</span>'; }
  function chipKr(st) { var m = { '통과': 'pass', '불일치': 'fail', '확인 필요': 'stop' }; return '<span class="v2-b st-' + (m[st] || 'na') + '">' + esc(st || '—') + '</span>'; }

  function badgesHtml(rlaw) {
    if (!rlaw || !rlaw.rules) return '';
    return rlaw.rules.map(function (r) {
      var tip = r.id + ' ' + r.status + ' · ' + r.title + (r.message ? '\n' + r.message : '');
      return '<span class="v2-rb st-' + (ST_CLS[r.status] || 'na') + '" title="' + esc(tip) + '">' + esc(String(r.id).replace('R-LAW-', '')) + '</span>';
    }).join('');
  }

  function findingsHtml(r) {
    var fs = r.findings || [];
    if (!fs.length) return '';
    return '<ul class="v2-find">' + fs.map(function (f) {
      return '<li>' + chip(f.status) + ' <b>' + esc(f.title || '') + '</b> ' + esc(f.message || '') + '</li>';
    }).join('') + '</ul>';
  }
  function basisHtml(b) {
    if (!b) return '';
    var out = '';
    if (b.statutes && b.statutes.length) {
      out += '<ul class="v2-stat">' + b.statutes.map(function (s) {
        return '<li><span class="v2-kind">' + esc(s.kind || '') + '</span> ' + esc(s.name || '') + ' ' + esc(s.article || '') +
          (s.version ? ' <i>' + esc(s.version) + '</i>' : '') + (s.effective ? ' <span>시행 ' + esc(s.effective) + '</span>' : '') + '</li>';
      }).join('') + '</ul>';
    }
    if (b.tags && b.tags.length) out += '<div class="v2-tags">' + b.tags.map(function (t) { return '<span>' + esc(t) + '</span>'; }).join('') + '</div>';
    if (b.quote) out += '<p class="v2-quote">' + esc(b.quote) + '</p>';
    return out;
  }
  function stopItemHtml(s) {
    var items = (s.checkItems && s.checkItems.length) ? s.checkItems : [];
    return '<li class="v2-stop"><div class="v2-stop-h"><span class="v2-b st-stop">확인 필요 (안전 멈춤)</span> <span class="v2-stop-tag">' + esc(s.tag || '') + '</span> <span class="v2-stop-axis">' + esc(s.axisName || '') + '</span></div>' +
      '<div class="v2-stop-r"><b>' + esc(s.ruleId || '') + '</b> ' + esc(s.reason || '') + '</div>' +
      (items.length ? '<div class="v2-stop-c">확인해야 할 항목: ' + items.map(function (x, i) { return '<span>' + (i + 1) + '. ' + esc(x) + '</span>'; }).join(' ') + '</div>' : '') + '</li>';
  }
  function stopsBlock(stops, open) {
    if (!stops || !stops.length) return '<p class="v2-none">안전 멈춤(확인 필요) 항목이 없습니다.</p>';
    return '<details class="v2-stops"' + (open ? ' open' : '') + '><summary>안전 멈춤 ' + stops.length + '건 — [상태] [멈춤 축·태그] [사유] [확인해야 할 항목]</summary><ul class="v2-stoplist">' +
      stops.map(stopItemHtml).join('') + '</ul></details>';
  }
  function cardMiniHtml(c) {
    if (!c) return '';
    var link = c.link || {};
    var cps = c.checkPoints || [];
    return '<div class="v2-cardmini">' +
      '<div><h5>① 근거 법조문</h5>' + basisHtml(c.basis) + '</div>' +
      '<div><h5>② 단계 간 연계 이유</h5><p class="v2-link"><b>' + esc(link.fromStep || '') + '</b> → <b>' + esc(link.toStep || '') + '</b></p><p>' + esc(link.why || '') + '</p>' +
        (link.sharedInputs && link.sharedInputs.length ? '<p class="v2-shared">공통 입력: ' + link.sharedInputs.map(esc).join(' · ') + '</p>' : '') + '</div>' +
      '<div><h5>③ 확인 필요 포인트</h5>' + (cps.length ? '<ul class="v2-cp">' + cps.map(function (p) {
        return '<li><span class="v2-stop-tag">' + esc(p.tag || '') + '</span> ' + esc(p.what || p.reason || '') + (p.how ? ' <i>→ ' + esc(p.how) + '</i>' : '') + '</li>';
      }).join('') + '</ul>' : '<p class="v2-none">없음</p>') + '</div>' +
      '</div>' + appliedHtml(c.appliedHere);
  }
  function appliedHtml(a) {
    if (!a) return '';
    var val = vstr(a.value);
    return '<div class="v2-applied"><span class="v2-k">적용</span>' + (a.state ? chipStateKr(a.state) : '') +
      (val ? ' <b>' + esc(val) + '</b>' : '') + (a.note ? '<p>' + esc(a.note) + '</p>' : '') +
      (a.file ? '<span class="v2-meta">' + esc(a.file) + (a.sheet ? ' · ' + esc(a.sheet) : '') + (a.cells && a.cells.length ? ' · ' + esc(a.cells.join(', ')) : '') + '</span>' : '') + '</div>';
  }
  function chipStateKr(st) {
    var m = { '대상': 'pass', '비대상': 'na', '확인필요': 'stop', '확인 필요': 'stop' };
    return '<span class="v2-b st-' + (m[st] || 'na') + '">' + esc(st) + '</span>';
  }

  function ruleHtml(r) {
    var short = String(r.message || '').replace(/\s+/g, ' ');
    if (short.length > 110) short = short.slice(0, 110) + '…';
    return '<details class="v2-rule" data-rid="' + esc(r.id) + '"><summary>' + chip(r.status) + ' <code>' + esc(r.id) + '</code> <b>' + esc(r.title || '') + '</b><span class="v2-rmsg">' + esc(short) + '</span></summary>' +
      '<div class="v2-rbody">' + '<p class="v2-rfull">' + esc(r.message || '') + '</p>' + findingsHtml(r) +
      '<div class="v2-sub"><h5>근거</h5>' + basisHtml(r.basis) + '</div>' +
      (r.stops && r.stops.length ? '<div class="v2-sub"><h5>안전 멈춤</h5><ul class="v2-stoplist">' + r.stops.map(stopItemHtml).join('') + '</ul></div>' : '') +
      (r.card ? '<div class="v2-sub"><h5>학습 카드</h5>' + cardMiniHtml(r.card) + '</div>' : '') + '</div></details>';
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
html body.planmode #app{grid-template-rows:auto 38px minmax(0,1fr) auto}
html body.planmode #planModeBar{display:flex;align-items:center;gap:0;max-width:1480px;width:100%;height:38px;overflow:hidden;margin:0 auto;padding:6px max(16px,env(safe-area-inset-left,0px)) 0;box-sizing:border-box}
#planModeBar .pmb-l{font-family:var(--f-mono);font-size:9px;letter-spacing:.14em;text-transform:uppercase;color:var(--sw-mut);margin-right:12px;white-space:nowrap}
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
.v2-p3note{font-size:10.5px;color:var(--sw-mut)}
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
.v2-mock>span{font-size:10.5px;color:var(--sw-mut);align-self:center;margin-right:2px}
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
.v2-act .v2-note{font-size:10.5px;color:var(--sw-mut)}
.v2-bd{display:inline-flex;align-items:center;gap:6px;font-size:11px;color:var(--sw-mut);font-family:var(--f-mono);letter-spacing:.02em}
.v2-bd input{font-family:var(--f-mono);border:1px solid var(--sw-hair);background:#fff;padding:3px 6px;font-size:11.5px;min-height:28px}
.v2-stops{margin:12px 0 0;border:1px solid var(--sw-hair);background:#fff;padding:8px 10px}
.v2-stops>summary{cursor:pointer;font-size:11.5px;font-weight:600}
.v2-stoplist{list-style:none;margin:8px 0 0;padding:0;display:flex;flex-direction:column;gap:8px}
.v2-stop{border-left:3px solid var(--sw-acc);padding:2px 0 2px 9px}
.v2-stop-h{display:flex;flex-wrap:wrap;gap:6px;align-items:center;font-size:11px}
.v2-stop-tag{font-family:var(--f-mono);font-size:10px;border:1px solid var(--sw-hair);padding:0 5px;color:var(--sw-ink);white-space:nowrap}
.v2-stop-axis{color:var(--sw-mut);font-size:10.5px}
.v2-stop-r{font-size:11.5px;margin-top:2px}
.v2-stop-c{font-size:11px;color:var(--sw-mut);margin-top:1px}
.v2-stop-c span{margin-right:8px}
.v2-sumline{display:flex;flex-wrap:wrap;gap:6px;align-items:stretch;margin:0 0 10px}
.v2-stat{border:1px solid var(--sw-hair);background:#fff;padding:4px 9px;font-size:10.5px;color:var(--sw-mut);display:flex;align-items:baseline;gap:5px}
.v2-stat b{font-family:var(--f-mono);font-size:14px;color:var(--sw-ink);font-weight:600}
.v2-stat.st-fail b{color:var(--warn)} .v2-stat.st-stop b{color:var(--sw-acc-text,#C23C16)}
.v2-stat.st-pass{border-color:var(--sw-ink)}
.v2-meta{font-family:var(--f-mono);font-size:10px;color:var(--sw-mut);align-self:center;margin-left:4px}
.v2-altgrid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
@media(max-width:980px){.v2-altgrid{grid-template-columns:1fr}}
.v2-alt{border:1px solid var(--sw-ink);background:#fff;display:flex;flex-direction:column;min-width:0}
.v2-alt.on{box-shadow:inset 0 0 0 2px var(--sw-ink)}
.v2-alt header{display:flex;align-items:baseline;gap:8px;padding:9px 12px 0}
.v2-altk{font-family:var(--f-mono);font-size:10px;letter-spacing:.08em;background:var(--sw-ink);color:var(--rv-paper);padding:1px 7px}
.v2-alt h3{margin:0;font-size:13.5px;font-weight:700;letter-spacing:-.02em}
.v2-conc{margin:6px 12px 0;font-size:11px;color:var(--sw-mut);line-height:1.5;min-height:49px}
.v2-kpis{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:1px;background:var(--sw-hair2);border-top:1px solid var(--sw-hair2);border-bottom:1px solid var(--sw-hair2);margin:8px 0 0}
.v2-kpis div{background:#fff;padding:6px 8px 5px;min-width:0}
.v2-kpis dt{font-family:var(--f-mono);font-size:8.5px;letter-spacing:.06em;color:var(--sw-mut);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.v2-kpis dd{margin:1px 0 0;font-family:var(--f-mono);font-size:13px;font-weight:600;letter-spacing:-.02em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.v2-kpis dd u{text-decoration:none;font-size:9px;color:var(--sw-mut);font-weight:400;margin-left:2px}
.v2-badges{display:flex;flex-wrap:wrap;gap:3px;padding:8px 12px 0}
.v2-rb{font-family:var(--f-mono);font-size:9px;width:22px;height:20px;display:inline-flex;align-items:center;justify-content:center;border:1px solid transparent;cursor:default}
.v2-altsum{padding:5px 12px 0;font-family:var(--f-mono);font-size:9.5px;color:var(--sw-mut)}
.v2-altfoot{margin-top:auto;padding:10px 12px 12px;display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.v2-altfoot .btn.pri{background:var(--sw-ink);border-color:var(--sw-ink);color:var(--rv-paper);font-weight:600}
.v2-b{font-family:var(--f-mono);font-size:9px;letter-spacing:.04em;padding:1px 5px;border:1px solid transparent;white-space:nowrap;display:inline-block;line-height:1.5}
.v2-b.st-pass{background:var(--sw-ink);color:var(--rv-paper)}
.v2-b.st-fail{background:var(--warn);color:#fff}
.v2-b.st-stop{background:#FBEDE7;color:var(--warn);border-color:var(--warn)}
.v2-b.st-na{background:transparent;color:var(--sw-mut);border-color:var(--sw-hair);border-style:dashed}
.v2-rb.st-pass{background:var(--sw-ink);color:var(--rv-paper)}
.v2-rb.st-fail{background:var(--warn);color:#fff}
.v2-rb.st-stop{background:#FBEDE7;color:var(--warn);border-color:var(--warn)}
.v2-rb.st-na{color:var(--sw-mut);border-color:var(--sw-hair);border-style:dashed}
.v2-legend{display:flex;gap:10px;align-items:center;flex-wrap:wrap;font-size:10.5px;color:var(--sw-mut);margin:0 0 8px}
.v2-legend .v2-b{margin-right:3px}
.v2-tblwrap{overflow-x:auto}
table.v2-cmp{border-collapse:collapse;width:100%;font-size:11.5px}
table.v2-cmp th,table.v2-cmp td{border-bottom:1px solid var(--sw-hair2);padding:5px 8px;text-align:left;vertical-align:top;white-space:nowrap}
table.v2-cmp th{font-family:var(--f-mono);font-size:9.5px;letter-spacing:.05em;color:var(--sw-mut);border-bottom:1px solid var(--sw-ink);font-weight:500}
table.v2-cmp td.n{font-family:var(--f-mono);text-align:right}
table.v2-cmp td.w{white-space:normal;min-width:130px}
table.v2-cmp tr.grp td{border-top:1px solid var(--sw-hair);font-family:var(--f-mono);font-size:9px;letter-spacing:.08em;color:var(--sw-mut);padding-top:9px}
table.v2-cmp tr.key td{background:#fff}
table.v2-cmp td.k{font-weight:600}
table.v2-cmp td.note{color:var(--sw-mut);font-size:10.5px;white-space:normal;max-width:220px}
.v2-tabs{display:flex;flex-wrap:wrap;gap:0;border-bottom:1px solid var(--sw-ink);margin:0 0 10px}
.v2-tabs button{appearance:none;border:0;background:transparent;padding:6px 14px;font-size:11.5px;color:var(--sw-mut);cursor:pointer;position:relative;font-weight:500}
.v2-tabs button[aria-selected="true"]{color:var(--sw-ink);font-weight:700}
.v2-tabs button[aria-selected="true"]::after{content:"";position:absolute;left:0;right:0;bottom:-1px;height:2px;background:var(--sw-acc)}
.v2-tabs button:hover{color:var(--sw-ink)}
.v2-tabs .v2-tabsp{flex:1}
.v2-dhead{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:8px}
.v2-dhead h2{margin:0;font-size:13px;display:flex;align-items:center;gap:8px}
.v2-dhead .v2-altbtn{appearance:none;border:1px solid var(--sw-hair);background:#fff;font-family:var(--f-mono);font-size:10.5px;padding:3px 10px;cursor:pointer}
.v2-dhead .v2-altbtn[aria-pressed="true"]{background:var(--sw-ink);color:var(--rv-paper);border-color:var(--sw-ink)}
.v2-rules{display:flex;flex-direction:column;gap:0}
details.v2-rule{border-bottom:1px solid var(--sw-hair2)}
details.v2-rule>summary{display:flex;align-items:center;gap:7px;padding:6px 2px;cursor:pointer;font-size:11.5px;list-style:none}
details.v2-rule>summary::-webkit-details-marker{display:none}
details.v2-rule>summary::before{content:"▸";font-size:9px;color:var(--sw-mut);width:9px;flex:none}
details.v2-rule[open]>summary::before{content:"▾"}
details.v2-rule summary code{font-family:var(--f-mono);font-size:10px;color:var(--sw-mut)}
details.v2-rule summary b{font-weight:600;white-space:nowrap}
.v2-rmsg{color:var(--sw-mut);font-size:10.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;flex:1}
.v2-rbody{padding:2px 2px 12px 18px;font-size:11.5px}
.v2-rfull{margin:0 0 6px;color:var(--sw-ink);white-space:pre-wrap}
.v2-find{margin:0 0 8px;padding:0;list-style:none;display:flex;flex-direction:column;gap:3px}
.v2-sub{margin-top:8px}
.v2-sub h5,.v2-cardmini h5{margin:0 0 4px;font-family:var(--f-mono);font-size:9.5px;letter-spacing:.08em;color:var(--sw-mut);font-weight:500}
.v2-stat{list-style:none}
ul.v2-stat{margin:0 0 4px;padding:0;display:flex;flex-direction:column;gap:2px;font-size:11px}
.v2-kind{font-family:var(--f-mono);font-size:9px;border:1px solid var(--sw-hair);padding:0 4px;color:var(--sw-mut)}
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
.v2-shared{color:var(--sw-mut);font-size:10.5px}
ul.v2-cp{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:4px;font-size:11px}
ul.v2-cp i{font-style:normal;color:var(--sw-mut)}
.v2-applied{padding:8px 12px;border:1px solid var(--sw-hair);border-top:0;background:#fff;font-size:11px}
.v2-applied .v2-k{font-family:var(--f-mono);font-size:9px;letter-spacing:.08em;color:var(--sw-mut);margin-right:6px}
.v2-applied p{margin:4px 0 0;color:var(--sw-mut);font-size:10.5px}
.v2-cardx{border-bottom:1px solid var(--sw-hair2)}
.v2-cardx>summary{display:flex;align-items:center;gap:7px;padding:6px 2px;cursor:pointer;font-size:11.5px;list-style:none}
.v2-cardx>summary::-webkit-details-marker{display:none}
.v2-cardx>summary::before{content:"▸";font-size:9px;color:var(--sw-mut);width:9px}
.v2-cardx[open]>summary::before{content:"▾"}
.v2-cardx summary code{font-family:var(--f-mono);font-size:10px;color:var(--sw-mut)}
.v2-cid{margin-left:auto;font-family:var(--f-mono);font-size:9px;color:var(--sw-mut)}
.v2-cards>div, .v2-cardx>div{border:1px solid var(--sw-hair);border-top:0}
.v2-err{color:var(--warn);font-size:12px}
.v2-none{color:var(--sw-mut);font-size:11px;margin:4px 0}
.v2-kv{display:flex;gap:6px 10px;flex-wrap:wrap;font-size:11px;color:var(--sw-mut);margin:4px 0}
.v2-kv b{color:var(--sw-ink);font-family:var(--f-mono);font-weight:500}
ul.v2-cells{margin:4px 0 0;padding-left:16px;font-size:10.5px;color:var(--sw-mut)}
.v2-sheets{display:flex;flex-wrap:wrap;gap:4px;margin:0 0 8px}
.v2-sheet{font-size:10px;border:1px solid var(--sw-hair);padding:1px 6px;color:var(--sw-mut)}
.v2-sheet.on{border-color:var(--sw-ink);color:var(--sw-ink);font-weight:600}
.v2-sheet i{font-style:normal;color:var(--sw-mut);font-weight:400}
.v2-errbox{margin:0 0 8px;font-size:11px;border:1px solid var(--warn);background:#FBEDE7;padding:6px 9px}
.v2-errbox summary{cursor:pointer;font-weight:600;color:var(--warn)}
.v2-errbox ul{margin:4px 0 0;padding-left:16px}
.v2-p3note4{margin:0 0 8px;padding:7px 12px;border:1px solid var(--sw-ink);background:#fff;font-size:11.5px;color:var(--sw-ink)}
.v2-p3note4 .v2-k{font-family:var(--f-mono);font-size:9px;letter-spacing:.08em;color:var(--sw-mut);margin-right:6px}
/* ── 2단계 통합 검토 블록 ── */
#engReview{margin:6px 0 10px;border:1px solid var(--sw-ink);background:var(--rv-paper);padding:12px 14px 10px}
.v2-erh{display:flex;flex-wrap:wrap;align-items:flex-end;gap:8px 14px;border-bottom:1px solid var(--sw-ink);padding-bottom:8px;margin-bottom:8px}
.v2-erh h3{margin:2px 0 0;font-size:15px;font-weight:700;letter-spacing:-.02em}
.v2-erh h3 small{font-weight:400;color:var(--sw-mut);font-size:10px;font-family:var(--f-mono);margin-left:6px}
.v2-ertools{margin-left:auto;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.v2-ertools .btn.pri{background:var(--sw-ink);border-color:var(--sw-ink);color:var(--rv-paper);font-weight:600}
.v2-erfiles{display:flex;flex-wrap:wrap;gap:4px;margin:0 0 8px}
.v2-erfiles button{appearance:none;border:1px solid var(--sw-hair);background:#fff;padding:3px 9px;font-size:11px;cursor:pointer;color:var(--sw-ink)}
.v2-erfiles button[aria-selected="true"]{border-color:var(--sw-ink);background:var(--sw-ink);color:var(--rv-paper);font-weight:600}
.v2-erbody{max-height:none}
.v2-loading{padding:10px 0;font-size:12px;color:var(--sw-mut)}
.v2-er{font-size:12px}
`;

  function injectCss() {
    if (document.getElementById('v2css')) return;
    var st = document.createElement('style'); st.id = 'v2css'; st.textContent = CSS; document.head.appendChild(st);
  }

  /* ── ① 새 땅 기획 3안 ────────────────────────────────────────────── */
  function zoneOptions(selected) {
    var keys = Object.keys(RLAW.ZONES || {});
    var html = keys.map(function (k) { return '<option value="' + esc(k) + '"' + (k === selected ? ' selected' : '') + '>' + esc(RLAW.ZONES[k].label) + '</option>'; }).join('');
    if (selected && !(RLAW.ZONES || {})[selected]) html += '<option value="' + esc(selected) + '" selected>' + esc(zoneLabel(selected)) + '</option>';
    return html;
  }

  function plan3Head() {
    return '<div><div class="v2-kick"><span class="dot"></span>STEP 01 · 새 땅 기획 3안 · DataHub 지번 조회 → A/B/C 대안 → R-LAW 16규칙</div>' +
      '<h1>새 땅 기획 3안</h1>' +
      '<p class="v2-lead">지번·주소로 필지를 불러오거나 대지·용도지역을 직접 넣으면 <b>A안(법정 최대 사업성)</b> · <b>B안(심의·공사비 문턱 최적화)</b> · <b>C안(타입·용도 균형)</b> 3안을 만들어 각 안의 R-LAW 16규칙 판정·안전 멈춤·학습 카드를 붙입니다.</p>' +
      '<div class="v2-p3bar"><label class="v2-bd">기준일 <input type="date" id="p3Base" value="' + esc(V2.baseDate) + '"></label>' +
      '<span class="v2-p3note">기준일은 R-LAW·Plan3 판정의 기준일 분기(한시 용적률 완화·일조 개정 등)와 지번 조회에 함께 쓰입니다. 기본 2026-12-19 · 바꾸면 이 브라우저에 기억됩니다.</span></div></div>';
  }

  function mockButtonsHtml() {
    return '<div class="v2-mock"><span>내장 예시 필지 (Mock 5)</span>' + MOCK_ORDER.map(function (k) {
      var m = MOCKS[k];
      var on = P3.src === 'mock' && P3.site && P3.site.address === m.address;
      var zone = (m.zones || []).map(function (z) { return z.name; }).join('+');
      return '<button type="button" data-mock="' + k + '"' + (on ? ' class="on"' : '') + '><b>' + esc((m.targetUse === 'apt' ? '공동주택' : m.targetUse === 'mixed' ? '주상복합' : m.targetUse === 'officetel' ? '오피스텔' : m.targetUse === 'kic' ? '지식산업센터' : '근린생활') + ' · ' + esc(m.jibun || m.address)) + '</b>' +
        '<i>' + esc(zone) + ' · ' + nf(m.siteArea, 0) + '㎡ · ' + esc(m.region) + '</i></button>';
    }).join('') + '</div>';
  }

  function stopListHtml(site) {
    var sf = (site && site.stopFields) || [];
    if (!sf.length) return '<p class="v2-none">확인 필요(STOP) 항목이 없습니다.</p>';
    return '<ul class="v2-stoplist">' + sf.map(function (s) {
      return '<li class="v2-stop"><div class="v2-stop-h"><span class="v2-b st-stop">확인 필요</span><span class="v2-stop-tag">' + esc(s.tag || '') + '</span><span class="v2-stop-axis">' + esc(s.axisName || ('축 ' + s.axis)) + '</span></div>' +
        '<div class="v2-stop-r"><b>' + esc(s.label || s.field || '') + '</b> — ' + esc(s.reason || '') + '</div></li>';
    }).join('') + '</ul>';
  }

  function plan3InputCard() {
    var m = P3.manual;
    var zones = m.zones.map(function (z, i) {
      return '<div class="v2-zrow"><select data-zopt="' + i + '" aria-label="용도지역 ' + (i + 1) + '">' + zoneOptions(z.key) + '</select>' +
        '<input type="text" inputmode="decimal" data-zarea="' + i + '" value="' + esc(z.area) + '" placeholder="편입면적 ㎡" aria-label="용도지역 편입면적">' +
        (m.zones.length > 1 ? '<button type="button" class="v2-x" data-delzone="' + i + '" aria-label="용도지역 삭제">✕</button>' : '') + '</div>';
    }).join('');
    var site = P3.site;
    return '<section class="v2-card"><h2><span class="num">01</span>땅 정보<span class="v2-h2s">지번 조회 · 예시 필지 · 직접 입력</span></h2>' +
      '<div class="v2-row">' +
        '<label class="v2-f grow2"><span>주소 · 지번</span><input type="text" id="p3Addr" value="' + esc(m.addr) + '" placeholder="예: 서울특별시 관악구 신림동 123-4"></label>' +
        '<label class="v2-f" style="flex:0 1 150px"><span>목표 용도</span><select id="p3Use">' + USE_OPTS.map(function (u) { return '<option value="' + u[0] + '"' + (P3.targetUse === u[0] ? ' selected' : '') + '>' + u[1] + '</option>'; }).join('') + '</select></label>' +
        '<button type="button" class="btn pri" id="p3Lookup">지번 조회</button>' +
      '</div>' +
      (P3.lookup ? '<p class="v2-msg ' + esc(P3.lookup.kind || '') + '" id="p3LookupMsg">' + esc(P3.lookup.text || '') + '</p>' : '<p class="v2-msg" id="p3LookupMsg">DataHub가 설정되지 않은 PC에서는 지번 조회가 안 되므로, 아래 <b>내장 예시 필지</b>를 고르거나 직접 입력하세요.</p>') +
      mockButtonsHtml() +
      '<div class="v2-man"><details open><summary>직접 입력 — 대지 · 용도지역 · 규모 조건</summary>' +
        '<div class="v2-row">' +
          '<label class="v2-f"><span>지번</span><input type="text" data-m="jibun" value="' + esc(m.jibun) + '" placeholder="신림동 123-4"></label>' +
          '<label class="v2-f"><span>대지면적 (㎡)</span><input type="text" inputmode="decimal" data-m="siteArea" value="' + esc(m.siteArea) + '" placeholder="18000"></label>' +
          '<label class="v2-f"><span>사용승인일 (노후도)</span><input type="date" data-m="useAprDay" value="' + esc(m.useAprDay) + '"></label>' +
          '<label class="v2-f"><span>가로구역 최고높이 (m)</span><input type="text" inputmode="decimal" data-m="heightLimit" value="' + esc(m.heightLimit) + '" placeholder="미확인이면 비움"></label>' +
          '<label class="v2-f"><span>현황 도로 폭 (m)</span><input type="text" inputmode="decimal" data-m="roadWidth" value="' + esc(m.roadWidth) + '" placeholder="미확인이면 비움"></label>' +
        '</div>' +
        '<div class="v2-row" style="margin-top:8px">' +
          '<label class="v2-f"><span>사업명</span><input type="text" data-m="projectName" value="' + esc(m.projectName) + '" placeholder="신림동 공동주택 신축사업"></label>' +
          '<label class="v2-f"><span>고시 건폐율 상한 (%, 선택)</span><input type="text" inputmode="decimal" data-m="bcr" value="' + esc(m.bcr) + '" placeholder="미입력 시 법정 상한"></label>' +
          '<label class="v2-f"><span>고시 용적률 상한 (%, 선택)</span><input type="text" inputmode="decimal" data-m="far" value="' + esc(m.far) + '" placeholder="미입력 시 법정 상한"></label>' +
        '</div>' +
        '<div style="margin-top:8px"><div class="v2-f" style="display:block"><span>용도지역 (복수면 편입면적 — 330㎡ 이하면 면적 가중평균)</span></div>' + zones +
        '<div style="margin-top:6px"><button type="button" class="btn sm" id="p3AddZone">+ 용도지역 추가</button></div></div>' +
      '</details></div>' +
      (site ? '<div class="v2-stops" id="p3Stops"><div style="font-size:11.5px;font-weight:700;margin-bottom:2px">확인 필요(STOP) 항목 — ' + ((site.stopFields || []).length) + '건</div>' + stopListHtml(site) + '</div>' : '') +
      '<div class="v2-act"><button type="button" class="btn pri" id="p3Run">A/B/C 3안 생성 →</button>' +
        '<span class="v2-note">기준일 ' + esc(V2.baseDate) + ' 기준으로 Plan3Engine · RLawEngine 판정을 실행합니다. 예시 필지를 누르면 바로 생성됩니다.</span></div>' +
    '</section>';
  }

  function altCardHtml(key, r) {
    var a = r.alternatives[key], p = a.plan, dg = a.rlawDigest || (a.rlaw ? a.rlaw.summary : null);
    var sum = dg && dg.summary ? dg.summary : (a.rlaw ? a.rlaw.summary : {});
    var nStops = dg && dg.stops != null ? dg.stops : (a.rlaw && a.rlaw.stops ? a.rlaw.stops.length : 0);
    var unitWord = p.unitWord || p.unitsKind || '';
    return '<article class="v2-alt" data-alt="' + key + '">' +
      '<header><span class="v2-altk">' + key + '</span><h3>' + esc(String(a.name || '').replace(/^[ABC]안\s*·\s*/, '')) + '</h3></header>' +
      '<p class="v2-conc">' + esc(a.concept || '') + '</p>' +
      '<dl class="v2-kpis">' +
        '<div><dt>연면적 합계</dt><dd>' + nf(p.gfa, 0) + '<u>㎡</u></dd></div>' +
        '<div><dt>용적률</dt><dd>' + pctf(p.far) + '</dd></div>' +
        '<div><dt>건폐율</dt><dd>' + pctf(p.bcr) + '</dd></div>' +
        '<div><dt>규모</dt><dd>지상 ' + esc(p.floors) + ' / 지하 ' + esc(p.basements) + '</dd></div>' +
        '<div><dt>세대·호실</dt><dd>' + nf(p.units, 0) + '<u>' + esc(unitWord) + '</u></dd></div>' +
        '<div><dt>주차 계획/법정</dt><dd>' + nf(p.park && p.park.plan, 0) + ' / ' + nf(p.park && p.park.law, 0) + '</dd></div>' +
      '</dl>' +
      '<div class="v2-badges" aria-label="R-LAW 판정 배지">' + badgesHtml(a.rlaw) + '</div>' +
      '<div class="v2-altsum">PASS ' + (sum.pass || 0) + ' · FAIL ' + (sum.fail || 0) + ' · STOP ' + (sum.stop || 0) + ' · NA ' + (sum.na || 0) + ' · 안전 멈춤 ' + nStops + ' · 심의·영향 ' + esc(a.thresholds ? a.thresholds.reviewHitCount : '—') + '건</div>' +
      '<div class="v2-altfoot"><button type="button" class="btn pri sm" data-applyalt="' + key + '">이 안으로 개요 채우기 →</button><button type="button" class="btn sm" data-detalt="' + key + '">판정 상세</button></div>' +
    '</article>';
  }

  function cmpCell(row, v) {
    if (v == null || v === '') return '—';
    if (typeof v === 'number') {
      var u = row.unit || '';
      return nf(v, Math.abs(v) < 10 && u === '' ? 2 : (Number.isInteger(v) ? 0 : 2)) + (u ? (u === '%' || u === '㎡' ? u : ' ' + u) : '');
    }
    var s = String(v);
    return esc(s.length > 90 ? s.slice(0, 90) + '…' : s);
  }
  function cmpTableHtml(r) {
    var rows = (r.comparison && r.comparison.rows) || [];
    var lastGroup = '';
    var body = rows.map(function (row) {
      var g = '';
      if (row.group !== lastGroup) { lastGroup = row.group; g = '<tr class="grp"><td colspan="5">' + esc(row.group) + '</td></tr>'; }
      var isTxt = typeof row.A === 'string' || typeof row.B === 'string' || typeof row.C === 'string';
      var cls = isTxt ? 'n w' : 'n';
      return g + '<tr class="key"><td class="k">' + esc(row.label) + '</td>' +
        '<td class="' + cls + '">' + cmpCell(row, row.A) + '</td><td class="' + cls + '">' + cmpCell(row, row.B) + '</td><td class="' + cls + '">' + cmpCell(row, row.C) + '</td>' +
        '<td class="note">' + esc(row.note || '') + '</td></tr>';
    }).join('');
    return '<div class="v2-tblwrap"><table class="v2-cmp"><colgroup><col style="width:19%"><col style="width:19%"><col style="width:19%"><col style="width:19%"><col style="width:24%"></colgroup><thead><tr><th>항목</th><th style="text-align:right">' + esc((r.comparison.columns[0] || {}).name || 'A안') + '</th><th style="text-align:right">' + esc((r.comparison.columns[1] || {}).name || 'B안') + '</th><th style="text-align:right">' + esc((r.comparison.columns[2] || {}).name || 'C안') + '</th><th>비고</th></tr></thead><tbody>' + body + '</tbody></table></div>';
  }

  function detailHtml(r) {
    var a = r.alternatives[P3.alt] || r.alternatives.A;
    var l = a.rlaw;
    var tabs = [['rules', 'R-LAW 규칙 16'], ['cards', '학습 카드 ' + ((l && l.cards) || []).length], ['stops', '안전 멈춤 ' + ((l && l.stops) || []).length]];
    var body = '';
    if (P3.dtab === 'cards') body = cardsHtml(l);
    else if (P3.dtab === 'stops') body = (l && l.stops && l.stops.length) ? '<ul class="v2-stoplist">' + l.stops.map(stopItemHtml).join('') + '</ul>' : '<p class="v2-none">안전 멈춤(확인 필요) 항목이 없습니다.</p>';
    else body = rlawBlock(l);
    return '<section class="v2-card" id="p3Detail"><div class="v2-dhead"><h2><span class="num">03</span>R-LAW 판정 상세 · 학습 카드</h2>' +
      '<span class="v2-legend"><span><span class="v2-b st-pass">PASS</span> 통과</span><span><span class="v2-b st-fail">FAIL</span> 위반</span><span><span class="v2-b st-stop">STOP</span> 확인 필요(안전 멈춤)</span><span><span class="v2-b st-na">NA</span> 비대상</span></span>' +
      '<span style="flex:1"></span>' +
      ['A', 'B', 'C'].map(function (k) { return '<button type="button" class="v2-altbtn" data-dalt="' + k + '" aria-pressed="' + (P3.alt === k) + '">' + k + '안</button>'; }).join('') + '</div>' +
      '<div class="v2-tabs">' + tabs.map(function (t) { return '<button type="button" data-dtab="' + t[0] + '" aria-selected="' + (P3.dtab === t[0]) + '">' + esc(t[1]) + '</button>'; }).join('') + '</div>' +
      '<div class="v2-dbody" data-altview="' + P3.alt + '">' + body + '</div></section>';
  }

  function plan3ResultHtml() {
    var out = '';
    if (P3.err) out += '<div class="v2-card" id="p3Out"><p class="v2-err">' + esc(P3.err) + '</p></div>';
    if (!P3.result) return out || '<div id="p3Out"></div>';
    var r = P3.result, caps = r.caps || {};
    var capBits = ['용도지역 ' + esc(caps.rlawZoneText || r.site.zoneText || '—'),
      '대지 ' + nf(r.site.siteArea, 0) + '㎡',
      '상한 건폐율 ' + pctf(caps.bcr) + ' · 용적률 ' + pctf(caps.far) + (caps.reliefApplied ? ' (한시완화' + (caps.reliefDate ? ' ~' + esc(caps.reliefDate) : '') + ')' : ''),
      '모드 ' + esc(caps.mode || '—')].join(' · ');
    out += '<div id="p3Out">' +
      '<section class="v2-card" id="p3Summary"><h2><span class="num">02</span>3안 비교<span class="v2-h2s">' + esc(P3.src === 'mock' ? '내장 예시 필지(Mock)' : P3.src === 'live' ? 'DataHub 지번 조회' : P3.src === 'api-mock' ? 'DataHub Mock 모드' : '직접 입력') + ' · 기준일 ' + esc(V2.baseDate) + '</span></h2>' +
      '<div class="v2-sumline" style="margin-bottom:6px"><span class="v2-stat"><b>' + esc(P3.src === 'mock' || P3.src === 'api-mock' ? 'Mock' : P3.src === 'live' ? 'Live' : '입력') + '</b> ' + esc(r.site.address || r.site.jibun || '') + '</span>' +
      '<span class="v2-meta">' + capBits + '</span></div>' +
      (caps.provisional ? '<p class="v2-msg err">비서울(또는 지역 미상) — 서울 조례 기준을 쓸 수 없어 국토계획법 범위의 상한으로 <b>잠정 계산</b>했습니다. 관할 지자체 조례 확인이 필요합니다.</p>' : '') +
      (caps.notes && caps.notes.length ? '<p class="v2-msg">' + caps.notes.map(esc).join(' · ') + '</p>' : '') +
      (r.notes && r.notes.length ? '<p class="v2-msg">' + r.notes.map(esc).join(' · ') + '</p>' : '') +
      '<div class="v2-altgrid">' + ['A', 'B', 'C'].map(function (k) { return altCardHtml(k, r); }).join('') + '</div>' +
      '<div class="v2-legend" style="margin-top:10px">R-LAW 배지 순서: ' + (r.alternatives.A.rlaw.rules || []).map(function (x) { return esc(String(x.id).replace('R-LAW-', '')); }).join(' · ') + ' <span style="margin-left:6px">(칸에 마우스를 올리면 규칙명·결과)</span></div>' +
      '<details class="v2-snap" open><summary>3안 비교표 (전체 항목)</summary>' + cmpTableHtml(r) + '</details>' +
      '</section>' + detailHtml(r) + '</div>';
    return out;
  }

  function renderPlan3() {
    var root = document.getElementById('plan3Root'); if (!root) return;
    root.innerHTML = '<div class="v2-p3">' + plan3Head() + plan3InputCard() + plan3ResultHtml() + '</div>';
  }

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
    m.heightLimit = site.heightLimit != null ? String(site.heightLimit) : '';
    m.roadWidth = site.roadWidth != null ? String(site.roadWidth) : '';
    m.useAprDay = site.useAprDay || '';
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
      address: (m.addr || '').trim() || null, jibun: (m.jibun || '').trim() || null, pnu: null, sido: null, sgg: null, region: null,
      siteArea: area, zones: zs, overlays: [], districtUnitPlan: false, baseDate: V2.baseDate, targetUse: P3.targetUse,
      useAprDay: m.useAprDay || null, heightLimit: numv(m.heightLimit), roadWidth: numv(m.roadWidth),
      projectName: (m.projectName || '').trim() || null,
      caps: (bcr != null || far != null) ? { bcr: bcr, far: far, source: '직접 입력 고시 상한' } : null
    };
    return { site: normalizeClientSite(raw, P3.targetUse) };
  }

  function runPlan3() {
    var site = P3.site;
    if (!site) { P3.result = null; P3.err = '먼저 지번 조회 · 예시 필지 선택 또는 직접 입력으로 대지를 확정하세요.'; return false; }
    try {
      var r = P3E.evaluate(site, { baseDate: V2.baseDate });
      if (!r || !r.ok) { P3.result = null; P3.err = (r && r.error) || '3안을 만들지 못했습니다.'; return false; }
      P3.result = r; P3.err = ''; P3.alt = P3.alt || 'A'; P3.dtab = P3.dtab || 'rules';
      return true;
    } catch (e) { P3.result = null; P3.err = '3안 계산 오류: ' + (e && e.message ? e.message : e); return false; }
  }

  function pickMock(key) {
    var m = MOCKS[key]; if (!m) return;
    var raw = JSON.parse(JSON.stringify(m)); raw.baseDate = V2.baseDate;
    var site = normalizeClientSite(raw, m.targetUse || P3.targetUse);
    P3.targetUse = site.targetUse || P3.targetUse;
    fillManualFromSite(site);
    P3.site = site; P3.src = 'mock';
    P3.lookup = { kind: 'ok', text: '내장 예시 필지(' + key + ') — 사내 DataHub 실조회가 아닌 Mock 데이터입니다.' };
    runPlan3(); renderPlan3();
    setTimeout(function () { var el = document.getElementById('p3Out'); if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 40);
  }

  function doLookup() {
    var q = (P3.manual.addr || '').trim();
    if (!q) { P3.lookup = { kind: 'err', text: '주소·지번을 입력하세요 (예: 서울특별시 관악구 신림동 123-4).' }; renderPlan3(); return; }
    if (location.protocol === 'file:') { P3.lookup = { kind: 'err', text: '파일로 열어서는 지번 조회 API(/api/site/lookup)를 쓸 수 없습니다 — 아래 내장 예시 필지(Mock 5종)를 고르거나 직접 입력해 3안을 만드세요.' }; renderPlan3(); return; }
    P3.lookup = { kind: '', text: '지번 조회 중… (/api/site/lookup)' }; renderPlan3();
    var url = '/api/site/lookup?address=' + encodeURIComponent(q) + '&targetUse=' + encodeURIComponent(P3.targetUse) + '&baseDate=' + encodeURIComponent(V2.baseDate);
    fetch(url, { headers: { 'Accept': 'application/json' } })
      .then(function (res) { return res.json().then(function (j) { return { status: res.status, ok: res.ok, j: j || {} }; }); })
      .then(function (x) {
        if (x.ok && x.j.ok && x.j.site) {
          var s = x.j.site; s.baseDate = V2.baseDate;
          P3.site = s; P3.src = x.j.mode === 'mock' ? 'api-mock' : 'live';
          fillManualFromSite(s);
          var w = (x.j.warnings || []).join(' ');
          P3.lookup = { kind: 'ok', text: (x.j.mode === 'mock' ? '[mock] ' : '[DataHub] ') + (w || '조회 완료') };
          runPlan3(); renderPlan3();
        } else {
          var msg = (x.j && (x.j.message || x.j.error)) || ('조회 실패 (' + x.status + ')');
          P3.lookup = { kind: 'err', text: msg + ' — 아래 내장 예시 필지(Mock 5종)를 고르거나 직접 입력해 3안을 만드세요.' };
          renderPlan3();
        }
      })
      .catch(function () {
        P3.lookup = { kind: 'err', text: '서버 연결 없음(또는 DataHub 미설정) — 아래 내장 예시 필지(Mock 5종)를 고르거나 직접 입력해 3안을 만드세요.' };
        renderPlan3();
      });
  }

  function runFromManual() {
    var b = buildManualSite();
    if (b.error) { P3.err = b.error; P3.result = null; P3.lookup = { kind: 'err', text: b.error }; renderPlan3(); toast2(b.error); return; }
    P3.site = b.site; P3.src = 'manual';
    P3.lookup = { kind: 'ok', text: '직접 입력한 땅 정보로 3안을 만들었습니다(기준일 ' + V2.baseDate + ').' };
    runPlan3(); renderPlan3();
    setTimeout(function () { var el = document.getElementById('p3Out'); if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 40);
  }

  function appUse(u) {
    if (u === 'apt' || u === 'mixed' || u === 'officetel' || u === 'retail' || u === 'hotel' || u === 'culture' || u === 'etc') return u;
    if (u === 'kic') return 'etc';
    if (u === 'neighborhood') return 'retail';
    return 'etc';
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
    inp.amen = oi.amen || ''; inp.mech = oi.mech || ''; inp.landPlan = sv(oi.landPlan); inp.pubPlan = sv(oi.pubPlan);
    inp.heightLaw = sv(oi.heightLaw); inp.road = oi.road || ''; inp.memo = oi.memo || '';
    inp.bcrLim = sv(oi.bcrLim); inp.flags = inp.flags || {};
    inp.src = {};
    ['name', 'addr', 'site', 'bld', 'gfaUp', 'gfaDown', 'gfa', 'farArea', 'floors', 'basements', 'height', 'hh', 'bcrLim', 'farLim', 'bcrPlan', 'farPlan',
     'parkPlan', 'parkLaw', 'parkDetail', 'parkArea', 'amen', 'mech', 'landPlan', 'pubPlan', 'heightLaw', 'road', 'memo'].forEach(function (k) { inp.src[k] = '기획 3안 ' + key + '안'; });
    if (oi.site) inp.parcels = [{ id: (typeof uid === 'function' ? uid() : ('p3' + Date.now())), name: '획지1', zone: inp.zone, area: String(oi.site), far: '', bcr: '', resRatio: '', path: '' }];
    // 타입(분양) — 데이터 입력 > 타입·비주거에 보이도록 dtypes 로 넣는다
    var seen = {};
    var types = (ov.types || []).map(function (t, i) {
      var base = String(t.excl).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '') + 'A';
      seen[base] = (seen[base] || 0) + 1;
      var nm = seen[base] > 1 ? base + seen[base] : base;
      return { id: 'p3-' + key + '-' + i, name: nm, ex: t.excl, count: t.count, supply: t.supply, contract: t.contract, ratioPct: t.ratioPct };
    });
    p.web4 = { dtypes: types, ddongs: [], rent: {}, review: {}, nonres: [], custom: [], add: [] };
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
    toast2(key + '안 개요를 4단계 개요·내보내기에 채웠습니다 — 「📥 엑셀(.xlsx)」로 내보낼 수 있습니다 (동별·층별 층 배분은 기획값에 없어 비어 있음)');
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
        ' — alt.overview 값을 4단계 사업 조건·설계 개요에 채웠습니다. 동별·층별(타입별 층 배분·용도별 면적표)은 기획값에 없는 항목이라 비어 있습니다(2단계 추가 입력 > 동별·층별에서 입력).';
    } else { note.hidden = true; note.innerHTML = ''; }
  }

  /* ── ② 계획단계 엑셀 통합 검토 ───────────────────────────────────── */
  function runExcelReview(files) {
    (files || []).forEach(function (f) {
      var ent = { name: f.name, status: 'reading', rex: null, rlaw: null, error: '' };
      EX.files = EX.files.filter(function (x) { return x.name !== f.name; });
      EX.files.push(ent);
      EX.cur = f.name;
      renderExcelReview();
      (async function () {
        try {
          var buf = await f.arrayBuffer();
          var wb = XLSX.read(new Uint8Array(buf), { type: 'array', cellFormula: true, cellStyles: true, cellNF: true });
          var rex = REX.analyzeWorkbook(wb, { fileName: f.name });
          ent.rex = rex;
          ent.rlaw = (rex && rex.ok) ? RLAW.evaluate(rex, { baseDate: V2.baseDate }) : null;
          ent.status = 'done';
        } catch (e) { ent.status = 'error'; ent.error = String((e && e.message) || e); }
        renderExcelReview();
      })();
    });
  }

  function renderExcelReview() {
    var el = document.getElementById('engReview'); if (!el) return;
    if (!EX.files.length) { el.hidden = true; el.innerHTML = ''; return; }
    el.hidden = false;
    var cur = EX.files.filter(function (f) { return f.name === EX.cur; })[0] || EX.files[EX.files.length - 1];
    if (!cur) { el.hidden = true; return; }
    EX.cur = cur.name;
    var head = '<div class="v2-erh"><div><div class="v2-kick"><span class="dot"></span>계획단계 · 통합 검토 — R-EX 1차 엑셀 검산 + R-LAW 2차 법령 판정</div>' +
      '<h3>엑셀 통합 검토<small>R-EX v' + esc(REX.VERSION) + ' · R-LAW v' + esc(RLAW.VERSION) + ' · Plan3 v' + esc(P3E.VERSION) + '</small></h3></div>' +
      '<div class="v2-ertools"><label class="v2-bd">기준일 <input type="date" id="erBase" value="' + esc(V2.baseDate) + '"></label>' +
      '<button type="button" class="btn sm pri" id="erGo4">→ 4단계 개요·내보내기</button></div></div>';
    var files = EX.files.length > 1 ? '<div class="v2-erfiles">' + EX.files.map(function (f) {
      return '<button type="button" data-erfile="' + esc(f.name) + '" aria-selected="' + (f.name === cur.name) + '">' + esc(f.name) + '</button>';
    }).join('') + '</div>' : '';
    var tabs = '<div class="v2-tabs" role="tablist"><button type="button" data-ertab="rex" aria-selected="' + (EX.tab === 'rex') + '">1차 R-EX 엑셀 검산' + (cur.rex && cur.rex.summary ? ' <small style="font-family:var(--f-mono)">' + (cur.rex.summary.fail || 0) + '불일치 · ' + (cur.rex.summary.need || 0) + '확인</small>' : '') + '</button>' +
      '<button type="button" data-ertab="rlaw" aria-selected="' + (EX.tab === 'rlaw') + '">2차 R-LAW 16규칙' + (cur.rlaw && cur.rlaw.summary ? ' <small style="font-family:var(--f-mono)">' + (cur.rlaw.summary.pass || 0) + 'P · ' + (cur.rlaw.summary.fail || 0) + 'F · ' + (cur.rlaw.summary.stop || 0) + 'S</small>' : '') + '</button>' +
      '<button type="button" data-ertab="cards" aria-selected="' + (EX.tab === 'cards') + '">학습 카드' + (cur.rlaw && cur.rlaw.cards ? ' ' + cur.rlaw.cards.length : '') + '</button>' +
      '<span class="v2-tabsp"></span><span class="v2-meta" style="margin-right:6px">' + esc(cur.name) + '</span></div>';
    var body = '';
    if (cur.status === 'reading') body = '<div class="v2-loading">『' + esc(cur.name) + '』 — R-EX 1차 검산 → R-LAW 2차 판정 실행 중…</div>';
    else if (cur.status === 'error') body = '<p class="v2-err">분석 실패: ' + esc(cur.error) + '</p>';
    else if (!cur.rex || !cur.rex.ok) body = '<p class="v2-err">R-EX 분석 실패: ' + esc((cur.rex && cur.rex.error) || '알 수 없는 오류') + '</p>';
    else if (EX.tab === 'rlaw') body = cur.rlaw ? rlawBlock(cur.rlaw) : '<p class="v2-err">R-LAW 판정을 만들지 못했습니다.</p>';
    else if (EX.tab === 'cards') body = cur.rlaw ? cardsHtml(cur.rlaw) : '<p class="v2-none">학습 카드가 없습니다.</p>';
    else body = rexBlock(cur.rex);
    el.innerHTML = head + files + tabs + '<div class="v2-erbody" data-tab="' + esc(EX.tab) + '">' + body + '</div>';
  }

  /* ── 화면 전환 · 이벤트 ──────────────────────────────────────────── */
  function planRootEl() { return document.getElementById('planRoot'); }
  function plan3El() { return document.getElementById('plan3Root'); }

  function setPlanTab(mode) {
    var pr = planRootEl(), p3 = plan3El(), bar = document.getElementById('planModeBar');
    if (!pr || !p3) return;
    if (mode === 'plan3') { pr.hidden = true; p3.hidden = false; renderPlan3(); }
    else { p3.hidden = true; pr.hidden = false; }
    if (bar) $$('button[data-pmode]', bar).forEach(function (b) { b.setAttribute('aria-selected', String(b.dataset.pmode === mode)); });
  }

  function wirePlan3() {
    var root = plan3El(); if (!root) return;
    root.addEventListener('click', function (e) {
      var t = e.target.closest ? e.target.closest('button') : null; if (!t) return;
      if (t.dataset.mock) { pickMock(t.dataset.mock); return; }
      if (t.id === 'p3Lookup') { doLookup(); return; }
      if (t.id === 'p3Run') { runFromManual(); return; }
      if (t.id === 'p3AddZone') { P3.manual.zones.push({ key: 'z2il', area: '' }); renderPlan3(); return; }
      if (t.dataset.delzone != null) { P3.manual.zones.splice(+t.dataset.delzone, 1); if (!P3.manual.zones.length) P3.manual.zones.push({ key: 'z3il', area: '' }); renderPlan3(); return; }
      if (t.dataset.applyalt) { applyAltToProject(t.dataset.applyalt); return; }
      if (t.dataset.detalt) { P3.alt = t.dataset.detalt; P3.dtab = 'rules'; renderPlan3(); var d = document.getElementById('p3Detail'); if (d && d.scrollIntoView) d.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
      if (t.dataset.dalt) { P3.alt = t.dataset.dalt; renderPlan3(); return; }
      if (t.dataset.dtab) { P3.dtab = t.dataset.dtab; renderPlan3(); return; }
    });
    root.addEventListener('input', function (e) {
      var el = e.target; if (!el) return;
      if (el.id === 'p3Addr') { P3.manual.addr = el.value; return; }
      if (el.dataset && el.dataset.m) { P3.manual[el.dataset.m] = el.value; return; }
      if (el.dataset && el.dataset.zarea != null) { P3.manual.zones[+el.dataset.zarea].area = el.value; return; }
    });
    root.addEventListener('change', function (e) {
      var el = e.target; if (!el) return;
      if (el.id === 'p3Base') { setBaseDate(el.value); return; }
      if (el.id === 'p3Use') { P3.targetUse = el.value; return; }
      if (el.dataset && el.dataset.zopt != null) { P3.manual.zones[+el.dataset.zopt].key = el.value; renderPlan3(); return; }
      if (el.dataset && el.dataset.m === 'useAprDay') { P3.manual.useAprDay = el.value; return; }
    });
  }

  function wireExcelReview() {
    var el = document.getElementById('engReview'); if (!el) return;
    el.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('button') : null; if (!b) return;
      if (b.dataset.erfile) { EX.cur = b.dataset.erfile; renderExcelReview(); return; }
      if (b.dataset.ertab) { EX.tab = b.dataset.ertab; renderExcelReview(); return; }
      if (b.id === 'erGo4') { try { goStep(4); } catch (er) {} return; }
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
    if (P3.site) runPlan3();
    renderExcelReview();
    renderPlan3();
    toast2('기준일을 ' + v + '(으)로 바꿔 다시 판정했습니다');
  }

  /* ── DOM 만들기 ─────────────────────────────────────────────────── */
  function buildDom() {
    var pr = document.getElementById('planRoot');
    if (pr && !document.getElementById('planModeBar')) {
      var bar = document.createElement('div');
      bar.id = 'planModeBar'; bar.setAttribute('role', 'tablist'); bar.setAttribute('aria-label', '기획단계 구분');
      bar.innerHTML = '<span class="pmb-l">기획단계</span>' +
        '<button type="button" role="tab" data-pmode="plan" aria-selected="true">규모검토 <small>기존 기획단계</small></button>' +
        '<button type="button" role="tab" data-pmode="plan3" aria-selected="false">새 땅 기획 3안 <small>지번 → A/B/C</small></button>';
      pr.parentNode.insertBefore(bar, pr);
      var p3 = document.createElement('div');
      p3.id = 'plan3Root'; p3.hidden = true; p3.setAttribute('role', 'region'); p3.setAttribute('aria-label', '새 땅 기획 3안');
      pr.parentNode.insertBefore(p3, pr.nextSibling);
    }
    var w2 = document.querySelector('#step2 .w2');
    if (w2 && !document.getElementById('engReview')) {
      var er = document.createElement('section');
      er.id = 'engReview'; er.className = 'v2-er'; er.hidden = true; er.setAttribute('aria-live', 'polite');
      var head = w2.querySelector('.w2head');
      if (head && head.nextSibling) w2.insertBefore(er, head.nextSibling); else w2.insertBefore(er, w2.firstChild);
    }
  }

  function wireChrome() {
    var bar = document.getElementById('planModeBar');
    if (bar) bar.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('button[data-pmode]') : null; if (!b) return;
      setPlanTab(b.dataset.pmode);
    });
    var bPlan = document.getElementById('bPlan');
    if (bPlan) bPlan.addEventListener('click', function () {
      var on = document.body.classList.contains('planmode');
      var p3 = plan3El(), pr = planRootEl();
      if (on) { // 켜짐 → 기존 규모검토 화면부터 (PlanUI 가 planRoot.hidden=false 를 이미 했다)
        if (p3) p3.hidden = true;
        if (pr) pr.hidden = false;
        var bar2 = document.getElementById('planModeBar');
        if (bar2) $$('button[data-pmode]', bar2).forEach(function (b) { b.setAttribute('aria-selected', String(b.dataset.pmode === 'plan')); });
      } else if (p3) p3.hidden = true; // 꺼짐 → 새 땅 기획 3안도 닫는다(planRoot.hidden 은 PlanUI 가 true 로 둔다)
    });
    var home = document.getElementById('home');
    if (home) home.addEventListener('click', function (e) {
      var c = e.target.closest ? e.target.closest('[data-home],[data-hproj]') : null; if (!c) return;
      setTimeout(function () {
        if (!document.body.classList.contains('planmode')) return;  // 계획단계·일반 프로젝트로 갔으면 해당 화면이 뜬다
        var pr = planRootEl(), p3 = plan3El(); if (!pr || !p3) return;
        p3.hidden = true; pr.hidden = false;
        var bar2 = document.getElementById('planModeBar');
        if (bar2) $$('button[data-pmode]', bar2).forEach(function (b) { b.setAttribute('aria-selected', String(b.dataset.pmode === 'plan')); });
      }, 0);
    });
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
  }

  function boot() {
    injectCss();
    buildDom();
    wirePlan3();
    wireExcelReview();
    wireChrome();
    if (document.body.classList.contains('planmode')) { var p3 = plan3El(); if (p3) p3.hidden = true; }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();

  /* 시험·디버그용 손잡이 */
  V2.setBaseDate = setBaseDate;
  V2.openPlan3 = function () { if (!document.body.classList.contains('planmode')) { var b = document.getElementById('bPlan'); if (b) b.click(); } setPlanTab('plan3'); };
  V2.setPlanTab = setPlanTab;
  V2.P3 = P3; V2.EX = EX;
  V2.lookup = doLookup; V2.runPlan3 = runPlan3; V2.applyAlt = applyAltToProject; V2.pickMock = pickMock; V2.runExcelReview = runExcelReview;
  V2.engines = { rex: REX.VERSION, rlaw: RLAW.VERSION, plan3: P3E.VERSION };
  window.ReviewV2 = V2;
})();

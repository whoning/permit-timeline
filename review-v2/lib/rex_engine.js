/*!
 * rex_engine.js — 설계검토기 1차 엑셀 검산 엔진 (R-EX-01 ~ R-EX-20)
 * design_step1_housing_v1.md §3-1 규칙 구현. 브라우저 <script> 와 Node require 겸용.
 *
 *   브라우저: <script src="lib/rex_engine.js"></script> → window.RexEngine
 *   Node    : const RexEngine = require('./lib/rex_engine.js')
 *
 * 입력: SheetJS 워크북(wb) — XLSX.read(data,{cellFormula:true,cellStyles:true,cellNF:true}) 결과
 * 출력: { ok, file, sheets[], primary, alternatives[], overview{}, primaryRecord{site,park,types,amen,floorTable},
 *         checks[{ id, title, status, message, value?, expected?, diff?, cells? }], summary{ pass, fail, need, total },
 *         errors[{sheet,cell,err}], formulas{...}, meta{engine,baseDate,fileYear,region} }
 *
 *   RexEngine.analyzeWorkbook(wb, { fileName })
 *
 * 상태: '통과' | '불일치' | '확인 필요'     허용오차: 0.01㎡ · 0.01%p · 1대 · 0.01m
 * 기준일 BASE_DATE=2026-12-18 (파일 작성연도가 다르면 R-EX-20에서 [당시 기준] 태그로 병기)
 * 구현 규칙: R-EX-01 ~ R-EX-20 (design_step1_housing_v1.md §3-1)
 *
 * v1.1.0 (2026-12-19, R-EX 아파텔·층별표 보완)
 *  - 아파텔형 '타입(호실수/세대수)' 분양면적표 파서: units / officetelUnits 분리 저장, R-EX-08 오피스텔 실수 분리 검산
 *  - 별도 층별면적표 시트: 변형(variant)별 대응 개요 교차, 내장 층별표 구성 소계(upParts) 대조, 층수·층별 차이 진단(R-EX-12)
 *  - 조경·공개공지 법정비율: 구형 .xls '조경시설' 블록(J열)·% 서식 법정셀 인식, 대지 200㎡ 미만 조경 면제 분기
 *  - 전기차 주차: 총주차 50면 미만 설치 의무 면제 분기, 기축시설 2% 기준 병기
 *  - 대지면적 블록: 공부상 0으로 먼저 읽힌 경우(시흥목감) 라벨 있는 공부상 면적으로 대체
 *
 * v1.2.0 (2026-12-19, 2순위 주상복합·오피스텔(아파텔 포함) 복합용도 확장)
 *  - 시트 역할: 이름이 비표준(전체적으로설계개요, G-2/H-4, 3 TOWER, 범천동-오피스텔, 6평형 …)이어도 내용(설계명·대지면적·건폐율·용적률)으로 개요 시트 판별
 *  - 다중 분양면적표(공동주택+오피스텔+판매시설+사회복지시설 …) 전수 파싱 → units/officetelUnits/uses 분리, 주 용도 표 우선 선택
 *  - '용도'(분양면적표) 표·'용도별 면적' 블록·용도별 주차대수 블록 파싱 → R-EX-21 복합용도 분리 검산, R-EX-24 용도별 주차 산정
 *  - 다중 입력 시트(입력-주거/입력-오피스텔/입력-레지던스)·층별면적표 용도 그룹 소계 ↔ 개요 대조 → R-EX-22
 *  - 복합용도지역 분할(설계개요(통합)/(일반상업)/(2종일반) 등) 구역별 대지·용적률 가중평균 대조 → R-EX-23
 *  - R-EX-07 전용률: 오피스텔 템플릿의 '전용÷계약면적' 정의도 허용(정의 차이 태그)
 *  - 조경·공개공지 법정비율: 라벨에서 12열 이상 떨어진 '법 정' 라벨(N열) 인식
 *
 * v1.3.0 (2026-12-19, 3순위 지식산업센터·생활형숙박/호텔·물류창고·기타/복합 확장)
 *  - 용도 분류(useKind): 지식산업센터 / 숙박 / 물류 / 기타 — 비주거 용도에는 주택 전용 규칙(세대수·평균평형·타입면적)을 분기(해당 없음)
 *  - 지식산업센터: 제조형·업무형(제조형공장/업무형 지산)·지원시설(근생)·기숙사 호실 분리 인식 → R-EX-25
 *  - 생활형숙박·호텔: '실수' 분양면적표(평형·실수·전용면적) 객실 수 인식 → R-EX-26
 *  - 물류창고·센터: 물류창고·하역공간·부대시설 면적표, 기준층고, 시설면적당 주차 기준 검산 → R-EX-27
 *  - 분양면적표 '타입(호실수)' 열이 층 이름(지하N층/지상N층)인 지식산업센터 층별 분양표를 층별 표(floorSchedule)로 구분 — 호실수 오인·Σ(호실×전용) 오검산 해소
 *  - 대표 시트 선택: 파일명↔사업명·위치 토큰 정합 후보 우선(예: 두 사업이 한 파일에 든 물류센터)
 *  - 건축면적 후보: 건폐율 역산과 맞는 '건축면적' 라벨 셀 우선(상단 작업값 셀 오찍 방지)
 *  - 조경·공개공지 법정%: 법정 '면적(㎡)' 셀을 %로 오인하지 않음(사업성검토 템플릿)
 *  - 복합용도 타입표 다중 시 「세대수」 라벨이 다른 용도(오피스텔 호실수)와 일치하면 불일치로 보지 않음
 *  - 주차 블록: 가로형 '법정|용도|기준|N대|계획|N대|지상|지하' 레이아웃·합계 라벨 열 확장
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else if (typeof define === 'function' && define.amd) define([], factory);
  else root.RexEngine = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var VERSION = '1.3.0';
  var BASE_DATE = '2026-12-18';
  var TOL = { area: 0.01, pct: 0.01, count: 1, height: 0.01 };
  var P = '통과', F = '불일치', N = '확인 필요';
  var PYEONG = 3.3058;

  // ────────────────────────────────────────────────────────────── utilities
  function nz(s) { return String(s == null ? '' : s).replace(/[\s\u00a0\u3000]+/g, ''); }
  function stripParen(s) { return nz(s).replace(/\(.*\)$/, '').replace(/[\[\]<>]/g, ''); }
  function normKey(s) {
    var t = nz(s).replace(/[\[\]<>]/g, '');
    t = t.replace(/용적율/g, '용적률').replace(/건페율/g, '건폐율').replace(/면적율/g, '면적률');
    return t;
  }
  function r2(n) { return n == null || !isFinite(n) ? null : Math.round(n * 100) / 100; }
  function r4(n) { return n == null || !isFinite(n) ? null : Math.round(n * 10000) / 10000; }
  function fmt(n, d) { return n == null || !isFinite(n) ? '-' : Number(n).toLocaleString('en-US', { minimumFractionDigits: d == null ? 2 : d, maximumFractionDigits: d == null ? 2 : d }); }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }

  function colName(c) { var t = '', n = c; while (n > 0) { t = String.fromCharCode(65 + (n - 1) % 26) + t; n = Math.floor((n - 1) / 26); } return t; }
  function colNum(a) { var n = 0; for (var i = 0; i < a.length; i++) n = n * 26 + (a.charCodeAt(i) - 64); return n; }
  function addrOf(r, c) { return colName(c) + r; }
  function splitAddr(a) { var m = /^([A-Z]+)(\d+)$/.exec(a); if (!m) return null; return { r: +m[2], c: colNum(m[1]) }; }

  var ERR_RE = /^#(REF!|DIV\/0!|VALUE!|NAME\?|N\/A|NUM!|NULL!|GETTING_DATA)/;
  function isErrVal(v) { return typeof v === 'string' && ERR_RE.test(v); }

  function toNum(v) {
    if (isNum(v)) return v;
    if (typeof v !== 'string') return null;
    var s = v.replace(/,/g, '');
    if (ERR_RE.test(s) || /^\s*-+\s*$/.test(s) || /해당없음|없음/.test(s)) return null;
    var pyeong = /평/.test(s) && !/㎡|m2|M2|제곱/.test(s);
    // '2026.12.19' 같은 날짜·'1-2' 범위는 숫자로 보지 않는다
    var m = /-?\d+(?:\.\d+)?/.exec(s);
    if (!m) return null;
    var n = Number(m[0]);
    if (!isFinite(n)) return null;
    return pyeong ? Math.round(n * PYEONG * 100) / 100 : n;
  }

  // ────────────────────────────────────────────────────────────── workbook → sheet model
  function buildSheetModel(wb, XLSX, name) {
    var ws = wb.Sheets[name] || {};
    var meta = ((wb.Workbook && wb.Workbook.Sheets) || []).find(function (s) { return s.name === name; });
    var hidden = meta ? (meta.Hidden === 2 ? 'veryHidden' : meta.Hidden === 1 ? 'hidden' : 'visible') : 'visible';
    var cells = new Map();
    var list = [];
    var maxR = 0, maxC = 0;
    var nFormula = 0, nErr = 0, nFollower = 0, nNoCache = 0;
    Object.keys(ws).forEach(function (addr) {
      if (addr.charAt(0) === '!') return;
      var p = splitAddr(addr); if (!p) return;
      var cell = ws[addr];
      var cv = cell.v;
      var t = cell.t;
      var val = cv;
      if (cv === undefined || cv === null) val = null;
      else if (t === 'e') val = cell.w || CV_ERR(cv);
      else if (t === 'n') val = Number(cv);
      else if (t === 'b') val = Boolean(cv);
      else if (typeof cv === 'string') val = cv.trim();
      var err = isErrVal(val) ? String(val) : null;
      var hasF = (cell.f !== undefined && cell.f !== null && String(cell.f) !== '');
      var hasFref = (cell.F !== undefined && cell.F !== null && String(cell.F) !== '');
      if (hasF || hasFref) nFormula++;
      if (hasFref && !hasF) nFollower++;
      if ((hasF || hasFref) && (cv === undefined || cv === null)) nNoCache++;
      if (err) nErr++;
      var obj = {
        r: p.r, c: p.c, v: val, f: hasF ? String(cell.f) : null, F: hasFref ? String(cell.F) : null,
        z: typeof cell.z === 'string' ? cell.z : '', t: t || (typeof val === 'number' ? 'n' : 's'),
        w: cell.w || null, err: err
      };
      cells.set(p.r + ',' + p.c, obj);
      list.push(obj);
      if (p.r > maxR) maxR = p.r; if (p.c > maxC) maxC = p.c;
    });
    list.sort(function (a, b) { return a.r - b.r || a.c - b.c; });
    var merges = (ws['!merges'] || []).map(function (m) { return { r1: m.s.r + 1, c1: m.s.c + 1, r2: m.e.r + 1, c2: m.e.c + 1 }; });
    return { name: name, hidden: hidden, cells: cells, list: list, maxR: maxR, maxC: maxC, merges: merges,
      stats: { formula: nFormula, err: nErr, follower: nFollower, noCache: nNoCache } };
  }
  function CV_ERR(v) { var m = { 0: '#NULL!', 7: '#DIV/0!', 15: '#VALUE!', 23: '#REF!', 29: '#NAME?', 36: '#NUM!', 42: '#N/A', 43: '#GETTING_DATA' }; return m[v] || String(v); }

  function makeBook(wb) {
    var names = (wb && wb.SheetNames) || [];
    var sheets = names.map(function (n) { return buildSheetModel(wb, null, n); });
    var byName = new Map(); sheets.forEach(function (s) { byName.set(s.name, s); });
    return { sheets: sheets, byName: byName, wb: wb };
  }
  function getSheet(book, name) { return book.byName.get(name) || null; }
  function cellAt(s, r, c) { return s.cells.get(r + ',' + c) || null; }
  function valAt(s, r, c) { var x = cellAt(s, r, c); return x ? x.v : null; }
  function textAt(s, r, c) { var x = cellAt(s, r, c); return x && typeof x.v === 'string' ? x.v : null; }
  function numAt(s, r, c) { var x = cellAt(s, r, c); return x && isNum(x.v) ? x.v : null; }
  function cellRef(s, r, c) { var x = cellAt(s, r, c); return x ? addrOf(r, c) : null; }

  // ────────────────────────────────────────────────────────────── sheet classification (R-EX-01)
  var ROLE_RULES = [
    ['층별면적', /^(층별면적표|층별면적|층별은|층별|층별면적표\(|floor)/i],
    ['분양면적', /^(분양면적표|분양면적|시설별면적표|단위세대면적구성|단위세대면적)/],
    ['부대복리', /^(커뮤니티설치기준|부대시설설치기준|부대복리|주민공동시설|커뮤니티)/],
    ['주차', /^(주차산정|주차대수산정|주차|주차계산)/],
    ['검산·부속', /^(상한용적률산정|공공기여율산출|기부채납계산|용적률인센티브계산|수지표|cashflow|sheet\d*$|면적배분|최종개요| 먼저기재사항|먼저기재사항|입력-|검산|부록|보고서|법규검토)/i],
    ['개요', /^(통합개요|설계개요|건축개요|개요서?|사업개요|사업성검토|건축설계개요|개요|.*(?:설계개요|건축개요|통합개요|사업성검토)$)/]
  ];
  var VARIANT_RE = /\((.*)\)\s*$|\[(.*)\]\s*$/;
  function splitVariant(name) {
    var s = String(name || '').trim();
    var m = /^(.*?)[\s]*[\(\[]([^\)\]]+)[\)\]]\s*$/.exec(s);
    if (m && m[1].trim()) return { base: m[1].trim(), variant: m[2].trim() };
    // 'A블럭', 'B블럭', '1BL', '5-1' 처럼 괄호 없이 갈리는 이름
    var m2 = /^(.*?)\s*((?:[A-Z]\s*블럭|블럭\s*[A-Z]|\d+\s*BL|\d-\d))\s*$/.exec(s);
    if (m2 && m2[1].trim()) return { base: m2[1].trim(), variant: m2[2].replace(/\s+/g, '') };
    if (/^[A-Z]\s*블럭$/.test(s)) return { base: '개요', variant: s.replace(/\s+/g, '') };
    return { base: s, variant: '' };
  }
  // 내용 기반 개요 판별(v1.2.0): 시트명이 비표준(예 'G-2', '3 TOWER', '6평형', '범천동-오피스텔')이어도
  // '건축개요' 표제·설계명(사업명)·대지면적·건폐율·용적률 라벨이 함께 있으면 개요 시트로 본다.
  function sheetLooksLikeOverview(sheet) {
    if (!sheet) return false;
    var hasName = false, hasBcr = false, hasFar = false, hasSite = false, hasBld = false, hasGfa = false;
    var lim = Math.min(sheet.list.length, 6000);
    for (var i = 0; i < lim; i++) {
      var x = sheet.list[i];
      if (typeof x.v !== 'string') continue;
      var k = nz(x.v);
      if (k.length > 14) continue;
      if (k === '설계명' || k === '사업명' || k === '공사명' || k === '사업명칭' || k === '건축개요' || k === '설계개요') hasName = true;
      else if (k === '건폐율' || k === '계획건폐율') hasBcr = true;
      else if (k === '용적률' || k === '계획용적률' || k === '용적율') hasFar = true;
      else if (k === '대지면적') hasSite = true;
      else if (k === '건축면적') hasBld = true;
      else if (k === '연면적' || k === '총연면적') hasGfa = true;
    }
    return hasName && hasBcr && hasFar && (hasSite || hasGfa || hasBld);
  }
  function classifySheet(name, sheet) {
    var nm = nz(name).replace(/^\[?\d+\]?/, '');
    var sv = splitVariant(name);
    var base = nz(sv.base).replace(/^\d{1,3}[.\-_)]/, '');
    var role = null;
    for (var i = 0; i < ROLE_RULES.length; i++) { if (ROLE_RULES[i][1].test(base)) { role = ROLE_RULES[i][0]; break; } }
    if (!role) {
      // 내용 기반 추정은 이후 parse 단계에서 보완
      role = /시트|sheet/i.test(base) ? '검산·부속' : '검산·부속';
    }
    if (role === '검산·부속' && sheet && sheetLooksLikeOverview(sheet)) role = '개요';
    // 시트명에 날짜·버전 꼬리(예: '사업성검토 (2)', '개요 (업무 타워형)')가 있으면 대안 태그
    var variant = sv.variant || '';
    if (/^\d+$/.test(variant)) variant = '버전 ' + variant;
    return { role: role, base: sv.base, variant: variant };
  }

  // ────────────────────────────────────────────────────────────── formula evaluation (산술·간단 함수)
  function parseRefsInFormula(f, defaultSheet) {
    var refs = [];
    var re = /(?:('(?:[^']|'')+'|\[[^\]]+\][^!]*|[A-Za-z0-9_가-힣().\- ]+)?!)?\$?([A-Z]{1,3})\$?(\d{1,5})/g;
    var m;
    while ((m = re.exec(f))) {
      var sh = m[1] ? m[1].replace(/^\[[^\]]+\]/, '').replace(/^'|'$/g, '').replace(/''/g, "'") : defaultSheet;
      refs.push({ sheet: sh || defaultSheet, r: +m[3], c: colNum(m[2]), raw: m[0] });
    }
    return refs;
  }

  function splitTopSlash(expr) {
    var s = String(expr || '').replace(/\$/g, '').replace(/^=/, '');
    var depth = 0, idx = -1;
    for (var i = 0; i < s.length; i++) {
      var ch = s[i];
      if (ch === '(') depth++; else if (ch === ')') depth--; else if (ch === '/' && depth === 0) idx = i;
    }
    if (idx < 0) return null;
    function unwrap(x) { x = x.trim(); while (x.charAt(0) === '(' && x.charAt(x.length - 1) === ')' && balancedParen(x)) x = x.slice(1, -1).trim(); return x; }
    function balancedParen(x) { var d = 0; for (var k = 0; k < x.length; k++) { if (x[k] === '(') d++; else if (x[k] === ')') { d--; if (d === 0 && k < x.length - 1) return false; } } return d === 0; }
    return { num: unwrap(s.slice(0, idx)), den: unwrap(s.slice(idx + 1)) };
  }

  function makeEvaluator(book) {
    function evalInSheet(f, sheetName) {
      if (!f) return { ok: false, reason: 'no-formula' };
      try {
        var pos = 0;
        var src = String(f).replace(/^=/, '');
        var toks = tokenize(src, sheetName);
        var p = { i: 0 };
        var v = parseExpr(toks, p, sheetName, 0);
        if (v == null || !isFinite(v)) return { ok: false, reason: 'not-finite' };
        return { ok: true, value: v };
      } catch (e) { return { ok: false, reason: e.message || 'eval-error' }; }
    }
    function tokenize(src, sheetName) {
      var out = [], i = 0;
      while (i < src.length) {
        var ch = src[i];
        if (/\s/.test(ch)) { i++; continue; }
        if ('+-*/^(),'.indexOf(ch) >= 0) { out.push({ t: ch }); i++; continue; }
        if (ch === '"') { var j = src.indexOf('"', i + 1); if (j < 0) throw new Error('quote'); out.push({ t: 'str', v: src.slice(i + 1, j) }); i = j + 1; continue; }
        var rest = src.slice(i), m;
        // '시트'!A1 / [1]시트!A1 / 시트!A1
        if ((m = /^(?:\[[^\]]+\])?'((?:[^']|'')+)'!\$?([A-Z]{1,3})\$?(\d{1,5})(?![\d(])/.exec(rest))) {
          out.push({ t: 'ref', sheet: m[1].replace(/''/g, "'"), r: +m[3], c: colNum(m[2]) }); i += m[0].length; continue;
        }
        if ((m = /^(\[[^\]]+\])?([A-Za-z0-9_가-힣.]+)!\$?([A-Z]{1,3})\$?(\d{1,5})(?![\d(])/.exec(rest))) {
          if (!getSheet(book, m[2])) throw new Error('nosheet:' + m[2]);   // 외부 통합문서([1]…)·없는 시트는 계산 불가 → 건너뜀
          out.push({ t: 'ref', sheet: m[2], r: +m[4], c: colNum(m[3]) }); i += m[0].length; continue;
        }
        // 함수 이름
        if ((m = /^([A-Za-z][A-Za-z0-9.]*)\(/.exec(rest))) { out.push({ t: 'fn', v: m[1].toUpperCase() }); i += m[1].length; continue; }
        // 셀 참조 A1 (단독)
        if ((m = /^\$?([A-Z]{1,3})\$?(\d{1,5})(?![\d(])/.exec(rest)) && /^[A-Z]/.test(rest) && !/^[A-Za-z]+\(/.test(rest)) {
          // TRUE/FALSE 같은 단어와 구분: 바로 뒤가 '(' 가 아니고, 시트 접두 ! 도 없음
          if (!/^(TRUE|FALSE)$/.test(m[1])) { out.push({ t: 'ref', sheet: null, r: +m[2], c: colNum(m[1]) }); i += m[0].length; continue; }
        }
        // 숫자
        if ((m = /^\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(rest))) { out.push({ t: 'num', v: Number(m[0]) }); i += m[0].length; continue; }
        if ((m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(rest))) { out.push({ t: 'word', v: m[0].toUpperCase() }); i += m[0].length; continue; }
        if (ch === "'" || ch === '[') {
          var bang = src.indexOf('!', i);
          if (bang > 0 && bang - i < 80) { i = bang + 1; continue; }
        }
        throw new Error('token:' + ch);
      }
      return out;
    }
    function cellValue(sheetName, r, c) {
      var s = getSheet(book, sheetName);
      if (!s) return null;
      var x = cellAt(s, r, c);
      if (!x) return 0;
      return isNum(x.v) ? x.v : 0;
    }
    function parseExpr(toks, p, sheetName, depth) {
      var v = parseTerm(toks, p, sheetName, depth);
      while (toks[p.i] && (toks[p.i].t === '+' || toks[p.i].t === '-')) {
        var op = toks[p.i++].t; var rhs = parseTerm(toks, p, sheetName, depth);
        v = op === '+' ? v + rhs : v - rhs;
      }
      return v;
    }
    function parseTerm(toks, p, sheetName, depth) {
      var v = parsePow(toks, p, sheetName, depth);
      while (toks[p.i] && (toks[p.i].t === '*' || toks[p.i].t === '/')) {
        var op = toks[p.i++].t; var rhs = parsePow(toks, p, sheetName, depth);
        if (op === '/') { if (rhs === 0) throw new Error('div0'); v = v / rhs; } else v = v * rhs;
      }
      return v;
    }
    function parsePow(toks, p, sheetName, depth) {
      var v = parseUnary(toks, p, sheetName, depth);
      if (toks[p.i] && toks[p.i].t === '^') { p.i++; var e = parsePow(toks, p, sheetName, depth); v = Math.pow(v, e); }
      return v;
    }
    function parseUnary(toks, p, sheetName, depth) {
      if (toks[p.i] && toks[p.i].t === '-') { p.i++; return -parseUnary(toks, p, sheetName, depth); }
      if (toks[p.i] && toks[p.i].t === '+') { p.i++; return parseUnary(toks, p, sheetName, depth); }
      return parsePrimary(toks, p, sheetName, depth);
    }
    function parsePrimary(toks, p, sheetName, depth) {
      var tk = toks[p.i];
      if (!tk) throw new Error('eof');
      if (depth > 40) throw new Error('deep');
      if (tk.t === 'num') { p.i++; return tk.v; }
      if (tk.t === 'str') { p.i++; throw new Error('string'); }
      if (tk.t === '(') { p.i++; var v = parseExpr(toks, p, sheetName, depth + 1); if (!toks[p.i] || toks[p.i].t !== ')') throw new Error('paren'); p.i++; return v; }
      if (tk.t === 'ref') {
        p.i++;
        var shName = tk.sheet || sheetName;
        var s = getSheet(book, shName);
        if (!s) { s = getSheet(book, sheetName); shName = sheetName; }
        if (!s) { throw new Error('nosheet'); }
        return cellValue(shName, tk.r, tk.c);
      }
      if (tk.t === 'fn') {
        p.i++;
        var fn = tk.v;
        if (!toks[p.i] || toks[p.i].t !== '(') throw new Error('fn-paren');
        p.i++;
        var args = [];
        if (toks[p.i] && toks[p.i].t === ')') { p.i++; } else {
          for (;;) {
            // range argument: ref : ref
            if (toks[p.i] && toks[p.i].t === 'ref' && toks[p.i + 1] && toks[p.i + 1].t === ':') {
              var a = toks[p.i++]; p.i++; var bTok = toks[p.i];
              if (!bTok || bTok.t !== 'ref') throw new Error('range');
              p.i++;
              args.push(rangeVals(a.sheet || sheetName, a.r, a.c, bTok.r, bTok.c));
            } else {
              args.push(parseExpr(toks, p, sheetName, depth + 1));
            }
            if (!toks[p.i]) throw new Error('fn-args');
            if (toks[p.i].t === ',') { p.i++; continue; }
            if (toks[p.i].t === ')') { p.i++; break; }
            throw new Error('fn-sep');
          }
        }
        return applyFn(fn, args);
      }
      if (tk.t === 'word') {
        p.i++;
        if (tk.v === 'TRUE') return 1; if (tk.v === 'FALSE') return 0;
        throw new Error('word:' + tk.v);
      }
      throw new Error('unexpected:' + tk.t);
    }
    function rangeVals(sheetName, r1, c1, r2, c2) {
      var s = getSheet(book, sheetName);
      var arr = [];
      if (!s) return arr;
      var ra = Math.min(r1, r2), rb = Math.max(r1, r2), ca = Math.min(c1, c2), cb = Math.max(c1, c2);
      // 큰 범위(>20000셀)는 건너뜀
      if ((rb - ra + 1) * (cb - ca + 1) > 20000) return arr;
      for (var rr = ra; rr <= rb; rr++) for (var cc = ca; cc <= cb; cc++) {
        var x = cellAt(s, rr, cc);
        if (x && isNum(x.v)) arr.push(x.v);
      }
      return arr;
    }
    function flat(args) { var o = []; args.forEach(function (a) { if (Array.isArray(a)) o = o.concat(a); else if (isNum(a)) o.push(a); }); return o; }
    function applyFn(fn, args) {
      var a = args[0];
      switch (fn) {
        case 'SUM': return flat(args).reduce(function (x, y) { return x + y; }, 0);
        case 'SUMPRODUCT': {
          if (args.length < 2 || !Array.isArray(args[0]) || !Array.isArray(args[1]) || args[0].length !== args[1].length) throw new Error('sumproduct');
          var t = 0; for (var i = 0; i < args[0].length; i++) t += args[0][i] * args[1][i]; return t;
        }
        case 'ROUND': { var d0 = args[1] || 0, k0 = Math.pow(10, d0); return Math.sign(a) * Math.round(Math.abs(a) * k0 + 1e-12) / k0; }
        case 'ROUNDUP': { var d = args[1] || 0, k = Math.pow(10, d); return Math.sign(a) * Math.ceil(Math.abs(a) * k - 1e-12) / k; }
        case 'ROUNDDOWN': { var d2 = args[1] || 0, k2 = Math.pow(10, d2); return Math.sign(a) * Math.floor(Math.abs(a) * k2 + 1e-12) / k2; }
        case 'INT': return Math.floor(a);
        case 'ABS': return Math.abs(a);
        case 'MAX': return Math.max.apply(null, flat(args).length ? flat(args) : [0]);
        case 'MIN': return Math.min.apply(null, flat(args).length ? flat(args) : [0]);
        case 'IF': return a ? args[1] : (args[2] != null ? args[2] : 0);
        default: throw new Error('fn:' + fn);
      }
    }
    return { evalInSheet: evalInSheet };
  }

  // ────────────────────────────────────────────────────────────── overview extraction
  // 라벨 패턴 (R-EX-02 정규화·별칭 포함)
  var ALIAS = {
    name: /^(사업명|공사명|사업명칭|공사명칭|사업의명칭|설계명|건축주|설계개요명)$/,
    addr: /^(대지위치|위치|소재지|사업위치|대지소재지|건축물위치)$/,
    zone: /^(지역지구|지역,지구|용도지역|지역\/지구|지역·지구|지역지구도로현황)$/,
    use: /^(주용도|주요용도|용도|건축용도|건축물용도|주된용도)$/,
    scale: /^(규모|건축규모|건축물규모|건설규모|층수|층규모)$/,
    struc: /^(구조|주요구조|건축구조)$/,
    site: /^(대지면적|사업면적|대지면적및면적)$/,
    bld: /^(건축면적)$/,
    gfa: /^(연면적|총연면적|연면적합계|총연면적합계|전체연면적)$/,
    gfaUp: /^(지상연면적|연면적\(지상\)|연면적지상)$/,
    gfaDown: /^(지하연면적|연면적\(지하\)|연면적지하)$/,
    farArea: /^(용적률산정면적|용적률산정연면적|용적률산정용연면적|용적률산정면적)$/,
    bcr: /^(건폐율|계획건폐율)$/,
    far: /^(용적률|계획용적률)$/,
    height: /^(건물높이|최고높이|건축물높이|높이)$/,
    hh: /^(세대수|총세대수|세대수합계)$/,
    park: /^(주차대수|총주차대수|계획주차대수|주차대수산정|주차)$/,
    land: /^(조경면적|조경시설|조경면적㎡)$/,
    pub: /^(공개공지|공개공지면적)$/
  };
  var HEAD_WORDS = /^(구분|내용|계획내용|비고|단위|법정|계획|합계|소계|설치기준|해당없음|항목|항\s*목|구분내용|기준|적용)$/;

  function isHeadWord(t) { return HEAD_WORDS.test(nz(t)); }

  // 병합셀 끝 열 구하기
  function mergeEnd(sheet, r, c) {
    var m = sheet.merges.find(function (x) { return x.r1 === r && x.c1 === c; });
    if (m) return { r2: m.r2, c2: m.c2 };
    return null;
  }
  // 라벨 오른쪽 첫 값(문자/숫자) — 다른 라벨은 건너뛴다
  function findRight(sheet, r, c, maxCols, kind) {
    var lim = Math.min(sheet.maxC, c + (maxCols || 6));
    var me = mergeEnd(sheet, r, c);
    var start = (me && me.c2 > c) ? me.c2 + 1 : c + 1;
    for (var cc = start; cc <= lim; cc++) {
      var x = cellAt(sheet, r, cc);
      if (!x || x.v == null || x.v === '') continue;
      var isLabel = typeof x.v === 'string' && (inAnyAlias(x.v) || isHeadWord(x.v));
      if (isLabel) { if (kind === 'text') return null; continue; }
      if (kind === 'text') { if (typeof x.v === 'string') return x; continue; }
      var n = toNum(x.v);
      if (n !== null) return x;
    }
    return null;
  }
  function inAnyAlias(t) {
    var k = stripParen(t);
    for (var key in ALIAS) if (ALIAS[key].test(k)) return true;
    return false;
  }
  // 같은 열 아래 첫 값 (1~2행)
  function findBelow(sheet, r, c, maxRows, kind) {
    for (var rr = r + 1; rr <= Math.min(sheet.maxR, r + (maxRows || 2)); rr++) {
      var x = cellAt(sheet, rr, c);
      if (!x || x.v == null || x.v === '') continue;
      if (typeof x.v === 'string' && inAnyAlias(x.v)) return null;
      if (kind === 'text') { if (typeof x.v === 'string') return x; continue; }
      var n = toNum(x.v); if (n !== null) return x;
    }
    return null;
  }
  function findLabelCells(sheet, regex, maxCol, rowMax) {
    var out = [];
    var rm = rowMax || sheet.maxR;
    for (var i = 0; i < sheet.list.length; i++) {
      var x = sheet.list[i];
      if (x.r > rm) break;
      if (maxCol && x.c > maxCol) continue;
      if (typeof x.v !== 'string') continue;
      var k = normKey(stripParen(x.v));   // R-EX-02: 용적율→용적률 등 라벨 정규화
      if (regex.test(k)) out.push(x);
    }
    return out;
  }

  // 퍼센트 셀 해석: 서식 % → 비율×100, 서식 없음 → 추정 태그
  function readPct(cell) {
    if (!cell || !isNum(cell.v)) return null;
    var v = cell.v;
    if (cell.z && cell.z.indexOf('%') >= 0) {
      // Excel % 서식은 비율(0.52)로 저장 → ×100. 이미 % 값(예: 51.8)이 % 서식으로 저장된 경우는 그대로
      var p = Math.abs(v) < 50 ? v * 100 : v;
      return { pct: r2(p), raw: v, basis: 'format', tag: '' };
    }
    if (v > 0 && v <= 1.5) return { pct: r2(v * 100), raw: v, basis: 'ratio-inferred', tag: '[서식 없음·비율 추정]' };
    if (v > 1.5 && v < 20) return { pct: r2(v), raw: v, basis: 'ambiguous', tag: '[단위 불명확]' };
    return { pct: r2(v), raw: v, basis: 'plain', tag: '[서식 없음·% 그대로]' };
  }

  function parseScaleText(t) {
    var out = {};
    var s = String(t || '');
    var b = /(?:지하|B)\s*(\d+)\s*(?:층|F)/i.exec(s) || /지하\s*(\d+)/.exec(s);
    if (b && +b[1] >= 1 && +b[1] <= 30) out.basements = +b[1];
    var rng = /지상\s*(\d+)\s*[~∼\-–]\s*(\d+)\s*(?:층|F)/.exec(s);
    var up = /지상\s*(\d+)\s*(?:층|F)?/.exec(s);
    var any = /(\d+)\s*[~∼]\s*(\d+)\s*(?:층|F)/.exec(s) || /(\d+)\s*(?:층|F)/i.exec(s);
    var f = rng ? +rng[2] : up ? +up[1] : any ? +(any.length > 2 ? any[2] : any[1]) : null;
    if (f && f >= 1 && f <= 200) out.floors = f;
    return out;
  }

  // ── 대지면적 블록 (공부상/제척·기부채납/실사용) ──
  var SITE_GROSS = /^(공부상면적|공부상대지면적|대지면적|사업면적)$/;
  var SITE_DEDUCT = /^(제척면적|제척부지|도로제척|기부채납면적|기부채납|제외면적|제외면적)$/;
  var SITE_USE = /^(실사용면적|실사용대지면적|실사용|사업부지면적|사업부지|사업면적)$/;

  function parseSiteBlock(sheet, labelCell) {
    var r = labelCell.r, c = labelCell.c;
    var out = { labelCell: addrOf(r, c), gross: null, deducted: null, useArea: null, cells: {} };
    var mainHit = findRight(sheet, r, c, 6, 'num') || findBelow(sheet, r, c, 2, 'num');
    if (mainHit) { out.gross = { v: toNum(mainHit.v), cell: addrOf(mainHit.r, mainHit.c), raw: mainHit.v }; out.cells.gross = addrOf(mainHit.r, mainHit.c); }
    // 주변(같은 행 ± 아래 2행, 오른쪽 8열)에서 하위 라벨 찾기
    var subLabels = [];
    for (var rr = Math.max(1, r - 1); rr <= Math.min(sheet.maxR, r + 3); rr++) {
      for (var cc = Math.max(1, c - 1); cc <= Math.min(sheet.maxC, c + 9); cc++) {
        var x = cellAt(sheet, rr, cc);
        if (!x || typeof x.v !== 'string') continue;
        var k = stripParen(x.v);
        if (SITE_DEDUCT.test(k)) subLabels.push({ kind: 'deduct', x: x });
        else if (SITE_USE.test(k) && !(rr === r && cc === c)) subLabels.push({ kind: 'use', x: x });
        else if (SITE_GROSS.test(k) && !(rr === r && cc === c)) subLabels.push({ kind: 'gross', x: x });
      }
    }
    subLabels.forEach(function (L) {
      var x = L.x;
      // 같은 행 오른쪽 우선, 없으면 같은 열 아래 1~2행
      var hit = findRight(sheet, x.r, x.c, 4, 'num');
      if (!hit || hit.r !== x.r) {
        var below = findBelow(sheet, x.r, x.c, 2, 'num');
        if (!hit) hit = below;
        // 도봉형: 라벨이 머리행(C10 공부상면적/D10 제척면적/E10 실사용면적)이고 값은 바로 아래 같은 열(C11/D11/E11)
        if (below && below.r === x.r + 1) hit = below;
      }
      if (!hit) return;
      var v = toNum(hit.v); if (v === null) return;
      if (L.kind === 'gross' && (out.gross == null || (out.gross.v === 0 && v > 0))) { out.gross = { v: v, cell: addrOf(hit.r, hit.c), raw: hit.v }; out.cells.gross = addrOf(hit.r, hit.c); }
      else if (L.kind === 'deduct' && out.deducted == null) { out.deducted = { v: v, cell: addrOf(hit.r, hit.c), raw: hit.v }; out.cells.deducted = addrOf(hit.r, hit.c); }
      else if (L.kind === 'use' && out.useArea == null) { out.useArea = { v: v, cell: addrOf(hit.r, hit.c), raw: hit.v }; out.cells.useArea = addrOf(hit.r, hit.c); }
    });
    if (out.gross == null && out.useArea != null) out.gross = out.useArea;
    if (out.useArea == null) {
      if (out.gross && out.deducted) { out.useArea = { v: r2(out.gross.v - out.deducted.v), cell: '(계산)', raw: 'gross-deduct' }; }
      else if (out.gross) out.useArea = out.gross;
    }
    if (out.deducted == null && out.gross && out.useArea && out.gross.v !== out.useArea.v) {
      out.deducted = { v: r2(out.gross.v - out.useArea.v), cell: '(차이)', raw: 'gross-use' };
    }
    return out;
  }

  // ── 연면적 블록 ──
  function parseAreaBlock(sheet, labelCell) {
    // labelCell = '연면적' 또는 '지상연면적' 등이 있는 자리
    var r = labelCell.r, c = labelCell.c;
    var out = { labelCell: addrOf(r, c) };
    var sc = sheet.maxC;
    function set(kind, hit) {
      if (!hit) return;
      var n = toNum(hit.v); if (n === null || n <= 0) return;
      if (out[kind] == null) out[kind] = { v: n, cell: addrOf(hit.r, hit.c) };
    }
    // 1) 헤더형(.xls 구형): 행에 '지상' '지하' '합계' 열머리글
    var hdrRow = null, cols = {};
    for (var rr = r; rr <= Math.min(sheet.maxR, r + 3) && !hdrRow; rr++) {
      var temp = {};
      for (var cc = c; cc <= Math.min(sc, c + 10); cc++) {
        var t = textAt(sheet, rr, cc); if (!t) continue;
        var k = stripParen(t);
        if (k === '지상') temp.up = cc;
        else if (k === '지하') temp.down = cc;
        else if (k === '합계' || k === '총계') temp.total = cc;
      }
      if (temp.up && temp.down) { hdrRow = rr; cols = temp; }
    }
    if (hdrRow) {
      // 합계/총계/소계 행 찾기
      for (var r2_ = hdrRow + 1; r2_ <= Math.min(sheet.maxR, hdrRow + 30); r2_++) {
        var lab = null;
        for (var c2 = Math.max(1, c - 2); c2 <= c + 4; c2++) { var lt = textAt(sheet, r2_, c2); if (lt && /^(총\s*계|총계|합\s*계|합계|소\s*계|소계)$/.test(nz(lt))) { lab = lt; break; } }
        if (!lab) continue;
        var up = numAt(sheet, r2_, cols.up), dn = numAt(sheet, r2_, cols.down), tot = cols.total ? numAt(sheet, r2_, cols.total) : null;
        if (up != null) { out.up = { v: up, cell: addrOf(r2_, cols.up) }; }
        if (dn != null) { out.down = { v: dn, cell: addrOf(r2_, cols.down) }; }
        if (tot != null) out.total = { v: tot, cell: addrOf(r2_, cols.total) };
        if (out.up || out.down || out.total) break;
      }
      return out;
    }
    // 2) 라벨형: 같은 블록 안의 지상/지하/소계/합계/총연면적 라벨을 행 아래까지 찾는다
    for (var rr2 = r; rr2 <= Math.min(sheet.maxR, r + 5); rr2++) {
      for (var cc2 = Math.max(1, c - 1); cc2 <= Math.min(sc, c + 5); cc2++) {
        var t2 = textAt(sheet, rr2, cc2); if (!t2) continue;
        var k2 = stripParen(t2);
        var hit = null;
        if (/^(지하층|지하연면적|연면적\(지하\)|지하)$/.test(k2)) hit = findRight(sheet, rr2, cc2, 3, 'num') || findBelow(sheet, rr2, cc2, 1, 'num');
        else if (/^(지상층|지상연면적|연면적\(지상\)|지상)$/.test(k2)) hit = findRight(sheet, rr2, cc2, 3, 'num') || findBelow(sheet, rr2, cc2, 1, 'num');
        else if (/^(소계|합계|총연면적|연면적합계|총계|전체연면적|소\s*계|합\s*계)$/.test(k2)) hit = findRight(sheet, rr2, cc2, 3, 'num') || findBelow(sheet, rr2, cc2, 1, 'num');
        if (!hit) continue;
        if (/지하/.test(k2)) { if (out.down == null) out.down = { v: toNum(hit.v), cell: addrOf(hit.r, hit.c) }; }
        else if (/지상/.test(k2)) { if (out.up == null) out.up = { v: toNum(hit.v), cell: addrOf(hit.r, hit.c) }; }
        else if (out.total == null) out.total = { v: toNum(hit.v), cell: addrOf(hit.r, hit.c) };
      }
    }
    return out;
  }

  // ── 법정 상한(건폐율·용적률) 텍스트/셀에서 읽기 ──
  function findLawLimit(sheet, r, c, ratioType) {
    // 같은 행 오른쪽 ~ +8열, 아래 1행
    var out = { value: null, cell: null, text: null, tag: '' };
    var cand = [];
    for (var rr = r; rr <= Math.min(sheet.maxR, r); rr++) {
      for (var cc = c + 1; cc <= Math.min(sheet.maxC, c + 9); cc++) {
        var x = cellAt(sheet, rr, cc); if (!x) continue;
        if (typeof x.v === 'string' && /법정|법규|법적|기준|완화/.test(nz(x.v))) {
          var allp = (x.v.match(/(\d+(?:\.\d+)?)\s*%/g) || []).map(function (q) { return +q.replace(/[^0-9.]/g, ''); });
          if (allp.length) cand.push({ v: Math.max.apply(null, allp), cell: addrOf(rr, cc), text: x.v.trim(), len: allp.length, all: allp });
        }
        if (isNum(x.v) && x.z && /법정|법규|법적|기준|완화/.test(x.z)) {
          var p = readPct(x);
          if (p && p.pct != null) cand.push({ v: p.pct, cell: addrOf(rr, cc), text: x.z.trim(), fromZ: true, len: 1 });
        }
      }
    }
    if (!cand.length) return out;
    // 숫자 1개인 후보 우선(여러 개면 용도지역별 상한 → 확인 필요)
    var single = cand.filter(function (x) { return x.len <= 1; });
    var pick = single.length ? single : cand;
    // 완화 값이 있으면 완화(더 큰 값)를 허용 상한으로
    pick.sort(function (a, b) { return (b.v || 0) - (a.v || 0); });
    out.value = pick[0].v; out.cell = pick[0].cell; out.text = pick[0].text;
    if (pick[0].len > 1) out.tag = '[복수 법정값 — 용도지역별 확인 필요]';
    if (pick.length > 1) out.all = pick.map(function (x) { return { v: x.v, cell: x.cell, text: x.text }; });
    return out;
  }

  function findPercentNear(sheet, r, c) {
    // 같은 행 오른쪽에서 비율(%) 셀 찾기 (예: 조경 비율 30.1%가 계획면적 옆에)
    // 두 갈래: ① 계획 비율 셀(서식 0.00%, 값 0.301) ② 법정 비율 셀(서식에 '대지면적의 15%' 문구, 값 15)
    for (var cc = c + 1; cc <= Math.min(sheet.maxC, c + 7); cc++) {
      var x = cellAt(sheet, r, cc); if (!x || !isNum(x.v)) continue;
      if (!(x.z && x.z.indexOf('%') >= 0)) continue;
      var zs = String(x.z);
      var isLaw = /대지면적의|법정|건축조례/.test(zs);
      if (isLaw) {
        // 커스텀 서식(예: z:'대지면적의 "#"%')에 값 15가 들어 있으면 이미 백분율 → ×100 금지
        var lpct = Math.abs(x.v) <= 1.5 ? r2(x.v * 100) : r2(x.v);
        return { cell: x, pct: { pct: lpct, raw: x.v, basis: 'law-format', tag: '' }, law: true };
      }
      return { cell: x, pct: readPct(x), law: false };
    }
    return null;
  }

  // ────────────────────────────────────────────────────────────── TYPE(타입) 표
  // 아파텔·오피스텔 분양면적표: 머리글이 '타입(호실수)' 또는 '타입(세대수)' 한 열에 타입명과 개수가 함께 있고,
  // 타입 행(전용면적·공급면적) 바로 아래 행(평 환산 행)에 호실수·세대수가 들어 있는 구조.
  // 예) 도봉 K42 '타입(호실수)' K44 'A-type'(/ L44 59.93) / K45 88, K46 'B-type' / K47 44, K62 '계' / K63 132
  function parseUnitTypeTable(sheet, unitHdr, kindWord) {
    var hdr = unitHdr;
    var out = { found: false, headerRow: hdr.r, unitKind: kindWord === '세대수' ? '세대수' : '호실수', cols: {}, rows: [], total: null };
    var cols = out.cols;
    cols.hh = hdr.c; // 타입명 열과 호실수(세대수) 열을 겸한다
    var base = hdr.c;
    cols.commonCols = [];
    for (var rr = hdr.r; rr <= hdr.r + 1; rr++) {
      for (var cc = base + 1; cc <= Math.min(sheet.maxC, base + 14); cc++) {
        var t = textAt(sheet, rr, cc); if (!t) continue;
        var k = stripParen(t);
        if (/전용면적/.test(k) && !cols.exc) cols.exc = cc;
        else if (/공급면적/.test(k) && !cols.supply) cols.supply = cc;
        else if (/계약면적/.test(k) && !cols.contract) cols.contract = cc;
        else if (/벽체공용|벽체|코어공용|복도|계단/.test(k)) cols.commonCols.push(cc);
      }
    }
    if (!cols.exc) return out;
    // 기타공용·주차장 열(공급면적과 계약면적 사이)
    cols.otherCols = [];
    if (cols.supply && cols.contract) {
      for (var cc3 = cols.supply + 1; cc3 < cols.contract; cc3++) {
        var h1 = textAt(sheet, hdr.r, cc3) || '', h2 = textAt(sheet, hdr.r + 1, cc3) || '';
        var hk = nz(h1) + ' ' + nz(h2);
        if (/기타공용|기타공유|지하주차장|주차장|부대시설|복리시설|기계전기|기계,전기/.test(hk)) cols.otherCols.push(cc3);
      }
    }
    if (cols.otherCols.length) cols.other = cols.otherCols[0];
    // 표 제목(예: '■ 오피스텔 분양면적표', '■ 공동주택 분양면적표')
    var title = '';
    for (var ti = 0; ti < sheet.list.length; ti++) {
      var xt = sheet.list[ti]; if (typeof xt.v !== 'string') continue;
      if (xt.r > hdr.r || xt.r < hdr.r - 5) continue;
      if (xt.c < base - 8 || xt.c > base + 6) continue;
      if (/분양면적표/.test(nz(xt.v)) && !/근린생활|근생시설/.test(nz(xt.v))) { title = xt.v.trim(); break; }
    }
    out.tableTitle = title;
    var rows = [];
    var total = null;
    var floorish = 0;
    var prevExc = null;
    for (var r = hdr.r + 1; r <= Math.min(sheet.maxR, hdr.r + 40); r++) {
      var labRaw = textAt(sheet, r, base);
      var labKey = nz(labRaw || '');
      if (/^(계|합계|총계|총괄|소계)$/.test(labKey)) {
        // 가중 합계(전용·공급·계약)는 '계' 행, 호실수 합계는 바로 아래 행에 있는 경우가 많다
        var cnt = numAt(sheet, r, base), cntCell = cnt != null ? addrOf(r, base) : null;
        if (cnt == null) { var cnt2 = numAt(sheet, r + 1, base); if (cnt2 != null) { cnt = cnt2; cntCell = addrOf(r + 1, base); } }
        total = { row: r, label: labRaw, hh: cnt, hhCell: cntCell, exc: numAt(sheet, r, cols.exc),
          supply: cols.supply ? numAt(sheet, r, cols.supply) : null, contract: cols.contract ? numAt(sheet, r, cols.contract) : null };
        break; // 합계 행 이후(평 환산·다른 블록)는 읽지 않는다
      }
      var excCell = cellAt(sheet, r, cols.exc);
      var excR = excCell && isNum(excCell.v) ? excCell.v : null;
      if (excR == null || excR <= 0) continue;
      // v1.3.0: 평 환산 행('(484. py)' 서식) — 이 행 자체가 평 환산 행이면 건너뛴다
      var isPyRow = excCell.w && /py|평/i.test(String(excCell.w)) && !/㎡|m2/i.test(String(excCell.w));
      if (isPyRow) continue;   // 이 행 자체가 평 환산 행(다음 행이 아님) — for 루프가 다음 행으로 넘어간다
      // v1.3.0: 서식 없는 평 환산 행(라벨 없음 + 전적이 앞 행의 평 환산값 ×0.3025)
      var bCell0 = cellAt(sheet, r, base);
      var blankBase = !bCell0 || bCell0.v == null || String(bCell0.v).trim() === '';
      if (blankBase && prevExc != null && Math.abs(excR - prevExc * 0.3025) <= Math.max(0.5, Math.abs(prevExc * 0.3025) * 0.02)) continue;
      // v1.3.0: '타입(호실수)' 열이 층 이름(지하N층/지상N층 — 숫자+서식 ‘...층’)이면 호실수가 아니라 층별 분양표
      var bCell = cellAt(sheet, r, base);
      var isFloorLab = bCell && (typeof bCell.v === 'number' ? ((bCell.w && /층/.test(String(bCell.w))) || (bCell.z && /층/.test(String(bCell.z)))) : /^(지하|지상)?\s*\d+\s*층$/.test(nz(bCell.v)));
      // 타입 행: 호실수(세대수)는 같은 열 바로 아래 행(평 환산 행)에서 읽는다
      var cntR = numAt(sheet, r + 1, base), cntCellR = cntR != null ? addrOf(r + 1, base) : null;
      if (cntR == null && !isFloorLab) { var cntSame = numAt(sheet, r, base); if (cntSame != null) { cntR = cntSame; cntCellR = addrOf(r, base); } }
      if (isFloorLab && cntR == null) floorish++;
      var common = null;
      if (cols.commonCols.length) {
        var cs = 0, cany = false;
        cols.commonCols.forEach(function (cc) { if (cc < (cols.supply || cols.contract || 999)) { var v = numAt(sheet, r, cc); if (v != null) { cs += v; cany = true; } } });
        if (cany) common = cs;
      }
      var otherSum = null;
      if (cols.otherCols.length) {
        var osum = 0, oany = false;
        cols.otherCols.forEach(function (cc4) { var n4 = numAt(sheet, r, cc4); if (n4 != null) { osum += n4; oany = true; } });
        if (oany) otherSum = osum;
      }
      var labNum = numAt(sheet, r, base);
      rows.push({
        row: r, label: isFloorLab ? (typeof bCell.v === 'string' ? bCell.v : (bCell.w || String(bCell.v))).replace(/\s+/g, ' ').trim() : (labRaw || (labNum != null ? String(labNum) : '')),
        hh: cntR == null ? 0 : cntR, hhCell: cntCellR, hhBlank: cntR == null,
        exc: excR, supply: cols.supply ? numAt(sheet, r, cols.supply) : null,
        contract: cols.contract ? numAt(sheet, r, cols.contract) : null, ratio: null, eff: null, common: common, other: otherSum
      });
      if (cntR != null) r++; // 다음 행(평 환산 행)은 건너뛴다
      prevExc = excR;
    }
    out.found = rows.length > 0 && !!total;
    out.rows = rows; out.total = total;
    if (floorish > 0 && rows.length && rows.every(function (x) { return x.hhBlank; })) {
      out.floorSchedule = true;
      rows.forEach(function (x) { x.hhBlank = false; });
    }
    return out;
  }

  // ────────────────────────────────────────────────────────────── v1.2.0 복합용도(주상복합·오피스텔) 확장 파서
  function normUseName(s) {
    var k = nz(s).replace(/^[■\*\-\s]+/, '');
    // v1.3.0: 지식산업센터·기숙사·숙박·물류·공장 계열 용도명
    if (/지식산업센터|지산/.test(k)) {
      if (/제조형|제조/.test(k)) return '지식산업센터(제조형)';
      if (/업무형/.test(k)) return '지식산업센터(업무형)';
      return '지식산업센터';
    }
    if (/^기숙사/.test(k)) return '기숙사';
    if (/^(생활형숙박시설|생활형숙박|숙박시설)$/.test(k)) return '숙박시설';
    if (/^호텔/.test(k)) return '숙박시설';
    if (/^(물류창고|창고시설|창고)$/.test(k)) return '물류창고';
    if (/^(공장|제조형공장|비제조형공장)$/.test(k)) return '공장';
    if (/^(백화점|판매시설)$/.test(k)) return '판매시설';
    if (/^(공동주택|아파트|공동주택및오피스텔)$/.test(k)) return '공동주택';
    if (/^오피스텔/.test(k)) return '오피스텔';
    if (/^업무시설/.test(k)) return '업무시설';
    if (/^판매시설/.test(k)) return '판매시설';
    if (/^(근린생활시설|근생시설|근생)$/.test(k)) return '근린생활시설';
    if (/^숙박시설/.test(k)) return '숙박시설';
    if (/^도시형생활주택/.test(k)) return '도시형생활주택';
    if (/^레지던스/.test(k)) return '레지던스';
    if (/^임대주택/.test(k)) return '임대주택';
    if (/^사회복지시설/.test(k)) return '사회복지시설';
    if (/^문화및집회시설/.test(k)) return '문화및집회시설';
    return null;
  }
  function useNameFromTitle(t) {
    var k = nz(t);
    if (/지식산업센터|지산/.test(k)) {
      if (/제조형/.test(k)) return '지식산업센터(제조형)';
      if (/업무형/.test(k)) return '지식산업센터(업무형)';
      return '지식산업센터';
    }
    if (/기숙사/.test(k)) return '기숙사';
    if (/공동주택|아파트/.test(k)) return '공동주택';
    if (/오피스텔/.test(k)) return '오피스텔';
    if (/레지던스/.test(k)) return '레지던스';
    if (/도시형생활주택/.test(k)) return '도시형생활주택';
    if (/숙박/.test(k)) return '숙박시설';
    if (/판매시설/.test(k)) return '판매시설';
    if (/근린생활|근생/.test(k)) return '근린생활시설';
    if (/임대주택/.test(k)) return '임대주택';
    if (/사회복지/.test(k)) return '사회복지시설';
    return '';
  }
  function isResidentialUse(n) { return n === '공동주택' || n === '도시형생활주택' || n === '임대주택'; }
  function useUnitWord(n, kindWord) {
    if (n === '공동주택' || n === '도시형생활주택' || n === '임대주택') return '세대수';
    if (n === '오피스텔' || n === '레지던스' || n === '숙박시설' || n === '기숙사') return '호실수';
    return kindWord === '호실수' ? '호실수' : '세대수';
  }
  // 아파텔·복합용도 분양면적표 머리글 후보를 모두 찾는다: '타입(호실수/세대수)' 한 셀, 또는 '타입' + 아래행 '(호실수/세대수)'
  function findUnitTypeHeaders(sheet) {
    var out = [];
    for (var i = 0; i < sheet.list.length; i++) {
      var x = sheet.list[i];
      if (typeof x.v !== 'string') continue;
      var k = nz(x.v);
      var m = /^타입[\(\[]?(호실수|세대수|실수)[\)\]]?$/.exec(k);
      if (m) { out.push({ hdr: x, kindWord: m[1] }); continue; }
      if (k === '타입' || k === '타입명') {
        var below = textAt(sheet, x.r + 1, x.c);
        var mb = /^\((호실수|세대수|실수)\)$/.exec(nz(below || ''));
        if (mb) out.push({ hdr: x, kindWord: mb[1], twoRow: true });
      }
    }
    return out;
  }
  // 한 시트의 모든 분양면적표(타입) 표를 파싱한다 (공동주택+오피스텔+판매시설+사회복지시설 등이 한 시트에 공존하는 복합용도 파일)
  function parseTypeTables(sheet) {
    var hdrs = findUnitTypeHeaders(sheet);
    var tables = [];
    hdrs.forEach(function (h) {
      var t;
      try { t = parseUnitTypeTable(sheet, h.hdr, h.kindWord); } catch (e) { t = null; }
      if (t && t.found) {
        t.hdrCell = addrOf(h.hdr.r, h.hdr.c);
        t.useName = useNameFromTitle(t.tableTitle || '');
        tables.push(t);
      }
    });
    return tables;
  }
  function pickMainUnitTable(tables) {
    if (!tables || !tables.length) return null;
    var valid = tables.filter(function (t) { return t.found && t.total && t.total.hh != null && t.total.hh > 0; });
    if (!valid.length) return tables.filter(function (t) { return t.found; })[0] || tables[0];
    var gh = valid.filter(function (t) { return t.useName === '공동주택'; });
    if (gh.length) return gh[0];
    valid.sort(function (a, b) { return (b.total.hh || 0) - (a.total.hh || 0); });
    return valid[0];
  }

  // '용도 | 세대수 | 전용면적 | … | 공급면적' 분양면적표: 용도 블록별(공동주택·오피스텔·업무시설·판매시설·근린생활시설 …) 세대/호실수·면적을 읽는다
  function parseUseTable(sheet) {
    var out = { found: false, headerRow: null, uses: [] };
    var hdr = null;
    for (var i = 0; i < sheet.list.length && !hdr; i++) {
      var x = sheet.list[i];
      if (typeof x.v !== 'string' || nz(x.v) !== '용도') continue;
      var rowCells = sheet.list.filter(function (y) { return y.r === x.r && y.c >= x.c - 1 && y.c <= x.c + 12; });
      var unitsCol = 0, excCol = 0, supplyCol = 0, contractCol = 0, ratioCol = 0;
      rowCells.forEach(function (y) {
        if (typeof y.v !== 'string') return;
        var k = nz(y.v);
        if ((k === '세대수' || k === '호실수') && !unitsCol) unitsCol = y.c;
        if (k === '전용면적' && !excCol) excCol = y.c;
        if (/^공급면적/.test(k) && !supplyCol) supplyCol = y.c;
        if (/^(계약면적|게약면적)$/.test(k) && !contractCol) contractCol = y.c;
        if (k === '비율' && !ratioCol) ratioCol = y.c;
      });
      if (unitsCol && (excCol || supplyCol)) hdr = { cell: x, unitsCol: unitsCol, excCol: excCol, supplyCol: supplyCol, contractCol: contractCol, ratioCol: ratioCol };
    }
    if (!hdr) return out;
    out.found = true; out.headerRow = hdr.cell.r;
    var useCol = hdr.cell.c;
    var uses = [];
    var cur = null;
    var maxR = Math.min(sheet.maxR, hdr.cell.r + 70);
    function pushUse(u, sumRow) {
      if (sumRow) {
        u.totalRow = sumRow;
        u.units = numAt(sheet, sumRow, hdr.unitsCol);
        u.exc = hdr.excCol ? numAt(sheet, sumRow, hdr.excCol) : null;
        u.supply = hdr.supplyCol ? numAt(sheet, sumRow, hdr.supplyCol) : null;
        u.contract = hdr.contractCol ? numAt(sheet, sumRow, hdr.contractCol) : null;
      }
      if (u.units == null && u.accUnits != null) u.units = u.accUnits;
      if (u.exc == null && u.accExc != null) u.exc = u.accExc;
      if (u.supply == null && u.accSupply != null) u.supply = u.accSupply;
      delete u.accUnits; delete u.accExc; delete u.accSupply; delete u._rows;
      if (u.units != null || u.exc != null || u.supply != null) uses.push(u);
    }
    for (var r = hdr.cell.r + 1; r <= maxR; r++) {
      var lab = textAt(sheet, r, useCol);
      var nm = lab ? normUseName(lab) : null;
      if (nm) {
        if (cur) pushUse(cur, null);
        cur = { name: nm, row: r, units: null, exc: null, supply: null, contract: null, totalRow: null, accUnits: null, accExc: null, accSupply: null };
        // 블록 첫 행에 값이 있을 수 있다(세대수·면적 단일 행)
      }
      var isSum = false;
      for (var cc = useCol; cc <= Math.min(sheet.maxC, useCol + 3); cc++) {
        var t = textAt(sheet, r, cc);
        if (t && /^(합\s*계|소\s*계|총\s*계|총계)$/.test(nz(t))) { isSum = true; break; }
      }
      if (isSum) {
        if (cur) { pushUse(cur, r); cur = null; }
        continue;
      }
      if (!cur) continue;
      var uv = numAt(sheet, r, hdr.unitsCol); if (uv != null && uv > 0) cur.accUnits = (cur.accUnits || 0) + uv;
      var ev = hdr.excCol ? numAt(sheet, r, hdr.excCol) : null; if (ev != null && ev > 0) cur.accExc = (cur.accExc || 0) + ev;
      var sv = hdr.supplyCol ? numAt(sheet, r, hdr.supplyCol) : null; if (sv != null && sv > 0) cur.accSupply = (cur.accSupply || 0) + sv;
    }
    if (cur) pushUse(cur, null);
    out.uses = uses;
    out.found = uses.length > 0;
    return out;
  }

  // '용도별 면적' 블록(복합용도 템플릿 A형: E25 '용도별 면적' → F열 용도·G열 면적) +
  // '용도별 면적개요' 표(B형: 구분 | 전용·공용·소계 | 기타공유 | 주차장 — 사업성검토·3 TOWER 등)
  function parseAreaByUse(sheet) {
    var out = { found: false, layout: null, rows: [] };
    var lab = null;
    for (var i = 0; i < sheet.list.length && !lab; i++) {
      var x = sheet.list[i]; if (typeof x.v !== 'string') continue;
      var k = nz(x.v);
      if (/^용도별면적/.test(k)) lab = x;
    }
    if (!lab) return out;
    if (/^용도별면적개요$/.test(nz(lab.v))) {
      var gh = null;
      for (var r = lab.r; r <= Math.min(sheet.maxR, lab.r + 10) && !gh; r++) {
        for (var c = Math.max(1, lab.c - 2); c <= Math.min(sheet.maxC, lab.c + 6); c++) {
          var t = textAt(sheet, r, c); if (t && nz(t) === '구분') { gh = { r: r, c: c }; break; }
        }
      }
      if (gh) {
        var areaCol = 0, excCol = 0, commonCol = 0, subCol = 0, extraCol = 0, parkCol = 0;
        for (var rr = gh.r; rr <= Math.min(sheet.maxR, gh.r + 2); rr++) {
          for (var cc = gh.c; cc <= Math.min(sheet.maxC, gh.c + 18); cc++) {
            var h = textAt(sheet, rr, cc); if (!h) continue; var hk = nz(h);
            if (/^(시설별면적|시설면적)$/.test(hk) && !areaCol) areaCol = cc;
            if (hk === '소계' && !subCol) subCol = cc;
            if (hk === '전용면적' && !excCol) excCol = cc;
            if (hk === '공용면적' && !commonCol) commonCol = cc;
            if (/^(기타공유|기타공용)$/.test(hk) && !extraCol) extraCol = cc;
            if (/^주차장$/.test(hk) && !parkCol) parkCol = cc;
          }
        }
        var valueCol = subCol || areaCol || excCol || commonCol;
        // v1.3.0: 같은 행 오른쪽의 다른 표(지식산업센터 분양면적표 등)의 '전용면적' 머리글을 잡지 않도록 — 소계/시설면적 열 왼쪽만 인정
        if (valueCol && (excCol >= valueCol || commonCol >= valueCol)) {
          var ex2 = 0, co2 = 0;
          for (var rr2 = gh.r; rr2 <= Math.min(sheet.maxR, gh.r + 2); rr2++) {
            for (var cc2 = gh.c; cc2 < valueCol; cc2++) {
              var h2 = textAt(sheet, rr2, cc2); if (!h2) continue; var hk2 = nz(h2);
              if (hk2 === '전용면적' && !ex2) ex2 = cc2;
              if (hk2 === '공용면적' && !co2) co2 = cc2;
            }
          }
          if (ex2) excCol = ex2; else excCol = 0;
          if (co2) commonCol = co2; else commonCol = 0;
        }
        if (valueCol) {
          var rows = [];
          for (var r2 = gh.r + 1; r2 <= Math.min(sheet.maxR, gh.r + 22); r2++) {
            var nm = null, nmCol = 0, isTot = false;
            for (var c2 = Math.max(1, gh.c - 3); c2 < valueCol; c2++) {
              var lt = textAt(sheet, r2, c2); if (!lt) continue;
              var kk = nz(lt);
              if (/^(합\s*계|합계|소\s*계|소계|총\s*계|총계)$/.test(kk)) { isTot = true; nmCol = c2; break; }
              var nn = normUseName(lt); if (nn) { nm = nn; nmCol = c2; }
            }
            if (isTot) break;
            if (!nm) continue;
            var av = numAt(sheet, r2, valueCol); if (av == null) continue;
            if (rows.some(function (x2) { return x2.name === nm; })) continue;
            rows.push({ name: nm, area: av, exc: excCol ? numAt(sheet, r2, excCol) : null, extra: extraCol ? numAt(sheet, r2, extraCol) : null, parking: parkCol ? numAt(sheet, r2, parkCol) : null, cell: addrOf(r2, valueCol), labelCell: addrOf(r2, nmCol) });
          }
          out.layout = 'B'; out.rows = rows; out.found = rows.length > 0;
          return out;
        }
      }
    }
    var seen = {};
    for (var r3 = lab.r; r3 <= Math.min(sheet.maxR, lab.r + 8); r3++) {
      var stop = false;
      for (var cs = Math.max(1, lab.c - 2); cs <= Math.min(sheet.maxC, lab.c + 4); cs++) {
        var ts = textAt(sheet, r3, cs); if (ts && /^(세대수|주차|주차대수|기타)$/.test(nz(ts))) { stop = true; break; }
      }
      if (stop) break;
      for (var c3 = Math.max(1, lab.c - 2); c3 <= Math.min(sheet.maxC, lab.c + 6); c3++) {
        var t3 = textAt(sheet, r3, c3); if (!t3) continue;
        var nm3 = normUseName(t3); if (!nm3 || seen[nm3]) continue;
        var hit = findRight(sheet, r3, c3, 3, 'num'); if (!hit) continue;
        var v3 = toNum(hit.v); if (v3 == null) continue;
        out.rows.push({ name: nm3, area: v3, extra: null, parking: null, cell: addrOf(hit.r, hit.c), labelCell: addrOf(r3, c3) });
        seen[nm3] = 1;
      }
    }
    out.layout = 'A'; out.found = out.rows.length >= 1;
    return out;
  }

  // 용도별 주차대수 블록: '{법정대수}{계획대수}' 헤더 아래 용도별(공동주택·오피스텔·업무시설·판매시설·근린생활시설) 법정/계획 + 합계 행
  function parseParkByUse(sheet) {
    var out = { found: false, rows: [], total: null, lawCol: 0, planCol: 0 };
    var hdr = null;
    for (var i = 0; i < sheet.list.length && !hdr; i++) {
      var x = sheet.list[i]; if (typeof x.v !== 'string') continue;
      if (!/^(법정대수|법정주차대수)$/.test(nz(x.v))) continue;
      var planCell = null;
      for (var cc = x.c + 1; cc <= Math.min(sheet.maxC, x.c + 3); cc++) { var t = textAt(sheet, x.r, cc); if (t && /^(계획대수|계획주차대수)$/.test(nz(t))) { planCell = cc; break; } }
      if (!planCell) continue;
      // 같은 행 왼쪽에 '주차' 라벨(배치도·주차 표), 또는 윗행의 표제에 '주차'(단독 주차산정 시트)가 있는지
      var hasParkLab = false;
      for (var cl = Math.max(1, x.c - 8); cl <= x.c - 1; cl++) { var tt = textAt(sheet, x.r, cl); if (tt && /^(주차|주차대수)$/.test(nz(tt))) { hasParkLab = true; break; } }
      if (!hasParkLab && x.r > 1) {
        for (var ct = 1; ct <= Math.min(sheet.maxC, x.c + 4); ct++) { var tt2 = textAt(sheet, x.r - 1, ct); if (tt2 && nz(tt2).indexOf('주차') >= 0) { hasParkLab = true; break; } }
      }
      if (hasParkLab) hdr = { r: x.r, c: x.c, lawCol: x.c, planCol: planCell };
    }
    if (!hdr) return out;
    out.found = true; out.lawCol = hdr.lawCol; out.planCol = hdr.planCol;
    var curHdrUse = null;
    function flushHdrUse() {
      if (curHdrUse && curHdrUse.any) {
        out.rows.push({ row: curHdrUse.row, name: curHdrUse.name, law: r2(curHdrUse.law), plan: r2(curHdrUse.plan), lawCell: curHdrUse.lawCell || null, planCell: curHdrUse.planCell || null });
      }
      curHdrUse = null;
    }
    for (var r = hdr.r; r <= Math.min(sheet.maxR, hdr.r + 10); r++) {
      var lab = null, nm = null, isTot = false, totStrong = false;
      for (var c2 = Math.max(1, hdr.c - 5); c2 < hdr.c; c2++) {
        var lt = textAt(sheet, r, c2); if (!lt) continue;
        var k2 = nz(lt);
        if (/^(합\s*계|합계|총\s*계|총계|총합계|소\s*계|소계|계획)$/.test(k2)) { isTot = true; if (!lab) lab = lt; if (/^(합\s*계|합계|총\s*계|총계|총합계)$/.test(k2)) totStrong = true; }
        else if (!nm) { var nn = normUseName(lt); if (nn) { nm = nn; lab = lt; } }
      }
      if (r === hdr.r) {
        // 헤더 행 왼쪽에 용도명이 있는 구조(예: 자양5 '공동주택' 라벨이 '법정 대수' 헤더와 같은 행) → 아래 유형행 합산
        if (nm) curHdrUse = { name: nm, law: 0, plan: 0, any: false, row: r, lawCell: null, planCell: null };
        continue;
      }
      if (isTot || nm) {
        flushHdrUse();
        var law = numAt(sheet, r, hdr.lawCol), plan = numAt(sheet, r, hdr.planCol);
        if (law == null && plan == null) continue;
        var entry = { row: r, label: nz(lab || ''), law: law, plan: plan, lawCell: law != null ? addrOf(r, hdr.lawCol) : null, planCell: plan != null ? addrOf(r, hdr.planCol) : null };
        if (isTot) {
          // '합계/총계' 행은 항상 우선하고, '소계/계획' 행은 총계가 아직 없을 때만
          if (totStrong) { out.total = entry; out._totStrong = true; }
          else if (!out.total) out.total = entry;
        } else { entry.name = nm; out.rows.push(entry); }
        continue;
      }
      if (curHdrUse) {
        var lv = numAt(sheet, r, hdr.lawCol), pv = numAt(sheet, r, hdr.planCol);
        if (lv != null) { curHdrUse.law += lv; curHdrUse.any = true; if (!curHdrUse.lawCell) curHdrUse.lawCell = addrOf(r, hdr.lawCol); }
        if (pv != null) { curHdrUse.plan += pv; curHdrUse.any = true; if (!curHdrUse.planCell) curHdrUse.planCell = addrOf(r, hdr.planCol); }
      }
    }
    flushHdrUse();
    delete out._totStrong;
    out.found = out.rows.length > 0;
    return out;
  }

  // v1.3.0: 생활형숙박·호텔·레지던스 '실수(객실수)' 분양면적표
  //  예) O9 용도 | P9 평형 | Q9 실수 | R9 비율 | S9 전용면적 … / O11 생활형숙박시설 | P11 45평형 | Q11 720 | S11 121.22 / P17 합계 720, S17 87,278.40
  function parseRoomTable(sheet) {
    var out = { found: false, headerRow: null, cols: {}, rows: [], total: null };
    var hdr = null;
    for (var i = 0; i < sheet.list.length && !hdr; i++) {
      var x = sheet.list[i]; if (typeof x.v !== 'string') continue;
      var k = nz(x.v);
      if (k !== '실수' && k !== '호실수' && k !== '객실수' && k !== '세대수') continue;
      var rowCells = sheet.list.filter(function (y) { return y.r === x.r && y.c >= x.c - 8 && y.c <= x.c + 14; });
      var hasType = rowCells.some(function (y) { return typeof y.v === 'string' && /평형|타입|타입명/.test(nz(y.v)); });
      var hasExc = rowCells.some(function (y) { return typeof y.v === 'string' && /^전용면적$/.test(nz(y.v)); });
      if (hasType && hasExc) hdr = { r: x.r, c: x.c };
    }
    if (!hdr) return out;
    var cols = out.cols;
    cols.rooms = hdr.c;
    for (var rr = hdr.r; rr <= hdr.r + 1; rr++) {
      for (var cc = Math.max(1, hdr.c - 6); cc <= Math.min(sheet.maxC, hdr.c + 14); cc++) {
        var t = textAt(sheet, rr, cc); if (!t) continue;
        var kk = nz(t);
        if (kk === '전용면적' && !cols.exc) cols.exc = cc;
        if (/^공급면적/.test(kk) && !cols.supply) cols.supply = cc;
        if (/^(비율|세대비율)$/.test(kk) && !cols.ratio) cols.ratio = cc;
        if (/^(용도|평형|타입)$/.test(kk) && !cols.label) cols.label = cc;
      }
    }
    if (!cols.exc) return out;
    if (!cols.label) cols.label = Math.max(1, hdr.c - 2);
    var rows = [], total = null;
    for (var r = hdr.r + 1; r <= Math.min(sheet.maxR, hdr.r + 24); r++) {
      var lab = textAt(sheet, r, cols.label) || '';
      var labK = nz(lab);
      var isTot = false;
      for (var lc = cols.label; lc <= hdr.c; lc++) { var lt = textAt(sheet, r, lc); if (lt && /^(합\s*계|소\s*계|총\s*계|총계|계)$/.test(nz(lt))) { isTot = true; break; } }
      var rm = numAt(sheet, r, cols.rooms), ex = numAt(sheet, r, cols.exc);
      if (isTot) {
        total = { row: r, rooms: rm, exc: ex, cell: rm != null ? addrOf(r, cols.rooms) : null, excCell: ex != null ? addrOf(r, cols.exc) : null };
        if (rm != null || ex != null) break;
        continue;
      }
      if (rm == null && ex == null) continue;
      var labs = [];
      for (var lc2 = cols.label; lc2 < cols.rooms; lc2++) { var lt2 = textAt(sheet, r, lc2); if (lt2) labs.push(lt2.trim()); }
      rows.push({ row: r, label: labs.join(' '), rooms: rm, exc: ex });
    }
    out.found = rows.length > 0 && !!total;
    out.headerRow = hdr.r; out.rows = rows; out.total = total;
    // 전용면적 합계 = Σ(실수×전용) (실수·전용이 있는 행만)
    var calc = 0, any = false;
    rows.forEach(function (rw) { if (rw.rooms != null && rw.exc != null) { calc += rw.rooms * rw.exc; any = true; } });
    out.calcExc = any ? Math.round(calc * 100) / 100 : null;
    return out;
  }

  // 개요 라벨에서 12열 이상 떨어진 '법 정' 라벨(+ 다음 열 %셀)도 읽는다 (예: D22 조경면적 … M22 '법 정' N22 0.15 z:'#%')
  function findLawPctWide(sheet, r, c) {
    var lim = Math.min(sheet.maxC, c + 18);
    for (var cc = c + 8; cc <= lim; cc++) {
      var t = textAt(sheet, r, cc); if (!t) continue;
      if (!/^(법정|법규|법적기준|법정기준|조례)$/.test(nz(t))) continue;
      for (var ck = cc + 1; ck <= Math.min(sheet.maxC, cc + 3); ck++) {
        var x = cellAt(sheet, r, ck);
        if (x && isNum(x.v)) {
          if (x.z && /(㎡|m2|M2|평)/.test(String(x.z))) continue;   // v1.3.0: 법정 '면적(㎡)' 셀은 %가 아니다 (사업성검토 템플릿 K'법 정'→L법정면적→N %)
          var p = readPct(x); if (p && p.pct != null) return { pct: p.pct, cell: addrOf(r, ck), label: t.trim() };
        }
      }
    }
    return null;
  }

  // 다중 입력 시트(입력-주거 / 입력-오피스텔 / 입력-레지던스): '층별세대수' 열의 총계 행(SUM) 읽기
  function inputSheetTotal(sheet) {
    var out = { found: false, total: null, totalCell: null, typeCounts: null };
    var hdr = null, unitCol = 0, floorCol = 0;
    for (var i = 0; i < sheet.list.length && !hdr; i++) {
      var x = sheet.list[i]; if (typeof x.v !== 'string') continue;
      if (nz(x.v) === '층별세대수') {
        var fl = 0;
        for (var cc = x.c + 1; cc <= Math.min(sheet.maxC, x.c + 3); cc++) { var t = textAt(sheet, x.r, cc); if (t && nz(t) === '층') { fl = cc; break; } }
        if (!fl) for (var cl = Math.max(1, x.c - 6); cl < x.c; cl++) { var t2 = textAt(sheet, x.r, cl); if (t2 && nz(t2) === '층') { fl = cl; break; } }
        hdr = { r: x.r, c: x.c }; unitCol = x.c; floorCol = fl;
      }
    }
    if (!hdr) return out;
    // 총계 행: 층 번호가 1인 행 다음 행(관행) 또는 층별세대수 열의 마지막 숫자 행
    var totalRow = null;
    var maxR = Math.min(sheet.maxR, hdr.r + 130);
    if (floorCol) {
      for (var r = hdr.r + 1; r <= maxR; r++) {
        if (numAt(sheet, r, floorCol) === 1) {
          for (var rr = r + 1; rr <= Math.min(maxR, r + 2); rr++) { if (numAt(sheet, rr, unitCol) != null) { totalRow = rr; break; } }
          if (totalRow) break;
        }
      }
    }
    if (!totalRow) {
      for (var r2 = maxR; r2 > hdr.r; r2--) { if (numAt(sheet, r2, unitCol) != null) { totalRow = r2; break; } }
    }
    if (!totalRow) return out;
    out.found = true;
    out.total = numAt(sheet, totalRow, unitCol);
    out.totalCell = addrOf(totalRow, unitCol);
    out.totalRow = totalRow;
    // 타입별 합계(총계 행의 왼쪽 열들: 예 A85=439, B85=451)
    var tcs = {};
    for (var c3 = 1; c3 < unitCol; c3++) { var v3 = numAt(sheet, totalRow, c3); if (v3 != null && v3 > 0) tcs[colName(c3)] = v3; }
    if (Object.keys(tcs).length) out.typeCounts = tcs;
    return out;
  }

  // 단독 층별면적표: 용도 그룹(공동주택·오피스텔·판매시설…) 소계 열의 지상/지하/총계 소계 읽기
  function floorUseSubtotals(sheet) {
    var out = { found: false, groups: [] };
    // 그룹 머리글 행: '공동주택'·'오피스텔' … 등 용도명이 있는 행(보통 8행) + 바로 아래 '전용면적/층공용면적/소계' 행
    var gr = -1, sub = -1;
    for (var i = 0; i < Math.min(sheet.list.length, 600); i++) {
      var x = sheet.list[i]; if (typeof x.v !== 'string') continue;
      var k = nz(x.v);
      if ((k === '공동주택' || k === '오피스텔' || k === '판매시설' || k === '근린생활시설' || k === '업무시설') && x.r <= 30) { if (gr < 0 || x.r < gr) { gr = x.r; } }
    }
    if (gr < 0) return out;
    // 같은 행에 '바닥면적' 이 있는지로 진짜 용도 그룹 머리글인지 확인
    var hasFloorHdr = false;
    for (var c0 = 1; c0 <= Math.min(sheet.maxC, 30); c0++) { var t0 = textAt(sheet, gr, c0); if (t0 && nz(t0) === '바닥면적') hasFloorHdr = true; }
    if (!hasFloorHdr) {
      for (var c0b = 1; c0b <= Math.min(sheet.maxC, 30); c0b++) { var t0b = textAt(sheet, gr, c0b); if (t0b && /^(층별|층)$/.test(nz(t0b))) hasFloorHdr = true; }
    }
    if (!hasFloorHdr) return out;
    sub = gr + 1;
    // 열별 그룹 라벨(병합 고려): 그룹 행에 텍스트가 없으면 왼쪽 그룹명 승계(병합), 또는 merges 조회
    var colGroup = {}, colSub = {};
    var lastG = '';
    for (var c = 1; c <= sheet.maxC; c++) {
      var tg = textAt(sheet, gr, c);
      if (!tg) { var mg = sheet.merges.find(function (m) { return m.r1 <= gr && m.r2 >= gr && m.c1 <= c && m.c2 >= c; }); if (mg) tg = textAt(sheet, mg.r1, mg.c1); }
      if (tg) lastG = nz(tg);
      colGroup[c] = lastG;
      colSub[c] = nz(textAt(sheet, sub, c) || '');
    }
    // 용도 그룹(소계 열이 있는 그룹) 수집
    var groupCols = {};
    Object.keys(colGroup).forEach(function (c) {
      var g = colGroup[c];
      if (!g || colSub[c] !== '소계') return;
      var nm = normUseName(g);
      if (!nm) return;
      if (!groupCols[nm]) groupCols[nm] = +c;
    });
    var names = Object.keys(groupCols);
    if (!names.length) return out;
    // 소계 행: 라벨 열(2~7열)에 '소계' 또는 '합계'가 있는 행
    var sumRows = [];
    for (var r = sub + 1; r <= sheet.maxR; r++) {
      var lab = null;
      for (var lc = 1; lc <= 7; lc++) { var lt = textAt(sheet, r, lc); if (lt && /^(소\s*계|합\s*계|총\s*계|총계)$/.test(nz(lt))) { lab = nz(lt); break; } }
      if (lab) sumRows.push({ r: r, lab: lab });
    }
    if (!sumRows.length) return out;
    // 지상소계 = 첫 '소계', 지하소계 = 그 다음 '소계', 합계 = '합계' 행(없으면 지상+지하)
    var upRow = null, downRow = null, totRow = null;
    sumRows.forEach(function (s) { if (s.lab === '소계') { if (!upRow) upRow = s.r; else if (!downRow) downRow = s.r; } else if (!totRow) totRow = s.r; });
    function sumGroup(col, rows) { var t = 0, any = false; rows.forEach(function (rr) { if (!rr) return; var v = numAt(sheet, rr, col); if (v != null) { t += v; any = true; } }); return any ? t : null; }
    names.forEach(function (nm) {
      var col = groupCols[nm];
      var up = upRow != null ? numAt(sheet, upRow, col) : null;
      var down = downRow != null ? numAt(sheet, downRow, col) : null;
      var tot = totRow != null ? numAt(sheet, totRow, col) : null;
      if (tot == null) { var u = up || 0, d = down || 0; if (up != null || down != null) tot = u + d; }
      out.groups.push({ name: nm, col: col, up: up, down: down, total: tot, colCell: addrOf(gr, col) });
    });
    out.found = out.groups.length > 0;
    out.upRow = upRow; out.downRow = downRow; out.totalRow = totRow; out.headerRow = gr;
    return out;
  }

  function parseTypeTable(sheet) {
    // 아파텔형 '타입(호실수/세대수)' 표가 있으면 우선 처리
    for (var iu = 0; iu < sheet.list.length; iu++) {
      var xu = sheet.list[iu];
      if (typeof xu.v !== 'string') continue;
      var mu = /^타입[\(\[]?(호실수|세대수|실수)[\)\]]?$/.exec(nz(xu.v));
      if (mu) return parseUnitTypeTable(sheet, xu, mu[1]);
    }
    var out = { found: false, headerRow: null, cols: {}, rows: [], total: null };
    // 헤더 행: '세대수' + ('전용면적' 또는 '전용') + ('공급면적' 또는 ' 타입'/'호실수')
    var hdr = null;
    for (var i = 0; i < sheet.list.length && !hdr; i++) {
      var x = sheet.list[i];
      if (typeof x.v !== 'string') continue;
      var k = stripParen(x.v);
      if (k !== '세대수') continue;
      // 같은 행에 전용면적 있는지
      var rowCells = sheet.list.filter(function (y) { return y.r === x.r && y.c >= x.c - 8 && y.c <= x.c + 14; });
      var hasExc = rowCells.some(function (y) { return typeof y.v === 'string' && /^(전용면적|전용)$/.test(stripParen(y.v)); });
      var hasSupply = rowCells.some(function (y) { return typeof y.v === 'string' && /^(공급면적|공급면적\(M2\/PY\)|공급면적\(㎡\)|공급면적)$/.test(stripParen(y.v)) || /^공급면적/.test(String(y.v).replace(/\s+/g, '')); });
      var hasType = rowCells.some(function (y) { return typeof y.v === 'string' && /TYPE|타입|평형/.test(nz(y.v)); });
      if (hasExc && (hasSupply || hasType)) hdr = x;
    }
    if (!hdr) return out;
    out.found = true; out.headerRow = hdr.r;
    // 열 매핑(헤더 행 + 바로 아래 1행의 하위 머리글 포함)
    var cols = out.cols;
    for (var rr = hdr.r; rr <= hdr.r + 1; rr++) {
      for (var cc = Math.max(1, hdr.c - 9); cc <= Math.min(sheet.maxC, hdr.c + 16); cc++) {
        var t = textAt(sheet, rr, cc); if (!t) continue;
        var kk = stripParen(t);
        if (kk === '세대수' && !cols.hh) cols.hh = cc;
        if (kk === '전용면적' && !cols.exc) cols.exc = cc;
        if (/^공급면적/.test(nz(t)) && !cols.supply) cols.supply = cc;
        if ((kk === '계약면적' || /^계약면적/.test(nz(t))) && !cols.contract) cols.contract = cc;
        if ((kk === '세대수비율' || kk === '비율') && !cols.ratio) cols.ratio = cc;
        if ((kk === '전용률' || kk === '전용율') && !cols.eff) cols.eff = cc;
        if (/기타공용|기타공유/.test(kk) && !cols.other) cols.other = cc;
        if (/^주거공용면적$|^공용면적$/.test(kk) && !cols.common) cols.common = cc;
        if (kk === '호실수') cols.rooms = cc;
      }
    }
    if (!cols.hh || !cols.exc) { out.found = false; return out; }
    // 하위 머리글(헤더 다음 행)의 '소계'/'계'/'합계' 열: 주거공용 소계(common)와 기타공용 소계(other)
    (function () {
      var subRow = hdr.r + 1, otherSub = 0;
      for (var cc2 = Math.max(1, hdr.c - 9); cc2 <= Math.min(sheet.maxC, hdr.c + 18); cc2++) {
        var t2 = textAt(sheet, subRow, cc2); if (!t2) continue;
        var k2 = stripParen(t2);
        if (!/^(소계|계|합계)$/.test(k2)) continue;
        if (cols.supply && cc2 < cols.supply) cols.common = cc2;
        else if (cols.contract && cc2 < cols.contract && cc2 > (cols.supply || 0)) otherSub = cc2;
      }
      cols.otherCols = [];
      if (otherSub) { cols.other = otherSub; cols.otherCols = [otherSub]; }
      else if (cols.contract && cols.supply) {
        // 소계 열이 없으면 공급~계약 사이의 '기타공용/기타공유/주차장' 열을 모두 합산
        for (var cc3 = cols.supply + 1; cc3 < cols.contract; cc3++) {
          var h1 = textAt(sheet, hdr.r, cc3) || '', h2 = textAt(sheet, hdr.r + 1, cc3) || '';
          var hk = nz(h1) + ' ' + nz(h2);
          if (/기타공용|기타공유|지하주차장|주차장|부대시설|복리시설|기계전기|기계,전기/.test(hk)) cols.otherCols.push(cc3);
        }
        if (cols.otherCols.length && !cols.other) cols.other = cols.otherCols[0];
      }
    })();
    // 데이터 행: 헤더+1 ~ +25. 라벨열은 헤더의 세대수 열보다 왼쪽(또는 전용면적 왼쪽) 첫 텍스트.
    var labelCol = Math.max(1, cols.hh - 2);
    // 라벨(타입명/용도) 시작 열: 헤더 행에서 '용도·타입·TYPE·평형·구분' 이 있는 가장 오른쪽 열
    var labelStart = 0;
    for (var lh = hdr.r; lh <= hdr.r + 1; lh++) for (var lhc = Math.max(1, hdr.c - 9); lhc < cols.exc; lhc++) {
      var lht = textAt(sheet, lh, lhc); if (!lht) continue;
      if (/^(용도|타입|TYPE|평형|구분|호실수|층|비율)$/i.test(stripParen(lht))) { if (!labelStart || lhc < labelStart) labelStart = lhc; }
    }
    if (!labelStart) labelStart = Math.max(1, cols.exc - 4);
    var rows = [];
    var total = null;
    for (var r = hdr.r + 1; r <= Math.min(sheet.maxR, hdr.r + 26); r++) {
      // 행 라벨: 라벨 열 구간의 첫 텍스트 (합계/소계 라벨은 HEAD_WORDS 여도 놓치지 않는다)
      var lab = null, isTotLab = false;
      for (var lc = labelStart; lc <= Math.min(labelCol + 2, cols.exc - 1); lc++) {
        var lt = textAt(sheet, r, lc); if (!lt) continue;
        if (/^(합\s*계|소\s*계|총\s*계)/.test(nz(lt))) { lab = lt; isTotLab = true; break; }
        if (!lab && !isHeadWord(lt)) lab = lt;
      }
      var hh = numAt(sheet, r, cols.hh);
      var exc = numAt(sheet, r, cols.exc);
      var isTotal = isTotLab || (lab && /^(합\s*계|소\s*계|총\s*계)/.test(nz(lab)));
      if (isTotal) {
        // 합계 행: 세대수 0인 중간 소계(예: '합계(임대)')나 바로 다음 줄에 또 합계가 이어지면 계속 읽는다.
        total = { row: r, label: lab, hh: hh, exc: exc, supply: cols.supply ? numAt(sheet, r, cols.supply) : null,
          contract: cols.contract ? numAt(sheet, r, cols.contract) : null, ratio: cols.ratio ? numAt(sheet, r, cols.ratio) : null };
        var nextIsTotal = false;
        for (var rk = r + 1; rk <= Math.min(sheet.maxR, r + 3); rk++) {
          var lab2 = null; for (var lc2 = labelStart; lc2 <= Math.min(labelCol + 2, cols.exc - 1); lc2++) { var t2 = textAt(sheet, rk, lc2); if (t2) { lab2 = t2; break; } }
          if (lab2 && /^(합\s*계|소\s*계|총\s*계)/.test(nz(lab2))) { nextIsTotal = true; break; }
        }
        if (total.hh == null || total.hh === 0 || nextIsTotal) continue;
        break;
      }
      if (exc == null || exc <= 0) continue;   // 평(pyeong) 환산 음수 행·빈 행 제외
      var otherSum = null;
      if (cols.otherCols && cols.otherCols.length) {
        var osum = 0, oany = false;
        cols.otherCols.forEach(function (cc4) { var n4 = numAt(sheet, r, cc4); if (n4 != null) { osum += n4; oany = true; } });
        if (oany) otherSum = osum;
      }
      rows.push({
        row: r, label: lab || '', hh: hh == null ? 0 : hh, hhCell: cols.hh ? addrOf(r, cols.hh) : null, hhBlank: hh == null,
        exc: exc, supply: cols.supply ? numAt(sheet, r, cols.supply) : null,
        contract: cols.contract ? numAt(sheet, r, cols.contract) : null,
        ratio: cols.ratio ? numAt(sheet, r, cols.ratio) : null, eff: cols.eff ? numAt(sheet, r, cols.eff) : null,
        common: cols.common ? numAt(sheet, r, cols.common) : null, other: otherSum
      });
    }
    out.rows = rows; out.total = total;
    return out;
  }

  // ────────────────────────────────────────────────────────────── 주차대수 블록
  function parseParkBlock(sheet, anchor) {
    var out = { found: false, law: null, plan: null, ground: null, under: null, disabled: null, ev: null, ratio: null, cells: {}, note: '' };
    if (!anchor) return out;
    var r0 = anchor.r, c0 = anchor.c;
    var rEnd = Math.min(sheet.maxR, r0 + 16), cEnd = Math.min(sheet.maxC, c0 + 13);
    var lawHdr = null, planHdr = null;
    for (var r = r0; r <= Math.min(rEnd, r0 + 4); r++) {
      for (var c = Math.max(1, c0 - 1); c <= cEnd; c++) {
        var t = textAt(sheet, r, c); if (!t) continue;
        var k = nz(t);
        if (!lawHdr && /^(법정주차대수|법정대수|법정주차|법정)$/.test(k)) lawHdr = { r: r, c: c };
        if (!planHdr && /^(계획주차대수|계획대수|계획주차|계획)$/.test(k)) planHdr = { r: r, c: c };
      }
    }
    // 값 열: 헤더 셀의 병합 끝 다음 열, 또는 헤더 열 자체, 또는 아래 행에서 숫자가 있는 열
    function valueColOf(hdr, rStart) {
      if (!hdr) return 0;
      var me = mergeEnd(sheet, hdr.r, hdr.c);
      var cand = [hdr.c, hdr.c + 1];
      if (me && me.c2 > hdr.c && me.c2 !== hdr.c + 1) cand.push(me.c2);
      cand.push(hdr.c + 2);
      for (var k = 0; k < cand.length; k++) {
        var cc = cand[k];
        for (var rr = rStart; rr <= Math.min(rEnd, hdr.r + 3); rr++) { var x = cellAt(sheet, rr, cc); if (x && isNum(x.v)) return cc; }
      }
      return hdr.c + 1;
    }
    var lawCol = lawHdr ? valueColOf(lawHdr, lawHdr.r + 1) : 0;
    var planCol = planHdr ? valueColOf(planHdr, planHdr.r + 1) : 0;
    // 헤더가 한쪽만 있거나 없을 때: '법정대수'/'계획대수' 라벨 행에서
    var lawRowCell = null, planRowCell = null;
    for (var r2 = r0; r2 <= rEnd; r2++) {
      for (var c2 = Math.max(1, c0 - 1); c2 <= Math.min(cEnd, c0 + 4); c2++) {
        var tt = textAt(sheet, r2, c2); if (!tt) continue;
        var kk = nz(tt);
        if (!lawRowCell && /^(법정대수|법정주차대수)$/.test(kk) && !(lawHdr && r2 === lawHdr.r)) lawRowCell = { r: r2, c: c2 };
        if (!planRowCell && /^(계획대수|계획주차대수)$/.test(kk) && !(planHdr && r2 === planHdr.r)) planRowCell = { r: r2, c: c2 };
      }
    }
    var numsInRow = function (rr, fromC, toC) {
      var arr = [];
      for (var cc = fromC; cc <= Math.min(sheet.maxC, toC); cc++) { var v = numAt(sheet, rr, cc); if (v != null) arr.push({ c: cc, v: v }); }
      return arr;
    };
    // ── 헤더형: 앵커 행에 '지상/지하/합계'가 열머리글로 있고 값은 바로 아래 행 (구형 .xls '주차대수(전체)') ──
    var hdrCols = {}, headerFound = false;
    for (var hc = Math.max(1, c0); hc <= cEnd; hc++) {
      var ht = textAt(sheet, r0, hc); if (!ht) continue;
      var hk = nz(ht);
      if (hk === '지상') hdrCols.ground = hc;
      else if (hk === '지하') hdrCols.under = hc;
      else if (hk === '합계' || hk === '총계') hdrCols.total = hc;
    }
    if (hdrCols.total && hdrCols.ground && hdrCols.under) {
      var vr = r0 + 1;
      var gv = numAt(sheet, vr, hdrCols.ground), uv = numAt(sheet, vr, hdrCols.under), tv = numAt(sheet, vr, hdrCols.total);
      if (tv != null) {
        out.found = true; headerFound = true;
        if (gv != null) out.ground = { v: gv, cell: addrOf(vr, hdrCols.ground) };
        if (uv != null) out.under = { v: uv, cell: addrOf(vr, hdrCols.under) };
        out.plan = { v: tv, cell: addrOf(vr, hdrCols.total) };
        // 법정 합계: 위쪽 '주차대수 산정' 표의 합계 줄에서 계획과 나란한 다른 숫자를 찾는다
        for (var lr = Math.max(1, r0 - 30); lr <= r0 && !out.law; lr++) {
          var ltxt = null;
          for (var lcx = Math.max(1, c0 - 2); lcx <= cEnd; lcx++) { var tx = textAt(sheet, lr, lcx); if (tx && /^(합\s*계|합계)$/.test(nz(tx))) { ltxt = tx; break; } }
          if (!ltxt) continue;
          var cands = [];
          for (var lc = Math.max(1, c0 - 2); lc <= cEnd; lc++) { var lv = numAt(sheet, lr, lc); if (lv != null) cands.push({ v: lv, c: lc }); }
          var matchIdx = cands.findIndex(function (x) { return Math.abs(x.v - tv) <= 1; });
          if (matchIdx >= 0 && cands.length >= 2) {
            var other = cands.find(function (_, ii) { return ii !== matchIdx; });
            if (other) out.law = { v: other.v, cell: addrOf(lr, other.c) };
          }
        }
      }
    }
    // ── v1.3.0: 가로형 '법 정 | 용도 | 기준 | N대 | 계 획 | N대 | 지상 | 지하' (오피스텔·지산 템플릿 — 의정부민락 등) ──
    if (!out.found && lawHdr && planHdr && (planHdr.c - lawHdr.c) >= 3) {
      var lVals = [], pVals = [];
      for (var hr = lawHdr.r; hr <= Math.min(rEnd, lawHdr.r + 6); hr++) {
        for (var hc1 = lawHdr.c + 1; hc1 < planHdr.c; hc1++) { var lv1 = numAt(sheet, hr, hc1); if (lv1 != null) lVals.push({ v: lv1, r: hr, c: hc1 }); }
        for (var hc2 = planHdr.c + 1; hc2 <= Math.min(cEnd, planHdr.c + 3); hc2++) { var pv1 = numAt(sheet, hr, hc2); if (pv1 != null) pVals.push({ v: pv1, r: hr, c: hc2 }); }
      }
      if (lVals.length && pVals.length) {
        var lTot = lVals[lVals.length - 1], pTot = pVals[pVals.length - 1];
        out.law = { v: lTot.v, cell: addrOf(lTot.r, lTot.c) };
        out.plan = { v: pTot.v, cell: addrOf(pTot.r, pTot.c) };
        out.found = true;
      }
    }
    // ── 합계/총계/계획/소계 행 탐색 ──
    var totalRow = null, planRow = null, etc = [], totalRows = [];
    for (var r3 = r0; r3 <= rEnd; r3++) {
      for (var c3 = Math.max(1, c0 - 1); c3 <= cEnd; c3++) {
        var t3 = textAt(sheet, r3, c3); if (!t3) continue;
        var k3 = nz(t3);
        if (c3 <= c0 + 8) {
          if (/^(합계|총합계|총계|합계액|계)$/.test(k3)) {
            var hasVal = (lawCol && numAt(sheet, r3, lawCol) != null) || (planCol && numAt(sheet, r3, planCol) != null);
            if (c3 >= c0 + 1 && (c3 <= c0 + 4 || hasVal)) totalRows.push(r3);
            if (!totalRow && c3 <= c0 + 4) totalRow = r3;
            continue;
          }
          if (/^(계획|소계)$/.test(k3)) { if (!planRow) planRow = r3; continue; }
        }
        if (/^(지상|지하|장애인|장애인주차|장애인주차면|전기차|전기자동차|나눔카|여성우선|기계식)$/.test(k3)) etc.push({ r: r3, k: k3, c: c3 });
        else if (/지상주차|지하주차|장애인|전기차|나눔카|여성우선/.test(k3)) etc.push({ r: r3, k: k3, c: c3 });
      }
    }
    // v1.3.0: 후보 합계행 중 법정·계획 열이 모두 양수인 행(실제 총계) 우선, 범위는 블록 상단 9행 이내
    if (totalRows.length) {
      var bestTot = null;
      totalRows.forEach(function (rr) {
        if (rr > r0 + 9) return;
        var lv = lawCol ? numAt(sheet, rr, lawCol) : null, pv = planCol ? numAt(sheet, rr, planCol) : null;
        if (!(lv > 0) || !(pv > 0)) return;
        var sc = lv + pv;
        if (!bestTot || sc > bestTot.score) bestTot = { r: rr, score: sc };
      });
      if (bestTot) totalRow = bestTot.r;
    }
    function pickPair(row) {
      if (!row) return null;
      var nums = numsInRow(row, Math.max(1, c0), cEnd);
      if (!nums.length) return null;
      if (lawCol && planCol) {
        var lv = numAt(sheet, row, lawCol), pv = numAt(sheet, row, planCol);
        var lcell = lv != null ? addrOf(row, lawCol) : null, pcell = pv != null ? addrOf(row, planCol) : null;
        if ((lv == null) !== (pv == null)) {
          // 한쪽 열에서 숫자를 못 찾으면 합계 행의 다른 숫자 하나를 나머지 쪽으로 (시흥목감형: 법정 열이 멀리 떨어진 J열)
          var known = pv != null ? planCol : lawCol;
          var others = nums.filter(function (x) { return x.c !== known; });
          if (others.length === 1) { if (lv == null) { lv = others[0].v; lcell = addrOf(row, others[0].c); } else { pv = others[0].v; pcell = addrOf(row, others[0].c); } }
        }
        if (lv != null || pv != null) return { law: lv, plan: pv, lawCell: lcell, planCell: pcell };
      }
      if (nums.length >= 2) return { law: nums[0].v, plan: nums[nums.length - 1].v, lawCell: addrOf(row, nums[0].c), planCell: addrOf(row, nums[nums.length - 1].c) };
      return { law: nums[0].v, plan: nums[0].v, lawCell: addrOf(row, nums[0].c), planCell: addrOf(row, nums[0].c) };
    }
    var tot = headerFound ? null : (pickPair(totalRow) || pickPair(planRow));
    if (tot) {
      out.found = true;
      if (tot.law != null) { out.law = { v: tot.law, cell: tot.lawCell }; }
      if (tot.plan != null) { out.plan = { v: tot.plan, cell: tot.planCell }; }
    }
    // 법정대수/계획대수 행(도봉형: C29 법정대수 D29..F29, D30=SUM; C31 계획대수 D31)
    if (lawRowCell) {
      var rowNums = numsInRow(lawRowCell.r, lawRowCell.c + 1, Math.min(sheet.maxC, lawRowCell.c + 8));
      var nextRow = numsInRow(lawRowCell.r + 1, lawRowCell.c, Math.min(sheet.maxC, lawRowCell.c + 8));
      var sumRow = rowNums.reduce(function (a, x) { return a + x.v; }, 0);
      if (nextRow.length === 1 && Math.abs(nextRow[0].v - sumRow) <= 1 && rowNums.length > 1) {
        out.law = { v: nextRow[0].v, cell: addrOf(lawRowCell.r + 1, nextRow[0].c) };
      } else if (rowNums.length >= 1) {
        out.law = rowNums.length > 1
          ? { v: Math.round(sumRow * 100) / 100, cell: addrOf(lawRowCell.r, rowNums[0].c) + '..' + addrOf(lawRowCell.r, rowNums[rowNums.length - 1].c) }
          : { v: rowNums[0].v, cell: addrOf(lawRowCell.r, rowNums[0].c) };
      }
    }
    if (planRowCell) {
      var pn = numsInRow(planRowCell.r, planRowCell.c + 1, planRowCell.c + 6);
      if (pn.length) out.plan = { v: pn[0].v, cell: addrOf(planRowCell.r, pn[0].c) };
      else { var pn2 = numsInRow(planRowCell.r + 1, planRowCell.c, planRowCell.c + 6); if (pn2.length) out.plan = { v: pn2[0].v, cell: addrOf(planRowCell.r + 1, pn2[0].c) }; }
    }
    // 지상/지하/장애인/전기차
    // v1.3.0: 같은 키('지상'·'지하'·'장애인' 등)의 라벨이 여러 곳(주차표 + 면적표의 '지하' 행 등)일 때는 먼저 나오는 주차표 라벨만 사용
    var seenEtc = {};
    etc = etc.filter(function (E) { if (seenEtc[E.k]) return false; seenEtc[E.k] = 1; return true; });
    etc.forEach(function (E) {
      var val = null, vc = null;
      var leftOfCols = (planCol && E.c < planCol) || (lawCol && E.c < lawCol);
      if ((planCol || lawCol) && leftOfCols) {
        var colTry = [];
        if (planCol && E.c < planCol) colTry.push(planCol);
        if (lawCol && E.c < lawCol) colTry.push(lawCol);
        for (var i = 0; i < colTry.length && val == null; i++) {
          var cc = colTry[i];
          var v = numAt(sheet, E.r, cc); if (v != null) { val = v; vc = addrOf(E.r, cc); }
        }
        if (val == null) {
          var belowV0 = numAt(sheet, E.r + 1, E.c); if (belowV0 != null) { val = belowV0; vc = addrOf(E.r + 1, E.c); }
          else { var rn0 = numsInRow(E.r, E.c + 1, Math.min(sheet.maxC, E.c + 2)); if (rn0.length) { val = rn0[0].v; vc = addrOf(E.r, rn0[0].c); } }
        }
      } else {
        // 헤더 글자 바로 아래 같은 열의 값(구형 .xls '지상/지하/합계' 열머리글, 시흥목감형 N/O열) 우선
        var belowV = numAt(sheet, E.r + 1, E.c);
        if (belowV != null) { val = belowV; vc = addrOf(E.r + 1, E.c); }
        else { var rn2 = numsInRow(E.r, E.c + 1, Math.min(sheet.maxC, E.c + 2)); if (rn2.length) { val = rn2[0].v; vc = addrOf(E.r, rn2[0].c); } }
      }
      if (val == null && /지상주차|지하주차/.test(E.k)) {
        var mt = /(\d+(?:\.\d+)?)/.exec(E.k);
        if (mt) { val = +mt[1]; vc = addrOf(E.r, E.c); }
      }
      if (val == null) return;
      if (E.k === '지상' && out.ground == null) out.ground = { v: val, cell: vc };
      else if (E.k === '지하' && out.under == null) out.under = { v: val, cell: vc };
      else if (/장애인/.test(E.k) && out.disabled == null) out.disabled = { v: val, cell: vc };
      else if (/전기차|나눔카/.test(E.k) && out.ev == null) out.ev = { v: val, cell: vc, note: E.k };
      else if (/지상주차/.test(E.k) && out.ground == null) { var m = /(\d+(?:\.\d+)?)/.exec(E.k); if (m) out.ground = { v: +m[1], cell: vc, fromText: true }; }
      else if (/지하주차/.test(E.k) && out.under == null) { var m2 = /(\d+(?:\.\d+)?)/.exec(E.k); if (m2) out.under = { v: +m2[1], cell: vc, fromText: true }; }
    });
    // 주차 비율(계획/법정) 셀
    for (var r4 = r0; r4 <= rEnd; r4++) for (var c4 = Math.max(1, c0); c4 <= cEnd; c4++) {
      var x4 = cellAt(sheet, r4, c4); if (!x4 || !isNum(x4.v)) continue;
      var p4 = textAt(sheet, r4, c4 - 1) || '';
      if (/주차비율|법정대비/.test(nz(p4)) || (x4.z && /법정대비/.test(x4.z))) { out.ratio = { v: x4.v, cell: addrOf(r4, c4), pct: readPct(x4) }; }
    }
    if (out.law) out.cells.law = out.law.cell;
    if (out.plan) out.cells.plan = out.plan.cell;
    out._dbg = { lawHdr: lawHdr, planHdr: planHdr, lawCol: lawCol, planCol: planCol, totalRow: totalRow, planRow: planRow, lawRowCell: lawRowCell, planRowCell: planRowCell, tot: tot };
    return out;
  }

  // ────────────────────────────────────────────────────────────── 부대복리(시설별) 표
  var AMEN_NAMES = /^(주민공동시설|관리사무소|경로당|어린이집|작은도서관|주민운동시설|어린이놀이터|다함께돌봄(센터)?|경비실|MDF실|방재실|기계전기실|기전실|지하주차장|휴게시설|상가|근린생활시설|노인정|보육시설|주민공동시설등|주민공동시설\(그외\))$/;

  function parseAmenTable(sheet) {
    var out = { found: false, facilities: [], lawCol: 0, planCol: 0, groundCol: 0, underCol: 0, totalCol: 0 };
    // 헤더 탐색: '법정면적' 또는 '법적 규정' 셀 + 오른쪽의 '설치내용'/'계획'/'소계'
    var best = null;
    for (var i = 0; i < sheet.list.length && !best; i++) {
      var x = sheet.list[i]; if (typeof x.v !== 'string') continue;
      var k = nz(x.v);
      if (!/^(법적규정|법적내용|법정면적|법정|법적)$/.test(k)) continue;
      // 같은 행 또는 다음 1행에서 '법적 규정/법정면적'(값) 과 '설치내용/계획/소계' 열 찾기.
      // '법적 내용'은 설명 열이므로 값 열이 따로(법적 규정) 있으면 그쪽을 쓴다.
      var lawCol = 0, lawFallback = /^(법정면적|법적규정)$/.test(k) ? x.c : 0, planCol = 0, groundCol = 0, underCol = 0, totalCol = 0;
      for (var rr = x.r; rr <= Math.min(sheet.maxR, x.r + 1); rr++) {
        for (var cc = x.c; cc <= Math.min(sheet.maxC, x.c + 9); cc++) {
          var t = textAt(sheet, rr, cc); if (!t) continue;
          var kk = nz(t);
          if ((kk === '법정면적' || kk === '법적규정') && !lawCol) lawCol = cc;
          if (/^(설치내용|설치면적|계획면적|계획|소계)$/.test(kk) && !planCol) planCol = cc;
          if (kk === '소계' && !totalCol) totalCol = cc;
          if (kk === '지상' && !groundCol) groundCol = cc;
          if (kk === '지하' && !underCol) underCol = cc;
        }
      }
      if (!lawCol) lawCol = lawFallback;
      if (!lawCol) continue;
      if (totalCol) { planCol = totalCol; }
      if (!planCol) continue;
      // 시설명 행이 아래에 있는지 확인 (헤더 4행 이내에서 1개 이상)
      var hits = 0;
      for (var r2 = x.r + 1; r2 <= Math.min(sheet.maxR, x.r + 6); r2++) {
        for (var c2 = Math.max(1, x.c - 5); c2 <= x.c + 1; c2++) { var nm = textAt(sheet, r2, c2); if (nm && AMEN_NAMES.test(stripParen(nm))) { hits++; break; } }
      }
      if (hits >= 1) best = { hdr: x, lawCol: lawCol, planCol: planCol, totalCol: totalCol, groundCol: groundCol, underCol: underCol };
    }
    if (!best) return out;
    out.found = true;
    out.lawCol = best.lawCol; out.planCol = best.planCol; out.totalCol = best.totalCol || best.planCol;
    out.groundCol = best.groundCol; out.underCol = best.underCol;
    // 시설 행 수집
    var seen = {};
    for (var r = best.hdr.r + 1; r <= Math.min(sheet.maxR, best.hdr.r + 40); r++) {
      var name = null, nameCol = 0;
      for (var c3 = Math.max(1, best.lawCol - 5); c3 < best.lawCol; c3++) {
        var nm = textAt(sheet, r, c3);
        if (nm && AMEN_NAMES.test(stripParen(nm)) && !/^(합계|소계|총계)$/.test(nz(nm))) { name = nm; nameCol = c3; }
      }
      if (!name) continue;
      var key = stripParen(name).replace(/\(.*\)/, '');
      if (seen[r + ',' + key]) continue; seen[r + ',' + key] = 1;
      var lawCell = cellAt(sheet, r, out.lawCol), planCell = cellAt(sheet, r, out.planCol);
      var law = lawCell && isNum(lawCell.v) ? lawCell.v : null;
      var plan = planCell && isNum(planCell.v) ? planCell.v : null;
      var ground = out.groundCol ? numAt(sheet, r, out.groundCol) : null;
      var under = out.underCol ? numAt(sheet, r, out.underCol) : null;
      var total = out.totalCol ? numAt(sheet, r, out.totalCol) : null;
      if (law == null && plan == null && total == null && ground == null && under == null) continue;
      out.facilities.push({ name: key, row: r, law: law, plan: plan, ground: ground, under: under, total: total,
        cells: { law: addrOf(r, out.lawCol), plan: addrOf(r, out.planCol) } });
    }
    if (!out.facilities.length) out.found = false;
    return out;
  }

  // ────────────────────────────────────────────────────────────── 층별 면적표(시트 내장형 포함)
  function floorColLabel(sheet, hdrRow, c) {
    // 내장 층별표의 열 머리글(그룹 + 소계 등): 예 "공동주택 소계", "근린생활시설 소계", "바닥면적"
    var parts = [];
    for (var rr = hdrRow; rr >= Math.max(1, hdrRow - 2); rr--) {
      var x = textAt(sheet, rr, c);
      if (!x) {
        var mm = sheet.merges.find(function (m) { return m.r1 <= rr && m.r2 >= rr && m.c1 <= c && m.c2 >= c; });
        if (mm) x = textAt(sheet, mm.r1, mm.c1);
      }
      if (!x && rr === hdrRow) {
        for (var cl = c - 1; cl >= Math.max(1, c - 6); cl--) { var t = textAt(sheet, rr, cl); if (t) { x = t; break; } }
      }
      if (x) { var tx = String(x).trim(); if (tx && parts.indexOf(tx) < 0) parts.push(tx); }
    }
    return parts.join(' ');
  }

  // 단독 층별면적표 시트: 합계·소계 행의 후보값과 층 범위를 읽는다 (R-EX-12 정밀 비교용)
  function floorSheetDetail(sheet) {
    var out = { rows: [], candidates: [], labelMaxFloor: null };
    var seenRow = {};
    sheet.list.forEach(function (x) {
      if (typeof x.v !== 'string') return;
      var mF = /^(\d+)\s*F$/i.exec(String(x.v).trim());
      if (mF) { var nf = +mF[1]; if (nf <= 200 && (out.labelMaxFloor == null || nf > out.labelMaxFloor)) out.labelMaxFloor = nf; }
    });
    for (var i = 0; i < sheet.list.length; i++) {
      var x = sheet.list[i]; if (typeof x.v !== 'string' || x.c > 26) continue;
      var k = nz(x.v);
      if (!/^(합계|총계|소계)$/.test(k)) continue;
      if (seenRow[x.r]) continue;
      var vals = [];
      for (var cc = 1; cc <= sheet.maxC; cc++) { var v = numAt(sheet, x.r, cc); if (v != null) vals.push({ c: cc, v: v, cell: addrOf(x.r, cc) }); }
      if (!vals.length) continue;
      seenRow[x.r] = 1;
      out.rows.push({ row: x.r, label: x.v.trim(), vals: vals });
      vals.forEach(function (vv) { out.candidates.push({ v: vv.v, cell: vv.cell, row: x.r, col: vv.c, label: x.v.trim() }); });
    }
    out.floorStatsFor = function (col, endRow) {
      var n = 0, maxF = null, minF = null, sum = 0;
      for (var r = 1; r < endRow; r++) {
        var v = numAt(sheet, r, col); if (v == null || v <= 0) continue;
        // 소계·합계 행은 층별 면적이 아니므로 제외
        var isTotalRow = false;
        for (var lc = 1; lc <= Math.min(sheet.maxC, 26); lc++) { var lt = textAt(sheet, r, lc); if (lt && /^(합계|총계|소계)$/.test(nz(lt))) { isTotalRow = true; break; } }
        if (isTotalRow) continue;
        n++; sum += v;
        var fl = null;
        for (var c = 1; c < Math.min(col, 30); c++) { var t = textAt(sheet, r, c); if (t) { var m = /^(\d+)\s*(?:F|층)$/i.exec(String(t).trim()); if (m) { fl = +m[1]; break; } } }
        if (fl == null) for (var c2 = 1; c2 < Math.min(col, 30); c2++) { var nv = numAt(sheet, r, c2); if (nv != null && Math.floor(nv) === nv && nv >= 1 && nv <= 120) { fl = nv; break; } }
        if (fl != null) { if (maxF == null || fl > maxF) maxF = fl; if (minF == null || fl < minF) minF = fl; }
      }
      return { n: n, maxF: maxF, minF: minF, sum: r2(sum) };
    };
    return out;
  }

  function parseFloorTable(sheet, allowStandalone) {
    // 헤더 '바닥면적' 열과 '지상소계/지하소계/총계' 행을 찾는다 (통합개요 내장형: 도봉·춘천)
    var out = { found: false };
    var headCell = null;
    for (var i = 0; i < sheet.list.length && !headCell; i++) {
      var x = sheet.list[i]; if (typeof x.v !== 'string') continue;
      if (nz(x.v) === '바닥면적') headCell = x;
    }
    if (headCell) {
      var col = headCell.c;
      var up = null, down = null, total = null, heightUp = null, heightDown = null, heightTotal = null;
      var upParts = null, downParts = null;
      // 층고 헤더 열
      var hCol = 0;
      for (var cc = headCell.c + 1; cc <= Math.min(sheet.maxC, headCell.c + 8); cc++) { var t = textAt(sheet, headCell.r, cc); if (t && /층고/.test(nz(t))) { hCol = cc; break; } }
      for (var r = headCell.r + 1; r <= Math.min(sheet.maxR, headCell.r + 60); r++) {
        var lab = null, lc = 0;
        for (var c2 = Math.max(1, col - 20); c2 <= col; c2++) { var t2 = textAt(sheet, r, c2); if (t2 && /^(지상소계|지하소계|총\s*계|총계|합\s*계|합계|소\s*계)$/.test(nz(t2))) { lab = nz(t2); lc = c2; } }
        if (!lab) continue;
        var v = numAt(sheet, r, col);
        if (v == null) continue;
        if (/지상/.test(lab) && !up) {
          up = { v: v, cell: addrOf(r, col) };
          upParts = [];
          for (var pc = 1; pc < col; pc++) { var pv = numAt(sheet, r, pc); if (pv != null) upParts.push({ v: pv, cell: addrOf(r, pc), label: floorColLabel(sheet, headCell.r, pc) }); }
        } else if (/지하/.test(lab) && !down) {
          down = { v: v, cell: addrOf(r, col) };
          downParts = [];
          for (var pc2 = 1; pc2 < col; pc2++) { var pv2 = numAt(sheet, r, pc2); if (pv2 != null) downParts.push({ v: pv2, cell: addrOf(r, pc2), label: floorColLabel(sheet, headCell.r, pc2) }); }
        } else if (/총|합/.test(lab) && !total) { total = { v: v, cell: addrOf(r, col) }; if (hCol) { heightTotal = numAt(sheet, r, hCol); } }
      }
      if (up || down) { out.found = true; out.up = up; out.down = down; out.total = total; out.upParts = upParts; out.downParts = downParts; out.heightTotal = heightTotal; out.col = col; out.headerCell = addrOf(headCell.r, headCell.c); }
    }
    if (!out.found && allowStandalone) {
      // 별도 층별면적표 시트: '층별 합계' 또는 '바닥면적' 헤더
      var hc = null, hName = '';
      for (var i2 = 0; i2 < sheet.list.length && !hc; i2++) {
        var y = sheet.list[i2]; if (typeof y.v !== 'string' || y.r > 30) continue;
        var k = nz(y.v);
        if (k === '바닥면적' || k === '층별합계') { hc = y; hName = k; break; }
      }
      if (!hc) return out;
      // 합계 행
      for (var r2 = hc.r + 1; r2 <= sheet.maxR; r2++) {
        var l2 = textAt(sheet, r2, 2) || textAt(sheet, r2, 1) || textAt(sheet, r2, 3) || textAt(sheet, r2, 4);
        if (l2 && /^(합\s*계|합계|총\s*계|총계|소\s*계|소계)$/.test(nz(l2))) {
          var v2 = numAt(sheet, r2, hc.c);
          if (v2 != null) { out.found = true; out.total = { v: v2, cell: addrOf(r2, hc.c) }; out.headerCell = addrOf(hc.r, hc.c); out.col = hc.c; out.kind = 'standalone'; return out; }
        }
      }
    }
    return out;
  }

  // ────────────────────────────────────────────────────────────── 시트 하나 → 개요 레코드
  function parseOverview(sheet, ctx) {
    var rec = { sheet: sheet.name, fields: {}, cells: {}, extended: false, aliasesUsed: [], labelMaxCol: 0 };
    var F = rec.fields, C = rec.cells;
    function setField(key, cell, val, tag) { if (val == null || val === '') return false; F[key] = val; C[key] = cell ? addrOf(cell.r, cell.c) : null; if (tag) rec.tags = Object.assign(rec.tags || {}, { [key]: tag }); return true; }
    function firstLabel(regex, opts) {
      var hits = findLabelCells(sheet, regex, opts && opts.maxCol, opts && opts.rowMax);
      if (!hits.length) return null;
      // 라벨 열이 왼쪽일수록, 위쪽일수록 우선
      hits.sort(function (a, b) { return (a.c - b.c) || (a.r - b.r); });
      return hits[0];
    }
    var maxLabelCol = 12;
    // 텍스트 라벨
    function takeText(key, regex, maxCols) {
      var h = firstLabel(regex, { maxCol: maxCols || maxLabelCol });
      if (!h) { 
        // '사업명' 등이 라벨 열 밖에 있으면 sheet 전체에서(단, 시트 제목 첫 행 등)
        return false;
      }
      var hit = findRight(sheet, h.r, h.c, 6, 'text');
      if (!hit) hit = findBelow(sheet, h.r, h.c, 1, 'text');
      if (!hit) return false;
      var v = String(hit.v).replace(/\s+/g, ' ').trim();
      if (!v || /^[-·]+$/.test(v)) return false;
      rec.labelMaxCol = Math.max(rec.labelMaxCol, h.c);
      if (h.c > 4) rec.extended = true;
      return setField(key, hit, v);
    }
    takeText('name', ALIAS.name, maxLabelCol);
    if (!rec.fields.name) {   // 제목 줄(1~3행)의 긴 문자열을 사업명 대신 사용
      for (var it = 0; it < sheet.list.length; it++) {
        var xt = sheet.list[it]; if (xt.r > 3) break;
        if (typeof xt.v === 'string' && xt.v.length >= 6 && xt.v.length <= 60 && !/^■|단위|설계개요$|면적표|^-+$/.test(xt.v.trim())) { rec.fields.name = xt.v.trim(); rec.cells.name = addrOf(xt.r, xt.c); rec.nameFromTitle = true; break; }
      }
    }
    takeText('addr', ALIAS.addr, maxLabelCol);
    takeText('zone', ALIAS.zone, maxLabelCol);
    takeText('use', ALIAS.use, 6);
    takeText('struc', ALIAS.struc, 8);

    // 대지면적 블록
    var siteL = firstLabel(ALIAS.site, { maxCol: maxLabelCol, rowMax: 40 });
    if (siteL) {
      rec.labelMaxCol = Math.max(rec.labelMaxCol, siteL.c); if (siteL.c > 4) rec.extended = true;
      var sb = parseSiteBlock(sheet, siteL);
      rec.site = sb;
      if (sb.gross) { F.site = sb.gross.v; C.site = sb.gross.cell; }
      if (sb.deducted) { F.deducted = sb.deducted.v; C.deducted = sb.deducted.cell; }
      if (sb.useArea) { F.useArea = sb.useArea.v; C.useArea = sb.useArea.cell; }
      if (sb.gross && sb.useArea && sb.gross.v !== sb.useArea.v) F.siteDefsDiffer = true;
      rec.siteLabel = sb.labelCell;
    }

    // 건축면적
    var bldL = firstLabel(ALIAS.bld, { maxCol: maxLabelCol, rowMax: 60 });
    if (bldL) {
      rec.labelMaxCol = Math.max(rec.labelMaxCol, bldL.c); if (bldL.c > 4) rec.extended = true;
      var bh = findRight(sheet, bldL.r, bldL.c, 6, 'num') || findBelow(sheet, bldL.r, bldL.c, 2, 'num');
      if (bh) setField('bld', bh, toNum(bh.v));
    }
    // v1.3.0: '건축면적' 라벨이 여러 곳(상단 작업값·개요표)일 때 후보 모두 저장 — 건폐율 역산과 맞는 후보를 고른다
    rec.bldHits = [];
    findLabelCells(sheet, ALIAS.bld, maxLabelCol, 60).forEach(function (h) {
      var hit = findRight(sheet, h.r, h.c, 6, 'num') || findBelow(sheet, h.r, h.c, 2, 'num');
      if (hit) { var v = toNum(hit.v); if (v != null) rec.bldHits.push({ v: v, cell: addrOf(hit.r, hit.c) }); }
    });

    // 연면적 가족
    var areaTags = [];
    // 직접 라벨(지상연면적/지하연면적/총연면적/용적률산정면적)
    [['gfaUp', /^(지상연면적|연면적\(지상\)|연면적지상)$/], ['gfaDown', /^(지하연면적|연면적\(지하\)|연면적지하)$/],
     ['gfa', /^(총연면적|연면적합계|총연면적합계|전체연면적)$/], ['farArea', ALIAS.farArea]].forEach(function (pair) {
      var h = firstLabel(pair[1], { maxCol: maxLabelCol, rowMax: 80 });
      if (!h) return;
      rec.labelMaxCol = Math.max(rec.labelMaxCol, h.c); if (h.c > 4) rec.extended = true;
      var hit = findRight(sheet, h.r, h.c, 6, 'num') || findBelow(sheet, h.r, h.c, 2, 'num');
      if (hit) setField(pair[0], hit, toNum(hit.v));
    });
    // '연면적' 라벨 블록 (세로쓰기 '연/면/적' 포함: C15='연'·C16='면'·C17='적')
    var gfaL = firstLabel(/^(연면적)$/, { maxCol: maxLabelCol, rowMax: 80 });
    if (!gfaL) {
      for (var iv = 0; iv < sheet.list.length && !gfaL; iv++) {
        var xv = sheet.list[iv]; if (xv.r > 70 || typeof xv.v !== 'string') continue;
        if (nz(xv.v) !== '연') continue;
        if (nz(textAt(sheet, xv.r + 1, xv.c) || '') === '면' && nz(textAt(sheet, xv.r + 2, xv.c) || '') === '적') gfaL = xv;
      }
    }
    if (gfaL) {
      rec.labelMaxCol = Math.max(rec.labelMaxCol, gfaL.c); if (gfaL.c > 4) rec.extended = true;
      var ab = parseAreaBlock(sheet, gfaL);
      rec.areaBlock = ab;
      if (F.gfaUp == null && ab.up) { F.gfaUp = ab.up.v; C.gfaUp = ab.up.cell; }
      if (F.gfaDown == null && ab.down) { F.gfaDown = ab.down.v; C.gfaDown = ab.down.cell; }
      if (F.gfa == null && ab.total) { F.gfa = ab.total.v; C.gfa = ab.total.cell; }
    }
    // 지상연면적/지하연면적 라벨이 '연 면 적' 라벨 없이 있는 경우(도봉·춘천) 는 위 직접 라벨에서 이미 처리

    // 건폐율·용적률
    var bcrL = firstLabel(ALIAS.bcr, { maxCol: 8, rowMax: 80 });
    if (bcrL) {
      var bh2 = findRight(sheet, bcrL.r, bcrL.c, 4, 'num') || findBelow(sheet, bcrL.r, bcrL.c, 2, 'num');
      if (bh2) {
        var p = readPct(bh2);
        if (p) { F.bcr = p.pct; C.bcr = addrOf(bh2.r, bh2.c); rec.bcrPct = p; }
      }
      var lawTxt = bcrL.r; // 라벨 자체에 '(30%이하)'가 있을 수 있음
      var mSelf = /\((\d+(?:\.\d+)?)\s*%\s*이하\)/.exec(String(bcrL.v));
      if (mSelf) { F.bcrLaw = +mSelf[1]; C.bcrLaw = addrOf(bcrL.r, bcrL.c); rec.bcrLawText = bcrL.v; }
      else { var lw = findLawLimit(sheet, bcrL.r, bcrL.c, 'bcr'); if (lw.value != null) { F.bcrLaw = lw.value; C.bcrLaw = lw.cell; rec.bcrLawText = lw.text; rec.bcrLawTag = lw.tag; } }
    }
    // 서식(z)에 '건폐율'/'용적률' 이 적힌 법정 상한 셀 (예: C28=60 z:"건폐율(60%이하)") + 같은 행 계획 비율
    ['bcr', 'far'].forEach(function (key) {
      var word = key === 'bcr' ? '건폐율' : '용적률';
      if (F[key] != null && F[key + 'Law'] != null) return;
      for (var iz = 0; iz < sheet.list.length; iz++) {
        var xz = sheet.list[iz];
        if (xz.r > 80 || !xz.z || xz.z.indexOf(word) < 0 || !isNum(xz.v)) continue;
        var mz = /(\d+(?:\.\d+)?)/.exec(xz.z.replace(/"/g, ''));
        if (F[key + 'Law'] == null) { F[key + 'Law'] = isNum(xz.v) ? xz.v : (mz ? +mz[1] : null); C[key + 'Law'] = addrOf(xz.r, xz.c); rec[key + 'LawText'] = xz.z; }
        // 같은 행 오른쪽에서 % 서식 계획값
        if (F[key] == null) {
          for (var cz = xz.c + 1; cz <= Math.min(sheet.maxC, xz.c + 8); cz++) {
            var yz = cellAt(sheet, xz.r, cz);
            if (yz && isNum(yz.v) && yz.z && yz.z.indexOf('%') >= 0) { var pz = readPct(yz); if (pz) { F[key] = pz.pct; C[key] = addrOf(yz.r, yz.c); rec[key + 'Pct'] = pz; } break; }
          }
        }
        break;
      }
    });
    var farL = firstLabel(ALIAS.far, { maxCol: 8, rowMax: 80 });
    if (farL) {
      var fh = findRight(sheet, farL.r, farL.c, 4, 'num') || findBelow(sheet, farL.r, farL.c, 2, 'num');
      if (fh) {
        var p2 = readPct(fh);
        if (p2) { F.far = p2.pct; C.far = addrOf(fh.r, fh.c); rec.farPct = p2; }
      }
      var mSelf2 = /\((\d+(?:\.\d+)?)\s*%\s*이하\)/.exec(String(farL.v));
      if (mSelf2) { F.farLaw = +mSelf2[1]; C.farLaw = addrOf(farL.r, farL.c); rec.farLawText = farL.v; }
      else { var lw2 = findLawLimit(sheet, farL.r, farL.c, 'far'); if (lw2.value != null) { F.farLaw = lw2.value; C.farLaw = lw2.cell; rec.farLawText = lw2.text; rec.farLawTag = lw2.tag || ''; if (lw2.all) rec.farLawAll = lw2.all; } }
    }

    // 높이
    var hL = firstLabel(ALIAS.height, { maxCol: 8, rowMax: 80 });
    if (hL) {
      var hh2 = findRight(sheet, hL.r, hL.c, 5, 'num') || findBelow(sheet, hL.r, hL.c, 2, 'num');
      if (hh2) setField('height', hh2, toNum(hh2.v));
    }
    // 텍스트 '최고높이: 87m 이하' 탐지
    if (F.height == null) {
      for (var i = 0; i < sheet.list.length; i++) {
        var x = sheet.list[i]; if (typeof x.v !== 'string' || x.r > 60) continue;
        var m = /최고\s*높이\s*[:：]?\s*(\d+(?:\.\d+)?)\s*m/.exec(nz(x.v));
        if (m && nz(x.v).indexOf('법정') < 0) { F.height = +m[1]; C.height = addrOf(x.r, x.c); rec.heightFromText = true; break; }
        var m2 = /최고\s*높이\s*[:：]?\s*(\d+(?:\.\d+)?)\s*m\s*이하/.exec(x.v);
        if (m2) { F.heightLaw = +m2[1]; C.heightLaw = addrOf(x.r, x.c); rec.heightLawText = x.v.trim(); }
      }
    }
    if (F.heightLaw == null) {
      for (var i2 = 0; i2 < sheet.list.length; i2++) {
        var x2 = sheet.list[i2]; if (typeof x2.v !== 'string' || x2.r > 60) continue;
        var m3 = /최고\s*높이\s*[:：]?\s*(\d+(?:\.\d+)?)\s*m\s*이하/.exec(x2.v);
        if (m3) { F.heightLaw = +m3[1]; C.heightLaw = addrOf(x2.r, x2.c); rec.heightLawText = x2.v.trim(); break; }
      }
    }

    // 규모(층수)
    var scL = firstLabel(ALIAS.scale, { maxCol: 8, rowMax: 60 });
    if (scL) {
      rec.labelMaxCol = Math.max(rec.labelMaxCol, scL.c);
      var scTxt = null;
      var scParts = [];
      for (var cc = scL.c + 1; cc <= Math.min(sheet.maxC, scL.c + 10); cc++) {
        var t = textAt(sheet, scL.r, cc);
        if (t && !/법규|법정|이하|이상|초과|미만|최고높이/.test(t) && /(지상|지하)\s*\d+\s*(층|F)/.test(t)) scParts.push(t);
      }
      if (scParts.length) scTxt = scParts.join(' ');
      if (scTxt) { var sc = parseScaleText(scTxt); if (sc.floors) F.floors = sc.floors; if (sc.basements) F.basements = sc.basements; C.scale = addrOf(scL.r, scL.c); rec.scaleText = scTxt; }
      if (F.floors == null && F.basements == null) {
        // 숫자 두 칸(지하, 지상) 또는 텍스트가 다른 행에 있는 경우(기장군 I17 '지상29층')
        var ns = [];
        for (var cc2 = scL.c + 1; cc2 <= Math.min(sheet.maxC, scL.c + 8); cc2++) { var n2 = numAt(sheet, scL.r, cc2); if (n2 != null && n2 >= 1 && n2 <= 200) ns.push({ v: n2, c: cc2 }); }
        if (ns.length >= 2 && ns[0].v <= 8 && ns[1].v > ns[0].v) { F.basements = ns[0].v; F.floors = ns[1].v; }
        else if (ns.length >= 2 && ns[1].v <= 10 && ns[0].v > ns[1].v) { F.floors = ns[0].v; F.basements = ns[1].v; }
        else {
          // 같은 행 오른쪽 어디든 '지상N층' 텍스트
          for (var cc3 = scL.c + 1; cc3 <= Math.min(sheet.maxC, scL.c + 10); cc3++) {
            var t3 = textAt(sheet, scL.r, cc3); if (!t3) continue;
            var upM = /지상\s*(\d+)\s*(?:층|F)?/.exec(t3); if (upM && F.floors == null) F.floors = +upM[1];
            var dnM = /지하\s*(\d+)\s*(?:층|F)?/.exec(t3); if (dnM && F.basements == null) F.basements = +dnM[1];
          }
          if (F.basements == null && ns.length >= 1 && ns[0].v <= 30) F.basements = ns[0].v;
        }
      } else if (F.basements == null) {
        // '지상N층' 텍스트만 있고 왼쪽에 지하층수 숫자만 있는 경우(기장군 G17=2, I17='지상29층')
        for (var cc4 = scL.c + 1; cc4 <= Math.min(sheet.maxC, scL.c + 8); cc4++) { var n4 = numAt(sheet, scL.r, cc4); if (n4 != null && n4 >= 1 && n4 <= 8) { F.basements = n4; break; } }
      }
    }
    // 규모 라벨이 따로 없고 '지하N층, 지상M층' 텍스트가 어디든(첫 30행)
    if (F.floors == null) {
      for (var i3 = 0; i3 < sheet.list.length; i3++) {
        var x3 = sheet.list[i3]; if (typeof x3.v !== 'string' || x3.r > 40) continue;
        if (!/지상\s*\d+\s*(층|F)/.test(x3.v) || /초과|이하|미만/.test(x3.v)) continue;
        var sc2 = parseScaleText(x3.v);
        if (sc2.floors) { F.floors = sc2.floors; if (F.basements == null && sc2.basements) F.basements = sc2.basements; C.scale = addrOf(x3.r, x3.c); rec.scaleText = x3.v.trim(); break; }
      }
    }

    // 세대수(라벨)
    var hhL = firstLabel(ALIAS.hh, { maxCol: maxLabelCol, rowMax: 80 });
    if (hhL) {
      rec.labelMaxCol = Math.max(rec.labelMaxCol, hhL.c); if (hhL.c > 4) rec.extended = true;
      var hhit = findRight(sheet, hhL.r, hhL.c, 5, 'num') || findBelow(sheet, hhL.r, hhL.c, 2, 'num');
      if (hhit) setField('hh', hhit, toNum(hhit.v));
    }

    // TYPE 표 — v1.2.0: 다중 분양면적표(공동주택+오피스텔+판매시설+사회복지시설 등 공존) 전수 파싱
    var unitTables = parseTypeTables(sheet);
    var tt = null;
    // 복합용도(다중 표)는 세대·호실수가 양수인 표가 둘 이상일 때만 — 빈 껍데기 표·0인 표로 v1.1 단일 표 분류를 바꾸지 않는다
    var validUnitTables = unitTables.filter(function (ut) { return ut.found && ut.total && ut.total.hh != null && ut.total.hh > 0; });
    var isMultiTable = unitTables.length > 1 && validUnitTables.length >= 1;
    if (unitTables.length) {
      tt = pickMainUnitTable(unitTables);
      rec.unitTables = unitTables.map(function (ut) {
        return { title: ut.tableTitle || '', useName: ut.useName || '', hdrCell: ut.hdrCell || null, unitKind: useUnitWord(ut.useName || '', ut.unitKind),
          hh: ut.total && ut.total.hh != null ? ut.total.hh : null, hhCell: ut.total && ut.total.hhCell ? ut.total.hhCell : null,
          exc: ut.total ? ut.total.exc : null, supply: ut.total ? ut.total.supply : null, contract: ut.total ? ut.total.contract : null, rows: ut.rows.length };
      });
    } else {
      tt = parseTypeTable(sheet);
    }
    if (tt && tt.found) {
      rec.types = tt;
      var ttUseName = tt.useName || useNameFromTitle(tt.tableTitle || '');
      if (ttUseName) tt.useName = ttUseName;
      if (ttUseName === '기숙사') tt.unitKind = '호실수';   // v1.3.0: 기숙사 분양면적표의 '세대수'는 기숙사 호실수
      if (tt.unitKind) {
        // 복합용도(다중 표): 표제 기준 용도 분류 — 공동주택=세대수, 오피스텔·레지던스=호실수. 단일 표는 v1.1 머리글 기준 유지
        if (isMultiTable) tt.unitKind = useUnitWord(tt.useName || '', tt.unitKind);
        rec.unitKind = tt.unitKind;
        if (tt.tableTitle) rec.unitTableTitle = tt.tableTitle;
        if (tt.total && tt.total.hh != null && !tt.floorSchedule) {
          var uCell = tt.total.hhCell || addrOf(tt.total.row, tt.cols.hh);
          F.units = tt.total.hh; C.units = uCell; F.unitsKind = tt.unitKind;
          if (tt.unitKind === '호실수') {
            if (ttUseName === '기숙사') { F.dormUnits = tt.total.hh; C.dormUnits = uCell; rec.dormTable = true; }
            else { F.officetelUnits = tt.total.hh; C.officetelUnits = uCell; }
          }
          else { F.hh = tt.total.hh; C.hh = uCell; F.hhFromTypes = tt.total.hh; C.hhFromTypes = uCell; }
        }
        if (isMultiTable) {
          // 다른 용도 표(오피스텔·공동주택·기숙사)의 세대/호실수도 분리 저장
          unitTables.forEach(function (ut) {
            if (ut === tt || !ut.found || !ut.total || ut.total.hh == null || ut.floorSchedule) return;
            var uUse = ut.useName || '';
            var uCell2 = ut.total.hhCell || addrOf(ut.total.row, ut.cols.hh);
            if (uUse === '기숙사' && ut.total.hh > 0 && F.dormUnits == null) { F.dormUnits = ut.total.hh; C.dormUnits = uCell2; rec.dormTable = true; }
            if ((uUse === '오피스텔' || uUse === '레지던스') && ut.total.hh > 0 && F.officetelUnits == null) { F.officetelUnits = ut.total.hh; C.officetelUnits = uCell2; }
            if (uUse === '공동주택' && ut.total.hh > 0 && F.hh == null) { F.hh = ut.total.hh; C.hh = uCell2; }
          });
        }
      } else if (tt.total && tt.total.hh != null && !tt.floorSchedule) {
        F.hhFromTypes = tt.total.hh; C.hhFromTypes = tt.total.hhCell || addrOf(tt.total.row, tt.cols.hh);
        // 타입 표 합계가 있으면 그 값이 세대수의 기준(라벨이 타입 표 머리글 '세대수'를 잡는 경우 방지)
        if (F.hh == null || F.hh !== tt.total.hh) { if (F.hh != null) rec.hhLabel = F.hh; F.hh = tt.total.hh; C.hh = C.hhFromTypes; }
      }
    }
    if (F.units == null && F.hh != null) { F.units = F.hh; F.unitsKind = '세대수'; }
    // v1.3.0: 숙박(생활형숙박·호텔) '실수' 분양면적표 — 객실(호실) 수
    var roomTable = parseRoomTable(sheet);
    if (roomTable.found) {
      rec.roomTable = roomTable;
      if (F.units == null && roomTable.total && roomTable.total.rooms != null) {
        F.units = roomTable.total.rooms; C.units = roomTable.total.cell; F.unitsKind = '호실수'; rec.roomTableUsed = true;
      }
    }

    // v1.2.0 복합용도: '용도' 분양면적표 · '용도별 면적' 블록 · 용도별 주차대수 블록
    var useTbl = parseUseTable(sheet);
    if (useTbl.found) rec.useTable = useTbl;
    var areaByUse = parseAreaByUse(sheet);
    if (areaByUse.found) rec.areaByUse = areaByUse;
    var parkByUse = parseParkByUse(sheet);
    if (parkByUse.found) rec.parkByUse = parkByUse;

    // 조경·공개공지 (라벨 열 ≤ 12열: 구형 .xls는 J열 '조경시설')
    var landL = firstLabel(ALIAS.land, { maxCol: 12, rowMax: 80 });
    if (landL) {
      // 구형 .xls '조경시설' 블록: [L 법정 텍스트][O 법적 규정 면적][P 설치 내용(계획)][Q 비율]
      var xlsLand = null;
      if (landL.c >= 8) {
        var lawC = 0, planC = 0;
        for (var rr7 = Math.max(1, landL.r - 15); rr7 < landL.r; rr7++) {
          for (var cc7 = landL.c + 1; cc7 <= Math.min(sheet.maxC, landL.c + 12); cc7++) {
            var t7 = textAt(sheet, rr7, cc7); if (!t7) continue;
            var k7 = nz(t7);
            if (!lawC && /^(법적규정|법정면적|법적규정면적)$/.test(k7)) lawC = cc7;
            if (!planC && /^(설치내용|설치면적|계획면적|계획)$/.test(k7)) planC = cc7;
          }
        }
        if (lawC && planC) xlsLand = { lawC: lawC, planC: planC };
      }
      if (xlsLand) {
        var lpV = numAt(sheet, landL.r, xlsLand.planC);
        var llV = numAt(sheet, landL.r, xlsLand.lawC);
        if (lpV != null) setField('land', { r: landL.r, c: xlsLand.planC, v: lpV }, lpV);
        if (llV != null) rec.landLawArea = { v: llV, cell: addrOf(landL.r, xlsLand.lawC) };
        for (var cc8 = landL.c + 1; cc8 < xlsLand.lawC; cc8++) {
          var t8 = textAt(sheet, landL.r, cc8); if (!t8) continue;
          var m8 = /(\d+(?:\.\d+)?)\s*%/.exec(t8);
          if (m8) { F.landLawPct = +m8[1]; C.landLawPct = addrOf(landL.r, cc8); rec.landLawText = t8.trim(); break; }
        }
        var pr8 = findPercentNear(sheet, landL.r, xlsLand.planC);
        if (pr8 && !pr8.law) { F.landRate = pr8.pct.pct; C.landRate = addrOf(pr8.cell.r, pr8.cell.c); rec.landRatePct = pr8.pct; }
      } else {
        var lh = findRight(sheet, landL.r, landL.c, 6, 'num');
        var pr = findPercentNear(sheet, landL.r, landL.c);
        if (pr && pr.law) {
          // 법정 비율이 % 서식 셀에 직접 들어 있는 경우(예: 연산동 대안1 K36=15, z:'대지면적의 "#"%')
          if (pr.pct && pr.pct.pct != null) { F.landLawPct = pr.pct.pct; C.landLawPct = addrOf(pr.cell.r, pr.cell.c); rec.landLawText = '서식 ' + pr.cell.z; }
          pr = null;
        }
        if (pr && pr.cell.f) {
          // 비율 셀 수식(예: O11 = N11/D7)의 분자가 계획면적 — '법정' 옆 숫자를 계획으로 오인하지 않게
          var spL = splitTopSlash(pr.cell.f);
          if (spL) {
            var pnum = parseRefsInFormula(spL.num, sheet.name);
            if (pnum.length === 1 && pnum[0].sheet === sheet.name && pnum[0].r === landL.r) {
              var nv = numAt(sheet, pnum[0].r, pnum[0].c);
              if (nv != null && nv > 0) lh = { r: pnum[0].r, c: pnum[0].c, v: nv };
            }
          }
        }
        if (lh) {
          setField('land', lh, toNum(lh.v));
          if (pr) { F.landRate = pr.pct.pct; C.landRate = addrOf(pr.cell.r, pr.cell.c); rec.landRatePct = pr.pct; }
        }
        // 법정 % 텍스트 (예: "법정 : 15%이상", "대지면적의 15%")
        for (var cc4 = landL.c + 1; cc4 <= Math.min(sheet.maxC, landL.c + 10); cc4++) {
          var t4 = textAt(sheet, landL.r, cc4); if (!t4) continue;
          var m4 = /(\d+(?:\.\d+)?)\s*%/.exec(t4);
          if (m4 && /법정|대지면적의|이상/.test(t4)) { F.landLawPct = +m4[1]; C.landLawPct = addrOf(landL.r, cc4); rec.landLawText = t4.trim(); break; }
          if (isNum(valAt(sheet, landL.r, cc4)) && /대지면적의|법정/.test(nz(t4))) { var z = cellAt(sheet, landL.r, cc4); var pp = readPct(z); if (pp) { F.landLawPct = pp.pct; C.landLawPct = addrOf(landL.r, cc4); rec.landLawText = t4.trim(); } }
        }
        // '법 정' 라벨 옆의 % 서식 셀(예: 시흥목감 L22='법 정', M22=0.15 z:'0%')
        if (F.landLawPct == null) {
          for (var cc9 = landL.c + 1; cc9 <= Math.min(sheet.maxC, landL.c + 10); cc9++) {
            var t9 = textAt(sheet, landL.r, cc9); if (!t9) continue;
            if (!/^(법정|법규|법적기준)$/.test(nz(t9))) continue;
            for (var ck9 = cc9 + 1; ck9 <= Math.min(sheet.maxC, cc9 + 3); ck9++) {
              var c9 = cellAt(sheet, landL.r, ck9);
              if (c9 && isNum(c9.v)) {
                if (c9.z && /(㎡|m2|M2|평)/.test(String(c9.z))) continue;   // v1.3.0: 법정면적(㎡) 셀 건너뜀 — 다음 열의 % 셀(예: N28 0.15 '0%')을 읽는다
                var p9 = readPct(c9); if (p9 && p9.pct != null) { F.landLawPct = p9.pct; C.landLawPct = addrOf(landL.r, ck9); rec.landLawText = t9.trim() + ' ' + (c9.z || ''); }
                break;
              }
            }
            if (F.landLawPct != null) break;
          }
        }
      }
    }
    if (landL && F.landLawPct == null) {
      // v1.2.0: 라벨에서 12열 이상 떨어진 '법 정' 라벨(+ 다음 열 %셀) — 예 D22 '조경면적' … M22 '법 정', N22 0.15
      var lwWide = findLawPctWide(sheet, landL.r, landL.c);
      if (lwWide) { F.landLawPct = lwWide.pct; C.landLawPct = lwWide.cell; rec.landLawText = lwWide.label + ' ' + lwWide.pct + '%'; }
    }
    var pubL = firstLabel(ALIAS.pub, { maxCol: 12, rowMax: 80 });
    if (pubL) {
      var ph = findRight(sheet, pubL.r, pubL.c, 6, 'num');
      var pr2 = findPercentNear(sheet, pubL.r, pubL.c);
      if (pr2 && pr2.law) {
        if (pr2.pct && pr2.pct.pct != null) { F.pubLawPct = pr2.pct.pct; C.pubLawPct = addrOf(pr2.cell.r, pr2.cell.c); rec.pubLawText = '서식 ' + pr2.cell.z; }
        pr2 = null;
      }
      if (ph) {
        setField('pub', ph, toNum(ph.v));
        if (pr2) { F.pubRate = pr2.pct.pct; C.pubRate = addrOf(pr2.cell.r, pr2.cell.c); rec.pubRatePct = pr2.pct; }
      }
      for (var cc5 = pubL.c + 1; cc5 <= Math.min(sheet.maxC, pubL.c + 10); cc5++) {
        var t5 = textAt(sheet, pubL.r, cc5); if (!t5) continue;
        var m5 = /(\d+(?:\.\d+)?)\s*%/.exec(t5);
        if (m5 && /법정|대지면적의|이상/.test(t5)) { F.pubLawPct = +m5[1]; C.pubLawPct = addrOf(pubL.r, cc5); rec.pubLawText = t5.trim(); break; }
      }
      if (F.pubLawPct == null) {
        for (var cc10 = pubL.c + 1; cc10 <= Math.min(sheet.maxC, pubL.c + 10); cc10++) {
          var t10 = textAt(sheet, pubL.r, cc10); if (!t10) continue;
          if (!/^(법정|법규|법적기준)$/.test(nz(t10))) continue;
          for (var ck10 = cc10 + 1; ck10 <= Math.min(sheet.maxC, cc10 + 3); ck10++) {
            var c10 = cellAt(sheet, pubL.r, ck10);
            if (c10 && isNum(c10.v)) {
              if (c10.z && /(㎡|m2|M2|평)/.test(String(c10.z))) continue;   // v1.3.0: 법정면적(㎡) 셀 건너뜀
              var p10 = readPct(c10); if (p10 && p10.pct != null) { F.pubLawPct = p10.pct; C.pubLawPct = addrOf(pubL.r, ck10); rec.pubLawText = t10.trim() + ' ' + (c10.z || ''); }
              break;
            }
          }
          if (F.pubLawPct != null) break;
        }
      }
      if (F.pubLawPct == null) {
        var pwWide = findLawPctWide(sheet, pubL.r, pubL.c);
        if (pwWide) { F.pubLawPct = pwWide.pct; C.pubLawPct = pwWide.cell; rec.pubLawText = pwWide.label + ' ' + pwWide.pct + '%'; }
      }
    }

    // 주차
    var parkL = firstLabel(ALIAS.park, { maxCol: 8, rowMax: 80 });
    if (parkL) {
      rec.parkLabel = addrOf(parkL.r, parkL.c);
      rec.park = parseParkBlock(sheet, parkL);
      if (rec.park) delete rec.park._dbg;
    }

    // 부대복리 표
    rec.amen = parseAmenTable(sheet);

    // 층별표(시트 내장형)
    rec.floorTable = parseFloorTable(sheet, /층별/.test(sheet.name));

    return rec;
  }

  // ────────────────────────────────────────────────────────────── alternatives & remnant check
  function gradeOverview(rec) {
    var keys = ['name', 'addr', 'zone', 'use', 'site', 'bld', 'gfa', 'gfaUp', 'gfaDown', 'farArea', 'bcr', 'far', 'height', 'hh', 'floors'];
    var n = 0; keys.forEach(function (k) { if (rec.fields[k] != null) n++; });
    if (rec.park && (rec.park.law || rec.park.plan)) n += 2;
    if (rec.amen && rec.amen.found) n += 1;
    return n;
  }
  function isOverviewRole(role) { return role === '개요' || role === '분양면적'; }

  // 유사도(간단): 문자열 토큰 자카드
  function similarity(a, b) {
    var ta = String(a || '').replace(/[^가-힣A-Za-z0-9]+/g, ' ').trim().split(/\s+/).filter(function (x) { return x.length >= 2; });
    var tb = String(b || '').replace(/[^가-힣A-Za-z0-9]+/g, ' ').trim().split(/\s+/).filter(function (x) { return x.length >= 2; });
    if (!ta.length || !tb.length) return 0;
    var sa = new Set(ta), sb = new Set(tb), inter = 0;
    sa.forEach(function (x) { if (sb.has(x)) inter++; });
    return inter / (sa.size + sb.size - inter);
  }

  // ────────────────────────────────────────────────────────────── analyzeWorkbook
  function analyzeWorkbook(wb, opts) {
    opts = opts || {};
    var book = makeBook(wb);
    var ev = makeEvaluator(book);
    var fileName = opts.fileName || '';
    var checks = [];
    function chk(id, title, status, fields) { var o = Object.assign({ id: id, title: title, status: status }, fields || {}); checks.push(o); return o; }

    // ── R-EX-01 시트 역할 분류 ──
    var sheetInfo = book.sheets.map(function (s) {
      var cls = classifySheet(s.name, s);
      return { name: s.name, role: cls.role, base: cls.base, variant: cls.variant, hidden: s.hidden, stats: s.stats, sheet: s };
    });
    var hiddenSheets = sheetInfo.filter(function (x) { return x.hidden !== 'visible'; });
    var roleCount = {};
    sheetInfo.forEach(function (x) { roleCount[x.role] = (roleCount[x.role] || 0) + 1; });

    // ── 개요 후보 파싱 ──
    var candidates = [];
    sheetInfo.forEach(function (x) {
      if (x.role !== '개요') return;
      var rec;
      try { rec = parseOverview(x.sheet, { book: book }); } catch (e) { rec = { sheet: x.name, fields: {}, cells: {}, error: String(e && e.message || e) }; }
      rec.variant = x.variant; rec.hidden = x.hidden; rec.grade = gradeOverview(rec);
      rec.role = x.role;
      candidates.push(rec);
    });
    // 점수: 파싱 필드 수, 동점이면 기본안(변형 태그 없는 시트) 우선, 그 다음 앞 순서
    // v1.3.0: 파일명↔사업명·위치 토큰 정합(예: 한 파일에 두 사업이 든 물류센터 — 파일명과 같은 사업을 대표로)
    function nameMatchScore(rec, fileName) {
      if (!rec || !rec.fields) return 0;
      var hay = String((rec.fields.name || '') + ' ' + (rec.fields.addr || '')).replace(/\s+/g, '');
      var fn = String(fileName || '').replace(/^(동일|유선)\//, '').replace(/\.(xlsx|xls)$/i, '').replace(/\s+/g, '');
      var score = 0;
      var toks = fn.match(/[가-힣]{2,5}(?:시|구|군|읍|면|동)/g) || [];
      toks.forEach(function (t) { if (hay.indexOf(t) >= 0) score += 2; });
      var nums = fn.match(/\d{2,4}-\d{1,3}/g) || [];
      nums.forEach(function (t) { if (hay.indexOf(t) >= 0) score += 3; });
      return score;
    }
    candidates.forEach(function (c) { c.nameMatch = nameMatchScore(c, fileName); });
    var visible = candidates.filter(function (c) { return c.hidden === 'visible'; });
    visible.sort(function (a, b) {
      var d = b.grade - a.grade;
      if (Math.abs(d) <= 3) { var md = (b.nameMatch || 0) - (a.nameMatch || 0); if (md) return md; }
      if (d) return d;
      var av = a.variant ? 1 : 0, bv = b.variant ? 1 : 0; if (av !== bv) return av - bv;
      return 0;
    });
    var primary = visible[0] || null;
    var altRecords = visible.slice(1).concat(candidates.filter(function (c) { return c.hidden !== 'visible'; }));

    chk('R-EX-01', '시트 역할 분류', P, {
      value: roleCount,
      message: '시트 ' + book.sheets.length + '장 분류 — ' + Object.keys(roleCount).map(function (k) { return k + ' ' + roleCount[k]; }).join(' · ') + (hiddenSheets.length ? ' (숨김 ' + hiddenSheets.length + '장: ' + hiddenSheets.map(function (h) { return h.name; }).join(', ') + ')' : ''),
      cells: sheetInfo.map(function (x) { return { sheet: x.name, role: x.role, variant: x.variant || null, hidden: x.hidden }; })
    });

    if (!primary) {
      chk('R-EX-02', '라벨 정규화·열 확장', N, { message: '개요표로 인식된 시트가 없습니다.' });
      var summary0 = summarize(checks);
      return { file: fileName, ok: false, book: null, sheets: sheetInfo.map(stripSheet), primary: null, alternatives: [], overview: null, checks: checks, summary: summary0, errors: [], formulas: formulaStats(sheetInfo) };
    }
    var S = primary; // 개요 레코드
    var F_ = S.fields, C_ = S.cells;
    var sheet = book.byName.get(S.sheet);
    // 세대수/호실수 용어 (아파텔형 '타입(호실수)' 표는 호실수=오피스텔 실수로 부른다)
    var isHosu = F_.unitsKind === '호실수';
    var unitWord = isHosu ? '호실수(오피스텔 실수)' : '세대수';
    var unitSuffix = isHosu ? '실' : '세대';
    // v1.3.0: 건물 용도 분류(3순위 확장) — 비주거 용도는 주택 전용 규칙을 해당 없음으로 분기
    var useKind = (function (S, fileName) {
      var parts = [S.fields.use, S.fields.name, S.sheet, fileName, S.unitTableTitle || ''].join(' ');
      var areaNames = (S.areaByUse && S.areaByUse.rows ? S.areaByUse.rows.map(function (r) { return r.name; }).join(' ') : '');
      var all = parts + ' ' + areaNames;
      if (/지식산업센터|지산/.test(all)) return '지식산업센터';
      if (/생활형숙박|숙박시설|호텔|리조트/.test(all)) return '숙박';
      if (/물류|창고/.test(all)) return '물류';
      return '기타';
    })(S, fileName);
    if (useKind === '숙박') { unitWord = '객실 수(호실)'; unitSuffix = '실'; }
    if (F_.dormUnits != null) { unitWord = '기숙사 호실수'; unitSuffix = '실'; }

    // ── R-EX-02 라벨 정규화 ──
    var foundCore = ['name', 'addr', 'zone', 'use', 'site', 'bld', 'gfaUp', 'bcr', 'far'].filter(function (k) { return F_[k] != null; });
    var missingCore = ['site', 'bld', 'bcr', 'far', 'gfaUp'].filter(function (k) { return F_[k] == null; });
    var aliasNotes = [];
    if (S.extended) aliasNotes.push('라벨 열 확장으로 인식(최대 ' + colName(S.labelMaxCol) + '열)');
    if (F_.useArea != null && F_.site != null && F_.useArea !== F_.site) aliasNotes.push('사업면적/실사용면적 별칭 인식(' + (C_.useArea || '') + ')');
    if (S.site && S.site.deducted) aliasNotes.push('제척/기부채납 별칭 인식(' + (C_.deducted || '') + ')');
    if (S.types && S.types.found) aliasNotes.push('TYPE 표 인식(행 ' + S.types.rows.length + ')');
    var status02 = missingCore.length === 0 ? P : (F_.site != null || F_[missingCore[0]] != null ? N : N);
    if (missingCore.length && foundCore.length < 4) status02 = N;
    chk('R-EX-02', '라벨 정규화·열 확장', missingCore.length === 0 ? P : N, {
      value: { labelMaxCol: colName(S.labelMaxCol), found: foundCore.length, missing: missingCore },
      message: (missingCore.length ? '핵심 라벨 일부 미발견: ' + missingCore.join(', ') + '. ' : '핵심 라벨 모두 인식. ') + (aliasNotes.join(' · ') || '별칭·열 확장 없음'),
      cells: C_
    });

    // ── R-EX-03 오류값 ──
    var allErrors = [];
    book.sheets.forEach(function (sh) {
      sh.list.forEach(function (x) { if (x.err) allErrors.push({ sheet: sh.name, cell: addrOf(x.r, x.c), err: x.err }); });
    });
    var errPrimary = allErrors.filter(function (e) { return e.sheet === sheet.name; });
    var affected = [];
    allErrors.slice(0, 80).forEach(function (e) {
      var sErr = book.byName.get(e.sheet); if (!sErr) return;
      var p = splitAddr(e.cell);
      var lab = null;
      for (var cc = p.c - 1; cc >= Math.max(1, p.c - 5); cc--) { var t = textAt(sErr, p.r, cc); if (t && !isHeadWord(t) && t.length <= 24) { lab = t; break; } }
      if (!lab) for (var rr = p.r - 1; rr >= Math.max(1, p.r - 2); rr--) { var t2 = textAt(sErr, rr, p.c); if (t2 && t2.length <= 24) { lab = t2; break; } }
      affected.push({ sheet: e.sheet, cell: e.cell, err: e.err, item: lab || '(라벨 미상)' });
    });
    chk('R-EX-03', '수식 오류값(#REF! 등)', allErrors.length ? F : P, {
      value: { total: allErrors.length, primarySheet: errPrimary.length, bySheet: countBy(allErrors, function (e) { return e.sheet; }) },
      message: allErrors.length ? ('오류값 ' + allErrors.length + '칸(개요시트 ' + errPrimary.length + '칸) — ' + Object.keys(countBy(allErrors, function (e) { return e.sheet; })).map(function (k) { return k + ' ' + countBy(allErrors, function (e) { return e.sheet; })[k]; }).join(' · ') + '. 영향 항목: ' + affected.slice(0, 6).map(function (a) { return (a.sheet === sheet.name ? '' : a.sheet + '!') + a.cell + ' ' + a.item; }).join(' · ') + (affected.length > 6 ? ' 외' : '')) : '오류값 없음',
      cells: affected.slice(0, 12)
    });

    // ── R-EX-04 합계 = Σ구성 ──
    var site = F_.useArea != null ? F_.useArea : F_.site;
    var siteCell = F_.useArea != null ? C_.useArea : C_.site;
    var siteGross = F_.site;

    // (a) TYPE 합계
    if (S.types && S.types.found && S.types.rows.length) {
      var tt = S.types, rows = tt.rows, tot = tt.total;
      var sumHH = rows.reduce(function (a, r) { return a + (r.hh || 0); }, 0);
      var sumExc = rows.reduce(function (a, r) { return a + (r.hh || 0) * r.exc; }, 0);
      if (tt.floorSchedule) {
        // v1.3.0: 지식산업센터 층별 분양표(타입 열이 층 이름) — 호실수 대신 층별 전용면적 합을 검산
        var sumExcF = rows.reduce(function (a, r) { return a + (r.exc || 0); }, 0);
        if (tot && tot.exc != null) {
          var dExcF = tot.exc - sumExcF;
          chk('R-EX-04', '층별 분양 전용면적 합계 = Σ층 전용', Math.abs(dExcF) <= TOL.area ? P : F, {
            value: r2(tot.exc), expected: r2(sumExcF), diff: r2(dExcF),
            message: '층별 분양표(' + (S.unitTableTitle || '지식산업센터') + ') 전용합계 ' + fmt(tot.exc) + '㎡ vs Σ층 전용 ' + fmt(sumExcF) + '㎡(' + rows.length + '개 층) ' + (Math.abs(dExcF) <= TOL.area ? '일치' : ' (차이 ' + fmt(dExcF) + '㎡)')
          });
        }
      } else {
      if (tot && tot.hh != null) {
        var dHH = tot.hh - sumHH;
        chk('R-EX-04', isHosu ? 'TYPE 합계 호실수 = Σ타입 호실수' : 'TYPE 합계 세대수 = Σ타입 세대수', Math.abs(dHH) <= 0 ? P : F, {
          value: r2(tot.hh), expected: r2(sumHH), diff: r2(dHH),
          message: '합계 ' + fmt(tot.hh, 0) + unitSuffix + ' vs Σ타입 ' + fmt(sumHH, 0) + unitSuffix + (Math.abs(dHH) <= 0 ? ' 일치' : ' (차이 ' + fmt(dHH, 0) + ')')
        });
      }
      if (tot && tot.exc != null) {
        var dExc = tot.exc - sumExc;
        chk('R-EX-04', 'TYPE 전용면적 합계 = Σ(' + unitSuffix + '×전용)', Math.abs(dExc) <= TOL.area ? P : F, {
          value: r2(tot.exc), expected: r2(sumExc), diff: r2(dExc),
          message: '전용합계 ' + fmt(tot.exc) + '㎡ vs Σ(' + unitSuffix + '×전용) ' + fmt(sumExc) + '㎡' + (Math.abs(dExc) <= TOL.area ? ' 일치' : ' (차이 ' + fmt(dExc) + '㎡)')
        });
      }
      }
    } else if (useKind !== '기타') {
      chk('R-EX-04', 'TYPE 표 합계 검산', P, { message: (useKind === '물류' ? '물류창고' : useKind === '지식산업센터' ? '지식산업센터' : '숙박시설') + ' — 타입(세대) 분양면적표 없음(해당 없음)' });
    } else chk('R-EX-04', 'TYPE 표 합계 검산', N, { message: 'TYPE(분양면적) 표를 찾지 못해 타입 합계 검산을 건너뜁니다.' });

    // (b) 연면적 = 지상 + 지하
    if (F_.gfa != null && F_.gfaUp != null && F_.gfaDown != null) {
      var dG = F_.gfa - (F_.gfaUp + F_.gfaDown);
      chk('R-EX-04', '연면적 = 지상 + 지하', Math.abs(dG) <= TOL.area ? P : F, {
        value: r2(F_.gfa), expected: r2(F_.gfaUp + F_.gfaDown), diff: r2(dG), cells: [C_.gfa, C_.gfaUp, C_.gfaDown],
        message: '총연면적 ' + fmt(F_.gfa) + '㎡ vs 지상 ' + fmt(F_.gfaUp) + ' + 지하 ' + fmt(F_.gfaDown) + ' = ' + fmt(F_.gfaUp + F_.gfaDown) + '㎡' + (Math.abs(dG) <= TOL.area ? ' 일치' : ' (차이 ' + fmt(dG) + '㎡)')
      });
    }

    // (c) 부대복리 소계 = 지상 + 지하
    if (S.amen && S.amen.found) {
      var bad = [], okN = 0;
      S.amen.facilities.forEach(function (f) {
        if (f.ground == null && f.under == null) return;
        if (f.total == null) return;
        var s2 = (f.ground || 0) + (f.under || 0);
        if (Math.abs(s2 - f.total) <= TOL.area) okN++; else bad.push(f.name + ' ' + fmt(s2) + '≠' + fmt(f.total) + '(' + addrOf(f.row, S.amen.totalCol) + ')');
      });
      if (okN + bad.length > 0) chk('R-EX-04', '부대복리 소계 = 지상 + 지하', bad.length ? F : P, {
        value: okN + bad.length, diff: bad.length,
        message: bad.length ? ('소계 불일치 ' + bad.length + '건: ' + bad.slice(0, 3).join(' · ')) : ('부대복리 ' + okN + '개 시설 소계 = 지상+지하 일치')
      });
    }

    // (d) 층별표 소계 = Σ층 (수식 SUM 재계산)
    if (sheet && S.floorTable && S.floorTable.found) {
      var ft = S.floorTable;
      var ftChecks = [];
      [ft.up, ft.down, ft.total].forEach(function (part) {
        if (!part) return;
        var p = splitAddr(part.cell);
        var cell = cellAt(sheet, p.r, p.c);
        if (cell && cell.f) {
          var evr = ev.evalInSheet(cell.f, sheet.name);
          if (evr.ok) {
            var d = cell.v - evr.value;
            ftChecks.push({ cell: part.cell, cached: cell.v, recomputed: evr.value, diff: d, ok: Math.abs(d) <= TOL.area });
          }
        }
      });
      if (ftChecks.length) {
        var ftBad = ftChecks.filter(function (c) { return !c.ok; });
        chk('R-EX-04', '층별면적표 소계 = Σ층', ftBad.length ? F : P, {
          value: ftChecks.length, diff: ftBad.length,
          message: ftBad.length ? ('층별표 소계 재계산 불일치: ' + ftBad.map(function (c) { return c.cell + ' ' + fmt(c.cached) + '≠' + fmt(c.recomputed); }).join(' · ')) : ('층별표 소계 ' + ftChecks.length + '개 SUM 재계산 일치(지상·지하·총계)'),
          detail: ftChecks
        });
      }
    }

    // (e) 별도 층별면적표 시트의 합계 SUM 재계산
    var floorSheets = sheetInfo.filter(function (x) { return x.role === '층별면적'; });
    floorSheets.forEach(function (fs) {
      var s2 = fs.sheet;
      // '합계'/'소계' 셀의 SUM 수식 재계산 (상위 3개만)
      var recalc = [], bad2 = [];
      s2.list.forEach(function (x) {
        if (!x.f || !/^SUM\(/i.test(x.f)) return;
        if (typeof x.v !== 'number') return;
        var p = splitAddr(addrOf(x.r, x.c));
        // 합계·소계 행만(라벨 '합계','소계','총계')
        var lab = null;
        for (var cc = Math.max(1, x.c - 25); cc < x.c && cc <= 8; cc++) { var t = textAt(s2, x.r, cc); if (t && /합계|소계|총계/.test(nz(t))) lab = t; }
        if (!lab && x.r > 1) for (var c3 = 1; c3 <= 5; c3++) { var t2 = textAt(s2, x.r, c3); if (t2 && /^(합\s*계|합계|소\s*계|소계|총\s*계|총계)$/.test(nz(t2))) lab = t2; }
        if (!lab) return;
        var evr = ev.evalInSheet(x.f, s2.name);
        if (!evr.ok) return;
        recalc.push({ cell: addrOf(x.r, x.c), cached: x.v, recomputed: evr.value });
        if (Math.abs(x.v - evr.value) > TOL.area) bad2.push(addrOf(x.r, x.c) + ' ' + fmt(x.v) + '≠' + fmt(evr.value));
      });
      if (recalc.length) chk('R-EX-04', '층별면적표(' + s2.name + ') 합계 = Σ층', bad2.length ? F : P, {
        value: recalc.length, diff: bad2.length,
        message: bad2.length ? ('SUM 재계산 불일치 ' + bad2.length + '칸: ' + bad2.slice(0, 4).join(' · ')) : ('층별면적표 SUM 합계 ' + recalc.length + '칸 재계산 일치')
      });
    });

    // ── R-EX-05 건폐율 역산 / R-EX-06 용적률 역산 / R-EX-14 분모 일관성 ──
    var denom = { gross: { v: siteGross, cell: C_.site, name: '대지면적' }, use: { v: site, cell: siteCell, name: (F_.useArea != null && F_.useArea !== F_.site) ? '사업면적(실사용)' : '대지면적' } };
    if (denom.use.v == null && denom.gross.v != null) denom.use = { v: denom.gross.v, cell: denom.gross.cell, name: '대지면적' };
    var denomList = [];
    if (denom.gross.v != null) denomList.push(Object.assign({ key: 'gross' }, denom.gross));
    if (denom.use.v != null && denom.use.v !== denom.gross.v) denomList.push(Object.assign({ key: 'use' }, denom.use));

    function pctMatch(filePct, num, d) { if (num == null || d == null || d <= 0 || filePct == null) return null; var pct = num / d * 100; return { pct: r2(pct), diff: r2(pct - filePct), ok: Math.abs(pct - filePct) <= TOL.pct }; }

    // BCR
    var bcrDenomUsed = null;
    if (F_.bcr != null && F_.bld != null && denomList.length) {
      var cands = denomList.map(function (d) { return Object.assign({ key: d.key, name: d.name, cell: d.cell }, pctMatch(F_.bcr, F_.bld, d.v)); });
      var hit = cands.filter(function (c) { return c.ok; })[0];
      var bldAltNote = '';
      if (!hit && S.bldHits && S.bldHits.length > 1) {
        // v1.3.0: '건축면적' 라벨 셀이 여러 곳(상단 작업값 셀 등) — 건폐율과 맞는 후보 셀을 쓴다
        for (var bhI = 0; bhI < S.bldHits.length && !hit; bhI++) {
          var bhx = S.bldHits[bhI];
          if (Math.abs(bhx.v - F_.bld) <= TOL.area) continue;
          for (var dI = 0; dI < denomList.length; dI++) {
            var pmx = pctMatch(F_.bcr, bhx.v, denomList[dI].v);
            if (pmx && pmx.ok) {
              bldAltNote = ' — 건축면적 후보셀 ' + C_.bld + '(' + fmt(F_.bld) + '㎡ 상단 작업값) 대신 ' + bhx.cell + '(' + fmt(bhx.v) + '㎡) 사용(건폐율과 일치)';
              F_.bld = bhx.v; C_.bld = bhx.cell;
              hit = Object.assign({ key: denomList[dI].key, name: denomList[dI].name, cell: denomList[dI].cell }, pmx);
              break;
            }
          }
        }
      }
      if (hit) { bcrDenomUsed = hit; chk('R-EX-05', '건폐율 역산 (건축면적 ÷ 대지면적)', P, {
        value: F_.bcr, expected: hit.pct, diff: hit.diff, cells: [C_.bcr, C_.bld, hit.cell],
        message: '건폐율 ' + fmt(F_.bcr) + '% = 건축면적 ' + fmt(F_.bld) + ' ÷ ' + hit.name + ' ' + fmt(hit.key === 'use' ? denom.use.v : denom.gross.v) + ' (' + hit.cell + ') → ' + fmt(hit.pct) + '%' + (hit.diff === 0 ? '' : ' (표시 반올림 차 ' + fmt(hit.diff) + '%p)') + bldAltNote }); }
      else chk('R-EX-05', '건폐율 역산 (건축면적 ÷ 대지면적)', F, {
        value: F_.bcr, expected: cands.map(function (c) { return c.name + ' ' + fmt(c.pct) + '%'; }).join(' / '), diff: cands[0].diff,
        message: '파일 건폐율 ' + fmt(F_.bcr) + '% 가 어떤 분모와도 맞지 않습니다: ' + cands.map(function (c) { return c.name + '(' + c.cell + ') 기준 ' + fmt(c.pct) + '%'; }).join(' · '), detail: cands });
    } else chk('R-EX-05', '건폐율 역산 (건축면적 ÷ 대지면적)', N, { message: '건폐율·건축면적·대지면적 중 일부가 없어 역산 불가(' + ['bcr', 'bld', 'site'].filter(function (k) { return F_[k] == null; }).join(', ') + ')' });

    // FAR numerator candidates
    var farNums = [];
    if (F_.farArea != null) farNums.push({ key: 'farArea', v: F_.farArea, name: '용적률산정면적', cell: C_.farArea });
    if (F_.gfaUp != null) farNums.push({ key: 'gfaUp', v: F_.gfaUp, name: '지상연면적', cell: C_.gfaUp });
    // 공식에서 제외항목(지상 주차 등) 보정: far 셀 수식의 분자를 평가해 본다
    var farFormulaNumerator = null;
    if (C_.far) { var fp = splitAddr(C_.far); var fcell = cellAt(sheet, fp.r, fp.c); if (fcell && fcell.f) {
      var sp = splitTopSlash(fcell.f);
      if (sp && /[+\-*/(]/.test(sp.num)) { var evn = ev.evalInSheet(sp.num, sheet.name); if (evn.ok) farFormulaNumerator = { v: r2(evn.value), cell: C_.far, expr: sp.num }; }
    } }
    if (farFormulaNumerator && !farNums.some(function (x) { return Math.abs(x.v - farFormulaNumerator.v) <= TOL.area; })) farNums.push({ key: 'farFormula', v: farFormulaNumerator.v, name: '수식 분자(' + farFormulaNumerator.expr + ')', cell: C_.far });
    var farDenomUsed = null;
    if (F_.far != null && farNums.length && denomList.length) {
      var fc = [];
      farNums.forEach(function (n) { denomList.forEach(function (d) { var pm = pctMatch(F_.far, n.v, d.v); if (pm) fc.push(Object.assign({ num: n, denom: d }, pm)); }); });
      var m = /^\(?([^/]+)\)?\s*\/\s*(.+)$/.exec(((cellAt(sheet, splitAddr(C_.far) ? splitAddr(C_.far).r : 1, splitAddr(C_.far) ? splitAddr(C_.far).c : 1) || {}).f || '').replace(/\$/g, ''));
      var hit2 = fc.filter(function (c) { return c.ok; })[0];
      if (hit2) { farDenomUsed = hit2.denom; chk('R-EX-06', '용적률 역산 (용적률산정면적 ÷ 대지면적)', P, {
        value: F_.far, expected: hit2.pct, diff: hit2.diff, cells: [C_.far, hit2.num.cell, hit2.denom.cell],
        message: '용적률 ' + fmt(F_.far) + '% = ' + hit2.num.name + ' ' + fmt(hit2.num.v) + ' ÷ ' + hit2.denom.name + ' ' + fmt(hit2.denom.v) + ' (' + hit2.denom.cell + ') → ' + fmt(hit2.pct) + '%' });
      } else chk('R-EX-06', '용적률 역산 (용적률산정면적 ÷ 대지면적)', F, {
        value: F_.far, expected: fc.map(function (c) { return c.num.name + '÷' + c.denom.name + ' ' + fmt(c.pct) + '%'; }).slice(0, 4).join(' / '),
        message: '파일 용적률 ' + fmt(F_.far) + '% 가 어떤 조합과도 맞지 않습니다: ' + fc.map(function (c) { return c.num.name + ' ÷ ' + c.denom.name + ' = ' + fmt(c.pct) + '%'; }).join(' · '), detail: fc });
    } else chk('R-EX-06', '용적률 역산 (용적률산정면적 ÷ 대지면적)', N, { message: '용적률·분자·대지면적 중 일부가 없어 역산 불가' });

    // R-EX-14 분모 정의 일관성
    if (bcrDenomUsed && farDenomUsed) {
      if (bcrDenomUsed.key !== farDenomUsed.key) {
        var bcrAlt = pctMatch(F_.bcr, F_.bld, denom.use.v), farAlt = pctMatch(F_.far, farFormulaNumerator ? farFormulaNumerator.v : F_.gfaUp, denom.gross.v);
        chk('R-EX-14', '분모 정의 일관성 (대지 vs 실사용)', F, {
          value: { bcr: bcrDenomUsed.name, far: farDenomUsed.name }, cells: [C_.bcr, C_.far, denom.gross.cell, denom.use.cell],
          message: '분모 혼용: 건폐율은 ' + bcrDenomUsed.name + '(' + bcrDenomUsed.cell + ') 기준 ' + fmt(F_.bcr) + '%인데 용적률은 ' + farDenomUsed.name + '(' + farDenomUsed.cell + ') 기준 ' + fmt(F_.far) + '%입니다. ' +
            '같은 분자·대지면적 기준 건폐율 ' + (bcrAlt ? fmt(bcrAlt.pct) + '%' + (F_.bcrLaw != null && bcrAlt.pct > F_.bcrLaw ? ' → 법정 ' + fmt(F_.bcrLaw) + '% 초과' : '') : '-') + ' / 실사용 기준 용적률 ' + (farAlt ? fmt(farAlt.pct) + '%' : '-') + '. 어느 쪽이 법령상 대지면적인지(영 §119조①1 도로·건축선 제외) 확인 필요 — 확인 전까지 두 값 병기.',
          detail: { bcrAlt, farAlt }
        });
      } else chk('R-EX-14', '분모 정의 일관성 (대지 vs 실사용)', P, { message: '건폐율·용적률 모두 ' + bcrDenomUsed.name + '(' + bcrDenomUsed.cell + ') 기준으로 일관됨' });
    } else if (F_.bcr != null && F_.far != null) {
      // 수식에서 분모 셀 주소만이라도 비교
      var bRef = denomRefFromFormula(sheet, C_.bcr), fRef = denomRefFromFormula(sheet, C_.far);
      if (bRef && fRef) {
        var same = bRef.cell === fRef.cell;
        chk('R-EX-14', '분모 정의 일관성 (대지 vs 실사용)', same ? P : N, { message: same ? ('건폐율·용적률 수식의 분모 셀이 ' + bRef.cell + ' 로 동일') : ('분모 셀이 다름: 건폐율 ' + bRef.cell + ' / 용적률 ' + fRef.cell + ' — 분모 정의 확인 필요') });
      } else chk('R-EX-14', '분모 정의 일관성 (대지 vs 실사용)', N, { message: '비율 수식의 분모를 확인할 수 없어 분모 정의 일관성 확인 필요' });
    }

    // ── R-EX-07 타입 면적 ──
    if (S.types && S.types.found && S.types.rows.length) {
      var tt2 = S.types, rows2 = tt2.rows, probs = [], okc = 0, effByContract = 0;
      rows2.forEach(function (r) {
        if (r.supply != null && r.exc != null) {
          var computed = r.exc + (r.common != null ? r.common : (r.supply - r.exc));
          if (r.common != null && Math.abs((r.exc + r.common) - r.supply) > TOL.area) probs.push('행' + r.row + ' 전용+공용(' + fmt(r.exc + r.common) + ')≠공급(' + fmt(r.supply) + ')');
          else okc++;
        }
        if (r.eff != null && r.exc != null && r.supply) {
          var eff = r.exc / r.supply * 100;
          var effPct = readPct({ v: r.eff, z: '%' }).pct;
          if (Math.abs(effPct - eff) > 0.05) {
            // 오피스텔 템플릿의 '전용율' = 전용÷계약면적 정의도 허용 (정의 차이 태그)
            var effC = r.contract != null && r.contract > 0 ? r.exc / r.contract * 100 : null;
            if (effC != null && Math.abs(effPct - effC) <= 0.05) { effByContract++; }
            else probs.push('행' + r.row + ' 전용률 ' + fmt(effPct) + '%≠' + fmt(eff) + '%');
          }
        }
      });
      var ratioSum = rows2.reduce(function (a, r) { return a + (r.ratio || 0); }, 0);
      if (rows2.some(function (r) { return r.ratio != null; })) {
        if (Math.abs(ratioSum * 100 - 100) > 0.05) probs.push('세대수비율 합 ' + fmt(ratioSum * 100) + '%≠100%');
      }
      chk('R-EX-07', '타입 면적 정합성 (전용+주거공용=공급·전용률·비율합)', probs.length ? F : P, { value: rows2.length, diff: probs.length,
        message: (probs.length ? probs.slice(0, 4).join(' · ') : ('타입 ' + rows2.length + '행: 전용+공용=공급·전용률·세대수비율 합 일치')) + (effByContract ? ' · 전용률 ' + effByContract + '행은 전용÷계약면적 기준(오피스텔 템플릿 정의) — 정의 차이 허용' : '')
      });
      // 계약면적 = 공급 + 기타공용
      var contractChecked = 0, contractBad = [];
      rows2.forEach(function (r) {
        if (r.contract != null && r.supply != null && r.other != null) { contractChecked++; if (Math.abs(r.supply + r.other - r.contract) > TOL.area) contractBad.push('행' + r.row + ' ' + fmt(r.supply + r.other) + '≠' + fmt(r.contract)); }
      });
      if (contractChecked) chk('R-EX-07', '타입 계약면적 = 공급 + 기타공용', contractBad.length ? F : P, { message: contractBad.length ? contractBad.slice(0, 3).join(' · ') : ('계약면적 ' + contractChecked + '행 일치') });
    } else if (useKind !== '기타') chk('R-EX-07', '타입 면적 정합성', P, { message: (useKind === '물류' ? '물류창고' : useKind === '지식산업센터' ? '지식산업센터' : '숙박시설') + ' — 타입(세대) 분양면적표 없음(해당 없음)' });
    else chk('R-EX-07', '타입 면적 정합성', N, { message: '타입 표가 없어 타입 면적 검산을 건너뜁니다.' });

    // ── R-EX-08 세대수(호실수) ──
    var unitTotal = F_.units != null ? F_.units : (F_.hh != null ? F_.hh : (S.types && S.types.total ? S.types.total.hh : null));
    var hhTotal = unitTotal;
    if (unitTotal != null && S.types && S.types.found) {
      var sumHH2 = S.types.rows.reduce(function (a, r) { return a + (r.hh || 0); }, 0);
      var blanks = S.types.rows.filter(function (r) { return r.hhBlank; });
      chk('R-EX-08', unitWord + ' 합계 = Σ타입', Math.abs((unitTotal || 0) - sumHH2) <= 0 ? P : F, {
        value: r2(unitTotal), expected: sumHH2, diff: r2((unitTotal || 0) - sumHH2),
        message: unitWord + ' ' + fmt(unitTotal, 0) + unitSuffix + ' = Σ타입 ' + fmt(sumHH2, 0) + '(' + S.types.rows.map(function (r) { return (r.label || ('행' + r.row)) + ' ' + fmt(r.hh, 0); }).join(' + ') + ')' + (blanks.length ? ' · 빈 칸 행: ' + blanks.map(function (b) { return (b.label || ('행' + b.row)); }).join(', ') : '')
      });
      if (blanks.length) chk('R-EX-08', '빈 세대수 타입 행(타입 누락)', N, {
        value: blanks.length, cells: blanks.map(function (b) { return b.hhCell; }).filter(Boolean),
        message: '세대수(호실수) 칸이 빈 타입 행 ' + blanks.length + '개(' + blanks.map(function (b) { return (b.label || ('행' + b.row)) + ':' + (b.hhCell || ''); }).join(', ') + ') — 합계에 0으로 들어갑니다. 타입 제거 또는 세대수 입력 확인.'
      });
      if (isHosu) {
        // 오피스텔 실수(호실수)는 공동주택 세대수와 분리 저장·검산 (R-EX-08 오피스텔 실수 분리)
        chk('R-EX-08', useKind === '숙박' ? '숙박시설 객실(호실) 수 분리 인식' : (useKind === '지식산업센터' ? '기숙사 호실수 분리 인식' : '오피스텔 실수(호실수) 분리 인식'), P, {
          value: { units: r2(unitTotal), officetelUnits: r2(F_.officetelUnits != null ? F_.officetelUnits : unitTotal), hh: 0, types: S.types.rows.length },
          message: (useKind === '숙박' ? '숙박시설·호텔 ' + fmt(unitTotal, 0) + '실(객실/호실)' : useKind === '지식산업센터' ? '지식산업센터 기숙사 ' + fmt(unitTotal, 0) + '실(호실수)' : '공동주택 세대수 0 · 오피스텔 ' + fmt(unitTotal, 0) + '실(호실수)로 분리 저장(units=' + fmt(unitTotal, 0) + ' · officetelUnits=' + fmt(unitTotal, 0) + ')') + ' — ' + (S.unitTableTitle ? '표제「' + S.unitTableTitle + '」 ' : '') + (C_.units || '') + ' · 타입 ' + S.types.rows.length + '개 [' + S.types.rows.map(function (r) { return (r.label || ('행' + r.row)) + ':' + fmt(r.hh, 0); }).join(', ') + ']'
        });
      }
      if (S.types.unitKind) {
        // 개요·부속 시트의 「세대수」 라벨 교차값(호실수 합계와 비교 — 수식 오참조·오류값 적발)
        var hhCross = [];
        sheet.list.forEach(function (xs) {
          if (typeof xs.v !== 'string' || nz(xs.v) !== '세대수') return;
          for (var kx = 1; kx <= 2; kx++) {
            var cx = cellAt(sheet, xs.r, xs.c + kx); if (!cx) continue;
            if (cx.err) { hhCross.push({ cell: addrOf(xs.r, xs.c), valCell: addrOf(cx.r, cx.c), err: cx.err }); break; }
            if (isNum(cx.v)) { hhCross.push({ cell: addrOf(xs.r, xs.c), valCell: addrOf(cx.r, cx.c), v: cx.v }); break; }
          }
        });
        book.sheets.forEach(function (sh2) {
          if (sh2.name === sheet.name) return;
          var cls2 = classifySheet(sh2.name, sh2); if (cls2.role !== '검산·부속') return;
          sh2.list.forEach(function (xs2) {
            if (typeof xs2.v !== 'string' || nz(xs2.v) !== '세대수') return;
            for (var kx2 = 1; kx2 <= 6; kx2++) {
              var cx2 = cellAt(sh2, xs2.r, xs2.c + kx2); if (!cx2) continue;
              if (isNum(cx2.v)) { hhCross.push({ cell: sh2.name + '!' + addrOf(xs2.r, xs2.c), valCell: addrOf(cx2.r, cx2.c), v: cx2.v, annex: true }); break; }
              if (cx2.err) { hhCross.push({ cell: sh2.name + '!' + addrOf(xs2.r, xs2.c), valCell: addrOf(cx2.r, cx2.c), err: cx2.err, annex: true }); break; }
            }
          });
        });
        var altUnitList = (S.unitTables || []).filter(function (u) { return u.hh != null && u.hh > 0 && Math.abs(u.hh - unitTotal) > 0; });
        function isAltUse(h) { return h.v != null && Math.abs(h.v - unitTotal) > 0 && altUnitList.some(function (u) { return Math.abs(u.hh - h.v) <= 0; }); }
        var hhCrossAlt = hhCross.filter(isAltUse);
        var badCross = hhCross.filter(function (h) { return h.v != null && Math.abs(h.v - unitTotal) > 0 && !isAltUse(h); });
        var errCross = hhCross.filter(function (h) { return h.err; });
        if (badCross.length) chk('R-EX-08', '「세대수」 라벨 ↔ ' + (isHosu ? '호실수' : '세대수') + ' 합계', F, {
          value: badCross.map(function (h) { return h.cell + ' ' + fmt(h.v, 0); }).join(' · '), expected: r2(unitTotal),
          message: '「세대수」 라벨 값이 ' + (isHosu ? '호실수' : '세대수') + ' 합계와 불일치: ' + badCross.map(function (h) { return h.cell + '→' + h.valCell + ' ' + fmt(h.v, 0); }).join(' · ') + ' vs Σ타입 ' + unitWord + ' ' + fmt(unitTotal, 0) + unitSuffix + ' — 세대수·호실수 혼용 또는 수식 오참조(한 타입만 참조) 확인 필요'
        });
        else if (errCross.length) chk('R-EX-08', '개요 「세대수」 라벨 셀 오류', N, {
          message: '「세대수」 라벨 옆 셀이 오류값: ' + errCross.map(function (h) { return h.cell + '→' + h.valCell + ' ' + h.err; }).join(' · ') + ' — 분양면적표 ' + unitWord + ' 합계 ' + fmt(unitTotal, 0) + unitSuffix + '로 대체'
        });
        else if (hhCrossAlt.length) chk('R-EX-08', '「세대수」 라벨 ↔ 복합용도 타입표', P, {
          value: r2(unitTotal), message: '「세대수」 라벨 값 ' + hhCrossAlt.map(function (h) { return h.cell + '→' + fmt(h.v, 0); }).join(' · ') + ' = ' + altUnitList.map(function (u) { return (u.useName || '다른 용도') + ' ' + fmt(u.hh, 0) + '실'; }).join(' · ') + ' (복합용도 타입표 중 하나와 일치 — 「세대수」 라벨과 Σ' + unitWord + ' ' + fmt(unitTotal, 0) + unitSuffix + '는 다른 용도 기준이므로 불일치 아님)'
        });
        else if (hhCross.length) chk('R-EX-08', '「세대수」 라벨 교차값 일치', P, {
          value: r2(unitTotal), message: '「세대수」 라벨 값 ' + hhCross.map(function (h) { return h.cell + '→' + fmt(h.v, 0); }).join(' · ') + ' = ' + unitWord + ' 합계 ' + fmt(unitTotal, 0) + unitSuffix + ' — 일치'
        });
      }
    } else if (unitTotal != null) {
      chk('R-EX-08', unitWord + ' 확인', P, { value: unitTotal, message: unitWord + ' ' + fmt(unitTotal, 0) + unitSuffix + ' 인식(' + (C_.units || C_.hh || C_.hhFromTypes || '') + ')' + (S.roomTableUsed ? ' — 분양면적표 「실수」 표' : '') + (F_.hhFromTypes != null && F_.hh != null && F_.hhFromTypes !== F_.hh ? ' · 타입합계 ' + fmt(F_.hhFromTypes, 0) + '과 불일치' : '') });
    } else if (useKind === '물류') {
      chk('R-EX-08', '세대수 — 비주거(물류창고) 용도라 해당 없음', P, { message: '물류창고·창고시설 개요 — 세대수·호실수 없음(정상). 연면적·하역공간·주차 중심 검산(R-EX-27)' });
    } else if (useKind === '지식산업센터') {
      chk('R-EX-08', '세대수 — 지식산업센터(비주거)라 해당 없음', P, { message: '지식산업센터 개요 — 주거 세대수 없음(정상). 제조형·업무형·지원시설·기숙사 구성은 R-EX-25' });
    } else if (useKind === '숙박') {
      chk('R-EX-08', '객실(호실) 수 확인', N, { message: '숙박시설 개요에서 객실 수(실수·호실수)를 읽지 못했습니다 — 분양면적표 실수 행·「세대수」 라벨 확인 필요' });
    } else {
      chk('R-EX-08', '세대수 확인', N, { message: '세대수 라벨·타입 표에서 세대수를 읽지 못했습니다(오피스텔 실수 등 분리 필요).' });
    }

    // ── R-EX-09 주차 ──
    var pk = S.park;
    if (pk && (pk.law || pk.plan)) {
      var lawV = pk.law ? pk.law.v : null, planV = pk.plan ? pk.plan.v : null;
      // 계획(지상+지하)=합계
      if (pk.ground && pk.under && planV != null) {
        var sumG = pk.ground.v + pk.under.v;
        var diffG = planV - sumG;
        var extraOk = false;
        if (Math.abs(diffG) <= TOL.count) extraOk = true;
        else if (diffG > 0) {
          // 지상·지하 외에 근린생활시설 등 다른 용도 주차가 더해진 경우: 같은 계획 열 근처에 그 차이와 같은 값이 있는지
          var pcol = pk.plan.cell ? splitAddr(pk.plan.cell).c : 0, prow = pk.plan.cell ? splitAddr(pk.plan.cell).r : 0;
          for (var rr9 = Math.max(1, prow - 10); rr9 <= prow; rr9++) for (var cc9 = Math.max(1, pcol - 2); cc9 <= pcol + 1; cc9++) {
            var vv9 = numAt(sheet, rr9, cc9); if (vv9 != null && Math.abs(vv9 - diffG) <= TOL.count) extraOk = true;
          }
        }
        chk('R-EX-09', '주차 계획 = 지상 + 지하(+기타)', extraOk ? P : N, {
          value: r2(planV), expected: r2(sumG), diff: r2(sumG - planV), cells: [pk.plan.cell, pk.ground.cell, pk.under.cell],
          message: '계획 ' + fmt(planV, 0) + '대 vs 지상 ' + fmt(pk.ground.v, 0) + ' + 지하 ' + fmt(pk.under.v, 0) + ' = ' + fmt(sumG, 0) + (Math.abs(diffG) <= TOL.count ? ' 일치' : extraOk ? ' · 차이 ' + fmt(diffG, 0) + '대는 근린생활 등 별도 용도 주차로 합산됨' : ' (차이 ' + fmt(diffG, 0) + ' — 장애인·기계식 등 별도 계상 확인)')
        });
      }
      if (lawV != null && planV != null) {
        var above = planV >= lawV - 0.0001;
        // 법정 이내(초과 아님)
        chk('R-EX-09', '주차 계획 ≥ 법정', above ? P : F, {
          value: r2(planV), expected: r2(lawV), diff: r2(planV - lawV), cells: [pk.plan.cell, pk.law.cell],
          message: '계획 ' + fmt(planV) + '대 vs 법정 ' + fmt(lawV) + '대 → ' + (above ? '충족(' + fmt(planV / lawV * 100, 1) + '%)' : '미달(' + fmt(planV - lawV) + '대 부족)')
        });
        // 장애인 3%
        var disMin = Math.ceil(lawV * 0.03 - 1e-9);
        if (pk.disabled) {
          var okD = pk.disabled.v >= disMin;
          chk('R-EX-09', '장애인 주차 ≥ ceil(법정×3%)', okD ? P : F, { value: pk.disabled.v, expected: disMin, diff: pk.disabled.v - disMin, cells: [pk.disabled.cell],
            message: '장애인 ' + fmt(pk.disabled.v, 0) + '대 vs ceil(' + fmt(lawV) + '×3%) = ' + disMin + '대 ' + (okD ? '충족' : '미달') });
        } else if (lawV >= 10) chk('R-EX-09', '장애인 주차 3% 확인', N, { message: '장애인 주차 대수를 표에서 찾지 못했습니다(법정 ' + fmt(lawV) + '대 → 최소 ' + disMin + '대).' });
        // 전기차 5%
        var evMin = Math.round(planV * 0.05);
        if (pk.ev) {
          var okE = pk.ev.v >= evMin;
          chk('R-EX-09', '전기차(나눔카) ≥ 계획×5%', okE ? P : F, { value: pk.ev.v, expected: evMin, diff: pk.ev.v - evMin, cells: [pk.ev.cell],
            message: (pk.ev.note || '전기차') + ' ' + fmt(pk.ev.v, 0) + '대 vs round(' + fmt(planV, 0) + '×5%) = ' + evMin + '대 ' + (okE ? '충족' : '미달') });
        } else if (planV < 50) {
          // 총주차 50면 미만 → 설치 대상 아님(환경친화적 자동차법 시행령 §18조의5)
          chk('R-EX-09', '전기차 주차 — 설치 의무 대상 아님(총주차 50면 미만)', P, { value: r2(planV), expected: 0,
            message: '총주차(계획) ' + fmt(planV, 0) + '대 < 50면 → 환경친화적 자동차법 시행령 §18조의5 설치 의무 대상 아님(면제) — 파일에 전기차 대수 미기재는 정상' });
        } else chk('R-EX-09', '전기차 주차 5% 확인', N, { message: '전기차(환경친화차) 주차 대수가 파일에 없습니다(계획 ' + fmt(planV, 0) + '대 → ' + evMin + '대 필요 · 현행 신축 5% 기준, 2022-01-28 전 건축허가 기축시설이면 2% = ' + Math.round(planV * 0.02) + '대).' });
      }
    } else chk('R-EX-09', '주차대수 검산', N, { message: '주차대수 표를 인식하지 못했습니다(블록형 표 구조 확인 필요).' });
    // 지하주차장 면적 ↔ 대수×대당
    if (pk && pk.under && sheet) {
      var pkArea = findLabelNumeric(sheet, /^(지하주차장면적|지하주차장)$/, 60, 80);
      var unitArea = null, unitCell = null;
      for (var iu = 0; iu < sheet.list.length; iu++) { var xu = sheet.list[iu]; if (typeof xu.v === 'string' && /^(주차장기준면적|대당면적|주차장면적기준)$/.test(nz(xu.v))) { var nu = numAt(sheet, xu.r, xu.c + 1) || numAt(sheet, xu.r, xu.c + 2); if (nu != null) { unitArea = nu; unitCell = addrOf(xu.r, xu.c); break; } } }
      if (pkArea && pkArea.v) {
        var lo = pk.under.v * (unitArea || 33), hi = pk.under.v * (unitArea || 40) * 1.05;
        var okA = pkArea.v >= lo - 1 && pkArea.v <= hi + 1;
        chk('R-EX-09', '지하주차장 면적 ≈ 지하대수×대당(33~40㎡)', okA ? P : N, {
          value: pkArea.v, expected: fmt(lo, 0) + '~' + fmt(hi, 0), cells: [pkArea.cell],
          message: '지하주차장 ' + fmt(pkArea.v, 0) + '㎡ vs 지하 ' + fmt(pk.under.v, 0) + '대 × ' + (unitArea || '33~40') + '㎡' + (unitArea ? '' : '×1.05') + ' = ' + fmt(lo, 0) + '~' + fmt(hi, 0) + '㎡ ' + (okA ? '범위 내' : '범위 밖 — 대당면적·복도율 확인 필요') + (unitArea ? '' : ' [대당면적 가정]')
        });
      }
    }

    // ── R-EX-10 부대복리 ──
    if (S.amen && S.amen.found && S.amen.facilities.length) {
      var GROUP = /^(주민공동시설|주민공동시설등|경로당|어린이집|작은도서관|주민운동시설|어린이놀이터|다함께돌봄센터?)$/;
      var facilities = S.amen.facilities.filter(function (f) { return !/^(근린생활시설|상가)$/.test(f.name); }); // 주차 산정 표의 근생 행 제외
      var groupPlan = 0; facilities.forEach(function (f) { if (GROUP.test(f.name) && f.plan != null) groupPlan += f.plan; });
      var totalFac = facilities.filter(function (f) { return /^주민공동시설/.test(f.name) && f.law != null; })[0] || null;
      var totalOk = totalFac ? (groupPlan + TOL.area >= totalFac.law) : null;
      var short = [], subShort = [];
      facilities.forEach(function (f) {
        if (f.law == null || f.plan == null) return;
        if (/^주민공동시설/.test(f.name)) { if (f.plan + TOL.area < f.law && !totalOk) short.push(f.name + ' ' + fmt(f.plan) + '<' + fmt(f.law)); return; }
        if (f.plan + TOL.area >= f.law) return;
        var item = f.name + ' ' + fmt(f.plan) + '<' + fmt(f.law);
        if (GROUP.test(f.name) && totalOk) subShort.push(item); else short.push(item);
      });
      var bothN = facilities.filter(function (f) { return f.law != null && f.plan != null; }).length;
      chk('R-EX-10', '부대복리 시설별 계획 ≥ 법정', bothN === 0 ? N : (short.length ? F : (subShort.length ? N : P)), {
        value: facilities.length, diff: short.length,
        message: bothN === 0
          ? ('부대복리 표는 찾았으나 법정면적 열이 비어 있어 비교 불가(계획 ' + facilities.filter(function (f) { return f.plan != null; }).length + '개 시설 인식)')
          : ('부대복리 ' + facilities.length + '개 시설 중 법정·계획 비교 ' + bothN + '건 — ' + (short.length ? '미달: ' + short.join(' · ') : '모두 충족') +
            (subShort.length ? ' · 총량제 내 개별 기준 미달(총량 합계 ' + fmt(groupPlan) + (totalFac ? ' ≥ 법정 ' + fmt(totalFac.law) : '') + ' 충족 → 배분 확인): ' + subShort.slice(0, 3).join(' · ') : '')),
        facilities: facilities.map(function (f) { return { name: f.name, law: f.law, plan: f.plan, ground: f.ground, under: f.under, total: f.total }; })
      });
      // 총량제: 주민공동시설 총량 = 세대수 기반 식 (표본 공식 관행 2~2.5㎡/세대)
      if (totalFac && hhTotal) {
        var expect2 = hhTotal < 100 ? null : (hhTotal < 1000 ? hhTotal * 2 : 500 + hhTotal * 2);
        var expect25 = hhTotal < 100 ? null : (hhTotal < 1000 ? hhTotal * 2.5 : 500 + hhTotal * 2);
        var match2 = expect2 != null && Math.abs(totalFac.law - expect2) <= 1;
        var match25 = expect25 != null && Math.abs(totalFac.law - expect25) <= 1;
        var match125 = expect25 != null && Math.abs(totalFac.law - expect25 * 1.25) <= 1;
        chk('R-EX-10', '주민공동시설 총량제 법정면적', (match2 || match25 || match125) ? P : N, {
          value: r2(totalFac.law), expected: expect25 != null ? (fmt(expect2, 0) + '~' + fmt(expect25 * 1.25, 0)) : '-',
          message: '총량제 법정 ' + fmt(totalFac.law) + '㎡ vs 세대 ' + fmt(hhTotal, 0) + ' 기준 2㎡/세대=' + (expect2 != null ? fmt(expect2, 0) : '-') + ' · 2.5㎡/세대=' + (expect25 != null ? fmt(expect25, 0) : '-') + ' · 서울 ×1.25=' + (expect25 != null ? fmt(expect25 * 1.25, 0) : '-') + ' → ' + (match2 ? '2㎡/세대식' : match25 ? '2.5㎡/세대식' : match125 ? '서울 ×1.25식' : '어느 식과도 불일치(조례·시점 차이 확인 필요)') + ' [당시 기준]'
        });
      }
    } else chk('R-EX-10', '부대복리 시설 검산', N, { message: '부대복리 시설 표를 인식하지 못했습니다.' });

    // ── R-EX-11 조경·공개공지 ──
    var refSite0 = site != null ? site : siteGross;
    if (refSite0 != null && refSite0 > 0 && refSite0 < 200) {
      // 건축법 §42①: 대지면적 200㎡ 미만 → 조경 의무 없음
      chk('R-EX-11', '조경 의무 면제(대지 200㎡ 미만)', P, { value: r2(refSite0),
        message: '대지면적 ' + fmt(refSite0) + '㎡ < 200㎡ → 건축법 §42① 조경 의무 대상 아님(면제)' + (F_.land != null ? ' · 파일 조경면적 ' + fmt(F_.land) + '㎡' : '') });
    } else if (F_.land != null) {
      var refSite = refSite0;
      if (F_.landLawPct != null && refSite != null) {
        var need = refSite * F_.landLawPct / 100;
        var okL = F_.land + TOL.area >= need;
        var rateTxt = rec_landRateTxt(S);
        if (rateTxt === '-') rateTxt = fmt(F_.land / refSite * 100) + '%(계산)';
        chk('R-EX-11', '조경면적 ≥ 대지×법정%', okL ? P : F, { value: r2(F_.land), expected: r2(need), diff: r2(F_.land - need), cells: [C_.land, C_.landLawPct],
          message: '조경 ' + fmt(F_.land) + '㎡ vs 대지 ' + fmt(refSite) + ' × ' + F_.landLawPct + '% = ' + fmt(need) + '㎡ ' + (okL ? '충족' : '미달') + ' (계획 비율 ' + rateTxt + ')' +
            (S.landLawArea ? ' · 파일 법적규정면적 ' + S.landLawArea.cell + '=' + fmt(S.landLawArea.v) + '㎡ (대지의 ' + fmt(S.landLawArea.v / refSite * 100) + '%)' + (Math.abs(S.landLawArea.v / refSite * 100 - F_.landLawPct) > 0.1 ? ' — 법정 텍스트 ' + F_.landLawPct + '%와 불일치 확인' : '') : '') });
      } else if (F_.landRate != null) {
        chk('R-EX-11', '조경면적 비율', N, { value: F_.landRate, message: '조경 ' + fmt(F_.land) + '㎡ = 대지의 ' + fmt(F_.landRate) + '% — 법정 비율이 파일에 없어 현행 조례(대지규모별 5/10/15%) 대조 필요', });
      } else chk('R-EX-11', '조경면적 검산', N, { message: '조경면적은 있으나 법정 비율(조례)이 파일에 없어 대조 불가 — 확인 필요' });
    } else chk('R-EX-11', '조경면적 검산', N, { message: '조경면적을 읽지 못했습니다.' });
    if (F_.pub != null) {
      var refSite2 = site != null ? site : siteGross;
      if (F_.pubLawPct != null && refSite2 != null) {
        var need2 = refSite2 * F_.pubLawPct / 100;
        var okP = F_.pub + TOL.area >= need2;
        chk('R-EX-11', '공개공지 ≥ 대지×법정%', okP ? P : F, { value: r2(F_.pub), expected: r2(need2), diff: r2(F_.pub - need2), cells: [C_.pub], message: '공개공지 ' + fmt(F_.pub) + '㎡ vs 대지×' + F_.pubLawPct + '% = ' + fmt(need2) + '㎡ ' + (okP ? '충족' : '미달') });
      } else if (F_.pubRate != null) {
        chk('R-EX-11', '공개공지 비율', N, { value: F_.pubRate, message: '공개공지 ' + fmt(F_.pub) + '㎡ = 대지의 ' + fmt(F_.pubRate) + '% — 법정 비율 미기재로 확인 필요' });
      } else chk('R-EX-11', '공개공지 검산', N, { message: '공개공지 값은 있으나 법정 비율이 없어 대조 불가' });
    }

    // ── R-EX-12 층별면적표 ↔ 개요 ──
    if (sheet && S.floorTable && S.floorTable.found) {
      var ft2 = S.floorTable, cmp = [];
      if (ft2.up && F_.gfaUp != null) cmp.push({ name: '지상', ov: F_.gfaUp, ft: ft2.up.v, cell: ft2.up.cell });
      if (ft2.down && F_.gfaDown != null) cmp.push({ name: '지하', ov: F_.gfaDown, ft: ft2.down.v, cell: ft2.down.cell });
      if (ft2.total && F_.gfa != null) cmp.push({ name: '총계', ov: F_.gfa, ft: ft2.total.v, cell: ft2.total.cell });
      if (cmp.length) {
        var bad12 = cmp.filter(function (c) { return Math.abs(c.ov - c.ft) > TOL.area; });
        chk('R-EX-12', '층별면적표 ↔ 개요 연면적 교차', bad12.length ? F : P, { diff: bad12.length,
          message: cmp.map(function (c) { return c.name + ' 개요 ' + fmt(c.ov) + ' vs 층별표 ' + fmt(c.ft) + (Math.abs(c.ov - c.ft) <= TOL.area ? ' 일치' : ' ≠'); }).join(' · '),
          detail: cmp });
      }
      if (ft2.heightTotal != null && F_.height != null) {
        var dH = ft2.heightTotal - F_.height;
        chk('R-EX-12', '층별표 층고 합 ↔ 개요 건물높이', Math.abs(dH) <= TOL.height ? P : N, { value: F_.height, expected: r2(ft2.heightTotal), diff: r2(dH), message: '개요 높이 ' + fmt(F_.height) + 'm vs 층별표 층고합 ' + fmt(ft2.heightTotal) + 'm ' + (Math.abs(dH) <= TOL.height ? '일치' : '차이 ' + fmt(dH) + 'm — 확인 필요') });
      }
    }
    // 별도 층별면적표 시트 — 변형 태그가 같으면 그 대안 개요와, 없으면 대표 개요와 교차
    floorSheets.forEach(function (fs) {
      var s2 = fs.sheet;
      var vname = fs.variant || '';
      var ovRec = S, ovF = F_;
      if (vname) {
        var sameVar = altRecords.filter(function (a) { return (a.variant || '') === vname; })[0];
        if (sameVar) { ovRec = sameVar; ovF = sameVar.fields; }
      }
      var ovName = ovRec === S ? S.sheet : ovRec.sheet;
      var ovSheet = book.byName.get(ovRec.sheet) || sheet;
      var det = floorSheetDetail(s2);
      if (!det.candidates.length) return;
      var gfaUp = ovF.gfaUp != null ? ovF.gfaUp : null, gfa = ovF.gfa != null ? ovF.gfa : null, gfaDown = ovF.gfaDown != null ? ovF.gfaDown : null;
      var upParts = (ovRec.floorTable && ovRec.floorTable.upParts) || null;
      var sorted = det.candidates.slice().sort(function (a, b) { return (b.v || 0) - (a.v || 0); });
      var hit = null;
      for (var si = 0; si < sorted.length && !hit; si++) {
        var cd = sorted[si];
        if (gfaUp != null && Math.abs(cd.v - gfaUp) <= TOL.area) hit = { kind: 'gfaUp', cd: cd };
        else if (gfa != null && Math.abs(cd.v - gfa) <= TOL.area) hit = { kind: 'gfa', cd: cd };
        else if (gfaDown != null && Math.abs(cd.v - gfaDown) <= TOL.area) hit = { kind: 'gfaDown', cd: cd };
        else if (upParts) {
          var pp = upParts.filter(function (p) { return p.v !== 0 && Math.abs(p.v - cd.v) <= TOL.area; })[0];
          if (pp) hit = { kind: 'part', cd: cd, part: pp };
        }
      }
      if (hit) {
        if (hit.kind === 'part') {
          var partsTxt = upParts.filter(function (p) { return p.v !== 0; }).map(function (p) { return (p.label || p.cell) + ' ' + fmt(p.v) + '㎡(' + p.cell + ')'; }).join(' + ');
          chk('R-EX-12', '층별면적표(' + s2.name + ') 합계 ↔ ' + ovName + ' 내장 층별표', P, {
            value: r2(hit.cd.v), expected: r2(hit.part.v), cells: [s2.name + '!' + hit.cd.cell],
            message: '층별면적표 지상 합계 ' + fmt(hit.cd.v) + '㎡ (' + s2.name + '!' + hit.cd.cell + ') = ' + ovName + ' 내장 층별표 「' + (hit.part.label || hit.part.cell) + '」 ' + fmt(hit.part.v) + '㎡ (' + hit.part.cell + ') — 용도 범위 차이: ' + ovName + ' 지상연면적 ' + fmt(gfaUp) + '㎡ = ' + partsTxt
          });
        } else {
          var kindTxt = hit.kind === 'gfaUp' ? '지상연면적' : hit.kind === 'gfaDown' ? '지하연면적' : '총연면적';
          chk('R-EX-12', '층별면적표(' + s2.name + ') 합계 ↔ ' + ovName + ' ' + kindTxt, P, {
            value: r2(ovF[hit.kind]), expected: r2(hit.cd.v), cells: [s2.name + '!' + hit.cd.cell],
            message: ovName + ' ' + kindTxt + ' ' + fmt(ovF[hit.kind]) + '㎡ = 층별면적표(' + s2.name + ') 합계 ' + fmt(hit.cd.v) + '㎡ (' + hit.cd.cell + ') 일치'
          });
        }
      } else {
        // 불일치: 가장 큰 합계 후보를 기준으로 차이·층 범위 진단
        var top = sorted[0];
        var st = det.floorStatsFor(top.col, top.row);
        // 개요 내장 층별표 구성 소계(upParts) 중 가장 가까운 것과 우선 비교(용도 범위 맞춤)
        var nearPart = null;
        if (upParts) upParts.filter(function (p) { return p.v !== 0; }).forEach(function (p) { if (!nearPart || Math.abs(p.v - top.v) < Math.abs(nearPart.v - top.v)) nearPart = p; });
        var cmpV = nearPart ? nearPart.v : gfaUp;
        var cmpName = nearPart ? (ovName + ' 내장 층별표 「' + (nearPart.label || nearPart.cell) + '」 ' + nearPart.cell) : (ovName + ' 지상연면적');
        var dUp = cmpV != null ? top.v - cmpV : null;
        var bits = [];
        bits.push('층별면적표(' + s2.name + ') ' + (top.label || '합계') + ' 최대값 ' + fmt(top.v) + '㎡ (' + s2.name + '!' + top.cell + ')');
        if (st.n) bits.push('면적 있는 층 ' + st.n + '개' + (st.minF != null && st.maxF != null ? ' (' + st.minF + '~' + st.maxF + 'F)' : ''));
        if (det.labelMaxFloor != null) bits.push('표 라벨 최고 ' + det.labelMaxFloor + 'F');
        if (ovF.floors != null) bits.push(ovName + ' 지상 ' + ovF.floors + '층');
        if (cmpV != null) bits.push(cmpName + ' ' + fmt(cmpV) + '㎡ (차이 ' + fmt(dUp) + '㎡' + (Math.abs(dUp) > TOL.area ? (dUp > 0 ? ', 층별표가 큼' : ', 층별표가 작음') : '') + ')' + (nearPart && gfaUp != null ? ' · ' + ovName + ' 지상연면적 ' + fmt(gfaUp) + '㎡' : ''));
        if (gfaDown != null) bits.push(ovName + ' 지하연면적 ' + fmt(gfaDown) + '㎡');
        var nMissing = (st.maxF != null && ovF.floors != null && st.maxF > ovF.floors) ? (st.maxF - ovF.floors) : null;
        if (dUp != null && dUp > 0 && nMissing && nMissing > 0 && st.n && st.sum > 0) {
          var perFloor = dUp / nMissing, avgFloor = st.sum / st.n;
          if (Math.abs(perFloor / avgFloor - 1) <= 0.5) bits.push('차이 ' + fmt(dUp) + '㎡ ≈ ' + nMissing + '개 층 × ' + fmt(perFloor) + '㎡ → ' + ovName + ' 내장 층별표가 ' + ovF.floors + '층까지만 반영(상위 ' + nMissing + '개 층 미반영) 의심');
          else bits.push('층별표가 개요보다 큼 — 다른 층수·용도 범위 또는 복사 잔재/미갱신 의심');
        } else if (dUp != null && Math.abs(dUp) > TOL.area) bits.push('층별표가 개요보다 큼 — 다른 층수·용도 범위 또는 복사 잔재/미갱신 의심');
        chk('R-EX-12', '층별면적표(' + s2.name + ') 합계 ↔ ' + ovName + ' 연면적', F, {
          value: cmpV != null ? r2(cmpV) : null, expected: r2(top.v), diff: dUp != null ? r2(dUp) : null, cells: [s2.name + '!' + top.cell],
          message: bits.join(' · ')
        });
      }
      // 개요 셀이 층별면적표 셀을 직접 참조하는 경우(해당 변형 개요 기준)
      ['gfaUp', 'gfaDown', 'gfa'].forEach(function (k) {
        if (ovRec.cells[k] == null || ovF[k] == null) return;
        var p = splitAddr(ovRec.cells[k]); var c12 = cellAt(ovSheet, p.r, p.c);
        if (!c12 || !c12.f) return;
        var refs = parseRefsInFormula(c12.f, ovRec.sheet).filter(function (r) { return r.sheet === s2.name; });
        if (!refs.length) return;
        refs.slice(0, 3).forEach(function (rf) {
          var v = numAt(s2, rf.r, rf.c);
          if (v != null && Math.abs(v - ovF[k]) <= TOL.area) chk('R-EX-12', '개요 ' + k + ' ← 층별면적표 참조', P, { value: ovF[k], expected: v, message: ovRec.sheet + ' ' + k + ' ' + fmt(ovF[k]) + ' = ' + s2.name + '!' + addrOf(rf.r, rf.c) + ' 참조 일치' });
        });
      });
    });

    // ── R-EX-13 역산 검산 ──
    if (F_.basements != null && F_.gfaDown != null && site != null) {
      var loB = Math.ceil(F_.gfaDown / (site * 0.85) - 1e-9), hiB = Math.ceil(F_.gfaDown / (site * 0.7) - 1e-9);
      var okB = F_.basements >= loB - 0 && F_.basements <= hiB + 1;
      chk('R-EX-13', '지하층수 역산 = ceil(지하연면적 ÷ (대지×0.7~0.85))', okB ? P : N, {
        value: F_.basements, expected: loB + '~' + hiB, cells: [C_.basements || ''],
        message: '계획 지하 ' + F_.basements + '층 vs 역산 ' + loB + '~' + hiB + '층 (지하연면적 ' + fmt(F_.gfaDown) + '㎡ ÷ 대지 ' + fmt(site) + '×0.7~0.85) → ' + (okB ? '범위 내(표본 관행 일치)' : '범위 밖 — 확인 필요') + ' [가정: 1개 층 바닥면적 = 대지의 0.7~0.85]'
      });
    } else if (F_.basements != null) chk('R-EX-13', '지하층수 역산', N, { message: '지하연면적·대지면적이 없어 지하층수 역산(가정) 확인 필요' });
    if (F_.farLaw != null && F_.farArea != null && site != null && F_.farLaw > 0) {
      var maxArea = site * F_.farLaw / 100;
      var needSite = F_.farArea / (F_.farLaw / 100);
      chk('R-EX-13', '법정 용적률 기준 허용 연면적 역산', F_.farArea <= maxArea + TOL.area ? P : F, {
        value: r2(F_.farArea), expected: r2(maxArea), diff: r2(maxArea - F_.farArea),
        message: '용적률산정면적 ' + fmt(F_.farArea) + '㎡ vs 대지 ' + fmt(site) + ' × 법정 ' + fmt(F_.farLaw) + '% = ' + fmt(maxArea) + '㎡ → ' + (F_.farArea <= maxArea + TOL.area ? '이내(여유 ' + fmt(maxArea - F_.farArea) + '㎡, 필요 대지 ' + fmt(needSite) + '㎡)' : '초과 — 확인 필요')
      });
      // 최대 세대수 역산(평균 공급면적 기준) [가정]
      var avgSupply = null;
      if (S.types && S.types.found && S.types.total && S.types.total.hh) avgSupply = (S.types.total.supply != null ? S.types.total.supply : (S.types.total.exc != null ? S.types.total.exc * 1.3 : null));
      if (avgSupply && hhTotal) {
        var maxHH = Math.floor(maxArea / (avgSupply / S.types.total.hh));
        chk('R-EX-13', '최대 세대수 역산(법정 용적률 기준)', hhTotal <= maxHH ? P : N, {
          value: hhTotal, expected: maxHH, diff: maxHH - hhTotal,
          message: '계획 ' + fmt(hhTotal, 0) + '세대 vs 역산 최대 ' + fmt(maxHH, 0) + '세대 (허용 연면적 ' + fmt(maxArea) + '㎡ ÷ 평균 공급면적 ' + fmt(avgSupply / S.types.total.hh) + '㎡) → ' + (hhTotal <= maxHH ? '이내' : '초과') + ' [가정: 타입 비율 유지]'
        });
      }
    }

    // ── R-EX-15 수식 신선도 ──
    var fstats = { formula: 0, cachedMissing: 0, followers: 0, recalcChecked: 0, recalcMismatch: [] };
    book.sheets.forEach(function (sh) {
      fstats.formula += sh.stats.formula;
      fstats.cachedMissing += sh.stats.noCache;
      fstats.followers += sh.stats.follower;
    });
    // 산술 수식 재계산 불일치(캐시값 신선도) — 앞선 1000개만
    book.sheets.forEach(function (sh) {
      if (sh.stats.formula > 4000) return; // 초대형 시트는 건너뜀
      var cnt = 0;
      for (var i15 = 0; i15 < sh.list.length && cnt < 400; i15++) {
        var x15 = sh.list[i15]; if (!x15.f || !isNum(x15.v)) continue;
        if (/[A-Za-z]+\s*\(/.test(x15.f) && !/^(SUM|ROUND|ROUNDUP|ROUNDDOWN|MAX|MIN|ABS|INT|SUMPRODUCT)/i.test(x15.f.trim())) continue;
        cnt++;
        var evr = ev.evalInSheet(x15.f, sh.name);
        if (!evr.ok) continue;
        fstats.recalcChecked++;
        if (Math.abs(evr.value - x15.v) > Math.max(0.01, Math.abs(x15.v) * 1e-9)) fstats.recalcMismatch.push({ sheet: sh.name, cell: addrOf(x15.r, x15.c), cached: x15.v, recalc: evr.value, f: x15.f });
      }
    });
    chk('R-EX-15', '수식 신선도(캐시 없음·공유 수식·재계산 불일치)', (fstats.cachedMissing > 0 || fstats.recalcMismatch.length > 0) ? N : P, {
      value: fstats,
      message: '수식 ' + fmt(fstats.formula, 0) + '칸 · 캐시값 없음 ' + fstats.cachedMissing + '칸 · 공유수식 f=null ' + fstats.followers + '칸 · 산술 재계산 ' + fstats.recalcChecked + '칸 중 불일치 ' + fstats.recalcMismatch.length + '칸' +
        (fstats.recalcMismatch.length ? ' (' + fstats.recalcMismatch.slice(0, 3).map(function (m) { return m.sheet + '!' + m.cell + ' 캐시 ' + fmt(m.cached) + '≠계산 ' + fmt(m.recalc); }).join(' · ') + ')' : ''),
      detail: fstats.recalcMismatch.slice(0, 8)
    });

    // ── R-EX-16 대안·숨김 시트·복사 잔재 ──
    var altList = altRecords.map(function (a) { return { sheet: a.sheet, variant: a.variant || null, hidden: a.hidden, grade: a.grade, name: a.fields.name || null, addr: a.fields.addr || null, site: a.fields.site || null, hh: a.fields.hh || null, far: a.fields.far || null }; });
    chk('R-EX-16', '대안·숨김 시트 보존', (altList.length || hiddenSheets.length) ? P : P, {
      value: { primary: S.sheet, alternatives: altList.length, hidden: hiddenSheets.length },
      message: (altList.length ? '대안/보조 개요 시트 ' + altList.length + '장 보존: ' + altList.slice(0, 6).map(function (a) { return a.sheet + (a.hidden !== 'visible' ? '[숨김]' : ''); }).join(', ') + (altList.length > 6 ? ' 외' : '') : '단일 개요 시트') + (hiddenSheets.length ? ' · 숨김 시트 ' + hiddenSheets.length + '장(' + hiddenSheets.map(function (h) { return h.name; }).join(', ') + ') 자동 기준안 제외' : '')
    });
    // 복사 잔재: 시트 간 사업명·위치 불일치
    var names = candidates.filter(function (c) { return c.fields.name; }).map(function (c) { return { sheet: c.sheet, name: c.fields.name, addr: c.fields.addr || '' }; });
    var remnants = [];
    for (var a = 0; a < names.length; a++) for (var b = a + 1; b < names.length; b++) {
      if (names[a].name && names[b].name && similarity(names[a].name, names[b].name) < 0.25) remnants.push({ a: names[a], b: names[b], kind: '사업명' });
    }
    // 파일명·제목 텍스트 불일치 (예: 청파동 파일인데 '휘경동 역세권…', 광진 파일인데 '잠원동…', 이천마장인데 '인천가정 6블럭')
    var titleMismatch = [];
    var fnameBase = String(fileName || '').replace(/^.*[\\/]/, '');
    book.sheets.forEach(function (sh) {
      sh.list.slice(0, 60).forEach(function (x) {
        if (typeof x.v !== 'string' || x.v.length < 6 || x.v.length > 80) return;
        if (x.r > 6) return;
        var t = x.v.trim();
        if (/번지|일원/.test(t)) return;
        if (!/청년주택|사업\s*검토|블럭|블록|계획안/.test(t)) return;
        var dts = (t.match(/[가-힣A-Za-z0-9]{1,6}(?:동|읍|면|리)\d?가?/g) || []).filter(function (d) { return !/구$/.test(d); });
        if (dts.length) {
          var hit = dts.some(function (d) { return fnameBase.indexOf(d) >= 0; });
          if (!hit) { titleMismatch.push({ sheet: sh.name, cell: addrOf(x.r, x.c), text: t }); return; }
        } else if (/블럭|블록/.test(t)) {
          var tokens = fnameBase.replace(/\.[^.]+$/, '').replace(/[0-9.\-_()]+/g, ' ').split(/\s+/).filter(function (tk) { return tk.length >= 2; });
          var tNoSp = t.replace(/\s+/g, '');
          var any = tokens.some(function (tk) { return tNoSp.indexOf(tk) >= 0; });
          if (tokens.length >= 2 && !any) titleMismatch.push({ sheet: sh.name, cell: addrOf(x.r, x.c), text: t });
        }
      });
    });
    // 사업명 안의 '○○동' 지명이 대지위치에 없으면 (구/시/군 제외 — 지구·단지명 오인 방지)
    if (names.length) {
      names.forEach(function (n) {
        var toks = String(n.name).replace(/[^가-힣A-Za-z0-9]+/g, ' ').split(/\s+/).filter(function (t) { return /(동|읍|면|리)$/.test(t) && t.length >= 3; });
        if (toks.length && n.addr) {
          var miss = toks.filter(function (t) { return n.addr.indexOf(t.replace(/(동|읍|면|리)$/, '')) < 0; });
          if (miss.length >= Math.max(1, Math.ceil(toks.length * 0.7))) remnants.push({ kind: '사업명↔위치', name: n.name, addr: n.addr, sheet: n.sheet });
        }
      });
    }
    var remnantAll = remnants.slice(0, 6).concat(titleMismatch.slice(0, 4).map(function (m) { return { kind: '시트 제목↔파일명', sheet: m.sheet, cell: m.cell, text: m.text }; }));
    if (remnantAll.length) chk('R-EX-16', '복사 잔재(시트 간 사업명·위치 불일치)', F, {
      value: remnantAll.length,
      message: '복사 잔재 의심: ' + remnantAll.slice(0, 4).map(function (r) {
        if (r.kind === '사업명↔위치') return r.sheet + ' 사업명「' + r.name + '」↔위치「' + r.addr + '」';
        if (r.kind === '시트 제목↔파일명') return r.sheet + '!' + r.cell + '「' + r.text + '」';
        return r.a.sheet + '「' + r.a.name + '」≠' + r.b.sheet + '「' + r.b.name + '」';
      }).join(' · '),
      detail: remnantAll
    });

    // ── R-EX-17 하드코딩 상수 ──
    var constHits = [];
    (function () {
      var sh = sheet;
      // 1) 합계 라벨 행에서 수식이 아닌 숫자
      for (var i17 = 0; i17 < sh.list.length; i17++) {
        var x17 = sh.list[i17]; if (typeof x17.v !== 'string') continue;
        if (!/^(합\s*계|합계|총\s*계|총계|소\s*계|소계)$/.test(nz(x17.v))) continue;
        for (var cc = x17.c + 1; cc <= Math.min(sh.maxC, x17.c + 12); cc++) {
          var y = cellAt(sh, x17.r, cc);
          if (y && isNum(y.v) && !y.f && Math.abs(y.v) > 0.5) constHits.push({ cell: addrOf(y.r, y.c), kind: '합계행 상수', v: r2(y.v) });
        }
      }
      // 2) 핵심 요약 셀이 수식 없이 상수 (건축면적·대지면적·연면적·용적률산정면적·조경면적 등)
      ['bld', 'site', 'gfa', 'gfaUp', 'farArea', 'land', 'hh'].forEach(function (k) {
        if (!C_[k]) return; var p = splitAddr(C_[k]); var y = cellAt(sh, p.r, p.c);
        if (y && isNum(y.v) && !y.f) constHits.push({ cell: C_[k], kind: '핵심값 상수(' + k + ')', v: r2(y.v) });
      });
      // 3) 수식 안 하드코딩 숫자 (330+69, 152+233, 425-E37 등 — 3.3058·0.3025·0.85·0.7·1.05·0.03·0.3 등 관용상수 제외)
      var inFormula = [];
      var ALLOW = [0.3025, 3.3058, 0.85, 0.7, 0.8, 1.05, 1.02, 1.03, 0.03, 0.1, 0.2, 0.15, 0.25, 0.3, 0.5, 0.04, 0.05, 0.06, 1.1, 1.15, 1.2, 1.3, 0.4, 0.02, 0.9, 0.75, 0.65, 0.1, 0.12, 0.21, 2.5, 1.25, 100, 60, 50, 43, 46, 48, 54, 55, 57, 59, 64, 66, 67, 69, 70, 74, 12, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 19, 2, 3, 4, 1, 0, 5, 7, 10, 30, 33, 35, 36, 40, 65, 75, 85, 95, 110, 120, 130, 134, 135, 150, 200, 300, 500];
      for (var i18 = 0; i18 < sh.list.length; i18++) {
        var z = sh.list[i18]; if (!z.f) continue;
        if (/[A-Za-z]+\s*\(/.test(z.f)) continue; // 함수는 건너뜀
        var fnum = z.f.match(/(?:^|[+\-*/(])\s*(\d+(?:\.\d+)?)\s*(?:[+\-*/)]|$)/g);
        if (!fnum) continue;
        var big = [];
        fnum.forEach(function (tok) { var m = /(\d+(?:\.\d+)?)/.exec(tok); if (!m) return; var n = +m[1]; if (n >= 1000 && ALLOW.indexOf(n) < 0) big.push(n); });
        if (big.length) inFormula.push({ cell: addrOf(z.r, z.c), f: z.f, literals: big });
      }
      constHits = constHits.concat(inFormula.slice(0, 10).map(function (x) { return { cell: x.cell, kind: '수식 내 상수', v: x.literals.join('·'), f: x.f }; }));
    })();
    chk('R-EX-17', '하드코딩 상수(수기 입력) 탐지', constHits.length ? N : P, {
      value: constHits.length,
      message: constHits.length ? ('수기 상수 ' + constHits.length + '곳: ' + constHits.slice(0, 7).map(function (c) { return c.cell + ' [' + c.kind + (c.f ? ' ' + String(c.f).slice(0, 22) : '') + ']'; }).join(' · ') + (constHits.length > 7 ? ' 외' : '') + ' — 수동 입력값(검증식 없음) 확인 필요') : '합계 행·핵심값에 상수 없음(모두 수식)',
      detail: constHits.slice(0, 20)
    });

    // ── R-EX-18 단위·표기 ──
    var pctNotes = [];
    if (rec_bcrPct(S)) pctNotes.push('건폐율 서식 ' + (S.bcrPct.basis === 'format' ? '%서식(비율→%)' : S.bcrPct.basis === 'ratio-inferred' ? '서식 없음·비율 추정' : S.bcrPct.basis === 'ambiguous' ? '단위 불명확(비율/% 경계)' : '% 그대로'));
    if (rec_farPct(S)) pctNotes.push('용적률 서식 ' + (S.farPct.basis === 'format' ? '%서식(비율→%)' : S.farPct.basis === 'ratio-inferred' ? '서식 없음·비율 추정' : S.farPct.basis === 'ambiguous' ? '단위 불명확' : '% 그대로'));
    var textLaw = [];
    if (S.bcrLawText) textLaw.push('건폐율 법정 "' + S.bcrLawText + '"');
    if (S.farLawText) textLaw.push('용적률 법정 "' + S.farLawText + '"');
    if (S.heightLawText) textLaw.push('높이 "' + S.heightLawText + '"');
    var unitIssue = [S.bcrPct, S.farPct].some(function (p) { return p && p.basis === 'ambiguous'; });
    chk('R-EX-18', '단위·표기 판별(% 서식·법정 텍스트)', unitIssue ? N : P, {
      value: { bcrBasis: S.bcrPct ? S.bcrPct.basis : null, farBasis: S.farPct ? S.farPct.basis : null, textLaw: textLaw.length },
      message: pctNotes.join(' · ') + (textLaw.length ? ' · 법정값 텍스트(검증 대상 아님): ' + textLaw.join(' / ') : '') + (unitIssue ? ' · 단위 불명확 — 확인 필요' : '')
    });

    // ── R-EX-19 평균평형 ──
    if (S.types && S.types.found && S.types.total && S.types.total.hh && S.types.total.exc) {
      var avgM2 = S.types.total.exc / S.types.total.hh, avgPy = avgM2 / PYEONG;
      var stated = findLabelNumeric(sheet, /^(평균평형|평균면적|평균전용)$/, 40, 120);
      var st2 = stated || findLabelNumericOnAnySheet(book, /^(평균평형|평균평형\(평\)|평균면적)$/);
      if (st2) {
        var statedM2 = st2.v < 200 ? st2.v * PYEONG : st2.v; // 평 단위 추정
        var dv = st2.v < 200 ? (st2.v - avgPy) : (st2.v - avgM2);
        var avgSupPy = S.types.total.supply ? (S.types.total.supply / S.types.total.hh / PYEONG) : null;
        var matchSup = avgSupPy != null && st2.v < 200 && Math.abs(st2.v - avgSupPy) <= 0.05;
        chk('R-EX-19', '평균평형 = Σ전용 ÷ Σ세대', Math.abs(dv) <= 0.05 ? P : N, { value: r2(avgPy) + '평', expected: st2.v, diff: r2(dv), cells: [st2.cell],
          message: 'Σ전용 ' + fmt(S.types.total.exc) + '㎡ ÷ ' + fmt(S.types.total.hh, 0) + '세대 = ' + fmt(avgM2) + '㎡ = ' + fmt(avgPy) + '평 · 파일 값 ' + st2.v + (st2.v < 200 ? '평' : '㎡') + ' (' + st2.cell + ') ' +
            (Math.abs(dv) <= 0.05 ? '일치' : '차이 ' + fmt(dv) + (matchSup ? ' — 파일 값은 Σ공급 ÷ Σ세대(' + fmt(avgSupPy) + '평) 기준과 일치(정의 차이)' : ' — 확인 필요')) });
      } else {
        chk('R-EX-19', '평균평형 = Σ전용 ÷ Σ' + unitSuffix, P, { value: r2(avgPy) + '평', message: '평균평형 = Σ전용 ' + fmt(S.types.total.exc) + '㎡ ÷ ' + fmt(S.types.total.hh, 0) + unitSuffix + ' = ' + fmt(avgM2) + '㎡ (' + fmt(avgPy) + '평) [계산값 — 파일에 평균평형 표기 없음]' });
      }
    } else if (useKind !== '기타') chk('R-EX-19', '평균평형 = Σ전용 ÷ Σ세대', P, { message: (useKind === '물류' ? '물류창고' : useKind === '지식산업센터' ? '지식산업센터' : '숙박시설') + ' — 주거 세대 타입표 없음(해당 없음)' });
    else chk('R-EX-19', '평균평형 = Σ전용 ÷ Σ세대', N, { message: '타입 전용합계·세대수가 없어 평균평형 계산 불가' });

    // ── R-EX-20 기준연도·지역 태그 ──
    var fileYear = null;
    var ym = /((?:19|20)\d{2})/.exec(fnameBase) || /^(\d{2})\.\d{2}\.\d{2}/.exec(fnameBase);
    if (ym) { fileYear = ym[1].length === 2 ? 2000 + (+ym[1]) : +ym[1]; }
    // 시트에서 옛 기준 표시(2012.05.29 등) 탐지
    var oldMarks = [];
    book.sheets.forEach(function (sh) { sh.list.forEach(function (x) { if (typeof x.v === 'string' && sh.name === '커뮤니티 설치기준') { var m = /(20\d{2})[.\-](\d{1,2})[.\-](\d{1,2})/.exec(x.v); if (m) oldMarks.push(x.v.trim()); } }); });
    var region = detectRegion(F_.addr || '') || detectRegion(fnameBase) || '(미상)';
    var ageTag = fileYear && fileYear < 2022;
    chk('R-EX-20', '기준연도·지역 태그(당시 기준 2열 병기)', (ageTag || oldMarks.length || !fileYear) ? N : P, {
      value: { fileYear: fileYear, region: region, oldMarks: oldMarks.slice(0, 2) },
      message: (fileYear ? '파일 연도 ' + fileYear + '년 양식' : '파일 연도 미상') + ' · 사업지역 ' + region + (oldMarks.length ? ' · 커뮤니티 기준 시점 표기 "' + oldMarks[0] + '"' : '') +
        ' → 이 파일의 부대복리·주차·건폐/용적 법정값은 작성 당시(' + (fileYear || '?') + ') 기준입니다. 현행 ' + BASE_DATE + ' 기준으로 덮어쓰지 않고 [당시 기준] 태그와 함께 병기 — 현행 조례 대조 필요.'
    });

    // ────────────────────────────────────────────────────────────── v1.2.0 복합용도 검산 (R-EX-21 ~ R-EX-24)
    var mixInfo = (function () {
      var uses = [];
      var byName = {};
      function addUse(name, units, exc, supply, src) {
        if (!name) return null;
        var u = byName[name];
        if (!u) {
          u = { name: name, units: null, unitWord: (name === '오피스텔' || name === '레지던스' || name === '숙박시설') ? '호실' : (name === '공동주택' || name === '도시형생활주택' || name === '임대주택' ? '세대' : '실'), exc: null, supply: null, source: src || null };
          byName[name] = u; uses.push(u);
        }
        if (units != null && u.units == null) u.units = units;
        if (exc != null && u.exc == null) u.exc = exc;
        if (supply != null && u.supply == null) u.supply = supply;
        return u;
      }
      (S.unitTables || []).forEach(function (ut) {
        var nm = ut.useName || useNameFromTitle(ut.title || '');
        if (!nm) return;
        addUse(nm, ut.hh, ut.exc, ut.supply, '타입표 ' + (ut.hdrCell || ''));
      });
      if (S.useTable && S.useTable.uses) S.useTable.uses.forEach(function (u) {
        var ex = byName[u.name];
        if (ex) {
          if (ex.units == null && u.units != null) ex.units = u.units;
          if (ex.exc == null && u.exc != null) ex.exc = u.exc;
          if (ex.supply == null && u.supply != null) ex.supply = u.supply;
          if (!ex.source) ex.source = '용도표';
        } else addUse(u.name, u.units, u.exc, u.supply, '용도표 ' + (u.totalRow ? '행' + u.totalRow : ''));
      });
      var areaByUse = (S.areaByUse && S.areaByUse.found) ? S.areaByUse.rows.map(function (r) { return { name: r.name, area: r2(r.area), extra: r.extra != null ? r2(r.extra) : null, parking: r.parking != null ? r2(r.parking) : null, cell: r.cell }; }) : null;
      var areaSum = null, extraSum = 0;
      if (areaByUse && areaByUse.length) { areaSum = r2(areaByUse.reduce(function (a, r) { return a + (r.area || 0); }, 0)); areaByUse.forEach(function (r) { extraSum += (r.extra || 0) + (r.parking || 0); }); extraSum = r2(extraSum); }
      var inputs = [];
      book.sheets.forEach(function (sh) {
        var m = /^입력-(주거|오피스텔|레지던스)/.exec(sh.name);
        if (!m) return;
        var it = inputSheetTotal(sh);
        if (!it.found) return;
        var kind = m[1] === '주거' ? '공동주택' : (m[1] === '오피스텔' ? '오피스텔' : '레지던스');
        inputs.push({ sheet: sh.name, kind: kind, total: r2(it.total), cell: sh.name + '!' + it.totalCell, typeCounts: it.typeCounts || null });
      });
      var floorGroups = [];
      sheetInfo.forEach(function (xi) {
        if (xi.role !== '층별면적') return;
        var fu = floorUseSubtotals(xi.sheet);
        if (!fu.found) return;
        fu.groups.forEach(function (g) { floorGroups.push({ sheet: xi.name, name: g.name, up: r2(g.up), down: r2(g.down), total: r2(g.total), cell: xi.name + '!' + g.colCell }); });
      });
      var parkByUse = null;
      if (S.parkByUse && S.parkByUse.found && S.parkByUse.rows.length) {
        var prows = S.parkByUse.rows.map(function (r2_) { return { name: r2_.name, row: r2_.row, law: r2_.law, plan: r2_.plan, lawCell: r2_.lawCell, planCell: r2_.planCell }; });
        var sumLaw = 0, sumPlan = 0; prows.forEach(function (r2_) { sumLaw += (r2_.law || 0); sumPlan += (r2_.plan || 0); });
        parkByUse = { rows: prows, sumLaw: r2(sumLaw), sumPlan: r2(sumPlan),
          total: S.parkByUse.total ? { law: S.parkByUse.total.law, plan: S.parkByUse.total.plan, label: S.parkByUse.total.label, lawCell: S.parkByUse.total.lawCell, planCell: S.parkByUse.total.planCell } : null };
      }
      // 단독 '주차산정' 시트(다중 입력 템플릿): 용도별 법정·계획 표
      var parkSheet = null;
      sheetInfo.forEach(function (xi) {
        if (xi.role !== '주차' || parkSheet) return;
        var psu = parseParkByUse(xi.sheet);
        if (!psu.found || !psu.rows.length) return;
        var sLaw = 0, sPlan = 0;
        psu.rows.forEach(function (q) { sLaw += (q.law || 0); sPlan += (q.plan || 0); });
        parkSheet = { sheet: xi.name, rows: psu.rows.map(function (q) { return { name: q.name, law: q.law, plan: q.plan }; }), sumLaw: r2(sLaw), sumPlan: r2(sPlan), total: psu.total ? { law: psu.total.law, plan: psu.total.plan, lawCell: (xi.name + '!' + (psu.total.lawCell || '')).replace(/!$/, ''), planCell: (xi.name + '!' + (psu.total.planCell || '')).replace(/!$/, '') } : null };
      });
      return { uses: uses, byName: byName, areaByUse: areaByUse, areaSum: areaSum, extraSum: extraSum, inputs: inputs, floorGroups: floorGroups, parkByUse: parkByUse, parkSheet: parkSheet };
    })();
    var mixUseCount = mixInfo.uses.length;
    var mixAreaCount = mixInfo.areaByUse ? mixInfo.areaByUse.length : 0;
    var mixDetected = (mixUseCount >= 2) || (mixAreaCount >= 2) || (mixInfo.inputs.length > 0);
    function mixUseDesc(u) {
      var s = u.name;
      if (u.units != null) s += ' ' + fmt(u.units, 0) + (u.unitWord || '');
      if (u.exc != null || u.supply != null) s += (u.units != null ? '·' : ' ') + '전용 ' + fmt(u.exc, 0) + '㎡' + (u.supply != null ? '/공급 ' + fmt(u.supply, 0) + '㎡' : '');
      return s;
    }

    // R-EX-21 복합용도 분리 검산
    if (mixDetected) {
      var useBits = mixInfo.uses.map(mixUseDesc);
      chk('R-EX-21', '복합용도 구성 분리 인식', P, {
        value: { uses: mixUseCount, areaUses: mixAreaCount },
        message: '용도 ' + (useBits.length || mixAreaCount) + '개 분리 — ' + (useBits.length ? useBits.join(' + ') : mixInfo.areaByUse.map(function (a) { return a.name + ' ' + fmt(a.area, 0) + '㎡'; }).join(' + ')),
        detail: { uses: mixInfo.uses }
      });
      // 주거 / 비주거 비율
      if (mixInfo.areaByUse && mixInfo.areaByUse.length) {
        var resArea = 0, nonArea = 0;
        mixInfo.areaByUse.forEach(function (a) { if (isResidentialUse(a.name)) resArea += a.area || 0; else nonArea += a.area || 0; });
        var totA = resArea + nonArea;
        chk('R-EX-21', '주거/비주거 면적 비율', P, {
          value: { residential: r2(resArea), nonResidential: r2(nonArea) },
          message: '주거(공동주택 등) ' + fmt(resArea, 0) + '㎡ (' + (totA ? fmt(resArea / totA * 100, 1) : '-') + '%) · 비주거(오피스텔·판매·업무·근생 등) ' + fmt(nonArea, 0) + '㎡ (' + (totA ? fmt(nonArea / totA * 100, 1) : '-') + '%)'
        });
      }
      // 용도별 면적 합 = 연면적
      if (mixInfo.areaByUse && mixInfo.areaByUse.length) {
        var areaSum21 = mixInfo.areaSum;
        var combined21 = r2(areaSum21 + (mixInfo.extraSum || 0));
        var cands21 = [{ k: 'gfa', label: '총연면적', v: F_.gfa }, { k: 'farArea', label: '용적률산정연면적', v: F_.farArea }, { k: 'gfaUp', label: '지상연면적', v: F_.gfaUp }];
        var hit21 = null;
        cands21.forEach(function (c) { if (!hit21 && c.v != null && Math.abs(c.v - areaSum21) <= TOL.area + 0.01) hit21 = { c: c, v: areaSum21, kind: 'sum' }; });
        if (!hit21 && mixInfo.extraSum > 0) cands21.forEach(function (c) { if (!hit21 && c.v != null && Math.abs(c.v - combined21) <= TOL.area + 0.01) hit21 = { c: c, v: combined21, kind: 'combined' }; });
        var areaDetailTxt = mixInfo.areaByUse.map(function (a) { return a.name + ' ' + fmt(a.area, 0) + '㎡' + (a.extra || a.parking ? '(+기타 ' + fmt(a.extra || 0, 0) + (a.parking ? '·주차 ' + fmt(a.parking, 0) : '') + ')' : '') + '(' + a.cell + ')'; }).join(' + ');
        if (hit21) chk('R-EX-21', '용도별 면적 합 = ' + hit21.c.label, P, {
          value: hit21.v, expected: r2(hit21.c.v), diff: 0,
          message: (hit21.kind === 'combined' ? '용도별 시설면적 ' + fmt(areaSum21) + '㎡ + 기타공유·주차장 ' + fmt(mixInfo.extraSum) + '㎡ = ' : '용도별 면적 합 ') + fmt(hit21.v) + '㎡ = ' + hit21.c.label + ' ' + fmt(hit21.c.v) + '㎡ — ' + areaDetailTxt
        });
        else {
          var ref21 = F_.gfa != null ? F_.gfa : (F_.gfaUp != null ? F_.gfaUp : F_.farArea);
          var refLab21 = F_.gfa != null ? '총연면적' : (F_.gfaUp != null ? '지상연면적' : '용적률산정연면적');
          var useVal21 = (ref21 != null && Math.abs(ref21 - combined21) < Math.abs(ref21 - areaSum21)) ? combined21 : areaSum21;
          var diff21 = ref21 != null ? r2(ref21 - useVal21) : null;
          var hint21 = '';
          if (diff21 != null && Math.abs(diff21) > TOL.area) {
            var hintCell = null;
            for (var ih = 0; ih < sheet.list.length; ih++) {
              var xh = sheet.list[ih];
              if (!isNum(xh.v) || Math.abs(xh.v - Math.abs(diff21)) > Math.max(0.5, Math.abs(diff21) * 0.0001)) continue;
              if (xh.v < 100) continue;
              hintCell = { cell: addrOf(xh.r, xh.c), v: r2(xh.v) };
              for (var lch = xh.c - 1; lch >= Math.max(1, xh.c - 4); lch--) { var lth = textAt(sheet, xh.r, lch); if (lth) { hintCell.label = lth.trim(); break; } }
              if (hintCell.label) break;
            }
            if (hintCell) hint21 = ' — 차이와 같은 값 ' + hintCell.cell + ' ' + fmt(hintCell.v, 0) + '㎡' + (hintCell.label ? ' 「' + hintCell.label + '」' : '') + ' 발견: 용도별 면적표 누락 용도 확인';
          }
          chk('R-EX-21', '용도별 면적 합 = 총연면적', F, {
            value: useVal21, expected: ref21 != null ? r2(ref21) : null, diff: diff21,
            message: '용도별 면적 합 ' + fmt(useVal21) + '㎡ (' + (mixInfo.extraSum > 0 ? '시설면적 ' + fmt(areaSum21) + ' + 기타·주차 ' + fmt(mixInfo.extraSum) + '; ' : '') + areaDetailTxt + ') vs ' + refLab21 + ' ' + fmt(ref21) + '㎡ → 차이 ' + fmt(diff21) + '㎡' + hint21
          });
        }
      } else {
        chk('R-EX-21', '용도별 면적 합 = 총연면적', N, { message: '용도별 면적 합계표(용도별 면적 블록)를 찾지 못해 합계 검산을 건너뜁니다 — 용도 ' + (useBits.length ? useBits.join(' + ') : '?') });
      }
    }

    // R-EX-22 다중 입력 시트(입력-주거/오피스텔/레지던스)·층별면적표 용도 소계 ↔ 설계개요
    if (mixInfo.inputs.length) {
      mixInfo.inputs.forEach(function (it) {
        var ovV = null, ovWhere = '';
        if (it.kind === '공동주택') {
          var uh = mixInfo.byName['공동주택'];
          if (uh && uh.units != null) { ovV = uh.units; ovWhere = '설계개요 공동주택 세대수'; }
          else if (F_.unitsKind === '세대수' && F_.units != null) { ovV = F_.units; ovWhere = '설계개요 세대수'; }
          else if (F_.hh != null) { ovV = F_.hh; ovWhere = '설계개요 세대수'; }
        } else if (it.kind === '오피스텔') {
          var uo = mixInfo.byName['오피스텔'];
          if (uo && uo.units != null) { ovV = uo.units; ovWhere = '설계개요 오피스텔 호실수'; }
          else if (F_.officetelUnits != null) { ovV = F_.officetelUnits; ovWhere = '설계개요 오피스텔 실수'; }
        } else if (it.kind === '레지던스') {
          var ur = mixInfo.byName['레지던스'];
          if (ur && ur.units != null) { ovV = ur.units; ovWhere = '설계개요 레지던스'; }
        }
        if (ovV == null) {
          if (it.total === 0) return; // 입력 0·개요 미기재는 정상(미운영 용도)
          chk('R-EX-22', '다중 입력 시트(' + it.sheet + ') 총계 ↔ 개요', N, {
            value: it.total, message: it.sheet + ' 총계 ' + fmt(it.total, 0) + (it.kind === '공동주택' ? '세대' : '호실') + ' (' + it.cell + ') — 개요에 ' + it.kind + ' 수치가 없어 대조 불가'
          });
          return;
        }
        var d22 = r2((it.total || 0) - (ovV || 0));
        var tcTxt = it.typeCounts ? ' · 타입별 ' + Object.keys(it.typeCounts).map(function (k) { return k + ' ' + fmt(it.typeCounts[k], 0); }).join('·') : '';
        chk('R-EX-22', '다중 입력 시트(' + it.sheet + ') 총계 ↔ 설계개요', Math.abs(d22) <= 0 ? P : F, {
          value: r2(it.total), expected: r2(ovV), diff: d22, cells: [it.cell],
          message: it.sheet + ' 총계 ' + fmt(it.total, 0) + (it.kind === '공동주택' ? '세대' : '호실') + ' (' + it.cell + ')' + tcTxt + ' vs ' + ovWhere + ' ' + fmt(ovV, 0) + (it.kind === '공동주택' ? '세대' : '실') +
            (Math.abs(d22) <= 0 ? ' 일치' : ' — 불일치(차이 ' + (d22 > 0 ? '+' : '') + fmt(d22, 0) + ') 입력 시트 미갱신·복사 잔재 또는 개요 세대수 미반영 의심')
        });
      });
    }
    if (mixInfo.floorGroups.length && mixInfo.areaByUse && mixInfo.areaByUse.length) {
      var gCmp = 0, gBad = [], gMiss = [];
      mixInfo.floorGroups.forEach(function (g) {
        if (g.total == null) return;
        var ab = mixInfo.areaByUse.filter(function (a) { return a.name === g.name; })[0];
        if (!ab) { gMiss.push(g.name + ' ' + fmt(g.total, 0) + '㎡'); return; }
        gCmp++;
        if (Math.abs(g.total - ab.area) > TOL.area) gBad.push(g.name + ' 층별표 ' + fmt(g.total, 0) + ' vs 개요 ' + fmt(ab.area, 0) + ' (차이 ' + fmt(g.total - ab.area, 0) + '㎡)');
      });
      if (gCmp) chk('R-EX-22', '층별면적표 용도별 소계 ↔ 개요 용도별 면적', gBad.length ? F : P, {
        value: gCmp, diff: gBad.length,
        message: gBad.length ? ('층별면적표 용도별 소계가 개요 용도별 면적과 불일치: ' + gBad.slice(0, 4).join(' · ') + (gMiss.length ? ' · 개요에 없는 용도: ' + gMiss.slice(0, 3).join(', ') : '') + ' — 입력 시트·층별표가 다른 계획(복사 잔재)의 잔여 수치인지 확인')
          : ('층별면적표 용도별 소계 ' + gCmp + '개 용도가 개요 용도별 면적과 일치' + (gMiss.length ? ' · 개요에 없는 용도: ' + gMiss.slice(0, 3).join(', ') : ''))
      });
    }

    // R-EX-23 복합용도지역 분할·대안 시트 검산
    var altRecs23 = altRecords.filter(function (a) { return a && a.fields && (a.fields.site != null || a.fields.far != null || a.fields.gfaUp != null || a.fields.hh != null); });
    if (altRecs23.length) {
      var pSite23 = F_.useArea != null ? F_.useArea : F_.site;
      var v23 = altRecs23.map(function (a) {
        return { sheet: a.sheet, variant: a.variant || '', site: a.fields.site != null ? a.fields.site : null, useArea: a.fields.useArea != null ? a.fields.useArea : null, far: a.fields.far != null ? a.fields.far : null, bcr: a.fields.bcr != null ? a.fields.bcr : null, gfaUp: a.fields.gfaUp != null ? a.fields.gfaUp : null, gfa: a.fields.gfa != null ? a.fields.gfa : null, hh: a.fields.hh != null ? a.fields.hh : null, floors: a.fields.floors != null ? a.fields.floors : null };
      });
      var withSite23 = v23.filter(function (x) { return x.site != null && x.site > 0; });
      var sumSite23 = withSite23.reduce(function (a, x) { return a + (x.site || 0); }, 0);
      var isSplit23 = withSite23.length >= 2 && pSite23 != null && Math.abs(sumSite23 - pSite23) <= Math.max(1, pSite23 * 0.001);
      if (isSplit23) {
        var splitTxt = withSite23.map(function (x) { return x.sheet + ' ' + fmt(x.site) + '㎡(' + fmt(x.site / pSite23 * 100, 1) + '%' + (x.far != null ? '·용적률 ' + fmt(x.far) + '%' : '·용적률 미산정') + ')'; }).join(' + ');
        chk('R-EX-23', '복합용도지역 분할 — Σ구역 대지면적 = 통합 대지면적', P, {
          value: r2(sumSite23), expected: r2(pSite23), diff: r2(sumSite23 - pSite23),
          message: '구역별 대지면적 합 ' + fmt(sumSite23) + '㎡ = 통합 ' + fmt(pSite23) + '㎡ — ' + splitTxt
        });
        // 가중평균 용적률(용적률 미산정 구역은 0 기여로 보고 검산)
        if (F_.far != null) {
          var wFar23 = 0, anyFar23 = false;
          withSite23.forEach(function (x) { if (x.far != null) { wFar23 += x.site * x.far; anyFar23 = true; } });
          wFar23 = anyFar23 ? r2(wFar23 / pSite23) : null;
          if (wFar23 != null) {
            var dFar23 = r2(wFar23 - F_.far);
            chk('R-EX-23', '복합용도지역 가중평균 용적률 = 통합 용적률', Math.abs(dFar23) <= 0.05 ? P : F, {
              value: r2(F_.far), expected: wFar23, diff: dFar23,
              message: 'Σ(구역 대지×구역 용적률) ÷ 통합 대지 = ' + fmt(wFar23) + '% vs 통합 용적률 ' + fmt(F_.far) + '%' + (Math.abs(dFar23) <= 0.05 ? ' 일치' : ' (차이 ' + fmt(dFar23) + '%p — 용적률 미산정 구역 처리 확인)') +
                (withSite23.some(function (x) { return x.far == null; }) ? ' — 용적률 미산정 구역은 0 기여로 계산' : '')
            });
          }
        }
        if (F_.bcr != null) {
          var wBcr23 = 0, anyBcr23 = false;
          withSite23.forEach(function (x) { if (x.bcr != null && x.bcr <= 100) { wBcr23 += x.site * x.bcr; anyBcr23 = true; } });
          if (anyBcr23) {
            wBcr23 = r2(wBcr23 / pSite23);
            var dBcr23 = r2(wBcr23 - F_.bcr);
            chk('R-EX-23', '복합용도지역 가중평균 건폐율 = 통합 건폐율', Math.abs(dBcr23) <= 0.05 ? P : N, {
              value: r2(F_.bcr), expected: wBcr23, diff: dBcr23,
              message: 'Σ(구역 대지×구역 건폐율) ÷ 통합 대지 = ' + fmt(wBcr23) + '% vs 통합 건폐율 ' + fmt(F_.bcr) + '%' + (Math.abs(dBcr23) <= 0.05 ? ' 일치' : ' (차이 ' + fmt(dBcr23) + '%p)') + (withSite23.some(function (x) { return x.bcr == null || x.bcr > 100; }) ? ' — 건폐율 이상치·미산정 구역은 제외' : '')
            });
          }
        }
      } else {
        var altTxt23 = v23.map(function (x) { return x.sheet + (x.site != null ? ' 대지 ' + fmt(x.site) + '㎡' : '') + (x.far != null ? '·용적률 ' + fmt(x.far) + '%' : '') + (x.gfaUp != null ? '·지상 ' + fmt(x.gfaUp) + '㎡' : '') + (x.hh != null ? '·' + fmt(x.hh, 0) + '세대' : ''); }).join(' | ');
        var subZone = withSite23.filter(function (x) { return pSite23 != null && x.site < pSite23 * 0.999; });
        chk('R-EX-23', '대안·구역 시트 대조(복합용도지역 분할)', subZone.length ? N : P, {
          value: v23.length,
          message: (subZone.length ? '대안 시트 대지면적이 대표안과 다름(별도 부지·안 또는 일부 구역): ' : '대안 시트 ' + v23.length + '장 — ') + altTxt23 +
            (subZone.length && pSite23 ? ' — 대표안 대지 ' + fmt(pSite23) + '㎡ 기준 ' + fmt(subZone[0].site / pSite23 * 100, 1) + '% 규모(복합용도지역 분할·가중평균 대조는 대표안 기준 확인 필요)' : '')
        });
      }
    }

    // R-EX-24 용도별 주차대수 산정 검산
    if (mixInfo.parkByUse && mixInfo.parkByUse.rows.length) {
      var pbu = mixInfo.parkByUse;
      var pbuTxt = pbu.rows.map(function (r2_) { return r2_.name + ' 법정 ' + (r2_.law != null ? fmt(r2_.law, 0) : '-') + '/계획 ' + (r2_.plan != null ? fmt(r2_.plan, 0) : '-'); }).join(' · ');
      chk('R-EX-24', '용도별 주차대수 분리 인식', P, { value: pbu.rows.length, message: pbu.rows.length + '개 용도 — ' + pbuTxt });
      if (pbu.total) {
        var dLaw24 = pbu.total.law != null ? r2(pbu.total.law - pbu.sumLaw) : null;
        var dPlan24 = pbu.total.plan != null ? r2(pbu.total.plan - pbu.sumPlan) : null;
        var bad24 = [], soft24 = [];
        if (dLaw24 != null && Math.abs(dLaw24) > TOL.count) { if (dLaw24 < 0) bad24.push('법정 합계 ' + fmt(pbu.total.law, 0) + ' ≠ Σ법정 ' + fmt(pbu.sumLaw, 0) + ' (차이 ' + fmt(dLaw24, 0) + ')'); else soft24.push('법정 합계 ' + fmt(pbu.total.law, 0) + ' vs 포착 Σ' + fmt(pbu.sumLaw, 0) + ' (차이 +' + fmt(dLaw24, 0) + ')'); }
        if (dPlan24 != null && Math.abs(dPlan24) > TOL.count) { if (dPlan24 < 0) bad24.push('계획 합계 ' + fmt(pbu.total.plan, 0) + ' ≠ Σ계획 ' + fmt(pbu.sumPlan, 0) + ' (차이 ' + fmt(dPlan24, 0) + ')'); else soft24.push('계획 합계 ' + fmt(pbu.total.plan, 0) + ' vs 포착 Σ' + fmt(pbu.sumPlan, 0) + ' (차이 +' + fmt(dPlan24, 0) + ')'); }
        var sumFormulaNote24 = '';
        if (bad24.length) {
          // 합계 셀이 용도 행 일부를 누락했는지 (예: =SUM(H31:J33) 가 H30 공동주택 행 제외)
          var totCellAddr = (dPlan24 != null && Math.abs(dPlan24) > TOL.count) ? pbu.total.planCell : pbu.total.lawCell;
          if (totCellAddr && /^[A-Z]+\d+$/.test(totCellAddr)) {
            var tp24 = splitAddr(totCellAddr), tc24 = cellAt(sheet, tp24.r, tp24.c);
            if (tc24 && tc24.f) {
              var m24 = /SUM\(\$?[A-Z]+\$?(\d+)\s*:\s*\$?[A-Z]+\$?(\d+)\)/i.exec(tc24.f);
              var firstRow24 = pbu.rows.reduce(function (m_, r2_) { return Math.min(m_, r2_.row); }, 9999);
              sumFormulaNote24 = ' — 합계 셀 ' + totCellAddr + ' 수식 {' + tc24.f + '}' + (m24 && +m24[1] > firstRow24 ? '이 ' + m24[1] + '행부터 시작해 첫 용도 행(' + firstRow24 + '행)을 누락한 것으로 보임' : ' 확인 필요');
            }
          }
        }
        chk('R-EX-24', '용도별 주차 합계 = Σ용도별(법정·계획)', bad24.length ? F : (soft24.length ? N : P), {
          value: { law: pbu.total.law, plan: pbu.total.plan }, expected: { law: pbu.sumLaw, plan: pbu.sumPlan }, diff: { law: dLaw24, plan: dPlan24 },
          message: bad24.length ? bad24.join(' · ') + sumFormulaNote24
            : (soft24.length ? ('합계가 포착한 용도별 행 합보다 큼: ' + soft24.join(' · ') + ' — 세부 유형행 라벨 미기재 등으로 일부 행 미포착 가능(합계 수식 재확인 권장)')
              : ('법정 합계 ' + fmt(pbu.sumLaw, 0) + '대 = Σ용도별 · 계획 합계 ' + fmt(pbu.sumPlan, 0) + '대 = Σ용도별 일치'))
        });
      }
      // 공동주택 법정대수 ↔ 세대수 (용도별 행이 온전하게 포착된 경우만)
      var pbuComplete = pbu.rows.length === 1 || (pbu.total && Math.abs((pbu.total.law || 0) - pbu.sumLaw) <= TOL.count && Math.abs((pbu.total.plan == null ? pbu.sumPlan : pbu.total.plan) - pbu.sumPlan) <= TOL.count);
      var gh24 = pbuComplete ? pbu.rows.filter(function (r2_) { return r2_.name === '공동주택' && r2_.law != null; })[0] : null;
      var ghUnits = mixInfo.byName['공동주택'] && mixInfo.byName['공동주택'].units != null ? mixInfo.byName['공동주택'].units : (F_.hh != null ? F_.hh : null);
      if (gh24 && ghUnits) {
        var rate24 = gh24.law / ghUnits;
        chk('R-EX-24', '공동주택 법정주차 ↔ 세대수 (세대당 비율)', (rate24 >= 0.4 && rate24 <= 1.5) ? P : N, {
          value: r2(rate24), message: '공동주택 법정 ' + fmt(gh24.law, 0) + '대 ÷ ' + fmt(ghUnits, 0) + '세대 = ' + fmt(rate24, 2) + '대/세대 — ' + (rate24 >= 0.4 && rate24 <= 1.5 ? '세대당 1대 전후 관행 범위' : '세대당 비율 이례적 — 산식 기초(전용면적·세대당 기준) 확인')
        });
      }
    }
    // 단독 '주차산정' 시트 ↔ 설계개요 주차 합계 대조 (다중 입력 템플릿)
    if (mixInfo.parkSheet && mixInfo.parkSheet.total && (mixInfo.parkSheet.total.law != null || mixInfo.parkSheet.total.plan != null)) {
      var psT = mixInfo.parkSheet.total;
      var ovLaw = null, ovPlan = null, ovWhere = '';
      if (mixInfo.parkByUse && mixInfo.parkByUse.total) { ovLaw = mixInfo.parkByUse.total.law; ovPlan = mixInfo.parkByUse.total.plan; ovWhere = '설계개요 용도별 주차 합계'; }
      else if (pk && (pk.law || pk.plan)) { ovLaw = pk.law ? pk.law.v : null; ovPlan = pk.plan ? pk.plan.v : null; ovWhere = '설계개요 주차대수'; }
      if (ovLaw != null || ovPlan != null) {
        var dL = (psT.law != null && ovLaw != null) ? r2(psT.law - ovLaw) : null;
        var dP = (psT.plan != null && ovPlan != null) ? r2(psT.plan - ovPlan) : null;
        var psBad = (dL != null && Math.abs(dL) > TOL.count) || (dP != null && Math.abs(dP) > TOL.count);
        var psRowsTxt = mixInfo.parkSheet.rows.slice(0, 5).map(function (q) { return q.name + ' ' + (q.law != null ? fmt(q.law, 0) : '-') + '/' + (q.plan != null ? fmt(q.plan, 0) : '-'); }).join(' · ');
        chk('R-EX-24', '주차산정 시트 합계 ↔ 설계개요 주차 합계', psBad ? F : P, {
          value: { law: psT.law, plan: psT.plan }, expected: { law: ovLaw, plan: ovPlan }, diff: { law: dL, plan: dP },
          message: '주차산정 시트 합계 법정 ' + (psT.law != null ? fmt(psT.law, 0) + '대' : '미기재') + '/계획 ' + (psT.plan != null ? fmt(psT.plan, 0) + '대' : '미기재') + ' (' + (psT.lawCell || '') + (psT.planCell ? '/' + psT.planCell : '') + ') vs ' + ovWhere + ' 법정 ' + fmt(ovLaw, 0) + '대/계획 ' + fmt(ovPlan, 0) + '대' +
            (psBad ? ' → 불일치(차이 법정 ' + (dL != null ? (dL > 0 ? '+' : '') + fmt(dL, 0) : '-') + ' · 계획 ' + (dP != null ? (dP > 0 ? '+' : '') + fmt(dP, 0) : '-') + ') — 주차산정 시트 용도별(' + psRowsTxt + ')이 설계개요 기준과 다른 미갱신·복사 잔재 수치인지 확인' : ' 일치')
        });
      }
    }

    // ══════════════════════════════════════════════════════════════ v1.3.0 3순위 특화 검산 (R-EX-25 ~ R-EX-27)
    function dispOf(x) { return typeof x.v === 'string' ? x.v : (x.w || ''); }
    // 셀 라벨(표시값)이 정규식과 맞고 오른쪽 1~3열에 숫자가 있으면 그 숫자를 라벨값으로 읽는다
    function labeledNums(sh, re) {
      var out = [];
      for (var i = 0; i < sh.list.length && i < 8000; i++) {
        var x = sh.list[i];
        if (x.v == null) continue;
        var t = String(dispOf(x)).replace(/\s+/g, '');
        if (!t || t.length > 24 || !re.test(t)) continue;
        for (var cc = x.c + 1; cc <= Math.min(sh.maxC, x.c + 3); cc++) {
          var v = numAt(sh, x.r, cc);
          if (v != null) { out.push({ v: v, cell: addrOf(x.r, cc), labelCell: addrOf(x.r, x.c), label: t }); break; }
        }
      }
      return out;
    }
    // '시설면적 NNN㎡당 1대' 주차 산정기준 행: {use, basis, law, cell}
    function basisRows(sh) {
      var out = [];
      var bRe = /(\d{2,4}(?:\.\d+)?)\s*㎡\s*(?:\/\s*)?당\s*1\s*대|시설면적\s*\/\s*(\d{2,4})\s*㎡/;
      var basisSet = {};
      var i, x, d, m;
      for (i = 0; i < sh.list.length && i < 8000; i++) {
        x = sh.list[i]; if (x.v == null) continue;
        m = bRe.exec(String(dispOf(x)).replace(/\n/g, ' '));
        if (m) basisSet[+(m[1] || m[2])] = 1;
      }
      for (i = 0; i < sh.list.length && i < 8000; i++) {
        x = sh.list[i];
        if (x.v == null) continue;
        d = String(dispOf(x)).replace(/\n/g, ' ');
        m = bRe.exec(d);
        if (!m) continue;
        var basis = +(m[1] || m[2]);
        var useRaw = '';
        for (var lc = x.c - 1; lc >= Math.max(1, x.c - 4); lc--) { var lt = textAt(sh, x.r, lc); if (lt && lt.trim().length <= 14 && !/^(법|정|계획|산정기준|주차|용도)$/.test(nz(lt))) { useRaw = lt.trim(); break; } }
        if (!useRaw || /^(산정기준|법정|계획)$/.test(nz(useRaw))) {
          // v1.3.0: 산정기준 행 위의 용도명 행(예: D26 근린생활 / E26 지식산업센터(제조형) / G26 지식산업센터(업무형))
          for (var ur = x.r - 1; ur >= Math.max(1, x.r - 2) && !useRaw; ur--) { var ut = textAt(sh, ur, x.c); if (ut && ut.trim().length <= 16) useRaw = ut.trim(); }
        }
        // 법정대수: 같은 행 오른쪽 숫자(기준면적값은 제외), 없으면 같은 열 바로 아래 행
        var law = null, lcell = null;
        for (var rc = x.c + 1; rc <= Math.min(sh.maxC, x.c + 5); rc++) { var vv = numAt(sh, x.r, rc); if (vv != null && !basisSet[vv]) { law = vv; lcell = addrOf(x.r, rc); break; } }
        if (law == null) { var vb = numAt(sh, x.r + 1, x.c); if (vb != null && !basisSet[vb]) { law = vb; lcell = addrOf(x.r + 1, x.c); } }
        if (law == null) continue;
        out.push({ use: normUseName(useRaw) || useRaw, useRaw: useRaw, basis: basis, law: law, cell: lcell, basisCell: addrOf(x.r, x.c) });
      }
      return out;
    }

    // ── R-EX-25 지식산업센터(자족시설): 제조형(공장)·업무형(섹션오피스)·지원시설(근생)·기숙사 호실 분리 검산 ──
    if (useKind === '지식산업센터') {
      var jRows = (S.areaByUse && S.areaByUse.rows ? S.areaByUse.rows : []).filter(function (r) { return /^지식산업센터/.test(r.name); });
      var dormRow = (S.areaByUse && S.areaByUse.rows ? S.areaByUse.rows : []).filter(function (r) { return r.name === '기숙사'; })[0] || null;
      var supRow = (S.areaByUse && S.areaByUse.rows ? S.areaByUse.rows : []).filter(function (r) { return r.name === '근린생활시설'; })[0] || null;
      var jSplit = { mfg: null, off: null };
      jRows.forEach(function (r) {
        var v = r.exc != null ? r.exc : r.area;
        if (/제조형/.test(r.name) && !jSplit.mfg) jSplit.mfg = { v: v, cell: r.cell, src: '용도별 면적 ' + r.name };
        if (/업무형/.test(r.name) && !jSplit.off) jSplit.off = { v: v, cell: r.cell, src: '용도별 면적 ' + r.name };
      });
      labeledNums(sheet, /^제조형(공장|지식산업센터)?$/).forEach(function (x) { if (!jSplit.mfg && x.v > 100) jSplit.mfg = { v: x.v, cell: x.cell, src: '셀 라벨 ' + x.labelCell }; });
      labeledNums(sheet, /^업무형(지식산업센터)?$/).forEach(function (x) { if (!jSplit.off && x.v > 100) jSplit.off = { v: x.v, cell: x.cell, src: '셀 라벨 ' + x.labelCell }; });
      // v1.3.0: 용도별 면적 블록이 없는 파일(천안 백석동 등)은 층별 지식산업센터 분양면적표의 전용 합계를 분리값으로
      (S.unitTables || []).forEach(function (u) {
        if (u.hh != null || u.exc == null || !/^지식산업센터/.test(u.useName || '')) return;
        if (/제조형/.test(u.useName) && !jSplit.mfg) jSplit.mfg = { v: u.exc, cell: (u.hdrCell || '') + ' 표', src: '분양면적표 ' + u.title };
        if (/업무형/.test(u.useName) && !jSplit.off) jSplit.off = { v: u.exc, cell: (u.hdrCell || '') + ' 표', src: '분양면적표 ' + u.title };
      });
      var jTotal = jRows.filter(function (r) { return !/제조형|업무형/.test(r.name); })[0] || null;
      var jComp = [];
      if (jSplit.mfg) jComp.push('제조형 ' + fmt(jSplit.mfg.v) + '㎡(' + jSplit.mfg.cell + ')');
      if (jSplit.off) jComp.push('업무형 ' + fmt(jSplit.off.v) + '㎡(' + jSplit.off.cell + ')');
      if (jTotal) jComp.push('지식산업센터 ' + fmt(jTotal.area) + '㎡(' + jTotal.cell + ')');
      jRows.filter(function (r) { return /제조형|업무형/.test(r.name); }).forEach(function (r) { jComp.push(r.name + ' ' + fmt(r.exc != null ? r.exc : r.area) + '㎡'); });
      if (F_.dormUnits != null) jComp.push('기숙사 ' + fmt(F_.dormUnits, 0) + '실(' + (C_.dormUnits || '') + ')');
      if (dormRow) jComp.push('기숙사 면적 ' + fmt(dormRow.area) + '㎡');
      if (supRow) jComp.push('근린생활시설 ' + fmt(supRow.area) + '㎡');
      var bRows = basisRows(sheet);
      if (bRows.length) jComp.push('주차 기준 ' + bRows.map(function (b) { return (b.use || b.useRaw || '?') + ' ' + b.basis + '㎡당 1대→법정 ' + fmt(b.law, 0) + '대'; }).join(' · '));
      if (jComp.length) chk('R-EX-25', '지식산업센터 구성 분리 인식 (제조형·업무형·지원시설·기숙사)', P, {
        value: { mfg: jSplit.mfg ? r2(jSplit.mfg.v) : null, off: jSplit.off ? r2(jSplit.off.v) : null, dorm: F_.dormUnits != null ? F_.dormUnits : null, support: supRow ? r2(supRow.area) : null },
        message: jComp.join(' + ')
      });
      else chk('R-EX-25', '지식산업센터 구성 분리 인식 (제조형·업무형·지원시설·기숙사)', N, { message: '용도별 면적 블록·제조형/업무형 라벨·기숙사 표를 찾지 못했습니다.' });
      if (jSplit.mfg && jSplit.off) {
        var splitSum25 = r2(jSplit.mfg.v + jSplit.off.v);
        if (jTotal) {
          var jRef = jTotal.exc != null ? jTotal.exc : jTotal.area;
          var dJ25 = r2(splitSum25 - jRef);
          chk('R-EX-25', '제조형 + 업무형 = 지식산업센터 전용면적', Math.abs(dJ25) <= TOL.area ? P : N, {
            value: splitSum25, expected: r2(jRef), diff: dJ25, cells: [jSplit.mfg.cell, jSplit.off.cell, jTotal.cell],
            message: '제조형 ' + fmt(jSplit.mfg.v) + '㎡(' + jSplit.mfg.cell + ') + 업무형 ' + fmt(jSplit.off.v) + '㎡(' + jSplit.off.cell + ') = ' + fmt(splitSum25) + '㎡ vs 지식산업센터 ' + fmt(jRef) + '㎡(' + jTotal.cell + ')' +
              (Math.abs(dJ25) <= TOL.area ? ' 일치' : ' → 차이 ' + fmt(dJ25) + '㎡ — 제조형·업무형 합계 범위에 지하층 전용 등 일부 층이 빠졌는지(또는 중복인지) 확인 필요')
          });
        } else {
          chk('R-EX-25', '제조형 + 업무형 = 지식산업센터 전용면적', P, {
            value: splitSum25, message: '제조형 ' + fmt(jSplit.mfg.v) + '㎡ + 업무형 ' + fmt(jSplit.off.v) + '㎡ = ' + fmt(splitSum25) + '㎡ (전용면적 합 — 별도 지식산업센터 합계행 없음)'
          });
        }
      }
      if (F_.dormUnits != null) chk('R-EX-25', '기숙사 호실수 분리 인식 (지식산업센터 부속 기숙사)', P, {
        value: F_.dormUnits, message: '기숙사 ' + fmt(F_.dormUnits, 0) + '실(호실수) (' + (C_.dormUnits || '') + ') — 지식산업센터 분양면적표의 호실수가 아니라 기숙사 분양면적표의 세대수(호실)를 기숙사 호실수로 분리 저장' + (dormRow ? ' · 기숙사 면적 ' + fmt(dormRow.area) + '㎡(' + dormRow.cell + ')' : '')
      });
      if (bRows.length) {
        var bBad = [], bOk = 0, bTxt = [];
        bRows.forEach(function (b) {
          var area = null, areaSrc = '';
          var nm = b.use;
          var match = (S.areaByUse && S.areaByUse.rows ? S.areaByUse.rows : []).filter(function (r) {
            if (/^지식산업센터/.test(nm) && /^지식산업센터/.test(r.name)) return true;
            return r.name === nm;
          });
          if (match.length) { area = match.reduce(function (a, r) { return a + (r.area || 0); }, 0); areaSrc = '용도별 면적 ' + match.map(function (r) { return r.name + ' ' + fmt(r.area) + '㎡'; }).join('+'); }
          if (area == null) return;   // v1.3.0: 용도별 면적 블록이 없으면 기준면적 대조를 건너뛴다(다른 면적 기준 오비교 방지)
          var exp = area / b.basis;
          var d = b.law - exp;
          bTxt.push((nm || '?') + ' ' + fmt(area) + '㎡ ÷ ' + b.basis + '㎡ = ' + fmt(exp) + ' → 법정 ' + fmt(b.law) + '대');
          if (Math.abs(d) <= Math.max(1.01, exp * 0.01)) bOk++; else bBad.push((nm || '?') + ' 계산 ' + fmt(exp, 1) + '대 vs 파일 ' + fmt(b.law) + '대(차이 ' + fmt(d, 1) + ')');
        });
        if (bOk + bBad.length) chk('R-EX-25', '지식산업센터 주차 산정기준(시설면적÷기준면적) ↔ 법정대수', bBad.length ? F : P, {
          value: bOk, diff: bBad.length,
          message: bBad.length ? ('기준면적 산정과 불일치: ' + bBad.join(' · ') + ' — 기준면적·시설면적 범위 확인 (' + bTxt.join(' · ') + ')') : ('법정대수 = 시설면적 ÷ 기준면적 일치: ' + bTxt.join(' · '))
        });
      }
    }

    // ── R-EX-26 생활형숙박시설·호텔: 객실(실수) 수·전용면적·용도 표기 정합 ──
    if (useKind === '숙박') {
      var rt = S.roomTable || null;
      var roomV = rt && rt.total ? rt.total.rooms : (unitTotal != null ? unitTotal : null);
      var roomSrc = rt && rt.total && rt.total.rooms != null ? ('분양면적표 「실수」 표 ' + (rt.total.cell || '')) : (C_.units || C_.hh || '');
      if (roomV != null) chk('R-EX-26', '숙박시설 객실(호실) 수 인식', P, {
        value: r2(roomV), message: '객실 ' + fmt(roomV, 0) + '실 — ' + roomSrc + (rt && rt.rows && rt.rows.length ? ' · ' + rt.rows.filter(function (x) { return x.rooms != null && x.rooms > 0; }).length + '개 평형(' + rt.rows.filter(function (x) { return x.rooms != null && x.rooms > 0; }).map(function (x) { return (x.label || '평형').replace(/\s+/g, ' ') + ' ' + fmt(x.rooms, 0) + '실'; }).join(', ') + ')' : '') + (F_.officetelUnits != null && !rt ? ' [호실수로 분리 저장]' : '')
      });
      else chk('R-EX-26', '숙박시설 객실(호실) 수 인식', N, { message: '숙박 개요에서 객실(실수) 수를 읽지 못했습니다 — 「실수」 분양면적표 또는 「세대수」 라벨 확인 필요' });
      if (rt && rt.calcExc != null && rt.total && rt.total.exc != null) {
        var dR26 = r2(rt.total.exc - rt.calcExc);
        chk('R-EX-26', '객실 전용면적 합계 = Σ(실수×전용)', Math.abs(dR26) <= TOL.area ? P : F, {
          value: r2(rt.total.exc), expected: rt.calcExc, diff: dR26, cells: [rt.total.excCell],
          message: '전용합계 ' + fmt(rt.total.exc) + '㎡(' + (rt.total.excCell || '') + ') vs Σ(실수×전용) ' + fmt(rt.calcExc) + '㎡' + (Math.abs(dR26) <= TOL.area ? ' 일치' : ' (차이 ' + fmt(dR26) + '㎡)')
        });
      }
      // 용도 표기 정합: 개요·분양면적표의 용도명 ↔ 파일명·설계명
      var useNames26 = [];
      if (S.areaByUse && S.areaByUse.rows) S.areaByUse.rows.forEach(function (r) { if (r.name !== '근린생활시설') useNames26.push(r.name); });
      if (rt) useNames26.push('숙박시설(실수표)');
      var fn26 = String(fileName || '');
      var nameMismatch26 = null;
      var sheetHasLodging26 = false;
      for (var li26 = 0; li26 < sheet.list.length && !sheetHasLodging26; li26++) { var lx26 = sheet.list[li26]; if (typeof lx26.v === 'string' && /^(숙박시설|숙박시설분양면적표|생활형숙박시설)$/.test(nz(lx26.v))) sheetHasLodging26 = true; }
      if ((S.areaByUse && S.areaByUse.rows || []).some(function (r) { return r.name === '오피스텔'; }) && sheetHasLodging26) {
        nameMismatch26 = '용도별 면적표 라벨 「오피스텔」인데 층별표·분양면적표는 「숙박시설」 — 호텔(숙박) 개요에 오피스텔 표기가 남은 복사 잔재 의심';
      } else if (/호텔/.test(fn26) && F_.name && /오피스텔/.test(F_.name)) {
        nameMismatch26 = '파일명 「호텔」 vs 설계명 「' + F_.name + '」 — 오피스텔 계획안을 호텔 검토에 쓴 것인지 용도 확인 필요';
      }
      chk('R-EX-26', '숙박시설 용도 표기 정합(개요·분양면적표·파일명)', nameMismatch26 ? N : P, {
        value: useNames26.join(' · '), message: nameMismatch26 || ('용도명 ' + (useNames26.length ? useNames26.join(' · ') : (F_.use || '숙박')) + ' — 개요·분양면적표·파일명 일관')
      });
    }

    // ── R-EX-27 물류창고·물류센터: 창고·하역공간·부대 면적표, 층고, 시설면적당 주차 기준 ──
    if (useKind === '물류') {
      var lgCols = null;
      for (var li = 0; li < sheet.list.length && !lgCols; li++) {
        var lx = sheet.list[li]; if (typeof lx.v !== 'string' || nz(lx.v) !== '물류창고') continue;
        var lrow = sheet.list.filter(function (y) { return y.r === lx.r && y.c >= lx.c - 2 && y.c <= lx.c + 8; });
        var lload = lrow.filter(function (y) { return typeof y.v === 'string' && /^하역(공간|장|데크)/.test(nz(y.v)); })[0];
        var lsup = lrow.filter(function (y) { return typeof y.v === 'string' && /^부대시설$/.test(nz(y.v)); })[0];
        var ltamp = lrow.filter(function (y) { return typeof y.v === 'string' && /^램프$/.test(nz(y.v)); })[0];
        var ltot = lrow.filter(function (y) { return typeof y.v === 'string' && /^(합\s*계|합계|소\s*계|소계)$/.test(nz(y.v)); })[0];
        if (lload) lgCols = { r: lx.r, w: lx.c, load: lload.c, sup: lsup ? lsup.c : 0, ramp: ltamp ? ltamp.c : 0, tot: ltot ? ltot.c : 0 };
      }
      var lgTot = null;
      if (lgCols) {
        for (var lr = lgCols.r + 1; lr <= Math.min(sheet.maxR, lgCols.r + 30); lr++) {
          var wv = numAt(sheet, lr, lgCols.w); if (wv == null) continue;
          var loadV = numAt(sheet, lr, lgCols.load) || 0, supV = lgCols.sup ? (numAt(sheet, lr, lgCols.sup) || 0) : 0;
          var rampV = lgCols.ramp ? (numAt(sheet, lr, lgCols.ramp) || 0) : 0;
          var totV = lgCols.tot ? numAt(sheet, lr, lgCols.tot) : null;
          var candT = { row: lr, w: wv, load: loadV, sup: supV, ramp: rampV, tot: totV != null ? totV : (wv + loadV + supV + rampV) };
          if (!lgTot || candT.tot >= lgTot.tot) lgTot = candT;   // v1.3.0: 면적표에서 가장 큰 합계 행을 총계로 (비고·하단 잔여 계산행 제외)
        }
      }
      var lgFacts = [];
      if (lgTot) lgFacts.push('면적표 합계: 물류창고 ' + fmt(lgTot.w) + '㎡ + 하역 ' + fmt(lgTot.load) + '㎡ + 부대시설 ' + fmt(lgTot.sup) + '㎡' + (lgTot.ramp ? ' + 램프 ' + fmt(lgTot.ramp) + '㎡' : '') + ' = ' + fmt(lgTot.tot) + '㎡ (행 ' + lgTot.row + ')');
      var fhCell = null;
      for (var fi = 0; fi < sheet.list.length && !fhCell; fi++) { var fx = sheet.list[fi]; if (fx.v == null) continue; var fd = String(dispOf(fx)); if (/기준층고|층고\s*\d/.test(fd) && fd.length < 80) fhCell = { t: fd.trim(), cell: addrOf(fx.r, fx.c) }; }
      if (fhCell) lgFacts.push('층고: ' + fhCell.t + ' (' + fhCell.cell + ')');
      var dockHits = labeledNums(sheet, /^하역대수$/).concat([]);
      if (dockHits.length) lgFacts.push('하역대수 라벨 ' + dockHits.length + '개소(예: ' + dockHits.slice(0, 3).map(function (d) { return d.cell + ' ' + fmt(d.v, 0) + '대'; }).join(' · ') + ')');
      lgFacts.push('주차 법정 ' + (pk && pk.law ? fmt(pk.law.v, 1) + '대' : '-') + ' / 계획 ' + (pk && pk.plan ? fmt(pk.plan.v, 0) + '대' : '-') + (pk && pk.ground ? ' (지상 ' + fmt(pk.ground.v, 0) + ')' : '') + (pk && pk.under ? ' (지하 ' + fmt(pk.under.v, 0) + ')' : ''));
      chk('R-EX-27', '물류창고 개요 인식 (창고·하역공간·부대시설·층고·주차)', (lgTot || fhCell) ? P : N, {
        value: lgTot ? { warehouse: r2(lgTot.w), loading: r2(lgTot.load), support: r2(lgTot.sup), total: r2(lgTot.tot) } : null,
        message: (lgTot || fhCell) ? lgFacts.join(' · ') : '물류창고 면적표(물류창고/하역공간/부대시설)·층고 텍스트를 찾지 못했습니다.'
      });
      if (lgTot) {
        var dLG = r2(lgTot.tot - (F_.gfa != null ? F_.gfa : lgTot.tot));
        var rampOk = lgTot.ramp > 0 && Math.abs(Math.abs(dLG) - lgTot.ramp) <= TOL.area;
        chk('R-EX-27', '물류창고+하역+부대시설 합계 = 총연면적', (Math.abs(dLG) <= TOL.area || rampOk) ? P : F, {
          value: r2(lgTot.tot), expected: F_.gfa != null ? r2(F_.gfa) : null, diff: dLG,
          message: '면적표 합계 ' + fmt(lgTot.tot) + '㎡ vs 총연면적 ' + fmt(F_.gfa) + '㎡' + (Math.abs(dLG) <= TOL.area ? ' 일치' : rampOk ? ' — 차이 ' + fmt(Math.abs(dLG)) + '㎡ = 램프 ' + fmt(lgTot.ramp) + '㎡(면적표에만 포함, 개요 지상연면적 수식에서 제외)' : ' (차이 ' + fmt(dLG) + '㎡)')
        });
      }
      var lgB = basisRows(sheet).filter(function (b) { return b.law > 0; });
      if (lgB.length) {
        var lgArea = lgTot ? lgTot.tot : F_.gfa;
        var lgRef = lgTot ? '면적표 합계' : '총연면적';
        var lgBad = [], lgTxt = [];
        lgB.forEach(function (b) {
          if (lgArea == null) return;
          var exp = lgArea / b.basis;
          lgTxt.push(b.basis + '㎡당 1대 기준: ' + fmt(lgArea) + '㎡(' + lgRef + ') ÷ ' + b.basis + ' = ' + fmt(exp, 1) + '대 vs 파일 법정 ' + fmt(b.law, 1) + '대(' + b.cell + ')');
          if (Math.abs(b.law - exp) > Math.max(1.01, exp * 0.02)) lgBad.push(true);
        });
        if (lgTxt.length) chk('R-EX-27', '물류창고 시설면적당 주차 법정대수 대조', lgBad.length ? N : P, {
          value: lgB[0].law, message: lgTxt.join(' · ') + (lgBad.length ? ' — 기준면적·수식 분모(시설면적 범위) 확인 필요' : ' — 기준면적 산정 일치')
        });
      }
    }

    // ────────────────────────────────────────────────────────────── summary
    var summary = summarize(checks);
    // errors list (all sheets)
    var result = {
      file: fileName, ok: true,
      sheets: sheetInfo.map(stripSheet),
      primary: S.sheet,
      primaryRecord: {
        fields: S.fields, cells: S.cells, grade: S.grade, variant: S.variant,
        site: S.site ? { gross: valOf(S.site.gross), deducted: valOf(S.site.deducted), useArea: valOf(S.site.useArea), cells: S.site.cells } : null,
        park: pk ? { law: valOf(pk.law), plan: valOf(pk.plan), ground: valOf(pk.ground), under: valOf(pk.under), disabled: valOf(pk.disabled), ev: pk.ev ? pk.ev.v : null } : null,
        types: S.types && S.types.found ? { count: S.types.rows.length, total: S.types.total, rows: S.types.rows.slice(0, 12) } : null,
        amen: S.amen && S.amen.found ? S.amen.facilities.slice(0, 40) : null,
        floorTable: S.floorTable && S.floorTable.found ? { up: valOf(S.floorTable.up), down: valOf(S.floorTable.down), total: valOf(S.floorTable.total), upParts: (S.floorTable.upParts || []).filter(function (p) { return p.v !== 0; }).map(function (p) { return { label: p.label, v: r2(p.v), cell: p.cell }; }) } : null,
        mix: mixDetected ? { uses: mixInfo.uses, areaByUse: mixInfo.areaByUse, areaSum: mixInfo.areaSum, extraSum: mixInfo.extraSum, inputs: mixInfo.inputs, floorGroups: mixInfo.floorGroups, parkByUse: mixInfo.parkByUse, parkSheet: mixInfo.parkSheet } : null,
        tags: S.tags || null
      },
      alternatives: altList,
      overview: S.fields,
      checks: checks,
      summary: summary,
      errors: allErrors,
      formulas: fstats,
      meta: { engine: VERSION, baseDate: BASE_DATE, fileYear: fileYear, region: region }
    };
    return result;

    // helpers inside analyzeWorkbook
    function rec_bcrPct(rec) { return rec && rec.bcrPct; }
    function rec_farPct(rec) { return rec && rec.farPct; }
    function rec_landRateTxt(rec) { return rec && rec.landRatePct ? fmt(rec.fields.landRate) + '%' : '-'; }
  }

  function valOf(x) { return x == null ? null : (typeof x === 'object' ? (x.v != null ? x.v : null) : x); }
  function stripSheet(x) { return { name: x.name, role: x.role, base: x.base, variant: x.variant || null, hidden: x.hidden, stats: x.stats }; }
  function countBy(arr, fn) { var o = {}; arr.forEach(function (x) { var k = fn(x); o[k] = (o[k] || 0) + 1; }); return o; }
  function summarize(checks) {
    var s = { pass: 0, fail: 0, need: 0, total: checks.length, byRule: {} };
    checks.forEach(function (c) {
      if (c.status === P) s.pass++; else if (c.status === F) s.fail++; else if (c.status === N) s.need++;
      var b = s.byRule[c.id] || (s.byRule[c.id] = { pass: 0, fail: 0, need: 0 });
      if (c.status === P) b.pass++; else if (c.status === F) b.fail++; else if (c.status === N) b.need++;
    });
    return s;
  }
  function formulaStats(sheetInfo) {
    var t = { formula: 0, err: 0, follower: 0, noCache: 0 };
    sheetInfo.forEach(function (x) { t.formula += x.stats.formula; t.err += x.stats.err; t.follower += x.stats.follower; t.noCache += x.stats.noCache; });
    return t;
  }
  function denomRefFromFormula(sheet, cellAddr) {
    if (!sheet || !cellAddr) return null;
    var p = splitAddr(cellAddr); if (!p) return null;
    var x = cellAt(sheet, p.r, p.c); if (!x || !x.f) return null;
    var f = x.f.replace(/\$/g, '').replace(/^=/, '');
    var m = /\/\s*\(?\s*(?:'?([^'!]+)'?!)?([A-Z]+\d+)\s*\)?\s*$/.exec(f);
    if (!m) return null;
    return { cell: (m[1] ? m[1] + '!' : '') + m[2], sheet: m[1] || sheet.name };
  }
  function findLabelNumeric(sheet, regex, maxCol, rowMax) {
    for (var i = 0; i < sheet.list.length; i++) {
      var x = sheet.list[i]; if (x.r > (rowMax || sheet.maxR)) break;
      if (typeof x.v !== 'string') continue;
      if (maxCol && x.c > maxCol) continue;
      if (!regex.test(stripParen(x.v))) continue;
      var hit = findRight(sheet, x.r, x.c, 4, 'num');
      if (hit) return { v: toNum(hit.v), cell: addrOf(hit.r, hit.c) };
    }
    return null;
  }
  function findLabelNumericOnAnySheet(book, regex) {
    for (var s = 0; s < book.sheets.length; s++) {
      var r = findLabelNumeric(book.sheets[s], regex, 12, 200);
      if (r) return { v: r.v, cell: book.sheets[s].name + '!' + r.cell };
    }
    return null;
  }
  function detectRegion(text) {
    var t = String(text || '');
    var m = /^(서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주)/.exec(t);
    if (m) return m[1] === '서울' ? '서울' : m[1];
    var m2 = /(서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충청|전라|경상|제주)/.exec(t);
    return m2 ? m2[1] : null;
  }

  return {
    VERSION: VERSION, BASE_DATE: BASE_DATE, TOL: TOL,
    analyzeWorkbook: analyzeWorkbook,
    classifySheet: classifySheet, parseOverview: parseOverview, parseTypeTable: parseTypeTable, parseUnitTypeTable: parseUnitTypeTable,
    parseTypeTables: parseTypeTables, parseUseTable: parseUseTable, parseAreaByUse: parseAreaByUse, parseParkByUse: parseParkByUse,
    inputSheetTotal: inputSheetTotal, floorUseSubtotals: floorUseSubtotals,
    parseParkBlock: parseParkBlock, parseAmenTable: parseAmenTable, parseFloorTable: parseFloorTable, floorSheetDetail: floorSheetDetail,
    _internal: { buildSheetModel, makeBook, makeEvaluator, nz, stripParen, toNum, readPct, parseSiteBlock, parseAreaBlock, evalRefs: parseRefsInFormula }
  };
});

/* global DashuEngine */
(function () {
  'use strict';

  var E = window.DashuEngine;
  var toastTimer = null;
  var batchBusy = false;

  var KIND_SHORT = { red: '红', blue: '蓝', special: '特' };

  var CORE_BOOK_IDS = ['g_bisha', 'g_touxi', 'g_yezhan', 'g_xixue', 'g_lianji', 'g_qiangli', 'g_leibi'];
  var SUPPORT_BOOK_IDS = [
    'g_zhaojia', 'g_ganzhi', 'g_fangyu', 'g_xingyun', 'g_fanzhen', 'g_shenyou', 'g_qugui', 'g_minjie',
    'g_yinshen', 'g_hezong', 'g_jinbi', 'g_yizhi', 'g_zaisheng', 'g_mingsi', 'g_huigen', 'g_guihun',
    'g_fouding', 'g_dunqi', 'g_yongheng', 'g_du', 'g_fanji'
  ];
  var MAGIC_BOOK_IDS = ['g_mozhixin', 'g_fabao', 'g_falian', 'g_fabo'];

  // 常用简称，方便按玩家口头叫法搜索（如 高强 / 法连 / 飞行）
  var SHORT_ALIASES = {
    g_bisha: '高必', g_xingyun: '高幸', g_minjie: '高敏', g_touxi: '高偷', g_mozhixin: '高魔 魔心',
    g_fabao: '高法暴 高法爆', g_falian: '高法连', g_fabo: '高法波', g_yezhan: '高夜', g_qiangli: '高强',
    g_fanzhen: '高反震 高反', g_xixue: '高吸', g_lianji: '高连', g_yinshen: '高隐', g_ganzhi: '高感',
    g_shenyou: '高神 神佑', g_qugui: '高驱', g_zhaojia: '高招', g_fangyu: '高防', g_zaisheng: '高再',
    g_mingsi: '高冥', g_huigen: '高慧', g_guihun: '高鬼', g_fouding: '高否', g_dunqi: '高盾',
    g_yongheng: '高永', g_du: '高毒', g_fanji: '高反击 高反', g_hezong: '高合', g_jinbi: '高进',
    g_yizhi: '高遗', g_leibi: '壁垒',
    b_shenyou: '神佑', b_jingshen: '精神', b_fadikang: '法抵', b_leixi: '雷吸', b_huoxi: '火吸',
    b_shuixi: '水吸', b_tuxi: '土吸', b_mozhixin: '魔心', b_fabao: '法暴 法爆', b_fabo: '法波', b_falian: '法连',
    s_shane: '善恶', s_xumi: '须弥', s_lipi: '力劈', s_jingtai: '净台', s_siwang: '死亡', s_fafang: '法防', s_guanzhao: '观照'
  };

  var BOOK_TABS = [
    { key: 'all', label: '全部' },
    { key: 'core', label: '攻宠核心' },
    { key: 'support', label: '辅助防御' },
    { key: 'magic', label: '法系' },
    { key: 'blue', label: '蓝书垫书' }
  ];
  var BUILDER_KINDS = [
    { key: 'all', label: '全部' },
    { key: 'red', label: '红书' },
    { key: 'blue', label: '蓝书' },
    { key: 'special', label: '特殊' }
  ];

  if (!E) {
    var main = document.querySelector('.ws-main');
    if (main) main.innerHTML = '<section class="ws-panel"><div class="ws-error">打书数据脚本 dashu-data.js 未加载成功，请刷新页面重试。</div></section>';
    return;
  }

  function $(id) { return document.getElementById(id); }

  var els = {
    petSummary: $('petSummary'),
    petName: $('petName'),
    petStateBadge: $('petStateBadge'),
    autoStepBtn: $('autoStepBtn'),
    undoBtn: $('undoBtn'),
    resetRunBtn: $('resetRunBtn'),
    conflictBar: $('conflictBar'),
    skillGrid: $('skillGrid'),
    prevPageBtn: $('prevPageBtn'),
    nextPageBtn: $('nextPageBtn'),
    pagerTitle: $('pagerTitle'),
    pagerSub: $('pagerSub'),
    resultBanner: $('resultBanner'),
    bookCountBadge: $('bookCountBadge'),
    bookTabs: $('bookTabs'),
    bookSearch: $('bookSearch'),
    bookGrid: $('bookGrid'),
    presetList: $('presetList'),
    builderSelected: $('builderSelected'),
    builderSearch: $('builderSearch'),
    builderKinds: $('builderKinds'),
    builderPool: $('builderPool'),
    runStateBadge: $('runStateBadge'),
    statBooks: $('statBooks'),
    statRed: $('statRed'),
    statBlue: $('statBlue'),
    statSpecial: $('statSpecial'),
    statNote: $('statNote'),
    batchTrials: $('batchTrials'),
    batchRunBtn: $('batchRunBtn'),
    batchResult: $('batchResult'),
    logCountBadge: $('logCountBadge'),
    logList: $('logList'),
    ruleSummary: $('ruleSummary'),
    conflictTable: $('conflictTable'),
    previewModal: $('previewModal'),
    previewTitle: $('previewTitle'),
    previewSub: $('previewSub'),
    previewRiskBar: $('previewRiskBar'),
    previewSummary: $('previewSummary'),
    previewOutcomes: $('previewOutcomes'),
    previewNote: $('previewNote'),
    previewConfirmBtn: $('previewConfirmBtn'),
    previewCancelBtn: $('previewCancelBtn'),
    previewCloseBtn: $('previewCloseBtn'),
    targetBadge: $('targetBadge'),
    targetFillBtn: $('targetFillBtn'),
    targetCurrentBtn: $('targetCurrentBtn'),
    targetClearBtn: $('targetClearBtn'),
    targetSelected: $('targetSelected'),
    targetError: $('targetError'),
    targetWarn: $('targetWarn'),
    targetSearch: $('targetSearch'),
    targetKinds: $('targetKinds'),
    targetPool: $('targetPool'),
    targetPlanTitle: $('targetPlanTitle'),
    targetPlanSub: $('targetPlanSub'),
    targetStepBtn: $('targetStepBtn'),
    targetSimBtn: $('targetSimBtn'),
    targetPlanList: $('targetPlanList'),
    targetSimResult: $('targetSimResult'),
    toast: $('toast')
  };

  function byOrder(a, b) { return a.order - b.order; }
  function pickBooks(ids) {
    return ids.map(function (id) { return E.getSkill(id); }).filter(Boolean);
  }

  var BLUE_BOOKS = E.SKILLS.filter(function (s) { return s.kind === 'blue'; }).sort(byOrder);
  var TAB_BOOKS = {
    all: pickBooks(CORE_BOOK_IDS).concat(pickBooks(SUPPORT_BOOK_IDS), pickBooks(MAGIC_BOOK_IDS), BLUE_BOOKS),
    core: pickBooks(CORE_BOOK_IDS),
    support: pickBooks(SUPPORT_BOOK_IDS),
    magic: pickBooks(MAGIC_BOOK_IDS),
    blue: BLUE_BOOKS
  };
  var KIND_RANK = { red: 0, blue: 1, special: 2 };
  var BUILDER_POOL = E.SKILLS.slice().sort(function (a, b) {
    if (KIND_RANK[a.kind] !== KIND_RANK[b.kind]) return KIND_RANK[a.kind] - KIND_RANK[b.kind];
    return a.order - b.order;
  });

  var state = {
    presetId: E.DEFAULT_PRESET_ID,
    petName: '',
    baseSkills: [],
    skills: [],
    page: 1,
    bookTab: 'all',
    bookSearch: '',
    builderSearch: '',
    builderKind: 'all',
    history: [],
    log: [],
    lastResult: null,
    lastBookId: '',
    batchStats: null,
    previewBookId: '',
    target: [],
    targetSearch: '',
    targetKind: 'all',
    targetSim: null,
    targetSimBusy: false,
    simSeq: 0
  };

  var RISK_TEXT = { safe: '较稳', caution: '需留意', high: '高风险' };

  var ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) { return ESC_MAP[ch]; });
  }
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function fmtPct(v) { return (Math.round(v * 1000) / 10).toFixed(1) + '%'; }
  function fmtRate(v) { return (Math.round(v * 1000) / 10) + '%'; }

  function findClosest(e, selector) {
    var el = e && e.target;
    while (el && el !== document) {
      if (el.matches && el.matches(selector)) return el;
      el = el.parentNode;
    }
    return null;
  }

  function skillSearchText(s) {
    var alias = SHORT_ALIASES[s.id] || '';
    var shortName = s.name.replace(/^高级/, '');
    var compact = shortName.replace(/法术/g, '法');
    return [s.name, s.group, E.kindLabel(s.kind), alias, shortName, compact].join(' ').toLowerCase();
  }

  function matchesSearch(s, keyword) {
    var q = String(keyword || '').trim().toLowerCase();
    if (!q) return true;
    var words = q.split(/\s+/).filter(Boolean);
    var text = skillSearchText(s);
    for (var i = 0; i < words.length; i++) {
      if (text.indexOf(words[i]) < 0) return false;
    }
    return true;
  }

  function showToast(text) {
    if (!els.toast) return;
    els.toast.textContent = text;
    els.toast.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { els.toast.hidden = true; }, 1900);
  }

  function clearTargetSim() {
    state.targetSim = null;
    state.targetSimBusy = false;
    state.simSeq += 1;
  }

  function closePreview() {
    state.previewBookId = '';
    if (els.previewModal) els.previewModal.hidden = true;
    document.body.classList.remove('ds-modal-open');
  }

  function clearRun() {
    state.history = [];
    state.log = [];
    state.lastResult = null;
    state.lastBookId = '';
    state.batchStats = null;
    state.page = 1;
    clearTargetSim();
  }

  function loadPreset(id, silent) {
    var preset = null;
    for (var i = 0; i < E.PRESETS.length; i++) {
      if (E.PRESETS[i].id === id) { preset = E.PRESETS[i]; break; }
    }
    if (!preset) preset = E.PRESETS[0];
    state.presetId = preset.id;
    state.petName = preset.name;
    state.baseSkills = preset.skills.slice();
    state.skills = preset.skills.slice();
    state.target = E.suggestTarget(state.skills);
    state.targetSearch = '';
    if (els.targetSearch) els.targetSearch.value = '';
    closePreview();
    clearRun();
    renderAll();
    if (!silent) showToast('已载入预设：' + preset.name);
  }

  // ===== 打书操作 =====

  function applyBook(bookId) {
    var book = E.getSkill(bookId);
    if (!book) return;
    if (!state.skills.length) { showToast('请先在右侧选择或添加胚子技能'); return; }
    if (state.skills.indexOf(bookId) >= 0) { showToast('当前胚子已拥有「' + book.name + '」，不能重复打'); return; }
    var result = E.simulateBook(state.skills, bookId);
    if (!result.ok) { showToast(result.message || '这本书打不上去'); return; }

    closePreview();
    clearTargetSim();
    state.history.push({
      skills: state.skills.slice(),
      log: state.log.slice(),
      lastResult: state.lastResult,
      lastBookId: state.lastBookId,
      page: state.page
    });
    state.skills = result.afterIds;
    state.lastResult = result;
    state.lastBookId = bookId;
    state.log.push({
      n: state.log.length + 1,
      bookId: bookId,
      addedId: result.addedId,
      removedId: result.removedId,
      removedKind: result.removedKind,
      conflictHit: result.conflictHit,
      hitMissed: result.hitMissed,
      reasonText: result.reasonText
    });

    var arranged = E.arrangeSkills(state.skills);
    var newIndex = -1;
    for (var i = 0; i < arranged.length; i++) {
      if (arranged[i].skill.id === bookId) { newIndex = i; break; }
    }
    state.page = newIndex >= E.PAGE_SIZE ? 2 : 1;
    renderAll();

    var removed = E.getSkill(result.removedId);
    if (result.removedKind === 'special') showToast('特殊技能「' + removed.name + '」被顶掉了！');
    else if (result.removedKind === 'red') showToast((result.conflictHit ? '冲突命中，但误伤红书：' : '误伤红书：') + removed.name);
    else if (result.conflictHit) showToast('冲突命中：' + removed.name + ' 被顶掉');
    else if (removed.stubborn < 1) showToast('顶掉钉子户：' + removed.name);
    else showToast(book.name + ' 顶掉了 ' + removed.name);
  }

  function undo() {
    if (!state.history.length) return;
    var snap = state.history.pop();
    state.skills = snap.skills;
    state.log = snap.log;
    state.lastResult = snap.lastResult;
    state.lastBookId = snap.lastBookId;
    state.page = snap.page;
    clearTargetSim();
    renderAll();
    showToast('已撤销上一步');
  }

  function resetRun() {
    if (!state.skills.length && !state.log.length) return;
    state.skills = state.baseSkills.slice();
    state.history = [];
    state.log = [];
    state.lastResult = null;
    state.lastBookId = '';
    state.page = 1;
    clearTargetSim();
    renderAll();
    showToast('已重置为胚子初始技能');
  }

  function autoStep() {
    if (!state.skills.length) { showToast('请先选择胚子技能'); return; }
    if (E.isAllRed(state.skills)) { showToast('当前已全红，见好就收；要换书请手动选择兽诀'); return; }
    var bookId = E.chooseAutoBook(state.skills);
    if (!bookId) { showToast('已没有更合适的自动选书'); return; }
    applyBook(bookId);
  }

  function toggleBuilderSkill(id) {
    if (!E.getSkill(id)) return;
    var idx = state.skills.indexOf(id);
    if (idx >= 0) {
      state.skills.splice(idx, 1);
    } else {
      if (state.skills.length >= E.MAX_SKILLS) { showToast('技能上限为 ' + E.MAX_SKILLS + ' 格'); return; }
      state.skills.push(id);
    }
    state.presetId = 'custom';
    state.petName = '自定义胚子';
    state.baseSkills = state.skills.slice();
    state.target = E.suggestTarget(state.skills);
    state.targetSearch = '';
    if (els.targetSearch) els.targetSearch.value = '';
    clearRun();
    renderAll();
  }

  function runBatch() {
    if (batchBusy) return;
    if (!state.baseSkills.length) { showToast('请先选择一个非空胚子'); return; }
    var trials = Number(els.batchTrials.value) || 200;
    batchBusy = true;
    els.batchRunBtn.disabled = true;
    els.batchRunBtn.textContent = '模拟中…';
    els.batchResult.innerHTML = '<div class="ds-empty-note">正在按雪无流自动策略模拟 ' + trials + ' 次，请稍候…</div>';
    setTimeout(function () {
      state.batchStats = E.runBatch(state.baseSkills, trials, E.CONFIG.autoMaxBooks);
      batchBusy = false;
      els.batchRunBtn.disabled = false;
      els.batchRunBtn.textContent = '开始模拟';
      renderBatch();
    }, 30);
  }

  // ===== 模式一：打书前掉书概率预览 =====

  function openPreview(bookId) {
    if (!state.skills.length) { showToast('请先在右侧选择或添加胚子技能'); return; }
    var pred = E.predictBook(state.skills, bookId);
    if (!pred.ok) { showToast(pred.message || '这本书暂时不能打'); return; }
    state.previewBookId = bookId;
    renderPreview(pred);
    els.previewModal.hidden = false;
    document.body.classList.add('ds-modal-open');
    if (els.previewConfirmBtn && els.previewConfirmBtn.focus) els.previewConfirmBtn.focus();
  }

  function confirmPreview() {
    var bookId = state.previewBookId;
    if (!bookId) return;
    closePreview();
    applyBook(bookId);
  }

  function renderPreview(pred) {
    var book = pred.book;
    els.previewTitle.textContent = '打书预览 · ' + book.name;
    els.previewSub.textContent = E.kindLabel(book.kind) + ' · 序 ' + book.order + ' · 当前 ' + state.skills.length + ' 个技能'
      + (pred.attackPairs.length ? ' · 命中 ' + pred.attackPairs.length + ' 条冲突' : ' · 无冲突目标');

    var plan = state.target.length && state.skills.length === state.target.length
      ? E.buildTargetPlan(state.skills, state.target)
      : null;
    var nextBookId = plan && plan.ok && !plan.achieved && plan.steps.length ? plan.steps[0].bookId : '';
    var chips = ['<span class="ds-risk-chip is-' + pred.riskLevel + '">' + RISK_TEXT[pred.riskLevel] + '</span>'];
    if (state.target.indexOf(book.id) >= 0) chips.push('<span class="ds-risk-chip is-goal">目标技能</span>');
    if (nextBookId === book.id) chips.push('<span class="ds-risk-chip is-goal">规划下一步</span>');
    chips.push('<span class="ds-risk-chip is-special">掉特殊 ' + fmtPct(pred.lossSpecialProb) + '</span>');
    chips.push('<span class="ds-risk-chip is-red">掉红书 ' + fmtPct(pred.lossRedProb) + '</span>');
    chips.push('<span class="ds-risk-chip is-blue">掉蓝书 ' + fmtPct(pred.lossBlueProb) + '</span>');
    els.previewRiskBar.innerHTML = chips.join('');

    var parts = [];
    if (pred.top) {
      parts.push('最可能顶掉 <b>' + esc(pred.top.skill.name) + '</b>，概率 <b>' + fmtPct(pred.top.probability) + '</b>');
    }
    if (pred.pairDetails.length) {
      pred.pairDetails.forEach(function (pd) {
        var aName = E.getSkill(pd.pair.a).name;
        var bName = E.getSkill(pd.pair.b).name;
        parts.push((pd.pair.type === 'danger' ? '高风险冲突' : '冲突') + '「' + esc(aName) + ' → ' + esc(bName) + '」命中 ' + fmtPct(pd.hitProb) + '，直接顶掉「' + esc(bName) + '」');
      });
      if (pred.missProb > 0.0005) {
        parts.push('冲突未命中（' + fmtPct(pred.missProb) + '）时改按位置权重随机顶掉一个技能。');
      }
    } else {
      parts.push('没有对应冲突目标，全部按当前位次、前后排与特殊保护权重随机。');
    }
    els.previewSummary.innerHTML = parts.join('<br>');

    var maxP = pred.outcomes.length ? pred.outcomes[0].probability : 0;
    els.previewOutcomes.innerHTML = pred.outcomes.map(function (o, i) {
      var s = o.skill;
      var w = maxP > 0 ? Math.max(2, Math.round(o.probability / maxP * 100)) : 0;
      var split = '';
      if (o.pConflict > 0 && o.pWeight > 0) split = '<span class="ds-outcome-split">冲突命中 ' + fmtPct(o.pConflict) + ' + 位置随机 ' + fmtPct(o.pWeight) + '</span>';
      else if (o.pConflict > 0) split = '<span class="ds-outcome-split">来自冲突命中 ' + fmtPct(o.pConflict) + '</span>';
      return '<div class="ds-outcome is-' + s.kind + (i === 0 ? ' is-top' : '') + '">'
        + '<span class="ds-outcome-rank">#' + (i + 1) + '</span>'
        + '<span class="ds-outcome-name">' + esc(s.name) + '</span>'
        + '<span class="ds-outcome-kind">' + KIND_SHORT[s.kind] + '</span>'
        + '<span class="ds-outcome-bar"><i style="width:' + w + '%"></i></span>'
        + '<span class="ds-outcome-pct">' + fmtPct(o.probability) + '</span>'
        + split + '</div>';
    }).join('');
    els.previewNote.textContent = '以上为演示模型按当前技能栏算出的单次打书概率，每次实际只会顶掉 1 个技能；点「确认打上」后才真正执行。';
    els.previewConfirmBtn.textContent = '确认打上「' + book.name + '」';
  }

  // ===== 模式二：目标打书规划 =====

  function currentTargetPlan() {
    if (!state.skills.length || !state.target.length) return null;
    return E.buildTargetPlan(state.skills, state.target);
  }

  function toggleTargetSkill(id) {
    var s = E.getSkill(id);
    if (!s) return;
    var idx = state.target.indexOf(id);
    if (idx >= 0) {
      state.target.splice(idx, 1);
      clearTargetSim();
      renderAll();
      return;
    }
    if (!state.skills.length) { showToast('请先给胚子添加技能'); return; }
    if (s.kind === 'special' && state.skills.indexOf(id) < 0) {
      showToast('特殊技能不能用兽诀获得，只能保留胚子已有的');
      return;
    }
    if (state.target.length >= state.skills.length) {
      showToast('目标技能需与胚子数量相同（' + state.skills.length + ' 个），请先移除一个再添加');
      return;
    }
    state.target.push(id);
    state.target.sort(function (a, b) { return E.getSkill(a).order - E.getSkill(b).order; });
    clearTargetSim();
    renderAll();
  }

  function fillRecommendedTarget() {
    if (!state.skills.length) { showToast('请先给胚子添加技能'); return; }
    state.target = E.suggestTarget(state.skills);
    clearTargetSim();
    renderAll();
    showToast('已按当前胚子填入推荐目标（' + state.target.length + ' 个）');
  }

  function useCurrentAsTarget() {
    if (!state.skills.length) { showToast('请先给胚子添加技能'); return; }
    state.target = state.skills.slice();
    clearTargetSim();
    renderAll();
    showToast('已把当前技能栏设为目标');
  }

  function clearTarget() {
    if (!state.target.length) { showToast('当前没有目标技能'); return; }
    state.target = [];
    clearTargetSim();
    renderAll();
    showToast('已清空目标技能');
  }

  function applyNextPlanStep() {
    var plan = currentTargetPlan();
    if (!plan || !plan.ok) { showToast('目标暂不可用，请按提示调整'); return; }
    if (plan.achieved) { showToast('目标已达成，无需继续打书'); return; }
    if (!plan.steps.length) { showToast('当前没有可执行的下一步'); return; }
    applyBook(plan.steps[0].bookId);
  }

  function runTargetSim() {
    if (state.targetSimBusy) return;
    var analysis = E.analyzeTarget(state.skills, state.target);
    if (!analysis.ok) { showToast(analysis.errors[0] || '请先调整目标技能'); return; }
    if (analysis.achieved) { showToast('目标已达成，无需模拟'); return; }
    var startSkills = state.skills.slice();
    var target = state.target.slice();
    clearTargetSim();
    state.targetSimBusy = true;
    var seq = state.simSeq;
    renderTargetPlan();
    setTimeout(function () {
      if (seq !== state.simSeq) return;
      state.targetSim = E.runTargetBatch(startSkills, target, 100, 30);
      state.targetSimBusy = false;
      renderTargetPlan();
    }, 30);
  }

  // ===== 渲染 =====

  function renderAll() {
    renderPetHead();
    renderConflictBar();
    renderSkillGrid();
    renderPager();
    renderResult();
    renderBookTabs();
    renderBooks();
    renderPresets();
    renderBuilderSelected();
    renderBuilderKinds();
    renderBuilderPool();
    renderStats();
    renderLog();
    renderBatch();
    renderTargetTop();
    renderTargetKinds();
    renderTargetPool();
    renderTargetPlan();
    els.undoBtn.disabled = !state.history.length;
    els.autoStepBtn.disabled = !state.skills.length;
    els.resetRunBtn.disabled = !state.skills.length && !state.log.length;
  }

  function renderPetHead() {
    els.petName.textContent = state.petName || '未命名胚子';
    els.petSummary.textContent = state.skills.length + ' / ' + E.MAX_SKILLS + ' 技能';
    var allRed = E.isAllRed(state.skills);
    if (!state.skills.length) {
      els.petStateBadge.textContent = '空胚子';
      els.petStateBadge.className = 'ws-badge';
    } else if (allRed) {
      els.petStateBadge.textContent = '已全红';
      els.petStateBadge.className = 'ws-badge is-ok';
    } else {
      els.petStateBadge.textContent = '未全红';
      els.petStateBadge.className = 'ws-badge is-warn';
    }
  }

  function renderConflictBar() {
    var active = E.activeConflicts(state.skills);
    if (!active.length) {
      els.conflictBar.innerHTML = '<span class="ds-conflict-empty">当前没有冲突技能，技能按顺序图正常排列。</span>';
      return;
    }
    var html = '<span class="ds-conflict-title">当前冲突 / 跳位（' + active.length + '）：</span>';
    active.forEach(function (c) {
      html += '<span class="ds-conflict-chip is-' + c.type + '">' + esc(c.label) + '</span>';
    });
    els.conflictBar.innerHTML = html;
  }

  function renderSkillGrid() {
    var arranged = E.arrangeSkills(state.skills);
    var page = state.page === 2 ? 2 : 1;
    var start = (page - 1) * E.PAGE_SIZE;
    var count = page === 1 ? E.PAGE_SIZE : (E.MAX_SKILLS - E.PAGE_SIZE);
    var cells = [];
    for (var i = 0; i < count; i++) {
      var slotNo = start + i + 1;
      var entry = arranged[start + i];
      if (!entry) {
        cells.push('<div class="ds-skill is-empty"><span class="ds-empty-slot">空技能格</span><span class="ds-empty-no">第 ' + slotNo + ' 格</span></div>');
        continue;
      }
      var s = entry.skill;
      var cls = ['ds-skill', 'is-' + s.kind];
      if (s.stubborn < 1) cls.push('is-stubborn');
      if (entry.conflicts.length) cls.push('is-conflict');
      if (entry.jumped) cls.push('is-jumped');
      if (state.lastResult && state.lastResult.ok && state.lastBookId === s.id) cls.push('is-new');
      var flags = ['<span>序 ' + s.order + '</span>'];
      if (entry.jumped) flags.push('<span class="ds-meta-flag is-jump">跳位</span>');
      if (s.stubborn < 1) flags.push('<span class="ds-meta-flag is-stub">坑书</span>');
      if (entry.conflicts.length) flags.push('<span class="ds-meta-flag is-conflict">冲突</span>');
      var tip = s.name + ' · ' + E.kindLabel(s.kind) + ' · ' + s.group + (s.stubborn < 1 ? ' · 钉子户' : '')
        + (entry.conflicts.length ? ' · ' + entry.conflicts.map(function (c) { return c.label; }).join('；') : '');
      cells.push('<div class="' + cls.join(' ') + '" title="' + esc(tip) + '">'
        + '<div class="ds-skill-top"><span class="ds-skill-slot">' + pad2(slotNo) + '</span><span class="ds-skill-kind">' + KIND_SHORT[s.kind] + '</span></div>'
        + '<div class="ds-skill-name">' + esc(s.name) + '</div>'
        + '<div class="ds-skill-meta">' + flags.join('') + '</div>'
        + '</div>');
    }
    els.skillGrid.innerHTML = cells.join('');
  }

  function renderPager() {
    var page = state.page === 2 ? 2 : 1;
    var total = state.skills.length;
    els.pagerTitle.textContent = '第 ' + page + ' / 2 页';
    if (page === 1) {
      els.pagerSub.textContent = '第 1–12 格 · 3 行 × 4 列' + (total > 12 ? ' · 第 4 行在下一页' : '');
    } else {
      els.pagerSub.textContent = '第 13–16 格 · 第 4 行' + (total <= 12 ? '（当前空）' : '') + ' · 共 ' + total + ' 个技能';
    }
    els.prevPageBtn.disabled = page <= 1;
    els.nextPageBtn.disabled = page >= 2;
    els.prevPageBtn.textContent = page === 1 ? '上一页' : '上一页 · 1–12 格';
    els.nextPageBtn.textContent = page === 2 ? '已是最后一页' : '下一页 · 第 4 行';
  }

  function renderResult() {
    var r = state.lastResult;
    if (!r || !r.ok) {
      els.resultBanner.hidden = true;
      els.resultBanner.innerHTML = '';
      return;
    }
    var added = E.getSkill(r.addedId);
    var removed = E.getSkill(r.removedId);
    var lastLog = state.log.length ? state.log[state.log.length - 1] : null;
    var cls = ['ds-result'];
    if (r.removedKind === 'special' || r.removedKind === 'red') cls.push('is-danger');
    else if (r.conflictHit) cls.push('is-hit');
    els.resultBanner.className = cls.join(' ');
    var flag = r.conflictHit ? '<span class="ds-log-flag is-hit">冲突命中</span>' : (r.hitMissed ? '<span class="ds-log-flag">跳位未中</span>' : '');
    els.resultBanner.innerHTML = '<div class="ds-result-main">第 ' + (lastLog ? lastLog.n : state.log.length)
      + ' 本：打上 <b>' + esc(added.name) + '</b> → 顶掉 <span class="ds-out is-' + removed.kind + '">' + esc(removed.name) + '</span>' + flag + '</div>'
      + '<div class="ds-result-sub">' + esc(r.reasonText) + '</div>';
    els.resultBanner.hidden = false;
  }

  function renderBookTabs() {
    els.bookTabs.innerHTML = BOOK_TABS.map(function (t) {
      var count = TAB_BOOKS[t.key] ? TAB_BOOKS[t.key].length : 0;
      var active = state.bookTab === t.key;
      return '<button type="button" class="ds-tab' + (active ? ' is-active' : '') + '" role="tab" aria-selected="' + (active ? 'true' : 'false') + '" data-tab="' + t.key + '">'
        + esc(t.label) + ' ' + count + '</button>';
    }).join('');
  }

  function renderBooks() {
    var list = TAB_BOOKS[state.bookTab] || TAB_BOOKS.all;
    var q = state.bookSearch.trim();
    var filtered = list.filter(function (s) { return matchesSearch(s, q); });
    var ownedSet = {};
    state.skills.forEach(function (id) { ownedSet[id] = true; });
    var targetSet = {};
    state.target.forEach(function (id) { targetSet[id] = true; });
    var plan = currentTargetPlan();
    var nextBookId = plan && plan.ok && !plan.achieved && plan.steps.length ? plan.steps[0].bookId : '';
    var html = filtered.map(function (s) {
      var owned = !!ownedSet[s.id];
      var targets = owned ? [] : E.findBookTargets(state.skills, s.id);
      var isGoal = !owned && !!targetSet[s.id];
      var isNext = !owned && s.id === nextBookId;
      var cls = ['ds-book', 'is-' + s.kind];
      var note = '';
      var title = s.name + ' · ' + E.kindLabel(s.kind) + ' · 序 ' + s.order;
      if (s.stubborn < 1) title += ' · 钉子户';
      if (isGoal) title += isNext ? ' · 目标技能（规划下一步）' : ' · 目标技能';
      if (isGoal) cls.push('is-goal');
      if (isNext) cls.push('is-next-goal');
      if (owned) {
        cls.push('is-owned');
        note = '<span class="ds-book-note">已有</span>';
      } else if (targets.length) {
        var t = targets[0];
        var targetName = E.getSkill(t.b).name;
        title += ' · 冲突目标：' + targetName;
        if (t.type === 'danger') {
          cls.push('is-danger-target');
          note = '<span class="ds-book-note is-danger">慎 → 顶' + esc(targetName) + '</span>';
        } else {
          cls.push('is-target');
          note = '<span class="ds-book-note is-target">→ 顶' + esc(targetName) + '</span>';
        }
      } else {
        var risk = E.bookRiskNote(state.skills, s.id);
        if (risk) {
          cls.push('is-danger-target');
          note = '<span class="ds-book-note is-danger">' + esc(risk) + '</span>';
          title += ' · ' + risk;
        } else {
          note = '<span class="ds-book-note">' + (s.stubborn < 1 ? '钉子户' : (s.kind === 'red' ? '红书' : '垫书')) + '</span>';
        }
      }
      var goalTag = isNext ? '<span class="ds-book-goal is-next">下一步</span>' : (isGoal ? '<span class="ds-book-goal">目标</span>' : '');
      return '<button type="button" class="' + cls.join(' ') + '" data-book="' + s.id + '"' + (owned ? ' disabled' : '') + ' title="' + esc(title) + '">'
        + '<span class="ds-book-top"><span class="ds-book-name">' + esc(s.name) + '</span>' + goalTag + '</span>'
        + '<span class="ds-book-bottom"><span class="ds-book-order">序 ' + s.order + '</span>' + note + '</span></button>';
    }).join('');
    if (!filtered.length) {
      html = '<div class="ds-empty-note ds-book-empty">没有匹配「' + esc(q) + '」的兽诀，换个关键词试试</div>';
    }
    var scrollTop = els.bookGrid.scrollTop;
    els.bookGrid.innerHTML = html;
    els.bookGrid.scrollTop = scrollTop;
    els.bookCountBadge.textContent = filtered.length + ' 本';
  }

  function renderPresets() {
    els.presetList.innerHTML = E.PRESETS.map(function (p) {
      var active = state.presetId === p.id;
      return '<button type="button" class="ds-preset' + (active ? ' is-active' : '') + '" data-preset="' + esc(p.id) + '">'
        + '<span class="ds-preset-head"><b>' + esc(p.name) + '</b><span class="ds-preset-count">' + p.skills.length + ' 技能</span></span>'
        + '<span class="ds-preset-desc">' + esc(p.desc) + '</span></button>';
    }).join('');
  }

  function renderBuilderSelected() {
    var list = state.skills.map(E.getSkill).filter(Boolean).sort(byOrder);
    if (!list.length) {
      els.builderSelected.innerHTML = '<div class="ds-empty-note">还没有技能，点击下方技能库添加（最多 16 个）。</div>';
      return;
    }
    els.builderSelected.innerHTML = list.map(function (s) {
      return '<button type="button" class="ds-chip is-' + s.kind + '" data-remove="' + s.id + '" title="点击移除 ' + esc(s.name) + '">'
        + esc(s.name) + ' <span class="ds-chip-x">×</span></button>';
    }).join('');
  }

  function renderBuilderKinds() {
    els.builderKinds.innerHTML = BUILDER_KINDS.map(function (k) {
      var active = state.builderKind === k.key;
      return '<button type="button" class="ds-tab' + (active ? ' is-active' : '') + '" data-kind="' + k.key + '">' + esc(k.label) + '</button>';
    }).join('');
  }

  function renderBuilderPool() {
    var q = state.builderSearch.trim();
    var selectedSet = {};
    state.skills.forEach(function (id) { selectedSet[id] = true; });
    var filtered = BUILDER_POOL.filter(function (s) {
      if (state.builderKind !== 'all' && s.kind !== state.builderKind) return false;
      return matchesSearch(s, q);
    });
    var full = state.skills.length >= E.MAX_SKILLS;
    var html = filtered.map(function (s) {
      var selected = !!selectedSet[s.id];
      var locked = !selected && full;
      var tip = selected ? '点击移除 ' + s.name : (locked ? '已达 ' + E.MAX_SKILLS + ' 个技能上限' : '点击添加 ' + s.name);
      return '<button type="button" class="ds-pool-item is-' + s.kind + (selected ? ' is-selected' : '') + '" data-add="' + s.id + '"' + (locked ? ' disabled' : '') + ' title="' + esc(tip) + '">'
        + '<span>' + esc(s.name) + '</span><small>' + (selected ? '已选' : (locked ? '上限' : '序 ' + s.order)) + '</small></button>';
    }).join('');
    if (!filtered.length) {
      html = '<div class="ds-empty-note ds-pool-empty">没有匹配「' + esc(q) + '」的技能</div>';
    }
    var scrollTop = els.builderPool.scrollTop;
    els.builderPool.innerHTML = html;
    els.builderPool.scrollTop = scrollTop;
  }

  function renderStats() {
    var red = 0;
    var blue = 0;
    var special = 0;
    state.skills.forEach(function (id) {
      var s = E.getSkill(id);
      if (!s) return;
      if (s.kind === 'red') red += 1;
      else if (s.kind === 'blue') blue += 1;
      else special += 1;
    });
    els.statBooks.textContent = state.log.length + ' 本';
    els.statRed.textContent = String(red);
    els.statBlue.textContent = String(blue);
    els.statSpecial.textContent = String(special);
    var allRed = E.isAllRed(state.skills);
    if (!state.skills.length) {
      els.runStateBadge.textContent = '空胚子';
      els.runStateBadge.className = 'ws-badge';
      els.statNote.textContent = '请选择一个预设，或在右侧「自定义胚子」里添加技能。';
    } else if (allRed) {
      els.runStateBadge.textContent = '已全红';
      els.runStateBadge.className = 'ws-badge is-ok';
      els.statNote.textContent = '当前 ' + state.skills.length + ' 个技能已全红（特殊技能保留 ' + special + ' 个）。见好就收，或继续自定义胚子演练其他打法。';
    } else if (state.log.length) {
      els.runStateBadge.textContent = '进行中';
      els.runStateBadge.className = 'ws-badge is-warn';
      els.statNote.textContent = '还剩 ' + blue + ' 个蓝书技能，特殊技能 ' + special + ' 个。继续挑选兽诀，或点「按雪无顺序打一本」自动选书。';
    } else {
      els.runStateBadge.textContent = '未开始';
      els.runStateBadge.className = 'ws-badge';
      els.statNote.textContent = '还有 ' + blue + ' 个蓝书技能。挑选兽诀打书，或点「按雪无顺序打一本」自动选书。';
    }
  }

  function renderLog() {
    els.logCountBadge.textContent = state.log.length + ' 条';
    if (!state.log.length) {
      els.logList.innerHTML = '<div class="ds-empty-note">还没有打书记录。每打一本，这里会显示顶掉了哪个技能以及判断理由。</div>';
      return;
    }
    els.logList.innerHTML = state.log.slice().reverse().map(function (item) {
      var added = E.getSkill(item.addedId);
      var removed = E.getSkill(item.removedId);
      if (!added || !removed) return '';
      var cls = ['ds-log-item'];
      var flag = '';
      if (item.removedKind === 'special') {
        cls.push('is-danger');
        flag = '<span class="ds-log-flag is-danger">特殊被顶</span>';
      } else if (item.removedKind === 'red') {
        cls.push('is-warn');
        flag = '<span class="ds-log-flag">误伤红书</span>';
      } else if (item.conflictHit) {
        cls.push('is-hit');
        flag = '<span class="ds-log-flag is-hit">冲突命中</span>';
      } else if (item.hitMissed) {
        flag = '<span class="ds-log-flag">跳位未中</span>';
      }
      return '<div class="' + cls.join(' ') + '"><div class="ds-log-main"><span class="ds-log-no">#' + item.n + '</span>'
        + '<span>' + esc(added.name) + ' → ' + esc(removed.name) + '</span>' + flag + '</div>'
        + '<div class="ds-log-sub">' + esc(item.reasonText) + '</div></div>';
    }).join('');
  }

  function batchCell(label, valueHtml, cls) {
    return '<div class="ds-batch-cell"><div class="ds-batch-label">' + esc(label) + '</div>'
      + '<div class="ds-batch-value' + (cls ? ' ' + cls : '') + '">' + valueHtml + '</div></div>';
  }

  function renderBatch() {
    var s = state.batchStats;
    if (!s) {
      els.batchResult.innerHTML = '<div class="ds-empty-note">点击「开始模拟」，按雪无流自动策略跑 N 次，统计全红成功率、保特殊率与平均耗书。</div>';
      return;
    }
    var hasSpecial = s.specialTrials > 0;
    var cells = '';
    cells += batchCell('全红成功率', fmtPct(s.successRate) + ' <small>(' + s.success + ' / ' + s.trials + ')</small>', s.successRate >= 0.5 ? 'is-ok' : '');
    cells += hasSpecial
      ? batchCell('保特殊全红率', fmtPct(s.specialSuccessRate) + ' <small>(' + s.specialSuccess + ' / ' + s.specialTrials + ')</small>', s.specialSuccessRate >= 0.5 ? 'is-ok' : '')
      : batchCell('保特殊全红率', '—', '');
    cells += hasSpecial
      ? batchCell('掉特殊止损率', fmtPct(s.specialLostRate) + ' <small>(' + s.specialLost + ' / ' + s.specialTrials + ')</small>', 'is-danger')
      : batchCell('掉特殊止损率', '—', '');
    cells += batchCell('平均耗书', s.avgBooks.toFixed(1) + ' 本' + (s.avgBooksSuccess != null ? ' <small>成功局 ' + s.avgBooksSuccess.toFixed(1) + ' 本</small>' : ''), '');
    var foot = '<div class="ds-batch-foot">基于「' + esc(state.petName) + '」初始技能跑 ' + s.trials + ' 次，单局上限 ' + s.maxBooks + ' 本；演示权重非官方概率。'
      + (hasSpecial ? '' : '当前胚子没有特殊技能，特殊相关指标显示为 —。') + '</div>';
    els.batchResult.innerHTML = cells + foot;
  }

  function renderTargetTop() {
    var analysis = E.analyzeTarget(state.skills, state.target);
    var petCount = state.skills.length;
    var badgeCls = 'ws-badge';
    var badgeText = '目标 ' + state.target.length + ' / ' + petCount;
    if (!petCount) {
      badgeText = '无胚子';
    } else if (analysis.achieved) {
      badgeCls += ' is-ok';
      badgeText = '目标已达成';
    } else if (state.target.length && !analysis.ok) {
      badgeCls += ' is-warn';
    }
    els.targetBadge.className = badgeCls;
    els.targetBadge.textContent = badgeText;
    els.targetFillBtn.disabled = !petCount;
    els.targetCurrentBtn.disabled = !petCount;
    els.targetClearBtn.disabled = !state.target.length;

    var petSet = {};
    state.skills.forEach(function (id) { petSet[id] = true; });
    if (!state.target.length) {
      els.targetSelected.innerHTML = '<div class="ds-empty-note">还没有目标技能：点「填入推荐目标」一键生成推荐全红目标，或展开下方「修改目标技能」手动挑选。</div>';
    } else {
      var list = state.target.map(E.getSkill).filter(Boolean).sort(byOrder);
      els.targetSelected.innerHTML = list.map(function (s) {
        var kept = !!petSet[s.id];
        return '<button type="button" class="ds-chip is-' + s.kind + (kept ? '' : ' is-todo') + '" data-tremove="' + s.id + '" title="点击从目标中移除 ' + esc(s.name) + '">'
          + esc(s.name) + ' <span class="ds-chip-state">' + (kept ? '保留' : '待打') + '</span> <span class="ds-chip-x">×</span></button>';
      }).join('');
    }

    var showErrors = state.target.length > 0 || !petCount;
    if (showErrors && analysis.errors.length) {
      els.targetError.innerHTML = analysis.errors.map(function (t) { return '· ' + esc(t); }).join('<br>');
      els.targetError.hidden = false;
    } else {
      els.targetError.hidden = true;
      els.targetError.innerHTML = '';
    }
    if (state.target.length && analysis.warnings.length && petCount) {
      els.targetWarn.innerHTML = '<b>提示：</b><br>' + analysis.warnings.map(function (t) { return '· ' + esc(t); }).join('<br>');
      els.targetWarn.hidden = false;
    } else {
      els.targetWarn.hidden = true;
      els.targetWarn.innerHTML = '';
    }
  }

  function renderTargetKinds() {
    els.targetKinds.innerHTML = BUILDER_KINDS.map(function (k) {
      var active = state.targetKind === k.key;
      return '<button type="button" class="ds-tab' + (active ? ' is-active' : '') + '" data-tkind="' + k.key + '">' + esc(k.label) + '</button>';
    }).join('');
  }

  function renderTargetPool() {
    var q = state.targetSearch.trim();
    var targetSet = {};
    state.target.forEach(function (id) { targetSet[id] = true; });
    var petSet = {};
    state.skills.forEach(function (id) { petSet[id] = true; });
    var filtered = BUILDER_POOL.filter(function (s) {
      if (state.targetKind !== 'all' && s.kind !== state.targetKind) return false;
      return matchesSearch(s, q);
    });
    var full = !state.skills.length || state.target.length >= state.skills.length;
    var html = filtered.map(function (s) {
      var selected = !!targetSet[s.id];
      var foreignSpecial = s.kind === 'special' && !petSet[s.id];
      var locked = !selected && (full || foreignSpecial);
      var tip;
      var small;
      if (selected) {
        tip = '点击从目标中移除 ' + s.name;
        small = '已选';
      } else if (foreignSpecial) {
        tip = '特殊技能不能用兽诀获得，只能保留胚子已有的';
        small = '非天生';
      } else if (full) {
        tip = '目标数量已满（' + state.skills.length + ' 个），请先移除一个';
        small = '已满';
      } else {
        tip = '点击加入目标 ' + s.name;
        small = petSet[s.id] ? '保留' : '待打';
      }
      return '<button type="button" class="ds-pool-item is-' + s.kind + (selected ? ' is-selected' : '') + '" data-tadd="' + s.id + '"' + (locked ? ' disabled' : '') + ' title="' + esc(tip) + '">'
        + '<span>' + esc(s.name) + '</span><small>' + small + '</small></button>';
    }).join('');
    if (!filtered.length) {
      html = '<div class="ds-empty-note ds-pool-empty">没有匹配「' + esc(q) + '」的技能</div>';
    }
    var scrollTop = els.targetPool.scrollTop;
    els.targetPool.innerHTML = html;
    els.targetPool.scrollTop = scrollTop;
  }

  function renderTargetSim() {
    if (state.targetSimBusy) {
      els.targetSimResult.innerHTML = '<div class="ds-empty-note">正在以当前技能栏为起点，按目标规划自动模拟 100 局，请稍候…</div>';
      return;
    }
    var s = state.targetSim;
    if (!s) {
      els.targetSimResult.innerHTML = '';
      return;
    }
    if (!s.ok) {
      els.targetSimResult.innerHTML = '<div class="ds-empty-note">' + esc(s.message || '模拟失败') + '</div>';
      return;
    }
    var targetSpecials = state.target.filter(function (id) {
      var sk = E.getSkill(id);
      return sk && sk.kind === 'special';
    }).length;
    var cells = '';
    cells += batchCell('目标达成率', fmtPct(s.successRate) + ' <small>(' + s.success + ' / ' + s.trials + ')</small>', s.successRate >= 0.5 ? 'is-ok' : '');
    cells += targetSpecials
      ? batchCell('掉目标特殊率', fmtPct(s.lostSpecialRate) + ' <small>(' + s.lostSpecial + ' / ' + s.trials + ')</small>', s.lostSpecialRate > 0 ? 'is-danger' : 'is-ok')
      : batchCell('掉目标特殊率', '— <small>目标无特殊</small>', '');
    cells += batchCell('平均耗书', s.avgBooks.toFixed(1) + ' 本' + (s.avgBooksSuccess != null ? ' <small>成功局 ' + s.avgBooksSuccess.toFixed(1) + ' 本</small>' : ''), '');
    cells += batchCell('单局上限', s.maxBooks + ' 本', '');
    var foot = '<div class="ds-batch-foot">以当前技能栏为起点，按同一目标每步重新规划自动模拟 ' + s.trials + ' 次；单次过程有随机性，实际以逐本打书结果为准。</div>';
    els.targetSimResult.innerHTML = cells + foot;
  }

  function renderTargetPlan() {
    var plan = currentTargetPlan();
    var canStep = false;
    var canSim = false;
    var listHtml = '';
    var title = '还没有设置目标技能';
    var sub = '点「填入推荐目标」自动生成，或展开「修改目标技能」手动挑选与胚子数量相同的技能。';

    if (!state.skills.length) {
      title = '当前没有胚子技能';
      sub = '请先在右侧选择预设，或在「自定义胚子」里添加技能。';
    } else if (!state.target.length) {
      // 保持默认提示
    } else if (!plan || !plan.ok) {
      title = '目标暂不可用';
      sub = '请按上方红色提示调整目标技能（目标数量需与胚子相同，特殊技能只能保留已有的）。';
    } else if (plan.achieved) {
      title = '目标已达成';
      sub = '当前技能栏与目标完全一致（共 ' + plan.targetCount + ' 个技能）。';
      listHtml = '<div class="ds-plan-done">目标已达成，无需继续上书。想继续调整可点「填入推荐目标」「以当前技能为目标」或「清空目标」。</div>';
    } else {
      canStep = plan.steps.length > 0 && !state.targetSimBusy;
      canSim = !state.targetSimBusy;
      title = '推荐上书顺序：还需补 ' + plan.missingCount + ' 个目标技能';
      sub = '第 1 步是按当前技能栏算出的精确概率；第 2 步起按「最可能顶掉」推演，实际每打一本会自动重算。';
      listHtml = plan.steps.map(function (st, i) {
        var isNext = i === 0;
        var odds = st.topOutcomes.map(function (o) {
          return esc(o.name) + ' ' + fmtPct(o.probability);
        }).join(' · ');
        if (st.pTargetSpecial > 0.0005) odds += ' · 伤及目标特殊 ' + fmtPct(st.pTargetSpecial);
        return '<div class="ds-plan-step is-' + st.riskLevel + (isNext ? ' is-next' : '') + '">'
          + '<div class="ds-plan-step-head">'
          + '<span class="ds-plan-step-no">' + st.index + '</span>'
          + '<span class="ds-plan-book is-' + st.addedKind + '">' + esc(st.addedName) + '</span>'
          + '<span class="ds-plan-tag' + (isNext ? ' is-next' : '') + '">' + (isNext ? '下一步' : '推演') + '</span>'
          + '<span class="ds-plan-risk is-' + st.riskLevel + '">' + RISK_TEXT[st.riskLevel] + '</span>'
          + '<span class="ds-plan-proj">预计顶掉 <b>' + esc(st.projectedRemovedName) + '</b> ' + fmtPct(st.projectedProb) + '</span>'
          + '</div>'
          + '<div class="ds-plan-reason">' + esc(st.reason) + '</div>'
          + '<div class="ds-plan-odds">可能结果：' + odds + '</div>'
          + '</div>';
      }).join('');
      if (!plan.steps.length) {
        listHtml = '<div class="ds-plan-done is-warn">当前目标暂时找不到可行的上书步骤，请调整目标技能或检查提示。</div>';
      } else if (plan.steps.length < plan.missingCount) {
        listHtml += '<div class="ds-plan-tail">以上 ' + plan.steps.length + ' 步为推演结果，先按下一步执行后会按实际技能栏继续重算。</div>';
      }
    }

    els.targetPlanTitle.textContent = title;
    els.targetPlanSub.textContent = sub;
    els.targetPlanList.innerHTML = listHtml;
    els.targetStepBtn.disabled = !canStep;
    els.targetSimBtn.disabled = !canSim;
    els.targetSimBtn.textContent = state.targetSimBusy ? '模拟中…' : '模拟 100 次';
    renderTargetSim();
  }

  function renderRules() {
    var c = E.CONFIG;
    els.ruleSummary.innerHTML = '<ol>'
      + '<li><b>冲突优先</b>：打「高强力 / 高夜战 / 高防御 / 高神佑 / 高偷袭 / 高敏捷 / 高反震」等书，若场上存在对应目标，按冲突表直接判定是否顶掉目标（普通 ' + fmtRate(c.directConflictRate) + '，高风险 ' + fmtRate(c.dangerConflictRate) + '）；未命中才改按位置随机。</li>'
      + '<li><b>前后排</b>：顺序第 ' + c.regionSplit + ' 位前算前区、之后算后区；打前区书偏向顶后区技能，打后区书偏向顶前区技能（×' + c.frontBackBias + '），并按位次远近加权。</li>'
      + '<li><b>钉子户</b>：高防、高再生、鬼魂、否定、盾气、永恒、精神集中、法术抵抗、属性吸收等更难被顶掉。</li>'
      + '<li><b>特殊保护与绑定风险</b>：特殊技能默认权重 ×' + c.specialGuard + '；但再生+须弥、烈火+善恶、感知/鬼魂+观照同存时，红书顶掉特殊技能的概率会大幅提高。</li>'
      + '<li><b>自动模拟</b>：先按冲突图清垫书（飞行 / 连击 / 烈火 / 再生），再按「辅助书 → 核心书」顺序打；特殊技能一掉立即止损；单局上限 ' + c.autoMaxBooks + ' 本。</li>'
      + '</ol>';

    var groups = [
      { type: 'direct', tag: '顶', title: '直接冲突（口诀常用，命中率 ' + fmtRate(c.directConflictRate) + '）', cls: 'is-direct' },
      { type: 'danger', tag: '高风险', title: '高风险冲突（命中率 ' + fmtRate(c.dangerConflictRate) + '）', cls: 'is-danger' },
      { type: 'bind', tag: '绑定', title: '绑定风险（不直接指定目标，同存时放大特殊技能被顶权重）', cls: 'is-bind' }
    ];
    var html = groups.map(function (g) {
      var items = E.CONFLICTS.filter(function (x) { return x.type === g.type; });
      if (!items.length) return '';
      return '<div class="ds-section-label">' + g.title + '</div><ul class="ds-rule-list">'
        + items.map(function (it) {
          return '<li><span class="ds-rule-tag ' + g.cls + '">' + g.tag + '</span><span>' + esc(it.label) + '</span></li>';
        }).join('') + '</ul>';
    }).join('');
    html += '<div class="ds-rule-param">演示参数：普通冲突 ' + fmtRate(c.directConflictRate)
      + ' · 高风险冲突 ' + fmtRate(c.dangerConflictRate)
      + ' · 前后排加成 ×' + c.frontBackBias + '（分界序 ' + c.regionSplit + '）'
      + ' · 就近加成 +' + c.proximityBonus + '（跨度 ' + c.proximitySpan + '）'
      + ' · 特殊保护 ×' + c.specialGuard
      + ' · 须弥绑定 ×' + c.xumiRiskMagic + '（法系红书）/ ×' + c.xumiRiskOtherRed + '（其他红书）'
      + ' · 善恶绑定 ×' + c.shaneRiskRed
      + ' · 观照绑定 ×' + c.guanzhaoRiskRed
      + '。以上均为演示权重，非官方数值。</div>';
    els.conflictTable.innerHTML = html;
  }

  // ===== 事件绑定 =====

  function bindEvents() {
    els.prevPageBtn.addEventListener('click', function () {
      if (state.page <= 1) return;
      state.page = 1;
      renderSkillGrid();
      renderPager();
    });
    els.nextPageBtn.addEventListener('click', function () {
      if (state.page >= 2) return;
      state.page = 2;
      renderSkillGrid();
      renderPager();
    });
    els.undoBtn.addEventListener('click', undo);
    els.resetRunBtn.addEventListener('click', resetRun);
    els.autoStepBtn.addEventListener('click', autoStep);

    els.bookTabs.addEventListener('click', function (e) {
      var btn = findClosest(e, '[data-tab]');
      if (!btn) return;
      var tab = btn.getAttribute('data-tab');
      if (!tab || tab === state.bookTab || !TAB_BOOKS[tab]) return;
      state.bookTab = tab;
      renderBookTabs();
      renderBooks();
    });
    els.bookSearch.addEventListener('input', function () {
      state.bookSearch = this.value || '';
      renderBooks();
    });
    els.bookGrid.addEventListener('click', function (e) {
      var btn = findClosest(e, 'button[data-book]');
      if (!btn || btn.disabled) return;
      openPreview(btn.getAttribute('data-book'));
    });

    els.presetList.addEventListener('click', function (e) {
      var btn = findClosest(e, '[data-preset]');
      if (!btn) return;
      loadPreset(btn.getAttribute('data-preset'));
    });
    els.builderSelected.addEventListener('click', function (e) {
      var btn = findClosest(e, '[data-remove]');
      if (!btn) return;
      toggleBuilderSkill(btn.getAttribute('data-remove'));
    });
    els.builderPool.addEventListener('click', function (e) {
      var btn = findClosest(e, '[data-add]');
      if (!btn) return;
      toggleBuilderSkill(btn.getAttribute('data-add'));
    });
    els.builderSearch.addEventListener('input', function () {
      state.builderSearch = this.value || '';
      renderBuilderPool();
    });
    els.builderKinds.addEventListener('click', function (e) {
      var btn = findClosest(e, '[data-kind]');
      if (!btn) return;
      var kind = btn.getAttribute('data-kind');
      if (!kind || kind === state.builderKind) return;
      state.builderKind = kind;
      renderBuilderKinds();
      renderBuilderPool();
    });
    els.batchRunBtn.addEventListener('click', runBatch);

    els.previewConfirmBtn.addEventListener('click', confirmPreview);
    els.previewCancelBtn.addEventListener('click', closePreview);
    els.previewCloseBtn.addEventListener('click', closePreview);
    els.previewModal.addEventListener('click', function (e) {
      var closer = findClosest(e, '[data-preview-close]');
      if (closer) closePreview();
    });
    document.addEventListener('keydown', function (e) {
      if ((e.key === 'Escape' || e.keyCode === 27) && els.previewModal && !els.previewModal.hidden) closePreview();
    });

    els.targetFillBtn.addEventListener('click', fillRecommendedTarget);
    els.targetCurrentBtn.addEventListener('click', useCurrentAsTarget);
    els.targetClearBtn.addEventListener('click', clearTarget);
    els.targetStepBtn.addEventListener('click', applyNextPlanStep);
    els.targetSimBtn.addEventListener('click', runTargetSim);
    els.targetSelected.addEventListener('click', function (e) {
      var btn = findClosest(e, '[data-tremove]');
      if (!btn) return;
      toggleTargetSkill(btn.getAttribute('data-tremove'));
    });
    els.targetPool.addEventListener('click', function (e) {
      var btn = findClosest(e, '[data-tadd]');
      if (!btn || btn.disabled) return;
      toggleTargetSkill(btn.getAttribute('data-tadd'));
    });
    els.targetSearch.addEventListener('input', function () {
      state.targetSearch = this.value || '';
      renderTargetPool();
    });
    els.targetKinds.addEventListener('click', function (e) {
      var btn = findClosest(e, '[data-tkind]');
      if (!btn) return;
      var kind = btn.getAttribute('data-tkind');
      if (!kind || kind === state.targetKind) return;
      state.targetKind = kind;
      renderTargetKinds();
      renderTargetPool();
    });
  }

  renderBookTabs();
  renderBuilderKinds();
  bindEvents();
  renderRules();
  loadPreset(E.DEFAULT_PRESET_ID, true);
})();

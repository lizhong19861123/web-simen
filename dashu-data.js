// 打书模拟器：技能数据、顺序图、冲突图与玩家口诀概率模型（纯本地，非官方）
// 说明：技能顺序号以玩家攻略中的经典位次为锚点（高必杀 1 / 高偷袭 27 / 高夜战 53 / 高吸血 68 / 高连击 74），
// 其余技能位次为本模拟器按口诀整理的示意位次；所有冲突命中率与权重均为演示参数，不代表游戏真实概率。
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DashuEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function mk(id, name, kind, order, group, stubborn) {
    return {
      id: id,
      name: name,
      kind: kind,
      order: order,
      group: group,
      stubborn: stubborn == null ? 1 : stubborn
    };
  }

  var SKILLS = [
    // ===== 红书（高级魔兽要诀）=====
    mk('g_bisha', '高级必杀', 'red', 1, '攻宠'),
    mk('g_xingyun', '高级幸运', 'red', 7, '辅助'),
    mk('g_minjie', '高级敏捷', 'red', 12, '辅助'),
    mk('g_touxi', '高级偷袭', 'red', 27, '攻宠'),
    mk('g_mozhixin', '高级魔之心', 'red', 30, '法系'),
    mk('g_fabao', '高级法术暴击', 'red', 39, '法系'),
    mk('g_falian', '高级法术连击', 'red', 45, '法系'),
    mk('g_yezhan', '高级夜战', 'red', 53, '攻宠'),
    mk('g_qiangli', '高级强力', 'red', 56, '攻宠'),
    mk('g_fanzhen', '高级反震', 'red', 60, '辅助'),
    mk('g_fabo', '高级法术波动', 'red', 64, '法系'),
    mk('g_xixue', '高级吸血', 'red', 68, '攻宠'),
    mk('g_lianji', '高级连击', 'red', 74, '攻宠'),
    mk('g_yinshen', '高级隐身', 'red', 78, '辅助'),
    mk('g_ganzhi', '高级感知', 'red', 82, '辅助'),
    mk('g_shenyou', '高级神佑复生', 'red', 90, '辅助'),
    mk('g_qugui', '高级驱鬼', 'red', 94, '辅助'),
    mk('g_zhaojia', '高级招架', 'red', 98, '辅助'),
    mk('g_fangyu', '高级防御', 'red', 102, '辅助', 0.45),
    mk('g_zaisheng', '高级再生', 'red', 106, '辅助', 0.5),
    mk('g_mingsi', '高级冥思', 'red', 110, '辅助'),
    mk('g_huigen', '高级慧根', 'red', 114, '辅助'),
    mk('g_guihun', '高级鬼魂术', 'red', 118, '辅助', 0.66),
    mk('g_fouding', '高级否定信仰', 'red', 122, '辅助', 0.66),
    mk('g_dunqi', '高级盾气', 'red', 126, '辅助', 0.72),
    mk('g_yongheng', '高级永恒', 'red', 130, '辅助', 0.72),
    mk('g_du', '高级毒', 'red', 134, '辅助'),
    mk('g_fanji', '高级反击', 'red', 138, '攻宠'),
    mk('g_hezong', '高级合纵', 'red', 142, '攻宠'),
    mk('g_jinbi', '高级进击必杀', 'red', 146, '攻宠'),
    mk('g_yizhi', '高级遗志', 'red', 150, '辅助'),
    mk('g_leibi', '壁垒击破', 'red', 164, '主动'),

    // ===== 蓝书（低级魔兽要诀 / 垫书）=====
    mk('b_lianji', '连击', 'blue', 2, '蓝书'),
    mk('b_bisha', '必杀', 'blue', 4, '蓝书'),
    mk('b_feixing', '飞行', 'blue', 9, '蓝书'),
    mk('b_minjie', '敏捷', 'blue', 14, '蓝书'),
    mk('b_xingyun', '幸运', 'blue', 16, '蓝书'),
    mk('b_touxi', '偷袭', 'blue', 19, '蓝书'),
    mk('b_qiangli', '强力', 'blue', 22, '蓝书'),
    mk('b_yezhan', '夜战', 'blue', 25, '蓝书'),
    mk('b_xixue', '吸血', 'blue', 36, '蓝书'),
    mk('b_fanji', '反击', 'blue', 42, '蓝书'),
    mk('b_hezong', '合纵', 'blue', 51, '蓝书'),
    mk('b_qugui', '驱鬼', 'blue', 58, '蓝书'),
    mk('b_ganzhi', '感知', 'blue', 62, '蓝书'),
    mk('b_fanzhen', '反震', 'blue', 66, '蓝书'),
    mk('b_yinshen', '隐身', 'blue', 70, '蓝书', 0.75),
    mk('b_zhaojia', '招架', 'blue', 76, '蓝书'),
    mk('b_fangyu', '防御', 'blue', 80, '蓝书', 0.72),
    mk('b_shenyou', '神佑复生', 'blue', 84, '蓝书'),
    mk('b_zaisheng', '再生', 'blue', 88, '蓝书', 0.55),
    mk('b_mingsi', '冥思', 'blue', 92, '蓝书'),
    mk('b_huigen', '慧根', 'blue', 96, '蓝书'),
    mk('b_jingshen', '精神集中', 'blue', 100, '蓝书', 0.62),
    mk('b_guihun', '鬼魂术', 'blue', 104, '蓝书', 0.66),
    mk('b_fouding', '否定信仰', 'blue', 108, '蓝书', 0.66),
    mk('b_dunqi', '盾气', 'blue', 112, '蓝书', 0.72),
    mk('b_yongheng', '永恒', 'blue', 116, '蓝书', 0.72),
    mk('b_du', '毒', 'blue', 120, '蓝书'),
    mk('b_liehuo', '烈火', 'blue', 124, '蓝书'),
    mk('b_shuigong', '水攻', 'blue', 128, '蓝书'),
    mk('b_leiji', '雷击', 'blue', 132, '蓝书'),
    mk('b_luoyan', '落岩', 'blue', 136, '蓝书'),
    mk('b_mozhixin', '魔之心', 'blue', 140, '蓝书'),
    mk('b_fabao', '法术暴击', 'blue', 144, '蓝书'),
    mk('b_fabo', '法术波动', 'blue', 148, '蓝书'),
    mk('b_falian', '法术连击', 'blue', 152, '蓝书'),
    mk('b_fadikang', '法术抵抗', 'blue', 154, '蓝书', 0.62),
    mk('b_leixi', '雷属性吸收', 'blue', 156, '吸收', 0.55),
    mk('b_huoxi', '火属性吸收', 'blue', 158, '吸收', 0.55),
    mk('b_shuixi', '水属性吸收', 'blue', 160, '吸收', 0.55),
    mk('b_tuxi', '土属性吸收', 'blue', 162, '吸收', 0.55),

    // ===== 特殊技能（不可通过兽诀学习，只能随胚子携带，掉书会掉）=====
    mk('s_shane', '善恶有报', 'special', 33, '特殊'),
    mk('s_xumi', '须弥真言', 'special', 48, '特殊'),
    mk('s_chuqi', '出其不意', 'special', 72, '特殊'),
    mk('s_lipi', '力劈华山', 'special', 86, '特殊'),
    mk('s_jingtai', '净台妙谛', 'special', 166, '特殊'),
    mk('s_siwang', '死亡召唤', 'special', 168, '特殊'),
    mk('s_fafang', '法术防御', 'special', 170, '特殊'),
    mk('s_guanzhao', '观照万象', 'special', 172, '特殊')
  ];

  var SKILL_MAP = {};
  SKILLS.forEach(function (s) { SKILL_MAP[s.id] = s; });

  // 冲突对照：direct = 玩家口诀常用直接顶掉；danger = 高风险冲突；bind = 同存时绑定并放大特殊技能风险
  var CONFLICTS = [
    { a: 'g_qiangli', b: 'b_feixing', type: 'direct', label: '高强力 → 飞行' },
    { a: 'g_yezhan', b: 'b_lianji', type: 'direct', label: '高夜战 → 连击' },
    { a: 'g_fangyu', b: 'b_yinshen', type: 'direct', label: '高防御 → 隐身' },
    { a: 'g_shenyou', b: 'b_huigen', type: 'direct', label: '高神佑 → 慧根' },
    { a: 'g_touxi', b: 'b_liehuo', type: 'direct', label: '高偷袭 → 烈火' },
    { a: 'g_minjie', b: 'b_zaisheng', type: 'direct', label: '高敏捷 → 再生' },
    { a: 'g_fanzhen', b: 'b_yinshen', type: 'direct', label: '高反震 → 隐身' },
    { a: 'g_falian', b: 's_xumi', type: 'danger', label: '高法连 → 须弥（高风险）' },
    { a: 'g_fangyu', b: 'g_leibi', type: 'danger', label: '高防御 → 壁垒（高风险）' },
    { a: 'b_zaisheng', b: 's_xumi', type: 'bind', label: '再生 ↔ 须弥（绑定风险）' },
    { a: 'b_liehuo', b: 's_shane', type: 'bind', label: '善恶 ↔ 烈火（绑定风险）' },
    { a: 'b_ganzhi', b: 's_guanzhao', type: 'bind', label: '感知 ↔ 观照万象（绑定风险）' },
    { a: 'b_guihun', b: 's_guanzhao', type: 'bind', label: '鬼魂 ↔ 观照万象（绑定风险）' }
  ];

  // 演示参数：全部为本模拟器设定的玩家口诀权重，非官方数值
  var CONFIG = {
    directConflictRate: 0.8,
    dangerConflictRate: 0.58,
    frontBackBias: 1.55,
    regionSplit: 80,
    proximityBonus: 1.1,
    proximitySpan: 18,
    specialGuard: 0.55,
    xumiRiskMagic: 2.4,
    xumiRiskOtherRed: 1.4,
    shaneRiskRed: 2.2,
    guanzhaoRiskRed: 2.0,
    autoMaxBooks: 40
  };

  var MAGIC_REDS = ['g_mozhixin', 'g_fabao', 'g_falian', 'g_fabo'];

  var PRESETS = [
    {
      id: 'sixteen',
      name: '16 技能示例（12 + 4）',
      desc: '第一页 3×4 满 12 格，翻页后第 4 行 4 格；含须弥、再生与高偷袭/烈火冲突演示。',
      skills: [
        'g_bisha', 'g_xingyun', 'g_touxi', 'g_mozhixin', 'g_fabao', 's_xumi', 'g_yezhan', 'g_xixue',
        'g_lianji', 'g_ganzhi', 'b_zaisheng', 'g_shenyou', 'b_mingsi', 'g_zhaojia', 'b_liehuo', 'b_shuigong'
      ]
    },
    {
      id: 'xumi8',
      name: '8 技能须弥法宠',
      desc: '带再生、法术抵抗等坑书，适合练习冲突、垫书和保须弥止损。',
      skills: ['s_xumi', 'g_mozhixin', 'g_fabao', 'b_shuigong', 'b_mingsi', 'b_huigen', 'b_zaisheng', 'b_fadikang']
    },
    {
      id: 'lipi11',
      name: '11 技能力劈壁垒童子',
      desc: '参考实战案例：先上高招架/高感知/高防御等辅助书，再补核心书。',
      skills: ['s_lipi', 'g_leibi', 'g_zhaojia', 'g_ganzhi', 'g_fangyu', 'g_shenyou', 'b_bisha', 'b_touxi', 'b_yezhan', 'b_xixue', 'b_lianji']
    },
    {
      id: 'pad10',
      name: '10 技能垫书胚子',
      desc: '无特殊技能：先垫飞行/连击/烈火，再用高强力/高夜战/高偷袭回收。',
      skills: ['b_feixing', 'b_lianji', 'b_liehuo', 'b_touxi', 'b_yezhan', 'b_bisha', 'b_xixue', 'b_qiangli', 'b_zhaojia', 'b_mingsi']
    }
  ];

  var DEFAULT_PRESET_ID = 'sixteen';
  var PAGE_SIZE = 12;
  var MAX_SKILLS = 16;

  function getSkill(id) {
    return SKILL_MAP[id] || null;
  }

  function kindLabel(kind) {
    if (kind === 'red') return '红书';
    if (kind === 'blue') return '蓝书';
    if (kind === 'special') return '特殊';
    return '技能';
  }

  function isAllRed(petIds) {
    if (!Array.isArray(petIds) || !petIds.length) return false;
    return petIds.every(function (id) {
      var s = getSkill(id);
      return !!s && s.kind !== 'blue';
    });
  }

  function activeConflicts(petIds) {
    var set = {};
    (petIds || []).forEach(function (id) { set[id] = true; });
    return CONFLICTS.filter(function (c) { return set[c.a] && set[c.b]; });
  }

  function findBookTargets(petIds, bookId) {
    var set = {};
    (petIds || []).forEach(function (id) { set[id] = true; });
    return CONFLICTS.filter(function (c) {
      return c.type !== 'bind' && c.a === bookId && set[c.b];
    });
  }

  // 返回当前与特殊技能绑定的高风险提示（用于兽诀卡片角标）
  function bookRiskNote(petIds, bookId) {
    var book = getSkill(bookId);
    var set = {};
    (petIds || []).forEach(function (id) { set[id] = true; });
    if (!book || book.kind !== 'red') return '';
    if (set.b_zaisheng && set.s_xumi) return '慎：再生+须弥';
    if (set.b_liehuo && set.s_shane) return '慎：烈火+善恶';
    if (set.s_guanzhao && (set.b_ganzhi || set.b_guihun)) return '慎：观照冲突';
    return '';
  }

  // 按顺序图排序 + 冲突技能绑定跳位，返回 [{ skill, jumped, conflicts }]
  function arrangeSkills(petIds) {
    var list = (petIds || []).map(getSkill).filter(Boolean);
    var pure = list.slice().sort(function (a, b) { return a.order - b.order; });
    var purePos = {};
    pure.forEach(function (s, i) { purePos[s.id] = i; });
    var arr = pure.slice();
    var moved = {};
    var jumpers = {};
    CONFLICTS.forEach(function (pair) {
      var ia = -1;
      var ib = -1;
      for (var i = 0; i < arr.length; i++) {
        if (arr[i].id === pair.a) ia = i;
        if (arr[i].id === pair.b) ib = i;
      }
      if (ia < 0 || ib < 0) return;
      var firstIdx = Math.min(ia, ib);
      var secondIdx = Math.max(ia, ib);
      if (moved[arr[secondIdx].id]) return;
      var first = arr[firstIdx];
      var second = arr.splice(secondIdx, 1)[0];
      arr.splice(firstIdx + 1, 0, second);
      moved[first.id] = true;
      moved[second.id] = true;
      if (secondIdx !== firstIdx + 1) jumpers[second.id] = true;
    });
    var conflictMap = {};
    activeConflicts(petIds).forEach(function (c) {
      [c.a, c.b].forEach(function (id) {
        if (!conflictMap[id]) conflictMap[id] = [];
        conflictMap[id].push(c);
      });
    });
    return arr.map(function (s) {
      return {
        skill: s,
        jumped: !!jumpers[s.id],
        conflicts: conflictMap[s.id] || []
      };
    });
  }

  function computeWeights(petIds, book) {
    var sorted = petIds.map(getSkill).filter(Boolean).sort(function (a, b) { return a.order - b.order; });
    var bookFront = book.order <= CONFIG.regionSplit;
    var isMagic = MAGIC_REDS.indexOf(book.id) >= 0;
    var set = {};
    petIds.forEach(function (id) { set[id] = true; });
    return sorted.map(function (s) {
      var w = 1;
      w += CONFIG.proximityBonus / (1 + Math.abs(s.order - book.order) / CONFIG.proximitySpan);
      // 前后排口诀：前区书偏向顶后区技能，后区书偏向顶前区技能；特殊技能不吃这条加成
      if (s.kind !== 'special') {
        var sFront = s.order <= CONFIG.regionSplit;
        if (bookFront && !sFront) w *= CONFIG.frontBackBias;
        else if (!bookFront && sFront) w *= CONFIG.frontBackBias;
      } else {
        w *= CONFIG.specialGuard;
      }
      if (s.stubborn < 1) w *= s.stubborn;
      if (book.kind === 'red') {
        if (set.b_zaisheng && set.s_xumi && s.id === 's_xumi') {
          w *= isMagic ? CONFIG.xumiRiskMagic : CONFIG.xumiRiskOtherRed;
        }
        if (set.b_liehuo && set.s_shane && s.id === 's_shane') w *= CONFIG.shaneRiskRed;
        if (s.id === 's_guanzhao' && set.s_guanzhao) {
          if (set.b_ganzhi) w *= CONFIG.guanzhaoRiskRed;
          if (set.b_guihun) w *= CONFIG.guanzhaoRiskRed;
        }
      }
      return { id: s.id, weight: w };
    });
  }

  function weightedPick(items) {
    var total = 0;
    items.forEach(function (it) { total += it.weight; });
    var r = Math.random() * total;
    var acc = 0;
    for (var i = 0; i < items.length; i++) {
      acc += items[i].weight;
      if (r < acc) return items[i].id;
    }
    return items[items.length - 1].id;
  }

  function simulateBook(petIds, bookId) {
    var book = getSkill(bookId);
    if (!book) return { ok: false, message: '未知兽诀' };
    if (book.kind === 'special') return { ok: false, message: '特殊技能不能作为兽诀打书' };
    if (!Array.isArray(petIds) || !petIds.length) return { ok: false, message: '请先给胚子添加技能' };
    if (petIds.indexOf(bookId) >= 0) return { ok: false, message: '当前胚子已拥有「' + book.name + '」，不能重复打' };

    var beforeIds = petIds.slice();
    var beforeArranged = arrangeSkills(beforeIds);
    var attackPairs = findBookTargets(beforeIds, bookId);
    var removedId = null;
    var conflictUsed = null;
    var conflictHit = false;
    var hitMissed = false;

    if (attackPairs.length) {
      var pair = attackPairs[Math.floor(Math.random() * attackPairs.length)];
      var rate = pair.type === 'danger' ? CONFIG.dangerConflictRate : CONFIG.directConflictRate;
      if (Math.random() < rate) {
        removedId = pair.b;
        conflictUsed = pair;
        conflictHit = true;
      } else {
        hitMissed = true;
      }
    }

    var reasonText = '';
    if (!removedId) {
      var picks = computeWeights(beforeIds, book);
      removedId = weightedPick(picks);
      var removedSkill = getSkill(removedId);
      var bookFront = book.order <= CONFIG.regionSplit;
      var removedFront = removedSkill.order <= CONFIG.regionSplit;
      var posReason;
      if (removedSkill.kind === 'special') posReason = '特殊技能被波及';
      else if (bookFront && !removedFront) posReason = '打前排掉后排';
      else if (!bookFront && removedFront) posReason = '打后排掉前排';
      else posReason = '同区就近覆盖';
      var bits = [];
      if (hitMissed) bits.push('冲突跳位未命中，改按位置');
      bits.push(posReason);
      if (removedSkill.stubborn < 1) bits.push('顶掉了钉子户');
      if (removedSkill.kind === 'special') bits.push('特殊技能被顶掉！');
      else if (removedSkill.kind === 'red') bits.push('误伤红书');
      reasonText = bits.join(' · ');
    } else {
      var hitSkill = getSkill(removedId);
      reasonText = '冲突命中：' + (conflictUsed ? conflictUsed.label : '');
      if (hitSkill.stubborn < 1) reasonText += ' · 顶掉了钉子户';
      if (hitSkill.kind === 'special') reasonText += ' · 特殊技能被顶掉！';
      else if (hitSkill.kind === 'red') reasonText += ' · 误伤红书';
    }

    var afterIds = beforeIds.filter(function (id) { return id !== removedId; });
    afterIds.push(bookId);
    return {
      ok: true,
      bookId: bookId,
      addedId: bookId,
      removedId: removedId,
      removedKind: getSkill(removedId).kind,
      conflictHit: conflictHit,
      conflict: conflictUsed,
      hitMissed: hitMissed,
      reasonText: reasonText,
      beforeIds: beforeIds,
      afterIds: afterIds,
      beforeArranged: beforeArranged,
      afterArranged: arrangeSkills(afterIds)
    };
  }

  // ===== 雪无流自动策略：先清垫书 → 辅助书 → 核心书；特殊技能掉了立即止损 =====
  var AUTO_CLEANUP = [
    { blue: 'b_feixing', red: 'g_qiangli' },
    { blue: 'b_lianji', red: 'g_yezhan' },
    { blue: 'b_liehuo', red: 'g_touxi' },
    { blue: 'b_zaisheng', red: 'g_minjie' }
  ];
  var AUTO_PLANS = {
    // 高法连→须弥是玩家攻略里的高风险冲突，自动策略不主动打法连
    magic: ['g_mozhixin', 'g_fabao', 'g_fabo', 'g_shenyou', 'g_ganzhi', 'g_zhaojia', 'g_minjie', 'g_xingyun', 'g_fanzhen', 'g_qugui'],
    physical: ['g_zhaojia', 'g_ganzhi', 'g_fangyu', 'g_xingyun', 'g_fanzhen', 'g_shenyou', 'g_qiangli', 'g_yezhan', 'g_touxi', 'g_bisha', 'g_xixue', 'g_lianji', 'g_leibi', 'g_qugui', 'g_minjie']
  };
  var AUTO_EXTRA_REDS = [
    'g_yinshen', 'g_hezong', 'g_jinbi', 'g_yizhi', 'g_dunqi', 'g_yongheng',
    'g_fanji', 'g_du', 'g_mingsi', 'g_huigen', 'g_guihun', 'g_fouding'
  ];

  function isAutoSafe(set, bookId) {
    var book = getSkill(bookId);
    if (!book || book.kind !== 'red') return false;
    if (bookId === 'g_falian' && set.s_xumi) return false;
    if (bookId === 'g_fangyu' && set.g_leibi) return false;
    // 善恶 + 烈火同存时，除高偷袭（冲突直顶烈火）外，不主动打其他红书去赌概率
    if (set.b_liehuo && set.s_shane && bookId !== 'g_touxi') return false;
    return true;
  }

  function chooseAutoBook(petIds) {
    var set = {};
    petIds.forEach(function (id) { set[id] = true; });
    for (var i = 0; i < AUTO_CLEANUP.length; i++) {
      var c = AUTO_CLEANUP[i];
      if (set[c.blue] && !set[c.red] && isAutoSafe(set, c.red)) return c.red;
    }
    var plan = set.s_xumi ? AUTO_PLANS.magic : AUTO_PLANS.physical;
    for (var j = 0; j < plan.length; j++) {
      if (!set[plan[j]] && isAutoSafe(set, plan[j])) return plan[j];
    }
    for (var k = 0; k < AUTO_EXTRA_REDS.length; k++) {
      if (!set[AUTO_EXTRA_REDS[k]] && isAutoSafe(set, AUTO_EXTRA_REDS[k])) return AUTO_EXTRA_REDS[k];
    }
    return null;
  }

  function runAutoTrial(initialIds, maxBooks) {
    var max = Math.max(1, Number(maxBooks) || CONFIG.autoMaxBooks);
    var ids = (initialIds || []).slice();
    var specials = ids.filter(function (id) {
      var s = getSkill(id);
      return s && s.kind === 'special';
    });
    var used = 0;
    var lostSpecial = false;
    var lastEvent = null;
    while (used < max) {
      var hasBlue = ids.some(function (id) {
        var s = getSkill(id);
        return s && s.kind === 'blue';
      });
      if (!hasBlue) break;
      var bookId = chooseAutoBook(ids);
      if (!bookId) break;
      var ev = simulateBook(ids, bookId);
      if (!ev.ok) break;
      ids = ev.afterIds;
      used += 1;
      lastEvent = ev;
      var lost = specials.some(function (sp) { return ids.indexOf(sp) < 0; });
      if (lost) { lostSpecial = true; break; }
    }
    var blueLeft = ids.filter(function (id) {
      var s = getSkill(id);
      return s && s.kind === 'blue';
    }).length;
    var success = !lostSpecial && ids.length > 0 && blueLeft === 0;
    return {
      success: success,
      lostSpecial: lostSpecial,
      used: used,
      blueLeft: blueLeft,
      specialTotal: specials.length,
      specialKept: specials.filter(function (sp) { return ids.indexOf(sp) >= 0; }).length,
      finalIds: ids,
      lastEvent: lastEvent
    };
  }

  function runBatch(initialIds, trials, maxBooks) {
    var n = Math.max(1, Math.min(2000, Math.floor(Number(trials) || 200)));
    var max = Math.max(1, Number(maxBooks) || CONFIG.autoMaxBooks);
    var success = 0;
    var specialTrials = 0;
    var specialSuccess = 0;
    var specialLost = 0;
    var totalBooks = 0;
    var successBooks = 0;
    for (var i = 0; i < n; i++) {
      var r = runAutoTrial(initialIds, max);
      totalBooks += r.used;
      if (r.success) {
        success += 1;
        successBooks += r.used;
      }
      if (r.specialTotal > 0) {
        specialTrials += 1;
        if (r.success) specialSuccess += 1;
        if (r.lostSpecial) specialLost += 1;
      }
    }
    return {
      trials: n,
      success: success,
      successRate: success / n,
      specialTrials: specialTrials,
      specialSuccess: specialSuccess,
      specialSuccessRate: specialTrials ? specialSuccess / specialTrials : null,
      specialLost: specialLost,
      specialLostRate: specialTrials ? specialLost / specialTrials : null,
      avgBooks: totalBooks / n,
      avgBooksSuccess: success ? successBooks / success : null,
      maxBooks: max
    };
  }

  // ===== 模式一：单本书掉书概率推演 =====
  function uniqueValidIds(ids) {
    var seen = {};
    var out = [];
    (ids || []).forEach(function (id) {
      if (seen[id] || !getSkill(id)) return;
      seen[id] = true;
      out.push(id);
    });
    return out;
  }

  function toIdSet(ids) {
    var set = {};
    (ids || []).forEach(function (id) { set[id] = true; });
    return set;
  }

  function sameIdSet(a, b) {
    if (!a || !b || a.length !== b.length) return false;
    var set = toIdSet(a);
    for (var i = 0; i < b.length; i++) {
      if (!set[b[i]]) return false;
    }
    return true;
  }

  function predictBook(petIds, bookId) {
    var book = getSkill(bookId);
    if (!book) return { ok: false, message: '未知兽诀' };
    if (book.kind === 'special') return { ok: false, message: '特殊技能不能作为兽诀打书' };
    var before = uniqueValidIds(petIds);
    if (!before.length) return { ok: false, message: '请先给胚子添加技能' };
    if (before.indexOf(bookId) >= 0) return { ok: false, message: '当前胚子已拥有「' + book.name + '」，不能重复打' };

    var sorted = before.map(getSkill).sort(function (a, b) { return a.order - b.order; });
    var attackPairs = findBookTargets(before, bookId);
    var outcomes = {};
    sorted.forEach(function (s) {
      outcomes[s.id] = { id: s.id, skill: s, pConflict: 0, pWeight: 0, probability: 0 };
    });

    var missProb = 1;
    var pairDetails = [];
    if (attackPairs.length) {
      var share = 1 / attackPairs.length;
      attackPairs.forEach(function (pair) {
        var rate = pair.type === 'danger' ? CONFIG.dangerConflictRate : CONFIG.directConflictRate;
        var hitProb = share * rate;
        if (outcomes[pair.b]) outcomes[pair.b].pConflict += hitProb;
        missProb -= hitProb;
        pairDetails.push({ pair: pair, rate: rate, hitProb: hitProb });
      });
    }
    missProb = Math.max(0, missProb);

    var picks = computeWeights(before, book);
    var totalWeight = 0;
    picks.forEach(function (it) { totalWeight += it.weight; });
    picks.forEach(function (it) {
      if (!outcomes[it.id] || totalWeight <= 0) return;
      outcomes[it.id].pWeight += missProb * (it.weight / totalWeight);
    });

    var list = sorted.map(function (s) {
      var o = outcomes[s.id];
      o.probability = o.pConflict + o.pWeight;
      return o;
    }).sort(function (a, b) {
      if (b.probability !== a.probability) return b.probability - a.probability;
      return a.skill.order - b.skill.order;
    });

    var lossSpecialProb = 0;
    var lossRedProb = 0;
    var lossBlueProb = 0;
    list.forEach(function (o) {
      if (o.skill.kind === 'special') lossSpecialProb += o.probability;
      else if (o.skill.kind === 'red') lossRedProb += o.probability;
      else lossBlueProb += o.probability;
    });

    var dangerPairHit = false;
    pairDetails.forEach(function (pd) {
      if (pd.pair.type === 'danger' && pd.hitProb >= 0.4) dangerPairHit = true;
    });
    var riskLevel = 'safe';
    if (lossSpecialProb >= 0.15 || dangerPairHit) riskLevel = 'high';
    else if (lossSpecialProb >= 0.05 || lossRedProb >= 0.45) riskLevel = 'caution';

    return {
      ok: true,
      bookId: bookId,
      book: book,
      outcomes: list,
      attackPairs: attackPairs,
      pairDetails: pairDetails,
      missProb: missProb,
      lossSpecialProb: lossSpecialProb,
      lossRedProb: lossRedProb,
      lossBlueProb: lossBlueProb,
      riskLevel: riskLevel,
      top: list[0]
    };
  }

  // ===== 模式二：目标成书规划 =====
  var PLAN_BOOK_ORDER = [
    'g_zhaojia', 'g_ganzhi', 'g_fangyu', 'g_xingyun', 'g_fanzhen', 'g_shenyou', 'g_qugui', 'g_minjie',
    'g_yinshen', 'g_hezong', 'g_jinbi', 'g_yizhi', 'g_mingsi', 'g_zaisheng', 'g_huigen', 'g_guihun',
    'g_fouding', 'g_dunqi', 'g_yongheng', 'g_du', 'g_fanji',
    'g_mozhixin', 'g_fabao', 'g_fabo', 'g_falian',
    'g_bisha', 'g_touxi', 'g_yezhan', 'g_xixue', 'g_lianji', 'g_qiangli', 'g_leibi'
  ];
  var PLAN_BOOK_RANK = {};
  PLAN_BOOK_ORDER.forEach(function (id, i) { PLAN_BOOK_RANK[id] = i; });

  function suggestTarget(petIds) {
    var pet = uniqueValidIds(petIds);
    var n = pet.length;
    if (!n) return [];
    var set = toIdSet(pet);
    var magic = !!set.s_xumi;
    pet.forEach(function (id) {
      if (MAGIC_REDS.indexOf(id) >= 0) magic = true;
    });
    var out = [];
    var used = {};
    pet.map(getSkill).sort(function (a, b) { return a.order - b.order; }).forEach(function (s) {
      if (s.kind === 'special' || s.kind === 'red') {
        out.push(s.id);
        used[s.id] = true;
      }
    });
    out = out.slice(0, n);

    var baseOrder = magic ? AUTO_PLANS.magic : AUTO_PLANS.physical;
    var candidates = [];
    var seen = {};
    function pushCandidate(s) {
      if (!s || s.kind !== 'red' || seen[s.id]) return;
      seen[s.id] = true;
      candidates.push(s);
    }
    baseOrder.concat(AUTO_EXTRA_REDS).forEach(function (id) { pushCandidate(getSkill(id)); });
    SKILLS.filter(function (s) { return s.kind === 'red'; }).sort(function (a, b) { return a.order - b.order; }).forEach(pushCandidate);

    var hasXumi = out.indexOf('s_xumi') >= 0;
    for (var i = 0; i < candidates.length && out.length < n; i++) {
      var s = candidates[i];
      if (used[s.id]) continue;
      if (s.id === 'g_falian' && hasXumi) continue;
      if (s.id === 'g_fangyu' && out.indexOf('g_leibi') >= 0) continue;
      out.push(s.id);
      used[s.id] = true;
    }
    for (var j = 0; j < candidates.length && out.length < n; j++) {
      if (!used[candidates[j].id]) {
        out.push(candidates[j].id);
        used[candidates[j].id] = true;
      }
    }
    return out.slice(0, n).sort(function (a, b) { return getSkill(a).order - getSkill(b).order; });
  }

  function analyzeTarget(petIds, targetIds) {
    var pet = uniqueValidIds(petIds);
    var target = uniqueValidIds(targetIds);
    var errors = [];
    var warnings = [];
    function addWarning(text) {
      if (warnings.indexOf(text) < 0) warnings.push(text);
    }
    if (!pet.length) errors.push('当前胚子没有技能，请先选择或添加胚子技能');
    if (!target.length) errors.push('请先选择目标技能');
    else if (pet.length && target.length !== pet.length) {
      errors.push('目标技能需要正好 ' + pet.length + ' 个（当前已选 ' + target.length + ' 个）');
    }
    var petSet = toIdSet(pet);
    var targetSet = toIdSet(target);
    var missingIds = [];
    var extraIds = [];
    target.forEach(function (id) {
      if (petSet[id]) return;
      missingIds.push(id);
      var s = getSkill(id);
      if (s.kind === 'special') {
        errors.push('目标里的特殊技能「' + s.name + '」当前不在胚子上：特殊技能不能用兽诀打入，请更换目标或换胚子');
      }
    });
    pet.forEach(function (id) {
      if (!targetSet[id]) extraIds.push(id);
    });
    var dangerPct = Math.round(CONFIG.dangerConflictRate * 100);
    if (pet.length && target.length === pet.length) {
      pet.forEach(function (id) {
        var s = getSkill(id);
        if (s.kind === 'special' && !targetSet[id]) {
          addWarning('目标不含当前特殊技能「' + s.name + '」：需要把它顶掉，风险很高');
        }
      });
    }
    if (targetSet.s_xumi && targetSet.g_falian) {
      addWarning('目标同时含「须弥真言」与「高级法术连击」：高法连 → 须弥属于高风险冲突（演示命中 ' + dangerPct + '%）');
    }
    if (targetSet.g_fangyu && targetSet.g_leibi) {
      addWarning('目标同时含「高级防御」与「壁垒击破」：高防 → 壁垒属于高风险冲突（演示命中 ' + dangerPct + '%），先上高防再补壁垒更稳');
    }
    CONFLICTS.forEach(function (c) {
      if (c.type !== 'bind') return;
      if (targetSet[c.a] && targetSet[c.b]) {
        addWarning('目标里「' + getSkill(c.a).name + '」与「' + getSkill(c.b).name + '」同存：存在绑定风险，红书更容易波及特殊技能');
      }
      if (petSet[c.a] && petSet[c.b] && targetSet[c.b] && extraIds.indexOf(c.a) >= 0) {
        addWarning('当前「' + getSkill(c.a).name + '」与目标特殊技能「' + getSkill(c.b).name + '」同存：红书容易波及它，建议优先清掉「' + getSkill(c.a).name + '」');
      }
    });
    if (missingIds.indexOf('g_fangyu') >= 0 && petSet.g_leibi && targetSet.g_leibi) {
      addWarning('当前已带「壁垒击破」，上「高级防御」有 ' + dangerPct + '% 高风险顶掉它；掉了需要补回');
    }
    var achieved = pet.length > 0 && pet.length === target.length && missingIds.length === 0 && extraIds.length === 0;
    return {
      ok: errors.length === 0,
      errors: errors,
      warnings: warnings,
      petIds: pet,
      targetIds: target,
      missingIds: missingIds,
      extraIds: extraIds,
      achieved: achieved,
      petCount: pet.length,
      targetCount: target.length
    };
  }

  function chooseTargetBook(petIds, targetIds) {
    var targetSet = toIdSet(targetIds);
    var petSet = toIdSet(petIds);
    var extraSet = {};
    petIds.forEach(function (id) { if (!targetSet[id]) extraSet[id] = true; });
    var missing = targetIds.filter(function (id) { return !petSet[id]; });
    if (!missing.length) return null;
    missing.sort(function (a, b) {
      var ra = PLAN_BOOK_RANK[a] != null ? PLAN_BOOK_RANK[a] : 99;
      var rb = PLAN_BOOK_RANK[b] != null ? PLAN_BOOK_RANK[b] : 99;
      if (ra !== rb) return ra - rb;
      return getSkill(a).order - getSkill(b).order;
    });

    var best = null;
    missing.forEach(function (bookId) {
      var book = getSkill(bookId);
      if (!book || book.kind === 'special') return;
      var pred = predictBook(petIds, bookId);
      if (!pred.ok) return;
      var pExtra = 0;
      var pTargetLoss = 0;
      var pTargetSpecial = 0;
      var cleanupProb = 0;
      var bestExtra = null;
      pred.outcomes.forEach(function (o) {
        if (extraSet[o.id]) {
          pExtra += o.probability;
          cleanupProb += o.pConflict;
          if (!bestExtra || o.probability > bestExtra.probability) bestExtra = o;
        }
        if (targetSet[o.id]) {
          pTargetLoss += o.probability;
          if (o.skill.kind === 'special') pTargetSpecial += o.probability;
        }
      });
      var cleanupPair = null;
      var cleanupHitProb = 0;
      var presentConflict = null;
      (pred.pairDetails || []).forEach(function (pd) {
        if (extraSet[pd.pair.b] && (!cleanupPair || pd.hitProb > cleanupHitProb)) {
          cleanupPair = pd.pair;
          cleanupHitProb = pd.hitProb;
        }
        if (targetSet[pd.pair.b] && !presentConflict) presentConflict = pd.pair;
      });
      var pTargetRed = Math.max(0, pTargetLoss - pTargetSpecial);
      var rank = PLAN_BOOK_RANK[bookId] != null ? PLAN_BOOK_RANK[bookId] : 80 + book.order / 10;
      var score = pExtra * 120 - pTargetRed * 85 - pTargetSpecial * 320
        + (cleanupPair ? (cleanupPair.type === 'direct' ? 35 : 8) : 0)
        + cleanupProb * 20
        + (120 - rank) * 0.06;
      var item = {
        bookId: bookId,
        book: book,
        pred: pred,
        pExtra: pExtra,
        pTargetLoss: pTargetLoss,
        pTargetSpecial: pTargetSpecial,
        cleanupPair: cleanupPair,
        cleanupHitProb: cleanupHitProb,
        presentConflict: presentConflict,
        bestExtra: bestExtra,
        score: score,
        riskLevel: pTargetSpecial >= 0.15 ? 'high' : (pTargetLoss >= 0.4 || pExtra < 0.5 ? 'caution' : 'safe')
      };
      if (!best || score > best.score + 1e-9) best = item;
    });
    return best;
  }

  function describePlanStep(choice) {
    var parts = [];
    if (choice.cleanupPair) {
      var prefix = choice.cleanupPair.type === 'danger' ? '高风险冲突' : '冲突优先';
      var targetName = getSkill(choice.cleanupPair.b).name;
      parts.push(prefix + '：顶掉「' + targetName + '」命中约 ' + (Math.round(choice.cleanupHitProb * 1000) / 10) + '%');
    } else {
      var group = choice.book.group;
      var lead = group === '辅助' ? '辅助先行' : (group === '法系' ? '法系跟进' : ((group === '攻宠' || group === '主动') ? '核心收尾' : '垫书补充'));
      if (choice.bestExtra) {
        parts.push(lead + '：按当前位次，最可能顶掉「' + choice.bestExtra.skill.name + '」（' + (Math.round(choice.bestExtra.probability * 1000) / 10) + '%）');
      } else {
        parts.push(lead + '：按当前位次选择');
      }
    }
    if (choice.presentConflict && (!choice.cleanupPair || choice.presentConflict.b !== choice.cleanupPair.b)) {
      parts.push('注意：' + choice.presentConflict.label + ' 可能顶掉目标技能');
    }
    return parts.join(' · ');
  }

  function buildTargetPlan(petIds, targetIds, maxSteps) {
    var analysis = analyzeTarget(petIds, targetIds);
    if (!analysis.ok) {
      return {
        ok: false,
        errors: analysis.errors,
        warnings: analysis.warnings,
        steps: [],
        achieved: false,
        missingCount: 0
      };
    }
    if (analysis.achieved) {
      return {
        ok: true,
        achieved: true,
        errors: [],
        warnings: analysis.warnings,
        steps: [],
        missingCount: 0
      };
    }
    var target = analysis.targetIds.slice();
    var targetSet = toIdSet(target);
    var sim = analysis.petIds.slice();
    var steps = [];
    var limit = Math.max(1, Math.min(24, Number(maxSteps) || 24));
    while (steps.length < limit && !sameIdSet(sim, target)) {
      var choice = chooseTargetBook(sim, target);
      if (!choice) break;
      var extraSet = {};
      sim.forEach(function (id) { if (!targetSet[id]) extraSet[id] = true; });
      var projected = null;
      choice.pred.outcomes.forEach(function (o) {
        if (!extraSet[o.id]) return;
        if (!projected || o.probability > projected.probability + 1e-12) projected = o;
      });
      if (!projected) break;
      steps.push({
        index: steps.length + 1,
        bookId: choice.bookId,
        addedName: choice.book.name,
        addedKind: choice.book.kind,
        conflict: choice.cleanupPair,
        projectedRemovedId: projected.id,
        projectedRemovedName: projected.skill.name,
        projectedRemovedKind: projected.skill.kind,
        projectedProb: projected.probability,
        pExtra: choice.pExtra,
        pTargetLoss: choice.pTargetLoss,
        pTargetSpecial: choice.pTargetSpecial,
        riskLevel: choice.riskLevel,
        reason: describePlanStep(choice),
        topOutcomes: choice.pred.outcomes.slice(0, 3).map(function (o) {
          return { id: o.id, name: o.skill.name, kind: o.skill.kind, probability: o.probability, pConflict: o.pConflict, pWeight: o.pWeight };
        })
      });
      sim = sim.filter(function (id) { return id !== projected.id; });
      sim.push(choice.bookId);
    }
    return {
      ok: true,
      achieved: false,
      errors: [],
      warnings: analysis.warnings,
      steps: steps,
      missingCount: analysis.missingIds.length,
      targetCount: analysis.targetCount,
      petCount: analysis.petCount
    };
  }

  function runTargetTrial(initialIds, targetIds, maxBooks) {
    var max = Math.max(1, Number(maxBooks) || 30);
    var target = uniqueValidIds(targetIds);
    var analysis = analyzeTarget(initialIds, target);
    if (!analysis.ok) return { success: false, used: 0, lostTargetSpecial: false, reason: 'invalid' };
    var ids = analysis.petIds.slice();
    var targetSpecials = target.filter(function (id) {
      var s = getSkill(id);
      return s && s.kind === 'special';
    });
    function lostSpecial() {
      for (var i = 0; i < targetSpecials.length; i++) {
        if (ids.indexOf(targetSpecials[i]) < 0) return true;
      }
      return false;
    }
    var used = 0;
    while (used < max) {
      if (sameIdSet(ids, target)) return { success: true, used: used, lostTargetSpecial: false, reason: 'done' };
      if (lostSpecial()) return { success: false, used: used, lostTargetSpecial: true, reason: 'specialLost' };
      var choice = chooseTargetBook(ids, target);
      if (!choice) return { success: false, used: used, lostTargetSpecial: false, reason: 'stuck' };
      var ev = simulateBook(ids, choice.bookId);
      if (!ev.ok) return { success: false, used: used, lostTargetSpecial: false, reason: 'invalid' };
      ids = ev.afterIds;
      used += 1;
    }
    var ok = sameIdSet(ids, target);
    return { success: ok, used: used, lostTargetSpecial: lostSpecial(), reason: ok ? 'done' : 'maxBooks' };
  }

  function runTargetBatch(initialIds, targetIds, trials, maxBooks) {
    var n = Math.max(1, Math.min(1000, Math.floor(Number(trials) || 100)));
    var max = Math.max(1, Number(maxBooks) || 30);
    var initialAnalysis = analyzeTarget(initialIds, targetIds);
    if (!initialAnalysis.ok) {
      return { ok: false, message: initialAnalysis.errors[0] || '目标或胚子无效', trials: 0 };
    }
    if (initialAnalysis.achieved) {
      return { ok: true, achieved: true, trials: n, success: n, successRate: 1, lostSpecial: 0, lostSpecialRate: 0, avgBooks: 0, avgBooksSuccess: 0, maxBooks: max };
    }
    var success = 0;
    var lostSpecial = 0;
    var totalBooks = 0;
    var successBooks = 0;
    for (var i = 0; i < n; i++) {
      var r = runTargetTrial(initialAnalysis.petIds, initialAnalysis.targetIds, max);
      totalBooks += r.used;
      if (r.success) {
        success += 1;
        successBooks += r.used;
      }
      if (r.lostTargetSpecial) lostSpecial += 1;
    }
    return {
      ok: true,
      achieved: false,
      trials: n,
      success: success,
      successRate: success / n,
      lostSpecial: lostSpecial,
      lostSpecialRate: lostSpecial / n,
      avgBooks: totalBooks / n,
      avgBooksSuccess: success ? successBooks / success : null,
      maxBooks: max
    };
  }

  return {
    SKILLS: SKILLS,
    SKILL_MAP: SKILL_MAP,
    CONFLICTS: CONFLICTS,
    CONFIG: CONFIG,
    MAGIC_REDS: MAGIC_REDS,
    PRESETS: PRESETS,
    DEFAULT_PRESET_ID: DEFAULT_PRESET_ID,
    PAGE_SIZE: PAGE_SIZE,
    MAX_SKILLS: MAX_SKILLS,
    getSkill: getSkill,
    kindLabel: kindLabel,
    isAllRed: isAllRed,
    activeConflicts: activeConflicts,
    findBookTargets: findBookTargets,
    bookRiskNote: bookRiskNote,
    arrangeSkills: arrangeSkills,
    simulateBook: simulateBook,
    predictBook: predictBook,
    suggestTarget: suggestTarget,
    analyzeTarget: analyzeTarget,
    buildTargetPlan: buildTargetPlan,
    runTargetTrial: runTargetTrial,
    runTargetBatch: runTargetBatch,
    chooseAutoBook: chooseAutoBook,
    runAutoTrial: runAutoTrial,
    runBatch: runBatch
  };
});

// 答题题库：题目归一化、关键词/相似度匹配（与小程序 utils/quizBank.js 同步生成的浏览器版，不读写本地存储）
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.QuizBank = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  const storage = {
    loadQuizBank: function () { return []; },
    saveQuizBank: function () { return false; }
  };

const CATEGORIES = ['科举', '车迟国', '元宵'];
const FALLBACK_CATEGORY = '其他';
const MATCH_THRESHOLD = 0.65;
const SEARCH_TOP_K = 64;
const FUZZY_LCS_WEIGHT = 0.6;
const ANSWER_BONUS = 0.1;
const ANSWER_BONUS_MIN_STEM = 0.45;
const ANSWER_BONUS_MAX_BASE = 0.85;
const MIN_STEM_FOR_HIT = 0.55;
const LOW_CONFIDENCE_SCORE = 0.78;
const AMBIGUOUS_MARGIN = 0.05;
const MAX_QUERY_SEGMENTS = 64;
const MAX_WINDOW_LEN = 90;
const MAX_LCS_SEGMENT_LEN = 400;
const RISK_TIP = '请自行判断，风险自负';
const MAX_QUESTION_LEN = 500;
const MAX_OPTION_LEN = 160;
const MAX_ANSWER_LEN = 200;
const MAX_EXPLANATION_LEN = 800;
const MAX_OPTIONS = 8;
const OPTION_LETTERS = 'ABCDEFGH';
const OPTION_PUNCT = '[\.．、:：\\)）]';

function toHalfWidth(raw) {
  const s = String(raw == null ? '' : raw);
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code === 0x3000) out += ' ';
    else if (code >= 0xFF01 && code <= 0xFF5E) out += String.fromCharCode(code - 0xFEE0);
    else out += s.charAt(i);
  }
  return out;
}

// 匹配用归一化：全角转半角、转小写、去掉空白与标点，只保留中英文和数字
function normalizeText(raw) {
  return toHalfWidth(raw).toLowerCase().replace(/[^a-z0-9\u3400-\u4dbf\u4e00-\u9fff]/g, '');
}

function cleanText(raw, maxLen) {
  const text = String(raw == null ? '' : raw).replace(/\s+/g, ' ').trim();
  return maxLen && text.length > maxLen ? text.slice(0, maxLen) : text;
}

function normalizeCategory(raw) {
  const text = String(raw == null ? '' : raw).trim();
  if (!text) return FALLBACK_CATEGORY;
  if (/科举|乡试|会试|殿试/.test(text)) return '科举';
  if (/车迟/.test(text)) return '车迟国';
  if (/元宵|灯谜/.test(text)) return '元宵';
  return text.slice(0, 12);
}

function pickField(raw, keys) {
  for (let i = 0; i < keys.length; i++) {
    const value = raw[keys[i]];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

// 把一段文本按「A. xx B. yy」形式的选项标记拆成 [{key, text}]；没有标记时整段作为无字母选项
function splitOptionText(rawText) {
  const s = String(rawText == null ? '' : rawText).trim();
  if (!s) return [];
  const re = new RegExp('([A-H])\\s*' + OPTION_PUNCT + '\\s*', 'g');
  const marks = [];
  let m;
  while ((m = re.exec(s))) {
    marks.push({ key: m[1], start: m.index, textStart: re.lastIndex });
  }
  if (!marks.length) return [{ key: '', text: s }];
  const out = [];
  for (let i = 0; i < marks.length; i++) {
    const end = i + 1 < marks.length ? marks[i + 1].start : s.length;
    const text = s.slice(marks[i].textStart, end).trim();
    if (text) out.push({ key: marks[i].key, text: text });
  }
  return out;
}

function parseOptionEntries(rawOptions) {
  if (Array.isArray(rawOptions)) {
    const out = [];
    rawOptions.forEach(function (entry) {
      if (entry == null) return;
      if (typeof entry === 'string') {
        splitOptionText(entry).forEach(function (part) { out.push(part); });
        return;
      }
      if (typeof entry === 'object') {
        const rawKey = entry.key != null ? entry.key
          : (entry.label != null ? entry.label : (entry.letter != null ? entry.letter : ''));
        let key = String(rawKey).trim().toUpperCase();
        if (!/^[A-H]$/.test(key)) key = '';
        let text = entry.text != null ? entry.text
          : (entry.content != null ? entry.content
            : (entry.value != null ? entry.value
              : (entry.title != null ? entry.title : '')));
        text = String(text == null ? '' : text);
        if (key && text) {
          text = text.replace(new RegExp('^' + key + '\\s*' + OPTION_PUNCT + '\\s*'), '');
        }
        out.push({ key: key, text: text });
      }
    });
    return out;
  }
  if (rawOptions && typeof rawOptions === 'object') {
    return Object.keys(rawOptions).map(function (k) {
      return { key: String(k).trim().toUpperCase(), text: String(rawOptions[k] == null ? '' : rawOptions[k]) };
    });
  }
  if (typeof rawOptions === 'string') return splitOptionText(rawOptions);
  return [];
}

function normalizeOptions(rawOptions) {
  const entries = parseOptionEntries(rawOptions);
  const options = [];
  const used = Object.create(null);
  entries.forEach(function (entry) {
    if (options.length >= MAX_OPTIONS) return;
    const text = cleanText(entry.text, MAX_OPTION_LEN);
    if (!text) return;
    let key = entry.key && /^[A-H]$/.test(entry.key) && !used[entry.key] ? entry.key : '';
    if (!key) {
      for (let i = 0; i < OPTION_LETTERS.length; i++) {
        const c = OPTION_LETTERS.charAt(i);
        if (!used[c]) { key = c; break; }
      }
    }
    if (!key) return;
    used[key] = true;
    options.push({ key: key, text: text });
  });
  return options;
}

// 答案归一化为选项字母数组：支持 "B" / "AB" / "A、C" / "B. xx" / 数字序号 / 直接写选项原文
function normalizeAnswerKeys(raw, options) {
  const list = Array.isArray(options) ? options : [];
  const validKeys = list.map(function (o) { return o.key; });
  const out = [];
  function addKey(key) {
    const k = String(key || '').toUpperCase();
    if (validKeys.indexOf(k) >= 0 && out.indexOf(k) < 0) out.push(k);
  }
  function takeOne(value) {
    if (value == null) return;
    const s = toHalfWidth(String(value)).toUpperCase().trim();
    if (!s) return;
    const compact = s.replace(/[\s,，、;；\/|\.。]+/g, '');
    if (/^[A-H]+$/.test(compact)) {
      compact.split('').forEach(addKey);
      return;
    }
    const prefix = s.match(new RegExp('^([A-H])\\s*' + OPTION_PUNCT));
    if (prefix) { addKey(prefix[1]); return; }
    if (/^\d+$/.test(s)) {
      const idx = parseInt(s, 10) - 1;
      if (idx >= 0 && idx < validKeys.length) addKey(validKeys[idx]);
      return;
    }
    if (s.length <= 8) {
      const loose = s.match(/[A-H]/g);
      if (loose) { loose.forEach(addKey); if (out.length) return; }
    }
    const norm = normalizeText(s);
    if (!norm) return;
    let matchedKey = '';
    list.forEach(function (o) {
      const on = normalizeText(o.text);
      if (!on) return;
      if (on === norm) matchedKey = o.key;
      else if (!matchedKey && norm.length >= 2 && on.indexOf(norm) >= 0) matchedKey = o.key;
    });
    if (matchedKey) addKey(matchedKey);
  }
  if (Array.isArray(raw)) raw.forEach(takeOne);
  else takeOne(raw);
  return validKeys.filter(function (k) { return out.indexOf(k) >= 0; });
}

// 纯答案题（无选项）：答案只保留展示文本；只有带分隔符的字母序号（如 "A、C"）才视为缺选项的无效答案
function normalizeAnswerText(raw) {
  if (raw == null) return '';
  if (Array.isArray(raw)) {
    const parts = [];
    raw.forEach(function (entry) {
      if (entry == null || typeof entry === 'object') return;
      const text = cleanText(entry, MAX_ANSWER_LEN);
      if (text) parts.push(text);
    });
    return parts.join('；');
  }
  if (typeof raw === 'object') return '';
  return cleanText(raw, MAX_ANSWER_LEN);
}

function isKeyLikeAnswer(text) {
  const raw = toHalfWidth(String(text == null ? '' : text)).trim();
  // 单个字母或连续字母可能是真实答案（如 "A"、"CD"、"baggage"），只拦截明确列举多个选项字母的写法
  return /^[A-Ha-h]+(?:[\s,，、;；\/|\.。]+[A-Ha-h]+)+$/.test(raw);
}

function normalizeQuestionItem(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const questionRaw = raw.question !== undefined && raw.question !== null && raw.question !== ''
    ? raw.question
    : pickField(raw, ['题目', '问题', '题干', 'title', 'q', 'stem']);
  const question = cleanText(questionRaw, MAX_QUESTION_LEN);
  if (!question) return null;
  const optionsRaw = raw.options !== undefined && raw.options !== null
    ? raw.options
    : pickField(raw, ['选项', 'choices', 'optionList']);
  const options = normalizeOptions(optionsRaw);
  const hasAnswersField = raw.answers !== undefined && raw.answers !== null && !(Array.isArray(raw.answers) && !raw.answers.length);
  const answerRaw = hasAnswersField
    ? raw.answers
    : (raw.answer !== undefined && raw.answer !== null && raw.answer !== ''
      ? raw.answer
      : pickField(raw, ['答案', '正确答案', 'answerText', 'correct', 'correctAnswer', 'a']));
  const categoryRaw = raw.category !== undefined && raw.category !== null && raw.category !== ''
    ? raw.category
    : pickField(raw, ['分类', '类别', '类型', '来源', 'source']);
  const explanationRaw = raw.explanation !== undefined && raw.explanation !== null && raw.explanation !== ''
    ? raw.explanation
    : pickField(raw, ['解析', '分析', '说明', 'analysis', 'explain', 'reason']);
  const category = normalizeCategory(categoryRaw);
  const explanation = cleanText(explanationRaw, MAX_EXPLANATION_LEN);
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  if (options.length < 2) {
    // 1 个选项视为残缺选项题；0 个选项且答案是有效文本时按纯答案题收录
    if (options.length === 1) return null;
    const answerText = normalizeAnswerText(answerRaw);
    if (!answerText || !normalizeText(answerText) || isKeyLikeAnswer(answerText)) return null;
    return {
      id: id,
      category: category,
      question: question,
      options: [],
      answers: [],
      answerText: answerText,
      explanation: explanation
    };
  }
  const answers = normalizeAnswerKeys(answerRaw, options);
  if (!answers.length) return null;
  return {
    id: id,
    category: category,
    question: question,
    options: options,
    answers: answers,
    answerText: '',
    explanation: explanation
  };
}

function questionKey(item) {
  return normalizeCategory(item && item.category) + '|' + normalizeText(item && item.question);
}

function hashKey(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function makeBank() {
  return { version: 1, updatedAt: 0, questions: [] };
}

function normalizeBank(raw) {
  let rawList = [];
  let updatedAt = 0;
  if (Array.isArray(raw)) {
    rawList = raw;
  } else if (raw && typeof raw === 'object') {
    rawList = Array.isArray(raw.questions) ? raw.questions : [];
    const t = Number(raw.updatedAt);
    if (Number.isFinite(t) && t > 0) updatedAt = t;
  }
  const questions = [];
  const seen = Object.create(null);
  const usedIds = Object.create(null);
  rawList.forEach(function (entry) {
    const item = normalizeQuestionItem(entry);
    if (!item) return;
    const key = questionKey(item);
    if (!key || seen[key]) return;
    seen[key] = true;
    let id = item.id && /^[A-Za-z0-9_]+$/.test(item.id) && !usedIds[item.id] ? item.id : '';
    if (!id) {
      const base = 'q_' + hashKey(key);
      id = base;
      let n = 2;
      while (usedIds[id]) { id = base + '_' + n; n += 1; }
    }
    usedIds[id] = true;
    item.id = id;
    questions.push(item);
  });
  return { version: 1, updatedAt: updatedAt, questions: questions };
}

let bankCache = null;

function loadBank() {
  if (bankCache) return bankCache;
  try {
    const bank = normalizeBank(storage.loadQuizBank());
    bankCache = bank;
    return bank;
  } catch (e) {
    return makeBank();
  }
}

function saveBank(bank) {
  const normalized = normalizeBank(bank);
  normalized.updatedAt = Date.now();
  if (!storage.saveQuizBank(normalized)) return null;
  bankCache = normalized;
  return normalized;
}

/* ---------- 导入解析：JSON 与文本 ---------- */

function extractQuestionList(parsed) {
  if (Array.isArray(parsed)) return parsed;
  if (parsed && typeof parsed === 'object') {
    const keys = ['questions', 'items', 'list', 'data', '题库', '题目'];
    for (let i = 0; i < keys.length; i++) {
      if (Array.isArray(parsed[keys[i]])) return parsed[keys[i]];
    }
    if (parsed.question !== undefined || parsed['题目'] !== undefined) return [parsed];
  }
  return null;
}

function joinLine(base, line) {
  const a = String(base || '').trim();
  const b = String(line || '').trim();
  if (!a) return b;
  if (!b) return a;
  return a + ' ' + b;
}

function parseTextBlocks(text) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  const fieldRe = /^(分类|类别|类型|来源|题目|问题|题干|选项|答案|正确答案|解析|分析|说明)\s*[:：]\s*(.*)$/;
  const optionLineRe = new RegExp('^([A-H])\\s*' + OPTION_PUNCT + '\\s*\\S');
  const numberedRe = /^\d+\s*[\.．、:：\)）]\s*/;
  const blocks = [];
  let cur = null;
  let mode = '';
  function ensureBlock() {
    if (!cur) cur = { category: '', question: '', options: [], answer: '', explanation: '' };
    return cur;
  }
  function pushBlock() {
    if (cur && (cur.question || cur.options.length || cur.answer)) blocks.push(cur);
    cur = null;
    mode = '';
  }
  function pushOptions(value) {
    splitOptionText(value).forEach(function (part) {
      if (part.text) cur.options.push({ key: part.key, text: part.text });
    });
  }
  lines.forEach(function (rawLine) {
    const line = rawLine.trim();
    if (!line) { pushBlock(); return; }
    const fm = fieldRe.exec(line);
    if (fm) {
      const label = fm[1];
      const value = fm[2].trim();
      if (label === '分类' || label === '类别' || label === '类型' || label === '来源') {
        if (cur && (cur.question || cur.options.length)) pushBlock();
        ensureBlock().category = value;
        mode = '';
        return;
      }
      if (label === '题目' || label === '问题' || label === '题干') {
        if (cur && cur.question) pushBlock();
        ensureBlock().question = value;
        mode = '';
        return;
      }
      ensureBlock();
      if (label === '选项') {
        pushOptions(value);
        mode = 'options';
      } else if (label === '答案' || label === '正确答案') {
        cur.answer = value;
        mode = 'answer';
      } else {
        cur.explanation = value;
        mode = 'explanation';
      }
      return;
    }
    // 未写字段标签的编号新题：上一题已完整时另起一块
    if (cur && (cur.answer || cur.explanation) && numberedRe.test(line)) {
      pushBlock();
      ensureBlock().question = line.replace(numberedRe, '').trim();
      return;
    }
    ensureBlock();
    if (mode !== 'explanation' && optionLineRe.test(line)) {
      pushOptions(line);
      mode = 'options';
      return;
    }
    if (mode === 'explanation') {
      cur.explanation = joinLine(cur.explanation, line);
      return;
    }
    if (mode === 'answer') {
      cur.answer = joinLine(cur.answer, line);
      return;
    }
    if (mode === 'options') {
      if (cur.options.length) {
        const last = cur.options[cur.options.length - 1];
        last.text = joinLine(last.text, line);
      } else {
        pushOptions(line);
      }
      return;
    }
    if (!cur.question && numberedRe.test(line)) {
      cur.question = line.replace(numberedRe, '').trim();
      return;
    }
    cur.question = joinLine(cur.question, line);
  });
  pushBlock();
  return blocks;
}

function parseImport(text) {
  const raw = String(text == null ? '' : text).replace(/^\uFEFF/, '');
  const trimmed = raw.trim();
  if (!trimmed) return { items: [], invalid: 0, empty: true, error: '' };
  let rawList = null;
  if (trimmed.charAt(0) === '[' || trimmed.charAt(0) === '{') {
    let parsed = null;
    let jsonOk = false;
    try {
      parsed = JSON.parse(trimmed);
      jsonOk = true;
    } catch (e) {
      jsonOk = false;
    }
    if (jsonOk) {
      rawList = extractQuestionList(parsed);
      if (!rawList) {
        return { items: [], invalid: 0, empty: false, error: 'JSON 中未找到题目列表（questions / items / list）' };
      }
    }
  }
  if (!rawList) rawList = parseTextBlocks(raw);
  const items = [];
  let invalid = 0;
  rawList.forEach(function (entry) {
    const item = normalizeQuestionItem(entry);
    if (!item) { invalid += 1; return; }
    items.push(item);
  });
  return { items: items, invalid: invalid, empty: false, error: '' };
}

function mergeBank(bank, incoming) {
  const base = normalizeBank(bank);
  const next = base.questions.slice();
  const seen = Object.create(null);
  const usedIds = Object.create(null);
  next.forEach(function (q) {
    seen[questionKey(q)] = true;
    usedIds[q.id] = true;
  });
  let added = 0;
  let duplicates = 0;
  (Array.isArray(incoming) ? incoming : []).forEach(function (entry) {
    const item = normalizeQuestionItem(entry);
    if (!item) return;
    const key = questionKey(item);
    if (!key || seen[key]) { duplicates += 1; return; }
    seen[key] = true;
    const baseId = 'q_' + hashKey(key);
    let id = baseId;
    let n = 2;
    while (usedIds[id]) { id = baseId + '_' + n; n += 1; }
    usedIds[id] = true;
    item.id = id;
    next.push(item);
    added += 1;
  });
  return { bank: { version: 1, updatedAt: Date.now(), questions: next }, added: added, duplicates: duplicates, total: next.length };
}

// 合并导入入口：解析失败或没有有效题目时不改动现有题库
function mergeImportText(bank, text) {
  const base = normalizeBank(bank);
  const parsed = parseImport(text);
  if (!parsed.items.length) {
    return {
      bank: base,
      added: 0,
      duplicates: 0,
      total: base.questions.length,
      invalid: parsed.invalid,
      empty: parsed.empty,
      error: parsed.error || ''
    };
  }
  const merged = mergeBank(base, parsed.items);
  return {
    bank: merged.bank,
    added: merged.added,
    duplicates: merged.duplicates,
    total: merged.total,
    invalid: parsed.invalid,
    empty: parsed.empty,
    error: parsed.error || ''
  };
}

function buildStats(questions) {
  const list = Array.isArray(questions) ? questions : [];
  const counts = {};
  CATEGORIES.forEach(function (c) { counts[c] = 0; });
  list.forEach(function (q) {
    const c = q && q.category ? q.category : FALLBACK_CATEGORY;
    counts[c] = (counts[c] || 0) + 1;
  });
  const main = CATEGORIES.map(function (c) { return c + ' ' + counts[c] + ' 题'; }).join(' · ');
  const extra = Object.keys(counts).filter(function (k) { return CATEGORIES.indexOf(k) < 0 && counts[k] > 0; })
    .map(function (k) { return k + ' ' + counts[k] + ' 题'; });
  const text = list.length
    ? '本地题库共 ' + list.length + ' 题：' + main + (extra.length ? ' · 其他分类：' + extra.join('、') : '')
    : '本地题库暂无题目，导入题库后可在答题页优先本地命中';
  return { total: list.length, counts: counts, text: text };
}

/* ---------- 检索匹配 ---------- */

function stripLeadingNumber(stem) {
  return String(stem || '')
    .replace(/^\s*(?:第\s*\d+\s*题\s*[:：]?|[\(（]\s*\d+\s*[\)）]|\d+\s*[\.．、:：\)）])\s*/, '')
    .replace(/^\s*【[^】]{1,12}】\s*/, '')
    .trim();
}

// 从 OCR/粘贴文本中拆出题干与选项（支持同行 "A. xx B. yy" 与分行两种写法）
function parseQueryText(rawText) {
  const text = String(rawText == null ? '' : rawText).replace(/\r\n?/g, '\n').trim();
  const result = { stem: text, options: [], fullText: text };
  if (!text) return result;
  const re = new RegExp('([A-H])\\s*' + OPTION_PUNCT + '\\s*', 'g');
  const marks = [];
  let m;
  while ((m = re.exec(text))) {
    marks.push({ key: m[1], start: m.index, textStart: re.lastIndex });
  }
  let startIdx = -1;
  if (marks.length >= 2) {
    for (let i = 0; i < marks.length; i++) {
      if (marks[i].key === 'A') { startIdx = i; break; }
    }
  }
  if (startIdx < 0) {
    result.stem = stripLeadingNumber(text);
    return result;
  }
  const picked = [marks[startIdx]];
  for (let i = startIdx + 1; i < marks.length; i++) {
    const expect = OPTION_LETTERS.charAt(picked.length);
    if (marks[i].key === expect) picked.push(marks[i]);
  }
  if (picked.length < 2) {
    result.stem = stripLeadingNumber(text);
    return result;
  }
  const options = [];
  for (let i = 0; i < picked.length; i++) {
    const end = i + 1 < picked.length ? picked[i + 1].start : text.length;
    const optText = cleanText(text.slice(picked[i].textStart, end), MAX_OPTION_LEN);
    if (optText) options.push({ key: picked[i].key, text: optText });
  }
  result.stem = stripLeadingNumber(text.slice(0, picked[0].start));
  result.options = options;
  return result;
}

function popcount32(x) {
  x = x - ((x >>> 1) & 0x55555555);
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  x = (x + (x >>> 4)) & 0x0F0F0F0F;
  return (x * 0x01010101) >>> 24;
}

// 64 位字符哈希掩码：检索前先按字符覆盖快速预筛候选，避免每次对全部题目做 LCS
function charMaskOf(s) {
  let a = 0;
  let b = 0;
  for (let i = 0; i < s.length; i++) {
    const bit = (Math.imul(s.charCodeAt(i), 0x9E3779B1) >>> 26) & 63;
    if (bit < 32) a |= 1 << bit;
    else b |= 1 << (bit - 32);
  }
  return { a: a, b: b, bits: popcount32(a) + popcount32(b) };
}

function numericBigrams(s) {
  const map = new Map();
  if (!s) return { map: map, total: 0 };
  if (s.length === 1) {
    map.set(s.charCodeAt(0), 1);
    return { map: map, total: 1 };
  }
  for (let i = 0; i < s.length - 1; i++) {
    const key = s.charCodeAt(i) * 65536 + s.charCodeAt(i + 1);
    map.set(key, (map.get(key) || 0) + 1);
  }
  return { map: map, total: s.length - 1 };
}

function numericDice(A, B) {
  if (!A || !B || !A.total || !B.total) return 0;
  let inter = 0;
  A.map.forEach(function (count, key) {
    const other = B.map.get(key);
    if (other) inter += count < other ? count : other;
  });
  return (2 * inter) / (A.total + B.total);
}

let lcsPrev = null;
let lcsCur = null;

function lcsLength(a, b) {
  let rows = a;
  let colsStr = b;
  if (colsStr.length > rows.length) {
    const tmp = rows;
    rows = colsStr;
    colsStr = tmp;
  }
  const cols = colsStr.length;
  const need = cols + 1;
  if (!lcsPrev || lcsPrev.length < need) {
    lcsPrev = new Uint16Array(need);
    lcsCur = new Uint16Array(need);
  }
  let prev = lcsPrev;
  let cur = lcsCur;
  prev.fill(0, 0, need);
  cur.fill(0, 0, need);
  for (let i = 1; i <= rows.length; i++) {
    const code = rows.charCodeAt(i - 1);
    for (let j = 1; j <= cols; j++) {
      if (code === colsStr.charCodeAt(j - 1)) cur[j] = prev[j - 1] + 1;
      else cur[j] = prev[j] > cur[j - 1] ? prev[j] : cur[j - 1];
    }
    const swap = prev;
    prev = cur;
    cur = swap;
  }
  return prev[cols];
}

let searchIndexCache = typeof WeakMap === 'function' ? new WeakMap() : null;

function buildSearchEntry(q) {
  if (!q || !q.question) return null;
  const norm = normalizeText(q.question);
  if (!norm) return null;
  const mask = charMaskOf(norm);
  const options = Array.isArray(q.options) ? q.options : [];
  const optNorms = [];
  const optBgs = [];
  for (let i = 0; i < options.length; i++) {
    const on = normalizeText(options[i] && options[i].text);
    if (!on) continue;
    optNorms.push(on);
    optBgs.push(numericBigrams(on));
  }
  const answerNorm = normalizeText(q.answerText || '');
  return {
    question: q,
    norm: norm,
    bg: numericBigrams(norm),
    maskA: mask.a,
    maskB: mask.b,
    bitCount: mask.bits,
    hasOptions: options.length >= 2,
    optNorms: optNorms,
    optBgs: optBgs,
    answerNorm: answerNorm.length >= 2 ? answerNorm : ''
  };
}

function getSearchIndex(list) {
  if (searchIndexCache) {
    const cached = searchIndexCache.get(list);
    if (cached && cached.length === list.length) return cached.entries;
  }
  const entries = [];
  for (let i = 0; i < list.length; i++) {
    const entry = buildSearchEntry(list[i]);
    if (entry) entries.push(entry);
  }
  if (searchIndexCache) searchIndexCache.set(list, { length: list.length, entries: entries });
  return entries;
}

function buildQuerySegments(rawText, qFullNorm, qStemNorm) {
  const segments = [];
  const seen = Object.create(null);
  function add(norm) {
    if (!norm || seen[norm] || segments.length >= MAX_QUERY_SEGMENTS) return;
    seen[norm] = true;
    const mask = charMaskOf(norm);
    segments.push({
      norm: norm,
      bg: numericBigrams(norm),
      maskA: mask.a,
      maskB: mask.b,
      bits: mask.bits
    });
  }
  add(qFullNorm);
  if (qStemNorm && qStemNorm !== qFullNorm) add(qStemNorm);
  const rawLines = String(rawText == null ? '' : rawText).replace(/\r\n?/g, '\n').split('\n');
  const lineNorms = [];
  for (let i = 0; i < rawLines.length; i++) {
    const norm = normalizeText(rawLines[i]);
    if (norm.length >= 2) lineNorms.push(norm);
  }
  if (lineNorms.length < 2) return segments;
  // 拍屏 OCR 会把题干、选项和游戏界面文字拼成长段；按单行、相邻行窗口分别比对，避免无关文字稀释相似度
  for (let i = 0; i < lineNorms.length; i++) {
    add(lineNorms[i]);
    if (segments.length >= MAX_QUERY_SEGMENTS) return segments;
  }
  for (let i = 0; i + 1 < lineNorms.length; i++) {
    const pair = lineNorms[i] + lineNorms[i + 1];
    if (pair.length <= MAX_WINDOW_LEN) add(pair);
    if (segments.length >= MAX_QUERY_SEGMENTS) return segments;
  }
  for (let i = 0; i + 2 < lineNorms.length; i++) {
    const triple = lineNorms[i] + lineNorms[i + 1] + lineNorms[i + 2];
    if (triple.length <= MAX_WINDOW_LEN) add(triple);
    if (segments.length >= MAX_QUERY_SEGMENTS) return segments;
  }
  return segments;
}

function pickCandidateEntries(entries, segments) {
  const top = [];
  let minEst = -1;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    let est = 0;
    for (let j = 0; j < segments.length; j++) {
      const s = segments[j];
      const overlap = popcount32(e.maskA & s.maskA) + popcount32(e.maskB & s.maskB);
      const denom = e.bitCount > s.bits ? e.bitCount : s.bits;
      if (!denom) continue;
      const v = overlap / denom;
      if (v > est) est = v;
    }
    if (top.length < SEARCH_TOP_K) {
      top.push({ est: est, entry: e });
      if (top.length === SEARCH_TOP_K) {
        top.sort(function (x, y) { return x.est - y.est; });
        minEst = top[0].est;
      }
    } else if (est > minEst) {
      top[0] = { est: est, entry: e };
      top.sort(function (x, y) { return x.est - y.est; });
      minEst = top[0].est;
    }
  }
  return top;
}

function scoreStem(entry, segments, qFullNorm, qStemNorm) {
  const b = entry.norm;
  if (b.length >= 4 && qFullNorm.indexOf(b) >= 0) return 1;
  let best = 0;
  if (qStemNorm.length >= 4 && b.indexOf(qStemNorm) >= 0) {
    best = Math.max(best, 0.82 + 0.15 * Math.min(1, qStemNorm.length / b.length));
  } else if (qFullNorm.length >= 4 && b.indexOf(qFullNorm) >= 0) {
    best = Math.max(best, 0.82 + 0.15 * Math.min(1, qFullNorm.length / b.length));
  }
  const top = [];
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const d = numericDice(seg.bg, entry.bg);
    let pos = top.length;
    while (pos > 0 && top[pos - 1].d < d) pos -= 1;
    if (pos < 3) {
      top.splice(pos, 0, { seg: seg, d: d });
      if (top.length > 3) top.pop();
    }
  }
  for (let i = 0; i < top.length; i++) {
    const item = top[i];
    if (item.seg.norm.length > MAX_LCS_SEGMENT_LEN) continue;
    const cov = lcsLength(item.seg.norm, b) / b.length;
    const score = FUZZY_LCS_WEIGHT * cov + (1 - FUZZY_LCS_WEIGHT) * item.d;
    if (score > best) best = score;
  }
  return best;
}

// 选项覆盖度：题库选项是否出现在 OCR 全文中，或与 OCR 拆出的选项相近
function optionCoverageIndexed(entry, qFullNorm, queryOpts) {
  const list = entry.optNorms;
  if (!list.length) return 0;
  let sum = 0;
  for (let i = 0; i < list.length; i++) {
    const o = list[i];
    let best = 0;
    if (o.length >= 2 && qFullNorm.indexOf(o) >= 0) best = 1;
    if (best < 1) {
      const oBg = entry.optBgs[i];
      for (let j = 0; j < queryOpts.length; j++) {
        const qo = queryOpts[j];
        let v = numericDice(oBg, qo.bg);
        if (qo.norm.length >= 2 && (o.indexOf(qo.norm) >= 0 || qo.norm.indexOf(o) >= 0)) v = Math.max(v, 0.9);
        if (v > best) best = v;
      }
    }
    if (best >= 0.75) sum += 1;
    else if (best >= 0.5) sum += Math.max(0.1, best - 0.4);
  }
  return Math.min(1, sum / list.length);
}

function searchBank(questions, rawText) {
  const list = Array.isArray(questions) ? questions : [];
  const parsed = parseQueryText(rawText);
  const qStemNorm = normalizeText(parsed.stem);
  const qFullNorm = normalizeText(rawText);
  const empty = { hit: false, score: 0, stemScore: 0, optionScore: 0, question: null, query: parsed, confidenceLow: false };
  if (!qStemNorm && !qFullNorm) return empty;
  const entries = getSearchIndex(list);
  if (!entries.length) return empty;
  const segments = buildQuerySegments(rawText, qFullNorm, qStemNorm);
  const queryOpts = [];
  const parsedOpts = Array.isArray(parsed.options) ? parsed.options : [];
  for (let i = 0; i < parsedOpts.length; i++) {
    const norm = normalizeText(parsedOpts[i] && parsedOpts[i].text);
    if (norm) queryOpts.push({ norm: norm, bg: numericBigrams(norm) });
  }
  const shortlist = pickCandidateEntries(entries, segments);
  let best = null;
  let secondScore = 0;
  for (let i = 0; i < shortlist.length; i++) {
    const entry = shortlist[i].entry;
    const stem = scoreStem(entry, segments, qFullNorm, qStemNorm);
    const hasOptions = entry.hasOptions;
    const opt = hasOptions ? optionCoverageIndexed(entry, qFullNorm, queryOpts) : 0;
    // 带选项题按「题干 7 : 选项 3」计分；纯答案题只按题干相似度计分，避免选项权重把命中分压低
    let score = hasOptions ? (0.7 * stem + 0.3 * opt) : stem;
    // 纯答案题：答案原文出现在 OCR 全文中时小幅加成，帮助在相似题干之间消歧；接近精确命中时不加成，避免虚高
    if (!hasOptions && entry.answerNorm && stem >= ANSWER_BONUS_MIN_STEM && score < ANSWER_BONUS_MAX_BASE && qFullNorm.indexOf(entry.answerNorm) >= 0) {
      score = Math.min(1, score + ANSWER_BONUS);
    }
    score = Math.round(score * 10000) / 10000;
    if (!best || score > best.score) {
      if (best && best.score > secondScore) secondScore = best.score;
      best = { score: score, stemScore: stem, optionScore: opt, question: entry.question };
    } else if (score > secondScore) {
      secondScore = score;
    }
  }
  if (!best) return empty;
  const hit = best.score >= MATCH_THRESHOLD && best.stemScore >= MIN_STEM_FOR_HIT;
  const ambiguous = hit && best.score < 0.999 && secondScore > 0 && best.score - secondScore < AMBIGUOUS_MARGIN;
  return {
    hit: hit,
    score: best.score,
    stemScore: best.stemScore,
    optionScore: best.optionScore,
    secondScore: secondScore,
    confidenceLow: hit && (best.score < LOW_CONFIDENCE_SCORE || ambiguous),
    question: best.question,
    query: parsed
  };
}

function buildBankResultView(match) {
  const q = match && match.question ? match.question : {};
  const answers = Array.isArray(q.answers) ? q.answers : [];
  const options = (Array.isArray(q.options) ? q.options : []).map(function (o) {
    return { key: o.key, text: o.text, correct: answers.indexOf(o.key) >= 0 };
  });
  const correct = options.filter(function (o) { return o.correct; });
  let answerSummary = '';
  if (correct.length) answerSummary = correct.map(function (o) { return o.key + '. ' + o.text; }).join('；');
  else if (q.answerText) answerSummary = q.answerText;
  else answerSummary = answers.join('、');
  const explanation = String(q.explanation || '').trim();
  return {
    source: 'bank',
    sourceBadge: '本地题库命中',
    category: q.category || FALLBACK_CATEGORY,
    scoreText: '相似度 ' + Math.round((Number(match && match.score) || 0) * 100) + '%',
    confidenceLow: !!(match && match.confidenceLow),
    question: q.question || '',
    options: options,
    hasOptions: options.length > 0,
    answerSummary: answerSummary,
    explanation: explanation,
    hasExplanation: !!explanation,
    explanationText: explanation || '题库暂无解析',
    disclaimer: RISK_TIP
  };
}

// 导入并保存到本机：解析 → 合并（新题追加、重复跳过、不覆盖已有）→ 落盘
function importText(text) {
  const result = mergeImportText(loadBank(), text);
  if (result.empty) return { ok: false, error: '题库内容为空，请检查后重试' };
  if (result.error) return { ok: false, error: result.error };
  if (!result.added && !result.duplicates) {
    return { ok: false, error: '未解析到有效题目，请检查字段：分类/题目/选项/答案/解析' };
  }
  if (!saveBank(result.bank)) return { ok: false, error: '保存题库失败，请重试' };
  const parts = ['新增 ' + result.added + ' 题'];
  if (result.duplicates) parts.push('跳过重复 ' + result.duplicates + ' 题');
  if (result.invalid) parts.push('忽略无效 ' + result.invalid + ' 条');
  parts.push('当前题库共 ' + result.total + ' 题');
  return {
    ok: true,
    added: result.added,
    duplicates: result.duplicates,
    invalid: result.invalid,
    total: result.total,
    summary: parts.join('，') + '。已合并导入，不会覆盖已有题库。'
  };
}

return {
  CATEGORIES: CATEGORIES,
  FALLBACK_CATEGORY: FALLBACK_CATEGORY,
  MATCH_THRESHOLD: MATCH_THRESHOLD,
  RISK_TIP: RISK_TIP,
  toHalfWidth: toHalfWidth,
  normalizeText: normalizeText,
  normalizeCategory: normalizeCategory,
  normalizeOptions: normalizeOptions,
  normalizeAnswerKeys: normalizeAnswerKeys,
  normalizeQuestionItem: normalizeQuestionItem,
  normalizeBank: normalizeBank,
  makeBank: makeBank,
  loadBank: loadBank,
  saveBank: saveBank,
  parseImport: parseImport,
  mergeBank: mergeBank,
  mergeImportText: mergeImportText,
  importText: importText,
  buildStats: buildStats,
  parseQueryText: parseQueryText,
  searchBank: searchBank,
  buildBankResultView: buildBankResultView
};

});

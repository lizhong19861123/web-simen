// 聊天物价监控核心：聊天行 OCR 清洗、报价解析、已知物品模糊归一、72 小时滚动窗口汇总（浏览器与 Node 共用）
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.PriceChat = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  const WINDOW_MS = 72 * 3600 * 1000;
  const HOUR_MS = 3600 * 1000;
  const DEDUPE_MS = 10 * 60 * 1000;
  const CANDIDATE_MIN_COUNT = 2;
  const MAX_ITEMS = 300;
  const MIN_PRICE = 0.01;
  const MAX_PRICE = 99999;
  const HAS_TEXT_RE = /[A-Za-z0-9\u3400-\u4dbf\u4e00-\u9fff]/;
  const HAS_CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff]/;
  const PRICE_RE = /(\d{1,6}(?:\.\d{1,2})?)\s*(万|萬|w)([1-9](?!\d))?/gi;
  const CHANNEL_RE = /^(?:世界|当前|传音|门派|帮派|队伍|系统|附近|跨城|跨服|同城|三界|私聊|聊天|综合)\s*[:：]?\s*/;
  const VERB_RE = /(最高价收|最低价收|最高价?求|最低价?求|最高价?卖|最低价?卖|最高收|最低收|高价收|低价收|高价求|低价出|收购|求购|出售|甩卖|收|求|卖|出|售|甩)/;
  const PREFIX_NOISE_RE = /^(?:大量|长期|无限|便宜|急|甩|最高价?|最低价?|高价|低价|自用|代价|收|求购?|收购|出售|卖|出|售|甩)+/;
  const SUFFIX_NOISE_RE = /(?:大量|长期|无限|便宜|急|最高价?|最低价?|高价|低价|自用|有的来?|的来|代价来?|速度来?|来|m{2,}|m+|老板|收|求购?|收购|出售|卖|出|售|甩)+$/i;
  const QTY_PREFIX_RE = /^\d+(?:\.\d+)?[个颗张本件枚块组套把只条份袋瓶盒粒片卷双顶台部支根串对箱包筒册页头匹尾羽株朵罐桶]/;
  const STOP_ITEM_RE = /^(?:收|卖|出|求|售|甩|收售|收购|出售|甩卖|最高价?|最低价?|高价|低价|大量|长期|无限|便宜|急|自用|代价|速度|有的来?|的来|来|m+|w+|rmb|元|块|梦幻币|游戏币|人民币|菜|币|分|米|微信|支付宝|淘宝|平台|代练|主播|老板|黑人|记者|骗子|勿扰|谢谢|清仓|处理|甩货|退坑|在线|晚上|白天|秒到|担保|交易|线下|线上|私聊|联系|懂的|有的|要的|东西|一起|便宜卖|便宜收|大量收|长期收|长期卖|收菜|出菜|卖菜|收米|出米)$/i;
  const NOISE_PART_RE = /(?:微信|支付宝|淘宝|代练|主播|收菜|出菜|秒到|担保|平台|游戏币|梦幻币|人民币|退坑|线下|线上)/;
  const CLAUSE_SEP_RE = /[，,；;。、|！!？?]+/;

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

  function cleanOcrLine(raw) {
    let s = toHalfWidth(raw).replace(/[\u00a0\u2000-\u200b\u3000]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!s) return '';
    for (let i = 0; i < 4; i++) {
      const next = s.replace(/([^\x00-\x7F])\s+(?=[^\x00-\x7F])/g, '$1');
      if (next === s) break;
      s = next;
    }
    return s.replace(/\s+([，。；：！？、）”’》】])/g, '$1').trim();
  }

  function normalizeKey(raw) {
    return toHalfWidth(raw).toLowerCase().replace(/[^a-z0-9\u3400-\u4dbf\u4e00-\u9fff]/g, '');
  }

  function round2(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return 0;
    return Math.round(n * 100) / 100;
  }

  function levenshtein(a, b) {
    const s = String(a || '');
    const t = String(b || '');
    if (s === t) return 0;
    if (!s.length) return t.length;
    if (!t.length) return s.length;
    let prev = [];
    let curr = [];
    for (let j = 0; j <= t.length; j++) prev[j] = j;
    for (let i = 1; i <= s.length; i++) {
      curr[0] = i;
      for (let j = 1; j <= t.length; j++) {
        const cost = s.charAt(i - 1) === t.charAt(j - 1) ? 0 : 1;
        curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      }
      prev = curr;
      curr = [];
    }
    return prev[t.length];
  }

  function similarity(a, b) {
    const maxLen = Math.max(a.length, b.length);
    if (!maxLen) return 0;
    return 1 - levenshtein(a, b) / maxLen;
  }

  /* ---------- 已知物品索引与归一 ---------- */

  function buildKnownIndex(knownJson) {
    const src = knownJson && typeof knownJson === 'object' ? knownJson : {};
    const list = [];
    const byNorm = Object.create(null);
    const aliasMap = Object.create(null);
    (Array.isArray(src.items) ? src.items : []).forEach(function (entry) {
      if (!entry || typeof entry !== 'object') return;
      const name = String(entry.name == null ? '' : entry.name).trim();
      const norm = normalizeKey(name);
      if (!name || !norm || byNorm[norm]) return;
      const item = { name: name, norm: norm, category: String(entry.category || '其他').trim() || '其他' };
      byNorm[norm] = item;
      list.push(item);
    });
    const aliases = src.aliases && typeof src.aliases === 'object' ? src.aliases : {};
    Object.keys(aliases).forEach(function (alias) {
      const norm = normalizeKey(alias);
      const target = byNorm[normalizeKey(aliases[alias])];
      if (!norm || !target) return;
      aliasMap[norm] = target;
    });
    const excludedMap = Object.create(null);
    (Array.isArray(src.excluded) ? src.excluded : []).forEach(function (name) {
      const norm = normalizeKey(name);
      if (norm) excludedMap[norm] = true;
    });
    return { list: list, byNorm: byNorm, aliasMap: aliasMap, excludedMap: excludedMap };
  }

  function matchKnownItem(rawName, index) {
    if (!index || !index.list) return null;
    const norm = normalizeKey(rawName);
    if (!norm) return null;
    if (index.byNorm[norm]) {
      const hit = index.byNorm[norm];
      return { name: hit.name, category: hit.category, score: 100, reason: '精确匹配' };
    }
    if (index.aliasMap[norm]) {
      const hit = index.aliasMap[norm];
      return { name: hit.name, category: hit.category, score: 100, reason: '别名匹配' };
    }
    if (index.excludedMap && index.excludedMap[norm]) return null;
    let best = null;
    let second = null;
    for (let i = 0; i < index.list.length; i++) {
      const item = index.list[i];
      let score = 0;
      let reason = '';
      const shorter = Math.min(norm.length, item.norm.length);
      const longer = Math.max(norm.length, item.norm.length);
      if (shorter >= 2 && (item.norm.indexOf(norm) !== -1 || norm.indexOf(item.norm) !== -1)) {
        const ratio = shorter / longer;
        if (ratio >= 0.6) {
          score = Math.min(88, Math.round(66 + ratio * 20));
          reason = '名称包含';
        }
      }
      const sim = similarity(norm, item.norm);
      if (sim >= 0.6) {
        const sScore = Math.round(sim * 100);
        if (sScore > score) {
          score = sScore;
          reason = '文字相近';
        }
      }
      if (score <= 0) continue;
      const entry = { name: item.name, category: item.category, score: score, reason: reason };
      if (!best || entry.score > best.score) {
        second = best;
        best = entry;
      } else if (!second || entry.score > second.score) {
        second = entry;
      }
    }
    if (!best) return null;
    if (second && best.score - second.score < 5) return null;
    return best;
  }

  /* ---------- 聊天行报价解析 ---------- */

  function isNoiseItem(name) {
    const text = String(name || '');
    if (!text) return true;
    if (STOP_ITEM_RE.test(text)) return true;
    if (NOISE_PART_RE.test(text)) return true;
    return false;
  }

  function cleanItemText(raw, keepTailDigits) {
    let t = String(raw == null ? '' : raw).replace(/\s+/g, '');
    t = t.replace(/^\[[^\]]{1,12}\]/g, '');
    t = t.replace(CHANNEL_RE, '');
    t = t.replace(/[^A-Za-z0-9\u3400-\u4dbf\u4e00-\u9fff·]/g, '');
    t = t.replace(/[·]/g, '');
    for (let i = 0; i < 3; i++) {
      const before = t;
      t = t.replace(QTY_PREFIX_RE, '');
      t = t.replace(PREFIX_NOISE_RE, '');
      t = t.replace(SUFFIX_NOISE_RE, '');
      if (t === before) break;
    }
    if (!keepTailDigits && HAS_CJK_RE.test(t) && /\d$/.test(t)) t = t.replace(/\d+$/, '');
    return t;
  }

  function extractItem(segment, knownIndex) {
    const raw = String(segment == null ? '' : segment);
    let s = cleanOcrLine(raw).replace(/\s+/g, '');
    s = s.replace(/^(\[[^\]]{1,12}\])+/, '');
    s = s.replace(CHANNEL_RE, '');
    const vm = s.match(VERB_RE);
    let side = '';
    let core = s;
    let afterVerb = false;
    if (vm) {
      side = /收|求|购/.test(vm[1]) ? 'buy' : 'sell';
      const before = s.slice(0, vm.index);
      const after = s.slice(vm.index + vm[1].length);
      const bText = cleanItemText(before);
      const aText = cleanItemText(after);
      const bOk = bText.length >= 1 && !isNoiseItem(bText);
      const aOk = aText.length >= 1 && !isNoiseItem(aText);
      if (aOk) {
        core = after;
        afterVerb = true;
      } else if (bOk) {
        core = before;
      } else {
        core = after || before;
      }
    }
    const name = cleanItemText(core);
    if (!name) return null;
    if (knownIndex) {
      if (matchKnownItem(name, knownIndex)) return { name: name, side: side, afterVerb: afterVerb };
      const alt = cleanItemText(core, true);
      if (alt && alt !== name && matchKnownItem(alt, knownIndex)) {
        return { name: alt, side: side, afterVerb: afterVerb };
      }
    }
    if (name.length < 2 || name.length > 12) return null;
    if (!HAS_CJK_RE.test(name)) return null;
    if (isNoiseItem(name)) return null;
    return { name: name, side: side, afterVerb: afterVerb };
  }

  function bareVerbSide(segment) {
    const s = cleanOcrLine(segment).replace(/\s+/g, '').replace(/^(\[[^\]]{1,12}\])+/, '').replace(CHANNEL_RE, '');
    const vm = s.match(VERB_RE);
    if (!vm) return '';
    const before = cleanItemText(s.slice(0, vm.index));
    const after = cleanItemText(s.slice(vm.index + vm[1].length));
    if (before || after) return '';
    return /收|求|购/.test(vm[1]) ? 'buy' : 'sell';
  }

  function splitGapChunks(raw) {
    const parts = String(raw || '').split(CLAUSE_SEP_RE);
    const chunks = [];
    for (let i = 0; i < parts.length; i++) {
      const chunk = parts[i].trim();
      if (chunk) chunks.push(chunk);
    }
    return chunks;
  }

  function extractQuotes(line, knownIndex) {
    const fullText = cleanOcrLine(line);
    if (!fullText) return [];
    const text = fullText.replace(CHANNEL_RE, '');
    const re = new RegExp(PRICE_RE.source, 'gi');
    const entries = [];
    let m;
    while ((m = re.exec(text))) {
      if (m.index > 0 && /\d/.test(text.charAt(m.index - 1))) continue;
      const rawNum = m[1];
      let price = Number(rawNum);
      if (m[3] && rawNum.indexOf('.') === -1) price += Number(m[3]) / 10;
      price = round2(price);
      if (!(price >= MIN_PRICE) || price > MAX_PRICE) continue;
      entries.push({ start: m.index, end: m.index + m[0].length, price: price });
    }
    const total = entries.length;
    if (!total) return [];
    const gapChunks = [];
    for (let i = 0; i <= total; i++) {
      const from = i === 0 ? 0 : entries[i - 1].end;
      const to = i === total ? text.length : entries[i].start;
      gapChunks.push(splitGapChunks(text.slice(from, to)));
    }
    const prefixItems = new Array(total);
    const suffixItems = new Array(total);
    const sideHints = new Array(total);
    for (let i = 0; i < total; i++) {
      const pre = gapChunks[i];
      prefixItems[i] = pre.length ? extractItem(pre[pre.length - 1], knownIndex) : null;
      sideHints[i] = !prefixItems[i] && pre.length ? bareVerbSide(pre[pre.length - 1]) : '';
      const post = gapChunks[i + 1];
      suffixItems[i] = post.length ? extractItem(post[0], knownIndex) : null;
    }
    // 一个价格只能绑定一个物品；同一段文字夹在两个价格中间时只能归给其中一侧
    const UNIT = total + 1;
    const NEG = -1e9;
    const best = [[0, NEG]];
    const parent = [];
    for (let i = 0; i < total; i++) {
      const next = [NEG, NEG];
      const par = [null, null];
      for (let taken = 0; taken <= 1; taken++) {
        const cur = best[i][taken];
        if (cur === NEG) continue;
        if (!taken && prefixItems[i]) {
          const score = cur + UNIT + (prefixItems[i].afterVerb ? 0 : 1);
          if (score > next[0]) {
            next[0] = score;
            par[0] = { prev: taken, action: 'prefix' };
          }
        }
        if (suffixItems[i]) {
          const score = cur + UNIT + (suffixItems[i].afterVerb ? 1 : 0);
          const nextTaken = i + 1 < total && gapChunks[i + 1].length === 1 ? 1 : 0;
          if (score > next[nextTaken]) {
            next[nextTaken] = score;
            par[nextTaken] = { prev: taken, action: 'suffix' };
          }
        }
        if (cur > next[0]) {
          next[0] = cur;
          par[0] = { prev: taken, action: 'none' };
        }
      }
      best.push(next);
      parent.push(par);
    }
    let state = best[total][1] > best[total][0] ? 1 : 0;
    const actions = new Array(total);
    for (let i = total - 1; i >= 0; i--) {
      const step = parent[i][state] || { prev: 0, action: 'none' };
      actions[i] = step.action;
      state = step.prev;
    }
    const out = [];
    let lastItem = null;
    for (let i = 0; i < total; i++) {
      const action = actions[i];
      let item = action === 'prefix' ? prefixItems[i] : (action === 'suffix' ? suffixItems[i] : null);
      if (action === 'suffix' && item && !item.side && sideHints[i]) {
        item = { name: item.name, side: sideHints[i], afterVerb: item.afterVerb };
      }
      const from = i === 0 ? 0 : entries[i - 1].end;
      const beforeText = text.slice(from, entries[i].start);
      if (!item && lastItem && !HAS_TEXT_RE.test(beforeText)) item = lastItem;
      if (item) lastItem = item;
      if (!item) continue;
      const known = knownIndex ? matchKnownItem(item.name, knownIndex) : null;
      if (known) {
        out.push({
          rawName: item.name,
          name: known.name,
          known: true,
          category: known.category,
          price: entries[i].price,
          side: item.side,
          text: fullText
        });
      } else {
        out.push({
          rawName: item.name,
          name: item.name,
          known: false,
          category: '其他',
          price: entries[i].price,
          side: item.side,
          text: fullText
        });
      }
    }
    return out;
  }

  function extractQuotesFromText(text, knownIndex) {
    const out = [];
    const lines = String(text == null ? '' : text).replace(/\r\n?/g, '\n').split('\n');
    for (let i = 0; i < lines.length; i++) {
      const quotes = extractQuotes(lines[i], knownIndex);
      for (let j = 0; j < quotes.length; j++) out.push(quotes[j]);
    }
    return out;
  }

  /* ---------- 72 小时滚动窗口状态 ---------- */

  function createState(server, now) {
    const ts = Number(now) || Date.now();
    return {
      version: 1,
      server: String(server == null ? '' : server).trim().slice(0, 40),
      startedAt: 0,
      updatedAt: ts,
      lastUploadAt: 0,
      totalSamples: 0,
      items: {},
      seen: {}
    };
  }

  function sanitizeBucket(bucket) {
    if (!bucket || typeof bucket !== 'object') return null;
    const min = Number(bucket.min);
    const max = Number(bucket.max);
    const count = Math.floor(Number(bucket.count));
    if (!Number.isFinite(min) || !Number.isFinite(max) || min < MIN_PRICE || max > MAX_PRICE) return null;
    if (!Number.isFinite(count) || count <= 0) return null;
    return { min: round2(Math.min(min, max)), max: round2(Math.max(min, max)), count: count };
  }

  function pruneState(state, now) {
    if (!state || typeof state !== 'object') return state;
    const ts = Number(now) || Date.now();
    const cutoff = ts - WINDOW_MS;
    let total = 0;
    const items = state.items && typeof state.items === 'object' ? state.items : {};
    Object.keys(items).forEach(function (key) {
      const item = items[key];
      if (!item || typeof item !== 'object') {
        delete items[key];
        return;
      }
      const buckets = item.buckets && typeof item.buckets === 'object' ? item.buckets : {};
      Object.keys(buckets).forEach(function (hourKey) {
        const hour = Number(hourKey);
        if (!Number.isFinite(hour) || hour < cutoff) {
          delete buckets[hourKey];
          return;
        }
        total += Math.floor(Number(buckets[hourKey] && buckets[hourKey].count) || 0);
      });
      const left = Object.keys(buckets);
      if (!left.length) {
        delete items[key];
        return;
      }
      item.buckets = buckets;
    });
    state.items = items;
    state.totalSamples = total;
    const seen = state.seen && typeof state.seen === 'object' ? state.seen : {};
    Object.keys(seen).forEach(function (key) {
      const at = Number(seen[key]);
      if (!Number.isFinite(at) || ts - at >= DEDUPE_MS) delete seen[key];
    });
    state.seen = seen;
    return state;
  }

  function normalizeState(raw, now) {
    const ts = Number(now) || Date.now();
    const src = raw && typeof raw === 'object' ? raw : {};
    const state = createState(src.server, ts);
    const startedAt = Number(src.startedAt);
    state.startedAt = Number.isFinite(startedAt) && startedAt > 0 ? startedAt : 0;
    const updatedAt = Number(src.updatedAt);
    state.updatedAt = Number.isFinite(updatedAt) && updatedAt > 0 ? updatedAt : ts;
    const lastUploadAt = Number(src.lastUploadAt);
    state.lastUploadAt = Number.isFinite(lastUploadAt) && lastUploadAt > 0 ? lastUploadAt : 0;
    const itemsSrc = src.items && typeof src.items === 'object' ? src.items : {};
    Object.keys(itemsSrc).forEach(function (key) {
      const item = itemsSrc[key];
      if (!item || typeof item !== 'object') return;
      const name = String(item.name == null ? key : item.name).trim().slice(0, 20);
      if (!name) return;
      const buckets = {};
      const rawBuckets = item.buckets && typeof item.buckets === 'object' ? item.buckets : {};
      Object.keys(rawBuckets).forEach(function (hourKey) {
        const hour = Number(hourKey);
        if (!Number.isFinite(hour) || hour <= 0) return;
        const cleaned = sanitizeBucket(rawBuckets[hourKey]);
        if (cleaned) buckets[String(hour)] = cleaned;
      });
      if (!Object.keys(buckets).length) return;
      const lastSeen = Number(item.lastSeen);
      state.items[key] = {
        name: name,
        known: !!item.known,
        category: String(item.category || '其他').trim().slice(0, 20) || '其他',
        buckets: buckets,
        lastSeen: Number.isFinite(lastSeen) && lastSeen > 0 ? lastSeen : ts
      };
    });
    const seenSrc = src.seen && typeof src.seen === 'object' ? src.seen : {};
    Object.keys(seenSrc).forEach(function (key) {
      const at = Number(seenSrc[key]);
      if (Number.isFinite(at) && ts - at < DEDUPE_MS) state.seen[key] = at;
    });
    pruneState(state, ts);
    return state;
  }

  function addQuotes(state, quotes, now) {
    const ts = Number(now) || Date.now();
    const result = { added: 0, duplicates: 0, touched: [] };
    if (!state || !Array.isArray(quotes) || !quotes.length) return result;
    pruneState(state, ts);
    const hourKey = String(Math.floor(ts / HOUR_MS) * HOUR_MS);
    for (let i = 0; i < quotes.length; i++) {
      const q = quotes[i];
      if (!q) continue;
      const price = round2(q.price);
      if (!(price >= MIN_PRICE) || price > MAX_PRICE) continue;
      const name = String(q.name == null ? '' : q.name).trim().slice(0, 20);
      if (!name) continue;
      const itemKey = normalizeKey(name) || name;
      // 去重键只认归一后的物品与价格：OCR 整行文本偶发多字或错字不能绕过 10 分钟去重
      const dedupeKey = itemKey + '#' + price;
      if (state.seen[dedupeKey] && ts - state.seen[dedupeKey] < DEDUPE_MS) {
        result.duplicates += 1;
        continue;
      }
      state.seen[dedupeKey] = ts;
      let item = state.items[itemKey];
      if (!item) {
        if (!q.known && Object.keys(state.items).length >= MAX_ITEMS) continue;
        item = {
          name: name,
          known: !!q.known,
          category: String(q.category || '其他').trim() || '其他',
          buckets: {},
          lastSeen: ts
        };
        state.items[itemKey] = item;
      } else {
        item.name = name;
        item.lastSeen = ts;
        if (q.known) {
          item.known = true;
          item.category = String(q.category || item.category || '其他');
        }
      }
      const bucket = item.buckets[hourKey];
      if (bucket) {
        if (price < bucket.min) bucket.min = price;
        if (price > bucket.max) bucket.max = price;
        bucket.count += 1;
      } else {
        item.buckets[hourKey] = { min: price, max: price, count: 1 };
      }
      result.added += 1;
      if (result.touched.indexOf(name) < 0) result.touched.push(name);
    }
    state.updatedAt = ts;
    pruneState(state, ts);
    return result;
  }

  function summarize(state, now) {
    const ts = Number(now) || Date.now();
    if (state) pruneState(state, ts);
    const src = state && state.items && typeof state.items === 'object' ? state.items : {};
    const items = [];
    Object.keys(src).forEach(function (key) {
      const item = src[key];
      if (!item || !item.buckets) return;
      let min = Infinity;
      let max = -Infinity;
      let count = 0;
      let lastSeen = Number(item.lastSeen) || 0;
      Object.keys(item.buckets).forEach(function (hourKey) {
        const b = item.buckets[hourKey];
        if (!b) return;
        if (b.min < min) min = b.min;
        if (b.max > max) max = b.max;
        count += b.count;
      });
      if (!(count > 0) || !Number.isFinite(min) || !Number.isFinite(max)) return;
      const known = !!item.known;
      if (!known && count < CANDIDATE_MIN_COUNT) return;
      items.push({
        name: item.name,
        known: known,
        category: known ? (item.category || '其他') : '其他',
        min: round2(min),
        max: round2(max),
        count: count,
        lastSeen: lastSeen
      });
    });
    items.sort(function (a, b) {
      if (a.known !== b.known) return a.known ? -1 : 1;
      if (b.count !== a.count) return b.count - a.count;
      return a.name.localeCompare(b.name);
    });
    const startedAt = Number(state && state.startedAt) || 0;
    const coverageMs = startedAt > 0 ? Math.max(0, ts - startedAt) : 0;
    const coverageHours = Math.round(Math.min(72, coverageMs / HOUR_MS) * 10) / 10;
    return {
      server: String((state && state.server) || '').trim().slice(0, 40),
      windowHours: 72,
      startedAt: startedAt,
      generatedAt: ts,
      coverageHours: coverageHours,
      windowFull: startedAt > 0 && coverageMs >= WINDOW_MS,
      totalSamples: Number(state && state.totalSamples) || 0,
      items: items
    };
  }

  return {
    WINDOW_MS: WINDOW_MS,
    HOUR_MS: HOUR_MS,
    DEDUPE_MS: DEDUPE_MS,
    CANDIDATE_MIN_COUNT: CANDIDATE_MIN_COUNT,
    MAX_ITEMS: MAX_ITEMS,
    MIN_PRICE: MIN_PRICE,
    MAX_PRICE: MAX_PRICE,
    toHalfWidth: toHalfWidth,
    cleanOcrLine: cleanOcrLine,
    normalizeKey: normalizeKey,
    round2: round2,
    buildKnownIndex: buildKnownIndex,
    matchKnownItem: matchKnownItem,
    extractItem: extractItem,
    extractQuotes: extractQuotes,
    extractQuotesFromText: extractQuotesFromText,
    createState: createState,
    pruneState: pruneState,
    normalizeState: normalizeState,
    addQuotes: addQuotes,
    summarize: summarize
  };
});

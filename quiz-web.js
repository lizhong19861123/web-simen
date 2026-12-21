// 答题共享屏幕识别核心：OCR 文本清洗、蓝称谓/绿角色名颜色过滤、Tesseract blocks 提取与两帧稳定状态机（浏览器与 Node 共用）
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.QuizWeb = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  const BLUE_HUE_MIN = 172;
  const BLUE_HUE_MAX = 265;
  const GREEN_HUE_MIN = 78;
  const GREEN_HUE_MAX = 168;
  const YELLOW_HUE_MIN = 28;
  const NOISE_MIN_SAT = 0.28;
  const NOISE_MIN_VALUE = 60;
  const MIN_CONTRAST = 22;
  const MAX_SAMPLES = 2400;
  const STABLE_FRAMES = 2;
  const EMPTY_FRAMES = 2;
  const SAME_DICE = 0.82;
  const KEEP_DICE = 0.55;
  const HAS_TEXT_RE = /[A-Za-z0-9\u3400-\u4dbf\u4e00-\u9fff]/;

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

  function normalizeForMatch(raw) {
    return toHalfWidth(raw).toLowerCase().replace(/[^a-z0-9\u3400-\u4dbf\u4e00-\u9fff]/g, '');
  }

  function cleanOcrLine(raw) {
    let s = String(raw == null ? '' : raw).replace(/[\u00a0\u2000-\u200b\u3000]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!s) return '';
    // Tesseract 中文单字间常夹空格：连续去掉非 ASCII 字符之间的空白
    for (let i = 0; i < 4; i++) {
      const next = s.replace(/([^\x00-\x7F])\s+(?=[^\x00-\x7F])/g, '$1');
      if (next === s) break;
      s = next;
    }
    s = s.replace(/\s+([，。；：！？、）”’》】])/g, '$1').replace(/([（“‘《【])\s+/g, '$1');
    // 统一选项前缀写法：A . xx / a、xx → A. xx
    s = s.replace(/(^|\s)([A-Ha-h])\s*[.．、:：)）]\s*/g, function (m, pre, key) {
      return pre + key.toUpperCase() + '. ';
    });
    return s.trim();
  }

  function cleanOcrText(raw) {
    const lines = String(raw == null ? '' : raw).replace(/\r\n?/g, '\n').split('\n');
    const out = [];
    for (let i = 0; i < lines.length; i++) {
      const line = cleanOcrLine(lines[i]);
      if (line && HAS_TEXT_RE.test(line)) out.push(line);
    }
    return out.join('\n');
  }

  /* ---------- 文字颜色判别（与小程序 quizColor.js 同一套阈值） ---------- */

  function pixelView(frame) {
    if (!frame) return null;
    const width = Math.floor(Number(frame.width) || 0);
    const height = Math.floor(Number(frame.height) || 0);
    if (!(width > 0) || !(height > 0)) return null;
    const src = frame.data || frame.frameBuffer;
    if (!src) return null;
    let data = null;
    if (typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView && ArrayBuffer.isView(src)) {
      data = src;
    } else {
      try {
        data = new Uint8Array(src);
      } catch (e) {
        return null;
      }
    }
    if (!data || data.length < width * height * 4) return null;
    return { data: data, width: width, height: height };
  }

  // 支持归一化 {x,y,w,h} 与小程序的 {x0,y0,x1,y1} 像素框
  function toPixelBounds(rect, width, height) {
    if (!rect) return null;
    let x0;
    let y0;
    let x1;
    let y1;
    if (rect.x0 !== undefined || rect.y0 !== undefined) {
      x0 = Number(rect.x0);
      y0 = Number(rect.y0);
      x1 = Number(rect.x1);
      y1 = Number(rect.y1);
      if (!Number.isFinite(x0) || !Number.isFinite(y0) || !Number.isFinite(x1) || !Number.isFinite(y1)) return null;
      if (x1 <= x0 || y1 <= y0) return null;
    } else {
      const x = Number(rect.x);
      const y = Number(rect.y);
      const w = Number(rect.w);
      const h = Number(rect.h);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null;
      const maxV = Math.max(Math.abs(x), Math.abs(y), Math.abs(w), Math.abs(h));
      const normalized = maxV <= 1.5;
      x0 = normalized ? x * width : x;
      y0 = normalized ? y * height : y;
      x1 = normalized ? (x + w) * width : x + w;
      y1 = normalized ? (y + h) * height : y + h;
    }
    x0 = Math.max(0, Math.min(width - 1, Math.floor(x0)));
    y0 = Math.max(0, Math.min(height - 1, Math.floor(y0)));
    x1 = Math.max(x0 + 1, Math.min(width, Math.ceil(x1)));
    y1 = Math.max(y0 + 1, Math.min(height, Math.ceil(y1)));
    return { x0: x0, y0: y0, x1: x1, y1: y1 };
  }

  function classifyRgb(r, g, b) {
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const chroma = max - min;
    if (max < NOISE_MIN_VALUE || chroma <= 0) return 'neutral';
    const sat = chroma / max;
    if (sat < NOISE_MIN_SAT) return 'neutral';
    let hue = 0;
    if (max === r) hue = ((g - b) / chroma) * 60;
    else if (max === g) hue = ((b - r) / chroma + 2) * 60;
    else hue = ((r - g) / chroma + 4) * 60;
    if (hue < 0) hue += 360;
    if (hue >= BLUE_HUE_MIN && hue <= BLUE_HUE_MAX) return 'blue';
    if (hue >= GREEN_HUE_MIN && hue <= GREEN_HUE_MAX) return 'green';
    if (hue >= YELLOW_HUE_MIN && hue < GREEN_HUE_MIN) return 'yellow';
    return 'other';
  }

  function isNoiseColor(kind) {
    return kind === 'blue' || kind === 'green';
  }

  // 取线框内与主背景色差异最大的前景像素平均色，判定该行文字颜色；拿不准时返回 neutral 保留文本
  function classifyRegion(frame, rect) {
    const view = pixelView(frame);
    if (!view || !rect) return 'neutral';
    const bounds = toPixelBounds(rect, view.width, view.height);
    if (!bounds) return 'neutral';
    const bw = bounds.x1 - bounds.x0;
    const bh = bounds.y1 - bounds.y0;
    const total = bw * bh;
    if (total < 4) return 'neutral';
    const step = total > MAX_SAMPLES ? Math.max(1, Math.floor(Math.sqrt(total / MAX_SAMPLES))) : 1;
    const cols = Math.ceil(bw / step);
    const rows = Math.ceil(bh / step);
    const cap = cols * rows;
    const rs = new Uint8Array(cap);
    const gs = new Uint8Array(cap);
    const bs = new Uint8Array(cap);
    const bins = new Uint16Array(4096);
    let count = 0;
    const data = view.data;
    const rowBytes = view.width * 4;
    for (let y = bounds.y0; y < bounds.y1; y += step) {
      const row = y * rowBytes;
      for (let x = bounds.x0; x < bounds.x1; x += step) {
        const i = row + x * 4;
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        if (count >= cap) break;
        rs[count] = r;
        gs[count] = g;
        bs[count] = b;
        bins[((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4)] += 1;
        count += 1;
      }
    }
    if (count < 4) return 'neutral';
    let maxBin = 0;
    let bestCount = -1;
    for (let k = 0; k < 4096; k++) {
      if (bins[k] > bestCount) {
        bestCount = bins[k];
        maxBin = k;
      }
    }
    if (bestCount <= 0) return 'neutral';
    let bgR = 0;
    let bgG = 0;
    let bgB = 0;
    let bgCount = 0;
    for (let i = 0; i < count; i++) {
      const r = rs[i];
      const g = gs[i];
      const b = bs[i];
      if ((((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4)) !== maxBin) continue;
      bgR += r;
      bgG += g;
      bgB += b;
      bgCount += 1;
    }
    if (!bgCount) return 'neutral';
    bgR /= bgCount;
    bgG /= bgCount;
    bgB /= bgCount;
    const dists = new Float32Array(count);
    let maxDist = 0;
    for (let i = 0; i < count; i++) {
      const dr = rs[i] - bgR;
      const dg = gs[i] - bgG;
      const db = bs[i] - bgB;
      const d = Math.sqrt(dr * dr + dg * dg + db * db);
      dists[i] = d;
      if (d > maxDist) maxDist = d;
    }
    if (maxDist < MIN_CONTRAST) return 'neutral';
    const threshold = Math.max(MIN_CONTRAST, maxDist * 0.5);
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    let sumW = 0;
    let fgCount = 0;
    for (let i = 0; i < count; i++) {
      const d = dists[i];
      if (d < threshold) continue;
      sumR += rs[i] * d;
      sumG += gs[i] * d;
      sumB += bs[i] * d;
      sumW += d;
      fgCount += 1;
    }
    if (fgCount < 3 || sumW <= 0) return 'neutral';
    return classifyRgb(sumR / sumW, sumG / sumW, sumB / sumW);
  }

  /* ---------- Tesseract 识别结果提取 ---------- */

  function toBbox(raw) {
    if (!raw) return null;
    const x0 = Number(raw.x0);
    const y0 = Number(raw.y0);
    const x1 = Number(raw.x1);
    const y1 = Number(raw.y1);
    if (!Number.isFinite(x0) || !Number.isFinite(y0) || !Number.isFinite(x1) || !Number.isFinite(y1)) return null;
    if (x1 <= x0 || y1 <= y0) return null;
    return { x0: x0, y0: y0, x1: x1, y1: y1 };
  }

  // 从 Tesseract recognize 结果提取清洗后的文本；有 blocks 时按行框采样颜色丢弃蓝称谓/绿角色名行
  function extractText(result, imageData, options) {
    const opts = options || {};
    const filterColors = opts.filterColors !== false;
    const raw = result || {};
    const blocks = Array.isArray(raw.blocks) ? raw.blocks : [];
    const lines = [];
    let skippedNoise = 0;
    let sawLine = false;
    if (blocks.length) {
      for (let bi = 0; bi < blocks.length; bi++) {
        const block = blocks[bi];
        const paras = block && Array.isArray(block.paragraphs) ? block.paragraphs : [];
        for (let pi = 0; pi < paras.length; pi++) {
          const para = paras[pi];
          const plines = para && Array.isArray(para.lines) ? para.lines : [];
          for (let li = 0; li < plines.length; li++) {
            const line = plines[li];
            if (!line) continue;
            sawLine = true;
            const text = cleanOcrLine(line.text);
            if (!text || !HAS_TEXT_RE.test(text)) continue;
            const bbox = toBbox(line.bbox);
            let color = 'unknown';
            if (bbox && imageData) {
              try {
                color = classifyRegion(imageData, bbox);
              } catch (e) {
                color = 'neutral';
              }
            }
            if (filterColors && isNoiseColor(color)) {
              skippedNoise += 1;
              continue;
            }
            lines.push({
              text: text,
              bbox: bbox,
              confidence: Number(line.confidence) || 0,
              color: color,
              order: lines.length
            });
          }
        }
      }
    }
    if (sawLine) {
      lines.sort(function (a, b) {
        if (a.bbox && b.bbox) {
          const ay = (a.bbox.y0 + a.bbox.y1) / 2;
          const by = (b.bbox.y0 + b.bbox.y1) / 2;
          if (Math.abs(ay - by) > 1) return ay - by;
          return a.bbox.x0 - b.bbox.x0;
        }
        return a.order - b.order;
      });
      lines.forEach(function (item) { delete item.order; });
      return {
        text: lines.map(function (item) { return item.text; }).join('\n'),
        lines: lines,
        skippedNoise: skippedNoise,
        source: 'blocks'
      };
    }
    const fallback = cleanOcrText(raw.text);
    return {
      text: fallback,
      lines: fallback ? fallback.split('\n').map(function (t) { return { text: t, bbox: null, confidence: 0, color: 'unknown' }; }) : [],
      skippedNoise: 0,
      source: 'text'
    };
  }

  /* ---------- 文本相似度与稳定状态机 ---------- */

  function bigrams(norm) {
    if (norm.length <= 1) return norm ? [norm] : [];
    const list = [];
    for (let i = 0; i < norm.length - 1; i++) list.push(norm.slice(i, i + 2));
    return list;
  }

  function textSimilarity(a, b) {
    const na = normalizeForMatch(a);
    const nb = normalizeForMatch(b);
    if (!na || !nb) return na === nb ? 1 : 0;
    if (na === nb) return 1;
    const ga = bigrams(na);
    const gb = bigrams(nb);
    const counts = Object.create(null);
    for (let i = 0; i < ga.length; i++) counts[ga[i]] = (counts[ga[i]] || 0) + 1;
    let overlap = 0;
    for (let i = 0; i < gb.length; i++) {
      const g = gb[i];
      if (counts[g]) {
        overlap += 1;
        counts[g] -= 1;
      }
    }
    return (2 * overlap) / (ga.length + gb.length);
  }

  function defaultKeyOf(match) {
    if (!match) return '';
    if (match.question) {
      const q = match.question;
      if (q.id) return String(q.id);
      return String(q.category || '') + '|' + String(q.question || '');
    }
    if (match.id !== undefined && match.id !== null && match.id !== '') return String(match.id);
    if (match.answerSummary) return String(match.answerSummary);
    return '';
  }

  function defaultBuildView(match) {
    if (!match) return null;
    return match.view || match;
  }

  // 两帧稳定：相似文本且同一命中结果连续出现 stableFrames 次才接受；未命中同理才切到未匹配
  function createTracker(searchFn, options) {
    const opts = options || {};
    const stableFrames = Math.max(1, Number(opts.stableFrames) || STABLE_FRAMES);
    const emptyFrames = Math.max(1, Number(opts.emptyFrames) || EMPTY_FRAMES);
    const sameDice = typeof opts.sameDice === 'number' ? opts.sameDice : SAME_DICE;
    const keepDice = typeof opts.keepDice === 'number' ? opts.keepDice : KEEP_DICE;
    const buildView = typeof opts.buildView === 'function' ? opts.buildView : defaultBuildView;
    const keyOf = typeof opts.keyOf === 'function' ? opts.keyOf : defaultKeyOf;
    const search = typeof searchFn === 'function' ? searchFn : function () { return null; };

    let accepted = null;
    let pending = null;
    let emptyCount = 0;
    let lastEmptyReported = false;

    function safeMatch(text) {
      let match = null;
      try {
        match = search(text);
      } catch (e) {
        match = null;
      }
      const hit = !!(match && match.hit);
      return { hit: hit, match: match, key: hit ? keyOf(match) : '', outcomeKey: hit ? 'hit:' + keyOf(match) : 'miss' };
    }

    function makeCandidate(text, sig) {
      const res = safeMatch(text);
      return {
        sig: sig,
        text: text,
        count: 1,
        hit: res.hit,
        key: res.key,
        outcomeKey: res.outcomeKey,
        match: res.match,
        view: res.hit ? buildView(res.match) : null
      };
    }

    function reset() {
      accepted = null;
      pending = null;
      emptyCount = 0;
      lastEmptyReported = false;
    }

    function feed(rawText) {
      const text = cleanOcrText(rawText);
      const sig = normalizeForMatch(text);
      if (!sig) {
        pending = null;
        emptyCount += 1;
        if (accepted) {
          if (emptyCount >= emptyFrames) {
            accepted = null;
            lastEmptyReported = true;
            return { status: 'empty', changed: true, view: null, text: '', hadView: true };
          }
          return { status: 'keep', changed: false, view: accepted.view, holdingEmpty: true, text: '' };
        }
        if (emptyCount >= emptyFrames) {
          const changed = !lastEmptyReported;
          lastEmptyReported = true;
          return { status: 'empty', changed: changed, view: null, text: '' };
        }
        return { status: 'pending', changed: false, view: null, text: '', pendingEmpty: true };
      }
      emptyCount = 0;
      lastEmptyReported = false;

      if (accepted && textSimilarity(accepted.sig, sig) >= sameDice) {
        pending = null;
        accepted.sig = sig;
        accepted.text = text;
        return { status: 'keep', changed: false, view: accepted.view, text: text, key: accepted.key };
      }

      if (!pending) {
        pending = makeCandidate(text, sig);
      } else if (textSimilarity(pending.sig, sig) >= sameDice) {
        const res = safeMatch(text);
        pending.text = text;
        if (res.outcomeKey === pending.outcomeKey) {
          pending.count += 1;
          pending.match = res.match;
          pending.hit = res.hit;
          pending.view = res.hit ? buildView(res.match) : null;
        } else {
          pending = makeCandidate(text, sig);
        }
      } else if (accepted && textSimilarity(accepted.sig, sig) >= sameDice) {
        pending = null;
        accepted.sig = sig;
        accepted.text = text;
        return { status: 'keep', changed: false, view: accepted.view, text: text, key: accepted.key };
      } else {
        pending = makeCandidate(text, sig);
      }

      if (pending.count >= stableFrames) {
        const done = pending;
        pending = null;
        if (done.hit) {
          const view = done.view || buildView(done.match);
          const prev = accepted;
          accepted = { text: done.text, sig: done.sig, view: view, key: done.key, match: done.match };
          const sameKey = !!(prev && prev.key === done.key);
          return { status: 'match', changed: !sameKey, view: view, text: done.text, key: done.key, match: done.match };
        }
        const hadView = !!accepted;
        accepted = null;
        return { status: 'miss', changed: true, view: null, text: done.text, hadView: hadView };
      }

      if (accepted) {
        const simToAccepted = textSimilarity(accepted.sig, sig);
        if (simToAccepted >= keepDice) {
          return { status: 'keep', changed: false, view: accepted.view, text: text, pendingText: pending.text, key: accepted.key };
        }
        return { status: 'pending', changed: true, view: null, text: text, candidateText: pending.text, similarToAccepted: simToAccepted };
      }
      return { status: 'pending', changed: false, view: null, text: text };
    }

    function getAccepted() {
      return accepted ? { text: accepted.text, key: accepted.key, view: accepted.view } : null;
    }

    function getPending() {
      return pending ? { text: pending.text, count: pending.count, hit: pending.hit, key: pending.key } : null;
    }

    return {
      feed: feed,
      reset: reset,
      getAccepted: getAccepted,
      getPending: getPending,
      config: { stableFrames: stableFrames, emptyFrames: emptyFrames, sameDice: sameDice, keepDice: keepDice }
    };
  }

  return {
    BLUE_HUE_MIN: BLUE_HUE_MIN,
    BLUE_HUE_MAX: BLUE_HUE_MAX,
    GREEN_HUE_MIN: GREEN_HUE_MIN,
    GREEN_HUE_MAX: GREEN_HUE_MAX,
    YELLOW_HUE_MIN: YELLOW_HUE_MIN,
    STABLE_FRAMES: STABLE_FRAMES,
    EMPTY_FRAMES: EMPTY_FRAMES,
    SAME_DICE: SAME_DICE,
    KEEP_DICE: KEEP_DICE,
    toHalfWidth: toHalfWidth,
    normalizeForMatch: normalizeForMatch,
    cleanOcrLine: cleanOcrLine,
    cleanOcrText: cleanOcrText,
    classifyRgb: classifyRgb,
    isNoiseColor: isNoiseColor,
    classifyRegion: classifyRegion,
    extractText: extractText,
    textSimilarity: textSimilarity,
    createTracker: createTracker
  };
});

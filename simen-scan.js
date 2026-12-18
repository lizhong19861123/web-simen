// 四门自动识别：在取景帧中定位 4×4 牌面（金色卡背与米色翻面连通块拟合格点）、判断翻开格并生成覆盖与裁切几何（浏览器与 Node 共用）
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.SimenScan = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  const STABLE_FRAMES = 2;
  const SCAN_INTERVAL_MS = 100;
  const MIN_BLOBS = 8;
  const OPEN_REL_WARM = 0.30;
  const OPEN_MIN_STD_RW = 0.22;
  const CROP_SIDE_RATIO = 0.62;
  const SAMPLE_WARM_RW = 0.35;
  const SAMPLE_WARM_LUM = 60;
  const SAMPLE_CREAM_RW_MIN = 0.10;
  const SAMPLE_CREAM_RW_MAX = 0.36;
  const SAMPLE_CREAM_S = 60;

  function relWarmOf(r, g, b) {
    const s = (r + g) / 2;
    return (s - b) / (s + 1);
  }

  // 取掩码连通块（4 邻域），保留采样点数 ≥12 的块并返回包围盒中心
  function compsOf(mask, cols, rows, step) {
    const seen = new Uint8Array(cols * rows);
    const out = [];
    const stack = [];
    for (let gy = 0; gy < rows; gy++) {
      for (let gx = 0; gx < cols; gx++) {
        const start = gy * cols + gx;
        if (!mask[start] || seen[start]) continue;
        const pts = [];
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        stack.length = 0;
        stack.push(start);
        seen[start] = 1;
        while (stack.length) {
          const q = stack.pop();
          const qy = Math.floor(q / cols);
          const qx = q - qy * cols;
          const px = qx * step;
          const py = qy * step;
          pts.push(px, py);
          if (px < minX) minX = px;
          if (px > maxX) maxX = px;
          if (py < minY) minY = py;
          if (py > maxY) maxY = py;
          if (qx > 0) {
            const n = q - 1;
            if (mask[n] && !seen[n]) { seen[n] = 1; stack.push(n); }
          }
          if (qx < cols - 1) {
            const n = q + 1;
            if (mask[n] && !seen[n]) { seen[n] = 1; stack.push(n); }
          }
          if (qy > 0) {
            const n = q - cols;
            if (mask[n] && !seen[n]) { seen[n] = 1; stack.push(n); }
          }
          if (qy < rows - 1) {
            const n = q + cols;
            if (mask[n] && !seen[n]) { seen[n] = 1; stack.push(n); }
          }
        }
        const n = pts.length / 2;
        if (n >= 12) out.push({ pts: pts, n: n, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 });
      }
    }
    return out;
  }

  // 把旋转后的坐标值按间距聚成 4 条等距行/列，不满足 4 条或间距不均匀时返回 null
  function fitLevels(values, span) {
    const arr = values.slice().sort(function (a, b) { return a - b; });
    const thr = Math.max(8, span * 0.14);
    const groups = [];
    let cur = null;
    for (let i = 0; i < arr.length; i++) {
      const v = arr[i];
      if (!cur || v - cur.last > thr) {
        cur = { sum: v, count: 1, last: v };
        groups.push(cur);
      } else {
        cur.sum += v;
        cur.count += 1;
        cur.last = v;
      }
    }
    let levels = groups.map(function (g) { return { center: g.sum / g.count, count: g.count }; });
    if (levels.length > 4) {
      levels = levels.sort(function (a, b) { return b.count - a.count; }).slice(0, 4);
    }
    if (levels.length < 4) return null;
    levels.sort(function (a, b) { return a.center - b.center; });
    const diffs = [];
    for (let i = 1; i < 4; i++) diffs.push(levels[i].center - levels[i - 1].center);
    const meanD = (diffs[0] + diffs[1] + diffs[2]) / 3;
    if (!(meanD >= 16)) return null;
    for (let i = 0; i < diffs.length; i++) {
      if (Math.abs(diffs[i] - meanD) / meanD > 0.34) return null;
    }
    return { centers: levels.map(function (l) { return l.center; }), pitch: meanD };
  }

  function medianOf(list) {
    const sorted = list.slice().sort(function (a, b) { return a - b; });
    return sorted[Math.floor(sorted.length / 2)];
  }

  // 分析一帧 RGBA：返回牌面角度、4×4 格心、每格是否翻开与裁切框；牌面不完整或无法定位时返回 null
  function analyzeFrame(frame) {
    if (!frame || !(frame.width > 0) || !(frame.height > 0)) return null;
    const W = frame.width;
    const H = frame.height;
    let P = frame.data;
    if (!P && frame.frameBuffer) {
      P = frame.frameBuffer instanceof Uint8ClampedArray ? frame.frameBuffer : new Uint8ClampedArray(frame.frameBuffer);
    }
    if (!P || P.length < W * H * 4) return null;
    const step = Math.max(2, Math.round(Math.min(W, H) / 150));
    const cols = Math.ceil(W / step);
    const rows = Math.ceil(H / step);
    const warm = new Uint8Array(cols * rows);
    const cream = new Uint8Array(cols * rows);
    for (let gy = 0; gy < rows; gy++) {
      const y = gy * step;
      const rowBase = gy * cols;
      for (let gx = 0; gx < cols; gx++) {
        const i = (y * W + gx * step) * 4;
        const r = P[i];
        const g = P[i + 1];
        const b = P[i + 2];
        const s = (r + g) / 2;
        const rw = (s - b) / (s + 1);
        const lum = (r + g + b) / 3;
        if (rw > SAMPLE_WARM_RW && lum > SAMPLE_WARM_LUM) warm[rowBase + gx] = 1;
        else if (rw > SAMPLE_CREAM_RW_MIN && rw < SAMPLE_CREAM_RW_MAX && s > SAMPLE_CREAM_S) cream[rowBase + gx] = 1;
      }
    }
    const warmComps = compsOf(warm, cols, rows, step);
    const creamComps = compsOf(cream, cols, rows, step);
    const allComps = warmComps.concat(creamComps);
    if (allComps.length < MIN_BLOBS) return null;
    // 卡背与翻面都可能有少量零碎色块，先按最大块比例剔除碎片再估算卡面尺寸
    let maxComp = 0;
    for (let i = 0; i < allComps.length; i++) if (allComps[i].n > maxComp) maxComp = allComps[i].n;
    const areaAreas = [];
    for (let i = 0; i < allComps.length; i++) {
      if (allComps[i].n >= maxComp * 0.25) areaAreas.push(allComps[i].n);
    }
    areaAreas.sort(function (a, b) { return a - b; });
    const topHalf = areaAreas.slice(Math.floor(areaAreas.length / 2));
    const cardArea = topHalf[Math.floor(topHalf.length / 2)];
    if (!(cardArea >= 12)) return null;
    const warmCards = warmComps.filter(function (c) { return c.n >= cardArea * 0.35 && c.n <= cardArea * 2.6; });
    const creamCards = creamComps.filter(function (c) { return c.n >= cardArea * 0.30 && c.n <= cardArea * 2.6; });
    // 卡背与翻面可能各出候选块：按中心距去重，保留面积大的
    const rawBlobs = warmCards.concat(creamCards).sort(function (a, b) { return b.n - a.n; });
    const minDist = step * Math.sqrt(cardArea / 0.88) * 0.35;
    const blobs = [];
    for (let i = 0; i < rawBlobs.length; i++) {
      const b = rawBlobs[i];
      let dup = false;
      for (let j = 0; j < blobs.length; j++) {
        const dx = b.cx - blobs[j].cx;
        const dy = b.cy - blobs[j].cy;
        if (Math.sqrt(dx * dx + dy * dy) < minDist) { dup = true; break; }
      }
      if (!dup) blobs.push(b);
    }
    if (blobs.length < MIN_BLOBS) return null;

    function evaluate(deg) {
      const theta = (deg * Math.PI) / 180;
      const ct = Math.cos(theta);
      const st = Math.sin(theta);
      const as = [];
      const bs = [];
      let aMin = Infinity;
      let aMax = -Infinity;
      let bMin = Infinity;
      let bMax = -Infinity;
      for (let i = 0; i < blobs.length; i++) {
        const a = blobs[i].cx * ct + blobs[i].cy * st;
        const v = -blobs[i].cx * st + blobs[i].cy * ct;
        as.push(a);
        bs.push(v);
        if (a < aMin) aMin = a;
        if (a > aMax) aMax = a;
        if (v < bMin) bMin = v;
        if (v > bMax) bMax = v;
      }
      const ra = aMax - aMin;
      const rb = bMax - bMin;
      const tolA = Math.max(3, ra * 0.055);
      const tolB = Math.max(3, rb * 0.055);
      let score = 0;
      for (let i = 0; i < blobs.length; i++) {
        for (let j = i + 1; j < blobs.length; j++) {
          const da = Math.abs(as[i] - as[j]);
          const db = Math.abs(bs[i] - bs[j]);
          if (da <= tolA) score += 1 + (1 - da / tolA) * 0.4;
          if (db <= tolB) score += 1 + (1 - db / tolB) * 0.4;
        }
      }
      const colLv = fitLevels(as, ra);
      const rowLv = fitLevels(bs, rb);
      return { deg: deg, theta: theta, ct: ct, st: st, as: as, bs: bs, score: score, colLv: colLv, rowLv: rowLv };
    }

    let bestValid = null;
    for (let deg = -40; deg <= 40; deg += 2) {
      const e = evaluate(deg);
      if (e.colLv && e.rowLv && (!bestValid || e.score > bestValid.score)) bestValid = e;
    }
    if (!bestValid) return null;
    const coarse = bestValid.deg;
    for (let deg = coarse - 2; deg <= coarse + 2; deg += 0.5) {
      const e = evaluate(deg);
      if (e.colLv && e.rowLv && e.score > bestValid.score + 0.01) bestValid = e;
    }
    if (!bestValid.colLv || !bestValid.rowLv) return null;
    const grid = bestValid;
    const ct = grid.ct;
    const st = grid.st;
    const uCenters = grid.colLv.centers;
    const vCenters = grid.rowLv.centers;
    const pitchU = grid.colLv.pitch;
    const pitchV = grid.rowLv.pitch;

    // 卡面尺寸：卡背连通块旋转后的包围盒中位数（卡背不足 3 块时退回全部候选块）
    const sizeSrc = warmCards.length >= 3 ? warmCards : blobs;
    const widths = [];
    const heights = [];
    for (let i = 0; i < sizeSrc.length; i++) {
      const pts = sizeSrc[i].pts;
      let minA = Infinity;
      let maxA = -Infinity;
      let minB = Infinity;
      let maxB = -Infinity;
      for (let k = 0; k < pts.length; k += 2) {
        const a = pts[k] * ct + pts[k + 1] * st;
        const b = -pts[k] * st + pts[k + 1] * ct;
        if (a < minA) minA = a;
        if (a > maxA) maxA = a;
        if (b < minB) minB = b;
        if (b > maxB) maxB = b;
      }
      widths.push(maxA - minA + step);
      heights.push(maxB - minB + step);
    }
    const cardW = medianOf(widths);
    const cardH = medianOf(heights);
    if (!(cardW >= 16) || !(cardH >= 16)) return null;

    const marginX = ((cardW * Math.abs(ct) + cardH * Math.abs(st)) / 2) * 0.85;
    const marginY = ((cardW * Math.abs(st) + cardH * Math.abs(ct)) / 2) * 0.85;
    const cells = [];
    const lums = [];
    const iw = cardW * 0.5;
    const ih = cardH * 0.5;
    for (let r = 0; r < 4; r++) {
      for (let col = 0; col < 4; col++) {
        const u = uCenters[col];
        const v = vCenters[r];
        const cx = u * ct - v * st;
        const cy = u * st + v * ct;
        if (cx < marginX || cx > W - marginX || cy < marginY || cy > H - marginY) return null;
        let n = 0;
        let sr = 0;
        let sg = 0;
        let sb = 0;
        let rwSum = 0;
        let rwSqSum = 0;
        const x0 = Math.round(cx - iw / 2);
        const x1 = Math.round(cx + iw / 2);
        const y0 = Math.round(cy - ih / 2);
        const y1 = Math.round(cy + ih / 2);
        for (let yy = y0; yy <= y1; yy += 2) {
          if (yy < 0 || yy >= H) continue;
          for (let xx = x0; xx <= x1; xx += 2) {
            if (xx < 0 || xx >= W) continue;
            const i = (yy * W + xx) * 4;
            const pr = P[i];
            const pg = P[i + 1];
            const pb = P[i + 2];
            sr += pr;
            sg += pg;
            sb += pb;
            const prw = relWarmOf(pr, pg, pb);
            rwSum += prw;
            rwSqSum += prw * prw;
            n += 1;
          }
        }
        if (!n) return null;
        const rm = sr / n;
        const gm = sg / n;
        const bm = sb / n;
        const rw = relWarmOf(rm, gm, bm);
        const rwMean = rwSum / n;
        const stdWarm = Math.sqrt(Math.max(0, rwSqSum / n - rwMean * rwMean));
        const lum = (rm + gm + bm) / 3;
        const idx = r * 4 + col;
        const cropW = cardW * CROP_SIDE_RATIO;
        const cropH = cardH * CROP_SIDE_RATIO;
        cells.push({
          index: idx,
          row: r,
          col: col,
          cx: cx,
          cy: cy,
          relWarm: rw,
          stdWarm: stdWarm,
          lum: lum,
          open: false,
          box: {
            x: (cx - cropW / 2) / W,
            y: (cy - cropH / 2) / H,
            w: cropW / W,
            h: cropH / H
          }
        });
        lums.push(lum);
      }
    }
    const sortedLums = lums.slice().sort(function (a, b) { return a - b; });
    const medLum = (sortedLums[7] + sortedLums[8]) / 2;
    for (let i = 0; i < cells.length; i++) {
      const cell = cells[i];
      // 翻开图案内部颜色差异远大于被反光洗白的金色卡背，用冷暖分量的离散度挡住暗牌误判
      const lessWarm = cell.relWarm < OPEN_REL_WARM && cell.stdWarm >= OPEN_MIN_STD_RW;
      cell.open = lessWarm && cell.lum >= medLum * 0.85 && cell.lum > 50;
    }
    return {
      angleDeg: grid.deg,
      theta: grid.theta,
      cos: ct,
      sin: st,
      frameW: W,
      frameH: H,
      cardW: cardW,
      cardH: cardH,
      pitchU: pitchU,
      pitchV: pitchV,
      uCenters: uCenters,
      vCenters: vCenters,
      cells: cells
    };
  }

  // 覆盖层格子的内联样式：按格心百分比定位并随牌面倾角旋转
  function overlayStyle(cell, scan) {
    function pct(v) { return (Math.round(v * 10) / 10) + '%'; }
    const left = pct((cell.cx / scan.frameW) * 100);
    const top = pct((cell.cy / scan.frameH) * 100);
    const width = pct((scan.cardW / scan.frameW) * 100);
    const height = pct((scan.cardH / scan.frameH) * 100);
    const deg = Math.round(scan.angleDeg * 10) / 10;
    return 'left:' + left + ';top:' + top + ';width:' + width + ';height:' + height +
      ';transform:translate(-50%,-50%) rotate(' + deg + 'deg);';
  }

  // 取景画布像素坐标 → 16 格编号（行优先 0 起）；落在牌面外返回 -1
  function pointToCell(scan, x, y) {
    if (!scan || !(x >= 0) || !(y >= 0) || x > scan.frameW || y > scan.frameH) return -1;
    const u = x * scan.cos + y * scan.sin;
    const v = -x * scan.sin + y * scan.cos;
    function nearest(centers, val, pitch) {
      if (!(pitch > 0)) return -1;
      let best = -1;
      let bestD = Infinity;
      for (let i = 0; i < centers.length; i++) {
        const d = Math.abs(val - centers[i]);
        if (d < bestD) { bestD = d; best = i; }
      }
      return bestD <= pitch * 0.52 ? best : -1;
    }
    const col = nearest(scan.uCenters, u, scan.pitchU);
    const row = nearest(scan.vCenters, v, scan.pitchV);
    if (col < 0 || row < 0) return -1;
    return row * 4 + col;
  }

  return {
    STABLE_FRAMES: STABLE_FRAMES,
    SCAN_INTERVAL_MS: SCAN_INTERVAL_MS,
    OPEN_REL_WARM: OPEN_REL_WARM,
    relWarmOf: relWarmOf,
    analyzeFrame: analyzeFrame,
    overlayStyle: overlayStyle,
    pointToCell: pointToCell
  };
});

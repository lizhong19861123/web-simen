// 四门电脑版页面逻辑：浏览器共享屏幕取帧，复用 SimenScan 自动定位 4×4 牌面、记录翻开格并生成 16 格明图
(function () {
  'use strict';

  const SCAN = window.SimenScan;
  const GRID_COUNT = 16;
  const ANALYSIS_MAX_SIDE = 1200;
  const VIEW_MAX_SIDE = 1280;
  const CROP_RATIO = 0.62;
  const CROP_INSET = 0.05;
  const THUMB_MAX_SIDE = 120;
  const MISS_RESET = 3;
  const SCAN_INTERVAL = (SCAN && SCAN.SCAN_INTERVAL_MS) || 100;
  const AUTO_HOLD_MS = 1200;
  const NO_BOARD_HINT = '未定位到 4×4 牌面：请让整个牌面完整进入共享画面；若画面中还有其他金色或米色界面，点「框选牌面区域」只框住 4×4 牌面。';
  const BASE_HINT = '已定位 4×4 牌面：翻开格子后稍等约 0.2 秒自动记录；自动漏记时可点画面中的格子手动覆盖。';

  let els = {};
  let supported = true;
  let stream = null;
  let videoTrack = null;
  let streaming = false;
  let roi = { x: 0, y: 0, w: 1, h: 1 };
  let roiMode = false;
  let roiDrag = null;
  let suppressClick = false;
  let lastScan = null;
  let scanMisses = 0;
  let streaks = {};
  let slots = [];
  let timer = null;
  let toastTimer = null;
  let hintText = '';
  let hintTone = '';
  let hintHoldUntil = 0;
  let compactMode = false;

  const analysisCanvas = document.createElement('canvas');
  const analysisCtx = analysisCanvas.getContext('2d', { willReadFrequently: true });
  const thumbCanvas = document.createElement('canvas');
  const thumbCtx = thumbCanvas.getContext('2d');
  let viewCtx = null;

  function createSlots() {
    const list = [];
    for (let i = 0; i < GRID_COUNT; i++) {
      list.push({ index: i, label: String(i + 1), thumb: '' });
    }
    return list;
  }

  function recordedCount() {
    let count = 0;
    for (let i = 0; i < slots.length; i++) if (slots[i].thumb) count += 1;
    return count;
  }

  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  function isFullRoi() {
    return Math.abs(roi.x) < 0.001 && Math.abs(roi.y) < 0.001 && roi.w > 0.999 && roi.h > 0.999;
  }

  function resetStreaks() {
    streaks = {};
    scanMisses = 0;
  }

  function toast(message) {
    if (!els.toast) return;
    els.toast.textContent = message;
    els.toast.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      els.toast.hidden = true;
      toastTimer = null;
    }, 2200);
  }

  function showError(message) {
    if (!els.errorBox) return;
    els.errorBox.textContent = message;
    els.errorBox.hidden = false;
  }

  function clearError() {
    if (!els.errorBox) return;
    els.errorBox.textContent = '';
    els.errorBox.hidden = true;
  }

  function showHint(text, tone, holdMs) {
    hintText = text;
    hintTone = tone || '';
    hintHoldUntil = holdMs ? Date.now() + holdMs : 0;
    if (els.scanHint) {
      els.scanHint.textContent = text;
      els.scanHint.className = 'ws-hint' + (hintTone ? ' is-' + hintTone : '');
    }
    if (els.compactHint) {
      els.compactHint.textContent = text;
      els.compactHint.className = 'ws-hint' + (hintTone ? ' is-' + hintTone : '');
      els.compactHint.hidden = !text;
    }
  }

  function showHintIfFree(text, tone) {
    if (Date.now() < hintHoldUntil) return;
    if (hintText === text && hintTone === (tone || '')) return;
    showHint(text, tone);
  }

  function updateControls() {
    if (!els.startBtn) return;
    els.startBtn.disabled = streaming || !supported;
    els.stopBtn.disabled = !streaming;
    els.roiBtn.disabled = !streaming;
    els.roiResetBtn.disabled = !streaming || isFullRoi() || roiMode;
    els.roiBtn.classList.toggle('is-active', roiMode);
    els.roiBtn.textContent = roiMode ? '拖拽框选牌面区域…' : '框选牌面区域';
    els.streamState.textContent = streaming ? '共享中' : '未开始';
    els.streamState.className = 'ws-badge' + (streaming ? ' is-live' : '');
    els.stagePlaceholder.hidden = streaming;
    els.viewCanvas.hidden = !streaming;
    els.viewCanvas.classList.toggle('is-roi-mode', roiMode);
    els.roiInfo.textContent = '当前分析区域：' + (isFullRoi()
      ? '整帧'
      : Math.round(roi.w * 100) + '% × ' + Math.round(roi.h * 100) + '%（已框选）');
    if (els.compactStopBtn) els.compactStopBtn.disabled = !streaming;
    if (els.compactState) {
      els.compactState.textContent = streaming ? '共享中 · 自动记录继续运行' : '未开始共享';
      els.compactState.className = 'ws-compact-state' + (streaming ? ' is-live' : '');
    }
  }

  function renderGrid() {
    const count = recordedCount();
    els.progressBadge.textContent = count + ' / ' + GRID_COUNT;
    els.progressBadge.className = 'ws-badge' + (count === GRID_COUNT ? ' is-ok' : '');
    if (els.compactProgress) {
      els.compactProgress.textContent = count + ' / ' + GRID_COUNT;
      els.compactProgress.className = 'ws-badge' + (count === GRID_COUNT ? ' is-ok' : '');
    }
    els.completeBanner.hidden = count !== GRID_COUNT;
    els.completeBanner.textContent = count === GRID_COUNT
      ? '16 格明图已生成：位置与原暗格一一对应，第 1 格即原第 1 格，以此类推，找到相同图案即可配对。'
      : '';
    els.revealGrid.textContent = '';
    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i];
      const cell = document.createElement('div');
      cell.className = 'ws-cell' + (slot.thumb ? ' is-filled' : '');
      if (slot.thumb) {
        const img = document.createElement('img');
        img.src = slot.thumb;
        img.alt = '第 ' + slot.label + ' 格图案';
        cell.appendChild(img);
      } else {
        const empty = document.createElement('div');
        empty.className = 'ws-cell-empty';
        empty.textContent = '?';
        cell.appendChild(empty);
      }
      const num = document.createElement('span');
      num.className = 'ws-cell-num';
      num.textContent = slot.label;
      cell.appendChild(num);
      els.revealGrid.appendChild(cell);
    }
  }

  function setupViewSize() {
    const vw = els.sourceVideo.videoWidth || 1280;
    const vh = els.sourceVideo.videoHeight || 720;
    const scale = Math.min(1, VIEW_MAX_SIDE / Math.max(vw, vh));
    const w = Math.max(2, Math.round(vw * scale));
    const h = Math.max(2, Math.round(vh * scale));
    if (els.viewCanvas.width !== w) els.viewCanvas.width = w;
    if (els.viewCanvas.height !== h) els.viewCanvas.height = h;
  }

  function grabAnalysisFrame() {
    const vw = els.sourceVideo.videoWidth;
    const vh = els.sourceVideo.videoHeight;
    if (!vw || !vh) return null;
    const sx = roi.x * vw;
    const sy = roi.y * vh;
    const sw = roi.w * vw;
    const sh = roi.h * vh;
    if (!(sw >= 8) || !(sh >= 8)) return null;
    const scale = Math.min(1, ANALYSIS_MAX_SIDE / Math.max(sw, sh));
    const aw = Math.max(2, Math.round(sw * scale));
    const ah = Math.max(2, Math.round(sh * scale));
    if (analysisCanvas.width !== aw) analysisCanvas.width = aw;
    if (analysisCanvas.height !== ah) analysisCanvas.height = ah;
    analysisCtx.drawImage(els.sourceVideo, sx, sy, sw, sh, 0, 0, aw, ah);
    const image = analysisCtx.getImageData(0, 0, aw, ah);
    return { width: aw, height: ah, data: image.data };
  }

  function cropCellThumb(scan, cell) {
    const W = scan.frameW;
    const H = scan.frameH;
    const cropW = scan.cardW * CROP_RATIO * (1 - CROP_INSET * 2);
    const cropH = scan.cardH * CROP_RATIO * (1 - CROP_INSET * 2);
    if (!(cropW >= 4) || !(cropH >= 4)) return '';
    const scale = Math.min(1, THUMB_MAX_SIDE / Math.max(cropW, cropH));
    const outW = Math.max(1, Math.round(cropW * scale));
    const outH = Math.max(1, Math.round(cropH * scale));
    if (thumbCanvas.width !== outW) thumbCanvas.width = outW;
    if (thumbCanvas.height !== outH) thumbCanvas.height = outH;
    thumbCtx.save();
    thumbCtx.fillStyle = '#141b2b';
    thumbCtx.fillRect(0, 0, outW, outH);
    thumbCtx.translate(outW / 2, outH / 2);
    thumbCtx.rotate(-scan.theta);
    thumbCtx.scale(outW / cropW, outH / cropH);
    thumbCtx.translate(-cell.cx, -cell.cy);
    thumbCtx.drawImage(analysisCanvas, 0, 0, W, H, 0, 0, W, H);
    thumbCtx.restore();
    try {
      return thumbCanvas.toDataURL('image/jpeg', 0.86);
    } catch (e) {
      return '';
    }
  }

  function recordCell(index, cell, scan, source) {
    if (!cell || index < 0 || index >= slots.length || !slots[index]) return false;
    const dataUrl = cropCellThumb(scan, cell);
    if (!dataUrl) {
      if (source === 'manual') toast('生成图案失败，请重试');
      return false;
    }
    const wasComplete = recordedCount() === GRID_COUNT;
    slots[index].thumb = dataUrl;
    renderGrid();
    if (source === 'manual') {
      showHint('已手动记录第 ' + (index + 1) + ' 格', 'ok', 1600);
    }
    if (!wasComplete && recordedCount() === GRID_COUNT) {
      showHint('16 格明图已生成：位置与原暗格一一对应，找到相同图案即可配对。', 'ok', 4500);
      toast('16 格明图已生成');
    }
    return true;
  }

  function processAutoRecord(result) {
    for (let i = 0; i < result.cells.length; i++) {
      const cell = result.cells[i];
      if (!cell.open || slots[i].thumb) {
        streaks[i] = 0;
        continue;
      }
      const next = (streaks[i] || 0) + 1;
      streaks[i] = next;
      if (next >= (SCAN.STABLE_FRAMES || 2)) {
        streaks[i] = 0;
        if (recordCell(i, cell, result, 'auto')) {
          if (recordedCount() < GRID_COUNT) {
            showHint('已自动记录第 ' + (i + 1) + ' 格', 'ok', AUTO_HOLD_MS);
          }
        }
      }
    }
  }

  function scanTick() {
    if (!streaming) return;
    if (els.sourceVideo.readyState < 2) {
      drawView();
      return;
    }
    if (roiMode || roiDrag) {
      drawView();
      return;
    }
    const frame = grabAnalysisFrame();
    if (!frame) return;
    const result = SCAN.analyzeFrame(frame);
    if (!result) {
      scanMisses += 1;
      if (scanMisses >= MISS_RESET) {
        lastScan = null;
        resetStreaks();
        showHintIfFree(NO_BOARD_HINT, 'warn');
      }
      drawView();
      return;
    }
    scanMisses = 0;
    lastScan = result;
    processAutoRecord(result);
    showHintIfFree(BASE_HINT, 'ok');
    drawView();
  }

  function scheduleScan() {
    if (!streaming || timer) return;
    timer = setTimeout(function () {
      timer = null;
      if (!streaming) return;
      scanTick();
      scheduleScan();
    }, SCAN_INTERVAL);
  }

  function drawRoiDrag(W, H) {
    if (!roiDrag) return;
    const x0 = clamp(Math.min(roiDrag.x0, roiDrag.x1), 0, W);
    const x1 = clamp(Math.max(roiDrag.x0, roiDrag.x1), 0, W);
    const y0 = clamp(Math.min(roiDrag.y0, roiDrag.y1), 0, H);
    const y1 = clamp(Math.max(roiDrag.y0, roiDrag.y1), 0, H);
    viewCtx.fillStyle = 'rgba(86, 160, 255, 0.22)';
    viewCtx.fillRect(x0, y0, x1 - x0, y1 - y0);
    viewCtx.strokeStyle = '#6fb2ff';
    viewCtx.lineWidth = Math.max(2, Math.round(W / 640));
    viewCtx.strokeRect(x0 + 0.5, y0 + 0.5, Math.max(0, x1 - x0 - 1), Math.max(0, y1 - y0 - 1));
  }

  function drawCellsOverlay(scan, W, H, rx, ry, rw, rh) {
    const font = Math.max(12, Math.round(W / 70));
    viewCtx.font = '700 ' + font + 'px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
    viewCtx.textBaseline = 'top';
    const lineWidth = Math.max(1.5, W / 520);
    for (let i = 0; i < scan.cells.length; i++) {
      const cell = scan.cells[i];
      const recorded = !!(slots[cell.index] && slots[cell.index].thumb);
      const cx = rx + (cell.cx / scan.frameW) * rw;
      const cy = ry + (cell.cy / scan.frameH) * rh;
      const cw = (scan.cardW / scan.frameW) * rw;
      const ch = (scan.cardH / scan.frameH) * rh;
      let stroke = 'rgba(255, 255, 255, 0.66)';
      let fill = 'rgba(20, 28, 46, 0.24)';
      if (recorded) {
        stroke = '#4fe09a';
        fill = 'rgba(38, 157, 104, 0.18)';
      } else if (cell.open) {
        stroke = '#ffb638';
        fill = 'rgba(255, 182, 56, 0.22)';
      }
      viewCtx.save();
      viewCtx.translate(cx, cy);
      viewCtx.rotate(scan.theta);
      viewCtx.fillStyle = fill;
      viewCtx.fillRect(-cw / 2, -ch / 2, cw, ch);
      viewCtx.strokeStyle = stroke;
      viewCtx.lineWidth = lineWidth;
      viewCtx.strokeRect(-cw / 2 + lineWidth / 2, -ch / 2 + lineWidth / 2, Math.max(0, cw - lineWidth), Math.max(0, ch - lineWidth));
      const label = String(cell.index + 1);
      const padX = Math.max(4, Math.round(font * 0.32));
      const textW = viewCtx.measureText(label).width;
      const bw = textW + padX * 2;
      const bh = Math.round(font * 1.4);
      const bx = -cw / 2 + Math.max(3, Math.round(font * 0.25));
      const by = -ch / 2 + Math.max(3, Math.round(font * 0.25));
      viewCtx.fillStyle = recorded
        ? 'rgba(16, 116, 72, 0.94)'
        : cell.open
          ? 'rgba(214, 127, 18, 0.94)'
          : 'rgba(18, 27, 45, 0.8)';
      viewCtx.fillRect(bx, by, bw, bh);
      viewCtx.fillStyle = '#ffffff';
      viewCtx.fillText(label, bx + padX, by + (bh - font) / 2 - 1);
      viewCtx.restore();
    }
  }

  function drawView() {
    if (!streaming || !viewCtx) return;
    const vw = els.sourceVideo.videoWidth;
    const vh = els.sourceVideo.videoHeight;
    if (!vw || !vh) return;
    if (!els.viewCanvas.width || !els.viewCanvas.height) setupViewSize();
    const W = els.viewCanvas.width;
    const H = els.viewCanvas.height;
    viewCtx.clearRect(0, 0, W, H);
    viewCtx.drawImage(els.sourceVideo, 0, 0, W, H);
    const rx = roi.x * W;
    const ry = roi.y * H;
    const rw = roi.w * W;
    const rh = roi.h * H;
    if (!isFullRoi()) {
      viewCtx.fillStyle = 'rgba(6, 10, 18, 0.55)';
      viewCtx.fillRect(0, 0, W, ry);
      viewCtx.fillRect(0, ry + rh, W, Math.max(0, H - (ry + rh)));
      viewCtx.fillRect(0, ry, rx, rh);
      viewCtx.fillRect(rx + rw, ry, Math.max(0, W - (rx + rw)), rh);
    }
    viewCtx.save();
    viewCtx.strokeStyle = 'rgba(86, 160, 255, 0.95)';
    viewCtx.lineWidth = Math.max(1, Math.round(W / 640));
    viewCtx.setLineDash([8, 6]);
    viewCtx.strokeRect(rx + 1, ry + 1, Math.max(0, rw - 2), Math.max(0, rh - 2));
    viewCtx.restore();
    if (lastScan && !roiMode && !roiDrag) {
      drawCellsOverlay(lastScan, W, H, rx, ry, rw, rh);
    }
    if (roiDrag) drawRoiDrag(W, H);
  }

  function viewPoint(e) {
    const rect = els.viewCanvas.getBoundingClientRect();
    if (!(rect.width > 0) || !(rect.height > 0)) return null;
    return {
      x: ((e.clientX - rect.left) / rect.width) * els.viewCanvas.width,
      y: ((e.clientY - rect.top) / rect.height) * els.viewCanvas.height
    };
  }

  function releaseDrag() {
    const drag = roiDrag;
    roiDrag = null;
    if (drag && drag.pointerId !== undefined && els.viewCanvas.releasePointerCapture) {
      try { els.viewCanvas.releasePointerCapture(drag.pointerId); } catch (e) {}
    }
    return drag;
  }

  function onPointerDown(e) {
    if (!streaming || !roiMode || e.isPrimary === false) return;
    const p = viewPoint(e);
    if (!p) return;
    roiDrag = { x0: p.x, y0: p.y, x1: p.x, y1: p.y, pointerId: e.pointerId };
    if (els.viewCanvas.setPointerCapture) {
      try { els.viewCanvas.setPointerCapture(e.pointerId); } catch (err) {}
    }
    e.preventDefault();
    drawView();
  }

  function onPointerMove(e) {
    if (!roiDrag || (roiDrag.pointerId !== undefined && e.pointerId !== undefined && e.pointerId !== roiDrag.pointerId)) return;
    const p = viewPoint(e);
    if (!p) return;
    roiDrag.x1 = clamp(p.x, 0, els.viewCanvas.width);
    roiDrag.y1 = clamp(p.y, 0, els.viewCanvas.height);
    e.preventDefault();
    drawView();
  }

  function onPointerUp(e) {
    if (!roiDrag) return;
    const p = viewPoint(e);
    if (p) {
      roiDrag.x1 = clamp(p.x, 0, els.viewCanvas.width);
      roiDrag.y1 = clamp(p.y, 0, els.viewCanvas.height);
    }
    const drag = releaseDrag();
    const W = els.viewCanvas.width;
    const H = els.viewCanvas.height;
    const x0 = clamp(Math.min(drag.x0, drag.x1), 0, W);
    const x1 = clamp(Math.max(drag.x0, drag.x1), 0, W);
    const y0 = clamp(Math.min(drag.y0, drag.y1), 0, H);
    const y1 = clamp(Math.max(drag.y0, drag.y1), 0, H);
    const minPx = Math.max(20, W * 0.04);
    if (!(x1 - x0 >= minPx) || !(y1 - y0 >= minPx)) {
      showHint('框选区域太小，请重新拖拽框选完整的 4×4 牌面。', 'warn', 2200);
      drawView();
      return;
    }
    roi = { x: x0 / W, y: y0 / H, w: (x1 - x0) / W, h: (y1 - y0) / H };
    roiMode = false;
    lastScan = null;
    resetStreaks();
    updateControls();
    suppressClick = true;
    setTimeout(function () { suppressClick = false; }, 80);
    showHint('已设定牌面区域，正在定位 4×4 牌面…', '');
    drawView();
    if (streaming) scanTick();
  }

  function toggleRoiMode() {
    if (!streaming) return;
    roiMode = !roiMode;
    releaseDrag();
    updateControls();
    if (roiMode) {
      showHint('请在画面上按住并拖拽，框选完整 4×4 牌面（可略留边距）。', 'warn');
    } else {
      showHint('已取消框选，继续使用当前分析区域。', '');
    }
    drawView();
  }

  function resetRoi() {
    if (!streaming) return;
    roi = { x: 0, y: 0, w: 1, h: 1 };
    roiMode = false;
    releaseDrag();
    lastScan = null;
    resetStreaks();
    updateControls();
    showHint('已恢复整帧识别，正在定位 4×4 牌面…', '');
    drawView();
  }

  function onViewClick(e) {
    if (!streaming || roiMode || roiDrag) return;
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    const p = viewPoint(e);
    if (!p) return;
    const W = els.viewCanvas.width;
    const H = els.viewCanvas.height;
    if (p.x < 0 || p.y < 0 || p.x > W || p.y > H) return;
    const fx = (p.x / W - roi.x) / roi.w;
    const fy = (p.y / H - roi.y) / roi.h;
    if (!(fx >= 0 && fx <= 1 && fy >= 0 && fy <= 1)) {
      toast('请点击牌面区域内的格子');
      return;
    }
    const frame = grabAnalysisFrame();
    if (!frame) {
      toast('未能读取当前画面，请稍候重试');
      return;
    }
    const result = SCAN.analyzeFrame(frame);
    if (!result) {
      lastScan = null;
      resetStreaks();
      showHint(NO_BOARD_HINT, 'warn', 2200);
      drawView();
      toast('未定位到牌面，请调整画面或重新框选牌面区域');
      return;
    }
    lastScan = result;
    scanMisses = 0;
    const idx = SCAN.pointToCell(result, fx * result.frameW, fy * result.frameH);
    if (idx < 0) {
      drawView();
      toast('请点击牌面里的格子');
      return;
    }
    recordCell(idx, result.cells[idx], result, 'manual');
    drawView();
  }

  function onResetTap() {
    const count = recordedCount();
    if (count > 0 && typeof window.confirm === 'function' && !window.confirm('将清空已记录的全部图案，重新开始记录？')) return;
    slots = createSlots();
    resetStreaks();
    renderGrid();
    showHint(streaming ? '已重置本局，正在定位 4×4 牌面…' : '已重置本局。', '');
    drawView();
    toast('已重置本局');
  }

  function setCompactMode(next) {
    compactMode = !!next;
    if (els.appRoot) els.appRoot.classList.toggle('is-compact', compactMode);
    if (els.compactBar) els.compactBar.hidden = !compactMode;
    if (compactMode) {
      if (roiMode) {
        roiMode = false;
        releaseDrag();
        updateControls();
      }
      showHint(streaming
        ? '精简模式：只保留 16 格明图，自动记录继续运行；需要框选牌面或点击格子手动记录时点「恢复完整界面」。'
        : '精简模式：只显示 16 格明图；开始共享请点「恢复完整界面」。', '');
      return;
    }
    showHint(streaming ? '已恢复完整界面，可继续框选牌面或点击画面格子手动记录。' : '已恢复完整界面。', '');
  }

  function stopShare() {
    const hadStream = !!stream || streaming;
    streaming = false;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (stream) {
      try { stream.getTracks().forEach(function (track) { track.stop(); }); } catch (e) {}
      stream = null;
    }
    videoTrack = null;
    if (els.sourceVideo) {
      try { els.sourceVideo.pause(); } catch (e) {}
      els.sourceVideo.srcObject = null;
    }
    lastScan = null;
    roiMode = false;
    releaseDrag();
    suppressClick = false;
    resetStreaks();
    if (viewCtx && els.viewCanvas) viewCtx.clearRect(0, 0, els.viewCanvas.width, els.viewCanvas.height);
    updateControls();
    if (hadStream) showHint('屏幕共享已停止，已记录图案仍保留；重新开始共享可继续当前牌局。', '');
  }

  function handleTrackEnded() {
    if (!streaming) return;
    stopShare();
    showHint('屏幕共享已结束（浏览器或系统停止了共享）。已记录图案仍保留。', '');
  }

  function waitForVideoSize() {
    if (els.sourceVideo.videoWidth > 0 && els.sourceVideo.videoHeight > 0) return Promise.resolve();
    return new Promise(function (resolve) {
      let done = false;
      function finish() {
        if (done) return;
        done = true;
        resolve();
      }
      els.sourceVideo.addEventListener('loadedmetadata', finish, { once: true });
      setTimeout(finish, 2000);
    });
  }

  async function startShare() {
    if (streaming) return;
    clearError();
    if (!supported) {
      showError('当前浏览器或访问方式不支持屏幕共享。请使用最新版 Chrome / Edge，并通过 HTTPS 或 http://localhost 打开本页面。');
      return;
    }
    let captured = null;
    try {
      captured = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 12, max: 20 } },
        audio: false
      });
    } catch (err) {
      if (err && (err.name === 'NotAllowedError' || err.name === 'AbortError')) {
        showHint('已取消屏幕共享，可再次点击「开始共享屏幕」。', '');
        return;
      }
      try {
        captured = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      } catch (err2) {
        if (err2 && (err2.name === 'NotAllowedError' || err2.name === 'AbortError')) {
          showHint('已取消屏幕共享，可再次点击「开始共享屏幕」。', '');
          return;
        }
        showError('启动屏幕共享失败：' + ((err2 && err2.message) || '请检查浏览器权限后重试。'));
        return;
      }
    }
    if (!captured) return;
    stream = captured;
    const tracks = captured.getVideoTracks();
    videoTrack = tracks && tracks[0] ? tracks[0] : null;
    if (!videoTrack) {
      stopShare();
      showError('没有获取到视频轨道，请重试。');
      return;
    }
    els.sourceVideo.srcObject = captured;
    try {
      await els.sourceVideo.play();
    } catch (err) {
      stopShare();
      showError('无法播放共享画面，请重试或重新选择共享窗口。');
      return;
    }
    await waitForVideoSize();
    if (!els.sourceVideo.videoWidth || !els.sourceVideo.videoHeight) {
      stopShare();
      showError('未能读取共享画面尺寸，请重新选择游戏窗口共享。');
      return;
    }
    if (videoTrack && videoTrack.addEventListener) {
      videoTrack.addEventListener('ended', handleTrackEnded);
    }
    streaming = true;
    roi = { x: 0, y: 0, w: 1, h: 1 };
    roiMode = false;
    releaseDrag();
    suppressClick = false;
    lastScan = null;
    resetStreaks();
    setupViewSize();
    updateControls();
    showHint('屏幕共享已开始，正在定位 4×4 牌面…', '');
    drawView();
    scheduleScan();
  }

  function checkSupport() {
    supported = !!(navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function');
    if (!supported) {
      showError('当前浏览器或访问方式不支持屏幕共享。请使用最新版 Chrome / Edge，并通过 HTTPS 或 http://localhost 打开本页面（直接双击 index.html 以 file:// 打开通常无法调用屏幕共享）。');
    }
  }

  function init() {
    els = {
      appRoot: typeof document.querySelector === 'function' ? document.querySelector('.ws-app') : null,
      compactBar: document.getElementById('compactBar'),
      compactProgress: document.getElementById('compactProgress'),
      compactState: document.getElementById('compactState'),
      compactHint: document.getElementById('compactHint'),
      compactBtn: document.getElementById('compactBtn'),
      expandBtn: document.getElementById('expandBtn'),
      compactStopBtn: document.getElementById('compactStopBtn'),
      compactResetBtn: document.getElementById('compactResetBtn'),
      startBtn: document.getElementById('startBtn'),
      stopBtn: document.getElementById('stopBtn'),
      roiBtn: document.getElementById('roiBtn'),
      roiResetBtn: document.getElementById('roiResetBtn'),
      resetBtn: document.getElementById('resetBtn'),
      errorBox: document.getElementById('errorBox'),
      stageWrap: document.getElementById('stageWrap'),
      sourceVideo: document.getElementById('sourceVideo'),
      viewCanvas: document.getElementById('viewCanvas'),
      stagePlaceholder: document.getElementById('stagePlaceholder'),
      scanHint: document.getElementById('scanHint'),
      roiInfo: document.getElementById('roiInfo'),
      streamState: document.getElementById('streamState'),
      progressBadge: document.getElementById('progressBadge'),
      completeBanner: document.getElementById('completeBanner'),
      revealGrid: document.getElementById('revealGrid'),
      toast: document.getElementById('toast')
    };
    if (!SCAN) {
      showError('识别模块 SimenScan 未加载，请确认 simen-scan.js 与 index.html 位于同一目录。');
      supported = false;
      return;
    }
    viewCtx = els.viewCanvas.getContext('2d');
    if (!analysisCtx || !thumbCtx || !viewCtx) {
      showError('当前浏览器无法初始化画布，请更换 Chrome / Edge 后重试。');
      supported = false;
      return;
    }
    slots = createSlots();
    renderGrid();
    checkSupport();
    updateControls();
    showHint(BASE_HINT, '');
    els.startBtn.addEventListener('click', startShare);
    els.stopBtn.addEventListener('click', stopShare);
    els.roiBtn.addEventListener('click', toggleRoiMode);
    els.roiResetBtn.addEventListener('click', resetRoi);
    els.resetBtn.addEventListener('click', onResetTap);
    if (els.compactBtn) els.compactBtn.addEventListener('click', function () { setCompactMode(true); });
    if (els.expandBtn) els.expandBtn.addEventListener('click', function () { setCompactMode(false); });
    if (els.compactStopBtn) els.compactStopBtn.addEventListener('click', stopShare);
    if (els.compactResetBtn) els.compactResetBtn.addEventListener('click', onResetTap);
    els.viewCanvas.addEventListener('click', onViewClick);
    els.viewCanvas.addEventListener('pointerdown', onPointerDown);
    els.viewCanvas.addEventListener('pointermove', onPointerMove);
    els.viewCanvas.addEventListener('pointerup', onPointerUp);
    els.viewCanvas.addEventListener('pointercancel', onPointerUp);
  }

  window.addEventListener('pagehide', function () {
    if (stream) {
      try { stream.getTracks().forEach(function (track) { track.stop(); }); } catch (e) {}
    }
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();

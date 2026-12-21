// 答题辅助电脑版页面逻辑：浏览器共享屏幕取帧，本机 Tesseract.js OCR 提取题目与选项，两帧稳定后匹配本地题库并展示答案
(function () {
  'use strict';

  const WEB = window.QuizWeb;
  const BANK = window.QuizBank;
  const SCAN_INTERVAL_MS = 850;
  const VIEW_MAX_SIDE = 1280;
  const ANALYSIS_MIN_WIDTH = 900;
  const ANALYSIS_MAX_WIDTH = 1400;
  const ANALYSIS_MAX_HEIGHT = 1600;
  const BASE_HINT = '点击「开始共享屏幕」，选择运行游戏的窗口；共享后点「框选题目区域」只框住答题面板（题目与选项），答案会自动显示在右侧。';
  const ROI_HINT = '在共享画面上按住并拖拽，只框住游戏里的答题面板（题目和选项），尽量贴合文字边缘。框得越准，识别越快越准。';
  const READY_HINT = '题库与 OCR 引擎已就绪。点击「开始共享屏幕」，选择运行游戏的窗口；共享后建议先框选答题面板。';
  const OCR_PROGRESS_TEXT = {
    'loading tesseract core': 'OCR 核心加载中',
    'initializing tesseract': 'OCR 引擎初始化中',
    'loading language traineddata': '中文模型加载中',
    'initializing api': 'OCR 识别初始化中'
  };

  let els = {};
  let supported = true;
  let stream = null;
  let videoTrack = null;
  let streaming = false;
  let paused = false;
  let roi = { x: 0, y: 0, w: 1, h: 1 };
  let roiMode = false;
  let roiDrag = null;
  let viewCtx = null;
  let previewTimer = null;
  let scanTimer = null;
  let scanning = false;
  let generation = 0;
  let tracker = null;
  let worker = null;
  let engineReady = false;
  let bankReady = false;
  let bankQuestions = [];
  let toastTimer = null;
  let readyHintShown = false;
  let scanCount = 0;
  let compactMode = false;
  let autoCompactArmed = false;
  let pipWin = null;

  const analysisCanvas = document.createElement('canvas');
  const analysisCtx = analysisCanvas.getContext('2d', { willReadFrequently: true });

  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  function isFullRoi() {
    return Math.abs(roi.x) < 0.001 && Math.abs(roi.y) < 0.001 && roi.w > 0.999 && roi.h > 0.999;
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

  function showHint(text, tone) {
    if (els.scanHint) {
      els.scanHint.textContent = text;
      els.scanHint.className = 'ws-hint' + (tone ? ' is-' + tone : '');
    }
    if (els.compactHint) {
      els.compactHint.textContent = text;
      els.compactHint.className = 'ws-hint' + (tone ? ' is-' + tone : '');
      els.compactHint.hidden = !text;
    }
  }

  function setBadge(node, text, kind) {
    if (!node) return;
    node.textContent = text;
    node.className = 'ws-badge' + (kind ? ' is-' + kind : '');
  }

  function updateControls() {
    if (!els.startBtn) return;
    const canStart = supported && engineReady && bankReady && !streaming;
    els.startBtn.disabled = !canStart;
    els.stopBtn.disabled = !streaming;
    els.roiBtn.disabled = !streaming;
    els.roiResetBtn.disabled = !streaming || isFullRoi() || roiMode;
    els.pauseBtn.disabled = !streaming;
    els.pauseBtn.textContent = paused ? '继续识别' : '暂停识别';
    els.pauseBtn.classList.toggle('is-active', paused);
    els.roiBtn.classList.toggle('is-active', roiMode);
    els.roiBtn.textContent = roiMode ? '拖拽框选题目区域…' : '框选题目区域';
    els.streamState.textContent = streaming ? (paused ? '已暂停' : '共享中') : '未开始';
    els.streamState.className = 'ws-badge' + (streaming ? (paused ? ' is-warn' : ' is-live') : '');
    els.stagePlaceholder.hidden = streaming;
    els.viewCanvas.hidden = !streaming;
    els.viewCanvas.classList.toggle('is-roi-mode', roiMode);
    els.roiInfo.textContent = '当前识别区域：' + (isFullRoi()
      ? '整帧（建议框选题目区域）'
      : Math.round(roi.w * 100) + '% × ' + Math.round(roi.h * 100) + '%（已框选）');
    if (els.compactState) {
      els.compactState.textContent = streaming ? (paused ? '已暂停' : '共享中') : '未开始';
      els.compactState.className = 'ws-badge' + (streaming ? (paused ? ' is-warn' : ' is-live') : '');
    }
    if (els.compactPauseBtn) {
      els.compactPauseBtn.disabled = !streaming;
      els.compactPauseBtn.textContent = paused ? '继续识别' : '暂停识别';
      els.compactPauseBtn.classList.toggle('is-active', paused);
    }
    if (els.compactStopBtn) els.compactStopBtn.disabled = !streaming;
  }

  function setCompactMode(next) {
    const target = !!next;
    if (compactMode !== target) {
      compactMode = target;
      if (els.appRoot) els.appRoot.classList.toggle('is-compact', compactMode);
      if (els.compactBar) els.compactBar.hidden = !compactMode;
      if (compactMode && roiMode) {
        roiMode = false;
        releaseDrag();
      }
      if (!compactMode && streaming) drawView();
    }
    updateControls();
    if (compactMode) {
      showHint(streaming
        ? '精简模式：只显示题目与答案，识别继续运行；点「浮窗置顶」可让答案小窗始终显示在游戏上方，点「恢复完整界面」返回框选。'
        : '精简模式：只显示题目与答案；需要重新开始共享请点「恢复完整界面」。', '');
    } else if (streaming) {
      showHint('已恢复完整界面，可继续框选题目区域、暂停识别或查看识别文字。', '');
    } else {
      showHint('已恢复完整界面。', '');
    }
  }

  function updatePipButton() {
    if (!els.pipBtn) return;
    const active = !!(pipWin && !pipWin.closed);
    els.pipBtn.textContent = active ? '关闭浮窗' : '浮窗置顶';
    els.pipBtn.classList.toggle('is-active', active);
  }

  function setupPipWindow(w) {
    const doc = w.document;
    doc.title = '答题辅助 · 浮窗';
    const link = doc.createElement('link');
    link.rel = 'stylesheet';
    try { link.href = new URL('styles.css', location.href).href; } catch (e) { link.href = 'styles.css'; }
    doc.head.appendChild(link);
    if (!doc.body) doc.documentElement.appendChild(doc.createElement('body'));
    doc.body.className = 'pip-body';
    doc.body.textContent = '';
    const head = doc.createElement('div');
    head.className = 'pip-head';
    const title = doc.createElement('span');
    title.className = 'pip-title';
    title.textContent = '答题辅助 · 浮窗';
    const badge = doc.createElement('span');
    badge.id = 'pipBadge';
    badge.className = 'ws-badge';
    badge.textContent = '等待共享';
    head.appendChild(title);
    head.appendChild(badge);
    const content = doc.createElement('div');
    content.id = 'pipContent';
    content.className = 'pip-content';
    const foot = doc.createElement('div');
    foot.className = 'pip-foot';
    foot.textContent = '答案仅供参考，请在游戏内自行作答';
    doc.body.appendChild(head);
    doc.body.appendChild(content);
    doc.body.appendChild(foot);
    w.addEventListener('pagehide', function () {
      if (pipWin === w) {
        pipWin = null;
        updatePipButton();
      }
    });
  }

  function syncPipView() {
    if (!pipWin || pipWin.closed) return;
    let doc;
    try { doc = pipWin.document; } catch (e) { return; }
    const content = doc.getElementById('pipContent');
    if (!content || !els.answerBox) return;
    const badge = doc.getElementById('pipBadge');
    if (badge && els.answerBadge) {
      badge.textContent = els.answerBadge.textContent;
      badge.className = els.answerBadge.className;
    }
    content.textContent = '';
    const parts = [els.answerBox, els.answerWarn, els.questionBox];
    for (let i = 0; i < parts.length; i++) {
      const src = parts[i];
      if (!src || src.hidden) continue;
      const copy = doc.importNode(src, true);
      if (copy.id) copy.removeAttribute('id');
      content.appendChild(copy);
    }
  }

  function openPip(options) {
    const auto = !!(options && options.auto);
    if (pipWin && !pipWin.closed) return;
    const dpip = window.documentPictureInPicture;
    if (!dpip || typeof dpip.requestWindow !== 'function') {
      if (auto) return;
      toast('当前浏览器不支持浮窗置顶，请用最新版 Chrome / Edge');
      showHint('当前浏览器不支持「浮窗置顶」，请使用最新版 Chrome / Edge（116 以上）；也可以把浏览器窗口拉窄后放在游戏旁边。', 'warn');
      return;
    }
    dpip.requestWindow({ width: 380, height: 320 }).then(function (w) {
      pipWin = w;
      setupPipWindow(w);
      updatePipButton();
      syncPipView();
      showHint('已打开置顶浮窗：把浮窗拖到屏幕右下角即可边看边答；主页面保持打开会继续识别并更新浮窗。', '');
    }).catch(function (err) {
      if (auto) {
        showHint('已进入精简模式；未能自动弹出浮窗，请点「浮窗置顶」手动打开。', 'warn');
        return;
      }
      toast('打开浮窗失败，请再点一次「浮窗置顶」');
      showHint('打开置顶浮窗失败：' + ((err && err.message) || '浏览器未允许') + '。请再点一次「浮窗置顶」重试。', 'warn');
    });
  }

  function togglePip() {
    if (pipWin && !pipWin.closed) {
      try { pipWin.close(); } catch (e) {}
      pipWin = null;
      updatePipButton();
      showHint('已关闭浮窗。', '');
      return;
    }
    openPip({ auto: false });
  }

  /* ---------- 答案卡与识别文字展示 ---------- */

  function clearAnswerDetail() {
    els.answerWarn.hidden = true;
    els.answerWarn.textContent = '';
    els.answerMeta.hidden = true;
    els.answerMeta.textContent = '';
    els.questionBox.hidden = true;
    els.questionText.textContent = '';
    els.optionsBox.hidden = true;
    els.optionsBox.textContent = '';
    els.explanationBox.hidden = true;
    els.explanationText.textContent = '';
  }

  function renderIdle(title, sub) {
    clearAnswerDetail();
    setBadge(els.answerBadge, '等待共享', '');
    els.answerBox.className = 'qz-answer-box is-idle';
    els.answerMain.textContent = title || '等待开始共享屏幕';
    els.answerSub.textContent = sub || '共享后框选游戏答题面板，题目与答案会显示在这里';
    syncPipView();
  }

  function renderPending(res) {
    clearAnswerDetail();
    setBadge(els.answerBadge, '识别中', 'is-live');
    els.answerBox.className = 'qz-answer-box is-pending';
    els.answerMain.textContent = '正在识别题目…';
    if (res && res.text) {
      els.answerSub.textContent = '已读到文字，连续两帧稳定后给出答案（约 1–2 秒）';
    } else if (res && res.pendingEmpty) {
      els.answerSub.textContent = '框内暂未读到文字，请确认答题面板位于框选区域内且清晰可见';
    } else {
      els.answerSub.textContent = '请把题目与选项完整放在框选区域内，保持画面清晰稳定';
    }
    syncPipView();
  }

  function renderEmpty() {
    clearAnswerDetail();
    setBadge(els.answerBadge, '未识别到文字', 'warn');
    els.answerBox.className = 'qz-answer-box is-empty';
    els.answerMain.textContent = '框选区域内未识别到题目文字';
    els.answerSub.textContent = '请确认共享的是游戏窗口，并把题目与选项完整框在区域内；文字太小或画面发虚时可重新框选更贴合的区域。';
    syncPipView();
  }

  function renderMiss() {
    clearAnswerDetail();
    setBadge(els.answerBadge, '未匹配到题目', 'warn');
    els.answerBox.className = 'qz-answer-box is-miss';
    els.answerMain.textContent = '本地题库未匹配到这道题';
    els.answerSub.textContent = '请核对左侧识别到的文字是否包含完整题干与选项、有无缺字错字；题库未收录的题目无法给出答案，可重新框选后多等一帧。';
    syncPipView();
  }

  function renderOptions(options) {
    els.optionsBox.textContent = '';
    for (let i = 0; i < options.length; i++) {
      const opt = options[i];
      const row = document.createElement('div');
      row.className = 'qz-option' + (opt.correct ? ' is-correct' : '');
      const key = document.createElement('span');
      key.className = 'qz-option-key';
      key.textContent = opt.key;
      const text = document.createElement('span');
      text.className = 'qz-option-text';
      text.textContent = opt.text;
      row.appendChild(key);
      row.appendChild(text);
      if (opt.correct) {
        const flag = document.createElement('span');
        flag.className = 'qz-option-flag';
        flag.textContent = '正确答案';
        row.appendChild(flag);
      }
      els.optionsBox.appendChild(row);
    }
    els.optionsBox.hidden = !options.length;
  }

  function renderMatch(view) {
    if (!view) {
      renderMiss();
      return;
    }
    const low = !!view.confidenceLow;
    clearAnswerDetail();
    setBadge(els.answerBadge, '本地题库命中', low ? 'warn' : 'ok');
    els.answerBox.className = 'qz-answer-box is-match' + (low ? ' is-low' : '');
    els.answerMain.textContent = view.answerSummary || '（题库答案为空）';
    els.answerSub.textContent = '来自本地题库，仅供参考，请在游戏内自行作答。';
    const meta = [];
    if (view.category) meta.push(view.category);
    if (view.scoreText) meta.push(view.scoreText);
    if (meta.length) {
      els.answerMeta.textContent = meta.join(' · ');
      els.answerMeta.hidden = false;
    }
    if (low) {
      els.answerWarn.textContent = '匹配相似度偏低，请先核对下方题库题目与左侧识别文字是否一致，再自行判断。';
      els.answerWarn.hidden = false;
    }
    if (view.question) {
      els.questionText.textContent = view.question;
      els.questionBox.hidden = false;
    }
    renderOptions(view.hasOptions && Array.isArray(view.options) ? view.options : []);
    if (view.hasExplanation && view.explanationText) {
      els.explanationText.textContent = view.explanationText;
      els.explanationBox.hidden = false;
    }
    if (streaming && autoCompactArmed) {
      autoCompactArmed = false;
      setCompactMode(true);
    }
    syncPipView();
  }

  function applyTrackerResult(res) {
    if (!res) return;
    if (res.status === 'keep') return;
    if (res.status === 'match') { renderMatch(res.view); return; }
    if (res.status === 'miss') { renderMiss(); return; }
    if (res.status === 'empty') { renderEmpty(); return; }
    if (res.status === 'pending') { renderPending(res); return; }
  }

  function resetTracking(message) {
    generation += 1;
    if (tracker) tracker.reset();
    scanCount = 0;
    if (els.ocrText) els.ocrText.textContent = '尚未识别';
    if (els.noiseNote) els.noiseNote.hidden = true;
    if (els.scanStats) setBadge(els.scanStats, '等待识别', '');
    if (streaming) renderPending(message || {});
  }

  /* ---------- 共享画面与取帧 ---------- */

  function setupViewSize() {
    const vw = els.sourceVideo.videoWidth || 1280;
    const vh = els.sourceVideo.videoHeight || 720;
    const scale = Math.min(1, VIEW_MAX_SIDE / Math.max(vw, vh));
    const w = Math.max(2, Math.round(vw * scale));
    const h = Math.max(2, Math.round(vh * scale));
    if (els.viewCanvas.width !== w) els.viewCanvas.width = w;
    if (els.viewCanvas.height !== h) els.viewCanvas.height = h;
  }

  // 按题目区域裁剪共享帧并缩放：小框放大（最多 2 倍）到约 900–1400 宽，提升小字 OCR 准确率
  function grabAnalysisFrame() {
    const vw = els.sourceVideo.videoWidth;
    const vh = els.sourceVideo.videoHeight;
    if (!vw || !vh) return null;
    const sx = roi.x * vw;
    const sy = roi.y * vh;
    const sw = roi.w * vw;
    const sh = roi.h * vh;
    if (!(sw >= 8) || !(sh >= 8)) return null;
    let scale = 1;
    const maxSide = Math.max(sw, sh);
    if (maxSide > ANALYSIS_MAX_WIDTH) scale = ANALYSIS_MAX_WIDTH / maxSide;
    else if (sw < ANALYSIS_MIN_WIDTH) scale = Math.min(2, ANALYSIS_MIN_WIDTH / sw);
    let aw = Math.max(2, Math.round(sw * scale));
    let ah = Math.max(2, Math.round(sh * scale));
    if (ah > ANALYSIS_MAX_HEIGHT) {
      const k = ANALYSIS_MAX_HEIGHT / ah;
      aw = Math.max(2, Math.round(aw * k));
      ah = Math.max(2, Math.round(ah * k));
    }
    if (analysisCanvas.width !== aw) analysisCanvas.width = aw;
    if (analysisCanvas.height !== ah) analysisCanvas.height = ah;
    analysisCtx.imageSmoothingEnabled = true;
    analysisCtx.imageSmoothingQuality = 'high';
    analysisCtx.drawImage(els.sourceVideo, sx, sy, sw, sh, 0, 0, aw, ah);
    const imageData = analysisCtx.getImageData(0, 0, aw, ah);
    return { canvas: analysisCanvas, imageData: imageData, width: aw, height: ah };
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
    if (!isFullRoi() && !roiDrag) {
      const font = Math.max(12, Math.round(W / 72));
      viewCtx.setLineDash([]);
      viewCtx.font = '700 ' + font + 'px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
      viewCtx.textBaseline = 'bottom';
      viewCtx.fillStyle = 'rgba(18, 27, 45, 0.78)';
      const label = paused ? '题目区域（已暂停）' : '题目区域';
      const tw = viewCtx.measureText(label).width;
      const padX = Math.round(font * 0.4);
      const bh = Math.round(font * 1.5);
      const bx = clamp(rx, 0, Math.max(0, W - tw - padX * 2));
      const by = Math.max(0, ry - bh - 2);
      viewCtx.fillRect(bx, by, tw + padX * 2, bh);
      viewCtx.fillStyle = '#ffffff';
      viewCtx.fillText(label, bx + padX, by + bh - Math.round(font * 0.24));
    }
    viewCtx.restore();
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
    const minW = Math.max(24, W * 0.05);
    const minH = Math.max(16, H * 0.04);
    if (!(x1 - x0 >= minW) || !(y1 - y0 >= minH)) {
      showHint('框选区域太小，请重新拖拽框选完整的答题面板（题目与选项）。', 'warn');
      drawView();
      return;
    }
    roi = { x: x0 / W, y: y0 / H, w: (x1 - x0) / W, h: (y1 - y0) / H };
    roiMode = false;
    resetTracking();
    updateControls();
    showHint('已设定题目区域，只识别框内文字；正在识别，连续两帧稳定后显示答案。', '');
    drawView();
    queueScan(0);
    autoCompactArmed = false;
    setCompactMode(true);
    openPip({ auto: true });
  }

  function toggleRoiMode() {
    if (!streaming) return;
    roiMode = !roiMode;
    releaseDrag();
    updateControls();
    if (roiMode) {
      showHint(ROI_HINT, 'warn');
    } else {
      showHint('已取消框选，继续使用当前识别区域。', '');
    }
    drawView();
  }

  function resetRoi() {
    if (!streaming) return;
    roi = { x: 0, y: 0, w: 1, h: 1 };
    roiMode = false;
    releaseDrag();
    resetTracking();
    updateControls();
    showHint('已恢复整帧识别。整帧文字多时识别更慢且易受聊天/界面干扰，建议仍框选答题面板。', 'warn');
    drawView();
    queueScan(0);
  }

  /* ---------- OCR 扫描队列（串行，每帧约 0.9 秒） ---------- */

  function queueScan(delay) {
    if (!streaming || paused || scanTimer) return;
    if (scanning) {
      scanTimer = setTimeout(function () {
        scanTimer = null;
        scanTick();
      }, 120);
      return;
    }
    scanTimer = setTimeout(function () {
      scanTimer = null;
      scanTick();
    }, typeof delay === 'number' ? delay : SCAN_INTERVAL_MS);
  }

  function handleOcrFailure(err) {
    paused = true;
    updateControls();
    showError('OCR 识别出错：' + ((err && err.message) || '未知错误') + '。可点击「继续识别」重试；若仍失败请刷新页面。');
    showHint(compactMode
      ? '识别引擎运行出错，已暂停自动识别；当前答案保留。点「恢复完整界面」查看错误详情。'
      : '识别引擎运行出错，已暂停自动识别；当前答案保留。', 'warn');
  }

  function processRecognition(data, frame, elapsed) {
    const extracted = WEB.extractText(data, frame.imageData, { filterColors: true });
    scanCount += 1;
    els.ocrText.textContent = extracted.text || '（本帧未识别到有效文字）';
    setBadge(els.scanStats, '最近 ' + elapsed + ' ms', '');
    if (els.noiseNote) {
      if (extracted.skippedNoise > 0) {
        els.noiseNote.textContent = '已按文字颜色过滤 ' + extracted.skippedNoise + ' 行（蓝色称谓 / 绿色角色名）';
        els.noiseNote.hidden = false;
      } else {
        els.noiseNote.hidden = true;
      }
    }
    applyTrackerResult(tracker.feed(extracted.text));
  }

  async function scanTick() {
    if (!streaming || paused) return;
    if (scanning) {
      queueScan(120);
      return;
    }
    if (!worker || !els.sourceVideo || els.sourceVideo.readyState < 2) {
      queueScan(200);
      return;
    }
    if (roiMode || roiDrag) {
      queueScan(200);
      return;
    }
    const frame = grabAnalysisFrame();
    if (!frame) {
      queueScan(200);
      return;
    }
    const token = generation;
    scanning = true;
    setBadge(els.scanStats, '识别中…', '');
    const t0 = (window.performance && performance.now) ? performance.now() : Date.now();
    let data = null;
    let failure = null;
    try {
      const out = await worker.recognize(frame.canvas, {}, { text: true, blocks: true });
      data = out && out.data;
    } catch (e) {
      failure = e;
    }
    const elapsed = Math.max(1, Math.round(((window.performance && performance.now) ? performance.now() : Date.now()) - t0));
    scanning = false;
    if (!streaming) return;
    if (token !== generation || paused) {
      queueScan(SCAN_INTERVAL_MS);
      return;
    }
    if (failure) {
      handleOcrFailure(failure);
      return;
    }
    processRecognition(data, frame, elapsed);
    queueScan(SCAN_INTERVAL_MS);
  }

  /* ---------- 共享屏幕与启停 ---------- */

  function stopPreviewLoop() {
    if (previewTimer) {
      clearInterval(previewTimer);
      previewTimer = null;
    }
  }

  function startPreviewLoop() {
    stopPreviewLoop();
    previewTimer = setInterval(function () {
      if (streaming && !compactMode) drawView();
    }, 100);
  }

  function stopShare(reason) {
    const hadStream = !!stream || streaming;
    streaming = false;
    paused = false;
    autoCompactArmed = false;
    generation += 1;
    stopPreviewLoop();
    if (scanTimer) {
      clearTimeout(scanTimer);
      scanTimer = null;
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
    if (tracker) tracker.reset();
    roiMode = false;
    releaseDrag();
    if (viewCtx && els.viewCanvas) viewCtx.clearRect(0, 0, els.viewCanvas.width, els.viewCanvas.height);
    if (els.ocrText) els.ocrText.textContent = '尚未识别';
    if (els.noiseNote) els.noiseNote.hidden = true;
    if (els.scanStats) setBadge(els.scanStats, '未开始', '');
    renderIdle('等待开始共享屏幕', '共享后框选游戏答题面板，题目与答案会显示在这里');
    updateControls();
    if (hadStream) {
      if (compactMode) {
        showHint(reason === 'ended'
          ? '屏幕共享已结束（浏览器或系统停止了共享）。点「恢复完整界面」可重新开始共享。'
          : '屏幕共享已停止。点「恢复完整界面」可重新开始共享。', '');
      } else {
        showHint(reason === 'ended'
          ? '屏幕共享已结束（浏览器或系统停止了共享）。重新点击「开始共享屏幕」可继续识别。'
          : '屏幕共享已停止。重新点击「开始共享屏幕」可继续识别。', '');
      }
    }
  }

  function handleTrackEnded() {
    if (!streaming) return;
    stopShare('ended');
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
    if (!engineReady || !bankReady) {
      showHint('本地题库或 OCR 引擎还在加载，请稍候几秒再开始共享。', 'warn');
      return;
    }
    paused = false;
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
    paused = false;
    autoCompactArmed = true;
    roi = { x: 0, y: 0, w: 1, h: 1 };
    roiMode = false;
    releaseDrag();
    setupViewSize();
    resetTracking();
    updateControls();
    showHint('屏幕共享已开始。建议点「框选题目区域」只框住游戏答题面板（题目与选项），识别更快更准；不框选则识别整帧。', 'warn');
    drawView();
    startPreviewLoop();
    queueScan(300);
  }

  function togglePause() {
    if (!streaming) return;
    paused = !paused;
    generation += 1;
    clearError();
    if (scanTimer) {
      clearTimeout(scanTimer);
      scanTimer = null;
    }
    if (paused) {
      showHint('已暂停识别，当前答案保留；点「继续识别」恢复自动识别。', '');
    } else {
      showHint('已继续识别，正在读取画面…', '');
      queueScan(150);
    }
    updateControls();
    drawView();
  }

  /* ---------- 本地题库与 OCR 引擎加载 ---------- */

  function onReadyStateChange() {
    updateControls();
    if (!streaming && engineReady && bankReady && supported && !readyHintShown) {
      readyHintShown = true;
      showHint(READY_HINT, '');
    }
  }

  function loadBank() {
    let url = 'quiz-bank.json';
    try { url = new URL('quiz-bank.json', location.href).href; } catch (e) {}
    fetch(url, { cache: 'force-cache' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (raw) {
        const bank = BANK.normalizeBank(raw);
        if (!bank.questions || !bank.questions.length) throw new Error('题库为空');
        bankQuestions = bank.questions;
        bankReady = true;
        setBadge(els.bankBadge, '本地题库 ' + bankQuestions.length + ' 题', 'is-ok');
        tracker = WEB.createTracker(function (text) {
          return BANK.searchBank(bankQuestions, text);
        }, {
          buildView: function (match) { return BANK.buildBankResultView(match); },
          keyOf: function (match) {
            const q = match && match.question;
            if (!q) return '';
            return String(q.id || ((q.category || '') + '|' + (q.question || '')));
          }
        });
        onReadyStateChange();
      })
      .catch(function (err) {
        bankReady = false;
        setBadge(els.bankBadge, '题库加载失败', 'is-warn');
        showError('本地题库加载失败（' + ((err && err.message) || '网络错误') + '）。请确认 quiz-bank.json 已与页面一起上传到同一目录，然后刷新重试。');
        updateControls();
      });
  }

  function onOcrProgress(m) {
    if (engineReady || !m || !m.status) return;
    if (m.status === 'recognizing text') return;
    const label = OCR_PROGRESS_TEXT[m.status] || m.status;
    const progress = Number(m.progress);
    const pct = progress > 0 && progress < 1 ? ' ' + Math.round(progress * 100) + '%' : '';
    setBadge(els.ocrBadge, label + pct, '');
  }

  function loadEngine() {
    if (typeof Tesseract === 'undefined' || !Tesseract.createWorker) {
      setBadge(els.ocrBadge, 'OCR 加载失败', 'is-warn');
      showError('OCR 组件未加载。请确认 tesseract.min.js 与 quiz.html 位于同一目录并一起上传。');
      updateControls();
      return;
    }
    let base = './';
    try { base = new URL('./', location.href).href; } catch (e) {}
    Tesseract.createWorker('chi_sim', 1, {
      workerPath: base + 'tesseract-worker.min.js',
      corePath: base + 'tesseract-core-simd-lstm.wasm.js',
      langPath: base,
      gzip: true,
      logger: onOcrProgress
    }).then(function (w) {
      return w.setParameters({ tessedit_pageseg_mode: '6' }).then(function () {
        worker = w;
        engineReady = true;
        setBadge(els.ocrBadge, 'OCR 就绪', 'is-ok');
        onReadyStateChange();
      });
    }).catch(function (err) {
      engineReady = false;
      worker = null;
      setBadge(els.ocrBadge, 'OCR 加载失败', 'is-warn');
      const detail = (err && (err.message || err)) || '未知错误';
      showError('OCR 引擎加载失败（' + detail + '）。请确认 tesseract.min.js、tesseract-worker.min.js、tesseract-core-simd-lstm.wasm.js、chi_sim.traineddata.gz 四个文件都已上传到同一目录，且通过 HTTPS 或 localhost 打开页面；国内网络首次加载可能需要等待几秒，刷新可重试。');
      updateControls();
    });
  }

  function checkSupport() {
    supported = !!(navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function');
    if (!supported) {
      showError('当前浏览器或访问方式不支持屏幕共享。请使用最新版 Chrome / Edge，并通过 HTTPS 或 http://localhost 打开本页面（直接双击 quiz.html 以 file:// 打开通常无法调用屏幕共享）。');
    }
  }

  function init() {
    els = {
      appRoot: document.querySelector('.ws-app'),
      compactBar: document.getElementById('compactBar'),
      compactState: document.getElementById('compactState'),
      compactHint: document.getElementById('compactHint'),
      compactBtn: document.getElementById('compactBtn'),
      expandBtn: document.getElementById('expandBtn'),
      compactPauseBtn: document.getElementById('compactPauseBtn'),
      compactStopBtn: document.getElementById('compactStopBtn'),
      pipBtn: document.getElementById('pipBtn'),
      startBtn: document.getElementById('startBtn'),
      stopBtn: document.getElementById('stopBtn'),
      roiBtn: document.getElementById('roiBtn'),
      roiResetBtn: document.getElementById('roiResetBtn'),
      pauseBtn: document.getElementById('pauseBtn'),
      errorBox: document.getElementById('errorBox'),
      sourceVideo: document.getElementById('sourceVideo'),
      viewCanvas: document.getElementById('viewCanvas'),
      stagePlaceholder: document.getElementById('stagePlaceholder'),
      scanHint: document.getElementById('scanHint'),
      roiInfo: document.getElementById('roiInfo'),
      streamState: document.getElementById('streamState'),
      bankBadge: document.getElementById('bankBadge'),
      ocrBadge: document.getElementById('ocrBadge'),
      answerBadge: document.getElementById('answerBadge'),
      answerBox: document.getElementById('answerBox'),
      answerMain: document.getElementById('answerMain'),
      answerSub: document.getElementById('answerSub'),
      answerWarn: document.getElementById('answerWarn'),
      answerMeta: document.getElementById('answerMeta'),
      questionBox: document.getElementById('questionBox'),
      questionText: document.getElementById('questionText'),
      optionsBox: document.getElementById('optionsBox'),
      explanationBox: document.getElementById('explanationBox'),
      explanationText: document.getElementById('explanationText'),
      ocrText: document.getElementById('ocrText'),
      noiseNote: document.getElementById('noiseNote'),
      scanStats: document.getElementById('scanStats'),
      toast: document.getElementById('toast'),
      viewCanvasWrap: document.getElementById('stageWrap')
    };
    if (!WEB || !BANK) {
      showError('答题识别模块未加载，请确认 quiz-web.js、quiz-bank.js 与 quiz.html 位于同一目录。');
      supported = false;
      updateControls();
      return;
    }
    if (!els.viewCanvas || typeof els.viewCanvas.getContext !== 'function') {
      showError('页面缺少画布元素，请刷新或重新上传 quiz.html。');
      supported = false;
      return;
    }
    viewCtx = els.viewCanvas.getContext('2d');
    if (!viewCtx || !analysisCtx) {
      showError('当前浏览器无法初始化画布，请更换 Chrome / Edge 后重试。');
      supported = false;
      updateControls();
      return;
    }
    checkSupport();
    updateControls();
    renderIdle();
    els.startBtn.addEventListener('click', startShare);
    els.stopBtn.addEventListener('click', function () { stopShare('user'); });
    els.roiBtn.addEventListener('click', toggleRoiMode);
    els.roiResetBtn.addEventListener('click', resetRoi);
    els.pauseBtn.addEventListener('click', togglePause);
    els.compactBtn.addEventListener('click', function () {
      autoCompactArmed = false;
      setCompactMode(true);
    });
    els.expandBtn.addEventListener('click', function () {
      autoCompactArmed = false;
      setCompactMode(false);
    });
    els.compactPauseBtn.addEventListener('click', togglePause);
    els.compactStopBtn.addEventListener('click', function () { stopShare('user'); });
    if (els.pipBtn) els.pipBtn.addEventListener('click', togglePip);
    els.viewCanvas.addEventListener('pointerdown', onPointerDown);
    els.viewCanvas.addEventListener('pointermove', onPointerMove);
    els.viewCanvas.addEventListener('pointerup', onPointerUp);
    els.viewCanvas.addEventListener('pointercancel', onPointerUp);
    loadBank();
    loadEngine();
    if (!supported) {
      // 不支持共享时仍把加载状态显示出来，但不启用开始按钮
      updateControls();
    }
  }

  window.addEventListener('pagehide', function () {
    if (previewTimer) {
      clearInterval(previewTimer);
      previewTimer = null;
    }
    if (scanTimer) {
      clearTimeout(scanTimer);
      scanTimer = null;
    }
    if (stream) {
      try { stream.getTracks().forEach(function (track) { track.stop(); }); } catch (e) {}
    }
    if (worker) {
      try { worker.terminate(); } catch (e) {}
      worker = null;
    }
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();

// 聊天物价监控电脑版：共享游戏窗口，只对聊天区域做本机 OCR，解析报价并按 72 小时窗口汇总，可上传云端供小程序同步
(function () {
  'use strict';

  const PC = window.PriceChat;
  const WEB = window.QuizWeb;
  const SCAN_INTERVAL_MS = 1200;
  const VIEW_MAX_SIDE = 1280;
  const ANALYSIS_MIN_WIDTH = 900;
  const ANALYSIS_MAX_WIDTH = 1400;
  const ANALYSIS_MAX_HEIGHT = 1600;
  const AUTO_UPLOAD_INTERVAL_MS = 15 * 60 * 1000;
  const UPLOAD_RETRY_MS = 5 * 60 * 1000;
  const SETTINGS_KEY = 'mh5k_price_chat_settings_v1';
  const STATE_KEY = 'mh5k_price_chat_state_v1';
  const READY_HINT = '物价物品表与 OCR 引擎已就绪。填写区服名称后点击「开始共享屏幕」，共享后框选滚动的聊天区域。';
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
  let worker = null;
  let engineReady = false;
  let knownIndex = null;
  let knownReady = false;
  let toastTimer = null;
  let readyHintShown = false;
  let settings = { server: '', syncUrl: '', syncToken: '' };
  let state = null;
  let uploadTimer = null;
  let nextUploadAt = 0;
  let uploading = false;
  let lastUploadError = '';
  let saveTimer = null;
  let wakeLock = null;
  let summaryTimer = null;

  const analysisCanvas = document.createElement('canvas');
  const analysisCtx = analysisCanvas.getContext('2d', { willReadFrequently: true });

  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  function nowMs() {
    return (window.performance && performance.now) ? performance.now() : Date.now();
  }

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function formatTime(ts) {
    const n = Number(ts);
    if (!Number.isFinite(n) || n <= 0) return '--';
    const d = new Date(n);
    return pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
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
    }, 2400);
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
    if (!els.scanHint) return;
    els.scanHint.textContent = text;
    els.scanHint.className = 'ws-hint' + (tone ? ' is-' + tone : '');
  }

  function setBadge(node, text, kind) {
    if (!node) return;
    node.textContent = text;
    node.className = 'ws-badge' + (kind ? ' is-' + kind : '');
  }

  /* ---------- 设置与状态持久化 ---------- */

  function normalizeSettings(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    return {
      server: String(src.server == null ? '' : src.server).trim().slice(0, 40),
      syncUrl: String(src.syncUrl == null ? '' : src.syncUrl).trim(),
      syncToken: String(src.syncToken == null ? '' : src.syncToken).trim()
    };
  }

  function readInputs() {
    return normalizeSettings({
      server: els.serverInput ? els.serverInput.value : '',
      syncUrl: els.syncUrlInput ? els.syncUrlInput.value : '',
      syncToken: els.syncTokenInput ? els.syncTokenInput.value : ''
    });
  }

  function persistSettings() {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (e) {}
  }

  function persistState() {
    if (!state) return;
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    try { localStorage.setItem(STATE_KEY, JSON.stringify(state)); } catch (e) {}
  }

  function scheduleSaveState() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      saveTimer = null;
      if (!state) return;
      try { localStorage.setItem(STATE_KEY, JSON.stringify(state)); } catch (e) {}
    }, 600);
  }

  function hasData(st) {
    if (!st) return false;
    return (st.totalSamples > 0) || Object.keys(st.items || {}).length > 0;
  }

  function loadInitialData() {
    try {
      const rawSettings = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
      settings = normalizeSettings(rawSettings);
    } catch (e) {
      settings = normalizeSettings(null);
    }
    let rawState = null;
    try {
      rawState = JSON.parse(localStorage.getItem(STATE_KEY) || 'null');
    } catch (e) {
      rawState = null;
    }
    state = PC.normalizeState(rawState, Date.now());
    if (!state.server && settings.server) state.server = settings.server;
    if (!settings.server && state.server) settings.server = state.server;
    if (els.serverInput) els.serverInput.value = settings.server || state.server || '';
    if (els.syncUrlInput) els.syncUrlInput.value = settings.syncUrl || '';
    if (els.syncTokenInput) els.syncTokenInput.value = settings.syncToken || '';
    nextUploadAt = state.lastUploadAt ? state.lastUploadAt + AUTO_UPLOAD_INTERVAL_MS : 0;
  }

  function updateSettingsBadge() {
    if (!els.settingsBadge) return;
    const cfg = readInputs();
    if (!cfg.server) setBadge(els.settingsBadge, '未填写区服', 'is-warn');
    else if (cfg.syncUrl && cfg.syncToken) setBadge(els.settingsBadge, '可云同步', 'is-ok');
    else setBadge(els.settingsBadge, '仅本地监控', '');
  }

  function updateUploadText(prefix) {
    if (!els.uploadState) return;
    const cfg = readInputs();
    const parts = [];
    if (prefix) parts.push(prefix);
    if (state && state.lastUploadAt) parts.push('最近上传成功：' + formatTime(state.lastUploadAt));
    if (lastUploadError) parts.push('最近上传失败：' + lastUploadError);
    if (cfg.syncUrl && cfg.syncToken) parts.push('自动上传已启用（满 72 小时后每 15 分钟上传）');
    else if (cfg.syncUrl) parts.push('缺少同步口令，自动上传未启用');
    else parts.push('尚未配置云同步地址/口令，可先本地监控');
    els.uploadState.textContent = parts.join(' · ');
  }

  function updateControls() {
    if (!els.startBtn) return;
    const canStart = supported && engineReady && knownReady && !streaming;
    els.startBtn.disabled = !canStart;
    els.stopBtn.disabled = !streaming;
    els.roiBtn.disabled = !streaming;
    els.roiResetBtn.disabled = !streaming || isFullRoi() || roiMode;
    els.pauseBtn.disabled = !streaming;
    els.pauseBtn.textContent = paused ? '继续识别' : '暂停识别';
    els.pauseBtn.classList.toggle('is-active', paused);
    els.roiBtn.classList.toggle('is-active', roiMode);
    els.roiBtn.textContent = roiMode ? '拖拽框选聊天区域…' : '框选聊天区域';
    els.streamState.textContent = streaming ? (paused ? '已暂停' : '共享中') : '未开始';
    els.streamState.className = 'ws-badge' + (streaming ? (paused ? ' is-warn' : ' is-live') : '');
    els.stagePlaceholder.hidden = streaming;
    els.viewCanvas.hidden = !streaming;
    els.viewCanvas.classList.toggle('is-roi-mode', roiMode);
    els.roiInfo.textContent = '当前识别区域：' + (isFullRoi()
      ? '整帧（建议框选聊天区域）'
      : Math.round(roi.w * 100) + '% × ' + Math.round(roi.h * 100) + '%（已框选聊天区域）');
    if (els.uploadBtn) els.uploadBtn.disabled = !state || !state.startedAt;
    updateSettingsBadge();
  }

  function handleSaveSettings() {
    const next = readInputs();
    if (!next.server) {
      showError('请先填写区服名称（例如：生日快乐）。');
      toast('请填写区服名称');
      return;
    }
    if (next.syncUrl && !/^https?:\/\/[^\s]+$/i.test(next.syncUrl)) {
      showError('云同步地址格式不正确：需以 http:// 或 https:// 开头。');
      return;
    }
    clearError();
    const oldServer = state && state.server ? state.server : '';
    const restartedAt = streaming ? Date.now() : 0;
    if (oldServer && next.server !== oldServer && hasData(state)) {
      if (!window.confirm('修改区服将清空当前区服「' + oldServer + '」的监控数据，是否继续？')) {
        if (els.serverInput) els.serverInput.value = oldServer;
        updateSettingsBadge();
        return;
      }
      state = PC.createState(next.server, Date.now());
      state.startedAt = restartedAt;
    } else if (!state) {
      state = PC.createState(next.server, Date.now());
      state.startedAt = restartedAt;
    } else if (state.server !== next.server) {
      state = PC.createState(next.server, Date.now());
      state.startedAt = restartedAt;
    } else if (!state.server) {
      state.server = next.server;
    }
    settings = next;
    persistSettings();
    persistState();
    renderSummary();
    updateControls();
    if (next.syncUrl && !next.syncToken) {
      showHint('设置已保存，但还未填写同步口令，自动上传暂时不会生效。', 'warn');
    } else {
      showHint('设置已保存。' + (streaming ? '监控继续运行。' : '可点击「开始共享屏幕」继续监控。'), '');
    }
    toast('设置已保存');
  }

  function prepareStartSettings() {
    const next = readInputs();
    if (!next.server) {
      showError('请先填写区服名称（例如：生日快乐）再开始监控。');
      return false;
    }
    if (next.syncUrl && !/^https?:\/\/[^\s]+$/i.test(next.syncUrl)) {
      showError('云同步地址格式不正确：需以 http:// 或 https:// 开头。');
      return false;
    }
    const oldServer = state && state.server ? state.server : '';
    if (oldServer && next.server !== oldServer && hasData(state)) {
      showError('区服已修改但尚未保存：请先点「保存设置」确认切换区服（会清空旧区服监控数据），再开始监控。');
      return false;
    }
    if (!state) state = PC.createState(next.server, Date.now());
    if (state.server !== next.server) {
      if (!state.server) state.server = next.server;
      else {
        state = PC.createState(next.server, Date.now());
      }
    }
    settings = next;
    persistSettings();
    persistState();
    return true;
  }

  function handleResetData() {
    if (!window.confirm('确定清空当前监控数据吗？将清空 72 小时进度、已记录报价、新物品候选和去重记录，且不可恢复。')) return;
    const server = (state && state.server) || readInputs().server || '';
    state = PC.createState(server, 0);
    if (streaming) state.startedAt = Date.now();
    lastUploadError = '';
    persistState();
    renderSummary();
    updateControls();
    showHint('监控数据已清空。' + (streaming ? '已从当前时间重新计时。' : '重新开始共享后重新计时。'), '');
    toast('监控数据已清空');
  }

  /* ---------- 汇总展示 ---------- */

  function renderSummary() {
    if (!state || !els.windowBadge) return;
    const now = Date.now();
    const summary = PC.summarize(state, now);
    const known = summary.items.filter(function (item) { return item.known; });
    const candidates = summary.items.filter(function (item) { return !item.known; });
    if (!state.startedAt) {
      setBadge(els.windowBadge, '未开始', '');
    } else if (summary.windowFull) {
      setBadge(els.windowBadge, '已满 72 小时，等待同步', 'is-ok');
    } else {
      setBadge(els.windowBadge, '已采集 ' + summary.coverageHours + ' / 72 小时', 'is-live');
    }
    if (els.windowBar) {
      const pct = Math.max(0, Math.min(100, (summary.coverageHours / 72) * 100));
      els.windowBar.style.width = pct.toFixed(1) + '%';
    }
    if (els.statSamples) els.statSamples.textContent = summary.totalSamples + ' 次';
    if (els.statItems) els.statItems.textContent = known.length + ' 种';
    if (els.statCandidates) els.statCandidates.textContent = candidates.length + ' 种';
    if (els.statProgress) els.statProgress.textContent = summary.coverageHours + ' 小时';
    if (els.summaryEmpty) els.summaryEmpty.hidden = summary.items.length > 0;
    if (els.summaryList) {
      els.summaryList.textContent = '';
      const maxRows = 60;
      const rows = summary.items.slice(0, maxRows);
      for (let i = 0; i < rows.length; i++) {
        const item = rows[i];
        const row = document.createElement('div');
        row.className = 'chat-item-row' + (item.known ? '' : ' is-candidate');
        const name = document.createElement('span');
        name.className = 'chat-item-name';
        name.textContent = item.name;
        if (!item.known) {
          const tag = document.createElement('span');
          tag.className = 'chat-item-tag';
          tag.textContent = '候选';
          name.appendChild(tag);
        }
        const prices = document.createElement('span');
        prices.className = 'chat-item-prices';
        prices.appendChild(document.createTextNode('最低 '));
        const low = document.createElement('b');
        low.textContent = String(item.min);
        prices.appendChild(low);
        prices.appendChild(document.createTextNode(' / 最高 ' + item.max + ' 万'));
        const count = document.createElement('span');
        count.className = 'chat-item-count';
        count.textContent = '×' + item.count;
        row.appendChild(name);
        row.appendChild(prices);
        row.appendChild(count);
        els.summaryList.appendChild(row);
      }
    }
    if (els.summaryFoot) {
      let foot = '';
      if (summary.items.length > 60) {
        foot = '仅显示前 60 项，共 ' + summary.items.length + ' 项；完整汇总上传后在小程序里查看。';
      } else if (summary.windowFull) {
        foot = '采集已满 72 小时：在小程序「物价 → 聊天物价同步」刷新并确认后入库。';
      }
      els.summaryFoot.textContent = foot;
      els.summaryFoot.hidden = !foot;
    }
    if (!uploading) updateUploadText('');
  }

  /* ---------- 云端上传 ---------- */

  function uploadSummary(manual) {
    if (uploading) {
      if (manual) toast('正在上传中…');
      return;
    }
    const cfg = readInputs();
    if (!state || !state.startedAt) {
      if (manual) {
        toast('尚未开始采集，请先开始共享屏幕监控');
        showHint('尚未开始采集：请先填写区服、开始共享屏幕并框选聊天区域，有报价样本后再上传。', 'warn');
      }
      return;
    }
    if (!state.server) {
      if (manual) {
        toast('请先填写区服并保存设置');
        showHint('尚未设置区服：请填写区服名称并点击「保存设置」。', 'warn');
      }
      return;
    }
    if (!cfg.syncUrl) {
      if (manual) {
        toast('请先填写云同步地址');
        showHint('尚未填写云同步地址：可先在本地监控，部署 priceChatSync 云函数后把 HTTP 访问地址填到这里。', 'warn');
      }
      return;
    }
    if (!/^https?:\/\/[^\s]+$/i.test(cfg.syncUrl)) {
      if (manual) showHint('云同步地址格式不正确：需以 http:// 或 https:// 开头。', 'warn');
      return;
    }
    if (!cfg.syncToken) {
      if (manual) {
        toast('请填写同步口令');
        showHint('请填写同步口令：需与云函数环境变量 PRICE_SYNC_TOKEN 一致。', 'warn');
      }
      return;
    }
    const summary = PC.summarize(state, Date.now());
    if (!manual && !summary.windowFull) return;
    if (!summary.items.length) {
      if (manual) {
        toast('尚无报价样本可上传');
        showHint('尚无报价样本：请框选聊天区域并等待识别到包含价格的聊天行。', 'warn');
      }
      return;
    }
    if (typeof fetch !== 'function') {
      if (manual) showHint('当前浏览器不支持 fetch，无法上传汇总。', 'warn');
      return;
    }
    uploading = true;
    lastUploadError = '';
    if (els.uploadState) els.uploadState.textContent = manual ? '正在上传汇总…' : '定时上传中…';
    const payload = { action: 'upload', token: cfg.syncToken, report: summary };
    fetch(cfg.syncUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify(payload),
      cache: 'no-store'
    }).then(function (res) {
      return res.text().then(function (text) {
        let data = null;
        try { data = JSON.parse(text); } catch (e) { data = null; }
        if (!res.ok || !data || data.ok !== true) {
          throw new Error((data && data.message) || ('HTTP ' + res.status));
        }
        return data;
      });
    }).then(function () {
      uploading = false;
      const doneAt = Date.now();
      state.lastUploadAt = doneAt;
      nextUploadAt = doneAt + AUTO_UPLOAD_INTERVAL_MS;
      persistState();
      renderSummary();
      if (manual) {
        toast('汇总已上传');
        showHint('汇总已上传云端：' + summary.items.length + ' 项，已采集 ' + summary.coverageHours + ' 小时' +
          (summary.windowFull ? '（已满 72 小时，可到小程序同步入库）' : '（未满 72 小时，小程序暂不可入库）') + '。', '');
      }
    }).catch(function (err) {
      uploading = false;
      nextUploadAt = Date.now() + UPLOAD_RETRY_MS;
      const msg = (err && err.message) || '网络错误';
      lastUploadError = msg;
      updateUploadText('');
      if (manual) {
        showHint('上传汇总失败：' + msg + '。请检查云同步地址、同步口令、云数据库集合和网络后重试。', 'warn');
        toast('上传失败');
      }
    });
  }

  function startUploadLoop() {
    if (uploadTimer) clearInterval(uploadTimer);
    uploadTimer = setInterval(function () {
      if (uploading || !state || !state.startedAt) return;
      if (!state.items || !Object.keys(state.items).length) return;
      if (Date.now() < nextUploadAt) return;
      const cfg = readInputs();
      if (!cfg.syncUrl || !cfg.syncToken) return;
      uploadSummary(false);
    }, 60000);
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
      const label = paused ? '聊天区域（已暂停）' : '聊天区域';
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
      showHint('框选区域太小，请重新拖拽框选完整的聊天/世界频道面板。', 'warn');
      drawView();
      return;
    }
    roi = { x: x0 / W, y: y0 / H, w: (x1 - x0) / W, h: (y1 - y0) / H };
    roiMode = false;
    generation += 1;
    updateControls();
    showHint('已设定聊天区域，只识别框内滚动的聊天文字；识别到的报价会自动汇总到右侧。', '');
    drawView();
    queueScan(0);
  }

  function onPointerCancel() {
    releaseDrag();
    drawView();
  }

  function toggleRoiMode() {
    if (!streaming) return;
    roiMode = !roiMode;
    releaseDrag();
    updateControls();
    if (roiMode) {
      showHint('在共享画面上按住并拖拽，只框住滚动的聊天/世界频道面板（频道名与聊天文字）；框得越贴合，识别越快越准。', 'warn');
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
    generation += 1;
    updateControls();
    showHint('已恢复整帧识别。整帧文字多时识别更慢且易受界面干扰，建议仍框选聊天区域。', 'warn');
    drawView();
    queueScan(0);
  }

  /* ---------- OCR 扫描与报价入库 ---------- */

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
    showHint('识别引擎运行出错，已暂停自动识别；已记录的数据保留。', 'warn');
  }

  function updateFrameQuotes(quotes) {
    if (!els.frameQuotes) return;
    if (!quotes || !quotes.length) {
      els.frameQuotes.hidden = true;
      els.frameQuotes.textContent = '';
      return;
    }
    const seen = Object.create(null);
    const parts = [];
    for (let i = 0; i < quotes.length; i++) {
      const q = quotes[i];
      const key = q.name + '|' + q.price;
      if (seen[key]) continue;
      seen[key] = true;
      parts.push((q.known ? '' : '[候选]') + q.name + ' ' + q.price + ' 万');
    }
    els.frameQuotes.textContent = '本帧识别到 ' + quotes.length + ' 条报价：' + parts.join(' ｜ ');
    els.frameQuotes.hidden = false;
  }

  function processRecognition(data, frame, elapsed) {
    const extracted = WEB.extractText(data, frame.imageData, { filterColors: true });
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
    const quotes = PC.extractQuotesFromText(extracted.text, knownIndex);
    updateFrameQuotes(quotes);
    if (!quotes.length || !state) return;
    if (!state.startedAt) state.startedAt = Date.now();
    const res = PC.addQuotes(state, quotes, Date.now());
    if (res.added > 0) {
      scheduleSaveState();
      renderSummary();
    }
  }

  async function scanTick() {
    if (!streaming || paused) return;
    if (scanning) {
      queueScan(120);
      return;
    }
    if (!worker || !els.sourceVideo || els.sourceVideo.readyState < 2) {
      queueScan(250);
      return;
    }
    if (roiMode || roiDrag) {
      queueScan(200);
      return;
    }
    const frame = grabAnalysisFrame();
    if (!frame) {
      queueScan(250);
      return;
    }
    const token = generation;
    scanning = true;
    setBadge(els.scanStats, '识别中…', '');
    const t0 = nowMs();
    let data = null;
    let failure = null;
    try {
      const out = await worker.recognize(frame.canvas, {}, { text: true, blocks: true });
      data = out && out.data;
    } catch (e) {
      failure = e;
    }
    const elapsed = Math.max(1, Math.round(nowMs() - t0));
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

  /* ---------- 屏幕常亮 ---------- */

  function updateWakeNote(active) {
    if (!els.wakeNote) return;
    if (active) {
      els.wakeNote.textContent = '屏幕常亮已开启。请保持本页面所在浏览器窗口打开且不要最小化；电脑睡眠需在系统电源设置里设为「从不」。';
    } else if (!navigator.wakeLock || typeof navigator.wakeLock.request !== 'function') {
      els.wakeNote.textContent = '当前浏览器未提供屏幕常亮，请保持页面可见、电脑接通电源并关闭系统睡眠，不要最小化浏览器。';
    } else {
      els.wakeNote.textContent = '屏幕常亮未开启（共享开始后会自动尝试开启）。';
    }
  }

  async function requestWakeLock() {
    if (!navigator.wakeLock || typeof navigator.wakeLock.request !== 'function') {
      updateWakeNote(false);
      return;
    }
    try {
      wakeLock = await navigator.wakeLock.request('screen');
      updateWakeNote(true);
      wakeLock.addEventListener('release', function () {
        wakeLock = null;
        if (streaming) updateWakeNote(false);
      });
    } catch (e) {
      wakeLock = null;
      updateWakeNote(false);
    }
  }

  function releaseWakeLock() {
    if (wakeLock) {
      try { wakeLock.release(); } catch (e) {}
      wakeLock = null;
    }
  }

  /* ---------- 共享屏幕启停 ---------- */

  function stopPreviewLoop() {
    if (previewTimer) {
      clearInterval(previewTimer);
      previewTimer = null;
    }
  }

  function startPreviewLoop() {
    stopPreviewLoop();
    previewTimer = setInterval(function () {
      if (streaming) drawView();
    }, 100);
  }

  function stopShare(reason) {
    const hadStream = !!stream || streaming;
    streaming = false;
    paused = false;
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
    roiMode = false;
    releaseDrag();
    releaseWakeLock();
    persistState();
    if (viewCtx && els.viewCanvas) viewCtx.clearRect(0, 0, els.viewCanvas.width, els.viewCanvas.height);
    if (els.ocrText) els.ocrText.textContent = '尚未识别';
    if (els.noiseNote) els.noiseNote.hidden = true;
    if (els.frameQuotes) {
      els.frameQuotes.hidden = true;
      els.frameQuotes.textContent = '';
    }
    if (els.scanStats) setBadge(els.scanStats, '未开始', '');
    if (els.wakeNote) els.wakeNote.textContent = '';
    updateControls();
    renderSummary();
    if (hadStream) {
      showHint(reason === 'ended'
        ? '屏幕共享已结束（浏览器或系统停止了共享）。已记录的汇总保留，重新点击「开始共享屏幕」可继续采集。'
        : '屏幕共享已停止。已记录的汇总保留，重新点击「开始共享屏幕」可继续采集。', '');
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
    if (!engineReady || !knownReady) {
      showHint('物价物品表或 OCR 引擎还在加载，请稍候几秒再开始共享。', 'warn');
      return;
    }
    if (!prepareStartSettings()) return;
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
    if (!state) state = PC.createState(settings.server, Date.now());
    if (!state.server) state.server = settings.server;
    if (!state.startedAt) state.startedAt = Date.now();
    persistState();
    streaming = true;
    paused = false;
    roi = { x: 0, y: 0, w: 1, h: 1 };
    roiMode = false;
    releaseDrag();
    setupViewSize();
    updateControls();
    renderSummary();
    showHint('屏幕共享已开始。请点「框选聊天区域」，只框住滚动的聊天/世界频道面板；不框选则识别整帧。', 'warn');
    drawView();
    startPreviewLoop();
    requestWakeLock();
    startUploadLoop();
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
      showHint('已暂停识别，72 小时窗口计时继续；点「继续识别」恢复自动识别。', '');
    } else {
      showHint('已继续识别，正在读取聊天文字…', '');
      queueScan(150);
    }
    updateControls();
    drawView();
  }

  /* ---------- 物品表与 OCR 引擎加载 ---------- */

  function onReadyStateChange() {
    updateControls();
    if (!streaming && engineReady && knownReady && supported && !readyHintShown) {
      readyHintShown = true;
      showHint(READY_HINT, '');
    }
  }

  function loadKnown() {
    let url = 'price-known.json';
    try { url = new URL('price-known.json', location.href).href; } catch (e) {}
    fetch(url, { cache: 'force-cache' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (raw) {
        knownIndex = PC.buildKnownIndex(raw);
        if (!knownIndex.list.length) throw new Error('物价物品表为空');
        knownReady = true;
        setBadge(els.knownBadge, '物价物品表 ' + knownIndex.list.length + ' 种', 'is-ok');
        onReadyStateChange();
      })
      .catch(function (err) {
        knownReady = false;
        setBadge(els.knownBadge, '物价物品表加载失败', 'is-warn');
        showError('物价物品表加载失败（' + ((err && err.message) || '网络错误') + '）。请确认 price-known.json 已与页面一起上传到同一目录，然后刷新重试。');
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
      showError('OCR 组件未加载。请确认 tesseract.min.js 与 chat.html 位于同一目录并一起上传。');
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
      showError('当前浏览器或访问方式不支持屏幕共享。请使用最新版 Chrome / Edge，并通过 HTTPS 或 http://localhost 打开本页面（直接双击 chat.html 以 file:// 打开通常无法调用屏幕共享）。');
    }
  }

  function init() {
    els = {
      toast: document.getElementById('toast'),
      errorBox: document.getElementById('errorBox'),
      startBtn: document.getElementById('startBtn'),
      stopBtn: document.getElementById('stopBtn'),
      roiBtn: document.getElementById('roiBtn'),
      roiResetBtn: document.getElementById('roiResetBtn'),
      pauseBtn: document.getElementById('pauseBtn'),
      sourceVideo: document.getElementById('sourceVideo'),
      viewCanvas: document.getElementById('viewCanvas'),
      stagePlaceholder: document.getElementById('stagePlaceholder'),
      streamState: document.getElementById('streamState'),
      scanHint: document.getElementById('scanHint'),
      roiInfo: document.getElementById('roiInfo'),
      wakeNote: document.getElementById('wakeNote'),
      knownBadge: document.getElementById('knownBadge'),
      ocrBadge: document.getElementById('ocrBadge'),
      serverInput: document.getElementById('serverInput'),
      syncUrlInput: document.getElementById('syncUrlInput'),
      syncTokenInput: document.getElementById('syncTokenInput'),
      settingsBadge: document.getElementById('settingsBadge'),
      saveSettingsBtn: document.getElementById('saveSettingsBtn'),
      uploadBtn: document.getElementById('uploadBtn'),
      resetDataBtn: document.getElementById('resetDataBtn'),
      uploadState: document.getElementById('uploadState'),
      windowBadge: document.getElementById('windowBadge'),
      windowBar: document.getElementById('windowBar'),
      statSamples: document.getElementById('statSamples'),
      statItems: document.getElementById('statItems'),
      statCandidates: document.getElementById('statCandidates'),
      statProgress: document.getElementById('statProgress'),
      summaryEmpty: document.getElementById('summaryEmpty'),
      summaryList: document.getElementById('summaryList'),
      summaryFoot: document.getElementById('summaryFoot'),
      ocrText: document.getElementById('ocrText'),
      scanStats: document.getElementById('scanStats'),
      noiseNote: document.getElementById('noiseNote'),
      frameQuotes: document.getElementById('frameQuotes')
    };
    loadInitialData();
    viewCtx = els.viewCanvas ? els.viewCanvas.getContext('2d') : null;

    if (els.startBtn) els.startBtn.addEventListener('click', startShare);
    if (els.stopBtn) els.stopBtn.addEventListener('click', function () { stopShare('user'); });
    if (els.pauseBtn) els.pauseBtn.addEventListener('click', togglePause);
    if (els.roiBtn) els.roiBtn.addEventListener('click', toggleRoiMode);
    if (els.roiResetBtn) els.roiResetBtn.addEventListener('click', resetRoi);
    if (els.saveSettingsBtn) els.saveSettingsBtn.addEventListener('click', handleSaveSettings);
    if (els.uploadBtn) els.uploadBtn.addEventListener('click', function () { uploadSummary(true); });
    if (els.resetDataBtn) els.resetDataBtn.addEventListener('click', handleResetData);
    [els.serverInput, els.syncUrlInput, els.syncTokenInput].forEach(function (node) {
      if (node) node.addEventListener('input', function () {
        updateSettingsBadge();
        if (!uploading) updateUploadText('');
      });
    });
    if (els.viewCanvas) {
      els.viewCanvas.addEventListener('pointerdown', onPointerDown);
      els.viewCanvas.addEventListener('pointermove', onPointerMove);
      els.viewCanvas.addEventListener('pointerup', onPointerUp);
      els.viewCanvas.addEventListener('pointercancel', onPointerCancel);
    }
    window.addEventListener('beforeunload', function () { persistState(); });
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && streaming) {
        if (!wakeLock) requestWakeLock();
        renderSummary();
      }
    });

    updateControls();
    renderSummary();
    updateUploadText('');
    updateWakeNote(false);
    checkSupport();
    loadKnown();
    loadEngine();
    startUploadLoop();
    if (summaryTimer) clearInterval(summaryTimer);
    summaryTimer = setInterval(function () {
      if (document.hidden) return;
      renderSummary();
    }, 15000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();

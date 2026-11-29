/*
 * app.js — 画面遷移と全体の流れ
 * ホーム → パーツ選択 → 撮影 → 検出結果
 */
(function () {
  'use strict';

  const { SHAPES, COLORS, shapeIcon } = window.LF_PARTS;
  const DETECT_MAX_SIDE = 1200; // 検出処理に使う画像の長辺（速さと精度のバランス）
  const STORAGE_KEY = 'lf:lastSelection';

  const $ = (id) => document.getElementById(id);
  const state = { shapeId: null, colorId: null, photo: null, result: null };

  // ---------- 保存（前回の選択を覚える） ----------
  function loadSelection() {
    try {
      const s = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
      if (SHAPES.some((x) => x.id === s.shapeId)) state.shapeId = s.shapeId;
      if (COLORS.some((x) => x.id === s.colorId)) state.colorId = s.colorId;
    } catch (e) { /* 保存できない環境でも動作を続ける */ }
  }
  function saveSelection() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ shapeId: state.shapeId, colorId: state.colorId })); } catch (e) {}
  }

  const shape = () => SHAPES.find((s) => s.id === state.shapeId);
  const color = () => COLORS.find((c) => c.id === state.colorId);
  const targetName = () => (shape() && color() ? `${color().name}の${shape().name}` : '—');

  // ---------- 画面遷移 ----------
  function show(name) {
    document.querySelectorAll('.screen').forEach((el) => el.classList.toggle('is-active', el.id === 'screen-' + name));
    if (name !== 'camera') window.LF_CAMERA.stop();
    if (name === 'select') renderSelect();
    if (name === 'camera') enterCamera();
    window.scrollTo(0, 0);
  }

  document.addEventListener('click', (e) => {
    const go = e.target.closest('[data-go]');
    if (go) show(go.dataset.go);
  });

  // ---------- 画面2：パーツ選択 ----------
  function buildSelect() {
    const shapeList = $('shape-list');
    shapeList.innerHTML = SHAPES.map((s) => `
      <button class="shape-card" role="radio" data-shape="${s.id}">
        <span class="shape-icon">${shapeIcon(s)}</span>
        <span class="shape-name">${s.name}</span>
        <span class="shape-sub">${s.sub}</span>
      </button>`).join('');
    shapeList.addEventListener('click', (e) => {
      const b = e.target.closest('[data-shape]');
      if (!b) return;
      state.shapeId = b.dataset.shape;
      saveSelection();
      renderSelect();
    });

    const colorList = $('color-list');
    colorList.innerHTML = COLORS.map((c) => `
      <button class="color-chip" role="radio" data-color="${c.id}">
        <span class="swatch" style="--c:${c.hex}"></span><span>${c.name}</span>
      </button>`).join('');
    colorList.addEventListener('click', (e) => {
      const b = e.target.closest('[data-color]');
      if (!b) return;
      state.colorId = b.dataset.color;
      saveSelection();
      renderSelect();
    });

    $('btn-to-camera').addEventListener('click', () => show('camera'));
  }

  function renderSelect() {
    const c = color();
    document.querySelectorAll('[data-shape]').forEach((b) => {
      const on = b.dataset.shape === state.shapeId;
      b.classList.toggle('is-selected', on);
      b.setAttribute('aria-checked', on);
      const s = SHAPES.find((x) => x.id === b.dataset.shape);
      b.querySelector('.shape-icon').innerHTML = shapeIcon(s, c && c.hex);
    });
    document.querySelectorAll('[data-color]').forEach((b) => {
      const on = b.dataset.color === state.colorId;
      b.classList.toggle('is-selected', on);
      b.setAttribute('aria-checked', on);
    });
    const s = shape();
    $('selected-icon').innerHTML = s ? shapeIcon(s, c && c.hex) : '';
    $('selected-name').textContent = s && c ? targetName() : (s ? `${s.name}（色を選んでください）` : c ? `${c.name}（形状を選んでください）` : '形状と色を選んでください');
    $('btn-to-camera').disabled = !(s && c);
  }

  // ---------- 画面3：撮影 ----------
  function setCameraMode(mode, message) {
    const review = mode === 'review';
    $('video').classList.toggle('is-hidden', review || mode === 'error');
    $('preview').classList.toggle('is-hidden', !review);
    $('guide').classList.toggle('is-hidden', review || mode === 'error');
    $('tips').classList.toggle('is-hidden', review);
    $('controls-live').classList.toggle('is-hidden', review);
    $('controls-review').classList.toggle('is-hidden', !review);
    $('btn-shutter').disabled = mode !== 'live';
    const msg = $('camera-message');
    msg.classList.toggle('is-hidden', !message);
    msg.textContent = message || '';
  }

  async function enterCamera() {
    if (!shape() || !color()) { show('select'); return; }
    $('camera-target').textContent = targetName();
    state.photo = null;
    setCameraMode('starting');
    try {
      await window.LF_CAMERA.start($('video'));
      setCameraMode('live');
    } catch (err) {
      const denied = err && (err.name === 'NotAllowedError' || err.name === 'SecurityError');
      setCameraMode('error', denied
        ? 'カメラの使用が許可されていません。下の「標準カメラ」で撮影するか、設定アプリ → Safari → カメラ で許可してください。'
        : 'アプリ内カメラを起動できませんでした。下の「標準カメラ」または「写真を選ぶ」をお使いください。');
    }
  }

  function showPreview(canvas) {
    window.LF_CAMERA.stop();
    state.photo = canvas;
    const pv = $('preview');
    pv.width = canvas.width;
    pv.height = canvas.height;
    pv.getContext('2d').drawImage(canvas, 0, 0);
    setCameraMode('review');
  }

  function buildCamera() {
    $('btn-shutter').addEventListener('click', () => {
      try { showPreview(window.LF_CAMERA.capture($('video'))); }
      catch (e) { setCameraMode('live', e.message); }
    });
    const onFile = async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try { showPreview(await window.LF_CAMERA.fromFile(file)); }
      catch (err) { setCameraMode('error', err.message); }
    };
    $('file-input').addEventListener('change', onFile);
    $('file-capture').addEventListener('change', onFile);
    $('btn-retake').addEventListener('click', () => enterCamera());
    $('btn-search').addEventListener('click', runDetection);
  }

  // ---------- 検出 ----------
  function runDetection() {
    if (!state.photo) return;
    $('busy').classList.remove('is-hidden');
    // 画面に「探しています…」を描画してから重い処理を始める
    setTimeout(() => {
      try {
        const src = state.photo;
        const scale = Math.min(1, DETECT_MAX_SIDE / Math.max(src.width, src.height));
        const small = document.createElement('canvas');
        small.width = Math.round(src.width * scale);
        small.height = Math.round(src.height * scale);
        const ctx = small.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(src, 0, 0, small.width, small.height);
        const data = ctx.getImageData(0, 0, small.width, small.height);
        const result = window.LF_DETECTOR.detect(data, shape(), color());
        result.scale = 1 / scale;
        state.result = result;
        renderResult();
        show('result');
      } catch (e) {
        alertBox('検出中にエラーが発生しました：' + e.message);
      } finally {
        $('busy').classList.add('is-hidden');
      }
    }, 50);
  }

  function alertBox(msg) {
    setCameraMode('review', msg);
  }

  // ---------- 画面4：検出結果 ----------
  function renderResult() {
    const r = state.result;
    const c = color();
    $('result-icon').innerHTML = shapeIcon(shape(), c.hex);
    $('result-target').textContent = targetName();
    $('result-number').textContent = r.matchCount;
    $('result-hold').textContent = r.holdCount > 0 ? `判定保留：${r.holdCount}個（形状を確信できない候補）` : '';
    $('result-engine').textContent = r.engineLabel;
    $('result-notes').innerHTML = r.notes.map((n) => `<li>${n}</li>`).join('');
    $('result-empty').classList.toggle('is-hidden', r.matchCount > 0);
    const toggle = $('toggle-hold');
    toggle.disabled = r.holdCount === 0;
    toggle.checked = r.matchCount === 0 && r.holdCount > 0 && shape().mode !== 'aspect';
    drawResult();
  }

  function drawResult() {
    const r = state.result;
    const photo = state.photo;
    const canvas = $('result-canvas');
    canvas.width = photo.width;
    canvas.height = photo.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(photo, 0, 0);

    const showHold = $('toggle-hold').checked;
    const k = r.scale;
    const lw = Math.max(3, Math.round(photo.width / 300));
    const fontSize = Math.max(16, Math.round(photo.width / 45));
    const hi = color().id === 'yellow' ? '#2EE6FF' : '#FFD400';
    let n = 0;

    r.items.forEach((it) => {
      if (it.status === 'hold' && !showHold) return;
      const pts = it.corners.map(([x, y]) => [x * k, y * k]);
      // 枠を少し外側に広げて、パーツが隠れないようにする
      const cx = it.cx * k, cy = it.cy * k, grow = 1.18;
      const poly = pts.map(([x, y]) => [cx + (x - cx) * grow, cy + (y - cy) * grow]);
      ctx.beginPath();
      poly.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      ctx.setLineDash(it.status === 'hold' ? [lw * 3, lw * 2] : []);
      ctx.lineWidth = lw + 3;
      ctx.strokeStyle = 'rgba(0,0,0,.65)';
      ctx.stroke();
      ctx.lineWidth = lw;
      ctx.strokeStyle = it.status === 'hold' ? '#FFFFFF' : hi;
      ctx.stroke();
      ctx.setLineDash([]);

      // ラベル（番号と信頼度）
      const label = it.status === 'hold' ? `保留 ${Math.round(it.confidence * 100)}%` : `${++n}  ${Math.round(it.confidence * 100)}%`;
      ctx.font = `700 ${fontSize}px -apple-system, "Hiragino Sans", sans-serif`;
      const tw = ctx.measureText(label).width + fontSize * 0.6;
      const top = Math.min(...poly.map((p) => p[1]));
      const lx = Math.max(0, Math.min(canvas.width - tw, cx - tw / 2));
      const ly = Math.max(0, top - fontSize * 1.4);
      ctx.fillStyle = it.status === 'hold' ? 'rgba(255,255,255,.92)' : hi;
      ctx.fillRect(lx, ly, tw, fontSize * 1.3);
      ctx.fillStyle = '#111';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, lx + fontSize * 0.3, ly + fontSize * 0.66);
    });
  }

  // 元の写真（枠なし）を保存。iPhoneでは共有シートから「画像を保存」を選ぶ
  function savePhoto() {
    if (!state.photo) return;
    state.photo.toBlob(async (blob) => {
      if (!blob) return;
      const name = 'lego-finder-' + new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19) + '.jpg';
      const file = new File([blob], name, { type: 'image/jpeg' });
      try {
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file] });
          return;
        }
      } catch (e) {
        if (e && e.name === 'AbortError') return; // ユーザーがキャンセル
      }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    }, 'image/jpeg', 0.92);
  }

  // ---------- 起動 ----------
  function init() {
    loadSelection();
    buildSelect();
    buildCamera();
    $('toggle-hold').addEventListener('change', drawResult);
    $('btn-save-photo').addEventListener('click', savePhoto);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) window.LF_CAMERA.stop();
      else if ($('screen-camera').classList.contains('is-active') && !state.photo) enterCamera();
    });
    if ('serviceWorker' in navigator && location.protocol === 'https:') {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
  }

  init();
})();

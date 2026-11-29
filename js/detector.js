/*
 * detector.js — 簡易検出エンジン（第1〜2段階用）
 *
 * これは「AIによる物体検出」ではありません。
 * 色（HSV）で候補領域を抜き出し、真上から見た縦横比と四角さだけで
 * 形状が合っていそうかを点数化する、画像特徴ベースの簡易検出です。
 *
 * 将来 OpenCV.js や TensorFlow.js のモデルに差し替えるときは、
 * 同じ形の結果（detect の戻り値）を返す別エンジンを作り、
 * LF_DETECTOR.engines に登録して app.js 側の使用エンジン名を変えるだけで済みます。
 *
 * 戻り値:
 * {
 *   engine: 'simple-color-shape',
 *   engineLabel: '簡易検出（色＋形）',
 *   items: [{ status: 'match'|'hold', confidence: 0〜1, cx, cy, length, width, angle, corners:[[x,y]x4], reason }],
 *   matchCount, holdCount, notes: [文字列], width, height
 * }
 * 座標はすべて入力画像のピクセル座標です。
 */
(function (global) {
  'use strict';

  const MATCH_THRESHOLD = 0.55; // これ以上なら「検出」として枠を表示
  const HOLD_THRESHOLD = 0.15;  // これ以上なら「判定保留」候補に残す

  function rgbToHsv(r, g, b) {
    const max = r > g ? (r > b ? r : b) : (g > b ? g : b);
    const min = r < g ? (r < b ? r : b) : (g < b ? g : b);
    const d = max - min;
    let h = 0;
    if (d !== 0) {
      if (max === r) h = 60 * (((g - b) / d) % 6);
      else if (max === g) h = 60 * ((b - r) / d + 2);
      else h = 60 * ((r - g) / d + 4);
      if (h < 0) h += 360;
    }
    return [h, max === 0 ? 0 : d / max, max / 255];
  }

  // 3×3 の膨張（dilate）/ 収縮（erode）。横→縦の2回に分けて高速化
  function morph(src, w, h, isDilate) {
    const tmp = new Uint8Array(w * h);
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const a = src[row + (x > 0 ? x - 1 : x)], b = src[row + x], c = src[row + (x < w - 1 ? x + 1 : x)];
        tmp[row + x] = isDilate ? (a | b | c) : (a & b & c);
      }
    }
    for (let y = 0; y < h; y++) {
      const up = (y > 0 ? y - 1 : y) * w, mid = y * w, dn = (y < h - 1 ? y + 1 : y) * w;
      for (let x = 0; x < w; x++) {
        const a = tmp[up + x], b = tmp[mid + x], c = tmp[dn + x];
        out[mid + x] = isDilate ? (a | b | c) : (a & b & c);
      }
    }
    return out;
  }

  function repeat(mask, w, h, isDilate, n) {
    let m = mask;
    for (let i = 0; i < n; i++) m = morph(m, w, h, isDilate);
    return m;
  }

  // 連結成分ごとに面積・重心・共分散を集計
  function components(mask, w, h) {
    const labels = new Int32Array(w * h);
    const stack = new Int32Array(w * h);
    const comps = [];
    let next = 1;
    for (let start = 0; start < w * h; start++) {
      if (!mask[start] || labels[start]) continue;
      let sp = 0;
      stack[sp++] = start;
      labels[start] = next;
      let n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
      let minX = w, minY = h, maxX = 0, maxY = 0;
      while (sp > 0) {
        const p = stack[--sp];
        const x = p % w, y = (p - x) / w;
        n++; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (x > 0 && mask[p - 1] && !labels[p - 1]) { labels[p - 1] = next; stack[sp++] = p - 1; }
        if (x < w - 1 && mask[p + 1] && !labels[p + 1]) { labels[p + 1] = next; stack[sp++] = p + 1; }
        if (y > 0 && mask[p - w] && !labels[p - w]) { labels[p - w] = next; stack[sp++] = p - w; }
        if (y < h - 1 && mask[p + w] && !labels[p + w]) { labels[p + w] = next; stack[sp++] = p + w; }
      }
      comps.push({ n, sx, sy, sxx, syy, sxy, minX, minY, maxX, maxY });
      next++;
    }
    return comps;
  }

  // 主成分分析で「回転した長方形」として近似する
  function fitRect(c) {
    const mx = c.sx / c.n, my = c.sy / c.n;
    const a = c.sxx / c.n - mx * mx;
    const b = c.sxy / c.n - mx * my;
    const d = c.syy / c.n - my * my;
    const tr = (a + d) / 2;
    const disc = Math.sqrt(Math.max(0, ((a - d) / 2) ** 2 + b * b));
    const l1 = tr + disc, l2 = Math.max(tr - disc, 1e-6);
    const angle = 0.5 * Math.atan2(2 * b, a - d);
    // 一様な長方形の分散は 辺長²/12
    const length = Math.sqrt(12 * l1), width = Math.sqrt(12 * l2);
    const ca = Math.cos(angle), sa = Math.sin(angle);
    const hl = length / 2, hw = width / 2;
    const corners = [[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]].map(([u, v]) => [mx + u * ca - v * sa, my + u * sa + v * ca]);
    return { cx: mx, cy: my, length, width, angle, corners, aspect: length / Math.max(width, 1e-6), fill: c.n / Math.max(length * width, 1) };
  }

  const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

  function simpleDetect(imageData, shape, color) {
    const { width: w, height: h, data } = imageData;
    const N = w * h;
    const notes = [];

    // 1. 色マスク
    let mask = new Uint8Array(N);
    let colorPixels = 0;
    for (let i = 0, p = 0; i < N; i++, p += 4) {
      const [hh, ss, vv] = rgbToHsv(data[p], data[p + 1], data[p + 2]);
      if (color.test(hh, ss, vv)) { mask[i] = 1; colorPixels++; }
    }

    // 2. ノイズ除去：クロージング（ポッチの反射の穴埋め）→ オープニング（小さな点を除去）
    const r = Math.max(1, Math.round(Math.max(w, h) / 400));
    mask = repeat(repeat(mask, w, h, true, r), w, h, false, r);
    mask = repeat(repeat(mask, w, h, false, r), w, h, true, r);

    // 3. 連結成分 → 候補
    const minArea = N * 0.0004;
    const maxArea = N * 0.15;
    let tooBig = 0;
    const items = [];
    for (const c of components(mask, w, h)) {
      if (c.n < minArea) continue;
      if (c.n > maxArea) { tooBig++; continue; }
      const touchesEdge = c.minX <= 1 || c.minY <= 1 || c.maxX >= w - 2 || c.maxY >= h - 2;
      const rect = fitRect(c);
      const rectScore = clamp01((rect.fill - 0.55) / 0.35); // 1に近いほど長方形らしい

      let confidence, status, reason;
      if (shape.mode !== 'aspect') {
        confidence = 0.3 * rectScore;
        status = 'hold';
        reason = '色は一致。形状は簡易検出では判定できません';
      } else {
        const dev = Math.log(rect.aspect / shape.aspect);
        const shapeScore = Math.exp(-(dev * dev) / (2 * 0.16 * 0.16));
        confidence = shapeScore * rectScore;
        if (touchesEdge) { confidence *= 0.5; }
        if (confidence >= MATCH_THRESHOLD) {
          status = 'match';
          reason = '色と縦横比が一致';
        } else if (confidence >= HOLD_THRESHOLD || (rect.fill < 0.55 && shapeScore > 0.3)) {
          status = 'hold';
          reason = rect.fill < 0.55 ? '形が崩れています（重なり・影の可能性）' : '縦横比が近いものの確信できません';
          if (touchesEdge) reason = '画像の端で切れています';
        } else {
          continue; // 明らかに形が違うものは除外
        }
      }
      items.push({ status, confidence: Math.round(confidence * 100) / 100, reason, area: c.n,
        cx: rect.cx, cy: rect.cy, length: rect.length, width: rect.width, angle: rect.angle, corners: rect.corners });
    }

    items.sort((a, b) => b.confidence - a.confidence);
    const matchCount = items.filter((i) => i.status === 'match').length;
    const holdCount = items.length - matchCount;

    if (shape.mode !== 'aspect') notes.push(`「${shape.name}」は簡易検出では形状を判定できないため、色が一致した候補をすべて判定保留にしています。`);
    if (shape.kind === 'brick' || shape.kind === 'plate') notes.push('真上からの写真では、ブロックとプレートの違い（高さ）は区別できません。');
    if (shape.id === 'brick2x4' || shape.id === 'plate2x4' || shape.id === 'plate1x2') notes.push('2×4と1×2は縦横比が同じため、大きさの違いはまだ判定していません。');
    if (tooBig > 0) notes.push(`「${color.name}」の大きな領域があり除外しました。トレーや背景が同じ色だと検出できません。`);
    if (colorPixels < N * 0.0005) notes.push(`写真の中に「${color.name}」の色がほとんど見つかりませんでした。`);

    return { engine: 'simple-color-shape', engineLabel: '簡易検出（色＋形）', items, matchCount, holdCount, notes, width: w, height: h };
  }

  global.LF_DETECTOR = {
    engines: { 'simple-color-shape': simpleDetect },
    defaultEngine: 'simple-color-shape',
    detect(imageData, shape, color, engineName) {
      const fn = this.engines[engineName || this.defaultEngine];
      if (!fn) throw new Error('検出エンジンが見つかりません: ' + engineName);
      return fn(imageData, shape, color);
    },
    _internal: { rgbToHsv, fitRect }
  };
})(typeof window !== 'undefined' ? window : globalThis);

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
    return { comps, labels };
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

  // 面積が最小になる向きの外接長方形を求めて、四角さを測る（円や欠けた形を見分けるため）
  // 正方形は主成分の向きが定まらないので、0〜90°を5°刻みで試す
  function measureExtents(cands, labels, w) {
    const byLabel = new Map();
    for (const c of cands) { c.px = []; byLabel.set(c.label, c); }
    for (let p = 0; p < labels.length; p++) {
      const l = labels[p];
      if (!l) continue;
      const c = byLabel.get(l);
      if (c) c.px.push(p);
    }
    for (const c of cands) {
      const r = c.rect;
      const xs = new Float32Array(c.px.length), ys = new Float32Array(c.px.length);
      c.px.forEach((p, i) => { xs[i] = p % w - r.cx; ys[i] = (p - (p % w)) / w - r.cy; });
      let best = null;
      const angles = [r.angle];
      for (let d = 0; d < 90; d += 5) angles.push((d * Math.PI) / 180);
      for (const ang of angles) {
        const ca = Math.cos(ang), sa = Math.sin(ang);
        let uMin = Infinity, uMax = -Infinity, vMin = Infinity, vMax = -Infinity;
        for (let i = 0; i < xs.length; i++) {
          const u = xs[i] * ca + ys[i] * sa, v = -xs[i] * sa + ys[i] * ca;
          if (u < uMin) uMin = u; if (u > uMax) uMax = u;
          if (v < vMin) vMin = v; if (v > vMax) vMax = v;
        }
        const area = (uMax - uMin + 1) * (vMax - vMin + 1);
        if (!best || area < best.area) best = { area, ang, ca, sa, uMin, uMax, vMin, vMax };
      }
      const { ang, ca, sa } = best;
      const L = best.uMax - best.uMin + 1, W = best.vMax - best.vMin + 1;
      const uc = (best.uMax + best.uMin) / 2, vc = (best.vMax + best.vMin) / 2;
      const cx = r.cx + uc * ca - vc * sa, cy = r.cy + uc * sa + vc * ca;
      r.cx = cx; r.cy = cy; r.angle = ang;
      r.length = Math.max(L, W); r.width = Math.min(L, W);
      r.aspect = r.length / Math.max(r.width, 1);
      r.fill = c.n / best.area;
      r.corners = [[-L / 2, -W / 2], [L / 2, -W / 2], [L / 2, W / 2], [-L / 2, W / 2]].map(([u, v]) => [cx + u * ca - v * sa, cy + u * sa + v * ca]);
      c.px = null;
    }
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
    const minArea = N * 0.0001;
    const maxArea = N * 0.15;
    let tooBig = 0, smallCount = 0;
    const minSide = Math.max(w, h) * 0.013; // これより細い候補は形を判定しない
    const items = [];
    const { comps, labels } = components(mask, w, h);
    const cands = [];
    comps.forEach((c, i) => {
      if (c.n < minArea) return;
      if (c.n > maxArea) { tooBig++; return; }
      c.label = i + 1;
      c.rect = fitRect(c);
      cands.push(c);
    });
    measureExtents(cands, labels, w);

    for (const c of cands) {
      const touchesEdge = c.minX <= 1 || c.minY <= 1 || c.maxX >= w - 2 || c.maxY >= h - 2;
      const rect = c.rect;
      // 長方形なら fill≈1、円なら≈0.79、欠けた形ならもっと小さい
      const rectScore = clamp01((rect.fill - 0.80) / 0.12);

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
        const tooSmall = rect.width < minSide;
        if (tooSmall) {
          if (shapeScore < 0.3) continue;
          status = 'hold';
          confidence = Math.min(confidence, 0.4);
          reason = '小さく写りすぎて形を判定できません';
          smallCount++;
        } else if (confidence >= MATCH_THRESHOLD) {
          status = 'match';
          reason = '色と縦横比が一致';
        } else if (confidence >= HOLD_THRESHOLD || (rect.fill >= 0.65 && shapeScore > 0.5)) {
          status = 'hold';
          reason = rect.fill < 0.80 ? '四角形ではない可能性（丸い形・重なり・影）' : '縦横比が近いものの確信できません';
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
    if (smallCount > 0) notes.push(`小さく写りすぎて形を判定できない候補が${smallCount}個ありました。トレーに近づいて撮ると判定できるようになります。`);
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

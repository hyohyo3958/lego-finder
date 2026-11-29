/*
 * parts.js — 探せるパーツ（形状・色）の定義
 * 形状や色を増やすときは、このファイルだけを編集すればよい構造にしています。
 */
(function (global) {
  'use strict';

  // aspect: 真上から見たときの「長辺 ÷ 短辺」の目安
  // mode: 'aspect' = 縦横比で簡易判定する / 'hold' = 簡易検出では形状を判定できない
  // studs: アイコン描画用のポッチ配置 [列, 行]
  const SHAPES = [
    { id: 'brick2x2', name: '2×2ブロック', sub: 'BRICK 2×2', aspect: 1.0, mode: 'aspect', studs: [2, 2], kind: 'brick' },
    { id: 'brick2x4', name: '2×4ブロック', sub: 'BRICK 2×4', aspect: 2.0, mode: 'aspect', studs: [4, 2], kind: 'brick' },
    { id: 'plate1x2', name: '1×2プレート', sub: 'PLATE 1×2', aspect: 2.0, mode: 'aspect', studs: [2, 1], kind: 'plate' },
    { id: 'plate2x4', name: '2×4プレート', sub: 'PLATE 2×4', aspect: 2.0, mode: 'aspect', studs: [4, 2], kind: 'plate' },
    { id: 'tile',     name: 'タイル',      sub: 'TILE',      aspect: null, mode: 'hold', studs: [2, 2], kind: 'tile' },
    { id: 'slope',    name: '斜めパーツ',  sub: 'SLOPE',     aspect: null, mode: 'hold', studs: [2, 2], kind: 'slope' }
  ];

  // 色の判定条件（HSV色空間）。h: 0〜360, s/v: 0〜1
  const COLORS = [
    { id: 'red',    name: '赤', hex: '#C91A09', test: (h, s, v) => (h <= 12 || h >= 342) && s >= 0.45 && v >= 0.25 },
    { id: 'blue',   name: '青', hex: '#0055BF', test: (h, s, v) => h >= 195 && h <= 245 && s >= 0.40 && v >= 0.20 },
    { id: 'yellow', name: '黄', hex: '#F2CD37', test: (h, s, v) => h >= 40 && h <= 65 && s >= 0.45 && v >= 0.45 },
    { id: 'green',  name: '緑', hex: '#237841', test: (h, s, v) => h >= 85 && h <= 170 && s >= 0.35 && v >= 0.20 },
    { id: 'white',  name: '白', hex: '#F4F4F4', test: (h, s, v) => s <= 0.18 && v >= 0.78 },
    { id: 'black',  name: '黒', hex: '#1B1B1B', test: (h, s, v) => v <= 0.20 }
  ];

  // 形状アイコン（真上から見た図）をSVG文字列で作る
  function shapeIcon(shape, colorHex) {
    const fill = colorHex || '#C9CCD3';
    const [cols, rows] = shape.studs;
    const unit = 22;
    const w = cols * unit, h = rows * unit;
    const pad = 6;
    const vw = 4 * unit + pad * 2, vh = 4 * unit + pad * 2;
    const x0 = (vw - w) / 2, y0 = (vh - h) / 2;
    let body = `<rect x="${x0}" y="${y0}" width="${w}" height="${h}" rx="3" fill="${fill}" stroke="rgba(0,0,0,.35)" stroke-width="1.5"/>`;
    if (shape.kind === 'tile') {
      body += `<rect x="${x0 + 4}" y="${y0 + 4}" width="${w - 8}" height="${h - 8}" rx="2" fill="none" stroke="rgba(255,255,255,.35)" stroke-width="1.5"/>`;
    } else {
      for (let c = 0; c < cols; c++) {
        for (let r = 0; r < rows; r++) {
          if (shape.kind === 'slope' && r > 0) continue; // 斜めパーツは奥の1列だけポッチ
          const cx = x0 + unit * (c + 0.5), cy = y0 + unit * (r + 0.5);
          body += `<circle cx="${cx}" cy="${cy}" r="${unit * 0.3}" fill="${fill}" stroke="rgba(0,0,0,.3)" stroke-width="1.2"/>`;
          body += `<circle cx="${cx - 2}" cy="${cy - 2}" r="${unit * 0.1}" fill="rgba(255,255,255,.45)"/>`;
        }
      }
      if (shape.kind === 'slope') {
        for (let i = 1; i <= 3; i++) {
          const y = y0 + unit + (h - unit) * i / 4;
          body += `<line x1="${x0 + 3}" y1="${y}" x2="${x0 + w - 3}" y2="${y}" stroke="rgba(0,0,0,.25)" stroke-width="1.2"/>`;
        }
      }
      if (shape.kind === 'plate') {
        body += `<rect x="${x0}" y="${y0 + h - 4}" width="${w}" height="4" fill="rgba(0,0,0,.15)"/>`;
      }
    }
    return `<svg viewBox="0 0 ${vw} ${vh}" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${body}</svg>`;
  }

  global.LF_PARTS = { SHAPES, COLORS, shapeIcon };
})(typeof window !== 'undefined' ? window : globalThis);

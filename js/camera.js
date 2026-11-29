/*
 * camera.js — iPhoneカメラの起動・撮影・写真読み込み
 * 1) getUserMedia でアプリ内カメラ（ガイド枠つき）
 * 2) 使えない場合は <input type="file" capture> で標準カメラ／写真ライブラリ
 */
(function (global) {
  'use strict';

  const MAX_SIDE = 2000; // 保存する写真の長辺の上限（メモリ節約）
  let stream = null;

  function isSupported() {
    return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) && global.isSecureContext !== false;
  }

  async function start(videoEl) {
    stop();
    if (!isSupported()) throw new Error('unsupported');
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } }
    });
    videoEl.srcObject = stream;
    videoEl.setAttribute('playsinline', '');
    videoEl.muted = true;
    await videoEl.play();
  }

  function stop() {
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
      stream = null;
    }
  }

  function toCanvas(source, sw, sh) {
    const scale = Math.min(1, MAX_SIDE / Math.max(sw, sh));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(sw * scale);
    canvas.height = Math.round(sh * scale);
    canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  function capture(videoEl) {
    const w = videoEl.videoWidth, h = videoEl.videoHeight;
    if (!w || !h) throw new Error('カメラの準備ができていません');
    return toCanvas(videoEl, w, h);
  }

  // ファイル（撮影した写真・ライブラリの写真）をキャンバスにする
  function fromFile(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try { resolve(toCanvas(img, img.naturalWidth, img.naturalHeight)); }
        catch (e) { reject(e); }
        finally { URL.revokeObjectURL(url); }
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('写真を読み込めませんでした')); };
      img.src = url;
    });
  }

  global.LF_CAMERA = { isSupported, start, stop, capture, fromFile };
})(window);

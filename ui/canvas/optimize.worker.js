// Otimizador de imagens do canvas. Roda num worker: a tela não trava enquanto comprime.
// Foto: reduz e comprime bastante. Print, planta ou texto: mantém mais pixels, para a letra continuar legível.

const PHOTO_PX = 1600 * 1200;      // ~7,7 MB de RAM quando aberta
const GRAPHIC_PX = 2400 * 1700;    // ~16 MB, só quando vista de perto
const MAX_SIDE = 8000;
export const THUMB_SIDE = 480;
export const THUMB_FROM = 640;     // imagem menor que isso não precisa de miniatura

function draw(bmp, w, h) {
  const c = new OffscreenCanvas(w, h), g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(bmp, 0, 0, w, h);
  return c;
}
const webp = (c, quality) => c.convertToBlob({ type: 'image/webp', quality });

/** Print/desenho tem muitos pixels vizinhos iguais; foto quase não tem. Olha só 25 amostras. */
function isGraphic(bmp) {
  const s = 64, n = 5, c = new OffscreenCanvas(s * n, s * n), g = c.getContext('2d', { willReadFrequently: true });
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const sx = Math.max(0, Math.round((bmp.width - s) * i / (n - 1))), sy = Math.max(0, Math.round((bmp.height - s) * j / (n - 1)));
    g.drawImage(bmp, sx, sy, s, s, i * s, j * s, s, s);
  }
  const d = g.getImageData(0, 0, s * n, s * n).data;
  let same = 0, tot = 0;
  for (let p = 0; p < d.length - 4; p += 4) {
    tot++;
    if (Math.abs(d[p] - d[p + 4]) <= 2 && Math.abs(d[p + 1] - d[p + 5]) <= 2 && Math.abs(d[p + 2] - d[p + 6]) <= 2 && d[p + 3] === d[p + 7]) same++;
  }
  return same / tot > .6;
}

export async function optimize(file, bitmap) {
  const bmp = bitmap || await createImageBitmap(file);
  try {
    const W = bmp.width, H = bmp.height, graphic = isGraphic(bmp);
    const k = Math.min(1, Math.sqrt((graphic ? GRAPHIC_PX : PHOTO_PX) / (W * H)), MAX_SIDE / Math.max(W, H));
    const w = Math.max(1, Math.round(W * k)), h = Math.max(1, Math.round(H * k));
    const c = draw(bmp, w, h);
    let full = await webp(c, graphic ? .84 : .74);
    if (graphic) { const exact = await webp(c, 1); if (exact.size < full.size) full = exact; }   // qualidade 1 = sem perda
    // já veio menor do que conseguimos: fica como está
    if (k === 1 && file && /^image\/(png|webp)$/.test(file.type) && file.size <= full.size) full = file;
    let thumb = null;
    if (Math.max(w, h) > THUMB_FROM) {
      const t = THUMB_SIDE / Math.max(w, h);
      thumb = await webp(draw(c, Math.max(1, Math.round(w * t)), Math.max(1, Math.round(h * t))), graphic ? .76 : .62);
    }
    return { mime: full.type, thumbMime: thumb ? thumb.type : '', w, h, full, thumb, graphic };
  } finally { bmp.close(); }
}

if (typeof WorkerGlobalScope !== 'undefined') {
  self.onmessage = async ({ data: { id, file, bitmap } }) => {
    try { self.postMessage({ id, ok: await optimize(file, bitmap) }); }
    catch (e) { self.postMessage({ id, err: String(e && e.message || e) }); }
  };
}

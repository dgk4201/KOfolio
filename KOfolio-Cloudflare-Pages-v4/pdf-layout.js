const noCrop = { left: 0, right: 0, top: 0, bottom: 0 };

export function manualCrop(viewport, sidePercent, endPercent) {
  const side = viewport.width * sidePercent / 100;
  const end = viewport.height * endPercent / 100;
  return { left: side, right: side, top: end, bottom: end };
}

export async function detectCrop(page, viewport) {
  const scale = Math.min(1, 255 / Math.max(viewport.width, viewport.height));
  const miniature = page.getViewport({ scale, rotation: viewport.rotation });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(miniature.width));
  canvas.height = Math.max(1, Math.ceil(miniature.height));
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return noCrop;
  await page.render({ canvasContext: context, viewport: miniature }).promise;
  const { width, height } = canvas;
  const { data } = context.getImageData(0, 0, width, height);
  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;
  for (let y = 2; y < height - 2; y++) {
    for (let x = 2; x < width - 2; x++) {
      const i = (y * width + x) * 4;
      if (data[i + 3] < 230 || Math.min(data[i], data[i + 1], data[i + 2]) > 224) continue;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
  }
  if (right <= left || bottom <= top) return noCrop;
  const pad = 5;
  return {
    left: Math.min(viewport.width * .25, Math.max(0, left - pad) / scale),
    right: Math.min(viewport.width * .25, Math.max(0, width - right - 1 - pad) / scale),
    top: Math.min(viewport.height * .25, Math.max(0, top - pad) / scale),
    bottom: Math.min(viewport.height * .25, Math.max(0, height - bottom - 1 - pad) / scale)
  };
}

export function pdfPageLayout(natural, crop, availableWidth, availableHeight, fit, zoom) {
  const visibleWidth = natural.width - crop.left - crop.right;
  const visibleHeight = natural.height - crop.top - crop.bottom;
  const widthRatio = availableWidth / visibleWidth;
  const heightRatio = availableHeight / visibleHeight;
  const ratios = { width: widthRatio, height: heightRatio, page: Math.min(widthRatio, heightRatio), actual: 1 };
  const scale = (ratios[fit] || ratios.width) * zoom / 100;
  return {
    scale, width: visibleWidth * scale, height: visibleHeight * scale,
    x: crop.left * scale, y: crop.top * scale
  };
}

export function pdfTextParagraphs(items) {
  const paragraphs = [];
  let line = [];
  let paragraph = [];
  let lastHeight;
  let lastY;

  function flushLine() {
    const text = line.join(' ').replace(/\s+/g, ' ').trim();
    if (text) paragraph.push(text);
    line = [];
  }
  function flushParagraph() {
    flushLine();
    if (paragraph.length) paragraphs.push(paragraph.join(' '));
    paragraph = [];
  }
  for (const item of items) {
    if (typeof item.str !== 'string') continue;
    const y = item.transform?.[5];
    const height = item.height || lastHeight || 10;
    if (lastY !== undefined && y !== undefined && Math.abs(y - lastY) > Math.max(height, lastHeight) * 1.65) flushParagraph();
    else if (lastY !== undefined && y !== undefined && Math.abs(y - lastY) > Math.max(height, lastHeight) * .5) flushLine();
    if (item.str.trim()) line.push(item.str.trim());
    if (item.hasEOL) flushLine();
    lastY = y;
    lastHeight = height;
  }
  flushParagraph();
  return paragraphs;
}

const edgeTolerance = 2;

export function pageMetrics(viewportHeight, contentHeight, overlap = 48) {
  const stride = Math.max(100, viewportHeight - overlap);
  const end = Math.max(0, contentHeight - viewportHeight);
  const count = 1 + Math.ceil(Math.max(0, end - edgeTolerance) / stride);
  return { stride, end, count };
}

export function spreadMetrics(width, contentWidth) {
  const stride = Math.max(1, width);
  const count = Math.max(1, Math.ceil((contentWidth - edgeTolerance) / stride));
  return { stride, end: (count - 1) * stride, count };
}

export function setSpreadGeometry(article, width, height, settings) {
  const columns = settings.flow === 'spread' ? 2 : 1;
  const sideCap = width / (columns * 5);
  let left = Math.min(sideCap, settings.margin);
  let right = Math.min(sideCap, settings.linkSides ? settings.margin : settings.rightMargin ?? settings.margin);
  const excess = Math.max(0, (width - columns * settings.measure) / columns - left - right);
  left = Math.round(left + excess / 2);
  right = Math.round(right + excess / 2);
  const gap = left + right;
  const column = Math.max(1, width / columns - gap);
  const values = { width: width + 'px', height: height + 'px', columns, left: left + 'px', right: right + 'px', gap: gap + 'px', column: column + 'px' };
  for (const [key, value] of Object.entries(values)) article.style.setProperty('--spread-' + key, value);
}

function hasArea(rect) {
  return rect.width > 0 && rect.height > 0;
}

function stackedPages(article, height) {
  // A browser that lays out a single vertical column still gets discrete,
  // line-aligned pages. Clip each page before painting the adjacent text.
  article.dataset.stacked = '';
  const from = article.getBoundingClientRect().top;
  const css = getComputedStyle(article);
  const paddingTop = parseFloat(css.paddingTop) || 0;
  const paddingBottom = parseFloat(css.paddingBottom) || 0;
  const capacity = Math.max(1, height - paddingTop - paddingBottom);
  const range = document.createRange();
  const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT, {
    acceptNode: node => node.data.trim() && node.parentElement.tagName !== 'STYLE'
      ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT
  });
  const lines = [];
  function add(rect) {
    if (hasArea(rect)) lines.push({ top: rect.top - from, bottom: rect.bottom - from });
  }
  while (walker.nextNode()) {
    range.selectNodeContents(walker.currentNode);
    Array.from(range.getClientRects()).forEach(add);
  }
  for (const block of article.querySelectorAll('img, svg, hr')) add(block.getBoundingClientRect());
  lines.sort((a, b) => a.top - b.top);
  const starts = [0];
  let pageTop = paddingTop;
  let bottom = pageTop + capacity;
  for (const line of lines) {
    if (line.bottom > bottom + edgeTolerance && line.top > pageTop + edgeTolerance) {
      starts.push(line.top);
      pageTop = line.top;
      bottom = pageTop + capacity;
    }
  }
  const contentHeight = article.offsetHeight;
  const pages = starts.map((start, i) => {
    const offset = i === 0 ? 0 : start - paddingTop;
    return { start, offset, limit: Math.min(contentHeight, starts[i + 1] ?? contentHeight, offset + height - paddingBottom) };
  });
  return { pages, contentHeight, count: pages.length, end: pages.at(-1).offset };
}

export function measurePagedSection(article, width, height) {
  delete article.dataset.stacked;
  const bounds = article.getBoundingClientRect();
  const range = document.createRange();
  range.selectNodeContents(article);
  let farRight = width;
  let farBelow = height;
  for (const rect of range.getClientRects()) {
    if (!hasArea(rect)) continue;
    farRight = Math.max(farRight, rect.right - bounds.left);
    farBelow = Math.max(farBelow, rect.bottom - bounds.top);
  }
  const layout = spreadMetrics(width, Math.max(article.scrollWidth, farRight));
  return {
    ...(layout.count === 1 && farBelow > height + edgeTolerance ? stackedPages(article, height) : layout),
    width, height
  };
}

export function pagedIndexAt(layout, x, y) {
  if (!layout.pages) return Math.floor((x + 1) / layout.stride) + 1;
  const next = layout.pages.findIndex(page => page.start > y + 1);
  return next < 0 ? layout.count : Math.max(1, next);
}

export function currentPage(offset, { stride, end, count }) {
  if (offset >= end - edgeTolerance) return count;
  return Math.min(count, 1 + Math.floor((offset + edgeTolerance) / stride));
}

export function pageOffset(page, { stride, end, count }) {
  return page === count ? end : (page - 1) * stride;
}

export async function countSectionPages(meter, sections, measure, render, isCurrent) {
  const counts = [];
  let frameStart = performance.now();
  for (let index = 0; index < sections; index++) {
    if (!isCurrent()) return;
    render(index, meter);
    const images = [...meter.querySelectorAll('img[src]')];
    if (images.length) {
      await Promise.allSettled(images.map(image => image.decode()));
      if (!isCurrent()) return;
    }
    counts.push(measure(meter).count);
    if (performance.now() - frameStart > 7) {
      await new Promise(requestAnimationFrame);
      frameStart = performance.now();
    }
  }
  return counts;
}

function intersects(rect, bounds) {
  return rect.width > 0 && rect.height > 0 &&
    rect.right > bounds.left && rect.left < bounds.right &&
    rect.bottom > bounds.top && rect.top < bounds.bottom;
}

export function firstVisibleText(nodes, bounds) {
  const range = document.createRange();
  for (const { node, start } of nodes) {
    if (!node.data.trim()) continue;
    range.setStart(node, 0);
    range.setEnd(node, node.length);
    if (!Array.from(range.getClientRects()).some(rect => intersects(rect, bounds))) continue;

    // Geometry stays fixed as the range grows, so the first visible character
    // is where its prefix first intersects the reading area.
    let low = 1;
    let high = node.length;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      range.setEnd(node, mid);
      if (Array.from(range.getClientRects()).some(rect => intersects(rect, bounds))) high = mid;
      else low = mid + 1;
    }
    return start + low - 1;
  }
  return null;
}

export function textRectAt(nodes, offset) {
  const item = nodes.find(({ start, end }) => offset >= start && offset < end);
  if (!item) return;
  const range = document.createRange();
  range.setStart(item.node, offset - item.start);
  range.setEnd(item.node, offset - item.start + 1);
  return Array.from(range.getClientRects()).find(hasArea);
}

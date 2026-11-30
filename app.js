import { createPdfTextLayer, importBook, pdfDocument, pdfMetadata } from './formats.js?v=8';
import { countSectionPages, currentPage, firstVisibleText, measurePagedSection, pagedIndexAt, pageMetrics, pageOffset, setSpreadGeometry, spreadMetrics, textRectAt } from './pagination.js?v=9';
import { applyReaderSettings, defaults as defaultSettings, directionFor, settingsPanel } from './reader-settings.js?v=9';
import { styleReadingSection } from './epub-style.js';
import { detectCrop, manualCrop, pdfPageLayout, pdfTextParagraphs } from './pdf-layout.js';
import { lookup, sayWord, selectedWord } from './dictionary.js?v=4';
import { getBooks, getFonts, loadState, putBook, putFont, removeBook, removeFont, writeState } from './storage.js?v=7';
import { bookSyncKey, kosyncPull, kosyncPush } from './sync.js?v=1';

const $ = id => document.getElementById(id);
const refs = Object.fromEntries([
  'app', 'main', 'sidebar', 'sidebar-content', 'toggle-sidebar', 'brand', 'scrim', 'top-title', 'top-author',
  'reader', 'typeset', 'pdf-view', 'pdf-page', 'pdf-canvas', 'pdf-status', 'pdf-reflow', 'top-reading-progress',
  'file-input', 'import-button', 'import-small', 'search-button', 'type-button',
  'status-strip', 'status-toggle', 'reading-status', 'status-title', 'status-chapter', 'status-author', 'status-page', 'status-finished',
  'bookmark-button', 'more-button', 'focus-exit', 'panel', 'panel-title', 'panel-content', 'close-panel', 'toast'
].map(id => [id, $(id)]));
const mobile = matchMedia('(max-width: 760px)');
const persisted = loadState();
const globalSettings = { ...defaultSettings, ...persisted.settings };
const bookSettings = persisted.bookSettings || {};
if (!persisted.pagedByDefault) {
  for (const profile of [globalSettings, ...Object.values(bookSettings)]) {
    if (profile.flow === 'scroll') profile.flow = defaultSettings.flow;
  }
}
const settings = { ...globalSettings };
const installedFonts = new Map();
const layoutKeys = new Set([
  'font', 'fallback', 'size', 'scale', 'weight', 'kerning', 'ligatures', 'leading', 'word', 'letter',
  'wordExpansion', 'cjk', 'align', 'paragraph', 'indent', 'hyphenation', 'language', 'hanging', 'direction',
  'flow', 'measure', 'margin', 'rightMargin', 'topMargin', 'bottomMargin', 'linkSides', 'linkVertical',
  'overlap', 'publisherStyle', 'publisherFonts', 'renderStyle'
]);
const pdfLayoutKeys = new Set(['pdfView', 'pdfFit', 'pdfZoom', 'pdfRotation', 'pdfMargin', 'pdfCrop',
  'pdfTrimSides', 'pdfTrimEnds', 'pdfQuality']);
const positions = persisted.positions || {};
const bookmarks = persisted.bookmarks || {};
let bundledSamples = [];
const annotations = persisted.annotations || {};
const startingPosition = { chapter: 0, fraction: 0, textOffset: null };
const tabButtons = Array.from(document.querySelectorAll('[role="tab"]'));

let books = [];
let book;
let position = { ...startingPosition };
let coverUrls = new Map();
let imageUrls = new Map();
let currentTab = 'books';
let chapterBody;
let pdf;
let pdfText = new Map();
let pdfCrops = new Map();
let pdfTask;
let pdfTextTask;
let pdfRender = 0;
let openSequence = 0;
let searchSequence = 0;
let toastTimer;
let saveTimer;
let selection;
let wordLookupTimer;
let mouseSelecting = false;
let selectionPointer = 'mouse';
let importing = false;
let layoutSequence = 0;
let pendingLayout = false;
let pageInChapter = 1;
let pagedLayout;
let pageShift = 0;
let queuedPageTurn = 0;
let scrollLocationDirty = false;
let storageNotice = false;
let sidebarOpen = !mobile.matches;
let touchStart;
let pageIndex;
let settingsTab;
let settingsFrame;
let lastBoundaryTurn = 0;

function el(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined) node.textContent = value;
  return node;
}
function icon(name) {
  const element = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  element.setAttribute('class', 'icon');
  element.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(element.namespaceURI, 'use');
  use.setAttribute('href', '#i-' + name);
  element.append(use);
  return element;
}
function button(label, className, callback, symbol) {
  const element = el('button', className, symbol ? undefined : label);
  element.type = 'button';
  if (symbol) element.append(icon(symbol), document.createTextNode(label));
  element.addEventListener('click', callback);
  return element;
}
function toast(message) {
  clearTimeout(toastTimer);
  refs.toast.textContent = message;
  refs.toast.hidden = false;
  toastTimer = setTimeout(() => { refs.toast.hidden = true; }, 3600);
}
function persist() {
  if (scrollLocationDirty && !pendingLayout) captureReadingLocation();
  if (book) positions[book.id] = { ...position };
  if (!writeState({ active: book?.id, positions, bookmarks, annotations, settings: globalSettings, bookSettings, pagedByDefault: true }) && !storageNotice) {
    storageNotice = true;
    toast('Browser storage is unavailable. Reading progress may be lost.');
  }
}
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(persist, 220);
}
function setSidebar(open) {
  sidebarOpen = open;
  refs.app.classList.toggle('sidebar-closed', !open);
  refs['toggle-sidebar'].setAttribute('aria-expanded', String(open));
}
function changeTab(tab, disclose = false) {
  currentTab = tab;
  if (disclose) setSidebar(true);
  tabButtons.forEach(node => {
    const active = node.dataset.tab === tab;
    node.setAttribute('aria-selected', String(active));
    node.tabIndex = active ? 0 : -1;
  });
  refs['sidebar-content'].setAttribute('aria-labelledby', 'tab-' + tab);
  refs['sidebar-content'].scrollTop = 0;
  renderSidebar();
}
function arrayFor(store, id = book?.id) {
  return store[id] || [];
}
function bookCover(item) {
  if (item.cover) {
    if (!coverUrls.has(item.id)) coverUrls.set(item.id, URL.createObjectURL(item.cover));
    const image = el('img', 'cover');
    image.src = coverUrls.get(item.id);
    image.alt = '';
    return image;
  }
  const cover = el('span', 'cover cover-type ' + (item.builtIn ? item.id + '-cover' : ''));
  cover.setAttribute('aria-hidden', 'true');
  const monogram = { alice: 'A', oz: 'O', jekyll: 'J' }[item.id] || item.title.trim().charAt(0);
  cover.append(el('span', '', monogram));
  return cover;
}
function bookList() {
  const list = el('div', 'book-list');
  for (const item of books) {
    const wrapper = el('div', 'book-entry');
    const row = button('', 'book-row', () => {
      if (mobile.matches) setSidebar(false);
      if (item.id !== book?.id) openBook(item);
    });
    row.setAttribute('aria-current', String(item.id === book?.id));
    const label = el('span', 'book-text');
    label.append(el('span', 'book-title', item.title), el('span', 'book-author', item.author || item.type.toUpperCase()));
    row.append(bookCover(item), label, icon('chev'));
    const remove = button('', 'icon-btn remove-book', () => confirmRemove(item, () => refs.panel.close()));
    remove.setAttribute('aria-label', 'Remove ' + item.title);
    remove.title = 'Remove book';
    remove.append(icon('trash'));
    wrapper.append(row, remove);
    list.append(wrapper);
  }
  return list;
}
function contentsList() {
  const list = el('div', 'contents-list');
  if (!book) return list;
  if (book.type === 'pdf') {
    const form = el('form', 'setting');
    const label = el('label', 'setting-label', 'Go to page');
    label.htmlFor = 'pdf-page-number';
    const field = el('input', 'control-select');
    field.id = label.htmlFor;
    field.type = 'number';
    field.min = 1;
    field.max = book.pages;
    field.value = position.chapter + 1;
    field.required = true;
    form.append(label, field, button('Go', 'menu-action', () => form.requestSubmit()));
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (mobile.matches) setSidebar(false);
      goToChapter(Number(field.value) - 1);
    });
    list.append(form);
    return list;
  }
  const entries = book.contents?.length ? book.contents : book.chapters.map((chapter, index) => ({
    title: chapter.title, chapter: index
  }));
  entries.forEach((entry, index) => {
    const row = button('', 'contents-row', () => {
      if (mobile.matches) setSidebar(false);
      goToChapter(entry.chapter, 0, entry.anchor);
    });
    row.dataset.chapter = entry.chapter;
    row.setAttribute('aria-current', String(entry.chapter === position.chapter));
    row.append(el('span', 'contents-number', String(index + 1).padStart(2, '0')), el('span', '', entry.title));
    list.append(row);
  });
  return list;
}
function savedList() {
  const list = el('div', 'saved-list');
  const entries = [
    ...arrayFor(bookmarks).map(item => ({ ...item, annotation: false })),
    ...arrayFor(annotations).map(item => ({ ...item, annotation: true }))
  ].sort((a, b) => a.chapter - b.chapter || a.fraction - b.fraction);
  if (!entries.length) return el('p', 'empty-text', 'Bookmarks, highlights, and notes for this book will appear here.');
  for (const entry of entries) {
    const wrapper = el('div', 'saved-entry');
    const row = button('', 'saved-row', () => {
      if (mobile.matches) setSidebar(false);
      goToChapter(entry.chapter, entry.fraction, '', entry.annotation ? { start: entry.start, end: entry.end } : undefined, entry.textOffset);
    });
    const labels = el('span', '', entry.annotation ? (entry.quote.slice(0, 78) + (entry.quote.length > 78 ? '…' : '')) : entry.title);
    labels.append(el('small', '', entry.annotation ? entry.note || 'Highlight' : 'Bookmark'));
    row.append(icon('mark'), labels);
    const remove = button('', 'icon-btn remove-mark', () => {
      const store = entry.annotation ? annotations : bookmarks;
      store[book.id] = arrayFor(store).filter(item => item.id !== entry.id);
      if (entry.annotation && entry.chapter === position.chapter) renderChapter();
      renderSidebar();
      updateProgress();
      persist();
      toast(entry.annotation ? 'Highlight removed' : 'Bookmark removed');
    });
    remove.setAttribute('aria-label', entry.annotation ? 'Remove highlight' : 'Remove bookmark');
    remove.append(icon('trash'));
    wrapper.append(row, remove);
    list.append(wrapper);
  }
  return list;
}
function renderSidebar() {
  const outlet = refs['sidebar-content'];
  if (currentTab === 'books') {
    const label = el('div', 'shelf-label');
    label.append(el('span', '', 'All books'), el('span', '', String(books.length).padStart(2, '0')));
    const items = [label, bookList()];
    if (missingSamples().length) {
      items.push(button('Restore sample books', 'menu-action restore-samples-btn', () => restoreSampleBooks(), 'books'));
    }
    outlet.replaceChildren(...items);
  } else if (currentTab === 'contents') {
    outlet.replaceChildren(contentsList());
  } else {
    outlet.replaceChildren(savedList());
  }
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}
function bookSize() {
  return book?.type === 'pdf' ? book.pages : book?.chapters.length || 1;
}
function spreadView() {
  return chapterBody && settings.flow !== 'scroll';
}
function readerPages() {
  return spreadView() ? pagedLayout || spreadMetrics(refs.reader.clientWidth, refs.reader.clientWidth)
    : pageMetrics(refs.reader.clientHeight, refs.reader.scrollHeight, settings.overlap);
}
function showPage(page, layout = readerPages()) {
  pageInChapter = clamp(page, 1, layout.count);
  const stacked = layout.pages?.[pageInChapter - 1];
  pageShift = stacked ? stacked.offset : (pageInChapter - 1) * layout.stride;
  refs.typeset.style.setProperty('--reader-page-shift', -pageShift + 'px');
  if (stacked) {
    refs.typeset.style.setProperty('--stack-clip-top', stacked.start + 'px');
    refs.typeset.style.setProperty('--stack-clip-bottom', Math.max(0, layout.contentHeight - stacked.limit) + 'px');
  }
}
function readingBounds() {
  const bounds = refs.reader.getBoundingClientRect();
  const stacked = spreadView() && pagedLayout?.pages?.[pageInChapter - 1];
  if (!stacked) return bounds;
  return {
    left: bounds.left, right: bounds.right,
    top: Math.max(bounds.top, bounds.top + stacked.start - pageShift),
    bottom: Math.min(bounds.bottom, bounds.top + stacked.limit - pageShift)
  };
}
function captureReadingLocation() {
  scrollLocationDirty = false;
  if (!chapterBody) return;
  const layout = readerPages();
  const offset = spreadView() ? pageShift : refs.reader.scrollTop;
  position.fraction = layout.end ? clamp(offset / layout.end, 0, 1) : 0;
  position.textOffset = firstVisibleText(textNodes(), readingBounds());
}
function maxScroll() {
  return readerPages().end;
}
function withinPage() {
  return book?.type !== 'pdf' && maxScroll() > 1;
}
function scalarProgress() {
  if (!book) return 0;
  if (book.type === 'pdf') return position.chapter / Math.max(1, book.pages - 1);
  const sections = book.chapters;
  const preceding = sections.slice(0, position.chapter).reduce((sum, section) => sum + section.weight, 0);
  const current = sections[position.chapter];
  const fraction = position.chapter === sections.length - 1 && !withinPage() && sections.length > 1 ? 1 : position.fraction;
  return (preceding + (current?.weight || 0) * fraction) / book.totalWeight;
}
function jumpToPercentage(pct) {
  if (!book) return;
  const clamped = clamp(Number(pct) || 0, 0, 1);
  if (book.type === 'pdf') {
    goToChapter(Math.round(clamped * Math.max(1, book.pages - 1)), 0);
    return;
  }
  const sections = book.chapters || [];
  if (!sections.length) return;
  const targetWeight = clamped * (book.totalWeight || 1);
  let acc = 0;
  for (let i = 0; i < sections.length; i++) {
    const w = sections[i].weight || 1;
    if (acc + w >= targetWeight || i === sections.length - 1) {
      const frac = clamp((targetWeight - acc) / w, 0, 1);
      goToChapter(i, frac);
      return;
    }
    acc += w;
  }
}
function locationLabel() {
  const part = book?.type === 'pdf' ? 'Page' : book?.type === 'epub' ? 'Section' : 'Chapter';
  return book ? `${part} ${position.chapter + 1} of ${bookSize()}` : 'Opening library…';
}
function bookmarkHere() {
  return arrayFor(bookmarks).find(item => item.chapter === position.chapter && (
    book?.type === 'pdf' || Math.abs(item.fraction - position.fraction) < 0.012
  ));
}
function updateReadingStatus(value) {
  if (!book) return;
  const chapter = book.type === 'pdf' ? '' : ', ' + locationLabel();
  if (refs['status-chapter'].textContent !== chapter) refs['status-chapter'].textContent = chapter;
  let page;
  let total;
  if (book.type === 'pdf') {
    page = position.chapter + 1;
    total = book.pages;
  } else if (pageIndex?.starts) {
    const layout = readerPages();
    page = pageIndex.starts[position.chapter] + (spreadView() ? pageInChapter : currentPage(refs.reader.scrollTop, layout));
    total = pageIndex.total - pageIndex.counts[position.chapter] + layout.count;
  }
  const label = total ? 'Page ' + page + ' / ' + total : 'Page … / …';
  if (refs['status-page'].textContent !== label) refs['status-page'].textContent = label;
  const finished = Math.round(value * 100) + '% finished';
  const top = refs['top-reading-progress'];
  top.hidden = !settings.topStatus;
  if (settings.topStatus) top.textContent = label + ' · ' + finished;
  if (refs['status-finished'].textContent !== finished) refs['status-finished'].textContent = finished;
}

function setReadingStatus(show) {
  settings.status = show;
  refs.app.classList.toggle('status-collapsed', !show);
  refs['status-strip'].classList.toggle('is-collapsed', !show);
  refs['reading-status'].hidden = !show;
  refs['status-toggle'].setAttribute('aria-expanded', String(show));
  refs['status-toggle'].setAttribute('aria-label', show ? 'Hide reading status' : 'Show reading status');
}

function updateProgress() {
  updateReadingStatus(scalarProgress());
  const marked = Boolean(bookmarkHere());
  refs['bookmark-button'].setAttribute('aria-pressed', String(marked));
  refs['bookmark-button'].setAttribute('aria-label', marked ? 'Remove bookmark' : 'Bookmark this page');
}
function turnHorizontally(direction) {
  changePage(directionFor(book, settings.turnDirection) === 'rtl' ? -direction : direction);
}
function changePage(direction) {
  if (!book) return;
  if (pendingLayout) {
    queuedPageTurn = direction;
    return;
  }
  if (book.type === 'pdf') {
    if (settings.pdfView === 'reflow') {
      const bound = maxScroll();
      const top = refs.reader.scrollTop;
      const next = clamp(top + direction * Math.max(100, refs.reader.clientHeight - settings.overlap), 0, bound);
      if (Math.abs(next - top) > 2) {
        refs.reader.scrollTop = next;
        return;
      }
    }
    if (position.chapter + direction >= 0 && position.chapter + direction < book.pages) {
      goToChapter(position.chapter + direction, direction < 0 && settings.pdfView === 'reflow' ? 1 : 0);
    }
    return;
  }
  if (spreadView() && (pagedLayout?.width !== refs.reader.clientWidth || pagedLayout?.height !== refs.reader.clientHeight)) {
    queuedPageTurn = direction;
    placePosition();
    return;
  }
  const layout = readerPages();
  if (spreadView()) {
    const target = pageInChapter + direction;
    if (target >= 1 && target <= layout.count) {
      showPage(target, layout);
      captureReadingLocation();
      updateProgress();
      scheduleSave();
      return;
    }
  } else {
    const top = refs.reader.scrollTop;
    const page = currentPage(top, layout);
    if (direction > 0 && page < layout.count) {
      refs.reader.scrollTop = pageOffset(page + 1, layout);
      return;
    }
    if (direction < 0 && top > 2) {
      refs.reader.scrollTop = pageOffset(Math.max(1, page - 1), layout);
      return;
    }
  }
  if (position.chapter + direction >= 0 && position.chapter + direction < bookSize()) {
    goToChapter(position.chapter + direction, direction < 0 ? 1 : 0);
  }
}
function toggleBookmark() {
  if (!book || pendingLayout) return;
  if (scrollLocationDirty) captureReadingLocation();
  const existing = bookmarkHere();
  if (existing) {
    bookmarks[book.id] = arrayFor(bookmarks).filter(item => item.id !== existing.id);
  } else {
    bookmarks[book.id] = [...arrayFor(bookmarks), {
      ...position, id: crypto.randomUUID(),
      title: book.type === 'pdf' ? 'Page ' + (position.chapter + 1) : book.chapters[position.chapter]?.title
    }];
  }
  persist();
  updateProgress();
  if (currentTab === 'saved') renderSidebar();
  toast(existing ? 'Bookmark removed' : 'Bookmark saved');
}

function renderTextChapter(chapter, item, index, destination) {
  const heading = el('header', 'chapter-heading');
  const label = chapter.label || (item.chapters.length > 1 ? 'Chapter ' + (index + 1) : '');
  if (label) heading.append(el('p', 'chapter-label', label));
  const ornament = el('div', 'ornament');
  ornament.setAttribute('aria-hidden', 'true');
  ornament.append(el('span'));
  heading.append(el('h2', '', chapter.title), ornament);
  const body = el('div', 'chapter-body');
  chapter.paragraphs.forEach((value, index) => {
    const paragraph = el('p', index === 0 && item.builtIn ? 'opening' : '', value);
    if (!item.builtIn) paragraph.classList.add('plain-text');
    body.append(paragraph, document.createTextNode('\n'));
  });
  destination.replaceChildren(heading, body);
  return body;
}
function resolveImage(path, assets, urls) {
  if (!urls.has(path) && assets[path]) urls.set(path, URL.createObjectURL(assets[path]));
  return urls.get(path);
}
function renderEpubChapter(chapter, item, index, destination, urls) {
  const body = el('div', 'chapter-body');
  body.innerHTML = chapter.html;
  body.querySelectorAll('[data-epub-image]').forEach(image => {
    const url = resolveImage(image.dataset.epubImage, item.assets, urls);
    if (url) image.src = url;
  });
  if (!body.querySelector('h1,h2,h3')) {
    destination.replaceChildren(el('header', 'chapter-heading'), body);
    destination.firstChild.append(el('h2', '', chapter.title));
  } else {
    destination.replaceChildren(body);
  }
  const style = styleReadingSection(body, item, index, settings, urls, resolveImage);
  if (style) destination.prepend(style);
  return body;
}
function renderSection(item, index, destination, urls) {
  const chapter = item.chapters[index];
  return item.type === 'epub'
    ? renderEpubChapter(chapter, item, index, destination, urls)
    : renderTextChapter(chapter, item, index, destination);
}

async function indexPages() {
  if (!book || !chapterBody || book.type === 'pdf') return;
  const item = book;
  const width = refs.reader.clientWidth;
  const height = refs.reader.clientHeight;
  if (width <= 0 || height <= 0) return;
  const layout = Object.entries(settings).filter(([key]) => layoutKeys.has(key));
  const key = JSON.stringify([item.id, width, height, layout]);
  if (pageIndex?.key === key) return;

  const active = { key };
  pageIndex = active;
  const isCurrent = () => book === item && pageIndex === active;
  const box = el('div', 'pagination-meter');
  box.style.width = width + 'px';
  for (const name of ['flow', 'render', 'direction', 'wordExpansion', 'align']) box.dataset[name] = refs.reader.dataset[name];
  box.setAttribute('aria-hidden', 'true');
  box.inert = true;
  const meter = el('article', 'typeset');
  meter.lang = refs.typeset.lang;
  const paged = spreadView();
  if (paged) setSpreadGeometry(meter, width, height, settings);
  const measure = paged ? article => measurePagedSection(article, width, height)
    : article => pageMetrics(height, article.offsetHeight, settings.overlap);
  box.append(meter);
  refs.main.prepend(box);
  const urls = imageUrls;

  try {
    await document.fonts?.ready;
    const counts = await countSectionPages(meter, item.chapters.length, measure, (index, destination) => {
      renderSection(item, index, destination, urls);
    }, isCurrent);
    if (!counts || !isCurrent()) return;
    let total = 0;
    active.starts = counts.map(count => {
      const preceding = total;
      total += count;
      return preceding;
    });
    active.total = total;
    active.counts = counts;
    updateReadingStatus(scalarProgress());
  } catch (error) {
    console.warn('Could not paginate this book', error);
  } finally {
    box.remove();
  }
}

function textNodes() {
  const nodes = [];
  if (!chapterBody) return nodes;
  const walker = document.createTreeWalker(chapterBody, NodeFilter.SHOW_TEXT);
  let offset = 0;
  while (walker.nextNode()) {
    const node = walker.currentNode;
    nodes.push({ node, start: offset, end: offset + node.length });
    offset += node.length;
  }
  return nodes;
}
function highlightRange(start, end, name, id) {
  const selected = textNodes().filter(item => start < item.end && end > item.start);
  let first;
  for (const item of selected) {
    const range = document.createRange();
    range.setStart(item.node, Math.max(0, start - item.start));
    range.setEnd(item.node, Math.min(item.node.length, end - item.start));
    const mark = el('mark', name);
    if (id) {
      mark.dataset.annotation = id;
      if (!first) {
        mark.tabIndex = 0;
        mark.setAttribute('role', 'button');
        mark.setAttribute('aria-label', 'Edit highlight: ' + range.toString().slice(0, 80));
        mark.addEventListener('keydown', event => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          const entry = arrayFor(annotations).find(item => item.id === id);
          if (entry) openNote(entry, true);
        });
      }
    }
    range.surroundContents(mark);
    first ??= mark;
  }
  return first;
}
function revealRect(rect, align = 0) {
  if (!rect) return false;
  const bounds = refs.reader.getBoundingClientRect();
  if (spreadView()) {
    const layout = readerPages();
    const x = rect.left - bounds.left + pageShift;
    const y = rect.top - bounds.top + pageShift;
    showPage(pagedIndexAt(layout, x, y), layout);
  } else {
    const top = rect.top - bounds.top + refs.reader.scrollTop;
    refs.reader.scrollTop = Math.max(0, top - refs.reader.clientHeight * align);
  }
  return true;
}
function placePosition(anchor, match) {
  const sequence = ++layoutSequence;
  const { fraction, textOffset } = position;
  const section = chapterBody;
  pendingLayout = true;
  scrollLocationDirty = false;
  requestAnimationFrame(async () => {
    if (sequence !== layoutSequence) return;
    if (spreadView()) setSpreadGeometry(refs.typeset, refs.reader.clientWidth, refs.reader.clientHeight, settings);
    const images = [...section.querySelectorAll('img[src]')].filter(image => !image.complete);
    await Promise.allSettled([document.fonts?.ready, ...images.map(image => image.decode())]);
    if (sequence !== layoutSequence) return;

    if (spreadView()) {
      refs.reader.scrollTop = refs.reader.scrollLeft = 0;
      const width = refs.reader.clientWidth;
      const height = refs.reader.clientHeight;
      setSpreadGeometry(refs.typeset, width, height, settings);
      pagedLayout = measurePagedSection(refs.typeset, width, height);
      showPage(1);
    } else {
      pagedLayout = undefined;
      delete refs.typeset.dataset.stacked;
    }
    const layout = readerPages();
    const linked = anchor && [...section.querySelectorAll('[data-epub-anchor]')].find(node => node.dataset.epubAnchor === anchor);
    const highlight = match && highlightRange(match.start, match.end, 'search-match');
    const target = highlight || linked;
    const saved = Number.isInteger(textOffset) ? textRectAt(textNodes(), textOffset) : undefined;
    const restored = revealRect(target?.getBoundingClientRect?.() ?? saved, target ? .26 : 0);
    if (!restored) {
      if (spreadView()) showPage(Math.round(fraction * (layout.count - 1)) + 1, layout);
      else refs.reader.scrollTop = Math.round(fraction * layout.end);
    }
    pendingLayout = false;
    captureReadingLocation();
    if (restored && !target && saved) position.textOffset = textOffset;
    indexPages();
    updateProgress();
    scheduleSave();

    const direction = queuedPageTurn;
    queuedPageTurn = 0;
    if (direction) changePage(direction);
  });
}
function renderChapter(anchor, match) {
  pagedLayout = undefined;
  refs.typeset.hidden = false;
  refs['pdf-view'].hidden = true;
  refs['pdf-reflow'].hidden = true;
  chapterBody = renderSection(book, position.chapter, refs.typeset, imageUrls);
  for (const annotation of arrayFor(annotations).filter(item => item.chapter === position.chapter)) {
    highlightRange(annotation.start, annotation.end, 'annotation', annotation.id);
  }
  placePosition(anchor, match);
}
async function renderPdfText(page, viewport, token, layout) {
  const container = el('div', 'pdf-text-layer');
  container.style.setProperty('--scale-factor', viewport.scale);
  container.style.left = -layout.x + 'px';
  container.style.top = -layout.y + 'px';
  try {
    const layer = await createPdfTextLayer(page, container, viewport);
    if (token !== pdfRender) {
      layer.cancel();
      return;
    }
    pdfTextTask = layer;
    refs['pdf-page'].append(container);
    await layer.render();
  } catch (error) {
    container.remove();
    if (token === pdfRender && error.name !== 'AbortException') console.warn('PDF text is unavailable', error);
  }
}

async function renderPdf() {
  chapterBody = undefined;
  refs.typeset.hidden = true;
  const reflow = settings.pdfView === 'reflow';
  const reflowArticle = refs['pdf-reflow'];
  const display = refs['pdf-view'];
  display.hidden = Boolean(pdf && reflow);
  reflowArticle.hidden = !pdf || !reflow;
  if (!pdf) return;
  const token = ++pdfRender;
  const pageNumber = position.chapter + 1;
  pdfTextTask?.cancel();
  pdfTextTask = null;
  const pageElement = refs['pdf-page'];
  pageElement.querySelector('.pdf-text-layer')?.remove();
  const canvas = refs['pdf-canvas'];
  try {
    const previous = pdfTask;
    if (previous) {
      previous.cancel();
      await previous.promise.catch(() => {});
      if (token !== pdfRender) return;
    }
    const page = await pdf.getPage(pageNumber);
    if (token !== pdfRender) return;

    if (reflow) {
      const content = await page.getTextContent();
      if (token !== pdfRender) return;
      const paragraphs = pdfTextParagraphs(content.items);
      const body = el('div', 'chapter-body');
      if (paragraphs.length) {
        for (const paragraph of paragraphs) body.append(el('p', '', paragraph), document.createTextNode('\n'));
      } else {
        body.append(el('p', 'empty-text', 'This page contains images. Switch to Original pages to read it.'));
      }
      reflowArticle.replaceChildren(body);
      refs.reader.scrollTop = position.fraction * maxScroll();
      return;
    }

    const rotation = (page.rotate + Number(settings.pdfRotation)) % 360;
    const natural = page.getViewport({ scale: 1, rotation });
    let crop = manualCrop(natural, 0, 0);
    if (settings.pdfCrop === 'manual') crop = manualCrop(natural, settings.pdfTrimSides, settings.pdfTrimEnds);
    if (settings.pdfCrop === 'auto') {
      const key = pageNumber + ':' + rotation;
      if (!pdfCrops.has(key)) pdfCrops.set(key, detectCrop(page, natural).catch(() => crop));
      crop = await pdfCrops.get(key);
      if (token !== pdfRender) return;
    }
    const margin = settings.pdfMargin;
    display.style.padding = margin + 'px';
    const width = Math.max(100, refs.reader.clientWidth - margin * 2);
    const height = Math.max(100, refs.reader.clientHeight - margin * 2);
    const layout = pdfPageLayout(natural, crop, width, height, settings.pdfFit, settings.pdfZoom);
    const viewport = page.getViewport({ scale: layout.scale, rotation });
    const cap = { fast: 1, balanced: 2, sharp: 3 }[settings.pdfQuality] || 2;
    const density = Math.min(window.devicePixelRatio || 1, cap, Math.sqrt(8e6 / (viewport.width * viewport.height)));
    pageElement.style.width = Math.ceil(layout.width) + 'px';
    pageElement.style.height = Math.ceil(layout.height) + 'px';
    canvas.width = Math.ceil(viewport.width * density);
    canvas.height = Math.ceil(viewport.height * density);
    canvas.style.width = viewport.width + 'px';
    canvas.style.height = viewport.height + 'px';
    canvas.style.left = -layout.x + 'px';
    canvas.style.top = -layout.y + 'px';
    canvas.setAttribute('aria-label', 'PDF ' + locationLabel().toLowerCase());
    refs['pdf-status'].textContent = '';
    canvas.hidden = false;
    if (position.fraction) refs.reader.scrollTop = position.fraction * maxScroll();
    pdfTask = page.render({
      canvasContext: canvas.getContext('2d'), viewport,
      transform: [density, 0, 0, density, 0, 0]
    });
    renderPdfText(page, viewport, token, layout);
    await pdfTask.promise;
  } catch (error) {
    if (token === pdfRender && error.name !== 'RenderingCancelledException') {
      display.hidden = false;
      reflowArticle.hidden = true;
      canvas.hidden = true;
      refs['pdf-status'].textContent = 'This page could not be displayed.';
    }
  }
}
function goToChapter(index, fraction = 0, anchor = '', match, textOffset = null) {
  if (!book) return;
  scrollLocationDirty = false;
  queuedPageTurn = 0;
  pageInChapter = 1;
  position = { chapter: clamp(Math.floor(index), 0, bookSize() - 1), fraction: clamp(fraction, 0, 1), textOffset };
  if (book.type === 'pdf') {
    refs.reader.scrollTop = refs.reader.scrollLeft = 0;
    renderPdf();
  } else {
    renderChapter(anchor, match);
  }
  if (currentTab === 'contents') {
    const outlet = refs['sidebar-content'];
    outlet.querySelectorAll('[data-chapter]').forEach(row => row.setAttribute('aria-current', String(Number(row.dataset.chapter) === position.chapter)));
    if ($('pdf-page-number')) $('pdf-page-number').value = position.chapter + 1;
  }
  updateProgress();
  persist();
}
function indexBook(item) {
  if (!item.chapters) return item;
  item.totalWeight = 0;
  for (const chapter of item.chapters) {
    chapter.search ??= chapter.paragraphs.join('\n');
    chapter.weight = Math.max(1, chapter.search.length);
    item.totalWeight += chapter.weight;
  }
  return item;
}
function showBookMetadata() {
  refs['status-strip'].hidden = false;
  refs['top-title'].textContent = book.title;
  refs['top-author'].textContent = book.author || (book.type === 'text' ? 'Plain text' : book.type.toUpperCase());
  refs['status-title'].textContent = book.title;
  refs['status-author'].textContent = book.author || 'Unknown author';
  document.title = book.title + ' · KOfolio';
}

function missingSamples() {
  const activeIds = new Set(books.map(item => item.id));
  return bundledSamples.filter(item => !activeIds.has(item.id));
}
async function restoreSampleBooks() {
  try {
    let available = bundledSamples;
    if (!available.length) {
      const response = await fetch('./assets/classics.json');
      if (!response.ok) throw new Error('Missing bundled books');
      available = await response.json();
      bundledSamples = available;
    }
    const activeIds = new Set(books.map(item => item.id));
    const toRestore = available.filter(item => !activeIds.has(item.id));
    if (!toRestore.length) {
      toast('Sample books are already in your library.');
      return;
    }
    for (const sample of toRestore) {
      await removeBook(sample.id);
    }
    const restored = toRestore.map(sample => indexBook(structuredClone(sample)));
    books = [...restored, ...books];
    if (refs.panel.open) refs.panel.close();
    if (!book) await openBook(restored[0]);
    else renderSidebar();
    persist();
    toast(restored.length === 1 ? 'Restored 1 sample book' : `Restored ${restored.length} sample books`);
  } catch {
    toast('The bundled sample books could not be restored.');
  }
}
function showEmptyLibrary() {
  delete refs.typeset.dataset.stacked;
  refs.typeset.hidden = false;
  const actions = [
    el('p', 'empty-text', 'Import a book to start reading.'),
    button('Import books', 'menu-action', () => refs['file-input'].click(), 'plus')
  ];
  if (missingSamples().length) {
    actions.push(button('Restore sample books', 'menu-action', () => restoreSampleBooks(), 'books'));
  }
  refs.typeset.replaceChildren(...actions);
  refs['pdf-view'].hidden = true;
  refs['pdf-reflow'].hidden = true;
  refs.reader.scrollTop = refs.reader.scrollLeft = 0;
  refs['top-title'].textContent = 'KOfolio';
  refs['top-author'].textContent = '';
  refs['top-reading-progress'].hidden = true;
  refs['status-strip'].hidden = true;
  document.title = 'KOfolio · Pocket reader';
  changeTab('books');
  updateProgress();
}

async function openBook(item) {
  if (book && books.includes(book)) persist();
  const token = ++openSequence;
  pdfRender++;
  pdfTask?.cancel();
  pdfTask = null;
  pdfTextTask?.cancel();
  pdfTextTask = null;
  refs['pdf-page'].querySelector('.pdf-text-layer')?.remove();
  pdf?.destroy().catch(() => {});
  pdf = null;
  pdfText = new Map();
  pdfCrops = new Map();
  for (const url of imageUrls.values()) URL.revokeObjectURL(url);
  imageUrls = new Map();
  book = item;
  layoutSequence++;
  pageIndex = undefined;
  chapterBody = undefined;
  pagedLayout = undefined;
  position = { ...startingPosition, ...positions[book?.id] };
  pendingLayout = false;
  scrollLocationDirty = false;
  loadActiveSettings();
  settingsTab = undefined;
  for (const name of ['search-button', 'bookmark-button', 'more-button']) {
    refs[name].disabled = !book;
  }
  if (!book) {
    showEmptyLibrary();
    return;
  }
  showBookMetadata();
  if (book.type === 'pdf') {
    refs['pdf-canvas'].hidden = true;
    refs['pdf-status'].textContent = 'Opening PDF…';
  }
  renderSidebar();
  const requestedPosition = { ...position };
  goToChapter(requestedPosition.chapter, requestedPosition.fraction, '', undefined, requestedPosition.textOffset);
  if (book.type === 'pdf') {
    try {
      const doc = await pdfDocument(book.file);
      if (token !== openSequence) return doc.destroy();
      pdf = doc;
      renderPdf();
      const metadata = await pdfMetadata(doc);
      if (token !== openSequence) return;
      if (metadata.title || metadata.author) {
        book.title = metadata.title || book.title;
        book.author = metadata.author || book.author;
        showBookMetadata();
        if (currentTab === 'books') renderSidebar();
      }
    } catch {
      if (token === openSequence) refs['pdf-status'].textContent = 'This PDF could not be reopened.';
    }
  }
}

function showPanel(title, content) {
  if (refs.panel.dataset.dictionary === 'true') window.speechSynthesis?.cancel();
  refs.panel.dataset.dictionary = 'false';
  refs['panel-title'].textContent = title;
  refs['panel-content'].replaceChildren(content);
  if (!refs.panel.open) refs.panel.showModal();
}
function applySettings() {
  applyReaderSettings(settings, installedFonts, {
    book, app: refs.app, reader: refs.reader, typeset: refs.typeset, reflow: refs['pdf-reflow']
  });
}
function activePreferences() {
  return bookSettings[book?.id] || globalSettings;
}
function loadActiveSettings() {
  Object.assign(settings, globalSettings, activePreferences());
  applySettings();
  setReadingStatus(settings.status);
}
function refreshLayout({ section = false, pdfPage = false } = {}) {
  cancelAnimationFrame(settingsFrame);
  const item = book;
  settingsFrame = requestAnimationFrame(() => {
    if (item !== book) return;
    if (book?.type === 'pdf') {
      if (pdfPage) renderPdf();
    } else if (chapterBody) {
      if (section) renderChapter();
      else placePosition();
    }
  });
}
function changeSetting(key, value, redraw) {
  if (scrollLocationDirty && !pendingLayout) captureReadingLocation();
  activePreferences()[key] = value;
  settings[key] = value;
  applySettings();
  if (key === 'status') setReadingStatus(value);
  if (layoutKeys.has(key) || pdfLayoutKeys.has(key)) {
    if (layoutKeys.has(key)) pagedLayout = undefined;
    const section = ['publisherStyle', 'publisherFonts', 'renderStyle'].includes(key);
    refreshLayout({ section, pdfPage: pdfLayoutKeys.has(key) });
  }
  updateProgress();
  persist();
  if (redraw) showSettings(true);
}
function changeSettingsScope(specific) {
  if (!book) return;
  if (scrollLocationDirty && !pendingLayout) captureReadingLocation();
  if (specific) bookSettings[book.id] = { ...settings };
  else delete bookSettings[book.id];
  loadActiveSettings();
  refreshLayout({ section: true, pdfPage: true });
  persist();
  showSettings(true);
}
function resetReaderSettings() {
  if (scrollLocationDirty && !pendingLayout) captureReadingLocation();
  Object.assign(activePreferences(), defaultSettings);
  loadActiveSettings();
  refreshLayout({ section: true, pdfPage: true });
  persist();
  showSettings(true);
  toast('Reading settings reset');
}
async function registerFont(record) {
  const family = 'FolioFont-' + record.id;
  const face = await new FontFace(family, await record.file.arrayBuffer()).load();
  document.fonts.add(face);
  installedFonts.set(record.id, { ...record, family, face });
}
async function restoreFonts() {
  if (!('FontFace' in window)) return;
  const records = await getFonts();
  await Promise.allSettled(records.map(registerFont));
}
async function importReaderFont(file) {
  if (!/\.(?:ttf|otf|woff2?)$/i.test(file.name) || file.size > 22 * 1024 * 1024) {
    toast('Choose a font file under 22 MB in TTF, OTF, WOFF or WOFF2 format.');
    return;
  }
  const record = { id: crypto.randomUUID(), label: file.name.replace(/\.[^.]+$/, ''), file };
  try {
    await registerFont(record);
    await putFont(record);
    changeSetting('font', record.id, refs.panel.open);
  } catch {
    const installed = installedFonts.get(record.id);
    if (installed) document.fonts.delete(installed.face);
    installedFonts.delete(record.id);
    toast('This font could not be imported.');
  }
}
async function deleteReaderFont(id) {
  try {
    await removeFont(id);
    const installed = installedFonts.get(id);
    if (installed) document.fonts.delete(installed.face);
    installedFonts.delete(id);
    for (const profile of [globalSettings, ...Object.values(bookSettings)]) {
      for (const key of ['font', 'fallback']) {
        if (profile[key] === id) profile[key] = defaultSettings[key];
      }
    }
    loadActiveSettings();
    refreshLayout();
    persist();
    if (refs.panel.open) showSettings(true);
  } catch {
    toast('This font could not be removed.');
  }
}
function showSettings(keepScroll = false) {
  const offset = keepScroll ? refs.panel.scrollTop : 0;
  const content = settingsPanel({
    settings, fonts: installedFonts, pdf: book?.type === 'pdf', hasBook: Boolean(book),
    specific: Boolean(bookSettings[book?.id]), tab: settingsTab,
    onTab: tab => { settingsTab = tab; showSettings(); },
    set: changeSetting, onScope: changeSettingsScope, onReset: resetReaderSettings,
    onFont: importReaderFont, onDeleteFont: deleteReaderFont
  });
  showPanel('Reading settings', content);
  refs.panel.scrollTop = offset;
}
function toggleFocus() {
  refs.panel.close();
  const enabled = refs.app.classList.toggle('focus');
  refs['focus-exit'].hidden = !enabled;
  if (chapterBody) placePosition();
  if (book?.type === 'pdf') renderPdf();
}
function showHelp() {
  const panel = el('div');
  panel.append(
    el('p', '', 'On iPhone or iPad, open KOfolio in Safari. Tap Share, then Add to Home Screen. If prompted, turn on Open as Web App.'),
    el('p', '', 'Open the Home Screen app once while online. Import books there to keep them in the app’s offline library.'),
    el('p', '', 'Swipe horizontally, tap a page edge, or use the arrow keys to turn pages. Tap the strip at the bottom to show or hide the reading status.'),
    el('p', '', 'Select a word for its definition, or open Dictionary from the reading menu. Tap the speaker to hear the word. Select text in EPUB or TXT to save a highlight or add a note.')
  );
  showPanel('Use KOfolio on iOS', panel);
}
function showReadme() {
  const panel = el('div');
  const actions = el('div', 'menu-list');
  actions.append(
    button('View on GitHub', 'menu-action', () => {
      window.open('https://github.com/dgk4201/kofolio', '_blank', 'noopener,noreferrer');
    }, 'books'),
    button('Back to Reading options', 'menu-action', showMore)
  );
  panel.append(
    el('p', '', 'KOfolio is a lightweight, browser-based e-book reader inspired by KOReader, built for iPhone, iPad, and desktop browsers—with no App Store install, jailbreaking, or sideloading required.'),
    el('p', '', '100% client-side: your books, reading progress, bookmarks, and preferences stay locally in your browser with no accounts, servers, or tracking.'),
    el('p', '', 'Quick start on iOS: open KOfolio in Safari, tap Share → Add to Home Screen, and import your EPUB, PDF, or TXT files.'),
    el('p', '', 'Shared freely “as-is” under the MIT License with no active customer support. Pull requests and forks are welcome.'),
    actions
  );
  showPanel('Read Me', panel);
}

const SYNC_STORAGE_KEY = 'kofolio-sync-config';
function loadSyncConfig() {
  try {
    return JSON.parse(localStorage.getItem(SYNC_STORAGE_KEY) || '{}');
  } catch {
    return {};
  }
}
function saveSyncConfig(cfg) {
  localStorage.setItem(SYNC_STORAGE_KEY, JSON.stringify(cfg));
}
function getDeviceId() {
  let id = localStorage.getItem('kofolio-device-id');
  if (!id) {
    id = crypto.randomUUID().slice(0, 12);
    localStorage.setItem('kofolio-device-id', id);
  }
  return id;
}

function showSync() {
  if (!book) return;
  const cfg = loadSyncConfig();
  const container = el('div', 'sync-panel');
  const currentPct = scalarProgress();
  const pctLabel = Math.round(currentPct * 100) + '%';

  const quickCard = el('div', 'sync-section');
  const quickTitle = el('h3', 'sync-heading', 'Quick Device Handoff (No Server Needed)');
  const quickDesc = el('p', '', `Current position: ${pctLabel}. Share or copy this link to jump straight to the furthest page on your iPhone or iPad.`);
  const shareBtn = button('Share / Copy Sync Link', 'menu-action', async () => {
    const key = bookSyncKey(book, 'auto');
    const syncUrl = `${location.origin}${location.pathname}#sync=${encodeURIComponent(key)}&p=${currentPct.toFixed(4)}&t=${encodeURIComponent(book.title)}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: `${book.title} (${pctLabel})`, url: syncUrl });
        return;
      } catch (e) {
        if (e.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(syncUrl);
      toast(`Copied sync link (${pctLabel})`);
    } catch {
      prompt('Copy this sync link:', syncUrl);
    }
  }, 'mark');
  quickCard.append(quickTitle, quickDesc, shareBtn);

  const cloudCard = el('div', 'sync-section');
  const cloudTitle = el('h3', 'sync-heading', 'KOReader Cloud Sync (Furthest Page)');
  const serverInput = el('input', 'sync-input');
  serverInput.type = 'url';
  serverInput.placeholder = 'https://sync.koreader.rocks';
  serverInput.value = cfg.server || 'https://sync.koreader.rocks';

  const userInput = el('input', 'sync-input');
  userInput.type = 'text';
  userInput.placeholder = 'Username';
  userInput.value = cfg.username || '';

  const passInput = el('input', 'sync-input');
  passInput.type = 'password';
  passInput.placeholder = 'Password';
  passInput.value = cfg.password || '';

  const matchSelect = el('select', 'control-select');
  matchSelect.innerHTML = '<option value="auto">Auto (File hash, or Title)</option><option value="binary">File hash (KOReader Binary)</option><option value="title">Title &amp; Author</option>';
  matchSelect.value = cfg.matchMode || 'auto';

  const statusMsg = el('p', 'sync-status', '');

  const syncBtn = button('Sync to Furthest Page', 'menu-action', async () => {
    const server = serverInput.value.trim() || 'https://sync.koreader.rocks';
    const username = userInput.value.trim();
    const password = passInput.value;
    const matchMode = matchSelect.value;
    if (!username || !password) {
      statusMsg.textContent = 'Enter your username and password first.';
      return;
    }
    saveSyncConfig({ server, username, password, matchMode });
    syncBtn.disabled = true;
    statusMsg.textContent = 'Checking sync server…';
    try {
      const docKey = bookSyncKey(book, matchMode);
      const localPct = scalarProgress();
      const remote = await kosyncPull({ server, username, password, document: docKey });
      const remotePct = remote ? clamp(remote.percentage, 0, 1) : 0;
      if (remote && remotePct > localPct + 0.002) {
        refs.panel.close();
        jumpToPercentage(remotePct);
        toast(`Synced forward to ${Math.round(remotePct * 100)}%`);
      } else if (localPct > remotePct + 0.002 || !remote) {
        await kosyncPush({ server, username, password, document: docKey, percentage: localPct, deviceId: getDeviceId() });
        statusMsg.textContent = `Saved ${Math.round(localPct * 100)}% to sync server.`;
        toast(`Pushed ${Math.round(localPct * 100)}% to sync`);
      } else {
        statusMsg.textContent = `Already in sync at ${Math.round(localPct * 100)}%.`;
      }
    } catch (err) {
      statusMsg.textContent = 'Could not reach sync server from the browser (CORS may block sync.koreader.rocks without a proxy). Use Quick Device Handoff above or a CORS-enabled KOSync URL.';
    } finally {
      syncBtn.disabled = false;
    }
  }, 'books');

  const backBtn = button('Back to Reading options', 'menu-action', showMore);
  cloudCard.append(cloudTitle, serverInput, userInput, passInput, matchSelect, syncBtn, statusMsg);
  container.append(quickCard, cloudCard, backBtn);
  showPanel('Sync progress', container);
}

function applySyncHash() {
  if (!location.hash.startsWith('#sync=')) return;
  const params = new URLSearchParams(location.hash.slice(1));
  const key = params.get('sync') || '';
  const pct = parseFloat(params.get('p'));
  const title = (params.get('t') || '').trim().toLowerCase();
  if (Number.isNaN(pct)) return;
  const match = books.find(b => bookSyncKey(b, 'auto') === key) ||
    books.find(b => (b.title || '').trim().toLowerCase() === title);
  history.replaceState(null, '', location.pathname + location.search);
  if (!match) {
    toast('Import this book first to sync its page.');
    return;
  }
  const openAndJump = () => {
    const cur = scalarProgress();
    if (pct > cur + 0.002) {
      jumpToPercentage(pct);
      toast(`Synced forward to ${Math.round(pct * 100)}%`);
    } else {
      toast(`Already at or past ${Math.round(pct * 100)}% (${Math.round(cur * 100)}%)`);
    }
  };
  if (book?.id !== match.id) {
    openBook(match).then(openAndJump);
  } else {
    openAndJump();
  }
}
window.addEventListener('hashchange', applySyncHash);

function showMore() {
  if (!book) return;
  const menu = el('div', 'menu-list');
  const reveal = tab => {
    refs.panel.close();
    changeTab(tab, true);
  };
  menu.append(
    button('Dictionary', 'menu-action', () => showDictionary(), 'dictionary'),
    button('Table of contents', 'menu-action', () => reveal('contents'), 'list'),
    button('Bookmarks and highlights', 'menu-action', () => reveal('saved'), 'mark'),
    button('Sync progress', 'menu-action', showSync, 'books'),
    button('Focus mode', 'menu-action', toggleFocus, 'expand'),
    button('Add to Home Screen', 'menu-action', showHelp, 'device'),
    button('Read Me', 'menu-action', showReadme, 'books')
  );
  if (book.source) {
    menu.append(button('View Project Gutenberg edition', 'menu-action', () => {
      window.open(book.source, '_blank', 'noopener,noreferrer');
    }, 'books'));
  }
  if (missingSamples().length) {
    menu.append(button('Restore sample books', 'menu-action', () => restoreSampleBooks(), 'books'));
  }
  menu.append(button('Remove this book', 'menu-action danger', () => confirmRemove(book, showMore), 'trash'));
  showPanel('Reading options', menu);
}
function confirmRemove(target = book, onCancel = showMore) {
  if (!target) return;
  const container = el('div', 'menu-list');
  container.append(
    el('p', '', 'Remove “' + target.title + '” and its saved progress and annotations from this device?'),
    button('Remove book', 'menu-action danger', async event => {
      const confirm = event.currentTarget;
      confirm.disabled = true;
      try {
        if (target.builtIn) await putBook({ id: target.id, removedSample: true });
        else await removeBook(target.id);
        books = books.filter(item => item.id !== target.id);
        delete positions[target.id];
        delete bookmarks[target.id];
        delete annotations[target.id];
        delete bookSettings[target.id];
        if (coverUrls.has(target.id)) URL.revokeObjectURL(coverUrls.get(target.id));
        coverUrls.delete(target.id);
        refs.panel.close();
        if (book?.id === target.id) openBook(books[0]);
        else renderSidebar();
        persist();
        toast('Book removed');
      } catch {
        confirm.disabled = false;
        toast('This book could not be removed.');
      }
    }, 'trash'),
    button('Cancel', 'menu-action', onCancel)
  );
  showPanel('Remove book', container);
}

function findMatches(haystack, query) {
  const hay = haystack.toLowerCase();
  const needle = query.toLowerCase();
  const found = [];
  let offset = hay.indexOf(needle);
  while (offset !== -1 && found.length < 75) {
    found.push(offset);
    offset = hay.indexOf(needle, offset + needle.length);
  }
  return found;
}
function resultRow(title, text, offset, query, callback) {
  const result = button('', 'search-result', callback);
  const before = Math.max(0, offset - 42);
  const end = Math.min(text.length, offset + query.length + 52);
  const snippet = el('span');
  snippet.append(
    document.createTextNode((before ? '…' : '') + text.slice(before, offset)),
    el('mark', '', text.slice(offset, offset + query.length)),
    document.createTextNode(text.slice(offset + query.length, end) + (end < text.length ? '…' : ''))
  );
  result.append(el('small', '', title), snippet);
  return result;
}
async function runSearch(query, results) {
  const sequence = ++searchSequence;
  const current = book;
  if (query.length < 2 || !current) {
    results.replaceChildren(el('p', '', 'Enter at least two characters.'));
    return;
  }
  results.replaceChildren(el('p', '', 'Searching…'));
  const rows = [];
  function collect(index, text, title, highlight) {
    for (const offset of findMatches(text, query)) {
      rows.push(resultRow(title, text, offset, query, () => {
        refs.panel.close();
        goToChapter(index, 0, '', highlight ? { start: offset, end: offset + query.length } : undefined);
      }));
      if (rows.length >= 75) break;
    }
  }
  if (current.type === 'pdf' && !pdf) {
    results.replaceChildren(el('p', '', 'Wait for the PDF to open, then try searching again.'));
    return;
  }
  if (current.type === 'pdf') {
    const doc = pdf;
    try {
      for (let index = 0; index < current.pages && rows.length < 75; index++) {
        if (sequence !== searchSequence || doc !== pdf) return;
        if (!pdfText.has(index)) {
          const page = await doc.getPage(index + 1);
          const content = await page.getTextContent();
          if (doc !== pdf) return;
          pdfText.set(index, content.items.map(item => item.str || '').join(' '));
        }
        collect(index, pdfText.get(index), 'Page ' + (index + 1), false);
      }
    } catch {
      if (sequence === searchSequence) results.replaceChildren(el('p', '', 'Text could not be read from this PDF.'));
      return;
    }
  } else if (current.type !== 'pdf') {
    for (let chapter = 0; chapter < current.chapters.length && rows.length < 75; chapter++) {
      const item = current.chapters[chapter];
      collect(chapter, item.search, item.title, true);
    }
  }
  if (sequence !== searchSequence) return;
  results.replaceChildren(...(rows.length ? rows : [el('p', '', current.type === 'pdf' ? 'No matching text in this PDF.' : 'No matches in this book.')]));
}
function showSearch() {
  if (!book) return;
  const content = el('div');
  const input = el('input', 'search-input');
  input.type = 'search';
  input.placeholder = 'Search this book';
  input.setAttribute('aria-label', 'Search query');
  const results = el('div', 'search-results');
  results.setAttribute('aria-live', 'polite');
  let timer;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    searchSequence++;
    timer = setTimeout(() => { if (input.isConnected) runSearch(input.value.trim(), results); }, 180);
  });
  content.append(input, results);
  showPanel('Search book', content);
  input.focus();
}

const partOfSpeech = { n: 'Noun', v: 'Verb', a: 'Adjective', r: 'Adverb' };

function dictionaryEntry(entry) {
  const result = el('div');
  const heading = el('h3', 'dictionary-word', entry.word);
  const pronunciation = el('div', 'dictionary-pronunciation');
  const soundStatus = el('small', 'dictionary-credit');
  soundStatus.setAttribute('role', 'status');
  const listen = button('Pronounce', 'dictionary-audio', () => {
    soundStatus.textContent = '';
    sayWord(entry.word, () => { soundStatus.textContent = 'Spoken pronunciation is unavailable on this device.'; });
  }, 'speaker');
  listen.disabled = !('speechSynthesis' in window && 'SpeechSynthesisUtterance' in window);
  listen.setAttribute('aria-label', 'Pronounce ' + entry.word);
  listen.title = 'Hear pronunciation';
  const sounds = el('div', 'dictionary-sounds');
  if (entry.pronunciation) sounds.append(el('span', '', entry.pronunciation));
  sounds.append(listen);
  pronunciation.append(sounds, soundStatus);
  result.append(heading, pronunciation);
  if (entry.base) {
    const base = entry.base + (entry.basePronunciation ? ' ' + entry.basePronunciation : '');
    result.append(el('div', 'dictionary-pronunciation', 'Base form ' + base));
  }

  if (entry.senses) {
    for (const [part, label] of Object.entries(partOfSpeech)) {
      if (!entry.senses[part]) continue;
      const section = el('section', 'dictionary-sense');
      const list = el('ol');
      for (const [meaning, ...examples] of entry.senses[part]) {
        const definition = el('li', '', meaning);
        for (const example of examples) definition.append(el('q', '', example));
        list.append(definition);
      }
      section.append(el('h4', '', label), list);
      result.append(section);
    }
  } else {
    result.append(el('p', 'dictionary-sense', 'Only the pronunciation is available for this word.'));
  }
  result.append(el('small', 'dictionary-credit', 'Definitions from WordNet · US pronunciation'));
  return result;
}

function showDictionary(initialWord = '', passage) {
  const content = el('div');
  const form = el('form', 'dictionary-form');
  const input = el('input', 'search-input');
  input.type = 'search';
  input.placeholder = 'Look up an English word';
  input.setAttribute('aria-label', 'Dictionary word');
  input.autocomplete = 'off';
  input.autocapitalize = 'none';
  input.spellcheck = false;
  input.maxLength = 100;
  input.value = initialWord;
  const submit = el('button', 'menu-action', 'Look up');
  submit.type = 'submit';
  const results = el('div', 'dictionary-result');
  const feedback = el('p');
  feedback.setAttribute('role', 'status');
  results.append(feedback);
  let query = 0;
  let inputTimer;

  async function define() {
    clearTimeout(inputTimer);
    if (!results.isConnected || !refs.panel.open) return;
    const token = ++query;
    feedback.className = '';
    const word = input.value.trim();
    if (!word) {
      feedback.textContent = 'Enter a word to look it up.';
      results.replaceChildren(feedback);
      return;
    }
    feedback.textContent = 'Looking up…';
    results.replaceChildren(feedback);
    try {
      const entry = await lookup(word);
      if (token !== query || !results.isConnected || !refs.panel.open) return;
      if (entry) {
        feedback.textContent = 'Dictionary entry for ' + entry.word;
        feedback.className = 'visually-hidden';
        results.replaceChildren(feedback, dictionaryEntry(entry));
      } else {
        feedback.textContent = 'No English entry found for “' + word + '”.';
        results.replaceChildren(feedback);
      }
    } catch {
      if (token === query && results.isConnected) {
        feedback.textContent = 'This part of the dictionary is unavailable. Open KOfolio online to finish loading it.';
      }
    }
  }
  form.append(input, submit);
  form.addEventListener('submit', event => {
    event.preventDefault();
    input.blur();
    define();
  });
  input.addEventListener('input', () => {
    clearTimeout(inputTimer);
    query++;
    inputTimer = setTimeout(define, 300);
  });
  content.append(form);
  if (passage) {
    content.append(button('Highlight selected word', 'dictionary-highlight', () => highlightSelection(passage)));
  }
  content.append(results);
  showPanel('Dictionary', content);
  refs.panel.dataset.dictionary = 'true';
  if (initialWord) {
    window.getSelection()?.removeAllRanges();
    define();
  } else {
    input.focus();
  }
}

function highlightSelection(passage) {
  if (!passage) return;
  const { start, end, quote } = passage;
  const entry = { start, end, quote, ...position, id: crypto.randomUUID() };
  if (arrayFor(annotations).some(item => item.chapter === entry.chapter && item.start < entry.end && item.end > entry.start)) {
    toast('This selection overlaps an existing highlight.');
    return;
  }
  openNote(entry, false);
}
const highlightButton = button('Highlight', '', () => highlightSelection(selection));
const defineButton = button('Define', '', () => {
  const word = selectedWord(selection?.quote);
  if (word) showDictionary(word, chapterBody ? selection : undefined);
});
const selectionActions = el('div', 'selection-actions');
selectionActions.hidden = true;
selectionActions.append(defineButton, highlightButton);
for (const action of [defineButton, highlightButton]) {
  action.addEventListener('pointerdown', event => event.preventDefault());
}
refs.main.append(selectionActions);
function openNote(entry, existing) {
  const active = book;
  const form = el('form');
  form.append(el('p', 'note-quote', entry.quote.slice(0, 360) + (entry.quote.length > 360 ? '…' : '')));
  const note = el('textarea', 'note-input');
  note.rows = 3;
  note.maxLength = 1000;
  note.placeholder = 'Add a note (optional)';
  note.setAttribute('aria-label', 'Highlight note');
  note.value = entry.note || '';
  const submit = el('button', 'menu-action', existing ? 'Save note' : 'Save highlight');
  submit.type = 'submit';
  form.append(note, submit);
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (active !== book) return;
    const items = arrayFor(annotations);
    const annotation = { ...entry, note: note.value.trim() };
    annotations[book.id] = existing ? items.map(item => item.id === entry.id ? annotation : item) : [...items, annotation];
    refs.panel.close();
    window.getSelection()?.removeAllRanges();
    renderChapter();
    if (currentTab === 'saved') renderSidebar();
    persist();
    toast(existing ? 'Note saved' : 'Highlight saved');
  });
  showPanel(existing ? 'Edit highlight' : 'Save highlight', form);
}

async function importFiles(files) {
  if (!files.length) return;
  if (importing) {
    toast('Wait for the current import to finish.');
    return;
  }
  importing = true;
  toast('Importing ' + (files.length === 1 ? 'book…' : files.length + ' books…'));
  let newest;
  let successful = 0;
  const failed = [];
  for (const file of files) {
    try {
      const item = await importBook(file);
      await putBook(item);
      newest = indexBook(item);
      books.push(newest);
      successful++;
    } catch (error) {
      failed.push(error.name === 'QuotaExceededError' ? 'This device has run out of browser storage.' : (error.message || 'This book could not be imported.'));
    }
  }
  if (newest) {
    changeTab('books');
    if (mobile.matches) setSidebar(false);
    openBook(newest);
  }
  importing = false;
  if (failed.length) {
    toast((successful ? successful + ' imported. ' : '') + failed[0]);
  } else {
    toast(successful === 1 ? 'Book imported' : successful + ' books imported');
  }
}

refs.reader.addEventListener('focusin', event => {
  if (!spreadView() || pendingLayout || !refs.typeset.contains(event.target)) return;
  const rect = event.target.getBoundingClientRect();
  const view = readingBounds();
  if (rect.right > view.left && rect.left < view.right && rect.bottom > view.top && rect.top < view.bottom) return;
  revealRect(rect);
  captureReadingLocation();
  updateProgress();
  scheduleSave();
});
refs.reader.addEventListener('scroll', () => {
  if (!chapterBody || pendingLayout || spreadView()) return;
  scrollLocationDirty = true;
  const bound = maxScroll();
  position.fraction = bound ? clamp(refs.reader.scrollTop / bound, 0, 1) : 0;
  updateProgress();
  scheduleSave();
}, { passive: true });
function edgeOfScroll(direction) {
  const top = refs.reader.scrollTop;
  return direction < 0 ? top <= 2 : top >= maxScroll() - 2;
}
function turnAtScrollBoundary(direction) {
  const enabled = book?.type === 'pdf' ? settings.pdfContinuous : settings.flow === 'scroll';
  if (!book || !enabled || spreadView() || pendingLayout || !edgeOfScroll(direction)) return;
  const index = position.chapter + direction;
  if (index < 0 || index >= bookSize() || performance.now() - lastBoundaryTurn < 700) return;
  lastBoundaryTurn = performance.now();
  goToChapter(index, direction < 0 ? 1 : 0);
}
refs.reader.addEventListener('wheel', event => {
  if (Math.abs(event.deltaY) > Math.max(Math.abs(event.deltaX), 8)) turnAtScrollBoundary(Math.sign(event.deltaY));
}, { passive: true });
refs.reader.addEventListener('click', event => {
  const annotation = event.target.closest('[data-annotation]');
  if (annotation) {
    const entry = arrayFor(annotations).find(item => item.id === annotation.dataset.annotation);
    if (entry) openNote(entry, true);
    return;
  }
  const link = event.target.closest('[data-epub-link]');
  if (link) {
    event.preventDefault();
    const chapter = book.chapters.findIndex(item => item.path === link.dataset.epubLink);
    if (chapter >= 0) goToChapter(chapter, 0, link.dataset.anchor);
    return;
  }
  if (!settings.taps || event.detail === 0 || event.target.closest('a,button') || window.getSelection()?.toString()) return;
  const bounds = refs.reader.getBoundingClientRect();
  const ratio = (event.clientX - bounds.left) / bounds.width;
  if (ratio < .16 || ratio > .84) turnHorizontally(ratio < .16 ? -1 : 1);
});
refs.reader.addEventListener('touchstart', event => {
  if (event.touches.length !== 1) { touchStart = null; return; }
  const point = event.touches[0];
  touchStart = { x: point.clientX, y: point.clientY, top: edgeOfScroll(-1), bottom: edgeOfScroll(1) };
}, { passive: true });
refs.reader.addEventListener('touchend', event => {
  if (!touchStart) return;
  const dx = event.changedTouches[0].clientX - touchStart.x;
  const dy = event.changedTouches[0].clientY - touchStart.y;
  const start = touchStart;
  touchStart = null;
  if (window.getSelection()?.toString()) return;
  if (Math.abs(dx) > 58 && Math.abs(dy) < Math.abs(dx) * .48) {
    event.preventDefault();
    turnHorizontally(dx < 0 ? 1 : -1);
  } else if (Math.abs(dy) > 55 && Math.abs(dx) < Math.abs(dy) * .48 && (dy > 0 ? start.top : start.bottom)) {
    turnAtScrollBoundary(dy > 0 ? -1 : 1);
  }
}, { passive: false });
refs.reader.addEventListener('touchcancel', () => { touchStart = null; }, { passive: true });

function scheduleWordLookup() {
  clearTimeout(wordLookupTimer);
  const passage = selection;
  const word = passage?.word;
  if (!word || mouseSelecting || refs.panel.open) return;

  const readingBook = book;
  const readingChapter = position.chapter;
  wordLookupTimer = setTimeout(() => {
    if (selection === passage && book === readingBook && position.chapter === readingChapter && !refs.panel.open) {
      showDictionary(word, chapterBody ? passage : undefined);
    }
  }, selectionPointer === 'touch' ? 650 : 200);
}

refs.reader.addEventListener('pointerdown', event => {
  selectionPointer = event.pointerType;
  mouseSelecting = event.pointerType === 'mouse';
  clearTimeout(wordLookupTimer);
});
function stopMouseSelection(event) {
  if (event.pointerType !== 'mouse' || !mouseSelecting) return;
  mouseSelecting = false;
  scheduleWordLookup();
}
document.addEventListener('pointerup', stopMouseSelection);
document.addEventListener('pointercancel', stopMouseSelection);
window.addEventListener('blur', () => {
  mouseSelecting = false;
  clearTimeout(wordLookupTimer);
});
refs.reader.addEventListener('touchstart', () => { selectionPointer = 'touch'; }, { passive: true });

document.addEventListener('selectionchange', () => {
  const active = window.getSelection();
  selection = null;
  const container = chapterBody || (refs['pdf-reflow'].hidden ? refs['pdf-page'].querySelector('.pdf-text-layer') : refs['pdf-reflow']);
  if (container && active && !active.isCollapsed && active.rangeCount && !refs.panel.open) {
    const range = active.getRangeAt(0);
    if (container.contains(range.startContainer) && container.contains(range.endContainer)) {
      const offset = document.createRange();
      offset.selectNodeContents(container);
      offset.setEnd(range.startContainer, range.startOffset);
      const start = offset.toString().length;
      const quote = range.toString();
      if (quote.trim() && quote.length < 4000) {
        const before = range.startContainer.nodeType === Node.TEXT_NODE ? range.startContainer.data[range.startOffset - 1] : '';
        const after = range.endContainer.nodeType === Node.TEXT_NODE ? range.endContainer.data[range.endOffset] : '';
        const word = /[\p{L}\p{N}’'-]/u.test((before || '') + (after || '')) ? '' : selectedWord(quote);
        selection = { start, end: start + quote.length, quote, word };
      }
    }
  }
  defineButton.hidden = !selectedWord(selection?.quote);
  highlightButton.hidden = !selection || !chapterBody;
  selectionActions.hidden = defineButton.hidden && highlightButton.hidden;
  scheduleWordLookup();
});
document.addEventListener('keydown', event => {
  if (refs.panel.open || event.defaultPrevented) return;
  if (event.key === 'Escape') {
    if (refs.app.classList.contains('focus')) toggleFocus();
    else if (sidebarOpen && mobile.matches) setSidebar(false);
    return;
  }
  if (event.target.closest?.('button,input,textarea,select,[contenteditable]') || event.altKey || event.metaKey || event.ctrlKey) return;
  if (['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown'].includes(event.key)) {
    event.preventDefault();
    const direction = ['ArrowLeft', 'PageUp'].includes(event.key) ? -1 : 1;
    if (event.key.startsWith('Arrow')) turnHorizontally(direction);
    else changePage(direction);
  }
});
refs['toggle-sidebar'].addEventListener('click', () => setSidebar(!sidebarOpen));
refs.scrim.addEventListener('click', () => setSidebar(false));
refs.brand.addEventListener('click', () => changeTab('books', true));
refs['search-button'].addEventListener('click', showSearch);
refs['type-button'].addEventListener('click', () => showSettings());
refs['status-toggle'].addEventListener('click', () => changeSetting('status', !settings.status));
refs['bookmark-button'].addEventListener('click', toggleBookmark);
refs['more-button'].addEventListener('click', showMore);
refs['focus-exit'].addEventListener('click', toggleFocus);
refs['close-panel'].addEventListener('click', () => refs.panel.close());
refs.panel.addEventListener('close', () => {
  searchSequence++;
  if (refs.panel.dataset.dictionary === 'true') window.speechSynthesis?.cancel();
  refs.panel.dataset.dictionary = 'false';
});
for (const name of ['import-button', 'import-small']) {
  refs[name].addEventListener('click', () => refs['file-input'].click());
}
refs['file-input'].addEventListener('change', event => {
  const files = [...event.target.files];
  event.target.value = '';
  importFiles(files);
});
for (const tab of tabButtons) {
  tab.addEventListener('click', () => changeTab(tab.dataset.tab));
  tab.addEventListener('keydown', event => {
    const index = tabButtons.indexOf(tab);
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = tabButtons[(index + step + tabButtons.length) % tabButtons.length];
    changeTab(next.dataset.tab);
    next.focus();
  });
}
let dragDepth = 0;
window.addEventListener('dragenter', event => {
  if (!event.dataTransfer?.types.includes('Files')) return;
  dragDepth++;
  refs.app.classList.add('drop-target');
});
window.addEventListener('dragover', event => {
  if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
});
window.addEventListener('dragleave', () => {
  if (--dragDepth <= 0) {
    dragDepth = 0;
    refs.app.classList.remove('drop-target');
  }
});
window.addEventListener('drop', event => {
  if (!event.dataTransfer?.files.length) return;
  event.preventDefault();
  dragDepth = 0;
  refs.app.classList.remove('drop-target');
  importFiles([...event.dataTransfer.files]);
});
mobile.addEventListener('change', () => setSidebar(!mobile.matches));
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
  if (settings.theme === 'system') applySettings();
});
if ('ResizeObserver' in window) {
  let timer;
  new ResizeObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (book?.type === 'pdf') renderPdf();
      else if (chapterBody && !pendingLayout) placePosition();
    }, 140);
  }).observe(refs.reader);
}
window.addEventListener('pagehide', persist);
document.addEventListener('visibilitychange', () => { if (document.hidden) persist(); });

async function start() {
  applySettings();
  setSidebar(sidebarOpen);
  setReadingStatus(settings.status);
  changeTab('books');
  const [classics, imported] = await Promise.allSettled([
    fetch('./assets/classics.json').then(response => {
      if (!response.ok) throw new Error('Missing bundled books');
      return response.json();
    }), getBooks(), restoreFonts()
  ]);
  bundledSamples = classics.value || [];
  const savedBooks = imported.value || [];
  const removedSamples = new Set(savedBooks.filter(item => item.removedSample).map(item => item.id));
  const samples = bundledSamples.filter(item => !removedSamples.has(item.id)).map(item => structuredClone(item));
  const personalBooks = savedBooks.filter(item => !item.removedSample).sort((a, b) => a.imported - b.imported);
  books = [...samples, ...personalBooks].map(indexBook);
  renderSidebar();
  applySyncHash();
  await openBook(books.find(item => item.id === persisted.active) || books[0]);
  if (imported.status === 'rejected') toast('The on-device library is unavailable in this browser session.');
  else if (classics.status === 'rejected') toast('The bundled books could not be loaded.');
}
start();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).catch(error => console.warn('Could not enable offline reading', error));
}

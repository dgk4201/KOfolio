import { parseBookStyle, parseInlineBookStyle } from './epub-style.js';
import { koreaderPartialMd5 } from './sync.js?v=1';

const decoder = new TextDecoder();
const htmlTags = new Set('a abbr article aside b blockquote br caption cite code dd del div dl dt em figcaption figure h1 h2 h3 h4 h5 h6 hr i img li ol p pre q rp rt ruby s section small span strong sub sup table tbody td th thead tr u ul'.split(' '));
const blockedTags = new Set(['script', 'style', 'iframe', 'object', 'embed', 'noscript', 'form', 'audio', 'video']);
const imageTypes = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', svg: 'image/svg+xml' };

function xml(source) {
  return new DOMParser().parseFromString(source, 'application/xml');
}
function elements(node, localName) {
  return Array.from(node.getElementsByTagNameNS('*', localName));
}
function text(node, name) {
  return elements(node, name)[0]?.textContent.trim() || '';
}
function decode(value) {
  try { return decodeURIComponent(value); } catch { return value; }
}
function resolvePath(base, ref) {
  try {
    const origin = 'https://folio.invalid';
    const baseUrl = new URL('/' + base.split('/').map(encodeURIComponent).join('/'), origin);
    const target = new URL(ref, baseUrl);
    if (target.origin !== origin) return null;
    return { path: decode(target.pathname.slice(1)), anchor: decode(target.hash.slice(1)) };
  } catch {
    return null;
  }
}
function imageBlob(files, path, mediaType) {
  const type = Object.values(imageTypes).includes(mediaType) ? mediaType : imageTypes[path?.split('.').pop().toLowerCase()];
  return type && files[path]?.length ? new Blob([files[path]], { type }) : undefined;
}
function sanitizeChapter(source, path, files, assets, embeddedFonts, stylesheetCache) {
  const sourceDoc = xml(source);
  const styles = [];
  for (const link of elements(sourceDoc, 'link')) {
    if (!(link.getAttribute('rel') || '').toLowerCase().split(/\s+/).includes('stylesheet')) continue;
    const stylesheet = resolvePath(path, link.getAttribute('href') || '')?.path;
    if (!stylesheet || !files[stylesheet]) continue;
    if (!stylesheetCache.has(stylesheet)) {
      stylesheetCache.set(stylesheet, parseBookStyle(decoder.decode(files[stylesheet]), stylesheet, files, embeddedFonts, resolvePath));
    }
    styles.push(...stylesheetCache.get(stylesheet));
  }
  for (const style of elements(sourceDoc, 'style')) styles.push(...parseBookStyle(style.textContent, path, files, embeddedFonts, resolvePath));
  const inlineStyles = [];
  const fallback = document.createElement('template');
  let original = elements(sourceDoc, 'body')[0];
  if (!original) {
    fallback.innerHTML = source.match(/<body(?:\s[^>]*)?>([\s\S]*?)<\/body\s*>/i)?.[1] ?? source;
    original = fallback.content;
  }
  const clean = document.createElement('div');

  function copyContent(from, destination) {
    for (const node of from.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) {
        destination.append(document.createTextNode(node.data));
        continue;
      }
      if (node.nodeType !== Node.ELEMENT_NODE || blockedTags.has(node.localName.toLowerCase())) continue;
      const localName = node.localName.toLowerCase();
      const tag = localName === 'image' ? 'img' : localName;
      if (!htmlTags.has(tag)) {
        copyContent(node, destination);
        continue;
      }

      const item = document.createElement(tag);
      for (const attr of ['lang', 'dir', 'title', 'colspan', 'rowspan']) {
        if (node.hasAttribute(attr)) item.setAttribute(attr, node.getAttribute(attr));
      }

      if (node.hasAttribute('id')) item.dataset.epubAnchor = node.getAttribute('id');
      if (node.hasAttribute('class')) item.className = node.getAttribute('class').split(/\s+/)
        .filter(name => /^[-_a-zA-Z0-9]+$/.test(name)).map(name => 'epub-' + name).join(' ');
      if (node.hasAttribute('style')) {
        const inline = parseInlineBookStyle(node.getAttribute('style'));
        if (Object.keys(inline).length) item.dataset.epubInline = inlineStyles.push(inline) - 1;
      }

      if (tag === 'img') {
        const src = node.getAttribute('src') ?? node.getAttribute('href') ?? node.getAttribute('xlink:href');
        const assetPath = src && resolvePath(path, src)?.path;
        if (!assetPath) continue;
        const blob = Object.hasOwn(assets, assetPath) ? assets[assetPath] : imageBlob(files, assetPath);
        if (!blob) continue;
        assets[assetPath] = blob;
        item.dataset.epubImage = assetPath;
        item.alt = node.getAttribute('alt') || '';
        for (const dimension of ['width', 'height']) {
          const value = node.getAttribute(dimension);
          if (value && /^\d{1,5}$/.test(value)) item.setAttribute(dimension, value);
        }
      }

      if (tag === 'a') {
        const href = node.getAttribute('href');
        const target = href && resolvePath(path, href);
        if (target) {
          item.href = '#';
          item.dataset.epubLink = target.path;
          item.dataset.anchor = target.anchor;
        } else if (/^https?:\/\//i.test(href || '')) {
          item.href = href;
          item.target = '_blank';
          item.rel = 'noopener noreferrer';
        }
      }

      copyContent(node, item);
      destination.append(item);
    }
  }

  copyContent(original, clean);
  const title = clean.querySelector('h1, h2, h3')?.textContent.trim() || '';
  return { title, html: clean.innerHTML, search: clean.textContent, hasImage: Boolean(clean.querySelector('img')), styles, inlineStyles };
}

function navigation(from, nav, ncx, files) {
  if (nav && files[nav.path]) {
    const doc = document.createElement('template');
    doc.innerHTML = decoder.decode(files[nav.path]);
    const list = Array.from(doc.content.querySelectorAll('nav'));
    const toc = list.find(node => (node.getAttribute('epub:type') || '').split(/\s+/).includes('toc')) || list[0];
    if (toc) return Array.from(toc.querySelectorAll('a[href]')).map(a => ({
      title: a.textContent.trim(), ...resolvePath(nav.path, a.getAttribute('href'))
    }));
  }
  if (ncx && files[ncx.path]) {
    const doc = xml(decoder.decode(files[ncx.path]));
    return elements(doc, 'navPoint').map(point => ({
      title: text(point, 'text'),
      ...resolvePath(ncx.path || from, elements(point, 'content')[0]?.getAttribute('src') || '')
    }));
  }
  return [];
}

export async function readEpub(buffer, filename) {
  const { unzipSync } = await import('./vendor/fflate/index.js');
  let total = 0;
  const files = Object.assign(Object.create(null), unzipSync(new Uint8Array(buffer), {
    filter(file) {
      if (!/\.(?:xml|opf|ncx|html?|xhtml|png|jpe?g|gif|webp|avif|svg|css|woff2?|ttf|otf)$/i.test(file.name)) return false;
      total += file.originalSize;
      if (total > 250 * 1024 * 1024) throw new Error('The expanded EPUB is too large for this reader.');
      return true;
    }
  }));
  if (!files['META-INF/container.xml']) throw new Error('This file does not contain an EPUB package.');
  const container = xml(decoder.decode(files['META-INF/container.xml']));
  const opfPath = elements(container, 'rootfile')[0]?.getAttribute('full-path');
  if (!opfPath || !files[opfPath]) throw new Error('The EPUB package could not be found.');
  const opf = xml(decoder.decode(files[opfPath]));
  const metadata = elements(opf, 'metadata')[0] || opf;
  const manifest = new Map(elements(opf, 'item').map(item => [item.getAttribute('id'), {
    ...resolvePath(opfPath, item.getAttribute('href') ?? ''),
    properties: (item.getAttribute('properties') || '').split(/\s+/),
    type: item.getAttribute('media-type')
  }]));
  const entries = [...manifest.values()];
  const spine = elements(opf, 'spine')[0];
  if (!spine) throw new Error('This EPUB has no reading order.');
  const nav = entries.find(item => item.properties.includes('nav'));
  const ncx = manifest.get(spine.getAttribute('toc')) ?? entries.find(item => item.type === 'application/x-dtbncx+xml');
  const rawContents = navigation(opfPath, nav, ncx, files).filter(item => item.path && item.title);

  const assets = Object.create(null);
  const embeddedFonts = [];
  const stylesheetCache = new Map();
  const chapters = [];
  for (const ref of elements(spine, 'itemref')) {
    const item = manifest.get(ref.getAttribute('idref'));
    if (!item?.path || !files[item.path] || item === nav) continue;
    const content = sanitizeChapter(decoder.decode(files[item.path]), item.path, files, assets, embeddedFonts, stylesheetCache);
    if (!content.search.trim() && !content.hasImage) continue;
    const heading = rawContents.find(entry => entry.path === item.path)?.title;
    chapters.push({ ...content, title: heading || content.title || `Section ${chapters.length + 1}`, path: item.path });
  }
  if (!chapters.length) throw new Error('This EPUB has no readable chapters. It may be protected by DRM.');

  const coverId = elements(metadata, 'meta').find(item => item.getAttribute('name') === 'cover')?.getAttribute('content');
  const coverItem = entries.find(item => item.properties.includes('cover-image')) ?? manifest.get(coverId);
  const contents = rawContents.map(item => ({
    title: item.title, anchor: item.anchor, chapter: chapters.findIndex(chapter => chapter.path === item.path)
  })).filter(item => item.chapter >= 0);
  return {
    type: 'epub', title: text(metadata, 'title') || filename, author: elements(metadata, 'creator').map(node => node.textContent.trim()).filter(Boolean).join(', '),
    language: text(metadata, 'language'), direction: spine.getAttribute('page-progression-direction'), chapters, assets, contents, embeddedFonts,
    cover: coverItem && imageBlob(files, coverItem.path, coverItem.type)
  };
}

export function readText(source, filename) {
  const normalized = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  if (!normalized || normalized.includes('\u0000')) throw new Error('Choose a readable plain-text file.');
  const headings = [...normalized.matchAll(/^(?:chapter|part|book) +(?:\d+|[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten)(?:[^\n]{0,85})$/gim)];
  const chapters = [];
  function addChapter(title, content) {
    const paragraphs = content.trim().split(/\n[\t ]*\n+/).map(p => p.trim()).filter(Boolean);
    if (paragraphs.length) chapters.push({ title, paragraphs });
  }

  if (headings.length > 0) {
    addChapter('Introduction', normalized.slice(0, headings[0].index));
    headings.forEach((heading, index) => addChapter(heading[0].trim(), normalized.slice(heading.index + heading[0].length, headings[index + 1]?.index)));
  }
  if (!chapters.length) {
    const paragraphs = normalized.split(/\n[\t ]*\n+/);
    let chunk = '';
    for (const paragraph of paragraphs) {
      if (chunk.length + paragraph.length > 35000 && chunk) {
        addChapter(chapters.length ? `Section ${chapters.length + 1}` : filename, chunk);
        chunk = '';
      }
      chunk += (chunk ? '\n\n' : '') + paragraph;
    }
    addChapter(chapters.length ? `Section ${chapters.length + 1}` : filename, chunk);
  }
  return { type: 'text', title: filename, author: '', chapters };
}

export async function createPdfTextLayer(page, container, viewport) {
  const { TextLayer } = await import('./vendor/pdf/pdf.min.mjs');
  return new TextLayer({ textContentSource: page.streamTextContent(), container, viewport });
}

export async function pdfMetadata(doc) {
  try {
    const { info } = await doc.getMetadata();
    return {
      title: typeof info?.Title === 'string' ? info.Title.trim() : '',
      author: typeof info?.Author === 'string' ? info.Author.trim() : ''
    };
  } catch {
    return {};
  }
}

export async function pdfDocument(file) {
  const pdf = await import('./vendor/pdf/pdf.min.mjs');
  const root = new URL('./vendor/pdf/', import.meta.url);
  pdf.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.mjs', root).href;
  return pdf.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    isEvalSupported: false,
    cMapUrl: new URL('cmaps/', root).href,
    cMapPacked: true,
    standardFontDataUrl: new URL('standard_fonts/', root).href
  }).promise;
}

export async function importBook(file) {
  const filename = file.name.replace(/\.[^.]+$/, '').replaceAll('_', ' ').trim() || 'Untitled';
  const extension = file.name.split('.').pop().toLowerCase();
  if (!['epub', 'txt', 'pdf'].includes(extension)) throw new Error('Folio opens EPUB, TXT, and PDF files.');
  if (file.size > 150 * 1024 * 1024) throw new Error('This file exceeds the 150 MB import limit.');
  let result;
  if (extension === 'epub') result = await readEpub(await file.arrayBuffer(), filename);
  if (extension === 'txt') result = readText(await file.text(), filename);
  if (extension === 'pdf') {
    let doc;
    try { doc = await pdfDocument(file); } catch { throw new Error('This PDF is unreadable or password protected.'); }
    const pages = doc.numPages;
    const metadata = await pdfMetadata(doc);
    await doc.destroy();
    result = { type: 'pdf', title: metadata.title || filename, author: metadata.author || '', file, pages };
  }
  const syncHash = koreaderPartialMd5(await file.arrayBuffer());
  return { ...result, syncHash, filename: file.name, id: crypto.randomUUID(), imported: Date.now() };
}

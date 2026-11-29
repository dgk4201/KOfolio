const properties = [
  'font-family', 'font-size', 'font-style', 'font-weight', 'font-variant', 'letter-spacing', 'word-spacing',
  'line-height', 'text-align', 'text-indent', 'text-decoration-line', 'text-transform', 'white-space',
  'margin-top', 'margin-right', 'margin-bottom', 'margin-left', 'padding-top', 'padding-right',
  'padding-bottom', 'padding-left', 'border-top-style', 'border-bottom-style', 'border-top-width', 'border-bottom-width',
  'break-before', 'break-after', 'break-inside', 'vertical-align', 'list-style-type'
];
const fontMime = {
  woff: 'font/woff', woff2: 'font/woff2', otf: 'font/otf', ttf: 'font/ttf'
};

export function typographyDeclarations(style) {
  const allowed = {};
  for (const name of properties) {
    const value = style.getPropertyValue(name);
    if (value && !/(?:url|var|attr|env)\s*\(/i.test(value)) allowed[name] = value;
  }
  return allowed;
}

export function parseInlineBookStyle(value) {
  const node = document.createElement('span');
  node.style.cssText = value;
  return typographyDeclarations(node.style);
}

export function parseBookStyle(source, path, files, fonts, resolvePath) {
  if (!source || source.length > 1024 * 1024) return [];
  let sheet;
  try {
    sheet = new CSSStyleSheet();
    sheet.replaceSync(source);
  } catch {
    return [];
  }
  const rules = [];
  for (const rule of sheet.cssRules) {
    if (rule.type === CSSRule.STYLE_RULE) {
      const declarations = typographyDeclarations(rule.style);
      if (rule.selectorText && Object.keys(declarations).length) rules.push([rule.selectorText, declarations]);
    } else if (rule.type === CSSRule.FONT_FACE_RULE) {
      const family = rule.style.getPropertyValue('font-family').replace(/^['"]|['"]$/g, '').trim();
      const src = [...rule.style.getPropertyValue('src').matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"'\s]+))\s*\)/gi)]
        .map(match => resolvePath(path, match[1] ?? match[2] ?? match[3])?.path)
        .find(asset => asset && fontMime[asset.split('.').pop().toLowerCase()] && files[asset]);
      if (!family || !src || fonts.some(face => face.family === family && face.path === src)) continue;
      const weight = rule.style.getPropertyValue('font-weight');
      const style = rule.style.getPropertyValue('font-style');
      fonts.push({
        family, path: src, weight: /^(?:normal|bold|\d{1,3}(?: \d{1,3})?)$/.test(weight) ? weight : 'normal',
        style: /^(?:normal|italic|oblique)$/.test(style) ? style : 'normal',
        file: new Blob([files[src]], { type: fontMime[src.split('.').pop().toLowerCase()] })
      });
    }
    if (rules.length >= 1200) break;
  }
  return rules;
}

export function styleReadingSection(body, item, index, settings, urls, resolveAsset) {
  const { publisherFonts } = settings;
  const publisherStyle = settings.publisherStyle && settings.renderStyle !== 'plain';
  const chapter = item.chapters[index];
  if ((!publisherStyle && !publisherFonts) || (!chapter.styles?.length && !chapter.inlineStyles?.length)) return;
  const scope = item.id + '-' + index;
  body.dataset.epubBook = scope;
  const faces = new Map();
  let css = '';

  if (publisherFonts) {
    for (const face of item.embeddedFonts || []) {
      const name = face.family.toLowerCase();
      if (!faces.has(name)) faces.set(name, 'FolioBook-' + item.id + '-' + faces.size);
      const url = resolveAsset('embedded-font:' + face.path, { ['embedded-font:' + face.path]: face.file }, urls);
      css += '@font-face{font-family:' + faces.get(name) + ';src:url("' + url + '");font-style:' + face.style + ';font-weight:' + face.weight + ';font-display:swap}\n';
    }
  }

  function selected(declarations) {
    const style = {};
    for (const [key, value] of Object.entries(declarations)) {
      if (key === 'font-family' && publisherFonts) {
        style[key] = value.split(',').map(font => {
          const family = font.trim().replace(/^['"]|['"]$/g, '').toLowerCase();
          return faces.get(family) || 'var(--reading-font)';
        }).join(', ');
      } else if (key !== 'font-family' && publisherStyle) {
        style[key] = value;
      }
    }
    return style;
  }

  for (const [selector, declarations] of chapter.styles || []) {
    const styles = Object.entries(selected(declarations)).map(([key, value]) => key + ':' + value).join(';');
    if (!styles) continue;
    const scoped = '[data-epub-book="' + scope + '"]';
    const rewritten = selector
      .replace(/\.([_a-z][\w-]*)/gi, '.epub-$1')
      .replace(/#([_a-z][\w-]*)/gi, '[data-epub-anchor="$1"]')
      .replace(/(^|,\s*)(?:html\s+)?body(?=\s|[.#:[>,+~]|$)/gi, '$1.chapter-body');
    css += scoped + ' :is(' + rewritten + '), ' + scoped + ':is(' + rewritten + '){' + styles + '}\n';
  }
  for (const element of body.querySelectorAll('[data-epub-inline]')) {
    const declarations = chapter.inlineStyles?.[Number(element.dataset.epubInline)];
    if (declarations) {
      for (const [name, value] of Object.entries(selected(declarations))) element.style.setProperty(name, value);
    }
  }
  if (css) {
    const style = document.createElement('style');
    style.textContent = css;
    return style;
  }
}

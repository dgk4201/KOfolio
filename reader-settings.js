export const defaults = {
  theme: 'paper', font: 'newsreader', fallback: 'serif', size: 22, scale: 100, weight: 400,
  ink: 0, kerning: 'auto', ligatures: 'normal', leading: 1.56, word: 0, letter: 0,
  wordExpansion: 'spaces', cjk: 'normal', align: 'start', paragraph: 90, indent: 0,
  hyphenation: 'manual', language: 'book', hanging: false, direction: 'book',
  flow: 'paged', measure: 690, margin: 56, rightMargin: null, topMargin: -1, bottomMargin: -1,
  linkSides: true, linkVertical: false, overlap: 48, turnDirection: 'book',
  publisherStyle: false, publisherFonts: false, renderStyle: 'book',
  brightness: 100, contrast: 100, nightImages: 'natural', smooth: true, topStatus: false,
  taps: true, status: true,
  pdfView: 'fixed', pdfFit: 'width', pdfZoom: 100, pdfRotation: '0', pdfMargin: 14,
  pdfCrop: 'none', pdfTrimSides: 5, pdfTrimEnds: 5, pdfQuality: 'balanced',
  pdfInvert: 'night', pdfSaturation: 100, pdfWhite: 0, pdfContinuous: false
};

const faces = {
  newsreader: ['Newsreader', 'Newsreader'],
  georgia: ['Georgia', 'Georgia'],
  palatino: ['Palatino', 'Palatino, "Palatino Linotype"'],
  baskerville: ['Baskerville', 'Baskerville, "Baskerville Old Face"'],
  times: ['Times New Roman', '"Times New Roman", Times'],
  sans: ['DM Sans', '"DM Sans"'],
  system: ['System sans-serif', '-apple-system, BlinkMacSystemFont, "Segoe UI"'],
  helvetica: ['Helvetica', '"Helvetica Neue", Helvetica, Arial'],
  verdana: ['Verdana', 'Verdana'],
  mono: ['Courier New', '"Courier New", Courier'],
  serif: ['System serif', 'serif'],
  sansserif: ['System sans-serif (generic)', 'sans-serif'],
  monospace: ['System monospace', 'monospace']
};
const languages = { book: 'Book language', en: 'English', fr: 'French', de: 'German', es: 'Spanish', it: 'Italian', pt: 'Portuguese', nl: 'Dutch', sv: 'Swedish', ru: 'Russian', pl: 'Polish', uk: 'Ukrainian', el: 'Greek', tr: 'Turkish', ar: 'Arabic', he: 'Hebrew', zh: 'Chinese', ja: 'Japanese', ko: 'Korean' };
const palette = { paper: 'Paper', white: 'White', sepia: 'Sepia', night: 'Night', system: 'System' };

export function directionFor(book, setting) {
  if (setting !== 'book') return setting;
  return book?.direction === 'rtl' || /^(ar|fa|he|ps|ur|yi)(-|$)/i.test(book?.language || '') ? 'rtl' : 'ltr';
}

export function languageFor(book, settings) {
  return settings.language === 'book' ? book?.language || 'en' : settings.language;
}

function family(name, installed) {
  const custom = installed.get(name);
  return custom ? '"' + custom.family + '"' : faces[name]?.[1];
}

export function applyReaderSettings(settings, installed, { book, app, reader, typeset, reflow }) {
  const root = document.documentElement;
  const theme = settings.theme === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'night' : 'paper') : settings.theme;
  root.dataset.theme = theme;
  app.classList.toggle('has-top-status', settings.topStatus);
  const isPdf = book?.type === 'pdf';
  reader.dataset.flow = !book || isPdf ? 'scroll' : settings.flow;
  reader.dataset.render = settings.renderStyle;
  reader.dataset.nightImages = settings.nightImages;
  reader.dataset.smooth = String(settings.smooth);
  reader.dataset.direction = directionFor(book, settings.direction);
  reader.dataset.pdfInvert = settings.pdfInvert;
  reader.dataset.wordExpansion = settings.wordExpansion;
  reader.dataset.align = settings.align;
  const text = family(settings.font, installed) || faces.newsreader[1];
  const fallback = family(settings.fallback, installed) || 'serif';
  const leftMargin = settings.margin;
  const rightMargin = settings.linkSides ? leftMargin : settings.rightMargin ?? leftMargin;
  const top = settings.topMargin;
  const bottom = settings.linkVertical ? top : settings.bottomMargin;
  const vars = {
    'reading-font': [text, fallback, 'serif'].join(', '),
    'reading-size': settings.size * (settings.scale / 100) + 'px',
    'reading-leading': settings.leading,
    'reading-weight': settings.weight,
    'reading-strong': Math.min(950, Number(settings.weight) + 300),
    'reading-ink': settings.ink + 'px',
    'reading-kerning': settings.kerning,
    'reading-ligatures': settings.ligatures,
    'reading-align': settings.align,
    'reading-word': settings.word + 'em',
    'reading-letter': settings.letter + 'em',
    'reading-paragraph': (settings.paragraph / 100) + 'em',
    'reading-indent': settings.indent + 'em',
    'reading-hyphens': settings.hyphenation,
    'reading-hanging': settings.hanging ? 'first last allow-end' : 'none',
    'reading-cjk': settings.cjk === 'normal' ? 'normal' : '"' + settings.cjk + '"',
    'reading-width': settings.measure + 'px',
    'reading-left': leftMargin + 'px',
    'reading-right': rightMargin + 'px',
    'reading-top': top >= 0 ? top + 'px' : 'var(--automatic-top)',
    'reading-bottom': bottom >= 0 ? bottom + 'px' : settings.linkVertical ? 'var(--automatic-top)' : 'var(--automatic-bottom)',
    'reading-brightness': settings.brightness + '%',
    'reading-contrast': settings.contrast + '%',
    'pdf-saturation': settings.pdfSaturation + '%',
    'pdf-whites': (100 + settings.pdfWhite) + '%'
  };
  for (const [key, value] of Object.entries(vars)) root.style.setProperty('--' + key, value);
  for (const article of [typeset, reflow]) article.lang = languageFor(book, settings);
  document.querySelector('meta[name="theme-color"]').content = getComputedStyle(root).getPropertyValue('--paper').trim();
}

function node(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

export function settingsPanel({ settings, fonts, pdf, hasBook, specific, tab, onTab, set, onScope, onReset, onFont, onDeleteFont }) {
  const panel = node('div', 'reading-settings');
  const navigation = node('div', 'settings-tabs');
  navigation.setAttribute('role', 'group');
  navigation.setAttribute('aria-label', 'Reading setting sections');
  const tabs = pdf ? { pdf: 'PDF', type: 'Font', spacing: 'Spacing', display: 'Display' }
    : { type: 'Font', spacing: 'Spacing', layout: 'Layout', display: 'Display' };
  const section = tabs[tab] ? tab : Object.keys(tabs)[0];
  for (const [key, label] of Object.entries(tabs)) {
    const tabButton = node('button', '', label);
    tabButton.type = 'button';
    tabButton.setAttribute('aria-pressed', String(section === key));
    tabButton.addEventListener('click', () => onTab(key));
    navigation.append(tabButton);
  }
  panel.append(navigation);

  const controls = node('div', 'settings-controls');
  function description(text) {
    controls.append(node('p', 'settings-description', text));
  }
  function field(label, input) {
    const wrapper = node('label', 'setting');
    const title = node('span', 'setting-label', label);
    wrapper.append(title, input);
    controls.append(wrapper);
    return title;
  }
  function select(label, key, choices) {
    const input = node('select', 'control-select');
    for (const [value, name] of Object.entries(choices)) {
      const option = node('option', '', name);
      option.value = value;
      input.append(option);
    }
    input.id = 'setting-' + key;
    input.value = settings[key];
    input.addEventListener('change', () => set(key, input.value, ['flow', 'pdfView', 'pdfCrop'].includes(key)));
    field(label, input);
  }
  function range(label, key, min, max, step, format = number => String(number)) {
    const input = node('input', 'setting-range');
    input.id = 'setting-' + key;
    input.type = 'range';
    input.min = min;
    input.max = max;
    input.step = step;
    const saved = key === 'rightMargin' ? settings.rightMargin ?? settings.margin : settings[key];
    input.value = saved;
    const value = node('span', '', format(saved));
    input.setAttribute('aria-valuetext', value.textContent);
    field(label, input).append(value);
    input.addEventListener('input', () => {
      const number = Number(input.value);
      value.textContent = format(number);
      input.setAttribute('aria-valuetext', value.textContent);
      set(key, number);
    });
  }
  function check(label, key, redraw = false) {
    const input = node('input');
    input.type = 'checkbox';
    input.checked = settings[key];
    input.id = 'setting-' + key;
    input.addEventListener('change', () => set(key, input.checked, redraw));
    const wrapper = node('label', 'toggle-setting');
    wrapper.append(input, document.createTextNode(label));
    controls.append(wrapper);
  }
  const px = number => number + ' px';
  const percent = number => number + '%';
  const em = number => number.toFixed(2) + ' em';
  const autoMargin = number => number < 0 ? 'Automatic' : px(number);

  if (section === 'type') {
    if (pdf && settings.pdfView === 'fixed') description('Font choices apply to PDF text view.');
    controls.append(node('p', 'type-preview', 'The quick brown fox jumps over the lazy dog.'));
    const choices = Object.fromEntries(Object.entries(faces).map(([key, [name]]) => [key, name]));
    for (const [id, font] of fonts) choices[id] = font.label;
    select('Typeface', 'font', choices);
    select('Fallback typeface', 'fallback', choices);
    range('Font size', 'size', 9, 85, 0.5, px);
    range('Text scale', 'scale', 75, 180, 5, percent);
    range('Font weight', 'weight', 200, 900, 50);
    range('Ink thickness', 'ink', 0, 0.8, 0.05, px);
    select('Kerning', 'kerning', { auto: 'Automatic', normal: 'On', none: 'Off' });
    select('Ligatures', 'ligatures', { normal: 'Standard', 'common-ligatures discretionary-ligatures contextual': 'Extended', none: 'Off' });
    const add = node('label', 'setting font-file');
    const input = node('input');
    input.type = 'file';
    input.accept = '.otf,.ttf,.woff,.woff2';
    input.addEventListener('change', () => { if (input.files[0]) onFont(input.files[0]); });
    add.append(node('span', 'setting-label', 'Import a font'), input);
    controls.append(add);
    for (const [id, font] of fonts) {
      const row = node('div', 'installed-font');
      const label = node('span', '', font.label);
      const remove = node('button', 'settings-secondary', 'Remove');
      remove.type = 'button';
      remove.setAttribute('aria-label', 'Remove font ' + font.label);
      remove.addEventListener('click', () => onDeleteFont(id));
      row.append(label, remove);
      controls.append(row);
    }
  } else if (section === 'spacing') {
    if (pdf && settings.pdfView === 'fixed') description('Spacing choices apply to PDF text view.');
    select('Alignment', 'align', { start: 'Start', end: 'End', left: 'Left', right: 'Right', center: 'Centered', justify: 'Justified' });
    range('Line spacing', 'leading', 0.9, 2.5, 0.01, number => number.toFixed(2));
    range('Paragraph spacing', 'paragraph', 0, 200, 5, percent);
    range('First-line indent', 'indent', 0, 4, 0.1, em);
    range('Word spacing', 'word', -0.12, 0.45, 0.01, em);
    range('Letter spacing', 'letter', -0.06, 0.18, 0.005, em);
    select('Justified spacing', 'wordExpansion', { spaces: 'Between words', letters: 'Between characters', auto: 'Automatic' });
    select('CJK character width', 'cjk', { normal: 'Font default', pwid: 'Proportional', hwid: 'Half width', fwid: 'Full width' });
    select('Hyphenation', 'hyphenation', { none: 'Off', manual: 'Soft hyphens', auto: 'Automatic' });
    select('Text and hyphenation language', 'language', languages);
    check('Hang punctuation at the margins', 'hanging');
    select('Text direction', 'direction', { book: 'Book direction', ltr: 'Left to right', rtl: 'Right to left' });
  } else if (section === 'layout') {
    select('Reading view', 'flow', { scroll: 'Scroll', paged: 'Single page', spread: 'Facing pages' });
    if (settings.flow === 'scroll') range('Page-turn overlap', 'overlap', 0, 160, 4, px);
    select('Page-turn direction', 'turnDirection', { book: 'Book direction', ltr: 'Left to right', rtl: 'Right to left' });
    range('Maximum text width', 'measure', 340, 1500, 10, px);
    check('Link left and right margins', 'linkSides', true);
    range(settings.linkSides ? 'Side margins' : 'Left margin', 'margin', 0, 140, 1, px);
    if (!settings.linkSides) range('Right margin', 'rightMargin', 0, 140, 1, px);
    check('Link top and bottom margins', 'linkVertical', true);
    range(settings.linkVertical ? 'Top and bottom margins' : 'Top margin', 'topMargin', -1, 120, 1, autoMargin);
    if (!settings.linkVertical) range('Bottom margin', 'bottomMargin', -1, 120, 1, autoMargin);
    select('Render style', 'renderStyle', { book: 'Book', plain: 'Simplified', web: 'Web' });
    check('Use publisher styles', 'publisherStyle');
    check('Use embedded EPUB fonts', 'publisherFonts');
  } else if (section === 'pdf') {
    select('Document view', 'pdfView', { fixed: 'Original pages', reflow: 'Reflowed text' });
    select('Page-turn direction', 'turnDirection', { book: 'Book direction', ltr: 'Left to right', rtl: 'Right to left' });
    check('Advance pages at the scroll boundary', 'pdfContinuous');
    if (settings.pdfView === 'reflow') {
      description('Reflow uses selectable PDF text. Switch to Original pages for image-only scans.');
    } else {
      select('Zoom mode', 'pdfFit', { width: 'Fit width', height: 'Fit height', page: 'Fit page', actual: 'Actual size' });
      range('Zoom adjustment', 'pdfZoom', 50, 300, 5, percent);
      select('Rotate page', 'pdfRotation', { 0: '0°', 90: '90°', 180: '180°', 270: '270°' });
      range('Page margins', 'pdfMargin', 0, 64, 1, px);
      select('Trim margins', 'pdfCrop', { none: 'Off', auto: 'Automatic', manual: 'Manual' });
      if (settings.pdfCrop === 'manual') {
        range('Trim left and right', 'pdfTrimSides', 0, 25, 0.5, percent);
        range('Trim top and bottom', 'pdfTrimEnds', 0, 25, 0.5, percent);
      }
      select('Render quality', 'pdfQuality', { fast: 'Fast', balanced: 'Balanced', sharp: 'Sharp' });
    }
  } else {
    if (pdf) {
      select('Invert PDF', 'pdfInvert', { never: 'Never', night: 'In night mode', always: 'Always' });
      range('PDF saturation', 'pdfSaturation', 0, 200, 5, percent);
      range('PDF background cleanup', 'pdfWhite', 0, 45, 1, percent);
    }
    select('Page color', 'theme', palette);
    range('Page brightness', 'brightness', 45, 140, 1, percent);
    range('Content contrast', 'contrast', 65, 180, 1, percent);
    select('Images in night mode', 'nightImages', { natural: 'Original colors', invert: 'Invert', gray: 'Grayscale', dim: 'Dim' });
    check('Smooth image scaling', 'smooth');
    check('Show progress in the top bar', 'topStatus');
    check('Show the bottom status strip', 'status');
    check('Tap either edge to turn pages', 'taps');
  }

  const footer = node('div', 'settings-footer');
  if (hasBook) {
    const scope = node('label', 'toggle-setting settings-scope');
    const input = node('input');
    input.type = 'checkbox';
    input.checked = specific;
    input.addEventListener('change', () => onScope(input.checked));
    scope.append(input, document.createTextNode('Use settings for this book'));
    footer.append(scope);
  }
  const reset = node('button', 'settings-secondary', 'Reset settings');
  reset.type = 'button';
  reset.addEventListener('click', onReset);
  footer.append(reset);
  panel.append(controls, footer);
  return panel;
}

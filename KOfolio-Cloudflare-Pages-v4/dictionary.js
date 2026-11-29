const shards = new Map();
let spokenWord;
const inflectionEndings = [
  ['ies', 'y'], ['ves', 'f'], ['ves', 'fe'], ['ches', 'ch'], ['shes', 'sh'],
  ['ses', 's'], ['xes', 'x'], ['zes', 'z'], ['men', 'man'], ['es', 'e'], ['s', ''],
  ['ied', 'y'], ['ed', 'e'], ['ed', ''], ['ing', 'e'], ['ing', ''],
  ['iest', 'y'], ['ier', 'y'], ['est', ''], ['est', 'e'], ['er', ''], ['er', 'e']
];

export function normalizeLookup(value) {
  return value.normalize('NFKC').toLowerCase().replace(/[‘’]/g, "'").replace(/[‐‑]/g, '-')
    .trim().replace(/^[^\p{L}\p{N}']+|[^\p{L}\p{N}']+$/gu, '').replace(/\s+/g, ' ');
}

export function selectedWord(value = '') {
  const word = normalizeLookup(value).replace(/^'+|'+$/g, '');
  return /^[\p{L}]+(?:['-][\p{L}]+)*$/u.test(word) && word.length <= 64 ? word : '';
}

async function entry(word) {
  const prefix = /^[a-z]/.test(word) ? word[0] : '_';
  if (!shards.has(prefix)) {
    const url = new URL('./assets/dictionary/' + prefix + '.json', import.meta.url);
    shards.set(prefix, fetch(url).then(response => {
      if (!response.ok) throw new Error('Dictionary data unavailable');
      return response.json();
    }).catch(error => {
      shards.delete(prefix);
      throw error;
    }));
  }
  const entries = await shards.get(prefix);
  return Object.hasOwn(entries, word) ? entries[word] : undefined;
}

function variants(word) {
  const result = [];
  for (const [suffix, ending] of inflectionEndings) {
    if (!word.endsWith(suffix) || word.length <= suffix.length + 1) continue;
    const stem = word.slice(0, -suffix.length);
    result.push(stem + ending);
    if (!ending && /(\p{L})\1$/u.test(stem)) result.push(stem.slice(0, -1));
  }
  return result;
}

export async function lookup(value) {
  const word = normalizeLookup(value);
  if (!word || word.length > 100) return null;
  const exact = await entry(word);
  if (exact?.[1]) return { word, pronunciation: exact[0], senses: exact[1] };

  const alternate = word.replace(/^'+|'+$/g, '');
  for (const base of new Set([alternate, ...(exact?.[2] || []), ...variants(alternate)])) {
    if (base === word) continue;
    const fallback = await entry(base);
    if (fallback?.[1]) return {
      word, base, pronunciation: exact?.[0], basePronunciation: fallback[0], senses: fallback[1]
    };
  }
  return exact?.[0] ? { word, pronunciation: exact[0] } : null;
}

export function sayWord(word, onError) {
  speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(word);
  utterance.lang = 'en-US';
  const voices = speechSynthesis.getVoices().filter(voice => voice.lang.toLowerCase().startsWith('en'));
  const voice = voices.find(item => item.localService && item.lang.toLowerCase() === 'en-us')
    || voices.find(item => item.localService);
  if (voice) {
    utterance.voice = voice;
    utterance.lang = voice.lang;
  }
  utterance.rate = 0.86;
  function release() {
    if (spokenWord === utterance) spokenWord = undefined;
  }
  utterance.onend = release;
  utterance.onerror = event => {
    release();
    if (!['canceled', 'interrupted'].includes(event.error)) onError();
  };
  spokenWord = utterance;
  speechSynthesis.speak(utterance);
}

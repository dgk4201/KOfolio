const stateKey = 'folio-state-v1';
const databases = new Map();

function openDatabase(name, store) {
  if (!databases.has(name)) {
    const opening = new Promise((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(store, { keyPath: 'id' });
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    }).catch(error => {
      databases.delete(name);
      throw error;
    });
    databases.set(name, opening);
  }
  return databases.get(name);
}

async function transactionFor(name, store, mode, operation) {
  const db = await openDatabase(name, store);
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(store, mode);
    const request = operation(transaction.objectStore(store));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error || request.error);
    transaction.onerror = () => reject(transaction.error || request.error);
  });
}

const books = (mode, operation) => transactionFor('folio-library', 'books', mode, operation);
const fonts = (mode, operation) => transactionFor('folio-typefaces', 'fonts', mode, operation);

export const getBooks = () => books('readonly', store => store.getAll());
export const putBook = book => books('readwrite', store => store.put(book));
export const removeBook = id => books('readwrite', store => store.delete(id));
export const getFonts = () => fonts('readonly', store => store.getAll());
export const putFont = font => fonts('readwrite', store => store.put(font));
export const removeFont = id => fonts('readwrite', store => store.delete(id));

export function loadState() {
  try { return JSON.parse(localStorage.getItem(stateKey)) || {}; } catch { return {}; }
}
export function writeState(state) {
  try {
    localStorage.setItem(stateKey, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

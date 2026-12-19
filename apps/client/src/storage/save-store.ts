import type { GameSaveState } from '@feporag/game-core';

const DB_NAME = 'feporag-saves-db';
const DB_VERSION = 1;
const STORE_NAME = 'saves';
const SLOT_KEY = 'slot-1';
const FALLBACK_STORAGE_KEY = 'feporag:save:slot-1';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isValidGameSaveState(value: unknown): value is GameSaveState {
  if (!isRecord(value)) return false;
  if (value.version !== 1) return false;
  if (typeof value.mapId !== 'string' || value.mapId.length === 0) return false;
  if (typeof value.tick !== 'number' || !Number.isFinite(value.tick)) return false;
  if (typeof value.serverTimeMs !== 'number' || !Number.isFinite(value.serverTimeMs)) return false;
  if (typeof value.dayTimeNormalized !== 'number' || !Number.isFinite(value.dayTimeNormalized)) {
    return false;
  }
  if (typeof value.rngState !== 'number' || !Number.isFinite(value.rngState)) return false;

  const player = value.player;
  if (!isRecord(player)) return false;
  if (typeof player.id !== 'string' || typeof player.name !== 'string') return false;
  if (typeof player.houseId !== 'string' || typeof player.classId !== 'string') return false;
  if (!isRecord(player.position)) return false;
  if (typeof player.position.x !== 'number' || typeof player.position.y !== 'number') return false;
  if (!isRecord(player.allocatedStats)) return false;
  if (!Array.isArray(player.inventory) || !Array.isArray(player.sealsOwned)) return false;
  if (!isRecord(player.equipped)) return false;

  return true;
}

function getIndexedDbFactory(): IDBFactory | null {
  try {
    if (typeof globalThis !== 'undefined' && 'indexedDB' in globalThis && globalThis.indexedDB) {
      return globalThis.indexedDB;
    }
  } catch {
    // Blocked by browser privacy/sandbox settings
  }
  return null;
}

function getLocalStorage(): Storage | null {
  try {
    if (
      typeof globalThis !== 'undefined' &&
      'localStorage' in globalThis &&
      globalThis.localStorage
    ) {
      return globalThis.localStorage;
    }
  } catch {
    // Blocked by browser privacy/sandbox settings
  }
  return null;
}

function openSaveDatabase(): Promise<IDBDatabase> {
  const idb = getIndexedDbFactory();
  if (!idb) {
    return Promise.reject(new Error('IndexedDB indisponível neste ambiente.'));
  }

  return new Promise<IDBDatabase>((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = idb.open(DB_NAME, DB_VERSION);
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)));
      return;
    }

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
      };
      resolve(db);
    };

    request.onerror = () => {
      reject(request.error ?? new Error('Falha ao abrir IndexedDB.'));
    };

    request.onblocked = () => {
      reject(new Error('Abertura do IndexedDB bloqueada por outra aba.'));
    };
  });
}

async function idbGetSlot(): Promise<unknown> {
  const db = await openSaveDatabase();
  try {
    return await new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(SLOT_KEY);

      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('Erro ao ler slot no IndexedDB.'));
      tx.onabort = () => reject(tx.error ?? new Error('Transação de leitura abortada.'));
    });
  } finally {
    db.close();
  }
}

async function idbPutSlot(state: GameSaveState): Promise<void> {
  const db = await openSaveDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(state, SLOT_KEY);

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Erro ao gravar slot no IndexedDB.'));
      tx.onabort = () => reject(tx.error ?? new Error('Transação de escrita abortada.'));
    });
  } finally {
    db.close();
  }
}

async function idbDeleteSlot(): Promise<void> {
  const db = await openSaveDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.delete(SLOT_KEY);

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Erro ao limpar slot no IndexedDB.'));
      tx.onabort = () => reject(tx.error ?? new Error('Transação de remoção abortada.'));
    });
  } finally {
    db.close();
  }
}

function readLocalFallback(): GameSaveState | null {
  const storage = getLocalStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(FALLBACK_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isValidGameSaveState(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function writeLocalFallback(state: GameSaveState): void {
  const storage = getLocalStorage();
  if (!storage) {
    throw new Error('Nem IndexedDB nem localStorage estão disponíveis.');
  }
  storage.setItem(FALLBACK_STORAGE_KEY, JSON.stringify(state));
}

function clearLocalFallback(): void {
  const storage = getLocalStorage();
  if (!storage) return;
  try {
    storage.removeItem(FALLBACK_STORAGE_KEY);
  } catch {
    // Ignore storage quota/security errors during cleanup
  }
}

/**
 * Loads the persisted character save from IndexedDB (`feporag-saves-db` / `saves` / `slot-1`),
 * transparently falling back to `localStorage` when IndexedDB is blocked or empty.
 */
export async function loadSave(): Promise<GameSaveState | null> {
  try {
    const record = await idbGetSlot();
    if (isValidGameSaveState(record)) {
      return record;
    }
  } catch {
    // Fall back safely to localStorage
  }

  return readLocalFallback();
}

/**
 * Persists a GameSaveState snapshot to IndexedDB with automatic fallback to `localStorage`.
 */
export async function persistSave(state: GameSaveState): Promise<void> {
  if (!isValidGameSaveState(state)) {
    throw new Error('Estado de save inválido para persistência.');
  }

  try {
    await idbPutSlot(state);
    clearLocalFallback();
    return;
  } catch {
    // Fallback to localStorage if IndexedDB is blocked or unavailable
    writeLocalFallback(state);
  }
}

/**
 * Clears persisted save data from both IndexedDB and the `localStorage` fallback.
 */
export async function clearSave(): Promise<void> {
  clearLocalFallback();
  try {
    await idbDeleteSlot();
  } catch {
    // Ignore IndexedDB errors when unavailable
  }
}

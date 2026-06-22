/* ============================================
   storage.js — IndexedDB wrapper
   ============================================
   Persists chat messages locally (encrypted) so
   a user sees their message history on reload.
   Messages are already end-to-end encrypted by
   crypto.js — IndexedDB only sees ciphertext.
   ============================================ */

const DB_NAME = 'cipher-chat';
const DB_VERSION = 1;
const STORE_MESSAGES = 'messages';

/**
 * Open the IndexedDB database and create object stores if needed.
 * Returns a Promise resolving to the IDBDatabase.
 */
function openDB() {
    return new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, DB_VERSION);

        req.onupgradeneeded = (event) => {
            const db = event.target.result;
            if (!db.objectStoreNames.contains(STORE_MESSAGES)) {
                const store = db.createObjectStore(STORE_MESSAGES, { keyPath: 'id' });
                // Compound index on [roomId, timestamp] for fast history queries
                store.createIndex('room_timestamp', ['roomId', 'timestamp']);
            }
        };

        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

/** Wrap an IDBRequest in a promise. */
function reqPromise(req) {
    return new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
        req.onblocked = () => reject(new Error('IDB request blocked'));
    });
}

/** Wait for an IDBTransaction to complete. */
function txPromise(tx) {
    return new Promise((resolve, reject) => {
        let settled = false;
        tx.oncomplete = () => {
            if (settled) return;
            settled = true;
            resolve();
        };
        tx.onerror = () => {
            if (settled) return;
            settled = true;
            reject(tx.error);
        };
        tx.onabort = () => {
            if (settled) return;
            settled = true;
            reject(tx.error || new Error('Transaction aborted'));
        };
        // Safety timeout: 10s
        setTimeout(() => {
            if (!settled) {
                settled = true;
                reject(new Error('Transaction timed out'));
            }
        }, 10_000);
    });
}

/**
 * A simple wrapper around IndexedDB. Each instance handles one DB connection.
 */
class MessageStore {
    constructor() {
        this._dbPromise = null;
    }

    async _db() {
        if (!this._dbPromise) this._dbPromise = openDB();
        return this._dbPromise;
    }

    /**
     * Save a message. `record` must include at least:
     *   { id, roomId, timestamp, ... }
     * Any additional properties are stored verbatim.
     */
    async save(record) {
        if (!record || !record.id || !record.roomId) {
            throw new Error('save: record requires id and roomId');
        }
        const db = await this._db();
        const tx = db.transaction(STORE_MESSAGES, 'readwrite');
        tx.objectStore(STORE_MESSAGES).put(record);
        // tx.done is a Promise in modern browsers; fall back to oncomplete.
        if (tx.done && typeof tx.done.then === 'function') {
            return tx.done;
        }
        return txPromise(tx);
    }

    /**
     * Load all messages for a room, ordered by timestamp ascending.
     */
    async loadForRoom(roomId) {
        const db = await this._db();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(STORE_MESSAGES, 'readonly');
            const store = tx.objectStore(STORE_MESSAGES);
            const idx = store.index('room_timestamp');
            const range = IDBKeyRange.bound([roomId, 0], [roomId, Number.MAX_SAFE_INTEGER]);
            const results = [];
            const req = idx.openCursor(range);
            req.onsuccess = (e) => {
                const cursor = e.target.result;
                if (cursor) {
                    results.push(cursor.value);
                    cursor.continue();
                } else {
                    resolve(results);
                }
            };
            req.onerror = () => reject(req.error);
        });
    }

    /** Delete a single message by id. */
    async delete(id) {
        const db = await this._db();
        const tx = db.transaction(STORE_MESSAGES, 'readwrite');
        tx.objectStore(STORE_MESSAGES).delete(id);
        if (tx.done && typeof tx.done.then === 'function') {
            return tx.done;
        }
        return txPromise(tx);
    }

    /** Clear all messages for a room. */
    async clearRoom(roomId) {
        const db = await this._db();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(STORE_MESSAGES, 'readwrite');
            const store = tx.objectStore(STORE_MESSAGES);
            const idx = store.index('room_timestamp');
            const range = IDBKeyRange.bound(
                [roomId, 0],
                [roomId, Number.MAX_SAFE_INTEGER]
            );
            const req = idx.openCursor(range);
            req.onsuccess = (e) => {
                const cursor = e.target.result;
                if (cursor) {
                    cursor.delete();
                    cursor.continue();
                } else {
                    resolve();
                }
            };
            req.onerror = () => reject(req.error);
        });
    }

    /** Wipe all stored data (panic button). */
    async clearAll() {
        const db = await this._db();
        const tx = db.transaction(STORE_MESSAGES, 'readwrite');
        tx.objectStore(STORE_MESSAGES).clear();
        if (tx.done && typeof tx.done.then === 'function') {
            return tx.done;
        }
        return txPromise(tx);
    }

    /** Close the DB connection (called on leave / panic). */
    close() {
        if (this._dbPromise) {
            this._dbPromise.then((db) => db.close()).catch(() => {});
            this._dbPromise = null;
        }
    }
}

// Singleton instance
export const messageStore = new MessageStore();

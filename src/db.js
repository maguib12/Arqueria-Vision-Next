const DB_NAME = "arqueria-vision-next";
const DB_VERSION = 2;
const STORES = ["athletes", "sessions", "shots", "poseSequences"];

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Error de IndexedDB"));
  });
}

export class ArcheryDB {
  constructor() { this.promise = null; }

  open() {
    if (this.promise) return this.promise;
    this.promise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains("athletes")) {
          const store = db.createObjectStore("athletes", { keyPath: "id" });
          store.createIndex("name", "name", { unique: false });
        }
        if (!db.objectStoreNames.contains("sessions")) {
          const store = db.createObjectStore("sessions", { keyPath: "id" });
          store.createIndex("athleteId", "athleteId", { unique: false });
          store.createIndex("startedAt", "startedAt", { unique: false });
        }
        if (!db.objectStoreNames.contains("shots")) {
          const store = db.createObjectStore("shots", { keyPath: "id" });
          store.createIndex("athleteId", "athleteId", { unique: false });
          store.createIndex("sessionId", "sessionId", { unique: false });
        }
        if (!db.objectStoreNames.contains("poseSequences")) {
          const store = db.createObjectStore("poseSequences", { keyPath: "id" });
          store.createIndex("athleteId", "athleteId", { unique: false });
          store.createIndex("sessionId", "sessionId", { unique: false });
          store.createIndex("shotId", "shotId", { unique: false });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("No se pudo abrir la base local"));
      request.onblocked = () => reject(new Error("Cierra otras pestañas de Arquería Visión para actualizar la base."));
    });
    return this.promise;
  }

  async transaction(storeNames, mode, callback) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeNames, mode);
      let result;
      try { result = callback(tx); } catch (error) { reject(error); return; }
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error || new Error("Falló la transacción"));
      tx.onabort = () => reject(tx.error || new Error("Transacción cancelada"));
    });
  }

  async getAll(storeName) {
    const db = await this.open();
    const tx = db.transaction(storeName, "readonly");
    return requestResult(tx.objectStore(storeName).getAll());
  }

  async put(storeName, value) {
    const db = await this.open();
    const tx = db.transaction(storeName, "readwrite");
    tx.objectStore(storeName).put(value);
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve(value);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }

  async byIndex(storeName, indexName, value) {
    const db = await this.open();
    const tx = db.transaction(storeName, "readonly");
    return requestResult(tx.objectStore(storeName).index(indexName).getAll(value));
  }

  async delete(storeName, id) {
    const db = await this.open();
    const tx = db.transaction(storeName, "readwrite");
    tx.objectStore(storeName).delete(id);
    return new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  }

  async deleteAthlete(athleteId) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORES, "readwrite");
      tx.objectStore("athletes").delete(athleteId);
      for (const storeName of ["sessions", "shots"]) {
        const store = tx.objectStore(storeName);
        const index = store.index("athleteId");
        const cursorRequest = index.openCursor(IDBKeyRange.only(athleteId));
        cursorRequest.onsuccess = () => {
          const cursor = cursorRequest.result;
          if (cursor) { cursor.delete(); cursor.continue(); }
        };
      }
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }
}

export const db = new ArcheryDB();

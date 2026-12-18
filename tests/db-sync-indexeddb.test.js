import test from "node:test";
import assert from "node:assert/strict";
import { indexedDB } from "fake-indexeddb";

globalThis.indexedDB = indexedDB;
import { ArcheryDB } from "../src/db.js";

const DB_NAME = "arqueria-vision-next";

async function cleanDatabase() {
  await new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DB_NAME);
    request.onsuccess = resolve;
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("La base quedó bloqueada al reiniciar la prueba."));
  });
  const db = new ArcheryDB();
  await db.open();
  return db;
}

async function closeDatabase(db) {
  const connection = await db.open();
  connection.close();
  db.promise = null;
}

function makeDelta({ deviceId = "source-device", changes, upserts }) {
  return {
    format: "arqueria-vision-sync-delta",
    version: 1,
    deviceId,
    cursor: {
      after: 0,
      through: changes.at(-1).changeId,
      changes
    },
    upserts: {
      athletes: [],
      sessions: [],
      shots: [],
      poseSequences: [],
      sequenceVideos: [],
      ...upserts
    },
    deletes: []
  };
}

function event(changeId, entityId, deviceId = "source-device") {
  return {
    changeId,
    store: "athletes",
    entityId,
    operation: "upsert",
    changedAt: new Date(1766059200000 + changeId * 1000).toISOString(),
    deviceId
  };
}

test("v68 native IndexedDB integration", async t => {
  let db = await cleanDatabase();

  await t.test("an aborted import rolls back records, journal and source cursor", async () => {
    const firstEvent = event(1, "athlete-valid");
    const secondEvent = event(2, "athlete-uncloneable");
    const delta = makeDelta({
      changes: [firstEvent, secondEvent],
      upserts: {
        athletes: [
          { ...firstEvent, record: { id: "athlete-valid", name: "Registro válido" } },
          { ...secondEvent, record: { id: "athlete-uncloneable", name: "Provoca DataCloneError", invalid: () => {} } }
        ]
      }
    });

    await assert.rejects(db.importSyncDelta(delta));
    assert.deepEqual(await db.getAll("athletes"), []);
    assert.deepEqual(await db.getAll("syncChanges"), []);
    assert.deepEqual(await db.getAll("syncCursors"), []);
    assert.deepEqual(await db.getAll("syncConflicts"), []);
  });

  await closeDatabase(db);
  db = await cleanDatabase();

  await t.test("concurrent duplicate imports commit exactly once", async () => {
    const change = event(1, "athlete-once");
    const delta = makeDelta({
      changes: [change],
      upserts: { athletes: [{ ...change, record: { id: "athlete-once", name: "Una sola vez" } }] }
    });

    const results = await Promise.all([
      db.importSyncDelta(delta),
      db.importSyncDelta(delta)
    ]);

    assert.equal(results.filter(result => result.addedCount === 1).length, 1);
    assert.equal(results.filter(result => result.alreadyApplied).length, 1);
    assert.equal((await db.getAll("athletes")).length, 1);
    assert.equal((await db.getAll("syncChanges")).length, 1);
    assert.equal((await db.getAll("syncCursors"))[0].lastChangeId, 1);
  });

  await closeDatabase(db);
  db = await cleanDatabase();

  await t.test("accepting a conflict atomically applies the remote record and resolves the conflict", async () => {
    await db.put("athletes", { id: "athlete-conflict", name: "Versión local" });
    const change = event(1, "athlete-conflict");
    const delta = makeDelta({
      changes: [change],
      upserts: { athletes: [{ ...change, record: { id: "athlete-conflict", name: "Versión remota" } }] }
    });

    const imported = await db.importSyncDelta(delta);
    assert.equal(imported.conflicts.length, 1);
    assert.equal((await db.getAll("syncCursors"))[0].lastChangeId, 1);

    const [conflict] = await db.listSyncConflicts();
    const resolution = await db.resolveSyncConflict(conflict.conflictId, "accept-remote");

    assert.deepEqual(resolution, { conflictId: conflict.conflictId, resolution: "accept-remote" });
    assert.equal((await db.get("athletes", "athlete-conflict")).name, "Versión remota");
    assert.equal((await db.getAll("syncConflicts"))[0].status, "resolved");
    assert.equal((await db.getAll("syncChanges")).length, 2);
  });

  await closeDatabase(db);
});

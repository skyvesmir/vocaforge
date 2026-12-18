import { closeSync, constants, lstatSync, openSync, realpathSync } from 'node:fs';
import { link, mkdtemp, open, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import '../public/static/astra-schema.js';

const applicationId = 0x56464131;
const schemaVersion = 2;

function privatePath(file) {
  const path = resolve(file);
  const directory = dirname(path);
  const info = lstatSync(directory);
  if (realpathSync(directory) !== directory || !info.isDirectory() ||
      info.uid !== process.getuid() || (info.mode & 0o077) !== 0) {
    throw new Error('database directory must be private to this OS user (0700)');
  }
  return path;
}

function checkPrivateFile(path) {
  const info = lstatSync(path);
  if (!info.isFile() || info.nlink !== 1 ||
      info.uid !== process.getuid() || (info.mode & 0o077) !== 0) {
    throw new Error('database must be a private regular file (0600)');
  }
}

function newFile(path) {
  closeSync(openSync(path, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600));
}

function requireNewDatabase(path) {
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    try {
      lstatSync(path + suffix);
      throw new Error('destination or SQLite sidecar already exists');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
}

async function flush(path) {
  const file = await open(path, 'r');
  try {
    await file.sync();
  } finally {
    await file.close();
  }
}

function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const value = fn();
    db.exec('COMMIT');
    return value;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function init(db, mode) {
  transaction(db, () => {
    db.exec(`
      PRAGMA application_id = ${applicationId};
      PRAGMA user_version = ${schemaVersion};
      CREATE TABLE metadata (mode TEXT PRIMARY KEY CHECK (mode IN ('fixture', 'google', 'local'))) STRICT;
      CREATE TABLE snapshots (
        owner TEXT PRIMARY KEY,
        revision INTEGER NOT NULL CHECK (revision > 0),
        last_replace INTEGER NOT NULL CHECK (last_replace BETWEEN 0 AND revision),
        data TEXT NOT NULL CHECK (json_valid(data))
      ) STRICT;
      CREATE TABLE operations (
        owner TEXT NOT NULL,
        op TEXT NOT NULL,
        fingerprint BLOB NOT NULL CHECK (length(fingerprint) = 32),
        revision INTEGER NOT NULL CHECK (revision >= 0),
        status INTEGER NOT NULL CHECK (status IN (200, 409, 422)),
        mode TEXT NOT NULL CHECK (mode IN ('merge', 'replace')),
        PRIMARY KEY (owner, op)
      ) STRICT, WITHOUT ROWID;
      CREATE UNIQUE INDEX operation_revisions ON operations (owner, revision) WHERE status = 200;
    `);
    db.prepare('INSERT INTO metadata VALUES (?)').run(mode);
  });
}

function database(file, { mode, readOnly = false } = {}) {
  const path = privatePath(file);
  let created = false;
  try {
    checkPrivateFile(path);
  } catch (error) {
    if (error.code !== 'ENOENT' || readOnly) throw error;
    requireNewDatabase(path);
    newFile(path);
    created = true;
  }
  const db = new DatabaseSync(path, { readOnly });
  try {
    db.exec('PRAGMA busy_timeout = 5000; PRAGMA trusted_schema = OFF');
    if (created) init(db, mode);
    if (db.prepare('PRAGMA application_id').get().application_id !== applicationId ||
        db.prepare('PRAGMA user_version').get().user_version !== schemaVersion) {
      throw new Error('database format is not Astra schema v' + schemaVersion);
    }
    const metadata = db.prepare('SELECT mode FROM metadata').all();
    if (metadata.length !== 1 || !['fixture', 'google', 'local'].includes(metadata[0].mode) ||
        (mode && metadata[0].mode !== mode)) {
      throw new Error('database belongs to a different Astra mode');
    }
    if (!readOnly) db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL');
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

function keepsLogs(previous, incoming) {
  try {
    globalThis.VFSchema.assertLogContinuation(previous, incoming);
    return true;
  } catch (error) {
    if (error instanceof TypeError) return false;
    throw error;
  }
}

export function openSnapshots(file, mode) {
  const db = database(file, { mode });
  const snapshot = db.prepare(`
    SELECT s.revision, s.last_replace AS lastReplace, s.data, o.op AS lastOp, r.op AS lastReplaceOp
    FROM snapshots s LEFT JOIN operations o ON s.owner = o.owner AND s.revision = o.revision AND o.status = 200
    LEFT JOIN operations r ON s.owner = r.owner AND s.last_replace = r.revision AND r.status = 200 AND r.mode = 'replace'
    WHERE s.owner = ?
  `);
  const operation = db.prepare('SELECT fingerprint, revision, status FROM operations WHERE owner = ? AND op = ?');
  const record = db.prepare('INSERT INTO operations (owner, op, fingerprint, revision, status, mode) VALUES (?, ?, ?, ?, ?, ?)');
  const save = db.prepare(`
    INSERT INTO snapshots (owner, revision, last_replace, data) VALUES (?, ?, ?, ?)
    ON CONFLICT (owner) DO UPDATE SET revision = excluded.revision,
      last_replace = excluded.last_replace, data = excluded.data
  `);
  function get(owner) {
    const row = snapshot.get(owner);
    if (row && (!row.lastOp || (row.lastReplace > 0 && !row.lastReplaceOp))) {
      throw new Error('Astra snapshot has no applied operation');
    }
    return row;
  }
  return {
    get: (owner) => get(owner) ?? { revision: 0, data: null, lastOp: null, lastReplace: 0, lastReplaceOp: null },
    put(owner, base, op, data, fingerprint, writeMode = 'merge') {
      return transaction(db, () => {
        const prior = operation.get(owner, op);
        if (prior) {
          if (!fingerprint.equals(prior.fingerprint)) return { status: 422, error: 'operation-conflict' };
          return { status: prior.status, revision: prior.revision, error: 'log-history-conflict' };
        }
        try {
          globalThis.VFSchema.validate(data);
        } catch (error) {
          if (error instanceof TypeError) return { status: 400 };
          throw error;
        }
        const previous = get(owner);
        const current = previous?.revision ?? 0;
        if (base !== current) {
          record.run(owner, op, fingerprint, current, 409, writeMode);
          return { status: 409, revision: current };
        }
        if (previous && writeMode !== 'replace' && !keepsLogs(JSON.parse(previous.data).logs, data.logs)) {
          record.run(owner, op, fingerprint, current, 422, writeMode);
          return { status: 422, error: 'log-history-conflict' };
        }
        const revision = current + 1;
        const lastReplace = writeMode === 'replace' ? revision : (previous?.lastReplace ?? 0);
        save.run(owner, revision, lastReplace, JSON.stringify(data));
        record.run(owner, op, fingerprint, revision, 200, writeMode);
        return { status: 200, revision };
      });
    },
    close: () => db.close()
  };
}

function verifyCopy(file) {
  const db = database(file, { readOnly: true });
  try {
    const checks = db.prepare('PRAGMA integrity_check').all();
    if (checks.length !== 1 || checks[0].integrity_check !== 'ok') {
      throw new Error('SQLite integrity check failed');
    }
    const mismatch = db.prepare(`
      WITH applied AS (
        SELECT owner, count(*) AS count, max(revision) AS revision,
          coalesce(max(revision) FILTER (WHERE mode = 'replace'), 0) AS last_replace
        FROM operations WHERE status = 200 GROUP BY owner
      )
      SELECT 1 FROM snapshots FULL JOIN applied USING (owner)
      WHERE snapshots.revision IS NULL OR applied.revision IS NULL
        OR snapshots.revision != applied.count OR snapshots.revision != applied.revision
        OR snapshots.last_replace != applied.last_replace
      LIMIT 1
    `).get();
    if (mismatch) throw new Error('Astra operation history does not match snapshots');
  } finally {
    db.close();
  }
}

export async function copySnapshots(source, destination) {
  const path = privatePath(destination);
  requireNewDatabase(path);
  const folder = await mkdtemp(join(dirname(path), '.astra-copy-'));
  const copy = join(folder, 'snapshot.sqlite');
  try {
    newFile(copy);
    const db = database(source, { readOnly: true });
    try {
      await backup(db, copy);
    } finally {
      db.close();
    }
    verifyCopy(copy);
    await flush(copy);
    requireNewDatabase(path);
    await link(copy, path);
    await flush(dirname(path));
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

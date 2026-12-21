/**
 * The phone's own copy of the day's work (lib/offline-mode.ts LOCAL_FIRST): Wood In loads with
 * their logs, Wood Out loads with their pieces, the wood types and the last stock seen. Every
 * worker action writes here first and is shown as saved at once; lib/sync.ts sends it on when
 * the server can be reached and brings back what the server knows.
 *
 * Records
 *   - Each record has `ref`, a UUID made on the phone. It is sent as `clientRef`, so a resend after
 *     a lost reply finds the record already stored instead of making a second one (the server keeps
 *     a unique (mill, clientRef) for loads and (load, clientRef) for logs). Logs carry their own ref.
 *   - `serverId` / `code` arrive with the first successful sync; until then the record is
 *     "saved on this phone". Relations use the phone's refs, so a log always belongs to its load
 *     whether or not the server has seen either.
 *   - `dirty`: something here is not on the server yet. Sync clears it only after the server has
 *     everything; a failure sets `error` and keeps the record (nothing is ever dropped for failing).
 *   - Approval is the server's: `status` is only ever taken from the server. The phone's wishes
 *     ("finish measuring", "send to owner") are `finishWanted` / `submitWanted` until sent.
 *
 * Stock (Wood Out)
 *   The last /stock seen (approved finished pieces, and the pieces held by load outs not approved
 *   yet), less what this phone's own load outs hold — counted once: a load out the phone has the
 *   pieces of replaces the server's copy of it. This is the phone's view only; another phone may
 *   take the same pieces, so sync checks again against the server before sending to the owner.
 *
 * Storage: expo-sqlite, one database per signed-in person: wood_in (a row per load), wood_in_log
 * (a row per log, tied to its load by the phone's ref), wood_out, and meta (wood types, the last
 * stock, the last sync). Every change is written in one transaction before it is shown.
 */
import { cleanWoodTypeList, exportPieceCft, importLogCft, matchWoodType, tidyWoodType, totalCft } from '@timbertrail/shared';
import { openDatabaseSync, type SQLiteDatabase } from 'expo-sqlite';
import { useSyncExternalStore } from 'react';

export type ServerStatus = 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED';

/**
 * Who changed a record, and how (a shared phone: everyone may change anything, so it is written
 * down). Entering it is `createdByName`; each log carries who measured it (`LogRec.by`).
 */
export type ChangeWhat = 'logChanged' | 'logDeleted' | 'finished' | 'reopened' | 'piecesChanged';
export interface Change {
  at: string;
  by: string;
  what: ChangeWhat;
  /** the log's number, for a log changed or deleted */
  n?: number;
}
/** the newest changes kept per record */
const KEEP_CHANGES = 100;

export interface LogRec {
  /** the phone's id, sent as clientRef */
  ref: string;
  serverId: string | null;
  no: number;
  girthIn: number;
  lengthFt: number;
  cft: number;
  /** deleted on the phone; kept until the server has deleted it too */
  deleted?: boolean;
  /** sync has sent it at least once (the reply may have been lost), so a delete must reach the server */
  tried?: boolean;
  /** who measured it (on this phone) */
  by?: string;
}

export interface WoodInRec {
  kind: 'in';
  ref: string;
  serverId: string | null;
  code: string | null;
  woodType: string;
  arrivalAt: string;
  createdByName: string;
  createdById?: string;
  /** who changed it after entering it, oldest first */
  changes?: Change[];
  status: ServerStatus;
  rejectionReason: string | null;
  /** the worker finished measuring; sent as Submit on the next sync */
  finishWanted: boolean;
  logs: LogRec[];
  /** false: only the server's totals are on the phone (an older load from the server) */
  logsHere: boolean;
  serverTotals: { logs: number; cft: number } | null;
  dirty: boolean;
  error: string | null;
  updatedAt: string;
}

export interface LineRec {
  /** the server id of the load in these pieces were sawn from (chosen automatically) */
  loadId: string;
  loadCode: string;
  t: number;
  w: number;
  l: number;
  pieces: number;
  /** a size typed by the worker, not in stock: the owner checks it */
  custom?: boolean;
}

export interface WoodOutRec {
  kind: 'out';
  ref: string;
  serverId: string | null;
  code: string | null;
  woodType: string;
  /** YYYY-MM-DD, the phone's day */
  exportDate: string;
  createdAt: string;
  /** when loading was finished on the phone */
  finishedAt: string;
  createdByName: string;
  createdById?: string;
  /** who changed it after entering it, oldest first */
  changes?: Change[];
  status: ServerStatus;
  rejectionReason: string | null;
  /** send to the owner on the next sync */
  submitWanted: boolean;
  lines: LineRec[];
  linesHere: boolean;
  serverTotals: { pieces: number; cft: number } | null;
  dirty: boolean;
  error: string | null;
  /** the server's stock can't cover it: kept as it is, the owner must look */
  conflict: string | null;
  updatedAt: string;
}

export interface FinishedRow {
  woodType: string;
  thicknessIn: number;
  widthIn: number;
  lengthFt: number;
  importLoadId: string;
  importCode: string;
  pieces: number;
}
export interface ReservedRow {
  exportLoadId: string;
  woodType: string;
  importLoadId: string;
  thicknessIn: number;
  widthIn: number;
  lengthFt: number;
  pieces: number;
}

export interface MillData {
  v: 1;
  ins: WoodInRec[];
  outs: WoodOutRec[];
  woodTypes: string[];
  stock: { finished: FinishedRow[]; reserved: ReservedRow[]; at: string } | null;
  lastSyncAt: string | null;
}

const EMPTY: MillData = { v: 1, ins: [], outs: [], woodTypes: [], stock: null, lastSyncAt: null };

export class StoreError extends Error {}

// ───────── the database (expo-sqlite) ─────────

let data: MillData = EMPTY;
let actor = { id: '', name: '' };
let db: SQLiteDatabase | null = null;
const listeners = new Set<() => void>();

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS wood_in (
  ref TEXT PRIMARY KEY NOT NULL,
  server_id TEXT,
  dirty INTEGER NOT NULL,
  arrival_at TEXT NOT NULL,
  data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS wood_in_log (
  ref TEXT PRIMARY KEY NOT NULL,
  load_ref TEXT NOT NULL REFERENCES wood_in(ref),
  server_id TEXT,
  no INTEGER NOT NULL,
  girth_in REAL NOT NULL,
  length_ft REAL NOT NULL,
  cft REAL NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  tried INTEGER NOT NULL DEFAULT 0,
  by_name TEXT
);
CREATE INDEX IF NOT EXISTS wood_in_log_load ON wood_in_log(load_ref);
CREATE TABLE IF NOT EXISTS wood_out (
  ref TEXT PRIMARY KEY NOT NULL,
  server_id TEXT,
  dirty INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
`;

let dbId: string | null = null;

/**
 * Open the copy for `storeId` and act as this person. With a server each person has their own
 * copy (storeId = their id); offline, everyone on the phone shares the mill's (one storeId), and
 * only who is acting changes when another person signs in.
 */
export function openStore(userId: string, userName: string, starterWoods: string[] = [], storeId: string = userId) {
  if (dbId === storeId && db) {
    actor = { id: userId, name: userName };
    return;
  }
  db?.closeSync();
  actor = { id: userId, name: userName };
  dbId = storeId;
  db = openDatabaseSync(`mill-${storeId.replace(/[^a-zA-Z0-9_-]/g, '')}.db`);
  db.execSync(SCHEMA);
  // a copy made before people: the log table gains who measured each log
  if (!db.getAllSync<{ name: string }>('PRAGMA table_info(wood_in_log)').some((c) => c.name === 'by_name')) db.execSync('ALTER TABLE wood_in_log ADD COLUMN by_name TEXT');
  data = readAll(db);
  if (!data.woodTypes.length && starterWoods.length) commit({ ...data, woodTypes: cleanWoodTypeList(starterWoods) });
  emit();
}

/** True when `storeId`'s copy is already open in memory. */
export const isStoreOpen = (storeId: string) => dbId === storeId && !!db;

export function closeStore() {
  db?.closeSync();
  db = null;
  dbId = null;
  actor = { id: '', name: '' };
  data = EMPTY;
  emit();
}

type InRow = { data: string };
type LogRow = { ref: string; load_ref: string; server_id: string | null; no: number; girth_in: number; length_ft: number; cft: number; deleted: number; tried: number; by_name: string | null };

function readAll(d: SQLiteDatabase): MillData {
  const logs = new Map<string, LogRec[]>();
  for (const l of d.getAllSync<LogRow>('SELECT * FROM wood_in_log ORDER BY no')) {
    const rec: LogRec = { ref: l.ref, serverId: l.server_id, no: l.no, girthIn: l.girth_in, lengthFt: l.length_ft, cft: l.cft };
    if (l.deleted) rec.deleted = true;
    if (l.tried) rec.tried = true;
    if (l.by_name) rec.by = l.by_name;
    logs.set(l.load_ref, [...(logs.get(l.load_ref) ?? []), rec]);
  }
  const ins = d.getAllSync<InRow>('SELECT data FROM wood_in ORDER BY arrival_at DESC').map((r) => {
    const rec = JSON.parse(r.data) as WoodInRec;
    return { ...rec, logs: logs.get(rec.ref) ?? [] };
  });
  const outs = d.getAllSync<InRow>('SELECT data FROM wood_out ORDER BY created_at DESC').map((r) => JSON.parse(r.data) as WoodOutRec);
  const meta = new Map(d.getAllSync<{ key: string; value: string }>('SELECT key, value FROM meta').map((m) => [m.key, JSON.parse(m.value) as unknown]));
  return {
    v: 1,
    ins,
    outs,
    woodTypes: (meta.get('woodTypes') as string[] | undefined) ?? [],
    stock: (meta.get('stock') as MillData['stock'] | undefined) ?? null,
    lastSyncAt: (meta.get('lastSyncAt') as string | undefined) ?? null,
  };
}

/**
 * Write what changed between two copies, in one transaction: records are replaced as wholes
 * (changes always make new objects), so a record or log whose object is new is written and one
 * that is gone is deleted. Logs are rows of their own, so saving a log writes one small row.
 */
function persist(prev: MillData, next: MillData) {
  if (!db) return;
  const d = db;
  d.withTransactionSync(() => {
    const before = new Map(prev.ins.map((r) => [r.ref, r]));
    for (const r of next.ins) {
      const old = before.get(r.ref);
      before.delete(r.ref);
      if (old === r) continue;
      const { logs, ...rest } = r;
      // an upsert, never INSERT OR REPLACE: a replace deletes the row first, which would take its logs with it
      d.runSync('INSERT INTO wood_in (ref, server_id, dirty, arrival_at, data) VALUES (?, ?, ?, ?, ?) ON CONFLICT(ref) DO UPDATE SET server_id = excluded.server_id, dirty = excluded.dirty, arrival_at = excluded.arrival_at, data = excluded.data', [r.ref, r.serverId, r.dirty ? 1 : 0, r.arrivalAt, JSON.stringify({ ...rest, logs: [] })]);
      if (old?.logs === logs) continue;
      const oldLogs = new Map((old?.logs ?? []).map((l) => [l.ref, l]));
      for (const l of logs) {
        const was = oldLogs.get(l.ref);
        oldLogs.delete(l.ref);
        if (was === l) continue;
        d.runSync(
          'INSERT INTO wood_in_log (ref, load_ref, server_id, no, girth_in, length_ft, cft, deleted, tried, by_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ' +
            'ON CONFLICT(ref) DO UPDATE SET load_ref = excluded.load_ref, server_id = excluded.server_id, no = excluded.no, girth_in = excluded.girth_in, length_ft = excluded.length_ft, cft = excluded.cft, deleted = excluded.deleted, tried = excluded.tried, by_name = excluded.by_name',
          [
          l.ref, r.ref, l.serverId, l.no, l.girthIn, l.lengthFt, l.cft, l.deleted ? 1 : 0, l.tried ? 1 : 0, l.by ?? null,
        ]);
      }
      for (const gone of oldLogs.keys()) d.runSync('DELETE FROM wood_in_log WHERE ref = ?', [gone]);
    }
    for (const gone of before.keys()) {
      d.runSync('DELETE FROM wood_in_log WHERE load_ref = ?', [gone]);
      d.runSync('DELETE FROM wood_in WHERE ref = ?', [gone]);
    }
    const outsBefore = new Map(prev.outs.map((r) => [r.ref, r]));
    for (const r of next.outs) {
      const old = outsBefore.get(r.ref);
      outsBefore.delete(r.ref);
      if (old === r) continue;
      d.runSync('INSERT INTO wood_out (ref, server_id, dirty, created_at, data) VALUES (?, ?, ?, ?, ?) ON CONFLICT(ref) DO UPDATE SET server_id = excluded.server_id, dirty = excluded.dirty, created_at = excluded.created_at, data = excluded.data', [r.ref, r.serverId, r.dirty ? 1 : 0, r.createdAt, JSON.stringify(r)]);
    }
    for (const gone of outsBefore.keys()) d.runSync('DELETE FROM wood_out WHERE ref = ?', [gone]);
    const meta = (key: string, a: unknown, b: unknown) => {
      if (a !== b) d.runSync('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [key, JSON.stringify(b)]);
    };
    meta('woodTypes', prev.woodTypes, next.woodTypes);
    meta('stock', prev.stock, next.stock);
    meta('lastSyncAt', prev.lastSyncAt, next.lastSyncAt);
  });
}

function emit() {
  listeners.forEach((l) => l());
}

/** Saved first, then shown: a change that can't be written is not shown as saved. */
function commit(next: MillData) {
  if (!db) throw new StoreError('Not signed in');
  persist(data, next);
  data = next;
  emit();
}

export const getMill = () => data;
export const currentActor = () => actor;

/** a record with one more change by whoever is acting now */
function stamp<T extends { changes?: Change[] }>(r: T, what: ChangeWhat, n?: number): T {
  const c: Change = { at: now(), by: actor.name, what, ...(n != null ? { n } : {}) };
  return { ...r, changes: [...(r.changes ?? []), c].slice(-KEEP_CHANGES) };
}

/** the newest change, if any */
export const lastChange = (r: { changes?: Change[] }): Change | null => r.changes?.[r.changes.length - 1] ?? null;

/** The whole copy; re-renders on every change. */
export function useMill(): MillData {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => data,
  );
}

/** Apply a change to the whole copy (used by sync). */
export function updateMill(fn: (d: MillData) => MillData) {
  commit(fn(data));
}

// ───────── ids ─────────

/** RFC 4122 v4 (the server checks clientRef is a UUID). */
export function newRef() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

const now = () => new Date().toISOString();
const isoDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// ───────── Wood In ─────────

function patchIn(ref: string, fn: (r: WoodInRec) => WoodInRec) {
  const r = data.ins.find((x) => x.ref === ref);
  if (!r) throw new StoreError('This wood entry is not on this phone');
  const next = fn(r);
  commit({ ...data, ins: data.ins.map((x) => (x.ref === ref ? next : x)) });
  return next;
}

/** Can logs still be added / changed on the phone? Not once it is with the owner or finished. */
export const inEditable = (r: WoodInRec) => !r.finishWanted && (r.status === 'DRAFT' || r.status === 'REJECTED');

function mustEdit(r: WoodInRec) {
  if (!inEditable(r)) throw new StoreError('Measuring is finished for this wood');
}

/**
 * Workers are not asked the wood type: every load is the one plain wood, DEFAULT_WOOD. The field
 * stays because the server needs one when sync is turned on.
 */
export const DEFAULT_WOOD = 'Wood';

/** A wood name worth showing: '' for the plain DEFAULT_WOOD. */
export function woodLabel(wood: string | null | undefined): string {
  return !wood || wood === DEFAULT_WOOD ? '' : wood;
}

/** A new load: its own record every time. */
export function addWoodIn(woodType: string = DEFAULT_WOOD, arrivalAt?: string): WoodInRec {
  const wood = tidyWoodType(woodType);
  if (wood.length < 2) throw new StoreError('Choose the wood type');
  const spelled = matchWoodType(data.woodTypes, wood) ?? wood;
  const t = now();
  const rec: WoodInRec = {
    kind: 'in',
    ref: newRef(),
    serverId: null,
    code: null,
    woodType: spelled,
    arrivalAt: arrivalAt ?? t,
    createdByName: actor.name,
    createdById: actor.id,
    status: 'DRAFT',
    rejectionReason: null,
    finishWanted: false,
    logs: [],
    logsHere: true,
    serverTotals: null,
    dirty: true,
    error: null,
    updatedAt: t,
  };
  const listed = spelled === DEFAULT_WOOD || matchWoodType(data.woodTypes, spelled);
  commit({ ...data, ins: [rec, ...data.ins], woodTypes: listed ? data.woodTypes : cleanWoodTypeList([...data.woodTypes, spelled]) });
  return rec;
}

/** The same limits the server checks: more than 0, at most 999, two decimals. */
export function measureProblem(v: number): string | null {
  if (!Number.isFinite(v) || v <= 0) return 'errPositive';
  if (v > 999) return 'errMax999';
  if (!/^\d+(\.\d{1,2})?$/.test(String(v))) return 'errTwoDecimals';
  return null;
}

function checkMeasure(girthIn: number, lengthFt: number) {
  if (measureProblem(girthIn) || measureProblem(lengthFt)) throw new StoreError('Check the length and girth');
}

const liveLogs = (r: WoodInRec) => r.logs.filter((x) => !x.deleted);

export function addLog(inRef: string, girthIn: number, lengthFt: number): LogRec {
  checkMeasure(girthIn, lengthFt);
  let made: LogRec | null = null;
  patchIn(inRef, (r) => {
    mustEdit(r);
    const no = liveLogs(r).reduce((m, x) => Math.max(m, x.no), 0) + 1;
    made = { ref: newRef(), serverId: null, no, girthIn, lengthFt, cft: importLogCft(girthIn, lengthFt), by: actor.name };
    return { ...r, logs: [...r.logs, made], dirty: true, error: null, updatedAt: now() };
  });
  return made!;
}

export function updateLog(inRef: string, logRef: string, girthIn: number, lengthFt: number) {
  checkMeasure(girthIn, lengthFt);
  patchIn(inRef, (r) => {
    mustEdit(r);
    const log = r.logs.find((x) => x.ref === logRef);
    const next = { ...r, logs: r.logs.map((x) => (x.ref === logRef ? { ...x, girthIn, lengthFt, cft: importLogCft(girthIn, lengthFt) } : x)), dirty: true, error: null, updatedAt: now() };
    return stamp(next, 'logChanged', log?.no);
  });
}

/** Numbers close up, as on the server. A log the server has stays (marked) until it is deleted there. */
export function deleteLog(inRef: string, logRef: string) {
  patchIn(inRef, (r) => {
    mustEdit(r);
    // a log the server has (or may have: sent, reply lost) stays marked until it is deleted there
    const gone = r.logs.find((x) => x.ref === logRef);
    const kept = r.logs.flatMap((x) => (x.ref !== logRef ? [x] : x.serverId || x.tried ? [{ ...x, deleted: true }] : []));
    let n = 0;
    const renumbered = kept.map((x) => (x.deleted ? x : { ...x, no: ++n }));
    return stamp({ ...r, logs: renumbered, dirty: true, error: null, updatedAt: now() }, 'logDeleted', gone?.no);
  });
}

export function finishWoodIn(inRef: string) {
  patchIn(inRef, (r) => {
    mustEdit(r);
    if (!liveLogs(r).length) throw new StoreError('Measure at least one log first');
    return stamp({ ...r, finishWanted: true, dirty: true, error: null, updatedAt: now() }, 'finished');
  });
}

/** "Measure more": only while the finish has not reached the owner yet (after that the owner sends it back). */
export const canReopenIn = (r: WoodInRec) => r.finishWanted && (r.status === 'DRAFT' || r.status === 'REJECTED');
export function reopenWoodIn(inRef: string) {
  patchIn(inRef, (r) => {
    if (!canReopenIn(r)) throw new StoreError('This wood is already with the owner');
    return stamp({ ...r, finishWanted: false, dirty: true, updatedAt: now() }, 'reopened');
  });
}

/** Only unsynced local entries (never sent to the server) can be safely deleted from the phone. */
export const canDeleteIn = (r: WoodInRec) => !r.serverId;
export function deleteWoodIn(inRef: string) {
  const r = data.ins.find((x) => x.ref === inRef);
  if (!r) throw new StoreError('This wood entry is not on this phone');
  if (!canDeleteIn(r)) throw new StoreError('This wood entry is already synced with the server');
  commit({ ...data, ins: data.ins.filter((x) => x.ref !== inRef) });
}

export function inTotals(r: WoodInRec) {
  if (!r.logsHere && r.serverTotals) return { logs: r.serverTotals.logs, cft: r.serverTotals.cft };
  const live = liveLogs(r);
  return { logs: live.length, cft: totalCft(live.map((x) => x.cft)) };
}

export type InState = 'waiting' | 'measuring' | 'done' | 'sentBack';
export function inState(r: WoodInRec): InState {
  if (r.finishWanted || r.status === 'SUBMITTED' || r.status === 'APPROVED') return 'done';
  if (r.status === 'REJECTED') return 'sentBack';
  return inTotals(r).logs > 0 ? 'measuring' : 'waiting';
}

// ───────── wood types ─────────

export function addWoodType(name: string): string {
  const w = tidyWoodType(name);
  if (w.length < 2 || w.length > 60) throw new StoreError('Type the wood name');
  const known = matchWoodType(data.woodTypes, w);
  if (known) return known;
  commit({ ...data, woodTypes: cleanWoodTypeList([...data.woodTypes, w]) });
  return w;
}

// ───────── stock (Wood Out) ─────────

const posKey = (loadId: string, t: number, w: number, l: number) => `${loadId}|${t}|${w}|${l}`;
export const sizeKeyOf = (t: number, w: number, l: number) => `${t}|${w}|${l}`;

export interface StockSize {
  t: number;
  w: number;
  l: number;
  /** pieces free to load, all loads together */
  available: number;
  /** oldest load first: its pieces go out first */
  loads: { loadId: string; loadCode: string; available: number }[];
}

/**
 * Pieces of one wood free to load, by size: the last stock seen, less the load outs not approved
 * yet (this phone's own counted from what the phone holds), less `exceptRef`'s own when it is being
 * changed.
 */
export function stockFor(d: MillData, wood: string, exceptRef?: string): StockSize[] {
  if (!d.stock) return [];
  const mine = new Set(d.outs.filter((o) => o.serverId && o.linesHere).map((o) => o.serverId!));
  const held = new Map<string, number>();
  const hold = (k: string, n: number) => held.set(k, (held.get(k) ?? 0) + n);
  for (const r of d.stock.reserved) if (r.woodType === wood && !mine.has(r.exportLoadId)) hold(posKey(r.importLoadId, r.thicknessIn, r.widthIn, r.lengthFt), r.pieces);
  for (const o of d.outs) {
    if (o.woodType !== wood || o.ref === exceptRef || o.status === 'APPROVED' || !o.linesHere) continue;
    for (const x of o.lines) if (!x.custom) hold(posKey(x.loadId, x.t, x.w, x.l), x.pieces);
  }
  // a load out being changed that the server counted in the snapshot: the server's copy is in `reserved`
  // only when the phone does not hold its lines — handled by `mine` above
  const sizes = new Map<string, StockSize>();
  for (const f of d.stock.finished) {
    if (f.woodType !== wood) continue;
    const free = f.pieces - (held.get(posKey(f.importLoadId, f.thicknessIn, f.widthIn, f.lengthFt)) ?? 0);
    const k = sizeKeyOf(f.thicknessIn, f.widthIn, f.lengthFt);
    const s = sizes.get(k) ?? { t: f.thicknessIn, w: f.widthIn, l: f.lengthFt, available: 0, loads: [] };
    if (free > 0) {
      s.available += free;
      s.loads.push({ loadId: f.importLoadId, loadCode: f.importCode, available: free });
    }
    sizes.set(k, s);
  }
  for (const s of sizes.values()) s.loads.sort((a, b) => a.loadCode.localeCompare(b.loadCode));
  return [...sizes.values()].filter((s) => s.available > 0).sort((a, b) => b.t * b.w - a.t * a.w || b.l - a.l);
}

/** Woods that have pieces free to load. */
export function woodsWithStock(d: MillData): string[] {
  const woods = [...new Set((d.stock?.finished ?? []).map((f) => f.woodType))];
  return woods.filter((w) => stockFor(d, w).length > 0).sort((a, b) => a.localeCompare(b));
}

/** The oldest load of a wood in stock: where a typed (custom) size is booked, for the owner to check. */
export function defaultLoadFor(d: MillData, wood: string): { loadId: string; loadCode: string } | null {
  const rows = (d.stock?.finished ?? []).filter((f) => f.woodType === wood).sort((a, b) => a.importCode.localeCompare(b.importCode));
  return rows[0] ? { loadId: rows[0].importLoadId, loadCode: rows[0].importCode } : null;
}

/** What the worker wants, per size → lines per load, oldest load first. Never more than free. */
export function allocate(sizes: StockSize[], want: Record<string, number>): LineRec[] | { short: string } {
  const lines: LineRec[] = [];
  for (const [k, n] of Object.entries(want)) {
    if (!n) continue;
    const s = sizes.find((x) => sizeKeyOf(x.t, x.w, x.l) === k);
    if (!s || n > s.available) return { short: k };
    let left = n;
    for (const ld of s.loads) {
      const take = Math.min(left, ld.available);
      if (take > 0) lines.push({ loadId: ld.loadId, loadCode: ld.loadCode, t: s.t, w: s.w, l: s.l, pieces: take });
      left -= take;
      if (!left) break;
    }
  }
  return lines;
}

// ───────── Wood Out ─────────

/** Can the pieces still be changed on the phone? Not while with the owner, nor once approved. */
export const outEditable = (r: WoodOutRec) => r.status === 'DRAFT' || r.status === 'REJECTED';

function checkLines(lines: LineRec[]) {
  if (!lines.some((x) => x.pieces > 0)) throw new StoreError('Add at least one size');
  for (const x of lines) if (!Number.isInteger(x.pieces) || x.pieces < 0 || measureProblem(x.t) || measureProblem(x.w) || measureProblem(x.l)) throw new StoreError('Check the sizes and pieces');
}

/** Finish loading: saved on the phone, to be sent to the owner on the next sync. */
export function addWoodOut(woodType: string, lines: LineRec[], startedAt?: string): WoodOutRec {
  checkLines(lines);
  const t = now();
  const rec: WoodOutRec = {
    kind: 'out',
    ref: newRef(),
    serverId: null,
    code: null,
    woodType,
    exportDate: isoDay(),
    createdAt: startedAt ?? t,
    finishedAt: t,
    createdByName: actor.name,
    createdById: actor.id,
    status: 'DRAFT',
    rejectionReason: null,
    submitWanted: true,
    lines: lines.filter((x) => x.pieces > 0),
    linesHere: true,
    serverTotals: null,
    dirty: true,
    error: null,
    conflict: null,
    updatedAt: t,
  };
  commit({ ...data, outs: [rec, ...data.outs] });
  return rec;
}

/** New pieces for a load out that is still the phone's to change (a draft, or one sent back). Sent to the owner again. */
export function changeWoodOut(ref: string, lines: LineRec[]) {
  checkLines(lines);
  const r = data.outs.find((x) => x.ref === ref);
  if (!r) throw new StoreError('This load is not on this phone');
  if (!outEditable(r)) throw new StoreError('This load is with the owner');
  const next: WoodOutRec = stamp({ ...r, lines: lines.filter((x) => x.pieces > 0), linesHere: true, submitWanted: true, dirty: true, error: null, conflict: null, updatedAt: now() }, 'piecesChanged');
  commit({ ...data, outs: data.outs.map((x) => (x.ref === ref ? next : x)) });
}

/** Only unsynced local entries (never sent to the server) can be safely deleted from the phone. */
export const canDeleteOut = (r: WoodOutRec) => !r.serverId;
export function deleteWoodOut(ref: string) {
  const r = data.outs.find((x) => x.ref === ref);
  if (!r) throw new StoreError('This load is not on this phone');
  if (!canDeleteOut(r)) throw new StoreError('This load is already synced with the server');
  commit({ ...data, outs: data.outs.filter((x) => x.ref !== ref) });
}

export function outTotals(r: WoodOutRec) {
  if (!r.linesHere && r.serverTotals) return r.serverTotals;
  return { pieces: r.lines.reduce((a, x) => a + x.pieces, 0), cft: totalCft(r.lines.map((x) => exportPieceCft(x.t, x.w, x.l, x.pieces))) };
}

export type OutState = 'toSync' | 'check' | 'draft' | 'withOwner' | 'approved' | 'sentBack';
export function outState(r: WoodOutRec): OutState {
  if (r.conflict) return 'check';
  if (r.dirty) return 'toSync';
  if (r.status === 'SUBMITTED') return 'withOwner';
  if (r.status === 'APPROVED') return 'approved';
  if (r.status === 'REJECTED') return 'sentBack';
  return 'draft';
}

// ───────── sync marks ─────────

export type SyncMark = 'waiting' | 'failed' | 'synced';
/** Where a record stands with the server: waiting to sync, last try failed (will retry), or synced. */
export function syncMark(r: WoodInRec | WoodOutRec): SyncMark {
  if (r.dirty) return r.error ? 'failed' : 'waiting';
  return 'synced';
}

export function pendingCount(d: MillData) {
  return d.ins.filter((r) => r.dirty).length + d.outs.filter((r) => r.dirty).length;
}
export function conflictCount(d: MillData) {
  return d.outs.filter((r) => r.conflict).length;
}

/**
 * Sizes of a wood loaded before on this phone, newest first, that are not in the stock list:
 * offered as quick picks so a size is typed once (no stock count — the owner checks them).
 */
export function usedSizes(d: MillData, wood: string, inStock: StockSize[]): { t: number; w: number; l: number }[] {
  const seen = new Set(inStock.map((s) => sizeKeyOf(s.t, s.w, s.l)));
  const out: { t: number; w: number; l: number }[] = [];
  for (const o of d.outs) {
    if (o.woodType !== wood) continue;
    for (const x of o.lines) {
      const k = sizeKeyOf(x.t, x.w, x.l);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ t: x.t, w: x.w, l: x.l });
    }
  }
  return out;
}

/**
 * The woods a load out can be for: those with stock and those loaded before; just DEFAULT_WOOD
 * when there are none. One wood means Wood Out asks nothing about it.
 */
export function outWoods(d: MillData): string[] {
  const withStock = woodsWithStock(d);
  const used = [...new Set(d.outs.map((o) => o.woodType))];
  const all = [...new Set([...withStock, ...used])];
  return all.length ? all : [DEFAULT_WOOD];
}

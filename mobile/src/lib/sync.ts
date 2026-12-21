/**
 * Background sync between the phone's copy (lib/mill-store.ts) and the server.
 *
 * One pass (`syncNow`), never two at once:
 *   push   every record with changes, oldest first. Each is brought level with the server by
 *          comparing, not by replaying steps, so a pass cut off anywhere (no signal, app closed)
 *          is simply run again:
 *            Wood In   find it on the server by the phone's mark (markOf) or create it, send the
 *                      logs the server may lack (each with its clientRef: a repeat is answered
 *                      with the stored log), correct changed ones, delete deleted ones, then
 *                      Submit if measuring was finished.
 *            Wood Out  find or create it the same way, make the server's lines match the phone's, check
 *                      the pieces against the server's stock now, then Submit for the owner. If
 *                      the stock can't cover it (another phone took it), nothing is changed: the
 *                      load stays as it is, marked "owner needs to check", and is checked again
 *                      on every pass.
 *   pull   wood types, stock, and the server's recent loads in and out (status, the owner's
 *          decision, totals), and the logs of loads still being measured.
 *
 * No signal (status 0) ends the pass quietly; it is tried again on the next tick. Any other
 * refusal is kept on that record as `error` (shown as "will try again") and the pass goes on.
 * A record is marked synced only after the server has all of it. While a pass runs the worker can
 * go on measuring: changes made meanwhile keep the record "waiting" for the next pass.
 */
import { exportPieceCft } from '@timbertrail/shared';
import { useSyncExternalStore } from 'react';
import { api, ApiError } from './api';
import {
  type FinishedRow,
  getMill,
  type LineRec,
  type LogRec,
  type MillData,
  type ReservedRow,
  type ServerStatus,
  updateMill,
  type WoodInRec,
  type WoodOutRec,
} from './mill-store';

// ── what the server sends back ──
interface ServerLog {
  id: string;
  logNumber: number;
  girthIn: number;
  lengthFt: number;
  cft: number;
}
interface ServerImport {
  id: string;
  code: string;
  lorryNumber?: string;
  arrivalAt: string;
  woodType: string;
  totalLogs: number;
  totalCft: number;
  status: ServerStatus;
  rejectionReason: string | null;
  createdByName: string;
  updatedAt?: string;
  logs?: ServerLog[];
}
interface ServerLine {
  id: string;
  importLoadId: string | null;
  importCode: string;
  thicknessIn: number;
  widthIn: number;
  lengthFt: number;
  pieces: number;
}
interface ServerExport {
  id: string;
  code: string;
  lorryNumber?: string;
  exportDate: string;
  woodType: string;
  startAt?: string | null;
  totalPieces: number;
  totalCft: number;
  status: ServerStatus;
  rejectionReason?: string | null;
  createdByName: string;
  importLoadId?: string | null;
  lines?: ServerLine[];
}
interface ServerStock {
  finished: FinishedRow[];
  reservedFinished?: ReservedRow[];
}

const editableStatus = (s: ServerStatus) => s === 'DRAFT' || s === 'REJECTED';
const isNetwork = (e: unknown) => e instanceof ApiError && e.status === 0;
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ───────── status, for the indicator ─────────

export interface SyncStatus {
  syncing: boolean;
  /** the last pass could not reach the server */
  offline: boolean;
  lastSyncAt: string | null;
}
let status: SyncStatus = { syncing: false, offline: false, lastSyncAt: null };
const listeners = new Set<() => void>();
function setStatus(p: Partial<SyncStatus>) {
  status = { ...status, ...p };
  listeners.forEach((l) => l());
}
export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => status,
  );
}

// ───────── one pass ─────────

let running: Promise<void> | null = null;

/** Run a pass now (or join the one running). Never throws. */
export function syncNow(): Promise<void> {
  running ??= (async () => {
    setStatus({ syncing: true });
    try {
      await pushAll();
      await pull();
      setStatus({ offline: false, lastSyncAt: new Date().toISOString() });
    } catch (e) {
      // no signal is normal at the mill: say nothing, try again later
      setStatus({ offline: isNetwork(e) });
    } finally {
      setStatus({ syncing: false });
      running = null;
    }
  })();
  return running;
}

async function pushAll() {
  const d = getMill();
  // oldest first, loads in before loads out (a load out never depends on a load in made offline)
  const ins = d.ins.filter((r) => r.dirty).reverse();
  const outs = d.outs.filter((r) => r.dirty).reverse();
  for (const r of ins) await guarded(r, () => pushIn(r));
  for (const r of outs) await guarded(r, () => pushOut(r));
}

/** No signal stops the pass; anything else is noted on the record and the pass goes on. */
async function guarded(r: WoodInRec | WoodOutRec, fn: () => Promise<void>) {
  try {
    await fn();
  } catch (e) {
    if (isNetwork(e)) throw e;
    setError(r, msg(e));
  }
}

function setError(r: WoodInRec | WoodOutRec, error: string) {
  updateMill((d) =>
    r.kind === 'in'
      ? { ...d, ins: d.ins.map((x) => (x.ref === r.ref ? { ...x, error } : x)) }
      : { ...d, outs: d.outs.map((x) => (x.ref === r.ref ? { ...x, error } : x)) },
  );
}

const findIn = (ref: string) => getMill().ins.find((x) => x.ref === ref);
const findOut = (ref: string) => getMill().outs.find((x) => x.ref === ref);
const putIn = (ref: string, fn: (r: WoodInRec) => WoodInRec) => updateMill((d) => ({ ...d, ins: d.ins.map((x) => (x.ref === ref ? fn(x) : x)) }));
const putOut = (ref: string, fn: (r: WoodOutRec) => WoodOutRec) => updateMill((d) => ({ ...d, outs: d.outs.map((x) => (x.ref === ref ? fn(x) : x)) }));

// ───────── the phone's mark on a record ─────────

/**
 * The server needs a lorry number (4–20 characters) on every load in and out, and has no field for
 * the phone's own id. The simple app asks for no lorry, so it sends a short mark made from the
 * record's ref instead ("APP 1A2B3C4D"). Before making a record, sync looks for one with that mark
 * (the server's search covers lorry numbers): a load made on an earlier try whose reply was lost
 * is found and used instead of being made twice. On the web the mark shows where the lorry
 * number would be.
 */
export const markOf = (ref: string) => `APP ${ref.replace(/-/g, '').slice(0, 8).toUpperCase()}`;
const sameMark = (a: string | null | undefined, b: string) => (a ?? '').replace(/\s+/g, '').toUpperCase() === b.replace(/\s+/g, '');

async function findByMark<T extends { id: string; lorryNumber?: string; woodType: string }>(path: '/imports' | '/exports', mark: string, wood: string): Promise<T | null> {
  const found = await api<{ items: T[] }>(`${path}?take=5&skip=0&q=${encodeURIComponent(mark.replace(/\s+/g, ''))}`);
  return found.items.find((x) => sameMark(x.lorryNumber, mark) && x.woodType === wood) ?? null;
}

// ───────── Wood In ─────────

async function pushIn(r: WoodInRec) {
  let serverId = r.serverId;
  if (!serverId) {
    const mark = markOf(r.ref);
    const made =
      (await findByMark<ServerImport>('/imports', mark, r.woodType)) ??
      (await api<ServerImport>('/imports', { method: 'POST', body: { lorryNumber: mark, woodType: r.woodType, arrivalAt: r.arrivalAt } }));
    serverId = made.id;
    // remember the server's id at once, so the logs below (and any later pass) attach to it
    putIn(r.ref, (x) => ({ ...x, serverId: made.id, code: made.code }));
  }
  let det = await api<ServerImport>(`/imports/${serverId}`);
  /** server ids learned in this pass, by the phone's log ref */
  const ids = new Map<string, string>();
  const idOf = (l: LogRec) => l.serverId ?? ids.get(l.ref) ?? null;

  // 1 · logs the server may not have: sent with their clientRef — the server answers a repeat with
  //     the log it already stored, so a log is never stored twice. Marked "tried" first, so a log
  //     deleted on the phone after a lost reply is still deleted on the server.
  const unsent = r.logs.filter((l) => !l.serverId && (!l.deleted || l.tried));
  if (unsent.length) {
    if (!editableStatus(det.status)) throw new Error('The owner already has this wood; changes on the phone were not sent');
    const refs = new Set(unsent.map((l) => l.ref));
    putIn(r.ref, (x) => ({ ...x, logs: x.logs.map((l) => (refs.has(l.ref) && !l.tried ? { ...l, tried: true } : l)) }));
    for (const l of unsent) {
      const res = await api<{ log: ServerLog }>(`/imports/${serverId}/logs`, { method: 'POST', body: { girthIn: l.girthIn, lengthFt: l.lengthFt, clientRef: l.ref } });
      ids.set(l.ref, res.log.id);
    }
    det = await api<ServerImport>(`/imports/${serverId}`);
  }

  // 2 · deletions and corrections, by server id
  const onServer = (id: string | null) => (id ? (det.logs ?? []).find((s) => s.id === id) : undefined);
  let changed = false;
  for (const l of r.logs) {
    const s = onServer(idOf(l));
    if (!s) continue;
    if (l.deleted || s.girthIn !== l.girthIn || s.lengthFt !== l.lengthFt) {
      if (!editableStatus(det.status)) throw new Error('The owner already has this wood; changes on the phone were not sent');
      if (l.deleted) await api(`/imports/${serverId}/logs/${s.id}`, { method: 'DELETE' });
      else await api(`/imports/${serverId}/logs/${s.id}`, { method: 'PATCH', body: { girthIn: l.girthIn, lengthFt: l.lengthFt } });
      changed = true;
    }
  }
  if (changed) det = await api<ServerImport>(`/imports/${serverId}`);

  // 3 · measuring finished on the phone: to the owner
  if (r.finishWanted && editableStatus(det.status)) {
    await api(`/imports/${serverId}/submit`, { method: 'POST' });
    det = await api<ServerImport>(`/imports/${serverId}`);
  }

  // take the server's answer, unless the worker changed this load while we were sending
  putIn(r.ref, (cur) => {
    const base = { ...cur, serverId: det.id, code: det.code, status: det.status, rejectionReason: det.rejectionReason ?? null };
    const withIds = cur.logs.map((l) => (l.serverId || !ids.has(l.ref) ? l : { ...l, serverId: ids.get(l.ref)! }));
    if (cur.updatedAt !== r.updatedAt) return { ...base, logs: withIds }; // newer work waits for the next pass
    return {
      ...base,
      logs: logsFromServer(det.logs ?? [], withIds),
      logsHere: true,
      serverTotals: { logs: det.totalLogs, cft: det.totalCft },
      finishWanted: cur.finishWanted && editableStatus(det.status),
      dirty: false,
      error: null,
    };
  });
}

/** The server's logs, keeping the phone's ref for each one it knows (so later edits still match). */
function logsFromServer(server: ServerLog[], local: LogRec[]): LogRec[] {
  return [...server]
    .sort((a, b) => a.logNumber - b.logNumber)
    .map((s) => {
      const mine = local.find((l) => l.serverId === s.id);
      return { ref: mine?.ref ?? `srv-${s.id}`, serverId: s.id, no: s.logNumber, girthIn: s.girthIn, lengthFt: s.lengthFt, cft: s.cft };
    });
}

// ───────── Wood Out ─────────

const lineKey = (loadId: string | null | undefined, t: number, w: number, l: number) => `${loadId ?? ''}|${t}|${w}|${l}`;

async function pushOut(r: WoodOutRec) {
  let serverId = r.serverId;
  if (!serverId) {
    const mark = markOf(r.ref);
    const made =
      (await findByMark<ServerExport>('/exports', mark, r.woodType)) ??
      (await api<ServerExport>('/exports', {
        method: 'POST',
        body: { exportDate: r.exportDate, lorryNumber: mark, woodType: r.woodType, startAt: r.createdAt, endAt: r.finishedAt, importLoadId: r.lines[0]?.loadId },
      }));
    serverId = made.id;
    putOut(r.ref, (x) => ({ ...x, serverId: made.id, code: made.code }));
  }
  let det = await api<ServerExport>(`/exports/${serverId}`);

  // make the server's lines match the phone's: one line per load and size
  const want = new Map<string, LineRec>();
  for (const x of r.lines) {
    const k = lineKey(x.loadId, x.t, x.w, x.l);
    const had = want.get(k);
    want.set(k, had ? { ...had, pieces: had.pieces + x.pieces } : x);
  }
  const have = new Map<string, ServerLine[]>();
  for (const s of det.lines ?? []) {
    const k = lineKey(s.importLoadId ?? det.importLoadId, s.thicknessIn, s.widthIn, s.lengthFt);
    have.set(k, [...(have.get(k) ?? []), s]);
  }
  const differs = [...new Set([...want.keys(), ...have.keys()])].some((k) => {
    const sv = have.get(k) ?? [];
    return sv.length > 1 || (want.get(k)?.pieces ?? 0) !== (sv[0]?.pieces ?? 0);
  });
  if (differs) {
    if (!editableStatus(det.status)) throw new Error('The owner already has this load; changes on the phone were not sent');
    for (const k of new Set([...want.keys(), ...have.keys()])) {
      const [first, ...extra] = have.get(k) ?? [];
      const w = want.get(k);
      for (const x of extra) await api(`/exports/${serverId}/measurements/${x.id}`, { method: 'DELETE' });
      if (!w) {
        if (first) await api(`/exports/${serverId}/measurements/${first.id}`, { method: 'DELETE' });
        continue;
      }
      const body = { importLoadId: w.loadId, thicknessIn: w.t, widthIn: w.w, lengthFt: w.l, pieces: w.pieces };
      if (!first) await api(`/exports/${serverId}/measurements`, { method: 'POST', body });
      else if (first.pieces !== w.pieces) await api(`/exports/${serverId}/measurements/${first.id}`, { method: 'PATCH', body });
    }
    det = await api<ServerExport>(`/exports/${serverId}`);
  }

  // before the owner sees it: is the server's stock still enough? (another phone may have taken it)
  let conflict: string | null = null;
  if (r.submitWanted && editableStatus(det.status)) {
    const stock = await api<ServerStock>('/stock');
    saveStock(stock);
    conflict = stockShortfall(stock, det.id, [...want.values()]);
    if (!conflict) {
      await api(`/exports/${serverId}/submit`, { method: 'POST' });
      det = await api<ServerExport>(`/exports/${serverId}`);
    }
  }

  putOut(r.ref, (cur) => {
    const base = { ...cur, serverId: det.id, code: det.code, status: det.status, rejectionReason: det.rejectionReason ?? null };
    if (cur.updatedAt !== r.updatedAt) return base; // changed meanwhile: the next pass sends it
    const custom = new Set(cur.lines.filter((x) => x.custom).map((x) => lineKey(x.loadId, x.t, x.w, x.l)));
    return {
      ...base,
      lines: (det.lines ?? []).map((s) => {
        const loadId = s.importLoadId ?? det.importLoadId ?? '';
        return { loadId, loadCode: s.importCode, t: s.thicknessIn, w: s.widthIn, l: s.lengthFt, pieces: s.pieces, custom: custom.has(lineKey(loadId, s.thicknessIn, s.widthIn, s.lengthFt)) || undefined };
      }),
      linesHere: true,
      serverTotals: { pieces: det.totalPieces, cft: det.totalCft },
      conflict,
      // a conflict keeps it waiting: it is checked again on every pass, until the owner sorts it out
      submitWanted: !!conflict,
      dirty: !!conflict,
      error: null,
    };
  });
}

/** The first size the server's stock can't cover, as "4 × 2 · 8 ft: 12 left", or null. Typed sizes are the owner's to check. */
export function stockShortfall(stock: ServerStock, exportId: string, lines: LineRec[]): string | null {
  for (const x of lines) {
    if (x.custom) continue;
    const have = stock.finished.filter((f) => f.importLoadId === x.loadId && f.thicknessIn === x.t && f.widthIn === x.w && f.lengthFt === x.l).reduce((a, f) => a + f.pieces, 0);
    const heldByOthers = (stock.reservedFinished ?? [])
      .filter((h) => h.exportLoadId !== exportId && h.importLoadId === x.loadId && h.thicknessIn === x.t && h.widthIn === x.w && h.lengthFt === x.l)
      .reduce((a, h) => a + h.pieces, 0);
    const free = have - heldByOthers;
    if (x.pieces > free) return `${n(x.t)} × ${n(x.w)} · ${n(x.l)} ft: ${Math.max(0, free)} left, ${x.pieces} on this load`;
  }
  return null;
}
const n = (x: number) => String(Number(x.toFixed(2)));

function saveStock(stock: ServerStock) {
  updateMill((d) => ({
    ...d,
    stock: {
      finished: stock.finished.map(({ woodType, thicknessIn, widthIn, lengthFt, importLoadId, importCode, pieces }) => ({ woodType, thicknessIn, widthIn, lengthFt, importLoadId, importCode, pieces })),
      reserved: (stock.reservedFinished ?? []).map(({ exportLoadId, woodType, importLoadId, thicknessIn, widthIn, lengthFt, pieces }) => ({ exportLoadId, woodType, importLoadId, thicknessIn, widthIn, lengthFt, pieces })),
      at: new Date().toISOString(),
    },
  }));
}

// ───────── pull ─────────

/** how many of the server's open loads have their logs fetched per pass */
const OPEN_DETAILS = 25;
/** records kept on the phone once synced and closed */
const KEEP_CLOSED = 150;

async function pull() {
  const [woods, stock, ins, outs] = await Promise.all([
    api<{ items: string[] }>('/wood-types'),
    api<ServerStock>('/stock'),
    api<{ items: ServerImport[] }>('/imports?take=100&skip=0'),
    api<{ items: ServerExport[] }>('/exports?take=100&skip=0'),
  ]);
  saveStock(stock);

  // the logs of loads still being measured (so any phone can measure them without signal)
  const local = getMill();
  const needLogs = ins.items
    .filter((s) => editableStatus(s.status))
    .filter((s) => {
      const mine = local.ins.find((x) => x.serverId === s.id);
      return !mine || (!mine.dirty && (!mine.logsHere || mine.serverTotals?.logs !== s.totalLogs || mine.serverTotals?.cft !== s.totalCft));
    })
    .slice(0, OPEN_DETAILS);
  const details = new Map<string, ServerImport>();
  for (const s of needLogs) details.set(s.id, await api<ServerImport>(`/imports/${s.id}`));

  updateMill((d) => prune(mergeOuts(mergeIns({ ...d, woodTypes: woods.items.length ? woods.items : d.woodTypes, lastSyncAt: new Date().toISOString() }, ins.items, details), outs.items)));
}

function mergeIns(d: MillData, items: ServerImport[], details: Map<string, ServerImport>): MillData {
  const ins = [...d.ins];
  for (const s of items) {
    let i = ins.findIndex((x) => x.serverId === s.id);
    // made by this phone, reply lost before it learned the id: the same record, not a new one
    if (i < 0) i = ins.findIndex((x) => !x.serverId && sameMark(s.lorryNumber, markOf(x.ref)));
    if (i >= 0 && !ins[i].serverId) ins[i] = { ...ins[i], serverId: s.id, code: s.code };
    const det = details.get(s.id);
    const fresh = {
      code: s.code,
      woodType: s.woodType,
      arrivalAt: s.arrivalAt,
      status: s.status,
      rejectionReason: s.rejectionReason ?? null,
      serverTotals: { logs: s.totalLogs, cft: s.totalCft },
    };
    if (i < 0) {
      ins.push({
        kind: 'in',
        ref: `srv-${s.id}`,
        serverId: s.id,
        createdByName: s.createdByName,
        finishWanted: false,
        logs: det ? logsFromServer(det.logs ?? [], []) : [],
        logsHere: !!det,
        dirty: false,
        error: null,
        updatedAt: s.updatedAt ?? new Date().toISOString(),
        ...fresh,
      });
    } else if (!ins[i].dirty) {
      // the phone has nothing waiting for this one: the server's copy wins
      ins[i] = { ...ins[i], ...fresh, ...(det ? { logs: logsFromServer(det.logs ?? [], ins[i].logs), logsHere: true } : {}) };
    } else {
      // waiting to sync: only learn the owner's decision; the push brings the rest level
      ins[i] = { ...ins[i], status: s.status, rejectionReason: s.rejectionReason ?? null, code: s.code };
    }
  }
  ins.sort((a, b) => b.arrivalAt.localeCompare(a.arrivalAt));
  return { ...d, ins };
}

function mergeOuts(d: MillData, items: ServerExport[]): MillData {
  const outs = [...d.outs];
  for (const s of items) {
    let i = outs.findIndex((x) => x.serverId === s.id);
    if (i < 0) i = outs.findIndex((x) => !x.serverId && sameMark(s.lorryNumber, markOf(x.ref)));
    if (i >= 0 && !outs[i].serverId) outs[i] = { ...outs[i], serverId: s.id, code: s.code };
    const fresh = { code: s.code, status: s.status, rejectionReason: s.rejectionReason ?? null, serverTotals: { pieces: s.totalPieces, cft: s.totalCft } };
    if (i < 0) {
      outs.push({
        kind: 'out',
        ref: `srv-${s.id}`,
        serverId: s.id,
        woodType: s.woodType,
        exportDate: s.exportDate,
        createdAt: s.startAt ?? `${s.exportDate}T00:00:00.000Z`,
        finishedAt: s.startAt ?? `${s.exportDate}T00:00:00.000Z`,
        createdByName: s.createdByName,
        submitWanted: false,
        lines: [],
        linesHere: false,
        dirty: false,
        error: null,
        conflict: null,
        updatedAt: new Date().toISOString(),
        ...fresh,
      });
    } else if (!outs[i].dirty) {
      const changed = outs[i].serverTotals && (outs[i].serverTotals!.pieces !== s.totalPieces || outs[i].serverTotals!.cft !== s.totalCft);
      // changed on the server (the owner edited it): the phone's lines are out of date, the server's counts hold
      outs[i] = { ...outs[i], ...fresh, ...(changed ? { linesHere: false, lines: [] } : {}) };
    } else {
      outs[i] = { ...outs[i], status: s.status, rejectionReason: s.rejectionReason ?? null, code: s.code };
    }
  }
  outs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return { ...d, outs };
}

/** Keep the file small: closed, synced records beyond the newest KEEP_CLOSED go (the server has them). */
function prune(d: MillData): MillData {
  // one record per server id: a copy pulled before the phone learned its own record's id goes,
  // the phone's own (its ref is what the server knows as clientRef) stays
  const once = <T extends WoodInRec | WoodOutRec>(list: T[]) => {
    const own = new Set(list.filter((r) => r.serverId && !r.ref.startsWith('srv-')).map((r) => r.serverId));
    return list.filter((r) => !(r.serverId && r.ref.startsWith('srv-') && own.has(r.serverId)));
  };
  d = { ...d, ins: once(d.ins), outs: once(d.outs) };
  const keepIn = (r: WoodInRec, i: number) => r.dirty || editableStatus(r.status) || i < KEEP_CLOSED;
  const keepOut = (r: WoodOutRec, i: number) => r.dirty || r.status !== 'APPROVED' || i < KEEP_CLOSED;
  return { ...d, ins: d.ins.filter(keepIn), outs: d.outs.filter(keepOut) };
}

/** CFT of one line, as the server works it out. */
export const lineCft = (x: LineRec) => exportPieceCft(x.t, x.w, x.l, x.pieces);

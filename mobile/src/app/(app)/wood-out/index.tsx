/**
 * Wood Out: finished wood going out, in one or two short steps — on the phone's own copy
 * (lib/mill-store.ts), so it works without signal.
 *
 *   1  Which wood?     big buttons (skipped when there is only one)
 *   2  Which sizes?    split screen, so the lines are always in sight while typing:
 *                        top     pieces and CFT so far on one line, with Next
 *                        middle  the lines on this load, newest first (Edit / Delete), scrolling
 *                        bottom  fixed: the calculator (components/calc-pad.tsx, compact). Type
 *                                thickness × width × length, then the pieces; "=" adds the line.
 *                                After that the values stay in the boxes, the cursor on the first:
 *                                a key typed into a box replaces its value, Next keeps it.
 *                                (No quick-pick chips: every size is typed.)
 *   Save (top right, beside the title) saves the load out and opens its record; it can be
 *   changed there (Change pieces) until the owner approves it.
 *
 * Stock: the sizes the phone knows are in stock (approved sawn wood, from the server when one is
 * used), less what other load outs on and off the phone hold — a count can't go above what is left.
 * The worker never picks the load the pieces came from: they are taken from the oldest load first
 * (mill-store `allocate`), and each line keeps that load for the server's records.
 * A size typed into the calculator (or one loaded before on this phone) has no stock count: it is
 * the owner's to check. On a phone with no server that is the only kind of size there is.
 *
 * `?ref=` changes the pieces of a load out already saved (a draft, or one the owner sent back).
 */
import { exportPieceCft, totalCft } from '@timbertrail/shared';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { type CalcEntry, CalcPad, CalcTape } from '../../../components/calc-pad';
import { useConfirm } from '../../../components/confirm';
import { BigButton, ChoiceGrid, StepScreen, useLeaveFlow } from '../../../components/lorry-flow/parts';
import { n } from '../../../components/lorry-flow/pieces';
import { Text } from '../../../components/text';
import { toast } from '../../../components/toast';
import { cn, EmptyState, ErrorBox, Icon, Notice } from '../../../components/ui';
import { int, num3, parseNum } from '../../../lib/format';
import { useUnsavedGuard } from '../../../lib/hooks';
import { useT } from '../../../lib/i18n';
import { addWoodOut, allocate, changeWoodOut, defaultLoadFor, type LineRec, measureProblem, outWoods, sizeKeyOf, stockFor, usedSizes, useMill, woodLabel } from '../../../lib/mill-store';
import { LOCAL_ONLY } from '../../../lib/offline-mode';

type Sz = { t: number; w: number; l: number };
type Row_ = Sz & { key: string; left: number | null };
/** "4|2|8" → [4, 2, 8] */
const sizeOf = (k: string) => k.split('|').map(Number) as [number, number, number];

export default function WoodOutScreen() {
  const { ref } = useLocalSearchParams<{ ref?: string }>();
  const t = useT();
  const router = useRouter();
  const leave = useLeaveFlow();
  const confirm = useConfirm();
  const mill = useMill();
  const editingRec = ref ? mill.outs.find((o) => o.ref === ref) : undefined;
  const [startedAt] = useState(() => new Date().toISOString());

  // ── 1 · the wood ──
  const woods = useMemo(() => outWoods(mill), [mill]);
  const [woodPick, setWoodPick] = useState(editingRec?.woodType ?? '');
  const wood = editingRec?.woodType ?? (woods.includes(woodPick) ? woodPick : woods.length === 1 ? woods[0] : '');
  const [step, setStep] = useState(editingRec || woods.length === 1 ? 2 : 1);

  // ── 2 · the sizes ──
  const stock = useMemo(() => (wood ? stockFor(mill, wood, editingRec?.ref) : []), [mill, wood, editingRec?.ref]);
  const [added, setAdded] = useState<Sz[]>([]);
  const rows: Row_[] = useMemo(() => {
    const fromStock = stock.map((s) => ({
      t: s.t,
      w: s.w,
      l: s.l,
      key: sizeKeyOf(s.t, s.w, s.l),
      left: s.available,
    }));
    const typed = [...usedSizes(mill, wood, stock), ...added].map((s) => ({
      ...s,
      key: sizeKeyOf(s.t, s.w, s.l),
      left: null,
    }));
    const seen = new Set<string>();
    return [...fromStock, ...typed].filter((r) => !seen.has(r.key) && seen.add(r.key));
  }, [stock, mill, wood, added]);
  const [qty, setQty] = useState<Record<string, number>>(() => {
    const q: Record<string, number> = {};
    for (const x of editingRec?.lines ?? []) q[sizeKeyOf(x.t, x.w, x.l)] = (q[sizeKeyOf(x.t, x.w, x.l)] ?? 0) + x.pieces;
    return q;
  });
  const chosen = rows.filter((r) => (qty[r.key] ?? 0) > 0);
  const pieces = chosen.reduce((a, r) => a + qty[r.key], 0);
  const cft = totalCft(chosen.map((r) => exportPieceCft(r.t, r.w, r.l, qty[r.key])));
  /** changing a saved load out: whether any line was added, changed or deleted here */
  const [changed, setChanged] = useState(false);
  // back with unsaved lines: Save & go back · Leave without saving · Keep editing
  const release = useUnsavedGuard(editingRec ? changed && pieces > 0 : pieces > 0, () => !!saveNow(), t('woodOutNotSaved'));
  /** sizes in the order they were last added to, newest first: the list shows the newest on top */
  const [touched, setTouched] = useState<string[]>([]);
  const listScroll = useRef<ScrollView>(null);
  const [error, setError] = useState<string | null>(null);

  // ── the calculator: thickness × width × length × pieces; "=" adds the line ──
  const [entry, setEntry] = useState({ t: '', w: '', l: '', pcs: '' });
  /** boxes still showing the line just added (not typed into since): the first key replaces it */
  const [kept, setKept] = useState<Record<string, boolean>>({});
  const [active, setActive] = useState(0);
  /** the size whose line is loaded into the keys to be corrected */
  const [editKey, setEditKey] = useState<string | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  useEffect(() => {
    if (!fresh) return;
    const timer = setTimeout(() => setFresh(null), 1800);
    return () => clearTimeout(timer);
  }, [fresh]);
  const [T, W, L] = [parseNum(entry.t), parseNum(entry.w), parseNum(entry.l)];
  const P = /^\d+$/.test(entry.pcs) ? Number(entry.pcs) : null;
  const sizeOk = [T, W, L].every((v) => v != null && !measureProblem(v));
  const key = sizeOk ? sizeKeyOf(T!, W!, L!) : null;
  const inStock = key ? rows.find((r) => r.key === key && r.left != null) : undefined;
  /** pieces of this size free for this line: what is left, less what other lines of it already take */
  const free = inStock ? inStock.left! - ((qty[key!] ?? 0) - (editKey === key ? (qty[key!] ?? 0) : 0)) : null;
  const tooMany = free != null && P != null && P > free;
  const liveCft = sizeOk && P ? exportPieceCft(T!, W!, L!, P) : null;
  const cftWithEntry = liveCft != null ? cft - (editKey ? exportPieceCft(...sizeOf(editKey), qty[editKey] ?? 0) : 0) + liveCft : cft;
  const PIECES = 3;

  const cancelEdit = () => {
    setEditKey(null);
    setEntry({ t: '', w: '', l: '', pcs: '' });
    setKept({});
    setActive(0);
  };
  /** "=": the line goes on the load (a size already there gets the pieces added) */
  const saveLine = () => {
    if (!key || !P || tooMany) return false;
    const s = { t: T!, w: W!, l: L! };
    if (!rows.some((r) => r.key === key)) setAdded((a) => [...a, s]);
    setQty((q) => {
      const next = { ...q };
      if (editKey) delete next[editKey];
      next[key] = (editKey === key ? 0 : (q[key] ?? 0)) + P;
      return next;
    });
    setFresh(key);
    setChanged(true);
    setTouched((tc) => [key, ...tc.filter((k) => k !== key && k !== editKey)]);
    listScroll.current?.scrollTo({ y: 0, animated: true });
    setEditKey(null);
    // the next line starts from the first box with this line's values kept: type over only what changes
    setKept({ t: true, w: true, l: true, pcs: true });
    setError(null);
    return true;
  };
  const editLine = (r: Row_) => {
    setEditKey(r.key);
    setKept({});
    setEntry({
      t: String(r.t),
      w: String(r.w),
      l: String(r.l),
      pcs: String(qty[r.key] ?? ''),
    });
    setActive(PIECES);
  };

  // ── finish: lines by load, oldest load first; typed sizes for the owner to check ──
  function linesNow(): LineRec[] | string {
    const want: Record<string, number> = {};
    for (const r of chosen) if (r.left != null) want[r.key] = qty[r.key];
    const fromStock = allocate(stock, want);
    if ('short' in fromStock) return t('notEnoughStock');
    const home = defaultLoadFor(mill, wood);
    const typed: LineRec[] = chosen
      .filter((r) => r.left == null)
      .map((r) => ({
        loadId: home?.loadId ?? '',
        loadCode: home?.loadCode ?? '',
        t: r.t,
        w: r.w,
        l: r.l,
        pieces: qty[r.key],
        custom: true,
      }));
    return [...fromStock, ...typed];
  }

  /** save the load out (new, or its changed pieces) without leaving the screen; the ref saved, or null */
  function saveNow(): string | null {
    const lines = linesNow();
    if (typeof lines === 'string') {
      setError(lines);
      return null;
    }
    try {
      if (editingRec) {
        changeWoodOut(editingRec.ref, lines);
        toast(t('saved'), 'success', [woodLabel(wood), `${int(pieces)} ${t('pcsShort')}`].filter(Boolean).join(' · '));
        return editingRec.ref;
      }
      const rec = addWoodOut(wood, lines, startedAt);
      toast(LOCAL_ONLY ? t('woodOutSaved') : t('woodOutSavedSync'), 'success', [woodLabel(wood), `${int(pieces)} ${t('pcsShort')}`, `${num3(cft)} CFT`].filter(Boolean).join(' · '));
      return rec.ref;
    } catch (e) {
      setError((e as Error).message);
      return null;
    }
  }

  /** Save (top right): save, then the load out's record (changing pieces: back to it) */
  function finish() {
    const saved = saveNow();
    if (!saved) return;
    release();
    if (editingRec) leave();
    else router.replace(`/wood-out/${saved}`);
  }

  const back = () => {
    if (step === 2 && !editingRec && woods.length > 1) return setStep(1);
    // unsaved lines: the guard asks (Save & go back · Leave without saving · Keep editing)
    leave();
  };

  // ───────── 1 · which wood ─────────
  if (step === 1)
    return (
      <StepScreen step={1} inlineHead title={t('whichWoodOut')} sub={t('tapWoodOut')} onBack={back} footer={<BigButton title={t('next')} disabled={!wood} onPress={() => setStep(2)} />}>
        {woods.length ? (
          <ChoiceGrid big wide options={woods} value={wood} onChange={setWoodPick} addLabel="" />
        ) : (
          <EmptyState mod="out" icon="layers" title={t('noWoodToLoad')} body={t('noWoodToLoadSubLocal')} />
        )}
      </StepScreen>
    );

  // ───────── 2 · which sizes, how many (the calculator); Save at the top ─────────
  const rank = (k: string) => {
    const i = touched.indexOf(k);
    return i >= 0 ? i : touched.length;
  };
  const newestFirst = chosen.map((r, i) => ({ r, i })).sort((a, b) => rank(a.r.key) - rank(b.r.key) || a.i - b.i);
  const entries: CalcEntry[] = newestFirst.map(({ r }, i) => ({
    key: r.key,
    no: newestFirst.length - i,
    label: `${n(r.t)} × ${n(r.w)} × ${n(r.l)} ft × ${int(qty[r.key])} ${t('pcsShort')}`,
    sub: r.left != null ? t('nLeft', { n: int(r.left - qty[r.key]) }) : LOCAL_ONLY ? undefined : t('ownerChecksSize'),
    subTone: r.left == null && !LOCAL_ONLY ? 'bad' : undefined,
    cft: exportPieceCft(r.t, r.w, r.l, qty[r.key]),
    fresh: r.key === fresh,
    onEdit: () => editLine(r),
    onDelete: () => {
      setChanged(true);
      setQty((q) => ({ ...q, [r.key]: 0 }));
      if (editKey === r.key) cancelEdit();
    },
  }));
  const saveButton = (
    <Pressable
      onPress={finish}
      disabled={!pieces}
      accessibilityRole="button"
      accessibilityLabel={t('save')}
      accessibilityState={{ disabled: !pieces }}
      className={cn('min-h-[48px] flex-row items-center gap-1.5 rounded-full bg-primary px-4 active:opacity-85', !pieces && 'opacity-35')}
    >
      <Icon name="check" size={18} colorClassName="accent-primary-foreground" />
      <Text className="shrink text-[16px] font-bold text-primary-foreground" numberOfLines={1}>
        {t('save')}
      </Text>
    </Pressable>
  );
  return (
    <StepScreen
      step={2}
      inlineHead
      action={saveButton}
      title={editingRec ? t('changePieces') : t('woodOut')}
      sub={woodLabel(wood) || undefined}
      onBack={back}
      scroll={false}
      footer={null}
    >
      {/* top: the load so far on one line */}
      <View className="flex-row items-baseline gap-3 rounded-2xl bg-saffron-soft px-3.5 py-2 mb-2">
        <LineFig value={int(pieces)} label={t('pcsShort')} />
        <LineFig value={num3(cft)} label="CFT" />
      </View>

      {/* middle: the lines on this load, newest first, scrolling on their own */}
      <ScrollView ref={listScroll} className="flex-1" contentContainerClassName="gap-3 pb-3" keyboardShouldPersistTaps="handled">
        {!stock.length && !LOCAL_ONLY && (
          <Notice icon="info" tone="info">
            {mill.stock ? t('noStockForWood') : t('noStockYet')}
          </Notice>
        )}
        {error && <ErrorBox message={error} />}
        <CalcTape hideTotal tapToEdit title={t('onThisLoad')} entries={entries} total={cft} empty={t('noSizesYet')} selectedKey={editKey} />
      </ScrollView>

      {/* bottom, fixed: the calculator */}
      <View className="-mx-4 border-t border-border px-3 pb-2 pt-2">
        <CalcPad
          compact
          shape="plank"
          title={editKey ? t('changeLine') : t('typeSize')}
          editing={
            editKey
              ? {
                  label: t('changeLine'),
                  onCancel: cancelEdit,
                  onDelete: async () => {
                    const k = editKey;
                    if (!(await confirm({ title: t('changeLine'), message: t('confirmDelete'), confirmText: t('delete'), cancelText: t('cancel'), destructive: true }))) return;
                    setChanged(true);
                    setQty((q) => ({ ...q, [k]: 0 }));
                    cancelEdit();
                  },
                }
              : null
          }
          fields={[
            { key: 't', label: t('thickness'), unit: 'in', value: entry.t, replaceOnType: !!kept.t, note: kept.t && entry.t ? t('keptShort') : undefined },
            { key: 'w', label: t('width'), unit: 'in', value: entry.w, replaceOnType: !!kept.w, note: kept.w && entry.w ? t('keptShort') : undefined },
            { key: 'l', label: t('lengthFt'), unit: 'ft', value: entry.l, replaceOnType: !!kept.l, note: kept.l && entry.l ? t('keptShort') : undefined },
            {
              key: 'pcs',
              label: free != null ? `${t('pieces')} / ${int(Math.max(0, free))}` : t('pieces'),
              value: entry.pcs,
              replaceOnType: !!kept.pcs,
              note: kept.pcs && entry.pcs ? t('keptShort') : undefined,
              integer: true,
            },
          ]}
          onChange={(k, v) => {
            setError(null);
            setEntry((e) => ({ ...e, [k]: v }));
            setKept((c) => ({ ...c, [k]: false }));
          }}
          active={active}
          setActive={setActive}
          result={liveCft}
          formula={
            liveCft != null ? `${entry.t} × ${entry.w} × ${entry.l} × ${entry.pcs} ÷ 144` : `${t('cftFormulaLabel')}: ${t('thickness')} × ${t('width')} × ${t('lengthFt')} × ${t('pieces')} ÷ 144`
          }
          total={cftWithEntry}
          totalLabel={t('loadTotal')}
          problem={tooMany ? t('moreThanInStock', { n: int(Math.max(0, free!)) }) : null}
          canSave={liveCft != null && !tooMany && (!(kept.t && kept.w && kept.l && kept.pcs) || active === PIECES)}
          onSave={saveLine}
          saveLabel={editKey ? t('save') : t('addLine')}
          afterSave={0}
        />
      </View>
    </StepScreen>
  );
}

/** A figure on the totals line: big number, small word. */
function LineFig({ value, label }: { value: string; label: string }) {
  return (
    <View className="shrink flex-row items-baseline gap-1">
      <Text className="shrink text-[24px] font-bold tabular-nums text-foreground font-display" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
        {value}
      </Text>
      <Text className="text-[13px] font-semibold text-saffron-strong" numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

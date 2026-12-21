/**
 * Measuring one load of wood, log by log — on the phone's own copy (lib/mill-store.ts), so it is
 * the same with or without signal: each log is saved on the phone the moment "Save log" is
 * pressed, and sync sends it on later.
 *
 *   Split screen, so the logs are always in sight while typing:
 *     header  back · Wood In, when it came and a small status label under it · (⋮ · Finish while measuring)
 *     top     compact totals bar while measuring, or dark hero card (Logs · Total CFT · Avg / log) once finished
 *     middle  the saved logs, newest first, scrolling on their own; tap Edit or Delete to correct one
 *     bottom  the calculator while measuring, or compact Delete + Share + Measure more bar once finished
 */
import { importLogCft, type TKey } from '@timbertrail/shared';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { useSheet } from '../../../components/bottom-sheet';
import { CalcPad, type CalcEntry, CalcTape } from '../../../components/calc-pad';
import { useConfirm } from '../../../components/confirm';
import { ScreenHeader } from '../../../components/header';
import { StepScreen, useLeaveFlow, whenText } from '../../../components/lorry-flow/parts';
import { SyncMark } from '../../../components/lorry-flow/sync-ui';
import { InPill, WhoDidWhat, whoLine } from '../../../components/lorry-flow/wood-state';
import { Fold } from '../../../components/fold';
import { ShareFormatSheet } from '../../../components/ShareFormatSheet';
import { useMillPeople } from '../../../lib/local-profile';
import { LOCAL_ONLY } from '../../../lib/offline-mode';
import { Text } from '../../../components/text';
import { toast } from '../../../components/toast';
import { Button, EmptyState, ErrorBox, Icon, Notice, Reason } from '../../../components/ui';
import { int, num3 } from '../../../lib/format';
import { useUnsavedGuard } from '../../../lib/hooks';
import { useT } from '../../../lib/i18n';
import {
  addLog,
  canDeleteIn,
  canReopenIn,
  deleteLog,
  deleteWoodIn,
  finishWoodIn,
  inEditable,
  inState,
  inTotals,
  type LogRec,
  measureProblem,
  reopenWoodIn,
  updateLog,
  useMill,
  woodLabel,
} from '../../../lib/mill-store';
import { shareWoodInFile, type WoodShareFormat } from '../../../lib/wood-share';

const LENGTH = 0;
const GIRTH = 1;

const parse = (v: string) => {
  const n = Number(v);
  return v && Number.isFinite(n) && n > 0 ? n : null;
};
const problemOf = (v: string): TKey | null => (v ? ((parse(v) == null ? 'errPositive' : measureProblem(Number(v))) as TKey | null) : null);

export default function MeasureLoadScreen() {
  const { ref } = useLocalSearchParams<{ ref: string }>();
  const t = useT();
  const router = useRouter();
  const confirm = useConfirm();
  const leave = useLeaveFlow();
  const shareSheet = useSheet();
  const scroll = useRef<ScrollView>(null);
  const mill = useMill();
  const rec = mill.ins.find((r) => r.ref === ref);

  const [girth, setGirth] = useState('');
  const [length, setLength] = useState('');
  /** a box still showing the newest log's value (not typed into since the last save) */
  const [kept, setKept] = useState({ length: true, girth: true });
  const [active, setActive] = useState<number | null>(null);
  const [editing, setEditing] = useState<LogRec | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);

  useEffect(() => {
    if (!fresh) return;
    const timer = setTimeout(() => setFresh(null), 1800);
    return () => clearTimeout(timer);
  }, [fresh]);

  const logs = useMemo(() => (rec?.logs ?? []).filter((l) => !l.deleted).sort((a, b) => b.no - a.no), [rec?.logs]);
  // a shared phone: who measured each log, who entered and changed the load
  const { people: phonePeople } = useMillPeople();
  const shared = LOCAL_ONLY && phonePeople.filter((p) => p.active).length > 1;

  // a log typed (or a correction made) but not saved with "=": back asks Save & go back · Leave
  // without saving · Keep editing. Saved logs are already on the phone, so nothing else can be lost.
  const shownLength = kept.length ? (logs[0] ? String(logs[0].lengthFt) : '') : length;
  const shownGirth = kept.girth ? (logs[0] ? String(logs[0].girthIn) : '') : girth;
  const entryValid = parse(shownLength) != null && parse(shownGirth) != null && !problemOf(shownLength) && !problemOf(shownGirth);
  const entryChanged = editing ? shownGirth !== String(editing.girthIn) || shownLength !== String(editing.lengthFt) : !kept.length || !kept.girth;
  const release = useUnsavedGuard(!!rec && inEditable(rec) && entryValid && entryChanged, () => save(), t('logNotSaved'));

  if (!rec)
    return (
      <View className="flex-1 bg-background">
        <ScreenHeader compact back title={t('woodIn')} />
        <View className="p-4">
          <EmptyState mod="logs" icon="ruler" title={t('notOnPhone')} />
        </View>
      </View>
    );

  const editable = inEditable(rec);
  const totals = inTotals(rec);
  const avgCft = totals.logs > 0 ? totals.cft / totals.logs : 0;
  const lastLength = logs[0] ? String(logs[0].lengthFt) : '';
  const lastGirth = logs[0] ? String(logs[0].girthIn) : '';
  const lengthShown = kept.length ? lastLength : length;
  const girthShown = kept.girth ? lastGirth : girth;
  const g = parse(girthShown);
  const l = parse(lengthShown);
  const girthProblem = problemOf(girthShown);
  const lengthProblem = problemOf(lengthShown);
  const valid = editable && g != null && l != null && !girthProblem && !lengthProblem;
  // both values only kept from the last log: "=" saves from the last box, so one press can't repeat a log
  const canSave = valid && (!kept.length || !kept.girth || (active ?? LENGTH) === GIRTH);
  const liveCft = valid ? importLogCft(g!, l!) : null;
  const nextNo = (logs[0]?.no ?? 0) + 1;
  const currentNo = editing ? editing.no : nextNo;
  const totalAfter = liveCft != null ? totals.cft - (editing?.cft ?? 0) + liveCft : totals.cft;

  function onChange(key: string, v: string) {
    setError(null);
    setKept((k) => ({ ...k, [key]: false }));
    if (key === 'girth') setGirth(v);
    else setLength(v);
  }

  function resetEntry() {
    setGirth('');
    setLength('');
    setKept({ length: true, girth: true });
    setActive(null);
    setEditing(null);
  }

  function save(): boolean {
    if (!rec || g == null || l == null) return false;
    try {
      if (editing) {
        updateLog(rec.ref, editing.ref, g, l);
        toast(t('logUpdatedToast', { n: editing.no }));
      } else {
        const made = addLog(rec.ref, g, l);
        setFresh(made.ref);
        scroll.current?.scrollTo({ y: 0, animated: true });
      }
      resetEntry();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  }

  function startEdit(log: LogRec) {
    setEditing(log);
    setGirth(String(log.girthIn));
    setLength(String(log.lengthFt));
    setKept({ length: false, girth: false });
    setActive(LENGTH);
    setError(null);
    scroll.current?.scrollTo({ y: 0, animated: true });
  }

  async function remove(log: LogRec) {
    if (!rec) return;
    const ok = await confirm({ title: t('logN', { n: log.no }), message: t('confirmDelete'), confirmText: t('delete'), cancelText: t('cancel'), destructive: true });
    if (!ok) return;
    try {
      deleteLog(rec.ref, log.ref);
      toast(t('logDeletedToast', { n: log.no }));
      if (editing?.ref === log.ref) resetEntry();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function removeEntry() {
    if (!rec) return;
    const ok = await confirm({
      title: woodLabel(rec.woodType) || t('woodIn'),
      message: t('confirmDelete'),
      confirmText: t('delete'),
      cancelText: t('cancel'),
      destructive: true,
    });
    if (!ok) return;
    try {
      release();
      deleteWoodIn(rec.ref);
      toast(t('delete'), 'success');
      leave();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function finish() {
    if (!rec) return;
    const ok = await confirm({
      title: t('finishMeasuringQ'),
      message: t('finishMeasuringMsg', { logs: int(totals.logs), cft: num3(totals.cft) }),
      confirmText: t('finishMeasuring'),
      cancelText: t('cancel'),
    });
    if (!ok) return;
    try {
      finishWoodIn(rec.ref);
      toast(t('batchFinished'), 'success', [woodLabel(rec.woodType), t('logsAndCft', { logs: int(totals.logs), cft: num3(totals.cft) })].filter(Boolean).join(' · '));
      release();
      router.dismissTo('/');
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function doShare(format: WoodShareFormat) {
    if (!rec || sharing) return;
    setSharing(true);
    if (format === 'pdf') toast(t('generatingPdf'));
    try {
      await shareWoodInFile(rec, format);
    } catch (e) {
      toast((e as Error).message || t('somethingWrong'), 'error');
    } finally {
      setSharing(false);
    }
  }

  const entries: CalcEntry[] = logs.map((x) => ({
    key: x.ref,
    no: x.no,
    label: `${x.lengthFt} ft × ${x.girthIn} in`,
    sub: shared && x.by ? x.by : undefined,
    cft: x.cft,
    fresh: x.ref === fresh,
    onEdit: editable ? () => startEdit(x) : undefined,
    onDelete: editable ? () => void remove(x) : undefined,
  }));
  const problem = lengthProblem ? t(lengthProblem) : girthProblem ? t(girthProblem) : null;
  const formula = g != null && l != null ? `${lengthShown} × ${girthShown} × ${girthShown} ÷ 2304` : `${t('cftFormulaLabel')}: ${t('lengthFt')} × ${t('girth')} × ${t('girth')} ÷ 2304`;
  const state = inState(rec);

  const canFinish = editable && totals.logs > 0 && !editing;
  const canShare = rec.logsHere && totals.logs > 0;
  const canReopen = !editable && canReopenIn(rec);
  const canDelete = canDeleteIn(rec);

  // Compact header: one small ⋮ overflow button (opens Share / Print / Delete sheet) beside a slimmer Finish pill.
  const moreButton =
    editable && (canShare || canDelete) ? (
      <Pressable
        onPress={shareSheet.open}
        disabled={sharing}
        hitSlop={6}
        accessibilityRole="button"
        accessibilityLabel={t('more')}
        className="h-10 w-10 items-center justify-center rounded-full active:bg-secondary"
      >
        <Icon name={sharing ? 'loader' : 'more-vertical'} size={20} colorClassName="accent-foreground" />
      </Pressable>
    ) : null;

  const finishButton = canFinish ? (
    <Pressable
      onPress={() => void finish()}
      accessibilityRole="button"
      accessibilityLabel={t('finishMeasuring')}
      className="min-h-[40px] flex-row items-center gap-1.5 rounded-full border-2 border-success bg-success-soft px-3.5 active:opacity-85"
    >
      <Icon name="check-circle" size={16} colorClassName="accent-success" />
      <Text className="shrink text-[15px] font-bold text-success" numberOfLines={1}>
        {t('finishShort')}
      </Text>
    </Pressable>
  ) : null;

  const headerAction =
    finishButton || moreButton ? (
      <View className="flex-row items-center gap-1">
        {finishButton}
        {moreButton}
      </View>
    ) : null;

  // Once finished (read-only view), compact bottom bar: subtle trash icon + Share + Measure more.
  const footer =
    !editable && (canDelete || canShare || canReopen) ? (
      <View className="flex-row items-center gap-2.5">
        {canDelete && (
          <Pressable
            onPress={() => void removeEntry()}
            disabled={sharing}
            accessibilityRole="button"
            accessibilityLabel={t('delete')}
            className="h-11 w-11 items-center justify-center rounded-xl bg-destructive-soft active:opacity-80"
          >
            <Icon name="trash-2" size={18} colorClassName="accent-destructive" />
          </Pressable>
        )}
        {canShare && (
          <Button
            size="md"
            kind={canReopen ? 'secondary' : 'primary'}
            icon="share-2"
            title={t('share')}
            busy={sharing}
            disabled={sharing}
            onPress={shareSheet.open}
            className="flex-1"
          />
        )}
        {canReopen && (
          <Button
            size="md"
            icon="edit-3"
            title={t('measureMore')}
            disabled={sharing}
            onPress={() => {
              try {
                reopenWoodIn(rec.ref);
              } catch (e) {
                setError((e as Error).message);
              }
            }}
            className="flex-1"
          />
        )}
      </View>
    ) : null;

  const shareOptions = canShare
    ? [
        { label: t('sharePdf'), subtitle: 'PDF', icon: 'file-text' as const, onPress: () => void doShare('pdf') },
        { label: t('shareCsv'), subtitle: '.csv', icon: 'file-spreadsheet' as const, onPress: () => void doShare('csv') },
        { label: t('print'), icon: 'printer' as const, onPress: () => void doShare('print') },
      ]
    : [];

  return (
    <StepScreen
      step={1}
      inlineHead
      action={headerAction}
      status={
        <>
          <InPill rec={rec} />
          <SyncMark rec={rec} />
        </>
      }
      title={woodLabel(rec.woodType) || t('woodIn')}
      sub={[t('arrivedAt', { when: whenText(rec.arrivalAt, t) }), shared ? whoLine(rec, t) : ''].filter(Boolean).join(' · ')}
      onBack={leave}
      scroll={false}
      footer={footer}
      footerPanel={!!footer}
    >
      {/* top: compact totals bar while measuring, unified dark hero card once finished */}
      {editable ? (
        <View className="mb-2 flex-row items-baseline gap-3 rounded-2xl bg-saffron-soft px-3.5 py-2">
          <Fig value={int(totals.logs)} label={t('logsSaved')} />
          <Fig value={num3(totals.cft)} label="CFT" />
        </View>
      ) : (
        <View className="mb-3 flex-row gap-3 rounded-3xl bg-hero px-4 py-3.5">
          <HeroFig label={t('logsSaved')} value={int(totals.logs)} />
          <HeroFig label={t('totalCft')} value={num3(totals.cft)} />
          <HeroFig label={t('avgPerLog')} value={num3(avgCft)} />
        </View>
      )}

      {/* middle: the saved logs, scrolling on their own */}
      <ScrollView ref={scroll} className="flex-1" contentContainerClassName="gap-3 pb-3" keyboardShouldPersistTaps="handled">
        {state === 'sentBack' && !!rec.rejectionReason && <Reason>{rec.rejectionReason}</Reason>}
        {!editable && (
          <Notice tone="good" icon="check-circle">
            {t('batchIsDone')}
          </Notice>
        )}
        {error && <ErrorBox message={error} />}
        {!rec.logsHere ? (
          <Notice icon="info" tone="info">
            {t('logsOnServer')}
          </Notice>
        ) : (
          <CalcTape hideTotal tapToEdit title={t('measurementHistory')} entries={entries} total={totals.cft} empty={t('noLogsYet')} selectedKey={editing?.ref ?? null} />
        )}
        {(shared || !!rec.changes?.length) && (
          <Fold title={t('whoDidWhat')}>
            <WhoDidWhat rec={rec} />
          </Fold>
        )}
      </ScrollView>

      {/* bottom: the calculator, always in place */}
      {editable && (
        <View className="-mx-4 border-t border-border px-3 pb-2 pt-2">
          <CalcPad
            compact
            shape="log"
            title={t('logN', { n: currentNo })}
            editing={editing ? { label: `${t('edit')} · ${t('logN', { n: currentNo })}`, onCancel: resetEntry, onDelete: () => void remove(editing) } : null}
            fields={[
              { key: 'length', label: t('lengthFeet'), unit: 'ft', value: lengthShown, note: kept.length && lengthShown ? t('keptShort') : undefined, replaceOnType: kept.length },
              { key: 'girth', label: t('girthInches'), unit: 'in', value: girthShown, note: kept.girth && girthShown ? t('keptShort') : undefined, replaceOnType: kept.girth },
            ]}
            onChange={onChange}
            active={active ?? LENGTH}
            setActive={setActive}
            result={liveCft}
            formula={formula}
            total={totalAfter}
            totalLabel={t('totalAfterLog')}
            problem={problem}
            canSave={canSave}
            onSave={save}
            saveLabel={editing ? t('save') : t('saveLogN', { n: currentNo })}
            afterSave={LENGTH}
          />
        </View>
      )}

      <ShareFormatSheet
        ref={shareSheet.ref}
        title={editable ? woodLabel(rec.woodType) || t('woodIn') : t('share')}
        subtitle={[woodLabel(rec.woodType) || (editable ? undefined : t('woodIn')), t('logsAndCft', { logs: int(totals.logs), cft: num3(totals.cft) })].filter(Boolean).join(' · ')}
        onClose={shareSheet.close}
        options={shareOptions}
        dangerAction={editable && canDelete ? { label: t('delete'), onPress: () => void removeEntry() } : undefined}
      />
    </StepScreen>
  );
}

/** A figure on the compact totals line while measuring. */
function Fig({ value, label }: { value: string; label: string }) {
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

/** A figure on the dark hero summary card once finished (matches Wood Out). */
function HeroFig({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-1">
      <Text className="text-[12px] font-medium text-hero-muted" numberOfLines={1}>
        {label}
      </Text>
      <Text className="text-[22px] font-bold leading-[28px] tabular-nums text-hero-foreground font-display" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.65}>
        {value}
      </Text>
    </View>
  );
}

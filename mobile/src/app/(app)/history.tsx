/**
 * History: every Wood In and Wood Out on this phone (lib/mill-store.ts), so it works without
 * signal — newest first, under Today / Yesterday / date headings.
 *
 *   All · Wood In · Wood Out      which records
 *   search                        wood type or record code (only with a server: phone records have neither)
 *   status chips                  All · Waiting to sync · Needs a look (sent back, owner to check) · Done
 *   people chips                  a shared phone: Everyone · each person (what they entered or changed)
 *
 * In the calculator screens' compact style: back · History on one line; the CFT in and out of what
 * is listed on one line; then a card per day (Today / Yesterday / date) with compact rows divided
 * by lines, like the list of logs. A row: Wood In / Wood Out and the time, logs or pieces, where it
 * stands (and whether it is synced), the CFT on the right. A row opens the load or the load out.
 * Text shrinks to fit rather than being cut off.
 */
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { FlatList, Pressable, ScrollView, View } from 'react-native';
import { StepScreen, useLeaveFlow, whenText } from '../../components/lorry-flow/parts';
import { SyncMark } from '../../components/lorry-flow/sync-ui';
import { InPill, OutPill } from '../../components/lorry-flow/wood-state';
import { Text } from '../../components/text';
import { Chip, cn, EmptyState, Icon, SearchBar, Segmented } from '../../components/ui';
import { dateOnly, int, isoDay, num3, timeOnly, todayIso } from '../../lib/format';
import { useT } from '../../lib/i18n';
import { inState, inTotals, outState, outTotals, useMill, woodLabel, type WoodInRec, type WoodOutRec } from '../../lib/mill-store';
import { useMillPeople } from '../../lib/local-profile';
import { LOCAL_ONLY } from '../../lib/offline-mode';

type Kind = 'all' | 'in' | 'out';
type Filter = 'all' | 'sync' | 'look' | 'done';
type Row = { rec: WoodInRec | WoodOutRec; at: string };
type Day = { key: string; heading: string; rows: Row[] };

/** entered it, changed it, or (Wood In) measured a log of it */
const touchedBy = (r: WoodInRec | WoodOutRec, name: string) =>
  r.createdByName === name || !!r.changes?.some((c) => c.by === name) || (r.kind === 'in' && r.logs.some((l) => l.by === name));

const needsLook = (r: WoodInRec | WoodOutRec) => (r.kind === 'in' ? inState(r) === 'sentBack' : outState(r) === 'check' || outState(r) === 'sentBack');
const isDone = (r: WoodInRec | WoodOutRec) => (r.kind === 'in' ? inState(r) === 'done' : r.status === 'APPROVED' || (LOCAL_ONLY && !needsLook(r)));

export default function HistoryScreen() {
  const t = useT();
  const leave = useLeaveFlow();
  const mill = useMill();
  const [kind, setKind] = useState<Kind>('all');
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');
  /** a shared phone: only what this person entered or changed ('' = everyone) */
  const [person, setPerson] = useState('');
  const { people: phonePeople } = useMillPeople();
  const names = useMemo(() => phonePeople.filter((p) => p.active).map((p) => p.name), [phonePeople]);
  const shared = LOCAL_ONLY && names.length > 1;

  const { days, cftIn, cftOut, shown } = useMemo(() => {
    const key = q.replace(/\s+/g, '').toLowerCase();
    const all: Row[] = [
      ...(kind === 'out' ? [] : mill.ins.map((rec) => ({ rec, at: rec.arrivalAt }))),
      ...(kind === 'in' ? [] : mill.outs.map((rec) => ({ rec, at: rec.finishedAt }))),
    ]
      .filter(({ rec }) => !key || `${rec.woodType}${rec.code ?? ''}`.replace(/\s+/g, '').toLowerCase().includes(key))
      .filter(({ rec }) => (filter === 'all' ? true : filter === 'sync' ? rec.dirty : filter === 'look' ? needsLook(rec) : isDone(rec)))
      .filter(({ rec }) => !person || touchedBy(rec, person))
      .sort((a, b) => b.at.localeCompare(a.at));
    const out: Day[] = [];
    const today = todayIso();
    const yesterday = isoDay(new Date(Date.now() - 86_400_000));
    let cin = 0;
    let cout = 0;
    for (const x of all) {
      const d = isoDay(new Date(x.at));
      if (out[out.length - 1]?.key !== d) out.push({ key: d, heading: d === today ? t('today') : d === yesterday ? t('yesterday') : dateOnly(d), rows: [] });
      out[out.length - 1].rows.push(x);
      if (x.rec.kind === 'in') cin += inTotals(x.rec).cft;
      else cout += outTotals(x.rec).cft;
    }
    return { days: out, cftIn: cin, cftOut: cout, shown: all.length };
  }, [mill, kind, filter, q, person, t]);

  const waiting = mill.ins.filter((r) => r.dirty).length + mill.outs.filter((r) => r.dirty).length;
  const look = [...mill.ins, ...mill.outs].filter(needsLook).length;

  return (
    <StepScreen
      step={1}
      inlineHead
      title={t('history')}
      // how many are listed, and how many need a look: small labels under the title
      status={
        <>
          <Text className="text-[14px] tabular-nums text-muted-foreground">{t('nRecords', { n: shown })}</Text>
          {look > 0 && (
            <View className="shrink flex-row items-center gap-1 self-start rounded-full bg-warning-soft px-2 py-0.5">
              <Icon name="alert-circle" size={12} colorClassName="accent-warning" />
              <Text className="shrink text-[12px] font-semibold text-warning" numberOfLines={1}>
                {t('needsALook')} · {look}
              </Text>
            </View>
          )}
        </>
      }
      onBack={leave}
      scroll={false}
      footer={null}
    >
      {/* the CFT in and out of what is listed, on one line */}
      <View className="mb-2 flex-row items-baseline gap-4 rounded-2xl bg-saffron-soft px-3.5 py-2">
        {kind !== 'out' && <Fig value={num3(cftIn)} label={`CFT ${t('inShort')}`} />}
        {kind !== 'in' && <Fig value={num3(cftOut)} label={`CFT ${t('outShort')}`} />}
      </View>

      <FlatList
        className="-mx-4"
        data={days}
        keyExtractor={(d) => d.key}
        contentContainerClassName="gap-3 px-4 pb-6"
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          <View className="gap-2 pb-1">
            <Segmented
              value={kind}
              onChange={setKind}
              options={[
                { value: 'all', label: t('all') },
                { value: 'in', label: t('woodIn') },
                { value: 'out', label: t('woodOut') },
              ]}
            />
            {!LOCAL_ONLY && <SearchBar value={q} onChange={setQ} placeholder={t('searchWood')} />}
            {shared && (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-2">
                <Chip text={t('everyone')} on={!person} onPress={() => setPerson('')} />
                {names.map((n) => (
                  <Chip key={n} text={n} on={person === n} onPress={() => setPerson(person === n ? '' : n)} />
                ))}
              </ScrollView>
            )}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-2">
              <Chip text={t('all')} on={filter === 'all'} onPress={() => setFilter('all')} />
              {!LOCAL_ONLY && <Chip text={t('waitingToSync')} on={filter === 'sync'} count={waiting || undefined} onPress={() => setFilter('sync')} />}
              <Chip text={t('needsALook')} on={filter === 'look'} count={look || undefined} alert={look > 0} onPress={() => setFilter('look')} />
              <Chip text={t('stateDone')} on={filter === 'done'} onPress={() => setFilter('done')} />
            </ScrollView>
          </View>
        }
        ListEmptyComponent={<EmptyState mod="neutral" icon="list" title={q || person || filter !== 'all' ? t('nothingMatches') : t('nothingYet')} />}
        renderItem={({ item }) => <DayCard day={item} shared={shared} />}
      />
    </StepScreen>
  );
}

/** One day: a card like the list of logs — the day and how many, then compact rows divided by lines. */
function DayCard({ day, shared }: { day: Day; shared: boolean }) {
  return (
    <View className="overflow-hidden rounded-3xl bg-card shadow-sm shadow-black/5">
      <View className="flex-row items-center justify-between gap-2 border-b border-border px-4 py-2.5">
        <Text className="shrink text-[17px] font-bold text-foreground" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
          {day.heading}
        </Text>
        <View className="min-w-7 items-center rounded-full bg-secondary px-2">
          <Text className="text-xs font-bold leading-6 tabular-nums text-foreground">{day.rows.length}</Text>
        </View>
      </View>
      {day.rows.map((x, i) => (
        <HistoryRow key={`${x.rec.kind}:${x.rec.ref}`} rec={x.rec} at={x.at} last={i === day.rows.length - 1} shared={shared} />
      ))}
    </View>
  );
}

function HistoryRow({ rec, at, last, shared }: { rec: WoodInRec | WoodOutRec; at: string; last: boolean; shared: boolean }) {
  const t = useT();
  const router = useRouter();
  const isIn = rec.kind === 'in';
  const x = isIn ? inTotals(rec) : outTotals(rec as WoodOutRec);
  const count = isIn ? `${int((x as { logs: number }).logs)} ${t('logsShort')}` : `${int((x as { pieces: number }).pieces)} ${t('pcsShort')}`;
  const name = woodLabel(rec.woodType) || (isIn ? t('woodIn') : t('woodOut'));
  return (
    <Pressable
      onPress={() => router.push(isIn ? `/measure/${rec.ref}` : `/wood-out/${rec.ref}`)}
      accessibilityRole="button"
      accessibilityLabel={`${name}, ${whenText(at, t)}, ${count}, ${num3(x.cft)} CFT`}
      className={cn('min-h-[44px] flex-row items-center gap-2.5 py-1 pl-3 pr-1.5 active:bg-secondary', !last && 'border-b border-border')}
    >
      {/* in: green arrow down into the mill · out: blue arrow up and away */}
      <View className={cn('h-8 w-8 items-center justify-center rounded-lg', isIn ? 'bg-success-soft' : 'bg-info-soft')}>
        <Icon name={isIn ? 'arrow-down-left' : 'arrow-up-right'} size={16} colorClassName={isIn ? 'accent-success' : 'accent-info'} />
      </View>
      <View className="min-w-0 flex-1">
        <View className="flex-row items-baseline gap-2">
          <Text className="shrink text-[16px] font-semibold text-foreground" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
            {name}
          </Text>
          <Text className="shrink-0 text-[13px] tabular-nums text-muted-foreground">{timeOnly(at)}</Text>
        </View>
        <View className="flex-row flex-wrap items-center gap-x-2 gap-y-0.5">
          <Text className="text-[14px] font-medium tabular-nums text-foreground">{count}</Text>
          {/* who entered it (a shared phone): quiet */}
          {shared && !!rec.createdByName && (
            <Text className="shrink text-[13px] text-muted-foreground" numberOfLines={1}>
              {t('byName', { name: rec.createdByName })}
            </Text>
          )}
          {isIn ? <InPill rec={rec as WoodInRec} /> : <OutPill rec={rec as WoodOutRec} />}
          <SyncMark rec={rec} />
        </View>
      </View>
      <Text className="shrink-0 text-[16px] font-bold tabular-nums text-foreground" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
        {num3(x.cft)}
      </Text>
      <Icon name="chevron-right" size={16} colorClassName="accent-muted-foreground" />
    </Pressable>
  );
}

/** A figure on the totals line: big number, small word. */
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

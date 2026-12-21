/**
 * Where a record stands, as a small coloured label with an icon and one or two words. It is
 * secondary: kept small so the record's own content (time, logs, pieces, CFT) leads.
 *
 *   Wood In    Waiting (nothing measured) · Measuring · Done · Sent back (the owner wants changes)
 *   Wood Out   Saved (on this phone, no server) · Waiting to sync · Owner to check (stock conflict) ·
 *              With owner · Approved · Sent back
 *
 * Approval words only ever come from the server's answer (lib/sync.ts): a load out made without
 * signal says "Waiting to sync", never "With owner".
 */
import { View } from 'react-native';
import { useT } from '../../lib/i18n';
import { type Change, inState, type InState, outState, type OutState, type WoodInRec, type WoodOutRec } from '../../lib/mill-store';
import { whenText } from './parts';
import { LOCAL_ONLY } from '../../lib/offline-mode';
import { Text } from '../text';
import { cn, Icon, type IconName } from '../ui';

type Tone = 'wait' | 'work' | 'good' | 'bad' | 'plain';
const TONE: Record<Tone, { box: string; text: string; fg: string }> = {
  wait: { box: 'bg-warning-soft', text: 'text-warning', fg: 'accent-warning' },
  work: { box: 'bg-info-soft', text: 'text-info', fg: 'accent-info' },
  good: { box: 'bg-success-soft', text: 'text-success', fg: 'accent-success' },
  bad: { box: 'bg-destructive/10', text: 'text-destructive', fg: 'accent-destructive' },
  plain: { box: 'bg-secondary', text: 'text-foreground', fg: 'accent-foreground' },
};

function Pill({ tone, icon, label }: { tone: Tone; icon: IconName; label: string }) {
  const c = TONE[tone];
  return (
    <View className={cn('shrink flex-row items-center gap-1 self-start rounded-full px-2 py-0.5', c.box)}>
      <Icon name={icon} size={12} colorClassName={c.fg} />
      <Text className={cn('shrink text-[12px] font-semibold', c.text)} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

export function InPill({ rec }: { rec: WoodInRec }) {
  const t = useT();
  const s: InState = inState(rec);
  const look: Record<InState, [Tone, IconName, string]> = {
    waiting: ['wait', 'clock', t('stateWaiting')],
    measuring: ['work', 'ruler', t('stateMeasuring')],
    done: ['good', 'check-circle', t('stateDone')],
    sentBack: ['bad', 'corner-down-right', t('sentBack')],
  };
  const [tone, icon, label] = look[s];
  return <Pill tone={tone} icon={icon} label={label} />;
}

export function OutPill({ rec }: { rec: WoodOutRec }) {
  const t = useT();
  const s: OutState | 'saved' = LOCAL_ONLY ? 'saved' : outState(rec);
  const look: Record<OutState | 'saved', [Tone, IconName, string]> = {
    saved: ['good', 'check-circle', t('stateSaved')],
    toSync: ['work', 'smartphone', t('waitingToSync')],
    check: ['bad', 'alert-circle', t('ownerToCheck')],
    draft: ['plain', 'edit-3', t('draft')],
    withOwner: ['wait', 'clock', t('withOwner')],
    approved: ['good', 'check-circle', t('approved')],
    sentBack: ['bad', 'corner-down-right', t('sentBack')],
  };
  const [tone, icon, label] = look[s];
  return <Pill tone={tone} icon={icon} label={label} />;
}

/**
 * Who did what on a record (a shared phone): who entered it, then each change, newest last —
 * "Selvi · Changed log 3 · Today 4:15 PM". Kept quiet: a record's own content comes first.
 */
export function WhoDidWhat({ rec }: { rec: WoodInRec | WoodOutRec }) {
  const t = useT();
  const entered = rec.kind === 'in' ? rec.arrivalAt : rec.createdAt;
  const label = (c: Change) =>
    c.what === 'logChanged'
      ? t('changedLogN', { n: c.n ?? '' })
      : c.what === 'logDeleted'
        ? t('deletedLogN', { n: c.n ?? '' })
        : c.what === 'finished'
          ? t('finishedMeasuring')
          : c.what === 'reopened'
            ? t('measuredMore')
            : t('changedPieces');
  const rows: { by: string; what: string; at: string }[] = [
    { by: rec.createdByName, what: rec.kind === 'in' ? t('enteredWoodIn') : t('enteredWoodOut'), at: entered },
    ...(rec.changes ?? []).map((c) => ({ by: c.by, what: label(c), at: c.at })),
  ];
  return (
    <View className="gap-1.5">
      {rows.map((x, i) => (
        <View key={i} className="flex-row items-baseline gap-2">
          <Text className="shrink-0 text-[14px] font-semibold text-foreground" numberOfLines={1}>
            {x.by || '—'}
          </Text>
          <Text className="min-w-0 flex-1 text-[14px] text-muted-foreground" numberOfLines={1}>
            {x.what}
          </Text>
          <Text className="shrink-0 text-[13px] tabular-nums text-muted-foreground">{whenText(x.at, t)}</Text>
        </View>
      ))}
    </View>
  );
}

/** "by Murugan · changed by Selvi": who entered it, and who changed it last (if someone else did). */
export function whoLine(rec: WoodInRec | WoodOutRec, t: ReturnType<typeof useT>): string {
  const last = rec.changes?.[rec.changes.length - 1];
  const parts = [rec.createdByName ? t('byName', { name: rec.createdByName }) : ''];
  if (last && last.by && last.by !== rec.createdByName) parts.push(t('changedByName', { name: last.by }));
  return parts.filter(Boolean).join(' · ');
}

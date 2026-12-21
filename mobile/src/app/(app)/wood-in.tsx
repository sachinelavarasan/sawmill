/**
 * Wood In: wood came in — tap Start — measure its logs. Nothing to choose: no wood type, no
 * lorry, driver or owner details.
 *
 *   - "Still measuring" at the top: loads started earlier whose measuring isn't finished (or that the
 *     owner sent back), each with a big Continue — the way back to a load left half-measured.
 *   - The arrival date and time are the phone's clock at the moment of starting: "Arrived now ·
 *     Change" sits right over the Start button, as part of starting the new load.
 *   - Start writes a new load to the phone (lib/mill-store.ts; its wood is the plain DEFAULT_WOOD),
 *     says "Wood In saved", and opens the log calculator (app/(app)/measure/[ref].tsx). "Finish
 *     measuring" there ends the job and returns to Home. No signal is needed.
 *
 * (The older step-by-step Lorry In, app/(app)/lorry-in.tsx, stays in the app, unlinked.)
 */
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { BigButton, GroupLabel, StepScreen, TimeChip, useLeaveFlow, whenText } from '../../components/lorry-flow/parts';
import { InPill } from '../../components/lorry-flow/wood-state';
import { Text } from '../../components/text';
import { toast } from '../../components/toast';
import { cn, EmptyState, ErrorBox, Icon } from '../../components/ui';
import { int, num3 } from '../../lib/format';
import { useT } from '../../lib/i18n';
import { addWoodIn, inState, inTotals, useMill, woodLabel, type WoodInRec } from '../../lib/mill-store';

export default function WoodInScreen() {
  const t = useT();
  const router = useRouter();
  const leave = useLeaveFlow();
  const mill = useMill();
  /** null = now (the moment of starting) */
  const [arrivalAt, setArrivalAt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // oldest first: the load that has waited longest
  const open = useMemo(() => mill.ins.filter((r) => inState(r) !== 'done').sort((a, b) => a.arrivalAt.localeCompare(b.arrivalAt)), [mill.ins]);

  const start = () => {
    try {
      const rec = addWoodIn(undefined, arrivalAt ?? new Date().toISOString());
      toast(t('woodInSaved'), 'success', whenText(rec.arrivalAt, t));
      // straight on to its logs
      router.replace(`/measure/${rec.ref}`);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <StepScreen
      step={1}
      inlineHead
      status={
        open.length ? (
          // loads still being measured: a small label under the title
          <View className="shrink flex-row items-center gap-1 self-start rounded-full bg-saffron-soft px-2 py-0.5" accessibilityRole="text">
            <Icon name="ruler" size={12} colorClassName="accent-saffron-strong" />
            <Text className="shrink text-[12px] font-semibold tabular-nums text-saffron-strong" numberOfLines={1}>
              {t('stillMeasuringN', { n: open.length })}
            </Text>
          </View>
        ) : null
      }
      title={t('woodIn')}
      sub={t('woodInStartSub')}
      onBack={leave}
      footer={
        // the new load: when it came (now, or Change), right over its Start button
        <View className="gap-2.5">
          <TimeChip
            centered
            label={arrivalAt ? t('arrivedAt', { when: whenText(arrivalAt, t) }) : t('arrivedNow')}
            value={arrivalAt}
            onChange={setArrivalAt}
            title={t('arrivalDateTime')}
          />
          <BigButton title={t('startMeasuring')} icon="ruler" onPress={start} />
        </View>
      }
    >
      {!!open.length && (
        <View className="pb-2">
          <GroupLabel>{t('stillMeasuring')}</GroupLabel>
          {/* one card, compact rows divided by lines (like the list of logs) */}
          <View className="overflow-hidden rounded-3xl bg-card shadow-sm shadow-black/5">
            {open.map((r, i) => (
              <OpenRow key={r.ref} rec={r} last={i === open.length - 1} onPress={() => router.push(`/measure/${r.ref}`)} />
            ))}
          </View>
        </View>
      )}
      {!open.length && <EmptyState mod="in" icon="truck" title={t('nothingMeasuring')} />}
      {error && (
        <View className="mt-3">
          <ErrorBox message={error} />
        </View>
      )}
    </StepScreen>
  );
}

/** A load not finished: when it came and where it stands, the logs and CFT so far, and Continue. A compact row. */
function OpenRow({ rec, last, onPress }: { rec: WoodInRec; last: boolean; onPress: () => void }) {
  const t = useT();
  const { logs, cft } = inTotals(rec);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${t('continueMeasuring')}: ${whenText(rec.arrivalAt, t)}, ${t('logsAndCft', { logs: int(logs), cft: num3(cft) })}`}
      className={cn('min-h-[44px] flex-row items-center gap-2.5 py-1 pl-4 pr-1.5 active:bg-secondary', !last && 'border-b border-border')}
    >
      <View className="min-w-0 flex-1">
        {/* the time, and where it stands beside it */}
        <View className="flex-row items-center gap-2">
          <Text className="shrink text-[16px] font-semibold text-foreground" numberOfLines={1}>
            {[woodLabel(rec.woodType), whenText(rec.arrivalAt, t)].filter(Boolean).join(' · ')}
          </Text>
          <InPill rec={rec} />
        </View>
        <Text className="text-[14px] font-medium tabular-nums text-foreground" numberOfLines={1}>
          {t('logsAndCft', { logs: int(logs), cft: num3(cft) })}
        </Text>
      </View>
      <View className="flex-row items-center gap-1 rounded-full bg-primary px-3 py-1.5">
        <Text className="shrink text-[14px] font-semibold text-primary-foreground" numberOfLines={1}>
          {t('continue')}
        </Text>
        <Icon name="arrow-right" size={15} colorClassName="accent-primary-foreground" />
      </View>
    </Pressable>
  );
}

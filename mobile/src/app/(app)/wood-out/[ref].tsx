/**
 * One load of wood out, from the phone's own copy (lib/mill-store.ts):
 *
 *   where it stands   Saved · Waiting to sync · Owner to check (the server's stock can't cover it)
 *                     · With owner · Approved · Sent back (with the owner's reason)
 *   the total         pieces and CFT, large
 *   the sizes         each size and its pieces (all loads together — where they came from is in
 *                     More details, for whoever needs it)
 *   Change (top right) while it is still the phone's to change (on the phone only, a draft, or sent back)
 *
 * Approval and send-back come from the server only (lib/sync.ts).
 */
import { exportPieceCft, totalCft } from '@timbertrail/shared';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo } from 'react';
import { Pressable, View } from 'react-native';
import { Fold } from '../../../components/fold';
import { StepScreen, useLeaveFlow, whenText } from '../../../components/lorry-flow/parts';
import { n } from '../../../components/lorry-flow/pieces';
import { SyncMark } from '../../../components/lorry-flow/sync-ui';
import { OutPill, WhoDidWhat, whoLine } from '../../../components/lorry-flow/wood-state';
import { Text } from '../../../components/text';
import { cn, EmptyState, Icon, KV, Notice, Reason } from '../../../components/ui';
import { dateOnly, int, num3 } from '../../../lib/format';
import { useT } from '../../../lib/i18n';
import { outEditable, outTotals, sizeKeyOf, useMill, woodLabel } from '../../../lib/mill-store';
import { LOCAL_ONLY } from '../../../lib/offline-mode';

export default function WoodOutRecordScreen() {
  const { ref } = useLocalSearchParams<{ ref: string }>();
  const t = useT();
  const router = useRouter();
  const leave = useLeaveFlow();
  const mill = useMill();
  const rec = mill.outs.find((o) => o.ref === ref);

  // all loads together, by size
  const sizes = useMemo(() => {
    const m = new Map<string, { t: number; w: number; l: number; pieces: number; custom: boolean }>();
    for (const x of rec?.lines ?? []) {
      const k = sizeKeyOf(x.t, x.w, x.l);
      const s = m.get(k) ?? { t: x.t, w: x.w, l: x.l, pieces: 0, custom: false };
      s.pieces += x.pieces;
      s.custom ||= !!x.custom;
      m.set(k, s);
    }
    return [...m.values()];
  }, [rec?.lines]);

  if (!rec)
    return (
      <StepScreen step={1} inlineHead title={t('woodOut')} onBack={leave} footer={null}>
        <EmptyState mod="out" icon="truck-out" title={t('notOnPhone')} />
      </StepScreen>
    );

  const { pieces, cft } = outTotals(rec);
  const canChange = outEditable(rec);
  const loads = [...new Set(rec.lines.map((x) => x.loadCode).filter(Boolean))];

  const changeButton =
    canChange && rec.linesHere ? (
      <Pressable
        onPress={() => router.push({ pathname: '/wood-out', params: { ref: rec.ref } })}
        accessibilityRole="button"
        accessibilityLabel={t('changePieces')}
        className="min-h-[48px] flex-row items-center gap-1.5 rounded-full bg-primary px-4 active:opacity-85"
      >
        <Icon name="edit-3" size={17} colorClassName="accent-primary-foreground" />
        <Text className="shrink text-[16px] font-bold text-primary-foreground" numberOfLines={1}>
          {t('change')}
        </Text>
      </Pressable>
    ) : null;

  return (
    <StepScreen
      step={1}
      inlineHead
      action={changeButton}
      status={
        <>
          <OutPill rec={rec} />
          <SyncMark rec={rec} />
        </>
      }
      title={woodLabel(rec.woodType) || t('woodOut')}
      sub={[rec.code, whenText(rec.finishedAt, t), whoLine(rec, t)].filter(Boolean).join(' · ')}
      onBack={leave}
      footer={null}
    >
      {rec.status === 'REJECTED' && !!rec.rejectionReason && (
        <View className="pb-3">
          <Reason>{rec.rejectionReason}</Reason>
        </View>
      )}
      {!!rec.conflict && (
        <View className="pb-3">
          <Notice icon="alert-circle" tone="warn">
            {`${t('stockConflictNote')}\n${rec.conflict}`}
          </Notice>
        </View>
      )}
      {!!rec.error && !rec.conflict && (
        <View className="pb-3">
          <Notice icon="refresh-cw" tone="info">
            {t('syncRetryNote')}
          </Notice>
        </View>
      )}

      <View className="flex-row gap-3 rounded-3xl bg-hero px-4 py-3.5">
        <Fig label={t('pieces')} value={int(pieces)} />
        <Fig label={t('totalCft')} value={num3(cft)} />
      </View>

      {rec.linesHere ? (
        <View className="mt-3 rounded-3xl bg-card px-4 shadow-sm shadow-black/5">
          {sizes.map((s, i) => (
            <View key={sizeKeyOf(s.t, s.w, s.l)} className={cn('min-h-[44px] flex-row items-center justify-between gap-3 py-1', i < sizes.length - 1 && 'border-b border-border')}>
              <View className="shrink">
                <Text className="text-[16px] font-medium tabular-nums text-foreground" numberOfLines={1}>
                  {n(s.t)} × {n(s.w)} · {n(s.l)} ft
                </Text>
                {s.custom && !LOCAL_ONLY && <Text className="text-[13px] font-medium text-saffron-strong">{t('ownerChecksSize')}</Text>}
              </View>
              <View className="shrink-0 items-end">
                <Text className="text-[16px] font-bold tabular-nums text-foreground" numberOfLines={1}>
                  {int(s.pieces)} {t('pcsShort')}
                </Text>
                <Text className="text-[13px] tabular-nums text-muted-foreground" numberOfLines={1}>
                  {num3(totalCft([exportPieceCft(s.t, s.w, s.l, s.pieces)]))} CFT
                </Text>
              </View>
            </View>
          ))}
        </View>
      ) : (
        <View className="mt-3">
          <Notice icon="info" tone="info">
            {t('piecesOnServer')}
          </Notice>
        </View>
      )}

      <View className="mt-3">
        <Fold title={t('moreDetails')}>
          <KV label={t('exportDate')} value={dateOnly(rec.exportDate)} />
          {!!rec.code && <KV label={t('recordId')} value={rec.code} />}
          {!!loads.length && <KV label={t('fromLoads')} value={loads.join(', ')} />}
          <KV label={t('createdBy')} value={rec.createdByName} />
        </Fold>
      </View>
      {/* who entered it, and every change after */}
      <View className="mt-3">
        <Fold title={t('whoDidWhat')}>
          <WhoDidWhat rec={rec} />
        </Fold>
      </View>
    </StepScreen>
  );
}

function Fig({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-1">
      <Text className="text-[13px] font-medium text-hero-muted">{label}</Text>
      <Text className="text-[24px] font-bold leading-[30px] tabular-nums text-hero-foreground font-display" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
        {value}
      </Text>
    </View>
  );
}

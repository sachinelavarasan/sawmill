/**
 * One load of wood out, from the phone's own copy (lib/mill-store.ts):
 *
 *   where it stands   Saved · Waiting to sync · Owner to check (the server's stock can't cover it)
 *                     · With owner · Approved · Sent back (with the owner's reason)
 *   the total         pieces and CFT, large
 *   the sizes         each size and its pieces (all loads together — where they came from is in
 *                     More details, for whoever needs it)
 *   bottom bar        Compact Delete (unsynced local only), Share (PDF / Excel CSV / Print), and Change
 *
 * Approval and send-back come from the server only (lib/sync.ts).
 */
import { exportPieceCft, totalCft } from '@timbertrail/shared';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { useSheet } from '../../../components/bottom-sheet';
import { useConfirm } from '../../../components/confirm';
import { Fold } from '../../../components/fold';
import { StepScreen, useLeaveFlow, whenText } from '../../../components/lorry-flow/parts';
import { n } from '../../../components/lorry-flow/pieces';
import { SyncMark } from '../../../components/lorry-flow/sync-ui';
import { OutPill, WhoDidWhat, whoLine } from '../../../components/lorry-flow/wood-state';
import { ShareFormatSheet } from '../../../components/ShareFormatSheet';
import { Text } from '../../../components/text';
import { toast } from '../../../components/toast';
import { Button, cn, EmptyState, Icon, KV, Notice, Reason } from '../../../components/ui';
import { dateOnly, int, num3 } from '../../../lib/format';
import { useT } from '../../../lib/i18n';
import { canDeleteOut, deleteWoodOut, outEditable, outTotals, sizeKeyOf, useMill, woodLabel } from '../../../lib/mill-store';
import { LOCAL_ONLY } from '../../../lib/offline-mode';
import { shareWoodOutFile, type WoodShareFormat } from '../../../lib/wood-share';

export default function WoodOutRecordScreen() {
  const { ref } = useLocalSearchParams<{ ref: string }>();
  const t = useT();
  const router = useRouter();
  const confirm = useConfirm();
  const leave = useLeaveFlow();
  const shareSheet = useSheet();
  const mill = useMill();
  const rec = mill.outs.find((o) => o.ref === ref);
  const [sharing, setSharing] = useState(false);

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
  const canChange = outEditable(rec) && rec.linesHere;
  const canShare = rec.linesHere && pieces > 0;
  const canDelete = canDeleteOut(rec);
  const loads = [...new Set(rec.lines.map((x) => x.loadCode).filter(Boolean))];

  async function doShare(format: WoodShareFormat) {
    if (!rec || sharing) return;
    setSharing(true);
    if (format === 'pdf') toast(t('generatingPdf'));
    try {
      await shareWoodOutFile(rec, format);
    } catch (e) {
      toast((e as Error).message || t('somethingWrong'), 'error');
    } finally {
      setSharing(false);
    }
  }

  async function removeEntry() {
    if (!rec) return;
    const ok = await confirm({
      title: woodLabel(rec.woodType) || t('woodOut'),
      message: t('confirmDelete'),
      confirmText: t('delete'),
      cancelText: t('cancel'),
      destructive: true,
    });
    if (!ok) return;
    try {
      deleteWoodOut(rec.ref);
      toast(t('delete'), 'success');
      leave();
    } catch (e) {
      toast((e as Error).message || t('somethingWrong'), 'error');
    }
  }

  const footer =
    canShare || canChange || canDelete ? (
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
            kind={canChange ? 'secondary' : 'primary'}
            icon="share-2"
            title={t('share')}
            busy={sharing}
            disabled={sharing}
            onPress={shareSheet.open}
            className="flex-1"
          />
        )}
        {canChange && (
          <Button
            size="md"
            icon="edit-3"
            title={t('change')}
            disabled={sharing}
            onPress={() => router.push({ pathname: '/wood-out', params: { ref: rec.ref } })}
            className="flex-1"
          />
        )}
      </View>
    ) : null;

  return (
    <StepScreen
      step={1}
      inlineHead
      status={
        <>
          <OutPill rec={rec} />
          <SyncMark rec={rec} />
        </>
      }
      title={woodLabel(rec.woodType) || t('woodOut')}
      sub={[rec.code, whenText(rec.finishedAt, t), whoLine(rec, t)].filter(Boolean).join(' · ')}
      onBack={leave}
      footer={footer}
      footerPanel={!!footer}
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
        <View className="mt-3 rounded-3xl bg-card px-4 py-1 shadow-sm shadow-black/5">
          {sizes.map((s, i) => (
            <View key={sizeKeyOf(s.t, s.w, s.l)} className={cn('min-h-[48px] flex-row items-center justify-between gap-3 py-2.5', i < sizes.length - 1 && 'border-b border-border')}>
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
      <View className="mt-3">
        <Fold title={t('whoDidWhat')}>
          <WhoDidWhat rec={rec} />
        </Fold>
      </View>

      <ShareFormatSheet
        ref={shareSheet.ref}
        title={t('share')}
        subtitle={[woodLabel(rec.woodType) || t('woodOut'), `${int(pieces)} ${t('pcsShort')} · ${num3(cft)} CFT`].filter(Boolean).join(' · ')}
        onClose={shareSheet.close}
        options={[
          { label: t('sharePdf'), subtitle: 'PDF', icon: 'file-text', onPress: () => void doShare('pdf') },
          { label: t('shareCsv'), subtitle: '.csv', icon: 'file-spreadsheet', onPress: () => void doShare('csv') },
          { label: t('print'), icon: 'printer', onPress: () => void doShare('print') },
        ]}
      />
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

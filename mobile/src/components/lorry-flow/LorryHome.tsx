/**
 * Home in the simple wood mill app (lib/lorry-mode.ts): two big cards and nothing competing.
 *
 *   Wood In    raw wood came in, then its logs are measured → app/(app)/wood-in.tsx (green;
 *              "2 still measuring" when loads are not finished)
 *   Wood Out   load finished wood                            → app/(app)/wood-out    (blue)
 *
 * Above them, a small line saying where the phone's work stands ("✓ Saved on this phone",
 * "↻ 3 waiting to sync"); below, a quiet History row. Everything here is read from the phone's own
 * copy (lib/mill-store.ts), so Home is the same with or without signal. The avatar opens the
 * profile sheet: language, light / dark, PIN.
 */
import { useRouter } from 'expo-router';
import { Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCSSVariable } from 'uniwind';
import { useStatusBar } from '../header';
import { Appear, Tap } from '../motion';
import { ProfileSheet } from '../ProfileSheet';
import { useSheet } from '../sheet';
import { TreeRings } from '../glow';
import { Text } from '../text';
import { Avatar, Icon, type IconName, MOD, type Mod, ModTile } from '../ui';
import { dateOnly, int, isoDay, todayIso } from '../../lib/format';
import { useT } from '../../lib/i18n';
import { inState, useMill } from '../../lib/mill-store';
import { useUser } from '../../lib/session';
import { SyncLine } from './sync-ui';

function greetingKey() {
  const h = new Date().getHours();
  return h < 12 ? 'goodMorning' : h < 17 ? 'goodAfternoon' : 'goodEvening';
}

export function LorryHome() {
  const t = useT();
  const router = useRouter();
  const user = useUser();
  const insets = useSafeAreaInsets();
  const profile = useSheet();
  const mill = useMill();
  useStatusBar(false);
  const today = todayIso();
  const toMeasure = mill.ins.filter((r) => inState(r) === 'waiting' || inState(r) === 'measuring' || inState(r) === 'sentBack').length;
  const inToday = mill.ins.filter((r) => isoDay(new Date(r.arrivalAt)) === today).length;
  const outToday = mill.outs.filter((r) => r.exportDate === today).length;
  const todayWord = t('today').toLowerCase();
  const records = mill.ins.length + mill.outs.length;

  return (
    <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-4 px-4" contentContainerStyle={{ paddingTop: insets.top + 14, paddingBottom: insets.bottom + 32 }}>
      <View className="flex-row items-center gap-3">
        <View className="flex-1 gap-0.5">
          <Text className="text-[14px] text-muted-foreground">{t(greetingKey())},</Text>
          <Text className="text-[24px] font-bold leading-[30px] tracking-tight text-foreground font-display" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} accessibilityRole="header">
            {user.name}
          </Text>
          <Text className="text-[14px] text-muted-foreground" numberOfLines={1}>
            {user.mill.name} · {dateOnly(today)}
          </Text>
          {/* sync state: a small label under the header (nothing in the offline app) */}
          <SyncLine />
        </View>
        <Pressable onPress={profile.open} accessibilityRole="button" accessibilityLabel={t('profile')} className="h-14 w-14 items-center justify-center rounded-full active:opacity-80">
          <Avatar name={user.name} size="md" tone="saffron" />
        </Pressable>
      </View>

      <Appear index={0}>
        <ActionCard
          mod="in"
          icon="truck"
          title={t('woodIn')}
          sub={t('woodInSub')}
          badge={toMeasure ? t('stillMeasuringN', { n: toMeasure }) : undefined}
          status={inToday ? `${inToday} ${todayWord}` : undefined}
          onPress={() => router.push('/wood-in')}
        />
      </Appear>
      <Appear index={1}>
        <ActionCard mod="out" icon="truck-out" title={t('woodOut')} sub={t('woodOutSub')} status={outToday ? `${outToday} ${todayWord}` : undefined} onPress={() => router.push('/wood-out')} />
      </Appear>

      {/* looking back: a smaller card under the two jobs — what is in it, at a glance */}
      <Appear index={2}>
        <Pressable
          onPress={() => router.push('/history')}
          accessibilityRole="button"
          accessibilityLabel={`${t('history')}. ${t('historySub', { n: int(records), today: int(inToday + outToday) })}`}
          className="min-h-[68px] flex-row items-center gap-3 rounded-[22px] border border-control-border bg-card px-4 py-3 shadow-sm shadow-black/5 active:bg-secondary"
        >
          <ModTile mod="neutral" icon="list" size="sm" />
          <View className="min-w-0 flex-1">
            <Text className="text-[17px] font-bold tracking-tight text-foreground font-display" numberOfLines={1}>
              {t('history')}
            </Text>
            <Text className="text-[13px] tabular-nums text-muted-foreground" numberOfLines={1}>
              {t('historySub', { n: int(records), today: int(inToday + outToday) })}
            </Text>
          </View>
          <View className="h-9 w-9 items-center justify-center rounded-full bg-secondary">
            <Icon name="chevron-right" size={18} colorClassName="accent-foreground" />
          </View>
        </Pressable>
      </Appear>

      <ProfileSheet ref={profile.ref} />
    </ScrollView>
  );
}

/**
 * One job, big enough for a thumb in a hurry: its coloured icon tile, the name in large type, one
 * line of what it is, and where today stands — a count pill ("3 to measure") or a quiet line ("2 today").
 */
function ActionCard({ mod, icon, title, sub, status, badge, onPress }: { mod: Mod; icon: IconName; title: string; sub: string; status?: string; badge?: string; onPress: () => void }) {
  const [ring] = useCSSVariable([MOD[mod].ring]).map(String);
  return (
    <Tap
      scale={0.98}
      haptic
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={[title, status, badge, sub].filter(Boolean).join('. ')}
      className="min-h-[112px] flex-row items-center gap-4 overflow-hidden rounded-[26px] border border-control-border bg-card px-4 py-4 shadow-sm shadow-black/5"
    >
      <TreeRings color={ring} placement="right" size={240} opacity={0.12} />
      <ModTile mod={mod} icon={icon} size="lg" />
      <View className="min-w-0 flex-1 gap-1">
        <Text className="text-[22px] font-bold leading-[28px] tracking-tight text-foreground font-display" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
          {title}
        </Text>
        <Text className="text-[14px] leading-5 text-muted-foreground" numberOfLines={2}>
          {sub}
        </Text>
        {/* where today stands: the count is content; "still measuring" a small label */}
        {!!status && (
          <Text className="mt-0.5 text-[15px] font-semibold tabular-nums text-foreground" numberOfLines={1}>
            {status}
          </Text>
        )}
        {!!badge && (
          <View className="mt-0.5 max-w-full shrink flex-row items-center gap-1 self-start rounded-full bg-saffron-soft px-2 py-0.5">
            <Icon name="ruler" size={12} colorClassName="accent-saffron-strong" />
            <Text className="shrink text-[12px] font-semibold tabular-nums text-saffron-strong" numberOfLines={1}>
              {badge}
            </Text>
          </View>
        )}
      </View>
      <View className="h-11 w-11 items-center justify-center rounded-full bg-primary">
        <Icon name="arrow-right" size={20} colorClassName="accent-primary-foreground" />
      </View>
    </Tap>
  );
}

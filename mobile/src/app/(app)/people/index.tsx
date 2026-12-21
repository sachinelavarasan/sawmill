/**
 * People (offline mode, admin only): everyone who uses this phone (lib/local-profile.ts).
 *
 *   header     back · People · N people · + Add
 *   list       one card, compact rows: name, Admin / You labels; a row opens the person
 *              (app/(app)/people/[id].tsx: reset PIN, admin or worker, remove)
 *   recovery   the admin recovery code: make a new one (shown once; the old one stops working)
 *
 * Adding someone: their name and admin/worker, then their PIN twice (app/(app)/people/pin.tsx) —
 * the admin hands the phone over for the PIN.
 */
import { useRouter } from 'expo-router';
import { Pressable, ScrollView, View } from 'react-native';
import { useConfirm } from '../../../components/confirm';
import { StepScreen, useLeaveFlow } from '../../../components/lorry-flow/parts';
import { SmallTag } from '../../../components/lorry-flow/PeopleLock';
import { Text } from '../../../components/text';
import { toast } from '../../../components/toast';
import { Avatar, cn, EmptyState, Icon } from '../../../components/ui';
import { useT } from '../../../lib/i18n';
import { isAdmin, people, useMillPeople } from '../../../lib/local-profile';
import { useUser } from '../../../lib/session';

export default function PeopleScreen() {
  const t = useT();
  const router = useRouter();
  const leave = useLeaveFlow();
  const confirm = useConfirm();
  const me = useUser();
  const { people: all, hasRecovery } = useMillPeople();
  const active = all.filter((p) => p.active).sort((a, b) => (a.role !== b.role ? (a.role === 'admin' ? -1 : 1) : a.name.localeCompare(b.name)));

  if (!isAdmin(me))
    return (
      <StepScreen step={1} inlineHead title={t('people')} onBack={leave} footer={null}>
        <EmptyState mod="neutral" icon="users" title={t('onlyAdmin')} />
      </StepScreen>
    );

  const newCode = async () => {
    if (
      hasRecovery &&
      !(await confirm({ title: t('newRecoveryCode'), message: t('newRecoveryCodeMsg'), confirmText: t('makeNewCode'), cancelText: t('cancel') }))
    )
      return;
    try {
      const code = await people.newRecoveryCode();
      await confirm({ title: t('recoveryCode'), message: `${code}\n\n${t('recoveryKeepSafe')}`, confirmText: t('wroteItDown') });
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };

  return (
    <StepScreen
      step={1}
      inlineHead
      title={t('people')}
      status={<Text className="text-[14px] tabular-nums text-muted-foreground">{t('nPeople', { n: active.length })}</Text>}
      action={
        <Pressable
          onPress={() => router.push('/people/pin')}
          accessibilityRole="button"
          accessibilityLabel={t('addPerson')}
          className="min-h-[48px] flex-row items-center gap-1.5 rounded-full bg-primary px-4 active:opacity-85"
        >
          <Icon name="user-plus" size={17} colorClassName="accent-primary-foreground" />
          <Text className="shrink text-[16px] font-bold text-primary-foreground" numberOfLines={1}>
            {t('add')}
          </Text>
        </Pressable>
      }
      onBack={leave}
      scroll={false}
      footer={null}
    >
      <ScrollView className="-mx-4" contentContainerClassName="gap-4 px-4 pb-6">
        <View className="overflow-hidden rounded-3xl bg-card shadow-sm shadow-black/5">
          {active.map((p, i) => (
            <Pressable
              key={p.id}
              onPress={() => router.push(`/people/${p.id}`)}
              accessibilityRole="button"
              className={cn('min-h-[52px] flex-row items-center gap-3 py-1.5 pl-3 pr-2 active:bg-secondary', i < active.length - 1 && 'border-b border-border')}
            >
              <Avatar name={p.name} size="sm" tone={p.role === 'admin' ? 'saffron' : 'navy'} />
              <Text className="min-w-0 flex-1 text-[16px] font-semibold text-foreground" numberOfLines={1}>
                {p.name}
              </Text>
              {p.id === me.id && <SmallTag text={t('you')} tone="plain" />}
              <SmallTag text={p.role === 'admin' ? t('admin') : t('worker')} tone={p.role === 'admin' ? 'saffron' : 'plain'} />
              <Icon name="chevron-right" size={16} colorClassName="accent-muted-foreground" />
            </Pressable>
          ))}
        </View>

        {/* the admin's way back in when a PIN is forgotten */}
        <Pressable
          onPress={() => void newCode()}
          accessibilityRole="button"
          className={cn('min-h-[56px] flex-row items-center gap-3 rounded-2xl border px-4 py-2.5 active:opacity-85', hasRecovery ? 'border-control-border bg-card' : 'border-warning bg-warning-soft')}
        >
          <Icon name="shield" size={20} colorClassName={hasRecovery ? 'accent-muted-foreground' : 'accent-warning'} />
          <View className="min-w-0 flex-1">
            <Text className="text-[16px] font-semibold text-foreground" numberOfLines={1}>
              {t('recoveryCode')}
            </Text>
            <Text className="text-[13px] text-muted-foreground" numberOfLines={2}>
              {hasRecovery ? t('recoveryMade') : t('recoveryNotMade')}
            </Text>
          </View>
          <Text className="text-[14px] font-semibold text-saffron-strong" numberOfLines={1}>
            {hasRecovery ? t('makeNewCode') : t('makeCode')}
          </Text>
        </Pressable>
      </ScrollView>
    </StepScreen>
  );
}

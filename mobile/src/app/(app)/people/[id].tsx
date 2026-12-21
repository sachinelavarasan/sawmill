/**
 * One person on the phone (offline mode, admin only): reset their PIN (forgotten), make them admin
 * or worker, remove them. A removed person can't sign in; their name stays on what they entered.
 * The phone always keeps at least one admin.
 */
import { useLocalSearchParams, useRouter } from 'expo-router';
import { View } from 'react-native';
import { useConfirm } from '../../../components/confirm';
import { StepScreen, useLeaveFlow } from '../../../components/lorry-flow/parts';
import { SmallTag } from '../../../components/lorry-flow/PeopleLock';
import { Text } from '../../../components/text';
import { toast } from '../../../components/toast';
import { Avatar, Button, EmptyState } from '../../../components/ui';
import { dateOnly } from '../../../lib/format';
import { useT } from '../../../lib/i18n';
import { isAdmin, people, useMillPeople } from '../../../lib/local-profile';
import { useSession, useUser } from '../../../lib/session';

export default function PersonScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const t = useT();
  const router = useRouter();
  const leave = useLeaveFlow();
  const confirm = useConfirm();
  const me = useUser();
  const { refreshLocal } = useSession();
  const { people: all } = useMillPeople();
  const p = all.find((x) => x.id === id && x.active);

  if (!isAdmin(me) || !p)
    return (
      <StepScreen step={1} inlineHead title={t('people')} onBack={leave} footer={null}>
        <EmptyState mod="neutral" icon="users" title={!p ? t('notOnPhone') : t('onlyAdmin')} />
      </StepScreen>
    );

  const run = async (f: () => Promise<unknown>, done?: string) => {
    try {
      await f();
      refreshLocal(); // my own role may have changed
      if (done) toast(done, 'success');
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };

  return (
    <StepScreen step={1} inlineHead title={p.name} sub={t('addedOn', { when: dateOnly(p.createdAt) })} onBack={leave} footer={null}>
      <View className="items-center gap-2 pb-4">
        <Avatar name={p.name} size="lg" tone={p.role === 'admin' ? 'saffron' : 'navy'} />
        <View className="flex-row gap-2">
          {p.id === me.id && <SmallTag text={t('you')} tone="plain" />}
          <SmallTag text={p.role === 'admin' ? t('admin') : t('worker')} tone={p.role === 'admin' ? 'saffron' : 'plain'} />
        </View>
      </View>
      <View className="gap-3">
        <Button icon="lock" title={t('resetPin')} onPress={() => router.push({ pathname: '/people/pin', params: { id: p.id } })} />
        <Text className="px-1 text-[13px] text-muted-foreground">{t('resetPinNote')}</Text>
        <Button
          kind="secondary"
          icon={p.role === 'admin' ? 'user-check' : 'shield'}
          title={p.role === 'admin' ? t('makeWorker') : t('makeAdmin')}
          onPress={() => void run(() => people.setRole(p.id, p.role === 'admin' ? 'worker' : 'admin'), t('saved'))}
        />
        {p.id !== me.id && (
          <Button
            kind="danger"
            icon="user-x"
            title={t('removePerson')}
            onPress={async () => {
              if (!(await confirm({ title: t('removePerson'), message: t('removePersonMsg', { name: p.name }), confirmText: t('remove'), cancelText: t('cancel'), destructive: true }))) return;
              await run(() => people.remove(p.id), t('removed'));
              leave();
            }}
          />
        )}
      </View>
    </StepScreen>
  );
}

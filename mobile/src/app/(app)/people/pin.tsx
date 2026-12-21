/**
 * A PIN for someone (offline mode, admin only):
 *   no id   add a person — their name and admin/worker, then the PIN twice (hand them the phone)
 *   ?id=    reset a person's forgotten PIN — the new PIN twice
 * Saved as a salted hash (lib/pin-store.ts); the person signs in with it from the lock screen.
 */
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { BigButton, BoxField, GroupLabel, StepScreen, useLeaveFlow } from '../../../components/lorry-flow/parts';
import { PinPad } from '../../../components/PinPad';
import { toast } from '../../../components/toast';
import { Text } from '../../../components/text';
import { EmptyState, Icon, Segmented } from '../../../components/ui';
import { useAppLock } from '../../../lib/app-lock';
import { useLang, useT } from '../../../lib/i18n';
import { isAdmin, people, type PersonRole, useMillPeople } from '../../../lib/local-profile';
import { useUser } from '../../../lib/session';

export default function PersonPinScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const t = useT();
  const leave = useLeaveFlow();
  const lock = useAppLock();
  const { lang } = useLang();
  const me = useUser();
  const { people: all } = useMillPeople();
  const existing = id ? all.find((x) => x.id === id && x.active) : undefined;
  const [step, setStep] = useState<'details' | 'pin' | 'again'>(id ? 'pin' : 'details');
  const [name, setName] = useState('');
  const [role, setRole] = useState<PersonRole>('worker');
  const [first, setFirst] = useState('');
  const [error, setError] = useState<string | null>(null);
  const who = existing?.name ?? name.trim();

  if (!isAdmin(me) || (id && !existing))
    return (
      <StepScreen step={1} inlineHead title={t('people')} onBack={leave} footer={null}>
        <EmptyState mod="neutral" icon="users" title={t('onlyAdmin')} />
      </StepScreen>
    );

  if (step === 'details')
    return (
      <StepScreen
        step={1}
        inlineHead
        title={t('addPerson')}
        onBack={leave}
        footer={<BigButton title={t('next')} disabled={name.trim().length < 2} onPress={() => (setError(null), setStep('pin'))} />}
      >
        <BoxField label={t('personName')} value={name} onChange={setName} placeholder={t('yourNamePh')} required full autoFocus />
        <GroupLabel>{t('role')}</GroupLabel>
        <Segmented
          value={role}
          onChange={setRole}
          options={[
            { value: 'worker', label: t('worker') },
            { value: 'admin', label: t('admin') },
          ]}
        />
        {/* what the choice means, in one line */}
        <View className="mt-3 flex-row items-start gap-2.5 rounded-2xl bg-secondary p-3.5">
          <Icon name={role === 'admin' ? 'shield' : 'user-check'} size={18} colorClassName="accent-saffron-strong" />
          <Text className="flex-1 text-[14px] leading-5 text-foreground">{role === 'admin' ? t('roleAdminHint') : t('roleWorkerHint')}</Text>
        </View>
      </StepScreen>
    );

  return (
    <StepScreen
      step={1}
      inlineHead
      title={existing ? t('resetPinFor', { name: who }) : t('pinFor', { name: who })}
      sub={existing ? t('resetPinSub') : t('handPhoneSub', { name: who })}
      onBack={() => (step === 'again' ? setStep('pin') : id ? leave() : setStep('details'))}
      footer={null}
      scroll={false}
    >
      <View className="flex-1 justify-center pb-6">
        <PinPad
          title={step === 'pin' ? t('setPin') : t('confirmPin')}
          error={error}
          resetKey={step}
          onComplete={async (pin) => {
            if (step === 'pin') {
              setFirst(pin);
              setError(null);
              setStep('again');
              return;
            }
            if (pin !== first) {
              setError(t('pinMismatch'));
              setStep('pin');
              return;
            }
            try {
              if (existing) {
                await lock.setPinFor(existing.id, pin);
                toast(t('pinResetDone', { name: who }), 'success');
              } else {
                await people.add(name, role, pin, lang);
                toast(t('personAdded', { name: who }), 'success');
              }
              leave();
            } catch (e) {
              setError((e as Error).message);
              setStep('pin');
            }
          }}
        />
      </View>
    </StepScreen>
  );
}

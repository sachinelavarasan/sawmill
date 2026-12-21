/**
 * First start on a phone that works alone (lib/offline-mode.ts LOCAL_ONLY), in place of the
 * server sign-in:
 *
 *   0  Welcome           what the app is for: Wood In (and measuring) · Wood Out, "works without
 *                        internet", and one big "Get started"
 *   1  Set up as admin   your name · the mill's name · English / தமிழ் — the person setting the
 *                        phone up is its admin (adds the other people later, on People)
 *   2  Choose a PIN      4 digits
 *   3  The same again
 *   4  Recovery code     8 characters to write down: the only way back in if the admin forgets
 *                        their PIN → saved (PIN and code as salted hashes), straight into Home
 *
 * After this the app opens on the lock screen: who are you, then the PIN (components/lorry-flow/PeopleLock.tsx).
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLang, useT } from '../../lib/i18n';
import { makeRecoveryCode } from '../../lib/local-profile';
import { useSession } from '../../lib/session';
import { BrandMark } from '../Brand';
import { useStatusBar } from '../header';
import { Appear } from '../motion';
import { PinPad } from '../PinPad';
import { Text } from '../text';
import { toast } from '../toast';
import { Icon, type IconName, LangPills, type Mod, ModTile, Notice, Segmented } from '../ui';
import { BigButton, BoxField, GroupLabel, StepScreen } from './parts';

export function OfflineSetup() {
  const t = useT();
  const { lang, setLang } = useLang();
  const { setupLocal } = useSession();
  const [step, setStep] = useState(0);
  const [name, setName] = useState('');
  const [mill, setMill] = useState('');
  const [first, setFirst] = useState('');
  const [code, setCode] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ok = name.trim().length >= 2 && mill.trim().length >= 2;

  if (step === 0) return <Welcome onStart={() => setStep(1)} />;

  if (step === 1)
    return (
      <StepScreen step={1} total={4} title={t('setupAdminTitle')} sub={t('setupSub')} onBack={() => setStep(0)} footer={<BigButton title={t('next')} disabled={!ok} onPress={() => setStep(2)} />}>
        <View className="gap-3">
          <Notice icon="shield" tone="info">
            {t('adminSetupNote')}
          </Notice>
          <BoxField label={t('yourName')} value={name} onChange={setName} placeholder={t('yourNamePh')} required full autoFocus />
          <BoxField label={t('millName')} value={mill} onChange={setMill} placeholder={t('millNamePh')} required full onSubmit={ok ? () => setStep(2) : undefined} />
        </View>
        <GroupLabel>{t('language')}</GroupLabel>
        <Segmented
          value={lang}
          onChange={(v) => setLang(v)}
          options={[
            { value: 'en', label: 'English' },
            { value: 'ta', label: 'தமிழ்' },
          ]}
        />
      </StepScreen>
    );

  // ── 4 · the recovery code, written down before anything is saved ──
  if (step === 4)
    return (
      <StepScreen
        step={4}
        total={4}
        title={t('recoveryTitle')}
        sub={t('recoverySub')}
        onBack={() => setStep(2)}
        footer={
          <BigButton
            title={t('wroteItDown')}
            icon="check"
            busy={saving}
            onPress={async () => {
              setSaving(true);
              try {
                await setupLocal(name, mill, first, lang, code);
              } catch (e) {
                toast((e as Error).message, 'error');
                setSaving(false);
              }
            }}
          />
        }
      >
        <View className="items-center gap-4 rounded-3xl border-2 border-dashed border-saffron bg-card px-4 py-6">
          <View className="flex-row items-center gap-2">
            <Icon name="shield" size={16} colorClassName="accent-saffron-strong" />
            <Text className="text-[13px] font-semibold uppercase tracking-[0.6px] text-muted-foreground">{t('recoveryCode')}</Text>
          </View>
          {/* one box per character, in two groups of four: easy to copy onto paper without mixing places */}
          <View className="flex-row items-center gap-2" accessible accessibilityLabel={code.split('').join(' ')}>
            {code.split('-').map((part, g) => (
              <View key={g} className="flex-row items-center gap-1">
                {g > 0 && <Text className="px-0.5 text-[22px] font-bold text-muted-foreground">–</Text>}
                {part.split('').map((ch, i) => (
                  <View key={i} className="h-[44px] w-[30px] items-center justify-center rounded-lg bg-secondary">
                    <Text className="text-[24px] font-bold text-foreground font-display">{ch}</Text>
                  </View>
                ))}
              </View>
            ))}
          </View>
          <Text className="text-[12px] text-muted-foreground" selectable>
            {code}
          </Text>
        </View>
        <View className="mt-3">
          <Notice icon="alert-circle" tone="warn">
            {t('recoveryKeepSafe')}
          </Notice>
        </View>
      </StepScreen>
    );

  return (
    <StepScreen
      step={step}
      total={4}
      title={step === 2 ? t('setPin') : t('confirmPin')}
      sub={t('pinAsked')}
      onBack={() => (setError(null), setStep(step === 3 ? 2 : 1))}
      footer={null}
      scroll={false}
    >
      {/* the pad in the middle of the space left; the heading above already says what to type */}
      <View className="flex-1 justify-center pb-6">
        <PinPad
          error={error}
          resetKey={step}
          onComplete={async (pin) => {
            if (step === 2) {
              setFirst(pin);
              setError(null);
              setStep(3);
              return;
            }
            if (pin !== first) {
              setFirst('');
              setError(t('pinMismatch'));
              setStep(2);
              return;
            }
            // the PIN is right: show the recovery code to write down (saved with it on the next step)
            setCode(makeRecoveryCode());
            setError(null);
            setStep(4);
          }}
        />
      </View>
    </StepScreen>
  );
}

/** The welcome: the brand, one line of what the app is, the three jobs, "Get started". */
function Welcome({ onStart }: { onStart: () => void }) {
  const t = useT();
  const insets = useSafeAreaInsets();
  useStatusBar(false);
  const jobs: [Mod, IconName, string, string][] = [
    ['in', 'truck', t('woodIn'), t('woodInSub')],
    ['out', 'truck-out', t('woodOut'), t('woodOutSub')],
  ];
  return (
    <View className="flex-1 justify-between bg-background px-5" style={{ paddingTop: insets.top + 28, paddingBottom: insets.bottom + 16 }}>
      <View className="gap-6">
        <View className="flex-row items-center justify-between gap-3">
          <BrandMark size="sm" onDark={false} />
          <LangPills />
        </View>
        <View className="gap-2">
          <Text className="text-[30px] font-bold leading-[36px] tracking-tight text-foreground font-display" accessibilityRole="header">
            {t('onboardTitle')}
          </Text>
          <Text className="text-[16px] leading-6 text-muted-foreground">{t('onboardSub')}</Text>
        </View>
        <View className="gap-3">
          {jobs.map(([mod, icon, title, sub], i) => (
            <Appear key={mod} index={i}>
              <View className="flex-row items-center gap-4 rounded-[24px] border border-control-border bg-card px-4 py-4">
                <ModTile mod={mod} icon={icon} size="lg" />
                <View className="flex-1 gap-0.5">
                  <Text className="text-[20px] font-bold text-foreground font-display">{title}</Text>
                  <Text className="text-[15px] text-muted-foreground">{sub}</Text>
                </View>
              </View>
            </Appear>
          ))}
        </View>
        <View className="flex-row items-center gap-2.5 rounded-2xl bg-success-soft px-4 py-3">
          <ModTile mod="approve" icon="smartphone" size="sm" />
          <Text className="flex-1 text-[15px] font-semibold text-foreground">{t('worksOffline')}</Text>
        </View>
      </View>
      <View className="gap-2.5">
        <Text className="text-center text-[13px] text-muted-foreground">{t('setupStepsHint')}</Text>
        <BigButton title={t('getStarted')} onPress={onStart} />
      </View>
    </View>
  );
}

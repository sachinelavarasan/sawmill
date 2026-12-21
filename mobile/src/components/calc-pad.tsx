/**
 * The calculator for measuring, as on the web (web/src/components/calc-pad.tsx): a dark display
 * with the numbers being typed and the working, a big keypad whose "=" saves, and the list of
 * saved entries, newest first — the way the mill already works with a hand calculator and a
 * notebook. Used for logs (length × girth), and later load-out lines and sawn sizes
 * (thickness × width × length × pieces).
 *
 *   7 8 9 ⌫
 *   4 5 6 C
 *   1 2 3 =     "=" reads "Next →" until the last box, then "= Save"
 *   0 . Clear all
 *
 * The keypad means no phone keyboard covers the screen. CalcPad is the display + keys; CalcTape
 * is the entries list, placed by the screen (below the keys on a phone).
 */
import { type ReactNode, useRef } from 'react';
import { Pressable, View } from 'react-native';
import Svg, { Defs, Ellipse, Line, LinearGradient, Path, Polygon, Rect, Stop } from 'react-native-svg';
import { useCSSVariable } from 'uniwind';
import { num3 } from '../lib/format';
import { useT } from '../lib/i18n';
import { Tap } from './motion';
import { Text } from './text';
import { cn, Icon } from './ui';

export interface CalcField {
  key: string;
  label: string;
  /** shown after the value, e.g. "in", "ft" */
  unit?: string;
  value: string;
  /** whole numbers only (pieces): the "." key is off */
  integer?: boolean;
  /** a short note in the box, e.g. "same as last" */
  note?: string;
  /** the value is carried over (not typed): the first key replaces it instead of adding to it */
  replaceOnType?: boolean;
}

/** One saved entry in the list. */
export interface CalcEntry {
  key: string;
  /** its number (#12); null shows "—" */
  no: number | null;
  /** the measurements, e.g. "8 ft × 9 in" */
  label: string;
  /** a smaller second line (the source load, "waiting to send" …) */
  sub?: string;
  subTone?: 'info' | 'bad';
  cft: number;
  /** red: something is wrong with it (more than in stock) */
  warn?: boolean;
  /** crossed out: not counted (a log the server refused) */
  strike?: boolean;
  /** just saved: briefly highlighted */
  fresh?: boolean;
  onEdit?: () => void;
  onDelete?: () => void;
}

const MAX_DIGITS = 6;

/** What a key press does to a typed value; null = the press is not allowed. */
function typeKey(value: string, key: string, integer: boolean): string | null {
  if (key === 'back') return value.slice(0, -1);
  if (key === 'clear') return '';
  if (key === '.') {
    if (integer || value.includes('.')) return null;
    return `${value || '0'}.`;
  }
  const [whole, dec] = value.split('.');
  if (dec !== undefined && dec.length >= 2) return null; // two decimals, as everywhere else
  if (whole.length + (dec?.length ?? 0) >= MAX_DIGITS) return null;
  if (value === '0') return key;
  return value + key;
}

/** Number keys: white with a soft lift, so each one stands out on the cream page. */
const NUM_KEY = 'bg-card shadow-sm shadow-black/5';
/** ⌫, C, Clear all, Next: soft peach with copper text, so they never read as numbers. */
const FN_KEY = 'bg-saffron-soft';
const KEY_H = 'h-[58px]';
/** compact: shorter keys, so the saved entries above stay in sight */
const KEY_H_COMPACT = 'h-[42px]';

function Key({
  label,
  onPress,
  className,
  a11y,
  disabled,
  small,
}: {
  label: ReactNode;
  onPress: () => void;
  className: string;
  a11y: string;
  disabled?: boolean;
  /** compact calculator: a smaller digit */
  small?: boolean;
}) {
  return (
    <Tap
      scale={0.94}
      haptic
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={a11y}
      accessibilityState={{ disabled: !!disabled }}
      className={cn('flex-1 items-center justify-center rounded-2xl active:opacity-75', className, disabled && 'opacity-35')}
    >
      {typeof label === 'string' ? <Text className={cn('font-semibold tabular-nums text-foreground', small ? 'text-[22px]' : 'text-[26px]')}>{label}</Text> : label}
    </Tap>
  );
}

export function CalcPad({
  title,
  fields,
  onChange,
  active,
  setActive,
  result,
  formula,
  total,
  totalLabel,
  problem,
  canSave,
  busy,
  onSave,
  saveLabel,
  afterSave = 0,
  editing,
  extra,
  variant = 'calc',
  hint,
  compact,
  shape,
}: {
  /**
   * calc — the full calculator (working, "=", Next, Clear all): load-out lines and sawn sizes.
   * log  — measuring one log (Sawmill Pro): a log drawing, Length and Girth side by side, a plain
   *        3 × 4 keypad (1–9, ".", 0, ⌫) and a full-width "✓ Save log N" button.
   */
  variant?: 'calc' | 'log';
  /**
   * calc variant, pinned under a list: smaller boxes, the result beside the working, shorter keys —
   * about 30% less height, so the saved entries stay on screen.
   */
  compact?: boolean;
  /**
   * compact: a small drawing beside the working of what is being measured — a log (length line,
   * girth ring) or a plank (thickness, width, length edges) — the part being typed in copper.
   * The field keys say which part: length / girth; t / w / l / pcs.
   */
  shape?: 'log' | 'plank';
  /** log variant: what to do, shown beside the title until the entry has a CFT */
  hint?: string;
  /** what is being entered, e.g. "Log # 12" */
  title: string;
  fields: CalcField[];
  onChange: (key: string, value: string) => void;
  /** which box the keys type into */
  active: number;
  setActive: (i: number) => void;
  /** this entry's CFT, null while incomplete */
  result: number | null;
  /** the working: "12 × 48 × 48 ÷ 2304", or the formula in words before anything is typed */
  formula: string;
  /** the total with this entry */
  total: number;
  totalLabel: string;
  /** why it can't be saved yet, in words */
  problem?: string | null;
  canSave: boolean;
  busy?: boolean;
  /** return false when the save did not happen (the cursor then stays put) */
  onSave: () => Promise<boolean | void> | boolean | void;
  saveLabel: string;
  /** the box to type into after a save (the one that usually changes next) */
  afterSave?: number;
  /** a saved entry loaded into the keys to be corrected */
  editing?: { label: string; onCancel: () => void; onDelete?: () => void } | null;
  /** shown in the display under the numbers (e.g. which load the pieces come from) */
  extra?: ReactNode;
}) {
  const t = useT();
  const field = fields[active] ?? fields[0];
  const ready = canSave && !busy;
  const allFilled = fields.every((f) => f.value);
  const last = active === fields.length - 1 || (ready && allFilled);

  const choose = setActive;

  const press = (key: string) => {
    // ⌫ on an empty box goes back to the box before it
    if (key === 'back' && !field.value && active > 0) return choose(active - 1);
    const from = field.replaceOnType && key !== 'back' && key !== 'clear' ? '' : field.value;
    const next = field.replaceOnType && key === 'back' ? '' : typeKey(from, key, !!field.integer);
    if (next != null) onChange(field.key, next);
  };
  const clearAll = () => {
    fields.forEach((f) => onChange(f.key, ''));
    choose(0);
  };

  /** set at once (props update later): a second "=" while saving is ignored, not saved twice */
  const saving = useRef(false);
  const save = async () => {
    if (!ready || saving.current) return;
    saving.current = true;
    try {
      if ((await onSave()) !== false) choose(afterSave);
    } finally {
      saving.current = false;
    }
  };
  /** Next, or "=" on the last box: move on while something is missing, save once it is all there */
  const enter = () => {
    if (active < fields.length - 1 && !(ready && allFilled)) return choose(active + 1);
    if (ready) return void save();
    const empty = fields.findIndex((f) => !f.value);
    choose(empty >= 0 ? empty : active);
  };

  const keyH = compact ? KEY_H_COMPACT : KEY_H;

  if (variant === 'log') {
    const lengthOn = active === 0;
    return (
      <View className="gap-3">
        <View className="gap-4 rounded-3xl bg-card p-4 shadow-sm shadow-black/5" accessibilityLiveRegion="polite">
          {editing && (
            <View className="flex-row items-center justify-between gap-2 rounded-xl bg-saffron-soft py-1.5 pl-3 pr-1">
              <Icon name="edit-2" size={15} colorClassName="accent-saffron-strong" />
              <Text className="flex-1 text-[14px] font-semibold text-foreground" numberOfLines={1}>
                {editing.label}
              </Text>
              <Pressable onPress={editing.onCancel} accessibilityRole="button" hitSlop={6} className="flex-row items-center gap-1 rounded-lg px-2.5 py-1.5 active:bg-card">
                <Icon name="x" size={15} colorClassName="accent-foreground" />
                <Text className="text-[14px] font-semibold text-foreground">{t('cancel')}</Text>
              </Pressable>
            </View>
          )}
          <View className="flex-row items-center justify-between gap-3">
            <Text className="text-[22px] font-bold tracking-tight text-foreground font-display">{editing ? '' : title}</Text>
            {result != null ? (
              <Text className="text-[17px] font-bold tabular-nums text-saffron-strong" accessibilityLabel={`${num3(result)} CFT`}>
                = {num3(result)} <Text className="text-[13px] font-semibold">CFT</Text>
              </Text>
            ) : (
              <Text className="shrink text-right text-[14px] text-muted-foreground" numberOfLines={1}>
                {hint}
              </Text>
            )}
          </View>
          <LogDrawing length={lengthOn} />
          <View className="flex-row gap-3">
            {fields.map((f, i) => {
              const on = i === active;
              return (
                <Pressable
                  key={f.key}
                  onPress={() => choose(i)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={`${f.label} ${f.value || '0'}`}
                  className={cn('min-h-[88px] flex-1 justify-between rounded-2xl border-2 px-3.5 py-2.5', on ? 'border-saffron bg-saffron-soft/40' : 'border-border bg-card')}
                >
                  <View className="flex-row items-center justify-between gap-1">
                    <Text className="shrink text-[14px] font-medium text-muted-foreground" numberOfLines={1}>
                      {f.label}
                    </Text>
                    {!!f.note && (
                      <Text className="text-[11px] font-semibold text-saffron-strong" numberOfLines={1}>
                        {f.note}
                      </Text>
                    )}
                  </View>
                  <View className="flex-row items-center gap-1">
                    <Text className={cn('text-[30px] font-bold leading-9 tabular-nums font-display', f.value ? 'text-foreground' : 'text-input')}>{f.value || '–'}</Text>
                    {on && <View className="h-7 w-0.5 bg-saffron" />}
                  </View>
                </Pressable>
              );
            })}
          </View>
          {extra}
          {!!problem && (
            <Text className="text-[13px] font-medium text-destructive" accessibilityRole="alert">
              {problem}
            </Text>
          )}
        </View>

        {/* the keypad: 1–9, then . 0 ⌫ — and a tall OK on the right: next box, or save on the last one */}
        <View className="flex-row gap-2.5 pt-2">
          <View className="flex-[3] gap-2.5">
            {[
              ['1', '2', '3'],
              ['4', '5', '6'],
              ['7', '8', '9'],
            ].map((row) => (
              <View key={row[0]} className="h-[62px] flex-row gap-2.5">
                {row.map((k) => (
                  <Key key={k} label={k} a11y={k} onPress={() => press(k)} className={NUM_KEY} />
                ))}
              </View>
            ))}
            <View className="h-[62px] flex-row gap-2.5">
              <Key label="." a11y="." onPress={() => press('.')} className={NUM_KEY} disabled={!!field.integer} />
              <Key label="0" a11y="0" onPress={() => press('0')} className={NUM_KEY} />
              <Key label={<Icon name="delete" size={26} colorClassName="accent-foreground" />} a11y={t('delete')} onPress={() => press('back')} className={FN_KEY} />
            </View>
          </View>
          <View className="flex-1">
            <Key
              a11y={last ? saveLabel : `${t('okKey')}, ${t('next')}`}
              onPress={enter}
              className={last && ready && allFilled ? 'bg-saffron' : FN_KEY}
              label={
                <View className="items-center gap-1">
                  <Text className={cn('text-[22px] font-bold', last && ready && allFilled ? 'text-saffron-foreground' : 'text-saffron-strong')}>{t('okKey')}</Text>
                  <Icon name={last ? 'check' : 'arrow-right'} size={22} colorClassName={last && ready && allFilled ? 'accent-saffron-foreground' : 'accent-saffron-strong'} />
                </View>
              }
            />
          </View>
        </View>

        {/* never greyed out for real: while it can't save, a press moves to the empty box */}
        <Tap
          scale={0.97}
          onPress={enter}
          accessibilityRole="button"
          accessibilityLabel={saveLabel}
          className={cn('min-h-[60px] flex-row items-center justify-center gap-2.5 rounded-2xl', ready && allFilled ? 'bg-primary active:opacity-85' : 'bg-input')}
        >
          <Icon name="check" size={22} colorClassName={ready && allFilled ? 'accent-primary-foreground' : 'accent-white'} />
          <Text className={cn('text-[18px] font-bold', ready && allFilled ? 'text-primary-foreground' : 'text-white')}>{saveLabel}</Text>
        </Tap>
      </View>
    );
  }

  const fnText = (s: string, size = 'text-[22px]') => <Text className={cn(size, 'font-semibold text-saffron-strong')}>{s}</Text>;

  return (
    <View className={compact ? 'gap-2' : 'gap-3'}>
      {/* the display */}
      <View className={cn('rounded-3xl bg-card shadow-sm shadow-black/5', compact ? 'gap-1.5 p-2.5' : 'gap-3 p-4')} accessibilityLiveRegion="polite">
        {editing && (
          <View className="-mx-1 flex-row items-center justify-between gap-2 rounded-xl bg-saffron-soft py-1.5 pl-3 pr-1">
            <View className="flex-1 flex-row items-center gap-2">
              <Icon name="edit-2" size={15} colorClassName="accent-saffron-strong" />
              <Text className="flex-1 text-[14px] font-semibold text-foreground" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
                {editing.label}
              </Text>
            </View>
            {!!editing.onDelete && (
              <Pressable onPress={editing.onDelete} accessibilityRole="button" hitSlop={6} className="flex-row items-center gap-1 rounded-lg px-2.5 py-1.5 active:bg-destructive-soft">
                <Icon name="trash-2" size={15} colorClassName="accent-destructive" />
                <Text className="text-[14px] font-semibold text-destructive">{t('delete')}</Text>
              </Pressable>
            )}
            <Pressable onPress={editing.onCancel} accessibilityRole="button" hitSlop={6} className="flex-row items-center gap-1 rounded-lg px-2.5 py-1.5 active:bg-card">
              <Icon name="x" size={15} colorClassName="accent-foreground" />
              <Text className="text-[14px] font-semibold text-foreground">{t('cancel')}</Text>
            </Pressable>
          </View>
        )}
        {!(compact && editing) && (
          <View className="flex-row items-center justify-between gap-3">
            <Text className={cn('shrink font-bold tracking-tight text-foreground font-display', compact ? 'text-[17px]' : 'text-[20px]')} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
              {editing ? '' : title}
            </Text>
            {/* the running total: not in compact (the screen shows its totals on the line at the top) */}
            {!compact && (
              <View className="shrink rounded-full bg-saffron-soft px-3 py-1">
                <Text className="text-right text-[13px] tabular-nums text-saffron-strong" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
                  {totalLabel}: <Text className="font-bold">{num3(total)}</Text> CFT
                </Text>
              </View>
            )}
          </View>
        )}

        {/* the numbers being typed: tap one to type into it */}
        <View className="flex-row flex-wrap gap-2">
          {fields.map((f, i) => {
            const on = i === active;
            return (
              <Pressable
                key={f.key}
                onPress={() => choose(i)}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                accessibilityLabel={`${f.label} ${f.value || '0'}`}
                className={cn(
                  'grow basis-[45%] justify-between rounded-2xl border-2',
                  compact ? 'min-h-[56px] px-2.5 py-1' : 'min-h-[84px] px-3.5 py-2.5',
                  on ? 'border-saffron bg-saffron-soft/40' : 'border-border bg-card',
                )}
              >
                <View className="flex-row items-center justify-between gap-1">
                  <Text className={cn('shrink font-medium text-muted-foreground', compact ? 'text-[12px]' : 'text-[13px]')} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
                    {f.label}
                  </Text>
                  {!!f.note && (
                    <Text className="text-[11px] font-semibold text-saffron-strong" numberOfLines={1}>
                      {f.note}
                    </Text>
                  )}
                </View>
                <View className="min-w-0 flex-row items-baseline gap-1">
                  <Text
                    className={cn('shrink font-bold tabular-nums font-display', compact ? 'text-[24px] leading-7' : 'text-[30px] leading-9', f.value ? 'text-foreground' : 'text-muted-foreground/50')}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.5}
                  >
                    {f.value || '0'}
                  </Text>
                  {on && <View className={cn('w-0.5 self-center bg-saffron', compact ? 'h-5' : 'h-6')} />}
                  {/* the unit, unless the label already says it ("Girth (in)") */}
                  {!!f.unit && !f.label.includes(`(${f.unit})`) && <Text className="text-sm font-medium text-muted-foreground">{f.unit}</Text>}
                </View>
              </Pressable>
            );
          })}
        </View>

        {extra}

        <View className={cn('border-t border-border', compact ? 'flex-row items-center justify-between gap-2 pt-1.5' : 'gap-1 pt-3')}>
          {compact && !!shape && <CalcShape shape={shape} part={field.key} />}
          <Text
            className={cn('tabular-nums text-muted-foreground', compact ? 'flex-1 text-[12px]' : 'text-[13px]')}
            numberOfLines={compact ? 2 : undefined}
            adjustsFontSizeToFit={compact}
            minimumFontScale={0.75}
          >
            {formula}
          </Text>
          <Text
            className={cn('shrink font-bold tabular-nums text-foreground font-display', compact ? 'text-[26px] leading-8' : 'self-end text-[38px] leading-[44px]')}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.6}
            accessibilityLabel={`${result != null ? num3(result) : '0.000'} CFT`}
          >
            {result != null ? `= ${num3(result)}` : '0.000'}
            <Text className="text-base font-medium text-muted-foreground"> CFT</Text>
          </Text>
        </View>
        {!!problem && (
          <Text className="text-[13px] font-medium text-saffron-strong" accessibilityRole="alert">
            {problem}
          </Text>
        )}
      </View>

      {/* the keypad: three number columns, and a function column whose "=" is two keys tall */}
      <View className={cn('flex-row', compact ? 'gap-1.5' : 'gap-2')}>
        <View className={cn('flex-[3]', compact ? 'gap-1.5' : 'gap-2')}>
          {[
            ['7', '8', '9'],
            ['4', '5', '6'],
            ['1', '2', '3'],
          ].map((row) => (
            <View key={row[0]} className={cn('flex-row', compact ? 'gap-1.5' : 'gap-2', keyH)}>
              {row.map((k) => (
                <Key key={k} small={compact} label={k} a11y={k} onPress={() => press(k)} className={NUM_KEY} />
              ))}
            </View>
          ))}
          <View className={cn('flex-row', compact ? 'gap-1.5' : 'gap-2', keyH)}>
            <Key small={compact} label="0" a11y="0" onPress={() => press('0')} className={NUM_KEY} />
            <Key small={compact} label="." a11y="." onPress={() => press('.')} className={NUM_KEY} disabled={!!field.integer} />
            <Key label={fnText(t('calcClearAll'), compact ? 'text-[12px] text-center' : 'text-[14px] text-center')} a11y={t('calcClearAll')} onPress={clearAll} className={FN_KEY} />
          </View>
        </View>
        <View className={cn('flex-1', compact ? 'gap-1.5' : 'gap-2')}>
          <View className={keyH}>
            <Key label={<Icon name="delete" size={compact ? 22 : 26} colorClassName="accent-saffron-strong" />} a11y={t('delete')} onPress={() => press('back')} className={FN_KEY} />
          </View>
          <View className={keyH}>
            <Key label={fnText('C', compact ? 'text-[19px]' : 'text-[22px]')} a11y={t('clear')} onPress={() => press('clear')} className={FN_KEY} />
          </View>
          <View className="flex-1">
            <Key
              a11y={last ? saveLabel : t('next')}
              // never greyed out: while it can't save, it is a dashed orange outline, and a press moves to the empty box
              onPress={enter}
              className={!last ? FN_KEY : ready ? 'bg-saffron' : 'border-2 border-dashed border-saffron/60 bg-card'}
              label={
                last ? (
                  <View className="items-center">
                    <Text className={cn('font-bold', compact ? 'text-[28px] leading-8' : 'text-[34px] leading-9', ready ? 'text-saffron-foreground' : 'text-saffron-strong/70')}>=</Text>
                    <Text
                      className={cn('font-semibold', compact ? 'text-[12px]' : 'text-[13px]', ready ? 'text-saffron-foreground' : 'text-saffron-strong/70')}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.7}
                    >
                      {t('calcEquals')}
                    </Text>
                  </View>
                ) : (
                  <View className="items-center gap-0.5">
                    <Text className={cn('font-semibold text-saffron-strong', compact ? 'text-[14px]' : 'text-[16px]')} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
                      {t('next')}
                    </Text>
                    <Icon name="arrow-right" size={compact ? 18 : 20} colorClassName="accent-saffron-strong" />
                  </View>
                )
              }
            />
          </View>
        </View>
      </View>
    </View>
  );
}

/** Everything saved so far, newest on top, with Edit and Delete on each row and the total underneath. */
export function CalcTape({
  title,
  entries,
  total,
  empty,
  selectedKey,
  hideTotal,
  tapToEdit,
}: {
  title: string;
  entries: CalcEntry[];
  total: number;
  empty?: string;
  selectedKey?: string | null;
  /** no Total row under the list (the screen shows the total elsewhere) */
  hideTotal?: boolean;
  /**
   * no Edit / Delete buttons on the rows (more room for the numbers): a row is tapped to load it
   * into the calculator, where Delete sits in the "editing" bar
   */
  tapToEdit?: boolean;
}) {
  const t = useT();
  return (
    <View className="overflow-hidden rounded-3xl bg-card shadow-sm shadow-black/5">
      <View className="flex-row items-center justify-between gap-2 border-b border-border px-4 py-3">
        <View className="min-w-0 flex-1 flex-row flex-wrap items-baseline gap-x-2">
          <Text className={cn('font-semibold text-foreground', tapToEdit ? 'text-[16px]' : 'text-[15px]')} numberOfLines={1}>
            {title}
          </Text>
          {tapToEdit && entries.some((e) => e.onEdit) && <Text className="text-[12px] text-muted-foreground">{t('tapRowToChange')}</Text>}
        </View>
        <View className="min-w-7 items-center rounded-full bg-secondary px-2">
          <Text className="text-xs font-bold leading-6 tabular-nums text-foreground">{entries.length}</Text>
        </View>
      </View>
      {entries.length === 0 ? (
        <Text className="px-4 py-8 text-center text-sm text-muted-foreground">{empty ?? t('calcTapeEmpty')}</Text>
      ) : (
        entries.map((e, i) => (
          <Pressable
            key={e.key}
            onPress={e.onEdit}
            disabled={!e.onEdit}
            accessibilityHint={e.onEdit ? t('edit') : undefined}
            className={cn(
              'flex-row items-center gap-2 pl-4 pr-1.5 active:bg-secondary',
              tapToEdit ? 'min-h-[44px] py-1' : 'min-h-[52px] py-1.5',
              i < entries.length - 1 && 'border-b border-border',
              selectedKey === e.key ? 'bg-saffron-soft' : e.fresh && 'bg-success-soft',
            )}
          >
            <Text className={cn('font-semibold tabular-nums text-muted-foreground', tapToEdit ? 'w-9 text-[13px]' : 'w-10 text-[13px]')} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
              {e.no == null ? '—' : `#${e.no}`}
            </Text>
            <View className="flex-1">
              <Text className={cn('font-medium tabular-nums', tapToEdit ? 'text-[16px]' : 'text-[15px]', e.warn ? 'text-destructive' : 'text-foreground')} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
                {e.label}
              </Text>
              {!!e.sub && (
                <Text className={cn('text-[12px] font-medium', e.subTone === 'bad' ? 'text-destructive' : e.subTone === 'info' ? 'text-info' : 'text-muted-foreground')} numberOfLines={2}>
                  {e.sub}
                </Text>
              )}
            </View>
            <Text className={cn('shrink-0 font-bold tabular-nums', tapToEdit ? 'text-[16px]' : 'text-[15px]', e.strike ? 'text-muted-foreground line-through' : 'text-foreground', tapToEdit && 'pr-2.5')}>{num3(e.cft)}</Text>
            {e.onEdit && !tapToEdit && (
              <Pressable
                onPress={e.onEdit}
                accessibilityRole="button"
                accessibilityLabel={`${t('edit')} ${e.no == null ? '' : `#${e.no}`}`}
                className="h-10 w-10 items-center justify-center rounded-lg active:bg-secondary"
              >
                <Icon name="edit-2" size={17} colorClassName="accent-muted-foreground" />
              </Pressable>
            )}
            {e.onDelete && !tapToEdit && (
              <Pressable
                onPress={e.onDelete}
                accessibilityRole="button"
                accessibilityLabel={`${t('delete')} ${e.no == null ? '' : `#${e.no}`}`}
                className="h-10 w-10 items-center justify-center rounded-lg active:bg-destructive-soft"
              >
                <Icon name="trash-2" size={17} colorClassName="accent-destructive" />
              </Pressable>
            )}
          </Pressable>
        ))
      )}
      {!hideTotal && (
        <View className="flex-row items-baseline justify-between gap-3 border-t-2 border-border bg-secondary px-4 py-3">
          <Text className="text-sm font-semibold text-foreground">{t('total')}</Text>
          <Text className="text-xl font-bold tabular-nums text-foreground font-display">
            {num3(total)} <Text className="text-xs font-medium text-muted-foreground">CFT</Text>
          </Text>
        </View>
      )}
    </View>
  );
}

/**
 * The log being measured: a measuring line along the top (copper while Length is being typed) and
 * a dashed ring round its middle (copper while Girth is being typed).
 */
function LogDrawing({ length }: { length: boolean }) {
  const [line, wood, edge, accent] = useCSSVariable(['--color-input', '--color-saffron-soft', '--color-input', '--color-saffron']).map(String);
  return (
    <View className="items-center" accessible={false} importantForAccessibility="no-hide-descendants">
      <Svg width={300} height={96} viewBox="0 0 300 96">
        <Line x1={24} y1={8} x2={276} y2={8} stroke={length ? accent : line} strokeWidth={length ? 4 : 3} strokeLinecap="round" />
        <Rect x={22} y={24} width={256} height={56} rx={12} fill={wood} stroke={edge} strokeWidth={2.5} />
        <Ellipse cx={24} cy={52} rx={14} ry={28} fill={wood} stroke={edge} strokeWidth={2.5} />
        <Ellipse cx={150} cy={52} rx={10} ry={34} fill="none" stroke={length ? edge : accent} strokeWidth={length ? 2.5 : 3.5} strokeDasharray="6 5" />
      </Svg>
    </View>
  );
}

/** Wood colours for the drawings: the same in light and dark (it is wood, not the theme). */
const WOOD = {
  barkDark: '#4e3018',
  bark: '#8a5c33',
  barkLine: '#3f2612',
  cut: '#ebcf9d',
  ring: '#c99a62',
  pith: '#a8743f',
  top: '#ecd0a2',
  top2: '#e2bd86',
  front: '#d9aa6e',
  front2: '#c8955a',
  end: '#c38a52',
  grain: '#c99d68',
  grainDark: '#b07f48',
  endGrain: '#9c6a37',
  edge: '#8d6a45',
  stack: '#d9c3a3',
  /** the part being typed: a strong blue on a white halo — nothing on wood is blue, so it stands out on bark and plank alike */
  hi: '#1d6fe0',
  halo: '#ffffff',
};

/**
 * The small "what is measured" drawing beside the working (compact calculator), drawn like the real
 * thing: a log with bark and a cut end showing its rings; a sawn plank with grain on its faces and
 * end grain, a second piece under it. The part whose box is being typed into is drawn thick in
 * blue over a white halo (copper on wood was too hard to see).
 *   log    length: the measuring line along the top · girth: the dashed tape round the middle
 *   plank  t: the front upright edge · w: the slanted edge at the end · l: the long bottom edge ·
 *          pcs: the piece under it (how many)
 */
function CalcShape({ shape, part }: { shape: 'log' | 'plank'; part: string }) {
  const [quiet] = useCSSVariable(['--color-input']).map(String);
  const accent = WOOD.hi;
  const mark = (k: string, base: string, w = 1.6) => (part === k ? { stroke: WOOD.hi, strokeWidth: 3.2 } : { stroke: base, strokeWidth: w });
  /** the white halo under the part being typed (drawn first, wider) */
  const halo = (k: string) => (part === k ? { stroke: WOOD.halo, strokeWidth: 6 } : null);
  return (
    <View accessible={false} importantForAccessibility="no-hide-descendants">
      {shape === 'log' ? (
        <Svg width={68} height={38} viewBox="0 0 72 40">
          <Defs>
            <LinearGradient id="calcBark" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={WOOD.barkDark} />
              <Stop offset="0.45" stopColor={WOOD.bark} />
              <Stop offset="1" stopColor={WOOD.barkDark} />
            </LinearGradient>
          </Defs>
          {/* the length: a measuring line with end ticks */}
          {halo('length') && <Line x1={10} y1={4} x2={68} y2={4} strokeLinecap="round" {...halo('length')!} />}
          <Line x1={10} y1={4} x2={68} y2={4} strokeLinecap="round" {...mark('length', quiet, 1.8)} />
          <Line x1={10} y1={1} x2={10} y2={7} {...mark('length', quiet, 1.4)} />
          <Line x1={68} y1={1} x2={68} y2={7} {...mark('length', quiet, 1.4)} />
          {/* the log: bark, bark lines, the cut end with its rings */}
          <Path d="M10 11 H64 Q69 11 69 23 Q69 35 64 35 H10 Z" fill="url(#calcBark)" />
          <Path
            d="M18 15 q6 -1 12 0 M36 14.5 q8 -1 14 0.5 M24 20 q7 1 14 0 M44 21 q6 -1 12 0.5 M16 27 q8 1 15 0 M38 28 q7 -1 13 0 M26 32 q6 1 11 0 M50 31.5 q5 -1 11 0"
            stroke={WOOD.barkLine}
            strokeWidth={0.8}
            strokeLinecap="round"
            fill="none"
            opacity={0.8}
          />
          <Ellipse cx={10} cy={23} rx={7} ry={12} fill={WOOD.cut} stroke={WOOD.barkDark} strokeWidth={1.6} />
          <Ellipse cx={10} cy={23} rx={4.8} ry={8.4} fill="none" stroke={WOOD.ring} strokeWidth={0.8} />
          <Ellipse cx={10} cy={23} rx={2.6} ry={4.6} fill="none" stroke={WOOD.ring} strokeWidth={0.8} />
          <Ellipse cx={10} cy={23} rx={0.9} ry={1.4} fill={WOOD.pith} />
          {/* the girth: a tape round the middle */}
          {halo('girth') && <Ellipse cx={42} cy={23} rx={4.5} ry={14.5} fill="none" {...halo('girth')!} />}
          <Ellipse cx={42} cy={23} rx={4.5} ry={14.5} fill="none" strokeDasharray={part === 'girth' ? undefined : '3 2.5'} {...mark('girth', quiet, 1.8)} />
        </Svg>
      ) : (
        <Svg width={68} height={38} viewBox="0 0 72 40">
          <Defs>
            <LinearGradient id="calcTop" x1="0" y1="0" x2="1" y2="0">
              <Stop offset="0" stopColor={WOOD.top} />
              <Stop offset="1" stopColor={WOOD.top2} />
            </LinearGradient>
            <LinearGradient id="calcFront" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={WOOD.front} />
              <Stop offset="1" stopColor={WOOD.front2} />
            </LinearGradient>
          </Defs>
          {/* a second piece under it: how many */}
          <Polygon
            points="4,24 52,24 66,13 66,25 52,36 4,36"
            fill={part === 'pcs' ? accent : WOOD.stack}
            opacity={part === 'pcs' ? 0.55 : 0.6}
            stroke={part === 'pcs' ? accent : quiet}
            strokeWidth={part === 'pcs' ? 2.2 : 0.8}
          />
          {/* top face with grain */}
          <Polygon points="4,18 52,18 66,7 18,7" fill="url(#calcTop)" />
          <Path d="M10 15.5 q14 -1.5 28 0 t26 -1 M14 12 q12 1.2 24 0 t24 -0.6 M20 9.3 q10 -0.8 20 0 t20 0.2" stroke={WOOD.grain} strokeWidth={0.7} fill="none" />
          {/* front face with grain */}
          <Rect x={4} y={18} width={48} height={12} fill="url(#calcFront)" />
          <Path d="M6 22 q12 -1 22 0 t22 0.4 M6 26.5 q14 1 26 0 t18 -0.5" stroke={WOOD.grainDark} strokeWidth={0.7} fill="none" />
          {/* end grain */}
          <Polygon points="52,18 66,7 66,19 52,30" fill={WOOD.end} />
          <Path d="M53 27 q5 -6 12 -9 M53 23.5 q4 -4 9 -7 M56 29 q4 -5 9.5 -8" stroke={WOOD.endGrain} strokeWidth={0.7} fill="none" />
          {/* outline, then the three measured edges */}
          <Polygon points="4,18 52,18 66,7 66,19 52,30 4,30" fill="none" stroke={WOOD.edge} strokeWidth={0.9} strokeLinejoin="round" />
          <Line x1={52} y1={18} x2={52} y2={30} stroke={WOOD.edge} strokeWidth={0.9} />
          {halo('t') && <Line x1={4} y1={18} x2={4} y2={30} strokeLinecap="round" {...halo('t')!} />}
          <Line x1={4} y1={18} x2={4} y2={30} strokeLinecap="round" {...mark('t', WOOD.edge)} />
          {halo('w') && <Line x1={52} y1={18} x2={66} y2={7} strokeLinecap="round" {...halo('w')!} />}
          <Line x1={52} y1={18} x2={66} y2={7} strokeLinecap="round" {...mark('w', WOOD.edge)} />
          {halo('l') && <Line x1={4} y1={30} x2={52} y2={30} strokeLinecap="round" {...halo('l')!} />}
          <Line x1={4} y1={30} x2={52} y2={30} strokeLinecap="round" {...mark('l', WOOD.edge)} />
        </Svg>
      )}
    </View>
  );
}

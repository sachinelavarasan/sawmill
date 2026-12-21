/**
 * Bottom sheet for choosing a file export format (PDF, Excel / CSV, or Print)
 * plus an optional destructive action (e.g. Delete) separated cleanly below.
 * Built on AppBottomSheet so it matches every other sheet in TimberTrail.
 *
 * Cancel sits inline below the rows instead of in a sticky BottomSheetFooter so
 * nothing can ever be clipped or covered behind the Cancel button.
 */
import { forwardRef } from 'react';
import { View } from 'react-native';
import { useT } from '../lib/i18n';
import { AppBottomSheet, type SheetHandle } from './bottom-sheet';
import { Button, MenuGroup, MenuRow } from './ui';

export interface ShareFormatOption {
  label: string;
  subtitle?: string;
  icon: 'file-text' | 'file-spreadsheet' | 'printer';
  onPress: () => void;
}

export interface SheetDangerAction {
  label: string;
  subtitle?: string;
  onPress: () => void;
}

export const ShareFormatSheet = forwardRef<
  SheetHandle,
  {
    title: string;
    subtitle?: string;
    options: ShareFormatOption[];
    dangerAction?: SheetDangerAction;
    onClose: () => void;
  }
>(function ShareFormatSheet({ title, subtitle, options, dangerAction, onClose }, ref) {
  const t = useT();
  return (
    <AppBottomSheet
      ref={ref}
      variant="medium"
      title={title}
      subtitle={subtitle}
      showClose
    >
      <View className="gap-3 pb-2 pt-1">
        {options.length > 0 && (
          <MenuGroup>
            {options.map((opt, idx) => (
              <MenuRow
                key={opt.label}
                icon={opt.icon}
                title={opt.label}
                subtitle={opt.subtitle}
                last={idx === options.length - 1}
                onPress={() => {
                  onClose();
                  // Let the sheet start closing before opening the native share/print dialog.
                  setTimeout(opt.onPress, 120);
                }}
              />
            ))}
          </MenuGroup>
        )}
        {dangerAction && (
          <MenuGroup>
            <MenuRow
              icon="trash-2"
              tone="bad"
              title={dangerAction.label}
              subtitle={dangerAction.subtitle}
              last
              onPress={() => {
                onClose();
                setTimeout(dangerAction.onPress, 120);
              }}
            />
          </MenuGroup>
        )}
        <Button size="md" kind="secondary" title={t('cancel')} onPress={onClose} className="mt-1" />
      </View>
    </AppBottomSheet>
  );
});

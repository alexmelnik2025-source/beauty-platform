import { FormGroup } from '../FormScrollView';
import { useEffect, useRef, useState } from 'react';
import { Image, Platform, Text, TextInput, useWindowDimensions, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import type { BusinessApi } from '../api';
import { fill, type Dictionary } from '../i18n';
import type { DrinkDraft } from '../salon';
import { Button, colors, ErrorText } from '../ui';
import type { SalonDraft } from './SalonDraft';

// The section can unmount between edits. Each save supplies a new errors object.
const correctedPhotos = new WeakMap<Record<string, string>, Set<string>>();
const maxNameLength = 30;
let nextKey = 0;
export function DrinkMenuEditor({
  draft,
  t,
  api,
  busy,
  validate,
  errors,
  inlineError = (message) => message,
}: {
  draft: SalonDraft;
  t: Dictionary;
  api: BusinessApi;
  busy: boolean;
  validate: boolean;
  inlineError?: (message: string) => string;
  errors: Record<string, string>;
}) {
  const { width, fontScale } = useWindowDimensions();
  const wrap = Platform.OS === 'web' || width <= 320 || fontScale >= 1.5;
  const menu = draft.values.drinkMenu;
  const [confirm, setConfirm] = useState('');
  const picking = useRef<object | null>(null);
  useEffect(
    () => () => {
      picking.current = null;
    },
    [draft],
  );
  const [pickerError, setPickerError] = useState('');
  const s = t.salon;
  function update(key: string, change: Partial<DrinkDraft>) {
    if (
      change.photo !== undefined &&
      (errors[key] === s.drinkPhotoFormat ||
        (errors[key] === t.error.network &&
          menu.some((row) => row.key === key && row.photo !== undefined)))
    ) {
      const corrected = correctedPhotos.get(errors) ?? new Set<string>();
      corrected.add(key);
      correctedPhotos.set(errors, corrected);
    }
    draft.change(
      'drinkMenu',
      draft.values.drinkMenu.map((row) => (row.key === key ? { ...row, ...change } : row)),
    );
  }
  function move(index: number, delta: number) {
    const current = draft.values.drinkMenu;
    if (current[index]?.key !== menu[index]?.key || !current[index + delta]) return;
    const next = [...current];
    next.splice(index + delta, 0, ...next.splice(index, 1));
    draft.change('drinkMenu', next);
  }
  async function pick(key: string) {
    if (picking.current) return;
    const request = {};
    picking.current = request;
    setPickerError('');
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 0.7,
      });
      const asset = result.assets?.[0];
      if (picking.current === request && asset)
        update(key, { photo: { uri: asset.uri, mimeType: asset.mimeType } });
    } catch {
      if (picking.current === request) setPickerError(key);
    } finally {
      if (picking.current === request) picking.current = null;
    }
  }
  return (
    <View style={{ gap: 12 }}>
      <Text>{s.drinksOffered}</Text>
      {menu.map((row, i) => {
        const photo =
          row.photo === undefined ? row.photoUrl && api.absoluteUrl(row.photoUrl) : row.photo?.uri;
        const trimmed = row.name.trim();
        const duplicate = menu.some((other, index) => index !== i && other.name.trim() === trimmed);
        const name = trimmed ? (duplicate ? trimmed + ' · ' + (i + 1) : trimmed) : String(i + 1);
        const errorId = `drink-error-${row.key}`;
        const error = correctedPhotos.get(errors)?.has(row.key) ? undefined : errors[row.key];
        const photoOffline = error === t.error.network;
        const photoLabel = (photo ? s.changeDrinkPhoto : s.photoAdd) + ' · ' + name;
        const accessError = pickerError === row.key && s.photoNoAccess;
        const formatError = error === s.drinkPhotoFormat;
        const photoIssue = accessError || (formatError && error);
        const photoHint =
          accessError ||
          (photoOffline && t.error.network) ||
          (Platform.OS !== 'web' && formatError && error);
        const issue =
          validate && (!trimmed || trimmed.length > maxNameLength)
            ? s.drinkNameError
            : !photoOffline && !formatError && error;
        return (
          <View key={row.key} style={{ gap: 4 }}>
            {photo ? (
              <Image
                source={{ uri: photo }}
                accessibilityLabel={name}
                style={{ width: 48, height: 48, borderRadius: 6 }}
              />
            ) : null}
            <Text>{s.drinkName}</Text>
            <FormGroup>
              <TextInput
                accessibilityLabel={s.drinkName + ' ' + (i + 1)}
                editable={!busy}
                multiline={wrap}
                submitBehavior="blurAndSubmit"
                scrollEnabled={!wrap}
                maxLength={maxNameLength}
                aria-invalid={Boolean(issue)}
                aria-describedby={issue || (formatError && !accessError) ? errorId : undefined}
                accessibilityHint={issue || undefined}
                value={row.name}
                onChangeText={(name) => update(row.key, { name: name.replace(/[\r\n]+/g, ' ') })}
                style={{
                  minHeight: 44,
                  minWidth: 0,
                  ...Platform.select({ web: { fieldSizing: 'content' } }),
                  borderWidth: 1,
                  borderRadius: 6,
                  paddingHorizontal: 8,
                  borderColor: issue ? colors.danger : colors.line,
                }}
              />
              {issue ? <ErrorText nativeID={errorId}>! {issue}</ErrorText> : null}
            </FormGroup>
            {photoIssue ? (
              <ErrorText nativeID={issue ? undefined : errorId}>! {photoIssue}</ErrorText>
            ) : null}
            {photoOffline ? <ErrorText>{inlineError(t.error.network)}</ErrorText> : null}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
              <Button
                kind="secondary"
                disabled={busy}
                label={photo ? s.changeDrinkPhoto : s.photoAdd}
                a11yLabel={photoHint ? photoLabel + '. ' + photoHint : photoLabel}
                onPress={() => pick(row.key)}
              />
              {photo ? (
                <Button
                  kind="link"
                  disabled={busy}
                  label={t.staffProfile.photoRemove}
                  a11yLabel={t.staffProfile.photoRemove + ' · ' + name}
                  onPress={() => {
                    if (pickerError === row.key) setPickerError('');
                    update(row.key, { photo: null });
                  }}
                />
              ) : null}
              <Button
                kind="secondary"
                disabled={busy || i === 0}
                label="↑"
                a11yLabel={fill(t.services.up, { name })}
                onPress={() => move(i, -1)}
              />
              <Button
                kind="secondary"
                disabled={busy || i === menu.length - 1}
                label="↓"
                a11yLabel={fill(t.services.down, { name })}
                onPress={() => move(i, 1)}
              />
              <Button
                kind="link"
                disabled={busy}
                label={s.photoRemove}
                a11yLabel={s.photoRemove + ' · ' + name}
                onPress={() => setConfirm(row.key)}
              />
            </View>
            {confirm === row.key ? (
              <>
                <Text accessibilityLiveRegion="polite" role="alert">
                  {s.removeDrinkAsk} {name}
                </Text>
                <Button
                  disabled={busy}
                  label={s.photoRemoveYes}
                  onPress={() => {
                    draft.change(
                      'drinkMenu',
                      draft.values.drinkMenu.filter((r) => r.key !== row.key),
                    );
                    setConfirm('');
                  }}
                />
                <Button
                  kind="link"
                  disabled={busy}
                  label={t.services.cancel}
                  onPress={() => setConfirm('')}
                />
              </>
            ) : null}
          </View>
        );
      })}
      <Button
        kind="secondary"
        label={s.addDrink}
        disabled={busy || menu.length >= 12}
        onPress={() => {
          const current = draft.values.drinkMenu;
          if (current.length !== menu.length) return;
          // Browser drafts can outlive the module counter.
          let key: string;
          do {
            key = 'new-' + ++nextKey;
          } while (current.some((row) => row.key === key));
          draft.change('drinkMenu', [...current, { key, name: '', photoUrl: null }]);
        }}
      />
    </View>
  );
}

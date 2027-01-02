import { FormGroup } from '../FormScrollView';
import { useEffect, useRef, useState } from 'react';
import { Image, Text, TextInput, useWindowDimensions, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import type { BusinessApi } from '../api';
import { drinkEmoji } from '../drinkEmoji';
import { fill, type Dictionary } from '../i18n';
import type { DrinkDraft } from '../salon';
import { Button, colors, ErrorText, Pressable } from '../ui';
import { BottomSheet } from './SaveBar';
import type { SalonDraft } from './SalonDraft';
import { themedStyles } from '../theme';

// The section can unmount between edits. Each save supplies a new errors object.
const correctedPhotos = new WeakMap<Record<string, string>, Set<string>>();
const maxNameLength = 30;
let nextKey = 0;

/** The salon's drinks as tiles; a tap opens one of them. Everything waits for the save button. */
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
  const menu = draft.values.drinkMenu;
  const [openKey, setOpenKey] = useState<string | null>(null);
  const picking = useRef<object | null>(null);
  useEffect(
    () => () => {
      picking.current = null;
    },
    [draft],
  );
  const [pickerError, setPickerError] = useState('');
  const s = t.salon;
  const w = t.settings.questions;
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
  function add() {
    const current = draft.values.drinkMenu;
    if (current.length !== menu.length) return;
    // Browser drafts can outlive the module counter.
    let key: string;
    do {
      key = 'new-' + ++nextKey;
    } while (current.some((row) => row.key === key));
    draft.change('drinkMenu', [...current, { key, name: '', photoUrl: null }]);
    setOpenKey(key);
  }
  function remove(key: string) {
    draft.change(
      'drinkMenu',
      draft.values.drinkMenu.filter((row) => row.key !== key),
    );
    setOpenKey(null);
  }
  function close() {
    // A tile added by mistake leaves nothing behind.
    const row = draft.values.drinkMenu.find((item) => item.key === openKey);
    if (row && !row.id && !row.name.trim() && !row.photo) remove(row.key);
    else setOpenKey(null);
  }

  function details(row: DrinkDraft, i: number) {
    const photo =
      row.photo === undefined ? row.photoUrl && api.absoluteUrl(row.photoUrl) : row.photo?.uri;
    const trimmed = row.name.trim();
    const duplicate = menu.some((other, index) => index !== i && other.name.trim() === trimmed);
    const name = trimmed ? (duplicate ? trimmed + ' · ' + (i + 1) : trimmed) : w.newDrink;
    const error = correctedPhotos.get(errors)?.has(row.key) ? undefined : errors[row.key];
    const photoOffline = error === t.error.network;
    const formatError = error === s.drinkPhotoFormat;
    const accessError = pickerError === row.key && s.photoNoAccess;
    const nameIssue =
      validate && (!trimmed || trimmed.length > maxNameLength)
        ? s.drinkNameError
        : !photoOffline && !formatError && error;
    return {
      photo,
      name,
      nameIssue: nameIssue || undefined,
      photoIssue: accessError || (formatError && error) || undefined,
      photoOffline,
    };
  }

  const openIndex = menu.findIndex((row) => row.key === openKey);
  const openRow = menu[openIndex];
  const open = openRow && details(openRow, openIndex);
  const broken = menu
    .map((row, i) => ({ row, ...details(row, i) }))
    .filter((item) => item.nameIssue || item.photoIssue || item.photoOffline);
  const tile = [styles.tile, (fontScale >= 1.5 || width < 300) && styles.wideTile];
  // «Cappuccino» stays in one piece on the narrowest phones.
  const nameStyle = [styles.name, width < 360 && { fontSize: 12 }];
  return (
    <View style={{ gap: 10, marginTop: 12 }}>
      <View style={styles.tiles}>
        {menu.map((row, i) => {
          const { photo, name } = details(row, i);
          const bad = broken.some((item) => item.row.key === row.key);
          return (
            <View key={row.key} style={tile}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={w.drink + ': ' + name}
                disabled={busy}
                onPress={() => setOpenKey(row.key)}
                style={[styles.face, bad && { borderColor: colors.danger }]}
              >
                {photo ? (
                  <Image source={{ uri: photo }} aria-hidden style={styles.photo} />
                ) : (
                  <Text aria-hidden style={[{ color: colors.text }, styles.emoji]}>
                    {drinkEmoji(row.name)}
                  </Text>
                )}
                <Text style={[{ color: colors.text }, nameStyle]}>{name}</Text>
              </Pressable>
            </View>
          );
        })}
        {menu.length < 12 ? (
          <View style={tile}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={s.addDrink}
              disabled={busy}
              onPress={add}
              style={[styles.face, styles.add]}
            >
              <Text aria-hidden style={styles.plus}>
                +
              </Text>
              <Text style={[nameStyle, { color: colors.muted }]}>{w.add}</Text>
            </Pressable>
          </View>
        ) : null}
      </View>
      {open
        ? null
        : broken.map(({ row, name, nameIssue, photoIssue, photoOffline }) => {
            const text =
              nameIssue ?? photoIssue ?? (photoOffline ? inlineError(t.error.network) : '');
            return text ? (
              <ErrorText key={row.key}>
                ! {name}: {text}
              </ErrorText>
            ) : null;
          })}
      {openRow && open ? (
        <BottomSheet title={w.drink} closeLabel={t.settings.close} busy={busy} onClose={close}>
          <FormGroup style={{ gap: 6 }}>
            <Text style={styles.label}>{s.drinkName}</Text>
            <TextInput
              accessibilityLabel={s.drinkName}
              editable={!busy}
              autoFocus={!openRow.id && !openRow.name}
              maxLength={maxNameLength}
              aria-invalid={Boolean(open.nameIssue)}
              aria-describedby={open.nameIssue ? 'drink-name-error' : undefined}
              accessibilityHint={open.nameIssue}
              value={openRow.name}
              onChangeText={(name) => update(openRow.key, { name: name.replace(/[\r\n]+/g, ' ') })}
              onSubmitEditing={close}
              style={[styles.input, open.nameIssue && { borderColor: colors.danger }]}
            />
            {open.nameIssue ? (
              <ErrorText nativeID="drink-name-error">! {open.nameIssue}</ErrorText>
            ) : null}
          </FormGroup>
          <View style={styles.row}>
            <View style={styles.preview}>
              {open.photo ? (
                <Image
                  source={{ uri: open.photo }}
                  accessibilityLabel={open.name}
                  style={styles.previewPhoto}
                />
              ) : (
                <Text aria-hidden style={[{ color: colors.text }, styles.emoji]}>
                  {drinkEmoji(openRow.name)}
                </Text>
              )}
            </View>
            <View style={{ flex: 1, gap: 4 }}>
              <Button
                kind="secondary"
                disabled={busy}
                label={open.photo ? s.changeDrinkPhoto : w.addPhoto}
                onPress={() => pick(openRow.key)}
              />
              {open.photo ? (
                <Button
                  kind="link"
                  compact
                  disabled={busy}
                  label={t.staffProfile.photoRemove}
                  onPress={() => {
                    if (pickerError === openRow.key) setPickerError('');
                    update(openRow.key, { photo: null });
                  }}
                />
              ) : null}
            </View>
          </View>
          {open.photoIssue ? <ErrorText>! {open.photoIssue}</ErrorText> : null}
          {open.photoOffline ? <ErrorText>{inlineError(t.error.network)}</ErrorText> : null}
          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Button
                kind="secondary"
                disabled={busy || openIndex === 0}
                label={w.up}
                a11yLabel={fill(t.services.up, { name: open.name })}
                onPress={() => move(openIndex, -1)}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Button
                kind="secondary"
                disabled={busy || openIndex === menu.length - 1}
                label={w.down}
                a11yLabel={fill(t.services.down, { name: open.name })}
                onPress={() => move(openIndex, 1)}
              />
            </View>
          </View>
          <Button label={t.settings.done} disabled={busy} onPress={close} />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={w.remove}
            disabled={busy}
            onPress={() => remove(openRow.key)}
            style={styles.remove}
          >
            <Text style={styles.removeText}>{w.remove}</Text>
          </Pressable>
        </BottomSheet>
      ) : null}
    </View>
  );
}

const styles = themedStyles(() => ({
  tiles: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4, rowGap: 8 },
  tile: { width: '33.333%', paddingHorizontal: 4 },
  wideTile: { width: '50%' },
  face: {
    minHeight: 96,
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 6,
    paddingHorizontal: 2,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 14,
    backgroundColor: colors.card,
  },
  add: { borderStyle: 'dashed' },
  plus: { fontSize: 26, lineHeight: 34, color: colors.ink },
  emoji: { fontSize: 32, lineHeight: 40 },
  photo: { width: 40, height: 40, borderRadius: 10 },
  name: {
    maxWidth: '100%',
    fontSize: 13,
    fontWeight: '600',
    color: colors.ink,
    textAlign: 'center',
  },
  label: { fontSize: 14, color: colors.muted },
  input: {
    minHeight: 50,
    minWidth: 0,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 14,
    fontSize: 16,
    color: colors.ink,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  preview: {
    width: 64,
    height: 64,
    borderRadius: 14,
    backgroundColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  previewPhoto: { width: 64, height: 64 },
  remove: { minHeight: 46, alignItems: 'center', justifyContent: 'center' },
  removeText: { fontSize: 16, fontWeight: '600', color: colors.danger },
}));

import { type ComponentRef, memo, type ReactNode, useEffect, useRef, useState } from 'react';
import {
  Image,
  Modal,
  Platform,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { PublicLocation } from './api';
import { API_URL } from './config';
import type { Dictionary } from './i18n';
import { Button, Pressable, colors } from './ui';
import { useTheme } from './theme';

const ViewerContainer = Platform.OS === 'ios' ? SafeAreaView : View;

type Staff = PublicLocation['staff'][number];

export function hasPhotoUrl(url: unknown): url is string {
  // Photos are paths relative to the API root, including when API_URL is empty on web.
  return typeof url === 'string' && /^\/[^/\\\s?#][^\\\s]*$/.test(url);
}

export const PhotoThumbnail = memo(function PhotoThumbnail({
  url,
  size,
  label,
  width,
  unavailable,
  viewerLoaded,
}: {
  url: string;
  size: 'service' | 'work' | 'salon';
  label?: string;
  width?: number;
  unavailable?: string;
  viewerLoaded?: boolean;
}) {
  useTheme();
  const container = useRef<ComponentRef<typeof View>>(null);
  const [visible, setVisible] = useState(false);
  const [failedUrl, setFailedUrl] = useState('');
  useEffect(() => {
    if (!container.current || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setVisible(true);
        observer.disconnect();
      }
    });
    // Both React Native's host view and the web view implement the observer's Element interface.
    observer.observe(container.current as unknown as Element);
    return () => observer.disconnect();
  }, []);
  // The full-size viewer uses the same URL and can recover after a network failure.
  useEffect(() => {
    if (viewerLoaded) setFailedUrl('');
  }, [viewerLoaded]);
  if (!hasPhotoUrl(url) || failedUrl === url) {
    return unavailable ? (
      <View
        style={[
          styles[size],
          size === 'work' && { height: 'auto', minHeight: styles.work.height },
          width !== undefined && { width },
          { alignItems: 'center', justifyContent: 'center' },
        ]}
      >
        <Text
          accessibilityLabel={label ? label + ', ' + unavailable : undefined}
          style={{ color: colors.plain, width: '100%', textAlign: 'center' }}
        >
          {unavailable}
        </Text>
      </View>
    ) : null;
  }
  return (
    <View
      ref={container}
      collapsable={false}
      style={[styles[size], width !== undefined && { width }]}
      accessible={!!label}
      accessibilityRole={label ? 'image' : undefined}
      accessibilityLabel={label}
    >
      {visible ? (
        <Image
          accessible={false}
          source={{ uri: API_URL + url }}
          onError={() => setFailedUrl(url)}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
    </View>
  );
});

export const StaffPortfolio = memo(function StaffPortfolio({
  staff,
  t,
  report,
}: {
  staff: Pick<Staff, 'displayName' | 'portfolio'>;
  t: Dictionary['salon'];
  /** N97: what reports the opened work. */
  report?: (photoId: string) => ReactNode;
}) {
  useTheme();
  const [active, setActive] = useState<number | null>(null);
  const [result, setResult] = useState<{ url: string; loaded: boolean }>();
  const touch = useRef({ x: 0, y: 0 });
  if (!Array.isArray(staff.portfolio)) return null;
  const works = staff.portfolio
    .filter((work) => hasPhotoUrl(work?.url))
    .map((work) => ({
      ...work,
      caption: typeof work.caption === 'string' ? work.caption.trim() : '',
      serviceName: typeof work.serviceName === 'string' ? work.serviceName.trim() : '',
    }));
  if (!works.length) return null;
  const photo = active === null ? undefined : works[active];
  const move = (delta: number) => {
    setResult(undefined);
    setActive((index) =>
      index === null ? null : Math.max(0, Math.min(works.length - 1, index + delta)),
    );
  };
  return (
    <View style={{ gap: 6 }}>
      <Text role="heading" aria-level={3} style={{ color: colors.plain, fontWeight: '600' }}>
        {t.portfolio}
      </Text>
      <ScrollView horizontal contentContainerStyle={{ gap: 8 }}>
        {works.map((work, index) => (
          <Pressable
            key={work.id}
            accessibilityRole="button"
            accessibilityLabel={[
              staff.displayName,
              work.caption,
              work.serviceName,
              `${index + 1}/${works.length}`,
            ]
              .filter(Boolean)
              .join(', ')}
            onPress={() => {
              setResult(undefined);
              setActive(index);
            }}
            style={{ width: 108, gap: 2 }}
          >
            <PhotoThumbnail
              size="work"
              url={work.url}
              viewerLoaded={result?.url === work.url && result.loaded}
              unavailable={active === null ? t.photoUnavailable : undefined}
            />
            <Text style={{ color: colors.plain }}>{work.caption}</Text>
            <Text style={{ color: colors.muted }}>{work.serviceName}</Text>
          </Pressable>
        ))}
      </ScrollView>
      {photo && active !== null ? (
        <Modal visible onRequestClose={() => setActive(null)}>
          <ViewerContainer style={{ flex: 1, backgroundColor: colors.card, padding: 12, gap: 8 }}>
            <Button kind="secondary" label={t.closePhoto} onPress={() => setActive(null)} />
            <View
              style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}
              onTouchStart={(e) => {
                touch.current = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY };
              }}
              onTouchEnd={(e) => {
                const dx = e.nativeEvent.pageX - touch.current.x;
                if (
                  Math.abs(dx) > 50 &&
                  Math.abs(dx) > Math.abs(e.nativeEvent.pageY - touch.current.y)
                )
                  move(dx < 0 ? 1 : -1);
              }}
            >
              {result?.url === photo.url && !result.loaded ? (
                <Text style={{ color: colors.plain }}>{t.photoUnavailable}</Text>
              ) : (
                <Image
                  key={photo.id}
                  accessible
                  source={{ uri: API_URL + photo.url }}
                  resizeMode="contain"
                  accessibilityLabel={photo.caption || staff.displayName}
                  style={StyleSheet.absoluteFill}
                  onLoad={() => setResult({ url: photo.url, loaded: true })}
                  onError={() => setResult({ url: photo.url, loaded: false })}
                />
              )}
            </View>
            <ScrollView key={photo.id} style={{ maxHeight: '35%', flexGrow: 0 }}>
              <Text style={{ color: colors.plain }} accessibilityLiveRegion="polite">
                {[photo.caption, photo.serviceName, `${active + 1}/${works.length}`]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
            </ScrollView>
            {/* In its own box: the key of the caption above must not meet the same one here. */}
            {report && <View>{report(photo.id)}</View>}
            {works.length > 1 ? (
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <Button
                  kind="secondary"
                  label="‹"
                  a11yLabel={t.previousPhoto}
                  disabled={active === 0}
                  onPress={() => move(-1)}
                />
                <Button
                  kind="secondary"
                  label="›"
                  a11yLabel={t.nextPhoto}
                  disabled={active === works.length - 1}
                  onPress={() => move(1)}
                />
              </View>
            ) : null}
          </ViewerContainer>
        </Modal>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  service: { width: 44, height: 44, borderRadius: 6, overflow: 'hidden' },
  work: { width: 108, height: 108, borderRadius: 8, overflow: 'hidden' },
  salon: { width: '100%', height: 210, overflow: 'hidden' },
});

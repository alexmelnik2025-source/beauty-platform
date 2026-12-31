import * as Native from 'react-native';
import { DICTIONARIES } from './i18n';
import { isShareCancellation } from './share';

/** The little of the browser's document used here (the app's types are React Native's). */
interface BrowserDocument {
  hidden?: boolean;
  querySelectorAll?(selector: string): ArrayLike<{
    getAttribute(name: string): string | null;
    closest(selector: string): { getAttribute(name: string): string | null } | null;
    getClientRects(): ArrayLike<unknown>;
  }>;
  createElement(tag: 'a'): { href: string; download: string; click(): void; remove(): void };
  body: { append(node: unknown): void };
}

// The pager keeps inactive tabs mounted, and the wallet hides settings with display:none.
function hiddenExport(doc: BrowserDocument) {
  if (doc.hidden) return true;
  const buttons = doc.querySelectorAll?.('[role="tabpanel"] [role="button"][aria-busy="true"]');
  if (!buttons) return false;
  return Array.from(buttons).some((button) => {
    const label = button.getAttribute('aria-label');
    const panel = button.closest('[role="tabpanel"]')?.getAttribute('aria-label');
    const matches = Object.values(DICTIONARIES).some(
      (t) => panel === t.visits.profile && (label === t.visits.downloadData || label === t.retry),
    );
    return matches && (button.closest('[aria-hidden="true"]') || !button.getClientRects().length);
  });
}

/**
 * Task 97 — hands the "Download my data" file to the client. In the browser (the web version of
 * the app) the JSON file downloads, as on the site; on a phone the system share sheet opens with
 * the data, so the client saves it to Files / Drive or sends it by email — no extra native module.
 */
export async function saveMyData(
  json: string,
  fileName: string,
  title: string,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) return;
  if (Native.Platform.OS === 'web') {
    const doc = (globalThis as unknown as { document: BrowserDocument }).document;
    if (hiddenExport(doc)) return;
    const a = doc.createElement('a');
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    try {
      a.href = url;
      a.download = fileName;
      doc.body.append(a);
      a.click();
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      a.remove();
    }
    return;
  }
  const state = 'AppState' in Native && Native.AppState.currentState;
  if (state === 'background' || state === 'inactive') return;
  try {
    await Native.Share.share({ title, message: json }, { subject: fileName, dialogTitle: title });
  } catch (error) {
    if (!isShareCancellation(error)) throw error;
  }
}

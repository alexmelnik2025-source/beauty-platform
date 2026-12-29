import { Platform, Share } from 'react-native';
import type { CsvShareTools, TextShareTools } from '../share';

/**
 * What this platform can do with the CSV: save the file in a browser, the share sheet on a phone.
 * Task 334: the same for the client's data as JSON (`application/json`).
 */
export function csvTools(type = 'text/csv;charset=utf-8'): CsvShareTools {
  const isCsv = type.split(';')[0]?.trim().toLowerCase() === 'text/csv';
  if (Platform.OS !== 'web') {
    return {
      async native(content) {
        // shareCsv strips the UTF-8 mark before opening the share sheet.
        if (isCsv && !content.message.trim()) throw new Error('Empty CSV export');
        try {
          return await Share.share(content);
        } catch (error) {
          if (
            typeof error === 'object' &&
            error !== null &&
            'name' in error &&
            error.name === 'AbortError'
          ) {
            return { action: 'dismissedAction' };
          }
          throw error;
        }
      },
    };
  }
  return {
    download: (fileName, csv) => {
      // BusinessApi adds a UTF-8 mark even to a 204 response. A real export has a header.
      if (isCsv && csv.startsWith('\uFEFF') && !csv.trim()) throw new Error('Empty CSV export');
      const a = document.createElement('a');
      const url = URL.createObjectURL(new Blob([csv], { type }));
      try {
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        a.remove();
      }
    },
  };
}

/**
 * Task 474: a text (the order for the supplier) — the share sheet on a phone; in the web preview
 * the browser's share menu or the clipboard (as the day plan, task 351).
 */
export function orderShareTools(): TextShareTools {
  if (Platform.OS !== 'web') {
    return { native: (c) => Share.share({ message: c.message, title: c.title }) };
  }
  const nav = typeof navigator === 'undefined' ? undefined : navigator;
  return {
    webShare: nav?.share ? (data) => nav.share(data) : undefined,
    copy: nav?.clipboard ? (text) => nav.clipboard.writeText(text) : undefined,
  };
}

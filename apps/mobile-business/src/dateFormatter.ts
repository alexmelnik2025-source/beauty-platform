// Keep just the last formatter per style. A salon or language change replaces it.
// Always format the supplied instant, including when a screen stays open overnight.
export function dateFormatter(options: Intl.DateTimeFormatOptions) {
  let last: { locale: string; timeZone: string; format: Intl.DateTimeFormat } | undefined;
  return (locale: string, timeZone: string) => {
    if (!last || last.locale !== locale || last.timeZone !== timeZone) {
      last = {
        locale,
        timeZone,
        format: new Intl.DateTimeFormat(locale, { ...options, timeZone }),
      };
    }
    return last.format;
  };
}

// Keep browser references for comparison tests before matching Hermes on iPhone.
export const BrowserPluralRules = Intl.PluralRules;
export const browserNumberParts = Intl.NumberFormat.prototype.formatToParts;

Reflect.deleteProperty(Intl.NumberFormat.prototype, 'formatToParts');
Reflect.deleteProperty(Intl, 'PluralRules');
Reflect.deleteProperty(Intl, 'RelativeTimeFormat');
Reflect.deleteProperty(Intl, 'DisplayNames');

import { test } from '@playwright/test';
import { useAuditPreview } from './audit-business';
import { clientScenarios } from './n122-client';
import { visitScenarios } from './n122-visits';
import { stockScenarios } from './n122-stock';
import { voucherScenarios, tillScenarios } from './n122-money';

const url = useAuditPreview();

for (const locale of ['pl', 'de'] as const)
  for (const width of [320, 390])
    for (const colorScheme of ['light', 'dark'] as const)
      test.describe(`${locale} ${width} ${colorScheme}`, () => {
        test.use({ locale, viewport: { width, height: 800 }, isMobile: true, colorScheme });
        clientScenarios(locale);
        visitScenarios(locale, url);
        stockScenarios(locale, url);
        voucherScenarios(locale, url);
        tillScenarios(locale, url);
      });

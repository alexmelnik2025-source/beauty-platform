import { expect, it } from '@jest/globals';
import { reportLabels } from '../src/screens/reportLabels';

it('describes the absence of any upcoming booking in the Polish overdue client hint', () => {
  expect(reportLabels.pl.overdueClientsHint).toContain('bez kolejnej rezerwacji');
});

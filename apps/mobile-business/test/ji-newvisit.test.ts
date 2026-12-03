import { checkRequests } from './support/apiRequests';

checkRequests('existing customer booking in a large salon', 'pl', [
  {
    name: 'looks up only the first twenty matches',
    path: '/v1/organizations/org/customers?limit=20&search=Klient+2000',
    method: 'GET',
    call: (api) => api.customers('org', 'Klient 2000', 20),
  },
]);

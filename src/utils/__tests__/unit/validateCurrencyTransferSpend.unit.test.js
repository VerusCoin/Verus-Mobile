import {validateCurrencyTransferSpend} from '../../api/channels/vrpc/requests/validateCurrencyTransferSpend';

const approve = (change, transferFee = '4') => {
  const validation = {
    in: {token: '120', reserve: '15', native: '16'},
    change,
    sent: {},
    fees: {},
  };
  const deltas = validateCurrencyTransferSpend({
    validation, currency: 'token', satoshis: '100', systemId: 'native',
    transferFees: {reserve: transferFee}, parentFee: '10',
  });

  return {validation, deltas};
};

test('charges the parent fee in native coins and the quoted transfer fee in reserves', () => {
  const {validation, deltas} = approve({token: '20', reserve: '11', native: '6'});

  expect(validation.fees).toEqual({token: '0', reserve: '4', native: '10'});
  expect(validation.sent).toEqual({token: '100', reserve: '0', native: '0'});
  expect(deltas.get('native').toFixed()).toBe('-10');
});

test.each([
  {token: '19', reserve: '11', native: '6'},
  {token: '20', reserve: '10', native: '6'},
  {token: '20', reserve: '11', native: '5'},
])('rejects missing change in any currency', change => {
  expect(() => approve(change)).toThrow(/approved fee/);
});

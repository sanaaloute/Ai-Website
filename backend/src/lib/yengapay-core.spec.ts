import {
  computeYengaPayWebhookHash,
  extractRawStatus,
  normalizePhoneBf,
  normalizeYengaPayStatus,
  parseYengaPayWebhook,
  verifyYengaPayWebhookHash,
  formatXof,
} from './yengapay-core';
import { paymentAmountMatches } from '@/modules/payments/yengapay-billing.service';

describe('YengaPay core contract', () => {
  const secret = 'whsec_test_secret_123456';
  const officialPayload = {
    transId: 'YP20241021.1251.58962478',
    apiEnv: 'prod',
    paymentStatus: 'DONE',
    projectId: '70038',
    paymentIntentId: 'cm0qobvl10001s6018w5ppwj8',
    paymentSource: 'MoovMoneyAPI',
    paymentSourceTransactionID: 'MROR210906.1209.F03610',
    paymentAmount: 195,
    paymentFees: 5,
    paymentGrossAmount: 200,
    reference: 'ORDER-123',
    currency: 'XOF',
  };

  it('verifies HMAC-SHA256 of the exact raw bytes and rejects tampering', () => {
    const raw = Buffer.from(JSON.stringify(officialPayload), 'utf8');
    const hash = computeYengaPayWebhookHash(secret, raw);
    expect(verifyYengaPayWebhookHash(secret, raw, hash)).toBe(true);
    expect(verifyYengaPayWebhookHash(secret, raw, hash.toUpperCase())).toBe(true);
    expect(verifyYengaPayWebhookHash(secret, Buffer.from(JSON.stringify({ ...officialPayload, reference: 'HACK' })), hash)).toBe(false);
    expect(verifyYengaPayWebhookHash('wrong-secret', raw, hash)).toBe(false);
    expect(verifyYengaPayWebhookHash(secret, raw, '')).toBe(false);
    expect(verifyYengaPayWebhookHash(secret, raw, 'not-hex')).toBe(false);
  });

  it('parses payment.success payloads and computes gross vs net fees correctly', () => {
    const raw = Buffer.from(JSON.stringify(officialPayload), 'utf8');
    const event = parseYengaPayWebhook('payment.success', raw);
    expect(event.kind).toBe('payment');
    expect(event.status).toBe('paid');
    expect(event.grossAmount).toBe(200);
    expect(event.netAmount).toBe(195);
    expect(event.fees).toBe(5);
    expect(event.paymentSource).toBe('MoovMoneyAPI');
    expect(event.operatorTransactionId).toBe('MROR210906.1209.F03610');
    expect(event.transId).toBe('YP20241021.1251.58962478');
  });

  it('classifies payout webhooks separately so they never touch payin orders', () => {
    const raw = Buffer.from(JSON.stringify({ id: 'YPPO123', status: 'SUCCESS', amount: 100 }), 'utf8');
    const event = parseYengaPayWebhook('payout.success', raw);
    expect(event.kind).toBe('payout');
  });

  it('reads transactionStatus on PaymentIntent responses and paymentStatus on webhooks', () => {
    expect(extractRawStatus({ transactionStatus: 'PENDING' })).toBe('PENDING');
    expect(extractRawStatus({ paymentStatus: 'DONE', transactionStatus: 'PENDING' })).toBe('DONE');
    expect(normalizeYengaPayStatus('DONE')).toBe('paid');
    expect(normalizeYengaPayStatus('CANCELLED')).toBe('cancelled');
    expect(normalizeYengaPayStatus('mystery')).toBe('');
  });

  it('accepts fee-on-merchant or fee-on-buyer amounts but rejects underpayment', () => {
    expect(paymentAmountMatches(200, 200, 195)).toBe(true); // fees paid by merchant
    expect(paymentAmountMatches(200, 205, 200)).toBe(true); // fees paid by buyer
    expect(paymentAmountMatches(200, 190, 185)).toBe(false); // underpaid
    expect(paymentAmountMatches(200, null, null)).toBe(true); // HMAC-authenticated without amounts
  });

  it('normalizes Burkinabè phone numbers to +226 E.164', () => {
    expect(normalizePhoneBf('70 12 34 56')).toBe('+22670123456');
    expect(normalizePhoneBf('+226 70 12 34 56')).toBe('+22670123456');
    expect(normalizePhoneBf('00226 70 12 34 56')).toBe('+22670123456');
    expect(normalizePhoneBf('70 12')).toBeNull();
    expect(normalizePhoneBf('abcdefgh')).toBeNull();
  });

  it('formats XOF amounts in French without decimals', () => {
    expect(formatXof(5000)).toBe('5 000 FCFA');
    expect(formatXof(15000)).toBe('15 000 FCFA');
  });
});

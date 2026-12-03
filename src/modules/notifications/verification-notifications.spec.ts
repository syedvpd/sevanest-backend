import { notificationContent, notificationDedupeKey, routeFor } from './notifications.service';

describe('verification notification identity, audience and routing', () => {
  const params = {
    workerId: 'worker-one',
    checkId: 'check-one',
    recheckCycle: '2026-12-03:approval-one',
    checkType: 'IDENTITY',
  };
  const template = {
    title: 'Re-check due',
    body: 'Your {{checkType}} verification is due for a re-check.',
  };
  it('deduplicates a reminder independently of outbox ID and distinguishes recipient, check, worker, cycle and channel', () => {
    const key = notificationDedupeKey(
      'outbox-one',
      'RECHECK_DUE',
      params,
      'recipient-one',
      'IN_APP',
    );
    expect(
      notificationDedupeKey('outbox-two', 'RECHECK_DUE', params, 'recipient-one', 'IN_APP'),
    ).toBe(key);
    for (const changed of [
      { ...params, workerId: 'worker-two' },
      { ...params, checkId: 'check-two' },
      { ...params, recheckCycle: '2026-12-04:approval-two' },
    ]) {
      expect(
        notificationDedupeKey('outbox-one', 'RECHECK_DUE', changed, 'recipient-one', 'IN_APP'),
      ).not.toBe(key);
    }
    expect(
      notificationDedupeKey('outbox-one', 'RECHECK_DUE', params, 'recipient-two', 'IN_APP'),
    ).not.toBe(key);
    expect(
      notificationDedupeKey('outbox-one', 'RECHECK_DUE', params, 'recipient-one', 'PUSH'),
    ).not.toBe(key);
  });
  it('preserves existing identity for other events and legacy reminders lacking cycle identifiers', () => {
    expect(
      notificationDedupeKey('o', 'RECHECK_DUE', { checkType: 'IDENTITY' }, 'u', 'IN_APP'),
    ).toBe('o:u:IN_APP');
    expect(notificationDedupeKey('o', 'BOOKING_CONFIRMED', params, 'u', 'IN_APP')).toBe(
      'o:u:IN_APP',
    );
  });
  it('uses executive copy without changing worker reminder copy', () => {
    const executive = notificationContent(template, 'RECHECK_DUE', {
      ...params,
      audience: 'ADMIN',
    });
    expect(executive.body).toContain("worker's IDENTITY");
    expect(executive.body).not.toContain('Your');
    expect(
      notificationContent(template, 'RECHECK_DUE', { ...params, audience: 'WORKER' }).body,
    ).toBe('Your IDENTITY verification is due for a re-check.');
  });
  it('distinguishes updated documents and preserves configured text for initial submissions and other events', () => {
    expect(
      notificationContent(template, 'DOCUMENTS_SUBMITTED', {
        ...params,
        submissionType: 'RESUBMISSION',
      }).body,
    ).toContain('Updated documents');
    expect(
      notificationContent(template, 'DOCUMENTS_SUBMITTED', { ...params, submissionType: 'INITIAL' })
        .body,
    ).toBe('Your IDENTITY verification is due for a re-check.');
    expect(notificationContent(null, 'CHECK_SUBMITTED', params)).toEqual({ title: null, body: '' });
  });
  it.each(['DOCUMENTS_SUBMITTED', 'CHECK_SUBMITTED', 'RECHECK_DUE'])(
    'routes %s to the worker verification record',
    (event) => {
      expect(routeFor(params, event)).toEqual({ type: 'verification', id: params.workerId });
    },
  );
});

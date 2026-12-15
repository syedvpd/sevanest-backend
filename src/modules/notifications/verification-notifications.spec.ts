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

  it('distinguishes WORKER_DECLINED rejection vs timeout and preserves legacy fallback', () => {
    const legacy = { title: 'Worker unavailable', body: 'The matched worker is not available.' };
    expect(notificationContent(legacy, 'WORKER_DECLINED', { bookingId: 'b-1' })).toEqual(legacy);

    const timeout = notificationContent(legacy, 'WORKER_DECLINED', {
      bookingId: 'b-1',
      bookingReference: '#725DB7',
      startDate: '2026-11-07',
      declineKind: 'TIMEOUT',
    });
    expect(timeout.title).toBe('Worker did not respond in time');
    expect(timeout.body).toContain('#725DB7');
    expect(timeout.body).toContain('7 Nov 2026');
    expect(timeout.body).toContain('did not respond in time');

    const rejected = notificationContent(legacy, 'WORKER_DECLINED', {
      bookingId: 'b-1',
      bookingReference: '#725DB7',
      workerName: 'Anita S.',
      startDate: '2026-11-07',
      reason: 'Worker declined the booking',
      declineKind: 'REJECTED',
    });
    expect(rejected.title).toBe('Worker declined booking');
    expect(rejected.body).toContain('Anita S.');
    expect(rejected.body).toContain('#725DB7');
    expect(rejected.body).toContain('7 Nov 2026');
    expect(rejected.body).toContain('Worker declined the booking');
  });
});

/**
 * Notification events (FRD section 6, PROPOSED matrix) and the placeholders a template may use for each. Producers only
 * name the event, the recipients and these non-personal parameters; wording and channels are admin-configured templates.
 */
export const NOTIFICATION_TOPIC = 'notification';

export const NotificationEvent = {
  JOB_OPPORTUNITY: 'JOB_OPPORTUNITY',
  INTERVIEW_TRIAL_SCHEDULED: 'INTERVIEW_TRIAL_SCHEDULED',
  BOOKING_CONFIRMED: 'BOOKING_CONFIRMED',
  PAYMENT_SUCCEEDED: 'PAYMENT_SUCCEEDED',
  PAYMENT_FAILED: 'PAYMENT_FAILED',
  VERIFICATION_APPROVED: 'VERIFICATION_APPROVED',
  VERIFICATION_REJECTED: 'VERIFICATION_REJECTED',
  REPLACEMENT_UPDATE: 'REPLACEMENT_UPDATE',
  /** Worker: this booking closed while the customer starts another matching attempt. */
  FIND_ANOTHER_WORKER: 'FIND_ANOTHER_WORKER',
  TICKET_UPDATE: 'TICKET_UPDATE',
  VERIFICATION_RECHECK_REQUESTED: 'VERIFICATION_RECHECK_REQUESTED',
  RECHECK_DUE: 'RECHECK_DUE',
  /** Worker: the final verification sign-off was given (D-90). */
  WORKER_VERIFIED: 'WORKER_VERIFIED',
  /** Worker: the account was activated and is now live in search and matching (D-90). */
  WORKER_ACTIVATED: 'WORKER_ACTIVATED',
  /** Customer: a payment was received for a booking that can no longer proceed; staff are reviewing it. */
  PAYMENT_UNDER_REVIEW: 'PAYMENT_UNDER_REVIEW',
  /** Customer: the booking was cancelled and the refund was started automatically (DEC-04). */
  PAYMENT_REFUND_INITIATED: 'PAYMENT_REFUND_INITIATED',
  PAYMENT_REFUNDED: 'PAYMENT_REFUNDED',
  /** Customer: a worker was matched to the request. */
  BOOKING_MATCHED: 'BOOKING_MATCHED',
  /** Customer: the matched worker accepted the opportunity. */
  WORKER_ACCEPTED: 'WORKER_ACCEPTED',
  /** Customer: the matched worker declined; the request is back with staff. */
  WORKER_DECLINED: 'WORKER_DECLINED',
  /** Worker: the customer re-opened matching or recorded an interview outcome. */
  INTERVIEW_OUTCOME: 'INTERVIEW_OUTCOME',
  /** Customer: the worker is confirmed and the booking fee is due. */
  BOOKING_PAYMENT_DUE: 'BOOKING_PAYMENT_DUE',
  BOOKING_STARTED: 'BOOKING_STARTED',
  BOOKING_COMPLETED: 'BOOKING_COMPLETED',
  BOOKING_CANCELLED: 'BOOKING_CANCELLED',
  /** Customer: the worker proposed a different interview/trial time. */
  BOOKING_SLOT_PROPOSED: 'BOOKING_SLOT_PROPOSED',
  /** Worker: the customer requested (or re-requested) an interview or trial time. */
  INTERVIEW_REQUESTED: 'INTERVIEW_REQUESTED',
  /** Customer: the worker answered an interview/trial request (declined, proposed another time) or the customer kept the time. */
  INTERVIEW_RESPONDED: 'INTERVIEW_RESPONDED',
  /** The other party cancelled an interview or trial. */
  INTERVIEW_CANCELLED: 'INTERVIEW_CANCELLED',
  /** Worker: the customer answered the proposed time. */
  BOOKING_SLOT_ANSWERED: 'BOOKING_SLOT_ANSWERED',
  RATING_RECEIVED: 'RATING_RECEIVED',
  ATTENDANCE_EXCEPTION: 'ATTENDANCE_EXCEPTION',
  TICKET_MESSAGE: 'TICKET_MESSAGE',
  /** Staff owner of a ticket: its resolution target was missed and it was escalated automatically (DEC-03). */
  SUPPORT_SLA_BREACH: 'SUPPORT_SLA_BREACH',
  /** Staff (payment.manage): a money problem needs a person. */
  PAYMENT_EXCEPTION_ALERT: 'PAYMENT_EXCEPTION_ALERT',
  /** Admin: a new customer registered. */
  CUSTOMER_REGISTERED: 'CUSTOMER_REGISTERED',
  /** Admin: a new worker registered. */
  WORKER_REGISTERED: 'WORKER_REGISTERED',
  /** Admin: a worker submitted their onboarding profile. */
  WORKER_APPLICATION_SUBMITTED: 'WORKER_APPLICATION_SUBMITTED',
  WORKER_APPLICATION_REJECTED: 'WORKER_APPLICATION_REJECTED',
  WORKER_APPLICATION_RECONSIDERED: 'WORKER_APPLICATION_RECONSIDERED',
  /** Admin: verification documents submitted for review. */
  DOCUMENTS_SUBMITTED: 'DOCUMENTS_SUBMITTED',
  CHECK_SUBMITTED: 'CHECK_SUBMITTED',
  /** Admin: a new support ticket was created. */
  TICKET_CREATED: 'TICKET_CREATED',
  /** Worker: emergency contact update request was approved. */
  EMERGENCY_CONTACT_UPDATE_APPROVED: 'EMERGENCY_CONTACT_UPDATE_APPROVED',
  /** Worker: emergency contact update request was rejected. */
  EMERGENCY_CONTACT_UPDATE_REJECTED: 'EMERGENCY_CONTACT_UPDATE_REJECTED',
} as const;

export type NotificationEventCode = (typeof NotificationEvent)[keyof typeof NotificationEvent];

/** Placeholders allowed in a template body/title for each event (`{{name}}`). Ids and labels only: no personal data. */
export const EVENT_PARAMS: Record<NotificationEventCode, readonly string[]> = {
  JOB_OPPORTUNITY: ['bookingId', 'category', 'area'],
  INTERVIEW_TRIAL_SCHEDULED: ['bookingId', 'scheduleType', 'scheduledAt'],
  BOOKING_CONFIRMED: ['bookingId', 'startDate'],
  PAYMENT_SUCCEEDED: ['bookingId', 'paymentId', 'receiptNumber'],
  PAYMENT_FAILED: ['bookingId', 'paymentId'],
  VERIFICATION_APPROVED: ['checkType'],
  VERIFICATION_REJECTED: ['checkType', 'reasonCode'],
  WORKER_VERIFIED: ['applicationReference'],
  WORKER_ACTIVATED: ['applicationReference'],
  WORKER_APPLICATION_REJECTED: ['applicationReference'],
  WORKER_APPLICATION_RECONSIDERED: ['applicationReference'],
  REPLACEMENT_UPDATE: ['bookingId', 'replacementId', 'status'],
  FIND_ANOTHER_WORKER: ['bookingId', 'successorBookingId'],
  TICKET_UPDATE: ['ticketId', 'status'],
  VERIFICATION_RECHECK_REQUESTED: ['checkId', 'checkType', 'workerId', 'documentName', 'remarks'],
  RECHECK_DUE: ['checkType', 'workerId', 'checkId', 'recheckCycle', 'audience'],
  PAYMENT_UNDER_REVIEW: ['bookingId', 'paymentId'],
  PAYMENT_REFUND_INITIATED: ['bookingId', 'paymentId'],
  PAYMENT_REFUNDED: ['bookingId', 'paymentId'],
  BOOKING_MATCHED: ['bookingId'],
  WORKER_ACCEPTED: ['bookingId'],
  WORKER_DECLINED: [
    'bookingId',
    'bookingReference',
    'workerName',
    'startDate',
    'reason',
    'declineKind',
  ],
  INTERVIEW_OUTCOME: ['bookingId'],
  BOOKING_PAYMENT_DUE: ['bookingId'],
  BOOKING_STARTED: ['bookingId'],
  BOOKING_COMPLETED: ['bookingId'],
  BOOKING_CANCELLED: ['bookingId'],
  BOOKING_SLOT_PROPOSED: ['bookingId', 'proposedAt'],
  INTERVIEW_REQUESTED: ['bookingId', 'interviewId'],
  INTERVIEW_RESPONDED: ['bookingId', 'interviewId', 'answer'],
  INTERVIEW_CANCELLED: ['bookingId', 'interviewId'],
  BOOKING_SLOT_ANSWERED: ['bookingId', 'answer'],
  RATING_RECEIVED: ['bookingId'],
  ATTENDANCE_EXCEPTION: ['bookingId'],
  TICKET_MESSAGE: ['ticketId'],
  SUPPORT_SLA_BREACH: ['ticketId', 'priority'],
  PAYMENT_EXCEPTION_ALERT: ['exceptionId', 'kind', 'paymentId'],
  CUSTOMER_REGISTERED: ['customerId'],
  WORKER_REGISTERED: ['workerId'],
  WORKER_APPLICATION_SUBMITTED: ['workerId'],
  DOCUMENTS_SUBMITTED: ['workerId', 'checkType', 'checkId', 'submissionType'],
  CHECK_SUBMITTED: ['workerId', 'checkType', 'checkId'],
  TICKET_CREATED: ['ticketId'],
  EMERGENCY_CONTACT_UPDATE_APPROVED: ['requestId', 'status'],
  EMERGENCY_CONTACT_UPDATE_REJECTED: ['requestId', 'status', 'rejectionReason'],
};

export interface NotificationOutboxPayload {
  event: NotificationEventCode;
  /** User ids to notify. */
  recipients: string[];
  params: Record<string, string>;
}

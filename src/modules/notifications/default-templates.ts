import type { NotificationEventCode } from '../../common/outbox/notification-events';

/**
 * Starter wording for the in-app inbox, installed by `npm run seed:launch` only where an administrator has not written a template
 * yet (an existing template is never overwritten). The wording is deliberately plain and neutral: it is a placeholder for the
 * business to review (FRD leaves message wording open) - not approved copy. IN_APP is the one channel that needs no external provider.
 * Placeholders must be ones the event provides (checked by a unit test).
 */
export const RECHECK_REQUEST_TEMPLATE = {
  event: 'VERIFICATION_RECHECK_REQUESTED',
  title: 'Document Re-verification Required',
  body: 'Your {{documentName}} requires re-verification. Please review the request. Admin remarks: {{remarks}}',
} as const;

export const DEFAULT_IN_APP_TEMPLATES: ReadonlyArray<{
  event: NotificationEventCode;
  title: string;
  body: string;
}> = [
  RECHECK_REQUEST_TEMPLATE,
  {
    event: 'JOB_OPPORTUNITY',
    title: 'New job opportunity',
    body: 'A new {{category}} job in {{area}} is waiting for your response.',
  },
  {
    event: 'INTERVIEW_TRIAL_SCHEDULED',
    title: 'Interview or trial scheduled',
    body: 'Your {{scheduleType}} is scheduled for {{scheduledAt}}.',
  },
  {
    event: 'BOOKING_CONFIRMED',
    title: 'Booking confirmed',
    body: 'Your booking is confirmed. Start date: {{startDate}}.',
  },
  {
    event: 'PAYMENT_SUCCEEDED',
    title: 'Payment received',
    body: 'Your payment was received. Receipt: {{receiptNumber}}.',
  },
  {
    event: 'PAYMENT_FAILED',
    title: 'Payment failed',
    body: 'Your payment did not go through. You can try again from the booking.',
  },
  {
    event: 'PAYMENT_REFUND_INITIATED',
    title: 'Refund started',
    body: 'Your booking was cancelled and we have started a full refund of your payment.',
  },
  {
    event: 'PAYMENT_REFUNDED',
    title: 'Refund completed',
    body: 'Your refund has been processed by the payment provider.',
  },
  {
    event: 'PAYMENT_UNDER_REVIEW',
    title: 'Payment under review',
    body: 'We received a payment for a booking that can no longer go ahead. Our team is reviewing it and will contact you.',
  },
  {
    event: 'WORKER_APPLICATION_REJECTED',
    title: 'Application rejected',
    body: 'Your application {{applicationReference}} was rejected. Open verification to see the reason.',
  },
  {
    event: 'WORKER_APPLICATION_RECONSIDERED',
    title: 'Application reopened',
    body: 'Your application {{applicationReference}} was reopened for verification.',
  },
  {
    event: 'VERIFICATION_APPROVED',
    title: 'Verification approved',
    body: 'Your {{checkType}} verification was approved.',
  },
  {
    event: 'VERIFICATION_REJECTED',
    title: 'Verification needs attention',
    body: 'Your {{checkType}} verification was not approved. Please check the remarks and resubmit.',
  },
  {
    event: 'WORKER_VERIFIED',
    title: 'Profile verified',
    body: 'Congratulations! Your SevaNest profile {{applicationReference}} has been verified. We will activate your account shortly.',
  },
  {
    event: 'WORKER_ACTIVATED',
    title: 'You are live',
    body: 'Your SevaNest account is active. You can now discover and accept domestic work opportunities!',
  },
  {
    event: 'REPLACEMENT_UPDATE',
    title: 'Replacement update',
    body: 'Your replacement request is now {{status}}.',
  },
  {
    event: 'FIND_ANOTHER_WORKER',
    title: 'Matching will continue',
    body: 'This opportunity has closed while the customer looks for another worker.',
  },
  {
    event: 'TICKET_UPDATE',
    title: 'Support update',
    body: 'Your support request is now {{status}}.',
  },
  {
    event: 'TICKET_MESSAGE',
    title: 'New message on your support request',
    body: 'Our team replied to your support request.',
  },
  {
    event: 'SUPPORT_SLA_BREACH',
    title: 'A ticket you own missed its resolution target',
    body: 'A {{priority}} priority support ticket assigned to you passed its target time and was escalated.',
  },
  {
    event: 'RECHECK_DUE',
    title: 'Verification re-check due',
    body: 'Your {{checkType}} verification is due for a re-check.',
  },
  {
    event: 'BOOKING_MATCHED',
    title: 'Worker matched',
    body: 'A worker has been matched to your request.',
  },
  {
    event: 'WORKER_ACCEPTED',
    title: 'Worker accepted',
    body: 'The matched worker accepted your request.',
  },
  {
    event: 'WORKER_DECLINED',
    title: 'Worker unavailable',
    body: 'The matched worker is not available. We will find another worker for you.',
  },
  {
    event: 'INTERVIEW_OUTCOME',
    title: 'Interview update',
    body: 'The outcome of your interview or trial was recorded.',
  },
  {
    event: 'BOOKING_PAYMENT_DUE',
    title: 'Payment due',
    body: 'Your worker is confirmed. Please pay the booking fee to complete the booking.',
  },
  { event: 'BOOKING_STARTED', title: 'Service started', body: 'The service has started.' },
  {
    event: 'BOOKING_COMPLETED',
    title: 'Service completed',
    body: 'The service is marked completed. You can now rate it.',
  },
  { event: 'BOOKING_CANCELLED', title: 'Booking cancelled', body: 'A booking was cancelled.' },
  {
    event: 'INTERVIEW_REQUESTED',
    title: 'Interview or trial requested',
    body: 'A customer asked for an interview or trial. Please accept, decline or propose another time.',
  },
  {
    event: 'INTERVIEW_RESPONDED',
    title: 'Interview or trial update',
    body: 'The worker answered your interview or trial request. Open the booking to see it.',
  },
  {
    event: 'INTERVIEW_CANCELLED',
    title: 'Interview or trial cancelled',
    body: 'An interview or trial was cancelled.',
  },
  {
    event: 'BOOKING_SLOT_PROPOSED',
    title: 'New time proposed',
    body: 'The worker proposed a different time for your interview or trial. Please accept or keep the original time.',
  },
  {
    event: 'BOOKING_SLOT_ANSWERED',
    title: 'Time proposal answered',
    body: 'The customer answered the time you proposed.',
  },
  { event: 'RATING_RECEIVED', title: 'New rating', body: 'You received a new rating.' },
  {
    event: 'ATTENDANCE_EXCEPTION',
    title: 'Attendance exception',
    body: 'An attendance exception was recorded for a booking.',
  },
  {
    event: 'CUSTOMER_REGISTERED',
    title: 'New customer registration',
    body: 'A new customer has registered.',
  },
  {
    event: 'WORKER_REGISTERED',
    title: 'New worker registration',
    body: 'A new worker has registered.',
  },
  {
    event: 'WORKER_APPLICATION_SUBMITTED',
    title: 'Worker application submitted',
    body: 'A worker profile was submitted for verification.',
  },
  {
    event: 'CHECK_SUBMITTED',
    title: 'Verification check submitted',
    body: 'A {{checkType}} verification check was submitted for review.',
  },
  {
    event: 'DOCUMENTS_SUBMITTED',
    title: 'Verification documents submitted',
    body: 'New documents were submitted for {{checkType}} verification.',
  },
  {
    event: 'TICKET_CREATED',
    title: 'New support ticket',
    body: 'A new support ticket was opened.',
  },
  {
    event: 'EMERGENCY_CONTACT_UPDATE_APPROVED',
    title: 'Emergency contact updated',
    body: 'Your emergency contact update request has been approved and applied to your profile.',
  },
  {
    event: 'EMERGENCY_CONTACT_UPDATE_REJECTED',
    title: 'Emergency contact update rejected',
    body: 'Your emergency contact update request was rejected. Reason: {{rejectionReason}}',
  },
];

/**
 * Starter wording for push notifications (FCM), installed by `npm run seed:launch` only where an administrator has not
 * written a push template yet (an existing template is never overwritten). Limited to confirmed core product workflows (D-104).
 */
export const DEFAULT_PUSH_TEMPLATES: ReadonlyArray<{
  event: NotificationEventCode;
  title: string;
  body: string;
}> = [
  RECHECK_REQUEST_TEMPLATE,
  {
    event: 'JOB_OPPORTUNITY',
    title: 'New job opportunity',
    body: 'A new {{category}} job in {{area}} is waiting for your response.',
  },
  {
    event: 'BOOKING_MATCHED',
    title: 'Worker matched',
    body: 'A worker has been matched to your request.',
  },
  {
    event: 'WORKER_ACCEPTED',
    title: 'Worker accepted',
    body: 'The matched worker accepted your request.',
  },
  {
    event: 'WORKER_DECLINED',
    title: 'Worker unavailable',
    body: 'The matched worker is not available. We will find another worker for you.',
  },
  {
    event: 'BOOKING_CONFIRMED',
    title: 'Booking confirmed',
    body: 'Your booking is confirmed. Start date: {{startDate}}.',
  },
  {
    event: 'BOOKING_PAYMENT_DUE',
    title: 'Payment due',
    body: 'Your worker is confirmed. Please pay the booking fee to complete the booking.',
  },
  {
    event: 'BOOKING_STARTED',
    title: 'Service started',
    body: 'The service has started.',
  },
  {
    event: 'BOOKING_COMPLETED',
    title: 'Service completed',
    body: 'The service is marked completed. You can now rate it.',
  },
  {
    event: 'BOOKING_CANCELLED',
    title: 'Booking cancelled',
    body: 'A booking was cancelled.',
  },
  {
    event: 'INTERVIEW_TRIAL_SCHEDULED',
    title: 'Interview or trial scheduled',
    body: 'Your {{scheduleType}} is scheduled for {{scheduledAt}}.',
  },
  {
    event: 'INTERVIEW_REQUESTED',
    title: 'Interview or trial requested',
    body: 'A customer asked for an interview or trial. Please accept, decline or propose another time.',
  },
  {
    event: 'INTERVIEW_RESPONDED',
    title: 'Interview or trial update',
    body: 'The worker answered your interview or trial request. Open the booking to see it.',
  },
  {
    event: 'INTERVIEW_CANCELLED',
    title: 'Interview or trial cancelled',
    body: 'An interview or trial was cancelled.',
  },
  {
    event: 'PAYMENT_SUCCEEDED',
    title: 'Payment received',
    body: 'Your payment was received. Receipt: {{receiptNumber}}.',
  },
  {
    event: 'PAYMENT_FAILED',
    title: 'Payment failed',
    body: 'Your payment did not go through. You can try again from the booking.',
  },
  {
    event: 'PAYMENT_REFUNDED',
    title: 'Refund completed',
    body: 'Your refund has been processed by the payment provider.',
  },
  {
    event: 'VERIFICATION_APPROVED',
    title: 'Verification approved',
    body: 'Your {{checkType}} verification was approved.',
  },
  {
    event: 'VERIFICATION_REJECTED',
    title: 'Verification needs attention',
    body: 'Your {{checkType}} verification was not approved. Please check the remarks and resubmit.',
  },
  {
    event: 'WORKER_VERIFIED',
    title: 'Profile verified',
    body: 'Congratulations! Your SevaNest profile {{applicationReference}} has been verified.',
  },
  {
    event: 'WORKER_ACTIVATED',
    title: 'You are live',
    body: 'Your SevaNest account is active. You can now discover and accept domestic work opportunities!',
  },
  {
    event: 'EMERGENCY_CONTACT_UPDATE_APPROVED',
    title: 'Emergency contact updated',
    body: 'Your emergency contact update request has been approved and applied to your profile.',
  },
  {
    event: 'EMERGENCY_CONTACT_UPDATE_REJECTED',
    title: 'Emergency contact update rejected',
    body: 'Your emergency contact update request was rejected. Reason: {{rejectionReason}}',
  },
];

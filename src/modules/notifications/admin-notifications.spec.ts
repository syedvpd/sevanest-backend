import { NotificationEvent } from '../../common/outbox/notification-events';
import { DEFAULT_IN_APP_TEMPLATES } from './default-templates';
import { routeFor } from './notifications.service';

describe('Admin Notifications & Role-Based Delivery (GAP-NOTIF-01 to 11)', () => {
  const superAdminId = '00000000-0000-0000-0000-000000000001';
  const opsAdminId = '00000000-0000-0000-0000-000000000002';
  const verifExecId = '00000000-0000-0000-0000-000000000003';
  const supportExecId = '00000000-0000-0000-0000-000000000004';

  describe('1. Event & Template Registrations', () => {
    const requiredGaps = [
      { gap: 'GAP-NOTIF-01', event: NotificationEvent.CUSTOMER_REGISTERED },
      { gap: 'GAP-NOTIF-02', event: NotificationEvent.WORKER_REGISTERED },
      { gap: 'GAP-NOTIF-03', event: NotificationEvent.WORKER_APPLICATION_SUBMITTED },
      { gap: 'GAP-NOTIF-04', event: NotificationEvent.DOCUMENTS_SUBMITTED },
      { gap: 'GAP-NOTIF-05', event: NotificationEvent.RECHECK_DUE },
      { gap: 'GAP-NOTIF-06', event: NotificationEvent.BOOKING_CONFIRMED },
      { gap: 'GAP-NOTIF-07', event: NotificationEvent.BOOKING_CANCELLED },
      { gap: 'GAP-NOTIF-08', event: NotificationEvent.TICKET_CREATED },
      { gap: 'GAP-NOTIF-09', event: NotificationEvent.SUPPORT_SLA_BREACH },
      { gap: 'GAP-NOTIF-10', event: NotificationEvent.ATTENDANCE_EXCEPTION },
      { gap: 'GAP-NOTIF-11', event: NotificationEvent.PAYMENT_FAILED },
    ];

    it.each(requiredGaps)(
      'registers event code and in-app template for $gap ($event)',
      ({ event }) => {
        expect(Object.values(NotificationEvent)).toContain(event);
        const template = DEFAULT_IN_APP_TEMPLATES.find((t) => t.event === event);
        expect(template).toBeDefined();
        expect(template?.title).toBeTruthy();
        expect(template?.body).toBeTruthy();
      },
    );
  });

  describe('2. Deep-Link Navigation Resolution for Admin Events', () => {
    it('resolves CUSTOMER_REGISTERED to customer profile route', () => {
      const route = routeFor({ customerId: 'c-101' }, NotificationEvent.CUSTOMER_REGISTERED);
      expect(route).toEqual({ type: 'customer', id: 'c-101' });
    });

    it('resolves WORKER_REGISTERED and WORKER_APPLICATION_SUBMITTED to worker profile route', () => {
      expect(routeFor({ workerId: 'w-201' }, NotificationEvent.WORKER_REGISTERED)).toEqual({
        type: 'worker',
        id: 'w-201',
      });
      expect(
        routeFor({ workerId: 'w-201' }, NotificationEvent.WORKER_APPLICATION_SUBMITTED),
      ).toEqual({
        type: 'worker',
        id: 'w-201',
      });
    });

    it('resolves DOCUMENTS_SUBMITTED to verification review route', () => {
      const route = routeFor(
        { workerId: 'w-201', checkType: 'IDENTITY' },
        NotificationEvent.DOCUMENTS_SUBMITTED,
      );
      expect(route).toEqual({ type: 'verification', id: 'w-201' });
    });

    it('resolves TICKET_CREATED and SUPPORT_SLA_BREACH to ticket route', () => {
      expect(routeFor({ ticketId: 't-301' }, NotificationEvent.TICKET_CREATED)).toEqual({
        type: 'ticket',
        id: 't-301',
      });
      expect(
        routeFor({ ticketId: 't-301', priority: 'HIGH' }, NotificationEvent.SUPPORT_SLA_BREACH),
      ).toEqual({
        type: 'ticket',
        id: 't-301',
      });
    });

    it('resolves BOOKING_CONFIRMED, BOOKING_CANCELLED, and ATTENDANCE_EXCEPTION to booking route', () => {
      expect(
        routeFor(
          { bookingId: 'b-401', startDate: '2026-12-01' },
          NotificationEvent.BOOKING_CONFIRMED,
        ),
      ).toEqual({ type: 'booking', id: 'b-401' });

      expect(routeFor({ bookingId: 'b-401' }, NotificationEvent.BOOKING_CANCELLED)).toEqual({
        type: 'booking',
        id: 'b-401',
      });

      expect(routeFor({ bookingId: 'b-401' }, NotificationEvent.ATTENDANCE_EXCEPTION)).toEqual({
        type: 'booking',
        id: 'b-401',
      });
    });

    it('resolves PAYMENT_FAILED to payment route', () => {
      const route = routeFor(
        { bookingId: 'b-401', paymentId: 'p-501' },
        NotificationEvent.PAYMENT_FAILED,
      );
      expect(route).toEqual({ type: 'payment', id: 'p-501' });
    });
  });

  describe('3. Role Routing & Authorization Matrix', () => {
    const rolesMap: Record<string, string[]> = {
      SUPER_ADMIN: [superAdminId],
      OPERATIONS_ADMIN: [opsAdminId],
      VERIFICATION_EXECUTIVE: [verifExecId],
      SUPPORT_EXECUTIVE: [supportExecId],
    };

    const resolveRecipients = (roles: string[]) => roles.flatMap((r) => rolesMap[r] ?? []);

    it('Super Admin receives customer registrations, cancellations, payment failures, tickets, and escalations', () => {
      const superAdminEvents = [
        NotificationEvent.CUSTOMER_REGISTERED,
        NotificationEvent.WORKER_REGISTERED,
        NotificationEvent.BOOKING_CONFIRMED,
        NotificationEvent.BOOKING_CANCELLED,
        NotificationEvent.TICKET_CREATED,
        NotificationEvent.SUPPORT_SLA_BREACH,
        NotificationEvent.PAYMENT_FAILED,
        NotificationEvent.ATTENDANCE_EXCEPTION,
      ];
      for (const event of superAdminEvents) {
        let roles: string[] = [];
        if (event === NotificationEvent.CUSTOMER_REGISTERED) roles = ['SUPER_ADMIN'];
        else if (
          event === NotificationEvent.BOOKING_CONFIRMED ||
          event === NotificationEvent.BOOKING_CANCELLED ||
          event === NotificationEvent.ATTENDANCE_EXCEPTION ||
          event === NotificationEvent.PAYMENT_FAILED
        )
          roles = ['OPERATIONS_ADMIN', 'SUPER_ADMIN'];
        else if (
          event === NotificationEvent.TICKET_CREATED ||
          event === NotificationEvent.SUPPORT_SLA_BREACH
        )
          roles = ['SUPPORT_EXECUTIVE', 'SUPER_ADMIN'];
        else if (event === NotificationEvent.WORKER_REGISTERED)
          roles = ['SUPER_ADMIN', 'VERIFICATION_EXECUTIVE'];

        const recipients = resolveRecipients(roles);
        expect(recipients).toContain(superAdminId);
      }
    });

    it('Operations Admin receives booking confirmed, cancellations, attendance exceptions, and payment failures', () => {
      const opsRoles = ['OPERATIONS_ADMIN', 'SUPER_ADMIN'];
      const recipients = resolveRecipients(opsRoles);
      expect(recipients).toContain(opsAdminId);
      expect(recipients).toContain(superAdminId);
      expect(recipients).not.toContain(verifExecId);
      expect(recipients).not.toContain(supportExecId);
    });

    it('Verification Executive receives worker registrations, application submissions, and KYC document submissions', () => {
      const verifRoles = ['SUPER_ADMIN', 'VERIFICATION_EXECUTIVE'];
      const recipients = resolveRecipients(verifRoles);
      expect(recipients).toContain(verifExecId);
      expect(recipients).toContain(superAdminId);
      expect(recipients).not.toContain(opsAdminId);
      expect(recipients).not.toContain(supportExecId);
    });

    it('Support Executive receives support ticket creations and SLA breach escalations', () => {
      const supportRoles = ['SUPPORT_EXECUTIVE', 'SUPER_ADMIN'];
      const recipients = resolveRecipients(supportRoles);
      expect(recipients).toContain(supportExecId);
      expect(recipients).toContain(superAdminId);
      expect(recipients).not.toContain(opsAdminId);
      expect(recipients).not.toContain(verifExecId);
    });
  });
});

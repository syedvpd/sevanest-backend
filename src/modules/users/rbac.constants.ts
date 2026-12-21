/**
 * Admin role names come from the PRD/SRS (FR-AUTH-004). Roles and permissions are DATA rows; these codes are the
 * stable keys the seed creates and the code refers to. Which role holds which permission is an OPEN decision (Q-11):
 * only SUPER_ADMIN is mapped, to the permissions the implemented modules need.
 */
export const AdminRoleCode = {
  SUPER_ADMIN: 'SUPER_ADMIN',
  OPERATIONS_ADMIN: 'OPERATIONS_ADMIN',
  VERIFICATION_EXECUTIVE: 'VERIFICATION_EXECUTIVE',
  /** D-90: final sign-off, release/reassign of claims, activation (with the Operations Admin). */
  VERIFICATION_SUPERVISOR: 'VERIFICATION_SUPERVISOR',
  SUPPORT_EXECUTIVE: 'SUPPORT_EXECUTIVE',
} as const;

export type AdminRoleCodeValue = (typeof AdminRoleCode)[keyof typeof AdminRoleCode];

export const ADMIN_ROLE_CODES: readonly AdminRoleCodeValue[] = Object.values(AdminRoleCode);

export const ADMIN_ROLES: ReadonlyArray<{ code: AdminRoleCodeValue; name: string }> = [
  { code: AdminRoleCode.SUPER_ADMIN, name: 'Super Admin' },
  { code: AdminRoleCode.OPERATIONS_ADMIN, name: 'Operations Admin' },
  { code: AdminRoleCode.VERIFICATION_EXECUTIVE, name: 'Verification Executive' },
  { code: AdminRoleCode.VERIFICATION_SUPERVISOR, name: 'Verification Supervisor' },
  { code: AdminRoleCode.SUPPORT_EXECUTIVE, name: 'Support Executive' },
];

/** Permission codes required by the implemented modules (nothing speculative). */
export const PermissionCode = {
  ADMIN_MANAGE_USERS: 'admin.manage_users',
  USER_VIEW: 'user.view',
  USER_STATUS_MANAGE: 'user.status.manage',
  CUSTOMER_VIEW: 'customer.view',
  CUSTOMER_MANAGE: 'customer.manage',
  WORKER_VIEW: 'worker.view',
  WORKER_MANAGE: 'worker.manage',
  WORKER_REJECT: 'worker.reject',
  WORKER_RECONSIDER: 'worker.reconsider',
  /** DEC-06: blacklist a worker (Operations Admin and Super Admin). */
  WORKER_BLACKLIST: 'worker.blacklist',
  /** DEC-06: lift a blacklisting (Super Admin only). */
  WORKER_BLACKLIST_LIFT: 'worker.blacklist.lift',
  /** DEC-09: read a worker's emergency contact with a stated reason (audited). */
  WORKER_REVEAL_EMERGENCY_CONTACT: 'worker.reveal_emergency_contact',
  /** BUG-64: update a worker's emergency contact after support verification (audited). */
  WORKER_EMERGENCY_CONTACT_UPDATE: 'worker.emergency_contact.update',
  /** Super Admin only: override an emergency contact update request decision. */
  WORKER_EMERGENCY_CONTACT_OVERRIDE: 'worker.emergency_contact.override',
  CATEGORY_MANAGE: 'category.manage',
  AREA_MANAGE: 'area.manage',
  VERIFICATION_REVIEW: 'verification.review',
  VERIFICATION_DECIDE: 'verification.decide',
  VERIFICATION_DOCUMENT_VIEW: 'verification.document.view',
  VERIFICATION_CONFIGURE: 'verification.configure',
  /** D-90: final verification sign-off of a worker. */
  VERIFICATION_SIGNOFF: 'verification.signoff',
  /** D-90: release or reassign a check claimed by another reviewer. */
  VERIFICATION_REASSIGN: 'verification.reassign',
  /** Super Admin only: reopen a non-terminally rejected verification check (REJECTED -> SUBMITTED). */
  VERIFICATION_REOPEN: 'verification.reopen',
  /** D-90: activate a signed-off worker (live in search and matching). */
  WORKER_ACTIVATE: 'worker.activate',
  MATCHING_RUN: 'matching.run',
  BOOKING_VIEW: 'booking.view',
  BOOKING_MANAGE: 'booking.manage',
  PAYMENT_VIEW: 'payment.view',
  PAYMENT_REFUND: 'payment.refund',
  PAYMENT_MANAGE: 'payment.manage',
  NOTIFICATION_MANAGE: 'notification.manage',
  ATTENDANCE_VIEW: 'attendance.view',
  ATTENDANCE_MANAGE: 'attendance.manage',
  REPLACEMENT_VIEW: 'replacement.view',
  REPLACEMENT_MANAGE: 'replacement.manage',
  RATING_VIEW: 'rating.view',
  RATING_MODERATE: 'rating.moderate',
  SUPPORT_VIEW: 'support.view',
  SUPPORT_MANAGE: 'support.manage',
  SUPPORT_CATEGORY_MANAGE: 'support.category.manage',
  REPORT_VIEW: 'report.view',
  ROLE_MANAGE: 'role.manage',
  AUDIT_VIEW: 'audit.view',
  ALERT_VIEW: 'alert.view',
  ALERT_MANAGE: 'alert.manage',
  /** Edit the app start-up settings and the rating tag catalogue (platform-config module). */
  CONFIG_MANAGE: 'config.manage',
} as const;

export const PERMISSION_CATALOG: ReadonlyArray<{
  code: (typeof PermissionCode)[keyof typeof PermissionCode];
  description: string;
}> = [
  {
    code: PermissionCode.ADMIN_MANAGE_USERS,
    description: 'Create admin accounts and change admin account status',
  },
  { code: PermissionCode.USER_VIEW, description: 'View a user account' },
  {
    code: PermissionCode.USER_STATUS_MANAGE,
    description: 'Suspend or reactivate customer and worker accounts',
  },
  {
    code: PermissionCode.CUSTOMER_VIEW,
    description: 'View customer profiles, addresses and notes',
  },
  {
    code: PermissionCode.CUSTOMER_MANAGE,
    description: 'Change customer verification status and add notes',
  },
  { code: PermissionCode.WORKER_VIEW, description: 'View worker profiles and availability' },
  { code: PermissionCode.WORKER_REJECT, description: 'Reject a pending worker application' },
  {
    code: PermissionCode.WORKER_RECONSIDER,
    description: 'Reconsider an application rejection (Super Admin only)',
  },
  {
    code: PermissionCode.WORKER_MANAGE,
    description: 'Edit worker profiles and availability on a worker behalf (assisted onboarding)',
  },
  {
    code: PermissionCode.WORKER_BLACKLIST,
    description:
      'Blacklist a worker: excluded from search and matching, account suspended, open bookings flagged',
  },
  {
    code: PermissionCode.WORKER_BLACKLIST_LIFT,
    description: 'Lift a worker blacklisting (Super Admin only)',
  },
  {
    code: PermissionCode.WORKER_REVEAL_EMERGENCY_CONTACT,
    description: 'Reveal a worker emergency contact with a stated reason (every reveal is audited)',
  },
  {
    code: PermissionCode.WORKER_EMERGENCY_CONTACT_UPDATE,
    description: 'Update a worker emergency contact after support verification (audited)',
  },
  {
    code: PermissionCode.WORKER_EMERGENCY_CONTACT_OVERRIDE,
    description:
      'Override an emergency contact update request decision with justification (Super Admin only)',
  },
  {
    code: PermissionCode.VERIFICATION_SIGNOFF,
    description:
      'Give the final verification sign-off for a worker once all required checks are approved',
  },
  {
    code: PermissionCode.VERIFICATION_REASSIGN,
    description: 'Release or reassign a verification check claimed by another reviewer',
  },
  {
    code: PermissionCode.VERIFICATION_REOPEN,
    description: 'Reopen a non-terminally rejected verification check (Super Admin only)',
  },
  {
    code: PermissionCode.WORKER_ACTIVATE,
    description: 'Activate a signed-off worker so they appear in search and matching',
  },
  { code: PermissionCode.CATEGORY_MANAGE, description: 'View and manage service categories' },
  { code: PermissionCode.AREA_MANAGE, description: 'View and manage service areas' },
  {
    code: PermissionCode.VERIFICATION_REVIEW,
    description: 'View the verification queue and worker verification status, start a review',
  },
  {
    code: PermissionCode.VERIFICATION_DECIDE,
    description: 'Approve or reject a verification check, trigger a re-check',
  },
  {
    code: PermissionCode.VERIFICATION_DOCUMENT_VIEW,
    description: 'Open KYC documents (a short-lived link is issued and audited)',
  },
  {
    code: PermissionCode.VERIFICATION_CONFIGURE,
    description: 'Choose which checks are required for a worker to count as verified',
  },
  {
    code: PermissionCode.MATCHING_RUN,
    description: 'Run manual worker matching for a requirement',
  },
  { code: PermissionCode.BOOKING_VIEW, description: 'View bookings and their timeline' },
  {
    code: PermissionCode.BOOKING_MANAGE,
    description:
      'Match, schedule, confirm, cancel and otherwise move bookings on behalf of the parties',
  },
  {
    code: PermissionCode.PAYMENT_VIEW,
    description: 'View payments, receipts and fee configuration',
  },
  { code: PermissionCode.PAYMENT_REFUND, description: 'Initiate a refund' },
  {
    code: PermissionCode.PAYMENT_MANAGE,
    description: 'Configure fees and reconcile a payment with the gateway',
  },
  {
    code: PermissionCode.NOTIFICATION_MANAGE,
    description: 'Manage notification templates and view the delivery log',
  },
  { code: PermissionCode.ATTENDANCE_VIEW, description: 'View attendance records' },
  {
    code: PermissionCode.ATTENDANCE_MANAGE,
    description: 'Record and correct attendance on behalf of the parties (audited)',
  },
  { code: PermissionCode.REPLACEMENT_VIEW, description: 'View replacement requests' },
  {
    code: PermissionCode.REPLACEMENT_MANAGE,
    description: 'Approve or reject replacement requests and select the replacement worker',
  },
  { code: PermissionCode.RATING_VIEW, description: 'View all ratings and reviews' },
  {
    code: PermissionCode.RATING_MODERATE,
    description: 'Hide or restore a rating or review (abusive content, audited)',
  },
  { code: PermissionCode.SUPPORT_VIEW, description: 'View support tickets and their history' },
  {
    code: PermissionCode.SUPPORT_MANAGE,
    description: 'Assign, prioritise, escalate and close support tickets',
  },
  {
    code: PermissionCode.SUPPORT_CATEGORY_MANAGE,
    description: 'Manage the configured list of support categories',
  },
  { code: PermissionCode.REPORT_VIEW, description: 'View the read-only operational reports' },
  {
    code: PermissionCode.ROLE_MANAGE,
    description: 'View roles and permissions and change which permissions a role holds',
  },
  { code: PermissionCode.AUDIT_VIEW, description: 'Read the audit log' },
  {
    code: PermissionCode.ALERT_VIEW,
    description: 'See operational alerts addressed to the permissions this role holds',
  },
  { code: PermissionCode.ALERT_MANAGE, description: 'Acknowledge and resolve operational alerts' },
  {
    code: PermissionCode.CONFIG_MANAGE,
    description:
      'Edit the app start-up settings (update policy, support contact, policy text) and the rating tag catalogue',
  },
];

/**
 * Permissions that only the SUPER_ADMIN role may ever hold (FRD section 2: "Role management and audit logs - Super Admin
 * only"; admin account creation is Super Admin, FM-01). The role-permission API refuses to map them to any other role, so a
 * delegated role administrator cannot promote a role into administration of administration.
 */
export const SUPER_ADMIN_ONLY_PERMISSION_CODES: readonly string[] = [
  PermissionCode.ROLE_MANAGE,
  PermissionCode.AUDIT_VIEW,
  PermissionCode.ADMIN_MANAGE_USERS,
  PermissionCode.WORKER_BLACKLIST_LIFT,
  PermissionCode.VERIFICATION_REOPEN,
  PermissionCode.WORKER_RECONSIDER,
];

/**
 * Least-privilege starting permissions for the other admin roles (D-71, user-approved 2026-10-14; the Q-70 proposal with its
 * open cells settled as: the Verification Executive decides KYC (FRD FM-05), the Operations Admin does not, refunds stay with
 * the Super Admin (Q-17)). The seed applies a role's set only while that role holds no permission at all, so a mapping changed
 * through PUT /admin/roles/{code}/permissions is never overwritten. Super-Admin-only codes never appear here.
 */
export const DEFAULT_ROLE_PERMISSIONS: Readonly<Record<string, readonly string[]>> = {
  [AdminRoleCode.OPERATIONS_ADMIN]: [
    PermissionCode.WORKER_REJECT,
    PermissionCode.BOOKING_VIEW,
    PermissionCode.BOOKING_MANAGE,
    PermissionCode.CUSTOMER_VIEW,
    PermissionCode.CUSTOMER_MANAGE,
    PermissionCode.WORKER_VIEW,
    PermissionCode.WORKER_MANAGE,
    PermissionCode.WORKER_BLACKLIST,
    PermissionCode.WORKER_EMERGENCY_CONTACT_UPDATE,
    PermissionCode.VERIFICATION_SIGNOFF,
    PermissionCode.VERIFICATION_REASSIGN,
    PermissionCode.WORKER_ACTIVATE,
    PermissionCode.MATCHING_RUN,
    PermissionCode.REPLACEMENT_VIEW,
    PermissionCode.REPLACEMENT_MANAGE,
    PermissionCode.ATTENDANCE_VIEW,
    PermissionCode.ATTENDANCE_MANAGE,
    PermissionCode.PAYMENT_VIEW,
    PermissionCode.SUPPORT_VIEW,
    PermissionCode.RATING_VIEW,
    PermissionCode.RATING_MODERATE,
    PermissionCode.REPORT_VIEW,
    PermissionCode.NOTIFICATION_MANAGE,
    PermissionCode.CATEGORY_MANAGE,
    PermissionCode.AREA_MANAGE,
    PermissionCode.USER_VIEW,
    PermissionCode.ALERT_VIEW,
    PermissionCode.ALERT_MANAGE,
  ],
  [AdminRoleCode.VERIFICATION_EXECUTIVE]: [
    PermissionCode.WORKER_VIEW,
    PermissionCode.WORKER_REVEAL_EMERGENCY_CONTACT,
    PermissionCode.VERIFICATION_REVIEW,
    PermissionCode.VERIFICATION_DOCUMENT_VIEW,
    PermissionCode.VERIFICATION_DECIDE,
  ],
  [AdminRoleCode.VERIFICATION_SUPERVISOR]: [
    PermissionCode.WORKER_VIEW,
    PermissionCode.VERIFICATION_REVIEW,
    PermissionCode.VERIFICATION_DOCUMENT_VIEW,
    PermissionCode.VERIFICATION_DECIDE,
    PermissionCode.VERIFICATION_SIGNOFF,
    PermissionCode.VERIFICATION_REASSIGN,
    PermissionCode.WORKER_ACTIVATE,
  ],
  [AdminRoleCode.SUPPORT_EXECUTIVE]: [
    PermissionCode.BOOKING_VIEW,
    PermissionCode.CUSTOMER_VIEW,
    PermissionCode.WORKER_VIEW,
    PermissionCode.SUPPORT_VIEW,
    PermissionCode.SUPPORT_MANAGE,
    PermissionCode.WORKER_EMERGENCY_CONTACT_UPDATE,
    PermissionCode.RATING_VIEW,
  ],
};

/** Permissions given to SUPER_ADMIN by the seed (FRD §2: Super Admin has full access to every capability). */
export const SUPER_ADMIN_PERMISSION_CODES = PERMISSION_CATALOG.map((p) => p.code);

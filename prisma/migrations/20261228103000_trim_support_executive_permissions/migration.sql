-- DEF-007: Align SUPPORT_EXECUTIVE role permissions by removing booking.view and rating.view.
DELETE FROM "role_permissions" rp
USING "roles" r, "permissions" p
WHERE rp."role_id" = r."id"
  AND rp."permission_id" = p."id"
  AND r."code" = 'SUPPORT_EXECUTIVE'
  AND p."code" IN ('booking.view', 'rating.view');

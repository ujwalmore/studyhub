-- 0030: live audit_manual_payments trigger writes
-- manual_payment.created / .pending / .approved / .rejected, but
-- admin_audit_log_action_check did not allow them, aborting every
-- manual payment submission (23514). Widen to the union of the live
-- allowed actions, the 0025 audit actions, and the trigger actions.
begin;

alter table public.admin_audit_log
  drop constraint if exists admin_audit_log_action_check;

alter table public.admin_audit_log
  add constraint admin_audit_log_action_check
  check (action in (
    'manual_payment.created', 'manual_payment.pending',
    'manual_payment.approved', 'manual_payment.rejected',
    'manual_payment.deleted',
    'payment_approved', 'payment_rejected',
    'manual_payment_review', 'manual_payment_status_changed',
    'order_created', 'purchase_granted', 'purchase_revoked',
    'co_admin_assigned', 'co_admin_reactivated', 'co_admin_removed',
    'co_admin_suspended', 'co_admin_unsuspended',
    'student_suspended', 'student_unsuspended',
    'user_role_changed', 'user_blocked', 'user_unblocked',
    'product_created', 'product_updated', 'product_published',
    'product_unpublished', 'product_deleted',
    'bundle_created', 'bundle_updated', 'bundle_published',
    'bundle_unpublished', 'bundle_deleted', 'bundle_contents_changed',
    'coupon_created', 'coupon_updated', 'coupon_activated',
    'coupon_deactivated', 'coupon_deleted',
    'notification_sent', 'notification_updated', 'notification_deleted',
    'resource_created', 'resource_updated', 'resource_deleted',
    'drive_sync_created', 'drive_sync_updated', 'drive_sync_deleted',
    'settings_created', 'settings_updated', 'settings_deleted',
    'record_created', 'record_updated', 'record_deleted',
    'admin_login', 'admin_action'
  )) not valid;

commit;

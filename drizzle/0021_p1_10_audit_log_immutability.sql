-- P1.10 Audit log: module+date index and append-only immutability triggers.

CREATE INDEX `idx_audit_module_date` ON `audit_logs` (`module_name`, `created_at`);
--> statement-breakpoint
CREATE TRIGGER trg_audit_logs_immutable_update
BEFORE UPDATE ON audit_logs
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Audit log entries are immutable and cannot be modified.';
END;
--> statement-breakpoint
CREATE TRIGGER trg_audit_logs_immutable_delete
BEFORE DELETE ON audit_logs
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Audit log entries are append-only and cannot be deleted.';
END;

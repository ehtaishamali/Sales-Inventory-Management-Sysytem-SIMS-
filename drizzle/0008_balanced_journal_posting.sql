ALTER TABLE `journal_entries` ADD CONSTRAINT `uq_journal_reversal` UNIQUE(`reversal_of_journal_id`);
--> statement-breakpoint

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT app_role.role_id, perm.permission_id
FROM roles AS app_role
JOIN permissions AS perm
  ON perm.module_name = 'accounting'
 AND perm.action_name = 'post'
WHERE app_role.role_name = 'Accountant';
--> statement-breakpoint

CREATE TRIGGER trg_journal_entries_insert_draft
BEFORE INSERT ON journal_entries
FOR EACH ROW
BEGIN
  IF NEW.posting_status <> 'DRAFT' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Journal entries must be created as drafts.';
  END IF;
END;
--> statement-breakpoint

CREATE TRIGGER trg_journal_entries_post_balanced
BEFORE UPDATE ON journal_entries
FOR EACH ROW
BEGIN
  DECLARE line_count BIGINT DEFAULT 0;
  DECLARE debit_total DECIMAL(20,2) DEFAULT 0;
  DECLARE credit_total DECIMAL(20,2) DEFAULT 0;

  IF OLD.posting_status = 'DRAFT' AND NEW.posting_status = 'POSTED' THEN
    SELECT COUNT(*), COALESCE(SUM(debit), 0), COALESCE(SUM(credit), 0)
      INTO line_count, debit_total, credit_total
      FROM journal_lines
      WHERE journal_id = NEW.journal_id;

    IF line_count < 2 OR debit_total <= 0 OR debit_total <> credit_total THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A posted journal must have at least two lines and balanced non-zero totals.';
    END IF;
  ELSEIF OLD.posting_status = 'POSTED' AND NEW.posting_status = 'REVERSED' THEN
    IF NOT (
      OLD.branch_id <=> NEW.branch_id
      AND OLD.fiscal_year_id <=> NEW.fiscal_year_id
      AND OLD.accounting_period_id <=> NEW.accounting_period_id
      AND OLD.journal_number <=> NEW.journal_number
      AND OLD.journal_date <=> NEW.journal_date
      AND OLD.source_type <=> NEW.source_type
      AND OLD.source_id <=> NEW.source_id
      AND OLD.description <=> NEW.description
      AND OLD.reversal_of_journal_id <=> NEW.reversal_of_journal_id
      AND OLD.created_by <=> NEW.created_by
      AND OLD.posted_at <=> NEW.posted_at
    ) THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Posted journal details are immutable.';
    END IF;
  ELSEIF OLD.posting_status <> 'DRAFT' OR NEW.posting_status <> OLD.posting_status THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Posted journal status can only change through reversal.';
  END IF;
END;
--> statement-breakpoint

CREATE TRIGGER trg_journal_entries_delete_unposted
BEFORE DELETE ON journal_entries
FOR EACH ROW
BEGIN
  IF OLD.posting_status <> 'DRAFT' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Posted journal entries cannot be deleted.';
  END IF;
END;
--> statement-breakpoint

CREATE TRIGGER trg_journal_lines_insert_draft
BEFORE INSERT ON journal_lines
FOR EACH ROW
BEGIN
  DECLARE parent_status VARCHAR(16);
  SELECT posting_status INTO parent_status
    FROM journal_entries
    WHERE journal_id = NEW.journal_id;
  IF parent_status IS NULL OR parent_status <> 'DRAFT' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Journal lines can only be added to a draft journal.';
  END IF;
END;
--> statement-breakpoint

CREATE TRIGGER trg_journal_lines_update_draft
BEFORE UPDATE ON journal_lines
FOR EACH ROW
BEGIN
  DECLARE old_parent_status VARCHAR(16);
  DECLARE new_parent_status VARCHAR(16);
  SELECT posting_status INTO old_parent_status
    FROM journal_entries
    WHERE journal_id = OLD.journal_id;
  SELECT posting_status INTO new_parent_status
    FROM journal_entries
    WHERE journal_id = NEW.journal_id;
  IF old_parent_status IS NULL OR old_parent_status <> 'DRAFT'
     OR new_parent_status IS NULL OR new_parent_status <> 'DRAFT' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Posted journal lines are immutable.';
  END IF;
END;
--> statement-breakpoint

CREATE TRIGGER trg_journal_lines_delete_draft
BEFORE DELETE ON journal_lines
FOR EACH ROW
BEGIN
  DECLARE parent_status VARCHAR(16);
  SELECT posting_status INTO parent_status
    FROM journal_entries
    WHERE journal_id = OLD.journal_id;
  IF parent_status IS NULL OR parent_status <> 'DRAFT' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Posted journal lines cannot be deleted.';
  END IF;
END;
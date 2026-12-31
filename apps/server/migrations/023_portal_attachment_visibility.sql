ALTER TABLE itsm_attachments
  ADD COLUMN internal_only BOOLEAN NOT NULL DEFAULT TRUE AFTER content;

CREATE INDEX itsm_attachments_portal_idx ON itsm_attachments (record_id,internal_only,created_at);

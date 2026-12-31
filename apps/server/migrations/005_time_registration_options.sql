CREATE TABLE IF NOT EXISTS time_registration_types (
  id CHAR(36) PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  description VARCHAR(500) NULL,
  default_billable BOOLEAN NOT NULL DEFAULT TRUE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by CHAR(36) NULL,
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  CONSTRAINT time_registration_types_creator_fk FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE time_registration_types_name_uq (name)
) ENGINE=InnoDB;

INSERT IGNORE INTO time_registration_types (id,name,description,default_billable,created_by) VALUES
  ('00000000-0000-4000-8000-000000000101','General','General work on a dossier',TRUE,NULL),
  ('00000000-0000-4000-8000-000000000102','Consultation','Calls, meetings and client consultation',TRUE,NULL),
  ('00000000-0000-4000-8000-000000000103','Administration','Internal administrative work',FALSE,NULL),
  ('00000000-0000-4000-8000-000000000104','Travel','Travel related to dossier work',TRUE,NULL);

ALTER TABLE time_entries
  ADD COLUMN registration_type_id CHAR(36) NULL AFTER user_id,
  ADD COLUMN billable BOOLEAN NOT NULL DEFAULT TRUE AFTER duration_seconds,
  ADD CONSTRAINT time_entries_registration_type_fk FOREIGN KEY (registration_type_id) REFERENCES time_registration_types(id) ON DELETE SET NULL,
  ADD INDEX time_entries_registration_type_idx (registration_type_id);


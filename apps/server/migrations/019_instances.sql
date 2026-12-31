CREATE TABLE IF NOT EXISTS instances (
  id CHAR(36) PRIMARY KEY,
  instance_key VARCHAR(64) NOT NULL,
  name VARCHAR(120) NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE instances_key_uq (instance_key)
) ENGINE=InnoDB;

INSERT IGNORE INTO instances (id,instance_key,name)
VALUES ('00000000-0000-4000-8000-000000000001','DEFAULT','Default');

CREATE TABLE IF NOT EXISTS instance_members (
  instance_id CHAR(36) NOT NULL,
  user_id CHAR(36) NOT NULL,
  role ENUM('admin','user') NOT NULL DEFAULT 'user',
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (instance_id,user_id),
  CONSTRAINT instance_members_instance_fk FOREIGN KEY (instance_id) REFERENCES instances(id) ON DELETE CASCADE,
  CONSTRAINT instance_members_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX instance_members_user_idx (user_id)
) ENGINE=InnoDB;

INSERT IGNORE INTO instance_members (instance_id,user_id,role)
SELECT '00000000-0000-4000-8000-000000000001',id,role FROM users;

ALTER TABLE sessions
  ADD COLUMN active_instance_id CHAR(36) NULL AFTER user_id,
  ADD CONSTRAINT sessions_instance_fk FOREIGN KEY (active_instance_id) REFERENCES instances(id) ON DELETE CASCADE,
  ADD INDEX sessions_instance_idx (active_instance_id);

UPDATE sessions SET active_instance_id='00000000-0000-4000-8000-000000000001' WHERE active_instance_id IS NULL;

ALTER TABLE sessions MODIFY active_instance_id CHAR(36) NOT NULL;

ALTER TABLE clients
  DROP INDEX code,
  ADD COLUMN instance_id CHAR(36) NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' AFTER id,
  ADD CONSTRAINT clients_instance_fk FOREIGN KEY (instance_id) REFERENCES instances(id),
  ADD UNIQUE clients_instance_code_uq (instance_id,code),
  ADD INDEX clients_instance_name_idx (instance_id,name);

ALTER TABLE dossiers
  DROP INDEX reference,
  ADD COLUMN instance_id CHAR(36) NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' AFTER id,
  ADD CONSTRAINT dossiers_instance_fk FOREIGN KEY (instance_id) REFERENCES instances(id),
  ADD UNIQUE dossiers_instance_reference_uq (instance_id,reference),
  ADD INDEX dossiers_instance_status_idx (instance_id,status);

ALTER TABLE mail_accounts ADD INDEX mail_accounts_user_idx (user_id);

ALTER TABLE mail_accounts
  DROP INDEX mail_accounts_user_label_uq,
  ADD COLUMN instance_id CHAR(36) NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' AFTER id,
  ADD CONSTRAINT mail_accounts_instance_fk FOREIGN KEY (instance_id) REFERENCES instances(id),
  ADD UNIQUE mail_accounts_instance_user_label_uq (instance_id,user_id,label),
  ADD INDEX mail_accounts_instance_idx (instance_id);

ALTER TABLE categories
  DROP INDEX categories_split_type_name_uq,
  ADD COLUMN instance_id CHAR(36) NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' AFTER id,
  ADD CONSTRAINT categories_instance_fk FOREIGN KEY (instance_id) REFERENCES instances(id),
  ADD UNIQUE categories_instance_type_name_uq (instance_id,entity_type,name),
  ADD INDEX categories_instance_idx (instance_id);

ALTER TABLE time_registration_types
  DROP INDEX time_registration_types_name_uq,
  ADD COLUMN instance_id CHAR(36) NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' AFTER id,
  ADD CONSTRAINT time_registration_types_instance_fk FOREIGN KEY (instance_id) REFERENCES instances(id),
  ADD UNIQUE time_registration_types_instance_name_uq (instance_id,name),
  ADD INDEX time_registration_types_instance_idx (instance_id);

ALTER TABLE time_entries
  DROP INDEX time_entries_one_active_per_user_uq,
  ADD COLUMN instance_id CHAR(36) NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' AFTER id,
  ADD CONSTRAINT time_entries_instance_fk FOREIGN KEY (instance_id) REFERENCES instances(id),
  ADD UNIQUE time_entries_one_active_per_instance_user_uq (instance_id,user_id,active_marker),
  ADD INDEX time_entries_instance_user_date_idx (instance_id,user_id,started_at);

ALTER TABLE dossier_custom_fields
  DROP INDEX dossier_custom_fields_name_uq,
  ADD COLUMN instance_id CHAR(36) NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' AFTER id,
  ADD CONSTRAINT dossier_custom_fields_instance_fk FOREIGN KEY (instance_id) REFERENCES instances(id),
  ADD UNIQUE dossier_custom_fields_instance_name_uq (instance_id,name),
  ADD INDEX dossier_custom_fields_instance_idx (instance_id);

ALTER TABLE document_templates
  DROP INDEX document_templates_name_uq,
  ADD COLUMN instance_id CHAR(36) NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' AFTER id,
  ADD CONSTRAINT document_templates_instance_fk FOREIGN KEY (instance_id) REFERENCES instances(id),
  ADD UNIQUE document_templates_instance_name_uq (instance_id,name),
  ADD INDEX document_templates_instance_idx (instance_id);

ALTER TABLE email_templates
  DROP INDEX email_templates_name_uq,
  ADD COLUMN instance_id CHAR(36) NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' AFTER id,
  ADD CONSTRAINT email_templates_instance_fk FOREIGN KEY (instance_id) REFERENCES instances(id),
  ADD UNIQUE email_templates_instance_name_uq (instance_id,name),
  ADD INDEX email_templates_instance_idx (instance_id);

ALTER TABLE access_groups
  DROP INDEX access_groups_name_uq,
  ADD COLUMN instance_id CHAR(36) NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' AFTER id,
  ADD CONSTRAINT access_groups_instance_fk FOREIGN KEY (instance_id) REFERENCES instances(id),
  ADD UNIQUE access_groups_instance_name_uq (instance_id,name),
  ADD INDEX access_groups_instance_idx (instance_id);

ALTER TABLE itsm_records
  DROP INDEX itsm_records_number_uq,
  ADD COLUMN instance_id CHAR(36) NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' AFTER id,
  ADD CONSTRAINT itsm_records_instance_fk FOREIGN KEY (instance_id) REFERENCES instances(id),
  ADD UNIQUE itsm_records_instance_number_uq (instance_id,record_number),
  ADD INDEX itsm_records_instance_type_idx (instance_id,record_type,status);

ALTER TABLE itsm_configuration
  ADD COLUMN instance_id CHAR(36) NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' AFTER id,
  ADD CONSTRAINT itsm_configuration_instance_fk FOREIGN KEY (instance_id) REFERENCES instances(id),
  ADD INDEX itsm_configuration_instance_type_idx (instance_id,config_type,active,sort_order);

ALTER TABLE itsm_assets
  DROP INDEX itsm_assets_object_uq,
  ADD COLUMN instance_id CHAR(36) NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001' AFTER id,
  ADD CONSTRAINT itsm_assets_instance_fk FOREIGN KEY (instance_id) REFERENCES instances(id),
  ADD UNIQUE itsm_assets_instance_object_uq (instance_id,object_id),
  ADD INDEX itsm_assets_instance_idx (instance_id);

ALTER TABLE audit_events
  ADD COLUMN instance_id CHAR(36) NULL AFTER id,
  ADD CONSTRAINT audit_events_instance_fk FOREIGN KEY (instance_id) REFERENCES instances(id) ON DELETE SET NULL,
  ADD INDEX audit_events_instance_date_idx (instance_id,created_at);

UPDATE audit_events
SET instance_id='00000000-0000-4000-8000-000000000001'
WHERE instance_id IS NULL;

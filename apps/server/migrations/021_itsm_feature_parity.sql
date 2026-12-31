CREATE TABLE IF NOT EXISTS itsm_template_activities (
  id CHAR(36) PRIMARY KEY,
  instance_id CHAR(36) NOT NULL,
  template_id CHAR(36) NOT NULL,
  title VARCHAR(255) NOT NULL,
  description LONGTEXT NULL,
  assigned_group_id CHAR(36) NULL,
  assigned_user_id CHAR(36) NULL,
  status VARCHAR(80) NULL,
  sort_order INT NOT NULL DEFAULT 0,
  created_by CHAR(36) NULL,
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  INDEX itsm_template_activities_template_idx (template_id,sort_order),
  CONSTRAINT itsm_template_activities_instance_fk FOREIGN KEY (instance_id) REFERENCES instances(id) ON DELETE CASCADE,
  CONSTRAINT itsm_template_activities_template_fk FOREIGN KEY (template_id) REFERENCES itsm_configuration(id) ON DELETE CASCADE,
  CONSTRAINT itsm_template_activities_group_fk FOREIGN KEY (assigned_group_id) REFERENCES access_groups(id) ON DELETE SET NULL,
  CONSTRAINT itsm_template_activities_user_fk FOREIGN KEY (assigned_user_id) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT itsm_template_activities_creator_fk FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS itsm_asset_configurations (
  id CHAR(36) PRIMARY KEY,
  instance_id CHAR(36) NOT NULL,
  client_id CHAR(36) NULL,
  template_id CHAR(36) NULL,
  name VARCHAR(255) NOT NULL,
  description LONGTEXT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by CHAR(36) NULL,
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  INDEX itsm_asset_configurations_instance_idx (instance_id,active,name),
  CONSTRAINT itsm_asset_configurations_instance_fk FOREIGN KEY (instance_id) REFERENCES instances(id) ON DELETE CASCADE,
  CONSTRAINT itsm_asset_configurations_client_fk FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE SET NULL,
  CONSTRAINT itsm_asset_configurations_template_fk FOREIGN KEY (template_id) REFERENCES itsm_configuration(id) ON DELETE SET NULL,
  CONSTRAINT itsm_asset_configurations_creator_fk FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS itsm_asset_configuration_assets (
  configuration_id CHAR(36) NOT NULL,
  asset_id CHAR(36) NOT NULL,
  PRIMARY KEY (configuration_id,asset_id),
  CONSTRAINT itsm_asset_configuration_assets_configuration_fk FOREIGN KEY (configuration_id) REFERENCES itsm_asset_configurations(id) ON DELETE CASCADE,
  CONSTRAINT itsm_asset_configuration_assets_asset_fk FOREIGN KEY (asset_id) REFERENCES itsm_assets(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS itsm_asset_connections (
  id CHAR(36) PRIMARY KEY,
  instance_id CHAR(36) NOT NULL,
  configuration_id CHAR(36) NULL,
  source_asset_id CHAR(36) NOT NULL,
  target_asset_id CHAR(36) NOT NULL,
  connection_type_id CHAR(36) NOT NULL,
  notes TEXT NULL,
  created_by CHAR(36) NULL,
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  UNIQUE itsm_asset_connections_uq (source_asset_id,target_asset_id,connection_type_id),
  INDEX itsm_asset_connections_configuration_idx (configuration_id),
  INDEX itsm_asset_connections_target_idx (target_asset_id),
  CONSTRAINT itsm_asset_connections_instance_fk FOREIGN KEY (instance_id) REFERENCES instances(id) ON DELETE CASCADE,
  CONSTRAINT itsm_asset_connections_configuration_fk FOREIGN KEY (configuration_id) REFERENCES itsm_asset_configurations(id) ON DELETE SET NULL,
  CONSTRAINT itsm_asset_connections_source_fk FOREIGN KEY (source_asset_id) REFERENCES itsm_assets(id) ON DELETE CASCADE,
  CONSTRAINT itsm_asset_connections_target_fk FOREIGN KEY (target_asset_id) REFERENCES itsm_assets(id) ON DELETE CASCADE,
  CONSTRAINT itsm_asset_connections_type_fk FOREIGN KEY (connection_type_id) REFERENCES itsm_configuration(id) ON DELETE RESTRICT,
  CONSTRAINT itsm_asset_connections_creator_fk FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS itsm_form_presence (
  token CHAR(36) PRIMARY KEY,
  instance_id CHAR(36) NOT NULL,
  record_id CHAR(36) NOT NULL,
  user_id CHAR(36) NOT NULL,
  opened_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  last_seen TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  UNIQUE itsm_form_presence_record_user_uq (record_id,user_id),
  INDEX itsm_form_presence_seen_idx (last_seen),
  CONSTRAINT itsm_form_presence_instance_fk FOREIGN KEY (instance_id) REFERENCES instances(id) ON DELETE CASCADE,
  CONSTRAINT itsm_form_presence_record_fk FOREIGN KEY (record_id) REFERENCES itsm_records(id) ON DELETE CASCADE,
  CONSTRAINT itsm_form_presence_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS itsm_api_tokens (
  id CHAR(36) PRIMARY KEY,
  instance_id CHAR(36) NOT NULL,
  name VARCHAR(120) NOT NULL,
  token_prefix VARCHAR(20) NOT NULL,
  token_hash CHAR(64) NOT NULL,
  user_id CHAR(36) NOT NULL,
  created_by CHAR(36) NOT NULL,
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  last_used_at TIMESTAMP(6) NULL,
  expires_at TIMESTAMP(6) NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE itsm_api_tokens_prefix_uq (token_prefix),
  INDEX itsm_api_tokens_instance_idx (instance_id,active),
  CONSTRAINT itsm_api_tokens_instance_fk FOREIGN KEY (instance_id) REFERENCES instances(id) ON DELETE CASCADE,
  CONSTRAINT itsm_api_tokens_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT itsm_api_tokens_creator_fk FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS itsm_imap_imports (
  id CHAR(36) PRIMARY KEY,
  instance_id CHAR(36) NOT NULL,
  rule_id CHAR(36) NOT NULL,
  account_id CHAR(36) NOT NULL,
  mailbox VARCHAR(255) NOT NULL,
  uid_validity VARCHAR(32) NOT NULL,
  message_uid BIGINT UNSIGNED NOT NULL,
  record_id CHAR(36) NOT NULL,
  imported_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  UNIQUE itsm_imap_imports_message_uq (rule_id,account_id,mailbox,uid_validity,message_uid),
  CONSTRAINT itsm_imap_imports_instance_fk FOREIGN KEY (instance_id) REFERENCES instances(id) ON DELETE CASCADE,
  CONSTRAINT itsm_imap_imports_rule_fk FOREIGN KEY (rule_id) REFERENCES itsm_configuration(id) ON DELETE CASCADE,
  CONSTRAINT itsm_imap_imports_account_fk FOREIGN KEY (account_id) REFERENCES mail_accounts(id) ON DELETE CASCADE,
  CONSTRAINT itsm_imap_imports_record_fk FOREIGN KEY (record_id) REFERENCES itsm_records(id) ON DELETE CASCADE
) ENGINE=InnoDB;

ALTER TABLE client_contacts
  ADD COLUMN itsm_portal_enabled BOOLEAN NOT NULL DEFAULT FALSE AFTER primary_marker,
  ADD COLUMN itsm_portal_password_hash VARCHAR(255) NULL AFTER itsm_portal_enabled,
  ADD COLUMN preferred_language VARCHAR(12) NULL AFTER itsm_portal_password_hash;

CREATE TABLE IF NOT EXISTS access_groups (
  id CHAR(36) PRIMARY KEY, name VARCHAR(120) NOT NULL, description VARCHAR(500) NULL,
  created_by CHAR(36) NULL, created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  UNIQUE access_groups_name_uq (name), CONSTRAINT access_groups_creator_fk FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS access_group_members (
  group_id CHAR(36) NOT NULL, user_id CHAR(36) NOT NULL,
  PRIMARY KEY (group_id,user_id),
  CONSTRAINT access_group_members_group_fk FOREIGN KEY (group_id) REFERENCES access_groups(id) ON DELETE CASCADE,
  CONSTRAINT access_group_members_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS access_rules (
  id CHAR(36) PRIMARY KEY, subject_type ENUM('user','group') NOT NULL, subject_id CHAR(36) NOT NULL,
  resource_type VARCHAR(40) NOT NULL, resource_id CHAR(36) NULL,
  permission ENUM('read','write','manage') NOT NULL, effect ENUM('allow','deny') NOT NULL DEFAULT 'allow',
  created_by CHAR(36) NULL, created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  UNIQUE access_rules_scope_uq (subject_type,subject_id,resource_type,resource_id,permission),
  INDEX access_rules_resource_idx (resource_type,resource_id),
  CONSTRAINT access_rules_creator_fk FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS itsm_records (
  id CHAR(36) PRIMARY KEY, record_type ENUM('incident','change','change_activity','problem','event','operation','ubm','knowledge','news') NOT NULL,
  record_number VARCHAR(30) NOT NULL, title VARCHAR(255) NOT NULL, description LONGTEXT NULL,
  status VARCHAR(80) NOT NULL DEFAULT 'new', priority VARCHAR(80) NULL, impact VARCHAR(80) NULL, urgency VARCHAR(80) NULL,
  client_id CHAR(36) NULL, contact_id CHAR(36) NULL, dossier_id CHAR(36) NULL, category_id CHAR(36) NULL,
  assigned_user_id CHAR(36) NULL, assigned_group_id CHAR(36) NULL, parent_id CHAR(36) NULL,
  public_access BOOLEAN NOT NULL DEFAULT FALSE, closed BOOLEAN NOT NULL DEFAULT FALSE, fields_json JSON NULL,
  created_by CHAR(36) NOT NULL, created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE itsm_records_number_uq (record_number), INDEX itsm_records_type_status_idx (record_type,status),
  CONSTRAINT itsm_records_client_fk FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE SET NULL,
  CONSTRAINT itsm_records_contact_fk FOREIGN KEY (contact_id) REFERENCES client_contacts(id) ON DELETE SET NULL,
  CONSTRAINT itsm_records_dossier_fk FOREIGN KEY (dossier_id) REFERENCES dossiers(id) ON DELETE SET NULL,
  CONSTRAINT itsm_records_category_fk FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE SET NULL,
  CONSTRAINT itsm_records_assignee_fk FOREIGN KEY (assigned_user_id) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT itsm_records_group_fk FOREIGN KEY (assigned_group_id) REFERENCES access_groups(id) ON DELETE SET NULL,
  CONSTRAINT itsm_records_parent_fk FOREIGN KEY (parent_id) REFERENCES itsm_records(id) ON DELETE SET NULL,
  CONSTRAINT itsm_records_creator_fk FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS itsm_comments (
  id CHAR(36) PRIMARY KEY, record_id CHAR(36) NOT NULL, body LONGTEXT NOT NULL, internal_only BOOLEAN NOT NULL DEFAULT FALSE,
  created_by CHAR(36) NOT NULL, created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  CONSTRAINT itsm_comments_record_fk FOREIGN KEY (record_id) REFERENCES itsm_records(id) ON DELETE CASCADE,
  CONSTRAINT itsm_comments_creator_fk FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS itsm_configuration (
  id CHAR(36) PRIMARY KEY, config_type ENUM('status','priority','impact','urgency','category','subcategory','template','mail_rule','imap_rule','asset_type','connection_type','supplier','building','setting') NOT NULL,
  name VARCHAR(255) NOT NULL, client_id CHAR(36) NULL, parent_id CHAR(36) NULL, active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INT NOT NULL DEFAULT 0, config_json JSON NULL, created_by CHAR(36) NULL,
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  INDEX itsm_configuration_type_idx (config_type,active,sort_order),
  CONSTRAINT itsm_configuration_client_fk FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE,
  CONSTRAINT itsm_configuration_parent_fk FOREIGN KEY (parent_id) REFERENCES itsm_configuration(id) ON DELETE CASCADE,
  CONSTRAINT itsm_configuration_creator_fk FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS itsm_assets (
  id CHAR(36) PRIMARY KEY, object_id VARCHAR(255) NOT NULL, asset_type_id CHAR(36) NULL, client_id CHAR(36) NULL, contact_id CHAR(36) NULL,
  status VARCHAR(80) NOT NULL DEFAULT 'active', active BOOLEAN NOT NULL DEFAULT TRUE, archived BOOLEAN NOT NULL DEFAULT FALSE,
  purchase_price DECIMAL(14,2) NULL, start_date DATE NULL, end_date DATE NULL, fields_json JSON NULL,
  created_by CHAR(36) NULL, created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  UNIQUE itsm_assets_object_uq (object_id), CONSTRAINT itsm_assets_type_fk FOREIGN KEY (asset_type_id) REFERENCES itsm_configuration(id) ON DELETE SET NULL,
  CONSTRAINT itsm_assets_client_fk FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE SET NULL,
  CONSTRAINT itsm_assets_contact_fk FOREIGN KEY (contact_id) REFERENCES client_contacts(id) ON DELETE SET NULL,
  CONSTRAINT itsm_assets_creator_fk FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS itsm_task_links (
  id CHAR(36) PRIMARY KEY, left_type VARCHAR(40) NOT NULL, left_id CHAR(36) NOT NULL, relation_type VARCHAR(64) NOT NULL,
  right_type VARCHAR(40) NOT NULL, right_id CHAR(36) NOT NULL, created_by CHAR(36) NOT NULL,
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6), UNIQUE itsm_task_links_uq (left_type,left_id,relation_type,right_type,right_id),
  CONSTRAINT itsm_task_links_creator_fk FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS itsm_task_log (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, record_id CHAR(36) NOT NULL, action_type VARCHAR(64) NOT NULL,
  message TEXT NOT NULL, old_value VARCHAR(255) NULL, new_value VARCHAR(255) NULL, created_by CHAR(36) NULL,
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  CONSTRAINT itsm_task_log_record_fk FOREIGN KEY (record_id) REFERENCES itsm_records(id) ON DELETE CASCADE,
  CONSTRAINT itsm_task_log_creator_fk FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB;

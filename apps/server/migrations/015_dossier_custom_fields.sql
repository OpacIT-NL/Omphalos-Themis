CREATE TABLE IF NOT EXISTS dossier_custom_fields (
  id CHAR(36) PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  description VARCHAR(500) NULL,
  field_type ENUM('text','number','date','boolean') NOT NULL,
  is_required BOOLEAN NOT NULL DEFAULT FALSE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INT NOT NULL DEFAULT 0,
  created_by CHAR(36) NULL,
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  CONSTRAINT dossier_custom_fields_creator_fk FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE dossier_custom_fields_name_uq (name),
  INDEX dossier_custom_fields_order_idx (active,sort_order,name)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS dossier_custom_values (
  dossier_id CHAR(36) NOT NULL,
  field_id CHAR(36) NOT NULL,
  value_text TEXT NOT NULL,
  updated_by CHAR(36) NULL,
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (dossier_id,field_id),
  CONSTRAINT dossier_custom_values_dossier_fk FOREIGN KEY (dossier_id) REFERENCES dossiers(id) ON DELETE CASCADE,
  CONSTRAINT dossier_custom_values_field_fk FOREIGN KEY (field_id) REFERENCES dossier_custom_fields(id) ON DELETE CASCADE,
  CONSTRAINT dossier_custom_values_user_fk FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL,
  INDEX dossier_custom_values_field_idx (field_id)
) ENGINE=InnoDB;

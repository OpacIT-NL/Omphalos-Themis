ALTER TABLE document_templates
  ADD COLUMN revision INT UNSIGNED NOT NULL DEFAULT 1 AFTER content,
  ADD COLUMN modified_by CHAR(36) NULL AFTER created_by,
  ADD CONSTRAINT document_templates_modified_by_fk FOREIGN KEY (modified_by) REFERENCES users(id) ON DELETE SET NULL;

UPDATE document_templates SET modified_by=created_by WHERE modified_by IS NULL;

CREATE TABLE IF NOT EXISTS document_template_variables (
  id CHAR(36) NOT NULL PRIMARY KEY,
  template_id CHAR(36) NOT NULL,
  variable_key VARCHAR(80) NOT NULL,
  title VARCHAR(160) NOT NULL,
  description VARCHAR(500) NULL,
  help_text VARCHAR(1000) NULL,
  field_type ENUM('text','textarea','number','date','select','radio','boolean') NOT NULL DEFAULT 'text',
  source_key VARCHAR(120) NULL,
  options_json JSON NULL,
  default_value VARCHAR(1000) NULL,
  required BOOLEAN NOT NULL DEFAULT FALSE,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  CONSTRAINT template_variables_template_fk FOREIGN KEY (template_id) REFERENCES document_templates(id) ON DELETE CASCADE,
  UNIQUE template_variables_key_uq (template_id,variable_key),
  INDEX template_variables_order_idx (template_id,sort_order,title)
) ENGINE=InnoDB;

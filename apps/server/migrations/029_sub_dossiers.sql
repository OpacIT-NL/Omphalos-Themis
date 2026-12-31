ALTER TABLE dossiers
  ADD COLUMN parent_dossier_id CHAR(36) NULL AFTER client_id,
  ADD COLUMN sub_dossier_number TINYINT UNSIGNED NULL AFTER parent_dossier_id,
  ADD CONSTRAINT dossiers_parent_dossier_fk FOREIGN KEY (parent_dossier_id) REFERENCES dossiers(id) ON DELETE RESTRICT,
  ADD CONSTRAINT dossiers_sub_number_range_check CHECK (sub_dossier_number IS NULL OR sub_dossier_number BETWEEN 1 AND 99),
  ADD UNIQUE dossiers_parent_sub_number_uq (parent_dossier_id,sub_dossier_number),
  ADD INDEX dossiers_instance_parent_idx (instance_id,parent_dossier_id,sub_dossier_number);

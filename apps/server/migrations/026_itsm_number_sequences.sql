CREATE TABLE IF NOT EXISTS itsm_number_sequences (
  instance_id CHAR(36) NOT NULL,
  prefix VARCHAR(8) NOT NULL,
  `period` CHAR(4) NOT NULL,
  `last_value` INT UNSIGNED NOT NULL DEFAULT 0,
  updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (instance_id, prefix, `period`),
  CONSTRAINT itsm_number_sequences_instance_fk FOREIGN KEY (instance_id) REFERENCES instances(id) ON DELETE CASCADE
) ENGINE=InnoDB;

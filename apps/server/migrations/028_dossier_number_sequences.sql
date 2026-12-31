CREATE TABLE IF NOT EXISTS dossier_number_sequences (
  instance_id CHAR(36) NOT NULL,
  `period` CHAR(7) NOT NULL,
  `last_value` INT UNSIGNED NOT NULL DEFAULT 0,
  updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (instance_id,`period`),
  CONSTRAINT dossier_number_sequences_instance_fk FOREIGN KEY (instance_id) REFERENCES instances(id) ON DELETE CASCADE
) ENGINE=InnoDB;

INSERT INTO dossier_number_sequences (instance_id,`period`,`last_value`)
SELECT instance_id,LEFT(reference,7),MAX(CAST(RIGHT(reference,4) AS UNSIGNED))
FROM dossiers
WHERE reference REGEXP '^[0-9]{4}[.][0-9]{2}[.][0-9]{4}$'
GROUP BY instance_id,LEFT(reference,7)
ON DUPLICATE KEY UPDATE `last_value`=GREATEST(`last_value`,VALUES(`last_value`));

CREATE TABLE IF NOT EXISTS categories (
  id CHAR(36) PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  description VARCHAR(500) NULL,
  color ENUM('blue', 'green', 'gold', 'red', 'purple', 'gray') NOT NULL DEFAULT 'blue',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by CHAR(36) NOT NULL,
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  CONSTRAINT categories_creator_fk FOREIGN KEY (created_by) REFERENCES users(id),
  UNIQUE categories_name_uq (name)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS category_assignments (
  category_id CHAR(36) NOT NULL,
  entity_type ENUM('email', 'document', 'dossier', 'client') NOT NULL,
  entity_id CHAR(36) NOT NULL,
  assigned_by CHAR(36) NOT NULL,
  assigned_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (category_id, entity_type, entity_id),
  CONSTRAINT category_assignments_category_fk FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE CASCADE,
  CONSTRAINT category_assignments_user_fk FOREIGN KEY (assigned_by) REFERENCES users(id),
  INDEX category_assignments_entity_idx (entity_type, entity_id)
) ENGINE=InnoDB;


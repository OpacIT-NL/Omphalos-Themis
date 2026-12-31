CREATE TABLE category_scope_migration (
  old_id CHAR(36) NOT NULL,
  entity_type ENUM('email', 'document', 'dossier', 'client') NOT NULL,
  new_id CHAR(36) NOT NULL,
  PRIMARY KEY (old_id, entity_type),
  UNIQUE (new_id)
) ENGINE=InnoDB;

INSERT INTO category_scope_migration (old_id,entity_type,new_id)
SELECT id,'email',UUID() FROM categories
UNION ALL SELECT id,'document',UUID() FROM categories
UNION ALL SELECT id,'dossier',UUID() FROM categories
UNION ALL SELECT id,'client',UUID() FROM categories;

CREATE TABLE categories_split (
  id CHAR(36) PRIMARY KEY,
  entity_type ENUM('email', 'document', 'dossier', 'client') NOT NULL,
  name VARCHAR(100) NOT NULL,
  description VARCHAR(500) NULL,
  color ENUM('blue', 'green', 'gold', 'red', 'purple', 'gray') NOT NULL DEFAULT 'blue',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by CHAR(36) NOT NULL,
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  CONSTRAINT categories_split_creator_fk FOREIGN KEY (created_by) REFERENCES users(id),
  UNIQUE categories_split_type_name_uq (entity_type,name)
) ENGINE=InnoDB;

INSERT INTO categories_split (id,entity_type,name,description,color,active,created_by,created_at,updated_at)
SELECT map.new_id,map.entity_type,c.name,c.description,c.color,c.active,c.created_by,c.created_at,c.updated_at
FROM categories c JOIN category_scope_migration map ON map.old_id=c.id;

CREATE TABLE category_assignments_split (
  category_id CHAR(36) NOT NULL,
  entity_type ENUM('email', 'document', 'dossier', 'client') NOT NULL,
  entity_id CHAR(36) NOT NULL,
  assigned_by CHAR(36) NOT NULL,
  assigned_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (category_id, entity_type, entity_id),
  CONSTRAINT category_assignments_split_category_fk FOREIGN KEY (category_id) REFERENCES categories_split(id) ON DELETE CASCADE,
  CONSTRAINT category_assignments_split_user_fk FOREIGN KEY (assigned_by) REFERENCES users(id),
  INDEX category_assignments_split_entity_idx (entity_type, entity_id)
) ENGINE=InnoDB;

INSERT INTO category_assignments_split (category_id,entity_type,entity_id,assigned_by,assigned_at)
SELECT map.new_id,ca.entity_type,ca.entity_id,ca.assigned_by,ca.assigned_at
FROM category_assignments ca
JOIN category_scope_migration map ON map.old_id=ca.category_id AND map.entity_type=ca.entity_type;

DROP TABLE category_assignments;
DROP TABLE categories;
RENAME TABLE categories_split TO categories, category_assignments_split TO category_assignments;
DROP TABLE category_scope_migration;

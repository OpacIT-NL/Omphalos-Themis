CREATE TABLE IF NOT EXISTS dossier_party_roles (
  id CHAR(36) NOT NULL PRIMARY KEY,
  instance_id CHAR(36) NOT NULL,
  name VARCHAR(100) NOT NULL,
  description VARCHAR(500) NULL,
  color ENUM('blue','green','gold','red','purple','gray') NOT NULL DEFAULT 'blue',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  CONSTRAINT dossier_party_roles_instance_fk FOREIGN KEY (instance_id) REFERENCES instances(id) ON DELETE CASCADE,
  UNIQUE dossier_party_roles_name_uq (instance_id,name),
  INDEX dossier_party_roles_order_idx (instance_id,active,sort_order,name)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS dossier_parties (
  id CHAR(36) NOT NULL PRIMARY KEY,
  dossier_id CHAR(36) NOT NULL,
  contact_id CHAR(36) NOT NULL,
  role_id CHAR(36) NOT NULL,
  notes VARCHAR(1000) NULL,
  created_by CHAR(36) NULL,
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  CONSTRAINT dossier_parties_dossier_fk FOREIGN KEY (dossier_id) REFERENCES dossiers(id) ON DELETE CASCADE,
  CONSTRAINT dossier_parties_contact_fk FOREIGN KEY (contact_id) REFERENCES client_contacts(id) ON DELETE RESTRICT,
  CONSTRAINT dossier_parties_role_fk FOREIGN KEY (role_id) REFERENCES dossier_party_roles(id) ON DELETE RESTRICT,
  CONSTRAINT dossier_parties_creator_fk FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE dossier_parties_contact_uq (dossier_id,contact_id),
  INDEX dossier_parties_role_idx (role_id),
  INDEX dossier_parties_contact_idx (contact_id)
) ENGINE=InnoDB;

INSERT INTO dossier_party_roles (id,instance_id,name,description,color,sort_order)
SELECT UUID(),id,'Other party','A person or organization involved in the dossier.','blue',10 FROM instances;
INSERT INTO dossier_party_roles (id,instance_id,name,description,color,sort_order)
SELECT UUID(),id,'Representative','A legal or authorized representative.','purple',20 FROM instances;
INSERT INTO dossier_party_roles (id,instance_id,name,description,color,sort_order)
SELECT UUID(),id,'Expert','An adviser or subject-matter expert.','gold',30 FROM instances;
INSERT INTO dossier_party_roles (id,instance_id,name,description,color,sort_order)
SELECT UUID(),id,'Witness','A witness or other information provider.','green',40 FROM instances;

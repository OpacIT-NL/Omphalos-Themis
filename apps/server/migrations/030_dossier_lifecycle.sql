ALTER TABLE dossiers MODIFY status VARCHAR(40) NOT NULL DEFAULT 'open';

CREATE TABLE IF NOT EXISTS dossier_statuses (
  id CHAR(36) NOT NULL PRIMARY KEY,
  instance_id CHAR(36) NOT NULL,
  status_key VARCHAR(40) NOT NULL,
  name VARCHAR(100) NOT NULL,
  description VARCHAR(500) NULL,
  color ENUM('blue','green','gold','red','purple','gray') NOT NULL DEFAULT 'blue',
  lifecycle_phase ENUM('intake','active','waiting','completed','archived') NOT NULL DEFAULT 'active',
  initial_marker TINYINT NULL,
  is_closed BOOLEAN NOT NULL DEFAULT FALSE,
  is_archived BOOLEAN NOT NULL DEFAULT FALSE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  CONSTRAINT dossier_statuses_instance_fk FOREIGN KEY (instance_id) REFERENCES instances(id) ON DELETE CASCADE,
  CONSTRAINT dossier_statuses_initial_check CHECK (initial_marker IS NULL OR initial_marker=1),
  UNIQUE dossier_statuses_key_uq (instance_id,status_key),
  UNIQUE dossier_statuses_name_uq (instance_id,name),
  UNIQUE dossier_statuses_one_initial_uq (instance_id,initial_marker),
  INDEX dossier_statuses_order_idx (instance_id,active,sort_order,name)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS dossier_status_transitions (
  from_status_id CHAR(36) NOT NULL,
  to_status_id CHAR(36) NOT NULL,
  requires_note BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (from_status_id,to_status_id),
  CONSTRAINT dossier_status_transitions_from_fk FOREIGN KEY (from_status_id) REFERENCES dossier_statuses(id) ON DELETE CASCADE,
  CONSTRAINT dossier_status_transitions_to_fk FOREIGN KEY (to_status_id) REFERENCES dossier_statuses(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS dossier_status_history (
  id CHAR(36) NOT NULL PRIMARY KEY,
  dossier_id CHAR(36) NOT NULL,
  from_status_key VARCHAR(40) NULL,
  to_status_key VARCHAR(40) NOT NULL,
  changed_by CHAR(36) NULL,
  note VARCHAR(1000) NULL,
  changed_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  CONSTRAINT dossier_status_history_dossier_fk FOREIGN KEY (dossier_id) REFERENCES dossiers(id) ON DELETE CASCADE,
  CONSTRAINT dossier_status_history_user_fk FOREIGN KEY (changed_by) REFERENCES users(id) ON DELETE SET NULL,
  INDEX dossier_status_history_dossier_date_idx (dossier_id,changed_at)
) ENGINE=InnoDB;

INSERT INTO dossier_statuses (id,instance_id,status_key,name,description,color,lifecycle_phase,initial_marker,is_closed,is_archived,sort_order)
SELECT UUID(),id,'open','Open','Work can be performed on the dossier.','blue','active',1,FALSE,FALSE,10 FROM instances;
INSERT INTO dossier_statuses (id,instance_id,status_key,name,description,color,lifecycle_phase,is_closed,is_archived,sort_order)
SELECT UUID(),id,'on_hold','On hold','Work is temporarily waiting.','gold','waiting',FALSE,FALSE,20 FROM instances;
INSERT INTO dossier_statuses (id,instance_id,status_key,name,description,color,lifecycle_phase,is_closed,is_archived,sort_order)
SELECT UUID(),id,'closed','Closed','The dossier has been completed.','green','completed',TRUE,FALSE,30 FROM instances;
INSERT INTO dossier_statuses (id,instance_id,status_key,name,description,color,lifecycle_phase,is_closed,is_archived,sort_order)
SELECT UUID(),id,'archived','Archived','The dossier is retained as an archived record.','gray','archived',TRUE,TRUE,40 FROM instances;

INSERT INTO dossier_status_transitions (from_status_id,to_status_id,requires_note)
SELECT f.id,t.id,FALSE FROM dossier_statuses f JOIN dossier_statuses t ON t.instance_id=f.instance_id
WHERE (f.status_key='open' AND t.status_key IN ('on_hold','closed'))
   OR (f.status_key='on_hold' AND t.status_key IN ('open','closed'))
   OR (f.status_key='closed' AND t.status_key IN ('open','archived'))
   OR (f.status_key='archived' AND t.status_key='open');

INSERT INTO dossier_status_history (id,dossier_id,to_status_key,changed_by,note,changed_at)
SELECT UUID(),id,status,created_by,'Existing dossier imported into lifecycle history',created_at FROM dossiers;

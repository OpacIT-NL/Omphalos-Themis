CREATE TABLE IF NOT EXISTS dossier_budgets (
  dossier_id CHAR(36) NOT NULL PRIMARY KEY,
  currency CHAR(3) NOT NULL DEFAULT 'EUR',
  total_amount DECIMAL(15,2) NOT NULL DEFAULT 0.00,
  time_budget_minutes INT UNSIGNED NOT NULL DEFAULT 0,
  hourly_rate DECIMAL(15,2) NOT NULL DEFAULT 0.00,
  notes TEXT NULL,
  created_by CHAR(36) NULL,
  updated_by CHAR(36) NULL,
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  CONSTRAINT dossier_budgets_dossier_fk FOREIGN KEY (dossier_id) REFERENCES dossiers(id) ON DELETE CASCADE,
  CONSTRAINT dossier_budgets_creator_fk FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT dossier_budgets_updater_fk FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT dossier_budgets_amount_check CHECK (total_amount >= 0),
  CONSTRAINT dossier_budgets_rate_check CHECK (hourly_rate >= 0)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS dossier_budget_lines (
  id CHAR(36) NOT NULL PRIMARY KEY,
  dossier_id CHAR(36) NOT NULL,
  category VARCHAR(100) NULL,
  description VARCHAR(240) NOT NULL,
  budgeted_amount DECIMAL(15,2) NOT NULL DEFAULT 0.00,
  actual_amount DECIMAL(15,2) NOT NULL DEFAULT 0.00,
  notes TEXT NULL,
  sort_order INT NOT NULL DEFAULT 0,
  created_by CHAR(36) NULL,
  updated_by CHAR(36) NULL,
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  CONSTRAINT dossier_budget_lines_dossier_fk FOREIGN KEY (dossier_id) REFERENCES dossiers(id) ON DELETE CASCADE,
  CONSTRAINT dossier_budget_lines_creator_fk FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT dossier_budget_lines_updater_fk FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT dossier_budget_lines_budgeted_check CHECK (budgeted_amount >= 0),
  CONSTRAINT dossier_budget_lines_actual_check CHECK (actual_amount >= 0),
  INDEX dossier_budget_lines_order_idx (dossier_id,sort_order,description)
) ENGINE=InnoDB;

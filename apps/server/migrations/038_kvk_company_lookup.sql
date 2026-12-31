ALTER TABLE clients
  ADD COLUMN kvk_number CHAR(8) NULL AFTER client_type,
  ADD COLUMN rsin CHAR(9) NULL AFTER kvk_number,
  ADD COLUMN legal_form VARCHAR(200) NULL AFTER rsin,
  ADD COLUMN trade_names_json JSON NULL AFTER legal_form,
  ADD COLUMN sbi_activities_json JSON NULL AFTER trade_names_json,
  ADD COLUMN kvk_non_mailing BOOLEAN NULL AFTER sbi_activities_json,
  ADD COLUMN kvk_verified_at DATETIME(6) NULL AFTER kvk_non_mailing,
  ADD CONSTRAINT clients_kvk_number_check CHECK (kvk_number IS NULL OR kvk_number REGEXP '^[0-9]{8}$'),
  ADD CONSTRAINT clients_rsin_check CHECK (rsin IS NULL OR rsin REGEXP '^[0-9]{9}$'),
  ADD UNIQUE clients_instance_kvk_uq (instance_id,kvk_number);

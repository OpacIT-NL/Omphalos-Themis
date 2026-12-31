CREATE TABLE IF NOT EXISTS mail_account_users (
  account_id CHAR(36) NOT NULL,
  user_id CHAR(36) NOT NULL,
  created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (account_id,user_id),
  CONSTRAINT mail_account_users_account_fk FOREIGN KEY (account_id) REFERENCES mail_accounts(id) ON DELETE CASCADE,
  CONSTRAINT mail_account_users_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX mail_account_users_user_idx (user_id)
) ENGINE=InnoDB;

INSERT IGNORE INTO mail_account_users (account_id,user_id)
SELECT id,user_id FROM mail_accounts;

ALTER TABLE mail_accounts
  DROP FOREIGN KEY mail_accounts_user_fk;

ALTER TABLE mail_accounts
  MODIFY user_id CHAR(36) NULL,
  DROP INDEX mail_accounts_instance_user_label_uq,
  ADD INDEX mail_accounts_instance_label_idx (instance_id,label),
  ADD CONSTRAINT mail_accounts_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL;

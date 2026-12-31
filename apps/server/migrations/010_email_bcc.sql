ALTER TABLE email_messages
  ADD COLUMN bcc_json JSON NULL AFTER cc_json;

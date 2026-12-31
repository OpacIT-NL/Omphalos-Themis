ALTER TABLE clients
  ADD COLUMN client_type ENUM('company','natural_person') NOT NULL DEFAULT 'company' AFTER instance_id;

ALTER TABLE client_contacts
  ADD COLUMN natural_person_marker TINYINT NULL AFTER primary_marker,
  ADD CONSTRAINT client_contacts_natural_person_check CHECK (natural_person_marker IS NULL OR natural_person_marker=1),
  ADD UNIQUE client_contacts_one_natural_person_uq (client_id,natural_person_marker);

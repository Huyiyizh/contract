-- MySQL 8 schema mapped one-to-one from the application's SQLite model.
-- Business column names intentionally match the source; no customer/project/currency fields are synthesized.

CREATE TABLE IF NOT EXISTS users (
  id VARCHAR(64) NOT NULL,
  username VARCHAR(32) NOT NULL,
  display_name VARCHAR(255) NOT NULL,
  password_salt VARCHAR(255) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  email VARCHAR(320) NULL,
  flower_name VARCHAR(255) NULL,
  department_id VARCHAR(64) NULL,
  team_id VARCHAR(64) NULL,
  position_id VARCHAR(64) NULL,
  role VARCHAR(50) NOT NULL DEFAULT 'member',
  status TINYINT NOT NULL DEFAULT 1,
  deleted_at DATETIME(3) NULL,
  last_login_at DATETIME(3) NULL,
  updated_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uk_users_username (username)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS departments (
  id VARCHAR(64) NOT NULL,
  name VARCHAR(255) NOT NULL,
  sort_order INT NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  UNIQUE KEY uk_departments_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS positions (
  id VARCHAR(64) NOT NULL,
  name VARCHAR(255) NOT NULL,
  role VARCHAR(50) NOT NULL DEFAULT 'member',
  sort_order INT NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  UNIQUE KEY uk_positions_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS teams (
  id VARCHAR(64) NOT NULL,
  department_id VARCHAR(64) NOT NULL,
  name VARCHAR(255) NOT NULL,
  leader_profile_id VARCHAR(64) NULL,
  sort_order INT NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  UNIQUE KEY uk_teams_department_name (department_id, name),
  CONSTRAINT fk_teams_department FOREIGN KEY (department_id) REFERENCES departments(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS staff_profiles (
  id VARCHAR(64) NOT NULL,
  username VARCHAR(32) NOT NULL,
  email VARCHAR(320) NOT NULL,
  flower_name VARCHAR(255) NOT NULL,
  department_id VARCHAR(64) NULL,
  team_id VARCHAR(64) NULL,
  position_id VARCHAR(64) NOT NULL,
  registered_user_id VARCHAR(64) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uk_staff_profiles_username (username),
  UNIQUE KEY uk_staff_profiles_flower_name (flower_name),
  CONSTRAINT fk_staff_profiles_department FOREIGN KEY (department_id) REFERENCES departments(id) ON DELETE SET NULL,
  CONSTRAINT fk_staff_profiles_team FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE SET NULL,
  CONSTRAINT fk_staff_profiles_position FOREIGN KEY (position_id) REFERENCES positions(id) ON DELETE RESTRICT,
  CONSTRAINT fk_staff_profiles_user FOREIGN KEY (registered_user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS contracts (
  id VARCHAR(64) NOT NULL,
  no VARCHAR(255) NOT NULL,
  company VARCHAR(255) NOT NULL,
  project VARCHAR(500) NOT NULL,
  signed_date DATE NULL,
  amount DECIMAL(18,2) NOT NULL DEFAULT 0.00,
  pay_by_ratio TINYINT NOT NULL DEFAULT 1,
  total_installments INT NOT NULL DEFAULT 1,
  user_id VARCHAR(64) NOT NULL DEFAULT 'user_admin',
  deleted_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  KEY idx_contracts_user_date (user_id, signed_date),
  CONSTRAINT fk_contracts_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS payments (
  id VARCHAR(64) NOT NULL,
  contract_id VARCHAR(64) NOT NULL,
  installment_no INT NOT NULL,
  type VARCHAR(255) NULL,
  ratio VARCHAR(255) NULL,
  amount DECIMAL(18,2) NOT NULL DEFAULT 0.00,
  paid TINYINT NOT NULL DEFAULT 0,
  due_date DATE NULL,
  paid_date DATE NULL,
  collection_recorded TINYINT NOT NULL DEFAULT 0,
  note TEXT NULL,
  PRIMARY KEY (id),
  KEY idx_payments_contract_no (contract_id, installment_no),
  KEY idx_payments_due_paid (due_date, paid),
  CONSTRAINT fk_payments_contract FOREIGN KEY (contract_id) REFERENCES contracts(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS email_codes (
  id VARCHAR(64) NOT NULL,
  username VARCHAR(32) NOT NULL,
  email VARCHAR(320) NOT NULL,
  purpose VARCHAR(50) NOT NULL,
  code VARCHAR(32) NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  used TINYINT NOT NULL DEFAULT 0,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  used_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  KEY idx_email_codes_lookup (username, email, purpose, code, used_at, created_at),
  KEY idx_email_codes_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sessions (
  token VARCHAR(255) NOT NULL,
  user_id VARCHAR(64) NOT NULL,
  username VARCHAR(32) NOT NULL,
  display_name VARCHAR(255) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (token),
  CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS user_sessions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id VARCHAR(64) NOT NULL,
  token_hash VARCHAR(255) NOT NULL,
  expires_at DATETIME(3) NULL,
  revoked_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uk_user_sessions_token_hash (token_hash),
  KEY idx_user_sessions_user (user_id),
  CONSTRAINT fk_user_sessions_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- These three tables are already part of the current application behavior:
-- optimistic-save revisions, partial-payment entries, and save auditing.
CREATE TABLE IF NOT EXISTS user_state_revisions (
  user_id VARCHAR(64) NOT NULL,
  revision BIGINT UNSIGNED NOT NULL DEFAULT 0,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (user_id),
  CONSTRAINT fk_state_revisions_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS payment_collections (
  id VARCHAR(64) NOT NULL,
  payment_id VARCHAR(64) NOT NULL,
  contract_id VARCHAR(64) NOT NULL,
  amount DECIMAL(18,2) NOT NULL DEFAULT 0.00,
  received_date DATE NULL,
  note TEXT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_payment_collections_payment (payment_id),
  KEY idx_payment_collections_contract_date (contract_id, received_date),
  CONSTRAINT fk_payment_collections_payment FOREIGN KEY (payment_id) REFERENCES payments(id) ON DELETE CASCADE,
  CONSTRAINT fk_payment_collections_contract FOREIGN KEY (contract_id) REFERENCES contracts(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id VARCHAR(64) NULL,
  action VARCHAR(50) NOT NULL,
  entity_type VARCHAR(50) NOT NULL,
  entity_id VARCHAR(64) NULL,
  new_data JSON NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_audit_logs_user_created (user_id, created_at),
  CONSTRAINT fk_audit_logs_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

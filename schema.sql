CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  email VARCHAR(255) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  name VARCHAR(100) NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  timezone VARCHAR(64) NOT NULL DEFAULT 'Asia/Seoul',
  active_term_id INT,
  auth_version INT NOT NULL DEFAULT 1
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS terms (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  name VARCHAR(60) NOT NULL,
  starts_on DATE,
  ends_on DATE,
  UNIQUE KEY term_names(user_id,name),
  FOREIGN KEY(user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS courses (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  name VARCHAR(255) NOT NULL,
  professor VARCHAR(255),
  day_of_week TINYINT,
  start_time TIME,
  end_time TIME,
  term_id INT,
  color VARCHAR(16) NOT NULL DEFAULT 'mint',
  version INT NOT NULL DEFAULT 1,
  KEY by_term(user_id,term_id),
  FOREIGN KEY(user_id) REFERENCES users(id),
  FOREIGN KEY(term_id) REFERENCES terms(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS meetings (
  id INT AUTO_INCREMENT PRIMARY KEY,
  course_id INT NOT NULL,
  day_of_week TINYINT NOT NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  room VARCHAR(100) NOT NULL DEFAULT '',
  INDEX by_course(course_id,day_of_week,start_time),
  FOREIGN KEY(course_id) REFERENCES courses(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS meeting_changes (
  course_id INT NOT NULL,
  original_date DATE NOT NULL,
  original_start TIME NOT NULL,
  new_date DATE,
  start_time TIME,
  end_time TIME,
  room VARCHAR(100) NOT NULL DEFAULT '',
  PRIMARY KEY(course_id,original_date,original_start),
  FOREIGN KEY(course_id) REFERENCES courses(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS tasks (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  course_id INT,
  title VARCHAR(255) NOT NULL,
  description TEXT,
  due_date DATE,
  status VARCHAR(20) DEFAULT 'pending',
  priority TINYINT DEFAULT 2,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  term_id INT,
  due_time TIME,
  removed_at DATETIME,
  version INT NOT NULL DEFAULT 1,
  KEY by_deadline(user_id,term_id,removed_at,status,due_date),
  FOREIGN KEY(user_id) REFERENCES users(id),
  FOREIGN KEY(course_id) REFERENCES courses(id),
  FOREIGN KEY(term_id) REFERENCES terms(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS planner_sessions (
  digest CHAR(64) CHARACTER SET ascii PRIMARY KEY,
  expires BIGINT NOT NULL,
  payload JSON NOT NULL,
  KEY session_expiry(expires)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS planner_migrations (
  version INT PRIMARY KEY,
  applied_at DATETIME DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

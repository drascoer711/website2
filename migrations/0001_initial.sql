PRAGMA foreign_keys = ON;

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('super_admin', 'admin', 'analyst', 'viewer')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  disabled_at TEXT
);

CREATE TABLE audit_logs (
  id TEXT PRIMARY KEY,
  actor_id TEXT,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT,
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (actor_id) REFERENCES users(id)
);

CREATE TABLE ip_investigations (
  id TEXT PRIMARY KEY,
  created_by TEXT NOT NULL,
  ip_address TEXT NOT NULL,
  source_json TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (created_by) REFERENCES users(id)
);

CREATE TABLE visitor_sessions (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL,
  visitor_key TEXT NOT NULL,
  public_ip TEXT,
  country TEXT,
  region TEXT,
  city TEXT,
  network_org TEXT,
  browser TEXT,
  operating_system TEXT,
  device TEXT,
  first_seen TEXT NOT NULL,
  last_seen TEXT NOT NULL,
  visit_count INTEGER NOT NULL DEFAULT 1,
  referrer TEXT
);

CREATE UNIQUE INDEX visitor_session_site_key ON visitor_sessions(site_id, visitor_key);
CREATE INDEX visitor_session_last_seen ON visitor_sessions(last_seen);
CREATE INDEX visitor_session_country ON visitor_sessions(country);

CREATE TABLE visitor_page_views (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  page_path TEXT NOT NULL,
  viewed_at TEXT NOT NULL,
  FOREIGN KEY (session_id) REFERENCES visitor_sessions(id) ON DELETE CASCADE
);

CREATE INDEX visitor_page_viewed_at ON visitor_page_views(viewed_at);

CREATE TABLE monitoring_targets (
  id TEXT PRIMARY KEY,
  created_by TEXT NOT NULL,
  ip_address TEXT NOT NULL,
  label TEXT NOT NULL,
  authorization_note TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_checked TEXT,
  last_status TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (created_by) REFERENCES users(id)
);

CREATE TABLE security_events (
  id TEXT PRIMARY KEY,
  severity TEXT NOT NULL CHECK (severity IN ('info', 'low', 'medium', 'high', 'critical')),
  event_type TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE integrations (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL UNIQUE,
  configured INTEGER NOT NULL DEFAULT 0,
  last_checked TEXT,
  status TEXT NOT NULL DEFAULT 'not_configured'
);

INSERT INTO integrations (id, provider) VALUES
  ('rdap', 'rdap'),
  ('ipinfo', 'ipinfo'),
  ('abuseipdb', 'abuseipdb'),
  ('virustotal', 'virustotal');

CREATE TABLE privacy_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  retention_days INTEGER NOT NULL DEFAULT 30 CHECK (retention_days BETWEEN 1 AND 365),
  collect_ip INTEGER NOT NULL DEFAULT 1 CHECK (collect_ip IN (0, 1)),
  updated_by TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (updated_by) REFERENCES users(id)
);

INSERT INTO privacy_settings (id, retention_days, collect_ip) VALUES (1, 30, 1);

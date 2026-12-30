// The shape of the project database. docs/data-format.md explains every table and column to people
// who open the file without the workboard. Add a new version at the end of `versions`; never edit
// one that has been released.
export const APPLICATION=0x57424434 // "WBD4": tells this format from the boards of 3.x

export const statuses=['waiting','active','held','done','canceled']
export const statusNames={waiting:'시작 전',active:'진행',held:'보류',done:'완료',canceled:'취소'}
export const modes=['manual','auto','external','board']
export const recordTypes={decision:'결정',change:'변경',finding:'발견',cause:'원인',fix:'해결',warning:'주의사항',handover:'인계',result:'결과',memo:'메모'}
export const linkKinds={needs:'선행',related:'관련',follows:'후속'}
const list=a=>a.map(x=>"'"+x+"'").join(',')

const first=`
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL CHECK(json_valid(value))) STRICT;

CREATE TABLE items (
  id TEXT PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,
  type TEXT NOT NULL CHECK(type IN ('task','group')),
  title TEXT NOT NULL CHECK(length(trim(title))>0),
  body TEXT NOT NULL DEFAULT '',
  criteria TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'waiting' CHECK(status IN (${list(statuses)})),
  priority INTEGER NOT NULL DEFAULT 0 CHECK(priority BETWEEN -2 AND 2),
  category TEXT,
  group_id TEXT REFERENCES items(id),
  completion TEXT CHECK(completion IN ('auto','explicit')),
  role TEXT,
  mode TEXT CHECK(mode IN (${list(modes)})),
  effort TEXT,
  escalate TEXT,
  needs_screen INTEGER NOT NULL DEFAULT 0 CHECK(needs_screen IN (0,1)),
  approvals TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(approvals)),
  hold_reason TEXT,
  resume_on TEXT CHECK(resume_on IN ('manual','ready','time','event')),
  resume_at INTEGER,
  requested_at INTEGER,
  request TEXT CHECK(request IN ('next','extra')),
  due_at INTEGER,
  summary TEXT,
  ack INTEGER NOT NULL DEFAULT 0 CHECK(ack IN (0,1)),
  acked_at INTEGER,
  source TEXT,
  source_key TEXT,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  started_at INTEGER,
  finished_at INTEGER,
  version INTEGER NOT NULL DEFAULT 1,
  extra TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(extra)),
  CHECK(type='task' OR group_id IS NULL),
  CHECK((type='group')=(completion IS NOT NULL)),
  CHECK((status='held')=(resume_on IS NOT NULL)),
  CHECK((status IN ('done','canceled'))=(finished_at IS NOT NULL)),
  UNIQUE(source,source_key)
) STRICT;
CREATE INDEX items_status ON items(status,priority DESC,number);
CREATE INDEX items_group ON items(group_id) WHERE group_id IS NOT NULL;
CREATE INDEX items_finished ON items(type,status,finished_at DESC);
CREATE INDEX items_unseen ON items(finished_at) WHERE ack=1 AND acked_at IS NULL AND status='done';
CREATE INDEX items_due ON items(due_at) WHERE due_at IS NOT NULL;

CREATE TABLE links (
  from_id TEXT NOT NULL REFERENCES items(id),
  to_id TEXT NOT NULL REFERENCES items(id),
  kind TEXT NOT NULL CHECK(kind IN (${list(Object.keys(linkKinds))})),
  PRIMARY KEY(from_id,to_id,kind), CHECK(from_id<>to_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX links_to ON links(to_id,kind);

CREATE TABLE tags (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE) STRICT;
CREATE TABLE item_tags (item_id TEXT NOT NULL REFERENCES items(id), tag_id INTEGER NOT NULL REFERENCES tags(id), PRIMARY KEY(item_id,tag_id)) STRICT, WITHOUT ROWID;

CREATE TABLE runs (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES items(id),
  status TEXT NOT NULL CHECK(status IN ('starting','running','waiting','ended')),
  executor TEXT NOT NULL,
  session TEXT,
  model TEXT,
  effort TEXT,
  role TEXT,
  slot INTEGER,
  folder TEXT,
  host TEXT,
  origin TEXT NOT NULL CHECK(origin IN ('auto','now','manual','external')),
  reason TEXT,
  outcome TEXT CHECK(outcome IN ('done','canceled','handed_over','lost','failed','returned')),
  nudges INTEGER NOT NULL DEFAULT 0,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  detail TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(detail)),
  CHECK((status='ended')=(ended_at IS NOT NULL)),
  CHECK(status NOT IN ('waiting','ended') OR slot IS NULL)
) STRICT;
CREATE UNIQUE INDEX runs_owner ON runs(item_id) WHERE ended_at IS NULL;
CREATE UNIQUE INDEX runs_slot ON runs(host,role,slot) WHERE slot IS NOT NULL;
CREATE INDEX runs_item ON runs(item_id,started_at);
CREATE INDEX runs_session ON runs(session) WHERE session IS NOT NULL;

CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  item_id TEXT REFERENCES items(id),
  run_id TEXT REFERENCES runs(id),
  actor TEXT NOT NULL,
  kind TEXT NOT NULL,
  text TEXT NOT NULL DEFAULT '',
  data TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(data)),
  key TEXT UNIQUE
) STRICT;
CREATE INDEX events_item ON events(item_id,id);
CREATE INDEX events_kind ON events(kind,at);
CREATE INDEX events_run ON events(run_id) WHERE run_id IS NOT NULL;

CREATE TABLE records (
  id TEXT PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,
  type TEXT NOT NULL CHECK(type IN (${list(Object.keys(recordTypes))})),
  item_id TEXT REFERENCES items(id),
  run_id TEXT REFERENCES runs(id),
  title TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  author TEXT NOT NULL,
  at INTEGER NOT NULL,
  replaces TEXT REFERENCES records(id),
  key TEXT UNIQUE,
  extra TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(extra))
) STRICT;
CREATE INDEX records_item ON records(item_id,at);
CREATE INDEX records_type ON records(type,at DESC);
CREATE INDEX records_replaces ON records(replaces) WHERE replaces IS NOT NULL;
CREATE TABLE record_items (record_id TEXT NOT NULL REFERENCES records(id), item_id TEXT NOT NULL REFERENCES items(id), PRIMARY KEY(record_id,item_id)) STRICT, WITHOUT ROWID;

CREATE TABLE questions (
  id TEXT PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,
  kind TEXT NOT NULL DEFAULT 'question' CHECK(kind IN ('question','problem')),
  item_id TEXT REFERENCES items(id),
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  choices TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(choices)),
  recommend INTEGER,
  why TEXT NOT NULL DEFAULT '',
  required INTEGER NOT NULL DEFAULT 0 CHECK(required IN (0,1)),
  priority INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1)),
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','answered','withdrawn')),
  choice INTEGER,
  answer TEXT,
  asked_by TEXT NOT NULL,
  asked_at INTEGER NOT NULL,
  answered_by TEXT,
  answered_at INTEGER,
  key TEXT
) STRICT;
CREATE UNIQUE INDEX questions_key ON questions(key) WHERE key IS NOT NULL AND status='open';
CREATE INDEX questions_open ON questions(status,item_id);
CREATE INDEX questions_item ON questions(item_id) WHERE item_id IS NOT NULL;

CREATE TABLE approvals (
  id TEXT PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,
  item_id TEXT REFERENCES items(id),
  point TEXT NOT NULL CHECK(point IN ('start','action','complete')),
  action TEXT NOT NULL DEFAULT '',
  target TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL,
  digest TEXT NOT NULL,
  why TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','held','approved','rejected','replaced')),
  requested_by TEXT NOT NULL,
  requested_at INTEGER NOT NULL,
  decided_by TEXT,
  decided_at INTEGER,
  note TEXT,
  used_at INTEGER,
  used_by TEXT,
  used_key TEXT,
  result TEXT,
  CHECK((status IN ('approved','rejected'))=(decided_at IS NOT NULL) OR status IN ('replaced','held')),
  CHECK(used_at IS NULL OR status IN ('approved','replaced'))
) STRICT;
CREATE UNIQUE INDEX approvals_live ON approvals(ifnull(item_id,''),point,action,target) WHERE status IN ('pending','held');
CREATE INDEX approvals_item ON approvals(item_id,point);

CREATE TABLE attachments (
  id TEXT PRIMARY KEY,
  item_id TEXT REFERENCES items(id),
  record_id TEXT REFERENCES records(id),
  question_id TEXT REFERENCES questions(id),
  approval_id TEXT REFERENCES approvals(id),
  purpose TEXT NOT NULL CHECK(purpose IN ('reference','result')),
  kind TEXT NOT NULL CHECK(kind IN ('image','document','file','link','commit','log')),
  title TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL,
  repo TEXT,
  stored TEXT,
  hash TEXT,
  size INTEGER,
  added_by TEXT NOT NULL,
  at INTEGER NOT NULL,
  removed_at INTEGER,
  CHECK(item_id IS NOT NULL OR record_id IS NOT NULL OR question_id IS NOT NULL OR approval_id IS NOT NULL)
) STRICT;
CREATE INDEX attachments_item ON attachments(item_id) WHERE item_id IS NOT NULL;
CREATE INDEX attachments_hash ON attachments(hash) WHERE hash IS NOT NULL;

CREATE TABLE templates (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, data TEXT NOT NULL CHECK(json_valid(data)), updated_at INTEGER NOT NULL) STRICT;

CREATE TABLE schedules (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  job TEXT NOT NULL CHECK(job IN ('task','backup','verify')),
  item_id TEXT REFERENCES items(id),
  template TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(template)),
  rule TEXT NOT NULL CHECK(json_valid(rule)),
  missed TEXT NOT NULL DEFAULT 'latest' CHECK(missed IN ('skip','latest','all','ask')),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
  host TEXT,
  next_at INTEGER,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;
CREATE TABLE occurrences (
  schedule_id TEXT NOT NULL REFERENCES schedules(id),
  due_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('started','done','failed','skipped','ask')),
  item_id TEXT REFERENCES items(id),
  at INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  PRIMARY KEY(schedule_id,due_at)
) STRICT, WITHOUT ROWID;

CREATE TRIGGER events_keep BEFORE UPDATE ON events BEGIN SELECT RAISE(ABORT,'history is append only'); END;
CREATE TRIGGER events_stay BEFORE DELETE ON events BEGIN SELECT RAISE(ABORT,'history is append only'); END;
CREATE TRIGGER records_keep BEFORE UPDATE ON records BEGIN SELECT RAISE(ABORT,'records are append only'); END;
CREATE TRIGGER records_stay BEFORE DELETE ON records BEGIN SELECT RAISE(ABORT,'records are append only'); END;
CREATE TRIGGER approvals_keep BEFORE UPDATE OF point,action,target,content,digest,item_id,requested_by,requested_at ON approvals
  BEGIN SELECT RAISE(ABORT,'an approval keeps what it was asked for'); END;
CREATE TRIGGER approvals_decided BEFORE UPDATE OF status,decided_by,decided_at,note ON approvals
  WHEN OLD.status IN ('approved','rejected','replaced') AND NOT (NEW.status='replaced' AND NEW.decided_by IS OLD.decided_by AND NEW.decided_at IS OLD.decided_at AND NEW.note IS OLD.note)
  BEGIN SELECT RAISE(ABORT,'a decided approval stays'); END;
CREATE TRIGGER approvals_once BEFORE UPDATE OF used_at,used_key ON approvals WHEN OLD.used_at IS NOT NULL
  BEGIN SELECT RAISE(ABORT,'an approval is used once'); END;
CREATE TRIGGER approvals_stay BEFORE DELETE ON approvals BEGIN SELECT RAISE(ABORT,'an approval stays'); END;
`
// A schedule may run a command. Each round keeps when it began and ended, and the process that runs it.
// SQLite cannot change a CHECK, so both tables are made anew with their rows.
const second=`
CREATE TABLE schedules2 (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  job TEXT NOT NULL CHECK(job IN ('task','backup','verify','command')),
  item_id TEXT REFERENCES items(id),
  template TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(template)),
  rule TEXT NOT NULL CHECK(json_valid(rule)),
  missed TEXT NOT NULL DEFAULT 'latest' CHECK(missed IN ('skip','latest','all','ask')),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
  host TEXT,
  next_at INTEGER,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;
CREATE TABLE occurrences2 (
  schedule_id TEXT NOT NULL REFERENCES schedules2(id),
  due_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('started','done','failed','skipped','ask')),
  item_id TEXT REFERENCES items(id),
  at INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  ended_at INTEGER,
  detail TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(detail)),
  PRIMARY KEY(schedule_id,due_at)
) STRICT, WITHOUT ROWID;
INSERT INTO schedules2 SELECT * FROM schedules;
INSERT INTO occurrences2(schedule_id,due_at,status,item_id,at,note) SELECT * FROM occurrences;
DROP TABLE occurrences;
DROP TABLE schedules;
ALTER TABLE schedules2 RENAME TO schedules;
ALTER TABLE occurrences2 RENAME TO occurrences;
`
export const versions=[first,second]
export const VERSION=versions.length
// Rows are copied in this order so that every reference exists before it is used.
export const tables=['meta','settings','items','links','tags','item_tags','runs','events','records','record_items','questions','approvals','attachments','templates','schedules','occurrences']

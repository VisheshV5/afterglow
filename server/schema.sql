-- Afterglow schema. Runs as-is on Supabase (SQL editor or automatically on server start)
-- and on the embedded local Postgres used before Supabase keys are set.
-- Only the Afterglow server talks to these tables; row level security is on with no
-- policies, so Supabase's public anon key can read nothing.

create table if not exists ag_groups (
  id text primary key,
  name text not null,
  code text unique not null,
  venue_lat double precision,
  venue_lng double precision,
  created_at timestamptz not null default now()
);

create table if not exists ag_members (
  id text primary key,
  group_id text not null references ag_groups(id) on delete cascade,
  name text not null,
  color text not null,
  token text unique not null,
  is_host boolean not null default false,
  lat double precision,
  lng double precision,
  loc_source text,
  seen_at timestamptz,
  ghost boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists ag_haunts (
  id text primary key,
  group_id text not null references ag_groups(id) on delete cascade,
  name text not null,
  lat double precision not null,
  lng double precision not null,
  visits integer not null default 1,
  first_visit timestamptz not null default now(),
  last_visit timestamptz not null default now()
);

create table if not exists ag_rolls (
  id text primary key,
  group_id text not null references ag_groups(id) on delete cascade,
  name text not null,
  host_id text not null references ag_members(id) on delete cascade,
  status text not null default 'open',
  develops_at timestamptz not null,
  developed_at timestamptz,
  haunt_id text references ag_haunts(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists ag_shots (
  id text primary key,
  roll_id text not null references ag_rolls(id) on delete cascade,
  member_id text not null references ag_members(id) on delete cascade,
  file_key text not null,
  content_type text not null,
  lat double precision,
  lng double precision,
  hidden boolean not null default false,
  taken_at timestamptz not null default now()
);

create table if not exists ag_drops (
  id text primary key,
  group_id text not null references ag_groups(id) on delete cascade,
  member_id text not null references ag_members(id) on delete cascade,
  note text not null,
  place text not null,
  lat double precision not null,
  lng double precision not null,
  photo_key text,
  photo_type text,
  haunt_id text references ag_haunts(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists ag_drop_opens (
  drop_id text not null references ag_drops(id) on delete cascade,
  member_id text not null references ag_members(id) on delete cascade,
  opened_at timestamptz not null default now(),
  primary key (drop_id, member_id)
);

create index if not exists ag_members_group on ag_members(group_id);
create index if not exists ag_rolls_group on ag_rolls(group_id);
create index if not exists ag_shots_roll on ag_shots(roll_id);
create index if not exists ag_drops_group on ag_drops(group_id);
create index if not exists ag_haunts_group on ag_haunts(group_id);

alter table ag_groups enable row level security;
alter table ag_members enable row level security;
alter table ag_haunts enable row level security;
alter table ag_rolls enable row level security;
-- Longer rolls (trips) get more shots each.
alter table ag_rolls add column if not exists shots_per_person int not null default 27;
alter table ag_shots enable row level security;
alter table ag_drops enable row level security;
alter table ag_drop_opens enable row level security;

-- Accounts: a person (user) can be in several crews and signed in on several phones.
create table if not exists ag_users (
  id text primary key,
  name text not null,
  created_at timestamptz not null default now()
);
create table if not exists ag_sessions (
  token text primary key,
  user_id text not null references ag_users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create table if not exists ag_login_codes (
  code text primary key,
  user_id text not null references ag_users(id) on delete cascade,
  expires_at timestamptz not null,
  used boolean not null default false
);
alter table ag_members add column if not exists user_id text references ag_users(id) on delete cascade;
create index if not exists ag_members_user on ag_members(user_id);
create index if not exists ag_sessions_user on ag_sessions(user_id);
alter table ag_users enable row level security;
alter table ag_sessions enable row level security;
alter table ag_login_codes enable row level security;

-- Web push: one row per phone that turned on notifications.
create table if not exists ag_push_subs (
  endpoint text primary key,
  user_id text not null references ag_users(id) on delete cascade,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
create index if not exists ag_push_subs_user on ag_push_subs(user_id);
alter table ag_push_subs enable row level security;

-- Live events, so phones can poll for updates where a server can't hold a stream open (Vercel).
create table if not exists ag_events (
  id bigserial primary key,
  group_id text not null references ag_groups(id) on delete cascade,
  data jsonb not null,
  at timestamptz not null default now()
);
create index if not exists ag_events_group on ag_events(group_id, id);
alter table ag_events enable row level security;

-- Comments on developed photos.
create table if not exists ag_comments (
  id text primary key,
  shot_id text not null references ag_shots(id) on delete cascade,
  member_id text not null references ag_members(id) on delete cascade,
  body text not null,
  created_at timestamptz not null default now()
);
create index if not exists ag_comments_shot on ag_comments (shot_id, created_at);
alter table ag_comments enable row level security;

-- Reactions on developed photos and opened drops: one per person per thing.
create table if not exists ag_reactions (
  kind text not null check (kind in ('shot', 'drop')),
  target_id text not null,
  member_id text not null references ag_members(id) on delete cascade,
  emoji text not null,
  created_at timestamptz not null default now(),
  primary key (kind, target_id, member_id)
);
alter table ag_reactions enable row level security;

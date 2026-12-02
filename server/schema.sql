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
alter table ag_shots enable row level security;
alter table ag_drops enable row level security;
alter table ag_drop_opens enable row level security;

-- =============================================================================
-- INKORA — Stage 1 Foundation Database Schema & Row Level Security (Supabase)
-- Tagline: Create Beyond Imagination.
--
-- How to apply:
-- 1. Open your Supabase project -> SQL Editor.
-- 2. Paste and run this entire script once.
-- 3. In Authentication -> Providers -> Google, enable Google OAuth using your
--    Google Cloud OAuth 2.0 Client ID and Secret.
-- 4. Add your app URL + Supabase callback URL to the Authorized Redirect URIs.
-- =============================================================================

create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------------------
-- 1. PROFILES (Created automatically on first Google OAuth sign-in)
-- ---------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  full_name text,
  avatar_url text,
  preferred_language text not null default 'ar' check (preferred_language in ('ar', 'en')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

create policy "Users can view their own profile"
  on public.profiles for select
  using (auth.uid() = id);

create policy "Users can insert their own profile"
  on public.profiles for insert
  with check (auth.uid() = id);

create policy "Users can update their own profile"
  on public.profiles for update
  using (auth.uid() = id)
  with check (auth.uid() = id);

-- Trigger to auto-create profile on first Google OAuth signup
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name, avatar_url)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', ''),
    coalesce(new.raw_user_meta_data ->> 'avatar_url', new.raw_user_meta_data ->> 'picture', '')
  )
  on conflict (id) do update
    set email = excluded.email,
        full_name = coalesce(nullif(excluded.full_name, ''), public.profiles.full_name),
        avatar_url = coalesce(nullif(excluded.avatar_url, ''), public.profiles.avatar_url),
        updated_at = now();
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- ---------------------------------------------------------------------------
-- 2. MANGA PROJECTS (Completely isolated per user)
-- ---------------------------------------------------------------------------
create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  name text not null check (char_length(name) between 1 and 140),
  description text not null default '',
  genre text not null default 'Shonen',
  status text not null default 'active' check (status in ('active', 'archived')),
  cover_url text,
  notes text not null default '',
  chapters_count integer not null default 0,
  characters_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists projects_user_id_idx on public.projects (user_id, updated_at desc);

alter table public.projects enable row level security;

create policy "Users manage only their own projects"
  on public.projects for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- 3. FOLDERS (Separate namespaces for image library and link library)
-- ---------------------------------------------------------------------------
create table if not exists public.folders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  library_type text not null check (library_type in ('images', 'links')),
  name text not null check (char_length(name) between 1 and 80),
  created_at timestamptz not null default now()
);

create index if not exists folders_user_library_idx on public.folders (user_id, library_type);

alter table public.folders enable row level security;

create policy "Users manage only their own folders"
  on public.folders for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- 4. IMAGE REFERENCE LIBRARY (Cloud Storage backed)
-- ---------------------------------------------------------------------------
create table if not exists public.reference_images (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  project_id uuid references public.projects (id) on delete set null,
  folder_id uuid references public.folders (id) on delete set null,
  title text not null check (char_length(title) between 1 and 160),
  description text not null default '',
  category text not null default 'Other' check (category in (
    'Anatomy', 'Poses', 'Facial Expressions', 'Hands', 'Weapons',
    'Camera Angles', 'Action Scenes', 'Backgrounds', 'Characters', 'Other'
  )),
  tags text[] not null default '{}',
  source_type text not null default 'upload' check (source_type in ('upload', 'generated', 'search')),
  storage_path text,
  image_url text not null,
  mime_type text,
  file_size_bytes bigint,
  width integer,
  height integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists reference_images_user_idx on public.reference_images (user_id, created_at desc);
create index if not exists reference_images_category_idx on public.reference_images (user_id, category);

alter table public.reference_images enable row level security;

create policy "Users manage only their own reference images"
  on public.reference_images for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- 5. REFERENCE LINK LIBRARY (Separate from uploaded images)
-- ---------------------------------------------------------------------------
create table if not exists public.reference_links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  project_id uuid references public.projects (id) on delete set null,
  folder_id uuid references public.folders (id) on delete set null,
  url text not null check (url ~* '^https?://'),
  title text not null check (char_length(title) between 1 and 200),
  description text not null default '',
  notes text not null default '',
  tags text[] not null default '{}',
  site_name text not null default '',
  thumbnail_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists reference_links_user_idx on public.reference_links (user_id, created_at desc);

alter table public.reference_links enable row level security;

create policy "Users manage only their own reference links"
  on public.reference_links for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- 6. PRIVATE STORAGE BUCKET FOR UPLOADED & GENERATED REFERENCE IMAGES
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('inkora-references', 'inkora-references', false)
on conflict (id) do nothing;

create policy "Users can upload into their own INKORA folder"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'inkora-references'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "Users can view only their own INKORA images"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'inkora-references'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "Users can update only their own INKORA images"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'inkora-references'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "Users can delete only their own INKORA images"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'inkora-references'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- ---------------------------------------------------------------------------
-- 7. UPDATED_AT TRIGGER HELPER
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_projects_updated_at on public.projects;
create trigger trg_projects_updated_at before update on public.projects
  for each row execute procedure public.set_updated_at();

drop trigger if exists trg_images_updated_at on public.reference_images;
create trigger trg_images_updated_at before update on public.reference_images
  for each row execute procedure public.set_updated_at();

drop trigger if exists trg_links_updated_at on public.reference_links;
create trigger trg_links_updated_at before update on public.reference_links
  for each row execute procedure public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 8. STAGE 2 — SAVED IMAGE ANALYSES (Isolated per user)
-- ---------------------------------------------------------------------------
create table if not exists public.image_analyses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  title text not null check (char_length(title) between 1 and 180),
  camera_angle text not null default '',
  perspective text not null default '',
  character_position text not null default '',
  body_orientation text not null default '',
  head_direction text not null default '',
  arm_positions text not null default '',
  leg_positions text not null default '',
  gesture text not null default '',
  composition text not null default '',
  foreshortening text not null default '',
  visible_body_parts text not null default '',
  hidden_body_parts text not null default '',
  search_queries text[] not null default '{}',
  created_at timestamptz not null default now()
);

create index if not exists image_analyses_user_idx on public.image_analyses (user_id, created_at desc);

alter table public.image_analyses enable row level security;

drop policy if exists "Users manage only their own image analyses" on public.image_analyses;
create policy "Users manage only their own image analyses"
  on public.image_analyses for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- 9. STAGE 3 — GENERATION & SKETCH TRANSFORMATION HISTORY
-- ---------------------------------------------------------------------------
create table if not exists public.generation_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  project_id uuid references public.projects (id) on delete set null,
  kind text not null check (kind in ('generated', 'sketch')),
  prompt text not null default '',
  style_or_mode text not null default '',
  aspect_ratio text not null default '3:4',
  storage_path text,
  image_url text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists generation_history_user_idx on public.generation_history (user_id, created_at desc);

alter table public.generation_history enable row level security;

drop policy if exists "Users manage only their own generation history" on public.generation_history;
create policy "Users manage only their own generation history"
  on public.generation_history for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- 10. STAGE 4 — STORY BIBLE (Persistent, strictly isolated per project)
-- ---------------------------------------------------------------------------
create table if not exists public.story_bible_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  category text not null check (category in (
    'main_character', 'supporting_character', 'relationship', 'world_history',
    'location', 'organization', 'power_system', 'timeline', 'mystery', 'chapter_summary'
  )),
  title text not null check (char_length(title) between 1 and 180),
  content text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists story_bible_project_idx on public.story_bible_entries (user_id, project_id, updated_at desc);

alter table public.story_bible_entries enable row level security;

drop policy if exists "Users manage only their own story bible entries" on public.story_bible_entries;
create policy "Users manage only their own story bible entries"
  on public.story_bible_entries for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop trigger if exists trg_story_bible_updated_at on public.story_bible_entries;
create trigger trg_story_bible_updated_at before update on public.story_bible_entries
  for each row execute procedure public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 11. STAGE 4 — PROJECT-SCOPED AI WRITER CONVERSATION HISTORY
-- ---------------------------------------------------------------------------
create table if not exists public.writer_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  project_id uuid references public.projects (id) on delete cascade,
  mode text not null check (mode in ('plot', 'character', 'world', 'fight-creator', 'story-critic', 'script-writer')),
  role text not null check (role in ('user', 'assistant')),
  text text not null,
  created_at timestamptz not null default now()
);

create index if not exists writer_messages_scope_idx on public.writer_messages (user_id, project_id, mode, created_at asc);

alter table public.writer_messages enable row level security;

drop policy if exists "Users manage only their own writer messages" on public.writer_messages;
create policy "Users manage only their own writer messages"
  on public.writer_messages for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- 12. STAGE 4 — SAVED MANGA SCRIPTS (Chapters, Pages, Panels, Dialogue, SFX)
-- ---------------------------------------------------------------------------
create table if not exists public.manga_scripts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  project_id uuid references public.projects (id) on delete set null,
  chapter_title text not null check (char_length(chapter_title) between 1 and 200),
  pages jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists manga_scripts_user_idx on public.manga_scripts (user_id, updated_at desc);

alter table public.manga_scripts enable row level security;

drop policy if exists "Users manage only their own manga scripts" on public.manga_scripts;
create policy "Users manage only their own manga scripts"
  on public.manga_scripts for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop trigger if exists trg_manga_scripts_updated_at on public.manga_scripts;
create trigger trg_manga_scripts_updated_at before update on public.manga_scripts
  for each row execute procedure public.set_updated_at();


-- Carte de fidélité Favelas : 10 tampons = -40 % sur un vêtement, + parrainage.
-- À exécuter une fois dans Supabase > SQL Editor.

create extension if not exists pgcrypto with schema extensions;

create table if not exists loyalty_cards (
  id            uuid primary key default gen_random_uuid(),   -- = serialNumber du pass Wallet
  email         text not null unique,                          -- client retrouvé par son e-mail de paiement
  name          text,
  stamps        int  not null default 0 check (stamps between 0 and 10),
  auth_token    text not null default encode(extensions.gen_random_bytes(24), 'hex'), -- jeton Wallet / lien privé
  referral_code text not null unique default upper(substr(encode(extensions.gen_random_bytes(5), 'hex'), 1, 7)),
  referred_by   uuid references loyalty_cards(id) on delete set null,
  referral_rewarded boolean not null default false,            -- le parrain a déjà reçu son bonus pour ce filleul
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- Un achat ne compte qu'une fois, même si Stripe renvoie la même commande.
create table if not exists loyalty_purchases (
  order_id    text primary key,
  card_id     uuid not null references loyalty_cards(id) on delete cascade,
  amount_chf  numeric(10,2) not null,
  stamped     boolean not null,
  created_at  timestamptz not null default now()
);

create table if not exists loyalty_rewards (
  code        text primary key,               -- ex. FAV40-7KQ2M9, à usage unique
  card_id     uuid not null references loyalty_cards(id) on delete cascade,
  percent     int  not null default 40,
  used_at     timestamptz,
  created_at  timestamptz not null default now()
);

-- iPhones qui ont la carte dans Wallet (pour leur envoyer les mises à jour).
create table if not exists wallet_registrations (
  device_id   text not null,
  push_token  text not null,
  serial      uuid not null references loyalty_cards(id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (device_id, serial)
);

-- Messages envoyés à tous les porteurs de la carte (ex. « Aujourd'hui -20 % pour toi »).
create table if not exists loyalty_messages (
  id          bigint generated always as identity primary key,
  text        text not null check (length(text) between 1 and 200),
  url         text,
  created_at  timestamptz not null default now()
);

-- Seul le serveur (clé service_role) lit et écrit ces tables.
alter table loyalty_cards        enable row level security;
alter table loyalty_purchases    enable row level security;
alter table loyalty_rewards      enable row level security;
alter table wallet_registrations enable row level security;
alter table loyalty_messages     enable row level security;

-- Ajoute un tampon à une carte. Au 10e : crée un code -40 % et remet la carte à 0.
create or replace function loyalty_add_stamp(p_card uuid)
returns json language plpgsql security definer set search_path = public as $$
declare c loyalty_cards; v_code text;
begin
  select * into c from loyalty_cards where id = p_card for update;
  if c.stamps + 1 >= 10 then
    v_code := 'FAV40-' || upper(substr(encode(extensions.gen_random_bytes(6), 'hex'), 1, 6));
    insert into loyalty_rewards (code, card_id) values (v_code, c.id);
    update loyalty_cards set stamps = 0, updated_at = now() where id = c.id returning * into c;
  else
    update loyalty_cards set stamps = stamps + 1, updated_at = now() where id = c.id returning * into c;
  end if;
  return json_build_object('card_id', c.id, 'stamps', c.stamps, 'reward_code', v_code);
end $$;

-- Inscription (page « Ajoute ta carte ») : crée la carte si l'e-mail est nouveau.
-- Renvoie existed = true si la carte existait déjà (on l'envoie alors par e-mail, pas à l'écran).
create or replace function loyalty_join(p_email text, p_name text, p_ref text default null)
returns json language plpgsql security definer set search_path = public as $$
declare c loyalty_cards; v_parrain uuid;
begin
  select * into c from loyalty_cards where email = lower(trim(p_email));
  if found then
    return json_build_object('card_id', c.id, 'auth_token', c.auth_token, 'referral_code', c.referral_code, 'existed', true);
  end if;
  select id into v_parrain from loyalty_cards where referral_code = upper(trim(p_ref));
  insert into loyalty_cards (email, name, referred_by) values (lower(trim(p_email)), nullif(trim(p_name), ''), v_parrain)
  returning * into c;
  return json_build_object('card_id', c.id, 'auth_token', c.auth_token, 'referral_code', c.referral_code, 'existed', false);
end $$;

drop function if exists loyalty_record_purchase(text, text, numeric, text);

-- Enregistre un paiement validé. ≥ 100 CHF → +1 tampon.
-- Parrainage : au 1er achat ≥ 100 CHF du filleul, le filleul ET le parrain gagnent +1 tampon bonus (une seule fois).
create or replace function loyalty_record_purchase(
  p_order_id text, p_email text, p_amount numeric, p_name text default null, p_reward_code text default null
) returns json
language plpgsql security definer set search_path = public as $$
declare
  c        loyalty_cards;
  v_stamp  boolean := p_amount >= 100;
  r        json;
  rp       json;
  v_code   text;
begin
  insert into loyalty_cards (email, name) values (lower(trim(p_email)), p_name)
  on conflict (email) do update set name = coalesce(loyalty_cards.name, excluded.name)
  returning * into c;

  begin
    insert into loyalty_purchases (order_id, card_id, amount_chf, stamped)
    values (p_order_id, c.id, p_amount, v_stamp);
  exception when unique_violation then
    return json_build_object('card_id', c.id, 'stamps', c.stamps, 'duplicate', true);
  end;

  -- Code -40 % utilisé dans cette commande : il ne marche plus ensuite.
  if p_reward_code is not null then
    update loyalty_rewards set used_at = now() where code = upper(p_reward_code) and used_at is null;
    update loyalty_cards set updated_at = now() where id = c.id;
  end if;

  if not v_stamp then
    return json_build_object('card_id', c.id, 'stamps', c.stamps, 'stamped', false);
  end if;

  r := loyalty_add_stamp(c.id);
  v_code := r->>'reward_code';

  if c.referred_by is not null and not c.referral_rewarded then
    update loyalty_cards set referral_rewarded = true where id = c.id;
    r  := loyalty_add_stamp(c.id);           -- bonus du filleul
    rp := loyalty_add_stamp(c.referred_by);  -- bonus du parrain
  end if;

  return json_build_object('card_id', c.id, 'stamps', r->'stamps', 'stamped', true,
    'reward_code', coalesce(r->>'reward_code', v_code), 'referrer', rp);
end $$;

-- Publie un message : chaque carte est marquée modifiée pour que Wallet vienne la rechercher.
create or replace function loyalty_broadcast(p_text text, p_url text default null)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  insert into loyalty_messages (text, url) values (p_text, p_url);
  update loyalty_cards set updated_at = now();
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function loyalty_add_stamp(uuid)                          from public, anon, authenticated;
revoke all on function loyalty_join(text, text, text)                   from public, anon, authenticated;
revoke all on function loyalty_record_purchase(text, text, numeric, text, text) from public, anon, authenticated;
revoke all on function loyalty_broadcast(text, text)                    from public, anon, authenticated;

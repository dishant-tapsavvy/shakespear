create extension if not exists pgcrypto;

create table if not exists public.stores (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  neighborhood text,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  role text not null default 'customer'
    check (role in ('customer', 'shop_partner', 'delivery_partner', 'admin')),
  store_id uuid references public.stores(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  name text not null,
  category text not null check (category in ('Cold-Pressed', 'Smoothies', 'Detox', 'Bowls')),
  description text not null default '',
  price numeric(10, 2) not null check (price > 0),
  image_url text,
  emoji text not null default '🍹',
  tag text,
  rating numeric(2, 1) not null default 4.8,
  calories integer check (calories is null or calories >= 0),
  is_available boolean not null default true,
  created_at timestamptz not null default now(),
  unique (store_id, name)
);

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.profiles(id),
  store_id uuid not null references public.stores(id),
  delivery_partner_id uuid references public.profiles(id) on delete set null,
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'preparing', 'ready_for_pickup', 'picked_up', 'delivered', 'cancelled')),
  subtotal numeric(10, 2) not null check (subtotal >= 0),
  delivery_fee numeric(10, 2) not null default 20 check (delivery_fee >= 0),
  total numeric(10, 2) not null check (total >= 0),
  delivery_address text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  product_id uuid references public.products(id) on delete set null,
  product_name text not null,
  quantity integer not null check (quantity > 0),
  unit_price numeric(10, 2) not null check (unit_price > 0)
);

create index if not exists products_store_available_idx on public.products(store_id, is_available);
create index if not exists orders_customer_created_idx on public.orders(customer_id, created_at desc);
create index if not exists orders_store_created_idx on public.orders(store_id, created_at desc);
create index if not exists orders_delivery_partner_idx on public.orders(delivery_partner_id);
create index if not exists order_items_order_idx on public.order_items(order_id);

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, full_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'full_name', ''));
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists orders_set_updated_at on public.orders;
create trigger orders_set_updated_at before update on public.orders
for each row execute procedure public.set_updated_at();

create or replace function public.guard_order_updates()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_role text;
begin
  select p.role into actor_role from public.profiles p where p.id = auth.uid();
  if actor_role = 'admin' then
    return new;
  end if;

  if new.customer_id is distinct from old.customer_id
    or new.store_id is distinct from old.store_id
    or new.delivery_partner_id is distinct from old.delivery_partner_id
    or new.subtotal is distinct from old.subtotal
    or new.delivery_fee is distinct from old.delivery_fee
    or new.total is distinct from old.total
    or new.delivery_address is distinct from old.delivery_address then
    raise exception 'Only administrators may change order ownership or totals';
  end if;

  if actor_role = 'shop_partner' and not (
    (old.status = 'pending' and new.status in ('accepted', 'cancelled'))
    or (old.status = 'accepted' and new.status in ('preparing', 'cancelled'))
    or (old.status = 'preparing' and new.status = 'ready_for_pickup')
  ) then
    raise exception 'Invalid shop order status transition';
  elsif actor_role = 'delivery_partner' and not (
    (old.status = 'ready_for_pickup' and new.status = 'picked_up')
    or (old.status = 'picked_up' and new.status = 'delivered')
  ) then
    raise exception 'Invalid delivery order status transition';
  elsif actor_role not in ('shop_partner', 'delivery_partner') then
    raise exception 'This account cannot update orders';
  end if;
  return new;
end;
$$;

drop trigger if exists orders_guard_updates on public.orders;
create trigger orders_guard_updates before update on public.orders
for each row execute procedure public.guard_order_updates();

create or replace function public.admin_set_profile_role(
  target_user_id uuid,
  new_role text,
  target_store_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'
  ) then
    raise exception 'Administrator access required';
  end if;
  if new_role not in ('customer', 'shop_partner', 'delivery_partner', 'admin') then
    raise exception 'Invalid account role';
  end if;
  if new_role = 'shop_partner' and target_store_id is null then
    raise exception 'Shop partners must be assigned to a store';
  end if;
  update public.profiles
  set role = new_role,
      store_id = case when new_role = 'shop_partner' then target_store_id else null end
  where id = target_user_id;
  if not found then
    raise exception 'Account does not exist';
  end if;
end;
$$;

revoke all on function public.admin_set_profile_role(uuid, text, uuid) from public;
grant execute on function public.admin_set_profile_role(uuid, text, uuid) to authenticated;

create or replace function public.current_user_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select p.role from public.profiles p where p.id = auth.uid()
$$;

revoke all on function public.current_user_role() from public;
grant execute on function public.current_user_role() to anon, authenticated;

create or replace function public.place_order(
  target_store_id uuid,
  target_delivery_address text,
  order_lines jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  created_order_id uuid;
  calculated_subtotal numeric(10, 2);
  calculated_delivery_fee numeric(10, 2);
begin
  if auth.uid() is null or public.current_user_role() <> 'customer' then
    raise exception 'Sign in with a customer account to place an order';
  end if;
  if target_delivery_address is null or length(trim(target_delivery_address)) < 8 then
    raise exception 'Please enter a complete delivery address';
  end if;
  if jsonb_typeof(order_lines) is distinct from 'array' then
    raise exception 'Your cart must contain order items';
  end if;
  if jsonb_array_length(order_lines) = 0 then
    raise exception 'Your cart is empty';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(order_lines) as line(value)
    where coalesce(line.value ->> 'quantity', '') !~ '^[1-9][0-9]*$'
      or coalesce(line.value ->> 'product_id', '') !~* '^[0-9a-f-]{36}$'
  ) then
    raise exception 'Invalid product or quantity';
  end if;
  if not exists (select 1 from public.stores s where s.id = target_store_id and s.is_active) then
    raise exception 'This store is not available';
  end if;
  if exists (
    select 1
    from (
      select (line.value ->> 'product_id')::uuid as product_id
      from jsonb_array_elements(order_lines) as line(value)
    ) requested
    left join public.products p
      on p.id = requested.product_id and p.store_id = target_store_id and p.is_available
    where p.id is null
  ) then
    raise exception 'A cart item is no longer available at this store';
  end if;

  select sum(p.price * requested.quantity)
  into calculated_subtotal
  from (
    select (line.value ->> 'product_id')::uuid as product_id,
      sum((line.value ->> 'quantity')::integer)::integer as quantity
    from jsonb_array_elements(order_lines) as line(value)
    group by (line.value ->> 'product_id')::uuid
  ) requested
  join public.products p on p.id = requested.product_id;
  calculated_delivery_fee := case when calculated_subtotal >= 299 then 0 else 20 end;

  insert into public.orders (
    customer_id, store_id, subtotal, delivery_fee, total, delivery_address
  ) values (
    auth.uid(), target_store_id, calculated_subtotal, calculated_delivery_fee,
    calculated_subtotal + calculated_delivery_fee, trim(target_delivery_address)
  ) returning id into created_order_id;

  insert into public.order_items (order_id, product_id, product_name, quantity, unit_price)
  select created_order_id, p.id, p.name, requested.quantity, p.price
  from (
    select (line.value ->> 'product_id')::uuid as product_id,
      sum((line.value ->> 'quantity')::integer)::integer as quantity
    from jsonb_array_elements(order_lines) as line(value)
    group by (line.value ->> 'product_id')::uuid
  ) requested
  join public.products p on p.id = requested.product_id;

  return created_order_id;
end;
$$;

revoke all on function public.place_order(uuid, text, jsonb) from public;
grant execute on function public.place_order(uuid, text, jsonb) to authenticated;

alter table public.stores enable row level security;
alter table public.profiles enable row level security;
alter table public.products enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;

drop policy if exists "Active stores are public" on public.stores;
create policy "Active stores are public" on public.stores for select to anon, authenticated
using (is_active or public.current_user_role() = 'admin');
drop policy if exists "Admins manage stores" on public.stores;
create policy "Admins manage stores" on public.stores for all to authenticated
using (public.current_user_role() = 'admin')
with check (public.current_user_role() = 'admin');

drop policy if exists "Read own or admin profiles" on public.profiles;
create policy "Read own or admin profiles" on public.profiles for select to authenticated
using (id = auth.uid() or public.current_user_role() = 'admin');
revoke insert, update, delete on public.profiles from anon, authenticated;

drop policy if exists "Available products are public" on public.products;
create policy "Available products are public" on public.products for select to anon, authenticated
using (
  (is_available and exists (select 1 from public.stores s where s.id = products.store_id and s.is_active))
  or public.current_user_role() = 'admin'
  or (public.current_user_role() = 'shop_partner' and exists (
    select 1 from public.profiles p where p.id = auth.uid() and p.store_id = products.store_id
  ))
);
drop policy if exists "Shop partners manage own products" on public.products;
create policy "Shop partners manage own products" on public.products for all to authenticated
using (public.current_user_role() = 'shop_partner' and exists (select 1 from public.profiles p where p.id = auth.uid() and p.store_id = products.store_id))
with check (public.current_user_role() = 'shop_partner' and exists (select 1 from public.profiles p where p.id = auth.uid() and p.store_id = products.store_id));
drop policy if exists "Admins manage products" on public.products;
create policy "Admins manage products" on public.products for all to authenticated
using (public.current_user_role() = 'admin')
with check (public.current_user_role() = 'admin');

drop policy if exists "Customers read own orders" on public.orders;
create policy "Customers read own orders" on public.orders for select to authenticated
using (customer_id = auth.uid());
drop policy if exists "Shop partners read store orders" on public.orders;
create policy "Shop partners read store orders" on public.orders for select to authenticated
using (public.current_user_role() = 'shop_partner' and exists (select 1 from public.profiles p where p.id = auth.uid() and p.store_id = orders.store_id));
drop policy if exists "Shop partners update store orders" on public.orders;
create policy "Shop partners update store orders" on public.orders for update to authenticated
using (public.current_user_role() = 'shop_partner' and exists (select 1 from public.profiles p where p.id = auth.uid() and p.store_id = orders.store_id))
with check (public.current_user_role() = 'shop_partner' and exists (select 1 from public.profiles p where p.id = auth.uid() and p.store_id = orders.store_id));
drop policy if exists "Delivery partners read assigned orders" on public.orders;
create policy "Delivery partners read assigned orders" on public.orders for select to authenticated
using (delivery_partner_id = auth.uid() and exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'delivery_partner'));
drop policy if exists "Delivery partners update assigned orders" on public.orders;
create policy "Delivery partners update assigned orders" on public.orders for update to authenticated
using (delivery_partner_id = auth.uid() and exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'delivery_partner'))
with check (delivery_partner_id = auth.uid() and exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'delivery_partner'));
drop policy if exists "Admins manage orders" on public.orders;
create policy "Admins manage orders" on public.orders for all to authenticated
using (public.current_user_role() = 'admin')
with check (public.current_user_role() = 'admin');

drop policy if exists "Read items for visible orders" on public.order_items;
create policy "Read items for visible orders" on public.order_items for select to authenticated
using (exists (select 1 from public.orders o where o.id = order_items.order_id));
drop policy if exists "Customers add items to own orders" on public.order_items;
create policy "Customers add items to own orders" on public.order_items for insert to authenticated
with check (exists (
  select 1 from public.orders o
  join public.products p on p.id = order_items.product_id and p.store_id = o.store_id
  where o.id = order_items.order_id and o.customer_id = auth.uid()
));

grant select on public.stores, public.products to anon, authenticated;
grant insert, update, delete on public.stores to authenticated;
grant insert, update, delete on public.products to authenticated;
revoke insert, delete on public.orders from anon, authenticated;
revoke insert, update, delete on public.order_items from anon, authenticated;
grant select, update on public.orders to authenticated;
grant select on public.order_items to authenticated;
grant select on public.profiles to authenticated;

insert into public.stores (id, name, neighborhood) values
  ('10000000-0000-4000-8000-000000000001', 'Indiranagar Juice Bar', 'Indiranagar'),
  ('10000000-0000-4000-8000-000000000002', 'Koramangala Citrus Hub', 'Koramangala'),
  ('10000000-0000-4000-8000-000000000003', 'HSR Cold-Press Studio', 'HSR Layout')
on conflict (id) do nothing;

insert into public.products (store_id, name, category, description, price, emoji, tag, calories) values
  ('10000000-0000-4000-8000-000000000001', 'Valencia Orange Sunrise', 'Cold-Pressed', 'Pure Valencia oranges, freshly pressed with no added water or sugar.', 130, '🍊', 'Bestseller', 112),
  ('10000000-0000-4000-8000-000000000001', 'ABC Miracle Detox', 'Detox', 'Apple, beetroot, carrot and a zing of fresh organic ginger.', 145, '🥕', 'Immunity boost', 98),
  ('10000000-0000-4000-8000-000000000001', 'Watermelon Mint Cooler', 'Cold-Pressed', 'Chilled watermelon pressed with garden mint and lime.', 99, '🍉', 'Hydrating', 85),
  ('10000000-0000-4000-8000-000000000001', 'Alphonso Mango Smoothie', 'Smoothies', 'Ratnagiri Alphonso blended with creamy yogurt and honey.', 175, '🥭', 'Thick & creamy', 240),
  ('10000000-0000-4000-8000-000000000001', 'Green Goddess Kale Detox', 'Detox', 'Spinach, cucumber, celery, green apple and lemon.', 155, '🥬', 'Zero sugar', 76),
  ('10000000-0000-4000-8000-000000000002', 'Wild Strawberry Berry Shake', 'Smoothies', 'Fresh strawberries whipped with raspberries and oat milk.', 185, '🍓', 'Crowd favorite', 215),
  ('10000000-0000-4000-8000-000000000003', 'Tropical Acai & Chia Bowl', 'Bowls', 'Chilled berry base topped with kiwi, banana, granola and chia.', 225, '🥣', 'Superfood', 310)
on conflict (store_id, name) do nothing;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'juice-images',
  'juice-images',
  true,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp', 'image/avif']
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Juice images are publicly readable" on storage.objects;
create policy "Juice images are publicly readable" on storage.objects
for select to public
using (bucket_id = 'juice-images');

drop policy if exists "Shop partners upload juice images" on storage.objects;
create policy "Shop partners upload juice images" on storage.objects
for insert to authenticated
with check (
  bucket_id = 'juice-images'
  and (
    public.current_user_role() = 'admin'
    or (
      public.current_user_role() = 'shop_partner'
      and exists (
        select 1 from public.profiles p
        where p.id = auth.uid()
          and p.store_id::text = (storage.foldername(name))[1]
      )
    )
  )
);

drop policy if exists "Shop partners update juice images" on storage.objects;
create policy "Shop partners update juice images" on storage.objects
for update to authenticated
using (
  bucket_id = 'juice-images'
  and (
    public.current_user_role() = 'admin'
    or (
      public.current_user_role() = 'shop_partner'
      and exists (
        select 1 from public.profiles p
        where p.id = auth.uid()
          and p.store_id::text = (storage.foldername(name))[1]
      )
    )
  )
)
with check (
  bucket_id = 'juice-images'
  and (
    public.current_user_role() = 'admin'
    or (
      public.current_user_role() = 'shop_partner'
      and exists (
        select 1 from public.profiles p
        where p.id = auth.uid()
          and p.store_id::text = (storage.foldername(name))[1]
      )
    )
  )
);

drop policy if exists "Shop partners delete juice images" on storage.objects;
create policy "Shop partners delete juice images" on storage.objects
for delete to authenticated
using (
  bucket_id = 'juice-images'
  and (
    public.current_user_role() = 'admin'
    or (
      public.current_user_role() = 'shop_partner'
      and exists (
        select 1 from public.profiles p
        where p.id = auth.uid()
          and p.store_id::text = (storage.foldername(name))[1]
      )
    )
  )
);

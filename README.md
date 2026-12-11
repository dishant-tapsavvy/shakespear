# FreshPress React app

FreshPress is a React storefront and role-based workspace app using Supabase Auth, Postgres, and row-level security. The storefront keeps the orange-and-slate styling of the supplied HTML. Partner and admin workspaces are reached through direct routes and are not linked from public navigation.

## Run locally

1. Create a Supabase project.
2. In the Supabase SQL Editor, run [`supabase/schema.sql`](./supabase/schema.sql).
3. Copy `.env.example` to `.env` and set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` from the Supabase project API settings.
4. Run `npm install`, then `npm run dev`.

The browser app uses only the Supabase anon/publishable key. Never put a service-role key in a `VITE_*` variable.
Vercel deployments use `vercel.json` to route direct requests such as `/admin` through the React app.

The schema creates a public `juice-images` Storage bucket with a 5 MB image limit (JPEG, PNG, WebP, or AVIF). Shop partners upload images from their menu panel; objects are stored under their store ID, and RLS prevents partners from writing to another store's folder. Public bucket URLs are used to display the menu images. If you already set up Supabase before adding image storage, run the updated `supabase/schema.sql` in the SQL Editor.

## Accounts and workspaces

- Customer accounts can be created from `/login`; new accounts receive the `customer` role.
- Workspaces: `/customer`, `/shop`, `/delivery`, and `/admin`. These paths are protected by authentication and the account role.
- Create/sign up accounts first. To provision the first administrator, use the Supabase SQL Editor while replacing the email:

  ```sql
  update public.profiles p
  set role = 'admin', store_id = null
  from auth.users u
  where p.id = u.id and u.email = 'admin@example.com';
  ```

- Sign in as that administrator and use **Accounts & access** to promote shop/delivery partner accounts. Shop partners must be assigned a store. For future administrators use the Supabase SQL Editor.
- Assign deliveries to delivery-partner accounts from **Admin console → All orders**.
- Upload or replace product images from **Shop partner → Menu & availability** to replace the emoji placeholders.

RLS policies in the SQL schema are the security boundary; hiding a route or navigation item is not access control. Orders are scoped to the customer, the partner's store, the assigned delivery partner, or an administrator. The sample SQL seeds three stores and starter menu items.

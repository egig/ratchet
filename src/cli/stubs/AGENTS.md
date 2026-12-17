# AGENTS.md

Instructions for coding agents (Claude Code, Cursor, Codex, ...) working in this project. Humans
are welcome too.

This is a [Ratchet](https://egig.github.io/ratchet/) app. You describe data as **models** in
`models/`. Ratchet generates the database tables, a REST API, an admin console, and login from
them. Custom behaviour goes in small functions chained with `pipe(...)`. The public website is
React Router pages in `routes/`.

## Commands

```sh
bun install          # once
bun run dev          # run the app; re-syncs the database and restarts on every save
bun run check        # validate models + type-check + tests. Run before saying you're done.
bun run seed         # load sample data from seed.ts (dev already does this)
```

- Site: http://localhost:3000. Admin console: http://localhost:3000/console.
- First console visit shows a one-time setup screen to create the admin account. Without a
  browser, run `bun run create-admin -- --email admin@example.com --password <password>`.
- Production only: `bun run generate` writes SQL migration files to `migrations/`, and
  `bun run migrate` applies them. Don't use these during normal development; `dev` handles it.

## Project layout

| Path | What | Edit? |
| --- | --- | --- |
| `models/**/*.tsp` | one TypeSpec `model` per table: fields, options, and the names of its operations | yes |
| `models/**/<name>.ts` | next to a `<name>.tsp`: the code behind its operations (create/update rules, buttons) | yes |
| `models/<folder>/` | the folder name is the console sidebar section (the "Domain") | yes |
| `models/<folder>/settings.tsp` | admin-editable settings for that section (`@domainSettings`) | yes |
| `routes/**/*.tsx` | public website pages (React Router; file path = URL) | yes |
| `logic/` | plain TypeScript helpers shared by routes and models | yes |
| `seed.ts` | sample data, loaded by `dev` and `seed` | yes |
| `public/` | static files served as-is | yes |
| `ratchet.config.ts` | database, folders, console path, `auth` (better-auth options) | rarely |
| `.ratchet/` | **generated**, rewritten on every sync | **never** |
| `migrations/` | generated SQL for production | never by hand |
| `local.db` | the local SQLite database | delete it to start fresh |

## Rules

1. **Never edit `.ratchet/`.** Change the model instead. The next sync overwrites hand edits.
2. **One model per file.** Name files `<name>.tsp` and declare the model with
   `@table("<table_name>") model Name { ... }`. The table name is plural snake_case
   (`"blog_posts"`) and must be unique.
3. **Refer to other models by their TypeSpec name.** A field `categoryId?: Category;` is a
   reference to the `Category` model. Reference keys must end in `Id`. The built-in users table is
   `Auth.User`, roles are `Auth.Role`.
4. **Imports use `.js` extensions**, even for `.ts` files: `import { x } from '../logic/cart.js'`.
   The project uses NodeNext module resolution.
5. **Money is a string.** Use `@precision(10, 2) price: decimal;`, with values like `"19.99"`.
   Never use a JS number for money.
6. **The API is locked by default.** Every `/api/<table>` route needs a logged-in user whose role
   has a permission for that model. That includes reads. Website pages in `routes/` don't go
   through the API: they query the database directly (see "Add a page"). Add
   `api: { public: true }` only when anonymous visitors really need the JSON API.
7. **Don't drop data casually.** `dev` applies schema changes to `local.db` without asking:
   - Removing or renaming a field deletes that column's data.
   - Adding a required field (no `?`) with no default (`= value`) to a table that already has rows
     **empties the whole table**. Give a new field on an existing model a `default`, or leave it optional.

   Tell the user before you make any of these changes to a model that holds real data.
8. **Finish with `bun run check`.** It must print `all checks passed.` If it fails, read the
   `error:` and `fix:` lines, fix the problem, and run it again.

## Recipes

### Add a model

```tsp
// models/blog/post.tsp  -> console section "blog", table "posts", API /api/posts
import "@egig/ratchet";
using Ratchet;

@table("posts")
@console(#{ label: "Posts", displayField: "title" })
model Post {
  @maxLength(200) title: string;
  @unique @indexed @maxLength(200) slug: string;
  body?: Text;
  @indexed status: "draft" | "published" = "draft";
  publishedAt?: utcDateTime;
  authorId?: Auth.User; // built-in users table
}
```

Save the file and `dev` creates the table. Then add a guarded block to `seed.ts`, and run
`bun run check`. A compile error names the file, line and rule; fix it and save again.

A field is required unless it has `?` or a default (`= value`). So `title: string;` is required,
`body?: Text;` is optional, and `status: ... = "draft"` is never absent.

Field types:

| TypeSpec | Stored as |
| --- | --- |
| `string` (+ `@maxLength(n)`) | short text |
| `Text` | long text |
| `int32` (any integer type) | integer |
| `decimal` (+ **required** `@precision(p, s)`) | fixed-point, a string in JSON |
| `boolean` | boolean |
| `utcDateTime` | datetime |
| `"a" \| "b"` (or a string `enum`) | one of the listed values |
| `File` (+ `@file(#{ preview: "image" })`) | an uploaded file |
| `OtherModel` | many-to-one reference; key must end in `Id` |
| `@tree parentId?: ThisModel` | parent/child within one model (one per model) |
| `@manyToMany tags: Tag[]` | many-to-many through a junction table |
| `@referenceToMany items: Item[]` | one-to-many (the other model stores the FK) |

Field decorators: `@unique`, `@indexed`, `@sensitive` (never returned by the API),
`@displayText("Label")`, `@hideInTable`, `@writeAs("key")`, `@custom("name")`. Put a `/** doc */`
comment on a field for help text shown in the console. Use `//` for notes that shouldn't be
shown. A `/** doc */` on the model describes it to the API and to agents.

Model decorators: `@table`, `@console(#{ label, displayField, hidden })`,
`@api(#{ public, hidden, ownerField })`.

Every table also gets `id`, `createdAt`, `updatedAt`, `deletedAt` (soft delete) and
`createdById` automatically. Don't declare these.

### Add custom logic to create/update

Declare the operation in the `.tsp`, and implement it in the `.ts` file with the same base name.
Each export is named after its operation:

```tsp
// models/events/event.tsp
@operations(Event)
interface EventOps {
  create(): Event;
  update(): Event;
}
```

```ts
// models/events/event.ts
import { pipe, validate, persist, PipelineError, type PipelineFn } from '@egig/ratchet/core';

const rejectPastDates: PipelineFn = (ctx) => {
  if (ctx.input.startsAt && new Date(String(ctx.input.startsAt)) < new Date()) {
    throw new PipelineError({ code: 'VALIDATION_ERROR', status: 400, fields: { startsAt: 'must be in the future' } });
  }
  return ctx;
};

export const create = pipe(rejectPastDates, validate, persist);
export const update = pipe(rejectPastDates, validate, persist);
```

`create`, `update` and `remove` are optional: leave one out and the default
(`pipe(validate, persist)` / `pipe(persist.remove)`) applies. The compiler checks that every
other operation has a matching export, and says which file and name it expected.

Steps before `persist` run in one database transaction, and a throw rolls the whole thing back.
Steps after `persist` run once the row is saved; use them for emails and other side effects.

- `ctx.input` is the incoming data.
- `ctx.doc` is the existing row (on update) or the saved row (after `persist`).
- `ctx.db` is the database.

Don't add `requireAuth` or `requirePermission` yourself; the API applies them.

### Add a button / action (custom operation)

```tsp
@operations(Post)
interface PostOps {
  /** Archive this post. */
  @opConsole(#{ label: "Archive", confirm: "Archive this post?", visibleWhen: #{ field: "status", equals: "published" } })
  archive(): Post;
}
```

```ts
// models/blog/post.ts
import { presetFields } from '@egig/ratchet/auth';
export const archive = presetFields({ status: 'archived' });
```

This adds `POST /api/posts/:id/archive`, a console button, and a `posts:archive` permission. The
`/** doc */` comment is the operation's description. Parameters (`archive(reason?: string)`) become
a form in the console; an operation with parameters can't be a bulk action. To implement an
operation in a different file or under a different name, add
`@bind("./other.ts#exportName")`. Reserved names: `read`, `query`, `upload`.

### Add a page

`routes/blog/index.tsx` serves `/blog`. `routes/blog/$slug.tsx` serves `/blog/:slug`. `loader`
runs on the server only.

Don't also create `routes/blog.tsx`. A file next to a folder of the same name becomes a layout
for everything in that folder, and it must render `<Outlet />`.

```tsx
import { useLoaderData, type LoaderFunctionArgs } from 'react-router';
import { sql } from 'drizzle-orm';
import { getWebContext } from '@egig/ratchet/web';

export async function loader({ context }: LoaderFunctionArgs) {
  const { db } = getWebContext(context);
  const posts = await db.execute(
    sql`select slug, title from posts where status = 'published' and deleted_at is null order by created_at desc`,
  );
  return { posts: posts as unknown as { slug: string; title: string }[] };
}

export const meta = () => [{ title: 'Blog' }];

export default function Blog() {
  const { posts } = useLoaderData<typeof loader>();
  return <ul>{posts.map((p) => <li key={p.slug}><a href={`/blog/${p.slug}`}>{p.title}</a></li>)}</ul>;
}
```

- In raw SQL, columns are snake_case (`created_at`, `category_id`). Always filter
  `deleted_at is null`.
- Write portable SQL that works on SQLite and Postgres. Don't use `now()`; pass
  `new Date().toISOString()` instead.
- Site settings: `getWebContext(context).settings.get('website')`.
- The page shell (header, nav, footer) is `routes/root.tsx`.

### Add sign-in with GitHub, Google, ...

Sign-in is [better-auth](https://www.better-auth.com), mounted at `/api/auth`. Add providers under
`auth` in `ratchet.config.ts`; the options are better-auth's own:

```ts
auth: {
  socialProviders: {
    github: { clientId: process.env.GITHUB_CLIENT_ID!, clientSecret: process.env.GITHUB_CLIENT_SECRET! },
  },
},
```

Register `<origin>/api/auth/callback/github` with the provider. Production needs
`BETTER_AUTH_SECRET` (`openssl rand -base64 32`) and `BETTER_AUTH_URL` (the public origin) set.
Don't add a password column or a sessions table yourself: users, sessions, and sign-in accounts
are built in. A better-auth plugin that adds columns to `user`/`session` isn't supported yet.

### Add a feature plugin

Feature packages (for example `@egig/ratchet-automation`: AI agents, chat, workflows) are
installed with `bun add <package>` and listed in `ratchet.config.ts` under
`plugins: [automation()]`. Then run `ratchet generate` and review the migration it writes: a
plugin brings its own tables. Removing a plugin drops them on the next migration.

### Add admin-editable settings

Create `models/<folder>/settings.tsp` with an `@domainSettings model <Name> { ... }`. The folder's
name is the Domain's name; each property is one setting (optional by default for a form, or give it a
default). For a full example, see `models/website/settings.tsp`.

## When something breaks

- **`bun run dev` prints `error:` / `fix:`.** Do what the `fix:` line says and save. `dev`
  retries on its own and keeps the last good server running meanwhile.
- **"no such table" / "relation does not exist".** The database is behind your models. Save any
  `.tsp` file to trigger a sync, or restart `bun run dev`.
- **The database is in a confusing state (local only).** Stop `dev`, delete `local.db`, and start
  `dev` again. The seed data comes back. Everything else in the database is lost, including the
  admin account, so ask the user first.

## Docs

https://egig.github.io/ratchet/docs. The most useful pages are Models, Pipelines, Custom
Operations, Web, and Auth.

import "../../typespec/core.tsp";
import "./role.tsp";

namespace Ratchet.Auth;

// better-auth's `user` table (ADR 0005). `name`/`email`/`emailVerified`/`image` are better-auth's
// own core columns; `roleId`/`active` are Ratchet's, declared to better-auth as
// `user.additionalFields` with `input: false` (src/auth/better-auth.ts) so `/sign-up/email` and
// `/update-user` can never set them. There is no password column: a password is a `credential`
// row in `accounts` (account.tsp), which is where better-auth reads it from.
@table("users")
model User {
  @unique @indexed @maxLength(320) email: string;
  // Required by better-auth's schema, but Ratchet's own create paths (console, `/setup`,
  // `ratchet create-admin`) don't ask for one — better-auth writes '' when a client omits it.
  @maxLength(200) name?: string;
  @displayText("Email verified") emailVerified: boolean = false;
  @maxLength(2048) image?: string;
  @indexed @displayText("Role") roleId?: Role;
  active: boolean = true;
}

@operations(User)
interface UserOps {
  // `create` (user.ts) is admin-driven creation via generic `POST /api/users`. Self-signup goes
  // through better-auth's `/api/auth/sign-up/email` instead, which fires the same `userCreated`
  // hook from a `databaseHooks.user.create` hook (src/auth/better-auth.ts).
  create(): User;

  /** Set this user's sign-in password (creates their email/password credential if they have none). */
  @opConsole(#{ label: "Set password" })
  setPassword(@sensitive @writeAs("password") @maxLength(128) @displayText("New password") password: string): User;
}

import "./core.tsp";

// Placeholders so an app can reference the framework's own tables by type (`authorId?: Auth.User`).
// They only name the table: `@external` keeps them out of generation. The real definitions are
// `src/auth/models/*.tsp`, in the same `Ratchet.Auth` namespace but compiled separately — never in
// the same program as these.
namespace Ratchet.Auth {
  /** The built-in `users` table. */
  @table("users") @external model User {}

  /** The built-in `roles` table. */
  @table("roles") @external model Role {}
}

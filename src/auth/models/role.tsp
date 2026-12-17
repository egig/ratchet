import "../../typespec/core.tsp";

namespace Ratchet.Auth;

@table("roles")
@console(#{})
model Role {
  @unique @indexed @maxLength(100) name: string;
  description?: Text;
  // The role's entire grant tree — one JSON column instead of a `Permission` junction table
  // (docs/content/docs/auth.mdx). Not required: a `= #{}` default is never absent, and every
  // consumer already treats a missing/empty object as "no grants" (secure-by-default). Edited via a
  // plain `PATCH /api/roles/:id` — see role.form.tsx's tree UI — not a custom operation.
  @jsonSchema("#permissionsSchema") permissions: JsonObject = #{};
}

@operations(Role)
interface RoleOps {
  create(): Role;
  update(): Role;
}

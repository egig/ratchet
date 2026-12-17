import "../../typespec/core.tsp";

namespace Ratchet.Auth;

// better-auth's `verification` table (email verification, password reset tokens).
@table("verifications")
@console(#{ hidden: true })
model Verification {
  @indexed @maxLength(255) identifier: string;
  @sensitive value: Text;
  @indexed expiresAt: utcDateTime;
}

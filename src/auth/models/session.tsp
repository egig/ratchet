import "../../typespec/core.tsp";
import "./user.tsp";

namespace Ratchet.Auth;

// better-auth's `session` table. Managed by better-auth; hidden from the console.
@table("sessions")
@console(#{ hidden: true })
model Session {
  @indexed @displayText("User") userId: User;
  @unique @indexed @sensitive @maxLength(255) token: string;
  @indexed expiresAt: utcDateTime;
  @maxLength(64) ipAddress?: string;
  userAgent?: Text;
}

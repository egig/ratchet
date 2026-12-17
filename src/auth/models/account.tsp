import "../../typespec/core.tsp";
import "./user.tsp";

namespace Ratchet.Auth;

// better-auth's `account` table: one row per sign-in method of a user (`credential` holds the password hash).
@table("accounts")
@console(#{ hidden: true })
model Account {
  @indexed @displayText("User") userId: User;
  @indexed @maxLength(255) accountId: string;
  @indexed @maxLength(64) providerId: string;
  @sensitive password?: Text;
  @sensitive accessToken?: Text;
  @sensitive refreshToken?: Text;
  @sensitive idToken?: Text;
  accessTokenExpiresAt?: utcDateTime;
  refreshTokenExpiresAt?: utcDateTime;
  scope?: Text;
}

import "@egig/ratchet";
using Ratchet;

// A message submitted through the public site's contact form (routes/contact.tsx). That route's
// server `action` inserts rows straight through its loader `context.db` with its own honeypot +
// validation — there's no public write API — so `contacts` stays permission-gated like every other
// model and the console is the only place a row is read, triaged (`status`), or deleted.
@table("contacts")
@console(#{ label: "Contacts", displayField: "email" })
model Contact {
  @maxLength(255) name: string;
  @maxLength(320) email: string;
  message: Text;
  /** Triage state — new submissions arrive as “new”. */
  @indexed status: "new" | "read" | "archived" = "new";
}

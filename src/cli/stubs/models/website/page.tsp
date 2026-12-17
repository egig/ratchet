import "@egig/ratchet";
using Ratchet;

// One page of the public site. Edited in the console, rendered by routes/$.tsx (by slug) and
// linked from routes/root.tsx (header/footer nav, from `navLocation`/`navOrder`). `status` gates
// whether a page is live — routes filter `where status = 'published'`. The write rules (reserved
// slugs, body sanitizing) live in page.ts.
@table("pages")
@console(#{ label: "Pages", displayField: "title" })
model Page {
  @unique @indexed @maxLength(255) slug: string;
  @maxLength(255) title: string;
  @maxLength(300) @displayText("Meta description") metaDescription?: string;
  @displayText("Content") body: Text;
  @indexed status: "draft" | "published" = "draft";
  /** Where this page links from — the top nav, the footer, or nowhere. */
  @displayText("Navigation") navLocation: "none" | "header" | "footer" = "none";
  @displayText("Navigation order") navOrder: int32 = 0;
}

@operations(Page)
interface PageOps {
  create(): Page;
  update(): Page;
}

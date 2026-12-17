import "@egig/ratchet";
using Ratchet;

// A shop category — optionally nested (@tree) so a category can have sub-categories, e.g.
// "Kits" under "Templates". `imageLabel` is a short placeholder caption (not a real photo — see
// Product's own `imageLabel` for why) shown on the category's tile on routes/categories.tsx.
@table("categories")
@console(#{ label: "Categories", displayField: "name" })
model Category {
  @maxLength(255) name: string;
  @unique @indexed @maxLength(255) slug: string;
  description?: Text;
  /** Short caption shown on the category tile in place of a real product photo. */
  @maxLength(120) @displayText("Image placeholder text") imageLabel?: string;
  @tree @displayText("Parent category") parentId?: Category;
  /** Hidden categories are still editable but never appear on the storefront. */
  @indexed status: "visible" | "hidden" = "visible";
  @displayText("Sort order") sortOrder: int32 = 0;
}

import "@egig/ratchet";
using Ratchet;

// A sellable item. `price`/`compareAtPrice` are decimal strings (e.g. "129.99"): decimals
// round-trip as strings, never JS `number`, to preserve precision. `stock` is decremented at
// checkout (routes/checkout.tsx) inside the same transaction that inserts the order, and restored
// by Order's `cancel` operation (models/shop/order.ts) — never edited by any other write path.
//
// There's no real image upload here on purpose: a `File` field's public, unauthenticated read path
// only exists for Domain Settings — a model field like this one is always gated behind that
// model's own `read` permission, which would 401 for an anonymous storefront visitor. Until the
// framework grows a public file-serving story for model fields, `imageLabel` drives the
// placeholder swatch the storefront renders instead (see `public/theme.css`'s `.swatch`).
@table("products")
@console(#{ label: "Products", displayField: "name" })
model Product {
  @maxLength(255) name: string;
  @unique @indexed @maxLength(255) slug: string;
  description?: Text;
  @unique @indexed @maxLength(64) @displayText("SKU") sku: string;
  @precision(10, 2) price: decimal;
  /** The pre-discount price, shown struck through next to the real price. Leave blank when not on sale. */
  @precision(10, 2) @displayText("Compare-at price") compareAtPrice?: decimal;
  /** Units available. Decremented at checkout, restored if an order is cancelled. */
  stock: int32 = 0;
  /** Only "active" products with stock appear on the storefront. */
  @indexed status: "draft" | "active" | "archived" = "draft";
  @indexed categoryId?: Category;
  /** Short caption shown on the product tile in place of a real product photo. */
  @maxLength(120) @displayText("Image placeholder text") imageLabel?: string;
  /** Featured products are highlighted on the homepage. */
  @indexed featured: boolean = false;
}

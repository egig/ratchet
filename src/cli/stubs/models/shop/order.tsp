import "@egig/ratchet";
using Ratchet;

// A checkout — created directly by routes/checkout.tsx (raw SQL through `context.db`, alongside its
// `order_items` rows, in one transaction), never through this model's own `create` operation: like
// `contacts` (models/website/contact.tsp), there's no public write API, so guest checkout doesn't
// need one. The operations below exist for the console: browsing orders, and moving one through its
// lifecycle with `markPaid` / `markFulfilled` / `cancel` instead of a raw status edit (their
// implementations are in order.ts).
//
// Line items live on the separate `order_items` model (models/shop/order-item.tsp), each pointing
// back here via its own `orderId` — browse them filtered by order. A plain FK on the child is the
// framework's preferred one-to-many shape over `@referenceToMany`.
@table("orders")
@console(#{ label: "Orders", displayField: "customerName" })
model Order {
  @maxLength(255) customerName: string;
  @maxLength(320) email: string;
  @maxLength(255) @displayText("Address") addressLine1: string;
  @maxLength(255) @displayText("Address line 2") addressLine2?: string;
  @maxLength(120) city: string;
  @maxLength(120) state: string;
  @maxLength(20) @displayText("Postal code") postalCode: string;
  // No default alongside a required field — a default means the value is never absent. checkout.tsx
  // always supplies one, falling back to "US" itself before the insert.
  /** ISO 3166-1 alpha-2 country code. */
  @maxLength(2) country: string;
  @indexed status: "pending" | "paid" | "fulfilled" | "cancelled" = "pending";
  @precision(10, 2) subtotal: decimal;
  @precision(10, 2) @displayText("Shipping") shippingTotal: decimal = 0;
  @precision(10, 2) total: decimal;
  /** Notes the customer left at checkout. */
  notes?: Text;
}

@operations(Order)
interface OrderOps {
  // `status` can't be set by a plain update — only by the operations below.
  update(): Order;

  /** Mark this order as paid. */
  @opConsole(#{ label: "Mark as paid", visibleWhen: #{ field: "status", equals: "pending" } })
  markPaid(): Order;

  /** Mark this paid order as shipped/fulfilled. */
  @opConsole(#{ label: "Mark as fulfilled", visibleWhen: #{ field: "status", equals: "paid" } })
  markFulfilled(): Order;

  /** Cancel this order and restore its items to stock. */
  @opConsole(#{
    label: "Cancel order",
    confirm: "Cancel this order and restock its items?",
    visibleWhen: #{ field: "status", in: #["pending", "paid"] },
  })
  cancel(): Order;
}

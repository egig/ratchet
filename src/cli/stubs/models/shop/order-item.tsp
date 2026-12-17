import "@egig/ratchet";
using Ratchet;

// One line of an `Order` (models/shop/order.tsp), created alongside it by routes/checkout.tsx's
// raw-SQL transaction — never through this model's own `create` operation. `productName`/
// `unitPrice` are snapshotted at checkout time rather than read live through `productId`, so a
// later price change or rename never rewrites the history of what was actually charged.
@table("order_items")
@console(#{ label: "Order items", displayField: "productName" })
model OrderItem {
  @indexed @displayText("Order") orderId: Order;
  @indexed @displayText("Product") productId: Product;
  @maxLength(255) @displayText("Product name") productName: string;
  @precision(10, 2) @displayText("Unit price") unitPrice: decimal;
  quantity: int32;
  @precision(10, 2) @displayText("Line total") lineTotal: decimal;
}

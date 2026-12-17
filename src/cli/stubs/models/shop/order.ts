import { persist, pipe, validate, PipelineError, type PipelineFn } from '@egig/ratchet/core';
import { presetFields } from '@egig/ratchet/auth';
import { sql } from 'drizzle-orm';

/** Blocks `status` from a plain `update` — the only paths that may change it are `markPaid`/
 * `markFulfilled`/`cancel` below: one field, one dedicated set of operations, so there's
 * exactly one permission pair (`resource:markPaid`, not `resource:update` + `field:status`) that
 * can move an order through its lifecycle. */
const forbidStatusInUpdate: PipelineFn = (ctx) => {
  if ('status' in ctx.input) {
    throw new PipelineError({
      code: 'VALIDATION_ERROR',
      status: 400,
      fields: { status: "can't be set via update — use the markPaid/markFulfilled/cancel operation instead" },
    });
  }
  return ctx;
};

/** Rejects a status-changing operation unless the order is currently in one of `allowed` — e.g.
 * `cancel` only makes sense from "pending" or "paid", never from "fulfilled". Must run before
 * `presetFields` so a stale/repeated click (the console has no optimistic locking) fails loudly
 * instead of silently re-applying. */
function assertStatus(allowed: readonly string[]): PipelineFn {
  return (ctx) => {
    if (!allowed.includes(ctx.doc?.status as string)) {
      throw new PipelineError({
        code: 'INVALID_STATE',
        status: 400,
        message: `order must be ${allowed.join(' or ')} to do this (currently "${ctx.doc?.status}")`,
      });
    }
    return ctx;
  };
}

/** Restores each line item's quantity back onto its product's `stock` — the inverse of the
 * decrement routes/checkout.tsx does at order creation. Runs on `ctx.db`, which inside a custom
 * operation's own `pipe()` is the enclosing transaction, so a cancel is all-or-nothing with the
 * status write `presetFields` performs right after it. */
const restockOrderItems: PipelineFn = async (ctx) => {
  if (!ctx.id) return ctx;
  const items = await ctx.db.execute(
    sql`select product_id as "productId", quantity from order_items where order_id = ${ctx.id} and deleted_at is null`,
  );
  for (const item of items as unknown as { productId: string; quantity: number }[]) {
    await ctx.db.execute(sql`update products set stock = stock + ${item.quantity} where id = ${item.productId}`);
  }
  return ctx;
};

// Implementations of the operations order.tsp declares — each export is named after its operation.
// `update` blocks `status` from a plain edit; the other three move an order through its lifecycle,
// each gating the underlying `status` write through `presetFields`'s normal field-permission check
// (see `@egig/ratchet/auth`), so granting `orders:markPaid` alone doesn't imply a raw `orders:update`.
export const update = pipe(forbidStatusInUpdate, validate, persist);
export const markPaid = pipe(assertStatus(['pending']), presetFields({ status: 'paid' }));
export const markFulfilled = pipe(assertStatus(['paid']), presetFields({ status: 'fulfilled' }));
export const cancel = pipe(assertStatus(['pending', 'paid']), restockOrderItems, presetFields({ status: 'cancelled' }));

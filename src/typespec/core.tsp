import "./index.js";

/**
 * Ratchet's model declaration language. A `.tsp` file declares, per table, the same things a
 * `defineModel` call used to: fields, console/api options, and custom operations (see the
 * `@operations` interface convention below).
 *
 *   import "@egig/ratchet";
 *   using Ratchet;
 *
 *   @table("products")
 *   model Product {
 *     @maxLength(255) name: string;
 *     @precision(10, 2) price: decimal;
 *     stock: int32 = 0;
 *     status: "draft" | "active" = "draft";
 *     categoryId?: Category;
 *   }
 */
namespace Ratchet;

// ─── Marker scalars ─────────────────────────────────────────────────────────────

/** Long free text (`text` column, hidden in console tables by default). */
scalar Text extends string;

/** A reference to a blob held by the configured file storage. Configure with `@file`. */
scalar File extends string;

/** Names a model (e.g. `"products"`); validated against the live registry at request time. */
scalar ModelRef extends string;

/** Names an operation; validated against the live registry at request time. */
scalar ActionRef extends string;

/** Names a field on the model a sibling `ModelRef` points at; validated at request time. */
scalar FieldRef extends string;

/** A JSON object stored as `jsonb` (Postgres) or JSON text (SQLite). Write `= #{}` for an empty
 * default, and `@jsonSchema` to validate its shape on every write. Any `Record<T>` works too. */
model JsonObject is Record<unknown>;

// ─── Option shapes ──────────────────────────────────────────────────────────────

model ConsoleOptions {
  /** Excluded from the console sidebar and `/meta/models`. */
  hidden?: boolean;
  /** Sidebar/heading text. */
  label?: string;
  /** Field shown for a record in reference dropdowns and list titles. */
  displayField?: string;
}

model ApiOptions {
  /** Excluded from the generic `/api/:model` router entirely. */
  hidden?: boolean;
  /** Overrides which field counts as a row's owner (default: `createdById`). */
  ownerField?: string;
  /** Opts out of the implicit auth + permission gate on every route. */
  public?: boolean;
}

model ConsoleMenuItem {
  /** Link text in the sidebar. */
  label: string;
  /** Route path the link points to, e.g. "/chat". */
  to: string;
}

model DomainOptions {
  /** Section/settings-page heading; defaults to the capitalized Domain name. */
  label?: string;
  /** Extra sidebar links above the Domain's models. */
  consoleMenu?: ConsoleMenuItem[];
}

model FileOptions {
  /** Comma-separated mime patterns, checked against the sniffed bytes of an upload. */
  accept?: string;
  preview?: "image";
  /** Maximum upload size in bytes. */
  maxSize?: int64;
  /** Only meaningful on a Domain Settings field. */
  `public`?: boolean;
}

/** Shows/hides an operation's console button from the row's own data. Set exactly one of
 * `equals`, `notEquals`, `in`. */
model VisibleWhen {
  field: string;
  equals?: string | boolean | int32;
  notEquals?: string | boolean | int32;
  `in`?: (string | boolean | int32)[];
}

model OperationConsole {
  /** Button label; defaults to the humanized operation name. */
  label?: string;
  /** `true` for a generic confirm; a string is the confirm message. */
  confirm?: string | boolean;
  /** `"bulk"` is only valid for an operation with no parameters. Defaults to `["row"]`. */
  placement?: ("row" | "detail" | "bulk")[];
  visibleWhen?: VisibleWhen;
}

// ─── Model decorators ───────────────────────────────────────────────────────────

/** Declares a Ratchet model. `name` is the table name and the REST route segment. */
extern dec table(target: Reflection.Model, name: valueof string);
/** Declares a table owned by the framework or a plugin, so models can reference it. Never generated. */
extern dec external(target: Reflection.Model);
extern dec console(target: Reflection.Model, options: valueof ConsoleOptions);
extern dec api(target: Reflection.Model, options: valueof ApiOptions);
/**
 * Declares the Domain Settings of the folder this file lives in (`models/website/settings.tsp` →
 * the `website` Domain): typed, DB-backed values edited in the console and read by pipelines at
 * request time. The model is a bag of fields, not a table — never `@table`. At most one per Domain.
 */
extern dec domainSettings(target: Reflection.Model, options?: valueof DomainOptions);

// ─── Field decorators ───────────────────────────────────────────────────────────

extern dec unique(target: Reflection.ModelProperty);
extern dec indexed(target: Reflection.ModelProperty);
/** Stored, but stripped from every HTTP response. */
extern dec sensitive(target: Reflection.ModelProperty);
/** Overrides the per-kind default for showing this field in the console list view. */
extern dec hideInTable(target: Reflection.ModelProperty, hidden?: valueof boolean);
extern dec displayText(target: Reflection.ModelProperty, text: valueof string);
/** The field is written under a different, undeclared input key. */
extern dec writeAs(target: Reflection.ModelProperty, key: valueof string);
/** Required on every `decimal` field. */
extern dec precision(target: Reflection.ModelProperty, precision: valueof int32, scale: valueof int32);
/** Self-referencing hierarchy: a nullable FK to the same model. One per model. */
extern dec tree(target: Reflection.ModelProperty);
/** On a `Target[]` property: many-to-many through an auto-generated junction table. */
extern dec manyToMany(target: Reflection.ModelProperty);
/** On a `Target[]` property: the target model stores the FK back to this model. */
extern dec referenceToMany(target: Reflection.ModelProperty, inverseColumn?: valueof string);
extern dec file(target: Reflection.ModelProperty, options?: valueof FileOptions);
/** Tags the field with a name the console client can key a custom form editor off of. */
extern dec custom(target: Reflection.ModelProperty, name: valueof string);
/** On a `ModelRef`/`ActionRef`/`FieldRef`: also offer `*` in the console form. */
extern dec allowWildcard(target: Reflection.ModelProperty);
/**
 * On a `JsonObject`/`Record` property: validate its value with a Zod schema exported from a `.ts`
 * file — `"./role.ts#permissionsSchema"`, or `"#permissionsSchema"` for the `.ts` next to the
 * `.tsp`. Zod schemas can carry refinements a declarative language can't express, so the shape
 * lives in code and this only points at it. The target is checked when the `.tsp` compiles.
 */
extern dec jsonSchema(target: Reflection.ModelProperty, ref: valueof string);

// ─── Operations ─────────────────────────────────────────────────────────────────

/**
 * Attaches an interface's operations to a model:
 *
 *   @operations(Order)
 *   interface OrderOps {
 *     @doc("Mark this order as paid.")
 *     markPaid(): Order;
 *   }
 *
 * Each operation is implemented by the export of the same name in the sibling `<file>.ts` next to
 * the `.tsp` file that declares the interface. `create`/`update`/`remove` are optional overrides:
 * without a matching export the default `validate, persist` pipeline applies.
 */
extern dec operations(target: Reflection.Interface, owner: Reflection.Model);

/**
 * Overrides where an operation's implementation lives: `"./file.ts#exportName"`. Either part may
 * be omitted (`"./file.ts"` keeps the operation's name; `"#exportName"` keeps the conventional
 * file). The target is checked when the `.tsp` file compiles.
 */
extern dec bind(target: Reflection.Operation, ref: valueof string);
extern dec opConsole(target: Reflection.Operation, options: valueof OperationConsole);

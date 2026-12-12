import { Prisma } from "@/app/generated/prisma/client";
import { prisma, type Tx } from "@/lib/prisma";
import { productNameKey } from "@/lib/product-name";

export { productNameKey };

/**
 * One persistent running list per household — created on first visit, never closed out.
 * Lives here (kernel), not in lib/groceries/queries.ts, because Meds' refill hook
 * (app/(app)/meds/actions.ts) needs it too, and app/(app)/meds/** may not import
 * @/lib/groceries/* per eslint.config.mjs's domain-boundary rule.
 *
 * A single atomic `upsert` against `ShoppingList.householdId`'s unique constraint, not a
 * find-then-create — the latter would still race against itself even centralized in one
 * function, and Phase 9's refill hook is the first caller that can fire with nobody on
 * /groceries to have already triggered the find-or-create a page load normally would.
 */
export async function getOrCreateActiveList(householdId: string) {
  return prisma.shoppingList.upsert({
    where: { householdId },
    create: { householdId },
    update: {},
  });
}

/**
 * Phase 66b: holds the household's list row until the transaction ends, so two phones adding the
 * same item at once can't both find nothing and both make a row: every path that adds a row, or
 * un-ticks one, takes this first and then looks. One list per household, so it's one row.
 */
export async function lockList(tx: Tx, listId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM shopping_list WHERE id = ${listId} FOR UPDATE`;
}

/**
 * The household's Pantry item for a typed name, creating it if it's new. Race-safe on the
 * (householdId, nameKey) unique index: a concurrent create of the same name re-finds the
 * winner instead of erroring. Returns `created` so the groceries domain can suggest a
 * section for brand-new items (the kernel can't import lib/groceries).
 */
export async function findOrCreateProductByName(
  householdId: string,
  rawName: string,
  db: Tx | typeof prisma = prisma,
): Promise<{ product: { id: string; name: string }; created: boolean }> {
  const name = rawName.trim().replace(/\s+/g, " ");
  const nameKey = productNameKey(name);
  if (!nameKey) throw new Error("A Pantry item needs a name.");

  const existing = await db.product.findUnique({
    where: { householdId_nameKey: { householdId, nameKey } },
    select: { id: true, name: true },
  });
  if (existing) return { product: existing, created: false };

  try {
    const product = await db.product.create({
      data: { householdId, name, nameKey },
      select: { id: true, name: true },
    });
    return { product, created: true };
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      const race = await db.product.findUnique({
        where: { householdId_nameKey: { householdId, nameKey } },
        select: { id: true, name: true },
      });
      if (race) return { product: race, created: false };
    }
    throw err;
  }
}

/**
 * Makes sure a named item is on the household's list, for other apps' hooks (Meds' refill,
 * Vehicles' low supplies). Dedupes against any row for that item, checked off or not: a
 * checked-but-not-yet-purchased row means it's already been asked for, so this is "make sure
 * it's there", not "add another one" (unlike the groceries add box, which increments).
 */
/**
 * A medicine's refill goes on the shared list under this name, not the medicine's (owner's call,
 * 2026-12, like lock screens): kids see the list. Grown-ups see which medicine on the row.
 */
export const PHARMACY_PICKUP = "Pharmacy pickup";

export async function requestItemByName(opts: {
  householdId: string;
  name: string;
  addedById: string;
  requestedById?: string | null;
  /** Phase 63a: what it's for, so finishing the trip can ask how many and restock it. */
  source?: { medicationId?: string; vehicleSupplyId?: string };
}): Promise<{ created: boolean }> {
  const list = await getOrCreateActiveList(opts.householdId);
  const { product } = await findOrCreateProductByName(opts.householdId, opts.name);
  const source = { medicationId: opts.source?.medicationId ?? null, vehicleSupplyId: opts.source?.vehicleSupplyId ?? null };

  // The Pantry item is found or made first, outside the transaction: its race recovery re-finds
  // after a unique-key error, which an open Postgres transaction can't survive.
  return prisma.$transaction(async (tx) => {
    await lockList(tx, list.id);
    // A refill is one row per medicine (they all share the Pharmacy pickup item); anything
    // else is one row per item.
    const existing = await tx.shoppingListItem.findFirst({
      where: source.medicationId ? { listId: list.id, medicationId: source.medicationId, done: false } : { listId: list.id, productId: product.id },
    });
    if (existing) {
      // Already asked for (by hand, say): it gains the source if it had none. Two medicines sharing
      // a name share the Pantry item, so the first source stays.
      if (!existing.medicationId && !existing.vehicleSupplyId && (source.medicationId || source.vehicleSupplyId)) {
        await tx.shoppingListItem.updateMany({ where: { id: existing.id }, data: source });
      }
      return { created: false };
    }

    await tx.shoppingListItem.create({
      data: {
        listId: list.id,
        productId: product.id,
        addedById: opts.addedById,
        requestedById: opts.requestedById ?? null,
        ...source,
      },
    });
    return { created: true };
  });
}

/**
 * Phase 63a: adds what a trip picked up to the stock of the medicine or car supply that put the
 * item on the list. Here, in the list's shared kernel, because Groceries may not import Meds or
 * the Garage (and they already reach the list through this file). Rounded in SQL like the
 * Garage's own (lib/vehicles/supply-stock.ts) so fractions can't drift; only this household's,
 * and only a counted stock (a null count stays null). Returns whether it changed.
 */
export async function restockFromTrip(
  db: Pick<Tx, "$executeRaw">,
  householdId: string,
  source: { medicationId: string | null; vehicleSupplyId: string | null },
  amount: number,
): Promise<boolean> {
  if (source.medicationId) {
    return (
      (await db.$executeRaw`
        UPDATE medication m
        SET "quantityOnHand" = ROUND((m."quantityOnHand" + ${amount})::numeric, 3)::float8, "updatedAt" = now()
        FROM task_definition d
        WHERE m.id = ${source.medicationId} AND m."taskDefinitionId" = d.id AND d."householdId" = ${householdId}
          AND m."quantityOnHand" IS NOT NULL`) > 0
    );
  }
  if (source.vehicleSupplyId) {
    return (
      (await db.$executeRaw`
        UPDATE vehicle_supply
        SET "quantityOnHand" = ROUND(("quantityOnHand" + ${amount})::numeric, 3)::float8, "updatedAt" = now()
        WHERE id = ${source.vehicleSupplyId} AND "householdId" = ${householdId} AND active AND "quantityOnHand" IS NOT NULL`) > 0
    );
  }
  return false;
}


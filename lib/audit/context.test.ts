import { describe, expect, test } from "vitest";
import { currentTags, noteActor, recordAs } from "./context";

describe("the change record's tags", () => {
  test("outside a request or a job there are none", () => {
    expect(currentTags()).toEqual({});
    noteActor({ actorId: "p1" });
    expect(currentTags()).toEqual({});
  });

  test("a job names itself, and what it learns later is added", async () => {
    await recordAs({ via: "job.reminders" }, async () => {
      await Promise.resolve();
      expect(currentTags()).toEqual({ actor: undefined, user: undefined, via: "job.reminders" });
      noteActor({ actorId: "cmabc123", userId: "u_1" });
      await Promise.resolve();
      expect(currentTags()).toEqual({ actor: "cmabc123", user: "u_1", via: "job.reminders" });
    });
  });

  test("anything but an id-like value is left out, so it can't reach the SQL", async () => {
    await recordAs({ actorId: "x'*/ DROP", via: "job.a b" }, () => {
      expect(currentTags()).toEqual({ actor: undefined, user: undefined, via: undefined });
    });
  });

  test("a lazy result (like a Prisma query) runs inside, not after", async () => {
    let seen: unknown;
    const lazy = {
      then<R>(resolve?: ((v: string) => R | PromiseLike<R>) | null) {
        seen = currentTags().via;
        return Promise.resolve(resolve ? resolve("done") : (undefined as R));
      },
    } as PromiseLike<string>;
    expect(await recordAs({ via: "job.lazy" }, () => lazy)).toBe("done");
    expect(seen).toBe("job.lazy");
  });
});

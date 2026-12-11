import { describe, expect, it } from "vitest";

import {
  placeEntries,
  SteeringQueue,
  SteeringQueues,
  type QueueKind,
  type QueuedMessage,
  type QueueUpdate,
} from "./steering-queue.js";

/**
 * The daemon's copy of an agent's queue (features/steering-queue-controls.md § The daemon's queue
 * copy): which of Pi's queued strings are Pi Studio's own messages, by id, and the serial runner
 * every change to the queue goes through.
 */

function message(
  messageId: string,
  text: string,
  kind: QueueKind = "steer",
  piText: string = text,
): QueuedMessage {
  return { messageId, kind, text, piText };
}

function queueWith(...messages: QueuedMessage[]): SteeringQueue {
  const queue = new SteeringQueue();
  for (const entry of messages) queue.add(entry);
  return queue;
}

const update = (steering: string[], followUp: string[] = []): QueueUpdate => ({
  kind: "queue_update",
  steering,
  followUp,
});

describe("reconcile", () => {
  it("gives two identical steers two ids", () => {
    const queue = queueWith(message("m1", "same"), message("m2", "same"));
    expect(queue.reconcile(["same", "same"], [])).toEqual({
      steeringIds: ["m1", "m2"],
      followUpIds: [],
    });
  });

  it("keeps the second of two identical steers when Pi delivers the first", () => {
    const queue = queueWith(message("m1", "same"), message("m2", "same"));
    queue.reconcile(["same", "same"], []);

    expect(queue.reconcile(["same"], [])).toEqual({ steeringIds: ["m2"], followUpIds: [] });
    expect(queue.messages().map((m) => m.messageId)).toEqual(["m2"]);
  });

  it("gives a string Pi Studio did not queue (an extension's) null, wherever it sits", () => {
    const queue = queueWith(message("m1", "mine"));
    expect(queue.reconcile(["ext before", "mine", "ext after"], [])).toEqual({
      steeringIds: [null, "m1", null],
      followUpIds: [],
    });
  });

  it("drops an entry Pi no longer lists, and keeps one that is still there", () => {
    const queue = queueWith(message("m1", "one"), message("m2", "two"), message("m3", "three"));
    expect(queue.reconcile(["three"], []).steeringIds).toEqual(["m3"]);
    expect(queue.messages().map((m) => m.messageId)).toEqual(["m3"]);
    queue.reconcile([], []);
    expect(queue.isEmpty).toBe(true);
  });

  it("matches steers and follow-ups against their own list", () => {
    const queue = queueWith(
      message("s1", "x", "steer"),
      message("f1", "x", "followUp"),
      message("f2", "y", "followUp"),
    );
    expect(queue.reconcile(["x"], ["x", "y"])).toEqual({
      steeringIds: ["s1"],
      followUpIds: ["f1", "f2"],
    });
    // Delivering the steer leaves the follow-ups alone.
    expect(queue.reconcile([], ["x", "y"])).toEqual({ steeringIds: [], followUpIds: ["f1", "f2"] });
  });

  it("matches by the text as Pi holds it, not as typed", () => {
    const queue = queueWith(message("m1", "/skill:x do it", "steer", "Use the x skill to do it"));
    expect(queue.reconcile(["Use the x skill to do it"], []).steeringIds).toEqual(["m1"]);
    // The typed form is not what Pi lists: the entry reads as delivered.
    queue.reconcile([], []);
    expect(queue.isEmpty).toBe(true);
  });
});

describe("observe", () => {
  it("returns Pi's lists with the ids, and remembers them for a late subscriber", () => {
    const queue = queueWith(message("m1", "mine"));
    const sent = queue.observe(update(["ext", "mine"]));

    expect(sent).toEqual({
      kind: "queue_update",
      steering: ["ext", "mine"],
      followUp: [],
      steeringIds: [null, "m1"],
      followUpIds: [],
    });
    expect(queue.shown()).toEqual(sent);
  });

  it("has nothing for a late subscriber once the queue is empty", () => {
    const queue = queueWith(message("m1", "mine"));
    queue.observe(update(["mine"]));
    queue.observe(update([]));
    expect(queue.shown()).toBeUndefined();
  });
});

describe("expandedSince", () => {
  it("is the last string of the kind's list in an update seen after the reading", () => {
    const queue = new SteeringQueue();
    queue.observe(update(["old"]));
    const seen = queue.updatesSeen;
    expect(queue.expandedSince(seen, "steer")).toBeUndefined();

    queue.observe(update(["old", "Use the x skill"]));
    expect(queue.expandedSince(seen, "steer")).toBe("Use the x skill");
    expect(queue.expandedSince(seen, "followUp")).toBeUndefined();
  });
});

describe("run", () => {
  it("runs one change at a time, in the order they were asked", async () => {
    const queue = new SteeringQueue();
    const log: string[] = [];
    const first = Promise.withResolvers<void>();
    const a = queue.run(
      async () => {
        log.push("a start");
        await first.promise;
        log.push("a end");
      },
      () => {},
    );
    const b = queue.run(
      () => {
        log.push("b");
        return Promise.resolve();
      },
      () => {},
    );

    await Promise.resolve();
    await Promise.resolve();
    expect(log).toEqual(["a start"]);
    first.resolve();
    await Promise.all([a, b]);
    expect(log).toEqual(["a start", "a end", "b"]);
  });

  it("holds Pi's updates while a change runs and sends one final update when it ends", async () => {
    const queue = queueWith(message("m0", "earlier"));
    queue.observe(update(["earlier"]));
    const sent: QueueUpdate[] = [];

    await queue.run(
      () => {
        expect(queue.observe(update([]))).toBeUndefined();
        expect(queue.observe(update(["new"]))).toBeUndefined();
        queue.add(message("m1", "new"));
        return Promise.resolve();
      },
      (u) => sent.push(u),
    );

    expect(sent).toEqual([
      {
        kind: "queue_update",
        steering: ["new"],
        followUp: [],
        steeringIds: ["m1"],
        followUpIds: [],
      },
    ]);
    expect(queue.shown()).toEqual(sent[0]);
  });

  it("sends nothing when the change left the queue as it was", async () => {
    const queue = new SteeringQueue();
    const sent: QueueUpdate[] = [];
    await queue.run(
      () => Promise.resolve(),
      (u) => sent.push(u),
    );
    expect(sent).toEqual([]);
  });

  it("releases the hold and keeps the queue going when a change fails", async () => {
    const queue = new SteeringQueue();
    const sent: QueueUpdate[] = [];
    const failing = queue.run(
      () => {
        queue.observe(update(["x"]));
        return Promise.reject(new Error("refused"));
      },
      (u) => sent.push(u),
    );
    await expect(failing).rejects.toThrow("refused");
    expect(sent).toHaveLength(1);

    // Not held any more, and the next change still runs.
    expect(queue.observe(update(["x", "y"]))).toBeDefined();
    await expect(
      queue.run(
        () => Promise.resolve("next"),
        () => {},
      ),
    ).resolves.toBe("next");
  });
});

describe("end", () => {
  it("answers the update that empties the queue when the clients were shown one", () => {
    const queue = queueWith(message("m1", "mine"));
    queue.observe(update(["mine"]));
    expect(queue.end()).toEqual({
      kind: "queue_update",
      steering: [],
      followUp: [],
      steeringIds: [],
      followUpIds: [],
    });
    expect(queue.isEmpty).toBe(true);
    expect(queue.observe(update(["mine"]))).toBeUndefined();
  });

  it("answers the update when the copy held entries nobody was told about", () => {
    expect(queueWith(message("m1", "mine")).end()).toBeDefined();
  });

  it("has nothing to tell when the queue was empty", () => {
    expect(new SteeringQueue().end()).toBeUndefined();
    const emptied = queueWith(message("m1", "mine"));
    emptied.observe(update(["mine"]));
    emptied.observe(update([]));
    expect(emptied.end()).toBeUndefined();
  });

  it("sends no final update of a change that ends after it", async () => {
    const queue = new SteeringQueue();
    const sent: QueueUpdate[] = [];
    const running = Promise.withResolvers<void>();
    const change = queue.run(
      async () => {
        queue.add(message("m1", "mine"));
        await running.promise;
      },
      (u) => sent.push(u),
    );
    await Promise.resolve();
    queue.end();
    running.resolve();
    await change;
    expect(sent).toEqual([]);
  });
});

describe("SteeringQueues", () => {
  it("tells whether a message Pi Studio queued is still held", () => {
    const queues = new SteeringQueues();
    expect(queues.holds("a")).toBe(false);
    queues.of("a").add(message("m1", "mine"));
    expect(queues.holds("a")).toBe(true);
    expect(queues.holds("b")).toBe(false);
  });

  it("starts a session with a copy of its own and lets only the current one leave", () => {
    const queues = new SteeringQueues();
    const old = queues.begin("a");
    old.add(message("m1", "mine"));
    const current = queues.begin("a");
    expect(current).not.toBe(old);
    expect(queues.holds("a")).toBe(false);

    queues.release("a", old);
    expect(queues.peek("a")).toBe(current);
    queues.release("a", current);
    expect(queues.peek("a")).toBeUndefined();
  });
});

describe("placeEntries", () => {
  it("tells which string of each list is which entry: the earlier of two alike is the delivered one, strangers are null", () => {
    const first = message("m1", "same");
    const second = message("m2", "same");
    const later = message("f1", "then", "followUp");

    const owners = placeEntries([first, second, later], {
      steering: ["from an extension", "same"],
      followUp: ["then"],
    });

    expect(owners).toEqual({ steering: [null, second], followUp: [later] });
  });
});

describe("takeAll", () => {
  it("empties the copy and hands the entries back oldest first", () => {
    const queue = queueWith(message("m1", "one"), message("m2", "two"));
    expect(queue.takeAll().map((e) => e.messageId)).toEqual(["m1", "m2"]);
    expect(queue.isEmpty).toBe(true);
    expect(queue.find("m1")).toBeUndefined();
  });
});

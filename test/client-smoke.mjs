import test from "node:test";
import assert from "node:assert/strict";

function fakeReact() {
  return {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState: (value) => [value, () => {}],
    useEffect: () => {},
    useRef: (value) => ({ current: value }),
    useCallback: (fn) => fn,
    useSyncExternalStore: () => null
  };
}

test("client registers a footer and a composer bridge", async () => {
  let loaded;
  globalThis.window = {
    __ModuleLoader__: {
      load(entry) {
        loaded = entry;
      }
    }
  };
  globalThis.document = {
    getElementById: () => null,
    createElement: () => ({ id: "", textContent: "" }),
    head: { appendChild: () => {} }
  };
  await import(`../lib/client.js?smoke=${Date.now()}`);
  assert.equal(loaded.id, "dsh-next-footer");
  const exports = loaded.factory((name) => {
    assert.equal(name, "react");
    return fakeReact();
  });
  assert.equal(exports.name, "dsh-next-footer");
  assert.deepEqual(exports.inject, ["slots"]);
  assert.equal(
    exports.__test.answerTextOfTurn({
      turn: 42,
      data: new Map([
        ["turn-tail", { closing: { blocks: [{ kind: "text", text: "最终回答" }, { kind: "tool" }] } }]
      ])
    }),
    "最终回答"
  );
  assert.equal(exports.__test.answerTextOfTurn({ turn: 42, data: new Map() }), "");
  assert.equal(exports.__test.turnIsStopped({ status: "interrupted" }), true);
  assert.equal(exports.__test.turnIsStopped({ data: new Map([["turn-tail", { closing: { status: "aborted" } }]]) }), true);
  assert.equal(exports.__test.turnIsStopped({ status: "completed" }), false);
  const meta = exports.__test.turnMeta({
    turn: 42,
    status: "completed",
    data: new Map([["turn-tail", { closing: { blocks: [{ kind: "text", text: "x" }] } }]])
  });
  assert.deepEqual(meta.dataKeys, ["turn-tail"]);
  assert.deepEqual(meta.blockKinds, ["text"]);

  const registered = [];
  const slots = {
    inject(name, factory) {
      return factory();
    },
    register(spec, component) {
      registered.push({ name: spec.name, id: spec.id, component });
      return () => {};
    }
  };
  exports.apply({
    inject(names, factory) {
      assert.deepEqual(names, ["slots"]);
      return factory({
        slots,
        get: () => undefined
      });
    }
  });

  assert.equal(registered.length, 2);
  assert.equal(registered[0].name, "conversation.chat.turnTail");
  assert.equal(registered[0].id, "dsh-next-footer");
  assert.equal(registered[0].component.name, "NextFooter");
  assert.equal(registered[1].name, "conversation.composer.dock");
  assert.equal(registered[1].id, "dsh-next-footer-bridge");
  assert.equal(registered[1].component.name, "DraftBridge");
});

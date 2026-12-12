import test from "node:test";
import assert from "node:assert/strict";

import { apply, inject, name } from "../lib/index.js";

function makeCtx() {
  let handler;
  const ctx = {
    webServer: {
      register(route) {
        handler = route.handler;
        return () => {
          handler = undefined;
        };
      }
    },
    sessions: {
      get(sessionId) {
        if (sessionId !== "s1") return undefined;
        return {
          events: [
            { type: "user/message", data: { turn: "2", content: "插件装好了吗？" } },
            {
              type: "assistant/message",
              data: {
                turn: "2",
                message: { content: [{ type: "text", text: "已经装好了。\n下一步可以重启 DSH，再刷新页面验证。" }] }
              }
            }
          ]
        };
      }
    },
    get(service) {
      if (service === "sessions") return this.sessions;
      return undefined;
    },
    effect(fn) {
      return fn();
    }
  };
  return { ctx, getHandler: () => handler };
}

function request(handler, { url, method = "GET", ip = "127.0.0.1" }) {
  return new Promise((resolve, reject) => {
    let status = 200;
    const headers = {};
    let body = "";
    const res = {
      setHeader(key, value) {
        headers[key] = value;
      },
      get statusCode() {
        return status;
      },
      set statusCode(value) {
        status = value;
      },
      get writableEnded() {
        return false;
      },
      end(chunk) {
        body += chunk ?? "";
        try {
          resolve({ status, headers, body: JSON.parse(body) });
        } catch (error) {
          reject(error);
        }
      }
    };
    handler(
      {
        method,
        url,
        socket: { remoteAddress: ip },
        headers: {}
      },
      res
    );
  });
}

test("host exposes the expected registration surface", () => {
  assert.equal(name, "dsh-next-footer");
  assert.deepEqual(inject, ["webServer"]);
});

test("host returns a grounded rule suggestion", async () => {
  const { ctx, getHandler } = makeCtx();
  apply(ctx);
  const handler = getHandler();
  assert.equal(typeof handler, "function");
  const result = await request(handler, {
    url: "/api/dsh-next-footer?sessionId=s1&turn=2"
  });
  assert.equal(result.status, 200);
  assert.equal(result.body.ok, true);
  assert.match(result.body.text, /重启 DSH/);
  assert.equal(result.body.source, "rules");
});

test("host rejects non-loopback and missing sessionId", async () => {
  const { ctx, getHandler } = makeCtx();
  apply(ctx);
  const handler = getHandler();
  const remote = await request(handler, {
    url: "/api/dsh-next-footer?sessionId=s1",
    ip: "10.0.0.8"
  });
  assert.equal(remote.status, 403);
  const missing = await request(handler, {
    url: "/api/dsh-next-footer"
  });
  assert.equal(missing.status, 400);
});

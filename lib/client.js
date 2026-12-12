/**
 * Browser side of dsh-next-footer.
 *
 * A footer is registered in `conversation.chat.turnTail`, so it renders under
 * the final answer of a finished turn. A second, invisible component in
 * `conversation.composer.dock` holds the public composer actions; the footer
 * uses those actions to fill the draft without sending it.
 *
 * The footer is intentionally quiet: it only appears when the host returns a
 * grounded suggestion, and it never covers the answer with a card.
 */

window.__ModuleLoader__.load({
  id: "dsh-next-footer",
  factory: (require) => {
    const React = require("react");
    const { useCallback, useEffect, useRef, useState, useSyncExternalStore } = React;
    const h = React.createElement;

    const DRAFTS = new Map();
    const MODELS = new Map();
    const CLIENT_CACHE = new Map();
    const STYLE_ID = "dsh-next-footer-style";

    const CSS = `
      .dsh-nf-root {
        display: flex;
        align-items: center;
        min-width: 0;
        margin: 2px 0 8px;
        color: var(--dsw-alias-text-3, #8b9099);
        font-size: 12.5px;
        line-height: 20px;
        opacity: .76;
        transition: opacity .15s ease;
      }
      .dsh-nf-root:hover { opacity: 1; }
      .dsh-nf-btn {
        all: unset;
        display: flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
        max-width: 100%;
        padding: 2px 6px;
        border-radius: 6px;
        cursor: pointer;
        color: inherit;
      }
      .dsh-nf-btn:hover {
        background: color-mix(in srgb, currentColor 8%, transparent);
        color: var(--dsw-alias-text-2, #555b64);
      }
      .dsh-nf-btn:focus-visible {
        outline: 1px solid var(--dsw-alias-border-strong, #9aa0a8);
        outline-offset: 1px;
      }
      .dsh-nf-icon {
        flex: none;
        font-size: 11px;
        opacity: .8;
      }
      .dsh-nf-label {
        flex: none;
        font-weight: 600;
        opacity: .62;
      }
      .dsh-nf-text {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .dsh-nf-tool {
        flex: none;
        max-width: 180px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        padding: 0 5px;
        border: 1px solid color-mix(in srgb, currentColor 22%, transparent);
        border-radius: 4px;
        font-size: 11px;
        opacity: .8;
      }
      .dsh-nf-filled {
        flex: none;
        color: var(--dsw-alias-text-2, #555b64);
        opacity: .9;
      }
    `;

    function ensureStyles() {
      if (typeof document === "undefined") return;
      if (document.getElementById(STYLE_ID) !== null) return;
      const style = document.createElement("style");
      style.id = STYLE_ID;
      style.textContent = CSS;
      document.head.appendChild(style);
    }

    function sessionTurnKey(turn) {
      if (turn === null || turn === undefined) return "";
      if (typeof turn === "string" || typeof turn === "number") return String(turn);
      if (typeof turn === "object") {
        // The chat node carries a Turn object whose stable id is `turn`
        // (the outer id is the node's, not the session event's turn id).
        return String(turn.turn ?? turn.id ?? turn.seq ?? "");
      }
      return String(turn);
    }

    function answerTextOfTurn(turn) {
      try {
        const data = turn?.data;
        const tail = data !== null && data !== undefined && typeof data.get === "function" ? data.get("turn-tail") : undefined;
        const closing = tail?.closing;
        const blocks = closing?.blocks;
        if (Array.isArray(blocks)) {
          const parts = blocks
            .filter((block) => block?.type === "text" || block?.kind === "text")
            .map((block) => (typeof block?.text === "string" ? block.text : ""))
            .filter((part) => part !== "");
          if (parts.length > 0) return parts.join("\n").trim();
        }
        if (typeof closing?.text === "string") return closing.text.trim();
        if (typeof turn?.text === "string") return turn.text.trim();
      } catch {
        // fall through to the host-side session read
      }
      return "";
    }

    const STOPPED_RE = /(?:interrupt|abort|cancel|stop|error|fail|killed|stopped)/i;
    const STOPPED_FLAGS = [
      "interrupted",
      "aborted",
      "cancelled",
      "canceled",
      "stopped",
      "error",
      "failed"
    ];

    function turnIsStopped(turn) {
      if (turn === null || turn === undefined || typeof turn !== "object") return false;
      try {
        const tail = typeof turn.data?.get === "function" ? turn.data.get("turn-tail") : undefined;
        const closing = tail?.closing;
        const values = [
          turn.status,
          turn.state,
          turn.finishReason,
          turn.finish_reason,
          turn.reason,
          tail?.status,
          tail?.finishReason,
          closing?.status,
          closing?.finishReason,
          closing?.reason
        ];
        if (values.some((value) => typeof value === "string" && STOPPED_RE.test(value))) return true;
        const flagged = [
          ...STOPPED_FLAGS.map((key) => turn[key]),
          ...STOPPED_FLAGS.map((key) => tail?.[key]),
          ...STOPPED_FLAGS.map((key) => closing?.[key])
        ];
        return flagged.some((value) => value === true);
      } catch {
        return false;
      }
    }

    function turnMeta(turn) {
      try {
        const tail = typeof turn?.data?.get === "function" ? turn.data.get("turn-tail") : undefined;
        const closing = tail?.closing;
        const blocks = Array.isArray(closing?.blocks) ? closing.blocks : [];
        return {
          keys: Object.keys(turn ?? {}).slice(0, 24),
          status: typeof turn?.status === "string" ? turn.status : null,
          state: typeof turn?.state === "string" ? turn.state : null,
          finishReason: typeof turn?.finishReason === "string" ? turn.finishReason : null,
          dataKeys: turn?.data !== null && turn?.data !== undefined && typeof turn.data.keys === "function"
            ? [...turn.data.keys()].slice(0, 24)
            : null,
          tailKeys: tail !== null && tail !== undefined ? Object.keys(tail).slice(0, 24) : null,
          closingKeys: closing !== null && closing !== undefined ? Object.keys(closing).slice(0, 24) : null,
          blockKinds: blocks.map((block) => block?.type ?? block?.kind ?? "?").slice(0, 24)
        };
      } catch {
        return null;
      }
    }

    function insertFallback(text) {
      try {
        const target = document.querySelector('[contenteditable="true"]');
        if (target !== null) {
          target.focus();
          const range = document.createRange();
          range.selectNodeContents(target);
          range.collapse(false);
          const selection = window.getSelection();
          selection?.removeAllRanges();
          selection?.addRange(range);
          const inserted = document.execCommand("insertText", false, text);
          if (inserted) return true;
        }
      } catch {
        // fall through to the clipboard
      }
      try {
        void navigator.clipboard?.writeText(text);
        return true;
      } catch {
        return false;
      }
    }

    function fillDraft(sessionId, text) {
      const actions = DRAFTS.get(sessionId);
      try {
        if (actions !== null && actions !== undefined && typeof actions.setDraft === "function") {
          actions.setDraft(text);
          if (typeof actions.focus === "function") actions.focus();
          return true;
        }
      } catch {
        // fall through
      }
      return insertFallback(text);
    }

    function DraftBridge(props) {
      const { sessionId, inputActions, directory } = props;
      const subscribe = useCallback(
        (notify) => {
          if (directory === null || directory === undefined || typeof directory.subscribe !== "function") {
            return () => {};
          }
          return directory.subscribe(notify);
        },
        [directory]
      );
      const getSnapshot = useCallback(
        () => (directory !== null && directory !== undefined && typeof directory.getSnapshot === "function"
          ? directory.getSnapshot()
          : null),
        [directory]
      );
      const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

      useEffect(() => {
        if (sessionId === "") return undefined;
        if (inputActions !== null && inputActions !== undefined) DRAFTS.set(sessionId, inputActions);
        return () => {
          if (DRAFTS.get(sessionId) === inputActions) DRAFTS.delete(sessionId);
        };
      }, [sessionId, inputActions]);

      useEffect(() => {
        const current = snapshot?.current;
        if (sessionId !== "" && typeof current?.provider === "string" && typeof current?.model === "string") {
          MODELS.set(sessionId, { provider: current.provider, model: current.model });
        }
      }, [sessionId, snapshot]);

      return null;
    }

    function NextFooter(props) {
      const { sessionId, turn } = props;
      const turnKey = sessionTurnKey(turn);
      const [suggestion, setSuggestion] = useState(null);
      const [filled, setFilled] = useState(false);
      const timerRef = useRef(null);
      ensureStyles();

      useEffect(() => {
        if (sessionId === "" || turnKey === "") return undefined;
        if (turnIsStopped(turn)) {
          setSuggestion(null);
          return undefined;
        }
        const assistantText = answerTextOfTurn(turn);
        const cacheKey = `${sessionId}:${turnKey}:${assistantText.length}`;
        const now = Date.now();
        const hit = CLIENT_CACHE.get(cacheKey);
        if (hit !== undefined && now - hit.at < 5 * 60_000) {
          setSuggestion(hit.text === "" ? null : hit);
          return undefined;
        }
        const controller = new AbortController();
        const model = MODELS.get(sessionId);
        const body = {
          sessionId,
          turn: turnKey,
          assistantText,
          turnMeta: turnMeta(turn),
          ...(model !== undefined ? { provider: model.provider, model: model.model } : {})
        };
        let retryTimer = null;
        let retried = false;
        const load = () => {
          fetch("/api/dsh-next-footer", {
            method: "POST",
            headers: { accept: "application/json", "content-type": "application/json" },
            body: JSON.stringify(body),
            signal: controller.signal
          })
            .then((response) => (response.ok ? response.json() : null))
            .then((payload) => {
              const next = payload?.ok === true && typeof payload.text === "string" ? payload.text.trim() : "";
              if (next === "" && assistantText === "" && !retried && !controller.signal.aborted) {
                // The client may render before the chat node has its closing
                // blocks; one short retry reads the session on the host side.
                retried = true;
                retryTimer = setTimeout(load, 800);
                return;
              }
              const value = {
                at: Date.now(),
                text: next,
                tool: typeof payload?.tool === "string" ? payload.tool : "",
                label: typeof payload?.label === "string" ? payload.label : "",
                command: typeof payload?.command === "string" ? payload.command : ""
              };
              CLIENT_CACHE.set(cacheKey, value);
              setSuggestion(next === "" ? null : value);
            })
            .catch(() => {
              // A failed suggestion is not a user-facing error; stay hidden.
            });
        };
        load();
        return () => {
          controller.abort();
          if (retryTimer !== null) clearTimeout(retryTimer);
        };
      }, [sessionId, turnKey, turn]);

      useEffect(() => () => {
        if (timerRef.current !== null) clearTimeout(timerRef.current);
      }, []);

      if (suggestion === null) return null;
      const text = suggestion.text;
      const toolLabel = suggestion.label || suggestion.tool;

      function onClick() {
        const ok = fillDraft(sessionId, text);
        if (!ok) return;
        setFilled(true);
        if (timerRef.current !== null) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => setFilled(false), 1200);
      }

      return h(
        "div",
        { className: "dsh-nf-root", "data-dsh-next-footer": "1" },
        h(
          "button",
          {
            type: "button",
            className: "dsh-nf-btn",
            title: "点击填入输入框，不会自动发送",
            onClick
          },
          h("span", { className: "dsh-nf-icon", "aria-hidden": "true" }, "✦"),
          h("span", { className: "dsh-nf-label" }, "下一步"),
          toolLabel !== "" ? h("span", { className: "dsh-nf-tool", title: suggestion.tool }, toolLabel) : null,
          h("span", { className: "dsh-nf-text" }, text),
          filled ? h("span", { className: "dsh-nf-filled" }, "已填入") : null
        )
      );
    }

    function apply(ctx) {
      ensureStyles();
      ctx.inject(["slots"], (scope) => {
        const models = typeof scope.get === "function" ? scope.get("modelDirectories") : undefined;
        try {
          scope.slots.inject("conversation.chat.turnTail", () =>
            scope.slots.register(
              {
                name: "conversation.chat.turnTail",
                id: "dsh-next-footer",
                order: 20,
                inject: (sessionId) => ({ sessionId })
              },
              NextFooter
            )
          );
        } catch (error) {
          console.warn("[dsh-next-footer] turnTail registration failed", error);
        }
        try {
          scope.slots.inject("conversation.composer.dock", () =>
            scope.slots.register(
              {
                name: "conversation.composer.dock",
                id: "dsh-next-footer-bridge",
                order: 95,
                inject: (sessionId) => {
                  let directory = null;
                  try {
                    if (models !== undefined && typeof models.directoryFor === "function") {
                      directory = models.directoryFor(sessionId).store;
                    }
                  } catch {
                    directory = null;
                  }
                  return { sessionId, directory };
                }
              },
              DraftBridge
            )
          );
        } catch (error) {
          console.warn("[dsh-next-footer] composer bridge registration failed", error);
        }
      });
    }

    const exports = { name: "dsh-next-footer", inject: ["slots"], apply, __test: { answerTextOfTurn, turnIsStopped, turnMeta } };
    return exports;
  }
});

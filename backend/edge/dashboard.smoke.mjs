import assert from "node:assert/strict";
import { setTimeout as pause } from "node:timers/promises";
import { JSDOM, VirtualConsole } from "jsdom";

// Run the exact resource served by the Worker. Only the host side of the
// iframe boundary is simulated. Refreshes go back through the real MCP client.
export async function checkDashboard(html, initial, client) {
  const errors = [],
    links = [],
    calls = [];
  const console = new VirtualConsole();
  console.on("error", (e) => errors.push(e));
  console.on("jsdomError", (e) => errors.push(e));
  const dom = new JSDOM(html, {
    url: "https://sandbox.example",
    runScripts: "dangerously",
    pretendToBeVisual: true,
    virtualConsole: console,
    beforeParse(window) {
      window.ResizeObserver = class {
        observe() {}
        disconnect() {}
      };
      window.TextEncoder = TextEncoder;
      window.TextDecoder = TextDecoder;
      const receive = (data) =>
        window.dispatchEvent(
          new window.MessageEvent("message", {
            source: host,
            data: { jsonrpc: "2.0", ...data },
            origin: "https://chat.example",
          }),
        );
      const host = {
        postMessage: async ({ method, id, params }) => {
          try {
            if (method === "ui/initialize")
              receive({
                id,
                result: {
                  hostInfo: { name: "Test host", version: "1" },
                  protocolVersion: params.protocolVersion,
                  hostCapabilities: { serverTools: {}, openLinks: {} },
                  hostContext: {},
                },
              });
            if (method === "ui/notifications/initialized")
              receive({ method: "ui/notifications/tool-result", params: initial });
            if (method === "tools/call") {
              calls.push(params);
              receive({
                id,
                result: await client.callTool({ name: params.name, arguments: params.arguments }),
              });
            }
            if (method === "ui/open-link") {
              links.push(params.url);
              receive({ id, result: {} });
            }
          } catch (e) {
            errors.push(e);
          }
        },
      };
      Object.defineProperty(window, "parent", { value: host });
    },
  });
  try {
    const doc = dom.window.document;
    async function until(test) {
      for (let i = 0; i < 150; i++) {
        if (errors.length) throw errors[0];
        if (test()) return;
        await pause(20);
      }
      assert.fail(doc.querySelector("main").textContent.slice(0, 350));
    }
    await until(() => doc.querySelector("form"));
    assert.match(doc.querySelector("article").textContent, /Dinner/);
    doc.querySelector("input[name=startDate]").value = "2026-02-01";
    doc.querySelector("input[name=endDate]").value = "2026-02-28";
    doc.querySelector("select").value = "card";
    doc.querySelector("form button").click();
    await until(() => doc.querySelector("button.row")?.textContent.includes("Travel"));
    assert.equal(calls[0].arguments.accountId, "card");
    doc.querySelector("button.row").click();
    await until(() => doc.querySelector("button[aria-pressed=true]"));
    assert.equal(calls[1].arguments.categoryId, "travel");
    const link = Array.from(doc.querySelectorAll("a")).find((a) => a.textContent === "Train refund");
    link.click();
    await until(() => links.length);
    assert.ok(links[0].endsWith("/transactions?id=refund"));
  } finally {
    dom.window.close();
  }
}

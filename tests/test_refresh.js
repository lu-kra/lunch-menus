const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const vm = require("node:vm");

const html = fs.readFileSync("index.html", "utf8");
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];

function setup(responses) {
  const elements = new Map();
  const requests = [];
  function element(selector) {
    if (!elements.has(selector)) elements.set(selector, {
      dataset: {}, style: {}, value: "", innerHTML: "", textContent: "",
      addEventListener() {}, scrollBy() {},
    });
    return elements.get(selector);
  }
  const context = vm.createContext({
    document: {querySelector: element, addEventListener() {}},
    localStorage: {getItem() { return null; }, setItem() {}, removeItem() {}},
    fetch: async (url, options) => {
      requests.push({url, options});
      const response = responses.shift();
      if (response instanceof Error) throw response;
      return response;
    },
    console,
  });
  vm.runInContext(script, context);
  return {context, element, requests};
}

const payload = isStatic => ({
  static: isStatic, fetchedAt: "2026-12-13T19:58:04Z", restaurants: [],
});
const ok = data => ({ok: true, json: async () => data});
const settle = () => new Promise(resolve => setImmediate(resolve));

test("static refresh reloads published data without requesting a scrape", async () => {
  const app = setup([ok(payload(true)), ok(payload(true))]);
  await settle();
  assert.match(app.element("#refresh-status").textContent, /nespustí kontrolu/);
  assert.equal(app.element("#refresh-workflow").hidden, false);
  assert.match(app.element("#meta").textContent, /Zdroje skontrolované/);
  await vm.runInContext("load(true)", app.context);
  assert.match(app.requests[1].url, /^menus\.json\?t=/);
  assert.equal(app.requests[1].options.cache, "no-store");
  assert.match(app.element("#refresh").textContent, /publikované menu/);
});

test("dynamic refresh requests a source scrape", async () => {
  const app = setup([ok(payload(false)), ok(payload(false))]);
  await settle();
  await vm.runInContext("load(true)", app.context);
  assert.equal(app.requests[1].url, "menus.json?refresh=1");
  assert.equal(app.element("#refresh-workflow").hidden, true);
  assert.match(app.element("#refresh-status").textContent, /znovu skontrolované/);
});

test("failed refresh keeps previously displayed menus and timestamp", async () => {
  const app = setup([ok(payload(true)), {ok: false, status: 503}]);
  await settle();
  const previous = app.element("#list").innerHTML;
  const timestamp = app.element("#meta").textContent;
  await vm.runInContext("load(true)", app.context);
  assert.equal(app.element("#list").innerHTML, previous);
  assert.equal(app.element("#meta").textContent, timestamp);
  assert.match(app.element("#refresh-status").textContent, /HTTP 503/);
  assert.equal(app.element("#refresh").disabled, false);
});

test("menu images use a versioned URL", async () => {
  const app = setup([ok(payload(false))]);
  await settle();
  const markup = vm.runInContext('imgBlock([{src:"img?u=test", full:"original"}], "")', app.context);
  assert.match(markup, /src="img\?u=test&amp;v=\d+"/);
});

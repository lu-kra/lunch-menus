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

test("static refresh control links to the GitHub workflow", async () => {
  const app = setup([ok(payload(true)), ok(payload(true))]);
  await settle();
  assert.match(html, /\.refresh-control\[hidden\]\s*\{\s*display:\s*none\s*;/);
  assert.equal(app.element("#refresh").hidden, true);
  assert.equal(app.element("#refresh-link").hidden, false);
  assert.match(html, /id="refresh-link"[^>]+href="https:\/\/github\.com\/lu-kra\/lunch-menus\/actions\/workflows\/pages\.yml"[^>]*>⟳ Aktualizovať menu/);
  assert.equal(app.element("#refresh-status").textContent, "");
  assert.equal(app.element("#refresh-status").hidden, true);
  assert.match(app.element("#meta").textContent, /Zdroje skontrolované/);
  assert.equal(app.requests.length, 1);
});

test("dynamic refresh requests a source scrape", async () => {
  const app = setup([ok(payload(false)), ok(payload(false))]);
  await settle();
  await vm.runInContext("load(true)", app.context);
  assert.equal(app.requests[1].url, "menus.json?refresh=1");
  assert.equal(app.element("#refresh-link").hidden, true);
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

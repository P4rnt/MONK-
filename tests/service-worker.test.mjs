import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import vm from "node:vm";

const root = process.cwd();
const workerSource = await readFile(join(root, "public", "sw.js"), "utf8");
const offlineHtml = await readFile(join(root, "public", "offline.html"), "utf8");

function createWorkerHarness({ initialCacheNames = [], fetchImpl } = {}) {
  const origin = "https://monk.test";
  const listeners = new Map();
  const cacheNames = new Set(initialCacheNames);
  const entries = new Map();
  const writtenKeys = [];
  const deletedKeys = [];
  const matchedKeys = [];
  const addedPaths = [];
  const fetchedUrls = [];

  const keyFor = request => typeof request === "string"
    ? new URL(request, origin).toString()
    : request.url;
  const cacheFor = name => ({
    addAll: async requests => {
      cacheNames.add(name);
      for (const request of requests) {
        const key = keyFor(request);
        addedPaths.push(new URL(key).pathname);
        const content = new URL(key).pathname === "/offline.html" ? "offline shell" : "cached shell";
        entries.set(`${name}:${key}`, new Response(content));
      }
    },
    put: async (request, response) => {
      cacheNames.add(name);
      const key = keyFor(request);
      writtenKeys.push(key);
      entries.set(`${name}:${key}`, response);
    },
    match: async request => {
      const key = keyFor(request);
      matchedKeys.push(key);
      return entries.get(`${name}:${key}`) ?? null;
    },
  });

  const caches = {
    open: async name => cacheFor(name),
    match: async request => {
      const key = keyFor(request);
      matchedKeys.push(key);
      for (const name of cacheNames) {
        const hit = entries.get(`${name}:${key}`);
        if (hit) return hit;
      }
      return null;
    },
    keys: async () => [...cacheNames],
    delete: async name => {
      deletedKeys.push(name);
      cacheNames.delete(name);
      for (const key of entries.keys()) if (key.startsWith(`${name}:`)) entries.delete(key);
      return true;
    },
  };

  const self = {
    location: { origin },
    clients: { claim: async () => undefined },
    addEventListener: (name, listener) => listeners.set(name, listener),
    skipWaiting: async () => undefined,
  };

  vm.runInNewContext(workerSource, {
    self,
    caches,
    fetch: async request => {
      fetchedUrls.push(request.url);
      return fetchImpl
        ? fetchImpl(request)
        : new Response("<html>MONK app shell</html>", {
            status: 200,
            headers: { "Content-Type": "text/html", "Cache-Control": "public, max-age=300" },
          });
    },
    Request,
    Response,
    URL,
    Promise,
    Set,
  });

  async function dispatchFetch(path, { mode = "navigate", method = "GET" } = {}) {
    let responsePromise;
    const request = {
      url: new URL(path, origin).toString(),
      method,
      mode,
    };
    listeners.get("fetch")({ request, respondWith: response => { responsePromise = Promise.resolve(response); } });
    return responsePromise ? { handled: true, response: await responsePromise } : { handled: false, response: null };
  }

  return {
    listeners,
    writtenKeys,
    deletedKeys,
    matchedKeys,
    addedPaths,
    fetchedUrls,
    navigate(path) {
      return dispatchFetch(path, { mode: "navigate" }).then(({ handled, response }) => {
        assert.ok(handled, `service worker did not handle navigation ${path}`);
        return response;
      });
    },
    resource(path) {
      return dispatchFetch(path, { mode: "no-cors" });
    },
    async install() {
      let installPromise;
      listeners.get("install")({ waitUntil: promise => { installPromise = Promise.resolve(promise); } });
      assert.ok(installPromise, "service worker did not register installation work");
      await installPromise;
    },
    async activate() {
      let activationPromise;
      listeners.get("activate")({ waitUntil: promise => { activationPromise = Promise.resolve(promise); } });
      assert.ok(activationPromise, "service worker did not register activation work");
      await activationPromise;
    },
  };
}

test("installation precaches the verified app shell and existing offline page", async () => {
  assert.match(offlineHtml, /offline|reconnect/i);
  const worker = createWorkerHarness();
  await worker.install();
  assert.deepEqual(worker.addedPaths, ["/", "/offline.html"]);
});

test("auth, reset, invitation, and parameterized login URLs are never cached", async () => {
  const worker = createWorkerHarness();
  for (const path of [
    "/auth/callback?code=one-time-auth-code",
    "/reset-password?code=one-time-reset-code",
    "/?invite=one-time-invitation-token",
    "/login?vertical=education",
  ]) {
    const response = await worker.navigate(path);
    assert.equal(response.status, 200);
  }
  assert.deepEqual(worker.writtenKeys, []);
});

test("only allowlisted public query-free pages are stored", async () => {
  const worker = createWorkerHarness();
  await worker.navigate("/campus");
  await worker.navigate("/support/tickets/MONK-1234");
  await worker.navigate("/campus?campaign=private-value");
  assert.deepEqual(worker.writtenKeys, ["https://monk.test/campus"]);
});

test("private, no-cache, zero-freshness and no-store navigation responses are not written to Cache Storage", async () => {
  for (const cacheControl of ["private, max-age=60", "no-store", "no-cache", "max-age=0", "s-maxage=0"]) {
    const worker = createWorkerHarness({
      fetchImpl: async () => new Response("<html>non-public</html>", {
        status: 200,
        headers: { "Content-Type": "text/html", "Cache-Control": cacheControl },
      }),
    });
    await worker.navigate("/campus");
    assert.deepEqual(worker.writtenKeys, [], `${cacheControl} response was stored`);
  }
});

test("query-bearing static asset URLs bypass the cache path", async () => {
  const worker = createWorkerHarness();
  const result = await worker.resource("/assets/app.js?signature=temporary-value");
  assert.equal(result.handled, false);
  assert.deepEqual(worker.writtenKeys, []);
});

test("offline auth and invitation navigations only receive the generic offline page", async () => {
  const worker = createWorkerHarness({ fetchImpl: async () => { throw new Error("offline"); } });
  await worker.install();
  const response = await worker.navigate("/auth/callback?code=one-time-code");
  assert.equal(response.status, 200);
  assert.equal(await response.text(), "offline shell");
  assert.deepEqual(worker.matchedKeys, ["https://monk.test/offline.html"]);
  assert.equal(worker.writtenKeys.length, 0);
});

test("activation purges the previous cache generation but preserves unrelated caches", async () => {
  const worker = createWorkerHarness({ initialCacheNames: ["monk-shell-v1", "unrelated-cache"] });
  await worker.activate();
  assert.deepEqual(worker.deletedKeys, ["monk-shell-v1"]);
});

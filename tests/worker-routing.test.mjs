import test from "node:test";
import assert from "node:assert/strict";
import worker, { isApplicationRoute, isStaticAssetPath } from "../worker.js";

function mockEnv() {
  const requested = [];
  return {
    requested,
    ASSETS: {
      async fetch(request) {
        const url = new URL(request.url);
        requested.push(url.pathname);
        if (url.pathname === "/") return new Response(appShell, { status: 200, headers: { "content-type": "text/html" } });
        if (url.pathname === "/404.html") return new Response("<main>404</main>", { status: 404, headers: { "content-type": "text/html" } });
        return new Response("not found", { status: 404 });
      }
    }
  };
}

const appShell = `<!doctype html><html><head><title>MONK</title><meta name="description" content="MONK"><meta name="robots" content="index, follow"><link rel="canonical" href="https://origin.monk.monster/"><meta property="og:title" content="MONK"><meta property="og:description" content="MONK"><meta property="og:url" content="https://origin.monk.monster/"><meta property="og:image" content="https://monk.monster/brand/monk-share.png"><meta property="og:image:alt" content="MONK"><meta name="twitter:title" content="MONK"><meta name="twitter:description" content="MONK"><meta name="twitter:card" content="summary"><meta name="twitter:image" content="https://monk.monster/brand/monk-share.png"><meta name="twitter:image:alt" content="MONK"></head><body><div id="root"></div></body></html>`;

async function withMockFetch(handler, callback) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = handler;
  try { return await callback(); }
  finally { globalThis.fetch = originalFetch; }
}

test("known public routes are served from the Vercel app shell with route metadata", async () => {
  await withMockFetch(async request => {
    assert.equal(new URL(request.url).hostname, "origin.monk.monster");
    assert.equal(new URL(request.url).pathname, "/");
    assert.equal(request.headers.get("cf-connecting-ip"), "203.0.113.10");
    return new Response(appShell, { status: 200, headers: { "content-type": "text/html" } });
  }, async () => {
    for (const route of ["/", "/about", "/campus", "/business", "/faq", "/contact", "/privacy", "/support/tickets/ABC-123", "/thank-you", "/login", "/signup", "/forgot-password", "/reset-password", "/auth/callback", "/directory"]) {
      assert.equal(isApplicationRoute(route), true, route);
      const env = mockEnv();
      const response = await worker.fetch(new Request(`https://monk.monster${route}`, { headers: { "cf-connecting-ip": "203.0.113.10" } }), env);
      assert.equal(response.status, 200, route);
      assert.equal(response.headers.get("x-monk-origin"), "vercel", route);
      assert.equal(response.headers.get("x-monk-cf-ip-forwarded"), "yes", route);
      assert.deepEqual(env.requested, [], route);
      const html = await response.text();
      if (route === "/signup") assert.match(html, /Create a MONK Account/);
      if (route === "/directory") {
        assert.match(html, /<meta name="robots" content="noindex, nofollow"/);
        assert.match(html, /Coverage is incomplete/);
        assert.match(html, /og:image:alt.*independent product in development/);
        assert.equal(response.headers.get("x-robots-tag"), "noindex, nofollow");
      }
    }
  });
});

test("static assets are proxied to Vercel without SPA rewriting", async () => {
  await withMockFetch(async request => {
    assert.equal(new URL(request.url).pathname, "/assets/app.js");
    return new Response("console.log('MONK')", { status: 200, headers: { "content-type": "text/javascript" } });
  }, async () => {
    const env = mockEnv();
    const response = await worker.fetch(new Request("https://monk.monster/assets/app.js"), env);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("x-monk-origin"), "vercel");
    assert.equal(await response.text(), "console.log('MONK')");
    assert.deepEqual(env.requested, []);
  });
});

test("the offline HTML shell remains available as an explicit static asset", async () => {
  await withMockFetch(async request => {
    assert.equal(new URL(request.url).pathname, "/offline.html");
    return new Response("<!doctype html><title>Offline</title>", { status: 200, headers: { "content-type": "text/html" } });
  }, async () => {
    const response = await worker.fetch(new Request("https://monk.monster/offline.html"), mockEnv());
    assert.equal(response.status, 200);
    assert.match(await response.text(), /Offline/);
  });
});
test("origin network failure falls back to Cloudflare assets", async () => {
  await withMockFetch(async () => { throw new Error("origin unavailable"); }, async () => {
    const env = mockEnv();
    const response = await worker.fetch(new Request("https://monk.monster/signup"), env);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("x-monk-origin-fallback"), "assets");
    assert.deepEqual(env.requested, ["/"]);
  });
});


test("directory noindex metadata remains in place when the Worker falls back to assets", async () => {
  await withMockFetch(async () => { throw new Error("origin unavailable"); }, async () => {
    const env = mockEnv();
    const response = await worker.fetch(new Request("https://monk.monster/directory"), env);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("x-monk-origin-fallback"), "assets");
    assert.equal(response.headers.get("x-robots-tag"), "noindex, nofollow");
    assert.match(await response.text(), /name="robots" content="noindex, nofollow"/);
    assert.deepEqual(env.requested, ["/"]);
  });
});

test("unknown application paths return a real 404 instead of the SPA shell", async () => {
  await withMockFetch(async () => new Response("not found", { status: 404 }), async () => {
    const env = mockEnv();
    const response = await worker.fetch(new Request("https://monk.monster/unknown-page"), env);
    assert.equal(response.status, 404);
    assert.match(await response.text(), /ERROR 404/);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(env.requested, []);
  });
});

test("unknown static assets return 404 and never the application HTML", async () => {
  await withMockFetch(async () => new Response("not found", { status: 404 }), async () => {
    const env = mockEnv();
    const response = await worker.fetch(new Request("https://monk.monster/assets/missing.js"), env);
    assert.equal(response.status, 404);
    assert.deepEqual(env.requested, ["/assets/missing.js"]);
  });
});

test("non-read methods are rejected by the static application Worker", async () => {
  const response = await worker.fetch(new Request("https://monk.monster/unknown-page", { method: "POST" }), mockEnv());
  assert.equal(response.status, 405);
  assert.equal(response.headers.get("allow"), "GET, HEAD");
});

test("static asset path detection does not classify unknown SPA routes as assets", () => {
  assert.equal(isStaticAssetPath("/assets/app.js"), true);
  assert.equal(isStaticAssetPath("/brand/monk-icon.svg"), true);
  assert.equal(isStaticAssetPath("/unknown-page"), false);
});

test("www host redirects to the canonical MONK domain", async () => {
  const env = mockEnv();
  const response = await worker.fetch(new Request("https://www.monk.monster/signup?vertical=education"), env);
  assert.equal(response.status, 308);
  assert.equal(response.headers.get("location"), "https://monk.monster/signup?vertical=education");
});


test("Vercel security checkpoint is never exposed to visitors", async () => {
  await withMockFetch(async () => new Response("<html><title>Vercel Security Checkpoint</title><p>Code 21</p></html>", { status: 200, headers: { "content-type": "text/html" } }), async () => {
    const env = mockEnv();
    const response = await worker.fetch(new Request("https://monk.monster/signup", { headers: { "cf-connecting-ip": "203.0.113.10" } }), env);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("x-monk-origin-fallback"), "assets");
    assert.equal(response.headers.get("x-monk-cf-ip-forwarded"), "yes");
    assert.doesNotMatch(await response.text(), /Vercel Security Checkpoint|Code\s*21/i);
  });
});

test("sensitive SPA query strings are not forwarded to Vercel and are never shared-cacheable", async () => {
  const upstreamUrls = [];
  await withMockFetch(async request => {
    upstreamUrls.push(new URL(request.url));
    return new Response(appShell, { status: 200, headers: { "content-type": "text/html" } });
  }, async () => {
    for (const path of [
      "/auth/callback?code=one-time-code&invite=one-time-invitation",
      "/reset-password?code=one-time-reset-code",
      "/?invite=one-time-invitation&vertical=education",
      "/support/tickets/MONK-20261208-AB12CD34?reference=private",
    ]) {
      const response = await worker.fetch(new Request("https://monk.monster" + path), mockEnv());
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("cache-control"), "no-store, no-cache, must-revalidate, max-age=0");
      assert.equal(response.headers.get("cdn-cache-control"), "no-store");
      assert.equal(response.headers.get("cloudflare-cdn-cache-control"), "no-store");
      assert.equal(response.headers.get("x-content-type-options"), "nosniff");
      assert.equal(response.headers.get("x-frame-options"), "DENY");
      assert.equal(response.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
      assert.equal(response.headers.get("strict-transport-security"), "max-age=31536000");
    }
  });
  assert.equal(upstreamUrls.length, 4);
  for (const upstreamUrl of upstreamUrls) {
    assert.equal(upstreamUrl.pathname, "/");
    assert.equal(upstreamUrl.search, "", "one-time tokens must not be logged or included in the origin cache key");
  }
});

test("query-free public HTML keeps its short cache policy and security headers", async () => {
  await withMockFetch(async () => new Response(appShell, { status: 200, headers: { "content-type": "text/html" } }), async () => {
    const response = await worker.fetch(new Request("https://monk.monster/campus"), mockEnv());
    assert.equal(response.headers.get("cache-control"), "public, max-age=0, s-maxage=300");
    assert.equal(response.headers.get("cdn-cache-control"), "public, max-age=300");
    assert.equal(response.headers.get("permissions-policy"), "camera=(), microphone=(), geolocation=()");
  });
});

test("origin no-cache, zero-freshness, private, and cookie responses are never made shared-cacheable", async () => {
  const upstreamResponses = [
    { "cache-control": "private, max-age=60" },
    { "cache-control": "no-store" },
    { "cache-control": "no-cache" },
    { "cache-control": "max-age=0" },
    { "cache-control": "s-maxage=0" },
    { "set-cookie": "session=private" },
  ];
  for (const headers of upstreamResponses) {
    await withMockFetch(async () => new Response(appShell, {
      status: 200,
      headers: { "content-type": "text/html", ...headers },
    }), async () => {
      const response = await worker.fetch(new Request("https://monk.monster/campus"), mockEnv());
      assert.equal(response.headers.get("cache-control"), "no-store, no-cache, must-revalidate, max-age=0");
      assert.equal(response.headers.get("cdn-cache-control"), "no-store");
      assert.equal(response.headers.get("cloudflare-cdn-cache-control"), "no-store");
    });
  }
});

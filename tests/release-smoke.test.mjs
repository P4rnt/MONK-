import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir, mkdtemp, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { isApplicationRoute } from "../worker.js";

const root = process.cwd();

async function walk(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await walk(fullPath));
    else files.push(fullPath);
  }
  return files;
}

test("homepage exposes essential SEO metadata and app assets", async () => {
  const html = await readFile(join(root, "index.html"), "utf8");
  assert.match(html, /<title>MONK/);
  assert.match(html, /name="description"/);
  assert.match(html, /rel="canonical" href="https:\/\/monk\.monster\//);
  assert.match(html, /rel="manifest" href="\/manifest\.webmanifest"/);
  await readFile(join(root, "public", "favicon.svg"), "utf8");
});

test("web manifest is valid and scoped to the site", async () => {
  const manifest = JSON.parse(await readFile(join(root, "public", "manifest.webmanifest"), "utf8"));
  assert.equal(manifest.start_url, "/");
  assert.equal(manifest.scope, "/");
  assert.equal(manifest.display, "standalone");
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length > 0);
});

test("sitemap contains unique canonical public and legal routes", async () => {
  const sitemap = await readFile(join(root, "public", "sitemap.xml"), "utf8");
  const urls = [...sitemap.matchAll(/<loc>(https:\/\/monk\.monster[^<]*)<\/loc>/g)].map(match => match[1]);
  assert.ok(urls.length >= 10, "expected public and legal pages in sitemap");
  assert.equal(new Set(urls).size, urls.length, "sitemap URLs must be unique");
  for (const route of ["/", "/about", "/campus", "/business", "/faq", "/privacy", "/terms", "/security", "/data-rights"]) {
    assert.ok(urls.includes(`https://monk.monster${route === "/" ? "/" : route}`), `missing sitemap route: ${route}`);
  }
  assert.ok(!urls.includes("https://monk.monster/directory"), "directory is intentionally omitted while indexing is paused");
});

test("public support and legal navigation remain present", async () => {
  const site = await readFile(join(root, "src", "components", "PublicSite.tsx"), "utf8");
  const legal = await readFile(join(root, "src", "components", "LegalPages.tsx"), "utf8");
  assert.match(site, /admin@monk\.monster/);
  assert.match(site, /monk:open-cookie-settings/);
  assert.match(site, /\/documentation/);
  assert.match(site, /\/updates/);
  assert.match(legal, /Privacy Policy|Privacy policy/);
});

test("browser source contains no privileged Supabase secret key", async () => {
  const files = (await walk(join(root, "src"))).filter(path => /\.(?:ts|tsx|js|jsx)$/.test(path));
  for (const file of files) {
    const source = await readFile(file, "utf8");
    assert.doesNotMatch(source, /sb_secret_[A-Za-z0-9_-]{8,}/, `secret key literal found in ${file}`);
    assert.doesNotMatch(source, /(?:SUPABASE_)?SERVICE_ROLE_KEY\s*[:=]/, `service-role key assignment found in ${file}`);
  }
});

test("Vite refuses to bundle a service-role JWT in the browser anon-key setting", async () => {
  const outputDirectory = await mkdtemp(join(tmpdir(), "monk-vite-secret-guard-"));
  try {
    const env = { ...process.env };
    for (const name of Object.keys(env)) if (name.startsWith("VITE_")) delete env[name];
    env.VITE_SUPABASE_URL = "https://monk-e2e.invalid";
    env.VITE_SUPABASE_ANON_KEY = "e30.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.sig";
    const result = spawnSync(process.execPath, [
      join(root, "node_modules", "vite", "bin", "vite.js"),
      "build",
      "--outDir",
      outputDirectory,
    ], { cwd: root, env, encoding: "utf8", timeout: 30_000 });
    assert.ifError(result.error);
    assert.notEqual(result.status, 0, "Vite must fail closed for a service-role JWT");
    assert.match(result.stdout + result.stderr, /Refusing to bundle a privileged or unexpected credential/);
  } finally {
    await rm(outputDirectory, { recursive: true, force: true });
  }
});

test("Cloudflare serves the Vite build through the Worker and real 404 page", async () => {
  const config = await readFile(join(root, "wrangler.jsonc"), "utf8");
  assert.match(config, /"directory"\s*:\s*"\.\/dist"/);
  assert.match(config, /"main"\s*:\s*"\.\/worker\.js"/);
  assert.match(config, /"binding"\s*:\s*"ASSETS"/);
  assert.match(config, /"not_found_handling"\s*:\s*"404-page"/);
  const worker = await readFile(join(root, "worker.js"), "utf8");
  assert.match(worker, /isApplicationRoute/);
  const notFound = await readFile(join(root, "public", "404.html"), "utf8");
  assert.match(notFound, /<meta name="robots" content="noindex, nofollow">/);
  assert.match(notFound, /Back to MONK/);
});

test("robots.txt allows public crawling and points to the canonical sitemap", async () => {
  const robots = await readFile(join(root, "public", "robots.txt"), "utf8");
  assert.match(robots, /User-agent:\s*\*/);
  assert.match(robots, /Allow:\s*\//);
  assert.match(robots, /Sitemap:\s*https:\/\/monk\.monster\/sitemap\.xml/);
  assert.doesNotMatch(robots, /Disallow:\s*\//);
});

test("every sitemap URL is a routable public page", async () => {
  const sitemap = await readFile(join(root, "public", "sitemap.xml"), "utf8");
  const urls = [...sitemap.matchAll(/<loc>(https:\/\/monk\.monster[^<]*)<\/loc>/g)].map(match => new URL(match[1]).pathname);
  for (const path of urls) assert.equal(isApplicationRoute(path), true, "sitemap route is not routed: " + path);
});

test("public route metadata provides distinct titles and descriptions", async () => {
  const source = await readFile(join(root, "src", "components", "PublicSite.tsx"), "utf8");
  assert.match(source, /PUBLIC_PAGE_METADATA/);
  const metadataBlock = source.slice(source.indexOf("const PUBLIC_PAGE_METADATA"), source.indexOf("function updatePublicPageMetadata"));
  const titles = [...metadataBlock.matchAll(/title:\s*"([^"]+)"/g)].map(match => match[1]);
  const descriptions = [...metadataBlock.matchAll(/description:\s*"([^"]+)"/g)].map(match => match[1]);
  assert.ok(titles.length >= 20, "expected route-specific page titles");
  assert.equal(new Set(titles).size, titles.length, "page titles must be unique");
  assert.equal(new Set(descriptions).size, descriptions.length, "page descriptions must be unique");
});

test("social sharing metadata points to a finished 1200 by 630 PNG card", async () => {
  const html = await readFile(join(root, "index.html"), "utf8");
  assert.match(html, /property="og:image" content="https:\/\/monk\.monster\/brand\/monk-share\.png"/);
  assert.match(html, /name="twitter:image" content="https:\/\/monk\.monster\/brand\/monk-share\.png"/);
  assert.match(html, /property="og:image:width" content="1200"/);
  assert.match(html, /property="og:image:height" content="630"/);
  assert.match(html, /name="twitter:card" content="summary_large_image"/);
  assert.match(html, /og:image:alt.*independent product in development/);
  const image = await readFile(join(root, "public", "brand", "monk-share.png"));
  assert.equal(image.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  assert.equal(image.readUInt32BE(16), 1200);
  assert.equal(image.readUInt32BE(20), 630);
});

test("every authored image element has an alt attribute", async () => {
  const files = (await walk(join(root, "src"))).filter(path => /\.(?:ts|tsx|js|jsx)$/.test(path));
  for (const file of files) {
    const source = await readFile(file, "utf8");
    for (const match of source.matchAll(/<img\b[^>]*>/g)) {
      assert.match(match[0], /\balt=/, `missing alt text in ${file}: ${match[0]}`);
    }
  }
});

test("thank-you page is private and excluded from the sitemap", async () => {
  const sitemap = await readFile(join(root, "public", "sitemap.xml"), "utf8");
  assert.doesNotMatch(sitemap, /thank-you/);
  const worker = await readFile(join(root, "worker.js"), "utf8");
  assert.ok(worker.includes('"/thank-you"'));
  assert.ok(worker.includes('"/thank-you", "/support/tickets"'));
});


test("directory stays out of the sitemap and receives noindex signals", async () => {
  const sitemap = await readFile(join(root, "public", "sitemap.xml"), "utf8");
  assert.doesNotMatch(sitemap, /https:\/\/monk\.monster\/directory/);
  const site = await readFile(join(root, "src", "components", "PublicSite.tsx"), "utf8");
  assert.match(site, /indexingPaused/);
  assert.match(site, /const privatePath = \["\/directory"/);
  const worker = await readFile(join(root, "worker.js"), "utf8");
  assert.match(worker, /const noindex = \[[^\]]*"\/directory"/);
  assert.match(worker, /X-Robots-Tag/);
  const vercel = JSON.parse(await readFile(join(root, "vercel.json"), "utf8"));
  assert.ok(vercel.headers.some(item => item.source === "/directory" && item.headers.some(header => header.key === "X-Robots-Tag" && header.value.includes("noindex"))));
});

test("portal text defaults to a high-contrast dark color on a light background", async () => {
  const css = await readFile(join(root, "src", "public-site.css"), "utf8");
  assert.match(css, /--mk-ink:#17151a/);
  assert.match(css, /\.portal-page\{background:#fffdfb;color:var\(--mk-ink\);color-scheme:light\}/);
  const foreground = "#17151a";
  const background = "#fffdfb";
  const luminance = color => {
    const values = color.match(/[a-f0-9]{2}/gi).map(value => parseInt(value, 16) / 255).map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
    return values[0] * 0.2126 + values[1] * 0.7152 + values[2] * 0.0722;
  };
  const ratio = (luminance(background) + 0.05) / (luminance(foreground) + 0.05);
  assert.ok(ratio >= 4.5, `portal default text contrast is ${ratio.toFixed(2)}:1`);
});

test("public links point to the verified canonical GitHub repository and newsletter behavior is explicit", async () => {
  const site = await readFile(join(root, "src", "components", "PublicSite.tsx"), "utf8");
  assert.match(site, /https:\/\/github\.com\/P4rnt\/MONK-/);
  assert.doesNotMatch(site, /github\.com\/mrprashant9339-crypto\/MONK-/);
  assert.match(site, /This does not subscribe you automatically/);
  assert.match(site, /opens your email app with a prefilled request/);
  assert.match(site, /mailto:admin@monk\.monster/);
});

test("server-side support intake enforces honeypot and rate limits", async () => {
  const source = await readFile(join(root, "supabase", "functions", "support-ticket-intake", "index.ts"), "utf8");
  assert.match(source, /clean\(body\.website,\s*200\)/);
  assert.match(source, /validEmail\(email\)/);
  assert.match(source, /p_limit:\s*5/);
  assert.match(source, /message\.length\s*<\s*10/);
  const supportPages = await readFile(join(root, "src", "components", "SupportTrustPages.tsx"), "utf8");
  assert.match(supportPages, /st-honeypot/);
  assert.match(supportPages, /website,captchaToken/);
});

test("GA4 is loaded only after analytics consent and a real measurement ID", async () => {
  const source = await readFile(join(root, "src", "components", "LegalPages.tsx"), "utf8");
  assert.match(source, /G-XXXXXXXXXX/);
  assert.match(source, /if \(!validMeasurementId \|\| !measurementId\) return/);
  assert.match(source, /if \(!analytics\)/);
  assert.match(source, /googletagmanager\.com\/gtag\/js/);
  const privacy = await readFile(join(root, "src", "components", "LegalPages.tsx"), "utf8");
  assert.match(privacy, /no valid Measurement ID is configured/);
  assert.match(privacy, /sessionStorage/);
  assert.match(privacy, /localStorage/);
});

test("thank-you conversions are emitted only for a real submission context and accepted analytics", async () => {
  const support = await readFile(join(root, "src", "components", "SupportTrustPages.tsx"), "utf8");
  const legal = await readFile(join(root, "src", "components", "LegalPages.tsx"), "utf8");
  assert.match(support, /monk:thank-you-conversion/);
  assert.match(support, /monk:thank-you-ready/);
  assert.match(legal, /preferences\.analytics/);
  assert.match(legal, /pending === "signup" \? "sign_up" : "generate_lead"/);
  assert.match(legal, /monk:cookie-preferences-changed/);
});

test("cookie preferences page uses the shared consent record version", async () => {
  const support = await readFile(join(root, "src", "components", "SupportTrustPages.tsx"), "utf8");
  assert.match(support, /version:2/);
  assert.match(support, /monk:cookie-preferences-changed/);
  assert.doesNotMatch(support, /No analytics provider is currently active/);
});

test("FAQ answers are grounded in current published product and policy details", async () => {
  const source = await readFile(join(root, "src", "components", "PublicSite.tsx"), "utf8");
  const faq = source.slice(source.indexOf('faq: { kicker:'), source.indexOf('\n  }[page]'));
  assert.match(faq, /official college portal/);
  assert.match(faq, /not a complete national census/);
  assert.match(faq, /indexing.*paused/i);
  assert.match(faq, /does not offer a paid subscription/);
  assert.match(faq, /email draft/);
  assert.equal((faq.match(/title:/g) || []).length, 9);
});

test("public homepage avoids fabricated customer reviews or endorsements", async () => {
  const source = await readFile(join(root, "src", "components", "PublicSite.tsx"), "utf8");
  const home = source.slice(source.indexOf("function HomePage()"), source.indexOf("function FeatureGrid"));
  assert.match(home, /No customer reviews are published/);
  assert.match(home, /fictional examples/);
  assert.doesNotMatch(home, /REVIEW PLACEHOLDER|verified buyer|five stars|★★★★★/i);
});

test("built public assets contain no insecure HTTP resource URLs", async () => {
  const dist = join(root, "dist");
  const files = await walk(dist);
  for (const file of files) {
    if (!/\.(?:html|css|js|mjs|json|svg)$/i.test(file)) continue;
    const source = await readFile(file, "utf8");
    assert.doesNotMatch(source, /(?:src|href)\s*=\s*["']http:\/\/|url\(\s*["']?http:\/\//i, `insecure HTTP resource in ${file}`);
  }
});

test("privacy policy describes current collection rather than hypothetical future services", async () => {
  const source = await readFile(join(root, "src", "components", "LegalPages.tsx"), "utf8");
  const privacy = source.slice(source.indexOf('"/privacy":'), source.indexOf('"/terms":'));
  assert.match(privacy, /support request details/);
  assert.match(privacy, /hashed network identifier/);
  assert.match(privacy, /no valid GA4 Measurement ID is configured/);
  assert.doesNotMatch(privacy, /When paid checkout is introduced|Newsletter email addresses will be processed|If analytics, newsletter or payment services are added/);
});

test("authentication callback exchanges PKCE codes once and preserves onboarding context", async () => {
  const auth = await readFile(join(root, "src", "components", "AuthExperience.tsx"), "utf8");
  const client = await readFile(join(root, "src", "lib", "supabase.ts"), "utf8");
  assert.match(client, /detectSessionInUrl:\s*false/);
  assert.match(auth, /exchangeAuthCodeOnce\(code\)/);
  assert.match(auth, /pendingAuthCodeExchange\?\.code === code/);
  assert.match(auth, /sessionStorage\.setItem\(OAUTH_CONTEXT_KEY/);
  assert.match(auth, /sessionStorage\.getItem\(OAUTH_CONTEXT_KEY/);
  assert.match(auth, /OAUTH_CONTEXT_TTL_MS/);
  assert.match(auth, /readOAuthConsentContext\(\)/);
  assert.match(auth, /error_description/);
  assert.match(auth, /url\.searchParams\.set\("flow", flow\)/);
  assert.match(auth, /url\.searchParams\.set\("invite", inviteToken\)/);
  assert.doesNotMatch(auth, /localStorage\.(?:getItem|setItem)\(["']monk:oauth-consent/);
  assert.match(auth, /institutionOptions\.map/);
  assert.match(auth, /monk_directory_institutions/);
  assert.match(auth, /Switch to MONK Campus/);
  assert.match(auth, /Switch to MONK Business/);
  assert.match(auth, /Enter your full name before continuing with Google/);
  assert.match(auth, /Your Google account was not linked to a completed MONK profile/);
  assert.match(auth, /update_my_profile/);
  assert.match(auth, /Retry security verification/);
  assert.match(auth, /isStrongPassword/);
  assert.match(auth, /PASSWORD_POLICY_MESSAGE/);
  assert.match(auth, /already registered\|already exists\|email\.\*registered/);
  const app = await readFile(join(root, "src", "App.tsx"), "utf8");
  assert.match(app, /canCreateBusinessWorkspace = organizationVertical === "business" && intendedRole === "owner"/);
  const migration = await readFile(join(root, "supabase", "migrations", "20261125041500_harden_organization_self_service_creation.sql"), "utf8");
  assert.match(migration, /email_confirmed_at is not null/);
  assert.match(migration, /Campus workspaces require institution verification/);
  assert.match(migration, /intended_role' is distinct from 'owner'/);
  const profileMigration = await readFile(join(root, "supabase", "migrations", "20261125042000_add_secure_own_profile_completion.sql"), "utf8");
  assert.match(profileMigration, /auth\.uid\(\)/);
  assert.match(profileMigration, /revoke all on function public\.update_my_profile/);
});

test("India directory CSV importer normalizes official AISHE university records without storing source files", async () => {
  const directory = await mkdtemp(join(tmpdir(), "monk-directory-"));
  try {
    const csv = join(directory, "aishe-sample.csv");
    await writeFile(csv, [
      "AISHE Code,Name of Institution,State,District,Year of Establishment,Location",
      'U-0003,"Acharya Nagarjuna University, Guntur",Andhra Pradesh,Guntur,1976,Rural',
      'BAD-1,"Unmapped State College",Unknown State,Unknown,2001,Urban'
    ].join("\n"));
    const run = spawnSync(process.execPath, [
      join(root, "scripts", "import-india-directory.mjs"),
      "--input", csv,
      "--source", "aishe_aikosh_universities",
      "--dry-run"
    ], { cwd: root, encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    const result = JSON.parse(run.stdout);
    assert.equal(result.accepted, 1);
    assert.equal(result.rejectedRows, 1);
    assert.equal(result.preview[0].aishe_code, "U-0003");
    assert.equal(result.preview[0].state_code, "AP");
    assert.equal(result.preview[0].canonical_name, "Acharya Nagarjuna University, Guntur");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("directory ingestion is service-role-only, bounded, idempotent and does not write generated search vectors", async () => {
  const migration = await readFile(join(root, "supabase", "migrations", "20261125050000_compact_directory_import_pipeline.sql"), "utf8");
  assert.match(migration, /jsonb_array_length\(p_records\) > 250/);
  assert.match(migration, /octet_length\(p_records::text\) > 1000000/);
  assert.match(migration, /terms_review_status = 'approved'/);
  assert.match(migration, /on conflict \(source_id, source_record_id, snapshot_hash\) do nothing/);
  assert.match(migration, /grant execute on function public\.ingest_monk_directory_batch\(text,jsonb\) to service_role/);
  assert.doesNotMatch(migration, /search_document\s*=/);
  assert.doesNotMatch(migration, /search_document,\s*primary_source_id/);
});

test("national directory uses live published rows and keeps unlicensed sources disabled", async () => {
  const directory = await readFile(join(root, "src", "components", "InstitutionDirectory.tsx"), "utf8");
  assert.match(directory, /\.eq\("published", true\)/);
  assert.match(directory, /Official directory records are being prepared/);
  assert.match(directory, /Course recognition and intake are checked separately/);
  const importer = await readFile(join(root, "supabase", "functions", "directory-import", "index.ts"), "utf8");
  assert.match(importer, /platform_role/);
  assert.match(importer, /action === "sync_aicte"/);
  assert.match(importer, /AICTE bulk import is disabled until its data-reuse terms are approved/);
  const policy = await readFile(join(root, "supabase", "migrations", "20261125050400_directory_source_reuse_and_status_policy.sql"), "utf8");
  assert.match(policy, /aishe_aikosh_universities/);
  assert.match(policy, /import_enabled = false/);
  assert.match(policy, /ogd_aishe_colleges_2012_2013/);
  assert.match(policy, /nmc_crmi_mbbs_2026_27/);
});

test("workspace dashboard routing is organization-scoped and database regression suites cover tenant boundaries", async () => {
  const app = await readFile(join(root, "src", "App.tsx"), "utf8");
  assert.match(app, /rpc\("current_organization_id"\)/);
  assert.match(app, /\.eq\("organization_id", orgId\)/);
  assert.match(app, /\.eq\("organization_id", orgId\)[\s\S]*?\.eq\("project_id", selected\)/);
  assert.match(app, /organizationVertical === "education"/);
  assert.match(app, /mustJoinExistingWorkspace = !canCreateBusinessWorkspace/);
  const tenantSql = await readFile(join(root, "supabase", "tests", "tenant-isolation.sql"), "utf8");
  assert.match(tenantSql, /cross-tenant project read/);
  assert.match(tenantSql, /cross-tenant project insert/);
  const inviteSql = await readFile(join(root, "supabase", "tests", "invitation-acceptance.sql"), "utf8");
  assert.match(inviteSql, /mismatched invitation email/);
  assert.match(inviteSql, /unverified email accepted invitation/);
  assert.match(inviteSql, /invitation token reuse/);
  const provisioningSql = await readFile(join(root, "supabase", "tests", "workspace-provisioning.sql"), "utf8");
  assert.match(provisioningSql, /Campus workspace self-provisioning was allowed/);
  assert.match(provisioningSql, /Student role self-created a Business workspace/);
  assert.match(provisioningSql, /Business owner workspace creation/);
});


test("application registers a guarded service worker and provides offline recovery", async () => {
  const entry = await readFile(join(root, "src", "main.tsx"), "utf8");
  const worker = await readFile(join(root, "public", "sw.js"), "utf8");
  const offline = await readFile(join(root, "public", "offline.html"), "utf8");
  assert.ok(entry.includes('navigator.serviceWorker.register("/sw.js")'));
  assert.ok(entry.includes("AppErrorBoundary"));
  assert.ok(entry.includes("NetworkNotice"));
  assert.ok(worker.includes('request.method !== "GET"'));
  assert.ok(worker.includes('request.mode === "navigate"'));
  assert.ok(worker.includes("caches.match(OFFLINE_URL)"));
  assert.ok(offline.includes("You're offline right now"));
});

test("guardian portal scopes relationship lookup to the authenticated guardian", async () => {
  const portal = await readFile(join(root, "src", "components", "EducationPortal.tsx"), "utf8");
  assert.ok(portal.includes("if(!g?.id)"));
  assert.ok(portal.includes('.eq("guardian_id",g.id)'));
});

test("Phase 6 Business Operations UI is wired to the authenticated Business workspace", async () => {
  const app = await readFile(join(root, "src", "App.tsx"), "utf8");
  const businessUi = await readFile(join(root, "src", "components", "BusinessOperationsLive.tsx"), "utf8");
  const salesUi = await readFile(join(root, "src", "components", "SalesWorkspace.tsx"), "utf8");
  const migration = await readFile(join(root, "supabase", "migrations", "20261123033736_phase_6_business_operations.sql"), "utf8");
  assert.ok(app.includes("BusinessOperationsLive"));
  assert.ok(app.includes("SalesWorkspace"));
  assert.ok(businessUi.includes("business_orders"));
  assert.ok(salesUi.includes("create_lead"));
  assert.ok(migration.toLowerCase().includes("row level security"));
});


test("education invitation Edge Function restricts CORS and bounds request bodies", async () => {
  const invitation = await readFile(join(root, "supabase", "functions", "send-education-invitation", "index.ts"), "utf8");
  assert.ok(invitation.includes("const allowedOrigins = new Set(["));
  assert.ok(invitation.includes("if (origin && !allowedOrigins.has(origin))"));
  assert.ok(invitation.includes("new TextEncoder().encode(rawBody).byteLength > 12000"));
  assert.ok(!invitation.includes('"Access-Control-Allow-Origin": "*"'));
});


test("Vercel deployment config rewrites SPA deep links to index.html", async () => {
  const config = JSON.parse(await readFile(join(root, "vercel.json"), "utf8"));
  assert.deepEqual(config.rewrites, [{ source: "/(.*)", destination: "/index.html" }]);
});


test("Vercel proxy preview Worker maps SPA routes to the Vercel app shell", async () => {
  const worker = await readFile(join(root, "workers", "monk-vercel-preview.js"), "utf8");
  assert.ok(worker.includes("const SPA_ROUTES = new Set(["));
  assert.ok(worker.includes("const upstreamPath = spaRoute ? \"/\" : incoming.pathname;"));
  const config = JSON.parse(await readFile(join(root, "wrangler.preview.jsonc"), "utf8"));
  assert.equal(config.name, "monk-vercel-preview");
  assert.equal(config.workers_dev, true);
  assert.equal("routes" in config, false);
});


test("production Worker has a change-friendly Vercel origin binding", async () => {
  const config = JSON.parse(await readFile(join(root, "wrangler.jsonc"), "utf8"));
  assert.equal(config.vars.MONK_VERCEL_ORIGIN, "https://origin.monk.monster");
  const worker = await readFile(join(root, "worker.js"), "utf8");
  assert.ok(worker.includes("x-monk-origin"));
  assert.ok(worker.includes("x-monk-origin-fallback"));
});


test("production proxy forwards Cloudflare Verified Proxy client IP and rejects Vercel challenge pages", async () => {
  const worker = await readFile(join(root, "worker.js"), "utf8");
  assert.ok(worker.includes('headers.set("CF-Connecting-IP", cfConnectingIp)'));
  assert.ok(worker.includes("isVercelSecurityCheckpoint"));
  assert.ok(worker.includes("x-monk-cf-ip-forwarded"));
});

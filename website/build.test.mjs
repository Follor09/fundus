import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { build, escapeHtml, loadProjects, renderPages } from "./build.mjs";

test("escapes html", () => {
  assert.equal(escapeHtml(`<a href="x">&'`), "&lt;a href=&quot;x&quot;&gt;&amp;&#39;");
});

test("ignores template folders and requires bilingual fields", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "fundus-site-"));
  const projects = path.join(root, "website", "projects");
  fs.mkdirSync(path.join(projects, "_template"), { recursive: true });
  fs.writeFileSync(path.join(projects, "_template", "project.json"), JSON.stringify({ slug: "hidden", name: "Hidden", en: {}, de: {} }));
  fs.mkdirSync(path.join(projects, "demo"));
  fs.writeFileSync(
    path.join(projects, "demo", "project.json"),
    JSON.stringify({
      slug: "demo",
      order: 1,
      name: "Demo",
      platforms: ["Linux"],
      en: { card: "Card", tagline: "Tag", paragraphs: ["Hello"], features: ["Fast"] },
      de: { card: "Karte", tagline: "Satz", paragraphs: ["Hallo"], features: ["Schnell"] },
    }),
  );
  const loaded = loadProjects(projects);
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].slug, "demo");
  const pages = renderPages(loaded, "license text");
  assert.match(pages["index.html"], /https:\/\/it-microevo\.de\//);
  assert.match(pages["demo/index.html"], /data-lang="de"/);
  assert.match(pages["demo/index.html"], /Hallo/);
  assert.doesNotMatch(pages["demo/index.html"], /it-microevo.de\/downloads/);
  const out = build({ root, outDir: path.join(root, "dist") });
  assert.ok(fs.existsSync(path.join(out.outDir, "demo", "index.html")));
  assert.ok(fs.existsSync(path.join(out.outDir, "assets", "site.css")));
});

test("downloads are pending without a github repo and linked when one is set", () => {
  const pending = renderPages(
    [
      {
        slug: "plain",
        name: "Plain",
        platforms: [],
        en: { card: "c", tagline: "t", paragraphs: ["p"], features: ["f"] },
        de: { card: "c", tagline: "t", paragraphs: ["p"], features: ["f"] },
        downloads: {
          github: { owner: "", repo: "" },
          items: [{ id: "linuxDeb", match: ".deb", en: "Linux", de: "Linux", detailEn: "deb", detailDe: "deb" }],
          overrides: {},
        },
      },
    ],
    "license",
  );
  const pendingHtml = pending["plain/index.html"];
  assert.match(pendingHtml, /Release pending/);
  assert.match(pendingHtml, /Release folgt/);
  assert.doesNotMatch(pendingHtml, /releases\/latest/);

  const projects = loadProjects(path.join(path.dirname(new URL(import.meta.url).pathname), "projects"));
  const pages = renderPages(projects, "license");
  const html = pages["fundus/index.html"];
  assert.match(html, /href="https:\/\/it-microevo.de\/fundus\/"/);
  assert.match(html, /data-asset="linuxAppImage"/);
  assert.match(html, /https:\/\/github.com\/Follor09\/fundus\/releases\/latest/);
  assert.match(html, /Latest release/);
  assert.match(html, /Aktuelles Release/);
  assert.match(html, /kein Screenshot/);
  assert.match(html, /Fragen/);
  assert.match(html, /Open Anyway/);
  assert.match(html, /Dennoch öffnen/);
  assert.match(html, /Trotzdem ausführen/);
  assert.match(html, /xattr -dr com\.apple\.quarantine \/Applications\/Fundus\.app/);
  assert.doesNotMatch(html, /Release pending/);
  assert.doesNotMatch(html, /\/var\/www/);
  assert.doesNotMatch(html, /open source/i);
});

test("legal pages, footer, and no remote assets", () => {
  const projects = loadProjects(path.join(path.dirname(new URL(import.meta.url).pathname), "projects"));
  const pages = renderPages(projects, "license text");
  const css = fs.readFileSync(new URL("./src/site.css", import.meta.url), "utf8");
  assert.doesNotMatch(css, /fonts\.googleapis|fonts\.gstatic|cdnjs|unpkg|jsdelivr/);
  for (const key of ["index.html", "fundus/index.html", "license/index.html", "datenschutz/index.html", "cookies/index.html"]) {
    const html = pages[key];
    assert.ok(html, key);
    assert.match(html, /href="\/datenschutz\/"/);
    assert.match(html, /href="\/cookies\/"/);
    assert.match(html, /href="\/license\/"/);
    assert.match(html, /href="https:\/\/github.com\/Follor09\/fundus"/);
    assert.match(html, /mailto:nhe@it-microevo.de/);
    assert.doesNotMatch(html, /Impressum/);
    assert.doesNotMatch(html, /fonts\.googleapis|cdnjs|unpkg|jsdelivr/);
  }
  const privacy = pages["datenschutz/index.html"];
  assert.match(privacy, /Niko Herrmann/);
  assert.match(privacy, /Cloudflare/);
  assert.match(privacy, /Data Privacy Framework/);
  assert.match(privacy, /localStorage/);
  assert.match(pages["cookies/index.html"], /itmicroevo\.lang/);
  assert.match(pages["cookies/index.html"], /sessionStorage/);
  assert.match(pages["index.html"], /Über IT-Microevo/);
  assert.match(pages["index.html"], /About IT-Microevo/);
  assert.match(privacy, /objects\.githubusercontent\.com/);
  assert.match(privacy, /Automatisch nach Updates suchen/);
});

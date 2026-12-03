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

test("fundus page points downloads at a release host", () => {
  const projects = loadProjects(path.join(path.dirname(new URL(import.meta.url).pathname), "projects"));
  const pages = renderPages(projects, "license");
  const html = pages["fundus/index.html"];
  assert.match(html, /href="https:\/\/it-microevo.de\/fundus\/"/);
  assert.match(html, /data-asset="linuxAppImage"/);
  assert.match(html, /Release pending|Release folgt/);
  assert.doesNotMatch(html, /\/var\/www/);
  assert.doesNotMatch(html, /open source/i);
});

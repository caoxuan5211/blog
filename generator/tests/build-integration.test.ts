import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const generatorRoot = path.resolve(import.meta.dirname, "..");
const distDir = path.join(generatorRoot, "dist");

const git = (repo: string, args: string[], date?: string) => {
  execFileSync("git", ["-C", repo, ...args], {
    env: date
      ? { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date }
      : process.env,
    stdio: "pipe"
  });
};

const createContentRepo = async (t: test.TestContext) => {
  const repo = await mkdtemp(path.join(os.tmpdir(), "mineguai-build-"));
  const blog = path.join(repo, "blog");
  await mkdir(blog, { recursive: true });
  t.after(() => rm(repo, { recursive: true, force: true }));
  git(repo, ["init", "-b", "main"]);
  git(repo, ["config", "user.name", "Test Author"]);
  git(repo, ["config", "user.email", "test@example.com"]);
  return { repo, blog };
};

const runBuild = (repo: string, blog: string) => {
  execFileSync(process.execPath, ["--import", "tsx", "scripts/build.ts"], {
    cwd: generatorRoot,
    env: { ...process.env, BLOG_REPO_ROOT: repo, BLOG_CONTENT_DIR: blog },
    stdio: "pipe"
  });
};

test("an empty blog still produces the site shell, RSS, and sitemap", async (t) => {
  const { repo, blog } = await createContentRepo(t);

  runBuild(repo, blog);

  assert.match(await readFile(path.join(distDir, "index.html"), "utf8"), /<title>soken<\/title>/);
  const home = await readFile(path.join(distDir, "index.html"), "utf8");
  assert.doesNotMatch(home, /brand__avatar|wanzi1/);
  assert.match(home, /<button class="tool-button tool-button--search"[^>]*aria-label="搜索"[^>]*aria-expanded="false"><svg/);
  assert.match(home, /<div class="inline-search-wrap"[^>]*aria-hidden="true"[^>]*>/);
  assert.match(home, /<input id="search"[^>]*disabled=""/);
  assert.doesNotMatch(home, /<nav class="site-nav"/);
  assert.match(home, /aria-label="搜索"[\s\S]*aria-label="标签"[\s\S]*aria-label="切换到深色"/);
  assert.match(home, /<a class="tool-button tool-button--tag" href="\/tags\/"[^>]*aria-label="标签"[^>]*><svg/);
  const emptyTags = await readFile(path.join(distDir, "tags", "index.html"), "utf8");
  assert.doesNotMatch(emptyTags, /暂无标签/);
  assert.doesNotMatch(emptyTags, /<h1>标签<\/h1>/);
  assert.match(await readFile(path.join(distDir, "rss.xml"), "utf8"), /<channel>/);
  assert.match(await readFile(path.join(distDir, "sitemap.xml"), "utf8"), /https:\/\/mineguai\.com\//);
  const favicon = await readFile(path.join(distDir, "favicon.svg"), "utf8");
  assert.match(favicon, /<circle cx="32" cy="32" r="28"/);
  assert.doesNotMatch(favicon, /linearGradient|<text|<defs/);
  await assert.rejects(() => readFile(path.join(distDir, "favicon.ico")));
  assert.equal(await readFile(path.join(distDir, "sitemap.xml"), "utf8").then((text) => /evidence|dossier|clues/.test(text)), false);
});

test("plain Unicode Markdown with optional front matter builds a routed article", async (t) => {
  const { repo, blog } = await createContentRepo(t);
  const file = path.join(blog, "中文文章.md");
  await writeFile(file, "---\ntags: [AI, ai, \"健康 学习\"]\n---\n# 中文标题\n\n正文内容。\n");
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-m", "add post"], "2026-10-12T12:00:00+08:00");
  await writeFile(file, "---\ntags: [AI, ai, \"健康 学习\"]\n---\n# 中文标题\n\n正文内容。\n\n补充内容。\n");
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-m", "update post"], "2026-10-20T18:30:00+08:00");
  await writeFile(path.join(blog, "second.md"), "---\ntags: [ai, LLM, AI]\n---\n# Second\n\nAnother post.\n");
  await writeFile(path.join(blog, "draft.md"), "---\ndraft: true\ntags: [Hidden]\n---\n# Draft\n\nNot published.\n");
  await writeFile(path.join(blog, "plain.md"), "# Plain\n\nHTML and Health appear only in the body.\n");
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-m", "add more posts"], "2026-10-22T09:00:00+08:00");

  runBuild(repo, blog);

  const article = await readFile(path.join(distDir, "blog", "中文文章", "index.html"), "utf8");
  assert.doesNotMatch(article, /wanzi1/);
  assert.match(article, /<h1>中文标题<\/h1>/);
  assert.doesNotMatch(article, /<h2>中文标题<\/h2>/);
  assert.match(article, /https:\/\/mineguai\.com\/blog\/%E4%B8%AD%E6%96%87%E6%96%87%E7%AB%A0\//);
  assert.doesNotMatch(article, /返回博客|发布于/);
  assert.match(article, /<time dateTime="2026-10-12T12:00:00\+08:00">2026\/10\/12<\/time>/);
  assert.match(article, /<time dateTime="2026-10-20T18:30:00\+08:00">修改于 (?:<!-- -->)?2026\/10\/20<\/time>/);
  assert.match(article, /href="\/tags\/ai\/"[^>]*>#(?:<!-- -->)?AI<\/a>/);
  assert.match(article, /href="\/tags\/%E5%81%A5%E5%BA%B7-%E5%AD%A6%E4%B9%A0\/"/);
  assert.match(
    await readFile(path.join(distDir, "index.html"), "utf8"),
    /<time dateTime="2026-10-12T12:00:00\+08:00">2026\/10\/12<\/time>/
  );
  const sitemap = await readFile(path.join(distDir, "sitemap.xml"), "utf8");
  assert.doesNotMatch(sitemap, /evidence|dossier|clues/);
  assert.match(sitemap, /https:\/\/mineguai\.com\/tags\//);
  assert.match(sitemap, /https:\/\/mineguai\.com\/tags\/ai\//);
  assert.match(sitemap, /https:\/\/mineguai\.com\/tags\/llm\//);
  assert.match(sitemap, /https:\/\/mineguai\.com\/tags\/%E5%81%A5%E5%BA%B7-%E5%AD%A6%E4%B9%A0\//);
  assert.doesNotMatch(sitemap, /hidden|html|health/i);
  assert.equal(await readFile(path.join(generatorRoot, "src", "generated", "site-data-full.ts"), "utf8").then((text) =>
    text.includes('"slug":"ai","name":"AI","count":2')
  ), true);
  assert.equal(await readFile(path.join(generatorRoot, "src", "generated", "site-data-full.ts"), "utf8").then((text) =>
    text.includes('"slug":"llm","name":"LLM","count":1')
  ), true);
  assert.equal(await readFile(path.join(generatorRoot, "src", "generated", "site-data-full.ts"), "utf8").then((text) =>
    /"name":"Hidden"|"name":"HTML"|"name":"Health"/.test(text)
  ), false);
  const tagIndex = await readFile(path.join(distDir, "tags", "index.html"), "utf8");
  assert.match(tagIndex, /href="\/tags\/ai\/"/);
  assert.match(tagIndex, /AI[\s\S]*2(?:<!-- -->)? 篇/);
  assert.match(tagIndex, /LLM[\s\S]*1(?:<!-- -->)? 篇/);
  const aiPage = await readFile(path.join(distDir, "tags", "ai", "index.html"), "utf8");
  assert.match(aiPage, /中文标题/);
  assert.match(aiPage, /Second/);
  assert.doesNotMatch(aiPage, />Plain</);
});

test("standard headings preserve their levels and tables are wrapped for horizontal scrolling", async (t) => {
  const { repo, blog } = await createContentRepo(t);
  await writeFile(
    path.join(blog, "metrics.md"),
    "# Metrics\n\n## Section\n\n### Subsection\n\n| Metric | Unit |\n| --- | --- |\n| MPJPE | mm |\n"
  );
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-m", "add metrics"], "2026-11-29T14:00:00+08:00");

  runBuild(repo, blog);

  const article = await readFile(path.join(distDir, "blog", "metrics", "index.html"), "utf8");
  assert.match(article, /<h1>Metrics<\/h1>/);
  assert.match(article, /<h2[^>]*>Section<\/h2>/);
  assert.match(article, /<h3[^>]*>Subsection<\/h3>/);
  assert.match(article, /<div class="table-wrap"><table>/);
});

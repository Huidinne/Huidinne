// Local preview at GitHub's README width: node profile/preview.mjs, then open the printed link.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";

const port = Number(process.env.PORT ?? 4173);
const root = new URL("../", import.meta.url);

async function page() {
  const readme = await readFile(new URL("README.md", root), "utf8");
  const column = (theme) => {
    const body = readme.replace(/<source[^>]*srcset="([^"]*)"[^>]*>\s*<img src="[^"]*"/g, (all, dark) =>
      theme === "dark" ? `<img src="${dark}"` : all.replace(/<source[^>]*>/, ""));
    return `<section class="${theme}"><article>${body}</article></section>`;
  };
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Xem trước hồ sơ GitHub</title>
<style>body{margin:0;display:flex;flex-wrap:wrap}section{flex:1 1 min(870px,100%);padding:32px 0}.light{background:#fff}.dark{background:#0d1117}
article{width:838px;max-width:calc(100% - 32px);margin:auto;font:16px/1.5 sans-serif}p{margin:0 0 16px}img{max-width:100%;vertical-align:middle}</style>
${column("light")}${column("dark")}`;
}

createServer(async (req, res) => {
  const { pathname } = new URL(req.url, "http://localhost");
  const card = pathname.match(/^\/profile\/cards\/([\w-]+\.svg)$/);
  try {
    const body = card ? await readFile(new URL(`profile/cards/${card[1]}`, root)) : await page();
    res.writeHead(200, { "content-type": card ? "image/svg+xml" : "text/html; charset=utf-8" }).end(body);
  } catch {
    res.writeHead(404).end();
  }
}).listen(port, "127.0.0.1", () => console.log(`http://localhost:${port}`));

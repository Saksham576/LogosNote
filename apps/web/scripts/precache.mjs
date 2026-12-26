// The worker installs after the first navigation, so runtime caching alone
// would leave the first offline reload without Next's JS and CSS.
import { readFile, readdir, writeFile } from "node:fs/promises";
import { sep } from "node:path";

const files = await readdir("out/_next/static", { recursive: true });
const assets = files.filter(path => /\.(js|css|woff2?)$/.test(path))
    .map(path => "/_next/static/" + path.split(sep).join("/")).sort();
if (!assets.some(path => path.endsWith(".js"))) throw new Error("Missing static export");
const buildId = (await readFile(".next/BUILD_ID", "utf8")).trim();
const source = await readFile("public/sw.js", "utf8");
const config = JSON.stringify({ buildId, assets });
await writeFile("out/sw.js", `self.__LOGOSNOTE_BUILD__ = ${config};\n${source}`);

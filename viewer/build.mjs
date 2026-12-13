import { build } from "esbuild";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { validateGrowthControlReceipt, validateLeanReceipt } from "./lean-verdicts.js";
import { sampleDivision } from "./live-division.js";
import { buildGrowthSeekData } from "./growth-seek-build.js";

const args = process.argv.slice(2);
let leanVerdictsPath = null;
let growthControlPath = null;
let growthTimelinePath = null;
const positional = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--lean-verdicts") {
    leanVerdictsPath = args[++i];
    if (!leanVerdictsPath || leanVerdictsPath.startsWith("--")) throw new Error("Missing path after --lean-verdicts");
  } else if (args[i] === "--uncoupled-growth-receipt") {
    growthControlPath = args[++i];
    if (!growthControlPath || growthControlPath.startsWith("--")) {
      throw new Error("Missing path after --uncoupled-growth-receipt");
    }
  } else if (args[i] === "--growth-timeline") {
    growthTimelinePath = args[++i];
    if (!growthTimelinePath || growthTimelinePath.startsWith("--")) throw new Error("Missing path after --growth-timeline");
  } else if (!args[i].startsWith("--link-")) {
    positional.push(args[i]);
  }
}
const migration = positional[0] === "--migration";
const division = positional[0] === "--division";
const sandbox = positional[0] === "--sandbox";
const [replayPath, outputPath, studyPath] = migration || division || sandbox ? positional.slice(1) : positional;
const u251 = replayPath === "--u251";
if (!replayPath || !outputPath) {
  throw new Error("Usage: node build.mjs <replay.json> <output.html> [hmt-study.html] [--lean-verdicts <receipt.json>] [--uncoupled-growth-receipt <receipt.json>] [--link-u251] [--link-migration], node build.mjs --u251 <output.html>, or node build.mjs --migration|--division|--sandbox <replay.json> <output.html>");
}
if (growthControlPath && !leanVerdictsPath) {
  throw new Error("--uncoupled-growth-receipt requires the coupled growth receipt via --lean-verdicts.");
}
if (growthTimelinePath && !sandbox) throw new Error("--growth-timeline is available for the live sandbox.");
if (leanVerdictsPath && (migration || division || sandbox || u251)) {
  throw new Error("Lean receipt attachment is available for fixed and growth replays.");
}

const source = fileURLToPath(new URL(".", import.meta.url));
const [replayBytes, leanVerdictsText] = await Promise.all([
  u251 ? Buffer.from("{}") : readFile(resolve(replayPath)),
  leanVerdictsPath ? readFile(resolve(leanVerdictsPath), "utf8") : null,
]);
const replay = replayBytes.toString("utf8");
const parsedReplay = JSON.parse(replay);
const liveDivision = division && parsedReplay.kind === "physicell-live-division";
if (sandbox && (parsedReplay.kind !== "physicell-live-division" || !parsedReplay.oscillator?.capacitancePf)) {
  throw new Error("Generate the current live-division input with --oscillator before building the sandbox.");
}
if (Object.hasOwn(parsedReplay, "leanVerdicts")) {
  throw new Error("Pass the receipt separately with --lean-verdicts so it can be checked against the original replay.");
}
const replaySha256 = createHash("sha256").update(replayBytes).digest("hex");
const leanReceipt = leanVerdictsPath
  ? validateLeanReceipt(parsedReplay, JSON.parse(leanVerdictsText), replaySha256)
  : null;
let growthControls;
if (growthControlPath) {
  const [controlText, decoderBytes] = await Promise.all([
    readFile(resolve(growthControlPath), "utf8"),
    readFile(new URL("growth-replay.js", import.meta.url)),
  ]);
  growthControls = validateGrowthControlReceipt(parsedReplay, JSON.parse(controlText), {
    replaySha256,
    decoderSha256: createHash("sha256").update(decoderBytes).digest("hex"),
    toleranceMv: leanReceipt.replay.tolerance_mV,
  });
}
const receipt = leanReceipt ? { ...leanReceipt, growthControls } : null;

const result = await build({
  absWorkingDir: source,
  entryPoints: [sandbox ? "sandbox-viewer.js" : liveDivision ? "live-division-viewer.js" : division ? "division-viewer.js" :
    migration ? "migration-viewer.js" : u251 ? "u251-viewer.js" : "viewer.js"],
  bundle: true,
  write: false,
  format: "iife",
  minify: true,
  legalComments: "inline",
  target: "es2022",
});

const [html, css, license, study] = await Promise.all([
  readFile(new URL(sandbox ? "sandbox.html" : division ? "division.html" : migration ? "migration.html" : u251 ? "u251.html" : "template.html", import.meta.url), "utf8"),
  readFile(new URL("style.css", import.meta.url), "utf8"),
  readFile(new URL("node_modules/three/LICENSE", import.meta.url), "utf8"),
  studyPath ? readFile(resolve(studyPath), "utf8") : "",
]);
const inline = (text) => text.replaceAll("</script", "<\\/script");
const sandboxTime = sandbox ? Math.min(80, parsedReplay.segments.at(-1).endMs) : 0;
const sandboxLayout = sandbox ? {
  division: parsedReplay.division,
  layoutMs: sandboxTime,
  cells: sampleDivision(parsedReplay, sandboxTime).cells,
  restMv: parsedReplay.restMv,
  drive: parsedReplay.drive,
  oscillator: parsedReplay.oscillator,
} : null;
let sandboxInput;
if (sandbox) {
  const layoutId = createHash("sha256").update(JSON.stringify(sandboxLayout)).digest("hex");
  const timeline = {
    division: parsedReplay.division,
    segments: parsedReplay.segments.map(({ startMs, endMs, cells }) => ({ startMs, endMs, cells })),
  };
  const motionId = createHash("sha256").update(JSON.stringify({ layoutId, timeline })).digest("hex");
  let growth;
  if (growthTimelinePath) {
    const data = JSON.parse(await readFile(resolve(growthTimelinePath), "utf8"));
    if (data.kind !== "physicell-migration-replay" || data.frames.length < 2) {
      throw new Error("The growth timeline must be a PhysiCell migration replay.");
    }
    const sourceId = [48, sandboxLayout.oscillator.sourceId].find((id) =>
      data.frames.every(({ cells }) => cells.some(([cellId]) => cellId === id)));
    if (sourceId === undefined) throw new Error("The growth timeline needs a source cell present in every frame.");
    const input = { ...data, sourceId };
    const id = createHash("sha256").update(JSON.stringify({ layoutId, growth: input, version: 1 })).digest("hex");
    const seekHash = createHash("sha256").update(id);
    const solverFiles = ["live-comparison.js", "live-network.js", "contact-graph.js",
      "growth-seek-build.js", "growth-motion.js", "migration-replay.js"];
    for (const bytes of await Promise.all(solverFiles.map((name) => readFile(new URL(name, import.meta.url))))) {
      seekHash.update(bytes);
    }
    const fingerprint = seekHash.digest("hex");
    const cachePath = resolve(dirname(outputPath), "physicell-growth-seek-cache.json");
    let cache;
    try {
      cache = JSON.parse(await readFile(cachePath, "utf8"));
    } catch (error) {
      if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
    }
    if (cache?.fingerprint !== fingerprint) {
      const parameters = { ...sandboxLayout.oscillator, sourceId,
        restMv: sandboxLayout.restMv, currentPa: sandboxLayout.drive.currentPa };
      const models = {};
      for (const model of ["oscillator", "passive"]) {
        console.log("Building growth checkpoints for the " + model + " model.");
        models[model] = buildGrowthSeekData(input, parameters, id, model);
      }
      cache = { fingerprint, models };
      await mkdir(dirname(cachePath), { recursive: true });
      await writeFile(cachePath, JSON.stringify(cache));
    }
    growth = { ...input, id, seek: cache.models };
  }
  sandboxInput = JSON.stringify({ ...sandboxLayout, layoutId, motionId, timeline, growth });
}
const output = html
  .replace("<!-- STYLE -->", () => "<style>" + css + "</style>")
  .replace("<!-- U251 LINK -->", () => args.includes("--link-u251") ? '<p><a href="u251.html">Explore the U251 glioma spheroid simulation</a></p>' : "")
  .replace("<!-- MIGRATION LINK -->", () => args.includes("--link-migration") ? '<p><a href="migration.html">Follow a cell through a growing tumor</a></p>' : "")
  .replace("<!-- SANDBOX LINK -->", () => args.includes("--link-sandbox") ? '<p><a href="OPEN-LIVE-CELL-SANDBOX.html">Open the live physiology comparison</a></p>' : "")
  .replace("<!-- DIVISION LINK -->", () => args.includes("--link-division") ? '<p><a href="OPEN-OSCILLATOR-COMPARISON.html">View the recorded division replay</a></p>' : "")
  .replace("<!-- STUDY LINK -->", () => study ? '<p><a href="#hmt-study">Compare with published HMT-3522 measurements</a></p>' : "")
  .replace("<!-- STUDY -->", () => study)
  .replace("<!-- LEAN RECEIPT -->", () => receipt
    ? '<script type="application/json" id="lean-verdicts">' + JSON.stringify(receipt).replaceAll("<", "\\u003c") + "</script>"
    : "")
  .replace("<!-- REPLAY -->", () => '<script type="application/json" id="replay">' + inline(sandboxInput ?? replay) + "</script>")
  .replace("<!-- VIEWER -->", () => "<script>" + inline(result.outputFiles[0].text) + "</script>")
  .replace("<!-- LICENSE -->", () => "<!--\n" + license.trim() + "\n-->");
await mkdir(dirname(resolve(outputPath)), { recursive: true });
await writeFile(resolve(outputPath), output);
console.log(resolve(outputPath));

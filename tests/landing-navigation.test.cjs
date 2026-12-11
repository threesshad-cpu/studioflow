const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

const sourcePath = path.join(__dirname, "../src/lib/story-navigation.ts");
const source = fs.readFileSync(sourcePath, "utf8");
const compiled = ts.transpileModule(source, {
  fileName: sourcePath,
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2020,
    esModuleInterop: true,
  },
}).outputText;

const sandbox = { exports: {}, module: { exports: {} } };
sandbox.module.exports = sandbox.exports;
vm.runInNewContext(compiled, sandbox, { filename: sourcePath });
const {
  calculateStoryProgress,
  getNearestStoryStageIndex,
  hashToStageId,
} = sandbox.module.exports;

const tests = [
  ["canonical scene hashes resolve", () => {
    assert.deepEqual(
      ["#enter", "#describe", "#clarify", "#generate", "#inspect"].map(hashToStageId),
      ["enter", "describe", "clarify", "generate", "inspect"]
    );
  }],
  ["legacy aliases remain supported", () => {
    assert.equal(hashToStageId("#home"), "enter");
    assert.equal(hashToStageId("#explore"), "describe");
    assert.equal(hashToStageId("#features"), "describe");
    assert.equal(hashToStageId("#workflow"), "clarify");
    assert.equal(hashToStageId("#workflows"), "clarify");
    assert.equal(hashToStageId("#gallery"), "inspect");
    assert.equal(hashToStageId("#showcase"), "inspect");
  }],
  ["hash parsing trims whitespace and ignores case", () => {
    assert.equal(hashToStageId("  #DeScRiBe  "), "describe");
  }],
  ["unknown and empty hashes do not select a scene", () => {
    assert.equal(hashToStageId(""), null);
    assert.equal(hashToStageId("#unknown"), null);
  }],
  ["camera progress clamps before and after the story", () => {
    const centers = [100, 300, 500, 700, 900];
    assert.equal(calculateStoryProgress(centers, 0), 0);
    assert.equal(calculateStoryProgress(centers, 100), 0);
    assert.equal(calculateStoryProgress(centers, 900), 1);
    assert.equal(calculateStoryProgress(centers, 1200), 1);
  }],
  ["camera progress interpolates continuously between scene centers", () => {
    const centers = [100, 300, 500, 700, 900];
    assert.equal(calculateStoryProgress(centers, 200), 0.125);
    assert.equal(calculateStoryProgress(centers, 400), 0.375);
    assert.equal(calculateStoryProgress(centers, 800), 0.875);
  }],
  ["camera progress handles fewer than two scene centers", () => {
    assert.equal(calculateStoryProgress([], 100), 0);
    assert.equal(calculateStoryProgress([100], 100), 0);
  }],
  ["nearest-scene selection finds the closest center and favors the earlier on ties", () => {
    const centers = [100, 300, 500, 700, 900];
    assert.equal(getNearestStoryStageIndex(centers, 290), 1);
    assert.equal(getNearestStoryStageIndex(centers, 400), 1);
    assert.equal(getNearestStoryStageIndex(centers, 820), 4);
    assert.equal(getNearestStoryStageIndex([], 100), -1);
  }],
  ["LandingPage renders exact 5-stage sections without overlapping 2D orb/artwork overlays", () => {
    const landingSource = fs.readFileSync(
      path.join(__dirname, "../src/components/landing/LandingPage.tsx"),
      "utf8"
    );
    for (const id of ["enter", "describe", "clarify", "generate", "inspect"]) {
      assert.match(landingSource, new RegExp(`id="${id}"`));
    }
    assert.doesNotMatch(landingSource, /stageVisualEnter/);
    assert.doesNotMatch(landingSource, /describeArtwork/);
    assert.doesNotMatch(landingSource, /stageVisualClarify/);
    assert.doesNotMatch(landingSource, /stageVisualGenerate/);
    assert.doesNotMatch(landingSource, /stageVisualInspect/);
  }],
  ["nexus3d.module.css locks landing root to fixed 100dvh non-scrolling viewport", () => {
    const cssSource = fs.readFileSync(
      path.join(__dirname, "../src/components/landing/nexus3d.module.css"),
      "utf8"
    );
    assert.match(cssSource, /height:\s*100dvh;/);
    assert.match(cssSource, /overflow:\s*hidden;/);
    assert.match(cssSource, /\.stageSectionActive\s*\{/);
  }],
];

for (const [name, run] of tests) {
  run();
  process.stdout.write(`✓ ${name}\n`);
}
process.stdout.write(`\n${tests.length}/${tests.length} landing navigation tests passed.\n`);

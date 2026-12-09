const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "..");
const cache = new Map();

function loadTsModule(relPath) {
  const fullPath = path.resolve(ROOT, relPath);
  if (cache.has(fullPath)) return cache.get(fullPath).exports;

  const source = fs.readFileSync(fullPath, "utf8");
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
      jsx: ts.JsxEmit.ReactJSX,
    },
    fileName: fullPath,
  }).outputText;

  const mod = { exports: {} };
  cache.set(fullPath, mod);

  const localRequire = (specifier) => {
    if (specifier.startsWith("@/")) {
      const targetRel = "src/" + specifier.slice(2);
      const candidates = [targetRel + ".ts", targetRel + ".tsx", path.join(targetRel, "index.ts")];
      for (const c of candidates) {
        if (fs.existsSync(path.resolve(ROOT, c))) return loadTsModule(c);
      }
    }
    if (specifier.startsWith(".")) {
      const baseDir = path.dirname(fullPath);
      const candidates = [
        path.resolve(baseDir, specifier + ".ts"),
        path.resolve(baseDir, specifier + ".tsx"),
        path.resolve(baseDir, specifier),
      ];
      for (const c of candidates) {
        if (fs.existsSync(c)) {
          return loadTsModule(path.relative(ROOT, c));
        }
      }
    }
    return require(specifier);
  };

  const fn = new Function("exports", "require", "module", "__filename", "__dirname", transpiled);
  fn(mod.exports, localRequire, mod, fullPath, path.dirname(fullPath));
  return mod.exports;
}

const { createFalProvider, FAL_AGENT_MODEL_LABEL } = loadTsModule("src/lib/providers/fal-provider.ts");
const { getProviderSelection } = loadTsModule("src/lib/agent-provider.ts");
const { createMockProvider } = loadTsModule("src/lib/providers/mock-provider.ts");
const {
  InMemoryRateLimiter,
  getRateLimiter,
  hashClientIdentifier,
} = loadTsModule("src/lib/rate-limit.ts");
const {
  parseHealthPayload,
  applySnapshotToMessages,
  resolveArtifactAssets,
  extractSessionAssets,
  serializeSessions,
  deserializeSessions,
  saveSessionsToStorage,
  SESSION_SCHEMA_VERSION,
} = loadTsModule("src/lib/studio-state.ts");

async function runTests() {
  const results = [];
  const test = async (id, name, fn) => {
    await fn();
    results.push({ id, name, status: "PASS" });
  };

  await test("1", "fal-provider streamTurn forwards prompt, signal, idempotencyKey, timeoutMs", async () => {
    const calls = [];
    const mockAgent = {
      async *stream(req, opts) {
        calls.push({ req, opts });
        yield {
          id: "resp_1",
          status: "completed",
          output_text: "Done",
          artifacts: [],
          pending_inputs: [],
          output: [],
          fal: { conversation_id: "conv_real_1", phase: "completed", sequence_number: 1 },
        };
      },
      responses: { answer: async () => ({}), async *stream() {} },
    };
    const provider = createFalProvider(async () => mockAgent);
    const ac = new AbortController();
    const out = [];
    for await (const s of provider.streamTurn({
      input: "sapphire glass bottle",
      idempotencyKey: "idem_12345678",
      timeoutMs: 45000,
      signal: ac.signal,
    })) {
      out.push(s);
    }
    assert.equal(calls.length, 1);
    assert.equal(calls[0].req.input, "sapphire glass bottle");
    assert.equal(calls[0].opts.signal, ac.signal);
    assert.equal(calls[0].opts.idempotencyKey, "idem_12345678");
    assert.equal(calls[0].opts.timeoutMs, 45000);
    assert.equal(out[0].model, FAL_AGENT_MODEL_LABEL);
    assert.equal(out[0].provider, "fal");
    assert.equal(out[0].is_mock, false);
  });

  await test("2", "conversation_id omitted on turn 1 and preserved on follow-up turn", async () => {
    const reqs = [];
    const mockAgent = {
      async *stream(req) {
        reqs.push(req);
        yield {
          id: `resp_${reqs.length}`,
          status: "completed",
          output_text: "ok",
          artifacts: [],
          pending_inputs: [],
          output: [],
          fal: { conversation_id: "conv_real_42" },
        };
      },
      responses: { answer: async () => ({}), async *stream() {} },
    };
    const provider = createFalProvider(async () => mockAgent);
    let convId;
    for await (const s of provider.streamTurn({ input: "first" })) convId = s.conversation_id;
    assert.equal("conversation" in reqs[0], false);
    assert.equal(convId, "conv_real_42");
    for await (const s of provider.streamTurn({ input: "second", conversation: convId })) {
      assert.equal(s.conversation_id, "conv_real_42");
    }
    assert.equal(reqs[1].conversation, "conv_real_42");
  });

  await test("3", "aspectRatio forwarded in fal.generation_settings_overrides", async () => {
    const reqs = [];
    const mockAgent = {
      async *stream(req) {
        reqs.push(req);
        yield { id: "r1", status: "completed", output_text: "", artifacts: [], pending_inputs: [], output: [] };
      },
      responses: { answer: async () => ({}), async *stream() {} },
    };
    const provider = createFalProvider(async () => mockAgent);
    for await (const _ of provider.streamTurn({ input: "p1", aspectRatio: "16:9" })) {}
    for await (const _ of provider.streamTurn({ input: "p2", aspectRatio: "auto" })) {}
    assert.equal(reqs[0].fal?.generation_settings_overrides?.preferences?.aspect_ratio, "16:9");
    assert.equal(reqs[1].fal, undefined);
  });

  await test("4", "pending_inputs forwarded for ClarificationCard", async () => {
    const mockAgent = {
      async *stream() {
        yield {
          id: "resp_clarify",
          status: "in_progress",
          output_text: "Which lighting mood?",
          artifacts: [],
          pending_inputs: [{ id: "req_1", kind: "clarification", prompt: "Lighting?", questions: [] }],
          output: [],
          fal: { conversation_id: "conv_c1" },
        };
      },
      responses: { answer: async () => ({}), async *stream() {} },
    };
    const provider = createFalProvider(async () => mockAgent);
    const out = [];
    for await (const s of provider.streamTurn({ input: "create scene" })) out.push(s);
    assert.equal(out[0].pending_inputs.length, 1);
    assert.equal(out[0].pending_inputs[0].id, "req_1");
  });

  await test("5", "answerInput calls responses.answer and resumes responses.stream", async () => {
    const log = [];
    const mockAgent = {
      async *stream() {},
      responses: {
        async answer(responseId, body, opts) {
          log.push(["answer", responseId, body, opts]);
          return {
            id: responseId,
            status: "in_progress",
            output_text: "Resuming...",
            artifacts: [],
            pending_inputs: [],
            output: [],
            fal: { conversation_id: "conv_c1" },
          };
        },
        async *stream(responseId, opts) {
          log.push(["stream", responseId, opts]);
          yield {
            id: responseId,
            status: "completed",
            output_text: "Generated!",
            artifacts: [{ id: "art_1", kind: "media", media_type: "image", files: [{ role: "primary", url: "https://example.com/a.jpg", mime_type: "image/jpeg" }] }],
            pending_inputs: [],
            output: [],
            fal: { conversation_id: "conv_c1" },
          };
        },
      },
    };
    const provider = createFalProvider(async () => mockAgent);
    const ac = new AbortController();
    const out = [];
    for await (const s of provider.answerInput({
      responseId: "resp_clarify",
      inputRequestId: "req_1",
      answer: { kind: "approval", decision: "approve" },
      conversation: "conv_c1",
      idempotencyKey: "idem_answer_1",
      timeoutMs: 30000,
      signal: ac.signal,
    })) {
      out.push(s);
    }
    assert.equal(log.length, 2);
    assert.equal(log[0][3].idempotencyKey, "idem_answer_1");
    assert.equal(log[1][2].timeoutMs, 30000);
    assert.equal(out[1].artifacts[0].is_mock, false);
  });

  await test("6", "fal.operation items mapped to operations[]", async () => {
    const mockAgent = {
      async *stream() {
        yield {
          id: "r_op",
          status: "in_progress",
          output_text: "",
          artifacts: [],
          pending_inputs: [],
          output: [
            {
              type: "fal.operation",
              id: "op_1",
              name: "flux-image",
              kind: "image",
              status: "in_progress",
              progress: { completed: 1, total: 2, message: "Rendering" },
            },
          ],
        };
      },
      responses: { answer: async () => ({}), async *stream() {} },
    };
    const provider = createFalProvider(async () => mockAgent);
    const out = [];
    for await (const s of provider.streamTurn({ input: "test" })) out.push(s);
    assert.equal(out[0].operations[0].name, "flux-image");
  });

  await test("7", "Artifacts carry provider='fal' and is_mock=false", async () => {
    const mockAgent = {
      async *stream() {
        yield {
          id: "r_art",
          status: "completed",
          output_text: "Ready",
          artifacts: [{ id: "a1", kind: "media", media_type: "image", files: [{ role: "primary", url: "https://fal.media/x.jpg", mime_type: "image/jpeg" }] }],
          pending_inputs: [],
          output: [],
        };
      },
      responses: { answer: async () => ({}), async *stream() {} },
    };
    const provider = createFalProvider(async () => mockAgent);
    const out = [];
    for await (const s of provider.streamTurn({ input: "bottle" })) out.push(s);
    assert.equal(out[0].artifacts[0].is_mock, false);
    assert.equal(out[0].artifacts[0].provider, "fal");
  });

  await test("8", "Errors propagate without falling back to mock", async () => {
    const mockAgent = {
      async *stream() {
        throw new Error("Upstream failed");
      },
      responses: { answer: async () => ({}), async *stream() {} },
    };
    const provider = createFalProvider(async () => mockAgent);
    await assert.rejects(async () => {
      for await (const _ of provider.streamTurn({ input: "test" })) {}
    }, /Upstream failed/);
  });

  await test("9", "AbortSignal cancellation propagates immediately", async () => {
    const mockAgent = {
      async *stream(_req, opts) {
        if (opts?.signal?.aborted) throw new DOMException("Aborted", "AbortError");
        yield { id: "r1", status: "completed", output_text: "", artifacts: [], pending_inputs: [], output: [] };
      },
      responses: { answer: async () => ({}), async *stream() {} },
    };
    const ac = new AbortController();
    ac.abort();
    const provider = createFalProvider(async () => mockAgent);
    await assert.rejects(async () => {
      for await (const _ of provider.streamTurn({ input: "test", signal: ac.signal })) {}
    }, /Aborted/);
  });

  await test("10", "InMemoryRateLimiter enforces concurrency, rate, cooldown, and idempotency", async () => {
    const limiter = new InMemoryRateLimiter(() => ({
      windowMs: 60_000,
      maxRequestsPerWindow: 2,
      maxConcurrency: 1,
      cooldownFailureThreshold: 2,
      cooldownSeconds: 30,
      idempotencyTtlSeconds: 60,
    }));
    const cid = hashClientIdentifier("203.0.113.10");
    assert.notEqual(cid, "203.0.113.10");

    const r1 = await limiter.acquire({ clientId: cid, idempotencyKey: "key_11111111", isProductionFal: false });
    assert.equal(r1.allowed, true);

    const dup = await limiter.acquire({ clientId: cid, idempotencyKey: "key_11111111", isProductionFal: false });
    assert.equal(dup.allowed, false);
    assert.equal(dup.reason, "duplicate_request");

    const conc = await limiter.acquire({ clientId: cid, idempotencyKey: "key_22222222", isProductionFal: false });
    assert.equal(conc.allowed, false);
    assert.equal(conc.reason, "concurrency_limited");

    await r1.release();
    const r2 = await limiter.acquire({ clientId: cid, idempotencyKey: "key_33333333", isProductionFal: false });
    assert.equal(r2.allowed, true);
    await r2.release();

    const rate = await limiter.acquire({ clientId: cid, idempotencyKey: "key_44444444", isProductionFal: false });
    assert.equal(rate.allowed, false);
    assert.equal(rate.reason, "rate_limited");

    await limiter.recordFailure(cid);
    await limiter.recordFailure(cid);
    const cd = await limiter.acquire({ clientId: cid, idempotencyKey: "key_55555555", isProductionFal: false });
    assert.equal(cd.allowed, false);
    assert.equal(cd.reason, "cooldown_active");
  });

  await test("11", "getRateLimiter fails closed (null) in production when Upstash env vars are missing", async () => {
    const prevEnv = process.env.NODE_ENV;
    const prevUrl = process.env.UPSTASH_REDIS_REST_URL;
    const prevTok = process.env.UPSTASH_REDIS_REST_TOKEN;
    try {
      process.env.NODE_ENV = "production";
      delete process.env.UPSTASH_REDIS_REST_URL;
      delete process.env.UPSTASH_REDIS_REST_TOKEN;
      assert.equal(getRateLimiter(), null);
    } finally {
      process.env.NODE_ENV = prevEnv;
      if (prevUrl !== undefined) process.env.UPSTASH_REDIS_REST_URL = prevUrl;
      if (prevTok !== undefined) process.env.UPSTASH_REDIS_REST_TOKEN = prevTok;
    }
  });

  await test("12", "CreativeThread and AssetDock resolve identical asset metadata", async () => {
    const raw = {
      id: "resp_j",
      status: "completed",
      output_text: "Image ready",
      artifacts: [{ id: "art_j", kind: "image", url: "https://fal.media/j.jpg", is_mock: false, provider: "fal" }],
      pending_inputs: [],
      operations: [],
      conversation_id: "conv_j",
      provider: "fal",
      is_mock: false,
      model: "fal-agent-sdk",
    };
    const { messages: msgs } = applySnapshotToMessages(
      [{ id: "asst_1", role: "assistant", text: "", pending: true }],
      "asst_1",
      raw
    );
    const threadAssets = resolveArtifactAssets(msgs[0], msgs[0].artifacts[0], 0);
    const dockAssets = extractSessionAssets(msgs);
    assert.equal(threadAssets.length, 1);
    assert.equal(dockAssets.length, 1);
    assert.equal(threadAssets[0].id, dockAssets[0].id);
    assert.equal(threadAssets[0].provider, "fal");
    assert.equal(dockAssets[0].isMock, false);
  });

  await test("13", "Versioned session persistence, legacy migration, corruption recovery, and quota trim", async () => {
    assert.equal(deserializeSessions("{broken json").length, 0);
    const legacy = JSON.stringify([
      { id: "s_old", title: "Legacy", updatedAt: 1000, messages: [{ id: "m1", role: "user", text: "hi", pending: true }] },
    ]);
    const migrated = deserializeSessions(legacy);
    assert.equal(migrated.length, 1);
    assert.equal(migrated[0].messages[0].pending, false);

    const serialized = serializeSessions(migrated);
    const parsedEnvelope = JSON.parse(serialized);
    assert.equal(parsedEnvelope.version, SESSION_SCHEMA_VERSION);
    assert.equal(deserializeSessions(serialized)[0].id, "s_old");

    let attempts = 0;
    const quotaMockStorage = {
      setItem(_k, val) {
        attempts++;
        if (attempts === 1 && JSON.parse(val).sessions.length > 5) {
          throw new Error("QuotaExceededError");
        }
      },
    };
    const many = Array.from({ length: 10 }, (_, i) => ({
      id: `s_${i}`,
      title: `Session ${i}`,
      updatedAt: i,
      messages: [],
    }));
    const res = saveSessionsToStorage(quotaMockStorage, "k", many);
    assert.equal(res.saved, true);
    assert.equal(res.trimmed, true);
  });

  await test("14", "parseHealthPayload and mock-provider clarification regression", async () => {
    assert.equal(parseHealthPayload({ configured: true, status: "configured", provider: "fal", isMock: false }).runtimeProvider, "fal");
    assert.equal(parseHealthPayload({ configured: true, status: "configured", provider: "mock", isMock: true }).runtimeProvider, "mock");
    assert.equal(parseHealthPayload(null).healthStatus, "error");

    const mock = createMockProvider();
    const turn1 = [];
    for await (const s of mock.streamTurn({ input: "please clarify" })) turn1.push(s);
    const last1 = turn1[turn1.length - 1];
    assert.equal(last1.is_mock, true);
    assert.equal(last1.pending_inputs.length, 1);

    const turn2 = [];
    for await (const s of mock.answerInput({
      responseId: last1.id,
      inputRequestId: last1.pending_inputs[0].id,
      answer: { kind: "answers", answers: [{ question_id: "q1", selected_option_ids: ["sapphire"], text: "Deep sapphire" }] },
      conversation: last1.conversation_id,
    })) {
      turn2.push(s);
    }
    assert.equal(turn2[turn2.length - 1].status, "completed");
  });

  await test("15", "getProviderSelection blocks mock in production", async () => {
    const prevEnv = process.env.NODE_ENV;
    const prevProv = process.env.STUDIOFLOW_PROVIDER;
    try {
      process.env.NODE_ENV = "production";
      process.env.STUDIOFLOW_PROVIDER = "mock";
      assert.throws(() => getProviderSelection(), /Mock provider cannot be enabled in production/);
    } finally {
      process.env.NODE_ENV = prevEnv;
      if (prevProv === undefined) delete process.env.STUDIOFLOW_PROVIDER;
      else process.env.STUDIOFLOW_PROVIDER = prevProv;
    }
  });

  await test("16", "next.config.ts defines security headers and poweredByHeader: false", async () => {
    const cfg = fs.readFileSync(path.join(ROOT, "next.config.ts"), "utf8");
    assert.match(cfg, /poweredByHeader:\s*false/);
    assert.match(cfg, /Content-Security-Policy/);
    assert.match(cfg, /X-Content-Type-Options/);
    assert.match(cfg, /X-Frame-Options/);
    assert.match(cfg, /Referrer-Policy/);
  });

  console.log(`PASSED ${results.length}/16 tests:`);
  for (const r of results) {
    console.log(`  [${r.status}] ${r.id}: ${r.name}`);
  }
}

runTests().catch((err) => {
  console.error("TEST SUITE FAILED:", err);
  process.exit(1);
});

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "..");
const cache = new Map();

// Safety guard: prevent real fal.ai client initialization and upstream network calls in tests.
process.env.STUDIOFLOW_DISABLE_LIVE_FAL = "1";
const originalFetch = globalThis.fetch;
if (typeof originalFetch === "function") {
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input?.url || String(input);
    if (/fal\.(ai|run)/i.test(url)) {
      throw new Error(`Blocked accidental upstream fal.ai network call in test: ${url}`);
    }
    return originalFetch(input, init);
  };
}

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
const { getProviderSelection, getAgentProvider, ProviderConfigError } = loadTsModule("src/lib/agent-provider.ts");
const { getFalAgent } = loadTsModule("src/lib/fal-agent.ts");
const { createMockProvider } = loadTsModule("src/lib/providers/mock-provider.ts");
const {
  InMemoryRateLimiter,
  getRateLimiter,
  hashClientIdentifier,
  resolveTrustedClientIp,
} = loadTsModule("src/lib/rate-limit.ts");
const {
  parseHealthPayload,
  applySnapshotToMessages,
  markStreamIncomplete,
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

    // Two messages with identical artifact.id must still yield distinct AssetDock keys
    const twoTurns = [
      { id: "msg_1", role: "assistant", text: "Turn 1", artifacts: [{ id: "mock_art_perfume", kind: "image", url: "/samples/cobalt-perfume.svg", is_mock: true }] },
      { id: "msg_2", role: "assistant", text: "Turn 2", artifacts: [{ id: "mock_art_perfume", kind: "image", url: "/samples/cobalt-perfume.svg", is_mock: true }] },
    ];
    const multiAssets = extractSessionAssets(twoTurns);
    assert.equal(multiAssets.length, 2);
    assert.notEqual(multiAssets[0].id, multiAssets[1].id);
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

  await test("15", "getProviderSelection defaults to mock, allows explicit fal mode, and getFalAgent requires server FAL_KEY", async () => {
    const prevEnv = process.env.NODE_ENV;
    const prevProv = process.env.STUDIOFLOW_PROVIDER;
    const prevKey = process.env.FAL_KEY;
    try {
      process.env.NODE_ENV = "production";
      delete process.env.STUDIOFLOW_PROVIDER;
      assert.equal(getProviderSelection().mode, "mock");
      assert.equal(getProviderSelection().mockAllowed, true);

      process.env.STUDIOFLOW_PROVIDER = "mock";
      assert.equal(getProviderSelection().mode, "mock");

      process.env.STUDIOFLOW_PROVIDER = "fal";
      assert.equal(getProviderSelection().mode, "fal");
      assert.equal(getProviderSelection().isProduction, true);
      assert.equal((await getAgentProvider()).mode, "fal");

      delete process.env.FAL_KEY;
      const prevDisable = process.env.STUDIOFLOW_DISABLE_LIVE_FAL;
      process.env.STUDIOFLOW_DISABLE_LIVE_FAL = "0";
      assert.throws(() => getFalAgent(), (err) => err instanceof ProviderConfigError && /FAL_KEY is missing/.test(err.message));

      process.env.STUDIOFLOW_DISABLE_LIVE_FAL = "1";
      process.env.FAL_KEY = "dummy-test-key";
      assert.throws(() => getFalAgent(), (err) => err instanceof ProviderConfigError && /disabled during automated tests/.test(err.message));
      process.env.STUDIOFLOW_DISABLE_LIVE_FAL = prevDisable;

      process.env.STUDIOFLOW_PROVIDER = "invalid-provider";
      assert.throws(() => getProviderSelection(), ProviderConfigError);
    } finally {
      process.env.NODE_ENV = prevEnv;
      if (prevProv === undefined) delete process.env.STUDIOFLOW_PROVIDER;
      else process.env.STUDIOFLOW_PROVIDER = prevProv;
      if (prevKey === undefined) delete process.env.FAL_KEY;
      else process.env.FAL_KEY = prevKey;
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

  await test("17", "Incomplete SSE stream termination marks message incomplete with errorText", async () => {
    const initial = [{ id: "asst_inc", role: "assistant", text: "Working...", status: "in_progress", pending: true }];
    const updated = markStreamIncomplete(initial, "asst_inc");
    assert.equal(updated[0].pending, false);
    assert.equal(updated[0].status, "incomplete");
    assert.match(updated[0].errorText, /Stream ended unexpectedly/);
  });

  await test("18", "Failed, incomplete, and cancelled Agent statuses clear pending and set errorText", async () => {
    for (const status of ["failed", "incomplete", "cancelled"]) {
      const { messages } = applySnapshotToMessages(
        [{ id: "asst_t", role: "assistant", text: "", pending: true }],
        "asst_t",
        { id: "r_term", status, output_text: "Stopped", artifacts: [], pending_inputs: [], operations: [] }
      );
      assert.equal(messages[0].pending, false);
      assert.equal(messages[0].status, status);
      assert.ok(messages[0].errorText && messages[0].errorText.includes(status));
    }
  });

  await test("19", "Truthful readiness labels and /api/health authenticationIntegrated: false", async () => {
    const ws = fs.readFileSync(path.join(ROOT, "src/components/CreativeWorkspace.tsx"), "utf8");
    assert.match(ws, /FAL key configured · Agent access unverified/);
    assert.match(ws, /Mock Active · No External API/);
    assert.doesNotMatch(ws, /fal Agent SDK ready/);
    assert.doesNotMatch(ws, /Mock active · key present/);

    const thread = fs.readFileSync(path.join(ROOT, "src/components/CreativeThread.tsx"), "utf8");
    assert.doesNotMatch(thread, /images and video/i);

    const { GET } = loadTsModule("src/app/api/health/route.ts");
    const res = await GET();
    const json = await res.json();
    assert.equal(json.readiness.authenticationIntegrated, false);
  });

  await test("20", "Image-first outputMode UI & POST /api/agent route SSE + video rejection", async () => {
    const composer = fs.readFileSync(path.join(ROOT, "src/components/FloatingComposer.tsx"), "utf8");
    assert.match(composer, /Image \(V1\)/);
    assert.match(composer, /Video · Soon/);

    const prevEnv = process.env.NODE_ENV;
    const prevProv = process.env.STUDIOFLOW_PROVIDER;
    try {
      process.env.NODE_ENV = "development";
      process.env.STUDIOFLOW_PROVIDER = "mock";
      const { POST } = loadTsModule("src/app/api/agent/route.ts");

      const badRes = await POST(
        new Request("http://localhost/api/agent", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ input: "animate this", outputMode: "video" }),
        })
      );
      assert.equal(badRes.status, 400);

      const okRes = await POST(
        new Request("http://localhost/api/agent", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ input: "a luxury sapphire perfume bottle", outputMode: "image" }),
        })
      );
      assert.equal(okRes.status, 200);
      assert.ok(okRes.headers.get("X-Request-Id"));
      const sseText = await okRes.text();
      assert.match(sseText, /event: snapshot/);
      assert.match(sseText, /event: done/);
    } finally {
      process.env.NODE_ENV = prevEnv;
      if (prevProv === undefined) delete process.env.STUDIOFLOW_PROVIDER;
      else process.env.STUDIOFLOW_PROVIDER = prevProv;
    }
  });

  await test("21", "resolveTrustedClientIp ignores unverified proxy/CDN headers and trusts only verified platform config", async () => {
    const makeHeaders = (map) => ({
      get(k) {
        return map[k.toLowerCase()] ?? null;
      },
    });
    // Without verified platform/proxy config, spoofed XFF, CF, and Vercel headers are ignored
    assert.equal(
      resolveTrustedClientIp(
        makeHeaders({
          "x-forwarded-for": "1.2.3.4",
          "cf-connecting-ip": "198.51.100.7",
          "x-vercel-forwarded-for": "198.51.100.8",
        }),
        { trustedProxyPlatform: "none", isProduction: true }
      ),
      "untrusted-proxy-client"
    );
    // Verified Vercel runtime reads documented x-vercel-forwarded-for
    assert.equal(
      resolveTrustedClientIp(
        makeHeaders({ "x-vercel-forwarded-for": "198.51.100.8", "x-forwarded-for": "1.2.3.4" }),
        { trustedProxyPlatform: "vercel", isProduction: true }
      ),
      "198.51.100.8"
    );
    // Verified Cloudflare proxy/origin reads cf-connecting-ip
    assert.equal(
      resolveTrustedClientIp(
        makeHeaders({ "cf-connecting-ip": "198.51.100.7", "x-forwarded-for": "1.2.3.4" }),
        { trustedProxyPlatform: "cloudflare", isProduction: true }
      ),
      "198.51.100.7"
    );
    // Reverse proxy opt-in reads rightmost XFF hop
    assert.equal(
      resolveTrustedClientIp(makeHeaders({ "x-forwarded-for": "1.2.3.4, 203.0.113.9" }), {
        trustedProxyPlatform: "none",
        trustProxyHeaders: true,
        isProduction: true,
      }),
      "203.0.113.9"
    );
    assert.equal(
      resolveTrustedClientIp(makeHeaders({}), { trustedProxyPlatform: "none", isProduction: false }),
      "local-dev"
    );
  });

  await test(22, "nexusData defines 5 story stages and honest gallery provenance", () => {
    const nexusData = loadTsModule(path.join(process.cwd(), "src/components/landing/nexusData.ts"));
    assert.deepEqual(
      nexusData.STORY_STAGES.map((s) => s.id),
      ["enter", "describe", "clarify", "generate", "inspect"]
    );
    assert.ok(nexusData.GALLERY_ARTWORKS.length >= 4);
    for (const art of nexusData.GALLERY_ARTWORKS) {
      assert.ok(art.src.startsWith("/"));
      assert.ok(art.provenance.length > 0);
      if (art.isMock) {
        assert.match(art.provenance, /MOCK/i);
      }
    }
  });

  await test(23, "markStreamIncomplete preserves message.prompt for retry recovery", () => {
    const messages = [
      { id: "u1", role: "user", text: "Create a sapphire glasshouse" },
      {
        id: "a1",
        role: "assistant",
        text: "Working...",
        pending: true,
        status: "in_progress",
        prompt: "Create a sapphire glasshouse",
      },
    ];
    const updated = markStreamIncomplete(messages, "a1", "Stream ended unexpectedly");
    assert.equal(updated[1].pending, false);
    assert.equal(updated[1].status, "incomplete");
    assert.equal(updated[1].errorText, "Stream ended unexpectedly");
    assert.equal(updated[1].prompt, "Create a sapphire glasshouse");
  });

  await test(24, "Mock provider completes 6-step simulated pipeline, follow-ups, and [simulate-error]", async () => {
    const mock = createMockProvider();
    const events = [];
    for await (const snap of mock.streamTurn({
      input: "Create a glasshouse floating above the clouds at sunset.",
      aspectRatio: "16:9",
      outputMode: "image",
    })) {
      events.push(snap);
    }
    const finalSnap = events[events.length - 1];
    assert.equal(finalSnap.status, "completed");
    assert.equal(finalSnap.is_mock, true);
    assert.equal(finalSnap.operations.length, 6);
    assert.equal(finalSnap.operations[0].name, "Understanding creative intent");
    assert.equal(finalSnap.operations[5].name, "Preparing asset inspection");
    assert.ok(finalSnap.artifacts.length === 1);

    const followUps = [];
    for await (const snap of mock.streamTurn({
      input: "Add mist over the aurora reflecting pool",
      conversation: finalSnap.conversation_id,
      outputMode: "image",
    })) {
      followUps.push(snap);
    }
    assert.equal(followUps[followUps.length - 1].status, "completed");
    assert.match(followUps[followUps.length - 1].output_text, /turn 2/i);

    const errEvents = [];
    for await (const snap of mock.streamTurn({ input: "test [simulate-error]" })) {
      errEvents.push(snap);
    }
    assert.equal(errEvents[errEvents.length - 1].status, "failed");
  });

  await test(25, "Studio UI clearly separates Demo Mode vs Live AI labels and health routes default to demo_mode", async () => {
    const headerSrc = fs.readFileSync(path.join(ROOT, "src/components/SpatialHeader.tsx"), "utf8");
    assert.match(headerSrc, /Demo Mode — Simulated Generation/);
    assert.match(headerSrc, /Live fal\.ai Mode/);

    const dockSrc = fs.readFileSync(path.join(ROOT, "src/components/AssetDock.tsx"), "utf8");
    assert.match(dockSrc, /DEMO · SIMULATED/);
    assert.match(dockSrc, /LIVE AI/);
    assert.match(dockSrc, /Image \(Live AI\)/);
    assert.match(dockSrc, /Video \(Live AI\)/);
    assert.match(dockSrc, /Not reported by provider/);
    assert.match(dockSrc, /Asset Details/);
    assert.match(dockSrc, /downloadMediaAsset/);

    const stageSrc = fs.readFileSync(path.join(ROOT, "src/components/FeaturedStage.tsx"), "utf8");
    assert.match(stageSrc, /LIVE AI ·/);
    assert.match(stageSrc, /Regenerate/);
    assert.match(stageSrc, /Variations/);

    const { GET: getAgentHealth } = loadTsModule("src/app/api/health/agent/route.ts");
    const agentHealthJson = await (await getAgentHealth()).json();
    assert.equal(agentHealthJson.status, "demo_mode");

    const { GET: getModelsHealth } = loadTsModule("src/app/api/health/models/route.ts");
    const modelsHealthJson = await (await getModelsHealth()).json();
    assert.equal(modelsHealthJson.catalog_status, "demo_mode");
  });

  await test(26, "Mocked Live fal provider parses stream/answer events, preserves errors without mock fallback, and guards secrets", async () => {
    const fakeAgent = {
      async *stream(req) {
        assert.equal(req.input, "A sapphire sculpture");
        yield {
          id: "resp_live_1",
          conversation_id: "conv_live_1",
          status: "in_progress",
          output_text: "Synthesizing...",
          operations: [{ name: "flux/schnell", status: "running" }],
        };
        yield {
          id: "resp_live_1",
          conversation_id: "conv_live_1",
          status: "completed",
          output_text: "Generated sapphire sculpture.",
          artifacts: [{ type: "image", data: { images: [{ url: "https://v3.fal.media/files/demo/sapphire.jpg", width: 1024, height: 768 }] } }],
          operations: [{ name: "flux/schnell", status: "completed" }],
        };
      },
      responses: {
        async answer(responseId, body) {
          assert.equal(responseId, "resp_live_1");
          assert.equal(body.input_request_id, "req_1");
          return {
            id: "resp_live_1",
            status: "in_progress",
            fal: { conversation_id: "conv_live_1" },
          };
        },
        async *stream(responseId) {
          assert.equal(responseId, "resp_live_1");
          yield {
            id: "resp_live_1",
            conversation_id: "conv_live_1",
            status: "completed",
            output_text: "Refined with golden hour.",
            artifacts: [{ type: "image", data: { images: [{ url: "https://v3.fal.media/files/demo/sapphire-2.jpg" }] } }],
          };
        },
      },
    };

    const falProvider = createFalProvider(() => fakeAgent);
    assert.equal(falProvider.mode, "fal");

    const streamSnaps = [];
    for await (const snap of falProvider.streamTurn({ input: "A sapphire sculpture" })) {
      streamSnaps.push(snap);
    }
    const done = streamSnaps[streamSnaps.length - 1];
    assert.equal(done.status, "completed");
    assert.equal(done.is_mock, false);
    assert.equal(done.provider, "fal");
    assert.equal(done.model, FAL_AGENT_MODEL_LABEL);
    assert.equal(done.artifacts.length, 1);

    const answerSnaps = [];
    for await (const snap of falProvider.answerInput({
      responseId: "resp_live_1",
      inputRequestId: "req_1",
      answer: { kind: "answers", answers: [{ question_id: "q1", selected_option_ids: ["golden"], text: "Golden Hour" }] },
    })) {
      answerSnaps.push(snap);
    }
    assert.equal(answerSnaps[answerSnaps.length - 1].status, "completed");
    assert.equal(answerSnaps[answerSnaps.length - 1].is_mock, false);

    // Failed live generation must never fabricate assets or silently fall back to Mock Mode
    const failingProvider = createFalProvider(() => ({
      async *stream() {
        yield {
          id: "resp_fail_1",
          status: "failed",
          error: { message: "Upstream model timeout" },
        };
      },
      responses: {
        async answer() {},
        async *stream() {},
      },
    }));
    const failSnaps = [];
    for await (const snap of failingProvider.streamTurn({ input: "Trigger fail" })) {
      failSnaps.push(snap);
    }
    assert.equal(failSnaps[failSnaps.length - 1].status, "failed");
    assert.equal(failSnaps[failSnaps.length - 1].is_mock, false);
    assert.equal(failSnaps[failSnaps.length - 1].provider, "fal");
    assert.deepEqual(failSnaps[failSnaps.length - 1].artifacts, []);

    // /api/health in explicit fal mode without FAL_KEY reports missing_key and makes zero upstream calls
    const prevProv = process.env.STUDIOFLOW_PROVIDER;
    const prevKey = process.env.FAL_KEY;
    try {
      process.env.STUDIOFLOW_PROVIDER = "fal";
      delete process.env.FAL_KEY;
      const { GET: getHealth } = loadTsModule("src/app/api/health/route.ts");
      const healthRes = await getHealth();
      const healthJson = await healthRes.json();
      assert.equal(healthJson.provider, "fal");
      assert.equal(healthJson.isMock, false);
      assert.equal(healthJson.status, "missing_key");
    } finally {
      if (prevProv === undefined) delete process.env.STUDIOFLOW_PROVIDER;
      else process.env.STUDIOFLOW_PROVIDER = prevProv;
      if (prevKey === undefined) delete process.env.FAL_KEY;
      else process.env.FAL_KEY = prevKey;
    }
  });

  console.log(`PASSED ${results.length}/26 tests:`);
  for (const r of results) {
    console.log(`  [${r.status}] ${r.id}: ${r.name}`);
  }
}

runTests().catch((err) => {
  console.error("TEST SUITE FAILED:", err);
  process.exit(1);
});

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
  InMemoryLoginRateLimiter,
  UpstashLoginRateLimiter,
  getRateLimiter,
  getLoginRateLimiter,
  hashClientIdentifier,
  resolveTrustedClientIp,
} = loadTsModule("src/lib/rate-limit.ts");
const {
  LIVE_SESSION_COOKIE_NAME,
  MIN_SESSION_SECRET_LEN,
  createLiveSessionToken,
  verifyLiveSessionToken,
  verifyAccessPassword,
} = loadTsModule("src/lib/live-auth.ts");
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

  await test(27, "Password auth tokens sign, verify, reject tampering/expiry, and use constant-time checks", async () => {
    const prevPwd = process.env.STUDIOFLOW_ACCESS_PASSWORD;
    const prevSec = process.env.STUDIOFLOW_SESSION_SECRET;
    try {
      process.env.STUDIOFLOW_ACCESS_PASSWORD = "dummy-test-password-123";
      process.env.STUDIOFLOW_SESSION_SECRET = "dummy-test-session-secret-0123456789abcdef";

      assert.equal(verifyAccessPassword("dummy-test-password-123"), true);
      assert.equal(verifyAccessPassword("wrong-password"), false);
      assert.equal(verifyAccessPassword(""), false);

      const now = 1_700_000_000_000;
      const issued = createLiveSessionToken(now);
      assert.equal(MIN_SESSION_SECRET_LEN, 32);
      assert.equal(issued.maxAgeSeconds, 3600);
      assert.ok(issued.token.includes("."));
      assert.ok(!issued.token.includes("dummy-test-password-123"));
      assert.ok(!issued.token.includes("dummy-test-session-secret"));

      // Secrets shorter than 32 chars must fail closed
      process.env.STUDIOFLOW_SESSION_SECRET = "too-short-31-chars-012345678901";
      assert.throws(() => createLiveSessionToken(now));
      assert.deepEqual(verifyLiveSessionToken(issued.token, now + 1_000), {
        valid: false,
        reason: "unconfigured",
      });
      process.env.STUDIOFLOW_SESSION_SECRET = "dummy-test-session-secret-0123456789abcdef";

      const validRes = verifyLiveSessionToken(issued.token, now + 60_000);
      assert.equal(validRes.valid, true);

      // Tampered signature must fail
      const [p, s] = issued.token.split(".");
      const tamperedSig = `${p}.${s.slice(0, -1)}${s.endsWith("A") ? "B" : "A"}`;
      assert.deepEqual(verifyLiveSessionToken(tamperedSig, now + 60_000), {
        valid: false,
        reason: "invalid",
      });

      // Expired token must fail
      assert.deepEqual(verifyLiveSessionToken(issued.token, issued.expiresAt + 1_000), {
        valid: false,
        reason: "expired",
      });

      // Missing session secret must fail closed
      delete process.env.STUDIOFLOW_SESSION_SECRET;
      assert.deepEqual(verifyLiveSessionToken(issued.token, now + 1_000), {
        valid: false,
        reason: "unconfigured",
      });
    } finally {
      if (prevPwd === undefined) delete process.env.STUDIOFLOW_ACCESS_PASSWORD;
      else process.env.STUDIOFLOW_ACCESS_PASSWORD = prevPwd;
      if (prevSec === undefined) delete process.env.STUDIOFLOW_SESSION_SECRET;
      else process.env.STUDIOFLOW_SESSION_SECRET = prevSec;
    }
  });

  await test(28, "Unlock/lock endpoints enforce password, Upstash brute-force limits, cookie flags, and redact secrets", async () => {
    const prevEnv = process.env.NODE_ENV;
    const prevProv = process.env.STUDIOFLOW_PROVIDER;
    const prevPwd = process.env.STUDIOFLOW_ACCESS_PASSWORD;
    const prevSec = process.env.STUDIOFLOW_SESSION_SECRET;
    const prevMax = process.env.STUDIOFLOW_LOGIN_MAX_ATTEMPTS;
    const prevLockFail = process.env.STUDIOFLOW_LOGIN_LOCKOUT_FAILURES;
    const prevUpstashUrl = process.env.UPSTASH_REDIS_REST_URL;
    const prevUpstashTok = process.env.UPSTASH_REDIS_REST_TOKEN;

    const capturedLogs = [];
    const origLog = console.log;
    console.log = (...args) => capturedLogs.push(args.join(" "));

    try {
      process.env.STUDIOFLOW_PROVIDER = "fal";
      process.env.STUDIOFLOW_ACCESS_PASSWORD = "dummy-access-password-999";
      process.env.STUDIOFLOW_SESSION_SECRET = "dummy-session-secret-0123456789abcdef";
      process.env.STUDIOFLOW_LOGIN_MAX_ATTEMPTS = "10";
      process.env.STUDIOFLOW_LOGIN_LOCKOUT_FAILURES = "3";
      delete process.env.UPSTASH_REDIS_REST_URL;
      delete process.env.UPSTASH_REDIS_REST_TOKEN;

      const { POST: unlockPost } = loadTsModule("src/app/api/auth/unlock/route.ts");
      const { POST: lockPost } = loadTsModule("src/app/api/auth/lock/route.ts");

      // 1. Production fails closed without Upstash Redis
      process.env.NODE_ENV = "production";
      assert.equal(getLoginRateLimiter(), null);
      const prodFailRes = await unlockPost(
        new Request("https://example.vercel.app/api/auth/unlock", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ password: "dummy-access-password-999" }),
        })
      );
      assert.equal(prodFailRes.status, 503);

      // 2. Development mode uses in-memory limiter: invalid password rejected 401 and brute-force triggers 429
      process.env.NODE_ENV = "development";
      const ipHeaders = { "content-type": "application/json", "x-forwarded-for": "10.0.0.55" };

      for (let i = 0; i < 3; i++) {
        const badRes = await unlockPost(
          new Request("https://localhost/api/auth/unlock", {
            method: "POST",
            headers: ipHeaders,
            body: JSON.stringify({ password: "wrong-password-attempt" }),
          })
        );
        assert.equal(badRes.status, 401);
        assert.equal(badRes.headers.get("set-cookie"), null);
      }

      const lockedOutRes = await unlockPost(
        new Request("https://localhost/api/auth/unlock", {
          method: "POST",
          headers: ipHeaders,
          body: JSON.stringify({ password: "dummy-access-password-999" }),
        })
      );
      assert.equal(lockedOutRes.status, 429);
      assert.ok(lockedOutRes.headers.get("retry-after"));

      // 3. Valid password succeeds in production when Upstash (mocked) allows it, setting HttpOnly Secure SameSite=Lax cookie
      process.env.NODE_ENV = "production";
      process.env.UPSTASH_REDIS_REST_URL = "https://mock-upstash.local/pipeline";
      process.env.UPSTASH_REDIS_REST_TOKEN = "dummy-upstash-token";

      const prevFetch = globalThis.fetch;
      globalThis.fetch = async (url, init) => {
        if (String(url).includes("mock-upstash.local")) {
          const args = JSON.parse(String(init.body));
          if (args[0] === "TTL") return new Response(JSON.stringify({ result: -2 }), { status: 200 });
          if (args[0] === "INCR") return new Response(JSON.stringify({ result: 1 }), { status: 200 });
          return new Response(JSON.stringify({ result: 1 }), { status: 200 });
        }
        return prevFetch(url, init);
      };

      try {
        const okRes = await unlockPost(
          new Request("https://example.vercel.app/api/auth/unlock", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ password: "dummy-access-password-999" }),
          })
        );
        assert.equal(okRes.status, 200);
        const okJson = await okRes.json();
        assert.equal(okJson.unlocked, true);
        assert.ok(typeof okJson.expiresAt === "number");
        const setCookie = okRes.headers.get("set-cookie") || "";
        assert.match(setCookie, new RegExp(`${LIVE_SESSION_COOKIE_NAME}=`));
        assert.match(setCookie, /HttpOnly/i);
        assert.match(setCookie, /SameSite=Lax/i);
        assert.match(setCookie, /Secure/i);
        assert.ok(!setCookie.includes("dummy-access-password-999"));
        assert.ok(!setCookie.includes("dummy-session-secret"));

        const lockRes = await lockPost(
          new Request("https://example.vercel.app/api/auth/lock", { method: "POST" })
        );
        assert.equal(lockRes.status, 200);
        assert.match(lockRes.headers.get("set-cookie") || "", /Max-Age=0/i);

        // Verify UpstashLoginRateLimiter enforces 429 on active lockout
        const upstashLoginLimiter = new UpstashLoginRateLimiter(
          "https://mock-upstash.local",
          "dummy-upstash-token"
        );
        globalThis.fetch = async () => new Response(JSON.stringify({ result: 120 }), { status: 200 });
        const blocked = await upstashLoginLimiter.checkAttempt("client_x");
        assert.equal(blocked.allowed, false);
        assert.equal(blocked.status, 429);

        // Verify InMemoryLoginRateLimiter resets on success and locks after consecutive failures
        const memLoginLimiter = new InMemoryLoginRateLimiter();
        for (let i = 0; i < 3; i++) {
          assert.equal((await memLoginLimiter.checkAttempt("mem_client")).allowed, true);
          await memLoginLimiter.recordFailure("mem_client");
        }
        assert.equal((await memLoginLimiter.checkAttempt("mem_client")).allowed, false);

        // Verify LiveAccessModal includes required controls and never embeds secrets
        const modalSrc = fs.readFileSync(path.join(ROOT, "src/components/LiveAccessModal.tsx"), "utf8");
        assert.match(modalSrc, /Unlock Live Mode/);
        assert.match(modalSrc, /Lock & Return to Demo Mode/);
        assert.match(modalSrc, /showPassword \? "Hide" : "Show"/);
        assert.doesNotMatch(modalSrc, /FAL_KEY/);
        assert.doesNotMatch(modalSrc, /STUDIOFLOW_ACCESS_PASSWORD/);
      } finally {
        globalThis.fetch = prevFetch;
      }

      // 4. Verify secrets never appeared in any structured logs
      const allLogs = capturedLogs.join("\n");
      assert.ok(!allLogs.includes("dummy-access-password-999"));
      assert.ok(!allLogs.includes("dummy-session-secret"));
      assert.ok(!allLogs.includes("wrong-password-attempt"));
    } finally {
      console.log = origLog;
      process.env.NODE_ENV = prevEnv;
      if (prevProv === undefined) delete process.env.STUDIOFLOW_PROVIDER;
      else process.env.STUDIOFLOW_PROVIDER = prevProv;
      if (prevPwd === undefined) delete process.env.STUDIOFLOW_ACCESS_PASSWORD;
      else process.env.STUDIOFLOW_ACCESS_PASSWORD = prevPwd;
      if (prevSec === undefined) delete process.env.STUDIOFLOW_SESSION_SECRET;
      else process.env.STUDIOFLOW_SESSION_SECRET = prevSec;
      if (prevMax === undefined) delete process.env.STUDIOFLOW_LOGIN_MAX_ATTEMPTS;
      else process.env.STUDIOFLOW_LOGIN_MAX_ATTEMPTS = prevMax;
      if (prevLockFail === undefined) delete process.env.STUDIOFLOW_LOGIN_LOCKOUT_FAILURES;
      else process.env.STUDIOFLOW_LOGIN_LOCKOUT_FAILURES = prevLockFail;
      if (prevUpstashUrl === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
      else process.env.UPSTASH_REDIS_REST_URL = prevUpstashUrl;
      if (prevUpstashTok === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN;
      else process.env.UPSTASH_REDIS_REST_TOKEN = prevUpstashTok;
    }
  });

  await test(29, "Server enforces Live Mode session on /api/agent & /api/health/agent while keeping public Mock Mode active", async () => {
    const prevEnv = process.env.NODE_ENV;
    const prevProv = process.env.STUDIOFLOW_PROVIDER;
    const prevPwd = process.env.STUDIOFLOW_ACCESS_PASSWORD;
    const prevSec = process.env.STUDIOFLOW_SESSION_SECRET;
    const prevKey = process.env.FAL_KEY;
    const prevUpstashUrl = process.env.UPSTASH_REDIS_REST_URL;
    const prevUpstashTok = process.env.UPSTASH_REDIS_REST_TOKEN;

    const falProviderPath = path.resolve(ROOT, "src/lib/providers/fal-provider.ts");
    const origFalProviderEntry = cache.get(falProviderPath);
    let mockedFalCalls = 0;

    try {
      process.env.STUDIOFLOW_PROVIDER = "fal";
      process.env.STUDIOFLOW_ACCESS_PASSWORD = "dummy-agent-password-777";
      process.env.STUDIOFLOW_SESSION_SECRET = "dummy-agent-session-secret-0123456789abcd";
      process.env.FAL_KEY = "dummy-fal-key-never-used-online";
      delete process.env.UPSTASH_REDIS_REST_URL;
      delete process.env.UPSTASH_REDIS_REST_TOKEN;

      // Replace fal-provider in module cache with a strict offline mock
      cache.set(falProviderPath, {
        exports: {
          FAL_AGENT_MODEL_LABEL: "fal-agent-sdk",
          createFalProvider: () => ({
            mode: "fal",
            async *streamTurn({ input }) {
              mockedFalCalls += 1;
              yield {
                id: "resp_mocked_fal_1",
                status: "completed",
                output_text: `Mocked fal reply for: ${input}`,
                artifacts: [
                  {
                    id: "art_mocked_fal_1",
                    is_mock: false,
                    provider: "fal",
                    files: [{ url: "https://v3.fal.media/files/mock/ok.jpg", mime_type: "image/jpeg" }],
                  },
                ],
                pending_inputs: [],
                operations: [{ id: "op1", name: "mocked-fal-model", kind: "generation", status: "completed" }],
                error: null,
                conversation_id: "conv_mocked_fal_1",
                phase: "finished",
                sequence_number: 1,
                provider: "fal",
                is_mock: false,
                model: "fal-agent-sdk",
                prompt: input,
              };
            },
            async *answerInput() {},
          }),
        },
      });

      const { POST: agentPost } = loadTsModule("src/app/api/agent/route.ts");
      const { GET: healthGet } = loadTsModule("src/app/api/health/route.ts");
      const { GET: agentHealthGet } = loadTsModule("src/app/api/health/agent/route.ts");
      const { GET: modelsHealthGet } = loadTsModule("src/app/api/health/models/route.ts");
      const { POST: lockPost } = loadTsModule("src/app/api/auth/lock/route.ts");

      // 1. Public visitor /api/health stays locked (runtimeProvider resolves to "mock")
      const publicHealthJson = await (
        await healthGet(new Request("https://example.vercel.app/api/health"))
      ).json();
      assert.equal(publicHealthJson.liveAccess.unlocked, false);
      assert.equal(parseHealthPayload(publicHealthJson).runtimeProvider, "mock");

      // 2. Public visitor can still run Mock Mode (requestedMode: "mock") without credentials
      process.env.NODE_ENV = "production";
      const publicMockRes = await agentPost(
        new Request("https://example.vercel.app/api/agent", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            input: "Cobalt perfume bottle",
            outputMode: "image",
            requestedMode: "mock",
          }),
        })
      );
      assert.equal(publicMockRes.status, 200);
      const publicMockText = await publicMockRes.text();
      assert.match(publicMockText, /"is_mock":true/);
      assert.equal(mockedFalCalls, 0);

      // 3. Unauthenticated direct Live request (omitting requestedMode or requesting "fal") rejected 401
      for (const bodyObj of [
        { input: "Live attempt without mode", outputMode: "image" },
        { input: "Live attempt explicit", outputMode: "image", requestedMode: "fal" },
      ]) {
        const unauthRes = await agentPost(
          new Request("https://example.vercel.app/api/agent", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(bodyObj),
          })
        );
        assert.equal(unauthRes.status, 401);
      }
      assert.equal(mockedFalCalls, 0);

      // 4. Unauthenticated /api/health/agent & /api/health/models are rejected 401 (never call fal.ai)
      const unauthHealthAgent = await agentHealthGet(
        new Request("https://example.vercel.app/api/health/agent")
      );
      assert.equal(unauthHealthAgent.status, 401);

      const unauthModelsHealth = await modelsHealthGet(
        new Request("https://example.vercel.app/api/health/models")
      );
      assert.equal(unauthModelsHealth.status, 401);

      // 5. Tampered and expired cookies rejected 401
      const { token } = createLiveSessionToken();
      const tamperedCookie = `${LIVE_SESSION_COOKIE_NAME}=${encodeURIComponent(token + "x")}`;
      const tamperedRes = await agentPost(
        new Request("https://example.vercel.app/api/agent", {
          method: "POST",
          headers: { "content-type": "application/json", cookie: tamperedCookie },
          body: JSON.stringify({ input: "Tampered cookie", outputMode: "image", requestedMode: "fal" }),
        })
      );
      assert.equal(tamperedRes.status, 401);

      const expired = createLiveSessionToken(Date.now() - 40_000_000);
      const expiredRes = await agentPost(
        new Request("https://example.vercel.app/api/agent", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            cookie: `${LIVE_SESSION_COOKIE_NAME}=${encodeURIComponent(expired.token)}`,
          },
          body: JSON.stringify({ input: "Expired cookie", outputMode: "image", requestedMode: "fal" }),
        })
      );
      assert.equal(expiredRes.status, 401);
      assert.equal(mockedFalCalls, 0);

      // 6. Authenticated Live request in production STILL requires Upstash rate limiter (fails closed 503)
      const validCookie = `${LIVE_SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`;
      const noUpstashRes = await agentPost(
        new Request("https://example.vercel.app/api/agent", {
          method: "POST",
          headers: { "content-type": "application/json", cookie: validCookie },
          body: JSON.stringify({ input: "Valid cookie without upstash", outputMode: "image", requestedMode: "fal" }),
        })
      );
      assert.equal(noUpstashRes.status, 503);
      assert.equal(mockedFalCalls, 0);

      // 7. Authenticated Live request with mocked Upstash rate limiter & revocation store reaches mocked falProvider (zero fal.ai network)
      process.env.UPSTASH_REDIS_REST_URL = "https://mock-upstash.local/pipeline";
      process.env.UPSTASH_REDIS_REST_TOKEN = "dummy-upstash-token";
      const prevFetch = globalThis.fetch;
      const revokedStore = new Set();
      let rateLimitExceedMode = false;

      globalThis.fetch = async (url, init) => {
        if (String(url).includes("mock-upstash.local")) {
          const args = JSON.parse(String(init.body));
          if (args[0] === "SET") {
            if (String(args[1]).startsWith("sf:auth:revoked:")) {
              revokedStore.add(String(args[1]));
            }
            return new Response(JSON.stringify({ result: "OK" }), { status: 200 });
          }
          if (args[0] === "GET") {
            const key = String(args[1]);
            return new Response(JSON.stringify({ result: revokedStore.has(key) ? "1" : null }), { status: 200 });
          }
          if (args[0] === "TTL") return new Response(JSON.stringify({ result: -2 }), { status: 200 });
          if (args[0] === "INCR") {
            if (rateLimitExceedMode && String(args[1]).startsWith("sf:rl:")) {
              return new Response(JSON.stringify({ result: 999 }), { status: 200 });
            }
            return new Response(JSON.stringify({ result: 1 }), { status: 200 });
          }
          return new Response(JSON.stringify({ result: 1 }), { status: 200 });
        }
        return prevFetch(url, init);
      };

      try {
        const authedHealthJson = await (
          await healthGet(
            new Request("https://example.vercel.app/api/health", {
              headers: { cookie: validCookie },
            })
          )
        ).json();
        assert.equal(authedHealthJson.liveAccess.unlocked, true);
        assert.equal(parseHealthPayload(authedHealthJson).runtimeProvider, "fal");

        const authedRes = await agentPost(
          new Request("https://example.vercel.app/api/agent", {
            method: "POST",
            headers: { "content-type": "application/json", cookie: validCookie },
            body: JSON.stringify({
              input: "Sapphire monolith",
              outputMode: "image",
              requestedMode: "fal",
              idempotencyKey: "auth-live-test-key-1",
            }),
          })
        );
        assert.equal(authedRes.status, 200);
        const sse = await authedRes.text();
        assert.match(sse, /"is_mock":false/);
        assert.match(sse, /"provider":"fal"/);
        assert.equal(mockedFalCalls, 1);

        // Verify generation rate limiter remains active (mock Upstash returning count > limit -> 429)
        rateLimitExceedMode = true;
        const limitedRes = await agentPost(
          new Request("https://example.vercel.app/api/agent", {
            method: "POST",
            headers: { "content-type": "application/json", cookie: validCookie },
            body: JSON.stringify({
              input: "Sapphire monolith 2",
              outputMode: "image",
              requestedMode: "fal",
              idempotencyKey: "auth-live-test-key-2",
            }),
          })
        );
        assert.equal(limitedRes.status, 429);
        assert.equal(mockedFalCalls, 1);
        rateLimitExceedMode = false;

        // Verify server-side session revocation: locking invalidates replay of the previously valid cookie
        const lockRes = await lockPost(
          new Request("https://example.vercel.app/api/auth/lock", {
            method: "POST",
            headers: { cookie: validCookie },
          })
        );
        assert.equal(lockRes.status, 200);
        assert.equal(revokedStore.size, 1);

        const replayAgentRes = await agentPost(
          new Request("https://example.vercel.app/api/agent", {
            method: "POST",
            headers: { "content-type": "application/json", cookie: validCookie },
            body: JSON.stringify({
              input: "Replay revoked cookie",
              outputMode: "image",
              requestedMode: "fal",
              idempotencyKey: "auth-live-test-key-3",
            }),
          })
        );
        assert.equal(replayAgentRes.status, 401);
        assert.equal(mockedFalCalls, 1);

        const replayModelsRes = await modelsHealthGet(
          new Request("https://example.vercel.app/api/health/models", {
            headers: { cookie: validCookie },
          })
        );
        assert.equal(replayModelsRes.status, 401);

        const replayHealthJson = await (
          await healthGet(
            new Request("https://example.vercel.app/api/health", {
              headers: { cookie: validCookie },
            })
          )
        ).json();
        assert.equal(replayHealthJson.liveAccess.unlocked, false);
      } finally {
        globalThis.fetch = prevFetch;
      }

      // 8. Server in Mock Mode rejects requestedMode: "fal" with 403
      process.env.STUDIOFLOW_PROVIDER = "mock";
      const mockServerReject = await agentPost(
        new Request("https://example.vercel.app/api/agent", {
          method: "POST",
          headers: { "content-type": "application/json", cookie: validCookie },
          body: JSON.stringify({
            input: "Attempt live on mock server",
            outputMode: "image",
            requestedMode: "fal",
          }),
        })
      );
      assert.equal(mockServerReject.status, 403);
    } finally {
      if (origFalProviderEntry) cache.set(falProviderPath, origFalProviderEntry);
      else cache.delete(falProviderPath);
      process.env.NODE_ENV = prevEnv;
      if (prevProv === undefined) delete process.env.STUDIOFLOW_PROVIDER;
      else process.env.STUDIOFLOW_PROVIDER = prevProv;
      if (prevPwd === undefined) delete process.env.STUDIOFLOW_ACCESS_PASSWORD;
      else process.env.STUDIOFLOW_ACCESS_PASSWORD = prevPwd;
      if (prevSec === undefined) delete process.env.STUDIOFLOW_SESSION_SECRET;
      else process.env.STUDIOFLOW_SESSION_SECRET = prevSec;
      if (prevKey === undefined) delete process.env.FAL_KEY;
      else process.env.FAL_KEY = prevKey;
      if (prevUpstashUrl === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
      else process.env.UPSTASH_REDIS_REST_URL = prevUpstashUrl;
      if (prevUpstashTok === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN;
      else process.env.UPSTASH_REDIS_REST_TOKEN = prevUpstashTok;
    }
  });

  console.log(`PASSED ${results.length}/29 tests:`);
  for (const r of results) {
    console.log(`  [${r.status}] ${r.id}: ${r.name}`);
  }
}

runTests().catch((err) => {
  console.error("TEST SUITE FAILED:", err);
  process.exit(1);
});

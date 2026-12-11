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
  RECOVERY_MAX_ATTEMPTS,
  RECOVERY_POLL_INTERVAL_MS,
  FINAL_RECOVERY_FAILURE_MESSAGE,
  getProgressiveRecoveryDelayMs,
  pollRecoveredResponse,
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

      // Tampered signature must fail (mutate index 0 so all bits are digest bits, never trailing base64url padding bits)
      const [p, s] = issued.token.split(".");
      const tamperedSig = `${p}.${s[0] === "A" ? "B" : "A"}${s.slice(1)}`;
      assert.deepEqual(verifyLiveSessionToken(tamperedSig, now + 60_000), {
        valid: false,
        reason: "invalid",
      });

      // Trailing base64url padding-bit flip on a signature ending in "A" must also be rejected
      const sigEndsWithACase = Buffer.from(
        JSON.stringify({ v: 1, sub: "live-access", iat: 1_700_000_000, exp: 1_700_003_600, jti: "6997b4827fd03f6f3e95672f16656e6e" }),
        "utf8"
      ).toString("base64url");
      const paddingHmac = require("node:crypto")
        .createHmac("sha256", process.env.STUDIOFLOW_SESSION_SECRET)
        .update(sigEndsWithACase, "utf8")
        .digest()
        .toString("base64url");
      assert.equal(paddingHmac.endsWith("A"), true);
      assert.deepEqual(
        verifyLiveSessionToken(`${sigEndsWithACase}.${paddingHmac.slice(0, -1)}B`, now + 60_000),
        {
          valid: false,
          reason: "invalid",
        }
      );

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

  await test("30", "Slow SSE stream emits keepalive heartbeats, cleans up timers, and handles client disconnect", async () => {
    const nodePath = require("node:path");
    const upstashUrl = "https://mock-upstash-sse.example.test";
    const falProviderFile = nodePath.resolve(process.cwd(), "src/lib/providers/fal-provider.ts");
    const mockProviderFile = nodePath.resolve(process.cwd(), "src/lib/providers/mock-provider.ts");
    const agentProviderFile = nodePath.resolve(process.cwd(), "src/lib/agent-provider.ts");
    const guardFile = nodePath.resolve(process.cwd(), "src/lib/agent-request-guard.ts");
    const rateLimitFile = nodePath.resolve(process.cwd(), "src/lib/rate-limit.ts");
    const liveAuthFile = nodePath.resolve(process.cwd(), "src/lib/live-auth.ts");
    const agentRouteFile = nodePath.resolve(process.cwd(), "src/app/api/agent/route.ts");
    const authRouteFile = nodePath.resolve(process.cwd(), "src/app/api/auth/unlock/route.ts");

    const trackedPaths = [
      falProviderFile,
      mockProviderFile,
      agentProviderFile,
      guardFile,
      rateLimitFile,
      liveAuthFile,
      agentRouteFile,
      authRouteFile,
    ];
    const savedCache = new Map(trackedPaths.map((p) => [p, cache.get(p)]));

    const prevFetch = globalThis.fetch;
    const prevEnv = {
      NODE_ENV: process.env.NODE_ENV,
      STUDIOFLOW_PROVIDER: process.env.STUDIOFLOW_PROVIDER,
      STUDIOFLOW_DISABLE_LIVE_FAL: process.env.STUDIOFLOW_DISABLE_LIVE_FAL,
      STUDIOFLOW_ACCESS_PASSWORD: process.env.STUDIOFLOW_ACCESS_PASSWORD,
      STUDIOFLOW_SESSION_SECRET: process.env.STUDIOFLOW_SESSION_SECRET,
      FAL_KEY: process.env.FAL_KEY,
      UPSTASH_REDIS_REST_URL: process.env.UPSTASH_REDIS_REST_URL,
      UPSTASH_REDIS_REST_TOKEN: process.env.UPSTASH_REDIS_REST_TOKEN,
      STUDIOFLOW_HEARTBEAT_INTERVAL_MS: process.env.STUDIOFLOW_HEARTBEAT_INTERVAL_MS,
      STUDIOFLOW_REQUEST_TIMEOUT_MS: process.env.STUDIOFLOW_REQUEST_TIMEOUT_MS,
    };

    const redisStore = new Map();
    const execRedis = (cmd) => {
      if (!Array.isArray(cmd) || cmd.length === 0) return null;
      const op = String(cmd[0]).toUpperCase();
      if (op === "GET") {
        const k = String(cmd[1] ?? "");
        return redisStore.has(k) ? redisStore.get(k) : null;
      }
      if (op === "SET") {
        const k = String(cmd[1] ?? "");
        const v = String(cmd[2] ?? "");
        const upperArgs = cmd.slice(3).map((x) => String(x).toUpperCase());
        if (upperArgs.includes("NX") && redisStore.has(k)) return null;
        redisStore.set(k, v);
        return "OK";
      }
      if (op === "SETEX") {
        redisStore.set(String(cmd[1] ?? ""), String(cmd[3] ?? ""));
        return "OK";
      }
      if (op === "DEL") {
        let deleted = 0;
        for (const k of cmd.slice(1)) {
          if (redisStore.delete(String(k))) deleted += 1;
        }
        return deleted;
      }
      if (op === "INCR") {
        const k = String(cmd[1] ?? "");
        const next = Number(redisStore.get(k) ?? "0") + 1;
        redisStore.set(k, String(next));
        return next;
      }
      if (op === "DECR") {
        const k = String(cmd[1] ?? "");
        const next = Math.max(0, Number(redisStore.get(k) ?? "0") - 1);
        redisStore.set(k, String(next));
        return next;
      }
      if (op === "EXPIRE" || op === "PEXPIRE") return redisStore.has(String(cmd[1] ?? "")) ? 1 : 0;
      if (op === "TTL" || op === "PTTL") return redisStore.has(String(cmd[1] ?? "")) ? 60 : -2;
      return "OK";
    };

    try {
      process.env.NODE_ENV = "production";
      process.env.STUDIOFLOW_PROVIDER = "fal";
      delete process.env.STUDIOFLOW_DISABLE_LIVE_FAL;
      process.env.STUDIOFLOW_ACCESS_PASSWORD = "test-live-password-30";
      process.env.STUDIOFLOW_SESSION_SECRET = "s".repeat(48);
      process.env.FAL_KEY = "dummy_fal_key_for_offline_test";
      process.env.UPSTASH_REDIS_REST_URL = upstashUrl;
      process.env.UPSTASH_REDIS_REST_TOKEN = "mock_upstash_token";
      process.env.STUDIOFLOW_HEARTBEAT_INTERVAL_MS = "25";
      process.env.STUDIOFLOW_REQUEST_TIMEOUT_MS = "5000";

      globalThis.fetch = async (input, init) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (/fal\.(ai|run)/i.test(url)) {
          throw new Error(`BLOCKED external fal network call during test: ${url}`);
        }
        if (url.startsWith(upstashUrl)) {
          const parsedUrl = new URL(url);
          if (parsedUrl.pathname.endsWith("/pipeline")) {
            const cmds = JSON.parse(String(init?.body ?? "[]"));
            return new Response(JSON.stringify(cmds.map((c) => ({ result: execRedis(c) }))), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          if (parsedUrl.pathname.startsWith("/get/")) {
            const key = decodeURIComponent(parsedUrl.pathname.slice(5));
            return new Response(JSON.stringify({ result: execRedis(["GET", key]) }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          const cmd = JSON.parse(String(init?.body ?? "[]"));
          return new Response(JSON.stringify({ result: execRedis(cmd) }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        throw new Error(`Unexpected network fetch during offline test: ${url}`);
      };

      let observedSignal;
      let streamMode = "slow";
      for (const p of trackedPaths) cache.delete(p);

      cache.set(falProviderFile, {
        exports: {
          FAL_AGENT_MODEL_LABEL: "fal-agent-sdk",
          toAgentSnapshot: (r) => r,
          createFalProvider: () => ({
            mode: "fal",
            isConfigured: true,
            async *streamTurn(params) {
              observedSignal = params.signal;
              yield {
                id: "resp_slow_30",
                status: "in_progress",
                phase: "generating",
                output_text: "",
                artifacts: [],
                pending_inputs: [],
                operations: [
                  { id: "op_1", tool: "fal-ai/nano-banana-2", status: "in_progress" },
                ],
                conversation_id: "conv_slow_30",
                sequence_number: 1,
                error: null,
                is_mock: false,
                provider: "fal",
                model: "fal-agent-sdk",
              };

              if (streamMode === "slow") {
                await new Promise((r) => setTimeout(r, 110));
                yield {
                  id: "resp_slow_30",
                  status: "completed",
                  phase: "completed",
                  output_text: "Slow image finished",
                  artifacts: [
                    {
                      id: "art_slow_30",
                      kind: "image",
                      url: "https://mock.cdn.invalid/slow-30.png",
                      is_mock: false,
                      provider: "fal",
                    },
                  ],
                  pending_inputs: [],
                  operations: [
                    { id: "op_1", tool: "fal-ai/nano-banana-2", status: "completed" },
                  ],
                  conversation_id: "conv_slow_30",
                  sequence_number: 2,
                  error: null,
                  is_mock: false,
                  provider: "fal",
                  model: "fal-agent-sdk",
                };
              } else {
                await new Promise((resolve) => {
                  if (params.signal?.aborted) {
                    resolve();
                    return;
                  }
                  params.signal?.addEventListener("abort", resolve, { once: true });
                });
              }
            },
            async *answerInput() {},
            async retrieveResponse() {
              return null;
            },
          }),
        },
      });

      const { POST: loginPost } = loadTsModule("src/app/api/auth/unlock/route.ts");
      const { POST: agentPost } = loadTsModule("src/app/api/agent/route.ts");

      const loginRes = await loginPost(
        new Request("https://example.vercel.app/api/auth/unlock", {
          method: "POST",
          headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.30" },
          body: JSON.stringify({ password: "test-live-password-30" }),
        })
      );
      assert.equal(loginRes.status, 200);
      const setCookie = loginRes.headers.get("set-cookie");
      assert.ok(setCookie, "Expected session cookie on login");
      const sessionCookie = setCookie.split(";")[0];

      // 1. Slow response receives keepalive comments before done event
      streamMode = "slow";
      const slowRes = await agentPost(
        new Request("https://example.vercel.app/api/agent", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            cookie: sessionCookie,
            "x-forwarded-for": "198.51.100.30",
          },
          body: JSON.stringify({
            input: "Slow crystal sphere",
            outputMode: "image",
            requestedMode: "fal",
            idempotencyKey: "idem_slow_30_1111",
          }),
        })
      );
      assert.equal(slowRes.status, 200);
      const rawSse = await slowRes.text();
      assert.match(rawSse, /: keepalive\n\n/, "Expected SSE keepalive comment during slow inference");
      assert.match(rawSse, /event: done\n/, "Expected terminal done event after heartbeats");
      assert.match(rawSse, /"Slow image finished"/);

      // Verify SSE frame parser ignores : keepalive comments cleanly
      const parsedEvents = [];
      for (const frame of rawSse.split(/\r?\n\r?\n/)) {
        let ev = "";
        const dataLines = [];
        for (const line of frame.split(/\r?\n/)) {
          if (line.startsWith("event:")) ev = line.slice(6).trim();
          else if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
        }
        if (ev && dataLines.length > 0) {
          parsedEvents.push({ ev, data: JSON.parse(dataLines.join("\n")) });
        }
      }
      assert.ok(parsedEvents.some((e) => e.ev === "snapshot" && e.data.status === "completed"));
      assert.ok(parsedEvents.some((e) => e.ev === "done"));

      // 2. Client disconnect (reader.cancel) aborts upstream signal and cleans timers
      streamMode = "hang";
      const cancelRes = await agentPost(
        new Request("https://example.vercel.app/api/agent", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            cookie: sessionCookie,
            "x-forwarded-for": "198.51.100.31",
          },
          body: JSON.stringify({
            input: "Disconnect mid-stream",
            outputMode: "image",
            requestedMode: "fal",
            idempotencyKey: "idem_cancel_30_2222",
          }),
        })
      );
      assert.equal(cancelRes.status, 200);
      const reader = cancelRes.body.getReader();
      const firstRead = await reader.read();
      assert.equal(firstRead.done, false);
      await reader.cancel("user navigated away");
      await new Promise((r) => setTimeout(r, 40));
      assert.equal(observedSignal.aborted, true, "Expected stream cancel to abort upstream signal");
    } finally {
      for (const [p, entry] of savedCache.entries()) {
        if (entry) cache.set(p, entry);
        else cache.delete(p);
      }
      globalThis.fetch = prevFetch;
      for (const [k, v] of Object.entries(prevEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  await test("31", "Server timeout emits explicit failure event before closing writable stream", async () => {
    const nodePath = require("node:path");
    const upstashUrl = "https://mock-upstash-timeout.example.test";
    const falProviderFile = nodePath.resolve(process.cwd(), "src/lib/providers/fal-provider.ts");
    const mockProviderFile = nodePath.resolve(process.cwd(), "src/lib/providers/mock-provider.ts");
    const agentProviderFile = nodePath.resolve(process.cwd(), "src/lib/agent-provider.ts");
    const guardFile = nodePath.resolve(process.cwd(), "src/lib/agent-request-guard.ts");
    const rateLimitFile = nodePath.resolve(process.cwd(), "src/lib/rate-limit.ts");
    const liveAuthFile = nodePath.resolve(process.cwd(), "src/lib/live-auth.ts");
    const agentRouteFile = nodePath.resolve(process.cwd(), "src/app/api/agent/route.ts");
    const authRouteFile = nodePath.resolve(process.cwd(), "src/app/api/auth/unlock/route.ts");

    const trackedPaths = [
      falProviderFile,
      mockProviderFile,
      agentProviderFile,
      guardFile,
      rateLimitFile,
      liveAuthFile,
      agentRouteFile,
      authRouteFile,
    ];
    const savedCache = new Map(trackedPaths.map((p) => [p, cache.get(p)]));

    const prevFetch = globalThis.fetch;
    const prevEnv = {
      NODE_ENV: process.env.NODE_ENV,
      STUDIOFLOW_PROVIDER: process.env.STUDIOFLOW_PROVIDER,
      STUDIOFLOW_DISABLE_LIVE_FAL: process.env.STUDIOFLOW_DISABLE_LIVE_FAL,
      STUDIOFLOW_ACCESS_PASSWORD: process.env.STUDIOFLOW_ACCESS_PASSWORD,
      STUDIOFLOW_SESSION_SECRET: process.env.STUDIOFLOW_SESSION_SECRET,
      FAL_KEY: process.env.FAL_KEY,
      UPSTASH_REDIS_REST_URL: process.env.UPSTASH_REDIS_REST_URL,
      UPSTASH_REDIS_REST_TOKEN: process.env.UPSTASH_REDIS_REST_TOKEN,
      STUDIOFLOW_HEARTBEAT_INTERVAL_MS: process.env.STUDIOFLOW_HEARTBEAT_INTERVAL_MS,
      STUDIOFLOW_REQUEST_TIMEOUT_MS: process.env.STUDIOFLOW_REQUEST_TIMEOUT_MS,
    };

    const redisStore = new Map();
    const execRedis = (cmd) => {
      if (!Array.isArray(cmd) || cmd.length === 0) return null;
      const op = String(cmd[0]).toUpperCase();
      if (op === "GET") return redisStore.get(String(cmd[1] ?? "")) ?? null;
      if (op === "SET") {
        const k = String(cmd[1] ?? "");
        const upperArgs = cmd.slice(3).map((x) => String(x).toUpperCase());
        if (upperArgs.includes("NX") && redisStore.has(k)) return null;
        redisStore.set(k, String(cmd[2] ?? ""));
        return "OK";
      }
      if (op === "INCR") {
        const k = String(cmd[1] ?? "");
        const next = Number(redisStore.get(k) ?? "0") + 1;
        redisStore.set(k, String(next));
        return next;
      }
      if (op === "DECR") {
        const k = String(cmd[1] ?? "");
        const next = Math.max(0, Number(redisStore.get(k) ?? "0") - 1);
        redisStore.set(k, String(next));
        return next;
      }
      if (op === "EXPIRE" || op === "PEXPIRE") return 1;
      if (op === "DEL") return 1;
      return "OK";
    };

    try {
      process.env.NODE_ENV = "production";
      process.env.STUDIOFLOW_PROVIDER = "fal";
      delete process.env.STUDIOFLOW_DISABLE_LIVE_FAL;
      process.env.STUDIOFLOW_ACCESS_PASSWORD = "test-live-password-31";
      process.env.STUDIOFLOW_SESSION_SECRET = "t".repeat(48);
      process.env.FAL_KEY = "dummy_fal_key_for_timeout_test";
      process.env.UPSTASH_REDIS_REST_URL = upstashUrl;
      process.env.UPSTASH_REDIS_REST_TOKEN = "mock_upstash_token";
      process.env.STUDIOFLOW_HEARTBEAT_INTERVAL_MS = "25";
      process.env.STUDIOFLOW_REQUEST_TIMEOUT_MS = "80";

      globalThis.fetch = async (input, init) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (/fal\.(ai|run)/i.test(url)) {
          throw new Error(`BLOCKED external fal network call during test: ${url}`);
        }
        if (url.startsWith(upstashUrl)) {
          const parsedUrl = new URL(url);
          if (parsedUrl.pathname.endsWith("/pipeline")) {
            const cmds = JSON.parse(String(init?.body ?? "[]"));
            return new Response(JSON.stringify(cmds.map((c) => ({ result: execRedis(c) }))), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          if (parsedUrl.pathname.startsWith("/get/")) {
            const key = decodeURIComponent(parsedUrl.pathname.slice(5));
            return new Response(JSON.stringify({ result: execRedis(["GET", key]) }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          const cmd = JSON.parse(String(init?.body ?? "[]"));
          return new Response(JSON.stringify({ result: execRedis(cmd) }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        throw new Error(`Unexpected network fetch during offline test: ${url}`);
      };

      for (const p of trackedPaths) cache.delete(p);

      cache.set(falProviderFile, {
        exports: {
          FAL_AGENT_MODEL_LABEL: "fal-agent-sdk",
          toAgentSnapshot: (r) => r,
          createFalProvider: () => ({
            mode: "fal",
            isConfigured: true,
            async *streamTurn(params) {
              yield {
                id: "resp_timeout_31",
                status: "in_progress",
                phase: "generating",
                output_text: "",
                artifacts: [],
                pending_inputs: [],
                operations: [{ id: "op_t1", tool: "gpt-image-2", status: "in_progress" }],
                conversation_id: "conv_timeout_31",
                sequence_number: 1,
                error: null,
                is_mock: false,
                provider: "fal",
                model: "fal-agent-sdk",
              };

              await new Promise((resolve) => {
                if (params.signal?.aborted) {
                  resolve();
                  return;
                }
                params.signal?.addEventListener("abort", resolve, { once: true });
              });
              throw new Error("The operation was aborted due to timeout");
            },
            async *answerInput() {},
            async retrieveResponse() {
              return null;
            },
          }),
        },
      });

      const { POST: loginPost } = loadTsModule("src/app/api/auth/unlock/route.ts");
      const { POST: agentPost, maxDuration } = loadTsModule("src/app/api/agent/route.ts");

      assert.equal(maxDuration, 60, "Expected explicit safe Vercel Hobby maxDuration=60 on /api/agent");

      const loginRes = await loginPost(
        new Request("https://example.vercel.app/api/auth/unlock", {
          method: "POST",
          headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.32" },
          body: JSON.stringify({ password: "test-live-password-31" }),
        })
      );
      assert.equal(loginRes.status, 200);
      const sessionCookie = loginRes.headers.get("set-cookie").split(";")[0];

      const res = await agentPost(
        new Request("https://example.vercel.app/api/agent", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            cookie: sessionCookie,
            "x-forwarded-for": "198.51.100.32",
          },
          body: JSON.stringify({
            input: "Timed out landscape",
            outputMode: "image",
            requestedMode: "fal",
            idempotencyKey: "idem_timeout_31_1111",
          }),
        })
      );
      assert.equal(res.status, 200);
      const sseText = await res.text();
      assert.match(sseText, /"id":"resp_timeout_31"/);
      assert.match(sseText, /event: failure\n/);
      assert.doesNotMatch(sseText, /event: done\n/);

      const failureMatch = sseText.match(/event: failure\ndata: (.+)\n/);
      assert.ok(failureMatch, "Expected JSON data on failure event");
      const failureData = JSON.parse(failureMatch[1]);
      assert.equal(failureData.code, "stream_timeout");
      assert.equal(failureData.recoverable, true);
      assert.ok(typeof failureData.requestId === "string" && failureData.requestId.length > 0);
      assert.match(failureData.error, /timed out|time limit/i);
    } finally {
      for (const [p, entry] of savedCache.entries()) {
        if (entry) cache.set(p, entry);
        else cache.delete(p);
      }
      globalThis.fetch = prevFetch;
      for (const [k, v] of Object.entries(prevEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  await test("32", "Background recovery retrieves existing responseId securely without creating a new generation", async () => {
    const nodePath = require("node:path");
    const nodeFs = require("node:fs");
    const upstashUrl = "https://mock-upstash-recovery.example.test";
    const falProviderFile = nodePath.resolve(process.cwd(), "src/lib/providers/fal-provider.ts");
    const mockProviderFile = nodePath.resolve(process.cwd(), "src/lib/providers/mock-provider.ts");
    const agentProviderFile = nodePath.resolve(process.cwd(), "src/lib/agent-provider.ts");
    const guardFile = nodePath.resolve(process.cwd(), "src/lib/agent-request-guard.ts");
    const rateLimitFile = nodePath.resolve(process.cwd(), "src/lib/rate-limit.ts");
    const liveAuthFile = nodePath.resolve(process.cwd(), "src/lib/live-auth.ts");
    const agentRouteFile = nodePath.resolve(process.cwd(), "src/app/api/agent/route.ts");
    const statusRouteFile = nodePath.resolve(process.cwd(), "src/app/api/agent/status/route.ts");
    const authRouteFile = nodePath.resolve(process.cwd(), "src/app/api/auth/unlock/route.ts");
    const logoutRouteFile = nodePath.resolve(process.cwd(), "src/app/api/auth/lock/route.ts");

    const trackedPaths = [
      falProviderFile,
      mockProviderFile,
      agentProviderFile,
      guardFile,
      rateLimitFile,
      liveAuthFile,
      agentRouteFile,
      statusRouteFile,
      authRouteFile,
      logoutRouteFile,
    ];
    const savedCache = new Map(trackedPaths.map((p) => [p, cache.get(p)]));

    // Part A: Verify direct createFalProvider.retrieveResponse uses responses.retrieve (never stream/create/answer)
    let sdkStreamCalls = 0;
    let sdkAnswerCalls = 0;
    const retrieveCallsArgs = [];
    const statusSequence = ["in_progress", "completed", "failed", "cancelled", "incomplete"];
    let statusIdx = 0;
    const directFalProvider = createFalProvider(async () => ({
      async *stream() {
        sdkStreamCalls += 1;
      },
      responses: {
        async answer() {
          sdkAnswerCalls += 1;
          return {};
        },
        async *stream() {
          sdkStreamCalls += 1;
        },
        async retrieve(id, opts) {
          retrieveCallsArgs.push({ id, opts });
          const st = statusSequence[statusIdx++] ?? "completed";
          return {
            id,
            status: st,
            output_text: st === "completed" ? "Recovered final output" : "",
            artifacts:
              st === "completed"
                ? [{ id: "art_rec", kind: "image", url: "https://fal.media/recovered-direct.jpg" }]
                : [],
            pending_inputs: [],
            output: [],
            error: st === "failed" ? { message: "Upstream model failed" } : null,
            fal: {
              conversation_id: "conv_rec_direct",
              phase: st === "completed" ? "completed" : st === "in_progress" ? "generating" : st,
              sequence_number: statusIdx,
            },
          };
        },
      },
    }));

    const rInProgress = await directFalProvider.retrieveResponse({ responseId: "resp_direct_1", timeoutMs: 4000 });
    assert.equal(rInProgress.status, "in_progress");
    const rCompleted = await directFalProvider.retrieveResponse({ responseId: "resp_direct_1" });
    assert.equal(rCompleted.status, "completed");
    assert.equal(rCompleted.is_mock, false);
    assert.equal(rCompleted.provider, "fal");
    assert.equal(rCompleted.artifacts[0].url, "https://fal.media/recovered-direct.jpg");
    const rFailed = await directFalProvider.retrieveResponse({ responseId: "resp_direct_1" });
    assert.equal(rFailed.status, "failed");
    assert.equal(rFailed.error, "Upstream model failed");
    const rCancelled = await directFalProvider.retrieveResponse({ responseId: "resp_direct_1" });
    assert.equal(rCancelled.status, "cancelled");
    const rIncomplete = await directFalProvider.retrieveResponse({ responseId: "resp_direct_1" });
    assert.equal(rIncomplete.status, "incomplete");
    assert.equal(sdkStreamCalls, 0);
    assert.equal(sdkAnswerCalls, 0);
    assert.equal(retrieveCallsArgs.length, 5);

    // Part B: Route-level stream interruption -> GET /api/agent/status recovery + auth/rate-limit checks
    const prevFetch = globalThis.fetch;
    const prevEnv = {
      NODE_ENV: process.env.NODE_ENV,
      STUDIOFLOW_PROVIDER: process.env.STUDIOFLOW_PROVIDER,
      STUDIOFLOW_DISABLE_LIVE_FAL: process.env.STUDIOFLOW_DISABLE_LIVE_FAL,
      STUDIOFLOW_ACCESS_PASSWORD: process.env.STUDIOFLOW_ACCESS_PASSWORD,
      STUDIOFLOW_SESSION_SECRET: process.env.STUDIOFLOW_SESSION_SECRET,
      FAL_KEY: process.env.FAL_KEY,
      UPSTASH_REDIS_REST_URL: process.env.UPSTASH_REDIS_REST_URL,
      UPSTASH_REDIS_REST_TOKEN: process.env.UPSTASH_REDIS_REST_TOKEN,
    };

    const redisStore = new Map();
    const execRedis = (cmd) => {
      if (!Array.isArray(cmd) || cmd.length === 0) return null;
      const op = String(cmd[0]).toUpperCase();
      if (op === "GET") return redisStore.get(String(cmd[1] ?? "")) ?? null;
      if (op === "SET") {
        const k = String(cmd[1] ?? "");
        const upperArgs = cmd.slice(3).map((x) => String(x).toUpperCase());
        if (upperArgs.includes("NX") && redisStore.has(k)) return null;
        redisStore.set(k, String(cmd[2] ?? ""));
        return "OK";
      }
      if (op === "INCR") {
        const k = String(cmd[1] ?? "");
        const next = Number(redisStore.get(k) ?? "0") + 1;
        redisStore.set(k, String(next));
        return next;
      }
      if (op === "DECR") {
        const k = String(cmd[1] ?? "");
        const next = Math.max(0, Number(redisStore.get(k) ?? "0") - 1);
        redisStore.set(k, String(next));
        return next;
      }
      if (op === "EXPIRE" || op === "PEXPIRE") return 1;
      if (op === "DEL") return 1;
      return "OK";
    };

    try {
      process.env.NODE_ENV = "production";
      process.env.STUDIOFLOW_PROVIDER = "fal";
      delete process.env.STUDIOFLOW_DISABLE_LIVE_FAL;
      process.env.STUDIOFLOW_ACCESS_PASSWORD = "test-live-password-32";
      process.env.STUDIOFLOW_SESSION_SECRET = "u".repeat(48);
      process.env.FAL_KEY = "dummy_fal_key_for_recovery_test";
      process.env.UPSTASH_REDIS_REST_URL = upstashUrl;
      process.env.UPSTASH_REDIS_REST_TOKEN = "mock_upstash_token";

      globalThis.fetch = async (input, init) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (/fal\.(ai|run)/i.test(url)) {
          throw new Error(`BLOCKED external fal network call during test: ${url}`);
        }
        if (url.startsWith(upstashUrl)) {
          const parsedUrl = new URL(url);
          if (parsedUrl.pathname.endsWith("/pipeline")) {
            const cmds = JSON.parse(String(init?.body ?? "[]"));
            return new Response(JSON.stringify(cmds.map((c) => ({ result: execRedis(c) }))), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          if (parsedUrl.pathname.startsWith("/get/")) {
            const key = decodeURIComponent(parsedUrl.pathname.slice(5));
            return new Response(JSON.stringify({ result: execRedis(["GET", key]) }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          const cmd = JSON.parse(String(init?.body ?? "[]"));
          return new Response(JSON.stringify({ result: execRedis(cmd) }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        throw new Error(`Unexpected network fetch during offline test: ${url}`);
      };

      let routeStreamCalls = 0;
      let routeAnswerCalls = 0;
      let routeRetrieveCalls = 0;

      for (const p of trackedPaths) cache.delete(p);

      cache.set(falProviderFile, {
        exports: {
          FAL_AGENT_MODEL_LABEL: "fal-agent-sdk",
          toAgentSnapshot: (r) => r,
          createFalProvider: () => ({
            mode: "fal",
            isConfigured: true,
            async *streamTurn(params) {
              routeStreamCalls += 1;
              yield {
                id: "resp_rec_999",
                status: "in_progress",
                phase: "generating",
                output_text: "",
                artifacts: [],
                pending_inputs: [],
                operations: [{ id: "op_rec", tool: "gpt-image-2", status: "in_progress" }],
                conversation_id: "conv_rec_999",
                sequence_number: 1,
                error: null,
                is_mock: false,
                provider: "fal",
                model: "fal-agent-sdk",
              };
              await new Promise((resolve) => {
                if (params.signal?.aborted) {
                  resolve();
                  return;
                }
                params.signal?.addEventListener("abort", resolve, { once: true });
              });
            },
            async *answerInput() {
              routeAnswerCalls += 1;
            },
            async retrieveResponse({ responseId }) {
              routeRetrieveCalls += 1;
              if (responseId === "resp_unknown") return null;
              if (routeRetrieveCalls === 1) {
                return {
                  id: responseId,
                  status: "in_progress",
                  phase: "generating",
                  output_text: "",
                  artifacts: [],
                  pending_inputs: [],
                  operations: [{ id: "op_rec", tool: "gpt-image-2", status: "in_progress" }],
                  conversation_id: "conv_rec_999",
                  sequence_number: 2,
                  error: null,
                  is_mock: false,
                  provider: "fal",
                  model: "fal-agent-sdk",
                };
              }
              return {
                id: responseId,
                status: "completed",
                phase: "completed",
                output_text: "Recovered generated result.",
                artifacts: [
                  {
                    id: "art_rec_999",
                    kind: "image",
                    url: "https://fal.media/recovered-999.png",
                    is_mock: false,
                    provider: "fal",
                  },
                ],
                pending_inputs: [],
                operations: [{ id: "op_rec", tool: "gpt-image-2", status: "completed" }],
                conversation_id: "conv_rec_999",
                sequence_number: 3,
                error: null,
                is_mock: false,
                provider: "fal",
                model: "fal-agent-sdk",
              };
            },
          }),
        },
      });

      const { POST: loginPost } = loadTsModule("src/app/api/auth/unlock/route.ts");
      const { POST: logoutPost } = loadTsModule("src/app/api/auth/lock/route.ts");
      const { POST: agentPost } = loadTsModule("src/app/api/agent/route.ts");
      const { GET: statusGet } = loadTsModule("src/app/api/agent/status/route.ts");
      const { createLiveSessionToken, LIVE_SESSION_COOKIE_NAME } = loadTsModule("src/lib/live-auth.ts");

      const loginRes = await loginPost(
        new Request("https://example.vercel.app/api/auth/unlock", {
          method: "POST",
          headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.33" },
          body: JSON.stringify({ password: "test-live-password-32" }),
        })
      );
      assert.equal(loginRes.status, 200);
      const validCookie = loginRes.headers.get("set-cookie").split(";")[0];

      // Start initial stream and simulate client/proxy stream interruption
      const initialRes = await agentPost(
        new Request("https://example.vercel.app/api/agent", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            cookie: validCookie,
            "x-forwarded-for": "198.51.100.33",
          },
          body: JSON.stringify({
            input: "Floating obsidian library",
            outputMode: "image",
            requestedMode: "fal",
            idempotencyKey: "idem_rec_32_1111",
          }),
        })
      );
      assert.equal(initialRes.status, 200);
      const initReader = initialRes.body.getReader();
      await initReader.read();
      await initReader.cancel("simulated mid-stream connection drop");
      assert.equal(routeStreamCalls, 1);

      // Unauthorized / expired / tampered / invalid checks must never call retrieveResponse
      const noAuthRes = await statusGet(
        new Request("https://example.vercel.app/api/agent/status?responseId=resp_rec_999&requestedMode=fal")
      );
      assert.equal(noAuthRes.status, 401);

      const expiredCookie = `${LIVE_SESSION_COOKIE_NAME}=${createLiveSessionToken(
        Date.now() - 4_000_000
      ).token}`;
      const expiredRes = await statusGet(
        new Request("https://example.vercel.app/api/agent/status?responseId=resp_rec_999&requestedMode=fal", {
          headers: { cookie: expiredCookie },
        })
      );
      assert.equal(expiredRes.status, 401);
      const expiredJson = await expiredRes.json();
      assert.match(expiredJson.error, /expired/i);

      const tamperedRes = await statusGet(
        new Request("https://example.vercel.app/api/agent/status?responseId=resp_rec_999&requestedMode=fal", {
          headers: { cookie: `${LIVE_SESSION_COOKIE_NAME}=forged.invalid_sig` },
        })
      );
      assert.equal(tamperedRes.status, 401);

      const badIdRes = await statusGet(
        new Request("https://example.vercel.app/api/agent/status?responseId=../bad/id&requestedMode=fal", {
          headers: { cookie: validCookie },
        })
      );
      assert.equal(badIdRes.status, 400);
      assert.equal(routeRetrieveCalls, 0);

      // Authenticated recovery poll 1: still running
      const poll1Res = await statusGet(
        new Request("https://example.vercel.app/api/agent/status?responseId=resp_rec_999&requestedMode=fal", {
          headers: { cookie: validCookie, "x-forwarded-for": "198.51.100.33" },
        })
      );
      assert.equal(poll1Res.status, 200);
      const poll1Json = await poll1Res.json();
      assert.equal(poll1Json.terminal, false);
      assert.equal(poll1Json.snapshot.id, "resp_rec_999");
      assert.equal(poll1Json.snapshot.status, "in_progress");

      // Authenticated recovery poll 2: completed image recovered without starting new generation
      const poll2Res = await statusGet(
        new Request("https://example.vercel.app/api/agent/status?responseId=resp_rec_999&requestedMode=fal", {
          headers: { cookie: validCookie, "x-forwarded-for": "198.51.100.33" },
        })
      );
      assert.equal(poll2Res.status, 200);
      const poll2Json = await poll2Res.json();
      assert.equal(poll2Json.terminal, true);
      assert.equal(poll2Json.snapshot.status, "completed");
      assert.equal(poll2Json.snapshot.artifacts[0].url, "https://fal.media/recovered-999.png");
      assert.equal(poll2Json.snapshot.is_mock, false);
      assert.equal(routeStreamCalls, 1, "Recovery must never trigger another streamTurn generation");
      assert.equal(routeAnswerCalls, 0);
      assert.equal(routeRetrieveCalls, 2);

      // Revoked session is rejected on /api/agent/status
      const logoutRes = await logoutPost(
        new Request("https://example.vercel.app/api/auth/lock", {
          method: "POST",
          headers: { cookie: validCookie },
        })
      );
      assert.equal(logoutRes.status, 200);
      const revokedRes = await statusGet(
        new Request("https://example.vercel.app/api/agent/status?responseId=resp_rec_999&requestedMode=fal", {
          headers: { cookie: validCookie },
        })
      );
      assert.equal(revokedRes.status, 401);
      assert.equal(routeRetrieveCalls, 2);

      // Public Mock Mode server rejects requestedMode=fal with 403, and allows mock response recovery
      process.env.STUDIOFLOW_PROVIDER = "mock";
      const mockForbidFalRes = await statusGet(
        new Request("https://example.vercel.app/api/agent/status?responseId=resp_rec_999&requestedMode=fal", {
          headers: { "x-forwarded-for": "198.51.100.34" },
        })
      );
      assert.equal(mockForbidFalRes.status, 403);

      const mockStreamRes = await agentPost(
        new Request("https://example.vercel.app/api/agent", {
          method: "POST",
          headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.34" },
          body: JSON.stringify({
            input: "Cinematic sunlit greenhouse with mist in 16:9 lighting",
            outputMode: "image",
            requestedMode: "mock",
            idempotencyKey: "idem_mock_rec_32",
          }),
        })
      );
      assert.equal(mockStreamRes.status, 200);
      const mockStreamText = await mockStreamRes.text();
      const mockIdMatch = mockStreamText.match(/"id":"(mock_resp_[^"]+)"/);
      assert.ok(mockIdMatch, "Expected mock responseId in SSE stream");
      const mockRecRes = await statusGet(
        new Request(
          `https://example.vercel.app/api/agent/status?responseId=${encodeURIComponent(mockIdMatch[1])}&requestedMode=mock`,
          { headers: { "x-forwarded-for": "198.51.100.34" } }
        )
      );
      assert.equal(mockRecRes.status, 200);
      const mockRecJson = await mockRecRes.json();
      assert.equal(mockRecJson.terminal, true);
      assert.equal(mockRecJson.snapshot.status, "completed");
      assert.equal(mockRecJson.snapshot.is_mock, true);

      const mockMissingRes = await statusGet(
        new Request("https://example.vercel.app/api/agent/status?responseId=mock_resp_missing&requestedMode=mock", {
          headers: { "x-forwarded-for": "198.51.100.34" },
        })
      );
      assert.equal(mockMissingRes.status, 404);

      // Verify GET /api/agent/status returns HTTP 429 when Upstash rate limit is exceeded
      process.env.STUDIOFLOW_PROVIDER = "fal";
      process.env.UPSTASH_REDIS_REST_URL = upstashUrl;
      process.env.UPSTASH_REDIS_REST_TOKEN = "mock_upstash_token";
      for (const k of [...redisStore.keys()]) {
        if (!k.startsWith("sf:auth:")) redisStore.delete(k);
      }
      const prevRateMax = process.env.STUDIOFLOW_RATE_LIMIT_MAX;
      try {
        process.env.STUDIOFLOW_RATE_LIMIT_MAX = "1";
        cache.delete(rateLimitFile);
        cache.delete(guardFile);
        cache.delete(statusRouteFile);
        const { GET: limitedStatusGet } = loadTsModule("src/app/api/agent/status/route.ts");
        const rateCookie = `${LIVE_SESSION_COOKIE_NAME}=${createLiveSessionToken().token}`;
        const firstAllowed = await limitedStatusGet(
          new Request("https://example.vercel.app/api/agent/status?responseId=resp_rec_999&requestedMode=fal", {
            headers: { cookie: rateCookie, "x-forwarded-for": "198.51.100.39" },
          })
        );
        assert.equal(firstAllowed.status, 200);
        const secondRateLimited = await limitedStatusGet(
          new Request("https://example.vercel.app/api/agent/status?responseId=resp_rec_999&requestedMode=fal", {
            headers: { cookie: rateCookie, "x-forwarded-for": "198.51.100.39" },
          })
        );
        assert.equal(secondRateLimited.status, 429);
        assert.ok(secondRateLimited.headers.get("retry-after"));
        assert.equal(routeRetrieveCalls, 3);
      } finally {
        if (prevRateMax === undefined) delete process.env.STUDIOFLOW_RATE_LIMIT_MAX;
        else process.env.STUDIOFLOW_RATE_LIMIT_MAX = prevRateMax;
      }

      // Rate-limit / fail-closed check on /api/agent/status when Upstash is missing in Live production
      const freshValidCookie = `${LIVE_SESSION_COOKIE_NAME}=${createLiveSessionToken().token}`;
      delete process.env.UPSTASH_REDIS_REST_URL;
      delete process.env.UPSTASH_REDIS_REST_TOKEN;
      cache.delete(rateLimitFile);
      cache.delete(guardFile);
      cache.delete(statusRouteFile);
      const { GET: noUpstashStatusGet } = loadTsModule("src/app/api/agent/status/route.ts");
      const missingUpstashStatus = await noUpstashStatusGet(
        new Request("https://example.vercel.app/api/agent/status?responseId=resp_rec_999&requestedMode=fal", {
          headers: { cookie: freshValidCookie },
        })
      );
      assert.equal(missingUpstashStatus.status, 503);

      // Verify CreativeWorkspace + studio-state recovery wiring and message contract
      const workspaceSource = nodeFs.readFileSync(
        nodePath.resolve(process.cwd(), "src/components/CreativeWorkspace.tsx"),
        "utf8"
      );
      const studioStateSource = nodeFs.readFileSync(
        nodePath.resolve(process.cwd(), "src/lib/studio-state.ts"),
        "utf8"
      );
      assert.match(studioStateSource, /\/api\/agent\/status\?/);
      assert.match(studioStateSource, /RECOVERY_MAX_ATTEMPTS\s*=\s*12/);
      assert.match(studioStateSource, /RECOVERY_POLL_INTERVAL_MS\s*=\s*4000/);
      assert.match(
        studioStateSource,
        /Unable to recover the generation\. Your prompt has been saved — you can retry\./
      );
      assert.match(workspaceSource, /pollRecoveredResponse/);
      assert.match(workspaceSource, /RECOVERY_MAX_ATTEMPTS/);
      assert.match(workspaceSource, /RECOVERY_POLL_INTERVAL_MS/);
      assert.match(workspaceSource, /FINAL_RECOVERY_FAILURE_MESSAGE/);
      assert.doesNotMatch(
        workspaceSource,
        /const exhaustedMsg\s*=\s*fallbackError/
      );
    } finally {
      for (const [p, entry] of savedCache.entries()) {
        if (entry) cache.set(p, entry);
        else cache.delete(p);
      }
      globalThis.fetch = prevFetch;
      for (const [k, v] of Object.entries(prevEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  await test("33", "Client recovery enforces 12x4s budget, stops on terminal/401/429, preserves prompt, and keeps Retry explicit", async () => {
    const nodeFs = require("node:fs");
    const nodePath = require("node:path");

    assert.equal(RECOVERY_MAX_ATTEMPTS, 12);
    assert.equal(RECOVERY_POLL_INTERVAL_MS, 4000);
    assert.equal(
      FINAL_RECOVERY_FAILURE_MESSAGE,
      "Unable to recover the generation. Your prompt has been saved — you can retry."
    );

    // 1. Exhaustion after max 12 attempts at 4000ms interval with zero POST /api/agent calls and preserved responseId + prompt
    const requests = [];
    const waitCalls = [];
    const seenSnapshots = [];
    const exhaustedOutcome = await pollRecoveredResponse({
      responseId: "resp_preserve_12",
      requestedMode: "fal",
      fetchFn: async (url, init) => {
        const u = String(url);
        assert.doesNotMatch(u, /\/api\/agent(\?|$)/, "Recovery must never call POST /api/agent");
        assert.match(u, /responseId=resp_preserve_12/);
        assert.match(u, /requestedMode=fal/);
        assert.equal(init?.method, "GET");
        requests.push(u);
        return new Response(
          JSON.stringify({
            terminal: false,
            snapshot: {
              id: "resp_preserve_12",
              status: "in_progress",
              phase: "generating",
              output_text: "",
              artifacts: [],
              pending_inputs: [],
              operations: [],
              provider: "fal",
              is_mock: false,
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      },
      waitFn: async (ms) => {
        waitCalls.push(ms);
        return true;
      },
      onSnapshot: (snap) => seenSnapshots.push(snap),
    });

    assert.equal(requests.length, 12);
    assert.equal(seenSnapshots.length, 12);
    assert.equal(waitCalls.length, 11);
    assert.ok(waitCalls.every((ms) => ms === 4000), "Expected every retry delay to be 4000ms");
    assert.equal(exhaustedOutcome.status, "incomplete");
    assert.equal(exhaustedOutcome.message, FINAL_RECOVERY_FAILURE_MESSAGE);

    // Confirm prompt preservation & Retry button contract on assistant message after exhaustion
    const originalPrompt = "Cinematic obsidian botanical conservatory at dawn";
    const msgsAfterExhaustion = markStreamIncomplete(
      [
        { id: "u33", role: "user", text: originalPrompt },
        {
          id: "a33",
          role: "assistant",
          text: "Working...",
          status: "in_progress",
          pending: true,
          responseId: "resp_preserve_12",
          prompt: originalPrompt,
        },
      ],
      "a33",
      exhaustedOutcome.message
    );
    assert.equal(msgsAfterExhaustion[1].pending, false);
    assert.equal(msgsAfterExhaustion[1].status, "incomplete");
    assert.equal(msgsAfterExhaustion[1].errorText, FINAL_RECOVERY_FAILURE_MESSAGE);
    assert.equal(msgsAfterExhaustion[1].prompt, originalPrompt);

    // 2. Stops immediately on terminal response without waiting for remaining polls
    let termPolls = 0;
    const termWaits = [];
    const terminalOutcome = await pollRecoveredResponse({
      responseId: "resp_term_12",
      requestedMode: "fal",
      fetchFn: async () => {
        termPolls += 1;
        if (termPolls === 1) {
          return new Response(
            JSON.stringify({
              terminal: false,
              snapshot: { id: "resp_term_12", status: "in_progress", provider: "fal", is_mock: false },
            }),
            { status: 200 }
          );
        }
        return new Response(
          JSON.stringify({
            terminal: true,
            snapshot: {
              id: "resp_term_12",
              status: "completed",
              phase: "completed",
              output_text: "Done",
              artifacts: [{ id: "art_t", kind: "image", url: "https://fal.media/t.png", is_mock: false, provider: "fal" }],
              provider: "fal",
              is_mock: false,
            },
          }),
          { status: 200 }
        );
      },
      waitFn: async (ms) => {
        termWaits.push(ms);
        return true;
      },
    });
    assert.equal(termPolls, 2);
    assert.equal(termWaits.length, 1);
    assert.equal(terminalOutcome.status, "terminal");
    assert.equal(terminalOutcome.snapshotStatus, "completed");

    // 3. Stops immediately on HTTP 429 rate limiting without hammering or triggering POST /api/agent
    let ratePolls = 0;
    let ratePostCount = 0;
    const rateOutcome = await pollRecoveredResponse({
      responseId: "resp_429_12",
      requestedMode: "fal",
      fetchFn: async (url, init) => {
        if (init?.method === "POST") ratePostCount += 1;
        ratePolls += 1;
        return new Response(
          JSON.stringify({ error: "Rate limit exceeded. Too many requests in a short window." }),
          { status: 429, headers: { "retry-after": "60", "content-type": "application/json" } }
        );
      },
      waitFn: async () => true,
    });
    assert.equal(ratePolls, 1);
    assert.equal(ratePostCount, 0);
    assert.equal(rateOutcome.status, "rate_limited");
    assert.match(rateOutcome.message, /Rate limit exceeded/i);

    // 4. Stops immediately on HTTP 401 authentication failure
    let authPolls = 0;
    const authOutcome = await pollRecoveredResponse({
      responseId: "resp_401_12",
      requestedMode: "fal",
      fetchFn: async () => {
        authPolls += 1;
        return new Response(
          JSON.stringify({ error: "Your Live Mode session expired or was locked." }),
          { status: 401, headers: { "content-type": "application/json" } }
        );
      },
      waitFn: async () => true,
    });
    assert.equal(authPolls, 1);
    assert.equal(authOutcome.status, "unauthorized");

    // 5. Explicit Retry only triggers submitPrompt on user click inside CreativeThread
    const threadSource = nodeFs.readFileSync(
      nodePath.resolve(process.cwd(), "src/components/CreativeThread.tsx"),
      "utf8"
    );
    const workspaceSource = nodeFs.readFileSync(
      nodePath.resolve(process.cwd(), "src/components/CreativeWorkspace.tsx"),
      "utf8"
    );
    assert.match(threadSource, /className="error-retry-btn"[\s\S]*onClick=\{\(\) => onRetryPrompt\(message\.prompt!\)\}/);
    const recoverStart = workspaceSource.indexOf("async function recoverResponse");
    const consumeStart = workspaceSource.indexOf("async function consumeStream");
    assert.ok(recoverStart !== -1 && consumeStart > recoverStart);
    const recoverBody = workspaceSource.slice(recoverStart, consumeStart);
    assert.doesNotMatch(recoverBody, /submitPrompt|fetch\(["']\/api\/agent["']/);
  });

  await test("34", "Mocked completed fal image artifact renders accurately in FeaturedStage, AssetDock, and CreativeThread", async () => {
    const nodePath = require("node:path");
    const React = require("react");
    const { renderToStaticMarkup } = require("react-dom/server");
    const upstashUrl = "https://mock-upstash-e2e.example.test";

    const falProviderFile = nodePath.resolve(process.cwd(), "src/lib/providers/fal-provider.ts");
    const agentProviderFile = nodePath.resolve(process.cwd(), "src/lib/agent-provider.ts");
    const guardFile = nodePath.resolve(process.cwd(), "src/lib/agent-request-guard.ts");
    const rateLimitFile = nodePath.resolve(process.cwd(), "src/lib/rate-limit.ts");
    const liveAuthFile = nodePath.resolve(process.cwd(), "src/lib/live-auth.ts");
    const agentRouteFile = nodePath.resolve(process.cwd(), "src/app/api/agent/route.ts");

    const trackedPaths = [falProviderFile, agentProviderFile, guardFile, rateLimitFile, liveAuthFile, agentRouteFile];
    const savedCache = new Map(trackedPaths.map((p) => [p, cache.get(p)]));

    const prevFetch = globalThis.fetch;
    const prevEnv = {
      NODE_ENV: process.env.NODE_ENV,
      STUDIOFLOW_PROVIDER: process.env.STUDIOFLOW_PROVIDER,
      STUDIOFLOW_DISABLE_LIVE_FAL: process.env.STUDIOFLOW_DISABLE_LIVE_FAL,
      STUDIOFLOW_ACCESS_PASSWORD: process.env.STUDIOFLOW_ACCESS_PASSWORD,
      STUDIOFLOW_SESSION_SECRET: process.env.STUDIOFLOW_SESSION_SECRET,
      FAL_KEY: process.env.FAL_KEY,
      UPSTASH_REDIS_REST_URL: process.env.UPSTASH_REDIS_REST_URL,
      UPSTASH_REDIS_REST_TOKEN: process.env.UPSTASH_REDIS_REST_TOKEN,
    };

    const redisStore = new Map();
    const execRedis = (cmd) => {
      if (!Array.isArray(cmd) || cmd.length === 0) return null;
      const op = String(cmd[0]).toUpperCase();
      if (op === "GET") return redisStore.get(String(cmd[1] ?? "")) ?? null;
      if (op === "SET") {
        const k = String(cmd[1] ?? "");
        const upperArgs = cmd.slice(3).map((x) => String(x).toUpperCase());
        if (upperArgs.includes("NX") && redisStore.has(k)) return null;
        redisStore.set(k, String(cmd[2] ?? ""));
        return "OK";
      }
      if (op === "INCR") {
        const k = String(cmd[1] ?? "");
        const next = Number(redisStore.get(k) ?? "0") + 1;
        redisStore.set(k, String(next));
        return next;
      }
      if (op === "DECR") {
        const k = String(cmd[1] ?? "");
        const next = Math.max(0, Number(redisStore.get(k) ?? "0") - 1);
        redisStore.set(k, String(next));
        return next;
      }
      if (op === "EXPIRE" || op === "PEXPIRE") return redisStore.has(String(cmd[1] ?? "")) ? 1 : 0;
      if (op === "TTL" || op === "PTTL") return redisStore.has(String(cmd[1] ?? "")) ? 60 : -2;
      if (op === "DEL") return 1;
      return "OK";
    };

    try {
      process.env.NODE_ENV = "production";
      process.env.STUDIOFLOW_PROVIDER = "fal";
      delete process.env.STUDIOFLOW_DISABLE_LIVE_FAL;
      process.env.STUDIOFLOW_ACCESS_PASSWORD = "test-live-password-34";
      process.env.STUDIOFLOW_SESSION_SECRET = "v".repeat(48);
      process.env.FAL_KEY = "dummy_fal_key_e2e_mock";
      process.env.UPSTASH_REDIS_REST_URL = upstashUrl;
      process.env.UPSTASH_REDIS_REST_TOKEN = "mock_upstash_token";

      globalThis.fetch = async (input, init) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (/fal\.(ai|run)/i.test(url)) {
          throw new Error(`BLOCKED external fal network call during test: ${url}`);
        }
        if (url.startsWith(upstashUrl)) {
          const parsedUrl = new URL(url);
          if (parsedUrl.pathname.endsWith("/pipeline")) {
            const cmds = JSON.parse(String(init?.body ?? "[]"));
            return new Response(JSON.stringify(cmds.map((c) => ({ result: execRedis(c) }))), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          if (parsedUrl.pathname.startsWith("/get/")) {
            const key = decodeURIComponent(parsedUrl.pathname.slice(5));
            return new Response(JSON.stringify({ result: execRedis(["GET", key]) }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          const cmd = JSON.parse(String(init?.body ?? "[]"));
          return new Response(JSON.stringify({ result: execRedis(cmd) }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        throw new Error(`Unexpected network fetch during offline test: ${url}`);
      };

      const { toAgentSnapshot: realToAgentSnapshot, FAL_AGENT_MODEL_LABEL: modelLabel } =
        loadTsModule("src/lib/providers/fal-provider.ts");
      for (const p of trackedPaths) cache.delete(p);

      const realisticPrompt = "Minimalist sapphire perfume bottle under studio rim light";
      cache.set(falProviderFile, {
        exports: {
          FAL_AGENT_MODEL_LABEL: modelLabel,
          toAgentSnapshot: realToAgentSnapshot,
          createFalProvider: () => ({
            mode: "fal",
            async *streamTurn(params) {
              yield realToAgentSnapshot(
                {
                  id: "resp_e2e_34",
                  status: "completed",
                  output_text: "Generated studio product hero image.",
                  artifacts: [
                    {
                      id: "art_live_34",
                      type: "fal.artifact",
                      kind: "media",
                      media_type: "image",
                      revision: 1,
                      files: [
                        {
                          role: "primary",
                          url: "https://v3.fal.media/files/mock-test/sapphire-bottle.jpg",
                          mime_type: "image/jpeg",
                        },
                      ],
                    },
                  ],
                  pending_inputs: [],
                  output: [
                    {
                      id: "op_live_gen",
                      type: "fal.operation",
                      kind: "generation",
                      name: "fal-ai/nano-banana-2",
                      status: "completed",
                      artifact_ids: ["art_live_34"],
                      error: null,
                      progress: { completed: 1, total: 1, message: "Image complete" },
                    },
                  ],
                  error: null,
                  fal: {
                    conversation_id: "conv_e2e_34",
                    phase: "finished",
                    sequence_number: 2,
                    pending_input_ids: [],
                    final_artifact_ids: ["art_live_34"],
                  },
                },
                params.input,
                params.conversation
              );
            },
            async *answerInput() {},
            async retrieveResponse() {
              return null;
            },
          }),
        },
      });

      const { POST: agentPost } = loadTsModule("src/app/api/agent/route.ts");
      const { createLiveSessionToken, LIVE_SESSION_COOKIE_NAME } = loadTsModule("src/lib/live-auth.ts");
      const validCookie = `${LIVE_SESSION_COOKIE_NAME}=${createLiveSessionToken().token}`;

      const sseRes = await agentPost(
        new Request("https://example.vercel.app/api/agent", {
          method: "POST",
          headers: { "content-type": "application/json", cookie: validCookie },
          body: JSON.stringify({
            input: realisticPrompt,
            outputMode: "image",
            aspectRatio: "16:9",
            requestedMode: "fal",
            idempotencyKey: "idem_e2e_34_1111",
          }),
        })
      );
      assert.equal(sseRes.status, 200);
      const sseBody = await sseRes.text();
      assert.match(sseBody, /event: done\n/);

      let finalSnapshot;
      for (const frame of sseBody.split(/\r?\n\r?\n/)) {
        const lines = frame.split(/\r?\n/);
        const ev = lines.find((l) => l.startsWith("event:"))?.slice(6).trim();
        const dataLine = lines.find((l) => l.startsWith("data:"))?.slice(5).trimStart();
        if (ev === "snapshot" && dataLine) {
          finalSnapshot = JSON.parse(dataLine);
        }
      }
      assert.ok(finalSnapshot);

      let messages = [
        { id: "u34", role: "user", text: realisticPrompt },
        { id: "a34", role: "assistant", text: "", pending: true, prompt: realisticPrompt },
      ];
      messages = applySnapshotToMessages(messages, "a34", finalSnapshot).messages;
      const assets = extractSessionAssets(messages);
      assert.equal(assets.length, 1);
      assert.equal(assets[0].isMock, false);
      assert.equal(assets[0].provider, "fal");
      assert.equal(assets[0].media.url, "https://v3.fal.media/files/mock-test/sapphire-bottle.jpg");

      const { FeaturedStage } = loadTsModule("src/components/FeaturedStage.tsx");
      const { AssetDock } = loadTsModule("src/components/AssetDock.tsx");
      const { CreativeThread } = loadTsModule("src/components/CreativeThread.tsx");

      const stageHtml = renderToStaticMarkup(
        React.createElement(FeaturedStage, {
          assets,
          selectedAssetId: assets[0].id,
          busy: false,
          onSelectAsset: () => {},
          onInspectAsset: () => {},
          onReuseAsset: () => {},
          onRegenerate: () => {},
        })
      );
      assert.match(stageHtml, /LIVE AI · fal-agent-sdk/);
      assert.match(stageHtml, /https:\/\/v3\.fal\.media\/files\/mock-test\/sapphire-bottle\.jpg/);
      assert.doesNotMatch(stageHtml, /Simulated Demo|Image \(Demo\)|Local Demo Asset/);

      const dockHtml = renderToStaticMarkup(
        React.createElement(AssetDock, {
          open: true,
          assets,
          selectedAssetId: assets[0].id,
          onClose: () => {},
          onSelectAsset: () => {},
          onInspect: () => {},
          onReuseAsset: () => {},
          onNewCreation: () => {},
        })
      );
      assert.match(dockHtml, /Session assets \(<!-- -->1<!-- -->\)|Session assets \(1\)/);
      assert.match(dockHtml, /sapphire-bottle\.jpg/);
      assert.match(dockHtml, /Image \(Live AI\)/);
      assert.match(dockHtml, /Not reported by provider/);
      assert.match(dockHtml, /fal-agent-sdk/);
      assert.doesNotMatch(dockHtml, /Image \(Demo\)|Local Demo Asset/);

      // Render exhausted recovery message + Retry button via CreativeThread
      const errMessages = markStreamIncomplete(
        [{ id: "a34_err", role: "assistant", text: "Partial...", status: "in_progress", pending: true, prompt: realisticPrompt }],
        "a34_err",
        FINAL_RECOVERY_FAILURE_MESSAGE
      );
      const threadHtml = renderToStaticMarkup(
        React.createElement(CreativeThread, {
          messages: errMessages,
          busy: false,
          notice: FINAL_RECOVERY_FAILURE_MESSAGE,
          hasFeaturedStage: false,
          onSelectAsset: () => {},
          onInspectAsset: () => {},
          onReuseAsset: () => {},
          onSubmitClarification: () => {},
          onRetryPrompt: () => {},
        })
      );
      assert.match(threadHtml, /Unable to recover the generation\. Your prompt has been saved — you can retry\./);
      assert.match(threadHtml, /class="error-retry-btn"/);
      assert.match(threadHtml, />Retry</);
    } finally {
      for (const [p, entry] of savedCache.entries()) {
        if (entry) cache.set(p, entry);
        else cache.delete(p);
      }
      globalThis.fetch = prevFetch;
      for (const [k, v] of Object.entries(prevEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  await test("35", "Multi-model fallback stream timeout recovers existing responseId image across transient 5xx and progressive delays", async () => {
    const nodePath = require("node:path");
    const React = require("react");
    const { renderToStaticMarkup } = require("react-dom/server");
    const upstashUrl = "https://mock-upstash-multi-timeout.example.test";

    const falProviderFile = nodePath.resolve(process.cwd(), "src/lib/providers/fal-provider.ts");
    const agentProviderFile = nodePath.resolve(process.cwd(), "src/lib/agent-provider.ts");
    const guardFile = nodePath.resolve(process.cwd(), "src/lib/agent-request-guard.ts");
    const rateLimitFile = nodePath.resolve(process.cwd(), "src/lib/rate-limit.ts");
    const liveAuthFile = nodePath.resolve(process.cwd(), "src/lib/live-auth.ts");
    const agentRouteFile = nodePath.resolve(process.cwd(), "src/app/api/agent/route.ts");
    const statusRouteFile = nodePath.resolve(process.cwd(), "src/app/api/agent/status/route.ts");
    const authRouteFile = nodePath.resolve(process.cwd(), "src/app/api/auth/unlock/route.ts");

    const trackedPaths = [
      falProviderFile,
      agentProviderFile,
      guardFile,
      rateLimitFile,
      liveAuthFile,
      agentRouteFile,
      statusRouteFile,
      authRouteFile,
    ];
    const savedCache = new Map(trackedPaths.map((p) => [p, cache.get(p)]));

    const prevFetch = globalThis.fetch;
    const prevEnv = {
      NODE_ENV: process.env.NODE_ENV,
      STUDIOFLOW_PROVIDER: process.env.STUDIOFLOW_PROVIDER,
      STUDIOFLOW_USE_MOCK: process.env.STUDIOFLOW_USE_MOCK,
      STUDIOFLOW_DISABLE_LIVE_FAL: process.env.STUDIOFLOW_DISABLE_LIVE_FAL,
      FAL_KEY: process.env.FAL_KEY,
      STUDIOFLOW_ACCESS_PASSWORD: process.env.STUDIOFLOW_ACCESS_PASSWORD,
      STUDIOFLOW_SESSION_SECRET: process.env.STUDIOFLOW_SESSION_SECRET,
      UPSTASH_REDIS_REST_URL: process.env.UPSTASH_REDIS_REST_URL,
      UPSTASH_REDIS_REST_TOKEN: process.env.UPSTASH_REDIS_REST_TOKEN,
      STUDIOFLOW_REQUEST_TIMEOUT_MS: process.env.STUDIOFLOW_REQUEST_TIMEOUT_MS,
    };

    try {
      const store = new Map();
      globalThis.fetch = async (url, init) => {
        const u = String(url);
        assert.ok(!u.includes("fal.ai") && !u.includes("fal.run"), `Blocked external fal call: ${u}`);
        if (u.startsWith(upstashUrl)) {
          const args = JSON.parse(String(init?.body || "[]"));
          const cmd = String(args[0]).toUpperCase();
          if (cmd === "GET") return Response.json({ result: store.get(args[1]) ?? null });
          if (cmd === "SET") {
            const key = args[1];
            const val = String(args[2]);
            const hasNx = args.includes("NX");
            if (hasNx && store.has(key)) return Response.json({ result: null });
            store.set(key, val);
            return Response.json({ result: "OK" });
          }
          if (cmd === "TTL") return Response.json({ result: -2 });
          if (cmd === "INCR") {
            const next = Number(store.get(args[1]) ?? 0) + 1;
            store.set(args[1], String(next));
            return Response.json({ result: next });
          }
          if (cmd === "DECR") {
            const next = Number(store.get(args[1]) ?? 0) - 1;
            store.set(args[1], String(next));
            return Response.json({ result: next });
          }
          if (cmd === "EXPIRE") return Response.json({ result: 1 });
          if (cmd === "DEL") {
            store.delete(args[1]);
            return Response.json({ result: 1 });
          }
          return Response.json({ result: 1 });
        }
        throw new Error(`Unexpected outbound fetch in Test 35: ${u}`);
      };

      process.env.NODE_ENV = "production";
      process.env.STUDIOFLOW_PROVIDER = "fal";
      delete process.env.STUDIOFLOW_USE_MOCK;
      process.env.STUDIOFLOW_DISABLE_LIVE_FAL = "1";
      process.env.FAL_KEY = "dummy_fal_key_multi_35";
      process.env.STUDIOFLOW_ACCESS_PASSWORD = "test-live-password-35";
      process.env.STUDIOFLOW_SESSION_SECRET = "test-live-session-secret-35-abcdefghijklmnopqrstuvwxyz";
      process.env.UPSTASH_REDIS_REST_URL = upstashUrl;
      process.env.UPSTASH_REDIS_REST_TOKEN = "mock-upstash-token-35";
      process.env.STUDIOFLOW_REQUEST_TIMEOUT_MS = "80";

      for (const p of trackedPaths) cache.delete(p);

      let streamCallCount = 0;
      let retrieveCallCount = 0;
      let observedStreamTimeoutArg = "unset";
      const multiPrompt = "A sunlit crystalline observatory above sapphire clouds";

      const completedImageArtifact = {
        id: "art_gpt_image_35",
        type: "fal.artifact",
        kind: "media",
        media_type: "image",
        revision: 1,
        produced_by: "op_gpt2",
        files: [
          {
            role: "output",
            url: "https://v3.fal.media/files/mock-test/observatory-gpt-image-2.jpg",
            mime_type: "image/jpeg",
          },
        ],
        is_mock: false,
        provider: "fal",
        prompt: multiPrompt,
      };

      const { createFalProvider } = loadTsModule("src/lib/providers/fal-provider.ts");
      const falProviderMock = createFalProvider(async () => ({
        async *stream(_req, opts) {
          streamCallCount += 1;
          observedStreamTimeoutArg = opts?.timeoutMs;
          yield {
            id: "resp_multi_35",
            status: "in_progress",
            output_text: "Trying fallback models...",
            output: [
              { id: "op_nb3", type: "fal.operation", kind: "generation", name: "google/nano-banana-3", status: "failed", artifact_ids: [], error: { code: "refused", message: "refused" } },
              { id: "op_nb21", type: "fal.operation", kind: "generation", name: "google/nano-banana-2.1", status: "failed", artifact_ids: [], error: { code: "refused", message: "refused" } },
              { id: "op_gpt2", type: "fal.operation", kind: "generation", name: "openai/gpt-image-2", status: "in_progress", artifact_ids: [], error: null },
            ],
            artifacts: [],
            pending_inputs: [],
            error: null,
            fal: { conversation_id: "conv_multi_35", phase: "running", sequence_number: 3, pending_input_ids: [], final_artifact_ids: [] },
          };
          await new Promise((resolve) => {
            opts?.signal?.addEventListener("abort", resolve, { once: true });
          });
          throw new DOMException("Aborted on timeout", "AbortError");
        },
        responses: {
          async *answer() {},
          async *stream() {},
          async retrieve(responseId) {
            retrieveCallCount += 1;
            assert.equal(responseId, "resp_multi_35");
            if (retrieveCallCount === 1) {
              throw new Error("Transient upstream gateway timeout");
            }
            if (retrieveCallCount === 2) {
              return {
                id: "resp_multi_35",
                status: "in_progress",
                output_text: "Still rendering on openai/gpt-image-2...",
                output: [
                  { id: "op_nb3", type: "fal.operation", kind: "generation", name: "google/nano-banana-3", status: "failed", artifact_ids: [], error: null },
                  { id: "op_nb21", type: "fal.operation", kind: "generation", name: "google/nano-banana-2.1", status: "failed", artifact_ids: [], error: null },
                  { id: "op_gpt2", type: "fal.operation", kind: "generation", name: "openai/gpt-image-2", status: "in_progress", artifact_ids: [], error: null },
                ],
                artifacts: [],
                pending_inputs: [],
                error: null,
                fal: { conversation_id: "conv_multi_35", phase: "running", sequence_number: 4, pending_input_ids: [], final_artifact_ids: [] },
              };
            }
            return {
              id: "resp_multi_35",
              status: "completed",
              output_text: "Generated with openai/gpt-image-2.",
              output: [
                { id: "op_nb3", type: "fal.operation", kind: "generation", name: "google/nano-banana-3", status: "failed", artifact_ids: [], error: null },
                { id: "op_nb21", type: "fal.operation", kind: "generation", name: "google/nano-banana-2.1", status: "failed", artifact_ids: [], error: null },
                { id: "op_gpt2", type: "fal.operation", kind: "generation", name: "openai/gpt-image-2", status: "completed", artifact_ids: ["art_gpt_image_35"], error: null },
                completedImageArtifact,
              ],
              artifacts: [completedImageArtifact],
              pending_inputs: [],
              error: null,
              fal: { conversation_id: "conv_multi_35", phase: "finished", sequence_number: 5, pending_input_ids: [], final_artifact_ids: ["art_gpt_image_35"] },
            };
          },
        },
      }));

      cache.set(agentProviderFile, {
        id: agentProviderFile,
        filename: agentProviderFile,
        loaded: true,
        exports: {
          ProviderConfigError: class ProviderConfigError extends Error {},
          getProviderSelection: () => ({ mode: "fal", isProduction: true, mockAllowed: true }),
          getAgentProvider: async () => falProviderMock,
        },
      });

      const { POST: loginPost } = loadTsModule("src/app/api/auth/unlock/route.ts");
      const { POST: agentPost } = loadTsModule("src/app/api/agent/route.ts");
      const { GET: statusGet } = loadTsModule("src/app/api/agent/status/route.ts");

      const loginRes = await loginPost(
        new Request("https://example.vercel.app/api/auth/unlock", {
          method: "POST",
          headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.35" },
          body: JSON.stringify({ password: "test-live-password-35" }),
        })
      );
      assert.equal(loginRes.status, 200);
      const sessionCookie = loginRes.headers.get("set-cookie").split(";")[0];

      const res = await agentPost(
        new Request("https://example.vercel.app/api/agent", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            cookie: sessionCookie,
            "x-forwarded-for": "198.51.100.35",
          },
          body: JSON.stringify({
            input: multiPrompt,
            outputMode: "image",
            requestedMode: "fal",
            idempotencyKey: "idem_multi_timeout_35_001",
          }),
        })
      );
      assert.equal(res.status, 200);
      const sseText = await res.text();
      assert.equal(observedStreamTimeoutArg, undefined, "Route must own deadline via signal without competing timeoutMs");
      const failureMatch = sseText.match(/event: failure\ndata: (.+)\n/);
      assert.ok(failureMatch, "Expected timeout failure SSE frame");
      const failureData = JSON.parse(failureMatch[1]);
      assert.equal(failureData.code, "stream_timeout");
      assert.equal(failureData.recoverable, true);
      assert.equal(failureData.responseId, "resp_multi_35");

      // Also assert upstream SDK TimeoutError maps to recoverable stream_timeout
      const { createFalProvider: createFalTimeoutProvider } = loadTsModule("src/lib/providers/fal-provider.ts");
      const timeoutErrProvider = createFalTimeoutProvider(async () => ({
        async *stream() {
          throw new DOMException("Agent observation timed out", "TimeoutError");
        },
        responses: { async *answer() {}, async *stream() {}, async retrieve() { return null; } },
      }));
      cache.get(agentProviderFile).exports.getAgentProvider = async () => timeoutErrProvider;
      const sdkTimeoutRes = await agentPost(
        new Request("https://example.vercel.app/api/agent", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            cookie: sessionCookie,
            "x-forwarded-for": "198.51.100.35",
          },
          body: JSON.stringify({
            input: multiPrompt,
            outputMode: "image",
            requestedMode: "fal",
            idempotencyKey: "idem_sdk_timeout_35_002",
          }),
        })
      );
      const sdkTimeoutText = await sdkTimeoutRes.text();
      const sdkTimeoutMatch = sdkTimeoutText.match(/event: failure\ndata: (.+)\n/);
      assert.ok(sdkTimeoutMatch);
      assert.equal(JSON.parse(sdkTimeoutMatch[1]).code, "stream_timeout");
      assert.equal(JSON.parse(sdkTimeoutMatch[1]).recoverable, true);

      // Restore provider mock for status polling recovery (must NEVER trigger streamTurn again)
      cache.get(agentProviderFile).exports.getAgentProvider = async () => falProviderMock;
      const waitDelays = [];
      let messagesState = [
        { id: "u35", role: "user", text: multiPrompt },
        {
          id: "a35",
          role: "assistant",
          text: "Trying fallback models...",
          responseId: "resp_multi_35",
          status: "in_progress",
          pending: true,
          isMock: false,
          provider: "fal",
          model: "fal-agent-sdk",
          prompt: multiPrompt,
        },
      ];

      const outcome = await pollRecoveredResponse({
        responseId: failureData.responseId,
        requestedMode: "fal",
        getPollDelayMs: getProgressiveRecoveryDelayMs,
        fetchFn: async (url, init) => {
          assert.equal(init?.method, "GET");
          return statusGet(
            new Request(`https://example.vercel.app${String(url)}`, {
              method: "GET",
              headers: { cookie: sessionCookie, "x-forwarded-for": "198.51.100.35" },
            })
          );
        },
        waitFn: async (ms) => {
          waitDelays.push(ms);
          return true;
        },
        onSnapshot: (snap) => {
          messagesState = applySnapshotToMessages(messagesState, "a35", snap).messages;
        },
      });

      assert.equal(streamCallCount, 1, "Recovery must never invoke a second streamTurn");
      assert.equal(retrieveCallCount, 3, "Expected transient 5xx retry -> in_progress -> completed");
      assert.deepEqual(waitDelays, [4000, 4000]);
      assert.equal(outcome.status, "terminal");
      assert.equal(outcome.snapshotStatus, "completed");

      const finalMsg = messagesState[1];
      assert.equal(finalMsg.pending, false);
      assert.equal(finalMsg.status, "completed");
      assert.equal(finalMsg.errorText, undefined);
      const assets = extractSessionAssets(messagesState);
      assert.equal(assets.length, 1);
      assert.equal(assets[0].isMock, false);
      assert.equal(assets[0].media.url, "https://v3.fal.media/files/mock-test/observatory-gpt-image-2.jpg");

      // Confirm FeaturedStage, AssetDock, and History serialization retain the recovered artifact
      const { FeaturedStage } = loadTsModule("src/components/FeaturedStage.tsx");
      const { AssetDock } = loadTsModule("src/components/AssetDock.tsx");
      const stageHtml = renderToStaticMarkup(
        React.createElement(FeaturedStage, {
          assets,
          selectedAssetId: assets[0].id,
          busy: false,
          onSelectAsset: () => {},
          onInspectAsset: () => {},
          onReuseAsset: () => {},
        })
      );
      assert.match(stageHtml, /observatory-gpt-image-2\.jpg/);
      assert.match(stageHtml, /LIVE AI · fal-agent-sdk/);

      const dockHtml = renderToStaticMarkup(
        React.createElement(AssetDock, {
          open: true,
          assets,
          selectedAssetId: assets[0].id,
          onClose: () => {},
          onSelectAsset: () => {},
          onInspect: () => {},
          onReuseAsset: () => {},
          onNewCreation: () => {},
        })
      );
      assert.match(dockHtml, /Image \(Live AI\)/);
      assert.doesNotMatch(dockHtml, /Image \(Demo\)|Local Demo Asset/);

      const serialized = serializeSessions([
        {
          id: "sess_35",
          title: multiPrompt,
          conversationId: "conv_multi_35",
          updatedAt: Date.now(),
          messages: messagesState,
          isMock: false,
        },
      ]);
      const restored = deserializeSessions(serialized);
      assert.equal(extractSessionAssets(restored[0].messages).length, 1);
      assert.equal(getProgressiveRecoveryDelayMs(1), 4000);
      assert.equal(getProgressiveRecoveryDelayMs(5), 8000);
      assert.equal(getProgressiveRecoveryDelayMs(9), 12000);
    } finally {
      for (const [p, entry] of savedCache.entries()) {
        if (entry) cache.set(p, entry);
        else cache.delete(p);
      }
      globalThis.fetch = prevFetch;
      for (const [k, v] of Object.entries(prevEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  await test("36", "CreativeThread renders explicit Check status action alongside Retry for saved incomplete responses without misleading state", async () => {
    const nodeFs = require("node:fs");
    const nodePath = require("node:path");
    const React = require("react");
    const { renderToStaticMarkup } = require("react-dom/server");

    const { CreativeThread } = loadTsModule("src/components/CreativeThread.tsx");
    const incompleteHtml = renderToStaticMarkup(
      React.createElement(CreativeThread, {
        messages: [
          {
            id: "a36",
            role: "assistant",
            text: "Working on openai/gpt-image-2...",
            responseId: "resp_saved_36",
            status: "incomplete",
            pending: false,
            isMock: false,
            provider: "fal",
            prompt: "Observatory image",
            errorText: FINAL_RECOVERY_FAILURE_MESSAGE,
          },
        ],
        busy: false,
        notice: FINAL_RECOVERY_FAILURE_MESSAGE,
        selectedAssetId: null,
        hasFeaturedStage: false,
        scrollRef: { current: null },
        onSelectInspiration: () => {},
        onSubmitClarification: () => {},
        onSelectAsset: () => {},
        onInspectAsset: () => {},
        onReuseAsset: () => {},
        onRetryPrompt: () => {},
        onCheckStatus: () => {},
      })
    );
    assert.match(incompleteHtml, />Check status</);
    assert.match(incompleteHtml, />Retry</);

    // Reloaded localStorage session without errorText but unfinished responseId still exposes Check status
    const reloadedHtml = renderToStaticMarkup(
      React.createElement(CreativeThread, {
        messages: [
          {
            id: "a36_reloaded",
            role: "assistant",
            text: "Working...",
            responseId: "resp_saved_36",
            status: "in_progress",
            pending: false,
            isMock: false,
            provider: "fal",
            prompt: "Observatory image",
          },
        ],
        busy: false,
        notice: "",
        selectedAssetId: null,
        hasFeaturedStage: false,
        scrollRef: { current: null },
        onSelectInspiration: () => {},
        onSubmitClarification: () => {},
        onSelectAsset: () => {},
        onInspectAsset: () => {},
        onReuseAsset: () => {},
        onRetryPrompt: () => {},
        onCheckStatus: () => {},
      })
    );
    assert.match(reloadedHtml, /Generation still unfinished/);
    assert.match(reloadedHtml, />Check status</);

    const workspaceSource = nodeFs.readFileSync(
      nodePath.resolve(process.cwd(), "src/components/CreativeWorkspace.tsx"),
      "utf8"
    );
    assert.match(workspaceSource, /await reader\.cancel\(\)\.catch/);
    assert.match(workspaceSource, /before a response ID was received/);
    assert.match(workspaceSource, /async function checkExistingResponse/);
  });

  console.log(`PASSED ${results.length}/36 tests:`);
  for (const r of results) {
    console.log(`  [${r.status}] ${r.id}: ${r.name}`);
  }
}

runTests().catch((err) => {
  console.error("TEST SUITE FAILED:", err);
  process.exit(1);
});

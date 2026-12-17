// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Tarun Choudhary
// This file is part of webcompiler.online and is licensed under the GNU Affero
// General Public License, version 3 or (at your option) any later version.
// Full text: LICENSE in this folder. Third party components keep their own
// licences: see THIRD-PARTY.md.
// src/limits/policy.js
var POLICY_VERSION = "script-sync-v1-policy-1";
var LIMITS = Object.freeze({
  sourceChars: 32768,
  filenameChars: 256,
  stdoutChars: 32768,
  stderrChars: 32768,
  combinedOutputChars: 32768,
  consoleArgumentCount: 16,
  consoleCallCount: 1e3,
  errorNameChars: 80,
  errorMessageChars: 2048,
  errorStackChars: 4096,
  resultChars: 25e4,
  messageChars: 21e4,
  runtimeInfoChars: 80,
  streamChunkChars: 1024,
  streamMessageCount: 128,
  guestHeapBytes: 16777216,
  guestStackBytes: 524288,
  initializationTimeoutMs: 15e3,
  defaultExecutionTimeoutMs: 2e3,
  maxExecutionTimeoutMs: 5e3,
  recoveryTimeoutMs: 15e3
});

// src/api/errors.js
var ERROR_MESSAGES = Object.freeze({
  INVALID_REQUEST: "Invalid run request.",
  INPUT_LIMIT: "Run input exceeds an engine limit.",
  NOT_READY: "Engine is not ready.",
  BUSY: "Engine is busy.",
  DISPOSED: "Engine is disposed.",
  UNSUPPORTED_ENVIRONMENT: "Required browser runtime features are unavailable.",
  INITIALIZATION_FAILED: "Runtime initialization failed.",
  INITIALIZATION_TIMEOUT: "Runtime initialization timed out.",
  CANCELLED: "Execution was cancelled.",
  RESET: "Execution was reset.",
  EXECUTION_TIMEOUT: "Execution timed out.",
  RESOURCE_LIMIT: "A runtime resource limit was reached.",
  WORKER_FAILURE: "Execution Worker failed.",
  RUNTIME_FAILURE: "JavaScript runtime failed.",
  PROTOCOL_ERROR: "Runtime protocol failed validation.",
  RECOVERY_FAILED: "Runtime recovery failed.",
  RECOVERY_TIMEOUT: "Runtime recovery timed out."
});
var EngineError = class extends Error {
  constructor(code) {
    super(ERROR_MESSAGES[code] ?? ERROR_MESSAGES.RUNTIME_FAILURE);
    this.name = "EngineError";
    this.kind = "engine";
    this.code = code;
  }
};
function engineResult(code, stdout, stderr, durationMs, truncated = false) {
  return {
    status: "engine-error",
    stdout,
    stderr,
    durationMs,
    error: { kind: "engine", code, message: ERROR_MESSAGES[code] },
    truncated
  };
}

// src/security/validate.js
var isRecord = (value) => {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};
function exactKeys(value, keys) {
  if (!isRecord(value)) return false;
  const ownKeys = Reflect.ownKeys(value);
  return ownKeys.length === keys.length && keys.every((key) => Object.hasOwn(value, key) && Object.hasOwn(Object.getOwnPropertyDescriptor(value, key), "value"));
}
function validFilename(filename) {
  return typeof filename === "string" && filename.length > 0 && !/[\u0000-\u001f\u007f\u2028\u2029]/u.test(filename);
}
function validateRequest(request) {
  if (!isRecord(request)) throw new EngineError("INVALID_REQUEST");
  const descriptors = Object.getOwnPropertyDescriptors(request);
  const fields = Reflect.ownKeys(descriptors);
  if (!Object.hasOwn(descriptors, "source") || fields.some((key) => typeof key !== "string" || !["source", "filename", "timeoutMs", "interactive"].includes(key) || !Object.hasOwn(descriptors[key], "value"))) throw new EngineError("INVALID_REQUEST");
  const source = descriptors.source.value;
  const filename = Object.hasOwn(descriptors, "filename") ? descriptors.filename.value : "input.js";
  const timeoutMs = Object.hasOwn(descriptors, "timeoutMs") ? descriptors.timeoutMs.value : LIMITS.defaultExecutionTimeoutMs;
  if (typeof source !== "string" || typeof filename !== "string")
    throw new EngineError("INVALID_REQUEST");
  if (source.length > LIMITS.sourceChars || filename.length > LIMITS.filenameChars)
    throw new EngineError("INPUT_LIMIT");
  if (source.includes("\0") || !validFilename(filename) || !Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > LIMITS.maxExecutionTimeoutMs)
    throw new EngineError("INVALID_REQUEST");
  let interactive;
  if (Object.hasOwn(descriptors, "interactive")) {
    const value = descriptors.interactive.value;
    // Live stdin: buffer is a SharedArrayBuffer ring (null = preloaded-only, no blocking);
    // stdin is fed before any live input; onStream receives live output chunks.
    if (!isRecord(value) || !(value.buffer === null || typeof SharedArrayBuffer === "function" && value.buffer instanceof SharedArrayBuffer) || value.buffer && value.buffer.byteLength < 20 || value.stdin !== void 0 && (typeof value.stdin !== "string" || value.stdin.length > LIMITS.sourceChars) || value.onStream !== void 0 && typeof value.onStream !== "function")
      throw new EngineError("INVALID_REQUEST");
    interactive = Object.freeze({ buffer: value.buffer, stdin: value.stdin ?? "", onStream: value.onStream });
  }
  return Object.freeze({ source, filename, timeoutMs, interactive });
}

// src/execution/protocol.js
var PROTOCOL_VERSION = 1;
var RUNTIME_INFO = Object.freeze({
  runtimeName: "QuickJS",
  runtimeVersion: "2025-09-13",
  bindingVersion: "0.32.0",
  variant: "wasmfile-release-sync",
  executionProfile: "script-sync-v1",
  policyVersion: POLICY_VERSION
});
var positiveId = (n) => Number.isSafeInteger(n) && n > 0;
var nonnegative = (n) => Number.isSafeInteger(n) && n >= 0;
function encode(generation, requestId, op, type, payload) {
  const message = JSON.stringify({ protocolVersion: PROTOCOL_VERSION, generation, requestId, op, type, payload });
  if (message.length > LIMITS.messageChars) throw new Error("message limit");
  return message;
}
function decode(raw) {
  if (typeof raw !== "string" || raw.length > LIMITS.messageChars) return null;
  try {
    const message = JSON.parse(raw);
    if (!exactKeys(message, ["protocolVersion", "generation", "requestId", "op", "type", "payload"]) || message.protocolVersion !== PROTOCOL_VERSION || !positiveId(message.generation) || !positiveId(message.requestId)) return null;
    return message;
  } catch {
    return null;
  }
}
function validReady(payload) {
  return exactKeys(payload, Object.keys(RUNTIME_INFO)) && Object.keys(RUNTIME_INFO).every((key) => typeof payload[key] === "string" && payload[key].length <= LIMITS.runtimeInfoChars && payload[key] === RUNTIME_INFO[key]);
}
function validStream(payload) {
  return exactKeys(payload, ["sequence", "channel", "text"]) && positiveId(payload.sequence) && ["stdout", "stderr"].includes(payload.channel) && typeof payload.text === "string" && payload.text.length > 0 && payload.text.length <= LIMITS.streamChunkChars;
}
function validResult(payload, filename) {
  if (!exactKeys(payload, ["status", "error", "truncated", "lastSequence", "stdoutChars", "stderrChars"]) || !["ok", "program-error", "engine-error"].includes(payload.status) || typeof payload.truncated !== "boolean" || !nonnegative(payload.lastSequence) || !nonnegative(payload.stdoutChars) || !nonnegative(payload.stderrChars)) return false;
  if (payload.status === "ok") return payload.error === null;
  if (payload.status === "engine-error") return exactKeys(payload.error, ["kind", "code"]) && payload.error.kind === "engine" && ["EXECUTION_TIMEOUT", "RESOURCE_LIMIT", "RUNTIME_FAILURE"].includes(payload.error.code);
  const e = payload.error;
  return exactKeys(e, ["kind", "name", "message", "stack", "filename"]) && e.kind === "program" && typeof e.name === "string" && e.name.length <= LIMITS.errorNameChars && typeof e.message === "string" && e.message.length <= LIMITS.errorMessageChars && (e.stack === null || typeof e.stack === "string" && e.stack.length <= LIMITS.errorStackChars) && e.filename === filename;
}

// src/lifecycle/controller.js
var deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};
var now = () => performance.now();
var EngineController = class {
  #state = "created";
  #worker = null;
  #generation = 0;
  #requestId = 0;
  #boot = null;
  #run = null;
  #workerUrl;
  constructor(workerUrl) {
    this.#workerUrl = workerUrl;
  }
  getState() {
    return this.#state;
  }
  isReady() {
    return this.#state === "ready";
  }
  isBusy() {
    return this.#state === "busy";
  }
  getRuntimeInfo() {
    return Object.freeze({
      engineVersion: "0.1.0",
      ...RUNTIME_INFO,
      initialized: this.#state === "ready" || this.#state === "busy",
      capabilities: Object.freeze({
        script: true,
        boundedConsole: true,
        dom: false,
        network: false,
        storage: false,
        modules: false,
        asyncJobs: false,
        persistentState: false,
        analysis: false
      }),
      limits: Object.freeze({ ...LIMITS })
    });
  }
  #nextId() {
    if (this.#requestId >= Number.MAX_SAFE_INTEGER - 1 || this.#generation >= Number.MAX_SAFE_INTEGER - 1)
      throw new EngineError("RUNTIME_FAILURE");
    return ++this.#requestId;
  }
  #revoke() {
    const worker = this.#worker;
    this.#worker = null;
    if (worker) {
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
      try {
        worker.terminate();
      } catch {
      }
    }
  }
  #startBoot(recovery) {
    this.#state = recovery ? "recovering" : "initializing";
    const d = deferred();
    let requestId;
    try {
      requestId = this.#nextId();
    } catch (error) {
      this.#state = "failed";
      d.reject(error);
      d.promise.catch(() => {
      });
      return d.promise;
    }
    const generation = ++this.#generation;
    const boot = {
      d,
      generation,
      requestId,
      recovery,
      timer: null,
      deadline: now() + (recovery ? LIMITS.recoveryTimeoutMs : LIMITS.initializationTimeoutMs)
    };
    this.#boot = boot;
    const timeout = recovery ? LIMITS.recoveryTimeoutMs : LIMITS.initializationTimeoutMs;
    boot.timer = setTimeout(() => this.#bootFailure(boot, recovery ? "RECOVERY_TIMEOUT" : "INITIALIZATION_TIMEOUT"), timeout);
    try {
      if (typeof Worker !== "function" || typeof WebAssembly !== "object") throw new EngineError("UNSUPPORTED_ENVIRONMENT");
      const worker = new Worker(this.#workerUrl, { type: "module" });
      this.#worker = worker;
      worker.onmessage = (event) => this.#onMessage(worker, generation, event);
      worker.onerror = (event) => {
        event.preventDefault?.();
        this.#onWorkerFailure(worker, generation);
      };
      worker.onmessageerror = () => this.#onWorkerFailure(worker, generation);
      worker.postMessage(encode(
        generation,
        requestId,
        "initialize",
        "init",
        { policyVersion: RUNTIME_INFO.policyVersion, limits: { ...LIMITS } }
      ));
    } catch (error) {
      this.#bootFailure(boot, error instanceof EngineError ? error.code : recovery ? "RECOVERY_FAILED" : "INITIALIZATION_FAILED");
    }
    d.promise.catch(() => {
    });
    return d.promise;
  }
  #bootFailure(boot, code) {
    if (this.#boot !== boot || this.#state === "disposed") return;
    clearTimeout(boot.timer);
    this.#boot = null;
    this.#revoke();
    this.#state = "failed";
    boot.d.reject(new EngineError(code));
  }
  async initialize() {
    if (this.#state === "disposed") throw new EngineError("DISPOSED");
    if (this.#state === "ready" || this.#state === "busy") return;
    if (this.#boot) return this.#boot.d.promise;
    return this.#startBoot(false);
  }
  run(request) {
    if (this.#state === "disposed") return Promise.reject(new EngineError("DISPOSED"));
    let validated;
    try {
      validated = validateRequest(request);
    } catch (error) {
      return Promise.reject(error);
    }
    if (this.#state === "busy") return Promise.reject(new EngineError("BUSY"));
    if (this.#state !== "ready") return Promise.reject(new EngineError("NOT_READY"));
    let requestId;
    try {
      requestId = this.#nextId();
    } catch (error) {
      return Promise.reject(error);
    }
    const d = deferred();
    const run = {
      d,
      requestId,
      generation: this.#generation,
      started: now(),
      deadline: 0,
      timer: null,
      filename: validated.filename,
      timeoutMs: validated.timeoutMs,
      stdout: "",
      stderr: "",
      sequence: 0,
      truncated: false,
      onStream: validated.interactive?.onStream ?? null
    };
    // Interactive runs carry no execution deadline: the program may wait for
    // live input. Stop/cancel still terminates the Worker. Preloaded-only
    // mode (buffer null) keeps the normal deadline since it never blocks.
    const blocking = validated.interactive && validated.interactive.buffer !== null;
    run.deadline = blocking ? Number.POSITIVE_INFINITY : run.started + validated.timeoutMs;
    this.#run = run;
    this.#state = "busy";
    if (!blocking) run.timer = setTimeout(() => this.#failRun(run, "EXECUTION_TIMEOUT"), validated.timeoutMs);
    try {
      if (validated.interactive) {
        this.#worker.postMessage({ kind: "stdin-ring", buffer: validated.interactive.buffer, stdin: validated.interactive.stdin });
      }
      this.#worker.postMessage(encode(
        run.generation,
        requestId,
        "run",
        "run",
        { source: validated.source, filename: validated.filename, executionBudgetMs: validated.timeoutMs, ...blocking ? { interactive: true } : {} }
      ));
    } catch {
      this.#failRun(run, "WORKER_FAILURE");
    }
    return d.promise;
  }
  #settleRun(run, result) {
    if (this.#run !== run) return;
    clearTimeout(run.timer);
    this.#run = null;
    run.d.resolve(result);
  }
  #failRun(run, code) {
    if (this.#run !== run || this.#state === "disposed") return;
    const result = engineResult(code, run.stdout, run.stderr, Math.max(0, now() - run.started), run.truncated);
    this.#revoke();
    this.#settleRun(run, result);
    return this.#startBoot(true);
  }
  #onWorkerFailure(worker, generation) {
    if (worker !== this.#worker || generation !== this.#generation || this.#state === "disposed") return;
    if (this.#boot) return this.#bootFailure(
      this.#boot,
      this.#boot.recovery ? "RECOVERY_FAILED" : "INITIALIZATION_FAILED"
    );
    if (this.#run) return this.#failRun(this.#run, "WORKER_FAILURE");
    this.#revoke();
    this.#startBoot(true);
  }
  #protocolFailure() {
    if (this.#boot) return this.#bootFailure(
      this.#boot,
      this.#boot.recovery ? "RECOVERY_FAILED" : "INITIALIZATION_FAILED"
    );
    if (this.#run) return this.#failRun(this.#run, "PROTOCOL_ERROR");
    this.#revoke();
    this.#startBoot(true);
  }
  #onMessage(worker, generation, event) {
    if (worker !== this.#worker || generation !== this.#generation || this.#state === "disposed") return;
    try {
      if (event.ports?.length) return this.#protocolFailure();
      const message = decode(event.data);
      if (!message) return this.#protocolFailure();
      const current = this.#boot ?? this.#run;
      if (message.generation < generation) return;
      if (message.generation > generation) return this.#protocolFailure();
      if (message.requestId < (current?.requestId ?? this.#requestId) || !current && message.requestId === this.#requestId) return;
      if (!current || message.requestId !== current.requestId) return this.#protocolFailure();
      if (this.#boot) {
        if (now() >= this.#boot.deadline) return this.#bootFailure(
          this.#boot,
          this.#boot.recovery ? "RECOVERY_TIMEOUT" : "INITIALIZATION_TIMEOUT"
        );
        if (message.op !== "initialize" || message.type !== "ready" || !validReady(message.payload))
          return this.#protocolFailure();
        clearTimeout(this.#boot.timer);
        const boot = this.#boot;
        this.#boot = null;
        this.#state = "ready";
        boot.d.resolve();
        return;
      }
      const run = this.#run;
      if (now() >= run.deadline) return this.#failRun(run, "EXECUTION_TIMEOUT");
      if (message.op !== "run") return this.#protocolFailure();
      if (message.type === "stream") {
        const p2 = message.payload;
        if (!validStream(p2) || p2.sequence !== run.sequence + 1 || p2.sequence > LIMITS.streamMessageCount || run[p2.channel].length + p2.text.length > LIMITS[`${p2.channel}Chars`] || run.stdout.length + run.stderr.length + p2.text.length > LIMITS.combinedOutputChars)
          return this.#protocolFailure();
        run[p2.channel] += p2.text;
        run.sequence = p2.sequence;
        if (run.onStream) {
          try {
            run.onStream(p2.channel, p2.text);
          } catch {
          }
        }
        return;
      }
      if (message.type === "fatal") {
        if (!message.payload || !["INITIALIZATION_FAILED", "RESOURCE_LIMIT", "RUNTIME_FAILURE", "PROTOCOL_ERROR"].includes(message.payload.code) || Object.keys(message.payload).length !== 1) return this.#protocolFailure();
        return this.#failRun(run, message.payload.code);
      }
      if (message.type !== "result" || !validResult(message.payload, run.filename)) return this.#protocolFailure();
      const p = message.payload;
      if (p.lastSequence !== run.sequence || p.stdoutChars !== run.stdout.length || p.stderrChars !== run.stderr.length) return this.#protocolFailure();
      if (p.status === "engine-error") {
        run.truncated = p.truncated;
        return this.#failRun(run, p.error.code);
      }
      const result = {
        status: p.status,
        stdout: run.stdout,
        stderr: run.stderr,
        durationMs: Math.max(0, now() - run.started),
        error: p.error,
        truncated: run.truncated || p.truncated
      };
      if (JSON.stringify(result).length > LIMITS.resultChars) return this.#protocolFailure();
      this.#settleRun(run, result);
      this.#state = "ready";
    } catch {
      this.#protocolFailure();
    }
  }
  async cancel() {
    if (this.#state === "disposed") throw new EngineError("DISPOSED");
    if (this.#boot?.recovery) return this.#boot.d.promise;
    if (!this.#run) return;
    return this.#failRun(this.#run, "CANCELLED");
  }
  async reset() {
    if (this.#state === "disposed") throw new EngineError("DISPOSED");
    if (this.#boot?.recovery) return this.#boot.d.promise;
    if (this.#boot) {
      const boot = this.#boot;
      clearTimeout(boot.timer);
      this.#boot = null;
      this.#revoke();
      boot.d.reject(new EngineError("RESET"));
      return this.#startBoot(true);
    }
    if (this.#run) {
      return this.#failRun(this.#run, "RESET");
    }
    this.#revoke();
    return this.#startBoot(this.#state === "ready");
  }
  dispose() {
    if (this.#state === "disposed") return;
    const boot = this.#boot;
    const run = this.#run;
    this.#state = "disposed";
    this.#boot = null;
    this.#run = null;
    if (boot) clearTimeout(boot.timer);
    if (run) clearTimeout(run.timer);
    this.#revoke();
    if (boot) boot.d.reject(new EngineError("DISPOSED"));
    if (run) run.d.resolve(engineResult(
      "DISPOSED",
      run.stdout,
      run.stderr,
      Math.max(0, now() - run.started),
      run.truncated
    ));
  }
};

// src/index.js
var JavaScriptEngine = class {
  #controller = new EngineController(new URL("./worker.js", import.meta.url));
  initialize() {
    return this.#controller.initialize();
  }
  run(request) {
    return this.#controller.run(request);
  }
  cancel() {
    return this.#controller.cancel();
  }
  reset() {
    return this.#controller.reset();
  }
  dispose() {
    this.#controller.dispose();
  }
  isReady() {
    return this.#controller.isReady();
  }
  isBusy() {
    return this.#controller.isBusy();
  }
  getState() {
    return this.#controller.getState();
  }
  getRuntimeInfo() {
    return this.#controller.getRuntimeInfo();
  }
};
export {
  EngineError,
  JavaScriptEngine
};

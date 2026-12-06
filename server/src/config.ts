const int = (name: string, def: number) => {
  const v = process.env[name];
  const n = v ? Number(v) : def;
  if (!Number.isFinite(n) || n <= 0) throw new Error(`${name} must be a positive number`);
  return n;
};

export type Config = ReturnType<typeof loadConfig>;

export function loadConfig() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY is required (set it in the environment)");
  return {
    apiKey,
    liveModel: process.env.GEMINI_LIVE_MODEL || "gemini-3.8-live",
    textModel: process.env.GEMINI_TEXT_MODEL || "gemini-3.5-flash-lite",
    port: int("PORT", 8787),
    dataDir: process.env.DATA_DIR || "./data",
    maxCallSeconds: int("MAX_CALL_SECONDS", 180),
    maxConcurrentCalls: int("MAX_CONCURRENT_CALLS", 4),
    callsPerIpPerHour: int("CALLS_PER_IP_PER_HOUR", 8),
  };
}

import {
  GoogleGenAI,
  type Content,
  type FunctionCall,
  type FunctionCallingConfigMode,
} from "@google/genai";
import { z } from "zod";
import { getServerEnv, isGeminiConfigured } from "@/config/env";
import {
  buildChatStructuredSynthesisPrompt,
  buildChatUserPrompt,
  buildCommunityPlanPrompt,
  buildDailyPlanPrompt,
  buildImpactExplainPrompt,
  buildIndoorCoachPrompt,
  buildSustainabilityPrompt,
  getVayuAgentSystemInstruction,
  getVayuSystemInstruction,
} from "@/lib/ai/prompts";
import {
  applyChatSafetyPolicy,
  applyCommunitySafetyPolicy,
  applyDailyPlanSafetyPolicy,
  applyImpactExplainSafetyPolicy,
  applyIndoorSafetyPolicy,
  applySustainabilitySafetyPolicy,
  type CityEvidenceCheckInput,
  type SafetyValidationReport,
} from "@/lib/ai/safety";
import {
  aiChatResponseSchema,
  aiCommunityPlanResponseSchema,
  aiDailyPlanResponseSchema,
  aiImpactExplainResponseSchema,
  aiIndoorAirResponseSchema,
  aiSustainabilityResponseSchema,
  type AiChatResponse,
  type AiCommunityPlanResponse,
  type AiDailyPlanResponse,
  type AiImpactExplainResponse,
  type AiIndoorAirResponse,
  type AiSustainabilityResponse,
  type ProactiveDigestInput,
  type ToolExecutionRecord,
} from "@/lib/ai/schemas";
import {
  executeToolCallsBatch,
  findMissingComparisonCities,
  MAX_AGENT_TOOL_CALLS,
  MAX_AGENT_TOOL_ROUNDS,
  type SingleToolExecutionOutcome,
  type ToolExecutionDependencies,
  VAYU_GEMINI_TOOL_DECLARATIONS,
} from "@/lib/ai/tools";
import type { GeminiAirQualityContext } from "@/lib/air-quality/gemini-context";
import { dedupeInflight } from "@/lib/cache/memory-cache";
import { buildIndoorAirIntelligenceBundle } from "@/lib/air-quality/indoor-intelligence";
import type {
  AirQualityForecast,
  BudgetTier,
  CookingPractice,
  FamilyProfile,
  GeoLocation,
  IndoorPollutionSourceKey,
  Locale,
  RoomSizeCategory,
  TransportComparisonResult,
  VentilationPreference,
} from "@/types/domain";

export type AiErrorCode =
  | "UNCONFIGURED"
  | "AI_DISABLED"
  | "INVALID_API_KEY"
  | "QUOTA_EXCEEDED"
  | "MODEL_UNAVAILABLE"
  | "RATE_LIMITED"
  | "TIMEOUT"
  | "VALIDATION_ERROR"
  | "AGENT_BUDGET_EXCEEDED"
  | "UPSTREAM_ERROR";

export interface AiUsageInfo {
  promptTokens?: number;
  candidatesTokens?: number;
  totalTokens?: number;
}

export interface GeminiExecutionResult<T> {
  ok: boolean;
  data: T | null;
  aiGenerated: boolean;
  modelUsed?: string;
  latencyMs: number;
  usage?: AiUsageInfo;
  safety?: SafetyValidationReport;
  toolsUsed?: ToolExecutionRecord[];
  errorCode?: AiErrorCode;
  message?: string;
}

const GEMINI_TIMEOUT_MS = 18_000;
const AGENT_OVERALL_DEADLINE_MS = 26_000;
const MAX_CONCURRENT_GEMINI_CALLS = 4;
let activeGeminiCalls = 0;

function redactSecrets(message: string): string {
  let sanitized = message;
  const configuredKey = process.env.GEMINI_API_KEY?.trim();
  if (configuredKey && configuredKey.length >= 8) {
    sanitized = sanitized.split(configuredKey).join("[REDACTED_KEY]");
  }
  return sanitized
    .replace(/AIza[0-9A-Za-z_-]{15,}/g, "[REDACTED_KEY]")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
    .replace(/([?&]key=)[^&\s"']+/gi, "$1[REDACTED_KEY]")
    .replace(/(x-goog-api-key["':\s=]+)[A-Za-z0-9._-]{8,}/gi, "$1[REDACTED_KEY]");
}

class InternalTurnTimeoutError extends Error {
  constructor(message = "Gemini turn timed out.") {
    super(message);
    this.name = "InternalTurnTimeoutError";
  }
}

const PERMANENT_NON_RETRYABLE_CODES = new Set<AiErrorCode>([
  "INVALID_API_KEY",
  "QUOTA_EXCEEDED",
  "VALIDATION_ERROR",
  "AI_DISABLED",
  "UNCONFIGURED",
]);

function classifyGeminiError(
  err: unknown,
  externalAborted: boolean = false
): {
  code: AiErrorCode;
  message: string;
  retryable: boolean;
} {
  if (err instanceof InternalTurnTimeoutError) {
    return {
      code: "TIMEOUT",
      message: "Gemini request timed out. Please retry.",
      retryable: !externalAborted,
    };
  }

  const rawMsg = redactSecrets(
    err instanceof Error ? err.message : String(err ?? "Unknown Gemini error")
  );
  const lower = rawMsg.toLowerCase();

  if (err instanceof Error && err.name === "AbortError") {
    return {
      code: "TIMEOUT",
      message: "Gemini request timed out. Please retry.",
      retryable: false,
    };
  }

  if (
    lower.includes("api_key_invalid") ||
    lower.includes("api key not valid") ||
    lower.includes("permission_denied") ||
    lower.includes("permission denied") ||
    lower.includes("unauthorized") ||
    lower.includes("401") ||
    lower.includes("403")
  ) {
    return {
      code: "INVALID_API_KEY",
      message:
        "Gemini API credentials were rejected. Please verify GEMINI_API_KEY in server configuration.",
      retryable: false,
    };
  }

  if (
    lower.includes("quota") ||
    lower.includes("resource_exhausted") ||
    lower.includes("429")
  ) {
    return {
      code: "QUOTA_EXCEEDED",
      message:
        "Gemini API rate limit or quota reached. Please wait briefly before trying again.",
      retryable: false,
    };
  }

  if (
    lower.includes("not found") ||
    lower.includes("404") ||
    (lower.includes("model") && lower.includes("not supported"))
  ) {
    return {
      code: "MODEL_UNAVAILABLE",
      message:
        "The configured Gemini model is unavailable for this API key/project. Consider switching GEMINI_MODEL (e.g. gemini-3.1-flash-lite or gemini-3.5-flash-lite).",
      retryable: false,
    };
  }

  if (
    lower.includes("invalid_argument") ||
    (lower.includes("400") && lower.includes("invalid"))
  ) {
    return {
      code: "VALIDATION_ERROR",
      message: "Gemini request parameters were rejected cleanly.",
      retryable: false,
    };
  }

  return {
    code: "UPSTREAM_ERROR",
    message: "Gemini service is temporarily unavailable.",
    retryable: true,
  };
}

async function waitRetryBackoff(params: {
  retryNumber: number;
  baseDelayMs?: number;
  signal?: AbortSignal;
  remainingBudgetMs?: number;
}): Promise<boolean> {
  if (params.signal?.aborted) return false;
  const base = params.baseDelayMs ?? 150;
  if (base <= 0) return true;
  if (
    params.remainingBudgetMs !== undefined &&
    params.remainingBudgetMs < base + 700
  ) {
    return false;
  }

  const delayMs = Math.min(450, Math.round(base * 2 ** Math.max(0, params.retryNumber - 1)));
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      params.signal?.removeEventListener("abort", onAbort);
      resolve();
    }, delayMs);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    params.signal?.addEventListener("abort", onAbort, { once: true });
  });
  return !params.signal?.aborted;
}

const DEFAULT_FLASH_FALLBACKS = [
  "gemini-3.1-flash-lite",
  "gemini-3.5-flash-lite",
] as const;

interface CandidateTurnOptions {
  ai: GoogleGenAI;
  model: string;
  contents: string | Content[];
  config: Record<string, unknown>;
  signal?: AbortSignal;
  timeoutMs: number;
}

async function callGenerateContentWithTimeout(
  opts: CandidateTurnOptions
): Promise<{
  response: Awaited<ReturnType<GoogleGenAI["models"]["generateContent"]>>;
}> {
  const controller = new AbortController();
  let timedOutLocally = false;
  const timer = setTimeout(() => {
    timedOutLocally = true;
    controller.abort();
  }, Math.max(10, opts.timeoutMs));
  const onExternalAbort = () => controller.abort();

  if (opts.signal) {
    if (opts.signal.aborted) {
      clearTimeout(timer);
      const abortErr = new Error("Request cancelled.");
      abortErr.name = "AbortError";
      throw abortErr;
    }
    opts.signal.addEventListener("abort", onExternalAbort, { once: true });
  }

  try {
    const response = await opts.ai.models.generateContent({
      model: opts.model,
      contents: opts.contents,
      config: {
        ...opts.config,
        abortSignal: controller.signal,
      },
    });
    return { response };
  } catch (err) {
    if (
      timedOutLocally &&
      !opts.signal?.aborted &&
      err instanceof Error &&
      err.name === "AbortError"
    ) {
      throw new InternalTurnTimeoutError();
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (opts.signal) {
      opts.signal.removeEventListener("abort", onExternalAbort);
    }
  }
}

function mergeUsageInfo(
  a?: AiUsageInfo,
  b?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
  }
): AiUsageInfo | undefined {
  if (!a && !b) return undefined;
  const promptTokens = (a?.promptTokens ?? 0) + (b?.promptTokenCount ?? 0);
  const candidatesTokens =
    (a?.candidatesTokens ?? 0) + (b?.candidatesTokenCount ?? 0);
  const totalTokens = (a?.totalTokens ?? 0) + (b?.totalTokenCount ?? 0);
  if (promptTokens === 0 && candidatesTokens === 0 && totalTokens === 0) {
    return a;
  }
  return {
    promptTokens: promptTokens || undefined,
    candidatesTokens: candidatesTokens || undefined,
    totalTokens: totalTokens || undefined,
  };
}

async function executeStructuredSynthesis<T>(params: {
  ai: GoogleGenAI;
  env: ReturnType<typeof getServerEnv>;
  startedAt: number;
  schema: z.ZodType<T>;
  systemInstruction: string;
  userPrompt: string;
  maxOutputTokens?: number;
  signal?: AbortSignal;
  fallbackModels?: string[];
  hasCustomClientFactory: boolean;
  turnTimeoutMs?: number;
  deadlineAtMs?: number;
  retryDelayMs?: number;
}): Promise<GeminiExecutionResult<T>> {
  const jsonSchema = z.toJSONSchema(params.schema);
  const candidateModels = Array.from(
    new Set([
      params.env.GEMINI_MODEL,
      ...(params.fallbackModels ??
        (params.hasCustomClientFactory ? [] : DEFAULT_FLASH_FALLBACKS)),
    ])
  );
  let lastValidationError: string | null = null;
  let modelIndex = 0;
  let transientRetries = 0;
  let validationRetries = 0;
  const maxTotalAttempts = candidateModels.length + 3;

  for (let attempt = 0; attempt < maxTotalAttempts; attempt++) {
    const activeModel = candidateModels[modelIndex] ?? params.env.GEMINI_MODEL;
    if (params.signal?.aborted) {
      return {
        ok: false,
        data: null,
        aiGenerated: false,
        modelUsed: activeModel,
        latencyMs: Date.now() - params.startedAt,
        errorCode: "TIMEOUT",
        message: "Request cancelled.",
      };
    }

    const baseTimeout = params.turnTimeoutMs ?? GEMINI_TIMEOUT_MS;
    const remainingBudget = params.deadlineAtMs
      ? Math.max(10, params.deadlineAtMs - Date.now())
      : baseTimeout;

    const promptText =
      lastValidationError === null
        ? params.userPrompt
        : `${params.userPrompt}\n\nCORRECTIVE RETRY: Your previous JSON failed schema validation (${lastValidationError}). Return strictly valid JSON matching the schema.`;

    try {
      const { response } = await callGenerateContentWithTimeout({
        ai: params.ai,
        model: activeModel,
        contents: promptText,
        timeoutMs: Math.min(baseTimeout, remainingBudget),
        signal: params.signal,
        config: {
          systemInstruction: params.systemInstruction,
          responseMimeType: "application/json",
          responseJsonSchema: jsonSchema,
          temperature: 0.25,
          maxOutputTokens: params.maxOutputTokens ?? 1600,
        },
      });

      const rawText = response.text?.trim() ?? "";
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawText);
      } catch {
        lastValidationError = "Response was not valid JSON.";
        validationRetries += 1;
        if (validationRetries >= 2) break;
        continue;
      }

      const validated = params.schema.safeParse(parsedJson);
      if (!validated.success) {
        lastValidationError =
          validated.error.issues[0]?.message ?? "Schema mismatch";
        validationRetries += 1;
        if (validationRetries >= 2) break;
        continue;
      }

      return {
        ok: true,
        data: validated.data,
        aiGenerated: true,
        modelUsed: activeModel,
        latencyMs: Date.now() - params.startedAt,
        usage: response.usageMetadata
          ? {
              promptTokens: response.usageMetadata.promptTokenCount,
              candidatesTokens: response.usageMetadata.candidatesTokenCount,
              totalTokens: response.usageMetadata.totalTokenCount,
            }
          : undefined,
      };
    } catch (err) {
      const classified = classifyGeminiError(err, Boolean(params.signal?.aborted));
      if (PERMANENT_NON_RETRYABLE_CODES.has(classified.code) || params.signal?.aborted) {
        return {
          ok: false,
          data: null,
          aiGenerated: false,
          modelUsed: activeModel,
          latencyMs: Date.now() - params.startedAt,
          errorCode: classified.code,
          message: classified.message,
        };
      }

      if (
        classified.code === "MODEL_UNAVAILABLE" &&
        modelIndex + 1 < candidateModels.length
      ) {
        modelIndex += 1;
        continue;
      }

      const remainingAfterErr = params.deadlineAtMs
        ? Math.max(0, params.deadlineAtMs - Date.now())
        : baseTimeout;

      if (classified.retryable && transientRetries < 2) {
        transientRetries += 1;
        if (modelIndex + 1 < candidateModels.length) {
          modelIndex += 1;
        }
        const canContinue = await waitRetryBackoff({
          retryNumber: transientRetries,
          baseDelayMs: params.retryDelayMs,
          signal: params.signal,
          remainingBudgetMs: remainingAfterErr,
        });
        if (canContinue) continue;
      }

      return {
        ok: false,
        data: null,
        aiGenerated: false,
        modelUsed: activeModel,
        latencyMs: Date.now() - params.startedAt,
        errorCode: classified.code,
        message: classified.message,
      };
    }
  }

  return {
    ok: false,
    data: null,
    aiGenerated: false,
    modelUsed: params.env.GEMINI_MODEL,
    latencyMs: Date.now() - params.startedAt,
    errorCode: "VALIDATION_ERROR",
    message:
      "Gemini output could not be validated against the required safety schema.",
  };
}

export async function generateStructuredWithGemini<T>(params: {
  schema: z.ZodType<T>;
  systemInstruction: string;
  userPrompt: string;
  maxOutputTokens?: number;
  dedupeKey?: string;
  signal?: AbortSignal;
  clientFactory?: (apiKey: string) => GoogleGenAI;
  fallbackModels?: string[];
  deadlineAtMs?: number;
  retryDelayMs?: number;
}): Promise<GeminiExecutionResult<T>> {
  const startedAt = Date.now();
  const env = getServerEnv();

  if (!env.GEMINI_AI_ENABLED) {
    return {
      ok: false,
      data: null,
      aiGenerated: false,
      latencyMs: Date.now() - startedAt,
      errorCode: "AI_DISABLED",
      message: "AI features are currently disabled by server configuration.",
    };
  }

  if (!isGeminiConfigured() || !env.GEMINI_API_KEY) {
    return {
      ok: false,
      data: null,
      aiGenerated: false,
      latencyMs: Date.now() - startedAt,
      errorCode: "UNCONFIGURED",
      message:
        "GEMINI_API_KEY is not configured on the server. Add a valid key in .env.local to enable genuine Gemini AI.",
    };
  }

  if (activeGeminiCalls >= MAX_CONCURRENT_GEMINI_CALLS) {
    return {
      ok: false,
      data: null,
      aiGenerated: false,
      latencyMs: Date.now() - startedAt,
      errorCode: "RATE_LIMITED",
      message: "Server AI concurrency limit reached. Please retry in a moment.",
    };
  }

  const execute = async (): Promise<GeminiExecutionResult<T>> => {
    activeGeminiCalls += 1;
    const ai = params.clientFactory
      ? params.clientFactory(env.GEMINI_API_KEY as string)
      : new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });

    try {
      return await executeStructuredSynthesis({
        ai,
        env,
        startedAt,
        schema: params.schema,
        systemInstruction: params.systemInstruction,
        userPrompt: params.userPrompt,
        maxOutputTokens: params.maxOutputTokens,
        signal: params.signal,
        fallbackModels: params.fallbackModels,
        hasCustomClientFactory: Boolean(params.clientFactory),
        deadlineAtMs: params.deadlineAtMs,
        retryDelayMs: params.retryDelayMs,
      });
    } finally {
      activeGeminiCalls = Math.max(0, activeGeminiCalls - 1);
    }
  };

  if (params.dedupeKey) {
    return dedupeInflight(params.dedupeKey, execute);
  }
  return execute();
}

function extractFunctionCallsFromResponse(
  response: Awaited<ReturnType<GoogleGenAI["models"]["generateContent"]>>
): FunctionCall[] {
  if (response.functionCalls && response.functionCalls.length > 0) {
    return response.functionCalls;
  }
  const parts = response.candidates?.[0]?.content?.parts;
  if (!parts) return [];
  return parts
    .map((part) => part.functionCall)
    .filter((fc): fc is FunctionCall => Boolean(fc && typeof fc.name === "string"));
}

function extractTextFromResponse(
  response: Awaited<ReturnType<GoogleGenAI["models"]["generateContent"]>>
): string {
  if (typeof response.text === "string" && response.text.trim()) {
    return response.text.trim();
  }
  const parts = response.candidates?.[0]?.content?.parts ?? [];
  return parts
    .map((p) => (p.thought ? "" : p.text ?? ""))
    .join("")
    .trim();
}

export interface RunGeminiChatParams {
  context: GeminiAirQualityContext;
  message: string;
  history: { role: "user" | "assistant"; content: string }[];
  locale: Locale;
  location?: GeoLocation;
  forecast?: AirQualityForecast;
  profile?: FamilyProfile;
  proactiveDigest?: ProactiveDigestInput;
  signal?: AbortSignal;
  clientFactory?: (apiKey: string) => GoogleGenAI;
  fallbackModels?: string[];
  toolDeps?: ToolExecutionDependencies;
  agentTimeoutMs?: number;
  turnTimeoutMs?: number;
  toolTimeoutMs?: number;
  retryDelayMs?: number;
}

/**
 * Runs Vayu AI's bounded multi-step Gemini agent (`max 3` tool rounds, `max 5`
 * total tool executions), performing manual allowlisted dispatch and terminating
 * in a dedicated structured JSON synthesis + deterministic safety validation step.
 */
export async function runGeminiChat(
  params: RunGeminiChatParams
): Promise<GeminiExecutionResult<AiChatResponse>> {
  const startedAt = Date.now();
  const env = getServerEnv();

  if (!env.GEMINI_AI_ENABLED) {
    return {
      ok: false,
      data: null,
      aiGenerated: false,
      latencyMs: Date.now() - startedAt,
      errorCode: "AI_DISABLED",
      message: "AI features are currently disabled by server configuration.",
    };
  }

  if (!isGeminiConfigured() || !env.GEMINI_API_KEY) {
    return {
      ok: false,
      data: null,
      aiGenerated: false,
      latencyMs: Date.now() - startedAt,
      errorCode: "UNCONFIGURED",
      message:
        "GEMINI_API_KEY is not configured on the server. Add a valid key in .env.local to enable genuine Gemini AI.",
    };
  }

  if (activeGeminiCalls >= MAX_CONCURRENT_GEMINI_CALLS) {
    return {
      ok: false,
      data: null,
      aiGenerated: false,
      latencyMs: Date.now() - startedAt,
      errorCode: "RATE_LIMITED",
      message: "Server AI concurrency limit reached. Please retry in a moment.",
    };
  }

  const agentDeadlineMs = params.agentTimeoutMs ?? AGENT_OVERALL_DEADLINE_MS;
  const turnTimeoutMs = params.turnTimeoutMs ?? GEMINI_TIMEOUT_MS;
  const deadlineAtMs = startedAt + agentDeadlineMs;

  const agentController = new AbortController();
  let agentTimedOut = false;
  const agentTimer = setTimeout(() => {
    agentTimedOut = true;
    agentController.abort();
  }, Math.max(10, agentDeadlineMs));

  const onExternalAbort = () => agentController.abort();
  if (params.signal) {
    if (params.signal.aborted) {
      clearTimeout(agentTimer);
      return {
        ok: false,
        data: null,
        aiGenerated: false,
        latencyMs: Date.now() - startedAt,
        errorCode: "TIMEOUT",
        message: "Request cancelled.",
      };
    }
    params.signal.addEventListener("abort", onExternalAbort, { once: true });
  }

  const effectiveLocation: GeoLocation = params.location ?? {
    id: "context-location",
    name: params.context.location.name,
    region: params.context.location.region,
    country: params.context.location.country,
    countryCode: "XX",
    latitude: 28.6139,
    longitude: 77.209,
    timezone: params.context.location.timezone,
  };

  activeGeminiCalls += 1;
  const ai = params.clientFactory
    ? params.clientFactory(env.GEMINI_API_KEY)
    : new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });

  const candidateModels = Array.from(
    new Set([
      env.GEMINI_MODEL,
      ...(params.fallbackModels ??
        (params.clientFactory ? [] : DEFAULT_FLASH_FALLBACKS)),
    ])
  );

  const toolsUsed: ToolExecutionRecord[] = [];
  const allOutcomes: SingleToolExecutionOutcome[] = [];
  const evidenceRecords: { toolName: string; status: string; payload: unknown }[] = [];
  const executedCache = new Map<string, SingleToolExecutionOutcome>();
  const seenResolvedLocations = new Set<string>();
  const groundedNumbers = new Set<number>();

  let totalExecutedCalls = 0;
  let totalUsage: AiUsageInfo | undefined;
  let modelIndex = 0;
  let draftText = "";
  let transientRetries = 0;

  const appendOutcomeEvidence = (outcome: SingleToolExecutionOutcome) => {
    if (outcome.deduplicated) return;
    const locKey =
      outcome.toolName === "lookup_city_air_quality" &&
      outcome.verifiedCityEvidence?.status === "success"
        ? outcome.verifiedCityEvidence.resolvedLocationKey
        : undefined;
    if (locKey && seenResolvedLocations.has(locKey)) {
      return;
    }
    if (locKey) {
      seenResolvedLocations.add(locKey);
    }

    allOutcomes.push(outcome);
    toolsUsed.push(outcome.record);
    evidenceRecords.push({
      toolName: outcome.toolName,
      status: outcome.record.status,
      payload: outcome.responsePart.functionResponse?.response ?? {},
    });
    for (const num of outcome.groundedNumbers) {
      groundedNumbers.add(num);
    }
  };

  const baseUserPrompt = buildChatUserPrompt({
    context: params.context,
    message: params.message,
    history: params.history,
    proactiveDigest: params.proactiveDigest,
  });
  const agentSystemInstruction = getVayuAgentSystemInstruction(params.locale);
  const contents: Content[] = [{ role: "user", parts: [{ text: baseUserPrompt }] }];

  try {
    for (let round = 1; round <= MAX_AGENT_TOOL_ROUNDS; round++) {
      let roundResponse:
        | Awaited<ReturnType<GoogleGenAI["models"]["generateContent"]>>
        | null = null;

      while (true) {
        const activeModel = candidateModels[modelIndex] ?? env.GEMINI_MODEL;
        if (agentController.signal.aborted) {
          return {
            ok: false,
            data: null,
            aiGenerated: false,
            modelUsed: activeModel,
            latencyMs: Date.now() - startedAt,
            usage: totalUsage,
            toolsUsed: toolsUsed.length > 0 ? toolsUsed : undefined,
            errorCode: "TIMEOUT",
            message: agentTimedOut
              ? "Agent request timed out. Please retry."
              : "Request cancelled.",
          };
        }

        const remainingBudgetMs = Math.max(10, deadlineAtMs - Date.now());
        try {
          const { response } = await callGenerateContentWithTimeout({
            ai,
            model: activeModel,
            contents,
            timeoutMs: Math.min(turnTimeoutMs, remainingBudgetMs),
            signal: agentController.signal,
            config: {
              systemInstruction: agentSystemInstruction,
              tools: [{ functionDeclarations: VAYU_GEMINI_TOOL_DECLARATIONS }],
              toolConfig: {
                functionCallingConfig: {
                  mode: "AUTO" as FunctionCallingConfigMode,
                },
              },
              temperature: 0.25,
              maxOutputTokens: 1400,
            },
          });
          roundResponse = response;
          totalUsage = mergeUsageInfo(totalUsage, response.usageMetadata);
          break;
        } catch (err) {
          const classified = classifyGeminiError(err, agentController.signal.aborted);
          if (
            PERMANENT_NON_RETRYABLE_CODES.has(classified.code) ||
            agentController.signal.aborted
          ) {
            return {
              ok: false,
              data: null,
              aiGenerated: false,
              modelUsed: activeModel,
              latencyMs: Date.now() - startedAt,
              usage: totalUsage,
              toolsUsed: toolsUsed.length > 0 ? toolsUsed : undefined,
              errorCode: classified.code,
              message: classified.message,
            };
          }

          if (
            classified.code === "MODEL_UNAVAILABLE" &&
            modelIndex + 1 < candidateModels.length
          ) {
            modelIndex += 1;
            continue;
          }

          const remainingAfterErr = Math.max(0, deadlineAtMs - Date.now());
          if (classified.retryable && transientRetries < 2) {
            transientRetries += 1;
            if (modelIndex + 1 < candidateModels.length) {
              modelIndex += 1;
            }
            const canContinue = await waitRetryBackoff({
              retryNumber: transientRetries,
              baseDelayMs: params.retryDelayMs,
              signal: agentController.signal,
              remainingBudgetMs: remainingAfterErr,
            });
            if (canContinue) continue;
          }

          return {
            ok: false,
            data: null,
            aiGenerated: false,
            modelUsed: activeModel,
            latencyMs: Date.now() - startedAt,
            usage: totalUsage,
            toolsUsed: toolsUsed.length > 0 ? toolsUsed : undefined,
            errorCode: classified.code,
            message: classified.message,
          };
        }
      }

      const activeModel = candidateModels[modelIndex] ?? env.GEMINI_MODEL;
      const functionCalls = extractFunctionCallsFromResponse(roundResponse);

      if (functionCalls.length === 0) {
        const rawText = extractTextFromResponse(roundResponse);
        const missingInitial =
          toolsUsed.length === 0
            ? findMissingComparisonCities(
                params.message,
                params.context.location.name,
                allOutcomes
              )
            : [];

        // Single-turn fast path: only when no tools or comparison lookups are needed
        if (
          toolsUsed.length === 0 &&
          missingInitial.length === 0 &&
          rawText.startsWith("{")
        ) {
          try {
            const parsedDirect = JSON.parse(rawText) as unknown;
            const validatedDirect = aiChatResponseSchema.safeParse(parsedDirect);
            if (validatedDirect.success) {
              const checked = applyChatSafetyPolicy(
                validatedDirect.data,
                params.context,
                params.message,
                params.locale,
                { allowedGroundedNumbers: Array.from(groundedNumbers) }
              );
              return {
                ok: true,
                data: checked.data,
                aiGenerated: true,
                modelUsed: activeModel,
                latencyMs: Date.now() - startedAt,
                usage: totalUsage,
                safety: checked.report,
              };
            }
          } catch {
            // Fall through to structured synthesis when output is prose or malformed JSON
          }
        }

        draftText = rawText;
        break;
      }

      const candidateContent = roundResponse.candidates?.[0]?.content;
      const modelTurnContent: Content =
        candidateContent?.parts && candidateContent.parts.length > 0
          ? {
              ...candidateContent,
              role: candidateContent.role || "model",
            }
          : {
              role: "model",
              parts: functionCalls.map((fc) => ({ functionCall: fc })),
            };

      const batchResult = await executeToolCallsBatch({
        calls: functionCalls,
        agentContext: {
          context: params.context,
          location: effectiveLocation,
          forecast: params.forecast,
          profile: params.profile,
          locale: params.locale,
          userMessage: params.message,
          toolTimeoutMs: params.toolTimeoutMs,
          deps: params.toolDeps,
        },
        executedCache,
        remainingCallBudget: MAX_AGENT_TOOL_CALLS - totalExecutedCalls,
        signal: agentController.signal,
      });

      totalExecutedCalls += batchResult.newExecutions;
      for (const outcome of batchResult.outcomes) {
        appendOutcomeEvidence(outcome);
      }

      contents.push(modelTurnContent);
      contents.push({
        role: "user",
        parts: batchResult.outcomes.map((o) => o.responsePart),
      });

      const allDeduplicated = batchResult.outcomes.every((o) => Boolean(o.deduplicated));
      if (allDeduplicated || batchResult.budgetExceeded || round === MAX_AGENT_TOOL_ROUNDS) {
        return {
          ok: false,
          data: null,
          aiGenerated: false,
          modelUsed: activeModel,
          latencyMs: Date.now() - startedAt,
          usage: totalUsage,
          toolsUsed: toolsUsed.length > 0 ? toolsUsed : undefined,
          errorCode: "AGENT_BUDGET_EXCEEDED",
          message: allDeduplicated
            ? "Stopped repeated identical tool-call loop cleanly."
            : "Agent reached the maximum tool execution budget for one request. Showing verified rule-based fallback.",
        };
      }
    }

    // Multi-city comparison completeness guard: if user compared multiple cities
    // (e.g. "Compare Delhi and Noida") and Gemini omitted one (such as the active context city),
    // execute dedicated lookup(s) concurrently before synthesis so every city has an evidence record.
    const missingComparisonCities = findMissingComparisonCities(
      params.message,
      params.context.location.name,
      allOutcomes
    );
    if (missingComparisonCities.length > 0 && !agentController.signal.aborted) {
      const backfillBatch = await executeToolCallsBatch({
        calls: missingComparisonCities.map((city, idx) => ({
          id: `comparison-city-${idx + 1}`,
          name: "lookup_city_air_quality",
          args: { city },
        })),
        agentContext: {
          context: params.context,
          location: effectiveLocation,
          forecast: params.forecast,
          profile: params.profile,
          locale: params.locale,
          userMessage: params.message,
          toolTimeoutMs: params.toolTimeoutMs,
          deps: params.toolDeps,
        },
        executedCache,
        remainingCallBudget: MAX_AGENT_TOOL_CALLS - totalExecutedCalls,
        signal: agentController.signal,
      });

      totalExecutedCalls += backfillBatch.newExecutions;
      for (const outcome of backfillBatch.outcomes) {
        appendOutcomeEvidence(outcome);
      }
    }

    const verifiedCityAqis: CityEvidenceCheckInput[] = allOutcomes
      .map((o) => o.verifiedCityEvidence)
      .filter((ev): ev is NonNullable<typeof ev> => Boolean(ev))
      .map((ev) => ({
        city: ev.city,
        usAqi: ev.usAqi,
        status: ev.status,
      }));
    const failedLookupCities = verifiedCityAqis
      .filter((ev) => ev.status === "failed")
      .map((ev) => ev.city);

    // Separate structured JSON synthesis request (never combined with tools config)
    const toolEvidenceSummaries = evidenceRecords.map(
      (ev) => `- ${ev.toolName} [${ev.status}]: ${JSON.stringify(ev.payload)}`
    );
    const synthesisPrompt = buildChatStructuredSynthesisPrompt({
      basePrompt: baseUserPrompt,
      draftReply: draftText,
      toolEvidenceSummaries,
      failedLookupCities,
    });

    const synthesized = await executeStructuredSynthesis({
      ai,
      env,
      startedAt,
      schema: aiChatResponseSchema,
      systemInstruction: getVayuSystemInstruction(params.locale),
      userPrompt: synthesisPrompt,
      maxOutputTokens: 1400,
      signal: agentController.signal,
      fallbackModels: params.fallbackModels,
      hasCustomClientFactory: Boolean(params.clientFactory),
      turnTimeoutMs,
      deadlineAtMs,
      retryDelayMs: params.retryDelayMs,
    });

    const combinedUsage = synthesized.usage
      ? {
          promptTokens:
            (totalUsage?.promptTokens ?? 0) + (synthesized.usage.promptTokens ?? 0) ||
            undefined,
          candidatesTokens:
            (totalUsage?.candidatesTokens ?? 0) +
              (synthesized.usage.candidatesTokens ?? 0) || undefined,
          totalTokens:
            (totalUsage?.totalTokens ?? 0) + (synthesized.usage.totalTokens ?? 0) ||
            undefined,
        }
      : totalUsage;

    if (!synthesized.ok || !synthesized.data) {
      return {
        ...synthesized,
        usage: combinedUsage,
        toolsUsed: toolsUsed.length > 0 ? toolsUsed : undefined,
      };
    }

    const checked = applyChatSafetyPolicy(
      synthesized.data,
      params.context,
      params.message,
      params.locale,
      {
        allowedGroundedNumbers: Array.from(groundedNumbers),
        verifiedCityAqis,
      }
    );

    return {
      ...synthesized,
      data: checked.data,
      usage: combinedUsage,
      safety: checked.report,
      toolsUsed: toolsUsed.length > 0 ? toolsUsed : undefined,
    };
  } finally {
    clearTimeout(agentTimer);
    if (params.signal) {
      params.signal.removeEventListener("abort", onExternalAbort);
    }
    activeGeminiCalls = Math.max(0, activeGeminiCalls - 1);
  }
}

export async function runGeminiDailyPlan(params: {
  context: GeminiAirQualityContext;
  scheduleNote?: string;
  locale: Locale;
  signal?: AbortSignal;
}): Promise<GeminiExecutionResult<AiDailyPlanResponse>> {
  const result = await generateStructuredWithGemini({
    schema: aiDailyPlanResponseSchema,
    systemInstruction: getVayuSystemInstruction(params.locale),
    userPrompt: buildDailyPlanPrompt({
      context: params.context,
      scheduleNote: params.scheduleNote,
    }),
    maxOutputTokens: 2800,
    deadlineAtMs: Date.now() + 25_000,
    signal: params.signal,
  });

  if (!result.ok || !result.data) return result;
  const checked = applyDailyPlanSafetyPolicy(
    result.data,
    params.context,
    params.locale
  );
  return { ...result, data: checked.data, safety: checked.report };
}

export async function runGeminiIndoorCoach(params: {
  context: GeminiAirQualityContext;
  forecast?: AirQualityForecast | null;
  roomFocus: string;
  roomSize?: RoomSizeCategory;
  cookingStyle: string;
  budgetTier: string;
  hasPurifier: boolean;
  selectedSources?: IndoorPollutionSourceKey[];
  ventilationPreference?: VentilationPreference;
  indoorSmokeNote?: string;
  locale: Locale;
  signal?: AbortSignal;
}): Promise<GeminiExecutionResult<AiIndoorAirResponse>> {
  const deterministicBundle = params.forecast
    ? buildIndoorAirIntelligenceBundle({
        forecast: params.forecast,
        roomFocus: (params.roomFocus as "whole_home" | "bedroom" | "kitchen" | "living_room" | "study_work") ?? "whole_home",
        roomSize: params.roomSize ?? "medium_living",
        cookingStyle: (params.cookingStyle as CookingPractice) ?? "lpg_gas",
        budgetTier: (params.budgetTier as BudgetTier) ?? "low_cost",
        hasPurifier: params.hasPurifier,
        selectedSources: params.selectedSources,
        ventilationPreference: params.ventilationPreference,
        locale: params.locale,
      })
    : undefined;

  const result = await generateStructuredWithGemini({
    schema: aiIndoorAirResponseSchema,
    systemInstruction: getVayuSystemInstruction(params.locale),
    userPrompt: buildIndoorCoachPrompt({
      ...params,
      deterministicBundle,
    }),
    maxOutputTokens: 2400,
    signal: params.signal,
  });

  if (!result.ok || !result.data) return result;
  const checked = applyIndoorSafetyPolicy(
    result.data,
    params.context,
    params.locale
  );
  return { ...result, data: checked.data, safety: checked.report };
}

export async function runGeminiSustainability(params: {
  context: GeminiAirQualityContext;
  focusArea: string;
  budgetTier: string;
  locale: Locale;
  signal?: AbortSignal;
}): Promise<GeminiExecutionResult<AiSustainabilityResponse>> {
  const result = await generateStructuredWithGemini({
    schema: aiSustainabilityResponseSchema,
    systemInstruction: getVayuSystemInstruction(params.locale),
    userPrompt: buildSustainabilityPrompt(params),
    maxOutputTokens: 2400,
    signal: params.signal,
  });

  if (!result.ok || !result.data) return result;
  const checked = applySustainabilitySafetyPolicy(
    result.data,
    params.context,
    params.locale,
    params.focusArea
  );
  return { ...result, data: checked.data, safety: checked.report };
}

export async function runGeminiCommunityPlan(params: {
  context: GeminiAirQualityContext;
  communityType: string;
  approxPopulation: number;
  budgetTier: string;
  timeframe: string;
  availableResources?: string;
  locale: Locale;
  signal?: AbortSignal;
}): Promise<GeminiExecutionResult<AiCommunityPlanResponse>> {
  const result = await generateStructuredWithGemini({
    schema: aiCommunityPlanResponseSchema,
    systemInstruction: getVayuSystemInstruction(params.locale),
    userPrompt: buildCommunityPlanPrompt(params),
    maxOutputTokens: 2400,
    signal: params.signal,
  });

  if (!result.ok || !result.data) return result;
  const checked = applyCommunitySafetyPolicy(result.data, params.context);
  return { ...result, data: checked.data, safety: checked.report };
}

export async function runGeminiImpactExplanation(params: {
  context: GeminiAirQualityContext;
  comparison: TransportComparisonResult;
  exposureNote?: string;
  progressSummary?: {
    scorePercentage: number;
    completedActionsCount: number;
    achievedMonthlyCo2eKg: number;
    goalsMetCount: number;
    comparisonStatus: "comparable" | "insufficient_prior_data";
  };
  locale: Locale;
  signal?: AbortSignal;
}): Promise<GeminiExecutionResult<AiImpactExplainResponse>> {
  const result = await generateStructuredWithGemini({
    schema: aiImpactExplainResponseSchema,
    systemInstruction: getVayuSystemInstruction(params.locale),
    userPrompt: buildImpactExplainPrompt({
      context: params.context,
      comparison: params.comparison,
      exposureNote: params.exposureNote,
      progressSummary: params.progressSummary,
    }),
    maxOutputTokens: 1200,
    signal: params.signal,
  });

  if (!result.ok || !result.data) return result;
  const checked = applyImpactExplainSafetyPolicy(
    result.data,
    params.context,
    params.comparison,
    params.locale
  );
  return { ...result, data: checked.data, safety: checked.report };
}

"use client";

import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  Copy,
  Database,
  RotateCcw,
  ShieldAlert,
  User,
  Wrench,
} from "lucide-react";
import {
  AiProvenanceBadge,
  WhyRecommendationToggle,
  type AiContextMeta,
} from "@/components/ai/AiTransparencyWidgets";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { VerifiedKnowledgeSource } from "@/lib/ai/knowledge-registry";
import type { AiChatResponse, ToolExecutionRecord } from "@/lib/ai/schemas";
import type { Locale } from "@/types/domain";
import { cn } from "@/lib/utils";

export interface ChatEntry {
  id: string;
  role: "user" | "assistant";
  text: string;
  promptUsed?: string;
  aiGenerated?: boolean;
  provenanceMode?: "gemini" | "gemini_safety_adjusted" | "rule_based_fallback";
  modelUsed?: string;
  structured?: AiChatResponse;
  citations?: VerifiedKnowledgeSource[];
  contextMeta?: AiContextMeta;
  toolsUsed?: ToolExecutionRecord[];
}

interface AssistantMessageBubbleProps {
  msg: ChatEntry;
  locale?: Locale;
  isLatestAssistant: boolean;
  isLoading: boolean;
  copiedId: string | null;
  onRegenerate: () => void;
  onCopy: (msg: ChatEntry) => void;
}

function getToolStatusMeta(
  status: ToolExecutionRecord["status"],
  locale: Locale
) {
  if (status === "success") {
    return {
      label: locale === "hi" ? "सत्यापित" : "Verified",
      badgeClass:
        "border-emerald-500/40 bg-emerald-500/12 text-emerald-800 dark:text-emerald-200",
      Icon: CheckCircle2,
      iconClass: "text-emerald-600 dark:text-emerald-400",
    };
  }
  if (status === "rejected") {
    return {
      label: locale === "hi" ? "अस्वीकृत" : "Rejected",
      badgeClass:
        "border-amber-500/40 bg-amber-500/12 text-amber-900 dark:text-amber-200",
      Icon: ShieldAlert,
      iconClass: "text-amber-600 dark:text-amber-400",
    };
  }
  return {
    label: locale === "hi" ? "विफल" : "Failed",
    badgeClass:
      "border-rose-500/40 bg-rose-500/12 text-rose-800 dark:text-rose-200",
    Icon: AlertTriangle,
    iconClass: "text-rose-600 dark:text-rose-400",
  };
}

/**
 * Renders a single user or Vayu AI assistant turn with provenance labeling,
 * server-verified tool execution records, structured action cards, safety
 * cautions, and expandable source attribution.
 */
export function AssistantMessageBubble({
  msg,
  locale = "en",
  isLatestAssistant,
  isLoading,
  copiedId,
  onRegenerate,
  onCopy,
}: AssistantMessageBubbleProps) {
  return (
    <div
      className={cn(
        "flex gap-3",
        msg.role === "user" ? "justify-end" : "justify-start"
      )}
    >
      {msg.role === "assistant" ? (
        <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
          <Bot className="size-4" aria-hidden="true" />
        </div>
      ) : null}

      <div
        className={cn(
          "max-w-[92%] space-y-3 rounded-2xl px-4 py-3 text-sm leading-relaxed sm:max-w-[82%]",
          msg.role === "user"
            ? "bg-primary text-primary-foreground"
            : "border border-border bg-muted/35 text-foreground"
        )}
      >
        {msg.role === "assistant" ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <AiProvenanceBadge
              aiGenerated={Boolean(msg.aiGenerated)}
              provenanceMode={msg.provenanceMode}
              modelUsed={msg.modelUsed}
            />
            <div className="flex items-center gap-1">
              {isLatestAssistant ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  disabled={isLoading}
                  onClick={onRegenerate}
                  aria-label="Regenerate response"
                >
                  <RotateCcw className="size-3.5" aria-hidden="true" />
                </Button>
              ) : null}
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                onClick={() => onCopy(msg)}
                aria-label="Copy response"
              >
                {copiedId === msg.id ? (
                  <Check className="size-3.5 text-primary" aria-hidden="true" />
                ) : (
                  <Copy className="size-3.5" aria-hidden="true" />
                )}
              </Button>
            </div>
          </div>
        ) : null}

        <p className="whitespace-pre-line">{msg.text}</p>

        {msg.toolsUsed && msg.toolsUsed.length > 0 ? (
          <section
            aria-label={
              locale === "hi"
                ? "उपयोग किए गए सत्यापित टूल और साक्ष्य"
                : "Verified tools and data evidence used"
            }
            className="space-y-2 rounded-xl border border-border/80 bg-background/65 p-3 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] font-semibold text-foreground">
              <span className="inline-flex items-center gap-1.5">
                <Wrench className="size-3.5 text-primary" aria-hidden="true" />
                {locale === "hi"
                  ? "उपयोग किए गए सत्यापित टूल और डेटा साक्ष्य"
                  : "Verified Tools & Data Evidence Used"}
              </span>
              <span className="font-normal text-muted-foreground">
                {msg.toolsUsed.length}{" "}
                {locale === "hi"
                  ? "टूल कॉल"
                  : msg.toolsUsed.length === 1
                    ? "tool call"
                    : "tool calls"}
              </span>
            </div>

            <div className="space-y-1.5">
              {msg.toolsUsed.map((tool, index) => {
                const statusMeta = getToolStatusMeta(tool.status, locale);
                const StatusIcon = statusMeta.Icon;
                return (
                  <div
                    key={`${tool.toolName}-${index}`}
                    className="rounded-lg border border-border/70 bg-muted/35 px-2.5 py-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <StatusIcon
                          className={cn("size-3.5 shrink-0", statusMeta.iconClass)}
                          aria-hidden="true"
                        />
                        <span className="font-medium text-foreground break-words">
                          {tool.label}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1">
                        <Badge
                          variant="outline"
                          className={cn("text-[10px]", statusMeta.badgeClass)}
                        >
                          {statusMeta.label}
                        </Badge>
                        <code className="rounded bg-background/80 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                          {tool.toolName}
                        </code>
                        {tool.durationMs !== undefined ? (
                          <span className="text-[10px] text-muted-foreground">
                            {tool.durationMs} ms
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <p className="mt-1 text-foreground/90 break-words">{tool.summary}</p>

                    {tool.technicalDetails ? (
                      <p className="mt-1 rounded bg-background/70 px-2 py-1 font-mono text-[10px] leading-snug text-muted-foreground break-words">
                        {tool.technicalDetails}
                      </p>
                    ) : null}

                    <p className="mt-1 inline-flex items-center gap-1 text-[11px] text-muted-foreground break-words">
                      <Database className="size-3 shrink-0" aria-hidden="true" />
                      <span>
                        {locale === "hi" ? "डेटा स्रोत:" : "Source:"} {tool.dataSource}
                      </span>
                    </p>
                  </div>
                );
              })}
            </div>
          </section>
        ) : null}

        {msg.structured?.recommendations &&
        msg.structured.recommendations.length > 0 ? (
          <div className="space-y-1.5">
            {msg.structured.recommendations.slice(0, 5).map((rec) => (
              <div
                key={rec.id}
                className="rounded-xl border border-border/80 bg-background/70 px-3 py-2 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span className="font-semibold text-foreground">{rec.title}</span>
                  <span className="text-[11px] text-muted-foreground">
                    {rec.suggestedTiming} · {rec.relativeCost.replace("_", " ")}
                  </span>
                </div>
                <p className="mt-0.5 text-foreground/90">{rec.suggestedAction}</p>
              </div>
            ))}
          </div>
        ) : null}

        {msg.structured?.cautions && msg.structured.cautions.length > 0 ? (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs">
            {msg.structured.cautions.map((c) => (
              <p key={c}>• {c}</p>
            ))}
          </div>
        ) : null}

        {msg.structured ? (
          <WhyRecommendationToggle
            explanation={msg.structured.whyThisRecommendation}
            contextMeta={msg.contextMeta}
            dataBasis={msg.structured.dataBasis}
            sourceIds={msg.structured.sourceIds}
            citations={msg.citations}
            limitation={msg.structured.disclaimer}
          />
        ) : null}
      </div>

      {msg.role === "user" ? (
        <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-secondary text-secondary-foreground">
          <User className="size-4" aria-hidden="true" />
        </div>
      ) : null}
    </div>
  );
}

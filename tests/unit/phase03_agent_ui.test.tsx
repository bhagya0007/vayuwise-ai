import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  AssistantMessageBubble,
  type ChatEntry,
} from "@/components/assistant/AssistantMessageBubble";
import { AssistantView } from "@/components/assistant/AssistantView";
import { AppProviders } from "@/components/providers/AppProviders";
import { buildDeterministicChatFallback } from "@/lib/ai/fallbacks";
import { buildGeminiAirQualityContext } from "@/lib/air-quality/gemini-context";
import { getDemoForecast } from "@/lib/demo/air-quality-demo";
import { DEFAULT_FAMILY_PROFILE } from "@/lib/personalization/profile-storage";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/assistant",
  useSearchParams: () => new URLSearchParams(),
}));

const delhiForecast = getDemoForecast("new-delhi");
const chatFallback = buildDeterministicChatFallback(
  buildGeminiAirQualityContext(delhiForecast, DEFAULT_FAMILY_PROFILE, "en"),
  "en"
);

function wrap(ui: ReactNode) {
  return render(<AppProviders>{ui}</AppProviders>);
}

describe("Phase 3 — Assistant UI Tool Execution & Evidence Indicators", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  test("AssistantView renders toolsUsed metadata from /api/ai/chat responses cleanly", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/api/air-quality")) {
          return Response.json({ ok: true, forecast: delhiForecast });
        }
        if (url.includes("/api/ai/chat")) {
          return Response.json({
            ok: true,
            aiGenerated: true,
            provenanceMode: "gemini",
            modelUsed: "gemini-3.1-flash-lite",
            citations: [
              {
                id: "OPEN_METEO_AQ",
                title: "Open-Meteo Air Quality API (CAMS Modeling)",
                organization: "Open-Meteo",
                url: "https://open-meteo.com/en/docs/air-quality-api",
                summaryGuidance: "Modeled US AQI",
              },
            ],
            contextMeta: {
              locationName: "New Delhi",
              timezone: "Asia/Kolkata",
              usAqi: 210,
              severityLabel: "Very Unhealthy",
              dataSourceType: "modeled",
              aqiStandard: "US_AQI",
            },
            toolsUsed: [
              {
                toolName: "lookup_city_air_quality",
                label: "Checking Delhi air quality",
                status: "success",
                dataSource: "Open-Meteo / CAMS (modeled)",
                summary: "Delhi: US AQI 210 (Very Unhealthy), PM2.5 140.0 µg/m³ · modeled",
                durationMs: 142,
              },
              {
                toolName: "calculate_commute_impact",
                label: "Comparing commute emissions",
                status: "success",
                dataSource: "VayuWise Deterministic Engine (2026.11-audit-v5)",
                summary:
                  "Estimated annual emissions reduction: 662.4 kg CO2e (84.7%). 20 km total daily round-trip.",
                technicalDetails:
                  "Signed delta (alternative − baseline): -662.4 kg CO2e/yr (-2.760 kg/day) | Operational only",
                durationMs: 3,
              },
            ],
            data: {
              ...chatFallback,
              reply: "Checked Delhi conditions and metro commute savings.",
            },
          });
        }
        return Response.json({ ok: false }, { status: 404 });
      })
    );

    wrap(<AssistantView />);

    const textarea = screen.getByLabelText(
      /Ask a question about air quality or indoor protection/i
    );
    fireEvent.change(textarea, {
      target: { value: "Check Delhi AQI and metro vs car emissions." },
    });
    fireEvent.click(screen.getByRole("button", { name: /Send/i }));

    await waitFor(() => {
      expect(screen.getByText(/Verified Tools & Data Evidence Used/i)).toBeTruthy();
    });

    expect(screen.getByText(/Checking Delhi air quality/i)).toBeTruthy();
    expect(screen.getByText(/Comparing commute emissions/i)).toBeTruthy();
    expect(
      screen.getByText(/Estimated annual emissions reduction: 662\.4 kg CO2e \(84\.7%\)/i)
    ).toBeTruthy();
    expect(
      screen.getByText(/Signed delta \(alternative − baseline\): -662\.4 kg CO2e\/yr/i)
    ).toBeTruthy();
    expect(screen.getByText("lookup_city_air_quality")).toBeTruthy();
    expect(screen.getByText("calculate_commute_impact")).toBeTruthy();
    expect(screen.getByText(/142 ms/i)).toBeTruthy();
    expect(screen.getByText(/Gemini AI · gemini-3.1-flash-lite/i)).toBeTruthy();
  });

  test("AssistantMessageBubble renders failed and rejected tool statuses cleanly in English and Hindi", () => {
    const sampleMsg: ChatEntry = {
      id: "m-1",
      role: "assistant",
      text: "Partial check completed.",
      aiGenerated: false,
      provenanceMode: "rule_based_fallback",
      structured: chatFallback,
      toolsUsed: [
        {
          toolName: "lookup_city_air_quality",
          label: "Checking Jaipur air quality",
          status: "failed",
          dataSource: "Open-Meteo Geocoding & Air Quality API",
          summary: "External air-quality data service is temporarily unavailable.",
          durationMs: 310,
        },
        {
          toolName: "forbidden_tool",
          label: "Rejected unsupported tool call",
          status: "rejected",
          dataSource: "VayuWise Tool Policy Gate",
          summary: 'Rejected unallowlisted tool "forbidden_tool".',
          durationMs: 0,
        },
      ],
    };

    const { rerender } = render(
      <AssistantMessageBubble
        msg={sampleMsg}
        locale="en"
        isLatestAssistant={true}
        isLoading={false}
        copiedId={null}
        onRegenerate={vi.fn()}
        onCopy={vi.fn()}
      />
    );

    expect(screen.getByText("Failed")).toBeTruthy();
    expect(screen.getByText("Rejected")).toBeTruthy();
    expect(screen.getByText(/Checking Jaipur air quality/i)).toBeTruthy();
    expect(screen.getByText("forbidden_tool")).toBeTruthy();

    rerender(
      <AssistantMessageBubble
        msg={sampleMsg}
        locale="hi"
        isLatestAssistant={true}
        isLoading={false}
        copiedId={null}
        onRegenerate={vi.fn()}
        onCopy={vi.fn()}
      />
    );

    expect(screen.getByText(/उपयोग किए गए सत्यापित टूल और डेटा साक्ष्य/i)).toBeTruthy();
    expect(screen.getByText("विफल")).toBeTruthy();
    expect(screen.getByText("अस्वीकृत")).toBeTruthy();
  });
});

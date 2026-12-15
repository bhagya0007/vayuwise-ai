import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { AssistantView } from "@/components/assistant/AssistantView";
import { WorkspaceShell } from "@/components/layout/WorkspaceShell";
import { SustainabilityView } from "@/components/modules/SustainabilityView";
import { ProfileView } from "@/components/profile/ProfileView";
import { AppProviders } from "@/components/providers/AppProviders";
import { getDemoForecast } from "@/lib/demo/air-quality-demo";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/dashboard",
  useSearchParams: () => new URLSearchParams(),
}));

const delhiForecast = getDemoForecast("new-delhi");

function renderWithProviders(ui: ReactNode) {
  return render(<AppProviders>{ui}</AppProviders>);
}

describe("Phase 1 QA-Driven Bug Fixes — UI Component Regressions", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  test("Bug #2 UI: AssistantView preserves failed user prompt inside composer and error card", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/api/air-quality")) {
          return Response.json({ ok: true, forecast: delhiForecast });
        }
        return Response.json(
          {
            ok: false,
            errorCode: "UPSTREAM_ERROR",
            message: "Gemini service is temporarily unavailable.",
            fallbackData: {
              reply: "Deterministic fallback reply.",
              recommendations: [],
              cautions: [],
              sourceIds: ["WHO_AQG_2021"],
              dataBasis: "Open-Meteo",
              whyThisRecommendation: "Fallback",
              disclaimer: "Info only",
            },
          },
          { status: 502 }
        );
      })
    );

    renderWithProviders(<AssistantView />);
    const promptInput = screen.getByLabelText(
      /Ask a question about air quality/i
    ) as HTMLTextAreaElement;

    const queryText = "How do I reduce smoke while cooking in my kitchen?";
    fireEvent.change(promptInput, { target: { value: queryText } });
    fireEvent.click(screen.getByRole("button", { name: /^Send$/i }));

    await waitFor(() => {
      expect(screen.getByText(/Gemini AI Unavailable \(UPSTREAM_ERROR\)/i)).toBeTruthy();
    });

    // Preserved in both composer and recovery card
    expect(promptInput.value).toBe(queryText);
    expect(screen.getByText(/Preserved prompt:/i)).toBeTruthy();
  });

  test("Bug #6 UI: ProfileView displays consistent 10 km one-way -> 20 km/day normalized distance", () => {
    renderWithProviders(<ProfileView />);
    const distanceInput = screen.getByLabelText(/Commute Distance/i);
    const basisSelect = screen.getByLabelText(/Distance Basis/i);

    fireEvent.change(distanceInput, { target: { value: "10" } });
    fireEvent.change(basisSelect, { target: { value: "one_way" } });

    expect(screen.getByText(/10 km one-way → 20 km\/day round-trip/i)).toBeTruthy();
    expect(screen.getAllByText(/20 km\/day/i).length).toBeGreaterThanOrEqual(2);
  });

  test("Bug #7 UI: SustainabilityView renders clear Free / Low-Cost / Estimated Cost badges and respects focus filter", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          ok: true,
          aiGenerated: true,
          provenanceMode: "gemini",
          modelUsed: "gemini-3.1-flash-lite",
          data: {
            headline: "Daily Commute Swaps",
            healthPriorityNote: "Use enclosed transit.",
            dataBasis: "Open-Meteo",
            alternatives: [
              {
                id: "opt-free",
                domain: "daily_commute",
                currentActivity: "5-day car commute",
                suggestedAlternative: "Shift 1 flexible workday to WFH.",
                feasibility: "high",
                relativeCost: "free",
                qualitativeEnvironmentalBenefit: "Avoids travel emissions",
                healthAndPracticalTradeOff: "Zero added purchase",
                sourceIds: ["INDIA_GHG_TRANSPORT"],
                whyThisRecommendation: "Zero cost WFH",
              },
              {
                id: "opt-low",
                domain: "daily_commute",
                currentActivity: "Car commute",
                suggestedAlternative: "Switch to metro rail transit.",
                feasibility: "high",
                relativeCost: "low_cost",
                qualitativeEnvironmentalBenefit: "Cuts fuel exhaust",
                healthAndPracticalTradeOff: "Transit ticket applies",
                sourceIds: ["INDIA_GHG_TRANSPORT"],
                whyThisRecommendation: "Enclosed transit",
              },
              {
                id: "opt-inv",
                domain: "daily_commute",
                currentActivity: "Petrol car",
                suggestedAlternative: "Transition to an electric vehicle.",
                feasibility: "conditional",
                relativeCost: "investment",
                qualitativeEnvironmentalBenefit: "Zero tailpipe",
                healthAndPracticalTradeOff: "Capital purchase required",
                sourceIds: ["CEA_INDIA_CO2_V20"],
                whyThisRecommendation: "Hardware upgrade",
              },
            ],
            sourceIds: ["INDIA_GHG_TRANSPORT"],
            disclaimer: "Info only",
          },
        })
      )
    );

    renderWithProviders(<SustainabilityView />);
    fireEvent.change(screen.getByLabelText(/Focus Area/i), {
      target: { value: "daily_commute" },
    });
    fireEvent.click(screen.getAllByRole("button", { name: /Suggest Alternatives/i })[0]);

    await waitFor(() => {
      expect(screen.getByText(/Free \(Verified Zero-Cost\)/i)).toBeTruthy();
      expect(screen.getByText(/Low-Cost \(Est\. Fare\/Basics\)/i)).toBeTruthy();
      expect(screen.getByText(/Estimated Cost \(Upgrade\)/i)).toBeTruthy();
    });

    // Switching focus area hides unrelated categories from main grid cleanly
    fireEvent.change(screen.getByLabelText(/Focus Area/i), {
      target: { value: "waste_practices" },
    });
    expect(screen.getByText(/No matching items in the previously generated list/i)).toBeTruthy();
  });

  test("Bug #9 UI: collapsed sidebar logo Link keeps an accessible name for screen readers and keyboard focus", () => {
    renderWithProviders(
      <WorkspaceShell>
        <div>Dashboard Child</div>
      </WorkspaceShell>
    );

    const collapseBtn = screen.getByRole("button", { name: /Collapse sidebar/i });
    fireEvent.click(collapseBtn);

    const homeLogoLinks = screen.getAllByRole("link", { name: /VayuWise AI/i });
    expect(homeLogoLinks.length).toBeGreaterThanOrEqual(1);
    for (const link of homeLogoLinks) {
      expect(link.getAttribute("href")).toBe("/");
      expect((link.getAttribute("aria-label") ?? "").trim().length).toBeGreaterThan(0);
    }
  });
});

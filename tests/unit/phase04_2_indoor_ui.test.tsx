// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { IndoorAirView } from "@/components/modules/IndoorAirView";
import { AppProviders } from "@/components/providers/AppProviders";
import { getDemoForecast } from "@/lib/demo/air-quality-demo";
import { DEFAULT_FAMILY_PROFILE } from "@/lib/personalization/profile-storage";

const delhiForecast = getDemoForecast("new-delhi");

describe("Phase 4.2 — IndoorAirView Interactive Assessment, Tracking, Consent & Localization", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  test("renders source checkboxes, ventilation timing, HEPA room-size guidance, tracks action completion, and blocks unconsented AI profile sharing", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      void init;
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/air-quality")) {
        return new Response(
          JSON.stringify({
            ok: true,
            forecast: {
              ...delhiForecast,
              provenance: { ...delhiForecast.provenance, dataSourceType: "modeled" },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({
          ok: false,
          aiGenerated: false,
          errorCode: "UNCONFIGURED",
          message: "Gemini disabled",
          fallbackData: {
            headline: "Deterministic Indoor Air Baseline",
            ventilationSummary: "Keep windows closed.",
            dataBasis: "Open-Meteo",
            cards: [
              {
                id: "c1",
                room: "bedroom",
                sourceCategory: "filtration",
                title: "Close bedroom gaps",
                suggestedAction: "Seal perimeter gaps.",
                whyItMatters: "Reduces smog entry.",
                ventilationGuidance: "Keep sealed.",
                relativeCost: "free",
                effortLevel: "low",
                caution: "Unmeasured indoors.",
                sourceIds: ["US_EPA_INDOOR"],
                whyThisRecommendation: "Grounded rule",
              },
              {
                id: "c2",
                room: "kitchen",
                sourceCategory: "cooking_smoke",
                title: "Vent active frying",
                suggestedAction: "Turn on hood while cooking.",
                whyItMatters: "Cuts NO2 spikes.",
                ventilationGuidance: "Turn off afterward.",
                relativeCost: "free",
                effortLevel: "low",
                caution: "Unmeasured indoors.",
                sourceIds: ["US_EPA_INDOOR"],
                whyThisRecommendation: "Grounded rule",
              },
              {
                id: "c3",
                room: "living_room",
                sourceCategory: "dust_resuspension",
                title: "Damp wipe",
                suggestedAction: "Wet-mop instead of sweeping.",
                whyItMatters: "Avoids resuspension.",
                ventilationGuidance: "Minimal disturbance.",
                relativeCost: "free",
                effortLevel: "low",
                caution: "Unmeasured indoors.",
                sourceIds: ["US_EPA_INDOOR"],
                whyThisRecommendation: "Grounded rule",
              },
            ],
            avoidList: ["Never use ozone cleaners."],
            sourceIds: ["US_EPA_INDOOR"],
            disclaimer: "Info only",
          },
        }),
        { status: 503, headers: { "Content-Type": "application/json" } }
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    // Seed saved local profile WITH HEPA & solid fuel locally, WITHOUT Gemini sharing consent
    window.localStorage.setItem(
      "vayuwise.profile.v1",
      JSON.stringify({
        ...DEFAULT_FAMILY_PROFILE,
        hasHepaPurifier: true,
        cookingPractice: "solid_fuel_nearby",
        storageConsentAccepted: true,
        aiProfileSharingConsentAccepted: false,
      })
    );

    Object.defineProperty(window, "innerWidth", { writable: true, value: 390 });

    render(
      <AppProviders>
        <IndoorAirView />
      </AppProviders>
    );

    await waitFor(() => {
      expect(screen.getByText(/Indoor Pollution Source Assessment/i)).toBeTruthy();
    });

    // Local HEPA guidance works without AI sharing consent
    expect(screen.getByText(/HEPA placement & maintenance/i)).toBeTruthy();
    expect(screen.getByText(/Ventilation Timing Intelligence/i)).toBeTruthy();
    expect(screen.getByText(/Personalized Daily Indoor Action Plan/i)).toBeTruthy();

    // Change room size to Large Open Space -> guidance adapts cleanly
    fireEvent.change(screen.getByLabelText(/Room Size/i), {
      target: { value: "open_large_space" },
    });
    expect(screen.getByText(/large open living zone/i)).toBeTruthy();

    // Toggle incense source on -> incense action card appears dynamically
    const incenseCheckbox = screen.getByRole("checkbox", {
      name: /Incense, Candles/i,
    }) as HTMLInputElement;
    expect(incenseCheckbox.checked).toBe(false);
    fireEvent.click(incenseCheckbox);
    expect(incenseCheckbox.checked).toBe(true);
    expect(
      screen.getByText(/Eliminate indoor incense, dhoop, candles, and smoke coils/i)
    ).toBeTruthy();

    // Mark personalized action completed -> Activity tracker updates localStorage
    const completeButtons = screen.getAllByRole("button", {
      name: /Mark completed/i,
    });
    fireEvent.click(completeButtons[0]!);
    expect(window.localStorage.getItem("vayuwise.activities.v1")).toContain(
      "indoor-plan:"
    );

    // Click Generate Indoor Plan -> verify profile is NOT transmitted when AI consent is declined
    fireEvent.click(
      screen.getAllByRole("button", { name: /Generate Indoor Plan/i })[0]!
    );
    await waitFor(() => {
      const aiCalls = fetchMock.mock.calls.filter(([u]) =>
        String(u).includes("/api/ai/indoor-air")
      );
      expect(aiCalls).toHaveLength(1);
      const sentBody = JSON.parse(
        ((aiCalls[0]?.[1] as RequestInit | undefined)?.body as string) ?? "{}"
      );
      expect(sentBody.profile).toBeUndefined();
      expect(sentBody.hasPurifier).toBe(false);
      expect(sentBody.roomSize).toBe("open_large_space");
    });

    // Fallback UI notice appears gracefully on 503
    await waitFor(() => {
      expect(
        screen.getByRole("button", {
          name: /Show Deterministic Rule-Based Guidance/i,
        })
      ).toBeTruthy();
    });
  });

  test("renders honest unavailable ventilation state on API error and translates full module to Hindi", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ ok: false, message: "Upstream offline" }), {
          status: 503,
        })
      )
    );
    window.localStorage.setItem("vayuwise.locale.v1", "hi");

    render(
      <AppProviders>
        <IndoorAirView />
      </AppProviders>
    );

    await waitFor(() => {
      expect(
        screen.getByText(/Open-Meteo पूर्वानुमान अनुपलब्ध है/i)
      ).toBeTruthy();
    });

    expect(screen.getByText(/इनडोर प्रदूषण स्रोत मूल्यांकन/i)).toBeTruthy();
    expect(screen.getByText(/वेंटिलेशन अवसर और चेतावनी/i)).toBeTruthy();
    expect(screen.getByText(/HEPA फ़िल्ट्रेशन मार्गदर्शन/i)).toBeTruthy();
    expect(screen.getByText(/वैयक्तिकृत दैनिक इनडोर कार्य योजना/i)).toBeTruthy();
  });
});

import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

function buildHighSmogForecast(name = "New Delhi") {
  const baseMs = Date.now();
  return {
    location: {
      id: "new-delhi",
      name,
      region: "Delhi NCR",
      country: "India",
      countryCode: "IN",
      latitude: 28.6139,
      longitude: 77.209,
      timezone: "Asia/Kolkata",
    },
    current: {
      timestampIso: new Date(baseMs).toISOString(),
      usAqi: 196,
      europeanAqi: 90,
      pollutants: {
        pm25: 112.5,
        pm10: 185,
        no2: 52.1,
        so2: 15,
        o3: 30,
        co: 950,
      },
      subindices: {
        pm25: 196,
        pm10: 118,
        no2: 48,
        so2: 20,
        o3: 28,
        co: 14,
      },
    },
    hourly: Array.from({ length: 48 }, (_, i) => ({
      timestampIso: new Date(baseMs + i * 3600_000).toISOString(),
      usAqi: 185 + (i % 6) * 6,
      europeanAqi: 85,
      pollutants: {
        pm25: 105,
        pm10: 170,
        no2: 45,
        so2: 14,
        o3: 28,
        co: 900,
      },
    })),
    provenance: {
      sourceName: "Open-Meteo Air Quality API",
      sourceUrl: "https://open-meteo.com/",
      dataSourceType: "modeled",
      aqiStandard: "US_AQI",
      aqiStandardNote: "Modeled US AQI (0–500)",
      fetchedAtIso: new Date(baseMs).toISOString(),
      freshnessStatus: "fresh",
      isStale: false,
    },
    dominantPollutant: "pm25",
    dominantPollutantReason: "PM2.5 carries the highest US AQI subindex.",
  };
}

test.describe("Phase 4.2 — Indoor Air Quality Intelligence Browser E2E", () => {
  test("supports source selection, room-size HEPA guidance, ventilation advice, action completion, consent gating, Hindi & mobile layout with 0 axe violations", async ({
    page,
  }) => {
    await page.route("**/api/air-quality*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ok: true,
          forecast: buildHighSmogForecast(),
        }),
      });
    });

    let capturedAiBody: Record<string, unknown> | null = null;
    await page.route("**/api/ai/indoor-air", async (route) => {
      capturedAiBody = route.request().postDataJSON() as Record<string, unknown>;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ok: true,
          aiGenerated: true,
          provenanceMode: "gemini",
          modelUsed: "gemini-3.1-flash-lite",
          data: {
            headline: "Focus on sleeping-zone sealing and source control",
            ventilationSummary: "Keep windows sealed until haze disperses.",
            dataBasis: "Open-Meteo CAMS",
            cards: [
              {
                id: "e2e-in-1",
                room: "bedroom",
                sourceCategory: "filtration",
                title: "Close bedroom doors for rest zone",
                suggestedAction: "Run mechanical True HEPA clear of curtains.",
                whyItMatters: "Concentrates cleaner air where you sleep.",
                ventilationGuidance: "Keep exterior windows shut overnight.",
                relativeCost: "low_cost",
                effortLevel: "low",
                caution: "Indoor AQI is not measured without a room monitor.",
                sourceIds: ["US_EPA_INDOOR"],
                whyThisRecommendation: "Matched bedroom size and high AQI.",
              },
              {
                id: "e2e-in-2",
                room: "kitchen",
                sourceCategory: "cooking_smoke",
                title: "Use range exhaust only while frying",
                suggestedAction: "Switch off kitchen exhaust right after cooking.",
                whyItMatters: "Prevents outdoor smog depressurization draft.",
                ventilationGuidance: "Avoid continuous exhaust fan draw.",
                relativeCost: "free",
                effortLevel: "low",
                caution: "Unmeasured room levels.",
                sourceIds: ["US_EPA_INDOOR"],
                whyThisRecommendation: "Cooking source safeguard.",
              },
              {
                id: "e2e-in-3",
                room: "living_room",
                sourceCategory: "dust_resuspension",
                title: "Wet wipe and seal door bottoms",
                suggestedAction: "Use damp mopping instead of dry sweeping.",
                whyItMatters: "Prevents dust resuspension.",
                ventilationGuidance: "Keep perimeter gaps sealed.",
                relativeCost: "free",
                effortLevel: "low",
                caution: "Not medical advice.",
                sourceIds: ["US_EPA_INDOOR"],
                whyThisRecommendation: "Low-cost source control.",
              },
            ],
            avoidList: ["Avoid ozone cleaners and indoor incense."],
            sourceIds: ["US_EPA_INDOOR"],
            disclaimer: "Informational guidance only.",
          },
          citations: [],
          contextMeta: {
            locationName: "New Delhi",
            timezone: "Asia/Kolkata",
            usAqi: 196,
            severityLabel: "Unhealthy",
            dataSourceType: "modeled",
            aqiStandard: "US_AQI",
          },
        }),
      });
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/indoor-air");

    await expect(
      page.getByRole("heading", { level: 1, name: /Improve your home's air/i })
    ).toBeVisible();
    await expect(page.getByText(/Indoor Pollution Source Assessment/i)).toBeVisible();
    await expect(page.getByText(/Ventilation Timing Intelligence/i)).toBeVisible();
    await expect(page.getByText(/Keep Closed/i).first()).toBeVisible();
    await expect(page.getByText(/HEPA Filtration Guidance/i)).toBeVisible();

    // Check interactive source selection & room sizing
    await page.locator("#indoor-room-size").selectOption("compact_bedroom");
    await page.locator("#indoor-has-hepa").check();
    await page.locator("#indoor-source-incense_candles_combustion").check();
    await expect(
      page.getByText(/Eliminate indoor incense, dhoop, candles/i)
    ).toBeVisible();

    // Mark first personalized action complete
    const markBtn = page.getByRole("button", { name: /Mark completed/i }).first();
    await markBtn.click();
    await expect(
      page.getByRole("button", { name: /^Completed$/i }).first()
    ).toHaveAttribute("aria-pressed", "true");

    // Trigger AI Coach & confirm no unconsented profile leaked
    await page
      .getByRole("button", { name: /Generate Indoor Plan/i })
      .first()
      .click();
    await expect(page.getByText(/Close bedroom doors for rest zone/i)).toBeVisible();
    expect(capturedAiBody?.["profile"]).toBeUndefined();
    expect(capturedAiBody?.["roomSize"]).toBe("compact_bedroom");

    // Mobile overflow check
    const hasOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    expect(hasOverflow).toBe(false);

    // WCAG 2.2 AA accessibility check in both dark & light themes
    const darkScan = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(darkScan.violations).toEqual([]);

    await page
      .getByRole("button", { name: /Switch to light mode|Light|Dark/i })
      .first()
      .click();
    const lightScan = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(lightScan.violations).toEqual([]);

    // Hindi translation check
    await page.getByRole("button", { name: /HI|हिन्दी/i }).first().click();
    await expect(page.getByText(/इनडोर प्रदूषण स्रोत मूल्यांकन/i)).toBeVisible();
    await expect(page.getByText(/वेंटिलेशन अवसर और चेतावनी/i)).toBeVisible();
  });
});

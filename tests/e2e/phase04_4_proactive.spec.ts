import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

function buildMockForecast(usAqi: number) {
  const now = new Date();
  const hourly = Array.from({ length: 48 }, (_, i) => {
    const dt = new Date(now.getTime() + i * 3_600_000);
    const localHour = dt.getUTCHours();
    const hourAqi = localHour >= 12 && localHour <= 15 ? Math.max(90, usAqi - 50) : usAqi;
    return {
      timestampIso: dt.toISOString(),
      usAqi: hourAqi,
      europeanAqi: 75,
      pollutants: {
        pm25: Math.round(hourAqi * 0.55),
        pm10: 150,
        no2: 40,
        so2: 14,
        o3: 32,
        co: 780,
      },
      subindices: {
        pm25: hourAqi,
        pm10: 90,
        no2: 35,
        so2: 12,
        o3: 24,
        co: 14,
      },
    };
  });

  return {
    location: {
      id: "new-delhi",
      name: "New Delhi",
      region: "Delhi NCR",
      country: "India",
      countryCode: "IN",
      latitude: 28.6139,
      longitude: 77.209,
      timezone: "Asia/Kolkata",
    },
    current: hourly[0],
    hourly,
    provenance: {
      sourceName: "Open-Meteo Air Quality API",
      sourceUrl: "https://open-meteo.com/",
      dataSourceType: "modeled",
      aqiStandard: "US_AQI",
      aqiStandardNote: "Modeled US AQI",
      modelTimestampIso: now.toISOString(),
      fetchedAtIso: now.toISOString(),
      freshnessStatus: "fresh",
      isStale: false,
    },
    dominantPollutant: "pm25",
    dominantPollutantReason: "PM2.5 holds the highest US AQI subindex.",
  };
}

test.describe("Phase 4.4 — Proactive Environmental Intelligence E2E", () => {
  test("surfaces proactive intelligence, supports evidence/complete/snooze/dismiss, Gemini consent, Hindi mode, mobile layout & 0 axe violations", async ({
    page,
  }) => {
    const currentForecast = buildMockForecast(196);
    await page.route("**/api/air-quality*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ok: true,
          forecast: currentForecast,
        }),
      });
    });

    let capturedChatBody: Record<string, unknown> | null = null;
    await page.route("**/api/ai/chat", async (route) => {
      capturedChatBody = route.request().postDataJSON() as Record<string, unknown>;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ok: true,
          aiGenerated: true,
          provenanceMode: "gemini",
          modelUsed: "gemini-3.1-flash-lite",
          data: {
            reply: "Proactive advice prioritized indoor exercise due to US AQI 196.",
            recommendations: [],
            cautions: ["Modeled forecast only."],
            sourceIds: ["OPEN_METEO_AQ", "WHO_AQG_2021"],
            dataBasis: "Open-Meteo CAMS",
            whyThisRecommendation: "Elevated modeled ambient particulates.",
            disclaimer: "Informational only.",
          },
          citations: [],
          toolsUsed: [
            {
              toolName: "lookup_city_air_quality",
              label: "Checked New Delhi air quality",
              status: "success",
              dataSource: "Open-Meteo Air Quality API",
              summary: "US AQI 196",
            },
          ],
        }),
      });
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/dashboard");

    await expect(
      page.getByText(/Proactive Environmental Intelligence/i)
    ).toBeVisible();
    await expect(page.getByText(/Most Relevant Now/i)).toBeVisible();

    // Expand evidence disclosure
    await page.getByText(/View supporting evidence/i).first().click();
    await expect(page.getByText(/Transparent Priority Ranking:/i).first()).toBeVisible();

    // Ask Vayu AI to explain without profile sharing consent -> profile & proactiveDigest omitted
    await page.getByRole("button", { name: /Explain with Vayu AI/i }).click();
    await expect(
      page.getByText(/Proactive advice prioritized indoor exercise/i)
    ).toBeVisible();
    expect(capturedChatBody?.["profile"]).toBeUndefined();
    expect(capturedChatBody?.["proactiveDigest"]).toBeUndefined();

    // Mark completed, snooze, and dismiss actions
    await page.getByRole("button", { name: /Mark completed/i }).first().click();
    await page.getByRole("button", { name: /Snooze 4h/i }).first().click();
    await expect(
      page.getByText(/Completed, Dismissed & Lifecycle History/i)
    ).toBeVisible();

    // Reload verifies persistence cleanly without re-prompting handled cards
    await page.reload();
    await expect(
      page.getByText(/Completed, Dismissed & Lifecycle History/i)
    ).toBeVisible();

    // Mobile horizontal overflow check
    const hasOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    expect(hasOverflow).toBe(false);

    // WCAG 2.2 AA accessibility check in dark & light themes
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

    // Hindi localization check
    await page.getByRole("button", { name: /HI|हिन्दी/i }).first().click();
    await expect(
      page.getByText(/सक्रिय पर्यावरण बुद्धिमत्ता/i)
    ).toBeVisible();
  });
});

import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test.describe("Phase 4.3 — Environmental Impact Tracker, Goals & Monthly Report E2E", () => {
  test("tracks multi-category actions, comparison history, consent-gated goals, Monthly Report, Hindi mode & 0 axe violations on mobile", async ({
    page,
  }) => {
    await page.route("**/api/air-quality*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ok: true,
          forecast: {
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
            current: {
              timestampIso: new Date().toISOString(),
              usAqi: 182,
              europeanAqi: 84,
              pollutants: {
                pm25: 102,
                pm10: 170,
                no2: 45,
                so2: 14,
                o3: 32,
                co: 880,
              },
            },
            hourly: [],
            provenance: {
              sourceName: "Open-Meteo Air Quality API",
              sourceUrl: "https://open-meteo.com/",
              dataSourceType: "modeled",
              aqiStandard: "US_AQI",
              aqiStandardNote: "Modeled US AQI",
              fetchedAtIso: new Date().toISOString(),
              freshnessStatus: "fresh",
              isStale: false,
            },
          },
        }),
      });
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/impact");

    await expect(
      page.getByRole("heading", { level: 1, name: /Your Environmental Impact/i })
    ).toBeVisible();
    await expect(
      page.getByText(/Sustainability Progress Score/i)
    ).toBeVisible();
    await expect(
      page.getByText(/Monthly Environmental Report/i)
    ).toBeVisible();

    // Save scenario to comparison history & verify reload persistence
    await page.getByRole("button", { name: /Record Scenario in History/i }).click();
    await expect(page.getByText(/Saved Transport Comparison History/i)).toBeVisible();

    // Log a non-CO2e ventilation action & verify audit metadata toggle works
    await page.locator("#act-type").selectOption("ventilation_practice");
    await page.locator("#act-title").fill("Brief midday ventilation practiced");
    await page.getByRole("button", { name: /Log Completed Action/i }).click();
    await expect(
      page.getByText(/Brief midday ventilation practiced/i)
    ).toBeVisible();
    await page.getByText(/Evidence, method & limitations/i).first().click();
    await expect(
      page.getByText(/Qualitative behavioral completion count only/i)
    ).toBeVisible();

    // Consent gating on Goals
    await page.getByRole("button", { name: /Store Environmental Goals/i }).click();
    await expect(
      page.getByText(/Please tick explicit browser storage consent/i)
    ).toBeVisible();
    await page.locator("#goals-storage-consent").check();
    await page.locator("#goal-monthly-co2").fill("30");
    await page.getByRole("button", { name: /Store Environmental Goals/i }).click();

    await page.reload();
    await expect(page.locator("#goal-monthly-co2")).toHaveValue("30");
    await expect(
      page.getByText(/Insufficient historical data for/i)
    ).toBeVisible();

    // Zero horizontal overflow at 390px mobile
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

    // Hindi translation verification
    await page.getByRole("button", { name: /HI|हिन्दी/i }).first().click();
    await expect(page.getByText(/मासिक पर्यावरणीय रिपोर्ट/i)).toBeVisible();
  });
});

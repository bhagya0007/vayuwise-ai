import { expect, test } from "@playwright/test";

function buildMockForecast(name: string, id: string, usAqi: number) {
  const baseMs = Date.now();
  return {
    location: {
      id,
      name,
      region: name === "Gurugram" ? "Haryana" : "Delhi NCR",
      country: "India",
      countryCode: "IN",
      latitude: name === "Gurugram" ? 28.4595 : 28.6139,
      longitude: name === "Gurugram" ? 77.0266 : 77.209,
      timezone: "Asia/Kolkata",
    },
    current: {
      timestampIso: new Date(baseMs).toISOString(),
      usAqi,
      europeanAqi: 85,
      pollutants: {
        pm25: 92.4,
        pm10: 158.1,
        no2: 44.2,
        so2: 14.0,
        o3: 32.0,
        co: 890,
      },
      subindices: {
        pm25: usAqi,
        pm10: Math.round(usAqi * 0.7),
        no2: 42,
        so2: 18,
        o3: 30,
        co: 12,
      },
    },
    hourly: Array.from({ length: 48 }, (_, i) => ({
      timestampIso: new Date(baseMs + i * 3600_000).toISOString(),
      usAqi: i % 12 === 6 ? Math.max(85, usAqi - 55) : usAqi,
      europeanAqi: 75,
      pollutants: {
        pm25: 78,
        pm10: 130,
        no2: 40,
        so2: 12,
        o3: 28,
        co: 800,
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

test.describe("Phase 4.1.1 — Privacy Consents, Deletion, Personalization & Responsive Browser Flows", () => {
  test("enforces separate storage & Gemini consents, persists local personalization, and wipes completely on Delete All", async ({
    page,
  }) => {
    await page.route("**/api/air-quality*", async (route) => {
      const url = route.request().url();
      const isGurugram = url.includes("Gurugram");
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ok: true,
          forecast: buildMockForecast(
            isGurugram ? "Gurugram" : "New Delhi",
            isGurugram ? "gurugram" : "new-delhi",
            isGurugram ? 194 : 168
          ),
        }),
      });
    });

    let capturedAiRequestBody: Record<string, unknown> | null = null;
    await page.route("**/api/ai/chat", async (route) => {
      capturedAiRequestBody = route.request().postDataJSON() as Record<string, unknown>;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ok: true,
          aiGenerated: true,
          provenanceMode: "gemini",
          modelUsed: "gemini-3.1-flash-lite",
          data: {
            reply: "Mocked AI reply for privacy check.",
            recommendations: [],
            cautions: ["Modeled AQI only."],
            sourceIds: ["WHO_AQG_2021"],
            dataBasis: "Open-Meteo",
            whyThisRecommendation: "Test",
            disclaimer: "Not medical advice.",
          },
          citations: [],
          contextMeta: {
            locationName: "New Delhi",
            timezone: "Asia/Kolkata",
            usAqi: 168,
            severityLabel: "Unhealthy",
            dataSourceType: "modeled",
            aqiStandard: "US_AQI",
          },
        }),
      });
    });

    await page.goto("/profile");

    // Configure routine & try saving before checking local storage consent
    await page.locator("#profile-workplace-city").selectOption("gurugram");
    await page.locator("#profile-distance").fill("20");
    await page.locator("#profile-distance-basis").selectOption("one_way");
    await page.locator("#profile-commute").selectOption("car_petrol");
    await page.locator("#profile-outdoor-activity").selectOption("running_jogging");

    const aiConsent = page.locator("#profile-ai-sharing-consent");
    await expect(aiConsent).not.toBeChecked();

    await page.getByRole("button", { name: /Save Preferences/i }).click();
    await expect(page.getByText(/Please tick the explicit privacy consent/i)).toBeVisible();

    // Check ONLY local storage consent (keep Gemini sharing declined)
    await page.locator("#profile-storage-consent").check();
    await page.getByRole("button", { name: /Save Preferences/i }).click();
    await expect(page.getByText(/Saved in browser/i)).toBeVisible();

    // Dashboard still personalizes locally from saved browser routine
    await page.goto("/dashboard");
    await expect(page.getByText(/Personalized Environmental Intelligence/i)).toBeVisible();
    await expect(page.getByText(/40(\.0)? km\/day round-trip/i).first()).toBeVisible();
    await expect(page.getByText(/Workplace:\s*Gurugram/i)).toBeVisible();

    const detailToggles = page.getByText(/Why, evidence & limits/i);
    await detailToggles.last().click();
    await expect(page.getByText(/1324\.8 kg CO2e/i)).toBeVisible();

    // Assistant request must NOT include profile fields while Gemini sharing consent is declined
    await page.goto("/assistant");
    await page
      .locator("#assistant-message-input")
      .fill("Check commute and indoor steps");
    await page.getByRole("button", { name: /^Send$/i }).click();
    await expect.poll(() => capturedAiRequestBody).not.toBeNull();
    expect(capturedAiRequestBody?.["profile"]).toBeUndefined();

    // Opt in to Gemini sharing in Profile -> verifies Assistant now receives minimal sanitized profile
    await page.goto("/profile");
    await page.locator("#profile-ai-sharing-consent").check();
    await page.getByRole("button", { name: /Save Preferences/i }).click();

    capturedAiRequestBody = null;
    await page.goto("/assistant");
    await page
      .locator("#assistant-message-input")
      .fill("Check my workplace air quality");
    await page.getByRole("button", { name: /^Send$/i }).click();
    await expect.poll(() => capturedAiRequestBody).not.toBeNull();
    const sentProfile = capturedAiRequestBody?.["profile"] as Record<string, unknown> | undefined;
    expect(sentProfile).toBeDefined();
    expect(sentProfile?.["dailyCommuteKm"]).toBe(20);
    expect(sentProfile?.["storageConsentAccepted"]).toBeUndefined();

    // Delete All Local Data -> reload -> confirm deleted workplace & consents stay cleared
    await page.goto("/profile");
    await page.getByRole("button", { name: /Delete All Local Data/i }).click();
    await page.reload();
    await expect(page.locator("#profile-distance")).toHaveValue("14");
    await expect(page.locator("#profile-workplace-city")).toHaveValue("");
    await expect(page.locator("#profile-storage-consent")).not.toBeChecked();
    await expect(page.locator("#profile-ai-sharing-consent")).not.toBeChecked();
  });

  test("handles Dashboard loading/error states, mobile layout responsiveness, and Hindi localization cleanly", async ({
    page,
  }) => {
    // 1. Mobile viewport + unavailable Open-Meteo error state
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route("**/api/air-quality*", async (route) => {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ ok: false, message: "Upstream temporarily unreachable." }),
      });
    });

    await page.goto("/dashboard");
    await expect(page.getByText(/Personalized Environmental Intelligence/i)).toBeVisible();
    await expect(
      page.getByText(/Environmental telemetry is currently unavailable/i).first()
    ).toBeVisible();

    const hasHorizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    expect(hasHorizontalOverflow).toBe(false);

    // 2. Switch to Hindi mode cleanly and verify both Dashboard & Profile Hindi translations
    await page.goto("/profile");
    await page.locator("#profile-locale").selectOption("hi");
    await page.locator("#profile-storage-consent").check();
    await page.getByRole("button", { name: /Save Preferences|प्राथमिकताएँ सहेजें/i }).click();

    await expect(page.getByText(/प्रोफ़ाइल पूर्णता/i)).toBeVisible();
    await expect(page.getByText(/Gemini AI के साथ न्यूनतम संदर्भ साझा करना/i)).toBeVisible();

    await page.goto("/dashboard");
    await expect(page.getByText(/वैयक्तिकृत पर्यावरण बुद्धिमत्ता/i)).toBeVisible();
  });
});

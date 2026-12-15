import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { getDemoForecast } from "@/lib/demo/air-quality-demo";

const delhiForecast = getDemoForecast("new-delhi");

test.describe("Phase 1 QA-Driven Responsive & Accessibility Verification", () => {
  test("Bug #8: 320px viewport has zero horizontal overflow and keeps AQI & mode selectors readable", async ({
    page,
  }) => {
    await page.route("**/api/air-quality**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ok: true,
          forecast: {
            ...delhiForecast,
            provenance: {
              ...delhiForecast.provenance,
              dataSourceType: "modeled",
              freshnessStatus: "fresh",
              isStale: false,
            },
          },
        }),
      });
    });

    await page.setViewportSize({ width: 320, height: 640 });

    for (const routePath of ["/dashboard", "/impact", "/sustainability", "/profile"]) {
      await page.goto(routePath);
      await page.waitForTimeout(400);

      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(
        overflow.scrollWidth,
        `Horizontal overflow detected on ${routePath} at 320px`
      ).toBeLessThanOrEqual(overflow.clientWidth);
    }

    // Check Impact exposure AQI comparison tab selectors at 320px
    await page.goto("/impact");
    const outdoorTab = page.getByRole("tab", { name: /Outdoor Exposure/i });
    if (await outdoorTab.isVisible().catch(() => false)) {
      await outdoorTab.click();
    } else {
      const outdoorBtn = page.getByRole("button", { name: /Outdoor Exposure/i });
      if (await outdoorBtn.isVisible().catch(() => false)) {
        await outdoorBtn.click();
      }
    }

    const baseSelect = page.locator("#exp-base-hour");
    if (await baseSelect.isVisible().catch(() => false)) {
      const box = await baseSelect.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.width).toBeGreaterThan(150);
      expect(box!.x + box!.width).toBeLessThanOrEqual(320);
      const selectedOptionText = await baseSelect.evaluate((el) => {
        const select = el as HTMLSelectElement;
        return select.options[select.selectedIndex]?.text ?? "";
      });
      expect(selectedOptionText).toContain("AQI");
    }
  });

  test("Bug #9 & #5: collapsed sidebar logo has accessible name and Dashboard displays date + timezone in exposure window", async ({
    page,
  }) => {
    await page.route("**/api/air-quality**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ok: true,
          forecast: {
            ...delhiForecast,
            provenance: {
              ...delhiForecast.provenance,
              dataSourceType: "modeled",
              freshnessStatus: "fresh",
              isStale: false,
            },
          },
        }),
      });
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/dashboard");

    // Verify Bug #5: visible Forecast Lowest / exposure window displays date, timezone & non-safe distinction
    const lowerWindowHeading = page.getByText(/Forecast Lowest/i);
    await expect(lowerWindowHeading).toBeVisible();
    await expect(lowerWindowHeading.locator("..").getByText(/Asia\/Kolkata/i)).toBeVisible();
    await expect(lowerWindowHeading.locator("..").getByText(/never safe air/i)).toBeVisible();

    // Check Axe before collapse, then collapse desktop sidebar and verify accessible name & 0 Axe violations
    const axeExpanded = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(axeExpanded.violations).toEqual([]);

    await page.getByRole("button", { name: /Collapse sidebar/i }).click();
    const sidebarLogoLink = page.locator('aside a[href="/"]').first();
    await expect(sidebarLogoLink).toHaveAccessibleName(/VayuWise AI/i);

    const axeCollapsed = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(axeCollapsed.violations).toEqual([]);
  });
});

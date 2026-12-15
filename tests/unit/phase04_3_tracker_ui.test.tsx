// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ImpactView } from "@/components/modules/ImpactView";
import { SustainabilityView } from "@/components/modules/SustainabilityView";
import { AppProviders } from "@/components/providers/AppProviders";
import { getDemoForecast } from "@/lib/demo/air-quality-demo";
import { DEFAULT_FAMILY_PROFILE } from "@/lib/personalization/profile-storage";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(""),
}));

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...rest
  }: AnchorHTMLAttributes<HTMLAnchorElement> & {
    href: string;
    children: ReactNode;
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const delhiForecast = getDemoForecast("new-delhi");

describe("Phase 4.3 — ImpactView & SustainabilityView Progress Tracker UI, Goals Consent & EN/HI", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  test("ImpactView syncs one-way profile distance, saves comparison history, enforces goal consent, and renders Hindi mode cleanly", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({ ok: true, forecast: delhiForecast }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      )
    );

    window.localStorage.setItem(
      "vayuwise.profile.v1",
      JSON.stringify({
        ...DEFAULT_FAMILY_PROFILE,
        primaryCommute: "car_petrol",
        dailyCommuteKm: 10,
        commuteDistanceBasis: "one_way",
        storageConsentAccepted: true,
        aiProfileSharingConsentAccepted: false,
      })
    );

    Object.defineProperty(window, "innerWidth", { writable: true, value: 390 });

    render(
      <AppProviders>
        <ImpactView />
      </AppProviders>
    );

    // 10 km one_way syncs to 20 km/day round-trip (car_petrol vs metro = 662.4 kg CO2e/yr)
    await waitFor(() => {
      expect(screen.getAllByText(/662\.4/).length).toBeGreaterThan(0);
    });
    expect(screen.getByText(/One-Way Distance \(auto ×2\)/i)).toBeTruthy();

    // Save scenario to comparison history
    fireEvent.click(
      screen.getByRole("button", { name: /Record Scenario in History/i })
    );
    expect(screen.getByText(/Saved Transport Comparison History/i)).toBeTruthy();
    expect(window.localStorage.getItem("vayuwise.comparisons.v1")).toContain(
      "662.4"
    );

    // Goal saving blocked cleanly unless consent checkbox is checked
    fireEvent.click(
      screen.getByRole("button", { name: /Store Environmental Goals/i })
    );
    expect(screen.getByText(/Please tick explicit browser storage consent/i)).toBeTruthy();
    expect(window.localStorage.getItem("vayuwise.goals.v1")).toBeNull();

    // Check consent box & save custom target -> persists cleanly
    fireEvent.change(screen.getByLabelText(/Monthly CO₂e \(kg\)/i), {
      target: { value: "40" },
    });
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: /explicitly consent to storing my environmental goals/i,
      })
    );
    fireEvent.click(
      screen.getByRole("button", { name: /Store Environmental Goals/i })
    );
    expect(window.localStorage.getItem("vayuwise.goals.v1")).toContain("40");

    // Log a new exposure action category -> prevents duplicate & reveals audit metadata
    fireEvent.change(screen.getByLabelText(/Action Type/i), {
      target: { value: "outdoor_exposure_action" },
    });
    fireEvent.change(screen.getByLabelText(/Note \/ Description/i), {
      target: { value: "Shifted run to daytime window" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Log Completed Action/i }));
    expect(screen.getByText(/Shifted run to daytime window/i)).toBeTruthy();
    expect(screen.getByText(/Evidence, method & limitations/i)).toBeTruthy();
    expect(screen.getByText(/Monthly Environmental Report/i)).toBeTruthy();

    // Reset goals removes stored goals key cleanly
    fireEvent.click(screen.getByRole("button", { name: /Reset Goals/i }));
    expect(window.localStorage.getItem("vayuwise.goals.v1")).toBeNull();
  });

  test("SustainabilityView renders live progress link & Hindi localization cleanly", () => {
    window.localStorage.setItem("vayuwise.locale.v1", "hi");
    render(
      <AppProviders>
        <SustainabilityView />
      </AppProviders>
    );

    expect(screen.getByText(/स्थिरता प्रगति स्कोर:/i)).toBeTruthy();
    expect(screen.getByRole("link", { name: /लक्ष्य और मासिक रिपोर्ट देखें/i })).toBeTruthy();
  });
});

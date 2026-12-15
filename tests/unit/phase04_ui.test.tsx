// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { AssistantView } from "@/components/assistant/AssistantView";
import { PersonalizedIntelligenceSection } from "@/components/dashboard/PersonalizedIntelligenceSection";
import { ProfileView } from "@/components/profile/ProfileView";
import { AppProviders } from "@/components/providers/AppProviders";
import { getDemoForecast, getDemoLocationById } from "@/lib/demo/air-quality-demo";
import { DEFAULT_FAMILY_PROFILE } from "@/lib/personalization/profile-storage";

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
const gurugramLoc = getDemoLocationById("gurugram");

describe("Phase 4.1 — Profile Consent, Completeness, Persistence & Personalized Dashboard UI", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  test("ProfileView enforces explicit privacy consent before saving optional routine fields and supports reset", () => {
    render(
      <AppProviders>
        <ProfileView />
      </AppProviders>
    );

    expect(screen.getByRole("progressbar", { name: /Profile Completeness/i })).toBeTruthy();

    fireEvent.change(screen.getByLabelText(/Optional Workplace City/i), {
      target: { value: gurugramLoc.id },
    });
    fireEvent.change(screen.getByLabelText(/Commute Distance \(km\)/i), {
      target: { value: "20" },
    });
    fireEvent.change(screen.getByLabelText(/Distance Basis/i), {
      target: { value: "one_way" },
    });

    expect(screen.getByText(/40(\.0)? km\/day round-trip/i)).toBeTruthy();

    // Must refuse persistence until explicit consent checkbox is checked
    fireEvent.click(screen.getByRole("button", { name: /Save Preferences/i }));
    expect(screen.getByRole("alert").textContent).toMatch(/explicit privacy consent/i);
    expect(window.localStorage.getItem("vayuwise.profile.v1")).toBeNull();

    // Consent 2 (Gemini sharing) is optional and unchecked by default
    const aiConsentBox = screen.getByRole("checkbox", {
      name: /share my minimal non-sensitive routine context with Gemini/i,
    }) as HTMLInputElement;
    expect(aiConsentBox.checked).toBe(false);

    // Check explicit storage consent box ONLY (leaving AI sharing declined) and save
    fireEvent.click(
      screen.getByRole("checkbox", { name: /explicitly consent to storing/i })
    );
    fireEvent.click(screen.getByRole("button", { name: /Save Preferences/i }));

    const savedRaw = window.localStorage.getItem("vayuwise.profile.v1");
    expect(savedRaw).not.toBeNull();
    expect(savedRaw).toContain('"commuteDistanceBasis":"one_way"');
    expect(savedRaw).toContain('"storageConsentAccepted":true');
    expect(savedRaw).toContain('"aiProfileSharingConsentAccepted":false');
    expect(savedRaw).toContain('"Gurugram"');
    expect(screen.getByText(/Saved in browser/i)).toBeTruthy();

    // Reset removes stored profile and clears both consents cleanly
    fireEvent.click(screen.getByRole("button", { name: /Reset to Defaults/i }));
    expect(window.localStorage.getItem("vayuwise.profile.v1")).toBeNull();
    expect(window.localStorage.getItem("vayuwise.selectedLocation.v1")).toBeNull();
    expect(screen.getByText(/Unsaved defaults/i)).toBeTruthy();
  });

  test("declining Gemini sharing omits profile from Assistant API calls while opt-in sends sanitized context, and Delete All clears cached state", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      void init;
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/air-quality")) {
        return new Response(
          JSON.stringify({ ok: true, forecast: delhiForecast }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({
          ok: true,
          aiGenerated: true,
          provenanceMode: "gemini",
          data: {
            reply: "Stay indoors with sealed windows.",
            recommendations: [],
            cautions: ["Modeled data"],
            sourceIds: ["WHO_AQG_2021"],
            dataBasis: "Open-Meteo",
            whyThisRecommendation: "Elevated AQI",
            disclaimer: "Info only",
          },
          citations: [],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    // Seed saved local profile WITH storage consent, WITHOUT Gemini sharing consent
    window.localStorage.setItem(
      "vayuwise.profile.v1",
      JSON.stringify({
        ...DEFAULT_FAMILY_PROFILE,
        workplaceLocation: gurugramLoc,
        dailyCommuteKm: 22,
        scheduleWindowSummary: "Private calendar note",
        storageConsentAccepted: true,
        aiProfileSharingConsentAccepted: false,
      })
    );

    render(
      <AppProviders>
        <AssistantView />
      </AppProviders>
    );

    const input = screen.getByLabelText(/Ask a question about air quality/i);
    fireEvent.change(input, { target: { value: "Protect my family" } });
    fireEvent.click(screen.getByRole("button", { name: /^Send$/i }));

    await waitFor(() => {
      const aiCalls = fetchMock.mock.calls.filter(([u]) =>
        String(u).includes("/api/ai/chat")
      );
      expect(aiCalls).toHaveLength(1);
      const sentBody = JSON.parse(
        ((aiCalls[0]?.[1] as RequestInit | undefined)?.body as string) ?? "{}"
      );
      expect(sentBody.profile).toBeUndefined();
    });

    // Enable opt-in AI sharing consent and confirm AssistantView sends ONLY sanitized fields
    cleanup();
    fetchMock.mockClear();
    window.localStorage.setItem(
      "vayuwise.profile.v1",
      JSON.stringify({
        ...DEFAULT_FAMILY_PROFILE,
        workplaceLocation: gurugramLoc,
        dailyCommuteKm: 22,
        scheduleWindowSummary: "Private calendar note",
        storageConsentAccepted: true,
        aiProfileSharingConsentAccepted: true,
      })
    );
    window.localStorage.setItem(
      "vayuwise.selectedLocation.v1",
      JSON.stringify(gurugramLoc)
    );

    render(
      <AppProviders>
        <AssistantView />
      </AppProviders>
    );
    fireEvent.change(screen.getByLabelText(/Ask a question about air quality/i), {
      target: { value: "Check my commute impact" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Send$/i }));

    await waitFor(() => {
      const aiCalls = fetchMock.mock.calls.filter(([u]) =>
        String(u).includes("/api/ai/chat")
      );
      expect(aiCalls).toHaveLength(1);
      const sentBody = JSON.parse(
        ((aiCalls[0]?.[1] as RequestInit | undefined)?.body as string) ?? "{}"
      );
      expect(sentBody.profile?.dailyCommuteKm).toBe(22);
      expect(sentBody.profile?.workplaceLocation?.name).toBe("Gurugram");
      expect(sentBody.profile?.scheduleWindowSummary).toBeUndefined();
      expect(sentBody.profile?.storageConsentAccepted).toBeUndefined();
    });

    // Now simulate Delete All Local Data from ProfileView and confirm full wipe after remount
    cleanup();
    render(
      <AppProviders>
        <ProfileView />
      </AppProviders>
    );

    expect(
      (screen.getByLabelText(/Commute Distance \(km\)/i) as HTMLInputElement).value
    ).toBe("22");

    fireEvent.click(screen.getByRole("button", { name: /Delete All Local Data/i }));
    expect(window.localStorage.getItem("vayuwise.profile.v1")).toBeNull();
    expect(window.localStorage.getItem("vayuwise.selectedLocation.v1")).toBeNull();
    expect(window.localStorage.getItem("vayuwise.cityId.v1")).toBeNull();
    expect(window.localStorage.getItem("vayuwise.recentLocations.v1")).toBeNull();

    cleanup();
    render(
      <AppProviders>
        <ProfileView />
      </AppProviders>
    );
    expect(
      (screen.getByLabelText(/Commute Distance \(km\)/i) as HTMLInputElement).value
    ).toBe("14");
    expect(
      (
        screen.getByRole("checkbox", {
          name: /explicitly consent to storing/i,
        }) as HTMLInputElement
      ).checked
    ).toBe(false);
    expect(
      (
        screen.getByRole("checkbox", {
          name: /share my minimal non-sensitive routine context with Gemini/i,
        }) as HTMLInputElement
      ).checked
    ).toBe(false);
  });

  test("AppProviders & ProfileView recover gracefully from corrupted localStorage", () => {
    window.localStorage.setItem("vayuwise.profile.v1", "{not-valid-json");
    window.localStorage.setItem("vayuwise.selectedLocation.v1", "[broken");

    render(
      <AppProviders>
        <ProfileView />
      </AppProviders>
    );

    expect(screen.getByText(/Unsaved defaults/i)).toBeTruthy();
    expect(
      (screen.getByLabelText(/Commute Distance \(km\)/i) as HTMLInputElement).value
    ).toBe("14");
  });

  test("PersonalizedIntelligenceSection renders loading, empty/unsaved prompt, error, and expandable bilingual cards cleanly", () => {
    const { rerender } = render(
      <PersonalizedIntelligenceSection
        profile={DEFAULT_FAMILY_PROFILE}
        hasSavedProfile={false}
        forecast={null}
        loading={true}
        apiError={null}
        locale="en"
      />
    );
    expect(screen.getByLabelText(/Personalized Environmental Intelligence/i)).toBeTruthy();

    // Missing/unsaved profile + API error state
    rerender(
      <PersonalizedIntelligenceSection
        profile={DEFAULT_FAMILY_PROFILE}
        hasSavedProfile={false}
        forecast={null}
        loading={false}
        apiError="Upstream Open-Meteo timeout"
        locale="en"
      />
    );
    expect(screen.getByText(/Showing default routine guidance/i)).toBeTruthy();
    expect(screen.getByRole("status").textContent).toMatch(/unavailable/i);
    expect(screen.getByRole("link", { name: /Quick Setup/i })).toBeTruthy();

    // Active mobile viewport width & complete populated card set with Hindi locale
    Object.defineProperty(window, "innerWidth", { writable: true, value: 390 });
    rerender(
      <PersonalizedIntelligenceSection
        profile={{
          ...DEFAULT_FAMILY_PROFILE,
          workplaceLocation: gurugramLoc,
          storageConsentAccepted: true,
        }}
        hasSavedProfile={true}
        forecast={delhiForecast}
        loading={false}
        apiError={null}
        locale="hi"
      />
    );
    expect(screen.getByText(/वैयक्तिकृत पर्यावरण बुद्धिमत्ता/i)).toBeTruthy();
    expect(screen.getByText(/कार्यस्थल:\s*Gurugram/i)).toBeTruthy();
    expect(screen.getAllByText(/कारण, साक्ष्य व सीमाएँ देखें/i)).toHaveLength(5);
  });
});

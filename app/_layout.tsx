import "../global.css";

import * as React from "react";
import { Stack } from "expo-router";
import { useFonts } from "expo-font";
import { Outfit_600SemiBold } from "@expo-google-fonts/outfit";
import { ThemeProvider as NavThemeProvider, DefaultTheme } from "@react-navigation/native";

import { AuthProvider } from "@/context/supabase-provider";
import { DrawerProvider } from "@/context/drawer-provider";
import { NotificationsProvider } from "@/context/notifications-provider";
import Header from "@/components/layout/Header";
import { PersonPairProvider } from "@/theme/PersonPairProvider";
import { DEFAULT_PAIR } from "@/theme/pair-choice";
import type { PersonPairIds } from "@/theme/usePersonColors";
import { NEUTRAL } from "@/theme/neutrals";
import { useOtaUpdates } from "@/hooks/useOtaUpdates";
import { initSentry } from "@/lib/sentry";
import * as Sentry from "@sentry/react-native";

// Before the first render, so a crash while mounting is reported. A no-op
// without EXPO_PUBLIC_SENTRY_DSN and in development (lib/sentry.ts).
initSentry();

/**
 * React Navigation theme: background = app fill (`NEUTRAL.bg`); card =
 * transparent so screens don't paint over it.
 *
 * A constant, not a branch. v1 is light only (tokens.md §3) — the neutrals
 * have no dark values and the person presets are picked against a light
 * ground — so there is nothing for a colour mode to switch between.
 */
const LightNavTheme = {
	...DefaultTheme,
	colors: {
		...DefaultTheme.colors,
		background: NEUTRAL.bg,
		card: "transparent",
	},
};

/**
 * The app's one person pair, and the only thing that holds it.
 *
 * `PersonPairProvider` is stateless by design (it is the sole writer of the
 * CSS vars *and* the context, and owning state as well would give it two
 * jobs), so the state lives here — above the navigator, so a pick re-themes
 * every screen, the header and the drawer at once. Who the pair *belongs to*
 * is a question this cannot answer: it is mounted outside `AuthProvider`.
 * `PersistedPersonPair`, down in the protected shell, answers it.
 */
function RootPersonPair({ children }: { children: React.ReactNode }) {
	const [pair, setPair] = React.useState<PersonPairIds>(DEFAULT_PAIR);

	return (
		// `onChange` is the state setter itself, not a wrapper around it:
		// `PersistedPersonPair` down the tree reads it through `usePersonPair`
		// and calls it from an effect, so it is kept plain and stable here
		// rather than re-created on every render.
		<PersonPairProvider a={pair.a} b={pair.b} onChange={setPair}>
			{children}
		</PersonPairProvider>
	);
}

function AppLayout() {
	// v2 sets text in the system font; Outfit is only the wordmark
	// (components/layout/app-bar.tsx). Wait for it so the bar doesn't reflow,
	// but not past a failure: `loaded` never turns true if the font errors, and
	// waiting on it alone would hold the splash forever. On an error the
	// wordmark falls back to the system font.
	const [fontsLoaded, fontError] = useFonts({ Outfit_600SemiBold });
	// Downloads a newer OTA update on each return to the foreground; it is
	// applied on the next cold start. No-op in dev, on web and in Expo Go.
	useOtaUpdates();

	if (!fontsLoaded && !fontError) {
		return null;
	}

	return (
		// Outside the navigator so the pair's CSS vars and context reach every
		// screen, header and drawer alike — it is the sole writer of both.
		<RootPersonPair>
			<NavThemeProvider value={LightNavTheme}>
				<AuthProvider>
					<DrawerProvider>
						{/* Push notifications. Here, not in the protected shell, because
						    the settings sheet lives in the root Stack's header, outside
						    that shell's tree. Inert without a session, and off iOS. */}
						<NotificationsProvider>
							<Stack
								screenOptions={{
									headerShown: false,
									gestureEnabled: false,
									header: ({ route, options: screenOptions }) => {
										if (!screenOptions?.headerShown) return null;
										return <Header {...(screenOptions as any).headerProps} />;
									},
								}}
							>
								{/* Welcome page - no header */}
								<Stack.Screen
									name="welcome"
									options={{
										headerShown: false,
									}}
								/>

								{/* Auth pages - header with back button */}
								<Stack.Screen
									name="sign-up"
									options={
										{
											presentation: "modal",
											headerShown: true,
											headerProps: { showBackButton: true },
											gestureEnabled: true,
										} as any
									}
								/>
								<Stack.Screen
									name="sign-in"
									options={
										{
											presentation: "modal",
											headerShown: true,
											headerProps: { showBackButton: true },
											gestureEnabled: true,
										} as any
									}
								/>
								<Stack.Screen
									name="forgot-password"
									options={
										{
											presentation: "modal",
											headerShown: true,
											headerProps: { showBackButton: true },
											gestureEnabled: true,
										} as any
									}
								/>
								<Stack.Screen
									name="reset-password"
									options={
										{
											headerShown: true,
											headerProps: { showBackButton: false },
											gestureEnabled: false,
										} as any
									}
								/>
								{/* Where a sign-up confirmation link opened on the web lands.
							    Like reset-password, its only way out is its button. */}
								<Stack.Screen
									name="email-confirmed"
									options={
										{
											headerShown: true,
											headerProps: { showBackButton: false },
											gestureEnabled: false,
										} as any
									}
								/>
								<Stack.Screen
									name="change-password"
									options={
										{
											presentation: "modal",
											headerShown: true,
											headerProps: { showBackButton: true },
											gestureEnabled: true,
										} as any
									}
								/>

								<Stack.Screen
									name="delete-account"
									options={
										{
											presentation: "modal",
											headerShown: true,
											headerProps: { showBackButton: true },
											gestureEnabled: true,
										} as any
									}
								/>

								{/* Public info pages — reachable signed in or out, and linked from
							    App Store Connect, so the auth router leaves them alone
							    (PUBLIC_ROUTES in context/supabase-provider.tsx). */}
								<Stack.Screen
									name="privacy"
									options={
										{
											presentation: "modal",
											headerShown: true,
											headerProps: { showBackButton: true },
											gestureEnabled: true,
										} as any
									}
								/>
								<Stack.Screen
									name="support"
									options={
										{
											presentation: "modal",
											headerShown: true,
											headerProps: { showBackButton: true },
											gestureEnabled: true,
										} as any
									}
								/>

								{/* Protected routes - header; the shell paints its own `bg` so the content stays transparent */}
								<Stack.Screen
									name="(protected)"
									options={
										{
											headerShown: true,
											headerProps: { showBackButton: true },
											contentStyle: { backgroundColor: "transparent" },
										} as any
									}
								/>
							</Stack>
						</NotificationsProvider>
					</DrawerProvider>
				</AuthProvider>
			</NavThemeProvider>
		</RootPersonPair>
	);
}

// Reports render errors that reach the root.
export default Sentry.wrap(AppLayout);

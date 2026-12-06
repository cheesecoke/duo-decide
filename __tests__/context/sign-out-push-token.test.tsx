import * as React from "react";
import { act, render, waitFor } from "@testing-library/react-native";
import { SplashScreen } from "expo-router";

import { supabase } from "@/config/supabase";
import { AuthProvider, useAuth } from "@/context/supabase-provider";

/**
 * Sign-out removes this phone's push token first — while the session can
 * still pass RLS on `push_tokens` — so the next person on this phone never
 * gets the last one's notifications. It is fail-soft and bounded
 * (lib/notifications.ts), so it can never hold the sign-out itself.
 */

const mockUnregister = jest.fn(() => Promise.resolve());
jest.mock("@/lib/notifications", () => ({
	unregisterPushToken: () => mockUnregister(),
}));

let auth: ReturnType<typeof useAuth>;
function Grab() {
	auth = useAuth();
	return null;
}

const order: string[] = [];

beforeEach(() => {
	order.length = 0;
	mockUnregister.mockImplementation(() => {
		order.push("unregister");
		return Promise.resolve();
	});
	Object.assign(supabase.auth, {
		onAuthStateChange: jest.fn(() => ({ data: { subscription: { unsubscribe: jest.fn() } } })),
		signOut: jest.fn(() => {
			order.push("signOut");
			return Promise.resolve({ error: null });
		}),
	});
});

async function renderProvider() {
	render(
		<AuthProvider>
			<Grab />
		</AuthProvider>,
	);
	await waitFor(() => expect(SplashScreen.hideAsync).toHaveBeenCalled());
}

describe("signOut and the push token", () => {
	it("removes the token, then signs out", async () => {
		await renderProvider();
		await act(() => auth.signOut());
		expect(order).toEqual(["unregister", "signOut"]);
	});

	it("account deletion leaves it to the cascade", async () => {
		Object.assign(supabase, { rpc: jest.fn(() => Promise.resolve({ data: null, error: null })) });
		await renderProvider();
		await act(() => auth.deleteAccount());
		expect(mockUnregister).not.toHaveBeenCalled();
	});
});

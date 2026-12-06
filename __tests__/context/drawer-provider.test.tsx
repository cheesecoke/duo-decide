import * as React from "react";
import { Text } from "react-native";
import { act, render, screen } from "@testing-library/react-native";

import { DrawerProvider, useDrawer } from "@/context/drawer-provider";

/**
 * `requestClose` — the sheet's own ways out (close circle, scrim, Android
 * back) go through it, so a sheet can ask before it goes. The Create Decision
 * sheet's "Save as a draft?" depends on it; every other sheet just closes.
 */
let drawer: ReturnType<typeof useDrawer>;

function Probe() {
	drawer = useDrawer();
	return (
		<Text testID="probe">
			{drawer.isVisible ? `open:${drawer.title}:${drawer.drawerType}` : "closed"}
		</Text>
	);
}

const state = () => screen.getByTestId("probe").props.children;

beforeEach(() => {
	render(
		<DrawerProvider>
			<Probe />
		</DrawerProvider>,
	);
});

describe("DrawerProvider.requestClose", () => {
	it("closes a sheet that has no guard", () => {
		act(() => drawer.showDrawer("Settings", <Text>body</Text>, { type: "settings" }));
		expect(state()).toBe("open:Settings:settings");

		act(() => drawer.requestClose());
		expect(state()).toBe("closed");
	});

	it("runs the open sheet's guard instead of closing", () => {
		const guard = jest.fn();
		act(() =>
			drawer.showDrawer("Create Decision", <Text>form</Text>, {
				type: "createDecision",
				onRequestClose: guard,
			}),
		);

		act(() => drawer.requestClose());
		expect(guard).toHaveBeenCalledTimes(1);
		expect(state()).toBe("open:Create Decision:createDecision");
	});

	it("forgets the guard once the sheet is hidden or replaced", () => {
		const guard = jest.fn();
		act(() => drawer.showDrawer("Create Decision", <Text>form</Text>, { onRequestClose: guard }));
		act(() => drawer.hideDrawer());
		act(() => drawer.showDrawer("Delete this decision?", <Text>confirm</Text>));
		act(() => drawer.requestClose());

		expect(guard).not.toHaveBeenCalled();
		expect(state()).toBe("closed");
	});

	it("updateContent can retitle the open sheet, and keeps the title when not given one", () => {
		act(() => drawer.showDrawer("Create Decision", <Text>form</Text>, { type: "createDecision" }));
		act(() => drawer.updateContent(<Text>prompt</Text>, "Save as a draft?"));
		expect(state()).toBe("open:Save as a draft?:createDecision");

		act(() => drawer.updateContent(<Text>prompt again</Text>));
		expect(state()).toBe("open:Save as a draft?:createDecision");
	});
});

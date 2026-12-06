import { render, screen, userEvent } from "@testing-library/react-native";
import * as React from "react";

import { Switch, SwitchRow } from "@/components/ui/reusables/switch/switch";

// Behaviour and accessibility only — nativewind/babel is off in jest, so no
// class is asserted (see chip.test.tsx). `getByRole` does not resolve a
// mocked Pressable here (see tab-bar.test.tsx), so each control is found by
// its accessible name and its `role` asserted on the node.

function control(name: string) {
	const node = screen.getByLabelText(name);
	expect(node.props.role).toBe("switch");
	return node;
}

describe("Switch", () => {
	it("is a named switch that reports its state", () => {
		render(<Switch checked onCheckedChange={jest.fn()} accessibilityLabel="Notifications" />);

		const node = control("Notifications");
		expect(node.props.accessibilityState).toEqual({ checked: true, disabled: false });
	});

	it("asks for the opposite of what it shows", async () => {
		const onCheckedChange = jest.fn();
		const user = userEvent.setup();
		const { rerender } = render(
			<Switch checked onCheckedChange={onCheckedChange} accessibilityLabel="Notifications" />,
		);

		await user.press(control("Notifications"));
		expect(onCheckedChange).toHaveBeenLastCalledWith(false);

		rerender(
			<Switch checked={false} onCheckedChange={onCheckedChange} accessibilityLabel="Notifications" />,
		);
		await user.press(control("Notifications"));
		expect(onCheckedChange).toHaveBeenLastCalledWith(true);
	});

	it("does nothing while disabled, and says so", async () => {
		const onCheckedChange = jest.fn();
		render(
			<Switch checked onCheckedChange={onCheckedChange} accessibilityLabel="Notifications" disabled />,
		);

		const node = control("Notifications");
		expect(node.props.accessibilityState).toEqual({ checked: true, disabled: true });
		await userEvent.setup().press(node);
		expect(onCheckedChange).not.toHaveBeenCalled();
	});

	it("reaches a 44 pt target past its 30 pt track", () => {
		render(<Switch checked onCheckedChange={jest.fn()} accessibilityLabel="Notifications" />);
		const { hitSlop } = control("Notifications").props;
		expect(30 + hitSlop.top + hitSlop.bottom).toBeGreaterThanOrEqual(44);
	});

	it("keeps the drawn track out of the accessibility tree", () => {
		render(<Switch checked onCheckedChange={jest.fn()} accessibilityLabel="Notifications" />);
		expect(
			screen.getByTestId("switch-track", { includeHiddenElements: true }).props
				.accessibilityElementsHidden,
		).toBe(true);
	});
});

describe("SwitchRow", () => {
	it("is one switch: the label is its name and the detail its hint", () => {
		render(
			<SwitchRow
				checked={false}
				onCheckedChange={jest.fn()}
				accessibilityLabel="It's your turn"
				detail="When a poll moves on and needs your pick"
			/>,
		);

		const row = control("It's your turn");
		expect(row.props.accessibilityHint).toBe("When a poll moves on and needs your pick");
		expect(row.props.accessibilityState).toEqual({ checked: false, disabled: false });
		expect(screen.getByText("It's your turn")).toBeTruthy();
		expect(screen.getByText("When a poll moves on and needs your pick")).toBeTruthy();
		// One control per row: the track inside is not a second switch.
		expect(
			screen.getByTestId("switch-track", { includeHiddenElements: true }).props.role,
		).toBeUndefined();
	});

	it("a press anywhere on the row flips it", async () => {
		const onCheckedChange = jest.fn();
		render(
			<SwitchRow checked onCheckedChange={onCheckedChange} accessibilityLabel="A decision is made" />,
		);

		await userEvent.setup().press(screen.getByText("A decision is made"));
		expect(onCheckedChange).toHaveBeenCalledWith(false);
	});

	it("can show a label different from its accessible name", () => {
		render(
			<SwitchRow
				checked
				onCheckedChange={jest.fn()}
				accessibilityLabel="Deadline reminders"
				label="Deadline coming up"
			/>,
		);
		expect(control("Deadline reminders")).toBeTruthy();
		expect(screen.getByText("Deadline coming up")).toBeTruthy();
	});

	it("does nothing while disabled", async () => {
		const onCheckedChange = jest.fn();
		render(
			<SwitchRow
				checked
				disabled
				onCheckedChange={onCheckedChange}
				accessibilityLabel="A decision is made"
			/>,
		);
		await userEvent.setup().press(control("A decision is made"));
		expect(onCheckedChange).not.toHaveBeenCalled();
		expect(control("A decision is made").props.accessibilityState).toEqual({
			checked: true,
			disabled: true,
		});
	});
});

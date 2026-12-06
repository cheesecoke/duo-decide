import type { Meta, StoryObj } from "@storybook/react-native-web-vite";
import * as React from "react";
import { View } from "react-native";

import { Switch, SwitchRow } from "@/components/ui/reusables/switch/switch";

/**
 * Switch — on is `cta` with a `surface` thumb, off is `ink-3`. The thumb
 * slides on `spring.gentle`; with Reduce Motion on it jumps.
 *
 * `SwitchRow` is the settings slab (`surface-2`, `radius.field`) that is one
 * switch: press anywhere on it. The `Live` stories own their state, so the
 * slide can be watched.
 */
const meta = {
	title: "Reusables/Switch",
	component: Switch,
	args: { checked: true, onCheckedChange: () => {}, accessibilityLabel: "Notifications" },
	decorators: [
		(Story) => (
			<View className="w-full max-w-md gap-4 self-center bg-surface p-5">
				<Story />
			</View>
		),
	],
} satisfies Meta<typeof Switch>;

export default meta;

type Story = StoryObj<typeof meta>;

export const On: Story = {};

export const Off: Story = { args: { checked: false } };

export const DisabledOn: Story = { name: "Disabled, on", args: { disabled: true } };

export const DisabledOff: Story = {
	name: "Disabled, off",
	args: { checked: false, disabled: true },
};

function LiveSwitch() {
	const [checked, setChecked] = React.useState(true);
	return (
		<Switch checked={checked} onCheckedChange={setChecked} accessibilityLabel="Notifications" />
	);
}

/** Press it: the thumb slides. */
export const Live: Story = { render: () => <LiveSwitch /> };

export const RowOn: Story = {
	name: "Row, on",
	render: () => (
		<SwitchRow
			checked
			onCheckedChange={() => {}}
			accessibilityLabel="It's your turn"
			detail="When a poll moves on and needs your pick"
		/>
	),
};

export const RowOff: Story = {
	name: "Row, off",
	render: () => (
		<SwitchRow
			checked={false}
			onCheckedChange={() => {}}
			accessibilityLabel="Deadline coming up"
			detail="A heads-up before time runs out"
		/>
	),
};

export const RowNoDetail: Story = {
	name: "Row, label only",
	render: () => (
		<SwitchRow checked onCheckedChange={() => {}} accessibilityLabel="A decision is made" />
	),
};

export const RowDisabled: Story = {
	name: "Row, disabled",
	render: () => (
		<SwitchRow
			checked
			disabled
			onCheckedChange={() => {}}
			accessibilityLabel="A new decision for you"
			detail="When Sam starts one you can weigh in on"
		/>
	),
};

function LiveRows() {
	const [one, setOne] = React.useState(true);
	const [two, setTwo] = React.useState(false);
	return (
		<View className="gap-1.5">
			<SwitchRow
				checked={one}
				onCheckedChange={setOne}
				accessibilityLabel="It's your turn"
				detail="When a poll moves on and needs your pick"
			/>
			<SwitchRow
				checked={two}
				onCheckedChange={setTwo}
				accessibilityLabel="Deadline coming up"
				detail="A heads-up before time runs out"
			/>
		</View>
	);
}

/** Two rows that work: press either. */
export const RowsLive: Story = { name: "Rows, live", render: () => <LiveRows /> };

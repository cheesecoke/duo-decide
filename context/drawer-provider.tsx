import React, { createContext, useContext, useState, ReactNode, useCallback, useRef } from "react";

/**
 * Which drawer is open, so a screen can tell its own drawer from someone
 * else's before it pushes new content into it (index.tsx re-renders the
 * create form as the form data changes).
 *
 * `confirmDelete` is the delete-confirm sheet (Chase's ruling 2026-09-20):
 * deleting a decision takes it and every vote on it away from both people and
 * there is no undo, so it asks first —
 * `components/decision-queue/confirm-delete/confirm-delete.tsx`.
 *
 * `notificationPrompt` is the push pre-prompt, opened by
 * `context/notifications-provider.tsx` after a first create or vote.
 */
export type DrawerType =
	| "createDecision"
	| "createList"
	| "addCard"
	| "cardDetail"
	| "settings"
	| "confirmDelete"
	| "notificationPrompt"
	| null;

interface DrawerOptions {
	type?: DrawerType;
	/**
	 * Runs instead of closing when the person asks the sheet to close: the
	 * close circle, the scrim, Android's back button. The Create Decision sheet
	 * uses it to offer "Save as draft" before anything typed is thrown away;
	 * the handler decides whether, and when, to `hideDrawer()`.
	 *
	 * Lasts until the next `showDrawer` or `hideDrawer`. Omit it and the sheet
	 * closes straight away, as every other sheet does.
	 */
	onRequestClose?: () => void;
}

interface DrawerContextType {
	isVisible: boolean;
	title: string;
	content: ReactNode | null;
	drawerType: DrawerType;
	showDrawer: (title: string, content: ReactNode, options?: DrawerOptions) => void;
	hideDrawer: () => void;
	/** The sheet's own way out: the open sheet's `onRequestClose`, else `hideDrawer`. */
	requestClose: () => void;
	updateContent: (content: ReactNode, title?: string) => void;
}

const DrawerContext = createContext<DrawerContextType | undefined>(undefined);

export function DrawerProvider({ children }: { children: ReactNode }) {
	const [isVisible, setIsVisible] = useState(false);
	const [title, setTitle] = useState("");
	const [content, setContent] = useState<ReactNode | null>(null);
	const [drawerType, setDrawerType] = useState<DrawerType>(null);
	// A ref, not state: it is read only when a close is asked for, and
	// swapping it must not re-render the sheet.
	const closeGuard = useRef<(() => void) | null>(null);

	const showDrawer = useCallback(
		(drawerTitle: string, drawerContent: ReactNode, options?: DrawerOptions) => {
			closeGuard.current = options?.onRequestClose ?? null;
			setTitle(drawerTitle);
			setContent(drawerContent);
			setDrawerType(options?.type ?? null);
			setIsVisible(true);
		},
		[],
	);

	/** New content for the open sheet, and optionally a new title with it. */
	const updateContent = useCallback((drawerContent: ReactNode, drawerTitle?: string) => {
		setContent(drawerContent);
		if (drawerTitle !== undefined) setTitle(drawerTitle);
	}, []);

	const hideDrawer = useCallback(() => {
		closeGuard.current = null;
		setIsVisible(false);
		setTitle("");
		setContent(null);
		setDrawerType(null);
	}, []);

	const requestClose = useCallback(() => {
		if (closeGuard.current) closeGuard.current();
		else hideDrawer();
	}, [hideDrawer]);

	return (
		<DrawerContext.Provider
			value={{
				isVisible,
				title,
				content,
				drawerType,
				showDrawer,
				hideDrawer,
				requestClose,
				updateContent,
			}}
		>
			{children}
		</DrawerContext.Provider>
	);
}

export function useDrawer() {
	const context = useContext(DrawerContext);
	if (context === undefined) {
		throw new Error("useDrawer must be used within a DrawerProvider");
	}
	return context;
}

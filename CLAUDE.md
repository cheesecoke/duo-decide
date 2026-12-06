# Duo - Couples Decision Making App

## Session Start — Read This First

**Brain/Docs**: [`cheesecoke/duo-docs`](https://github.com/cheesecoke/duo-docs) (private)

- **Local**: `/Users/chasecole/personal-work/duo-docs`
- **Cloud sessions**: a sibling clone (`../duo-docs`). If it's missing, attach `cheesecoke/duo-docs` to the session and clone it there.

Before working, read:

1. `duo-docs/state/current-status.md` — current phase, what's done, what's pending, key rules

For plans, conversation history, and decision records: see `duo-docs/README.md`

---

## Project Vision

Duo is a couples' decision-making app focused on creating **connection and communication** between partners with different planning styles. It helps free-flowing partners and structured planners make decisions together through a central location that reduces anxiety and builds understanding.

### Core Purpose

- Provide a central hub for couples to make decisions together
- Support different planning styles (spontaneous vs. structured)
- Reduce decision anxiety through clear processes and deadlines
- Build connection through collaborative decision-making

## Tech Stack

- **Framework**: React Native + Expo (mobile-first, web-compatible)
- **Styling**: NativeWind 4 (Tailwind classes on React Native) — `className`,
  never inline styles, and never a hard-coded colour. See **Design System**.
- **Component library**: vendored React Native Reusables under
  `components/ui/reusables/`, restyled on Duo's tokens
- **Motion**: react-native-reanimated 3, durations/springs from `theme/motion.ts`
- **Backend**: Supabase (authentication, database, real-time)
- **Language**: TypeScript
- **State Management**: React Context API
- **Navigation**: Expo Router (file-based routing)
- **Docs/stories**: Storybook 9 (`@storybook/react-native-web-vite`), web only
- **Tests**: Jest + `@testing-library/react-native`

## Project Structure

```
duo-decide/
├── app/                          # Expo Router pages
│   ├── (protected)/              # Authenticated routes
│   │   ├── _layout.tsx           # Shell: auth gates, PersistedPersonPair, banner
│   │   └── (tabs)/
│   │       ├── index.tsx         # Decision Queue (main page)
│   │       ├── options.tsx       # Option Lists management
│   │       ├── cards.tsx         # Responsibility cards: who holds what, who did what
│   │       └── history.tsx       # Decision history & analytics
│   ├── welcome.tsx               # Landing page
│   ├── sign-in.tsx               # Authentication (six auth screens in all)
│   └── _layout.tsx               # Root layout: fonts, person pair, providers
├── components/
│   ├── ui/reusables/<name>/      # The design system — one folder per piece
│   │   └── <name>.tsx + <name>.stories.tsx + __tests__/<name>.test.tsx
│   ├── layout/                   # The shell and the shared screen chrome
│   │   ├── Header.tsx            # Routing + settings-sheet state
│   │   ├── app-bar.tsx           # The bar itself (pure, has stories)
│   │   ├── settings-sheet.tsx    # The sheet's body (pure, has stories)
│   │   ├── ContentLayout.tsx     # 786 cap + gutters, every screen
│   │   ├── FixedFooter.tsx       # The pinned action row
│   │   ├── ResponsiveCardList.tsx
│   │   └── intro-card.tsx  error-strip.tsx  stagger-in.tsx  footer-pill.tsx
│   ├── decision-queue/           # Queue screen: cards, create form, delete
│   ├── options/                  # Option lists: list cards, editable options
│   ├── history/                  # History rows and the screen's model
│   ├── auth/                     # The auth kit the six auth screens share
│   └── modals/BottomDrawer.tsx   # The sheet every modal surface arrives in
├── theme/                        # The two-hue person system + motion/shadows
│   ├── presets.ts                # The five hues (tokens.md §2)
│   ├── PersonPairProvider.tsx    # Sole writer of the --person-* vars
│   ├── PersonVarsBoundary.tsx    # Re-emits them inside a native Modal
│   ├── PersistedPersonPair.tsx   # The signed-in user's saved pair
│   ├── usePersonColors.ts        # The same colours as *values*
│   └── neutrals.ts  motion.ts  shadows.ts  pair-choice.ts
├── hooks/
│   ├── decision-queue/           # Data, voting and management hooks
│   └── useReducedMotion.ts
├── context/                      # React Context providers
│   ├── drawer-provider.tsx  supabase-provider.tsx
│   └── option-lists-provider.tsx  user-context-provider.tsx
├── tailwind.config.js            # Mirrors design-refs/tokens.md
├── global.css                    # @tailwind + the :root person-var fallbacks
└── assets/icons/                 # Icon components
```

## Key Features

### 1. Decision Queue (Main Flow)

- Collapsible decision cards with expand/collapse
- Shows: Title, Creator, Deadline, Description, Options
- Vote/Poll modes with different behaviors
- Real-time updates when partner votes
- Visual progress indicators

### 2. Voting System

**Simple Vote Mode:**

- The creator proposes the options; **only the partner (non-creator) votes**
- That single pick decides it immediately (`pending → completed`)
- The creator never votes on their own vote-mode decision (`creator-wait`)
- Rules confirmed by Chase, Oct 2026: see "How it actually works" at the top
  of documents/ROUND_LOGIC.md. Do not change voting behaviour without him

**Multi-Round Poll Mode (Phase 4):**

- Needs **at least 3 options** to be created (votes need 2), checked only at
  create/edit time (`lib/decision-rules.ts`); voting itself stays at 2, since
  rounds 2 and 3 always have two options

- **Round 1**: All options visible, both partners vote privately
- **Round 1**: same pick → decided; different picks → Round 2
- **Round 2**: only the two options that were picked in Round 1; both vote
  again. Same pick → decided; different → Round 3
- **Round 3**: the same two options, ONLY the partner (non-creator) votes,
  and that decides it
- Privacy: Votes hidden until both partners complete each round
- Progressive elimination reduces decision paralysis

### 3. Option Lists Management

- Create reusable lists of options (dinner ideas, date nights, etc.)
- Inline editing of options
- Collapsible cards matching decision queue pattern
- Use lists when creating decisions

### 4. History & Analytics

- Completed decisions archive
- Stats: Total decisions, who decided more, recent streak
- Decision log with dates and choices

### 5. Responsibility Cards

- **The tab is about ownership**: which partner holds which card (Chase, Nov
  2026). It does not track whether a job got done. Do not add "done" or
  "today" language to it.
- A deck of cards, one per standing job ("Trash & recycling", "Date nights").
  Drawn as cards, two across, each with its own picture
  (`components/cards/card-art/`), not as list rows.
- **One holder per card**, or nobody ("not dealt"). No "together" seat.
- Tapping a card opens the claim sheet (`ClaimSheet`): what the card asks of
  its holder, and the Fish (you) and the Goose (partner) to pick from. A pick
  closes the sheet; the card pops and takes its owner's colour.
- `DeckStrip` at the top is each person's stack and its count. It pops and
  bursts when a card lands on it.
- The starter deck lives in `lib/responsibility-deck.ts`, descriptions
  (`about`) included. **Never change or reuse a `key`**: it is the card's
  identity in the database and picks its picture and description. Cards the
  couple write have no description (no column for one yet).
- Removing a card is soft (`removed_at`).
- **Parked for the tracker, built but not shown**: migration 026
  (`responsibility_card_completions`) and the provider's `completions`,
  `markDone`, `undoDone` log the days a holder did a card. Nothing in the UI
  uses them yet.
- Data: `lib/responsibility-cards.ts`, `context/responsibility-cards-provider.tsx`,
  migrations 025 and 026.

### 6. Push notifications (iOS)

- **On by default, the person in control.** Four events
  (`lib/notification-preferences.ts`: new decision, round progressed,
  decision completed, deadline approaching), each a switch in the settings
  sheet's Notifications section; a missing key in
  `profiles.notification_preferences` means on.
- **The pre-prompt** (`components/notifications/notification-prompt.tsx`)
  follows a person's first create or vote, never sign-in. Only its yes shows
  iOS's dialog; either answer stamps `notification_prompt_seen_at`. After
  that, Settings is the way in ("Open Settings" when iOS was told no).
- `context/notifications-provider.tsx` is mounted in `app/_layout.tsx`
  (the settings sheet is in the root Stack's header, outside the protected
  shell): silent token registration on launch/sign-in when already allowed,
  taps open the queue on that decision (`pendingDecisionId`), and no banner
  for a card open on the focused queue. Sign-out deletes the device's
  `push_tokens` row; account deletion cascades.
- `lib/notifications.ts` is iOS only and fail-soft everywhere: no throw, no
  blocking, a `[notifications]` warning at most.
- Server half (migrations 029–032, `send-push-notification`) is separate.
  Real pushes need a TestFlight build and two iPhones.

## User Psychology Considerations

### Decision Anxiety Support

- Deadlines provide structure for planners
- Visual progress reduces uncertainty
- Clear completion states provide closure

### Partner Connection

- Shared decision space builds communication
- Poll rounds create thoughtful consideration
- Creator blocking in Round 3 prevents bias
- Privacy controls prevent influence

### Different Planning Styles

- Free-flowing partners can see structure
- Structured planners get their deadlines
- Both feel heard through the process

## Design System

`design-refs/tokens.md` (in the sprint's `design-refs/`) is the source of
truth. `tailwind.config.js` is **derived** from it — edit tokens.md first,
then the config. `theme/neutrals.ts` mirrors the same literals as _values_,
for the handful of props a class cannot reach (react-native-svg `stroke` and
`fill`, gradient colour arrays, Reanimated's `interpolateColor`).

### How to style

Token classes on `className`. Never an inline style for something a class can
do, and **never a hard-coded HSL in a component**. If a token is missing, add
it to `tailwind.config.js` (and note it for tokens.md).

```tsx
<View className="rounded-card bg-surface p-4">
	<Text className="text-row font-medium text-ink-2">Dinner</Text>
</View>
```

- **Neutrals** (§3): `bg`, `surface`, `surface-2`, `ink`, `ink-2`, `ink-3`,
  `line`, `scrim`, `cta`, `cta-fg`, `destructive`, `destructive-tint`
- **Shape** (§4): `rounded-chip`, `rounded-button`, `rounded-card`,
  `rounded-tile`, `rounded-field`, `rounded-sheet`, `rounded-tab-active`
- **Type** (§5): use the `headline` components (`Display`, `Title`, `Body`,
  `Caption`, `Eyebrow`, `Numeral`) rather than respelling sizes; `text-row`
  is the 15/20 list-row size
- **Elevation**: `SHADOW.card` / `SHADOW.float` from `theme/shadows.ts` (no
  class lands a matching shadow on web, iOS and Android at once)

`cn()` from `lib/utils` merges class strings last-one-wins. It is
`extendTailwindMerge`d with Duo's radii and `text-row`, so a new token class
in one of those groups has to be declared there too — an unknown `text-*`
lands in the _colour_ group and gets silently dropped by the next colour.

### Components a `className` does NOT reach

NativeWind swaps a component for its interop-wrapped twin only when one is
registered (`interopComponents.get(type) ?? type`). Put a `className` on
anything else and it is dropped before it reaches the DOM — no warning, no
error, and on web not even a leftover class attribute. The layer just renders
at zero size in no colour.

**Registered** (safe to class): `View`, `Text`, `Pressable`, `ScrollView`,
`TextInput`, `Image`, `Switch`, `ActivityIndicator`, `StatusBar`,
`TouchableHighlight`, `TouchableOpacity`, `TouchableWithoutFeedback`,
`react-native-safe-area-context`'s `SafeAreaView`, and as prop remaps
`FlatList`, `VirtualizedList`, `ImageBackground`, `KeyboardAvoidingView`.

**Not registered** — give these a `style`, or register your own with
`cssInterop` the way `reusables/animated` does:

| component                       | what to do instead                             |
| ------------------------------- | ---------------------------------------------- |
| `Modal` (react-native)          | class the `View` inside it                     |
| `SafeAreaView` (react-native)   | `style={{ flex: 1 }}` — see ContentLayout      |
| `Animated.View` (reanimated)    | `AnimatedView` — see **Motion**                |
| `Animated.View` (react-native)  | `AnimatedView`, or a plain `style`             |
| `SectionList`, `RefreshControl` | plain `style` (unregistered in NativeWind 4.2) |
| any third-party component       | check before classing it                       |

To check one, register the real list and ask the map:

```js
require("react-native-css-interop/dist/runtime/components");
const { interopComponents } = require("react-native-css-interop/dist/runtime/api");
interopComponents.has(TheComponent);
```

### The two-hue person system

Duo is a two-person app: person A and person B each own a hue preset
(`theme/presets.ts`: sage, blush, butter, lavender, sky), and the whole theme
derives from the two picks. **Seat convention: the viewer is always A**, their
partner is B — so both people see themselves in the same seat.

The hues reach components down two channels, and one provider writes both:

| need                              | use                                         |
| --------------------------------- | ------------------------------------------- |
| anything NativeWind styles        | `bg-person-a-tint`, `text-person-b-deep`, … |
| a colour as a _value_             | `usePersonColors()` → `person.a.base`       |
| the pair's ids, or to change them | `usePersonPair()` → `{ a, b, setPair }`     |

`PersonPairProvider` is the sole source of both, and is mounted once, at the
root, above the navigator. It is stateless on purpose: `app/_layout.tsx` owns
the pair and `PersistedPersonPair` (in the protected shell) reads and writes
the signed-in user's saved one. Never render `PersonPairContext.Provider`
directly — the two channels would drift.

A native `Modal` portals out of the provider's element on web, so anything
inside one needs `PersonVarsBoundary` above it, or it reads global.css's
butter + lavender `:root` fallbacks however the couple have coloured the app. Both
Modals in the tree already mount one — `BottomDrawer` and the deadline
calendar in `components/ui/DatePicker.tsx`. A third would need its own.

### Components

Every piece of the system lives at
`components/ui/reusables/<name>/<name>.tsx`, follows the vendored `Button`
pattern (`cva` variants, `cn()` from `lib/utils`, `TextClassContext` where
text sits inside), and ships:

- `<name>.stories.tsx` — **one story per variant AND per state**, rendering in
  `npm run storybook` (web)
- `__tests__/<name>.test.tsx` — behaviour and accessibility, not classes.
  NativeWind's babel preset is off under jest (see `babel.config.js`), so
  class strings are not styled there; assert role,
  `accessibilityState {selected, disabled, checked}` and labels instead.

Shared chrome that is not a primitive: `IntroCard`, `ErrorStrip`,
`StaggerIn` and `FooterPill` in `components/layout/`. A card's
expand/collapse is `Reveal` in `reusables/reveal/`, and the 30 px circle a
card header's controls sit in is `IconButton` in `reusables/icon-button/`
(with `ChevronGlyph`, the one mark both collapsible cards use) — all three
were private to `decision-queue/decision-card/` and imported out of it until
the PLAN-3 final fix round.

### Motion

Durations and springs come from `theme/motion.ts` (tokens.md §8), and every
animation is gated on `useReducedMotion()` (`hooks/useReducedMotion.ts`).

**`AnimatedView` rule.** Neither Reanimated's `Animated.View` nor React
Native's has a NativeWind interop registration, so a `className` on either is
silently dropped — the layer animates at zero size in no colour. Use
`AnimatedView` from `components/ui/reusables/animated/animated`, which is
registered once with `cssInterop`.

It is registered as `{ className: "classStyle" }`, **not** `"style"`. With
`"style"`, NativeWind's native runtime `Object.assign`s an animated style into
the class style, Reanimated then mistakes the merged object for its handle and
renders only the animated keys: on iOS/Android every class on the layer
vanished (web keeps them as an array and looked fine). Any new
`cssInterop` of an animated component needs the same split.
`animated.native-runtime.test.tsx` (the `native-runtime` jest project) guards
it against the real native runtime.

`eslint.config.js` bans the default import of both inside `components/`
(named reanimated imports — `useAnimatedStyle`, `useSharedValue`,
`withTiming` … — are fine, and are what almost every animated component
actually needs). Four files carry a disable with its reason: `animated.tsx`
is the registration, its test asserts the two are different objects,
`character.test.tsx` takes a namespace import to spy on hooks, `gauge.tsx`
uses `createAnimatedComponent(Path)` for animated SVG _props_. `BottomDrawer`
is the fifth, for React Native's `Animated`, because the sheet is inside a
native `Modal` where `useNativeDriver` has to stay off on web.

### Native-safe checklist

Web and Storybook hide every one of these; each shipped as an iOS bug.
`eslint.config.js` (`NATIVE_SAFE_SYNTAX`) and
`components/__tests__/classes.native-runtime.test.tsx` (every class the app
uses, compiled for iOS the way Metro does) catch the ones they can.

- **No shadow on an `overflow-hidden` view**: iOS clips it. Put `SHADOW.*` on
  a wrapper that paints the same background (see `BottomDrawer`'s sheet).
- **Every `useAnimatedStyle` goes on `AnimatedView`**, never `Animated.View`.
- **A ScrollView with inputs gets `keyboardShouldPersistTaps="handled"`**, or
  the first tap on a button only dismisses the keyboard.
- **Single-line inputs get no line-height** on native: iOS offsets the text
  from the caret. Let padding set the height (`Input` in `reusables/field`).
- **Targets are at least 44 pt, or have `hitSlop`** to reach it
  (`IconButton`, `CircleButton` default one).
- **Fixed-height controls must survive Larger Text**: cap the label with
  `maxFontSizeMultiplier` (`Button` does it for every label inside it through
  `TextMaxScaleContext`) or use `min-h-*`.
- **No `window.*` without a Platform guard**: React Native defines `window`
  but not `window.location`, so it throws in a release iOS build. Use the
  helpers in `config/` (`getEmailRedirectTo()`).
- **`dark:` follows the system on native.** Duo is light-only, so a `dark:`
  class re-colours the app on a phone in dark mode. Don't write one.
- **px constants must match the classes they mirror** on both platforms.
  NativeWind's rem is **14 on native and 16 on web** (decided with Chase:
  `metro.config.js` keeps `withNativeWind`'s default `inlineRem`), so `h-14`
  is 56 px on web but 49 pt on iOS, and a literal `56` is wrong on iOS.
  Build a constant that mirrors a rem class from `rem()` in `theme/rem.ts`
  (`h-14` → `rem(3.5)`, `py-2.5` → `2 * rem(0.625)`), like `TAB_BAR_HEIGHT`
  and `FIXED_FOOTER_HEIGHT`, and add it to
  `components/layout/__tests__/reserved-heights.native-runtime.test.tsx`,
  which checks them against the classes compiled for iOS. A px class
  (`h-[56px]`) also works, but changes how the control looks on iOS.

### Component patterns

- **Cards**: `Card` with `state` — the queue's collapsible decision cards
- **Bottom drawers**: `BottomDrawer` for every modal form and creation flow
- **Fixed footer buttons**: `FixedFooter` + `FooterPill`, primary action at
  the bottom
- **Inline editing**: edit-in-place inside the card
- **Circle buttons**: `CircleButton` for icon-only actions

## Current Implementation Status

### ✅ Completed Phases

- **Phase 1-3**: Core UI, decision flow, option management
- **Phase 4**: Multi-round polling system with privacy controls
  - Round progression logic
  - Vote privacy until both complete
  - Option elimination between rounds
  - Creator blocking in Round 3
  - Poll vs Vote differentiation

- **Phase 5**: Supabase integration (data, voting backend, real-time, partner
  invites and auto-linking, password reset, Google sign-in on web)
- **v2 redesign**: NativeWind design system, every screen rebuilt
- **App Store readiness**: EAS config, icons/splash, privacy manifest,
  `/privacy` + `/support`, in-app account deletion (migration 023)

### 📋 Upcoming

- First TestFlight build and App Store submission (checklist in duo-docs
  `ideation/2026-10-03-redesign-to-app-store.md`)
- Partner offboarding beyond the launch minimum (duo-docs
  `ideation/2026-10-05-offboarding-partner-leaves.md`)
- Push notifications: client shipped (§6 above); server half, the APNs key and the two-phone check pending. Native Google sign-in

## Authentication & User Model

### Current State

- Memory-only storage on web (secure but requires re-login)
- Supabase Auth with email/password
- Basic user sessions

### Couples Relationship Model

```typescript
// couples table links partners
{
	id: string;
	user1_id: string; // First partner
	user2_id: string; // Second partner
	created_at: timestamp;
}

// Decisions are shared between couple
{
	id: string;
	creator_id: string; // Who created it
	partner_id: string; // Their partner
	couple_id: string; // Links to couple
	// ... other fields
}
```

## Data Flow & Architecture

### Decision Creation Flow

1. User opens bottom drawer from Decision Queue
2. Enters: Title, Description, Deadline, Vote/Poll type
3. Optionally selects from existing Option Lists
4. Decision created and appears in queue for both partners

### Voting Flow (Vote Mode)

1. Creator creates the decision and waits ("Waiting for partner")
2. Partner expands the card and picks one option
3. That pick completes the decision
4. Moves to history

### Polling Flow (Poll Mode - Phase 4)

1. **Round 1**: Both partners vote privately on all options
2. Both picked the same option → done. Otherwise the options are replaced by
   the two that were voted for (`progressToNextRound`, lib/database.ts:608)
3. **Round 2**: Both partners vote on those two
4. **Round 3**: ONLY partner votes (creator blocked) on final 2
5. Decision complete, shows in history

This is the intended design (confirmed Oct 2026). Older docs that say "top
50%" describe a design that was never shipped.

## Development Guidelines

### Code Organization

- Small, focused commits
- Mobile-first development
- Type-safe TypeScript
- NativeWind token classes (see **Design System**)
- Consistent naming patterns

### Component Best Practices

- Reuse `components/ui/reusables/` before writing anything new
- Extract common patterns into shared components
- Use token classes, never a hard-coded colour
- Light only for v1 — tokens.md §3 has no dark neutrals, and the person
  presets are picked against a light ground
- Consider web compatibility

### State Management

- Context for global state (person pair, drawer, auth)
- Local state for component-specific logic
- Real-time subscriptions for shared data
- Optimistic updates for responsiveness

## Testing Strategy

### Automated

- `npm test` — the whole Jest suite (husky runs it on every commit)
- `npm run storybook` — stories on web, the only place NativeWind classes are
  actually styled; every new variant and state needs one
- `npm run storybook:build` — static build. It proves the stories _compile_;
  it does not look at them
- `npm run typecheck` (tsc, 0 errors) and `npm run lint`
- `npm run test:sql` — runs migrations on PGlite (in-process Postgres) and
  checks database behaviour such as account deletion
- CI (`.github/workflows/ci.yml`) runs lint + prettier, jest + SQL tests,
  and typecheck on `main` and `feat/redesign-v2`

**The visual layer has no automated gate.** nativewind/babel is off under jest
(babel.config.js), so no class in this repo carries a style in a test — colour,
spacing, radius, elevation, the person hues, reduce-motion, dark-mode leakage
and every rendered pixel are unasserted by anything. The manual step that
replaces it: run `npm run storybook` and eyeball the stories you touched, in
both of their states. That is the whole gate, so skipping it skips the gate.

### Manual Testing Focus

- Test as a couple (two separate accounts)
- Verify real-time updates between partners
- Check privacy controls in poll rounds
- Test decision completion flows
- Verify history tracking

### Key Scenarios

- Partner creates decision while I'm viewing queue
- Both partners vote simultaneously in Round 1
- Creator tries to vote in Round 3 (should be blocked)
- Decision moves to history after completion

## Future Improvements

### Authentication

- [ ] HTTP-only cookies for web security
- [ ] Supabase Auth Helpers integration
- [ ] Server-side auth flow evaluation
- [ ] Couples linking/invitation system

### Features

- [ ] Push notifications for partner actions
- [ ] Decision templates
- [ ] Custom option categories
- [ ] Export decision history

### UX Enhancements

- [ ] Animations for round transitions
- [ ] Haptic feedback on mobile
- [ ] Undo decision completion
- [ ] Decision comments/notes

## Known Issues & Limitations

### Current

- No push notifications yet
- Web UI needs responsive polish
- No offline support

### Technical Debt

- Some unused icon files
- `lib/database.ts` carries most of the repo's remaining `tsc` errors
- Need to standardize all TypeScript interfaces

## Working with This Codebase

### Getting Started

1. Clone repo
2. `npm install`
3. Set up Supabase project and add env variables
4. `npm run dev` for development

**Rebuild your dev client after pulling the v2 redesign.** `expo-linear-gradient`
is new, and it is a _native_ module: the card badge's `together` gradient, the
round-3 segment and the footer pill's end-cap all use it. A dev client built
before it was added loads the JS fine and then throws on the first gradient.
`npx expo run:ios` / `npx expo run:android` once; web needs nothing.

### Key Commands

- `npx expo start` - Start Expo
- `npm run web` - Web development
- `npm run ios` - iOS simulator
- `npm run android` - Android emulator
- `npm run build` - `expo export --platform web`
- `npm test` / `npm run test:watch` - Jest
- `npm run storybook` / `npm run storybook:build` - Storybook (web)
- `npm run lint` - ESLint + Prettier

### Releasing

iOS ships through EAS Build → TestFlight; JS-only changes ship over the air
with EAS Update. Full guide, including what needs a build and how to roll
back: [`documents/RELEASING.md`](documents/RELEASING.md).

- Native change (new module, `app.json` native config, icon/splash, SDK):
  `eas build -p ios --profile production --auto-submit`
- JS/TS/styles/copy: `npm run update:prod -- --message "..."`
- `runtimeVersion` is `fingerprint`: an update only reaches builds whose native
  side matches, so a native change can't reach old binaries by accident.
  Bump `expo.version` only for a new App Store release.

### Environment Variables

```
EXPO_PUBLIC_SUPABASE_URL=your_supabase_url
EXPO_PUBLIC_SUPABASE_ANON_KEY=your_anon_key
```

## Contributing

### Commit Message Format

- `feat: add new feature`
- `fix: resolve bug`
- `ui: update styling/layout`
- `refactor: restructure code`
- `docs: update documentation`

### Branch Strategy

- `main` - production ready
- Feature branches for new work
- Small, focused PRs

## Resources

- [Expo Router Docs](https://docs.expo.dev/router/introduction/)
- [NativeWind](https://www.nativewind.dev/)
- [React Native Reusables](https://reactnativereusables.com)
- [Supabase Docs](https://supabase.com/docs)
- [React Native](https://reactnative.dev/)
- Style with NativeWind token classes, not inline styles — the exceptions are
  the ones the Design System section names (SVG props, gradients, shadows,
  animated values).
- Be mindful of Supabase request limiting when running scripts against the
  live project.

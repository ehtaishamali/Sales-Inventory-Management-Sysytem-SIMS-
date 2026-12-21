# SIMS Architecture & Design

## Product structure
SIMS is a responsive React + TypeScript ERP dashboard on the initialized React / Express / tRPC / Drizzle / MySQL stack. The supplied platform authentication is the identity boundary; protected tRPC routes scope business records to the authenticated user. Durable sales, inventory, purchase, contact, day-book, expense and accounting entries share an extensible `business_records` table with a constrained module key, title, reference, amount, status and detail fields. This keeps the cross-module prototype coherent without pretending to implement jurisdiction-specific accounting. The frontend uses Wouter route paths, reusable navigation/layout, typed tRPC, and responsive CSS; Drizzle schema and a committed additive migration own persistence.

## Design
- **Design Movement:** Figma-led enterprise SaaS dashboard in the visual family of modern accounting and ERP systems.
- **Core Principles:** Dense but legible operations; consistent patterns across modules; fast action entry; responsive adaptation without sacrificing data hierarchy.
- **Color Philosophy:** Royal blue (#2563EB) signals primary actions and key chart series; deep navy (#172554) anchors navigation and balance; white surfaces and near-white grey (#F8FAFC) keep financial data calm and readable; green/amber/red convey business status.
- **Layout Paradigm:** Persistent vertical navigation beside a compact breadcrumb/search header; wide working canvas with asymmetric dashboard columns and reusable cards.
- **Signature Elements:** SIMS signal-mark; active module tile with subtle blue surface; dark cash-and-bank balance card.
- **Interaction Philosophy:** Buttons act; search filters; forms validate; tables expose statuses; successful writes refresh from persistent API data.
- **Animation:** Restrained 140–200ms hover/focus transitions, no decorative motion; chart draws statically.
- **Typography System:** Inter throughout, compact labels and high-contrast financial figures; clear 12/13/16/30px hierarchy.
- **Brand Essence:** Clear, dependable operations for growing retailers and distributors; precise, practical, confident.
- **Brand Voice:** Direct operational copy; “Business overview” and “Create an invoice in fewer steps.”
- **Wordmark & Logo:** Rounded royal-blue square with three white/ice-blue signal stripes next to bold SIMS lockup.
- **Signature Brand Color:** Royal blue #2563EB.

## Runtime
The standard `pnpm dev` Webdev server serves the SPA and `/api/trpc`; port 3000. `public/manus-routes.json` tracks all user-facing routes. The managed database is shared by preview and publication, so application mutations must be user-scoped and integration tests must use the isolated environment. No secrets are exposed to the browser.

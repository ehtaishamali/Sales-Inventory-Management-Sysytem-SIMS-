# SIMS Requirements

## Product
Deliver a commercially professional, responsive full-stack SIMS (Sales, Inventory & Business Management System) for retailers, wholesalers, distributors and SMEs using the supplied Figma dashboard as the primary design reference. Preserve the design's copy and business overview values. Use Inter, #2563EB royal blue, #172554 navy, white and #F8FAFC, rounded cards, subtle borders/shadows and a collapsible sidebar.

## Shared shell and routes
Provide Dashboard, Inventory, Sales & POS, Purchases, Customers & Suppliers, Day Book, Expenses, Accounting and Administration routes; workspace breadcrumbs, global search, notifications, profile and responsive navigation. Use semantic links/buttons and keyboard-accessible controls.

## Dashboard
Show revenue, purchases, operating expenses, net profit, cash/bank balances, revenue-versus-expenses chart, recent sales and stock-watch cards; preserve supplied June 2025 sample data and figures.

## Operations
Provide coherent module lists, forms, search/status filtering and persisted create/update/delete of business records for available modules. POS allows choosing items, adjusting a cart and completing a sale; the completed sale creates a persisted sales record. Dashboard sample figures remain illustrative and are not represented as reconciled live accounting data.

## Security and data
Use self-hosted email/password authentication with scrypt password hashes, persistent failed-login lockout, verified email for local sign-in, expiring one-time email-action tokens, secure HTTP-only session cookies, and generic password-reset responses; do not add a mock login or development auth bypass. Bootstrap full application administrators only through the trusted server-side setup command. Public self-registration is disabled; only an authenticated application administrator may create regular accounts and select an existing active SIMS role and branch. The server validates every assignment and never lets user-management actions elevate an account to the application-admin role. API mutations and reads require an authenticated account. Store each row with its owning user ID and enforce ownership in every operation. Validate inputs server-side and never expose credentials. Database schema changes are additive and tracked by migration.

## Limits and honesty
This release is an ERP UI foundation with durable operational records, not a jurisdiction-certified double-entry ledger, tax calculation, real payment processor, barcode-device integration, or backup service. Reports use the available records/sample overview values. Administration supports local user enrollment and branch/role assignment; full application-administrator provisioning remains limited to the trusted server-side setup command. No automatic publication requested.

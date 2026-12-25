# Minarets Drug Request Logger

Internal web application for **Minarets Pharmacy and Supermarket** (**Awotan** and **Alapata** branches) to quickly log unfulfilled patient drug requests and generate monthly procurement reports.

## Core Capabilities

- **Branch Persistence per Terminal**: On first visit on a shared computer, staff select either **Awotan** or **Alapata** (stored in `localStorage`). The active branch stays visible in the header bar with a quick **Change branch** control and is saved with every request.
- **Fast Request Logging**: Debounced server-side autocomplete (`2+` characters) across generic names, active ingredients, and Nigerian registered brand names. Includes inline missing-drug creation so pharmacists are never blocked.
- **No Patient PII**: Patient names, phone numbers, addresses, and prescription IDs are never collected or stored anywhere in the UI or database.
- **Review & Audit Trail**: Pharmacists can review and correct entries from their branch; Admins can edit or delete any entry. Edits preserve `edited_by_label` and `last_edited_at`.
- **Monthly Reports & Server-Side CSV Export**: Any signed-in staff member can filter monthly demand by date range and branch (or all branches), view counts sorted by frequency, and export both **Summary CSV** and **Raw Requests CSV**.
- **Drug Catalog Management**: Admins can add, edit, deactivate/reactivate drugs, manage staff roles, and bulk-import CSV seed lists.

## Drug Catalog Seed Strategy & Assumptions

- **Primary Seed Source (NAFDAC Greenbook)**: The bundled catalog (`src/db/nafdac-seed.json`) was extracted directly from Nigeria's official **NAFDAC Greenbook** registered-products database (`https://greenbook.nafdac.gov.ng/`, *Drugs* category), normalized across 9,166 official product records into **1,061 unique generic drug/ingredient entries** with their NAFDAC-registered brand names.
- **Automatic & CLI Seeding**: On first authenticated catalog/branch access when the `drugs` table is empty, the backend automatically seeds `Awotan`, `Alapata`, and the bundled NAFDAC Greenbook dataset. You can also run `npm run db:seed` manually.
- **CSV Import & Manual Additions**: Admins can upload updated NAFDAC Greenbook or NHIA Essential Medicines CSV files (`generic_name,active_ingredient,brands`) at any time, and pharmacists can add missing drugs inline while logging requests.
- **Authentication & Role Model**: Uses Google Sign-In via Firebase Authentication to secure all `/api/*` endpoints, paired with `localStorage` branch terminal binding and optional `BRANCH_PASSCODE` verification. The email configured in `ADMIN_EMAIL` (or the first user to sign in if unset) receives `admin` role, and Admins can promote/demote other staff accounts in **Drug Catalog → Staff Roles**.

## Tech Stack

- **Frontend**: React 19, TypeScript, Tailwind CSS v4, Lucide Icons
- **Backend**: Express (`server.ts`) + Vite middleware (dev) / static `dist/` (production)
- **Database**: PostgreSQL (Cloud SQL) with Drizzle ORM (`src/db/schema.ts`)
- **Authentication**: Firebase Auth + `firebase-admin` token verification
- **Testing**: Vitest

## Local Setup & Commands

1. **Install dependencies**:
   ```bash
   npm install
   ```

2. **Configure environment variables**:
   Copy `.env.example` and supply your PostgreSQL (`SQL_HOST`, `SQL_DB_NAME`, `SQL_USER`, `SQL_PASSWORD`, `SQL_ADMIN_USER`, `SQL_ADMIN_PASSWORD`) and optional `ADMIN_EMAIL` / `BRANCH_PASSCODE` values, along with `firebase-applet-config.json` in the project root.

3. **Push database schema & seed catalog**:
   ```bash
   npx drizzle-kit push --config=src/db/drizzle.config.ts
   npm run db:seed
   ```

4. **Run development server** (port `3000`):
   ```bash
   npm run dev
   ```

5. **Run typecheck, tests, and production build**:
   ```bash
   npm run lint
   npm test
   npm run build
   npm start
   ```

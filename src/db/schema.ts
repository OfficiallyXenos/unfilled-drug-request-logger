import { relations, sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const REQUEST_REASONS = [
  'Not stocked',
  'Brand not available',
  'Out of stock',
] as const;

export type RequestReason = (typeof REQUEST_REASONS)[number];

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name'),
  role: text('role').notNull().default('pharmacist'), // 'admin' | 'pharmacist'
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const branches = pgTable('branches', {
  id: serial('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull().unique(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const drugs = pgTable(
  'drugs',
  {
    id: serial('id').primaryKey(),
    genericName: text('generic_name').notNull(),
    activeIngredient: text('active_ingredient').notNull().default(''),
    strength: text('strength'),
    dosageForm: text('dosage_form'),
    brands: text('brands')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    source: text('source').notNull().default('manual'),
    needsReview: boolean('needs_review').notNull().default(false),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('drugs_generic_name_idx').on(table.genericName)]
);

export const drugRequests = pgTable(
  'drug_requests',
  {
    id: serial('id').primaryKey(),
    branchId: integer('branch_id')
      .references(() => branches.id)
      .notNull(),
    drugId: integer('drug_id')
      .references(() => drugs.id)
      .notNull(),
    strength: text('strength'),
    dosageForm: text('dosage_form'),
    requestedBrandText: text('requested_brand_text'),
    reason: text('reason').notNull(),
    alternativeAccepted: boolean('alternative_accepted'),
    quantityRequested: integer('quantity_requested'),
    notes: text('notes'),
    createdByUid: text('created_by_uid').notNull(),
    createdByLabel: text('created_by_label'),
    editedByLabel: text('edited_by_label'),
    clientRequestId: text('client_request_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    lastEditedAt: timestamp('last_edited_at', { withTimezone: true }),
  },
  (table) => [
    index('drug_requests_branch_created_idx').on(table.branchId, table.createdAt),
    index('drug_requests_drug_idx').on(table.drugId),
    index('drug_requests_client_request_id_idx').on(table.clientRequestId),
  ]
);

export const appSettings = pgTable('app_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const branchesRelations = relations(branches, ({ many }) => ({
  requests: many(drugRequests),
}));

export const drugsRelations = relations(drugs, ({ many }) => ({
  requests: many(drugRequests),
}));

export const drugRequestsRelations = relations(drugRequests, ({ one }) => ({
  branch: one(branches, {
    fields: [drugRequests.branchId],
    references: [branches.id],
  }),
  drug: one(drugs, {
    fields: [drugRequests.drugId],
    references: [drugs.id],
  }),
}));

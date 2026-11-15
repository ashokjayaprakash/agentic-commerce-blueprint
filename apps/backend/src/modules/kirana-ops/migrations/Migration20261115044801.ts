import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261115044801 extends Migration {

  override async up(): Promise<void> {
    this.addSql(`create table if not exists "purchase_order" ("id" text not null, "run_id" text not null, "distributor_id" text not null, "lines" jsonb not null, "total" real not null, "delivery_date" timestamptz not null, "payment_terms" text not null, "status" text check ("status" in ('proposed', 'placed', 'declined')) not null default 'proposed', "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "purchase_order_pkey" primary key ("id"));`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_purchase_order_deleted_at" ON "purchase_order" ("deleted_at") WHERE deleted_at IS NULL;`);

    this.addSql(`create table if not exists "quote" ("id" text not null, "run_id" text not null, "distributor_id" text not null, "variant_id" text not null, "round" integer not null default 0, "unit_price" real not null, "delivery_date" timestamptz not null, "scheme" text null, "credit_days" integer not null default 0, "kind" text check ("kind" in ('offer', 'counter', 'upsell')) not null, "sent_by" text check ("sent_by" in ('distributor', 'agent')) not null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "quote_pkey" primary key ("id"));`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_quote_deleted_at" ON "quote" ("deleted_at") WHERE deleted_at IS NULL;`);

    this.addSql(`create table if not exists "restock_run" ("id" text not null, "status" text check ("status" in ('collecting', 'negotiating', 'deciding', 'awaiting_approval', 'placed', 'cancelled')) not null default 'collecting', "a_token" text null, "auto_reply_a" boolean not null default true, "approved_at" timestamptz null, "items" jsonb null, "decisions" jsonb null, "summary_text" text null, "summary_speech" text null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "restock_run_pkey" primary key ("id"));`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_restock_run_deleted_at" ON "restock_run" ("deleted_at") WHERE deleted_at IS NULL;`);
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "purchase_order" cascade;`);

    this.addSql(`drop table if exists "quote" cascade;`);

    this.addSql(`drop table if exists "restock_run" cascade;`);
  }

}

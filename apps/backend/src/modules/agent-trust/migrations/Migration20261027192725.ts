import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261027192725 extends Migration {

  override async up(): Promise<void> {
    this.addSql(`create table if not exists "policy_cap" ("id" text not null, "scope" text check ("scope" in ('global', 'tier', 'agent_client', 'customer')) not null, "scope_ref" text null, "max_transaction_minor" numeric null, "max_24h_minor" numeric null, "max_items" integer null, "blocked_categories" text[] null, "raw_max_transaction_minor" jsonb null, "raw_max_24h_minor" jsonb null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "policy_cap_pkey" primary key ("id"));`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_policy_cap_deleted_at" ON "policy_cap" ("deleted_at") WHERE deleted_at IS NULL;`);
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "policy_cap" cascade;`);
  }

}

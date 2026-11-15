import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261027193831 extends Migration {

  override async up(): Promise<void> {
    this.addSql(`create table if not exists "payment_consent" ("id" text not null, "principal_type" text not null, "agent_client_id" text null, "customer_email" text not null, "payment_method_ref" text not null, "spt_id" text null, "amount_minor" integer not null, "currency" text not null, "checkout_ref" text not null, "order_id" text null, "status" text check ("status" in ('granted', 'used', 'cleared')) not null default 'granted', "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "payment_consent_pkey" primary key ("id"));`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_payment_consent_deleted_at" ON "payment_consent" ("deleted_at") WHERE deleted_at IS NULL;`);
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "payment_consent" cascade;`);
  }

}

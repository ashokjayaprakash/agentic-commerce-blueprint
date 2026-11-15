import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261115042937 extends Migration {

  override async up(): Promise<void> {
    this.addSql(`create table if not exists "lost_sale" ("id" text not null, "variant_id" text not null, "requested_text" text not null, "qty" integer not null default 1, "substitute_variant_id" text null, "cart_id" text null, "ts" timestamptz not null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "lost_sale_pkey" primary key ("id"));`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_lost_sale_deleted_at" ON "lost_sale" ("deleted_at") WHERE deleted_at IS NULL;`);
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "lost_sale" cascade;`);
  }

}

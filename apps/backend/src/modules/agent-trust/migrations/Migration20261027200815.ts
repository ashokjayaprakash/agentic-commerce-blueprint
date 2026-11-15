import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261027200815 extends Migration {

  override async up(): Promise<void> {
    this.addSql(`alter table if exists "poppy_session" add column if not exists "customer_id" text null, add column if not exists "scope" text not null default '', add column if not exists "refresh_hash" text null;`);
  }

  override async down(): Promise<void> {
    this.addSql(`alter table if exists "poppy_session" drop column if exists "customer_id", drop column if exists "scope", drop column if exists "refresh_hash";`);
  }

}

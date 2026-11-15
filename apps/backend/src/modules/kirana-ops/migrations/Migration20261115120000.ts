import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261115120000 extends Migration {

  override async up(): Promise<void> {
    this.addSql(`alter table "purchase_order" drop constraint if exists "purchase_order_status_check";`);
    this.addSql(`alter table "purchase_order" add constraint "purchase_order_status_check" check ("status" in ('proposed', 'awaiting_distributor', 'placed', 'rejected', 'declined'));`);
  }

  override async down(): Promise<void> {
    this.addSql(`alter table "purchase_order" drop constraint if exists "purchase_order_status_check";`);
    this.addSql(`alter table "purchase_order" add constraint "purchase_order_status_check" check ("status" in ('proposed', 'placed', 'declined'));`);
  }

}

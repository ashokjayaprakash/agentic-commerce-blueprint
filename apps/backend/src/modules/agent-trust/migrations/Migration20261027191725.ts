import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261027191725 extends Migration {

  override async up(): Promise<void> {
    this.addSql(`create table if not exists "agent_client" ("id" text not null, "name" text not null, "directory_url" text null, "oauth_client_id" text null, "status" text check ("status" in ('active', 'blocked')) not null default 'active', "tier" text not null default 'default', "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "agent_client_pkey" primary key ("id"));`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_agent_client_deleted_at" ON "agent_client" ("deleted_at") WHERE deleted_at IS NULL;`);

    this.addSql(`create table if not exists "audit_event" ("id" text not null, "ts" timestamptz not null, "request_id" text null, "principal_type" text not null, "agent_client_id" text null, "customer_id" text null, "action" text not null, "resource" text not null, "outcome" text not null, "detail" jsonb null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "audit_event_pkey" primary key ("id"));`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_audit_event_deleted_at" ON "audit_event" ("deleted_at") WHERE deleted_at IS NULL;`);
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "agent_client" cascade;`);

    this.addSql(`drop table if exists "audit_event" cascade;`);
  }

}

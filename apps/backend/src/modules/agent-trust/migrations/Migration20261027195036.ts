import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261027195036 extends Migration {

  override async up(): Promise<void> {
    this.addSql(`create table if not exists "poppy_session" ("id" text not null, "client_id" text not null, "user_id" text not null, "account_email" text null, "ended" boolean not null default false, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "poppy_session_pkey" primary key ("id"));`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_poppy_session_deleted_at" ON "poppy_session" ("deleted_at") WHERE deleted_at IS NULL;`);

    this.addSql(`create table if not exists "poppy_token" ("id" text not null, "token_hash" text not null, "session_id" text not null, "jkt" text not null, "scope" text not null default '', "expires_at" timestamptz not null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "poppy_token_pkey" primary key ("id"));`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_poppy_token_token_hash" ON "poppy_token" ("token_hash") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_poppy_token_deleted_at" ON "poppy_token" ("deleted_at") WHERE deleted_at IS NULL;`);
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "poppy_session" cascade;`);

    this.addSql(`drop table if exists "poppy_token" cascade;`);
  }

}

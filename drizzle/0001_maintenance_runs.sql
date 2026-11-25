CREATE TABLE "maintenance_runs" (
	"key" varchar(255) PRIMARY KEY NOT NULL,
	"details" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

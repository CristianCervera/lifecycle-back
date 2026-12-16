CREATE TYPE "public"."consent_status" AS ENUM('PENDING', 'SIGNED');--> statement-breakpoint
CREATE TABLE "consents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"instructor_id" uuid,
	"code" varchar(32) NOT NULL,
	"status" "consent_status" DEFAULT 'PENDING' NOT NULL,
	"locale" "locale" NOT NULL,
	"original_pdf" "bytea" NOT NULL,
	"original_sha256" varchar(64) NOT NULL,
	"signed_pdf" "bytea",
	"signed_sha256" varchar(64),
	"signer_name" text,
	"signer_serial" varchar(100),
	"signer_issuer" text,
	"cert_valid_from" timestamp with time zone,
	"cert_valid_to" timestamp with time zone,
	"signed_at" timestamp with time zone,
	"original_intact" boolean,
	"uploaded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "consents" ADD CONSTRAINT "consents_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consents" ADD CONSTRAINT "consents_instructor_id_users_id_fk" FOREIGN KEY ("instructor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "consents_code_unique" ON "consents" USING btree ("code");--> statement-breakpoint
CREATE INDEX "consents_user_idx" ON "consents" USING btree ("user_id");
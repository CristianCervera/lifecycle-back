CREATE TABLE "charting_profiles" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"bip_sensation" "sensation" DEFAULT 'DRY' NOT NULL,
	"bip_mucus" "mucus" DEFAULT 'NONE' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "charting_profiles" ADD CONSTRAINT "charting_profiles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
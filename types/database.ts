// Supabase-shaped database types for the Duo app.
//
// Hand-maintained to match the shape of `supabase gen types typescript` output
// (Tables with Row/Insert/Update/Relationships, plus Views/Functions/Enums/
// CompositeTypes) so supabase-js can infer query result types. Derived from
// supabase/migrations/*.sql, plus the legacy schema.sql tables/columns the app
// still queries (option_list_items, decision_options.votes, couples.updated_at).
// Keep in sync with the migrations when the schema changes.
//
// Convenience aliases (Profile, Decision, ...) live in ./aliases and are
// re-exported below so existing `@/types/database` imports keep working.

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
	public: {
		Tables: {
			couples: {
				Row: {
					id: string;
					user1_id: string;
					user2_id: string | null;
					pending_partner_email: string | null;
					created_at: string | null;
					updated_at: string | null;
				};
				Insert: {
					id?: string;
					user1_id: string;
					user2_id?: string | null;
					pending_partner_email?: string | null;
					created_at?: string | null;
					updated_at?: string | null;
				};
				Update: {
					id?: string;
					user1_id?: string;
					user2_id?: string | null;
					pending_partner_email?: string | null;
					created_at?: string | null;
					updated_at?: string | null;
				};
				Relationships: [
					{
						foreignKeyName: "couples_user1_id_fkey";
						columns: ["user1_id"];
						isOneToOne: false;
						referencedRelation: "profiles";
						referencedColumns: ["id"];
					},
					{
						foreignKeyName: "couples_user2_id_fkey";
						columns: ["user2_id"];
						isOneToOne: false;
						referencedRelation: "profiles";
						referencedColumns: ["id"];
					},
				];
			};
			decision_drafts: {
				Row: {
					id: string;
					user_id: string;
					data: Json;
					created_at: string;
					updated_at: string;
				};
				Insert: {
					id?: string;
					user_id?: string;
					data: Json;
					created_at?: string;
					updated_at?: string;
				};
				Update: {
					id?: string;
					user_id?: string;
					data?: Json;
					created_at?: string;
					updated_at?: string;
				};
				Relationships: [
					{
						foreignKeyName: "decision_drafts_user_id_fkey";
						columns: ["user_id"];
						isOneToOne: false;
						referencedRelation: "profiles";
						referencedColumns: ["id"];
					},
				];
			};
			decision_options: {
				Row: {
					id: string;
					decision_id: string;
					title: string;
					votes: number | null;
					eliminated_in_round: number | null;
					created_at: string | null;
				};
				Insert: {
					id?: string;
					decision_id: string;
					title: string;
					votes?: number | null;
					eliminated_in_round?: number | null;
					created_at?: string | null;
				};
				Update: {
					id?: string;
					decision_id?: string;
					title?: string;
					votes?: number | null;
					eliminated_in_round?: number | null;
					created_at?: string | null;
				};
				Relationships: [
					{
						foreignKeyName: "decision_options_decision_id_fkey";
						columns: ["decision_id"];
						isOneToOne: false;
						referencedRelation: "decisions";
						referencedColumns: ["id"];
					},
				];
			};
			decisions: {
				Row: {
					id: string;
					couple_id: string;
					/** NULL once the creator deleted their account ("Former partner"). */
					creator_id: string | null;
					/** NULL once the partner deleted their account ("Former partner"). */
					partner_id: string | null;
					title: string;
					description: string | null;
					deadline: string | null;
					type: "vote" | "poll";
					status: "pending" | "voted" | "completed";
					current_round: number | null;
					decided_by: string | null;
					decided_at: string | null;
					final_decision: string | null;
					created_at: string | null;
					updated_at: string | null;
					/**
					 * Migration 024. Optional in the type, not just nullable, because the
					 * app has to keep working against a database that has not had 024
					 * applied yet: there the columns are simply absent from the row.
					 */
					/** Archived for the couple: off the queue, still in History. */
					archived_at?: string | null;
					archived_by?: string | null;
					/** Soft delete: hidden everywhere in the app; the row stays. */
					deleted_at?: string | null;
					deleted_by?: string | null;
				};
				Insert: {
					id?: string;
					couple_id: string;
					creator_id: string;
					partner_id: string;
					title: string;
					description?: string | null;
					deadline?: string | null;
					type: "vote" | "poll";
					status?: "pending" | "voted" | "completed";
					current_round?: number | null;
					decided_by?: string | null;
					decided_at?: string | null;
					final_decision?: string | null;
					created_at?: string | null;
					updated_at?: string | null;
				};
				Update: {
					id?: string;
					couple_id?: string;
					creator_id?: string;
					partner_id?: string;
					title?: string;
					description?: string | null;
					deadline?: string | null;
					type?: "vote" | "poll";
					status?: "pending" | "voted" | "completed";
					current_round?: number | null;
					decided_by?: string | null;
					decided_at?: string | null;
					final_decision?: string | null;
					created_at?: string | null;
					updated_at?: string | null;
				};
				Relationships: [
					{
						foreignKeyName: "decisions_couple_id_fkey";
						columns: ["couple_id"];
						isOneToOne: false;
						referencedRelation: "couples";
						referencedColumns: ["id"];
					},
					{
						foreignKeyName: "decisions_creator_id_fkey";
						columns: ["creator_id"];
						isOneToOne: false;
						referencedRelation: "profiles";
						referencedColumns: ["id"];
					},
					{
						foreignKeyName: "decisions_decided_by_fkey";
						columns: ["decided_by"];
						isOneToOne: false;
						referencedRelation: "profiles";
						referencedColumns: ["id"];
					},
					{
						foreignKeyName: "decisions_final_decision_fkey";
						columns: ["final_decision"];
						isOneToOne: false;
						referencedRelation: "decision_options";
						referencedColumns: ["id"];
					},
					{
						foreignKeyName: "decisions_partner_id_fkey";
						columns: ["partner_id"];
						isOneToOne: false;
						referencedRelation: "profiles";
						referencedColumns: ["id"];
					},
				];
			};
			list_options: {
				Row: {
					id: string;
					list_id: string;
					title: string;
					created_at: string | null;
				};
				Insert: {
					id?: string;
					list_id: string;
					title: string;
					created_at?: string | null;
				};
				Update: {
					id?: string;
					list_id?: string;
					title?: string;
					created_at?: string | null;
				};
				Relationships: [
					{
						foreignKeyName: "list_options_list_id_fkey";
						columns: ["list_id"];
						isOneToOne: false;
						referencedRelation: "option_lists";
						referencedColumns: ["id"];
					},
				];
			};
			option_list_items: {
				Row: {
					id: string;
					option_list_id: string;
					title: string;
					created_at: string | null;
				};
				Insert: {
					id?: string;
					option_list_id: string;
					title: string;
					created_at?: string | null;
				};
				Update: {
					id?: string;
					option_list_id?: string;
					title?: string;
					created_at?: string | null;
				};
				Relationships: [
					{
						foreignKeyName: "option_list_items_option_list_id_fkey";
						columns: ["option_list_id"];
						isOneToOne: false;
						referencedRelation: "option_lists";
						referencedColumns: ["id"];
					},
				];
			};
			option_lists: {
				Row: {
					id: string;
					couple_id: string;
					creator_id: string | null;
					title: string;
					description: string | null;
					created_at: string | null;
					updated_at: string | null;
				};
				Insert: {
					id?: string;
					couple_id: string;
					creator_id?: string | null;
					title: string;
					description?: string | null;
					created_at?: string | null;
					updated_at?: string | null;
				};
				Update: {
					id?: string;
					couple_id?: string;
					creator_id?: string | null;
					title?: string;
					description?: string | null;
					created_at?: string | null;
					updated_at?: string | null;
				};
				Relationships: [
					{
						foreignKeyName: "option_lists_couple_id_fkey";
						columns: ["couple_id"];
						isOneToOne: false;
						referencedRelation: "couples";
						referencedColumns: ["id"];
					},
					{
						foreignKeyName: "option_lists_creator_id_fkey";
						columns: ["creator_id"];
						isOneToOne: false;
						referencedRelation: "profiles";
						referencedColumns: ["id"];
					},
				];
			};
			responsibility_cards: {
				Row: {
					id: string;
					couple_id: string;
					title: string;
					category: string;
					daily: boolean;
					holder_id: string | null;
					deck_key: string | null;
					created_by: string | null;
					removed_at: string | null;
					removed_by: string | null;
					created_at: string;
					updated_at: string;
				};
				Insert: {
					id?: string;
					couple_id: string;
					title: string;
					category?: string;
					daily?: boolean;
					holder_id?: string | null;
					deck_key?: string | null;
					created_by?: string | null;
					removed_at?: string | null;
					removed_by?: string | null;
					created_at?: string;
					updated_at?: string;
				};
				Update: {
					id?: string;
					couple_id?: string;
					title?: string;
					category?: string;
					daily?: boolean;
					holder_id?: string | null;
					deck_key?: string | null;
					created_by?: string | null;
					removed_at?: string | null;
					removed_by?: string | null;
					created_at?: string;
					updated_at?: string;
				};
				Relationships: [
					{
						foreignKeyName: "responsibility_cards_couple_id_fkey";
						columns: ["couple_id"];
						isOneToOne: false;
						referencedRelation: "couples";
						referencedColumns: ["id"];
					},
					{
						foreignKeyName: "responsibility_cards_holder_id_fkey";
						columns: ["holder_id"];
						isOneToOne: false;
						referencedRelation: "profiles";
						referencedColumns: ["id"];
					},
				];
			};
			responsibility_card_completions: {
				Row: {
					id: string;
					card_id: string;
					couple_id: string;
					done_by: string | null;
					done_on: string;
					undone_at: string | null;
					created_at: string;
				};
				Insert: {
					id?: string;
					card_id: string;
					couple_id: string;
					done_by?: string | null;
					done_on: string;
					undone_at?: string | null;
					created_at?: string;
				};
				Update: {
					id?: string;
					card_id?: string;
					couple_id?: string;
					done_by?: string | null;
					done_on?: string;
					undone_at?: string | null;
					created_at?: string;
				};
				Relationships: [
					{
						foreignKeyName: "responsibility_card_completions_card_id_fkey";
						columns: ["card_id"];
						isOneToOne: false;
						referencedRelation: "responsibility_cards";
						referencedColumns: ["id"];
					},
					{
						foreignKeyName: "responsibility_card_completions_couple_id_fkey";
						columns: ["couple_id"];
						isOneToOne: false;
						referencedRelation: "couples";
						referencedColumns: ["id"];
					},
				];
			};
			profiles: {
				Row: {
					id: string;
					email: string;
					display_name: string | null;
					avatar_url: string | null;
					couple_id: string | null;
					created_at: string | null;
					updated_at: string | null;
					/**
					 * Migration 030. The four push events; a missing key means on.
					 * Optional because a database without 030 has no such column.
					 */
					notification_preferences?: Json;
					/** Migration 030. When the push pre-prompt was answered. */
					notification_prompt_seen_at?: string | null;
				};
				Insert: {
					id: string;
					email: string;
					display_name?: string | null;
					avatar_url?: string | null;
					couple_id?: string | null;
					created_at?: string | null;
					updated_at?: string | null;
					notification_preferences?: Json;
					notification_prompt_seen_at?: string | null;
				};
				Update: {
					id?: string;
					email?: string;
					display_name?: string | null;
					avatar_url?: string | null;
					couple_id?: string | null;
					created_at?: string | null;
					updated_at?: string | null;
					notification_preferences?: Json;
					notification_prompt_seen_at?: string | null;
				};
				Relationships: [
					{
						foreignKeyName: "fk_profiles_couple";
						columns: ["couple_id"];
						isOneToOne: false;
						referencedRelation: "couples";
						referencedColumns: ["id"];
					},
				];
			};
			/** Migration 029: one row per device that can receive Duo's pushes. */
			push_tokens: {
				Row: {
					id: string;
					user_id: string;
					expo_token: string;
					platform: string;
					device_label: string | null;
					last_seen_at: string | null;
					created_at: string | null;
				};
				Insert: {
					id?: string;
					user_id: string;
					expo_token: string;
					platform?: string;
					device_label?: string | null;
					last_seen_at?: string | null;
					created_at?: string | null;
				};
				Update: {
					id?: string;
					user_id?: string;
					expo_token?: string;
					platform?: string;
					device_label?: string | null;
					last_seen_at?: string | null;
					created_at?: string | null;
				};
				Relationships: [
					{
						foreignKeyName: "push_tokens_user_id_fkey";
						columns: ["user_id"];
						isOneToOne: false;
						referencedRelation: "profiles";
						referencedColumns: ["id"];
					},
				];
			};
			votes: {
				Row: {
					id: string;
					decision_id: string;
					user_id: string;
					option_id: string;
					round: number;
					created_at: string | null;
				};
				Insert: {
					id?: string;
					decision_id: string;
					user_id: string;
					option_id: string;
					round: number;
					created_at?: string | null;
				};
				Update: {
					id?: string;
					decision_id?: string;
					user_id?: string;
					option_id?: string;
					round?: number;
					created_at?: string | null;
				};
				Relationships: [
					{
						foreignKeyName: "votes_decision_id_fkey";
						columns: ["decision_id"];
						isOneToOne: false;
						referencedRelation: "decisions";
						referencedColumns: ["id"];
					},
					{
						foreignKeyName: "votes_option_id_fkey";
						columns: ["option_id"];
						isOneToOne: false;
						referencedRelation: "decision_options";
						referencedColumns: ["id"];
					},
					{
						foreignKeyName: "votes_user_id_fkey";
						columns: ["user_id"];
						isOneToOne: false;
						referencedRelation: "profiles";
						referencedColumns: ["id"];
					},
				];
			};
		};
		Views: {
			[_ in never]: never;
		};
		Functions: {
			archive_decision: {
				Args: { p_decision_id: string };
				Returns: undefined;
			};
			unarchive_decision: {
				Args: { p_decision_id: string };
				Returns: undefined;
			};
			soft_delete_decision: {
				Args: { p_decision_id: string };
				Returns: undefined;
			};
			delete_my_account: {
				Args: Record<PropertyKey, never>;
				Returns: undefined;
			};
			/** Migration 029. SECURITY DEFINER: upserts the token for auth.uid(). */
			register_push_token: {
				Args: { p_token: string; p_label?: string | null };
				/** The push_tokens row id. */
				Returns: string;
			};
			cleanup_orphaned_decisions: {
				Args: { p_user_id?: string };
				Returns: {
					deleted_count: number;
					message: string;
				}[];
			};
			get_couple_info: {
				Args: { p_user_id?: string };
				Returns: {
					couple_id: string;
					decision_count: number;
					orphaned_count: number;
					partner_email: string;
					partner_id: string;
					partner_name: string;
					pending_email: string;
					user_email: string;
					user_id: string;
					user_name: string;
				}[];
			};
		};
		Enums: {
			[_ in never]: never;
		};
		CompositeTypes: {
			[_ in never]: never;
		};
	};
};

export * from "./aliases";

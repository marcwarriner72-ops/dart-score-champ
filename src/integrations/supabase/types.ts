export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.15"
  }
  public: {
    Tables: {
      api_usage_log: {
        Row: {
          calls: number
          id: string
          job: string
          logged_at: string
          mode: string | null
          rate_limit_remaining: number | null
        }
        ComputedFields: never
        Insert: {
          calls?: number
          id?: string
          job: string
          logged_at?: string
          mode?: string | null
          rate_limit_remaining?: number | null
        }
        Update: {
          calls?: number
          id?: string
          job?: string
          logged_at?: string
          mode?: string | null
          rate_limit_remaining?: number | null
        }
        Relationships: []
      }
      calendar_events: {
        Row: {
          all_day: boolean
          description: string | null
          ends_at: string | null
          location: string | null
          starts_at: string
          summary: string
          tournament: string | null
          uid: string
          updated_at: string
          url: string | null
        }
        ComputedFields: never
        Insert: {
          all_day?: boolean
          description?: string | null
          ends_at?: string | null
          location?: string | null
          starts_at: string
          summary: string
          tournament?: string | null
          uid: string
          updated_at?: string
          url?: string | null
        }
        Update: {
          all_day?: boolean
          description?: string | null
          ends_at?: string | null
          location?: string | null
          starts_at?: string
          summary?: string
          tournament?: string | null
          uid?: string
          updated_at?: string
          url?: string | null
        }
        Relationships: []
      }
      matches: {
        Row: {
          archived: boolean
          country: string | null
          created_at: string
          external_event_id: string | null
          format: string
          id: string
          live_a: number | null
          live_b: number | null
          match_label: string | null
          player_a: string
          player_b: string
          round: string | null
          score_a: number | null
          score_b: number | null
          session: string | null
          starts_at: string
          starts_at_manual: boolean
          status: string
          total_180s: number | null
          tournament: string | null
        }
        ComputedFields: never
        Insert: {
          archived?: boolean
          country?: string | null
          created_at?: string
          external_event_id?: string | null
          format?: string
          id?: string
          live_a?: number | null
          live_b?: number | null
          match_label?: string | null
          player_a: string
          player_b: string
          round?: string | null
          score_a?: number | null
          score_b?: number | null
          session?: string | null
          starts_at: string
          starts_at_manual?: boolean
          status?: string
          total_180s?: number | null
          tournament?: string | null
        }
        Update: {
          archived?: boolean
          country?: string | null
          created_at?: string
          external_event_id?: string | null
          format?: string
          id?: string
          live_a?: number | null
          live_b?: number | null
          match_label?: string | null
          player_a?: string
          player_b?: string
          round?: string | null
          score_a?: number | null
          score_b?: number | null
          session?: string | null
          starts_at?: string
          starts_at_manual?: boolean
          status?: string
          total_180s?: number | null
          tournament?: string | null
        }
        Relationships: []
      }
      message_reactions: {
        Row: {
          created_at: string
          emoji: string
          id: string
          message_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          emoji: string
          id?: string
          message_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          emoji?: string
          id?: string
          message_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "message_reactions_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "messages"
            referencedColumns: ["id"]
          },
        ]
      }
      messages: {
        Row: {
          content: string
          created_at: string
          id: string
          image_path: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          content?: string
          created_at?: string
          id?: string
          image_path?: string | null
          user_id: string
        }
        Update: {
          content?: string
          created_at?: string
          id?: string
          image_path?: string | null
          user_id?: string
        }
        Relationships: []
      }
      news_updates: {
        Row: {
          created_at: string
          id: string
          message: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          message: string
        }
        Update: {
          created_at?: string
          id?: string
          message?: string
        }
        Relationships: []
      }
      pdc_players: {
        Row: {
          country_code: string | null
          created_at: string
          merit_ranking: number | null
          name: string
          nickname: string | null
          player_id: string
          wiki_title: string | null
        }
        ComputedFields: never
        Insert: {
          country_code?: string | null
          created_at?: string
          merit_ranking?: number | null
          name: string
          nickname?: string | null
          player_id: string
          wiki_title?: string | null
        }
        Update: {
          country_code?: string | null
          created_at?: string
          merit_ranking?: number | null
          name?: string
          nickname?: string | null
          player_id?: string
          wiki_title?: string | null
        }
        Relationships: []
      }
      predictions: {
        Row: {
          created_at: string
          guess_180s: number | null
          id: string
          match_id: string
          predicted_winner: string
          score_a: number
          score_b: number
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          guess_180s?: number | null
          id?: string
          match_id: string
          predicted_winner: string
          score_a: number
          score_b: number
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          guess_180s?: number | null
          id?: string
          match_id?: string
          predicted_winner?: string
          score_a?: number
          score_b?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "predictions_match_id_fkey"
            columns: ["match_id"]
            isOneToOne: false
            referencedRelation: "matches"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          avatar_url: string | null
          bio: string | null
          created_at: string
          display_name: string
          favourite_player: string | null
          highest_checkout: number | null
          hometown: string | null
          id: string
          is_active: boolean
          walk_on_song: string | null
        }
        ComputedFields: never
        Insert: {
          avatar_url?: string | null
          bio?: string | null
          created_at?: string
          display_name: string
          favourite_player?: string | null
          highest_checkout?: number | null
          hometown?: string | null
          id: string
          is_active?: boolean
          walk_on_song?: string | null
        }
        Update: {
          avatar_url?: string | null
          bio?: string | null
          created_at?: string
          display_name?: string
          favourite_player?: string | null
          highest_checkout?: number | null
          hometown?: string | null
          id?: string
          is_active?: boolean
          walk_on_song?: string | null
        }
        Relationships: []
      }
      push_alerts: {
        Row: {
          created_at: string
          id: string
          message: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          message: string
        }
        Update: {
          created_at?: string
          id?: string
          message?: string
        }
        Relationships: []
      }
      push_opt_ins: {
        Row: {
          enabled: boolean
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          enabled?: boolean
          updated_at?: string
          user_id: string
        }
        Update: {
          enabled?: boolean
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      push_reminder_log: {
        Row: {
          sent_at: string
          session_key: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          sent_at?: string
          session_key: string
          user_id: string
        }
        Update: {
          sent_at?: string
          session_key?: string
          user_id?: string
        }
        Relationships: []
      }
      push_subscriptions: {
        Row: {
          auth: string
          created_at: string
          endpoint: string
          id: string
          p256dh: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          auth: string
          created_at?: string
          endpoint: string
          id?: string
          p256dh: string
          user_id: string
        }
        Update: {
          auth?: string
          created_at?: string
          endpoint?: string
          id?: string
          p256dh?: string
          user_id?: string
        }
        Relationships: []
      }
      results_sync_runs: {
        Row: {
          checked: number
          graded: number
          id: string
          message: string | null
          ran_at: string
          rate_limit_remaining: number | null
          raw_stats_sample: Json | null
        }
        ComputedFields: never
        Insert: {
          checked?: number
          graded?: number
          id?: string
          message?: string | null
          ran_at?: string
          rate_limit_remaining?: number | null
          raw_stats_sample?: Json | null
        }
        Update: {
          checked?: number
          graded?: number
          id?: string
          message?: string | null
          ran_at?: string
          rate_limit_remaining?: number | null
          raw_stats_sample?: Json | null
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      leaderboard: {
        Row: {
          display_name: string | null
          exact_hits: number | null
          points: number | null
          predictions_made: number | null
          user_id: string | null
        }
        ComputedFields: never
        Relationships: []
      }
      tournament_leaderboard: {
        Row: {
          display_name: string | null
          exact_hits: number | null
          points: number | null
          predictions_made: number | null
          tournament: string | null
          user_id: string | null
        }
        ComputedFields: never
        Relationships: []
      }
      tournaments: {
        Row: {
          finished_count: number | null
          first_match_at: string | null
          is_active: boolean | null
          last_match_at: string | null
          match_count: number | null
          tournament: string | null
        }
        ComputedFields: never
        Relationships: []
      }
    }
    Functions: {
      bonus_180s: {
        Args: { m_total: number; p_guess: number }
        Returns: number
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      normalize_tournament_name: { Args: { name: string }; Returns: string }
      prediction_points: {
        Args: {
          m_score_a: number
          m_score_b: number
          p_a: number
          p_b: number
          p_winner: string
        }
        Returns: number
      }
      sync_darts_fixtures: { Args: { p_fixtures: Json }; Returns: Json }
    }
    Enums: {
      app_role: "admin" | "user"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["admin", "user"],
    },
  },
} as const

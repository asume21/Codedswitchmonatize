import { sql } from "drizzle-orm";
import {
  pgTable,
  text,
  varchar,
  json,
  jsonb,
  timestamp,
  boolean,
  integer,
  serial,
  index,
  primaryKey,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

export const users = pgTable("users", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  username: text("username").notNull().unique(),
  email: text("email").notNull().unique(),
  password: text("password").notNull(),
  stripeCustomerId: text("stripe_customer_id"),
  stripeSubscriptionId: text("stripe_subscription_id"),
  subscriptionStatus: text("subscription_status"), // active, inactive, canceled, past_due
  subscriptionTier: text("subscription_tier").default("free"), // free, basic, pro
  // Activation key system for premium access
  activationKey: text("activation_key").unique(), // Generated after payment
  activatedAt: timestamp("activated_at"), // When key was first used
  // Usage tracking for sustainable freemium model
  monthlyUploads: integer("monthly_uploads").default(0),
  monthlyGenerations: integer("monthly_generations").default(0),
  lastUsageReset: timestamp("last_usage_reset").defaultNow(),
  // Credit system for AI generation
  credits: integer("credits").default(10), // Free credits on signup
  totalCreditsSpent: integer("total_credits_spent").default(0),
  onboardingCompleted: boolean("onboarding_completed").default(false),
  // When the owner of this address confirmed it, and when they agreed to news.
  // Null is no. News goes only to people who have both.
  emailVerifiedAt: timestamp("email_verified_at"),
  marketingOptInAt: timestamp("marketing_opt_in_at"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const userSubscriptions = pgTable("user_subscriptions", {
  id: serial("id").primaryKey(),
  userId: text("user_id").notNull().unique(),
  stripeCustomerId: text("stripe_customer_id"),
  stripeSubscriptionId: text("stripe_subscription_id"),
  status: text("status"),
  currentPeriodEnd: timestamp("current_period_end"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const creditTransactions = pgTable("credit_transactions", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  userId: varchar("user_id")
    .notNull()
    .references(() => users.id),
  amount: integer("amount").notNull(), // positive for credit, negative for debit
  type: text("type").notNull(), // purchase, deduction, refund, subscription_grant, bonus, admin_adjustment
  reason: text("reason").notNull(),
  balanceBefore: integer("balance_before").notNull(),
  balanceAfter: integer("balance_after").notNull(),
  metadata: json("metadata"), // additional info like package type, payment intent ID, etc.
  createdAt: timestamp("created_at").defaultNow(),
});

// M-C2 / M-H4: Stripe event idempotency table.
// The previous "scan recent credit transactions" check has a sliding window
// that misses duplicates once a user accumulates more rows than the limit.
// A unique primary key on event_id makes dedup constant-time and bulletproof.
export const processedStripeEvents = pgTable("processed_stripe_events", {
  eventId: varchar("event_id").primaryKey(), // Stripe event id (evt_...)
  eventType: text("event_type").notNull(),
  userId: varchar("user_id"),
  paymentIntentId: text("payment_intent_id"), // for cross-checks against legacy rows
  processedAt: timestamp("processed_at").defaultNow(),
}, (t) => [index("idx_processed_stripe_events_payment_intent").on(t.paymentIntentId)]);

export const projects = pgTable("projects", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id),
  name: text("name").notNull(),
  data: json("data").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (t) => [index("idx_projects_user_id").on(t.userId)]);

export const codeTranslations = pgTable("code_translations", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id),
  sourceLanguage: text("source_language").notNull(),
  targetLanguage: text("target_language").notNull(),
  sourceCode: text("source_code").notNull(),
  translatedCode: text("translated_code").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
});

export const beatPatterns = pgTable("beat_patterns", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id),
  name: text("name").notNull(),
  pattern: json("pattern").notNull(),
  bpm: integer("bpm").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
});

export const melodies = pgTable("melodies", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id),
  name: text("name").notNull(),
  notes: json("notes").notNull(),
  scale: text("scale").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
});

export const vulnerabilityScans = pgTable("vulnerability_scans", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id),
  code: text("code").notNull(),
  results: json("results").notNull(),
  language: text("language").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
});

export const lyrics = pgTable("lyrics", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id),
  title: text("title").notNull(),
  content: text("content").notNull(),
  genre: text("genre"),
  rhymeScheme: text("rhyme_scheme"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertUserSchema = createInsertSchema(users).pick({
  username: true,
  email: true,
  password: true,
});

export const insertProjectSchema = createInsertSchema(projects).pick({
  name: true,
  data: true,
});

export const insertCodeTranslationSchema = createInsertSchema(codeTranslations)
  .pick({
    sourceLanguage: true,
    targetLanguage: true,
    sourceCode: true,
  })
  .extend({
    aiProvider: z.string().optional().default("grok"),
  });

export const insertBeatPatternSchema = createInsertSchema(beatPatterns).pick({
  name: true,
  pattern: true,
  bpm: true,
});

export const insertMelodySchema = createInsertSchema(melodies).pick({
  name: true,
  notes: true,
  scale: true,
});

export type UserSubscription = typeof userSubscriptions.$inferSelect;
export type InsertUserSubscription = typeof userSubscriptions.$inferInsert;

export const insertVulnerabilityScanSchema = createInsertSchema(
  vulnerabilityScans,
)
  .pick({
    code: true,
    language: true,
  })
  .extend({
    aiProvider: z.string().optional().default("grok"),
  });

export const songs = pgTable("songs", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id),

  name: varchar("name").notNull(),
  originalUrl: varchar("original_url").notNull(),
  accessibleUrl: varchar("accessible_url").notNull(),
  fileSize: integer("file_size").notNull(),
  duration: integer("duration"), // in seconds
  format: varchar("format"), // wav, mp3, m4a, etc.
  uploadDate: timestamp("upload_date").defaultNow(),
  lastPlayed: timestamp("last_played"),
  playCount: integer("play_count").default(0),
  // Analysis data
  estimatedBPM: integer("estimated_bpm"),
  keySignature: varchar("key_signature"),
  genre: varchar("genre"),
  mood: varchar("mood"),
  structure: jsonb("structure"), // song sections with timings
  instruments: text("instruments").array(),
  analysisNotes: text("analysis_notes"),
  analyzedAt: timestamp("analyzed_at"),
  // Social sharing
  isPublic: boolean("is_public").default(false),
  // Persistent audio storage (base64-encoded) — survives ephemeral disk wipes
  audioData: text("audio_data"), // base64-encoded audio binary
  mimeType: varchar("mime_type"), // e.g. audio/mpeg, audio/wav
  // Transcription data
  transcription: text("transcription"), // Full transcription text
  transcriptionStatus: varchar("transcription_status"), // pending, processing, completed, failed
  transcribedAt: timestamp("transcribed_at"),
}, (t) => [index("idx_songs_user_id").on(t.userId)]);

export const playlists = pgTable("playlists", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id),
  name: varchar("name").notNull(),
  description: text("description"),
  isPublic: boolean("is_public").default(false),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const playlistSongs = pgTable("playlist_songs", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  playlistId: varchar("playlist_id").references(() => playlists.id, {
    onDelete: "cascade",
  }),
  songId: varchar("song_id").references(() => songs.id, {
    onDelete: "cascade",
  }),
  position: integer("position").notNull(),
  addedAt: timestamp("added_at").defaultNow(),
});

export const lyricsAnalyses = pgTable("lyrics_analyses", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id),
  songId: varchar("song_id").references(() => songs.id, { onDelete: "cascade" }),
  lyricsId: varchar("lyrics_id").references(() => lyrics.id),
  content: text("content").notNull(), // raw lyrics text analyzed
  analysis: jsonb("analysis"), // structured analysis payload
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertLyricsAnalysisSchema = createInsertSchema(lyricsAnalyses).pick({
  userId: true,
  songId: true,
  lyricsId: true,
  content: true,
  analysis: true,
});

export const samplePacks = pgTable("sample_packs", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  genre: text("genre").notNull(),
  mood: text("mood").notNull(),
  description: text("description"),
  generatedSamples: json("generated_samples").notNull(), // Array of sample objects
  // Who saved it (null on packs saved before 2026-10-07) and what's needed to
  // reopen it in the Pack Generator (bpm, key, generator, title).
  userId: varchar("user_id").references(() => users.id),
  meta: json("meta"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const samples = pgTable("samples", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  packId: varchar("pack_id"), // Can be null for individual samples
  name: varchar("name").notNull(),
  key: varchar("key"), // musical key
  bpm: integer("bpm"),
  duration: integer("duration"), // in seconds
  description: text("description"),
  aiData: jsonb("ai_data"), // AI-generated metadata
  createdAt: timestamp("created_at").defaultNow(),
});

export const userProfiles = pgTable("user_profiles", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id),
  displayName: varchar("display_name"),
  bio: text("bio"),
  avatarUrl: varchar("avatar_url"),
  websiteUrl: varchar("website_url"),
  socialLinks: jsonb("social_links"), // { twitter, instagram, youtube, etc. }
  location: varchar("location"),
  favoriteGenres: text("favorite_genres").array(),
  instruments: text("instruments").array(),
  skillLevel: varchar("skill_level"), // beginner, intermediate, advanced, professional
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const projectShares = pgTable("project_shares", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  projectId: varchar("project_id").references(() => projects.id),
  sharedByUserId: varchar("shared_by_user_id").references(() => users.id),
  sharedWithUserId: varchar("shared_with_user_id").references(() => users.id),
  permission: varchar("permission").default("view"), // view, edit, admin
  createdAt: timestamp("created_at").defaultNow(),
});

export const projectCollaborations = pgTable("project_collaborations", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  projectId: varchar("project_id").references(() => projects.id),
  userId: varchar("user_id").references(() => users.id),
  role: varchar("role").default("collaborator"), // owner, collaborator, viewer
  joinedAt: timestamp("joined_at").defaultNow(),
  lastActiveAt: timestamp("last_active_at").defaultNow(),
});

export const projectComments = pgTable("project_comments", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  projectId: varchar("project_id").references(() => projects.id),
  userId: varchar("user_id").references(() => users.id),
  content: text("content").notNull(),
  parentCommentId: varchar("parent_comment_id"), // for replies
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const projectLikes = pgTable("project_likes", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  projectId: varchar("project_id").references(() => projects.id),
  userId: varchar("user_id").references(() => users.id),
  createdAt: timestamp("created_at").defaultNow(),
});

export const userFollows = pgTable("user_follows", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  followerId: varchar("follower_id").references(() => users.id),
  followingId: varchar("following_id").references(() => users.id),
  createdAt: timestamp("created_at").defaultNow(),
});

export const socialPosts = pgTable("social_posts", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id),
  platform: varchar("platform").notNull(),
  content: text("content").notNull(),
  type: varchar("type").notNull(),
  title: varchar("title"),
  url: varchar("url"),
  mediaUrl: varchar("media_url"),
  projectId: varchar("project_id").references(() => projects.id),
  likes: integer("likes").default(0),
  comments: integer("comments").default(0),
  shares: integer("shares").default(0),
  views: integer("views").default(0),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const socialConnections = pgTable("social_connections", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id),
  platform: varchar("platform").notNull(),
  platformUserId: varchar("platform_user_id"),
  platformUsername: varchar("platform_username"),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  connected: boolean("connected").default(true),
  followers: integer("followers").default(0),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const chatMessages = pgTable("chat_messages", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  senderId: varchar("sender_id").references(() => users.id),
  recipientId: varchar("recipient_id").references(() => users.id),
  conversationId: varchar("conversation_id").notNull(),
  content: text("content").notNull(),
  messageType: varchar("message_type").default("text"),
  attachmentUrl: varchar("attachment_url"),
  readAt: timestamp("read_at"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const collabInvites = pgTable("collab_invites", {
  id: serial("id").primaryKey(),
  fromUserId: text("from_user_id").notNull(),
  toUserId: text("to_user_id").notNull(),
  projectId: varchar("project_id"), // projects.id is a uuid string (was integer — review S5)
  type: text("type").notNull(), // 'jam', 'project', 'feedback'
  message: text("message"),
  status: text("status").notNull().default("pending"), // 'pending', 'accepted', 'declined', 'expired'
  createdAt: timestamp("created_at").defaultNow(),
  expiresAt: timestamp("expires_at"),
});

export const projectVersions = pgTable("project_versions", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  projectId: varchar("project_id").references(() => projects.id),
  version: integer("version").notNull(),
  data: jsonb("data").notNull(),
  createdBy: varchar("created_by").references(() => users.id),
  changeDescription: text("change_description"),
  createdAt: timestamp("created_at").defaultNow(),
});

// TRACKS TABLE - Single source of truth for all audio in arrangements
export const tracks = pgTable("tracks", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id),
  projectId: varchar("project_id").references(() => projects.id),
  songId: varchar("song_id").references(() => songs.id), // optional - if track is from an uploaded song
  name: varchar("name").notNull(),
  type: varchar("type").notNull(), // 'beat', 'vocal', 'loop', 'recording', 'generated', 'uploaded', 'instrumental', 'midi'
  audioUrl: varchar("audio_url"), // nullable for MIDI/piano tracks
  position: integer("position").default(0), // position in arrangement (in milliseconds)
  duration: integer("duration"), // duration in milliseconds
  volume: integer("volume").default(100), // 0-100
  pan: integer("pan").default(0), // -100 to 100 (left to right)
  muted: boolean("muted").default(false),
  solo: boolean("solo").default(false),
  color: varchar("color"), // for UI display
  effects: jsonb("effects"), // { reverb: 0-100, delay: 0-100, eq: {...} }
  metadata: jsonb("metadata"), // additional info like BPM, key, source generator, notes for MIDI
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (t) => [
  index("idx_tracks_user_id").on(t.userId),
  index("idx_tracks_project_id").on(t.projectId),
]);

// JAM SESSIONS - Collaborative music creation
export const jamSessions = pgTable("jam_sessions", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  hostId: varchar("host_id").references(() => users.id),
  name: varchar("name").notNull(),
  description: text("description"),
  genre: varchar("genre"),
  bpm: integer("bpm").default(120),
  keySignature: varchar("key_signature"),
  isPublic: boolean("is_public").default(true),
  isActive: boolean("is_active").default(true),
  maxParticipants: integer("max_participants").default(10),
  createdAt: timestamp("created_at").defaultNow(),
  endedAt: timestamp("ended_at"),
});

export const jamContributions = pgTable("jam_contributions", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  sessionId: varchar("session_id").references(() => jamSessions.id, { onDelete: "cascade" }),
  userId: varchar("user_id").references(() => users.id),
  trackId: varchar("track_id").references(() => tracks.id),
  type: varchar("type").notNull(), // 'beat', 'melody', 'vocal', 'loop'
  audioUrl: varchar("audio_url"),
  position: integer("position").default(0),
  duration: integer("duration"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const jamLikes = pgTable("jam_likes", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  sessionId: varchar("session_id").references(() => jamSessions.id, { onDelete: "cascade" }),
  contributionId: varchar("contribution_id").references(() => jamContributions.id, { onDelete: "cascade" }),
  userId: varchar("user_id").references(() => users.id),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertLyricsSchema = createInsertSchema(lyrics).pick({
  title: true,
  content: true,
  genre: true,
  rhymeScheme: true,
});

export const insertSongSchema = createInsertSchema(songs).pick({
  name: true,
  originalUrl: true,
  accessibleUrl: true,
  fileSize: true,
  duration: true,
  format: true,
  audioData: true,
  mimeType: true,
});

export const insertPlaylistSchema = createInsertSchema(playlists).pick({
  name: true,
  description: true,
  isPublic: true,
});

export const insertSampleSchema = createInsertSchema(samples).pick({
  packId: true,
  name: true,
  key: true,
  bpm: true,
  duration: true,
  description: true,
  aiData: true,
});

export const insertSamplePackSchema = createInsertSchema(samplePacks).pick({
  userId: true,
  meta: true,
  name: true,
  genre: true,
  mood: true,
  description: true,
  generatedSamples: true,
});

export const insertUserProfileSchema = createInsertSchema(userProfiles).pick({
  displayName: true,
  bio: true,
  avatarUrl: true,
  websiteUrl: true,
  socialLinks: true,
  location: true,
  favoriteGenres: true,
  instruments: true,
  skillLevel: true,
});

export const insertProjectShareSchema = createInsertSchema(projectShares).pick({
  permission: true,
});

export const insertCollabInviteSchema = createInsertSchema(collabInvites).pick({
  fromUserId: true,
  toUserId: true,
  projectId: true,
  type: true,
  message: true,
  expiresAt: true,
});

export const insertProjectCollaborationSchema = createInsertSchema(projectCollaborations).pick({
  role: true,
});

export const insertProjectCommentSchema = createInsertSchema(projectComments).pick({
  content: true,
  parentCommentId: true,
});

export const insertProjectLikeSchema = createInsertSchema(projectLikes);

export const insertUserFollowSchema = createInsertSchema(userFollows);

export const insertSocialPostSchema = createInsertSchema(socialPosts).pick({
  platform: true,
  content: true,
  type: true,
  title: true,
  url: true,
  mediaUrl: true,
  projectId: true,
});

export const insertSocialConnectionSchema = createInsertSchema(socialConnections).pick({
  platform: true,
  platformUserId: true,
  platformUsername: true,
  accessToken: true,
  refreshToken: true,
});

export const insertChatMessageSchema = createInsertSchema(chatMessages).pick({
  recipientId: true,
  content: true,
  messageType: true,
  attachmentUrl: true,
});

export const insertProjectVersionSchema = createInsertSchema(projectVersions).pick({
  version: true,
  data: true,
  changeDescription: true,
});

// Tracks insert schema
export const insertTrackSchema = createInsertSchema(tracks).pick({
  name: true,
  type: true,
  audioUrl: true,
  position: true,
  duration: true,
  volume: true,
  pan: true,
  muted: true,
  solo: true,
  color: true,
  effects: true,
  metadata: true,
});

// Jam session schemas
export const insertJamSessionSchema = createInsertSchema(jamSessions).pick({
  name: true,
  description: true,
  genre: true,
  bpm: true,
  keySignature: true,
  isPublic: true,
  maxParticipants: true,
});

export const insertJamContributionSchema = createInsertSchema(jamContributions).pick({
  type: true,
  audioUrl: true,
  position: true,
  duration: true,
});

export type CollabInvite = typeof collabInvites.$inferSelect;
export type InsertCollabInvite = z.infer<typeof insertCollabInviteSchema>;

export type UserProfile = typeof userProfiles.$inferSelect;
export type InsertUserProfile = z.infer<typeof insertUserProfileSchema>;
export type UserFollow = typeof userFollows.$inferSelect;
export type ProjectShare = typeof projectShares.$inferSelect;
export type ProjectCollaboration = typeof projectCollaborations.$inferSelect;
export type ProjectComment = typeof projectComments.$inferSelect;
export type ProjectLike = typeof projectLikes.$inferSelect;
export type ProjectVersion = typeof projectVersions.$inferSelect;
export type SocialPost = typeof socialPosts.$inferSelect;
export type InsertSocialPost = z.infer<typeof insertSocialPostSchema>;
export type SocialConnection = typeof socialConnections.$inferSelect;
export type InsertSocialConnection = z.infer<typeof insertSocialConnectionSchema>;
export type ChatMessage = typeof chatMessages.$inferSelect;
export type InsertChatMessage = z.infer<typeof insertChatMessageSchema>;

// Basic table inferred types
export type User = typeof users.$inferSelect;
export type InsertUser = z.infer<typeof insertUserSchema> & { emailVerifiedAt?: Date | null; marketingOptInAt?: Date | null };
export type Project = typeof projects.$inferSelect;
export type InsertProject = z.infer<typeof insertProjectSchema>;
export type CodeTranslation = typeof codeTranslations.$inferSelect;
export type InsertCodeTranslation = z.infer<typeof insertCodeTranslationSchema>;
export type BeatPattern = typeof beatPatterns.$inferSelect;
export type InsertBeatPattern = z.infer<typeof insertBeatPatternSchema>;
export type Melody = typeof melodies.$inferSelect;
export type InsertMelody = z.infer<typeof insertMelodySchema>;
export type VulnerabilityScan = typeof vulnerabilityScans.$inferSelect;
export type InsertVulnerabilityScan = z.infer<typeof insertVulnerabilityScanSchema>;
export type Lyrics = typeof lyrics.$inferSelect;
export type InsertLyrics = z.infer<typeof insertLyricsSchema>;
export type Song = typeof songs.$inferSelect;
export type InsertSong = z.infer<typeof insertSongSchema>;
export type Playlist = typeof playlists.$inferSelect;
export type InsertPlaylist = z.infer<typeof insertPlaylistSchema>;
export type PlaylistSong = typeof playlistSongs.$inferSelect;
export type LyricsAnalysis = typeof lyricsAnalyses.$inferSelect;
export type InsertLyricsAnalysis = z.infer<typeof insertLyricsAnalysisSchema>;
export type CreditTransaction = typeof creditTransactions.$inferSelect;
export type InsertCreditTransaction = typeof creditTransactions.$inferInsert;
export type ProcessedStripeEvent = typeof processedStripeEvents.$inferSelect;
export type InsertProcessedStripeEvent = typeof processedStripeEvents.$inferInsert;
export type SamplePack = typeof samplePacks.$inferSelect;
export type InsertSamplePack = z.infer<typeof insertSamplePackSchema>;
export type Sample = typeof samples.$inferSelect;
export type InsertSample = z.infer<typeof insertSampleSchema>;

// Track types
export type Track = typeof tracks.$inferSelect;
export type InsertTrack = z.infer<typeof insertTrackSchema>;

// Jam session types
export type JamSession = typeof jamSessions.$inferSelect;
export type InsertJamSession = z.infer<typeof insertJamSessionSchema>;
export type JamContribution = typeof jamContributions.$inferSelect;
export type InsertJamContribution = z.infer<typeof insertJamContributionSchema>;
export type JamLike = typeof jamLikes.$inferSelect;

// Voice Conversion Jobs - tracks async pipeline execution
export const voiceConvertJobs = pgTable("voice_convert_jobs", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  userId: varchar("user_id")
    .notNull()
    .references(() => users.id),
  status: varchar("status").notNull().default("queued"), // queued, separating, converting, correcting, remixing, done, failed
  executionMode: varchar("execution_mode").notNull().default("cloud"), // cloud, byo_keys
  stemMode: integer("stem_mode").notNull().default(2), // 2 or 4
  provider: varchar("provider").notNull().default("elevenlabs"), // elevenlabs, rvc
  voiceId: varchar("voice_id").notNull(),
  pitchCorrect: boolean("pitch_correct").default(false),
  // Source
  sourceFileName: varchar("source_file_name"),
  sourceUrl: varchar("source_url"),
  // Output URLs (populated as pipeline progresses)
  vocalStemUrl: varchar("vocal_stem_url"),
  instrumentalStemUrl: varchar("instrumental_stem_url"),
  drumsStemUrl: varchar("drums_stem_url"),
  bassStemUrl: varchar("bass_stem_url"),
  otherStemUrl: varchar("other_stem_url"),
  convertedVocalUrl: varchar("converted_vocal_url"),
  correctedVocalUrl: varchar("corrected_vocal_url"),
  remixUrl: varchar("remix_url"),
  // Cost tracking
  creditsCost: integer("credits_cost").default(0),
  vendorCostCents: integer("vendor_cost_cents").default(0), // actual API cost in cents
  // Error handling
  error: text("error"),
  failedStage: varchar("failed_stage"),
  retryCount: integer("retry_count").default(0),
  // Timing
  startedAt: timestamp("started_at"),
  completedAt: timestamp("completed_at"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

// User API Keys - encrypted BYO key vault for cost-shifting
/** Organism scenes A to D, one row each (shared/liveScenes.ts). */
export const liveScenes = pgTable("live_scenes", {
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  slot: integer("slot").notNull(),
  scene: jsonb("scene").notNull(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (t) => [primaryKey({ columns: [t.userId, t.slot] })]);
export type LiveSceneRow = typeof liveScenes.$inferSelect;

export const userApiKeys = pgTable("user_api_keys", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  userId: varchar("user_id")
    .notNull()
    .references(() => users.id),
  service: varchar("service").notNull(), // elevenlabs, replicate
  encryptedKey: text("encrypted_key").notNull(),
  keyHint: varchar("key_hint"), // last 4 chars for display
  isValid: boolean("is_valid").default(true),
  lastUsedAt: timestamp("last_used_at"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const insertVoiceConvertJobSchema = createInsertSchema(voiceConvertJobs).pick({
  creditsCost: true,
  executionMode: true,
  stemMode: true,
  provider: true,
  voiceId: true,
  pitchCorrect: true,
  sourceFileName: true,
  sourceUrl: true,
});

export const insertUserApiKeySchema = createInsertSchema(userApiKeys).pick({
  service: true,
  encryptedKey: true,
  keyHint: true,
});

export type VoiceConvertJob = typeof voiceConvertJobs.$inferSelect;
export type InsertVoiceConvertJob = z.infer<typeof insertVoiceConvertJobSchema>;
export type UserApiKey = typeof userApiKeys.$inferSelect;
export type InsertUserApiKey = z.infer<typeof insertUserApiKeySchema>;

// WebEar API Keys — per-user keys for the webear MCP monetization
export const webearApiKeys = pgTable("webear_api_keys", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  userId: varchar("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  key: text("key").notNull().unique(), // wbr_<random64>
  name: varchar("name").default("Default"),
  usageCount: integer("usage_count").default(0),
  lastUsedAt: timestamp("last_used_at"),
  isActive: boolean("is_active").default(true),
  createdAt: timestamp("created_at").defaultNow(),
});

export type WebearApiKey = typeof webearApiKeys.$inferSelect;

// AI Recommendation System for Song Analysis
export enum RecommendationCategory {
  MIX_BALANCE = "mix_balance",
  VOCAL_EFFECTS = "vocal_effects",
  TEMPO = "tempo",
  MELODY = "melody",
  LYRICS = "lyrics",
  STRUCTURE = "structure",
  PRODUCTION = "production",
  INSTRUMENTATION = "instrumentation",
}

export enum ToolTarget {
  MIX_STUDIO = "mix-studio",
  BEAT_STUDIO = "beat-studio",
  PIANO_ROLL = "piano-roll",
  LYRICS_LAB = "lyrics-lab",
  UNIFIED_STUDIO = "unified-studio",
}

export const recommendationSchema = z.object({
  id: z.string(),
  message: z.string(),
  severity: z.enum(["low", "medium", "high"]),
  category: z.nativeEnum(RecommendationCategory),
  targetTool: z.nativeEnum(ToolTarget),
  navigationPayload: z.object({
    trackId: z.string().optional(),
    action: z.string().optional(),
    params: z.record(z.any()).optional(),
  }).optional(),
});

export type Recommendation = z.infer<typeof recommendationSchema>;

// Blog Posts
export const blogPosts = pgTable("blog_posts", {
  id: varchar("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id),
  title: text("title").notNull(),
  slug: text("slug").notNull().unique(),
  excerpt: text("excerpt").notNull(),
  content: text("content").notNull(),
  category: text("category").notNull(),
  tags: text("tags"), // comma-separated
  imageUrl: text("image_url"),
  isPublished: boolean("is_published").default(false),
  views: integer("views").default(0),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const insertBlogPostSchema = createInsertSchema(blogPosts).pick({
  title: true,
  slug: true,
  excerpt: true,
  content: true,
  category: true,
  tags: true,
  imageUrl: true,
  isPublished: true,
});

export type BlogPost = typeof blogPosts.$inferSelect;
export type InsertBlogPost = z.infer<typeof insertBlogPostSchema>;

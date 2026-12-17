import type { components } from './api-types';

/**
 * The shapes the chat, epic and ticket endpoints speak, as `po-box-server`'s `OpenAPI` document
 * defines them (see `api-types.ts`; regenerate with `pnpm nx run po-box-client:generate-types`).
 * Re-exported under short names so no component spells out `components['schemas'][…]`.
 */
type Schemas = components['schemas'];

export type Draft = Schemas['Draft'];
export type DraftField = Schemas['DraftField'];
export type ChatMessage = Schemas['ChatMessage'];
export type ChatRequest = Schemas['ChatRequest'];
export type ChatResponse = Schemas['ChatResponse'];
export type PersonalDataKind = Schemas['PersonalDataKind'];
export type PersonalDataWarning = Schemas['PersonalDataWarning'];
export type EpicView = Schemas['EpicView'];
export type EpicPage = Schemas['EpicPage'];
export type EpicSuggestion = Schemas['EpicSuggestion'];
export type TicketPreview = Schemas['TicketPreview'];
export type DraftReadiness = Schemas['DraftReadiness'];
export type CreatedTicket = Schemas['CreatedTicket'];
export type Template = Schemas['Template'];
export type FieldSpec = Schemas['FieldSpec'];
export type TicketType = Schemas['TicketType'];
export type TokenUsage = Schemas['TokenUsage'];
export type StoryPoints = Schemas['StoryPoints'];
export type DifficultyLevel = Schemas['DifficultyLevel'];

/** The ticket type that has story points; a task, bug or spike has none. */
export const STORY_TICKET_TYPE: TicketType = 'story';
export type JiraConnection = Schemas['JiraConnection'];
export type ContextStatus = Schemas['ContextStatus'];
export type Question = Schemas['Question'];

/** What a message was written in: the message box, or the clarifying questions' answers form. */
export type MessageSource = 'box' | 'answers';

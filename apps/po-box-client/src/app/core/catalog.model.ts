import type { components } from './api-types';

/**
 * A product or project as the edit screen saves it (`POST`/`PUT /api/catalog`).
 * Generated from `po-box-server`'s `OpenAPI` document, like every other shape here (see
 * `core/api-types.ts`; regenerate with `pnpm nx run po-box-client:generate-types`).
 */
export type CatalogEntry = components['schemas']['ProductEntry'];
/**
 * An entry as the server sends it: with the `revision` that says which version it is. Replacing or
 * removing it sends that back, so a change made from a copy someone else has changed since is
 * refused instead of undoing their change.
 */
export type StoredCatalogEntry = components['schemas']['StoredEntry'];
export type FieldProblem = components['schemas']['FieldProblem'];
export type ProductKind = components['schemas']['ProductKind'];
export type ProductChange = components['schemas']['ProductChange'];
/** One page of the record of changes, newest first, with how many there are in all. */
export type ChangesPage = components['schemas']['ChangesPage'];

/** The two kinds. The page says "repository" for a product: it is one GitHub repository. */
export const PROJECT_KIND: ProductKind = 'project';
export const PRODUCT_KIND: ProductKind = 'product';

/**
 * Shown beside the Jira inputs, and again whenever a save fails on one of them. The company calls
 * a Jira project a board.
 */
export const JIRA_HELP_NOTE =
  "Don't know a value, such as the Jira project key of a board? Ask the Implementation Team.";

/** What a field name starts with when the input it names is one of the Jira inputs. */
export const JIRA_FIELD_PREFIX = 'jira_projects';

/**
 * The longest a name, summary or description may be, in characters, not counting the spaces around
 * it. The server holds every entry to it (`MAX_TEXT_CHARS` in `po-box-server`'s `products.rs`),
 * and this copy has to be kept in step by hand: the generated types cannot carry a limit. The
 * inputs do not stop typing or cut a paste at it: they say how many characters are too many and
 * Save waits, so nothing the person wrote is dropped without their seeing it.
 */
export const MAX_TEXT_CHARS = 500;

/**
 * The names the server gives the inputs a problem can concern (`product_entry::field` in
 * `po-box-server`). A problem is shown beside the input of the same name.
 */
export const CatalogField = {
  id: 'id',
  name: 'name',
  summary: 'summary',
  description: 'description',
  kind: 'kind',
  jiraProjects: 'jira_projects',
  repositories: 'repositories',
} as const;

/** The parts of one board (Jira project) a problem can concern. */
export const BoardPart = {
  projectKey: 'project_key',
} as const;
export type BoardPartName = (typeof BoardPart)[keyof typeof BoardPart];

/** The name of one part of the board at `index`: `jira_projects[1].project_key`. */
export function boardField(index: number, part: BoardPartName): string {
  return `${CatalogField.jiraProjects}[${index}].${part}`;
}

/** The parts of one repository a problem can concern. */
export const RepositoryPart = {
  id: 'id',
  name: 'name',
  description: 'description',
  repo: 'repo',
  paths: 'paths',
} as const;
export type RepositoryPartName = (typeof RepositoryPart)[keyof typeof RepositoryPart];

/** The name of one part of the repository at `index`: `repositories[1].repo`. */
export function repositoryField(index: number, part: RepositoryPartName): string {
  return `${CatalogField.repositories}[${index}].${part}`;
}

/** What is typed for one repository, all as text: nothing is parsed until the form is saved. */
export interface RepositoryForm {
  /** Its short name within a project. Only a project's repositories have one. */
  id: string;
  name: string;
  description: string;
  /** `owner/name` on GitHub. */
  repo: string;
  /** The files to read, one per line. */
  paths: string;
  sourceDigest: boolean;
  read: boolean;
}

/** What is typed for one board: the key of its Jira project. */
export interface BoardForm {
  projectKey: string;
}

/** What is typed in the edit form, as text, so a half-finished entry can be held. */
export interface EntryForm {
  id: string;
  name: string;
  summary: string;
  description: string;
  kind: ProductKind;
  /** The boards (Jira projects) its tickets can go to, at least one. */
  boards: BoardForm[];
  repositories: RepositoryForm[];
}
